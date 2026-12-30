import { readFileSync, statSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { spawnSync } from 'node:child_process'

const SITE = 'D:/Wordbuddy/2026-10-09-10-11-34/tacco-www-plan/site'
const files = []

// i18n engine + dictionary
files.push(join(SITE, 'assets/site-i18n.js'))
files.push(join(SITE, 'assets/i18n/dict.js'))
// all HTML pages (homepage, features, guides/articles, static pages)
function walk(d) {
  for (const n of readdirSync(d)) {
    const a = join(d, n)
    if (statSync(a).isDirectory()) { if (n === 'posts') continue; walk(a) }
    else if (n.endsWith('.html')) files.push(a)
  }
}
walk(SITE)
// source templates for future rebuild consistency
for (const f of ['build.mjs','build-blog.mjs','feature-data.mjs','feature-zh.mjs','content.mjs']) {
  files.push(join(SITE, f))
}

const ct = (f) => f.endsWith('.webp') ? 'image/webp' : f.endsWith('.css') ? 'text/css'
  : f.endsWith('.xml') ? 'application/xml' : f.endsWith('.mjs') || f.endsWith('.js') ? 'text/javascript' : 'text/html'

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
