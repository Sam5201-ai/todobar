/**
 * 会议纪要 Word 导出 · 样式 B（正式公文版）。
 *
 * 纯前端生成标准 OOXML .docx（store 模式 ZIP，零新增依赖）：
 * 红头双线、居中黑体标题、表格式元信息、宋体首行缩进正文、待办清单表格与右下角落款。
 * 富文本 '@@RICH@@' 的加粗/斜体/下划线/删除线/颜色/字号/标题/列表映射到 OOXML run 属性。
 * 通过「另存为」对话框 + Rust 命令写入用户选定路径。
 */

import { invoke } from '@tauri-apps/api/core'
import { save as saveFileDialog } from '@tauri-apps/plugin-dialog'
import { isRichText, RICH_PREFIX } from './richtext'
import type { Task } from '../types'

export interface DocxMinutesInput {
  title: string
  attendees: string
  content: string
  issues: string
  taskIds: string[]
  startedAtIso: string
  endedAtIso: string | null
  tasks: Task[]
  /** 用于生成稳定的纪要编号尾号。 */
  seed?: string
}

// ---------------------------------------------------------------------------
// 最小 ZIP 写入器（store 模式，无压缩；Word/WPS 完全兼容）
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[i] = c >>> 0
  }
  return t
})()

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function encodeUtf8(s: string): Uint8Array {
  return new TextEncoder().encode(s)
}

function concatBytes(list: Uint8Array[]): Uint8Array {
  let n = 0
  for (const b of list) n += b.length
  const out = new Uint8Array(n)
  let off = 0
  for (const b of list) {
    out.set(b, off)
    off += b.length
  }
  return out
}

function u16(v: number): Uint8Array {
  return new Uint8Array([v & 0xff, (v >>> 8) & 0xff])
}

function u32(v: number): Uint8Array {
  return new Uint8Array([v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff])
}

/** 打一个 store 模式 ZIP；entries 为 [归档路径, 文件内容]。 */
function buildZip(entries: Array<[string, string]>): Uint8Array {
  const localParts: Uint8Array[] = []
  const centralParts: Uint8Array[] = []
  let offset = 0

  for (const [name, text] of entries) {
    const nameBytes = encodeUtf8(name)
    const data = encodeUtf8(text)
    const crc = crc32(data)
    const local = concatBytes([
      u32(0x04034b50),
      u16(20),
      u16(0x0800), // UTF-8 文件名标志
      u16(0), // store
      u16(0),
      u16(0),
      u32(crc),
      u32(data.length),
      u32(data.length),
      u16(nameBytes.length),
      u16(0),
      nameBytes,
      data,
    ])
    localParts.push(local)
    centralParts.push(
      concatBytes([
        u32(0x02014b50),
        u16(20),
        u16(20),
        u16(0x0800),
        u16(0),
        u16(0),
        u16(0),
        u32(crc),
        u32(data.length),
        u32(data.length),
        u16(nameBytes.length),
        u16(0),
        u16(0),
        u16(0),
        u16(0),
        u32(0),
        u32(offset),
        nameBytes,
      ]),
    )
    offset += local.length
  }

  const central = concatBytes(centralParts)
  const end = concatBytes([
    u32(0x06054b50),
    u16(0),
    u16(0),
    u16(entries.length),
    u16(entries.length),
    u32(central.length),
    u32(offset),
    u16(0),
  ])
  return concatBytes([...localParts, central, end])
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const step = 0x8000
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, Math.min(i + step, bytes.length)))
  }
  return btoa(binary)
}

// ---------------------------------------------------------------------------
// OOXML 片段构造
// ---------------------------------------------------------------------------

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

interface RunProps {
  bold?: boolean
  italic?: boolean
  underline?: boolean
  strike?: boolean
  color?: string
  /** 字号(half-points)，默认 24 = 12pt（小四）。 */
  sz?: number
  font?: string
  spacing?: number
}

function runXml(text: string, p: RunProps = {}): string {
  if (!text) return ''
  const rpr: string[] = []
  const font = p.font || 'SimSun'
  rpr.push(`<w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:eastAsia="${font}"/>`)
  if (p.bold) rpr.push('<w:b/>')
  if (p.italic) rpr.push('<w:i/>')
  if (p.underline) rpr.push('<w:u w:val="single"/>')
  if (p.strike) rpr.push('<w:strike/>')
  if (p.color) rpr.push(`<w:color w:val="${p.color}"/>`)
  if (p.sz) rpr.push(`<w:sz w:val="${p.sz}"/><w:szCs w:val="${p.sz}"/>`)
  if (p.spacing) rpr.push(`<w:spacing w:val="${p.spacing}"/>`)
  return `<w:r><w:rPr>${rpr.join('')}</w:rPr><w:t xml:space="preserve">${esc(text)}</w:t></w:r>`
}

