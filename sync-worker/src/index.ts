import { type Context, Hono } from 'hono'
import { cors } from 'hono/cors'
import type { D1Database, D1PreparedStatement, KVNamespace, R2Bucket, R2ObjectBody } from '@cloudflare/workers-types'
import {
  applySchema,
  getSettings,
  hardDeleteBirthdays,
  hardDeleteTasks,
  listBirthdaysSince,
  listTasksSince,
  putSettings,
  upsertBirthdays,
  upsertTasks,
  createUser,
  getUserByEmail,
  getUserById,
  updateUserPassword,
  updateUserProfile,
  updateUserEmailStmt,
  insertEmailCode,
  getLatestEmailCode,
  bumpEmailCodeAttempts,
  deleteEmailCodes,
  createSession,
  touchSession,
  deleteSession,
  listSessions,
  countSessions,
  revokeSessionForUser,
  deleteOtherSessions,
  deleteAllSessions,
  insertFeedbackReply,
  listFeedbackReplies,
  markFeedbackRead,
  type BirthdayRow,
  type TaskRow,
} from './db'
import {
  resolveUser,
  unauthorized,
  hashPassword,
  verifyPassword,
  randomToken,
  hashCode,
  verifyCode,
} from './auth'
import { sendCodeEmail, sendEmailChangedNotice } from './email'
import { fetchUsage } from './usage'
import {
  ALLOWED_EVENTS,
  appPageStats,
  createActivationCodes,
  createAdminSession,
  deleteActivationCodes,
  deleteAdminSession,
  deleteSessionsOfUser,
  getAdminSession,
  getUserDetailById,
  insertEvents,
  issueActivationCodes,
  linkIdentity,
  recordSiteDownload,
  listActivationCodes,
  listUsers,
  overviewStats,
  randomCodeSegment,
  redeemActivationCode,
  setUserActivated,
  setUserDisabled,
  setUserTrialEnds,
  siteStats,
  type EventInput,
  type UserStatus,
} from './admin'
import { cached, invalidate } from './admin-cache'
import {
  isChatImageUrl,
  appendMessage,
  appendUserMessage,
  ensureSession,
  getChatSessionMeta,
  isValidSessionId,
  lastAgentAtOf,
  listChatSessions,
  markAgentRead,
  markUserRead,
  pollMessages,
  putChatImage,
  sendChatNotifyEmail,
  sessionExists,
  sessionIdOf,
  unreadOf,
} from './chat'
import {
  createCheckout,
  getOrderStatus,
  handleSucceeded,
  parseSucceededEvent,
  verifyWebhook,
} from './dodo'

export type WorkerEnv = {
  DB: D1Database
  TOKENS?: KVNamespace
  API_TOKENS?: string
  RESEND_API_KEY?: string
  RESEND_FROM?: string
  /** 后台管理平台账号(可选,默认见 defaultAdminEmail)。 */
  ADMIN_EMAIL?: string
  /** 后台管理平台密码(可选,默认值为需求指定值)。 */
  ADMIN_PASSWORD?: string
  /** Cloudflare API Token(Account Analytics Read),供后台服务监控页读取用量。用 wrangler secret put 注入。 */
  CF_API_TOKEN?: string
  /** Cloudflare Account ID(非敏感,写进 wrangler.toml [vars])。 */
  CF_ACCOUNT_ID?: string
  /** 站点发布网关的分享码。仅应急回退(USE_R2_STATIC=false)回源平台域时用到。 */
  SITE_SHARECODE?: string
  /** 下载站静态内容的自有对象存储。迁移后非 /api/ 请求直接读此桶,不再回源平台域。 */
  SITE: R2Bucket
  /** Dodo Payments(海外用户支付):密钥类用 wrangler secret put 注入,绝不入库。 */
  DODO_API_KEY?: string
  DODO_PRODUCT_ID?: string
  DODO_WEBHOOK_SECRET?: string
  /** 发码批次(非敏感,vars)。测试 DODO-TEST-2026 / 正式 DODO-LIFETIME-2026。 */
  DODO_CODE_BATCH?: string
  DODO_API_BASE?: string
  DODO_RETURN_URL?: string
  /** 在线客服新消息通知收件人(可选,默认发到管理员邮箱)。 */
  CHAT_NOTIFY_EMAIL?: string
}

// 静态内容来源开关:默认走自有 R2(根治平台分享码 403)。
// 若新链路异常,改成 false 重新部署即可一键回退到旧的「回源平台域 + 注入 sharecode」。
const USE_R2_STATIC = true

// 建表/补列幂等:每个请求独立 await applySchema,确保首个请求在表结构就绪后
// 再执行 upsert,避免冷启动时因表缺列直接 422。
// ⚠️ 只缓存「已就绪」布尔值,绝不缓存 pending Promise——Cloudflare 启用
// handle_cross_request_promise_resolution 后,跨请求复用一个在别的请求里
// 创建的 Promise 会报「promise was created by a request that has since ended」
// 且永远无法 settle。applySchema 有读版本标记的快速通道(命中仅 1 次 D1 往返),
// 所以每请求调用开销极小;失败不标记 ready,下个请求自动重试。
const schemaReadyByDb = new WeakMap<D1Database, boolean>()
async function ensureSchema(env: WorkerEnv): Promise<string[]> {
  if (schemaReadyByDb.get(env.DB)) return []
  const failures = await applySchema(env.DB)
  if (failures.length === 0) schemaReadyByDb.set(env.DB, true)
  return failures
}

const app = new Hono<{ Bindings: WorkerEnv }>()

// 未捕获异常一律以 JSON 返回具体原因(此前是纯文本 Internal Server Error,
// 客户端只能显示"请求失败(500)",无法定位 no such table 之类的问题)
app.onError((err, c) => {
  console.error('[unhandled]', err)
  const msg = err instanceof Error ? err.message : String(err)
  return c.json({ error: `服务器错误:${msg}` }, 500)
})

app.use(
  '/api/*',
  cors({
    origin: '*',
    allowHeaders: ['Authorization', 'Content-Type', 'X-Admin-Token', 'X-Sync-Token'],
    allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  }),
)

const nowIso = () => new Date().toISOString()

// 账号体系常量
const CODE_TTL_MS = 10 * 60 * 1000 // 验证码 10 分钟有效
const SEND_INTERVAL_MS = 60 * 1000 // 同邮箱 60 秒一封
const SESSION_TTL_DAYS = 30
const TRIAL_DAYS = 14

function bool(v: unknown): number {
  return v ? 1 : 0
}

function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback
}

/** Clamp an untrusted number into an integer range, with a fallback. */
function int(v: unknown, min: number, max: number, fallback: number): number {
  const n = typeof v === 'number' ? v : Number(v)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(n)))
}

/** Coerce an untrusted JSON object into a TaskRow we are willing to store. */
function normalizeTask(raw: unknown, userId: string): TaskRow {
  if (!raw || typeof raw !== 'object') throw new Error('task must be an object')
  const t = raw as Record<string, unknown>
  const id = str(t.id)
  const listId = str(t.list_id)
  const title = str(t.title)
  const updatedAt = str(t.updated_at)
  const createdAt = str(t.created_at) || updatedAt || nowIso()
  if (!id || !listId || !title || !updatedAt) {
    throw new Error('task requires id, list_id, title and updated_at')
  }
  return {
    id,
    user_id: userId,
    parent_id: t.parent_id == null ? null : str(t.parent_id),
    list_id: listId,
    title,
    notes: t.notes == null ? null : str(t.notes),
    meta: t.meta == null ? null : str(t.meta),
    priority: ['focus', 'normal', 'later'].includes(str(t.priority))
      ? str(t.priority)
      : 'normal',
    is_important: bool(t.is_important),
    is_pinned: bool(t.is_pinned),
    done: bool(t.done),
    due_date: t.due_date == null ? null : str(t.due_date),
    due_end_date: t.due_end_date == null ? null : str(t.due_end_date),
    remind_at: t.remind_at == null ? null : str(t.remind_at),
    deleted_at: t.deleted_at == null ? null : str(t.deleted_at),
    // 之前漏了这一列,导致客户端手工排序的 sort_order 在 push 时被丢成 NULL
    sort_order: t.sort_order == null ? null : int(t.sort_order, -1_000_000, 1_000_000, 0),
    recurrence: t.recurrence == null ? null : str(t.recurrence),
    completed_dates: t.completed_dates == null ? null : str(t.completed_dates),
    deleted_dates: t.deleted_dates == null ? null : str(t.deleted_dates),
    series_id: t.series_id == null ? null : str(t.series_id),
    created_at: createdAt,
    updated_at: updatedAt,
  }
}

/** Coerce an untrusted JSON object into a BirthdayRow we are willing to store. */
function normalizeBirthday(raw: unknown, userId: string): BirthdayRow {
  if (!raw || typeof raw !== 'object') throw new Error('birthday must be an object')
  const b = raw as Record<string, unknown>
  const id = str(b.id)
  const updatedAt = str(b.updated_at)
  const createdAt = str(b.created_at) || updatedAt || nowIso()
  if (!id || !updatedAt) {
    throw new Error('birthday requires id and updated_at')
  }
  const calendar = str(b.calendar) === 'lunar' ? 'lunar' : 'solar'
  // 节日页自定义分组用 `group:<名称>` 承载归属(kind 字段本身已是 TEXT)。
  // 放行该前缀,否则自定义分组记录同步后会被打回 birthday 丢失分组归属。
  const rawKind = str(b.kind)
  const kind = rawKind === 'anniversary' || rawKind.startsWith('group:')
    ? rawKind.slice(0, 64)
    : 'birthday'
  const avatar = str(b.avatar).match(/^a[1-5]$/) ? str(b.avatar) : null
  const month = int(b.month, 1, 12, 1)
  // 公历允许 1-31,农历 1-30;按日历类型收紧上界,避免 2 月 31 日这类脏数据。
  const dayMax = calendar === 'lunar' ? 30 : 31
  return {
    id,
    user_id: userId,
    name: str(b.name).slice(0, 120),
    relation: b.relation == null ? null : str(b.relation).slice(0, 60),
    kind,
    avatar,
    calendar,
    month,
    day: int(b.day, 1, dayMax, 1),
    is_leap_month: bool(b.is_leap_month),
    remind_enabled: bool(b.remind_enabled),
    remind_hour: int(b.remind_hour, 0, 23, 9),
    remind_minute: int(b.remind_minute, 0, 59, 0),
    remind_days_before: int(b.remind_days_before, 0, 365, 0),
    note: b.note == null ? null : str(b.note).slice(0, 2000),
    deleted_at: b.deleted_at == null ? null : str(b.deleted_at),
    created_at: createdAt,
    updated_at: updatedAt,
  }
}

app.get('/api/health', async (c) => {
  // 诊断端点:建表失败清单 + 当前库里的表名,一眼定位"表没建上"类问题
  const failures = await ensureSchema(c.env)
  let tables: string[] = []
  try {
    const r = await c.env.DB.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name",
    ).all<{ name: string }>()
    tables = (r.results ?? []).map((x) => x.name)
  } catch (e) {
    return c.json({ ok: false, time: nowIso(), failures, dbError: String(e) }, 500)
  }
  return c.json({ ok: failures.length === 0, time: nowIso(), tables, failures })
})

app.get('/api/tasks', async (c) => {
  const userId = await resolveUser(c.env, c.req.raw)
  if (!userId) return unauthorized()
  const since = c.req.query('since') ?? null
  if (since && Number.isNaN(Date.parse(since))) {
    return c.json({ error: 'invalid since' }, 400)
  }
  const [tasks, birthdays] = await Promise.all([
    listTasksSince(c.env.DB, userId, since),
    listBirthdaysSince(c.env.DB, userId, since),
  ])
  return c.json({ server_now: nowIso(), tasks, birthdays, cursor: since })
})

