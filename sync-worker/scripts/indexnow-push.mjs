// IndexNow push for tacco.online
// Usage:
//   node scripts/indexnow-push.mjs                       # homepage + download
//   node scripts/indexnow-push.mjs https://tacco.online/guides/xxx.html ...
//   node scripts/indexnow-push.mjs --sitemap             # all URLs in sitemap.xml
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const HOST = 'tacco.online'
const KEY = 'dee80aeb23c04b908ac97befa7787d08'
const KEY_LOCATION = `https://${HOST}/${KEY}.txt`
const ENDPOINT = 'https://api.indexnow.org/indexnow'

const args = process.argv.slice(2)
let urls = []
if (args[0] === '--sitemap') {
  const site = join(dirname(fileURLToPath(import.meta.url)), '../../../tacco-www-plan/site/sitemap.xml')
  const xml = readFileSync(site, 'utf8')
  urls = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1])
} else if (args.length) {
  urls = args
} else {
  urls = [`https://${HOST}/`, `https://${HOST}/download.html`]
}

urls = [...new Set(urls.filter((u) => u.startsWith(`https://${HOST}`)))]

const body = { host: HOST, key: KEY, keyLocation: KEY_LOCATION, urlList: urls }
console.log(`[indexnow] pushing ${urls.length} URL(s) to ${ENDPOINT}`)
const res = await fetch(ENDPOINT, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json; charset=utf-8' },
  body: JSON.stringify(body),
})
const text = await res.text()
console.log(`[indexnow] status ${res.status} ${res.statusText} ${text ? '- ' + text.slice(0, 300) : ''}`)
if (!res.ok) process.exit(1)
