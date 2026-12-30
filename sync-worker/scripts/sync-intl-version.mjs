#!/usr/bin/env node
/**
 * 发版后同步新域 tacco.online 的静态版本号与下载链接。
 *
 * 真源:todobar/release/version.json 的 version;
 * 站点:tacco-www-plan/site (独立静态站,版本号写死在 HTML/JS/MJS 中,不会随旧站自动更新)。
 *
 * 用法:
 *   node scripts/sync-intl-version.mjs           # 同步源文件 + 上传变更文件到 R2 intl/ + 校验
 *   node scripts/sync-intl-version.mjs --dry-run # 只检查差异,不改动不上传
 */
import { readFileSync, writeFileSync, statSync, readdirSync, unlinkSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join, resolve, relative } from 'node:path'
import { spawnSync } from 'node:child_process'

const here = dirname(fileURLToPath(import.meta.url))
const workerRoot = dirname(here)
const releaseDir = resolve(workerRoot, '..', 'release')
const siteDir = resolve(workerRoot, '..', '..', 'tacco-www-plan', 'site')
const BUCKET = 'tuanzhangyinqing'
const PREFIX = 'intl'
const CT = {
  '.html': 'text/html', '.js': 'application/javascript', '.mjs': 'application/javascript',
  '.json': 'application/json', '.css': 'text/css', '.xml': 'application/xml', '.txt': 'text/plain',
}
const contentType = (f) => CT[f.slice(f.lastIndexOf('.')).toLowerCase()] || 'application/octet-stream'

for (const line of readFileSync(join(workerRoot, '.env'), 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.+?)\s*$/)
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
}
const env = { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' }

const newVer = JSON.parse(readFileSync(join(releaseDir, 'version.json'), 'utf8')).version
const home = readFileSync(join(siteDir, 'index.html'), 'utf8')
const oldVer = home.match(/"softwareVersion"\s*:\s*"(\d+\.\d+\.\d+)"/)?.[1]
if (!newVer || !oldVer) {
  console.error('[sync-intl] 无法读取版本号: version.json 或 index.html softwareVersion 缺失')
  process.exit(1)
}
const dryRun = process.argv.includes('--dry-run')
console.log(`[sync-intl] 真源 version.json=${newVer} | 新域站点当前=${oldVer}${dryRun ? ' (dry-run)' : ''}`)
if (oldVer === newVer) {
  console.log('[sync-intl] 版本已一致,无需替换。')
  process.exit(0)
}

// 扫描站点源文件(排除构建快照目录),只替换精确的旧版本串,避免误伤文章中的历史版本号
const EXTS = new Set(['.html', '.js', '.mjs', '.json', '.txt', '.xml', '.css'])
const changed = []
function scan(dir) {
  for (const name of readdirSync(dir)) {
    if (name === '.playwright-cli' || name === 'node_modules') continue
    const abs = join(dir, name)
    if (statSync(abs).isDirectory()) { scan(abs); continue }
    if (!EXTS.has(abs.slice(abs.lastIndexOf('.')).toLowerCase())) continue
    const s = readFileSync(abs, 'utf8')
    if (!s.includes(oldVer)) continue
    changed.push([abs, s, s.split(oldVer).join(newVer)])
  }
}
scan(siteDir)
console.log(`[sync-intl] 需更新 ${changed.length} 个源文件`)
if (dryRun) process.exit(0)

// 先上传替换后内容(内存 -> 临时文件),全部成功后再落盘源文件;
// 避免上传中途失败导致源文件已是新版本、下次运行误判"已一致"而跳过补传。
const tmpFile = join(workerRoot, '.sync-intl-upload.tmp')
let ok = 0, fail = 0
for (const [abs, before, after] of changed) {
  const rel = relative(siteDir, abs).split('\\').join('/')
  if (rel.endsWith('.mjs')) continue
  const key = `${PREFIX}/${rel}`
  writeFileSync(tmpFile, after, 'utf8')
  let done = false
  for (let i = 1; i <= 3 && !done; i++) {
    const r = spawnSync('npx', ['wrangler', 'r2', 'object', 'put', `${BUCKET}/${key}`,
      '--file', tmpFile, '--ct', contentType(rel)],
    { cwd: workerRoot, env, encoding: 'utf8', shell: process.platform === 'win32' })
    if (r.status === 0) done = true
    else console.log(`  RETRY ${rel} ${i}: ${(r.stderr || r.stdout || '').trim().slice(-140)}`)
  }
  if (done) { ok++; console.log(`  OK ${key}`) } else { fail++; console.log(`  FAIL ${key}`) }
}
try { unlinkSync(tmpFile) } catch {}
if (fail) {
  console.error(`[sync-intl] 中止: 上传失败 ${fail} 个,源文件未改动,重跑本脚本可续传`)
  process.exit(1)
}
for (const [abs, before, after] of changed) writeFileSync(abs, after, 'utf8')
console.log(`[sync-intl] 完成: ${oldVer} -> ${newVer} | 源文件 ${changed.length} 个 | 上传 ${ok} 个`)

