import { describe, expect, it } from 'vitest'
import type { R2Bucket } from '@cloudflare/workers-types'
import {
  appendMessage,
  appendUserMessage,
  ensureSession,
  getChatSessionMeta,
  isChatImageUrl,
  isValidVisitorId,
  lastAgentAtOf,
  listChatSessions,
  markAgentRead,
  markUserRead,
  pollMessages,
  putChatImage,
  sessionIdOf,
  unreadOf,
  type ChatEnv,
} from './chat'
import { makeD1 } from '../test/d1-shim.mjs'
import { applySchema } from './db'

const VISITOR = 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6'

async function makeEnv(): Promise<ChatEnv> {
  const DB = await makeD1()
  const failures = await applySchema(DB)
  expect(failures).toEqual([])
  return { DB, SITE: {} as R2Bucket }
}

describe('在线客服会话标识', () => {
  it('登录走账号会话,未登录走访客会话', () => {
    expect(sessionIdOf('user-123', VISITOR)).toBe('u:user-123')
    expect(sessionIdOf(null, VISITOR)).toBe(`g:${VISITOR}`)
  })

  it('拒绝过短或含非法字符的访客令牌', () => {
    expect(isValidVisitorId('abc')).toBe(false)
    expect(isValidVisitorId('bad token with spaces')).toBe(false)
    expect(sessionIdOf(null, 'abc')).toBe(null)
  })

  it('图片 URL 校验接受 u:/g: 前缀(修复图片发送失败)', () => {
    const uuid = '5c1d49d2-2bfa-4d07-b840-0e4e062de33c'
    const base = 'https://sync.tuanzhang.site/chat'
    expect(isChatImageUrl(`${base}/g:${VISITOR}/${uuid}.webp`)).toBe(true)
    expect(isChatImageUrl(`${base}/u:user-123/${uuid}.png`)).toBe(true)
    expect(isChatImageUrl(`${base}/u:user-123/${uuid}.jpg`)).toBe(true)
    expect(isChatImageUrl(`${base}/g:bad/${uuid}.webp`)).toBe(false)
    expect(isChatImageUrl(`${base}/plain/${uuid}.webp`)).toBe(false)
    expect(isChatImageUrl('https://evil.com/chat/g:' + VISITOR + '/' + uuid + '.webp')).toBe(false)
  })
})

describe('在线客服消息链路', () => {
  it('首条消息触发邮件,连续追问不重复触发', async () => {
    const env = await makeEnv()
    const sid = `g:${VISITOR}`
    await ensureSession(env, sid, { email: 'buyer@example.com', region: 'US' })
    const first = await appendUserMessage(env, sid, 'text', '你好')
    const second = await appendUserMessage(env, sid, 'text', '再问一个问题')
    expect(first.needEmail).toBe(true)
    expect(second.needEmail).toBe(false)
  })

  it('客服读过后再次来信可重新触发通知', async () => {
    const env = await makeEnv()
    const sid = `g:${VISITOR}`
    await ensureSession(env, sid)
    await appendUserMessage(env, sid, 'text', '第一条')
    await markAgentRead(env, sid)
    const next = await appendUserMessage(env, sid, 'text', '第二条')
    expect(next.needEmail).toBe(true)
  })

  it('两侧未读独立计数,已读后清零', async () => {
    const env = await makeEnv()
    const sid = `g:${VISITOR}`
    await ensureSession(env, sid)
    await appendUserMessage(env, sid, 'text', '用户消息')
    expect((await listChatSessions(env))[0].agent_unread).toBe(1)
    await appendMessage(env, sid, 'agent', 'text', '客服回复')
    const s = (await listChatSessions(env))[0]
    expect(s.user_unread).toBe(1)
    expect(s.agent_unread).toBe(1)
    await markUserRead(env, sid)
    expect(await unreadOf(env, sid)).toBe(0)
    expect((await listChatSessions(env))[0].agent_unread).toBe(1)
  })

  it('轮询按自增 id 增量返回,不重复历史消息', async () => {
    const env = await makeEnv()
    const sid = `g:${VISITOR}`
    await ensureSession(env, sid)
    const a = await appendUserMessage(env, sid, 'text', 'A')
    const b = await appendUserMessage(env, sid, 'text', 'B')
    expect(b.msg.id).toBeGreaterThan(a.msg.id)
    expect((await pollMessages(env, sid, a.msg.id)).map((m) => m.content)).toEqual(['B'])
  })

  it('客服最新回复时间游标:无回复为空,有回复取最新一条且不受已读影响', async () => {
    const env = await makeEnv()
    const sid = `g:${VISITOR}`
    await ensureSession(env, sid)
    expect(await lastAgentAtOf(env, sid)).toBe('')
    await appendUserMessage(env, sid, 'text', '提问')
    expect(await lastAgentAtOf(env, sid)).toBe('')
    await appendMessage(env, sid, 'agent', 'text', '回复1')
    const at1 = await lastAgentAtOf(env, sid)
    expect(at1).toBeTruthy()
    await appendMessage(env, sid, 'agent', 'text', '回复2')
    const at2 = await lastAgentAtOf(env, sid)
    expect(at2 >= at1).toBe(true)
    // 标记用户已读后,游标仍保留(用于工具端判断是否已提示过)
    await markUserRead(env, sid)
    expect(await lastAgentAtOf(env, sid)).toBe(at2)
  })

  it('会话元数据补全时不覆盖已有邮箱', async () => {
    const env = await makeEnv()
    const sid = `g:${VISITOR}`
    await ensureSession(env, sid, { email: 'first@example.com' })
    await ensureSession(env, sid, { email: '' })
    expect((await listChatSessions(env))[0].email).toBe('first@example.com')
  })

  it('会话列表带出昵称,访客会话昵称为空', async () => {
    const env = await makeEnv()
    const uid = 'user-rich'
    await env.DB.prepare(
      `INSERT INTO users (id, email, password_hash, salt, nickname, activated, trial_ends_at, created_at, disabled)
       VALUES (?, ?, 'x', 'y', ?, 0, NULL, ?, 0)`,
    )
      .bind(uid, 'rich@example.com', '小富', new Date().toISOString())
      .run()
    await ensureSession(env, `u:${uid}`, { userId: uid, email: 'rich@example.com' })
    await ensureSession(env, `g:${VISITOR}`)
    const sessions = await listChatSessions(env)
    const login = sessions.find((s) => s.id === `u:${uid}`)!
    const guest = sessions.find((s) => s.id === `g:${VISITOR}`)!
    expect(login.nickname).toBe('小富')
    expect(guest.nickname).toBeNull()
  })

  it('按会话 id 取回账号元数据', async () => {
    const env = await makeEnv()
    const sid = `u:user-meta`
    await ensureSession(env, sid, { userId: 'user-meta', email: 'm@example.com', region: 'JP' })
    expect(await getChatSessionMeta(env, sid)).toMatchObject({
      user_id: 'user-meta',
      email: 'm@example.com',
      region: 'JP',
    })
    expect(await getChatSessionMeta(env, 'g:not-exist')).toBeNull()
  })
})

describe('客服图片上传入参', () => {
  it('拒绝非 data URL 与超限数据', async () => {
    const env = await makeEnv()
    const sid = `g:${VISITOR}`
    expect(await putChatImage(env, sid, 'https://example.com/a.webp')).toBe(null)
    expect(await putChatImage(env, 'bad-session', 'data:image/webp;base64,AAAA')).toBe(null)
  })
})
