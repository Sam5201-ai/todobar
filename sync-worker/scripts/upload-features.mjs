import { readFileSync, statSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { spawnSync } from 'node:child_process'

const SITE = 'D:/Wordbuddy/2026-10-09-10-11-34/tacco-www-plan/site'
const files = []

// 1. All 13 shot webp
for (const f of readdirSync(join(SITE, 'assets/shots'))) if (f.endsWith('.webp')) files.push(join(SITE, 'assets/shots', f))
// 2. feature.css
files.push(join(SITE, 'assets/feature.css'))
// 3. all feature html (index + 10 detail)
for (const f of readdirSync(join(SITE, 'features'))) if (f.endsWith('.html')) files.push(join(SITE, 'features', f))
// 4. homepage + sitemap + build templates (for future rebuild consistency)
files.push(join(SITE, 'index.html'))
files.push(join(SITE, 'sitemap.xml'))
files.push(join(SITE, 'build.mjs'))
files.push(join(SITE, 'feature-data.mjs'))
files.push(join(SITE, 'content.mjs'))

const ct = (f) => f.endsWith('.webp') ? 'image/webp' : f.endsWith('.css') ? 'text/css' : f.endsWith('.xml') ? 'application/xml' : f.endsWith('.mjs') ? 'text/javascript' : 'text/html'

let ok = 0, fail = 0
for (const abs of files) {
  const rel = relative(SITE, abs).replace(/\\/g, '/')
  const key = 'intl/' + rel
  const r = spawnSync('npx', ['wrangler', 'r2', 'object', 'put', 'tuanzhangyinqing/' + key,
    '--file', abs, '--ct', ct(abs)], { stdio: 'pipe', encoding: 'utf8', shell: true })
  if (r.status === 0) { ok++; process.stdout.write('.') }
  else { fail++; console.log('\nFAIL', key, (r.stderr || r.stdout || '').slice(-160)) }
}
console.log('\nuploaded', ok, 'failed', fail, 'total', files.length)