app.post('/api/tasks', async (c) => {
  const userId = await resolveUser(c.env, c.req.raw)
  if (!userId) return unauthorized()

  let body: {
    tasks?: unknown[]
    deleted?: unknown[]
    birthdays?: unknown[]
    deleted_birthdays?: unknown[]
  }
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: 'invalid json' }, 400)
  }

  const incoming = Array.isArray(body.tasks) ? body.tasks : []
  const deleted = Array.isArray(body.deleted)
    ? body.deleted.filter((x): x is string => typeof x === 'string')
    : []
  const incomingBirthdays = Array.isArray(body.birthdays) ? body.birthdays : []
  const deletedBirthdays = Array.isArray(body.deleted_birthdays)
    ? body.deleted_birthdays.filter((x): x is string => typeof x === 'string')
    : []

  try {
    const normalizedTasks = incoming.map((t) => normalizeTask(t, userId))
    const normalizedBirthdays = incomingBirthdays.map((b) => normalizeBirthday(b, userId))
    let accepted = 0
    try {
      accepted += await upsertTasks(c.env.DB, userId, normalizedTasks)
      accepted += await upsertBirthdays(c.env.DB, userId, normalizedBirthdays)
    } catch (err) {
      // 老库缺列时先补 schema 再重试一次
      await applySchema(c.env.DB)
      accepted = await upsertTasks(c.env.DB, userId, normalizedTasks)
      accepted += await upsertBirthdays(c.env.DB, userId, normalizedBirthdays)
    }
    let removed = await hardDeleteTasks(c.env.DB, userId, deleted)
    removed += await hardDeleteBirthdays(c.env.DB, userId, deletedBirthdays)
    return c.json({ server_now: nowIso(), accepted, removed })
  } catch (err) {
    return c.json({ error: (err as Error).message }, 422)
  }
})

app.get('/api/settings', async (c) => {
  const userId = await resolveUser(c.env, c.req.raw)
  if (!userId) return unauthorized()
  const row = await getSettings(c.env.DB, userId)
  return c.json({ server_now: nowIso(), settings: row ? JSON.parse(row.payload) : null })
})

app.put('/api/settings', async (c) => {
  const userId = await resolveUser(c.env, c.req.raw)
  if (!userId) return unauthorized()

  let payload: unknown
  try {
    payload = await c.req.json()
  } catch {
    return c.json({ error: 'invalid json' }, 400)
  }
  if (payload == null || typeof payload !== 'object') {
    return c.json({ error: 'settings must be an object' }, 422)
  }
  const updatedAt = nowIso()
  await putSettings(c.env.DB, userId, JSON.stringify(payload), updatedAt)
  return c.json({ server_now: updatedAt, updated_at: updatedAt })
})

// Best-effort schema bootstrap on first request (idempotent).
app.get('/api/bootstrap', async (c) => {
  const userId = await resolveUser(c.env, c.req.raw)
  if (!userId) return unauthorized()
  const failures = await applySchema(c.env.DB)
  if (failures.length > 0) {
    return c.json({ ok: false, error: '表结构不完整', failures }, 500)
  }
  return c.json({ ok: true })
})

// ---------------------------------------------------------------------------
// 版本更新记录(官网下载页使用):公开读取,令牌鉴权写入
// ---------------------------------------------------------------------------

type ReleaseRow = {
  version: string
  release_date: string
  title: string
  items: string
  created_at: string
}

function parseItems(raw: string): string[] {
  try {
    const arr = JSON.parse(raw)
    return Array.isArray(arr) ? arr.filter((x) => typeof x === 'string') : []
  } catch {
    return []
  }
}

const RELEASES_SQL =
  'SELECT version, release_date, title, items, created_at FROM release_notes ORDER BY release_date DESC'

// 字典序比较会把 "0.4.10" 排在 "0.4.9" 之后("9" > "1"),必须按语义化版本降序。
function semverCompareDesc(a: string, b: string): number {
  const pa = a.split('.').map((x) => parseInt(x, 10) || 0)
  const pb = b.split('.').map((x) => parseInt(x, 10) || 0)
  for (let i = 0; i < 3; i++) {
    const d = (pb[i] || 0) - (pa[i] || 0)
    if (d !== 0) return d
  }
  return 0
}

function sortReleasesDesc(rows: ReleaseRow[]): ReleaseRow[] {
  return [...rows].sort((a, b) => {
    if (a.release_date !== b.release_date) return a.release_date < b.release_date ? 1 : -1
    return semverCompareDesc(a.version, b.version)
  })
}

app.get('/api/releases', async (c) => {
  const query = async () => {
    const { results } = await c.env.DB.prepare(RELEASES_SQL).all<ReleaseRow>()
    return sortReleasesDesc(results ?? []).map((r) => ({
      version: r.version,
      release_date: r.release_date,
      title: r.title,
      items: parseItems(r.items),
    }))
  }
  let releases
  try {
    releases = await query()
  } catch {
    // 表可能还没建(老库首次升级):补一次 schema 再重试
    await applySchema(c.env.DB)
    releases = await query()
  }
  return c.json({ releases })
})

app.post('/api/releases', async (c) => {
  const userId = await resolveUser(c.env, c.req.raw)
  if (!userId) return unauthorized()
  let body: Record<string, unknown>
  try {
    body = (await c.req.json()) as Record<string, unknown>
  } catch {
    return c.json({ error: 'invalid json' }, 400)
  }
  const version = str(body.version)
  const releaseDate = str(body.release_date ?? body.date)
  const title = str(body.title)
  const items = Array.isArray(body.items)
    ? body.items.filter((x) => typeof x === 'string').slice(0, 20)
    : []
  if (!version || !releaseDate || !title) {
    return c.json({ error: 'version, release_date and title are required' }, 400)
  }
  await c.env.DB.prepare(
    `INSERT INTO release_notes (version, release_date, title, items, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5)
     ON CONFLICT(version) DO UPDATE SET
       release_date = excluded.release_date,
       title = excluded.title,
       items = excluded.items`,
  )
    .bind(version, releaseDate, title, JSON.stringify(items), nowIso())
    .run()
  return c.json({ ok: true })
})

// ---------------------------------------------------------------------------
// 账号体系(P1):注册 / 登录 / 登出 / 改密 / 设备管理
// 所有接口走 HTTPS,与同步同域可直连;令牌为 sessions 表里的会话令牌。
// ---------------------------------------------------------------------------

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
function isEmail(s: string): boolean {
  return EMAIL_RE.test(s)
}
/** 6 位数字验证码。 */
function genCode(): string {
  const n = crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000
  return String(n).padStart(6, '0')
}
/** 从请求里取当前 bearer / x-sync-token(给设备管理标记"本机"用)。 */
function currentToken(c: { req: { raw: Request } }): string | null {
  const h = c.req.raw.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim()
  return h ?? c.req.raw.headers.get('x-sync-token')?.trim() ?? null
}
/** 对外暴露的账号信息(绝不带密码哈希/盐)。 */
function publicUser(u: {
  id: string
  email: string
  activated: number
  trial_ends_at: string | null
  nickname?: string | null
  avatar?: string | null
}): {
  id: string
  email: string
  activated: boolean
  trialEndsAt: string | null
  nickname: string | null
  avatar: string | null
} {
  return {
    id: u.id,
    email: u.email,
    activated: Boolean(u.activated),
    trialEndsAt: u.trial_ends_at,
    nickname: u.nickname ?? null,
    avatar: u.avatar ?? null,
  }
}

app.post('/api/auth/send-code', async (c) => {
  let body: { email?: unknown; purpose?: unknown }
  try {
    body = (await c.req.json()) as { email?: unknown; purpose?: unknown }
  } catch {
    return c.json({ error: 'invalid json' }, 400)
  }
  const purpose =
    body.purpose === 'reset' ||
    body.purpose === 'change_old' ||
    body.purpose === 'change_new'
      ? body.purpose
      : 'register'
  let email = str(body.email).toLowerCase()
  if (purpose === 'change_old' || purpose === 'change_new') {
    // 双码用途强制已登录:change_old 目标邮箱取当前账号,杜绝借发码接口探测任意邮箱。
    const userId = await resolveUser(c.env, c.req.raw)
    if (!userId) return unauthorized('请先登录')
    const user = await getUserById(c.env.DB, userId)
    if (!user) return unauthorized()
    if (purpose === 'change_old') {
      email = user.email
    } else {
      if (email === user.email) return c.json({ error: '新邮箱不能与当前邮箱相同' }, 400)
      const occupied = await getUserByEmail(c.env.DB, email)
      if (occupied && occupied.id !== userId) return c.json({ error: '该邮箱已注册,请直接登录' }, 409)
    }
  }
  if (!isEmail(email)) return c.json({ error: '邮箱格式不正确' }, 400)

  // 60 秒频控
  const last = await getLatestEmailCode(c.env.DB, email, purpose)
  if (last && Date.now() - Date.parse(last.created_at) < SEND_INTERVAL_MS) {
    return c.json({ error: '请 60 秒后再获取验证码' }, 429)
  }

  const code = genCode()
  const { hash, salt } = await hashCode(code)
  const now = nowIso()
  await insertEmailCode(c.env.DB, {
    email,
    codeHash: hash,
    salt,
    purpose,
    expiresAt: new Date(Date.now() + CODE_TTL_MS).toISOString(),
    createdAt: now,
  })
  const sent = await sendCodeEmail(c.env, email, code, purpose)
  if (!sent.ok) {
    // 发信失败:撤回刚写入的码,允许立即重试
    await deleteEmailCodes(c.env.DB, email, purpose)
    return c.json({ error: sent.error || '邮件发送失败' }, 502)
  }
  return c.json({ ok: true })
})

app.post('/api/auth/register', async (c) => {
  let body: {
    email?: unknown
    password?: unknown
    code?: unknown
    deviceName?: unknown
    deviceId?: unknown
    deviceFingerprint?: unknown
    nickname?: unknown
    avatar?: unknown
  }
  try {
    body = (await c.req.json()) as {
      email?: unknown
      password?: unknown
      code?: unknown
      deviceName?: unknown
      deviceId?: unknown
      deviceFingerprint?: unknown
      nickname?: unknown
      avatar?: unknown
    }
  } catch {
    return c.json({ error: 'invalid json' }, 400)
  }
  const email = str(body.email).toLowerCase()
  const password = str(body.password)
  const code = str(body.code)
  const deviceName = str(body.deviceName) || '此设备'
  const deviceId = str(body.deviceId) || null
  const deviceFingerprint = str(body.deviceFingerprint) || null
  const nickname = str(body.nickname).trim().slice(0, 24) || email.split('@')[0].slice(0, 24)
  const avatar = typeof body.avatar === 'string' && body.avatar.startsWith('data:image/') ? body.avatar.slice(0, 300_000) : null
  if (!isEmail(email)) return c.json({ error: '邮箱格式不正确' }, 400)
  if (password.length < 8) return c.json({ error: '密码至少 8 位' }, 400)

  const rec = await getLatestEmailCode(c.env.DB, email, 'register')
  if (!rec) return c.json({ error: '请先获取注册验证码' }, 400)
  if (Date.parse(rec.expires_at) < Date.now()) {
    await deleteEmailCodes(c.env.DB, email, 'register')
    return c.json({ error: '验证码已过期,请重新获取' }, 400)
  }
  if (rec.attempts >= 5) return c.json({ error: '验证码尝试次数过多,请重新获取' }, 429)
  if (!(await verifyCode(code, rec.salt, rec.code_hash))) {
    await bumpEmailCodeAttempts(c.env.DB, email, 'register')
    return c.json({ error: '验证码错误' }, 400)
  }
  if (await getUserByEmail(c.env.DB, email)) {
    return c.json({ error: '该邮箱已注册,请直接登录' }, 409)
  }

  const { hash, salt } = await hashPassword(password)
  const userId = 'u_' + randomToken().slice(0, 20)
  const createdAt = nowIso()
  const trialEndsAt = new Date(Date.now() + TRIAL_DAYS * 86_400_000).toISOString()
  await createUser(c.env.DB, {
    id: userId,
    email,
    passwordHash: hash,
    salt,
    nickname,
    avatar,
    createdAt,
    trialEndsAt,
  })
  await deleteEmailCodes(c.env.DB, email, 'register')

  const token = randomToken()
  const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 86_400_000).toISOString()
  await createSession(c.env.DB, { token, userId, deviceId, deviceName, createdAt, expiresAt })
  // v2:绑定设备↔账号,统计活跃用户时按账号去重(跨设备只算 1)
  await linkIdentity(c.env.DB, deviceFingerprint || deviceId || '', userId, createdAt)
  return c.json({
    token,
    user: publicUser({ id: userId, email, activated: 0, trial_ends_at: trialEndsAt, nickname, avatar }),
  })
})

