#!/usr/bin/env node
/**
 * Dodo Payments 密钥管理(测试/正式一键切换)。
 *
 * 用法(在 sync-worker 目录):
 *   node scripts/setup-dodo.mjs test     # 注入测试模式四项 secret
 *   node scripts/setup-dodo.mjs live     # 注入正式模式四项 secret
 *   node scripts/setup-dodo.mjs status   # 列出当前 secret 名(不显示值)
 *
 * 敏感值只通过本脚本从参数常量传给 wrangler secret put,不写进 wrangler.toml。
 * 切换后需重新部署 Worker: node scripts/deploy.mjs
 *
 * ⚠️ 正式密钥不落盘:必须通过 DODO_LIVE_API_KEY / DODO_LIVE_WEBHOOK_SECRET 环境变量传入。
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { spawnSync } from 'node:child_process'

const here = dirname(fileURLToPath(import.meta.url))
const root = dirname(here)

// 测试模式:本次提供,可免费跑通。
const TEST = {
  DODO_API_KEY: 'dodo_test_4uzUdrxi92QbZWeS.Db9ZVNVR6JHbO928bOFKTXtQh47WuHc8cH1CXuv_u1ebSZ6t',
  DODO_PRODUCT_ID: 'pdt_0NtkqgjwSUwEr4A2P8yGI',
  DODO_WEBHOOK_SECRET: 'whsec_iyd/7EmtD7j7AnbqdvsCU5JFUKaTnc0o',
  DODO_CODE_BATCH: 'DODO-TEST-2026',
}

// 正式模式:密钥从环境变量读取,不写入脚本/仓库。
// 用法: DODO_LIVE_API_KEY=... DODO_LIVE_WEBHOOK_SECRET=... node scripts/setup-dodo.mjs live
const LIVE = {
  DODO_API_KEY: process.env.DODO_LIVE_API_KEY || '',
  DODO_PRODUCT_ID: process.env.DODO_LIVE_PRODUCT_ID || 'pdt_0NtkikRzhWuTlaPmF3iTo',
  DODO_WEBHOOK_SECRET: process.env.DODO_LIVE_WEBHOOK_SECRET || '',
  DODO_CODE_BATCH: process.env.DODO_LIVE_CODE_BATCH || 'DODO-LIFETIME-2026',
}

try {
  for (const line of readFileSync(join(root, '.env'), 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.+?)\s*$/)
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
  }
} catch {}

if (!process.env.CLOUDFLARE_API_TOKEN) {
  console.error('[setup-dodo] 未找到 CLOUDFLARE_API_TOKEN,请配置 sync-worker/.env')
  process.exit(1)
}

const mode = process.argv[2] || 'status'
if (mode === 'status') {
  const r = spawnSync('npx', ['wrangler', 'secret', 'list'], { stdio: 'inherit', shell: true, cwd: root })
  process.exit(r.status ?? 1)
}
if (mode !== 'test' && mode !== 'live') {
  console.error('[setup-dodo] 用法: node scripts/setup-dodo.mjs test|live|status')
  process.exit(1)
}
const cfg = mode === 'test' ? TEST : LIVE
if (
  mode === 'live' &&
  (!cfg.DODO_API_KEY.startsWith('dodo_live_') || !cfg.DODO_WEBHOOK_SECRET.startsWith('whsec_'))
) {
  console.error('[setup-dodo] 正式密钥未填写或格式不对:需通过 DODO_LIVE_API_KEY / DODO_LIVE_WEBHOOK_SECRET 环境变量传入')
  process.exit(1)
}

let failed = false
for (const [key, value] of Object.entries(cfg)) {
  console.log(`[setup-dodo] 注入 ${key} (${mode})`)
  const r = spawnSync('npx', ['wrangler', 'secret', 'put', key], {
    input: value + '\n',
    encoding: 'utf8',
    shell: true,
    cwd: root,
  })
  if (r.status !== 0) {
    console.error(`[setup-dodo] ${key} 注入失败`)
    failed = true
  }
}
if (failed) process.exit(1)
console.log(`[setup-dodo] ${mode} 模式密钥注入完成。请执行: node scripts/deploy.mjs`)
