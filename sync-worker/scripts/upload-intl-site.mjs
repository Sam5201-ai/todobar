#!/usr/bin/env node
/**
 * 把 tacco-www-plan/site/ 的英文国际站批量上传到自有 R2 桶 tuanzhangyinqing 的
 * intl/ 前缀下。Worker 在 tacco.online 域名时会给页面路径自动加 intl/ 前缀读取,
 * 安装包仍读根目录(两域共用同一份)。
 *
 * 与 upload-site.mjs 同源:从 worker/.env 读 CLOUDFLARE_API_TOKEN,经 wrangler r2
 * object put 上传,校验走 CF REST API 的 size 元数据(不下载 body,避免代理截断误报)。
 *
 * 用法:
 *   node scripts/upload-intl-site.mjs           # 上传全部
 *   node scripts/upload-intl-site.mjs --verify  # 仅校验,不上传
 */
import { readFileSync, existsSync, statSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join, resolve, relative } from 'node:path'
import { spawnSync } from 'node:child_process'

const here = dirname(fileURLToPath(import.meta.url))
const workerRoot = dirname(here)
const siteDir = resolve(workerRoot, '..', '..', 'tacco-www-plan', 'site')
const BUCKET = 'tuanzhangyinqing'
const PREFIX = 'intl'

try {
  for (const line of readFileSync(join(workerRoot, '.env'), 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.+?)\s*$/)
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
  }
} catch {}
if (!process.env.CLOUDFLARE_API_TOKEN) {
  console.error('[upload-intl] 缺少 CLOUDFLARE_API_TOKEN(.env)')
  process.exit(1)
}
if (!existsSync(siteDir)) {
  console.error('[upload-intl] 站点目录不存在:', siteDir)
  process.exit(1)
}

const CT = {
  '.html': 'text/html', '.json': 'application/json', '.xml': 'application/xml',
  '.txt': 'text/plain', '.css': 'text/css', '.webp': 'image/webp', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.ico': 'image/x-icon', '.svg': 'image/svg+xml',
  '.js': 'application/javascript',
}
const contentType = (f) => CT[f.slice(f.lastIndexOf('.')).toLowerCase()] || 'application/octet-stream'

// 递归收集站点所有文件,排除生成脚本/临时验证截图/本目录工具文件
const EXCLUDE = /\.(mjs|ps1|py)$|(^|\/)(verify-|demo-|v-|_).*\.png$|playwright-cli/i
function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const abs = join(dir, name)
    const st = statSync(abs)
    if (st.isDirectory()) walk(abs, out)
    else if (!EXCLUDE.test(name)) out.push(abs)
  }
  return out
}
const files = walk(siteDir).sort()
// R2 key = intl/ + 相对站点根目录的路径 (统一用 /)
const entries = files.map((abs) => {
  const rel = relative(siteDir, abs).split('\\').join('/')
  return [abs, `${PREFIX}/${rel}`, rel]
})

function wrangler(sub) {
  return spawnSync('npx', ['wrangler', ...sub], { stdio: 'pipe', encoding: 'utf8', shell: process.platform === 'win32', cwd: workerRoot })
}
function cfApi(path) {
  const r = spawnSync('curl', [
    '-sS', '-m', '30', '-H', `Authorization: Bearer ${process.env.CLOUDFLARE_API_TOKEN}`,
    `https://api.cloudflare.com/client/v4${path}`,
  ], { encoding: 'utf8' })
  if (r.status !== 0) return null
  try { return JSON.parse(r.stdout) } catch { return null }
}
let _r2Sizes = null
function r2Sizes(force = false) {
  if (_r2Sizes && !force) return _r2Sizes
  const acc = cfApi('/accounts')?.result?.[0]?.id
  if (!acc) return null
  const resp = cfApi(`/accounts/${acc}/r2/buckets/${BUCKET}/objects?per_page=1000`)
  if (!Array.isArray(resp?.result)) return null
  _r2Sizes = new Map(resp.result.map((o) => [o.key, o.size]))
  return _r2Sizes
}

const verifyOnly = process.argv.includes('--verify')
let ok = 0, fail = 0
const sizes = r2Sizes()
const apiAvailable = !!sizes
if (!apiAvailable) console.log('  [warn] CF API 不可用,回退 wrangler get 回读')
console.log(`[upload-intl] ${entries.length} 个文件 -> ${BUCKET}/${PREFIX}/  ${verifyOnly ? '(仅校验)' : ''}`)

for (const [src, key, rel] of entries) {
  const size = statSync(src).size
  if (!verifyOnly) {
    let uploaded = false
    for (let attempt = 1; attempt <= 3 && !uploaded; attempt++) {
      const r = wrangler(['r2', 'object', 'put', `${BUCKET}/${key}`, '--file', src, '--ct', contentType(rel)])
      if (r.status === 0) uploaded = true
      else console.log(`  RETRY ${key} 第${attempt}次: ${(r.stderr || r.stdout || '').trim().slice(-140)}`)
    }
    if (!uploaded) { console.log(`  FAIL  ${key}`); fail++; continue }
    if (sizes) sizes.set(key, size)
  }
  let pass = false, detail = ''
  if (apiAvailable) {
    const remote = sizes.get(key)
    pass = remote === size && size > 0
    detail = remote === undefined ? 'R2不存在' : `R2 ${(remote / 1024).toFixed(1)}KB`
  } else {
    const tmp = join(workerRoot, `.r2vi.tmp`)
    try { statSync(tmp) } catch {}
    const g = wrangler(['r2', 'object', 'get', `${BUCKET}/${key}`, '--file', tmp])
    const got = existsSync(tmp) ? statSync(tmp).size : 0
    pass = g.status === 0 && got === size && size > 0
    detail = `回读 ${(got / 1024).toFixed(1)}KB`
  }
  console.log(`  ${pass ? 'OK  ' : 'BAD '} ${key.padEnd(46)} ${(size / 1024).toFixed(1)}KB -> ${detail}`)
  if (pass) ok++; else fail++
}
console.log(`\n[upload-intl] 成功 ${ok} / 失败 ${fail} / 共 ${entries.length}`)
process.exit(fail ? 1 : 0)
