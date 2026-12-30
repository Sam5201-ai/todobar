/**
 * 首页顶栏快捷入口(0.4.62)。
 *
 * 此前顶栏 6 个图标是硬编码的,截图 / 便利签 / 剪贴板只能靠全局快捷键触发,
 * 用户找不到入口。这里把「工具注册表 + 启用/排序偏好 + 槽位计算」收在一处:
 * - 勾选数量不限,排序靠前的工具按面板宽度占用顶栏槽位,其余自动进「⋯ 更多」;
 * - 设置按钮固定,不参与配置;
 * - 偏好随 SidebarSettings 一起落 localStorage + 磁盘(~/.ticktask/prefs.json)。
 *
 * 槽位公式与 preview/topbar-tools-preview.html 逐行对齐,并沿用 App.css 的
 * 367 / 327 / 295 容器查询阈值(容器内容盒 = 面板宽度 − 33)。
 */

import { allows, isMac } from './platformCapabilities'
import type { CapabilityId } from './platformCapabilities'
import { t, type LocaleKey } from './i18n'

export type TopbarToolId =
  | 'screenshot'
  | 'note'
  | 'clipboard'
  | 'calculator'
  | 'huangli'
  | 'salary'
  | 'recorder'
  | 'sync'
  | 'clothesline'
  | 'archive'
  | 'quickNote'

export type TopbarTool = {
  id: TopbarToolId
  /** 菜单 / 配置行显示名。 */
  name: string
  /** 顶栏按钮的 tooltip。 */
  tip: string
  /** 是否显示「会员」徽标。 */
  vip: boolean
  /** 点击前是否需要会员闸门(未登录 / 试用过期走 handleLocked 分流)。
   *  录音机虽是会员功能,但闸门在页内「开始录音」,非会员仍可进页查看/回放,
   *  因此 vip=true 而 gated=false;同步则在 onHeaderSync 内部自行判定。 */
  gated: boolean
  /** 菜单右侧的默认快捷键提示(用户改过快捷键时由 App 动态覆盖)。 */
  keyHint: string
  /** 当前平台是否提供该工具。带此字段的工具在能力缺失的平台被整体隐藏,不置灰不报错。
   *  剪贴板历史已在 Mac 实现,故不标记此字段。 */
  requires?: CapabilityId
}

/** 顺序即默认优先级:新工具优先,同步与设置收尾。name/tip 为中文参考,展示经 toolName()/toolTip() 走 t()。 */
export const TOPBAR_TOOLS: TopbarTool[] = [
  { id: 'screenshot', name: '截图', tip: '截图 · 框选识别', vip: true, gated: true, keyHint: 'Ctrl+Shift+A', requires: 'screenshot' }, // i18n-allow
  { id: 'note', name: '便利签', tip: '新建便利签', vip: true, gated: true, keyHint: 'Alt+N' }, // i18n-allow
  { id: 'clipboard', name: '剪贴板', tip: '剪贴板历史', vip: true, gated: true, keyHint: 'Ctrl+Shift+V' }, // i18n-allow
  { id: 'calculator', name: '计算器', tip: '计算器', vip: false, gated: false, keyHint: '' }, // i18n-allow
  { id: 'huangli', name: '黄历', tip: '黄历 · 万年历', vip: false, gated: false, keyHint: '' }, // i18n-allow
  { id: 'salary', name: '牛马计薪器', tip: '牛马计薪器', vip: false, gated: false, keyHint: '' }, // i18n-allow
  { id: 'recorder', name: '录音机', tip: '录音机', vip: true, gated: false, keyHint: '' }, // i18n-allow
  // 晾衣绳(0.4.65):非会员 / 无闸门,拉新记忆点。放在 sync 前,顶栏装不下时
  // 自动进「⋯ 更多」;老用户经下方 MIGRATE_IDS 显式补进 enabled 保证可达。
  { id: 'clothesline', name: '晾衣绳', tip: '晾衣绳 · 桌面待办卡片', vip: false, gated: false, keyHint: '', requires: 'clothesline' }, // i18n-allow
  // 归档(2026-11-18):便利签/随手记/番茄的统一归档页。非会员无闸门;
  // 10 个工具 > 槽位上限(≤6),默认排序天然落进「⋯ 更多」,新旧用户默认均不占顶栏槽。
  { id: 'archive', name: '归档', tip: '归档 · 便利签/随手记/番茄', vip: false, gated: false, keyHint: '' }, // i18n-allow
  // 全局速记（随手记,2026-11-22）：会员专属,快捷键唤起桌面居中录入框。
  // 放在 sync 前,默认排序 > 槽位上限 → 进「⋯ 更多」,老用户经 MIGRATE_IDS 补进 enabled。
  { id: 'quickNote', name: '随手记', tip: '新建随手记', vip: true, gated: true, keyHint: 'Ctrl+Shift+Y' }, // i18n-allow
  { id: 'sync', name: '同步', tip: '立即同步到云端', vip: false, gated: false, keyHint: '' }, // i18n-allow
]

