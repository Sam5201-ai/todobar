/**
 * Dodo Payments 支付 → 自动发码激活(海外用户)。
 *
 * 设计要点:
 * - 国内用户仍走链动小铺激活码手动兑换(activation/redeem),本模块完全不介入;
 * - 海外用户由前端调 createCheckout 建单 → 系统浏览器支付 → Dodo 推 payment.succeeded
 *   → handleWebhook 验签 + 幂等 → 从指定 batch 原子取一个 unissued 码 → 绑定用户并激活;
 * - 全程密钥只在 Worker 侧,前端拿到的只有一次性 checkout_url;
 * - 订单 status 的条件更新(pending→paid)是防重复发码的第二道闸,webhook 幂等账本是第一道。
 */
import type { D1Database } from '@cloudflare/workers-types'

export type DodoEnv = {
  DB: D1Database
  DODO_API_KEY?: string
  DODO_PRODUCT_ID?: string
  DODO_WEBHOOK_SECRET?: string
  /** 发码批次。测试用 DODO-TEST-2026,正式用 DODO-LIFETIME-2026。 */
  DODO_CODE_BATCH?: string
  /** 可选:覆盖 API base。默认按 key 前缀自动选(test/live)。 */
  DODO_API_BASE?: string
  /** 支付完成后的回跳页。 */
  DODO_RETURN_URL?: string
}

const DEFAULT_RETURN_URL = 'https://sync.tuanzhang.site/'
const DEFAULT_BATCH = 'DODO-TEST-2026'
const WEBHOOK_TOLERANCE_SEC = 300

export type CheckoutResult =
  | { ok: true; sessionId: string; checkoutUrl: string; orderId: string }
  | { ok: false; error: string; status: number }

/** 按 API key 前缀选 base URL;可用 env 覆盖。正式域是 live.dodopayments.com,不是 dodopayments.com。 */
function apiBase(env: DodoEnv): string {
  if (env.DODO_API_BASE) return env.DODO_API_BASE.replace(/\/$/, '')
  return (env.DODO_API_KEY || '').startsWith('dodo_test_')
    ? 'https://test.dodopayments.com'
    : 'https://live.dodopayments.com'
}

/** 生成简短订单号(不含用户信息,仅用于日志/后台检索)。 */
function genOrderId(): string {
  const t = Date.now().toString(36).toUpperCase()
  const r = Array.from(crypto.getRandomValues(new Uint8Array(4)))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase()
  return `DODO-${t}-${r}`
}

/**
 * 创建一次性支付会话并落 pending 订单。
 * 需登录由路由层保证;userEmail 用于收银台预填,避免用户重复输入。
 */
export async function createCheckout(
  env: DodoEnv,
  userId: string,
  userEmail: string,
): Promise<CheckoutResult> {
  const apiKey = env.DODO_API_KEY || ''
  const productId = env.DODO_PRODUCT_ID || ''
  if (!apiKey || !productId) {
    return { ok: false, error: '支付未配置' , status: 503 }
  }
  const orderId = genOrderId()
  const body = {
    product_cart: [{ product_id: productId, quantity: 1 }],
    customer: { email: userEmail },
    return_url: env.DODO_RETURN_URL || DEFAULT_RETURN_URL,
    // metadata 会随 payment 一起进入 webhook payload,作为 session_id 之外的冗余关联。
    metadata: { order_id: orderId, user_id: userId },
  }
  let resp: Response
  try {
    resp = await fetch(`${apiBase(env)}/checkouts`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    })
  } catch (e) {
    return { ok: false, error: `支付服务不可达:${e instanceof Error ? e.message : String(e)}`, status: 502 }
  }
  if (!resp.ok) {
    const detail = await resp.text().catch(() => '')
    return { ok: false, error: `支付下单失败(${resp.status}):${detail.slice(0, 200)}`, status: 502 }
  }
  const json = (await resp.json()) as { session_id?: string; checkout_url?: string }
  if (!json.session_id || !json.checkout_url) {
    return { ok: false, error: '支付返回缺少 session_id / checkout_url', status: 502 }
  }
  const now = new Date().toISOString()
  await env.DB.prepare(
    `INSERT INTO dodo_orders (session_id, order_id, user_id, product_id, status, created_at)
     VALUES (?1, ?2, ?3, ?4, 'pending', ?5)
     ON CONFLICT(session_id) DO NOTHING`,
  )
    .bind(json.session_id, orderId, userId, productId, now)
    .run()
  return { ok: true, sessionId: json.session_id, checkoutUrl: json.checkout_url, orderId }
}