interface ParaOpts {
  align?: 'left' | 'center' | 'right'
  indentChars?: number
  line?: number
  before?: number
  after?: number
  borderBottom?: { val: string; sz: number; color: string; space: number }
  borderTop?: { val: string; sz: number; color: string; space: number }
  bullet?: boolean
}

function pPrXml(o: ParaOpts): string {
  const out: string[] = []
  if (o.borderTop || o.borderBottom) {
    const parts: string[] = []
    if (o.borderTop) {
      const b = o.borderTop
      parts.push(
        `<w:top w:val="${b.val}" w:sz="${b.sz}" w:space="${b.space}" w:color="${b.color}"/>`,
      )
    }
    if (o.borderBottom) {
      const b = o.borderBottom
      parts.push(
        `<w:bottom w:val="${b.val}" w:sz="${b.sz}" w:space="${b.space}" w:color="${b.color}"/>`,
      )
    }
    out.push(`<w:pBdr>${parts.join('')}</w:pBdr>`)
  }
  if (o.before !== undefined || o.after !== undefined || o.line !== undefined) {
    const attrs: string[] = []
    if (o.before !== undefined) attrs.push(`w:before="${o.before}"`)
    if (o.after !== undefined) attrs.push(`w:after="${o.after}"`)
    if (o.line !== undefined) attrs.push(`w:line="${o.line}" w:lineRule="auto"`)
    out.push(`<w:spacing ${attrs.join(' ')}/>`)
  }
  if (o.indentChars) out.push(`<w:ind w:firstLineChars="${o.indentChars * 100}"/>`)
  if (o.bullet) out.push('<w:ind w:left="420" w:hanging="260"/>')
  if (o.align) out.push(`<w:jc w:val="${o.align}"/>`)
  return `<w:pPr>${out.join('')}</w:pPr>`
}

function para(runs: string, o: ParaOpts = {}): string {
  const prefix = o.bullet ? runXml('•　', { font: 'SimSun', sz: 24 }) : ''
  return `<w:p>${pPrXml(o)}${prefix}${runs}</w:p>`
}

function textPara(text: string, props: RunProps, o: ParaOpts = {}): string {
  return para(runXml(text, props), o)
}