export type TopbarToolsPref = {
  /** 全部工具的完整顺序(含未勾选项),长度恒等于 TOPBAR_TOOLS。 */
  order: TopbarToolId[]
  /** 勾选启用的工具,按 order 排序;至少保留 1 个。 */
  enabled: TopbarToolId[]
  /** 老用户新工具迁移已完成标记：完成后一律尊重用户 enabled，不再强补 MIGRATE_IDS。 */
  migrated?: boolean
}

export const DEFAULT_TOPBAR_TOOLS: TopbarToolsPref = {
  order: TOPBAR_TOOLS.map((t) => t.id),
  enabled: TOPBAR_TOOLS.map((t) => t.id),
  migrated: true,
}

/** 工具显示名 / tooltip 的词条映射(注册表里的 name/tip 仅作中文参考,展示一律经 t())。 */
const NAME_KEYS: Record<TopbarToolId, LocaleKey> = {
  screenshot: 'tool.screenshot',
  note: 'tool.note',
  clipboard: 'tool.clipboard',
  calculator: 'tool.calculator',
  huangli: 'tool.huangli',
  salary: 'tool.salary',
  recorder: 'tool.recorder',
  clothesline: 'tool.clothesline',
  archive: 'tool.archive',
  quickNote: 'tool.quickNote',
  sync: 'tool.sync',
}
const TIP_KEYS: Record<TopbarToolId, LocaleKey> = {
  screenshot: 'tool.screenshot.tip',
  note: 'tool.note.tip',
  clipboard: 'tool.clipboard.tip',
  calculator: 'tool.calculator.tip',
  huangli: 'tool.huangli.tip',
  salary: 'tool.salary.tip',
  recorder: 'tool.recorder.tip',
  clothesline: 'tool.clothesline.tip',
  archive: 'tool.archive.tip',
  quickNote: 'tool.quickNote.tip',
  sync: 'tool.sync.tip',
}

/** 工具显示名(当前语言)。 */
export function toolName(id: TopbarToolId): string {
  return t(NAME_KEYS[id])
}

/** 工具 tooltip(当前语言)。 */
export function toolTip(id: TopbarToolId): string {
  return t(TIP_KEYS[id])
}

const ALL_IDS = TOPBAR_TOOLS.map((t) => t.id)
const BY_ID = Object.fromEntries(TOPBAR_TOOLS.map((t) => [t.id, t])) as Record<
  TopbarToolId,
  TopbarTool
>

/**
 * 老用户显式迁移清单(0.4.65 晾衣绳)。
 * 背景:sanitizeTopbarTools 对已存偏好只保留 enabled 里的工具,新增工具若不在其中,
 * 就既不在顶栏也不在「⋯ 更多」→ 老用户永远找不到入口。这里对「已存过偏好」的用户
 * 一次性把这些新工具补进 enabled(排在 sync 前的位置由 order 决定),保证可达。
 * ⚠️ 不升 SIDEBAR_SETTINGS_KEY(升 key 会让磁盘并发回灌覆盖主题/宽度/快捷键)。
 * 只在 rawEnabled 非空数组(老用户确实配置过)且尚未迁移(raw.migrated !== true)时追加一次；
 * 归一化结果会带 migrated:true 并随设置落盘，之后用户取消勾选这些入口不再被强补回来。
 * 新用户 rawEnabled=null 走全启用默认。
 */
const MIGRATE_IDS: TopbarToolId[] = ['clothesline', 'archive', 'quickNote']

/**
 * 归一化:过滤未知 id / 去重 / 补齐后加的工具 / 保证至少启用 1 个 / 一次性老用户迁移。
 * 老版本没有该字段时返回全启用默认;偏好升级或手工改坏 localStorage 都不会白屏。
 */
export function sanitizeTopbarTools(value: unknown): TopbarToolsPref {
  const raw = (value && typeof value === 'object' ? value : {}) as {
    order?: unknown
    enabled?: unknown
    migrated?: unknown
  }
  const order: TopbarToolId[] = []
  if (Array.isArray(raw.order)) {
    for (const id of raw.order) {
      if (ALL_IDS.includes(id as TopbarToolId) && !order.includes(id as TopbarToolId)) {
        order.push(id as TopbarToolId)
      }
    }
  }
  for (const id of ALL_IDS) if (!order.includes(id)) order.push(id)

  const rawEnabled = Array.isArray(raw.enabled) ? raw.enabled : null
  let enabled = rawEnabled
    ? order.filter((id) => rawEnabled.includes(id))
    : [...order]
  // 老用户一次性迁移:仅首次读到无 migrated 标记的旧偏好时补进 enabled，
  // 迁移标记随设置落盘后，用户后续手动取消这些入口必须被完整保留。
  if (rawEnabled && raw.migrated !== true) {
    for (const id of MIGRATE_IDS) {
      if (!enabled.includes(id)) enabled.push(id)
    }
    // enabled 必须跟随 order 的相对顺序,否则顶栏排序会错乱。
    enabled = order.filter((id) => enabled.includes(id))
  }
  return {
    order,
    enabled: enabled.length > 0 ? enabled : [order[0]],
    migrated: true,
  }
}