/**
 * Standard Webhooks 验签:
 * signed = `${webhook-id}.${webhook-timestamp}.${rawBody}`
 * key = base64decode(secret 去掉 whsec_ 前缀)
 * sig = base64(HMAC-SHA256(key, signed))
 * header 形如 `v1,<sig> v1,<sig2>`,任一匹配且时间戳在容差内即通过。
 */
export async function verifyWebhook(
  rawBody: string,
  headers: { id: string; signature: string; timestamp: string },
  secret: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!secret) return { ok: false, error: 'WEBHOOK_SECRET 未配置' }
  if (!headers.id || !headers.signature || !headers.timestamp) {
    return { ok: false, error: '缺少 webhook 签名头' }
  }
  const ts = Number(headers.timestamp)
  if (!Number.isFinite(ts) || Math.abs(Date.now() / 1000 - ts) > WEBHOOK_TOLERANCE_SEC) {
    return { ok: false, error: 'webhook 时间戳超窗' }
  }
  try {
    const b64 = secret.startsWith('whsec_') ? secret.slice(6) : secret
    const bin = atob(b64)
    const keyBytes = Uint8Array.from(bin, (ch) => ch.charCodeAt(0))
    const key = await crypto.subtle.importKey(
      'raw',
      keyBytes,
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    )
    const signed = `${headers.id}.${headers.timestamp}.${rawBody}`
    const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(signed))
    const expected = btoa(String.fromCharCode(...new Uint8Array(sig)))
    const candidates = headers.signature.split(/\s+/).filter((s) => s.startsWith('v1,'))
    const ok = candidates.some((s) => timingSafeEqual(s.slice(3), expected))
    return ok ? { ok: true } : { ok: false, error: '签名不匹配' }
  } catch (e) {
    return { ok: false, error: `验签异常:${e instanceof Error ? e.message : String(e)}` }
  }
}

/** 定长比较,避免逐字节早退。 */
function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

type SucceededEvent = {
  type: string
  webhookId: string
  paymentId: string
  sessionId: string
  orderId: string
  productId: string
  email: string
}

/** 从 webhook payload 抽取关键字段;兼容 metadata 缺失的旧事件。 */
export function parseSucceededEvent(payload: unknown, webhookId: string): SucceededEvent | null {
  if (!payload || typeof payload !== 'object') return null
  const p = payload as Record<string, unknown>
  if (p.type !== 'payment.succeeded') return null
  const data = (p.data && typeof p.data === 'object' ? p.data : {}) as Record<string, unknown>
  const metadata = (data.metadata && typeof data.metadata === 'object' ? data.metadata : {}) as Record<string, unknown>
  const cart = Array.isArray(data.product_cart) ? data.product_cart : []
  const first = cart.length > 0 && cart[0] && typeof cart[0] === 'object'
    ? (cart[0] as Record<string, unknown>)
    : {}
  const customer = (data.customer && typeof data.customer === 'object' ? data.customer : {}) as Record<string, unknown>
  const str = (v: unknown) => (typeof v === 'string' ? v : '')
  return {
    type: str(p.type),
    webhookId,
    paymentId: str(data.payment_id),
    sessionId: str(data.checkout_session_id),
    orderId: str(metadata.order_id),
    productId: str(first.product_id),
    email: str(customer.email),
  }
}

export type WebhookResult =
  | { ok: true; duplicated?: boolean; code?: string; reason?: string }
  | { ok: false; error: string; status: number }

/**
 * payment.succeeded 回调主流程:
 * 1. webhook-id 幂等账本(先抢占,失败回滚)
 * 2. 按 session_id 找订单;缺失时按 order_id 兜底
 * 3. 校验 product_id 与用户信息
 * 4. status 条件更新 pending→paid 抢锁,冲突即已处理
 * 5. 原子取码 + 激活账号
 */
