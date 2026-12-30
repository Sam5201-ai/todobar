import sharp from 'sharp'
import { mkdirSync, statSync } from 'node:fs'

const SITE = 'D:/Wordbuddy/2026-10-09-10-11-34/tacco-www-plan/site'
const OUT = SITE + '/assets/shots'
mkdirSync(OUT, { recursive: true })

const jobs = [
  // clothesline: expanded / collapsed
  ['C:/Users/HUAWEI/.workbuddy/clipboard-images/clipboard-2026-12-22T06-43-16-138Z-11570bdc.jpg', 'clothesline-open.jpg'],
  ['C:/Users/HUAWEI/.workbuddy/clipboard-images/clipboard-2026-12-22T06-43-16-152Z-7c7ec1bc.jpg', 'clothesline-collapsed.jpg'],
  // edge todo: expanded / collapsed
  ['D:/图片文件/Todobar/e8df5de4f147f4d9105f88fe309a58b1.png', 'edge-todo-open.png'],
  ['D:/图片文件/Todobar/abc13ab95121a4b033041107425aad96.png', 'edge-todo-collapsed.png'],
  // desk notes
  ['D:/图片文件/Todobar/6fc6fe69135c8254c9c81a5fef07c3ce.png', 'desk-notes.png'],
  // screenshot & pin: capture overlay / one pinned / multiple pinned
  ['D:/图片文件/Todobar/b20fadbf682c4c143d764d2e5b488efc.png', 'capture-overlay.png'],
  ['C:/Users/HUAWEI/.workbuddy/clipboard-images/clipboard-2026-12-22T06-43-16-176Z-15f02989.jpg', 'pin-one.jpg'],
  ['C:/Users/HUAWEI/.workbuddy/clipboard-images/clipboard-2026-12-22T06-43-16-190Z-6f197fe8.jpg', 'pin-multi.jpg'],
  // recorder
  ['D:/图片文件/Todobar/e0230933368b32e3f35fc1e240dca494.png', 'recorder.png'],
  // salary calculator
  ['D:/图片文件/Todobar/b10c41d4d12f720edbdd1487ce42ee3c.png', 'salary-calculator.png'],
  // dates: list / add form
  ['C:/Users/HUAWEI/.workbuddy/clipboard-images/clipboard-2026-12-22T06-43-16-208Z-7caae817.jpg', 'dates-list.jpg'],
  ['C:/Users/HUAWEI/.workbuddy/clipboard-images/clipboard-2026-12-22T06-43-16-216Z-547d3f30.jpg', 'dates-add.jpg'],
  // quick note
  ['C:/Users/HUAWEI/.workbuddy/clipboard-images/clipboard-2026-12-22T06-43-16-223Z-96792e80.jpg', 'quick-note.jpg'],
]

for (const [src, name] of jobs) {
  const meta = await sharp(src).metadata()
  const target = OUT + '/' + name.replace(/\.(png|jpg)$/, '.webp')
  // keep aspect ratio, cap width 1600 for fast web delivery
  const w = Math.min(meta.width, 1600)
  await sharp(src)
    .resize({ width: w, withoutEnlargement: true })
    .webp({ quality: 84, effort: 4 })
    .toFile(target)
  const size = statSync(target).size
  console.log(name, meta.width + 'x' + meta.height, '->', Math.round(size / 1024) + 'KB')
}