/**
 * 顶栏可容纳的工具槽位数(不含「⋯ 更多」与固定设置按钮)。
 * 与 App.css 容器查询同源:content = 面板宽度 − 33(左右 padding 15+18)。
 *
 * ⚠️ 槽位数必须随面板宽度「单调不减」。旧实现按 cq295/cq327 的收缩态估算,
 * 324px 算出 6 槽、340px 却只有 4 槽(品牌文字收起省出的空间全被拿去加图标),
 * 出现「面板更窄、图标反而更多」,把固定设置按钮挤到窗口右缘几乎看不见。
 * 现改为一律按「最坏情况」(品牌显示 + 大号按钮)估算,收缩态省下的空间留给
 * 浏览器作真实余量,槽位随宽度严格单调。
 */
export function topbarSlots(panelWidth: number): number {
  const content = panelWidth - 33
  const cq367 = content <= 367
  const cq295 = content <= 295
  // 余量一律按「最坏情况」估算:品牌文字显示(84/86px)+ 大号按钮(30px)。
  // 不能按 cq295/cq327 的收缩态计算——那会让槽位在阈值处骤降/骤升,出现
  // 「324px 6 槽 > 340px 4 槽」「367px 4 槽 < 360px 5 槽」的非单调,
  // 且收缩态省下的空间全变成图标会挤掉固定设置按钮。收缩态省下的空间
  // 留给浏览器作为真实余量,正好保证设置入口始终完整可见。
  const btn = 30
  const gap = cq367 ? 3 : 5
  const brand = cq367 ? 84 : 86
  // 16 = header gap;2×btn = 更多 + 设置;末 16 = 右侧安全余量
  const usable = content - brand - 16 - btn - btn - 16
  const raw = Math.floor(usable / (btn + gap))
  // cq295 再收 1 槽,给极窄面板(≤328px)的双按钮留足空间。
  const cap = cq295 ? 4 : cq367 ? 5 : 6
  return Math.max(2, Math.min(cap, raw))
}

/** 按当前偏好、面板宽度与平台能力,拆出「顶栏显示」与「收进更多」两组。
 *  受控工具(带 requires)仅在能力表就绪且平台支持时显示。 */
export function splitTopbarTools(
  pref: TopbarToolsPref,
  panelWidth: number,
): { shown: TopbarTool[]; hidden: TopbarTool[]; slots: number } {
  const list = pref.enabled
    .map((id) => BY_ID[id])
    .filter(Boolean)
    // 仅按平台能力判断：caps() 未加载时已按 UA 回落平台正确表（Win=true /
    // Mac=false），无需再等 capsReady()。此前用 capsReady() 门控会在 dev 热重载
    // 或 invoke 卡住时把 Windows 截图入口一并隐藏。无 requires 的工具始终显示。
    .filter((t) => !t.requires || allows(t.requires))
  const slots = topbarSlots(panelWidth)
  return { shown: list.slice(0, slots), hidden: list.slice(slots), slots }
}

/** 设置页位置标签:未勾选 = off,启用且排在槽位内 = top,否则收进更多 = more。 */
export function topbarPosition(
  pref: TopbarToolsPref,
  id: TopbarToolId,
  panelWidth: number,
): 'top' | 'more' | 'off' {
  const index = pref.enabled.indexOf(id)
  if (index < 0) return 'off'
  return index < topbarSlots(panelWidth) ? 'top' : 'more'
}

/** 把 Tauri 快捷键写法转成菜单里显示的短标签。
 *  Mac 下 CommandOrControl 实际是 ⌘,显示与按键一致(注册逻辑不改)。 */
export function formatShortcut(raw: string): string {
  if (!raw) return ''
  const mod = isMac() ? '⌘' : 'Ctrl'
  return raw
    .replace(/CommandOrControl/gi, mod)
    .replace(/Command/gi, mod)
    .replace(/Control/gi, 'Ctrl')
    .replace(/Option/gi, isMac() ? '⌥' : 'Alt')
    .replace(/\bKey([A-Z])\b/g, '$1')
    .replace(/\bDigit([0-9])\b/g, '$1')
}