/** 颜色 / 字号解析(与 richtext.tsx 白名单一致)。 */
function parseStyleProps(style: string, colorAttr?: string, sizeAttr?: string): RunProps {
  const out: RunProps = {}
  const SIZE_KEYWORDS: Record<string, number> = {
    'xx-small': 16,
    'x-small': 18,
    small: 21,
    medium: 24,
    large: 28,
    'x-large': 32,
    'xx-large': 36,
  }
  const decls = style
    .split(';')
    .map((x) => x.trim())
    .filter(Boolean)
  const get = (name: string): string => {
    for (const d of decls) {
      const i = d.indexOf(':')
      if (i > 0 && d.slice(0, i).trim().toLowerCase() === name) return d.slice(i + 1).trim()
    }
    return ''
  }
  if (/^(?:700|800|900|bold)$/i.test(get('font-weight'))) out.bold = true
  if (/italic/i.test(get('font-style'))) out.italic = true
  const deco = get('text-decoration')
  if (/underline/i.test(deco)) out.underline = true
  if (/line-through/i.test(deco)) out.strike = true
  const color = get('color') || colorAttr || ''
  if (/^#[0-9a-f]{6}$/i.test(color)) out.color = color.slice(1).toUpperCase()
  else if (/^#[0-9a-f]{3}$/i.test(color)) {
    out.color = color
      .slice(1)
      .split('')
      .map((c) => c + c)
      .join('')
      .toUpperCase()
  }
  const fs = get('font-size') || ''
  const kw = SIZE_KEYWORDS[fs.toLowerCase()]
  if (kw) out.sz = kw
  else {
    const m = fs.match(/^(\d+(?:\.\d+)?)(px|pt)$/i)
    if (m) {
      const pt = m[2].toLowerCase() === 'px' ? Number(m[1]) * 0.75 : Number(m[1])
      out.sz = Math.max(12, Math.min(84, Math.round(pt * 2)))
    }
  }
  if (sizeAttr) {
    const map: Record<string, number> = { '1': 16, '2': 18, '3': 21, '4': 24, '5': 28, '6': 32, '7': 36 }
    if (map[sizeAttr.trim()] && !out.sz) out.sz = map[sizeAttr.trim()]
  }
  return out
}

/** 富文本 HTML / 纯文本 → 正文段落（保留行内格式、标题、列表）。 */
function contentParagraphs(raw: string): string[] {
  const source = raw && isRichText(raw) ? raw.slice(RICH_PREFIX.length) : raw || ''
  if (!source) return []

  if (!isRichText(raw)) {
    return source
      .split(/\r?\n/)
      .map((line) =>
        textPara(line, { font: 'SimSun', sz: 24 }, { indentChars: 2, line: 312, after: 0 }),
      )
  }

  const doc = new DOMParser().parseFromString(source, 'text/html')
  const out: string[] = []
  // 小四(12pt) + 1.3 倍行距，避免正文行距过宽
  const bodyOpts: ParaOpts = { indentChars: 2, line: 312, after: 0 }
  const baseProps: RunProps = { font: 'SimSun', sz: 24 }

  const flushRuns = (runs: string[], opts: ParaOpts) => {
    out.push(para(runs.join('') || '', opts))
  }

  const walk = (node: Node, inherited: RunProps, runs: string[], opts: ParaOpts) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent ?? ''
      if (text) runs.push(runXml(text, inherited))
      return
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return
    const el = node as Element
    const tag = el.tagName.toUpperCase()
    if (tag === 'BR') {
      runs.push('<w:br/>')
      return
    }
    if (tag === 'SCRIPT' || tag === 'STYLE') return
    const own: RunProps = {
      ...inherited,
      ...parseStyleProps(
        el.getAttribute('style') ?? '',
        el.getAttribute('color') ?? undefined,
        el.getAttribute('size') ?? undefined,
      ),
    }
    if (tag === 'B' || tag === 'STRONG') own.bold = true
    if (tag === 'I' || tag === 'EM') own.italic = true
    if (tag === 'U') own.underline = true
    if (tag === 'S' || tag === 'STRIKE') own.strike = true
    if (/^H[1-4]$/.test(tag)) {
      own.bold = true
      own.font = 'SimHei'
      own.sz = tag === 'H1' ? 32 : tag === 'H2' ? 30 : 28
      own.color = '1B1B1B'
    }

    // 块级标签：拆出独立段落
    if (tag === 'DIV' || tag === 'P' || /^H[1-4]$/.test(tag) || tag === 'BLOCKQUOTE' || tag === 'LI') {
      const blockRuns: string[] = []
      const blockOpts: ParaOpts =
        tag === 'LI'
          ? { ...bodyOpts, bullet: true }
          : /^H[1-4]$/.test(tag)
            ? { indentChars: 0, line: 300, before: 140, after: 80 }
            : tag === 'BLOCKQUOTE'
              ? { indentChars: 0, line: 312, before: 40, after: 40 }
              : { ...bodyOpts }
      for (const c of Array.from(el.childNodes)) walk(c, own, blockRuns, blockOpts)
      flushRuns(blockRuns, blockOpts)
      return
    }
    if (tag === 'UL' || tag === 'OL') {
      for (const c of Array.from(el.childNodes)) walk(c, own, runs, opts)
      return
    }
    for (const c of Array.from(el.childNodes)) walk(c, own, runs, opts)
  }

  const outerRuns: string[] = []
  for (const c of Array.from(doc.body.childNodes)) walk(c, baseProps, outerRuns, bodyOpts)
  if (outerRuns.length) flushRuns(outerRuns, bodyOpts)
  return out
}

function tableCellXml(
  text: string,
  opts: { width: number; span?: number; shade?: string; align?: 'left' | 'center'; bold?: boolean; color?: string },
): string {
  const span = opts.span && opts.span > 1 ? `<w:gridSpan w:val="${opts.span}"/>` : ''
  const shade = opts.shade ? `<w:shd w:val="clear" w:color="auto" w:fill="${opts.shade}"/>` : ''
  const align = opts.align ? `<w:jc w:val="${opts.align}"/>` : ''
  return `<w:tc><w:tcPr><w:tcW w:w="${opts.width}" w:type="dxa"/>${span}${shade}<w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr>${align}<w:spacing w:before="40" w:after="40" w:line="260" w:lineRule="auto"/></w:pPr>${runXml(text, {
    font: 'SimSun',
    sz: 24,
    bold: opts.bold,
    color: opts.color,
  })}</w:p></w:tc>`
}

