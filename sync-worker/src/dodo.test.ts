import { describe, expect, it } from 'vitest'
import {
  handleSucceeded,
  parseSucceededEvent,
  verifyWebhook,
  type DodoEnv,
} from './dodo'
import { makeD1 } from '../test/d1-shim.mjs'
import { applySchema } from './db'

const WEBHOOK_ID = 'msg_test_001'
const PRODUCT = 'pdt_0NtkqgjwSUwEr4A2P8yGI'
const BATCH = 'DODO-TEST-2026'

/** 用 WebCrypto 生成符合 Standard Webhooks 规范签名,验证 verifyWebhook 正向路径。 */
async function sign(raw: string, secret: string, id: string, tsSec: number): Promise<string> {
  const b64 = secret.startsWith('whsec_') ? secret.slice(6) : secret
  const key = await crypto.subtle.importKey(
    'raw',
    Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0)),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${id}.${tsSec}.${raw}`))
  return `v1,${btoa(String.fromCharCode(...new Uint8Array(sig)))}`
}

function payload(overrides: Record<string, unknown> = {}) {
  return {
    business_id: 'bus_test',
    type: 'payment.succeeded',
    timestamp: new Date().toISOString(),
    data: {
      payload_type: 'Payment',
      payment_id: 'pay_test456',
      checkout_session_id: 'cks_test001',
      metadata: { order_id: 'DODO-TEST-001', user_id: 'u_test001' },
      customer: { email: 'buyer@example.com' },
      product_cart: [{ product_id: PRODUCT, quantity: 1 }],
      ...overrides,
    },
  }
}

async function makeEnv(): Promise<DodoEnv> {
  const DB = await makeD1()
  const failures = await applySchema(DB)
  expect(failures).toEqual([])
  return {
    DB,
    DODO_PRODUCT_ID: PRODUCT,
    DODO_WEBHOOK_SECRET: 'whsec_iyd/7EmtD7j7AnbqdvsCU5JFUKaTnc0o',
    DODO_CODE_BATCH: BATCH,
  }
}

describe('dodo webhook 验签', () => {
  it('正确签名通过', async () => {
    const secret = 'whsec_iyd/7EmtD7j7AnbqdvsCU5JFUKaTnc0o'
    const raw = JSON.stringify(payload())
    const ts = Math.floor(Date.now() / 1000)
    const sig = await sign(raw, secret, WEBHOOK_ID, ts)
    const r = await verifyWebhook(raw, { id: WEBHOOK_ID, signature: sig, timestamp: String(ts) }, secret)
    expect(r.ok).toBe(true)
  })

  it('篡改 body 拒绝', async () => {
    const secret = 'whsec_iyd/7EmtD7j7AnbqdvsCU5JFUKaTnc0o'
    const raw = JSON.stringify(payload())
    const ts = Math.floor(Date.now() / 1000)
    const sig = await sign(raw, secret, WEBHOOK_ID, ts)
    const r = await verifyWebhook(raw + ' ', { id: WEBHOOK_ID, signature: sig, timestamp: String(ts) }, secret)
    expect(r.ok).toBe(false)
  })

  it('超窗时间戳拒绝', async () => {
    const secret = 'whsec_iyd/7EmtD7j7AnbqdvsCU5JFUKaTnc0o'
    const raw = JSON.stringify(payload())
    const oldTs = Math.floor(Date.now() / 1000) - 600
    const sig = await sign(raw, secret, WEBHOOK_ID, oldTs)
    const r = await verifyWebhook(raw, { id: WEBHOOK_ID, signature: sig, timestamp: String(oldTs) }, secret)
    expect(r.ok).toBe(false)
  })
})

describe('dodo 事件解析', () => {
  it('提取订单关联字段', () => {
    const ev = parseSucceededEvent(payload(), WEBHOOK_ID)
    expect(ev).not.toBeNull()
    expect(ev!.paymentId).toBe('pay_test456')
    expect(ev!.sessionId).toBe('cks_test001')
    expect(ev!.orderId).toBe('DODO-TEST-001')
    expect(ev!.productId).toBe(PRODUCT)
    expect(ev!.email).toBe('buyer@example.com')
  })

  it('非支付成功事件忽略', () => {
    expect(parseSucceededEvent({ type: 'payment.failed' }, WEBHOOK_ID)).toBeNull()
  })
})

describe('dodo 发码激活', () => {
  it('从指定批次取码,绑定用户并激活;重复回调不重复发码', async () => {
    const env = await makeEnv()
    const db = env.DB
    const now = new Date().toISOString()
    // 准备两个批次各一个码 + 一个目标用户
    await db.prepare(`INSERT INTO activation_codes (code, batch, status, created_at) VALUES ('TK-DODO-001', ?, 'unissued', ?)`)
      .bind(BATCH, now).run()
    await db.prepare(`INSERT INTO activation_codes (code, batch, status, created_at) VALUES ('TK-CN-001', 'BATCH-CN', 'unissued', ?)`)
      .bind(now).run()
    await db.prepare(`INSERT INTO users (id, email, password_hash, salt, created_at) VALUES ('u_test001', 'buyer@example.com', 'x', 's', ?)`)
      .bind(now).run()
    await db.prepare(`INSERT INTO dodo_orders (session_id, order_id, user_id, product_id, status, created_at)
      VALUES ('cks_test001', 'DODO-TEST-001', 'u_test001', ?, 'pending', ?)`)
      .bind(PRODUCT, now).run()

    const ev = parseSucceededEvent(payload(), WEBHOOK_ID)!
    const r1 = await handleSucceeded(env, ev, now)
    expect(r1.ok).toBe(true)
    expect(r1.code).toBe('TK-DODO-001')

    const code = await db.prepare('SELECT status, used_by FROM activation_codes WHERE code = ?').bind('TK-DODO-001')
      .first<{ status: string; used_by: string }>()
    expect(code!.status).toBe('used')
    expect(code!.used_by).toBe('u_test001')

    const cn = await db.prepare('SELECT status FROM activation_codes WHERE code = ?').bind('TK-CN-001')
      .first<{ status: string }>()
    expect(cn!.status).toBe('unissued')

    const user = await db.prepare('SELECT activated FROM users WHERE id = ?').bind('u_test001')
      .first<{ activated: number }>()
    expect(user!.activated).toBe(1)

    // 同一 webhook-id 重试:幂等返回,不重复发码
    const r2 = await handleSucceeded(env, ev, now)
    expect(r2.ok).toBe(true)
    expect(r2.duplicated).toBe(true)
  })

  it('产品 ID 不匹配拒绝发码', async () => {
    const env = await makeEnv()
    const now = new Date().toISOString()
    await dbSeedOrder(env.DB, now)
    const bad = parseSucceededEvent(payload({ product_cart: [{ product_id: 'pdt_wrong', quantity: 1 }] }), 'msg_wrong')!
    const r = await handleSucceeded(env, bad, now)
    expect(r.ok).toBe(false)
    expect(r.status).toBe(400)
  })
})

async function dbSeedOrder(db: DodoEnv['DB'], now: string) {
  await db.prepare(`INSERT INTO users (id, email, password_hash, salt, created_at) VALUES ('u_test001', 'buyer@example.com', 'x', 's', ?)`)
    .bind(now).run()
  await db.prepare(`INSERT INTO dodo_orders (session_id, order_id, user_id, product_id, status, created_at)
    VALUES ('cks_test001', 'DODO-TEST-001', 'u_test001', ?, 'pending', ?)`)
    .bind(PRODUCT, now).run()
}