/** 更新昵称/头像(需登录)。avatar 为 data:image URL,上限 300KB。 */
app.post('/api/auth/profile', async (c) => {
  const userId = await resolveUser(c.env, c.req.raw)
  if (!userId) return unauthorized()
  let body: { nickname?: unknown; avatar?: unknown }
  try {
    body = (await c.req.json()) as { nickname?: unknown; avatar?: unknown }
  } catch {
    return c.json({ error: 'invalid json' }, 400)
  }
  const patch: { nickname?: string | null; avatar?: string | null } = {}
  if (body.nickname !== undefined) {
    const n = str(body.nickname).trim().slice(0, 24)
    if (!n) return c.json({ error: '昵称不能为空' }, 400)
    patch.nickname = n
  }
  if (body.avatar !== undefined) {
    if (body.avatar === null || body.avatar === '') {
      patch.avatar = null
    } else if (typeof body.avatar === 'string' && body.avatar.startsWith('data:image/') && body.avatar.length <= 300_000) {
      patch.avatar = body.avatar
    } else {
      return c.json({ error: '头像格式不支持或过大' }, 400)
    }
  }
  await updateUserProfile(c.env.DB, userId, patch)
  const user = await getUserById(c.env.DB, userId)
  if (!user) return unauthorized()
  return c.json({ ok: true, user: publicUser(user) })
})

/** 修改登录邮箱(需登录):旧邮箱码 + 新邮箱码双验证。
 *  成功后仅改 users.email,保留当前会话并吊销其他设备,向旧邮箱发变更通知。 */
app.post('/api/auth/email', async (c) => {
  const userId = await resolveUser(c.env, c.req.raw)
  if (!userId) return unauthorized('请先登录')
  const auth = currentToken(c)
  if (!auth) return c.json({ error: '缺少会话令牌' }, 401)
  let body: { newEmail?: unknown; newCode?: unknown; oldCode?: unknown }
  try {
    body = (await c.req.json()) as { newEmail?: unknown; newCode?: unknown; oldCode?: unknown }
  } catch {
    return c.json({ error: 'invalid json' }, 400)
  }
  const newEmail = str(body.newEmail).toLowerCase()
  const newCode = str(body.newCode)
  const oldCode = str(body.oldCode)
  if (!isEmail(newEmail)) return c.json({ error: '邮箱格式不正确' }, 400)
  if (!newCode || !oldCode) return c.json({ error: '请填写当前邮箱与新邮箱的验证码' }, 400)
  const user = await getUserById(c.env.DB, userId)
  if (!user) return unauthorized()
  const oldEmail = user.email
  if (newEmail === oldEmail) return c.json({ error: '新邮箱不能与当前邮箱相同' }, 400)
  const occupied = await getUserByEmail(c.env.DB, newEmail)
  if (occupied && occupied.id !== userId) return c.json({ error: '该邮箱已注册,请直接登录' }, 409)

  const checks: { email: string; purpose: 'change_old' | 'change_new'; code: string; label: string }[] = [
    { email: oldEmail, purpose: 'change_old', code: oldCode, label: '当前邮箱' },
    { email: newEmail, purpose: 'change_new', code: newCode, label: '新邮箱' },
  ]
  for (const chk of checks) {
    const rec = await getLatestEmailCode(c.env.DB, chk.email, chk.purpose)
    if (!rec) return c.json({ error: `请先获取${chk.label}验证码` }, 400)
    if (Date.parse(rec.expires_at) < Date.now()) {
      await deleteEmailCodes(c.env.DB, chk.email, chk.purpose)
      return c.json({ error: `${chk.label}验证码已过期,请重新获取` }, 400)
    }
    if (rec.attempts >= 5) return c.json({ error: '验证码尝试次数过多,请重新获取' }, 429)
    if (!(await verifyCode(chk.code, rec.salt, rec.code_hash))) {
      await bumpEmailCodeAttempts(c.env.DB, chk.email, chk.purpose)
      return c.json({ error: `${chk.label}验证码错误` }, 400)
    }
  }

  try {
    const results = await c.env.DB.batch([
      updateUserEmailStmt(c.env.DB, userId, newEmail),
      c.env.DB.prepare('DELETE FROM email_codes WHERE email = ? AND purpose = ?').bind(oldEmail, 'change_old'),
      c.env.DB.prepare('DELETE FROM email_codes WHERE email = ? AND purpose = ?').bind(newEmail, 'change_new'),
      c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ? AND token != ?').bind(userId, auth),
    ])
    if (results.some((r) => !r.success)) return c.json({ error: '邮箱修改失败,请重试' }, 500)
  } catch (e) {
    // 并发下唯一索引冲突转 409,其余异常照常抛出
    if (/UNIQUE|constraint/i.test(String(e))) return c.json({ error: '该邮箱已注册,请直接登录' }, 409)
    throw e
  }
  // 变更通知发往旧邮箱,失败不影响主结果
  c.executionCtx?.waitUntil?.(sendEmailChangedNotice(c.env, oldEmail, newEmail))
  const updated = await getUserById(c.env.DB, userId)
  return c.json({ ok: true, user: updated ? publicUser(updated) : null })
})