interface TaskCellLine {
  text: string
  depth: number
  isSub: boolean
  done: boolean
  last?: boolean
}

/** 待办单元格：主任务加粗，子任务按树形层级缩进 + 连接符 + 独立状态标记。 */
function taskCellXml(lines: TaskCellLine[], width: number): string {
  const ps = lines
    .map((l) => {
      if (!l.isSub) {
        return `<w:p><w:pPr><w:spacing w:before="40" w:after="40" w:line="260" w:lineRule="auto"/></w:pPr>${runXml(l.text, {
          font: 'SimSun',
          sz: 24,
          bold: true,
          color: l.done ? '6B7280' : '1B1B1B',
        })}</w:p>`
      }
      const indent = 220 + l.depth * 220
      const prefix = `${l.last ? '└─ ' : '├─ '}${l.done ? '√ ' : '□ '}`
      return `<w:p><w:pPr><w:ind w:left="${indent}"/><w:spacing w:before="20" w:after="20" w:line="240" w:lineRule="auto"/></w:pPr>${runXml(prefix + l.text, {
        font: 'SimSun',
        sz: 21,
        color: l.done ? '9CA3AF' : '4B5563',
      })}</w:p>`
    })
    .join('')
  return `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/><w:vAlign w:val="center"/></w:tcPr>${ps}</w:tc>`
}

const TABLE_BORDERS =
  '<w:tblBorders>' +
  (['top', 'left', 'bottom', 'right', 'insideH', 'insideV'] as const)
    .map((k) => `<w:${k} w:val="single" w:sz="6" w:space="0" w:color="8C8C8C"/>`)
    .join('') +
  '</w:tblBorders>'

function tableXml(rows: string[], widths: number[]): string {
  const grid = widths.map((w) => `<w:gridCol w:w="${w}"/>`).join('')
  return `<w:tbl><w:tblPr><w:tblW w:w="${widths.reduce((a, b) => a + b, 0)}" w:type="dxa"/>${TABLE_BORDERS}<w:tblCellMar><w:top w:w="80" w:type="dxa"/><w:left w:w="120" w:type="dxa"/><w:bottom w:w="80" w:type="dxa"/><w:right w:w="120" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${grid}</w:tblGrid>${rows.join('')}</w:tbl>`
}

