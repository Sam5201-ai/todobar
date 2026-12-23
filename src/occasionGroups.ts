/**
 * 节日页自定义分组定义(仅节日页面使用)。
 *
 * 设计:分组归属由 Birthday.kind 承载,格式为 `group:<名称>`。该字段在本地 SQLite、
 * 云端 D1、同步 wire 中本就是字符串,因此记录随现有链路天然跨设备同步,无需新建表
 * 或改同步协议。本模块只存「分组定义」到 localStorage,用于两件事:
 *   1. 空分组(还没有任何记录)的展示与删除;
 *   2. 自定义分组的显示顺序。
 * 分组名称即分组 id(唯一),改名为「更新定义 + 批量改记录 kind」,随同步一并下发。
 */

export const GROUP_KIND_PREFIX = 'group:'
const STORAGE_KEY = 'todobar.occasionGroups.v1'
const MAX_NAME_LEN = 24

/** 节日页自定义分组可选的 12 个图标(不含内置生日/纪念日)。 */
export const OCCASION_GROUP_ICONS = [
  'circle',
  'heart',
  'star',
  'sparkles',
  'briefcase',
  'graduation',
  'house',
  'plane',
  'car',
  'coffee',
  'music',
  'camera',
] as const

export type OccasionIconKey = (typeof OCCASION_GROUP_ICONS)[number]
export const DEFAULT_OCCASION_ICON: OccasionIconKey = 'circle'

function normalizeIcon(value: unknown): OccasionIconKey {
  return typeof value === 'string' && (OCCASION_GROUP_ICONS as readonly string[]).includes(value)
    ? (value as OccasionIconKey)
    : DEFAULT_OCCASION_ICON
}

export interface OccasionGroupDef {
  /** 分组名,唯一,是 record.kind 去掉前缀后的值。 */
  name: string
  /** 显示顺序,越小越靠前。 */
  order: number
  createdAt: string
  /** 分组图标 key;旧定义缺省为 circle,保持向后兼容。 */
  icon: OccasionIconKey
}

/** 记录 kind → 分组名;内置生日/纪念日或非法值返回 null。 */
export function groupNameFromKind(kind: string | undefined | null): string | null {
  if (!kind || !kind.startsWith(GROUP_KIND_PREFIX)) return null
  const name = kind.slice(GROUP_KIND_PREFIX.length)
  return name ? name : null
}

/** 分组名 → 记录 kind。 */
export function kindForGroup(name: string): string {
  return `${GROUP_KIND_PREFIX}${name}`
}

/** 读取分组定义,容错损坏数据。 */
export function loadOccasionGroups(): OccasionGroupDef[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    const seen = new Set<string>()
    const out: OccasionGroupDef[] = []
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue
      const name = String((item as { name?: unknown }).name ?? '').trim().slice(0, MAX_NAME_LEN)
      if (!name || seen.has(name)) continue
      seen.add(name)
      out.push({
        name,
        order: Number((item as { order?: unknown }).order ?? 0) || 0,
        createdAt: String((item as { createdAt?: unknown }).createdAt ?? ''),
        icon: normalizeIcon((item as { icon?: unknown }).icon),
      })
    }
    return out.sort((a, b) => a.order - b.order)
  } catch {
    return []
  }
}

/** 写入分组定义。 */
export function saveOccasionGroups(defs: OccasionGroupDef[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(defs))
  } catch {
    // 存储失败只影响空分组/排序的持久化,不影响已有记录的分组归属。
  }
}

/** 新建分组定义;名称冲突(忽略大小写)返回 false。 */
export function addOccasionGroup(name: string, icon: OccasionIconKey = DEFAULT_OCCASION_ICON): boolean {
  const clean = name.trim().slice(0, MAX_NAME_LEN)
  if (!clean) return false
  const defs = loadOccasionGroups()
  if (defs.some((d) => d.name.toLowerCase() === clean.toLowerCase())) return false
  defs.push({
    name: clean,
    order: defs.length ? Math.max(...defs.map((d) => d.order)) + 1 : 0,
    createdAt: new Date().toISOString(),
    icon: normalizeIcon(icon),
  })
  saveOccasionGroups(defs)
  return true
}

/** 重命名/改图标(调用方需同时批量更新记录 kind)。旧调用只传名称时图标保持不变。 */
export function renameOccasionGroup(
  oldName: string,
  newName: string,
  icon?: OccasionIconKey,
): boolean {
  const clean = newName.trim().slice(0, MAX_NAME_LEN)
  if (!clean) return false
  const defs = loadOccasionGroups()
  if (defs.some((d) => d.name !== oldName && d.name.toLowerCase() === clean.toLowerCase())) {
    return false
  }
  const target = defs.find((d) => d.name === oldName)
  if (target) {
    target.name = clean
    if (icon !== undefined) target.icon = normalizeIcon(icon)
  } else {
    // 跨设备同步来的分组在本机没有定义(记录带 kind):补一条定义后再改名/设图标。
    defs.push({
      name: clean,
      order: defs.length,
      createdAt: new Date().toISOString(),
      icon: icon === undefined ? DEFAULT_OCCASION_ICON : normalizeIcon(icon),
    })
  }
  saveOccasionGroups(defs)
  return true
}

/** 删除分组定义(调用方需先确认该分组下无记录)。 */
export function removeOccasionGroup(name: string): void {
  saveOccasionGroups(loadOccasionGroups().filter((d) => d.name !== name))
}

/** 上移/下移分组。dir = -1 上移,+1 下移。 */
export function moveOccasionGroup(name: string, dir: -1 | 1): void {
  const defs = loadOccasionGroups()
  // 跨设备同步来的分组在本机可能无定义,先补一条再移动。
  if (!defs.some((d) => d.name === name)) {
    defs.push({ name, order: defs.length, createdAt: new Date().toISOString(), icon: DEFAULT_OCCASION_ICON })
  }
  defs.sort((a, b) => a.order - b.order)
  const idx = defs.findIndex((d) => d.name === name)
  const next = idx + dir
  if (idx < 0 || next < 0 || next >= defs.length) return
  const order = defs[idx].order
  defs[idx].order = defs[next].order
  defs[next].order = order
  saveOccasionGroups(defs.sort((a, b) => a.order - b.order))
}

export const OCCASION_GROUP_NAME_MAX = MAX_NAME_LEN