export async function handleSucceeded(
  env: DodoEnv,
  ev: SucceededEvent,
  nowIso: string,
): Promise<WebhookResult> {
  const db = env.DB
  // ① 幂等检查(只在成功后落账本:失败需允许 Dodo 重试,抢占式写入会误杀重试)
  try {
    const seen = await db
      .prepare('SELECT webhook_id FROM dodo_webhook_events WHERE webhook_id = ?1')
      .bind(ev.webhookId)
      .first<{ webhook_id: string }>()
    if (seen) return { ok: true, duplicated: true }
  } catch {
    // 账本查询失败不阻断,订单状态条件更新仍会兜底防重复
  }

  // ② 找订单
  let order = await db
    .prepare('SELECT session_id, order_id, user_id, product_id, status FROM dodo_orders WHERE session_id = ?1')
    .bind(ev.sessionId)
    .first<{ session_id: string; order_id: string; user_id: string; product_id: string; status: string }>()
  if (!order && ev.orderId) {
    order = await db
      .prepare('SELECT session_id, order_id, user_id, product_id, status FROM dodo_orders WHERE order_id = ?1 ORDER BY created_at DESC LIMIT 1')
      .bind(ev.orderId)
      .first<{ session_id: string; order_id: string; user_id: string; product_id: string; status: string }>()
  }
  if (!order) return { ok: false, error: '未找到对应订单', status: 404 }
  if (order.status !== 'pending') return { ok: true, duplicated: true }

  // ③ 产品校验(防止其它商品的成功事件误触发发码)
  const expectedProduct = env.DODO_PRODUCT_ID || ''
  if (expectedProduct && ev.productId && ev.productId !== expectedProduct) {
    return { ok: false, error: '产品 ID 不匹配', status: 400 }
  }

  // ④ 状态抢锁
  const lock = await db
    .prepare("UPDATE dodo_orders SET status = 'paid', payment_id = ?1, paid_at = ?2 WHERE session_id = ?3 AND status = 'pending'")
    .bind(ev.paymentId, nowIso, order.session_id)
    .run()
  if (!Number((lock.meta as { changes?: number }).changes ?? 0)) return { ok: true, duplicated: true }

  // ⑤ 原子取码 + 激活
  const batch = env.DODO_CODE_BATCH || DEFAULT_BATCH
  const claimed = await claimAndActivate(db, batch, order.user_id, nowIso)
  if (!claimed.ok) {
    // 码池耗尽=确定性失败,标记 no_code 后返回 200 避免无意义重试,转人工补码;
    // 并发冲突=瞬时失败,回退 pending 让 Dodo 重试。
    await db
      .prepare('UPDATE dodo_orders SET status = ?1, error = ?2 WHERE session_id = ?3')
      .bind(claimed.reason === 'no_code' ? 'no_code' : 'pending', claimed.error, order.session_id)
      .run()
    if (claimed.reason === 'no_code') return { ok: true, reason: 'no_code' }
    return { ok: false, error: claimed.error, status: 500 }
  }
  await db
    .prepare('UPDATE dodo_orders SET code = ?1 WHERE session_id = ?2')
    .bind(claimed.code, order.session_id)
    .run()
  try {
    await db
      .prepare('INSERT OR IGNORE INTO dodo_webhook_events (webhook_id, event_type, created_at) VALUES (?1, ?2, ?3)')
      .bind(ev.webhookId, ev.type, nowIso)
      .run()
  } catch {
    // 账本落库失败不影响本次发码结果(订单状态已 paid 兜底)
  }
  return { ok: true, code: claimed.code }
}

/** 从指定 batch 取一个 unissued 码,置 used 并绑定用户,同时激活账号。D1 无行锁,靠条件 UPDATE 保证唯一。 */
async function claimAndActivate(
  db: D1Database,
  batch: string,
  userId: string,
  nowIso: string,
): Promise<{ ok: true; code: string } | { ok: false; error: string; reason: 'no_code' | 'other' }> {
  for (let i = 0; i < 12; i++) {
    const row = await db
      .prepare("SELECT code FROM activation_codes WHERE batch = ?1 AND status = 'unissued' ORDER BY created_at ASC LIMIT 1")
      .bind(batch)
      .first<{ code: string }>()
    if (!row) return { ok: false, error: '该批次码池已耗尽', reason: 'no_code' }
    const r = await db
      .prepare("UPDATE activation_codes SET status = 'used', used_by = ?1, used_at = ?2 WHERE code = ?3 AND status = 'unissued'")
      .bind(userId, nowIso, row.code)
      .run()
    if (!Number((r.meta as { changes?: number }).changes ?? 0)) continue // 被并发抢走,换下一个
    await db
      .prepare('UPDATE users SET activated = 1, activated_at = ?1 WHERE id = ?2')
      .bind(nowIso, userId)
      .run()
    return { ok: true, code: row.code }
  }
  return { ok: false, error: '取码并发冲突,请重试', reason: 'other' }
}

/** 前端回跳后轮询订单状态。 */
export async function getOrderStatus(
  env: DodoEnv,
  userId: string,
  orderId: string,
): Promise<{ status: string; activated: boolean } | null> {
  const row = await env.DB.prepare(
    'SELECT status, user_id FROM dodo_orders WHERE order_id = ?1',
  )
    .bind(orderId.slice(0, 60))
    .first<{ status: string; user_id: string }>()
  if (!row || row.user_id !== userId) return null
  const user = await env.DB.prepare('SELECT activated FROM users WHERE id = ?1')
    .bind(userId)
    .first<{ activated: number }>()
  return { status: row.status, activated: Boolean(user?.activated) }
}