function fmtDate(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

function fmtClock(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '--:--'
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getHours())}:${p(d.getMinutes())}`
}

function docNo(input: DocxMinutesInput): string {
  const base = fmtDate(input.startedAtIso).replace(/-/g, '') || '00000000'
  let h = 0
  for (const ch of input.seed || input.title) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return `${base}-${String((h % 99) + 1).padStart(2, '0')}`
}

/** 生成样式 B 正式公文版 .docx 字节。 */
export function buildMinutesDocx(input: DocxMinutesInput): Uint8Array {
  const body: string[] = []
  const title = input.title.trim() || '会议纪要'
  const dateText = fmtDate(input.startedAtIso)
  const timeText = dateText
    ? `${dateText} ${fmtClock(input.startedAtIso)} ~ ${input.endedAtIso ? fmtClock(input.endedAtIso) : '进行中'}`
    : '—'
  const attendees = input.attendees.trim() || '—'

  // 红头 + 居中黑体标题 + 编号
  body.push(
    textPara(
      '会 议 纪 要',
      { font: 'SimHei', sz: 24, bold: true, color: 'B91C1C', spacing: 120 },
      {
        align: 'center',
        after: 240,
        borderBottom: { val: 'double', sz: 24, color: 'B91C1C', space: 12 },
      },
    ),
  )
  body.push(
    textPara(
      title,
      { font: 'SimHei', sz: 54, bold: true, color: '1B1B1B' },
      { align: 'center', after: 160 },
    ),
  )
  body.push(
    textPara(`纪要编号：${docNo(input)}`, { font: 'SimSun', sz: 24, color: '5B5B5B' }, {
      align: 'center',
      after: 360,
    }),
  )

  // 表格式元信息
  const metaWidths = [1300, 3213, 1300, 3213]
  body.push(
    tableXml(
      [
        `<w:tr>${tableCellXml('会议时间', { width: metaWidths[0], shade: 'F7F7F7', align: 'center', bold: true })}${tableCellXml(timeText, { width: metaWidths[1] })}${tableCellXml('会议地点', { width: metaWidths[2], shade: 'F7F7F7', align: 'center', bold: true })}${tableCellXml('—', { width: metaWidths[3] })}</w:tr>`,
        `<w:tr>${tableCellXml('参会人员', { width: metaWidths[0], shade: 'F7F7F7', align: 'center', bold: true })}${tableCellXml(attendees, { width: metaWidths[1] + metaWidths[2] + metaWidths[3], span: 3 })}</w:tr>`,
      ],
      metaWidths,
    ),
  )

  const linked = input.taskIds
    .map((id) => input.tasks.find((x) => x.id === id))
    .filter((x): x is Task => Boolean(x))
  const hasIssues = Boolean(input.issues && input.issues.trim())
  let sectionNo = 0
  const sectionHead = (label: string) => {
    sectionNo += 1
    const cn = ['一', '二', '三', '四', '五'][sectionNo - 1] || String(sectionNo)
    body.push(
      textPara(
        `${cn}、${label}`,
        { font: 'SimHei', sz: 28, bold: true, color: '1B1B1B' },
        { indentChars: 0, line: 360, before: 440, after: 180 },
      ),
    )
  }

  if (input.content.trim()) {
    sectionHead('会议内容')
    body.push(...contentParagraphs(input.content))
  }
  if (linked.length) {
    sectionHead('会议待办')
    const widths = [760, 6466, 1800]
    const rows: string[] = [
      `<w:tr>${tableCellXml('序号', { width: widths[0], shade: 'F2F2F2', align: 'center', bold: true })}${tableCellXml('待办事项', { width: widths[1], shade: 'F2F2F2', align: 'center', bold: true })}${tableCellXml('状态', { width: widths[2], shade: 'F2F2F2', align: 'center', bold: true })}</w:tr>`,
    ]
    const buildSubLines = (parentId: string, depth = 0): TaskCellLine[] => {
      if (depth > 2) return []
      const kids = input.tasks.filter((x) => x.parentId === parentId && !x.deletedAt)
      return kids.flatMap((x, idx) => [
        {
          text: x.title,
          depth,
          isSub: true,
          done: x.done,
          last: idx === kids.length - 1,
        },
        ...buildSubLines(x.id, depth + 1),
      ])
    }
    linked.forEach((task, i) => {
      const lines: TaskCellLine[] = [
        { text: task.title, depth: 0, isSub: false, done: task.done },
        ...buildSubLines(task.id),
      ]
      rows.push(
        `<w:tr>${tableCellXml(String(i + 1), { width: widths[0], align: 'center' })}${taskCellXml(lines, widths[1])}${tableCellXml(task.done ? '已完成' : '未完成', { width: widths[2], align: 'center', color: task.done ? '6B7280' : undefined })}</w:tr>`,
      )
    })
    body.push(tableXml(rows, widths))
  }
  if (hasIssues) {
    sectionHead('会议问题')
    body.push(...contentParagraphs(input.issues))
  }

  // 右下角落款（不生成自动说明页脚）
  const signDate = fmtDate(input.endedAtIso || input.startedAtIso)
  const parts = signDate ? signDate.split('-') : []
  const signDateCn =
    parts.length === 3 ? `${parts[0]} 年 ${parts[1]} 月 ${parts[2]} 日` : signDate || ''
  // 与上方表格/正文之间留足 24pt 段前距（空段落无间距会导致「记录人」紧贴表格）
  body.push(
    textPara('记录人：____________', { font: 'SimSun', sz: 24 }, { align: 'right', before: 480, line: 312 }),
  )
  body.push(
    textPara(signDateCn, { font: 'SimSun', sz: 24 }, { align: 'right', before: 120, line: 312 }),
  )

  const documentXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    `<w:body>${body.join('')}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body>` +
    '</w:document>'

  return buildZip([
    [
      '[Content_Types].xml',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
        '</Types>',
    ],
    [
      '_rels/.rels',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
        '</Relationships>',
    ],
    ['word/document.xml', documentXml],
  ])
}

/** 另存为 .docx 到本地；返回 true 表示成功，false 表示用户取消，失败抛错由调用方提示。 */
export async function exportMeetingMinutesDocx(
  input: DocxMinutesInput,
  dialogTitle = 'Export Meeting Minutes',
): Promise<boolean> {
  const safeName = (input.title.trim() || '会议纪要').replace(/[\\/:*?"<>|]/g, ' ').trim()
  const path = await saveFileDialog({
    title: dialogTitle,
    defaultPath: `${safeName}.docx`,
    filters: [{ name: 'Word (.docx)', extensions: ['docx'] }],
  })
  if (!path) return false
  const bytes = buildMinutesDocx(input)
  await invoke('meeting_minutes_write_bytes', {
    dataBase64: bytesToBase64(bytes),
    path,
  })
  return true
}