app.post('/api/auth/login', async (c) => {
  let body: { email?: unknown; password?: unknown; deviceName?: unknown; deviceId?: unknown; deviceFingerprint?: unknown }
  try {
    body = (await c.req.json()) as {
      email?: unknown
      password?: unknown
      deviceName?: unknown
      deviceId?: unknown
      deviceFingerprint?: unknown
    }
  } catch {
    return c.json({ error: 'invalid json' }, 400)
  }
  const email = str(body.email).toLowerCase()
  const password = str(body.password)
  const deviceName = str(body.deviceName) || '此设备'
  const deviceId = str(body.deviceId) || null
  const deviceFingerprint = str(body.deviceFingerprint) || null

  const user = await getUserByEmail(c.env.DB, email)
  if (!user || user.disabled) return c.json({ error: '邮箱或密码错误' }, 401)
  if (!(await verifyPassword(password, user.salt, user.password_hash))) {
    return c.json({ error: '邮箱或密码错误' }, 401)
  }

  // 设备会话治理(不做数量限制):
  // 1) 先清掉该用户已过期的会话;
  // 2) 同 deviceId 重登视为同一台设备,替换旧会话,不新增设备行
  //    (此前 localStorage 被清会生成新 deviceId,同一台电脑被当成新设备,幽灵设备会越积越多);
  // 3) 建新会话 + 绑定设备↔账号(v2 统计口径)。
  // 优化(2026-10-27):以上写操作此前逐条 await(每次一次 D1 往返,叠加代理链路
  // 延迟明显拖慢登录),现合并为一次 DB.batch——batch 内按顺序执行、整体提交,
  // 语义与逐条一致,省去约 3 次子请求往返。语句与 db.ts / admin.ts 中同名助手保持一致。
  const token = randomToken()
  const createdAt = nowIso()
  const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 86_400_000).toISOString()
  const db = c.env.DB
  const writes: D1PreparedStatement[] = [
    // 同 purgeExpiredSessions(db.ts)
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND expires_at <= ?').bind(user.id, createdAt),
  ]
  if (deviceId) {
    // 同 deleteSessionsByDeviceId(db.ts)
    writes.push(
      db.prepare('DELETE FROM sessions WHERE user_id = ? AND device_id = ?').bind(user.id, deviceId),
    )
  }
  writes.push(
    // 同 createSession(db.ts)
    db
      .prepare(
        `INSERT INTO sessions (token, user_id, device_id, device_name, created_at, last_seen_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(token, user.id, deviceId, deviceName, createdAt, createdAt, expiresAt),
  )
  const identity = deviceFingerprint || deviceId || ''
  if (identity) {
    // 同 linkIdentity(admin.ts)
    writes.push(
      db
        .prepare(
          `INSERT INTO identity_links (device, uid, first_seen, last_seen)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(device) DO UPDATE SET uid = excluded.uid, last_seen = excluded.last_seen`,
        )
        .bind(identity, user.id, createdAt, createdAt),
    )
  }
  await db.batch(writes)
  return c.json({ token, user: publicUser(user) })
})

app.post('/api/auth/logout', async (c) => {
  const auth =
    c.req.raw.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() ??
    c.req.raw.headers.get('x-sync-token')?.trim() ??
    null
  if (auth) await deleteSession(c.env.DB, auth)
  return c.json({ ok: true })
})

app.get('/api/auth/devices', async (c) => {
  const userId = await resolveUser(c.env, c.req.raw)
  if (!userId) return unauthorized()
  const auth = currentToken(c)
  const rows = await listSessions(c.env.DB, userId)
  const devices = rows.map((r) => ({
    token: r.token,
    deviceName: r.device_name,
    deviceId: r.device_id,
    createdAt: r.created_at,
    lastSeenAt: r.last_seen_at,
    current: r.token === auth,
  }))
  if (auth) await touchSession(c.env.DB, auth)
  return c.json({ devices })
})

app.post('/api/auth/devices/revoke', async (c) => {
  const userId = await resolveUser(c.env, c.req.raw)
  if (!userId) return unauthorized()
  let body: { token?: unknown }
  try {
    body = (await c.req.json()) as { token?: unknown }
  } catch {
    return c.json({ error: 'invalid json' }, 400)
  }
  const token = str(body.token)
  if (!token) return c.json({ error: '缺少 token' }, 400)
  await revokeSessionForUser(c.env.DB, userId, token)
  return c.json({ ok: true })
})

// 一键解绑除当前设备外的所有会话:用于清理同一台电脑因历史缺陷(deviceId 重生成)
// 被记成多台的幽灵设备,释放设备额度。其他被解绑设备需重新登录。
app.post('/api/auth/devices/revoke-others', async (c) => {
  const userId = await resolveUser(c.env, c.req.raw)
  if (!userId) return unauthorized()
  const auth = currentToken(c)
  if (!auth) return c.json({ error: '缺少会话令牌' }, 401)
  await deleteOtherSessions(c.env.DB, userId, auth)
  return c.json({ ok: true })
})

app.post('/api/auth/password', async (c) => {
  let body: { email?: unknown; password?: unknown; code?: unknown }
  try {
    body = (await c.req.json()) as { email?: unknown; password?: unknown; code?: unknown }
  } catch {
    return c.json({ error: 'invalid json' }, 400)
  }
  const email = str(body.email).toLowerCase()
  const password = str(body.password)
  const code = str(body.code)
  if (!isEmail(email)) return c.json({ error: '邮箱格式不正确' }, 400)
  if (password.length < 8) return c.json({ error: '密码至少 8 位' }, 400)

  const user = await getUserByEmail(c.env.DB, email)
  if (!user) return c.json({ error: '该邮箱未注册' }, 404)

  const rec = await getLatestEmailCode(c.env.DB, email, 'reset')
  if (!rec) return c.json({ error: '请先获取重置验证码' }, 400)
  if (Date.parse(rec.expires_at) < Date.now()) {
    await deleteEmailCodes(c.env.DB, email, 'reset')
    return c.json({ error: '验证码已过期,请重新获取' }, 400)
  }
  if (rec.attempts >= 5) return c.json({ error: '验证码尝试次数过多,请重新获取' }, 429)
  if (!(await verifyCode(code, rec.salt, rec.code_hash))) {
    await bumpEmailCodeAttempts(c.env.DB, email, 'reset')
    return c.json({ error: '验证码错误' }, 400)
  }

  const { hash, salt } = await hashPassword(password)
  await updateUserPassword(c.env.DB, user.id, hash, salt)
  await deleteEmailCodes(c.env.DB, email, 'reset')
  // 改密后所有设备会话立即失效(含本机),强制重新登录
  await deleteAllSessions(c.env.DB, user.id)
  return c.json({ ok: true })
})

app.get('/api/auth/me', async (c) => {
  const userId = await resolveUser(c.env, c.req.raw)
  if (!userId) return unauthorized()
  const user = await getUserById(c.env.DB, userId)
  if (!user) return unauthorized()
  return c.json({
    user: publicUser(user),
    devices: await countSessions(c.env.DB, userId),
  })
})

// ---------------------------------------------------------------------------
// 埋点上报(下载页 + 工具内实时上报)
// 公开接口:无需登录(未注册用户也要能统计访客/点击),靠事件白名单 +
// 单 IP 频控 + 单次批量上限防灌水。写库走 waitUntil,不阻塞客户端。
// ---------------------------------------------------------------------------

const TRACK_WINDOW_MS = 60_000
const TRACK_MAX_PER_WINDOW = 60 // 单设备每分钟最多 60 次上报
const trackBuckets = new Map<string, { n: number; reset: number }>()
function trackAllowed(key: string): boolean {
  const now = Date.now()
  const b = trackBuckets.get(key)
  if (!b || now > b.reset) {
    trackBuckets.set(key, { n: 1, reset: now + TRACK_WINDOW_MS })
    return true
  }
  b.n += 1
  return b.n <= TRACK_MAX_PER_WINDOW
}

// 真实客户端 IP:server.js 已透传 x-client-ip;Cloudflare / 反代头兜底
function realClientIp(c: Context): string {
  return (
    c.req.header('x-client-ip')?.split(',')[0]?.trim() ||
    c.req.header('cf-connecting-ip')?.trim() ||
    c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ||
    'unknown'
  )
}

app.post('/api/track', async (c) => {
  const ip = realClientIp(c)
  let body: { source?: unknown; events?: unknown }
  try {
    body = (await c.req.json()) as { source?: unknown; events?: unknown }
  } catch {
    return c.json({ error: 'invalid json' }, 400)
  }
  const source = body.source === 'app' ? 'app' : 'site'
  const raw = Array.isArray(body.events) ? body.events.slice(0, 50) : []
  const events: EventInput[] = raw.filter(
    (e): e is EventInput =>
      !!e && typeof e === 'object' && ALLOWED_EVENTS.has((e as { event?: unknown }).event as string),
  )
  if (events.length === 0) return c.json({ ok: true, accepted: 0 })
  // 限流键:优先设备标识,其次真实 IP。避免下载站/App 各自经 server.js 共享出口 IP 被误限
  const key = events[0].device || events[0].visitor || ip
  if (!trackAllowed(key)) return c.json({ ok: true, accepted: 0, skipped: true })
  const ts = nowIso()
  const db = c.env.DB
  // 官网来源域名由服务端按请求 Host 判定,不信任客户端传值;App 事件不标域名
  const siteDomain = /^(www\.)?tacco\.online$/i.test(new URL(c.req.url).hostname)
    ? 'tacco.online'
    : 'sync.tuanzhang.site'
  if (source === 'site') {
    for (const e of events) e.domain = siteDomain
  }
  // 下载站下载记录(来自 server.js /download 中转,带真实下载用户 IP)
  const dlEvents = events.filter((e) => e.event === 'site_download')
  if (dlEvents.length) {
    const dlIp = c.req.header('x-real-download-ip')?.split(',')[0]?.trim() || ip
    const dlRecords: Promise<unknown>[] = dlEvents.map((e) =>
      recordSiteDownload(db, e.device || e.visitor || '', dlIp, c.req.header('user-agent') || '', ts, siteDomain),
    )
    await Promise.all(dlRecords).catch((e) => console.error('[track] dl record failed:', e))
  }
  // install 事件补真实 IP(用于下载→安装 24h 归因匹配)
  for (const e of events) {
    if (e.event === 'install') e.ip = ip
  }
  // site_download 只写 site_downloads 表,不进主事件表(避免污染站点统计)
  const mainEvents = events.filter((e) => e.event !== 'site_download')
  const writing = insertEvents(db, source, mainEvents, ts).catch((e) =>
    console.error('[track] insert failed:', e),
  )
  // waitUntil 让响应立即返回;执行上下文不可用时退化为同步等待
  try {
    c.executionCtx?.waitUntil?.(writing)
  } catch {
    await writing
  }
  return c.json({ ok: true, accepted: events.length })
})

// ---------------------------------------------------------------------------
// 后台管理平台:固定管理员账号(单人使用,无注册)
// 账号密码支持 env 覆盖(ADMIN_EMAIL / ADMIN_PASSWORD),默认值即需求指定值。
// 令牌存 admin_sessions 表,12 小时有效,经 X-Admin-Token 头发送。
// ---------------------------------------------------------------------------

const ADMIN_SESSION_HOURS = 12

/** 默认管理员账号(可用 env ADMIN_EMAIL 覆盖)。 */
function defaultAdminEmail(): string {
  return '396770760@qq.com'
}

/** 从 X-Admin-Token / X-Sync-Token / Authorization 取管理令牌并校验会话。 */
async function resolveAdmin(
  env: WorkerEnv,
  request: Request,
): Promise<boolean> {
  const header =
    request.headers.get('x-admin-token')?.trim() ||
    request.headers.get('x-sync-token')?.trim() ||
    request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() ||
    ''
  if (!header) return false
  return Boolean(await getAdminSession(env.DB, header, nowIso()))
}

function adminUnauthorized(): Response {
  return c_json({ error: '未授权或登录已过期' }, 401)
}

// 统一 JSON 响应小工具(避免在 admin 路由里到处写 headers)
function c_json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  })
}

/** 后台统计类响应:含邮箱/激活码等敏感数据,禁止浏览器与中间层缓存。 */
function c_json_private(
  data: unknown,
  status = 200,
  cacheStatus?: 'HIT' | 'MISS',
): Response {
  const headers: Record<string, string> = {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'private, no-store',
  }
  // 仅供后台统计接口观测缓存命中(HIT=未查 D1,MISS=本次查了 D1);不缓存此头。
  if (cacheStatus) headers['X-Admin-Cache'] = cacheStatus
  return new Response(JSON.stringify(data), { status, headers })
}

/** 是否强制刷新(前端点「刷新数据」时带 force=1 或 _t=时间戳)。 */
function isForceRefresh(url: URL): boolean {
  return url.searchParams.get('force') === '1' || url.searchParams.has('_t')
}

app.post('/api/admin/login', async (c) => {
  let body: { email?: unknown; password?: unknown }
  try {
    body = (await c.req.json()) as { email?: unknown; password?: unknown }
  } catch {
    return c.json({ error: 'invalid json' }, 400)
  }
  const email = str(body.email).toLowerCase()
  const password = str(body.password)
  // 期望口令支持 env 覆盖(ADMIN_EMAIL / ADMIN_PASSWORD),默认值即需求指定值
  const expectEmail = (c.env.ADMIN_EMAIL || defaultAdminEmail()).toLowerCase()
  const expectPassword = c.env.ADMIN_PASSWORD || '66666666'
  if (!email || !password || email !== expectEmail || password !== expectPassword) {
    return c.json({ error: '账号或密码错误' }, 401)
  }
  const token = randomToken()
  const now = nowIso()
  const expiresAt = new Date(Date.now() + ADMIN_SESSION_HOURS * 3600_000).toISOString()
  await createAdminSession(c.env.DB, token, now, expiresAt)
  return c.json({ ok: true, token, expiresAt })
})

app.post('/api/admin/logout', async (c) => {
  const token = c.req.header('x-admin-token')?.trim() || c.req.header('x-sync-token')?.trim() || ''
  if (token) await deleteAdminSession(c.env.DB, token)
  return c.json({ ok: true })
})

/** 管理端鉴权:除 login/logout 外的 /api/admin/* 全部要求有效管理会话。 */
app.use('/api/admin/*', async (c, next) => {
  if (c.req.path === '/api/admin/login' || c.req.path === '/api/admin/logout') return next()
  if (!(await resolveAdmin(c.env, c.req.raw))) return adminUnauthorized()
  return next()
})

/**
 * 轻量会话探测:供后台 init / H5 切回前台校验 token 用。
 * 位于鉴权中间件之后——中间件本身已查 admin_sessions 单行完成校验,
 * 此路由直接返回 ok 即可,不再触发 overviewStats 的全表聚合(数据概览的主要放大器)。
 */
app.get('/api/admin/ping', (c) => c.json({ ok: true }))

// ==========================================================================
// 在线客服:用户端无需登录(访客令牌),客服端统一走 /api/admin/* 鉴权中间件。
// 仅海外版调用;国内版代码不含这些接口。
// ==========================================================================

function chatBody(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
}

function chatOf(body: Record<string, unknown>): { kind: 'text' | 'image'; content: string } {
  const kind = body.kind === 'image' ? 'image' : 'text'
  if (kind === 'image') {
    const url = str(body.imageUrl)
    return { kind, content: isChatImageUrl(url) ? url : '' }
  }
  return { kind, content: str(body.text).trim().slice(0, 2000) }
}

/** 用户端 / 客服端共用:解析出当前请求的会话 ID。 */
async function chatSessionId(
  c: { env: WorkerEnv; req: { raw: Request; query: (k: string) => string | undefined } },
  visitorId: unknown,
): Promise<string | null> {
  const userId = await resolveUser(c.env, c.req.raw)
  return sessionIdOf(userId, visitorId)
}

app.post('/api/chat/send', async (c) => {
  await ensureSchema(c.env)
  const body = chatBody(await c.req.json().catch(() => ({})))
  const sid = await chatSessionId(c, body.visitorId)
  if (!sid) return c.json({ error: '访客标识无效,请重装或更新应用' }, 400)
  const { kind, content } = chatOf(body)
  if (!content) return c.json({ error: kind === 'image' ? '图片地址无效' : '消息不能为空' }, 400)
  const userId = await resolveUser(c.env, c.req.raw)
  const emailRow = userId
    ? await c.env.DB.prepare('SELECT email FROM users WHERE id = ?').bind(userId).first<{ email: string }>()
    : null
  const email = str(body.email).trim().slice(0, 120) || emailRow?.email || ''
  await ensureSession(c.env, sid, { userId: userId || '', email, region: str(body.region).slice(0, 20) })
  const { msg, needEmail } = await appendUserMessage(c.env, sid, kind, content)
  if (needEmail) {
    const session = await c.env.DB.prepare('SELECT email, region FROM chat_sessions WHERE id = ?')
      .bind(sid)
      .first<{ email: string; region: string }>()
    const preview = kind === 'image' ? '[图片]' : content.slice(0, 200)
    if (c.executionCtx?.waitUntil) {
      c.executionCtx.waitUntil(
        sendChatNotifyEmail(c.env, {
          sid,
          preview,
          email: session?.email || '',
          region: session?.region || '',
        }),
      )
    }
  }
  return c.json({ ok: true, message: msg })
})

app.get('/api/chat/poll', async (c) => {
  await ensureSchema(c.env)
  const sid = await chatSessionId(c, c.req.query('visitorId'))
  if (!sid) return c.json({ error: '访客标识无效' }, 400)
  const since = int(c.req.query('since'), 0, Number.MAX_SAFE_INTEGER, 0)
  const messages = await pollMessages(c.env, sid, since)
  const unread = await unreadOf(c.env, sid)
  return c.json({ messages, unread })
})

app.get('/api/chat/unread', async (c) => {
  await ensureSchema(c.env)
  const sid = await chatSessionId(c, c.req.query('visitorId'))
  if (!sid) return c.json({ unread: 0, last_agent_at: '' })
  return c.json({
    unread: await unreadOf(c.env, sid),
    last_agent_at: await lastAgentAtOf(c.env, sid),
  })
})

app.post('/api/chat/read', async (c) => {
  await ensureSchema(c.env)
  const body = chatBody(await c.req.json().catch(() => ({})))
  const sid = await chatSessionId(c, body.visitorId)
  if (sid) await markUserRead(c.env, sid)
  return c.json({ ok: true })
})

app.post('/api/chat/upload', async (c) => {
  await ensureSchema(c.env)
  const body = chatBody(await c.req.json().catch(() => ({})))
  const sid = await chatSessionId(c, body.visitorId)
  if (!sid) return c.json({ error: '访客标识无效' }, 400)
  const url = await putChatImage(c.env, sid, str(body.dataUrl))
  if (!url) return c.json({ error: '图片过大或格式不支持(仅 webp/jpeg/png,上限 2MB)' }, 400)
  return c.json({ ok: true, url })
})

// ---- 客服端(admin) ----

app.get('/api/admin/chat/sessions', async (c) => {
  await ensureSchema(c.env)
  return c.json({ sessions: await listChatSessions(c.env) })
})

app.get('/api/admin/chat/user', async (c) => {
  await ensureSchema(c.env)
  const sid = c.req.query('sessionId') || ''
  if (!isValidSessionId(sid)) return c.json({ error: '会话标识无效' }, 400)
  const meta = await getChatSessionMeta(c.env, sid)
  if (!meta) return c.json({ error: '会话不存在' }, 404)
  // 访客会话没有绑定账号,返回明确标记,前端展示为「访客咨询」
  if (!meta.user_id) {
    return c.json({ isVisitor: true, email: meta.email, region: meta.region, user: null })
  }
  const user = await getUserDetailById(c.env.DB, meta.user_id)
  return c.json({ isVisitor: false, email: meta.email, region: meta.region, user })
})

app.get('/api/admin/chat/messages', async (c) => {
  await ensureSchema(c.env)
  const sid = c.req.query('sessionId') || ''
  if (!isValidSessionId(sid)) return c.json({ error: '会话标识无效' }, 400)
  await markAgentRead(c.env, sid)
  const messages = await pollMessages(c.env, sid, int(c.req.query('since'), 0, Number.MAX_SAFE_INTEGER, 0))
  return c.json({ messages })
})

app.post('/api/admin/chat/send', async (c) => {
  await ensureSchema(c.env)
  const body = chatBody(await c.req.json().catch(() => ({})))
  const sid = str(body.sessionId)
  if (!isValidSessionId(sid) || !(await sessionExists(c.env, sid))) {
    return c.json({ error: '会话不存在' }, 404)
  }
  const { kind, content } = chatOf(body)
  if (!content) return c.json({ error: kind === 'image' ? '图片地址无效' : '回复不能为空' }, 400)
  const msg = await appendMessage(c.env, sid, 'agent', kind, content)
  await markAgentRead(c.env, sid)
  return c.json({ ok: true, message: msg })
})

app.post('/api/admin/chat/upload', async (c) => {
  await ensureSchema(c.env)
  const body = chatBody(await c.req.json().catch(() => ({})))
  const sid = str(body.sessionId)
  if (!isValidSessionId(sid)) return c.json({ error: '会话标识无效' }, 400)
  const url = await putChatImage(c.env, sid, str(body.dataUrl))
  if (!url) return c.json({ error: '图片过大或格式不支持(仅 webp/jpeg/png,上限 2MB)' }, 400)
  return c.json({ ok: true, url })
})

// ---- 数据概览 --------------------------------------------------------------

app.get('/api/admin/overview', async (c) => {
  const days = int(c.req.query('days'), 7, 90, 30)
  const force = isForceRefresh(new URL(c.req.url))
  const { data, cached: hit } = await cached('overview', { days }, force, () => overviewStats(c.env.DB, days))
  return c_json_private(data, 200, hit ? 'HIT' : 'MISS')
})

// ---- 服务监控 --------------------------------------------------------------
// 每次请求都实时向 Cloudflare GraphQL Analytics 取最新快照,不做服务端缓存,
// 也不缓存响应,保证后台「刷新数据」按钮拿到的是最新可用数据。
app.get('/api/admin/usage', async (c) => {
  const days = int(c.req.query('days'), 7, 30, 8)
  try {
    const data = await fetchUsage(c.env, days)
    return new Response(JSON.stringify(data), {
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
      },
    })
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    console.error('[usage]', msg)
    return new Response(JSON.stringify({ error: `用量数据读取失败：${msg}` }), {
      status: 502,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
      },
    })
  }
})

// ---- 用户管理 --------------------------------------------------------------

app.get('/api/admin/users', async (c) => {
  const q = str(c.req.query('q')).slice(0, 60)
  const rawStatus = str(c.req.query('status')).slice(0, 20)
  const status: UserStatus | '' = (
    ['member', 'trial', 'churned', 'blacklist'] as const
  ).includes(rawStatus as UserStatus)
    ? (rawStatus as UserStatus)
    : ''
  const page = int(c.req.query('page'), 1, 10_000, 1)
  const pageSize = int(c.req.query('pageSize'), 5, 100, 20)
  const { rows, total } = await listUsers(c.env.DB, {
    q,
    status,
    limit: pageSize,
    offset: (page - 1) * pageSize,
  })
  return c.json({ rows, total, page, pageSize })
})

app.post('/api/admin/users/blacklist', async (c) => {
  let body: { id?: unknown; disabled?: unknown }
  try {
    body = (await c.req.json()) as { id?: unknown; disabled?: unknown }
  } catch {
    return c.json({ error: 'invalid json' }, 400)
  }
  const id = str(body.id)
  const disabled = Boolean(body.disabled)
  if (!id) return c.json({ error: '缺少用户 id' }, 400)
  const changed = await setUserDisabled(c.env.DB, id, disabled)
  if (!changed) return c.json({ error: '用户不存在' }, 404)
  // 拉黑后立即踢掉该用户全部会话,同步与兑换接口随之失效
  if (disabled) await deleteSessionsOfUser(c.env.DB, id)
  await invalidate(['overview', 'stats'])
  return c.json({ ok: true })
})

app.post('/api/admin/users/activate', async (c) => {
  let body: { id?: unknown; activated?: unknown }
  try {
    body = (await c.req.json()) as { id?: unknown; activated?: unknown }
  } catch {
    return c.json({ error: 'invalid json' }, 400)
  }
  const id = str(body.id)
  const activated = body.activated === undefined ? true : Boolean(body.activated)
  if (!id) return c.json({ error: '缺少用户 id' }, 400)
  const changed = await setUserActivated(c.env.DB, id, activated, nowIso())
  if (!changed) return c.json({ error: '用户不存在' }, 404)
  await invalidate(['overview', 'stats'])
  return c.json({ ok: true })
})

// 设为试用过期 / 恢复试用(管理端验证"试用结束"流程用)
app.post('/api/admin/users/trial', async (c) => {
  let body: { id?: unknown; expired?: unknown }
  try {
    body = (await c.req.json()) as { id?: unknown; expired?: unknown }
  } catch {
    return c.json({ error: 'invalid json' }, 400)
  }
  const id = str(body.id)
  const expired = body.expired === undefined ? true : Boolean(body.expired)
  if (!id) return c.json({ error: '缺少用户 id' }, 400)
  const trialEndsIso = expired
    ? new Date(Date.now() - 86_400_000).toISOString() // 昨天过期
    : new Date(Date.now() + TRIAL_DAYS * 86_400_000).toISOString() // 恢复完整试用窗口
  const changed = await setUserTrialEnds(c.env.DB, id, trialEndsIso)
  if (!changed) return c.json({ error: '用户不存在' }, 404)
  await invalidate(['overview', 'stats'])
  return c.json({ ok: true })
})

// ---- 激活码管理 ------------------------------------------------------------

app.get('/api/admin/codes', async (c) => {
  const status = str(c.req.query('status')).slice(0, 20)
  const q = str(c.req.query('q')).slice(0, 60)
  const page = int(c.req.query('page'), 1, 100_000, 1)
  const pageSize = int(c.req.query('pageSize'), 5, 200, 20)
  const force = isForceRefresh(new URL(c.req.url))
  const { data, cached: hit } = await cached(
    'codes',
    { status, q, page, pageSize },
    force,
    () => listActivationCodes(c.env.DB, {
      status,
      q,
      limit: pageSize,
      offset: (page - 1) * pageSize,
    }).then((d) => ({ ...d, page, pageSize })),
  )
  return c_json_private(data, 200, hit ? 'HIT' : 'MISS')
})

app.post('/api/admin/codes', async (c) => {
  let body: {
    count?: unknown
    prefix?: unknown
    length?: unknown
    note?: unknown
    batch?: unknown
  }
  try {
    body = (await c.req.json()) as {
      count?: unknown
      prefix?: unknown
      length?: unknown
      note?: unknown
      batch?: unknown
    }
  } catch {
    return c.json({ error: 'invalid json' }, 400)
  }
  // 单次最多 5000 个:前端已显式校验,这里仍保留服务端上限兜底
  const count = int(body.count, 1, 5000, 10)
  const prefix = (str(body.prefix).slice(0, 8) || 'TK').toUpperCase()
  const length = int(body.length, 4, 24, 10)
  const note = str(body.note).slice(0, 200)
  const batch = str(body.batch).slice(0, 40) || 'B' + Date.now().toString(36).toUpperCase()
  const createdAt = nowIso()
  const seen = new Set<string>()
  const codes: Array<{ code: string; batch: string; note: string; createdAt: string }> = []
  let guard = 0
  while (codes.length < count && guard < count * 8) {
    guard += 1
    const code = `${prefix}-${randomCodeSegment(length)}`
    if (seen.has(code)) continue
    seen.add(code)
    codes.push({ code, batch, note, createdAt })
  }
  const created = await createActivationCodes(c.env.DB, codes)
  await invalidate(['codes', 'overview'])
  return c.json({ ok: true, created, batch, codes: codes.map((x) => x.code) })
})

app.post('/api/admin/codes/issue', async (c) => {
  let body: { codes?: unknown }
  try {
    body = (await c.req.json()) as { codes?: unknown }
  } catch {
    return c.json({ error: 'invalid json' }, 400)
  }
  const codes = Array.isArray(body.codes)
    ? body.codes.filter((x): x is string => typeof x === 'string').slice(0, 5000)
    : []
  if (codes.length === 0) return c.json({ error: '缺少激活码' }, 400)
  const n = await issueActivationCodes(c.env.DB, codes, nowIso())
  await invalidate(['codes', 'overview'])
  return c.json({ ok: true, issued: n })
})

app.post('/api/admin/codes/delete', async (c) => {
  let body: { codes?: unknown }
  try {
    body = (await c.req.json()) as { codes?: unknown }
  } catch {
    return c.json({ error: 'invalid json' }, 400)
  }
  const codes = Array.isArray(body.codes)
    ? body.codes.filter((x): x is string => typeof x === 'string').slice(0, 5000)
    : []
  if (codes.length === 0) return c.json({ error: '缺少激活码' }, 400)
  const n = await deleteActivationCodes(c.env.DB, codes)
  await invalidate(['codes', 'overview'])
  return c.json({ ok: true, deleted: n })
})

// ---- 数据统计(工具内页面 / 站点) -------------------------------------------

app.get('/api/admin/stats', async (c) => {
  const days = int(c.req.query('days'), 7, 90, 30)
  const force = isForceRefresh(new URL(c.req.url))
  const { data, cached: hit } = await cached('stats', { days }, force, async () => {
    const [app, site] = await Promise.all([
      appPageStats(c.env.DB, days),
      siteStats(c.env.DB, days),
    ])
    return { days, app, site }
  })
  return c_json_private(data, 200, hit ? 'HIT' : 'MISS')
})

// ---- 版本记录管理 ----------------------------------------------------------

const ADMIN_RELEASES_SQL =
  'SELECT version, release_date, title, items, created_at FROM release_notes ORDER BY release_date DESC'

app.get('/api/admin/releases', async (c) => {
  const query = async () => {
    const { results } = await c.env.DB.prepare(ADMIN_RELEASES_SQL).all<ReleaseRow>()
    return sortReleasesDesc(results ?? []).map((r) => ({
      version: r.version,
      release_date: r.release_date,
      title: r.title,
      items: parseItems(r.items),
      created_at: r.created_at,
    }))
  }
  let releases
  try {
    releases = await query()
  } catch {
    await applySchema(c.env.DB)
    releases = await query()
  }
  return c.json({ releases })
})

app.post('/api/admin/releases', async (c) => {
  let body: Record<string, unknown>
  try {
    body = (await c.req.json()) as Record<string, unknown>
  } catch {
    return c.json({ error: 'invalid json' }, 400)
  }
  const version = str(body.version).trim().slice(0, 20)
  const releaseDate = str(body.release_date ?? body.date).trim()
  const title = str(body.title).trim().slice(0, 80)
  const items = Array.isArray(body.items)
    ? body.items.filter((x) => typeof x === 'string').slice(0, 20)
    : []
  if (!version || !releaseDate || !title) {
    return c.json({ error: 'version, release_date 和 title 为必填' }, 400)
  }
  if (Number.isNaN(Date.parse(releaseDate))) {
    return c.json({ error: 'release_date 格式应为 YYYY-MM-DD' }, 400)
  }
  await c.env.DB.prepare(
    `INSERT INTO release_notes (version, release_date, title, items, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5)
     ON CONFLICT(version) DO UPDATE SET
       release_date = excluded.release_date,
       title = excluded.title,
       items = excluded.items`,
  )
    .bind(version, releaseDate, title, JSON.stringify(items), nowIso())
    .run()
  return c.json({ ok: true })
})

app.put('/api/admin/releases', async (c) => {
  let body: Record<string, unknown>
  try {
    body = (await c.req.json()) as Record<string, unknown>
  } catch {
    return c.json({ error: 'invalid json' }, 400)
  }
  const version = str(body.version).trim().slice(0, 20)
  const releaseDate = str(body.release_date ?? body.date).trim()
  const title = str(body.title).trim().slice(0, 80)
  const items = Array.isArray(body.items)
    ? body.items.filter((x) => typeof x === 'string').slice(0, 20)
    : []
  if (!version || !releaseDate || !title) {
    return c.json({ error: 'version, release_date 和 title 为必填' }, 400)
  }
  if (Number.isNaN(Date.parse(releaseDate))) {
    return c.json({ error: 'release_date 格式应为 YYYY-MM-DD' }, 400)
  }
  const r = await c.env.DB.prepare(
    `UPDATE release_notes SET release_date = ?, title = ?, items = ? WHERE version = ?`,
  )
    .bind(releaseDate, title, JSON.stringify(items), version)
    .run()
  if (!Number((r.meta as { changes?: number }).changes ?? 0)) {
    return c.json({ error: '版本记录不存在' }, 404)
  }
  return c.json({ ok: true })
})

app.delete('/api/admin/releases', async (c) => {
  const version = str(c.req.query('version')).trim()
  if (!version) return c.json({ error: '缺少 version' }, 400)
  const r = await c.env.DB.prepare('DELETE FROM release_notes WHERE version = ?').bind(version).run()
  if (!Number((r.meta as { changes?: number }).changes ?? 0)) {
    return c.json({ error: '版本记录不存在' }, 404)
  }
  return c.json({ ok: true })
})

// ---- 用户反馈(联系客服) ----------------------------------------------------

app.get('/api/admin/feedback', async (c) => {
  const kind = str(c.req.query('kind'))
  const status = str(c.req.query('status'))
  const limit = int(c.req.query('limit'), 1, 500, 200)
  const where: string[] = []
  const params: string[] = []
  if (kind === 'issue' || kind === 'demand') {
    where.push('kind = ?')
    params.push(kind)
  }
  if (status === 'open' || status === 'done' || status === 'replied') {
    where.push('status = ?')
    params.push(status)
  }
  const sql = `SELECT id, kind, content, user_id, email, app_version, contact_method, status, created_at
     FROM feedback ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY created_at DESC LIMIT ?`
  const stmt = c.env.DB.prepare(sql).bind(...params, limit)
  const { results } = await stmt.all<{
    id: number
    kind: string
    content: string
    user_id: string
    email: string
    app_version: string
    contact_method: string
    status: string
    created_at: string
  }>()
  const items = results ?? []
  // 关联平台回复(支持多轮回复)
  const ids = items.map((f) => f.id)
  const repliesMap = await listFeedbackReplies(c.env.DB, ids)
  const enriched = items.map((f) => ({
    ...f,
    replies: (repliesMap[f.id] ?? []).map((r) => ({ id: r.id, body: r.body, created_at: r.created_at })),
  }))
  return c.json({ items: enriched })
})

app.post('/api/admin/feedback/update', async (c) => {
  let body: { id?: unknown; status?: unknown }
  try {
    body = (await c.req.json()) as { id?: unknown; status?: unknown }
  } catch {
    return c.json({ error: 'invalid json' }, 400)
  }
  const id = int(body.id, 1, Number.MAX_SAFE_INTEGER, 0)
  const status = str(body.status)
  if (!id) return c.json({ error: '缺少 id' }, 400)
  if (status !== 'open' && status !== 'done') return c.json({ error: 'status 仅支持 open/done' }, 400)
  const r = await c.env.DB.prepare('UPDATE feedback SET status = ? WHERE id = ?')
    .bind(status, id)
    .run()
  if (!Number((r.meta as { changes?: number }).changes ?? 0)) {
    return c.json({ error: '反馈不存在' }, 404)
  }
  return c.json({ ok: true })
})

app.delete('/api/admin/feedback', async (c) => {
  const id = int(c.req.query('id'), 1, Number.MAX_SAFE_INTEGER, 0)
  if (!id) return c.json({ error: '缺少 id' }, 400)
  const r = await c.env.DB.prepare('DELETE FROM feedback WHERE id = ?').bind(id).run()
  if (!Number((r.meta as { changes?: number }).changes ?? 0)) {
    return c.json({ error: '反馈不存在' }, 404)
  }
  return c.json({ ok: true })
})

/** 后台回复反馈:状态 open → replied;已处理(done)禁止再回复。回复条数不限。 */
app.post('/api/admin/feedback/reply', async (c) => {
  let body: { id?: unknown; body?: unknown }
  try {
    body = (await c.req.json()) as { id?: unknown; body?: unknown }
  } catch {
    return c.json({ error: 'invalid json' }, 400)
  }
  const id = int(body.id, 1, Number.MAX_SAFE_INTEGER, 0)
  const reply = str(body.body).trim()
  if (!id) return c.json({ error: '缺少 id' }, 400)
  if (!reply) return c.json({ error: '请输入回复内容' }, 400)
  if (reply.length > 2000) return c.json({ error: '回复内容过长' }, 400)
  const row = await c.env.DB.prepare('SELECT id, status FROM feedback WHERE id = ?')
    .bind(id)
    .first<{ id: number; status: string }>()
  if (!row) return c.json({ error: '反馈不存在' }, 404)
  if (row.status === 'done') return c.json({ error: '已处理的反馈不可再回复' }, 409)
  await insertFeedbackReply(c.env.DB, id, reply, nowIso())
  // 有回复但未结案 → 标记为「已回复」
  if (row.status === 'open') {
    await c.env.DB.prepare('UPDATE feedback SET status = ? WHERE id = ?')
      .bind('replied', id)
      .run()
  }
  return c.json({ ok: true })
})

// ---- 客户端:本人反馈历史(登录后可见) ----------------------------------------

app.get('/api/feedback', async (c) => {
  const userId = await resolveUser(c.env, c.req.raw)
  if (!userId) return c.json({ error: '请先登录' }, 401)
  const { results } = await c.env.DB.prepare(
    `SELECT id, kind, content, status, created_at, last_read_at
       FROM feedback WHERE user_id = ? ORDER BY created_at DESC LIMIT 200`,
  )
    .bind(userId)
    .all<{
      id: number
      kind: string
      content: string
      status: string
      created_at: string
      last_read_at: string
    }>()
  const items = results ?? []
  const ids = items.map((f) => f.id)
  const repliesMap = await listFeedbackReplies(c.env.DB, ids)
  const enriched = items.map((f) => {
    const replies = (repliesMap[f.id] ?? []).map((r) => ({
      id: r.id,
      body: r.body,
      created_at: r.created_at,
    }))
    const maxReplyAt = replies.reduce(
      (m, r) => (r.created_at > m ? r.created_at : m),
      '',
    )
    const unread =
      replies.length > 0 &&
      (f.last_read_at === '' || (maxReplyAt !== '' && maxReplyAt > f.last_read_at))
    return { ...f, replies, unread }
  })
  return c.json({ items: enriched })
})

/** 查看历史记录后标记本人全部反馈为已读。 */
app.post('/api/feedback/read', async (c) => {
  const userId = await resolveUser(c.env, c.req.raw)
  if (!userId) return c.json({ error: '请先登录' }, 401)
  await markFeedbackRead(c.env.DB, userId, nowIso())
  return c.json({ ok: true })
})

// ---- 激活码兑换(客户端调用,需登录) ------------------------------------------

app.post('/api/activation/redeem', async (c) => {
  const userId = await resolveUser(c.env, c.req.raw)
  if (!userId) return unauthorized()
  let body: { code?: unknown }
  try {
    body = (await c.req.json()) as { code?: unknown }
  } catch {
    return c.json({ error: 'invalid json' }, 400)
  }
  const code = str(body.code).trim().toUpperCase().slice(0, 40)
  if (!code) return c.json({ error: '请输入激活码' }, 400)
  const result = await redeemActivationCode(c.env.DB, code, userId, nowIso())
  if (!result.ok) {
    return c.json({ error: result.error }, result.status === 404 ? 404 : 409)
  }
  return c.json({ ok: true, activated: true })
})

// ---- Dodo 支付(海外用户):建单 / webhook 发码 / 状态轮询 --------------------

/** 创建支付会话。仅登录用户可发起:支付成功后 webhook 需要 user_id 自动激活。 */
app.post('/api/pay/dodo/checkout', async (c) => {
  const userId = await resolveUser(c.env, c.req.raw)
  if (!userId) return unauthorized()
  const user = await getUserById(c.env.DB, userId)
  if (!user) return unauthorized()
  const result = await createCheckout(c.env, userId, user.email)
  if (!result.ok) return c.json({ error: result.error }, result.status as 400 | 401 | 403 | 404 | 409 | 500 | 502 | 503)
  return c.json({ ok: true, checkoutUrl: result.checkoutUrl, orderId: result.orderId, sessionId: result.sessionId })
})

/**
 * Webhook 回调。路径 /api/pay/dodo/webhook-test 为测试模式,正式模式另配 /webhook。
 * 必须用原始 body 验签,不可先 JSON 解析再序列化。
 */
async function runDodoWebhook(c: Context<{ Bindings: WorkerEnv }>) {
  const raw = await c.req.raw.text()
  const signed = await verifyWebhook(
    raw,
    {
      id: c.req.header('webhook-id') || '',
      signature: c.req.header('webhook-signature') || '',
      timestamp: c.req.header('webhook-timestamp') || '',
    },
    c.env.DODO_WEBHOOK_SECRET || '',
  )
  if (!signed.ok) return c.json({ error: signed.error }, 401)
  let payload: unknown
  try {
    payload = JSON.parse(raw)
  } catch {
    return c.json({ error: 'invalid json' }, 400)
  }
  const ev = parseSucceededEvent(payload, c.req.header('webhook-id') || '')
  if (!ev) return c.json({ received: true, ignored: true }) // 非 payment.succeeded 直接确认
  const result = await handleSucceeded(c.env, ev, nowIso())
  if (!result.ok) return c.json({ error: result.error }, result.status as 400 | 404 | 500)
  return c.json({ received: true, ...result })
}

app.post('/api/pay/dodo/webhook-test', (c) => runDodoWebhook(c))
app.post('/api/pay/dodo/webhook', (c) => runDodoWebhook(c))

/** 前端回跳后轮询支付状态:确认激活后刷新本地登录态。 */
app.get('/api/pay/dodo/status', async (c) => {
  const userId = await resolveUser(c.env, c.req.raw)
  if (!userId) return unauthorized()
  const orderId = str(c.req.query('orderId')).slice(0, 60)
  if (!orderId) return c.json({ error: '缺少 orderId' }, 400)
  const status = await getOrderStatus(c.env, userId, orderId)
  if (!status) return c.json({ error: '订单不存在' }, 404)
  return c.json({ ok: true, ...status })
})

// ---- 用户反馈(联系客服):公开提交,已登录自动带上账号身份 -------------------

app.post('/api/feedback', async (c) => {
  let body: { kind?: unknown; content?: unknown; app_version?: unknown; contact_method?: unknown }
  try {
    body = (await c.req.json()) as {
      kind?: unknown
      content?: unknown
      app_version?: unknown
      contact_method?: unknown
    }
  } catch {
    return c.json({ error: 'invalid json' }, 400)
  }
  const kind = str(body.kind) === 'demand' ? 'demand' : 'issue'
  const content = str(body.content).trim()
  if (!content) return c.json({ error: '请填写反馈内容' }, 400)
  if (content.length > 1000) return c.json({ error: '反馈内容请控制在 1000 字以内' }, 400)
  const appVersion = str(body.app_version).slice(0, 20)
  const contactMethod = str(body.contact_method).trim().slice(0, 60)
  const ip =
    c.req.header('cf-connecting-ip')?.trim() ||
    c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ||
    ''
  // 轻量防滥用:同一 IP 10 分钟内最多 5 条
  if (ip) {
    const since = new Date(Date.now() - 10 * 60_000).toISOString()
    const recent = await c.env.DB.prepare(
      'SELECT COUNT(*) AS n FROM feedback WHERE ip = ? AND created_at > ?',
    )
      .bind(ip, since)
      .first<{ n: number }>()
    if ((recent?.n ?? 0) >= 5) return c.json({ error: '提交太频繁,请稍后再试' }, 429)
  }
  // 已登录则关联账号(便于回访),未登录匿名提交
  let email = ''
  let userId = ''
  try {
    const uid = await resolveUser(c.env, c.req.raw)
    if (uid) {
      userId = uid
      const row = await c.env.DB.prepare('SELECT email FROM users WHERE id = ?')
        .bind(uid)
        .first<{ email: string }>()
      email = row?.email ?? ''
    }
  } catch {
    // 匿名提交不受影响
  }
  await c.env.DB.prepare(
    `INSERT INTO feedback (kind, content, user_id, email, app_version, ip, contact_method, status, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'open', ?8)`,
  )
    .bind(kind, content, userId, email, appVersion, ip, contactMethod, nowIso())
    .run()
  return c.json({ ok: true })
})

// ---------------------------------------------------------------------------
// 非 /api 路径:代理官网下载页,让 todobar.tuanzhang.site 直接打开下载落地页
//
// 性能说明(2026-11-04):
// 直连回源每次 3~6s,偶发 Cloudflare 522(回源超时),严重拖累搜索引擎抓取。
// 这里给整站加边缘缓存:命中边缘时 ~几十毫秒;上游故障时回退到缓存副本;
// 缓存也拿不到才返回 503(而不是让 CF 抛 522)。HTML 短 TTL 保证发版及时可见。
// ---------------------------------------------------------------------------

const SITE_UPSTREAM = 'https://todobar-app.app.workbuddy.host'
const SITE_TTL_PAGE = 300 // 页面/文本类:5 分钟
const SITE_TTL_VERSION = 60 // version.json:版本判定需较快生效,短缓存 + 过期 stale 兜底
const SITE_TTL_ASSET = 86400 // 图片/字体/安装包等:1 天
const SITE_UPSTREAM_TIMEOUT_MS = 8000

function siteCacheTtl(pathname: string): number {
  const p = pathname.toLowerCase()
  if (p === '/version.json') return SITE_TTL_VERSION
  if (
    p === '/' ||
    p.endsWith('/') ||
    p.endsWith('.html') ||
    p.endsWith('.json') ||
    p.endsWith('.xml') ||
    p.endsWith('.txt')
  ) {
    return SITE_TTL_PAGE
  }
  return SITE_TTL_ASSET
}

/**
 * 逐跳回源下载站。
 *
 * 上游 WorkBuddy 网关校验完 ?sharecode= 之后,会把该参数从 query 中剥离再交给
 * server.js,所以 server.js 生成的 302 Location 里没有分享码。若交给 fetch 自动
 * 跟随,下一跳就会因缺码被网关 403「链接不完整」拦下,访客点「下载安装包」拿到
 * 的其实是一段 HTML —— 浏览器按 text/html 的 MIME 把文件存成 tacco-setup.html。
 *
 * 因此这里手动跟随重定向,并在每一跳重新注入分享码;同时移除只在归因中转跳
 * 使用的 d 参数,让安装包 URL 稳定、可命中边缘缓存(否则每次都要回源 40MB)。
 */
async function fetchSiteUpstream(target: string, shareCode: string): Promise<Response> {
  const upstreamOrigin = new URL(SITE_UPSTREAM).origin
  let current = target
  let response: Response = new Response(null, { status: 502 })
  for (let hop = 0; hop < 4; hop++) {
    const u = new URL(current)
    // /download/ 是归因中转:必须每次真实回源让 server.js 记 site_download,禁止缓存
    const isTrackHop = u.pathname.toLowerCase().startsWith('/download/')
    const ttl = isTrackHop ? 0 : siteCacheTtl(u.pathname)
    response = await fetch(current, {
      redirect: 'manual',
      signal: AbortSignal.timeout(SITE_UPSTREAM_TIMEOUT_MS),
      cf: {
        cacheEverything: true,
        cacheTtl: ttl,
        cacheTtlByStatus: { '200-299': ttl, '301-302': 0, '404': 60, '500-599': 0 },
      },
    } as RequestInit)
    const location = response.headers.get('location')
    if (response.status < 300 || response.status >= 400 || !location) break
    const next = new URL(location, current)
    // 只允许继续访问上游站点,避免被重定向带到外部域名
    if (next.origin !== upstreamOrigin) break
    next.searchParams.delete('d')
    if (shareCode && !next.searchParams.has('sharecode')) {
      next.searchParams.set('sharecode', shareCode)
    }
    current = next.toString()
  }
  return response
}

/** version.json 里的安装包 URL 若仍指向平台裸域(会被分享网关 403、让安装包装成 .html),
 *  实时改写为当前自有域,让 0.4.65+ 的应用内「检查更新→下载→覆盖安装」全链路走自有域。
 *  注意:0.4.64 请求的是裸域、根本到不了本 Worker,无法被此逻辑拯救,需手动覆盖安装一次。 */
export function rewriteVersionJsonUrl(text: string, origin: string): string {
  try {
    const data = JSON.parse(text) as { url?: string }
    if (typeof data.url === 'string' && data.url.startsWith(SITE_UPSTREAM)) {
      data.url = origin + data.url.slice(SITE_UPSTREAM.length)
      return JSON.stringify(data)
    }
  } catch {
    /* 非 JSON 或解析失败,原样返回 */
  }
  return text
}

/** R2 链路专用:无条件把 version.json 安装包 URL 的 origin 换成请求域。
 *  与 rewriteVersionJsonUrl 的区别——R2 上存的 version.json url 已是自有域(sync),
 *  旧函数"只在裸域时改写"的条件不匹配,导致 todobar 域拿到 sync 域的 URL。
 *  此函数让两个自定义域各自返回本域 URL,自包含;仅替换 origin,保留 path/query。 */
export function rewriteVersionJsonUrlForR2(text: string, origin: string): string {
  try {
    const data = JSON.parse(text) as { url?: string }
    if (typeof data.url === 'string' && /^https?:\/\//.test(data.url)) {
      const parsed = new URL(data.url)
      data.url = origin + parsed.pathname + parsed.search + parsed.hash
      return JSON.stringify(data)
    }
  } catch {
    /* 非 JSON、非法 URL 或解析失败,原样返回 */
  }
  return text
}

// ===== 自有 R2 静态托管(USE_R2_STATIC=true 时启用) =====
// 非 /api/ 请求直接读自有 R2 桶,彻底不回源平台分享域 → 平台换码/故障与本站无关。

/** URL 路径 → R2 对象 key。根目录指首页;后台深链回退到 admin/index.html(SPA);防目录穿越。 */
export function r2KeyOf(pathname: string): string | null {
  let p: string
  try {
    p = decodeURIComponent(pathname)
  } catch {
    return null
  }
  if (p === '/' || p === '') return 'index.html'
  p = p.replace(/^\/+/, '')
  if (p.includes('..') || p.includes('\\')) return null
  // 后台管理是 hash 路由的单页应用,任何 /admin... 路径都回退到同一个 index.html
  if (p === 'admin' || p.startsWith('admin/')) return 'admin/index.html'
  // 常见 SPA/静态站约定:以 / 结尾或无名扩展名的路径补 index.html
  if (p.endsWith('/')) return `${p}index.html`
  if (!/\.[a-z0-9]+$/i.test(p)) return `${p}/index.html`
  return p
}

/** 按扩展名给静态对象补 content-type;wrangler 上传时只存主 MIME,charset 在此补。 */
export function r2ContentType(key: string): string {
  const ext = key.slice(key.lastIndexOf('.')).toLowerCase()
  const map: Record<string, string> = {
    '.html': 'text/html; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.xml': 'application/xml; charset=utf-8',
    '.txt': 'text/plain; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.webp': 'image/webp',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.ico': 'image/x-icon',
    '.svg': 'image/svg+xml',
    '.exe': 'application/octet-stream',
    '.dmg': 'application/octet-stream',
  }
  return map[ext] || 'application/octet-stream'
}

const R2_404_HTML =
  '<!doctype html><meta charset="utf-8"><title>Tacco</title><h1>页面不存在</h1><p>你访问的页面不存在，请返回 <a href="/">首页</a>。</p>'

/** 下载归因中转:复用 server.js 的口径——记 site_downloads 后 302 到真实安装包。
 *  迁移后 server.js 不再参与,这里在 Worker 内直接写 D1,少一跳、归因不丢。 */
async function handleR2Download(
  request: Request,
  pathname: string,
  search: string,
  env: WorkerEnv,
  ctx: ExecutionContext,
): Promise<Response> {
  const file = decodeURIComponent(pathname.slice('/download/'.length))
  // 仅放行命名规范的安装包,防目录穿越(与 server.js 同一规则)
  // 同时放行 Tacco-setup.exe(连字符) 与 Tacco_0.4.81_aarch64.dmg(下划线) 两种命名
  if (!/^Tacco[-_][\w.\-]+\.(exe|dmg)$/i.test(file) || file.includes('..') || file.includes('/')) {
    return new Response('Not Found', { status: 404 })
  }
  const url = new URL(request.url)
  const device = url.searchParams.get('d') || ''
  const ip =
    request.headers.get('cf-connecting-ip')?.trim() ||
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    'unknown'
  const ua = request.headers.get('user-agent') || ''
  const domain = /^(www\.)?tacco\.online$/i.test(url.hostname.toLowerCase())
    ? 'tacco.online'
    : 'sync.tuanzhang.site'
  // waitUntil 异步落库,绝不阻塞下载;失败仅记日志
  ctx.waitUntil(
    recordSiteDownload(env.DB, device, ip, ua, nowIso(), domain).catch((e) =>
      console.error('[r2] site_download record failed:', e),
    ),
  )
  const target = '/' + file + search
  // no-store:归因中转每次都真实命中,不被边缘缓存跳过
  return new Response(null, { status: 302, headers: { location: target, 'cache-control': 'no-store' } })
}

async function serveR2(
  request: Request,
  pathname: string,
  search: string,
  env: WorkerEnv,
  ctx: ExecutionContext,
): Promise<Response> {
  // 新国际站 tacco.online 的页面/静态资源读 intl/ 前缀;
  // 安装包(.exe/.dmg)与下载中转两域共用同一份 R2 文件,绝不加前缀。
  const hostLower = new URL(request.url).hostname.toLowerCase()
  const isIntl = /^(www\.)?tacco\.online$/.test(hostLower)
  // 下载归因中转优先处理
  if (pathname.toLowerCase().startsWith('/download/')) {
    return handleR2Download(request, pathname, search, env, ctx)
  }

  let key = r2KeyOf(pathname)
  if (!key) {
    return new Response(R2_404_HTML, { status: 404, headers: { 'content-type': 'text/html; charset=utf-8' } })
  }
  const isInstaller = /\.(exe|dmg)$/i.test(key)
  if (isIntl && !isInstaller && pathname.toLowerCase() !== '/version.json') {
    key = 'intl/' + key
  }

  const ttl = siteCacheTtl(pathname)
  const baseHeaders = () => {
    const h = new Headers()
    h.set('content-type', r2ContentType(key))
    h.set('access-control-allow-origin', '*')
    h.set('cache-control', `public, max-age=${ttl}`)
    h.set('x-served-by', 'r2')
    return h
  }

  try {
    // Range 请求(安装包断点续传 / 下载器分片):R2 原生支持 range 读取
    const range = request.headers.get('range')
    if (range && request.method === 'GET') {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim())
      if (m) {
        const head = await env.SITE.head(key)
        if (head) {
          const total = head.size
          let start: number
          let end: number
          if (m[1] === '' && m[2] !== '') {
            // bytes=-N:最后 N 字节
            const suffix = Math.min(Number(m[2]), total)
            start = total - suffix
            end = total - 1
          } else {
            start = Number(m[1]) || 0
            end = m[2] ? Math.min(Number(m[2]), total - 1) : total - 1
          }
          if (start <= end && start < total) {
            const obj = await env.SITE.get(key, { range: { offset: start, length: end - start + 1 } })
            if (obj) {
              const h = baseHeaders()
              h.set('content-range', `bytes ${start}-${end}/${total}`)
              h.set('accept-ranges', 'bytes')
              h.set('content-length', String(end - start + 1))
              return new Response((obj as R2ObjectBody).body, { status: 206, headers: h })
            }
          }
          // 范围越界:按 HTTP 规范返回 416
          const h416 = baseHeaders()
          h416.set('content-range', `bytes */${total}`)
          return new Response(null, { status: 416, headers: h416 })
        }
      }
    }

    const obj = await env.SITE.get(key)
    if (!obj) {
      // SPA 兜底:对齐原 server.js,未知「页面」路径返回首页(下载页)。
      // 但安装包/资源类缺失必须返回真 404 —— 否则浏览器会把 404 的 HTML
      // 当安装包存成 .html,重演历史事故。这也比原 server.js 一视同仁兜底更安全。
      const isInstaller = /\.(exe|dmg)$/i.test(key)
      const isAsset = /\.(webp|png|jpe?g|css|js|ico|svg|xml|txt)$/i.test(key)
      if (!isInstaller && !isAsset) {
        const home = await env.SITE.get(isIntl ? 'intl/index.html' : 'index.html')
        if (home) {
          const h = baseHeaders()
          h.set('content-type', 'text/html; charset=utf-8')
          h.set('content-length', String(home.size))
          return new Response((home as R2ObjectBody).body, { headers: h })
        }
      }
      // 安装包/资源缺失:返回纯文本真 404,绝不吐 HTML —— 浏览器/下载器不会把
      // text/plain 的 404 误当安装包存成 .exe.html,彻底堵死历史"下载变 .html"事故。
      if (isInstaller || isAsset) {
        return new Response('Not Found', {
          status: 404,
          headers: { 'content-type': 'text/plain; charset=utf-8', 'x-served-by': 'r2' },
        })
      }
      return new Response(R2_404_HTML, {
        status: 404,
        headers: { 'content-type': 'text/html; charset=utf-8', 'x-served-by': 'r2' },
      })
    }

    const h = baseHeaders()
    // version.json 的安装包 URL 按当前自有域实时改写(两个自定义域各自返回本域 URL)。
    // R2 上存的 url 已是 sync 自有域,旧 rewriteVersionJsonUrl 只认裸域故不匹配,
    // 必须用 ForR2 版本无条件替换 origin,否则 todobar 域会拿到 sync 域的 URL。
    if (pathname.toLowerCase() === '/version.json') {
      const text = await obj.text()
      const rewritten = rewriteVersionJsonUrlForR2(text, new URL(request.url).origin)
      h.delete('content-length')
      return new Response(rewritten, { headers: h })
    }

    h.set('accept-ranges', 'bytes')
    h.set('content-length', String(obj.size))
    if (obj.size === 0) return new Response(null, { headers: h })
    return new Response((obj as R2ObjectBody).body, { headers: h })
  } catch (e) {
    console.error('[r2] serveR2 failed:', e)
    return new Response(
      '<!doctype html><meta charset="utf-8"><title>Tacco</title><h1>页面暂时无法访问</h1><p>官网正在恢复中，请稍后刷新重试。</p>',
      { status: 503, headers: { 'content-type': 'text/html; charset=utf-8', 'retry-after': '60' } },
    )
  }
}

async function proxySite(
  request: Request,
  pathname: string,
  search: string,
  ctx: ExecutionContext,
  shareCode = '',
): Promise<Response> {
  // 上游 WorkBuddy 站点网关强制校验 ?sharecode=,裸回源会被 403「链接不完整」拦截。
  // 自定义域(sync / todobar.tuanzhang.site)的访客不会带这个参数,故统一在回源时注入,
  // 覆盖下载页、安装包、后台 SPA、version.json 等所有非 /api/ 请求。
  // 保留原始查询串(如 ?v=0.4.64);已自带 sharecode 时不重复追加。
  const hasShareCode = /(?:^|[?&])sharecode=/i.test(search)
  const target =
    SITE_UPSTREAM + pathname + search +
    (shareCode && !hasShareCode
      ? `${search ? '&' : '?'}sharecode=${encodeURIComponent(shareCode)}`
      : '')
  // /download/ 是归因中转,不写缓存副本,保证每次点击都回源记一次 site_download
  const isTrackPath = pathname.toLowerCase().startsWith('/download/')
  const ttl = isTrackPath ? 0 : siteCacheTtl(pathname)
  const cache = caches.default
  // 缓存键忽略 query(除版本号外无业务含义),避免 ?v= 把缓存打散
  const cacheKey = new Request(`${SITE_UPSTREAM}${pathname}`, { method: 'GET' })

  try {
    const upstream = await fetchSiteUpstream(target, shareCode)
    const headers = new Headers(upstream.headers)
    headers.set('access-control-allow-origin', '*')
    headers.set('x-site-cache', upstream.headers.get('cf-cache-status') || 'MISS')
    const body = await upstream.arrayBuffer()
    // version.json 的安装包 URL 按当前自有域实时改写:线上主站那份 url 仍指向平台裸域,
    // 原样透传会让 0.4.65+ 应用内下载撞 403、把安装包存成 .html。改写只在返回前做,
    // Cache API 仍存原始 body(见下),两个自有域共享缓存也不会串味。
    const isVersionJson = pathname.toLowerCase() === '/version.json'
    let outBody: ArrayBuffer = body
    if (isVersionJson && upstream.ok) {
      const rewritten = rewriteVersionJsonUrl(
        new TextDecoder().decode(body),
        new URL(request.url).origin,
      )
      outBody = new TextEncoder().encode(rewritten).buffer as ArrayBuffer
      // 改写后字节长度变化,原始 content-length / content-encoding 已失效,必须移除
      headers.delete('content-length')
      headers.delete('content-encoding')
    }
    const out = new Response(outBody, { status: upstream.status, headers })
    // 写入 Cache API 作为上游故障时的兜底副本(仅成功的 GET);version.json 存原始 body
    if (upstream.ok && request.method === 'GET' && ttl > 0) {
      const forCache = new Response(body, {
        status: upstream.status,
        headers: {
          'content-type': headers.get('content-type') || 'application/octet-stream',
          'cache-control': `public, max-age=${ttl}`,
          'access-control-allow-origin': '*',
        },
      })
      ctx.waitUntil(cache.put(cacheKey, forCache).catch(() => {}))
    }
    return out
  } catch {
    // 上游超时/报错:优先返回缓存副本(即使已过期),避免 522
    const stale = await cache.match(cacheKey)
    if (stale) {
      const h = new Headers(stale.headers)
      h.set('x-site-cache', 'STALE')
      if (pathname.toLowerCase() === '/version.json') {
        // 降级副本同样是原始 body,按当前域改写后再返回,避免裸域 url 漏出
        const rewritten = rewriteVersionJsonUrl(await stale.text(), new URL(request.url).origin)
        h.delete('content-length')
        h.delete('content-encoding')
        return new Response(rewritten, { status: 200, headers: h })
      }
      return new Response(stale.body, { status: 200, headers: h })
    }
    return new Response(
      '<!doctype html><meta charset="utf-8"><title>Tacco</title><h1>页面暂时无法访问</h1><p>官网正在恢复中,请稍后刷新重试。</p>',
      {
        status: 503,
        headers: { 'content-type': 'text/html; charset=utf-8', 'retry-after': '60' },
      },
    )
  }
}

export default {
  async fetch(request: Request, env: WorkerEnv, ctx: ExecutionContext) {
    const url = new URL(request.url)
    // www.tacco.online 301 归一到主域,避免新旧域重复内容分散权重
    if (url.hostname.toLowerCase() === 'www.tacco.online') {
      url.hostname = 'tacco.online'
      return Response.redirect(url.toString(), 301)
    }
    // 自定义域名上的非 API 请求 = 下载站/后台/静态资源。
    // 默认读自有 R2(根治平台分享码 403);USE_R2_STATIC=false 时回退旧的回源平台域链路。
    if (!url.pathname.startsWith('/api/')) {
      return USE_R2_STATIC
        ? serveR2(request, url.pathname, url.search, env, ctx)
        : proxySite(request, url.pathname, url.search, ctx, env.SITE_SHARECODE || '')
    }
    // 首个请求同步补好表结构,确保后续 upsert 不再因缺列而 422。
    try {
      await ensureSchema(env)
    } catch {
      // 建表失败不阻断请求,POST 内部还有一次补列重试兜底
    }
    return app.fetch(request, env, ctx)
  },
}
