import {
  ArrowLeft,
  Archive,
  BookOpen,
  Briefcase,
  Cake,
  Calculator,
  Camera,
  Car,
  ChevronUp,
  ClipboardList,
  Coffee,
  Coins,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Circle,
  Ellipsis,
  FolderOpen,
  Gift,
  GraduationCap,
  Heart,
  House,
  LayoutGrid,
  List,
  ListTodo,
  History,
  MessageCircle,
  Mic,
  Music,
  PanelRightClose,
  PanelRightOpen,
  PenLine,
  Plane,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Shirt,
  Sparkles,
  Star,
  StickyNote,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { CSSProperties, Dispatch, PointerEvent as ReactPointerEvent, ReactNode, SetStateAction } from 'react'
import './App.css'
// 系统头像(DiceBear avataaars,男女各半),本地打包无需联网。
import avatarA1 from './assets/avatars/a1.png'
import avatarA2 from './assets/avatars/a2.png'
import avatarA3 from './assets/avatars/a3.png'
import avatarA4 from './assets/avatars/a4.png'
import avatarA5 from './assets/avatars/a5.png'
// 「联系客服 - 加入反馈群」微信二维码(本地打包,不依赖联网)。
import devWechatQr from './assets/dev-wechat-qr.jpg'
import { useSidebarSettings, fontStackOf, fontLabel, backgroundLabel, FONT_OPTIONS, BACKGROUND_OPTIONS } from './sidebarSettings'
import type { SidebarSettings } from './sidebarSettings'
import {
  dockFrame,
  dockMonitorCount,
  dockShouldIgnore,
  dockSignature,
  listDockMonitors,
  resolveDockTarget,
  type DockGeometry,
  type DockMonitorOption,
  type DockRect,
  type DockSide,
  type MonitorPref,
} from './dock'
import { AccountSetting, AccountModal } from './AccountSetting'
import { GeneralSetting } from './GeneralSetting'
import { t, useI18n, getLocale, type LocaleKey } from './i18n'
import ScreenshotSettingsPanel from './screenshot/ScreenshotSettingsPanel'
import { ShortcutField } from './ShortcutField'
import { applyArchiveShortcut, applyNoteShortcut, initArchiveShortcutTrigger } from './notes/shortcuts'
import {
  applyQuickNoteShortcut,
  initQuickNoteTrigger,
  openQuickNoteWindow,
} from './quickNote/shortcuts'
import { useNotesBridge } from './notes/useNotesBridge'
import { applyClipboardShortcut, clipboardOpenWindow, clipboardSetActive } from './clipboard'
import { getSettings as getScreenshotSettings } from './screenshot/store'
import {
  checkGlobalShortcutConflict,
  collectShortcutOwners,
  EMPTY_SCREENSHOT_SHORTCUTS,
  type ShortcutOwner,
} from './shortcutGuard'
import { startCapture } from './screenshot/bridge'
import { createNoteWithWindow, failText } from './notes/manager'
import {
  DEFAULT_TOPBAR_TOOLS,
  TOPBAR_TOOLS,
  formatShortcut,
  sanitizeTopbarTools,
  splitTopbarTools,
  toolName,
  toolTip,
  topbarPosition,
  type TopbarTool,
  type TopbarToolId,
  type TopbarToolsPref,
} from './topbarTools'
import {
  submitFeedback,
  fetchFeedbackHistory,
  markFeedbackRead,
  FREE_DAILY_TASK_LIMIT,
  memberOnly,
  OPEN_LOGIN_EVENT,
  OPEN_LOGIN_GUIDE_EVENT,
  AUTH_BASE,
} from './account'
import type { FeedbackItem } from './account'
import ChatPanel from './ChatPanel'
import { chatUnread, getReplyNoticeCursor, setReplyNoticeCursor } from './chat'
import FileDeskView from './fileDesk/FileDeskView'
import {
  applyFileDeskOpenShortcut,
  applyFileDeskSweepShortcut,
  deskSetEnabled,
  FILE_DESK_OPEN_TRIGGER,
  FILE_DESK_SWEEP_TRIGGER,
  getFileDeskViewMode,
  isDragOutActive,
  setFileDeskViewMode,
  subscribeFileDeskViewMode,
  type FileDeskViewMode,
} from './fileDesk/bridge'

// 客服回复提醒 ↔ 设置页客服弹窗 之间的模块级通信(二者是不同组件、弹窗状态在设置页内):
// - 主窗 App 检测到新回复时显示 reply-notice,点「查看」派发 OPEN 事件;
// - 设置页 SidebarSettingsPanel 收到 OPEN 后展开面板并打开客服弹窗,
//   同时把弹窗开关态通过 OPEN/CLOSE 事件回传,App 据此抑制/清除提示。
const OPEN_SUPPORT_EVENT = 'todobar-open-support'
const SUPPORT_STATE_EVENT = 'todobar-support-state'
// 设置页关闭时 SidebarSettingsPanel 会整棵卸载,事件监听尚未注册就已派发的场景,
// 用模块级标志兜底:点「查看」时置位,设置页组件挂载后检查并补开客服弹窗。
let pendingSupportOpen = false
import { effectiveAutoSync, useAccount } from './membership'
import {
  currentAppVersion,
  fetchReleases,
  readReleaseCache,
} from './changelog'
import type { ReleaseRecord } from './changelog'
import type { UpdateState, UpdateNotice } from './update'
import {
  fetchLatestVersion,
  isNewerVersion,
  missedVersions,
  isUpdateShown,
  markUpdateShown,
  downloadAndInstall,
} from './update'
import { SqliteStore, SYNC_INTERVAL_OPTIONS, DEFAULT_SYNC_INTERVAL_SEC } from './db/repository'
import {
  CN_DAYS,
  CN_MONTHS,
  daysUntilBirthday,
  formatLunar,
  leapMonth,
  nextBirthdayDate,
} from './lunar'
import {
  PRIORITY_ORDER,
  type Birthday,
  type CalendarKind,
  type OccasionKind,
  type Recurrence,
  type Task,
} from './types'
import { DATA_MIGRATED_EVENT, useTaskStore } from './useTaskStore'
import {
  addOccasionGroup,
  DEFAULT_OCCASION_ICON,
  groupNameFromKind,
  kindForGroup,
  loadOccasionGroups,
  moveOccasionGroup,
  OCCASION_GROUP_ICONS,
  OCCASION_GROUP_NAME_MAX,
  removeOccasionGroup,
  renameOccasionGroup,
  type OccasionGroupDef,
  type OccasionIconKey,
} from './occasionGroups'
import { onOcrCreateTask } from './screenshot/ocr/ocrBridge'
import { trackFeature, trackPage } from './analytics'
import {
  expandRecurrences,
  occurrenceRemindAt,
  recurrenceLabel,
  parseInstanceId,
} from './recurrence'
import { loadHolidays } from './holidays'
import { HuangliView } from './HuangliView'
import { CalculatorView } from './CalculatorView'
import { ErrorBoundary } from './ErrorBoundary'
import { loadCapabilities, caps, allows } from './platformCapabilities'
import { open } from '@tauri-apps/plugin-dialog'
import { invoke } from '@tauri-apps/api/core'
import { SalaryView, STORE_KEY as SALARY_STORE_KEY } from './SalaryView'
import { RecorderView } from './RecorderView'
import { AddTaskSheet, useSheetClose, type DraftNode, type DueRange } from './AddTaskSheet'
import { SheetDatePicker } from './SheetDatePicker'
import { ClotheslineSettingsPage } from './clothesline/ClotheslineSettingsPage'
import {
  clGetSettings,
  clSetAlwaysOnTop,
  CL_OPEN_TASK,
  CL_OPEN_SETTINGS,
  CL_OPEN_ARCHIVE,
  CL_ARCHIVE_LANDED,
  CL_RECORDER_CMD,
  CL_RECORDER_STATE,
  CL_RECORDER_MINUTES_TITLE,
  CL_MINUTES_TASKS_REQUEST,
  CL_MINUTES_TASK_ACTION,
  CL_MINUTES_TASKS_SYNC,
  CL_MINUTES_LIVE_DRAFT,
  CL_MINUTES_STATE_REQUEST,
  drainTaskActions,
  readTasksMirror,
  writeTasksMirror,
  writeTaskActionResult,
  type ClMinutesTaskAction,
  type ClRecorderCmd,
  type ClRecorderState,
} from './clothesline/bridge'
import { emit, listen } from '@tauri-apps/api/event'
import ArchiveView from './archive/ArchiveView'
import {
  useRecorderActive,
  startRecording,
  pauseRecording,
  resumeRecording,
  stopRecording,
  cancelRecording,
  getRecorderSnapshot,
  getLiveMinutes,
  setLiveMinutes,
  type MeetingMinutesDraft,
  writeLiveBridge,
  patchLiveBridge,
  subscribeRecorder,
} from './recorder'
import { loadDiskPref, saveDiskPref } from './prefs'
import {
  SALARY_WIDGET_KEY,
  normalizeStyle,
  disableSalaryWidgetConfig,
  type SalaryWidgetConfig,
} from './salaryWidgetConfig'

/** 节日页自定义分组图标：key → Lucide 组件，与 occasionGroups.ts 的 12 个 key 一一对应。 */
const OCCASION_ICON_COMPONENTS: Record<OccasionIconKey, typeof Circle> = {
  circle: Circle,
  heart: Heart,
  star: Star,
  sparkles: Sparkles,
  briefcase: Briefcase,
  graduation: GraduationCap,
  house: House,
  plane: Plane,
  car: Car,
  coffee: Coffee,
  music: Music,
  camera: Camera,
}

function OccasionGroupIcon({ icon, size = 13 }: { icon: OccasionIconKey; size?: number }) {
  const Component = OCCASION_ICON_COMPONENTS[icon] ?? Circle
  return <Component size={size} />
}

const DRAG_THRESHOLD = 5
const isTauriRuntime = () =>
  new URLSearchParams(window.location.search).get('runtime') === 'tauri' ||
  window.location.protocol === 'tauri:' ||
  navigator.userAgent.includes('Tauri') ||
  '__TAURI_INTERNALS__' in window ||
  '__TAURI__' in window

type HandleDragState = {
  startScreenY: number
  startHandleY: number
  height: number
  moved: boolean
  latestHandleY: number | null
}

/** 悬停自动展开:移入把手的防误触延时 / 展开态移出窗口的防抖收起延时。 */
const HOVER_EXPAND_DELAY_MS = 180
const HOVER_COLLAPSE_DELAY_MS = 300

// ===== [0.4.85] 贴边迁移实测校正闭环 =====
// 背景:applyBounds 隔帧三连写可能被打断(典型:换边瞬移后光标落窗外 →
// hoverAutoExpand 定时收起 → effect 重跑 token++),或单次 invoke 失败。
// 混合 DPI 下残留矩形会被 Windows 按旧屏口径缩放 → 面板裁切 = 用户反馈的
// 「切换贴边方向后窗口显示不完整」。旧自愈机制(签名轮询)只比对计算几何,
// dockGeomRef 又在写入前就登记了新值,发现不了这种背离 → 错误状态永久滞留。
//
// 底线:任何写入失败/被缩放,最多 4s 被 4s 轮询的实测比对发现并强制重迁,
// 且补写有「连续两轮偏差一致才写 + 轮次上限」双保险,绝不与 OS 拉扯死循环。

/** 窗口矩形容差(物理像素):位置 4px / 尺寸 2px,吸收 outerPosition 的口径噪声与圆整误差。 */
const DOCK_VERIFY_POS_TOL = 4
const DOCK_VERIFY_SIZE_TOL = 2

/** 最近一次窗口矩形写入时间(模块级:校正器与 4s 轮询共用,写后 1.5s 内轮询跳过实测)。 */
let dockLastWriteAt = 0

/** dock 迁移链路诊断日志:落 ~/.ticktask/logs/app.log,便于远程定位用户侧问题。 */
function dockLog(message: string) {
  void import('@tauri-apps/api/core')
    .then(({ invoke }) => invoke('app_log', { message: `[dock] ${message}` }))
    .catch(() => undefined)
}

/** 实测原生窗口矩形(物理像素);拿不到(窗口异常/已销毁)返回 null,调用方按「无法判定」跳过。 */
async function dockMeasureRect(): Promise<DockRect | null> {
  try {
    const { getCurrentWindow } = await import('@tauri-apps/api/window')
    const appWindow = getCurrentWindow()
    const [position, size] = await Promise.all([
      appWindow.outerPosition(),
      appWindow.outerSize(),
    ])
    if (!position || !size) return null
    return { x: position.x, y: position.y, width: size.width, height: size.height }
  } catch {
    return null
  }
}

function dockRectMatches(target: DockRect, actual: DockRect): boolean {
  return (
    Math.abs(actual.x - target.x) <= DOCK_VERIFY_POS_TOL &&
    Math.abs(actual.y - target.y) <= DOCK_VERIFY_POS_TOL &&
    Math.abs(actual.width - target.width) <= DOCK_VERIFY_SIZE_TOL &&
    Math.abs(actual.height - target.height) <= DOCK_VERIFY_SIZE_TOL
  )
}

/**
 * 迁移写入后的实测校正:读真实窗口矩形,与目标矩形不符才补写。
 *
 * 防振荡规则(勿删):偏差必须「连续两轮实测完全一致」才补写——单次偏差可能是
 * WM_DPICHANGED 正在收敛的中间态,立刻补写会与 OS 互相拉扯;连续相同偏差才
 * 说明写入真的丢了。总轮次上限 6,超限只记日志,等 4s 轮询兜底,绝不死循环。
 *
 * isStale:几何已被新迁移接管(dockGeomRef / layoutKey 变化)时中止。isOpen
 * 开关不改变这两个值,所以悬停收起触发的快路径重跑(零写入)不会打断校正。
 */
async function verifyDockBounds(
  geom: DockGeometry,
  target: DockRect,
  isStale: () => boolean,
): Promise<void> {
  const nextFrame = () =>
    new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
  let prevDeviation = ''
  for (let round = 0; round < 6; round += 1) {
    if (isStale()) return
    const actual = await dockMeasureRect()
    if (!actual) return
    if (dockRectMatches(target, actual)) {
      if (prevDeviation) dockLog(`bounds corrected on ${geom.monitorName ?? 'monitor'}`)
      return
    }
    const deviation = `${actual.x},${actual.y} ${actual.width}x${actual.height}`
    if (deviation !== prevDeviation) {
      // 偏差仍在变化:OS 可能在做 DPI 收敛,只记录等下一轮,不写。
      prevDeviation = deviation
      await nextFrame()
      continue
    }
    dockLog(
      `bounds mismatch (stable), rewriting: measured ${deviation}, want ${target.x},${target.y} ${target.width}x${target.height}`,
    )
    try {
      const { invoke } = await import('@tauri-apps/api/core')
      await invoke('set_main_window_bounds', {
        x: target.x,
        y: target.y,
        width: target.width,
        height: target.height,
      })
    } catch {
      return
    }
    dockLastWriteAt = performance.now()
    prevDeviation = ''
    await nextFrame()
  }
  dockLog('bounds verify gave up after retries; waiting for 4s watchdog')
}

function sortTasks(taskList: Task[]) {
  return [...taskList].sort((a, b) => {
    // 手动排序优先(拖拽产生的 sortOrder),其余按自动规则
    const ao = a.sortOrder ?? null
    const bo = b.sortOrder ?? null
    if (ao !== null && bo !== null && ao !== bo) return ao - bo
    if (ao !== null) return -1
    if (bo !== null) return 1

    if (Boolean(a.done) !== Boolean(b.done)) {
      return a.done ? 1 : -1
    }
    if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1
    if (a.isImportant !== b.isImportant) return a.isImportant ? -1 : 1

    const priorityDelta = PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority]
    if (priorityDelta !== 0) return priorityDelta

    return a.createdAt < b.createdAt ? 1 : -1
  })
}

/**
 * 周/月视图的排序:以「截止日期远近」为主排序键,日期越近越靠前(早的在前)。
 * 同日(或都无截止日期)时,再沿用既有的手动排序/完成态/置顶/重要/优先级规则。
 * 重复事项的虚拟实例 dueDate 已是发生日,因此与一次性任务天然按发生日混合排序。
 */
function sortByDue(taskList: Task[]) {
  return [...taskList].sort((a, b) => {
    const da = a.dueDate ?? null
    const db = b.dueDate ?? null
    if (da && db && da !== db) return da < db ? -1 : 1
    if (da && !db) return -1
    if (!da && db) return 1

    const ao = a.sortOrder ?? null
    const bo = b.sortOrder ?? null
    if (ao !== null && bo !== null && ao !== bo) return ao - bo
    if (ao !== null) return -1
    if (bo !== null) return 1

    if (Boolean(a.done) !== Boolean(b.done)) {
      return a.done ? 1 : -1
    }
    if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1
    if (a.isImportant !== b.isImportant) return a.isImportant ? -1 : 1

    const priorityDelta = PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority]
    if (priorityDelta !== 0) return priorityDelta

    return a.createdAt < b.createdAt ? 1 : -1
  })
}

// ---- 日期工具(日/周/月三个 tab 共用) ---------------------------------------

const WEEKDAY_KEYS = [
  'weekday.sun',
  'weekday.mon',
  'weekday.tue',
  'weekday.wed',
  'weekday.thu',
  'weekday.fri',
  'weekday.sat',
] as const
const pad2 = (n: number) => String(n).padStart(2, '0')

/** ISO(UTC) → 本地 "YYYY-MM-DD HH:mm",用于反馈历史时间展示。 */
function fmtTimeShort(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

function dayKeyOf(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

function dayKeyOfIso(iso: string | null): string | null {
  if (!iso) return null
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? null : dayKeyOf(d)
}

/** 事项是否覆盖某一天:处理日期起止区间(YYYY-MM-DD 字符串可直接比较)内都算;
 *  兼容旧数据(无 dueEndDate = 与 dueDate 同日)。 */
function taskCoversDay(t: Task, key: string): boolean {
  const start = dayKeyOfIso(t.dueDate)
  if (!start) return false
  if (start === key) return true
  const end = dayKeyOfIso(t.dueEndDate ?? null) ?? start
  return key >= start && key <= end
}

function parseDayKey(key: string): Date {
  return new Date(`${key}T00:00:00`)
}

function endOfDayForKey(key: string): string {
  const d = parseDayKey(key)
  d.setHours(23, 59, 0, 0)
  return d.toISOString()
}

function mondayOf(d: Date): Date {
  const r = new Date(d.getFullYear(), d.getMonth(), d.getDate())
  r.setDate(r.getDate() - ((r.getDay() + 6) % 7))
  return r
}

type TabKey = 'day' | 'week' | 'month' | 'birthday'

/** 顶部 tab 栏只放待办分类;黄历不进 tab,由顶栏图标按钮开关。 */
const TABS: { key: TabKey; labelKey: LocaleKey }[] = [
  { key: 'day', labelKey: 'tab.day' },
  { key: 'week', labelKey: 'tab.week' },
  { key: 'month', labelKey: 'tab.month' },
  { key: 'birthday', labelKey: 'tab.birthday' },
]

/** 系统头像表:avatar 字段存 'a1'~'a5'。 */
const AVATARS: Record<string, string> = {
  a1: avatarA1,
  a2: avatarA2,
  a3: avatarA3,
  a4: avatarA4,
  a5: avatarA5,
}
const AVATAR_KEYS = ['a1', 'a2', 'a3', 'a4', 'a5']

/** 生日弹窗的关系选项(渲染时经 t() 翻译,存储值为当前语言的文案)。 */
const BIRTHDAY_RELATION_KEYS = [
  'birthday.relation.self',
  'birthday.relation.family',
  'birthday.relation.friend',
  'birthday.relation.colleague',
  'birthday.relation.classmate',
] as const

/** 生日列表的排序键:先按「距离下一次生日还有几天」升序。 */
function sortBirthdays(items: Birthday[]): Birthday[] {
  return [...items].sort((a, b) => {
    const da = daysUntilBirthday(a.calendar, a.month, a.day, a.isLeapMonth) ?? 99_999
    const db = daysUntilBirthday(b.calendar, b.month, b.day, b.isLeapMonth) ?? 99_999
    if (da !== db) return da - db
    return a.name.localeCompare(b.name, 'zh-Hans-CN')
  })
}

/**
 * 某条生日记录「今年(或下一个)发生的那一个时刻」。
 * 公历直接取当年同月同日;农历先换算今年的对应公历日期。都再加提醒时分,
 * 并减去「提前 N 天」。
 */
function birthdayOccurrence(b: Birthday, from: Date): Date | null {
  const next = nextBirthdayDate(b.calendar, b.month, b.day, b.isLeapMonth, from)
  if (!next) return null
  const at = new Date(next)
  at.setHours(b.remindHour, b.remindMinute, 0, 0)
  if (b.remindDaysBefore > 0) at.setDate(at.getDate() - b.remindDaysBefore)
  return at
}

/** 生日当天的公历日期(不含提醒时分),用于列表展示。 */
const WEEKDAY_SHORT_KEYS = [
  'weekday.short.sun',
  'weekday.short.mon',
  'weekday.short.tue',
  'weekday.short.wed',
  'weekday.short.thu',
  'weekday.short.fri',
  'weekday.short.sat',
] as const

/** 倒计时文案:0→今天,1→明天,其余→N 天后。 */
function countdownLabel(days: number | null): string {
  if (days === null) return '—'
  if (days === 0) return t('date.today')
  if (days === 1) return t('date.tomorrow')
  if (days < 0) return t('date.past')
  if (days <= 30) return t('date.daysLater', { days })
  if (days <= 365) return t('date.monthsLater', { months: Math.round(days / 30) })
  return t('date.daysLater', { days })
}

function App() {
  const store = useTaskStore()
  // i18n:主界面可见文案(顶栏 tooltip / aria / toast)取当前语言;语言切换时整树重渲染。
  const { t, locale } = useI18n()
  // 会员权限:未登录 / 试用过期未激活 = 受限(云端同步、计薪组件、子任务、
  // 单日新建上限、提醒、生日纪念日均按此判定)。登录或激活后自动重渲染放行。
  const { fullAccess, account, showVip } = useAccount()
  // 快捷键监听只挂一次，用 ref 保存最新会员态供回调实时判定（避免重复挂载累积 listen）。
  const fullAccessRef = useRef(fullAccess)
  fullAccessRef.current = fullAccess
  const [isNative] = useState(() => isTauriRuntime())
  // 启动默认展开:此前默认收起,冷启动首帧只有贴边把手;在混合 DPI 或窗口尚未
  // 完成几何校正时把手会被裁出视口,表现为「托盘已有图标、桌面却什么都没有」,
  // 必须再点一次托盘 toggle 才看得到。默认展开后首帧就是完整面板。
  // 保留 ?open=0 作为调试用的强制收起入口。
  const [isOpen, setIsOpen] = useState(
    () => new URLSearchParams(window.location.search).get('open') !== '0',
  )
  const [isSettingsOpen, setIsSettingsOpen] = useState(
    () => new URLSearchParams(window.location.search).get('settings') === '1',
  )
  const [settings, updateSettings] = useSidebarSettings()
  const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth)
  const [viewportHeight, setViewportHeight] = useState(() => window.innerHeight)
  const [dragHandleY, setDragHandleY] = useState<number | null>(null)
  // 主窗统一几何:ref 供 48ms 点击穿透轮询读取,state 供 CSS 宽度 / 设置页提示使用。
  const dockGeomRef = useRef<DockGeometry | null>(null)
  const [dockGeom, setDockGeom] = useState<DockGeometry | null>(null)
  const [dockTick, setDockTick] = useState(0)
  const didNativeLayout = useRef(false)
  const dragState = useRef<HandleDragState | null>(null)
  const suppressNextClick = useRef(false)
  const workspaceRef = useRef<HTMLElement | null>(null)
  // 展开/收起动画:token 保证连点时旧循环立即让位;ref 表示「CSS 过渡进行中」,
  // 期间窗口保持可点(不穿透),避免面板还在滑出就把点击放给桌面。
  const dockAnimToken = useRef(0)
  const dockAnimatingRef = useRef(false)
  // 悬停自动展开:把手 mouseenter 的延时展开 timer(到期前移出把手则取消)。
  const hoverExpandTimer = useRef<number | null>(null)
  /** 上一次真正落位的几何,用于识别「切屏/改边/改宽度」迁移(迁移不做动画)。 */
  const appliedDockRef = useRef<{ geom: DockGeometry } | null>(null)
  /**
   * 上次落位时的「布局输入」签名。签名未变 ⇒ 原生窗口矩形必然没变,
   * 展开/收起可以走零 RPC 快路径,把动画 100% 交给 CSS 合成器。
   * 若每次点击都再发一次 set_size/set_position + 三次显示器查询,这些 IPC
   * 会挤进动画首帧,WebView2 重排 + 主线程排队就是残余「卡顿/不丝滑」的来源。
   */
  const dockSettingsKeyRef = useRef('')

  // ---- tab 页与主视图状态 ----------------------------------------------------

  const [activeTab, setActiveTab] = useState<TabKey>('day')
  // 埋点:tab 切换即页面访问
  useEffect(() => {
    trackPage(activeTab)
  }, [activeTab])
  const [selectedDateKey, setSelectedDateKey] = useState(() => dayKeyOf(new Date()))
  const [addSheetOpen, setAddSheetOpen] = useState(false)
  // 周/月视图日期栏「+」指定的目标日期;null = 走底部「添加事项」原有默认行为。
  const [addSheetDateKey, setAddSheetDateKey] = useState<string | null>(null)
  // 「恢复云端数据」的底部弹窗:true = 打开(展示覆盖/添加两种模式)
  const [restoreSheetOpen, setRestoreSheetOpen] = useState(false)
  const [settingsTaskId, setSettingsTaskId] = useState<string | null>(null)
  // 打开重复事项设置时记录其发生日,用于「仅删除该日期」选项。
  const [settingsOccurrenceKey, setSettingsOccurrenceKey] = useState<string | null>(null)
  // 重复事项的「本次 vs 整组」范围确认(改名 / 添加子任务)。
  const [recurScope, setRecurScope] = useState<
    | { kind: 'edit'; templateId: string; dateKey: string; newTitle: string }
    | { kind: 'child'; parentInstanceId: string; templateId: string; dateKey: string; title: string }
    | null
  >(null)
  const selectedChipRef = useRef<HTMLButtonElement | null>(null)
  const dateStripRef = useRef<HTMLDivElement | null>(null)
  // 日期条滚轮监听的卸载函数（在 rAF 内挂载，effect 清理时用）
  const wheelCleanupRef = useRef<(() => void) | null>(null)

  // 记节日 tab 的弹窗状态:null = 关闭;'new-birthday'/'new-festival'/'new-group:<名称>' = 新建;其余为要编辑的记录 id
  const [birthdaySheet, setBirthdaySheet] = useState<string | null>(null)
  // 节日分组的展开收起(收起时只显示分组标题)。key 为 kind(birthday/anniversary/group:<名称>)。
  const [occasionCollapsed, setOccasionCollapsed] = useState<Record<string, boolean>>({})
  // 自定义分组定义:仅节日页面使用,控制顺序与空分组展示;记录归属仍走 kind 字段。
  const [occasionGroups, setOccasionGroups] = useState<OccasionGroupDef[]>(() => loadOccasionGroups())
  // 分组管理弹窗开关。
  const [groupManageOpen, setGroupManageOpen] = useState(false)

  // 周/月视图的浏览锚点(支持上一周/下一周、上一月/下一月切换)
  const [weekAnchor, setWeekAnchor] = useState(() => mondayOf(new Date()).getTime())
  const [monthCursor, setMonthCursor] = useState(() => ({
    year: new Date().getFullYear(),
    month: new Date().getMonth(),
  }))

  // 选中日期滚动到可见位置。
  // 依赖里必须带上 activeTab:日期条在切换走后会重新挂载,滚动位置归零,
  // 若此时 selectedDateKey 没变(仍是今天),effect 不会触发,选中的格子会停在视野外。
  //
  // 这里不再用 scrollIntoView():它会把"所有可滚动祖先"一起滚动(包括侧栏
  // 主容器,导致整屏上下跳),而且 inline:'center' 每次点击都强行居中,日期条
  // 会来回位移、看起来是闪烁。改为只对日期条本身做水平滚动,并且选中项已经
  // 完整可见时直接不动。
  useEffect(() => {
    if (activeTab !== 'day') return
    const raf = requestAnimationFrame(() => {
      const strip = dateStripRef.current
      const chip = selectedChipRef.current
      if (!strip || !chip) return

      const stripRect = strip.getBoundingClientRect()
      const chipRect = chip.getBoundingClientRect()
      const offsetInView = chipRect.left - stripRect.left
      const gutter = 8

      // 已经完整可见 -> 不动,避免每次切换日期都抖动
      if (offsetInView >= gutter && chipRect.right <= stripRect.right - gutter) return

      const target =
        strip.scrollLeft + offsetInView - (strip.clientWidth - chipRect.width) / 2
      const maxScroll = strip.scrollWidth - strip.clientWidth
      const left = Math.max(0, Math.min(target, maxScroll))

      // 位移很小时直接瞬移,避免为了几像素播一段平滑滚动
      if (Math.abs(left - strip.scrollLeft) < 4) return
      strip.scrollTo({ left, behavior: 'smooth' })
    })
    return () => cancelAnimationFrame(raf)
  }, [activeTab, selectedDateKey])

  // ★2026-11-25 问题4：日待办日期条支持鼠标滚轮横向滑动。此前只能在日期条两端
  // 点击滚动（溢出区域无按钮，hover 也不滚）。滚轮的纵向增量映射为 scrollLeft；
  // 必须用原生非 passive 监听——React 的 onWheel 在根容器上是 passive 的，
  // preventDefault 不生效，页面会跟着竖向滚动。
  useEffect(() => {
    if (activeTab !== 'day') return
    const raf = requestAnimationFrame(() => {
      const strip = dateStripRef.current
      if (!strip) return
      const onWheel = (e: WheelEvent) => {
        const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX
        if (delta === 0) return
        e.preventDefault()
        strip.scrollLeft += delta
      }
      strip.addEventListener('wheel', onWheel, { passive: false })
      wheelCleanupRef.current = () => strip.removeEventListener('wheel', onWheel)
    })
    return () => {
      cancelAnimationFrame(raf)
      wheelCleanupRef.current?.()
      wheelCleanupRef.current = null
    }
  }, [activeTab])

  const todayKey = dayKeyOf(new Date())

  // ——— ★2026-11-23 跨日自动跟随（常驻进程跨天后日待办仍选中昨天的修复）———
  // 触发器：分钟级巡检（开销：每 60s 一次字符串比较，可忽略）+ 窗口转可见/聚焦
  // 补检（覆盖「次日再次展开工具」场景）。dayKey 变化即判定跨日：
  // - 日待办：仅当用户停留在「旧今天」时自动切到新今天；若用户当时特意选了
  //   其他日期（明天 / 历史），尊重选择不跳动；
  // - 周/月视图：仅当**当前正停在该视图**且锚点页不含新今天（跨周/跨月）时
  //   重置锚点，否则新今天的格子会在视野外。
  // todayKey 本身每次渲染都重算，日期条「今天」高亮天然正确，这里只补选中态。
  const todayKeyRef = useRef(todayKey)
  const selectedDateKeyRef = useRef(selectedDateKey)
  selectedDateKeyRef.current = selectedDateKey
  const activeTabRef = useRef(activeTab)
  activeTabRef.current = activeTab
  const weekAnchorRef = useRef(weekAnchor)
  weekAnchorRef.current = weekAnchor
  useEffect(() => {
    const check = () => {
      const tk = dayKeyOf(new Date())
      if (tk === todayKeyRef.current) return
      const prev = todayKeyRef.current
      todayKeyRef.current = tk
      if (selectedDateKeyRef.current === prev) setSelectedDateKey(tk)
      if (activeTabRef.current === 'week') {
        const mon = mondayOf(new Date()).getTime()
        if (mon !== weekAnchorRef.current) setWeekAnchor(mon)
      } else if (activeTabRef.current === 'month') {
        const d = new Date()
        setMonthCursor((c) =>
          c.year === d.getFullYear() && c.month === d.getMonth()
            ? c
            : { year: d.getFullYear(), month: d.getMonth() },
        )
      }
    }
    const iv = window.setInterval(check, 60_000)
    const onVis = () => {
      if (document.visibilityState === 'visible') check()
    }
    document.addEventListener('visibilitychange', onVis)
    window.addEventListener('focus', onVis)
    return () => {
      window.clearInterval(iv)
      document.removeEventListener('visibilitychange', onVis)
      window.removeEventListener('focus', onVis)
    }
  }, [])

  // ——— ★2026-11-24 周/月待办「点击筛选栏 → 底部日期弹窗 → 定位所选日期」———
  // rangeSheet = 当前打开的弹窗归属（week/month，null 关闭）；rangeJump = 待滚动
  // 定位的日期组（组标题挂 data-date）。选择后先切锚点再入队 jump，同一渲染批次
  // 更新 → effect 里 rAF 时 DOM 已是新分组，按 rect 差值只滚列表容器自身
  // （不用 scrollIntoView：会连带滚所有可滚动祖先，见上方日期条教训）。
  const [rangeSheet, setRangeSheet] = useState<null | 'week' | 'month'>(null)
  const [rangeJump, setRangeJump] = useState<{ key: string } | null>(null)
  const rangeListRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (!rangeJump) return
    const raf = requestAnimationFrame(() => {
      const container = rangeListRef.current
      const el = container?.querySelector<HTMLElement>(`[data-date="${rangeJump.key}"]`)
      if (container && el) {
        const cRect = container.getBoundingClientRect()
        const eRect = el.getBoundingClientRect()
        container.scrollTop += eRect.top - cRect.top - 10
      }
      setRangeJump(null)
    })
    return () => cancelAnimationFrame(raf)
  }, [rangeJump])
  /** 弹窗选定日期：切到该日期所在周/月，并入队滚动定位。 */
  const pickJumpDate = (key: string) => {
    const d = parseDayKey(key)
    if (rangeSheet === 'week') {
      setWeekAnchor(mondayOf(d).getTime())
    } else if (rangeSheet === 'month') {
      setMonthCursor({ year: d.getFullYear(), month: d.getMonth() })
    }
    setRangeJump({ key })
    setRangeSheet(null)
  }

  // 主窗收起是纯 CSS 平移（组件不卸载），弹窗 state 会残留导致再展开时仍显示。
  // 跟随 isOpen：收起即关闭日期弹窗（添加事项弹窗由既有逻辑处理，这里只管本弹窗）。
  useEffect(() => {
    if (!isOpen) setRangeSheet(null)
  }, [isOpen])

  // ---- 同步:顶部图标 + toast 反馈 -------------------------------------------

  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)

  // ★客服回复提醒(2026-12-11):未打开客服弹窗时若有新回复(在线客服 / 反馈 / 需求提报),
  //  在用户打开工具窗口时弹一次需主动关闭的提示条。用 localStorage ISO 水位去重:
  //  一旦提示过即写入水位,同一条回复无论是否查看都不再重复打扰;打开弹窗时不提示。
  const [replyNotice, setReplyNotice] = useState(false)
  const replyNoticePendingRef = useRef('')
  const supportSheetOpenRef = useRef(false)
  const isOpenRef = useRef(false)
  isOpenRef.current = isOpen

  // 读取当前「未读客服回复」的最新时间:在线客服取 last_agent_at;
  // 反馈/需求提报取未读条目最新一条回复的 created_at。两类取最新者。
  const latestReplyAt = useCallback(async (): Promise<string> => {
    let newest = ''
    try {
      const r = await chatUnread()
      if (r.unread > 0 && r.last_agent_at && r.last_agent_at > newest) newest = r.last_agent_at
    } catch {
      /* 网络异常本次跳过 */
    }
    try {
      const items = await fetchFeedbackHistory()
      for (const f of items) {
        if (!f.unread || !f.replies.length) continue
        const last = f.replies[f.replies.length - 1]?.created_at || ''
        if (last > newest) newest = last
      }
    } catch {
      /* 未登录或网络异常:仅在线客服一路有效 */
    }
    return newest
  }, [])

  // 立即显示提示:写入水位(同一条回复此后不再提示,不管是否查看),清挂起态。
  const showReplyNotice = useCallback((at: string) => {
    setReplyNoticeCursor(at)
    replyNoticePendingRef.current = ''
    setReplyNotice(true)
  }, [])

  const flushReplyNotice = useCallback(() => {
    if (!replyNoticePendingRef.current || supportSheetOpenRef.current) return
    showReplyNotice(replyNoticePendingRef.current)
  }, [showReplyNotice])

  // 检测新回复:晚于水位且客服弹窗未开 → 挂起。若工具窗口正当面展开则立即显示,
  // 否则等用户打开/切回窗口时再显示。
  const detectReplyNotice = useCallback(async () => {
    if (supportSheetOpenRef.current || replyNoticePendingRef.current) return
    const newest = await latestReplyAt()
    if (!newest || newest <= getReplyNoticeCursor()) return
    replyNoticePendingRef.current = newest
    if (isOpenRef.current && document.visibilityState === 'visible') flushReplyNotice()
  }, [latestReplyAt, flushReplyNotice])

  // 检测时机:挂载 + 每 5 分钟(仅窗口可见) + 窗口聚焦/重新可见 + 面板展开。
  // 降频至 5 分钟:回复提醒无需 30 秒实时性,聚焦/展开时立即补查保证不漏。
  useEffect(() => {
    let alive = true
    const run = () => {
      if (alive && document.visibilityState === 'visible') void detectReplyNotice()
    }
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        flushReplyNotice()
        run()
      }
    }
    run()
    const timer = window.setInterval(run, 5 * 60_000)
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onVisible)
    // 客服弹窗开关态由 SidebarSettingsPanel 通过事件回传
    const onSupportState = (e: Event) => {
      supportSheetOpenRef.current = (e as CustomEvent<boolean>).detail === true
      if (supportSheetOpenRef.current) {
        setReplyNotice(false)
        replyNoticePendingRef.current = ''
        // 用户正在查看:水位推进到当前最新,关窗后不再重复打扰
        void latestReplyAt().then((at) => {
          if (at) {
            setReplyNoticeCursor(at)
            replyNoticePendingRef.current = ''
          }
        })
      }
    }
    window.addEventListener(SUPPORT_STATE_EVENT, onSupportState)
    return () => {
      alive = false
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', onVisible)
      window.removeEventListener(SUPPORT_STATE_EVENT, onSupportState)
    }
  }, [detectReplyNotice, flushReplyNotice, latestReplyAt])

  // 面板由收起 → 展开:立即补查并提示挂起回复。
  useEffect(() => {
    if (isOpen) {
      flushReplyNotice()
      void detectReplyNotice()
    }
  }, [isOpen, flushReplyNotice, detectReplyNotice])

  // ---- 版本更新:App 根统一持有状态,首页弹窗与设置页共用同一份进度 -------------
  const [appVersion, setAppVersion] = useState('')
  const [updateState, setUpdateState] = useState<UpdateState>({ status: 'idle' })
  /** 已检查到新版本但尚未展示的弹窗数据(收起侧栏时先暂存)。 */
  const [updateNotice, setUpdateNotice] = useState<UpdateNotice | null>(null)
  const [updateNoticeOpen, setUpdateNoticeOpen] = useState(false)
  /** StrictMode 双挂载守卫:一次启动最多弹一次。 */
  const updatePromptedRef = useRef(false)

  // 全局登录弹窗 + 未登录引导弹窗:受限功能点击时分流——未登录 → 引导去登录;
  // 已登录但非会员(试用过期) → 维持「会员功能」提示 toast。
  const [loginModalOpen, setLoginModalOpen] = useState(false)
  const [loginView, setLoginView] = useState<'auth' | 'password'>('auth')
  const [loginGuide, setLoginGuide] = useState<{ open: boolean }>({ open: false })
  /** 全局弹窗的挂载点:挂进 .todo-sidebar 而非 document.body,让 absolute 遮罩只覆盖
   *  工具面板(左侧透明把手区不受遮罩/卡片影响),并继承 .workspace 上的主题变量。
   *  用 callback ref + state 拿节点,避免 render 阶段 querySelector 拿不到 DOM。 */
  const [sidebarHost, setSidebarHost] = useState<HTMLElement | null>(null)

  // 任意入口派发 OPEN_LOGIN_EVENT → 打开全局登录弹窗(例如引导弹窗「去登录」按钮);
  // 派发 OPEN_LOGIN_GUIDE_EVENT → 打开「去登录」引导弹窗(未登录用户点击受限功能)。
  // ⚠️ 引导文案不再点名具体功能、也不承诺「登录后即可使用」:登录只是解锁的前提,
  // 具体能力还取决于账号当前是否在试用期 / 已激活会员,故事件携带的功能名不再读取。
  useEffect(() => {
    const openLogin = () => {
      setLoginView('auth')
      setLoginModalOpen(true)
    }
    const openGuide = () => setLoginGuide({ open: true })
    window.addEventListener(OPEN_LOGIN_EVENT, openLogin)
    window.addEventListener(OPEN_LOGIN_GUIDE_EVENT, openGuide)
    return () => {
      window.removeEventListener(OPEN_LOGIN_EVENT, openLogin)
      window.removeEventListener(OPEN_LOGIN_GUIDE_EVENT, openGuide)
    }
  }, [])

  // 受限功能统一拦截入口:未登录弹「去登录」引导;已登录非会员维持会员提示。
  const handleLocked = (feature: string) => {
    if (!account) {
      setLoginGuide({ open: true })
    } else {
      setToast({ kind: 'err', text: memberOnly(feature) })
    }
  }

  // 启动取当前版本号 + 拉取远程法定节假日。原先这两件事挂在设置页组件里,
  // 用户不进设置页就不跑;上移到根后首页弹窗才能拿到版本号,节假日也不再依赖设置页。
  /** 能力表就绪触发器:仅用于强制重渲染,不承载业务数据(真源在 platformCapabilities 模块)。 */
  const [capsTick, setCapsTick] = useState(0)

  useEffect(() => {
    void currentAppVersion()
      .then(setAppVersion)
      .catch(() => setAppVersion(''))
    void loadHolidays()
    // 平台能力表:进程内取一次即可(模块缓存)。加载完成后触发一次重渲染,
    // 让顶栏 / 设置页等受控入口按真实能力刷新;加载前的首帧已由 splitTopbarTools 兜底隐藏。
    void loadCapabilities().then(() => setCapsTick((n) => n + 1))
  }, [])

  // 启动约 1.5s 后检查更新:version.json 判定最新版本 + 安装包 URL,
  // /api/releases 的版本记录提供弹窗文案。检查失败静默(设置页仍可手动检查)。
  // **检查与展示分离**:收起侧栏时只暂存数据,等展开再弹,避免贴边状态糊全屏遮罩。
  useEffect(() => {
    if (!appVersion) return
    let alive = true
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          await loadCapabilities()
          const latest = await fetchLatestVersion()
          if (!alive) return
          const hasNew = isNewerVersion(latest.version, appVersion)
          setUpdateState(
            hasNew
              ? { status: 'available', version: latest.version, url: latest.url }
              : { status: 'latest' },
          )
          if (!hasNew) return
          // Mac 无应用内安装能力:只更新状态,不弹更新弹窗(设置页仍显示新版提示并导向官网)。
          if (!caps().inAppUpdate) return
          // 版本记录:网络优先,失败用本地缓存;都没有时靠 notes 兜底,不阻塞弹窗。
          let releases = readReleaseCache() ?? []
          try {
            releases = await fetchReleases()
          } catch {
            /* 静默降级到缓存 */
          }
          if (!alive) return
          const exact = releases.find((r) => r.version === latest.version) ?? null
          setUpdateNotice({
            version: latest.version,
            url: latest.url,
            notes: latest.notes,
            date: exact?.release_date ?? '',
            title: exact?.title ?? '',
            items: exact?.items ?? [],
            missed: missedVersions(releases, appVersion, latest.version),
            releases,
          })
        } catch {
          /* 检查失败不打扰用户 */
        }
      })()
    }, 1500)
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [appVersion])

  // 仅侧栏展开、且没有其他全局弹窗占用时展示。去重标记改由弹窗组件在
  // **真正渲染成功后**写入(见 UpdateNoticeSheet);以前在「决定展示」时就写,
  // 弹窗自身渲染崩溃也会白耗这一版唯一一次机会,用户重启再也看不到更新说明。
  useEffect(() => {
    if (!updateNotice || updatePromptedRef.current) return
    if (isUpdateShown(updateNotice.version)) {
      setUpdateNotice(null)
      return
    }
    if (!isOpen || loginGuide.open || loginModalOpen) return
    updatePromptedRef.current = true
    setUpdateNoticeOpen(true)
  }, [isOpen, updateNotice, loginGuide.open, loginModalOpen])

  // 账号分库:启动时把游客库数据并入已登录账号库后广播,这里弹 toast 告知。
  useEffect(() => {
    const onMigrated = (e: Event) => {
      const n = (e as CustomEvent<number>).detail
      if (typeof n === 'number' && n > 0)
        setToast({ kind: 'ok', text: t('sync.mergedLocal', { count: n }) })
    }
    window.addEventListener(DATA_MIGRATED_EVENT, onMigrated)
    return () => window.removeEventListener(DATA_MIGRATED_EVENT, onMigrated)
  }, [])

  // 便利签:磁盘回灌 + 注册快捷键 + 处理「转待办」请求,逻辑全在 notes/useNotesBridge。
  useNotesBridge({
    noteShortcut: settings.noteShortcut,
    store,
    setToast: (kind, text) => setToast({ kind, text }),
  })

  // 剪贴板浮窗快捷键:设置变化时注册 / 重注册。非会员不注册(会员专属);
  // 会员态变化(fullAccess)时也重注册 / 注销。失败静默降级(多为与系统快捷键冲突)。
  useEffect(() => {
    void applyClipboardShortcut(fullAccess ? settings.clipboardShortcut : '').then((r) => {
      if (!r.ok) console.warn('[clipboard] 快捷键注册失败:', r.error)
    })
  }, [settings.clipboardShortcut, fullAccess])

  // 会员态变化(登录 / 激活 / 试用过期)时,统一对齐各会员功能的后端状态:
  // - 后台剪贴板监听按会员开关启停(非会员彻底不记录);
  // - 截图 / 贴图快捷键按会员态重注册 / 注销(applyShortcuts 内部已自闸)。
  // 首次挂载也会执行,据此设置初始开关。
  useEffect(() => {
    void clipboardSetActive(fullAccess)
    // Mac 端截图/贴图能力关闭:绝不注册其全局快捷键,否则用户按了没反应却找不到入口。
    // applyShortcuts 内部只看会员态与 enabled,不会读能力表,必须在这里 gate。
    if (!caps().screenshot) return
    void import('./screenshot/shortcuts').then((m) => m.applyShortcuts()).catch(() => {})
  }, [fullAccess])

  const prevSyncStatus = useRef(store.syncState.status)

  useEffect(() => {
    const status = store.syncState.status
    if (prevSyncStatus.current === 'syncing' && status === 'idle') {
      setToast({ kind: 'ok', text: t('sync.success') })
    } else if (prevSyncStatus.current === 'syncing' && status === 'error') {
      // 未登录/非会员(如刚登出)不弹同步失败:此时本就不该同步,弹窗只会造成困扰。
      if (fullAccess) {
        setToast({
          kind: 'err',
          text: t('sync.failReason', {
            message: store.syncState.lastError ?? t('sync.error.network'),
          }),
        })
      }
    }
    prevSyncStatus.current = status
  }, [store.syncState.status, store.syncState.lastError, fullAccess])

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), 2800)
    return () => window.clearTimeout(timer)
  }, [toast])

  const onHeaderSync = () => {
    if (!store.syncConfig.enabled) {
      setToast({ kind: 'err', text: t('sync.needLogin') })
      return
    }
    // 会员闸门:受限用户(未登录 / 试用过期未激活)不能上传云端。
    if (!fullAccess) {
      handleLocked(t('feature.cloudSync'))
      return
    }
    trackFeature('sync')
    store.triggerSync()
  }

  // 「恢复云端数据」:唤起底部弹窗选择模式后执行,结果用 toast 精确反馈。
  const handleRestore = async (mode: 'overwrite' | 'merge') => {
    setRestoreSheetOpen(false)
    // 会员闸门:受限用户不能从云端恢复数据。
    if (!fullAccess) {
      handleLocked(t('feature.restoreCloud'))
      return
    }
    if (!store.syncConfig.enabled) {
      setToast({ kind: 'err', text: t('sync.needLogin') })
      return
    }
    const r = await store.restoreFromCloud(mode)
    if (!r.ok) {
      setToast({
        kind: 'err',
        text: t('restore.fail', { message: r.reason ?? t('restore.error.unknown') }),
      })
      return
    }
    if (mode === 'overwrite') {
      setToast({
        kind: 'ok',
        text: t('restore.overwriteDone', { added: r.added ?? 0, removed: r.removed ?? 0 }),
      })
    } else {
      setToast({
        kind: 'ok',
        text: t('restore.mergeDone', { added: r.added ?? 0, skipped: r.skipped ?? 0 }),
      })
    }
  }

  const lastSyncLabel = useMemo(() => {
    const times = [store.syncState.lastPushAt, store.syncState.lastPullAt].filter(
      (x): x is string => Boolean(x),
    )
    if (times.length === 0) return ''
    const latest = new Date(times.sort()[times.length - 1])
    if (Number.isNaN(latest.getTime())) return ''
    return `${pad2(latest.getHours())}:${pad2(latest.getMinutes())}`
  }, [store.syncState.lastPushAt, store.syncState.lastPullAt])

  // 黄历是独立页面(仿设置页):顶栏图标进入,右上角 X 关闭。
  // 不占 tab,也不切换 activeTab;打开时整块替换侧栏内容。
  const [huangliOpen, setHuangliOpen] = useState(false)
  const toggleHuangli = () => {
    setClotheslineOpen(false)
    setFileDeskOpen(false)
    setHuangliOpen((c) => {
      if (!c) trackPage('huangli')
      return !c
    })
  }

  // 计算器是独立页面(仿设置页 / 万年历):顶栏图标进入,标题"计算器"。
  const [calculatorOpen, setCalculatorOpen] = useState(false)
  const toggleCalculator = () => {
    setClotheslineOpen(false)
    setFileDeskOpen(false)
    setCalculatorOpen((c) => {
      if (!c) trackPage('calculator')
      return !c
    })
  }

  // 牛马计薪器:顶栏独立入口图标(位于计算器左侧),点击打开计薪页面。
  const [salaryOpen, setSalaryOpen] = useState(false)
  const toggleSalary = () => {
    setClotheslineOpen(false)
    setFileDeskOpen(false)
    setSalaryOpen((c) => {
      if (!c) trackPage('salary')
      return !c
    })
  }

  // 录音机:顶栏独立入口图标(位于牛马计薪器左侧),点击打开录音页面。
  // 录音引擎独立于页面生命周期,录音中图标亮红点(useRecorderActive 仅订阅状态变化)。
  const [recorderOpen, setRecorderOpen] = useState(false)
  const toggleRecorder = () => {
    setClotheslineOpen(false)
    setFileDeskOpen(false)
    // 录音为会员专属,但闸门设在页内的「开始录音」按钮(RecorderView.handleStart):
    // 非会员仍可进页查看 / 回放 / 管理已有录音,点录音时才提示开通。
    setRecorderOpen((c) => {
      if (!c) trackPage('recorder')
      return !c
    })
  }
  const recorderActive = useRecorderActive()
  // 晾衣绳配置页(0.4.65:仿设置页的独立页面)。非会员可用(拉新记忆点),无闸门。
  const [clotheslineOpen, setClotheslineOpen] = useState(false)
  const toggleClothesline = () => {
    setClotheslineOpen((c) => {
      if (!c) {
        // 与其余独立页面互斥:避免多个绝对定位 PageShell 叠加。
        setIsSettingsOpen(false)
        setHuangliOpen(false)
        setCalculatorOpen(false)
        setSalaryOpen(false)
        setRecorderOpen(false)
        setFileDeskOpen(false)
        trackPage('clothesline')
      }
      return !c
    })
  }
  // ★2026-11-18 归档：归档页（便利签/随手记/番茄）。同 PageShell 独立页互斥模式,
  // 非会员可用,无闸门。入口:顶栏「更多」(默认) / 晾衣绳 ＋ 菜单 / 全局快捷键 Alt+A。
  const [archiveOpen, setArchiveOpen] = useState(false)
  /** 归档条目总数（ArchiveView 上报），渲染在顶栏 actions 插槽。 */
  const [archiveCount, setArchiveCount] = useState(0)
  /** ★2026-11-22 归档飞入反馈：会话内落地次数 + 脉冲触发键（顶栏归档角标）。 */
  const [archiveLanded, setArchiveLanded] = useState(0)
  const [archivePulseKey, setArchivePulseKey] = useState(0)
  /** 归档页打开态的实时镜像：角标监听在归档页打开时不再累加（避免清零后又冒出数字）。 */
  const archiveOpenRef = useRef(false)
  const openArchivePage = () => {
    // 与其余独立页面互斥,避免多个绝对定位 PageShell 叠加。
    setIsSettingsOpen(false)
    setHuangliOpen(false)
    setCalculatorOpen(false)
    setSalaryOpen(false)
    setRecorderOpen(false)
    setClotheslineOpen(false)
    setFileDeskOpen(false)
    setArchiveOpen(true)
    archiveOpenRef.current = true
    setArchiveLanded(0) // 进入归档页即视为已读：角标清零
    setIsOpen(true) // 主窗若收起则展开
    trackPage('archive')
  }
  // 桌面文件整理：主窗内二级页（PageShell），与其余独立页面互斥；
  // 由贴边把手组上方的新把手点击打开，同时展开主窗。
  const [fileDeskOpen, setFileDeskOpen] = useState(false)
  const [fileDeskSettingsOpen, setFileDeskSettingsOpen] = useState(false)
  const [fileDeskSweepToken, setFileDeskSweepToken] = useState(0)
  const [fileDeskViewMode, setFileDeskViewModeState] = useState<FileDeskViewMode>(getFileDeskViewMode)
  useEffect(
    () => subscribeFileDeskViewMode(() => setFileDeskViewModeState(getFileDeskViewMode())),
    [],
  )
  const openFileDeskPage = () => {
    setIsSettingsOpen(false)
    setHuangliOpen(false)
    setCalculatorOpen(false)
    setSalaryOpen(false)
    setRecorderOpen(false)
    setClotheslineOpen(false)
    setArchiveOpen(false)
    archiveOpenRef.current = false
    setFileDeskOpen(true)
    setIsOpen(true)
    trackPage('file-desk')
  }
  // 主设置页总开关同步到 Rust watcher；关闭时立即停接管。
  useEffect(() => {
    if (!isNative) return
    void deskSetEnabled(settings.showFileDeskHandle).catch(() => undefined)
  }, [isNative, settings.showFileDeskHandle])
  // ★2026-11-18 归档：全局快捷键（默认 Alt+A）→ 唤起主窗并打开归档页。
  // 非会员功能不设闸门；注册失败静默记录（与便利签快捷键同策略，不反复打扰）。
  useEffect(() => {
    void applyArchiveShortcut(settings.archiveShortcut).then((r) => {
      if (!r.ok) console.warn('[archive] 归档快捷键注册失败:', r.error)
    })
  }, [settings.archiveShortcut])
  useEffect(() => {
    // 触发监听只挂一次；openArchivePage 闭包里全是稳定 setState,首次快照即可用。
    void initArchiveShortcutTrigger(() => openArchivePage())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  // 桌面文件整理的两项全局快捷键：打开整理页 / 收纳当前桌面（手动模式）。
  useEffect(() => {
    void applyFileDeskOpenShortcut(settings.fileDeskOpenShortcut).catch((e) =>
      console.warn('[file-desk] 打开整理页快捷键注册失败:', e),
    )
  }, [settings.fileDeskOpenShortcut])
  useEffect(() => {
    void applyFileDeskSweepShortcut(settings.fileDeskSweepShortcut).catch((e) =>
      console.warn('[file-desk] 收纳当前桌面快捷键注册失败:', e),
    )
  }, [settings.fileDeskSweepShortcut])
  useEffect(() => {
    let cancelled = false
    let u1: (() => void) | null = null
    let u2: (() => void) | null = null
    void listen(FILE_DESK_OPEN_TRIGGER, () => { if (!cancelled) openFileDeskPage() })
      .then((fn) => { if (cancelled) fn(); else u1 = fn })
    void listen(FILE_DESK_SWEEP_TRIGGER, () => {
      if (cancelled) return
      openFileDeskPage()
      setFileDeskSweepToken((n) => n + 1)
    }).then((fn) => { if (cancelled) fn(); else u2 = fn })
    return () => {
      cancelled = true
      if (u1) u1()
      if (u2) u2()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  // ★2026-11-22 全局速记（随手记）：会员专属，默认 Ctrl+Shift+Y。
  // 非会员注销快捷键（与剪贴板同策略：fullAccess ? 快捷键 : ''）。
  useEffect(() => {
    void applyQuickNoteShortcut(fullAccess ? settings.quickNoteShortcut : '').then((r) => {
      if (!r.ok) console.warn('[quickNote] 快捷键注册失败:', r.error)
    })
  }, [settings.quickNoteShortcut, fullAccess])
  useEffect(() => {
    // 快捷键触发 → 会员闸门 → 打开桌面录入窗；监听只挂一次，闸门在回调内实时读 fullAccessRef。
    void initQuickNoteTrigger(() => {
      if (!fullAccessRef.current) {
        handleLocked(t('tool.quickNote'))
        return
      }
      void openQuickNoteWindow(true)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  // ★2026-11-22 归档飞入落地：绳窗/速记窗动画结束后广播 → 顶栏归档角标 +1 并脉冲。
  // 监听只挂一次，setState 全是稳定 setter（与归档快捷键触发同一策略）。
  useEffect(() => {
    let un: (() => void) | undefined
    void listen(CL_ARCHIVE_LANDED, () => {
      // 归档页正打开 = 用户已看到归档内容，不再累加未读角标。
      if (archiveOpenRef.current) return
      setArchiveLanded((n) => n + 1)
      setArchivePulseKey((n) => n + 1)
    }).then((u) => {
      un = u
    }).catch(() => undefined)
    return () => un?.()
  }, [])
  // ref 始终跟随归档页真实开合，兜底任何新增的关闭路径。
  useEffect(() => {
    archiveOpenRef.current = archiveOpen
  }, [archiveOpen])
  // ＋ 菜单第 7 行常驻置顶开关的真源镜像(写入只走 clothesline_set_always_on_top)。
  // 挂载即读磁盘真源(不硬编码 true)，并监听绳窗右键 / 其它入口的置顶变更，
  // 保证 ＋ 菜单显示与窗口实际置顶态始终一致。
  const [clTopmost, setClTopmost] = useState(true)
  useEffect(() => {
    let cancelled = false
    let un: (() => void) | undefined
    void clGetSettings()
      .then((s) => {
        if (!cancelled) setClTopmost(s.always_on_top)
      })
      .catch(() => undefined)
    void listen<boolean>('clothesline-topmost-changed', (e) => {
      if (!cancelled) setClTopmost(e.payload)
    })
      .then((fn) => {
        if (cancelled) fn()
        else un = fn
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
      un?.()
    }
  }, [])
  const toggleClTopmost = () => {
    const next = !clTopmost
    setClTopmost(next) // 乐观更新；失败回滚(事件监听也会同步真源)
    void clSetAlwaysOnTop(next).catch(() => setClTopmost(!next))
  }

  // 晾衣绳「打开原内容 · 待办」：只切到对应清单 + 日期并关掉设置页，
  // 不触碰任务数据（绳窗绝不直连 SQLite，避免第二个 repo 实例与同步引擎打架）。
  useEffect(() => {
    let cancelled = false
    let un: (() => void) | undefined
    // 2026-11-15 反馈2：绳窗 ＋ 菜单「晾衣绳设置」→ 主窗折叠时先展开侧栏，
    // 再打开晾衣绳设置页（与其它独立页面互斥，见 toggleClothesline 的互斥逻辑）。
    void listen<unknown>(CL_OPEN_SETTINGS, () => {
      if (cancelled) return
      setIsSettingsOpen(false)
      setHuangliOpen(false)
      setCalculatorOpen(false)
      setSalaryOpen(false)
      setRecorderOpen(false)
      // ★修复：归档页与其他独立页面同为 .page-panel(absolute inset:0 z-index:20)，
      //   且 DOM 顺序在设置页之后。先前只关了上面几页却漏了归档，导致归档页打开过时
      //   再点「晾衣绳设置」，设置页虽 open 却被归档页整块盖住 → 看起来「点了没反应」。
      //   与 openArchivePage() 的互斥逻辑对齐：这里也要关归档并复位角标镜像。
      setArchiveOpen(false)
      archiveOpenRef.current = false
      setClotheslineOpen(true)
      setIsOpen(true)
    })
      .then((fn) => {
        if (cancelled) fn()
        else un = fn
      })
      .catch(() => undefined)
    // ★2026-11-18 归档：绳窗 ＋ 菜单「归档」→ 唤起主窗并打开归档页（不改绳身展开态）。
    void listen<unknown>(CL_OPEN_ARCHIVE, () => {
      if (cancelled) return
      openArchivePage()
    })
      .then((fn) => {
        if (cancelled) fn()
        else un = fn
      })
      .catch(() => undefined)
    void listen<{ id: string }>(CL_OPEN_TASK, (e) => {
      if (cancelled) return
      const task = store.tasks.find((x) => x.id === e.payload.id)
      if (!task) {
        setToast({ kind: 'err', text: t('toast.taskDeleted') })
        return
      }
      setActiveTab(task.listId === 'month' ? 'month' : 'day')
      if (task.dueDate) setSelectedDateKey(task.dueDate.slice(0, 10))
      setClotheslineOpen(false)
      setToast({ kind: 'ok', text: t('toast.taskLocated') })
    })
      .then((fn) => {
        if (cancelled) fn()
        else un = fn
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
      un?.()
    }
  }, [store.tasks, setClotheslineOpen, setActiveTab, setSelectedDateKey])

  // ★2026-11-15 一键录音：绳窗遥控主窗录音引擎（主窗是 recorder.ts 单例唯一宿主）。
  // 主窗职责：① 执行 CL_RECORDER_CMD（start/pause/resume/reset/save/abort）；
  // ② subscribeRecorder 把引擎快照广播回绳窗（CL_RECORDER_STATE，录音中约 5Hz）。
  // cardId/title 是 start 命令带来的绳卡关联：广播与终态都带回 cardId，绳窗据此把
  // 状态渲染到对应卡片；录音页发起的录音 cardId=null，绳窗忽略。
  useEffect(() => {
    let recCardId: string | null = null
    let recTitle: string | null = null
    let unCmd: (() => void) | undefined
    let alive = true
    const emitState = (extra?: Partial<ClRecorderState>) => {
      if (!alive) return
      const s = getRecorderSnapshot()
      const payload: ClRecorderState = {
        status: s.status,
        elapsedMs: s.elapsedMs,
        title: recTitle,
        cardId: recCardId,
        error: s.error,
        done: null,
        ...extra,
      }
      // 单向只读镜像：会议纪要独立窗与主窗分属不同 WebView 上下文，
      // 无法共享 recorder.ts 单例，经此桥读取实时录音状态与当前草稿。
      writeLiveBridge({
        status: s.status,
        startedAtIso: s.startedAtIso,
        title: recTitle,
        cardId: recCardId,
        minutes: getLiveMinutes(),
      })
      void emit(CL_RECORDER_STATE, payload).catch(() => undefined)
    }
    const failStart = (error: string) => {
      emitState({ status: 'idle', done: 'failed', error })
      recCardId = null
      recTitle = null
    }
    const beginFromCmd = async (cardId: string, title: string) => {
      recCardId = cardId
      recTitle = title
      if (getRecorderSnapshot().status !== 'idle') {
        failStart(t('recorder.busy'))
        return
      }
      await startRecording({ title })
      const s = getRecorderSnapshot()
      if (s.status === 'idle' && s.error) failStart(s.error)
      else emitState()
    }
    void listen<ClRecorderCmd>(CL_RECORDER_CMD, (e) => {
      const cmd = e.payload
      void (async () => {
        switch (cmd.action) {
          case 'start':
            await beginFromCmd(cmd.cardId, cmd.title)
            return
          case 'pause':
            pauseRecording()
            emitState()
            return
          case 'resume':
            resumeRecording()
            emitState()
            return
          case 'reset': {
            // 重置 = 重新计时：丢弃已录内容（删半成品文件），以卡上当前标题立即重开。
            const s0 = getRecorderSnapshot()
            if (s0.status !== 'recording' && s0.status !== 'paused') return
            await cancelRecording()
            await beginFromCmd(recCardId ?? '', cmd.title)
            return
          }
          case 'save': {
            const res = await stopRecording('manual', { title: cmd.title, cardId: recCardId ?? undefined })
            emitState(
              res
                ? { status: 'idle', done: 'saved', error: null }
                : { status: 'idle', done: 'failed', error: t('recorder.noActive') },
            )
            recCardId = null
            recTitle = null
            return
          }
          case 'rename': {
            // 绳卡改名同步会议标题，保证与音频文件名恒等。
            recTitle = cmd.title
            setLiveMinutes({ title: cmd.title })
            emitState()
            return
          }
          case 'abort':
            await cancelRecording()
            emitState({ status: 'idle' })
            recCardId = null
            recTitle = null
            return
        }
      })()
    })
      .then((fn) => {
        if (!alive) fn()
        else unCmd = fn
      })
      .catch(() => undefined)
    // 会议纪要独立窗在录音中编辑草稿：代理写主窗单例，再同步只读镜像与绳卡标题。
    let unDraft: (() => void) | undefined
    void listen<Partial<MeetingMinutesDraft>>(CL_MINUTES_LIVE_DRAFT, (e) => {
      const patch = e.payload
      if (!patch || !getLiveMinutes()) return
      setLiveMinutes(patch)
      const minutes = getLiveMinutes()
      patchLiveBridge({ minutes, title: minutes?.title ?? recTitle })
      if (patch.title !== undefined && patch.title !== recTitle) {
        recTitle = patch.title
        emitState()
        void emit(CL_RECORDER_MINUTES_TITLE, { title: patch.title }).catch(() => undefined)
      }
    })
      .then((fn) => {
        if (!alive) fn()
        else unDraft = fn
      })
      .catch(() => undefined)
    // 会议纪要独立窗唤起时主动拉取最新状态，避免只读镜像滞后显示「暂无录音记录」。
    let unStateRequest: (() => void) | undefined
    void listen(CL_MINUTES_STATE_REQUEST, () => {
      if (alive) emitState()
    })
      .then((fn) => {
        if (!alive) fn()
        else unStateRequest = fn
      })
      .catch(() => undefined)
    // 状态广播：录音中由 200ms 计时 tick 驱动（约 5Hz）；空闲且无绳卡关联时不刷屏。
    const unSub = subscribeRecorder(() => {
      if (recCardId !== null || getRecorderSnapshot().status !== 'idle') emitState()
    })
    return () => {
      alive = false
      unSub()
      unCmd?.()
      unDraft?.()
      unStateRequest?.()
    }
  }, [])

  // ---- 首页顶栏快捷入口:动态槽位 + 「⋯ 更多」溢出菜单 -----------------------
  const [moreOpen, setMoreOpen] = useState(false)
  /** 「管理顶栏入口…」直达设置页并自动打开配置弹窗:自增 token,由 TopbarToolsSetting 消费后清零。 */
  const [topbarFocus, setTopbarFocus] = useState(0)
  const consumeTopbarFocus = useCallback(() => setTopbarFocus(0), [])
  const moreMenuRef = useRef<HTMLDivElement | null>(null)
  const moreBtnRef = useRef<HTMLButtonElement | null>(null)

  const topbar = useMemo(
    // capsTick 作为依赖:能力表加载完成后重算,Mac 上剔除截图/晾衣绳。
    () => splitTopbarTools(settings.topbarTools, settings.panelWidth),
    [settings.topbarTools, settings.panelWidth, capsTick],
  )

  // 菜单里的快捷键提示跟随设置页里用户改过的值(截图快捷键读运行时缓存)。
  const shortcutLabels = useMemo<Partial<Record<TopbarToolId, string>>>(() => ({
    screenshot: formatShortcut(getScreenshotSettings().shotShortcut || ''),
    note: formatShortcut(settings.noteShortcut),
    clipboard: formatShortcut(settings.clipboardShortcut),
    archive: formatShortcut(settings.archiveShortcut),
    quickNote: formatShortcut(settings.quickNoteShortcut),
    sync: lastSyncLabel ? t('sync.syncedAt', { time: lastSyncLabel }) : '',
  }), [settings.noteShortcut, settings.clipboardShortcut, settings.archiveShortcut, settings.quickNoteShortcut, lastSyncLabel, locale])

  // 侧栏收起时菜单不该残留;点击菜单外 / Esc 关闭(带 StrictMode 卸载守卫)。
  useEffect(() => {
    if (!isOpen) setMoreOpen(false)
  }, [isOpen])
  useEffect(() => {
    if (!moreOpen) return
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node
      if (moreMenuRef.current?.contains(target) || moreBtnRef.current?.contains(target)) return
      setMoreOpen(false)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMoreOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [moreOpen])

  /** 顶栏 / 更多菜单的统一点击分发:会员闸门 → 埋点 → 触发对应功能。 */
  const runTopbarTool = (id: TopbarToolId, name: string) => {
    setMoreOpen(false)
    const tool = TOPBAR_TOOLS.find((t) => t.id === id)
    // 录音机 / 同步的闸门在各自页内或 onHeaderSync 内,这里只拦三个桌面套件入口。
    if (tool?.gated && !fullAccess) {
      handleLocked(name)
      return
    }
    trackFeature(`topbar:${id}`)
    switch (id) {
      case 'screenshot':
        // 平台能力防御:UI 已隐藏入口,此处再拦截残留路径(如旧快捷键回调)。
        if (!caps().screenshot) return
        // 区域模式进入,覆盖层工具栏可现场切换窗口 / 全屏(与截图快捷键一致)。
        void startCapture('region')
        break
      case 'note':
        void createNoteWithWindow(fullAccess).then((r) => {
          if (!r.ok) setToast({ kind: 'err', text: failText(r.reason) })
        })
        break
      case 'clipboard':
        void clipboardOpenWindow().then((ok) => {
          if (!ok) setToast({ kind: 'err', text: t('toast.clipboardOpenFail') })
        })
        break
      case 'calculator':
        toggleCalculator()
        break
      case 'huangli':
        toggleHuangli()
        break
      case 'salary':
        toggleSalary()
        break
      case 'recorder':
        toggleRecorder()
        break
      case 'clothesline':
        if (!caps().clothesline) return
        toggleClothesline()
        break
      case 'archive':
        // ★2026-11-18 归档：独立页互斥 + 展开主窗 + 打开归档页。
        openArchivePage()
        break
      case 'quickNote':
        // ★2026-11-22 全局速记（随手记）：会员闸门已在上方统一拦截，
        // 这里直接唤起桌面居中录入窗。
        void openQuickNoteWindow(true)
        break
      case 'sync':
        onHeaderSync()
        break
    }
  }

  const openSettingsPage = () => {
    setMoreOpen(false)
    setClotheslineOpen(false)
    setFileDeskOpen(false)
    setIsSettingsOpen((c) => {
      if (!c) trackPage('settings')
      return !c
    })
  }

  const manageTopbarTools = () => {
    setMoreOpen(false)
    setIsSettingsOpen(true)
    trackPage('settings')
    setTopbarFocus((n) => n + 1)
  }

  // ---- 生日 tab 派生数据 -----------------------------------------------------

  const birthdayItems = useMemo(
    () => sortBirthdays(store.birthdays.filter((b) => (b.kind ?? 'birthday') === 'birthday')),
    [store.birthdays],
  )

  const anniversaryItems = useMemo(
    () => sortBirthdays(store.birthdays.filter((b) => b.kind === 'anniversary')),
    [store.birthdays],
  )

  /**
   * 自定义分组视图:以「分组定义」为骨架(含空分组),再并入记录里出现过但定义缺失的
   * 分组(兼容云端同步来的、本机尚无定义的分组),按定义顺序排列。
   * 每条分组带其归属记录,供页面渲染。
   */
  const customGroupViews = useMemo(() => {
    const byKind = new Map<string, Birthday[]>()
    const iconByKind = new Map<string, OccasionIconKey>()
    for (const b of store.birthdays) {
      const name = groupNameFromKind(b.kind)
      if (!name) continue
      const key = kindForGroup(name)
      const arr = byKind.get(key) ?? []
      arr.push(b)
      byKind.set(key, arr)
    }
    // 定义顺序优先;记录里多出来的分组按名称排序追加,避免同步来的分组被吞掉。
    const ordered: string[] = []
    for (const def of occasionGroups) {
      const key = kindForGroup(def.name)
      iconByKind.set(key, def.icon)
      if (!ordered.includes(key)) ordered.push(key)
    }
    for (const key of [...byKind.keys()].sort((a, b) => a.localeCompare(b))) {
      if (!ordered.includes(key)) ordered.push(key)
    }
    return ordered.map((kind) => ({
      kind,
      name: groupNameFromKind(kind) ?? '',
      icon: iconByKind.get(kind) ?? DEFAULT_OCCASION_ICON,
      items: sortBirthdays(byKind.get(kind) ?? []),
    }))
  }, [store.birthdays, occasionGroups])

  // 管理弹窗用的分组列表:本地定义 + 记录里出现但本机无定义的分组(云端同步来的),
  // 保证这些分组在管理弹窗里同样可改名/排序/删除。
  const manageableGroups = useMemo(() => {
    const merged = new Map<string, OccasionGroupDef>()
    for (const g of occasionGroups) merged.set(g.name, g)
    for (const view of customGroupViews) {
      if (view.name && !merged.has(view.name)) {
        merged.set(view.name, {
          name: view.name,
          order: merged.size,
          createdAt: '',
          icon: view.icon,
        })
      }
    }
    return [...merged.values()].sort((a, b) => a.order - b.order)
  }, [occasionGroups, customGroupViews])

  const birthdayUpcomingCount = useMemo(
    () =>
      birthdayItems.filter((b) => {
        const d = daysUntilBirthday(b.calendar, b.month, b.day, b.isLeapMonth)
        return d !== null && d <= 30
      }).length,
    [birthdayItems],
  )

  const editingBirthday =
    birthdaySheet && !birthdaySheet.startsWith('new-')
      ? store.birthdays.find((b) => b.id === birthdaySheet) ?? null
      : null

  // 节日页分组选择器：纪念日 + 已有自定义分组。生日记录不进入此列表，避免切换后字段语义丢失。
  const occasionGroupOptions = useMemo<{ kind: OccasionKind; label: string }[]>(
    () => [
      { kind: 'anniversary', label: t('anniversary.title') },
      ...customGroupViews.map((g) => ({ kind: g.kind as OccasionKind, label: g.name })),
    ],
    [customGroupViews, t],
  )

  // 全量父子索引(子任务通过 parentId 挂载,与日期无关)
  const childMap = useMemo(() => {
    const map = new Map<string, Task[]>()
    for (const t of store.tasks) {
      if (!t.parentId) continue
      const arr = map.get(t.parentId) ?? []
      arr.push(t)
      map.set(t.parentId, arr)
    }
    for (const arr of map.values()) arr.sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1))
    return map
  }, [store.tasks])

  // 某一天的主任务列表(含旧数据兼容:无截止日期的 today 清单任务归入今天)
  const tasksForDay = useCallback(
    (key: string) => {
      const d = parseDayKey(key)
      const expanded = expandRecurrences(store.tasks, d, d)
      const top = expanded.filter(
        (t) =>
          !t.parentId &&
          (taskCoversDay(t, key) ||
            (!t.dueDate && t.listId === 'today' && key === todayKey)),
      )
      const visible = settings.showCompleted ? top : top.filter((t) => !t.done)
      return sortTasks(visible)
    },
    [store.tasks, todayKey, settings.showCompleted],
  )

  const dayTop = useMemo(() => tasksForDay(selectedDateKey), [tasksForDay, selectedDateKey])

  // 日期条(-7 ~ +14 天)圆点规则:
  // 当天无事项 → 无圆点;有未完成 → 红点;有事项但全部完成 → 蓝点
  const dateStrip = useMemo(() => {
    const base = parseDayKey(todayKey)
    const rangeStart = new Date(base)
    rangeStart.setDate(rangeStart.getDate() - 7)
    const rangeEnd = new Date(base)
    rangeEnd.setDate(rangeEnd.getDate() + 14)
    const expanded = expandRecurrences(store.tasks, rangeStart, rangeEnd)
    const chips: {
      key: string
      dayLabel: string
      weekLabel: string
      dot: 'none' | 'open' | 'done'
    }[] = []
    for (let offset = -7; offset <= 14; offset += 1) {
      const d = new Date(base)
      d.setDate(d.getDate() + offset)
      const key = dayKeyOf(d)
      const dayTasks = expanded.filter(
        (t) =>
          !t.parentId &&
          (taskCoversDay(t, key) ||
            (!t.dueDate && t.listId === 'today' && key === todayKey)),
      )
      const openCount = dayTasks.filter((t) => !t.done).length
      chips.push({
        key,
        dayLabel: `${d.getMonth() + 1}/${d.getDate()}`,
        weekLabel: offset === 0 ? t('date.today') : t(WEEKDAY_KEYS[d.getDay()]),
        dot: dayTasks.length === 0 ? 'none' : openCount > 0 ? 'open' : 'done',
      })
    }
    return chips
  }, [store.tasks, todayKey, locale])

  const selectedDateLabel = useMemo(() => {
    const d = parseDayKey(selectedDateKey)
    return t('date.monthDay', { m: d.getMonth() + 1, d: d.getDate(), w: t(WEEKDAY_KEYS[d.getDay()]) })
  }, [selectedDateKey, locale])

  // 周/月视图日期栏「+」:把点击的那一天带进添加弹窗(展示用),保存时按该日期落库。
  const addSheetDateLabel = useMemo(() => {
    if (!addSheetDateKey) return null
    const d = parseDayKey(addSheetDateKey)
    return t('date.monthDay', { m: d.getMonth() + 1, d: d.getDate(), w: t(WEEKDAY_KEYS[d.getDay()]) })
  }, [addSheetDateKey, locale])

  const openAddSheetForDate = (key: string) => {
    trackFeature('add-task')
    setAddSheetDateKey(key)
    setAddSheetOpen(true)
  }

  const weekGroups = useMemo(() => {
    const monday = new Date(weekAnchor)
    const sunday = new Date(monday)
    sunday.setDate(sunday.getDate() + 6)
    const expanded = expandRecurrences(store.tasks, monday, sunday)
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(monday)
      d.setDate(d.getDate() + i)
      const key = dayKeyOf(d)
      return {
        key,
        label: `${key.slice(5)} ${t(WEEKDAY_KEYS[d.getDay()])}`,
        isToday: key === todayKey,
        items: sortByDue(
          (settings.showCompleted ? expanded : expanded.filter((t) => !t.done)).filter(
            (t) => !t.parentId && taskCoversDay(t, key),
          ),
        ),
      }
    })
  }, [store.tasks, todayKey, weekAnchor, settings.showCompleted, locale])
  const weekTotal = weekGroups.reduce((sum, g) => sum + g.items.length, 0)

  const weekRangeLabel = useMemo(() => {
    const monday = new Date(weekAnchor)
    const sunday = new Date(monday)
    sunday.setDate(sunday.getDate() + 6)
    const fmt = (d: Date) => `${d.getMonth() + 1}/${d.getDate()}`
    const isCurrent = weekAnchor === mondayOf(new Date()).getTime()
    return { text: `${fmt(monday)} - ${fmt(sunday)}`, isCurrent }
  }, [weekAnchor])

  const monthGroups = useMemo(() => {
    const { year, month } = monthCursor
    const daysInMonth = new Date(year, month + 1, 0).getDate()
    const rangeStart = new Date(year, month, 1)
    const rangeEnd = new Date(year, month, daysInMonth)
    const expanded = expandRecurrences(store.tasks, rangeStart, rangeEnd)
    const groups: { key: string; label: string; isToday: boolean; items: Task[] }[] = []
    for (let day = 1; day <= daysInMonth; day += 1) {
      const key = dayKeyOf(new Date(year, month, day))
      const items = expanded.filter((t) => !t.parentId && taskCoversDay(t, key))
      if (items.length > 0) {
        const visible = settings.showCompleted ? items : items.filter((t) => !t.done)
        groups.push({
          key,
          label: `${key.slice(5)} ${t(WEEKDAY_KEYS[parseDayKey(key).getDay()])}`,
          isToday: key === todayKey,
          items: sortByDue(visible),
        })
      }
    }
    const now = new Date()
    const isCurrent = year === now.getFullYear() && month === now.getMonth()
    const undated = store.tasks.filter(
      (t) => !t.parentId && !t.dueDate && t.listId === 'month',
    )
    const visibleUndated = settings.showCompleted ? undated : undated.filter((t) => !t.done)
    if (visibleUndated.length > 0 && isCurrent) {
      groups.push({
        key: 'undated',
        label: t('date.undated'),
        isToday: false,
        items: sortTasks(visibleUndated),
      })
    }
    return groups
  }, [store.tasks, todayKey, settings.showCompleted, monthCursor, locale])
  const monthTotal = monthGroups.reduce((sum, g) => sum + g.items.length, 0)
  const monthLabel = t('date.monthYear', { year: monthCursor.year, month: monthCursor.month + 1 })
  const monthIsCurrent =
    monthCursor.year === new Date().getFullYear() && monthCursor.month === new Date().getMonth()

  const shiftWeek = (delta: number) => {
    const next = new Date(weekAnchor)
    next.setDate(next.getDate() + delta * 7)
    setWeekAnchor(next.getTime())
  }
  const shiftMonth = (delta: number) => {
    setMonthCursor((c) => {
      const d = new Date(c.year, c.month + delta, 1)
      return { year: d.getFullYear(), month: d.getMonth() }
    })
  }

  const settingsTask = useMemo(
    () => store.tasks.find((t) => t.id === settingsTaskId) ?? null,
    [store.tasks, settingsTaskId],
  )
  // 设置面板当前任务的父级。父级是重复模板(带 recurrence)时,该任务是「重复事项的
  // 整组子任务」,删除需弹「仅本次 / 所有重复日」范围确认。
  // 父级 id 带 @ 的「仅本次」子任务在真实表里查不到父级——范围本就只限本次,直接删。
  const settingsSubRecurrence = useMemo(() => {
    if (!settingsTask?.parentId) return null
    const parent = store.tasks.find((t) => t.id === settingsTask.parentId)
    return parent?.recurrence ?? null
  }, [store.tasks, settingsTask])

  const visibleHandleY = dragHandleY ?? settings.handleY
  const effectivePanelWidth = useMemo(() => {
    // 原生模式下直接用统一几何算出的面板宽度,保证 CSS 宽度、窗口物理宽度与
    // 点击穿透判定三者严格一致(此前各算一份,混合 DPI 下会出现边缘错位)。
    if (isNative && dockGeom) return dockGeom.panelCssWidth
    const availableWidth = Math.max(280, viewportWidth - settings.tabWidth - 8)
    return Math.min(settings.panelWidth, availableWidth)
  }, [dockGeom, isNative, settings.panelWidth, settings.tabWidth, viewportWidth])
  // 双把手组：新把手(34px) + 8px 间距 + 原把手(handleHeight)，共享同一 handleY。
  // 关闭总开关时 groupH 严格回退原 handleHeight，命中区与 SVG 完全不变。
  const fileDeskHandleH = 34
  const fileDeskGroupGap = 8
  const handleGroupH = settings.showFileDeskHandle
    ? settings.handleHeight + fileDeskGroupGap + fileDeskHandleH
    : settings.handleHeight
  const nativeHandleCenter = useMemo(() => {
    const height = Math.max(handleGroupH, viewportHeight || 0)
    const half = handleGroupH / 2
    const travel = Math.max(0, height - handleGroupH)
    return Math.min(
      height - half - 8,
      Math.max(half + 8, half + (travel * visibleHandleY) / 100),
    )
  }, [handleGroupH, visibleHandleY, viewportHeight])
  const dockSurface = useMemo(() => {
    const width = settings.tabWidth + effectivePanelWidth
    const height = Math.max(handleGroupH, viewportHeight || 0)
    const x = settings.tabWidth
    const handleRadius = Math.max(0, Math.min(14, settings.tabWidth / 2 - 1, settings.handleHeight / 2 - 1))
    const half = handleGroupH / 2
    const travel = Math.max(0, height - handleGroupH)
    const center = Math.min(
      height - half - 8,
      Math.max(half + 8, half + (travel * visibleHandleY) / 100),
    )
    const top = center - half
    const bottom = center + half
    const topDockRadius = Math.max(0, Math.min(16, settings.tabWidth * 0.55, top))
    const bottomDockRadius = Math.max(0, Math.min(16, settings.tabWidth * 0.55, height - bottom))
    const topPanelRadius = Math.max(0, Math.min(settings.panelRadius, top - topDockRadius))
    const bottomPanelRadius = Math.max(0, Math.min(settings.panelRadius, height - bottom - bottomDockRadius))
    if (!settings.showFileDeskHandle) {
      return {
        height,
        path: [
          `M ${x + topPanelRadius} 0`,
          `H ${width}`,
          `V ${height}`,
          `H ${x + bottomPanelRadius}`,
          `Q ${x} ${height} ${x} ${height - bottomPanelRadius}`,
          `V ${bottom + bottomDockRadius}`,
          `Q ${x} ${bottom} ${x - bottomDockRadius} ${bottom}`,
          `H ${handleRadius}`,
          `Q 0 ${bottom} 0 ${bottom - handleRadius}`,
          `V ${top + handleRadius}`,
          `Q 0 ${top} ${handleRadius} ${top}`,
          `H ${x - topDockRadius}`,
          `Q ${x} ${top} ${x} ${top - topDockRadius}`,
          `V ${topPanelRadius}`,
          `Q ${x} 0 ${x + topPanelRadius} 0`,
          'Z',
        ].join(' '),
        width,
      }
    }
    const fdTop = top
    const fdBottom = top + fileDeskHandleH
    const mainTop = bottom - settings.handleHeight
    const mainBottom = bottom
    const fdRadius = Math.max(0, Math.min(12, settings.tabWidth / 2 - 1))
    const fdTopDockRadius = Math.max(0, Math.min(12, settings.tabWidth * 0.45, fdTop))
    const fdBottomDockRadius = Math.max(0, Math.min(12, settings.tabWidth * 0.45, mainTop - fdBottom))
    return {
      height,
      path: [
        `M ${x + topPanelRadius} 0`,
        `H ${width}`,
        `V ${height}`,
        `H ${x + bottomPanelRadius}`,
        `Q ${x} ${height} ${x} ${height - bottomPanelRadius}`,
        `V ${mainBottom + bottomDockRadius}`,
        `Q ${x} ${mainBottom} ${x - bottomDockRadius} ${mainBottom}`,
        `H ${handleRadius}`,
        `Q 0 ${mainBottom} 0 ${mainBottom - handleRadius}`,
        `V ${mainTop + handleRadius}`,
        `Q 0 ${mainTop} ${handleRadius} ${mainTop}`,
        `H ${x - topDockRadius}`,
        `Q ${x} ${mainTop} ${x} ${mainTop - topDockRadius}`,
        `V ${fdBottom + fdBottomDockRadius}`,
        `Q ${x} ${fdBottom} ${x - fdBottomDockRadius} ${fdBottom}`,
        `H ${fdRadius}`,
        `Q 0 ${fdBottom} 0 ${fdBottom - fdRadius}`,
        `V ${fdTop + fdRadius}`,
        `Q 0 ${fdTop} ${fdRadius} ${fdTop}`,
        `H ${x - fdTopDockRadius}`,
        `Q ${x} ${fdTop} ${x} ${fdTop - fdTopDockRadius}`,
        `V ${topPanelRadius}`,
        `Q ${x} 0 ${x + topPanelRadius} 0`,
        'Z',
      ].join(' '),
      width,
    }
  }, [
    settings.handleHeight,
    settings.panelRadius,
    settings.tabWidth,
    settings.showFileDeskHandle,
    handleGroupH,
    effectivePanelWidth,
    visibleHandleY,
    viewportHeight,
  ])

  // Desktop reminders: fire a native notification when a task's remindAt passes.
  //
  // 生日/纪念日提醒与待办不同:它是「每年重复」的,去重 key 带上发生日
  // (`birthday:<id>:<YYYY-MM-DD>`),并持久化到 localStorage——否则应用重启后
  // remindedRef 清空,同一个提醒会再次弹出。生日/纪念日不像待办那样需要
  // 「未完成就反复提醒」,每次发生只提醒一次。
  const REMINDED_STORE_KEY = 'todobar.reminded.v1'
  const remindedRef = useRef<Set<string> | null>(null)
  if (remindedRef.current === null) {
    let saved: string[] = []
    try {
      saved = JSON.parse(localStorage.getItem(REMINDED_STORE_KEY) ?? '[]') as string[]
    } catch {
      saved = []
    }
    remindedRef.current = new Set(saved)
  }
  const rememberReminded = (key: string) => {
    const set = remindedRef.current!
    set.add(key)
    // 只保留最近 300 条,避免无限膨胀。
    const trimmed = [...set].slice(-300)
    remindedRef.current = new Set(trimmed)
    try {
      localStorage.setItem(REMINDED_STORE_KEY, JSON.stringify(trimmed))
    } catch {
      // 持久化失败只影响重启后的去重,不影响本次提醒。
    }
  }
  useEffect(() => {
    if (!isNative) return
    const tick = async () => {
      const now = Date.now()
      const notify = async (title: string, body: string) => {
        try {
          const { sendNotification, isPermissionGranted, requestPermission } =
            await import('@tauri-apps/plugin-notification')
          // macOS 首次需运行时授权;不请求时提醒会被系统静默丢弃。
          let granted = await isPermissionGranted()
          if (!granted) {
            const result = await requestPermission()
            granted = result === 'granted'
          }
          if (granted) sendNotification({ title, body })
        } catch {
          // Notifications are best-effort.
        }
      }

      // 重复模板投影出「今天」的虚拟实例:每个发生日按自己生效的提醒时间弹通知。
      // 模板本身不直接提醒(recurrence 非空即跳过);去重 key 用实例 id,天然带发生日。
      const todayInstances = expandRecurrences(store.tasks, new Date(now), new Date(now))
      for (const task of [...store.tasks, ...todayInstances]) {
        if (task.done || task.recurrence || !task.remindAt || remindedRef.current!.has(task.id))
          continue
        if (new Date(task.remindAt).getTime() <= now) {
          remindedRef.current!.add(task.id)
          await notify(t('notify.taskReminder'), task.title)
        }
      }

      // 生日/纪念日提醒:把「每年 X 月 X 日 X 时 X 分」换算成今年的具体时刻再比较。
      // 提前 N 天提醒通过把发生时刻减去 N 天实现。每次发生只提醒一次(持久化去重,
      // 重启后也不会对同一次发生重复弹提醒)。
      const nowDate = new Date(now)
      for (const b of store.birthdays) {
        if (!b.remindEnabled || !b.name.trim()) continue
        const occurrence = birthdayOccurrence(b, nowDate)
        if (!occurrence) continue
        if (occurrence.getTime() > now) continue

        const key = `birthday:${b.id}:${dayKeyOf(occurrence)}`
        if (remindedRef.current!.has(key)) continue
        rememberReminded(key)

        // 纪念日与自定义分组都按「事件」文案提醒;只有生日用「XX 的生日」。
        const isAnniversary = (b.kind ?? 'birthday') !== 'birthday'
        const isToday = dayKeyOf(occurrence) === dayKeyOf(nowDate)
        const label = b.calendar === 'lunar'
          ? t('birthday.lunarDate', { date: formatLunar(b.month, b.day, b.isLeapMonth) })
          : t('birthday.solarDate', { m: b.month, d: b.day })
        await notify(
          isToday
            ? isAnniversary
              ? t('birthday.todayAnniversary', { name: b.name })
              : t('birthday.todayBirthday', { name: b.name })
            : isAnniversary
              ? t('birthday.upcomingAnniversary', { name: b.name })
              : t('birthday.upcomingBirthday', { name: b.name }),
          isToday
            ? t('birthday.todayBody', { label, relation: b.relation ? ` · ${b.relation}` : '' })
            : t('birthday.upcomingBody', {
                label,
                // daysUntilBirthday 理论上返回 null(日期非法),原模板串此时也按 "null" 渲染,断言仅消除类型噪音。
                days: daysUntilBirthday(b.calendar, b.month, b.day, b.isLeapMonth, nowDate) as number,
              }),
        )
      }
    }
    tick()
    const timer = window.setInterval(tick, 30_000)
    return () => window.clearInterval(timer)
  }, [isNative, store.tasks, store.birthdays])

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      const shortcut =
        event.shiftKey &&
        event.key.toLowerCase() === 't' &&
        (event.metaKey || event.ctrlKey)

      if (shortcut || event.key === 'Escape') {
        event.preventDefault()
        setIsOpen((current) => (event.key === 'Escape' ? false : !current))
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  useEffect(() => {
    const syncViewportSize = () => {
      // 动画期间窗口宽度逐帧变化,跳过 setState:否则整个 App 每帧重渲染,
      // 且 viewportWidth 会被 42px 的中间宽度污染。
      if (dockAnimatingRef.current) return
      if (isNative) {
        // 原生模式的面板宽度一律由 dock.ts 的目标屏几何给出(syncNativeWindow
        // 里已写入),这里只同步高度,不用跟逐帧变化的 innerWidth。
        setViewportHeight(window.innerHeight)
        return
      }
      setViewportWidth(window.innerWidth)
      setViewportHeight(window.innerHeight)
    }

    syncViewportSize()
    window.addEventListener('resize', syncViewportSize)
    return () => window.removeEventListener('resize', syncViewportSize)
  }, [isNative])

  useEffect(() => {
    document.documentElement.dataset.runtime = isNative ? 'tauri' : 'web'
    return () => {
      delete document.documentElement.dataset.runtime
    }
  }, [isNative])

  useEffect(() => {
    if (!isNative) return

    let unlistenToggle: (() => void) | undefined
    let unlistenSettings: (() => void) | undefined
    let unlistenHidden: (() => void) | undefined
    // [0.4.56 修复] cancelled 守卫:开发模式 StrictMode 下 effect 会 mount→cleanup→mount,
    // 而 listen() 是异步的——首次 mount 的清理函数在其解析前就同步执行,unlisten 为空操作,
    // 导致首次注册的监听器泄漏,最终 todobar-tray-toggle 挂上两个监听器;按一次快捷键触发
    // 两次 setIsOpen((c)=>!c),两次取反等于没变 → 「呼出/打开窗口快捷键点了没反应」。
    // 加此守卫后,被丢弃的首次 mount 在异步解析后直接 return,不注册,保证全局唯一监听器。
    let cancelled = false

    const setupTrayListeners = async () => {
      try {
        const { listen } = await import('@tauri-apps/api/event')
        if (cancelled) return
        unlistenToggle = await listen('todobar-tray-toggle', () => setIsOpen((c) => !c))
        if (cancelled) return
        unlistenSettings = await listen('todobar-tray-settings', () => {
          setIsOpen(true)
          setIsSettingsOpen(true)
        })
        // [0.4.57] 主窗口被关闭(拦截为隐藏)时,Rust 侧会发此事件把前端状态
        // 复位为「收起」,保证下次托盘单击直接展开而不是先被取反成收起。
        if (cancelled) return
        unlistenHidden = await listen('todobar-window-hidden', () => setIsOpen(false))
      } catch {
        // Tray events are only available in the native desktop shell.
      }
    }

    void setupTrayListeners()
    return () => {
      cancelled = true
      unlistenToggle?.()
      unlistenSettings?.()
      unlistenHidden?.()
    }
  }, [isNative])

  // 截图/贴图:恢复设置并注册全局快捷键(仅主窗口原生环境执行一次)。
  // Mac 不提供截图,能力表加载完成后跳过注册,避免快捷键触发一段必失败的链路。
  useEffect(() => {
    if (!isNative) return
    let cancelled = false
    void (async () => {
      try {
        await loadCapabilities()
        if (!caps().screenshot) return
        const { hydrateSettings } = await import('./screenshot/store')
        const { initScreenshotShortcuts } = await import('./screenshot/shortcuts')
        await hydrateSettings()
        if (!cancelled) await initScreenshotShortcuts()
      } catch {
        // best-effort:截图初始化失败不影响其他功能。
      }
    })()
    return () => {
      cancelled = true
    }
  }, [isNative])

  useEffect(() => {
    if (!isNative) return
    const enableAutostart = async () => {
      try {
        const { disable, enable, isEnabled } = await import('@tauri-apps/plugin-autostart')
        const enabled = await isEnabled()
        if (settings.launchAtLogin && !enabled) await enable()
        else if (!settings.launchAtLogin && enabled) await disable()
      } catch {
        // Autostart is best-effort.
      }
    }
    void enableAutostart()
  }, [isNative, settings.launchAtLogin])

  // 启动后按磁盘偏好自动拉起「牛马计薪器 · 桌面组件」(用户曾启用则悬浮在桌面)。
  // 同时把计薪配置(salary)从磁盘回灌到 localStorage:更新/清缓存会清掉 WebView
  // localStorage,若只在打开计薪页时回灌,主界面的其余入口会先读到默认值。
  // 与提权/自启自愈同级,失败不致命。
  useEffect(() => {
    if (!isNative) return
    let cancelled = false
    // 会员闸门:受限用户(未登录 / 试用过期未激活)不能启用计薪器桌面组件;
    // 若组件此前已开着(如试用到期),此处走「正常关闭开关」的完整路径——
    // 先把配置置为关闭(localStorage + 磁盘偏好),再关窗口。
    // 只杀进程不同步配置会导致 UI 仍显示「启用中(置灰)」的割裂,绝不允许。
    if (!fullAccess) {
      const disabled = disableSalaryWidgetConfig()
      void saveDiskPref('salaryWidget', disabled).catch(() => {})
      void invoke('close_salary_widget').catch(() => {})
    }
    void (async () => {
      try {
        const cfg = await loadDiskPref<SalaryWidgetConfig>(SALARY_WIDGET_KEY)
        if (cfg && cfg.enabled && !cancelled && fullAccess) {
          await invoke('open_salary_widget', { style: normalizeStyle(cfg.style) })
        }
      } catch {
        /* 组件自启失败不致命 */
      }
      try {
        const salary = await loadDiskPref<Record<string, unknown>>('salary')
        if (salary && !cancelled && !localStorage.getItem(SALARY_STORE_KEY)) {
          localStorage.setItem(SALARY_STORE_KEY, JSON.stringify(salary))
        }
      } catch {
        /* 回灌失败不致命 */
      }
    })()
    return () => {
      cancelled = true
    }
  }, [isNative, fullAccess])

  // 显示器插拔 / DPI 变化:低频轮询几何,签名变化才触发重定位。
  // 正常状态下不产生任何窗口 API 调用,不干扰展开动画与把手拖动。
  useEffect(() => {
    if (!isNative) return
    let cancelled = false
    const check = async () => {
      // 动画 / 迁移进行中不测量:窗口矩形本来就在变,实测只会误报。
      if (dockAnimatingRef.current) return
      const g = await resolveDockTarget(settings.targetMonitor, settings.dockSide, {
        panelWidth: settings.panelWidth,
        tabWidth: settings.tabWidth,
      })
      if (cancelled || !g) return
      const prev = dockGeomRef.current
      if (prev && dockSignature(prev) === dockSignature(g) && prev.fallback === g.fallback) {
        // [0.4.85] 实测兜底:计算几何没变 ≠ 窗口矩形没丢。迁移三连写被打断 /
        // invoke 失败 / 被 DPI 缩放吃掉时,签名对比发现不了(登记已是新值),
        // 这里读真实矩形,发现背离就清 appliedDockRef 强制按「迁移」重写。
        if (!didNativeLayout.current) return
        if (performance.now() - dockLastWriteAt < 1500) return
        const target = dockFrame(g, 1)
        const actual = await dockMeasureRect()
        if (cancelled || !actual) return
        if (!dockRectMatches(target, actual)) {
          dockLog(
            `watchdog drift: measured ${actual.x},${actual.y} ${actual.width}x${actual.height}, want ${target.x},${target.y} ${target.width}x${target.height}; forcing relocation`,
          )
          appliedDockRef.current = null
          setDockTick((t) => t + 1)
        }
        return
      }
      setDockTick((t) => t + 1)
    }
    const timer = window.setInterval(() => void check(), 4000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [isNative, settings.dockSide, settings.panelWidth, settings.tabWidth, settings.targetMonitor])

  /**
   * 主窗几何 + 展开/收起(0.4.62 动画重构)。
   *
   * ⚠️ 原生窗口**恒定使用完整展开矩形**,不再逐帧改 size/position。旧实现每帧
   * 走一次 JS→Rust IPC,窗口每帧 resize 会逼 WebView2 重排 + 重绘,叠加 48ms
   * 点击穿透轮询抢主线程,帧间隔忽长忽短 —— 这就是「不丝滑、感觉卡顿」的根因。
   * 现在视觉过渡完全交给 .dock-layer 的 CSS transform(合成器动画、零 IPC、
   * 零重排),方向由 dock-left / dock-right 决定,时长沿用设置页「动画时长」。
   */
  useEffect(() => {
    if (!isNative) return
    const token = ++dockAnimToken.current
    let cancelled = false
    let animTimer = 0
    const alive = () => !cancelled && token === dockAnimToken.current

    /** 原子写窗口矩形:size + position 在 Rust 同一命令的同步块里完成。 */
    const bounds = (r: DockRect) =>
      invoke('set_main_window_bounds', {
        x: r.x,
        y: r.y,
        width: r.width,
        height: r.height,
      })
    const nextFrame = () =>
      new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    /**
     * ⚠️ 混合 DPI 下窗口矩形必须隔帧连写多次:
     * 窗口创建在 1.5x 主屏时,单次 set_size(PhysicalSize) 会被 Windows 按创建屏
     * 的缩放解释成逻辑尺寸;随后 set_position 把窗口搬到 1.0x 副屏,物理尺寸就
     * 整体缩水 1.5 倍(实测 394×1032 → 263×688),表现为面板右侧被裁切、收起后
     * 把手跟着内容一起移出视口。第二次写入时窗口已在目标屏,口径就正确了。
     * 只用于「启动定位 / 切屏迁移」这类低频路径,不碰展开/收起的零 RPC 动画。
     */
    const applyBounds = async (r: DockRect) => {
      for (let i = 0; i < 3; i += 1) {
        await bounds(r)
        await nextFrame()
        if (!alive()) return false
      }
      return true
    }
    const markAnimating = (on: boolean) => {
      dockAnimatingRef.current = on
    }
    // 布局输入签名:只有这些值变化才需要重新解析显示器 / 重写窗口矩形。
    const layoutKey = [
      dockTick,
      settings.dockSide,
      settings.targetMonitor,
      settings.panelWidth,
      settings.tabWidth,
    ].join('|')

    const syncNativeWindow = async () => {
      // ⚠️ 零 RPC 快路径(0.4.62 丝滑度关键):布局输入没变 ⇒ 原生窗口矩形必然没变,
      // 展开/收起 100% 交给 .dock-layer 的 CSS transform。这里只要发出任何一次
      // Tauri IPC(显示器查询 / set_size / set_position / setFocus),WebView2 就会
      // 在动画首帧重排,主线程排队 = 用户看到的「顿一下」。切屏 / 换边 / 改宽度
      // 会改变签名,自动落到下方完整路径做无动画快照迁移。
      if (
        didNativeLayout.current &&
        dockSettingsKeyRef.current === layoutKey &&
        dockGeomRef.current
      ) {
        markAnimating(true)
        // [0.4.57] 窗口可能被任务栏「关闭窗口」隐藏;展开时兜底 show()。
        // 用 fire-and-forget,不 await、不阻塞 transform 首帧。
        if (isOpen) {
          void import('@tauri-apps/api/window')
            .then(({ getCurrentWindow }) => getCurrentWindow().show())
            .catch(() => undefined)
        }
        animTimer = window.setTimeout(() => {
          if (!alive()) return
          markAnimating(false)
          // 抢焦点推迟到动画播完,避免这一次 IPC 撞上 transform 首帧。
          if (isOpen) {
            void import('@tauri-apps/api/window')
              .then(({ getCurrentWindow }) => getCurrentWindow().setFocus())
              .catch(() => undefined)
          }
        }, settings.motionMs + 50)
        return
      }
      markAnimating(true)
      try {
        const { getCurrentWindow } = await import('@tauri-apps/api/window')
        const appWindow = getCurrentWindow()
        // 目标屏由 src/dock.ts 统一解析(主屏 / 副屏 / 具体显示器,用户选择已持久化)。
        const geom = await resolveDockTarget(settings.targetMonitor, settings.dockSide, {
          panelWidth: settings.panelWidth,
          tabWidth: settings.tabWidth,
        })
        if (!geom) {
          // [0.4.48] 拿不到显示器时也要显示窗口,否则会一直 visible:false 黑屏。
          try {
            await invoke('show_main_window_ready')
          } catch {
            /* 交给 Rust 看门狗兜底 */
          }
          markAnimating(false)
          return
        }
        if (!alive()) return

        /**
         * [0.4.85] 几何登记:ref + state + 视口三件套一起更新。
         * ⚠️ 只允许在窗口矩形写入成功后调用 —— 此前在写入前就登记,写入被打断/
         * 失败时 dockGeomRef 已是新值,签名轮询对比不出异常,错误矩形永久滞留。
         */
        const registerDockGeom = (g: DockGeometry) => {
          const prevG = dockGeomRef.current
          dockGeomRef.current = g
          // 只在几何真的变化时更新 state,避免每次开关都重渲染整个 App。
          if (
            !prevG ||
            dockSignature(prevG) !== dockSignature(g) ||
            prevG.fallback !== g.fallback
          ) {
            setDockGeom(g)
          }
          setViewportWidth(g.fullCssWidth)
          setViewportHeight(g.fullCssHeight)
        }

        // 窗口始终是完整展开矩形;收起只是 CSS 把内容层平移出可视区。
        const fullRect = dockFrame(geom, 1)
        const applied = appliedDockRef.current
        // 切屏 / 换停靠边 / 改宽度 = 迁移:直接搬到新屏,不做滑动动画(会跨屏)。
        const relocated = !applied ||
          applied.geom.monitorKey !== geom.monitorKey ||
          applied.geom.side !== geom.side ||
          applied.geom.scaleFactor !== geom.scaleFactor ||
          applied.geom.openX !== geom.openX ||
          applied.geom.openY !== geom.openY ||
          applied.geom.windowWidth !== geom.windowWidth ||
          applied.geom.closedWidth !== geom.closedWidth ||
          applied.geom.targetHeight !== geom.targetHeight
        if (relocated) {
          dockLog(
            `relocate: side ${applied?.geom.side ?? '?'}→${geom.side}, monitor ${applied?.geom.monitorKey ?? '?'}→${geom.monitorKey}, target ${fullRect.x},${fullRect.y} ${fullRect.width}x${fullRect.height}`,
          )
        }

        if (!didNativeLayout.current) {
          didNativeLayout.current = true
          // 启动同样会跨 DPI(主屏创建 → 用户选的副屏),单次写入会被缩放吃掉。
          // 注意:即使中途 effect 已被取消,下面也必须把窗口显示出来(启动时
          // visible:false),否则会卡在黑屏,只能等 Rust 看门狗兜底。
          // ⚠️ 启动路径保留「先登记后写入」的原时序(0.4.44 残影修复:
          // 定位 → 双 rAF → show),写入失败由 4s 轮询实测兜底重迁。
          registerDockGeom(geom)
          await applyBounds(fullRect)
          // [0.4.44] 窗口 visible:false 启动,等「定位完成 + 双 rAF 首帧绘制」
          // 后再显示,否则会以系统默认位置闪现 1.5~2.5s。
          await nextFrame()
          await nextFrame()
          try {
            await invoke('show_main_window_ready')
          } catch {
            /* 失败时由 Rust 侧 15s 看门狗兜底显示 */
          }
          appliedDockRef.current = { geom }
          dockSettingsKeyRef.current = layoutKey
          dockLastWriteAt = performance.now()
          markAnimating(false)
          return
        }

        // [0.4.57] 展开前兜底 show():窗口可能已被任务栏「关闭窗口」隐藏。
        if (isOpen) await appWindow.show()

        if (relocated) {
          // Windows 跨不同 DPI 显示器会按「逻辑尺寸」重新缩放窗口,首次写入常被
          // 吃掉,连写三次按新屏物理像素校正(修掉「切到副屏仍是主屏尺寸」)。
          if (!(await applyBounds(fullRect))) return
          // [0.4.85] 写入成功后才登记几何(见 registerDockGeom 注释)。被取消时
          // dockGeomRef 保持旧值,签名轮询 4s 内会发现差异并重试迁移。
          registerDockGeom(geom)
          appliedDockRef.current = { geom }
          dockSettingsKeyRef.current = layoutKey
          markAnimating(false)
          dockLastWriteAt = performance.now()
          // [0.4.85] 实测校正闭环:动画结束后读真实矩形,偏差连续两轮一致才补写。
          // 故意不绑 effect token:悬停收起会立刻重跑本 effect(快路径零写入),
          // 不能让它打断校正;isStale 负责在几何真的再变化时中止。
          window.setTimeout(() => {
            void verifyDockBounds(geom, fullRect, () =>
              dockGeomRef.current !== geom ||
              dockSettingsKeyRef.current !== layoutKey,
            )
          }, settings.motionMs + 200)
          if (isOpen) await appWindow.setFocus()
          return
        }

        // 布局签名变了但几何没变(如显示器插拔后同名屏重新接入):不做任何窗口
        // API 调用,只登记签名,动画继续由 CSS 承担。
        if (!alive()) return
        registerDockGeom(geom)
        appliedDockRef.current = { geom }
        dockSettingsKeyRef.current = layoutKey
        if (isOpen) void appWindow.setFocus()
        // CSS transition 播完再恢复「收起态可穿透」。动画期间保持可点,
        // 否则面板还在滑出就把点击放给桌面了。
        animTimer = window.setTimeout(() => {
          if (alive()) markAnimating(false)
        }, settings.motionMs + 50)
      } catch {
        // 浏览器预览 / 窗口已销毁:忽略,但不能把动画标记留在页面上。
        if (alive()) markAnimating(false)
      }
    }
    void syncNativeWindow()
    return () => {
      cancelled = true
      dockAnimToken.current++
      window.clearTimeout(animTimer)
      dockAnimatingRef.current = false
    }
  }, [
    dockTick,
    isNative,
    isOpen,
    settings.dockSide,
    settings.motionMs,
    settings.panelWidth,
    settings.tabWidth,
    settings.targetMonitor,
  ])

  // 切屏 / 换停靠边 / 改宽度时,内容层 transform 的目标值会从 +panelWidth 跳到
  // -panelWidth(或幅度改变)。这一帧必须禁用 transition,否则会看到内容横穿窗口。
  useLayoutEffect(() => {
    const el = workspaceRef.current
    if (!el) return
    el.classList.add('is-dock-snap')
    let second = 0
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => el.classList.remove('is-dock-snap'))
    })
    return () => {
      cancelAnimationFrame(first)
      cancelAnimationFrame(second)
      el.classList.remove('is-dock-snap')
    }
  }, [
    dockGeom?.panelCssWidth,
    settings.dockSide,
    settings.targetMonitor,
    settings.panelWidth,
    settings.tabWidth,
  ])

  useEffect(() => {
    if (!isNative) return
    let cancelled = false
    let isChecking = false
    let checkingSince = 0
    // 展开态下窗口恒为「不穿透」，没有并发写入方；若仍每 48ms 重发一次
    // setIgnoreCursorEvents(false)，tao 会反复改 GWL_EXSTYLE，触发 WebView2
    // 透明分层窗合成器 tile 不失效 → 列表筛选/图标停留在旧像素（残影）。
    // 因此展开态只在进入时写一次 false；收起态保留无条件重发用于竞态自愈。
    let expandedIgnoreCleared = false

    const syncHitTest = async () => {
      const now = performance.now()
      // 看门狗:若上一次 IPC 卡住不返回,isChecking 会永久为 true,后续轮询全被跳过,
      // 穿透状态被冻结 → 窗口永远点不动。超过 1.5s 强制放行一轮。
      if (isChecking && now - checkingSince < 1500) return
      isChecking = true
      checkingSince = now
      try {
        const { cursorPosition, getCurrentWindow } = await import('@tauri-apps/api/window')
        const appWindow = getCurrentWindow()
        // OLE 原生拖拽期间禁止把窗口设为穿透，结束后由事件清除标志自动恢复。
        if (isOpen || dockAnimatingRef.current || isDragOutActive()) {
          if (!cancelled && !expandedIgnoreCleared) {
            await appWindow.setIgnoreCursorEvents(false)
            expandedIgnoreCleared = true
          }
          return
        }
        expandedIgnoreCleared = false
        const [cursor, position, size] = await Promise.all([
          cursorPosition(),
          appWindow.outerPosition(),
          appWindow.outerSize(),
        ])
        // 几何信息缺失(目标屏还没解析出来 / 窗口位置拿不到)时,默认【不穿透】。
        const geom = dockGeomRef.current
        if (!geom || !position) {
          if (!cancelled) await appWindow.setIgnoreCursorEvents(false)
          return
        }
        // CSS 展开/收起过渡期间内容仍在移动,按「展开态」处理(整窗可点),
        // 否则面板还在滑出,点击就已经被放给桌面了。
        const shouldIgnore = dragState.current
          ? false
          : dockShouldIgnore(
              geom,
              isOpen || dockAnimatingRef.current,
              cursor.x - position.x,
              cursor.y - position.y,
              size.width,
              size.height,
              nativeHandleCenter,
              handleGroupH,
            )
        // ⚠️ 不做「状态变化才发 IPC」的短路:旧实现一旦被误判成穿透(true),
        // 或旧 effect cleanup 的 false 与新 effect 的 true 发生竞态,窗口会被
        // 永久锁在 WS_EX_TRANSPARENT,用户完全点不动。每轮无条件重发当前状态,
        // 任何竞态最多 48ms 内自愈。
        if (!cancelled) await appWindow.setIgnoreCursorEvents(shouldIgnore)
      } catch {
        // Pointer passthrough is best-effort.
      } finally {
        isChecking = false
      }
    }
    void syncHitTest()
    const interval = window.setInterval(syncHitTest, 48)
    return () => {
      cancelled = true
      window.clearInterval(interval)
      void import('@tauri-apps/api/window')
        .then(({ getCurrentWindow }) => getCurrentWindow().setIgnoreCursorEvents(false))
        .catch(() => undefined)
    }
  }, [dockGeom, isNative, isOpen, nativeHandleCenter, handleGroupH])

  // 悬停自动展开:展开态下光标移出原生窗口 → 延时自动收起;延时期间重新进入则取消。
  // [0.4.89] 单纯依赖 mouseout.relatedTarget === null 会把「输入时的伪越界」误判为
  // 移出窗口:弹窗自动聚焦、输入法候选窗、48ms 重发 setIgnoreCursorEvents 重写
  // EXSTYLE、DOM 局部重绘都可能发出 relatedTarget=null 的 mouseout,却不会再有
  // 配对的 mouseover 来取消定时器 → 打字时窗口自行折叠。这里加两道防线:
  //   1. 光标仍在视口内且正在编辑/弹窗打开时,直接忽略该次 mouseout;
  //   2. 延时到期后用 OS 级光标坐标复核原生窗口矩形,仍在窗内则不收起。
  useEffect(() => {
    if (!settings.hoverAutoExpand) return
    let timer: number | null = null
    let checking = false
    let cancelled = false

    const isEditingOrSheetOpen = () => {
      const el = document.activeElement
      const editing =
        el instanceof HTMLElement &&
        (el.isContentEditable ||
          el.tagName === 'INPUT' ||
          el.tagName === 'TEXTAREA' ||
          el.tagName === 'SELECT')
      return editing || Boolean(document.querySelector('.sheet-backdrop'))
    }

    const insideViewport = (x: number, y: number) =>
      x > 2 && y > 2 && x < window.innerWidth - 2 && y < window.innerHeight - 2

    /** 原生展开态窗口恒为完整 dockFrame 矩形,用 OS 物理坐标判断是否真的移出。 */
    const cursorInsideNativeWindow = async (): Promise<boolean | null> => {
      if (!isNative) return null
      try {
        const { cursorPosition, getCurrentWindow } = await import('@tauri-apps/api/window')
        const appWindow = getCurrentWindow()
        const [cursor, pos, size] = await Promise.all([
          cursorPosition(),
          appWindow.outerPosition(),
          appWindow.outerSize(),
        ])
        if (!pos || !size) return null
        const slop = 4
        return (
          cursor.x >= pos.x - slop &&
          cursor.x <= pos.x + size.width + slop &&
          cursor.y >= pos.y - slop &&
          cursor.y <= pos.y + size.height + slop
        )
      } catch {
        return null
      }
    }

    const schedule = () => {
      if (timer !== null) return
      timer = window.setTimeout(() => {
        timer = null
        if (dragState.current) return
        if (dockAnimatingRef.current) {
          // [0.4.85] 动画/迁移期间既不打断也不丢弃:换边瞬移会让光标落到窗外
          // 触发 mouseout,此刻若直接 setIsOpen(false) 会打断迁移三连写(混合
          // DPI 下残留被缩放的错误矩形 = 「切换贴边后显示不完整」)。跳过本轮,
          // 动画结束后再补一次判定;拖拽中的收起仍按原行为丢弃。
          schedule()
          return
        }
        if (checking) return
        checking = true
        void (async () => {
          try {
            const inside = await cursorInsideNativeWindow()
            if (cancelled || inside === true) return
            if (!dragState.current && !dockAnimatingRef.current) setIsOpen(false)
          } finally {
            checking = false
          }
        })()
      }, HOVER_COLLAPSE_DELAY_MS)
    }
    const cancel = () => {
      if (timer !== null) {
        window.clearTimeout(timer)
        timer = null
      }
    }
    const onMouseOut = (e: MouseEvent) => {
      if (e.relatedTarget || !isOpen) return
      // 光标仍在面板内且正在输入/弹窗打开:属于伪越界,不启动收起计时。
      if (insideViewport(e.clientX, e.clientY) && isEditingOrSheetOpen()) return
      schedule()
    }
    const onMouseOver = (e: MouseEvent) => {
      if (e.relatedTarget) return
      cancel()
    }
    window.addEventListener('mouseout', onMouseOut)
    window.addEventListener('mouseover', onMouseOver)
    return () => {
      cancelled = true
      window.removeEventListener('mouseout', onMouseOut)
      window.removeEventListener('mouseover', onMouseOver)
      cancel()
    }
  }, [settings.hoverAutoExpand, isOpen, isNative])

  // ---- 主视图操作 ------------------------------------------------------------

  const handleRename = (task: Task, title: string) => {
    const next = title.trim()
    if (!next || next === task.title) return
    // 重复事项的虚拟实例:弹出范围确认,让用户选择「仅本次」还是「应用到所有重复日」。
    if (task.seriesId && task.dueDate) {
      setRecurScope({
        kind: 'edit',
        templateId: task.seriesId,
        dateKey: task.dueDate,
        newTitle: next,
      })
      return
    }
    store.updateTask({ ...task, title: next })
  }

  // 重复事项范围确认的落点:仅本次 / 所有重复日。
  const applyRecurScope = (scope: 'this' | 'all') => {
    const pending = recurScope
    setRecurScope(null)
    if (!pending) return
    // 会员闸门:受限用户不能给重复事项添加子任务(- 与一次性事项同口径)。
    if (pending.kind === 'child' && !fullAccess) {
      handleLocked(t('feature.addSubtask'))
      return
    }
    if (pending.kind === 'edit') {
      if (scope === 'this') store.renameOccurrenceOnly(pending.templateId, pending.dateKey, pending.newTitle)
      else store.renameSeries(pending.templateId, pending.newTitle)
    } else if (scope === 'this') {
      store.addSubtask(pending.parentInstanceId, pending.title)
    } else {
      store.addSubtask(pending.templateId, pending.title)
    }
  }

  // 底部弹窗保存:创建主任务并级联创建子任务/下级(最多三层)
  // 注意:必须用 addChildTask(基于父任务对象)而不是 addSubtask(依赖最新 state),
  // 否则同一次提交里刚创建的父任务还不在 state 中,子任务会被静默丢弃。
  const handleAddTree = (
    mainTitle: string,
    subs: { title: string; children: { title: string }[] }[],
    recurrence: Recurrence | null = null,
    dueRange: DueRange | null = null,
  ) => {
    // 会员闸门①:受限用户单日新建主任务上限(子任务/下级不计入,只数主任务)。
    const quotaMsg = t('quota.dailyLimit', { count: FREE_DAILY_TASK_LIMIT })
    if (!fullAccess && store.freeQuotaUsed >= FREE_DAILY_TASK_LIMIT) {
      setToast({ kind: 'err', text: quotaMsg })
      return
    }
    // 周/月日期栏「+」指定了目标日期时优先用该日期;否则保持原有默认(日视图=选中日,周/月=今天)。
    const targetKey =
      addSheetDateKey ?? (activeTab === 'day' ? selectedDateKey : todayKey)
    // 处理时间（仅「不重复」时传入）：与会议纪要添加待办同一口径，起止完成日期落 dueDate/dueEndDate。
    const dueIso =
      recurrence || !dueRange
        ? recurrence
          ? null
          : endOfDayForKey(targetKey)
        : new Date(`${dueRange.start}T00:01:00`).toISOString()
    const endIso =
      !recurrence && dueRange && dueRange.end > dueRange.start
        ? new Date(`${dueRange.end}T23:59:00`).toISOString()
        : null
    const listId = activeTab === 'month' ? 'month' : 'today'
    // 重复事项存为模板(无子任务结构),一次性事项保留子任务层级。
    if (recurrence) {
      if (!store.addTask(listId, mainTitle, '', null, recurrence)) {
        setToast({ kind: 'err', text: quotaMsg })
      }
      return
    }
    const main = store.addTask(listId, mainTitle, '', dueIso)
    if (!main) {
      setToast({ kind: 'err', text: quotaMsg })
      return
    }
    if (endIso) store.updateTask({ ...main, dueEndDate: endIso })
    // 会员闸门②:受限用户不能添加子任务 / 下级;主任务照常创建,只丢弃层级。
    if (!fullAccess) {
      if (subs.some((s) => s.title.trim())) {
        handleLocked(t('feature.addSubtask'))
      }
      return
    }
    for (const sub of subs) {
      if (!sub.title.trim()) continue
      const child = store.addChildTask(main, sub.title.trim())
      if (!child) continue
      for (const grand of sub.children) {
        if (grand.title.trim()) store.addChildTask(child, grand.title.trim())
      }
    }
  }

  /** 会议纪要 → 会议待办：与待办页同一 store 与会员口径，返回新建主任务 id 供关联。 */
  const handleRecorderAddTaskTree = (
    mainTitle: string,
    subs: DraftNode[],
    recurrence: Recurrence | null = null,
    dueRange: DueRange | null = null,
  ): string | null => {
    const startIso = recurrence
      ? null
      : dueRange
        ? new Date(`${dueRange.start}T00:01:00`).toISOString()
        : endOfDayForKey(todayKey)
    const endIso =
      !recurrence && dueRange && dueRange.end > dueRange.start
        ? new Date(`${dueRange.end}T23:59:00`).toISOString()
        : null
    const main = store.addTask('today', mainTitle, '', startIso, recurrence)
    if (!main) {
      const msg = t('quota.dailyLimit', { count: FREE_DAILY_TASK_LIMIT })
      setToast({ kind: 'err', text: msg })
      return null
    }
    if (endIso) store.updateTask({ ...main, dueEndDate: endIso })
    if (subs.some((s) => s.title.trim()) && !fullAccess) {
      handleLocked(t('feature.addSubtask'))
      return main.id
    }
    for (const sub of subs) {
      if (!sub.title.trim()) continue
      const child = store.addChildTask(main, sub.title.trim())
      if (!child) continue
      for (const grand of sub.children) {
        if (grand.title.trim()) store.addChildTask(child, grand.title.trim())
      }
    }
    return main.id
  }

  /** 会议纪要 → 编辑待办树：标题、子任务、重复规则与起止日期同步到待办页。 */
  const handleRecorderUpdateTaskTree = (
    taskId: string,
    mainTitle: string,
    subs: DraftNode[],
    recurrence: Recurrence | null,
    dueRange: DueRange | null,
  ): void => {
    const target = store.tasks.find((x) => x.id === taskId)
    if (!target || target.id.includes('@')) return
    const startIso = recurrence
      ? null
      : dueRange
        ? new Date(`${dueRange.start}T00:01:00`).toISOString()
        : endOfDayForKey(todayKey)
    const endIso =
      !recurrence && dueRange && dueRange.end > dueRange.start
        ? new Date(`${dueRange.end}T23:59:00`).toISOString()
        : null
    store.updateTask({
      ...target,
      title: mainTitle,
      dueDate: startIso,
      dueEndDate: endIso,
      recurrence,
    })
    if (subs.some((s) => s.title.trim()) && !fullAccess) {
      handleLocked(t('feature.addSubtask'))
      return
    }
    const existing = store.tasks.filter((x) => x.parentId === taskId && !x.deletedAt)
    const cleanSubs = subs.filter((s) => s.title.trim())
    cleanSubs.forEach((sub, i) => {
      const cur = existing[i]
      if (cur) {
        if (cur.title !== sub.title.trim()) store.updateTask({ ...cur, title: sub.title.trim() })
        const existingGrand = store.tasks.filter((x) => x.parentId === cur.id && !x.deletedAt)
        const cleanGrand = sub.children.filter((g) => g.title.trim())
        cleanGrand.forEach((g, j) => {
          const gc = existingGrand[j]
          if (gc) {
            if (gc.title !== g.title.trim()) store.updateTask({ ...gc, title: g.title.trim() })
          } else {
            store.addChildTask(cur, g.title.trim())
          }
        })
        existingGrand.slice(cleanGrand.length).forEach((g) => store.deleteTask(g.id))
      } else {
        const created = store.addChildTask(target, sub.title.trim())
        if (created) {
          for (const grand of sub.children) {
            if (grand.title.trim()) store.addChildTask(created, grand.title.trim())
          }
        }
      }
    })
    existing.slice(cleanSubs.length).forEach((x) => store.deleteTask(x.id))
  }

  // ---- 会议纪要独立窗 ↔ 主窗：待办数据由主窗代理写入 SQLite（单一写方红线） ----
  const minutesBridgeRef = useRef({
    tasks: store.tasks,
    toggle: store.toggleDone,
    add: handleRecorderAddTaskTree,
    update: handleRecorderUpdateTaskTree,
    locked: handleLocked,
  })
  // ⚠️ useTaskStore() 每次渲染返回新对象，toggleDone 闭包捕获当次 tasks；
  //    事件监听 useEffect 仅挂载一次，必须经 ref 读取最新函数，否则恒等于空列表时的旧闭包，
  //    表现为「独立会议纪要窗勾选待办不生效」。
  minutesBridgeRef.current = {
    tasks: store.tasks,
    toggle: store.toggleDone,
    add: handleRecorderAddTaskTree,
    update: handleRecorderUpdateTaskTree,
    locked: handleLocked,
  }
  useEffect(() => {
    minutesBridgeRef.current = {
      tasks: store.tasks,
      toggle: store.toggleDone,
      add: handleRecorderAddTaskTree,
      update: handleRecorderUpdateTaskTree,
      locked: handleLocked,
    }
    // SQLite 权威 tasks 每次 reload 后镜像到共享 localStorage，独立窗可无事件兜底消费。
    writeTasksMirror(store.tasks)
  }, [store.tasks, store.toggleDone, handleRecorderAddTaskTree, handleRecorderUpdateTaskTree, handleLocked])

  useEffect(() => {
    if (!isNative) return
    let alive = true
    let unReq: (() => void) | undefined
    let unAction: (() => void) | undefined
    // 事件与 localStorage 队列双通道可能重复投递同一 action，按 reqId 去重。
    const processedReqIds = new Set<string>()
    const sendTasks = (reqId?: string, addedId?: string, delayMs = 0) => {
      const fire = () => {
        if (!alive) return
        const tasks = readTasksMirror() ?? minutesBridgeRef.current.tasks
        minutesBridgeRef.current.tasks = tasks
        writeTasksMirror(tasks)
        if (reqId) writeTaskActionResult({ reqId, tasks, addedId })
        void emit(CL_MINUTES_TASKS_SYNC, { tasks, reqId, addedId }).catch(() => undefined)
      }
      if (delayMs > 0) window.setTimeout(fire, delayMs)
      else fire()
    }
    const handleAction = (a: ClMinutesTaskAction | null | undefined) => {
      if (!alive || !a?.reqId || processedReqIds.has(a.reqId)) return
      processedReqIds.add(a.reqId)
      if (processedReqIds.size > 300) {
        const oldest = processedReqIds.values().next().value
        if (oldest) processedReqIds.delete(oldest)
      }
      switch (a.action) {
        case 'toggle': {
          // 主窗落库是异步的（saveTask → reload），不能等 80ms 再回包旧 store.tasks；
          // 直接按最新 tasks 计算完成态并立刻回给独立窗，主窗随后由 reload 收敛到同一状态。
          const prevTasks = readTasksMirror() ?? minutesBridgeRef.current.tasks
          const nextTasks = prevTasks.map((x) =>
            x.id === a.taskId ? { ...x, done: !x.done } : x,
          )
          minutesBridgeRef.current.tasks = nextTasks
          minutesBridgeRef.current.toggle(a.taskId)
          writeTasksMirror(nextTasks)
          writeTaskActionResult({ reqId: a.reqId, tasks: nextTasks })
          void emit(CL_MINUTES_TASKS_SYNC, { tasks: nextTasks, reqId: a.reqId }).catch(
            () => undefined,
          )
          return
        }
        case 'add': {
          const id = minutesBridgeRef.current.add(a.mainTitle, a.subs, a.recurrence, a.dueRange)
          sendTasks(a.reqId, id ?? undefined, 80)
          return
        }
        case 'update':
          minutesBridgeRef.current.update(
            a.taskId,
            a.mainTitle,
            a.subs,
            a.recurrence,
            a.dueRange,
          )
          sendTasks(a.reqId, undefined, 80)
          return
        case 'locked':
          minutesBridgeRef.current.locked(a.feature)
          sendTasks(a.reqId, undefined, 80)
          return
      }
    }
    void listen(CL_MINUTES_TASKS_REQUEST, () => sendTasks())
      .then((fn) => {
        if (!alive) fn()
        else unReq = fn
      })
      .catch(() => undefined)
    void listen<ClMinutesTaskAction>(CL_MINUTES_TASK_ACTION, (e) => handleAction(e.payload))
      .then((fn) => {
        if (!alive) fn()
        else unAction = fn
      })
      .catch(() => undefined)
    // 兜底通道：Tauri 事件偶发丢失时，独立窗写入的 localStorage action 队列仍会被消费。
    writeTasksMirror(readTasksMirror() ?? minutesBridgeRef.current.tasks)
    drainTaskActions(handleAction)
    const queueTimer = window.setInterval(() => drainTaskActions(handleAction), 250)
    return () => {
      alive = false
      window.clearInterval(queueTimer)
      unReq?.()
      unAction?.()
    }
    // handler 与 tasks 均经 minutesBridgeRef 实时读取，避免随渲染退订重挂。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isNative])

  // ---- OCR 转待办:截图/贴图子窗识别结果 → 今日清单逐行建任务 -----------------
  // 额度/会员校验复用 addTask 内部闸门(不旁路);订阅一次,回调经 ref 取最新
  // addTask / 额度状态,避免随渲染反复退订重挂。
  const ocrAddTaskRef = useRef(store.addTask)
  const ocrQuotaRef = useRef({ fullAccess, freeQuotaUsed: store.freeQuotaUsed })
  // ref 更新收敛到 effect(渲染期写 ref 违反 react-compiler 规则)。
  useEffect(() => {
    ocrAddTaskRef.current = store.addTask
    ocrQuotaRef.current = { fullAccess, freeQuotaUsed: store.freeQuotaUsed }
  }, [store.addTask, store.freeQuotaUsed, fullAccess])

  useEffect(() => {
    if (!isNative) return
    let off: (() => void) | null = null
    let disposed = false
    void onOcrCreateTask((lines) => {
      let added = 0
      for (const l of lines) {
        if (ocrAddTaskRef.current('today', l.text.trim())) added += 1
      }
      const dropped = lines.length - added
      if (added > 0) {
        const quotaHint = dropped > 0 && !ocrQuotaRef.current.fullAccess
        setToast({
          kind: 'ok',
          text: quotaHint
            ? t('ocr.addedPartial', { added, dropped })
            : t('ocr.added', { count: added }),
        })
      } else {
        setToast({
          kind: 'err',
          text: t('quota.dailyLimit', { count: FREE_DAILY_TASK_LIMIT }),
        })
      }
    }).then((fn) => {
      if (disposed) fn()
      else off = fn
    })
    return () => {
      disposed = true
      off?.()
    }
  }, [isNative])

  // ---- 长按拖拽排序 -----------------------------------------------------------
  // 长按约 320ms 进入拖拽;仅允许在同一层级列表内移动(主任务之间/同一父任务的子任务之间)。
  const [rowDrag, setRowDrag] = useState<RowDragState | null>(null)
  const rowDragRef = useRef<RowDragState | null>(null)
  const suppressRowClick = useRef(false)

  const onRowPointerDown = (event: ReactPointerEvent<HTMLDivElement>, id: string, sib: string) => {
    if (event.button !== 0) return
    const startX = event.clientX
    const startY = event.clientY
    let armed = false
    let latest: RowDragState = { id, sib, y: startY, overId: null, overBefore: false }

    const armTimer = window.setTimeout(() => {
      armed = true
      suppressRowClick.current = true
      rowDragRef.current = latest
      setRowDrag({ ...latest })
      document.body.classList.add('is-row-dragging')
    }, 320)

    const cleanup = () => {
      window.clearTimeout(armTimer)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      document.body.classList.remove('is-row-dragging')
      rowDragRef.current = null
      setRowDrag(null)
    }

    const onMove = (ev: globalThis.PointerEvent) => {
      if (!armed) {
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) > 8) cleanup()
        return
      }
      const el = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('[data-sib]') as
        | HTMLElement
        | null
      let overId: string | null = null
      let overBefore = false
      if (el?.dataset.sib === sib && el.dataset.nodeId && el.dataset.nodeId !== id) {
        overId = el.dataset.nodeId
        const rect = el.getBoundingClientRect()
        overBefore = ev.clientY < rect.top + rect.height / 2
      }
      latest = { id, sib, y: ev.clientY, overId, overBefore }
      rowDragRef.current = latest
      setRowDrag({ ...latest })
    }

    const onUp = () => {
      if (armed) {
        const d = rowDragRef.current
        if (d?.overId) {
          const rows = Array.from(
            document.querySelectorAll<HTMLElement>(`[data-sib="${CSS.escape(sib)}"]`),
          )
          let ids = rows.map((el) => el.dataset.nodeId).filter((x): x is string => Boolean(x))
          ids = ids.filter((x) => x !== id)
          const targetIndex = ids.indexOf(d.overId)
          if (targetIndex >= 0) {
            ids.splice(d.overBefore ? targetIndex : targetIndex + 1, 0, id)
            store.reorderTasks(ids)
          }
        }
        window.setTimeout(() => {
          suppressRowClick.current = false
        }, 60)
      }
      cleanup()
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  const treeCtx = {
    childMap,
    onToggleDone: (id: string) => store.toggleDone(id),
    onToggleSeriesSub: (subId: string, dateKey: string) =>
      store.toggleSubtaskOccurrence(subId, dateKey),
    onRename: handleRename,
    onAddChild: (parentId: string, title: string) => {
      // 会员闸门:受限用户不能添加子任务。
      if (!fullAccess) {
        handleLocked(t('feature.addSubtask'))
        return
      }
      // 重复事项的虚拟实例:弹出范围确认(仅本次 / 整组),否则直接加子任务。
      const inst = parseInstanceId(parentId)
      if (inst) {
        setRecurScope({
          kind: 'child',
          parentInstanceId: parentId,
          templateId: inst.templateId,
          dateKey: inst.dateKey,
          title: title.trim(),
        })
        return
      }
      store.addSubtask(parentId, title)
    },
    onOpenSettings: (task: Task, occurrenceKey?: string | null) => {
      setSettingsTaskId(task.id)
      // 子任务来自重复事项实例时带上发生日:删除时可弹「仅本次/所有重复日」确认。
      setSettingsOccurrenceKey(occurrenceKey ?? null)
    },
    onOpenSeries: (templateId: string, dateKey?: string) => {
      setSettingsTaskId(templateId)
      setSettingsOccurrenceKey(dateKey ?? null)
    },
    onRowPointerDown,
    suppressClick: () => suppressRowClick.current,
    rowDrag,
  }

  // ---- edge handle drag -----------------------------------------------------

  const onHandlePointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (!isNative) return
    event.currentTarget.setPointerCapture(event.pointerId)
    suppressNextClick.current = false
    dragState.current = {
      startScreenY: event.screenY,
      startHandleY: visibleHandleY,
      height: window.innerHeight,
      moved: false,
      latestHandleY: null,
    }
  }

  const onHandlePointerMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = dragState.current
    if (!drag) return
    const deltaY = event.screenY - drag.startScreenY
    if (Math.abs(deltaY) < DRAG_THRESHOLD && !drag.moved) return
    drag.moved = true
    suppressNextClick.current = true
    const travel = Math.max(1, drag.height - handleGroupH)
    const nextHandleY = Math.min(100, Math.max(0, drag.startHandleY + (deltaY / travel) * 100))
    drag.latestHandleY = Math.round(nextHandleY)
    setDragHandleY(nextHandleY)
  }

  const onHandlePointerUp = (
    event: ReactPointerEvent<HTMLButtonElement>,
    toggleOnClick = true,
  ) => {
    const drag = dragState.current
    const shouldToggle = drag && !drag.moved
    if (drag?.moved && drag.latestHandleY !== null) updateSettings({ handleY: drag.latestHandleY })
    setDragHandleY(null)
    dragState.current = null
    try {
      event.currentTarget.releasePointerCapture(event.pointerId)
    } catch {
      // Pointer capture can already be gone.
    }
    if (shouldToggle && toggleOnClick) {
      suppressNextClick.current = true
      setIsOpen((c) => !c)
    }
  }

  const onHandleClick = () => {
    if (suppressNextClick.current) {
      suppressNextClick.current = false
      return
    }
    setIsOpen((c) => !c)
  }

  // 悬停自动展开:收起态光标移入把手 → 延时展开。收起态下命中测试轮询已把
  // 光标所在区域放开为可点,mouseenter 可正常到达;移入动画/拖拽期间不触发。
  const onHandleMouseEnter = () => {
    if (!settings.hoverAutoExpand || isOpen) return
    if (dragState.current || dockAnimatingRef.current) return
    if (hoverExpandTimer.current !== null) return
    hoverExpandTimer.current = window.setTimeout(() => {
      hoverExpandTimer.current = null
      setIsOpen(true)
    }, HOVER_EXPAND_DELAY_MS)
  }

  // 延时到期前移出把手:取消本次自动展开(路过屏幕边缘不算悬停)。
  const onHandleMouseLeave = () => {
    if (hoverExpandTimer.current !== null) {
      window.clearTimeout(hoverExpandTimer.current)
      hoverExpandTimer.current = null
    }
  }

  const appStyle = {
    '--panel-width': `${effectivePanelWidth}px`,
    '--tab-width': `${settings.tabWidth}px`,
    '--handle-height': `${settings.handleHeight}px`,
    '--handle-half': `${handleGroupH / 2}px`,
    '--fd-offset': settings.showFileDeskHandle ? '21px' : '0px',
    '--handle-y': `${visibleHandleY}%`,
    '--native-handle-y-px': `${nativeHandleCenter}px`,
    '--motion-ms': `${settings.motionMs}ms`,
    '--panel-radius': `${settings.panelRadius}px`,
    '--surface-alpha': `${settings.surfaceAlpha / 100}`,
    '--task-row-height': `${settings.taskRowHeight}px`,
    '--task-gap': `${settings.taskGap}px`,
    '--task-title-size': `${settings.taskTextSize}px`,
    '--task-meta-size': `${Math.max(10, settings.taskTextSize - 1.5)}px`,
    '--task-title-font': fontStackOf(settings.taskFont),
  } as CSSProperties

  return (
    <main
      ref={workspaceRef}
      className={`workspace ${isNative ? 'is-native' : 'is-web-preview'} ${
        isOpen ? 'is-sidebar-open' : 'is-sidebar-closed'
      } dock-${settings.dockSide} theme-${settings.theme} bg-${settings.background}`}
      style={appStyle}
    >
      <section className="desktop-preview" aria-label={t('preview.desktopAria')} aria-hidden={isNative}>
        <nav className="system-bar" aria-label={t('preview.menuAria')}>
          <div className="window-dots" aria-hidden="true">
            <span />
            <span />
            <span />
          </div>
          <div className="system-title">
            <ListTodo size={16} />
            <span>Tacco</span>
          </div>
          <div className="system-actions">
            <button type="button" aria-label={t('common.search')}>
              <Search size={16} />
            </button>
            <button type="button" aria-label={t('common.settings')}>
              <Settings size={16} />
            </button>
          </div>
        </nav>
        <section className="canvas" aria-label={t('preview.workspaceAria')}>
          <div className="desk-copy">
            <div className="mark">
              <PanelRightOpenIcon />
            </div>
            <h1>{t('preview.headline')}</h1>
            <p>{t('preview.desc')}</p>
          </div>
        </section>
      </section>

      {/* 原生贴边层:展开/收起只靠这一层的 transform 平移(合成器动画,零 IPC)。
          原生窗口尺寸恒定;收起时内容整体移到屏边,只剩把手那一列可见。
          非原生预览态该层为 display:contents,不影响原有布局。 */}
      <div className="dock-layer">
      {isNative ? (
        <svg
          className="native-dock-surface"
          width={dockSurface.width}
          height={dockSurface.height}
          viewBox={`0 0 ${dockSurface.width} ${dockSurface.height}`}
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path d={dockSurface.path} />
        </svg>
      ) : null}

      {settings.showFileDeskHandle && (
        <button
          className={`edge-handle-file-desk ${isOpen ? 'is-open' : ''}`}
          type="button"
          title={t('page.fileDesk')}
          aria-label={t('page.fileDesk')}
          onPointerDown={onHandlePointerDown}
          onPointerMove={onHandlePointerMove}
          onPointerUp={(e) => onHandlePointerUp(e, false)}
          onPointerCancel={(e) => onHandlePointerUp(e, false)}
          onClick={() => {
            if (suppressNextClick.current) { suppressNextClick.current = false; return }
            openFileDeskPage()
          }}
          onMouseEnter={onHandleMouseEnter}
          onMouseLeave={onHandleMouseLeave}
        >
          <FolderOpen size={15} />
        </button>
      )}

      <button
        className={`edge-handle ${isOpen ? 'is-open' : ''}`}
        type="button"
        aria-label={isOpen ? t('app.collapseAria') : t('app.expandAria')}
        aria-expanded={isOpen}
        onPointerDown={onHandlePointerDown}
        onPointerMove={onHandlePointerMove}
        onPointerUp={onHandlePointerUp}
        onPointerCancel={onHandlePointerUp}
        onClick={onHandleClick}
        onMouseEnter={onHandleMouseEnter}
        onMouseLeave={onHandleMouseLeave}
      >
        <span className="handle-symbol" aria-hidden="true">
          <PanelRightOpenIcon className="handle-icon-open" size={15} />
          <PanelRightCloseIcon className="handle-icon-close" size={15} />
        </span>
      </button>

      <aside
        ref={setSidebarHost}
        className={`todo-sidebar ${isOpen ? 'is-open' : ''}`}
        aria-label={t('app.sidebarAria')}
        aria-hidden={!isOpen}
      >
        {/* 独立页面(设置 / 万年历):绝对定位覆盖层,从右滑入展开、向右滑出关闭 */}
        <PageShell
          open={isSettingsOpen}
          title={t('page.settings')}
          tone="settings"
          onClose={() => setIsSettingsOpen(false)}
        >
          {/* 两个设置面板共用同一个滚动容器:内层不再各自带 76px 底部预留,
              修掉「截图/贴图」区上方的大空隙(2026-10-22 用户反馈)。 */}
          <div className="settings-scroll">
            <SidebarSettingsPanel
              settings={settings}
              onChange={updateSettings}
              syncConfig={store.syncConfig}
              syncState={store.syncState}
              onSyncChange={store.setSyncConfig}
              onSwitchProfile={store.switchAccountProfile}
              onSyncNow={store.triggerSync}
              onOpenRestore={() => setRestoreSheetOpen(true)}
              onOpenFileDesk={openFileDeskPage}
              onLocked={handleLocked}
              onToast={(kind, text) => setToast({ kind, text })}
              store={store}
              appVersion={appVersion}
              updateState={updateState}
              setUpdateState={setUpdateState}
              topbarFocus={topbarFocus}
              onTopbarFocusConsumed={consumeTopbarFocus}
              dockFallback={dockGeom?.fallback ?? false}
            />
            {caps().screenshot && (
              <ErrorBoundary label="截图与贴图">
                <ScreenshotSettingsPanel
                  settings={settings}
                  onToast={(kind, text) => setToast({ kind, text })}
                  onLocked={handleLocked}
                />
              </ErrorBoundary>
            )}
          </div>
        </PageShell>
        <PageShell open={huangliOpen} title={t('page.huangli')} onClose={() => setHuangliOpen(false)}>
          <HuangliView />
        </PageShell>
        <PageShell open={calculatorOpen} title={t('page.calculator')} onClose={() => setCalculatorOpen(false)}>
          <ErrorBoundary label="计算器">
            <CalculatorView />
          </ErrorBoundary>
        </PageShell>
        <PageShell open={salaryOpen} title={t('page.salary')} onClose={() => setSalaryOpen(false)}>
          <ErrorBoundary label="牛马计薪器">
            <SalaryView />
          </ErrorBoundary>
        </PageShell>
        <PageShell open={recorderOpen} title={t('page.recorder')} onClose={() => setRecorderOpen(false)}>
          <ErrorBoundary label="录音机">
            <RecorderView
              tasks={store.tasks}
              onAddTaskTree={handleRecorderAddTaskTree}
              onUpdateTaskTree={handleRecorderUpdateTaskTree}
              onToggleTask={store.toggleDone}
              onLocked={handleLocked}
            />
          </ErrorBoundary>
        </PageShell>
        {caps().clothesline && (
          <PageShell open={clotheslineOpen} title={t('page.clothesline')} onClose={() => setClotheslineOpen(false)}>
            <ErrorBoundary label="晾衣绳设置">
              <ClotheslineSettingsPage />
            </ErrorBoundary>
          </PageShell>
        )}
        {/* ★2026-11-18 归档：统一归档页（便利签 / 随手记 / 番茄），总数胶囊挂顶栏右侧 */}
        <PageShell
          open={archiveOpen}
          title={t('page.archive')}
          onClose={() => {
            archiveOpenRef.current = false
            setArchiveOpen(false)
          }}
          actions={<span className="arch-total">{archiveCount} {t('common.items')}</span>}
        >
          <ErrorBoundary label="归档">
            <ArchiveView
              onCountChange={setArchiveCount}
              onToast={(kind, text) => setToast({ kind, text })}
            />
          </ErrorBoundary>
        </PageShell>
        <PageShell
          open={fileDeskOpen}
          title={t('page.fileDesk')}
          onClose={() => setFileDeskOpen(false)}
          actions={
            <>
              <button
                type="button"
                className="fd-head-btn icon"
                title={fileDeskViewMode === 'grid' ? '切换为列表视图' : '切换为缩略图视图'}
                aria-label={fileDeskViewMode === 'grid' ? '切换为列表视图' : '切换为缩略图视图'}
                onClick={() => setFileDeskViewMode(fileDeskViewMode === 'grid' ? 'list' : 'grid')}
              >
                {fileDeskViewMode === 'grid' ? <LayoutGrid size={16} /> : <List size={16} />}
              </button>
              <button
                type="button"
                className={`fd-head-btn icon ${fileDeskSettingsOpen ? 'on' : ''}`}
                title="文件整理设置"
                aria-label="文件整理设置"
                onClick={() => setFileDeskSettingsOpen(true)}
              >
                <Settings size={16} />
              </button>
            </>
          }
        >
          <ErrorBoundary label="桌面文件整理">
            <FileDeskView
              settings={settings}
              onShortcutCommit={(patch) => updateSettings(patch)}
              sweepToken={fileDeskSweepToken}
              settingsOpen={fileDeskSettingsOpen}
              onSettingsOpenChange={setFileDeskSettingsOpen}
            />
          </ErrorBoundary>
        </PageShell>
        {/* 待办主视图:页面打开时被覆盖层遮在下方,关闭动画过程中可透视 */}
        <div className="sidebar-main" aria-hidden={isSettingsOpen || huangliOpen || calculatorOpen || salaryOpen || recorderOpen || clotheslineOpen || archiveOpen || fileDeskOpen}>
          <header className="sidebar-header">
              <div className="app-lockup">
                <span className="app-icon">
                  <img src="/applogo.png" alt="" draggable={false} />
                </span>
                <strong>Tacco</strong>
              </div>
              <div className="icon-cluster">
                {/* 动态槽位:按用户配置的顺序占用顶栏,装不下的收进「⋯ 更多」 */}
                {topbar.shown.map((tool) => {
                  const active =
                    tool.id === 'calculator' ? calculatorOpen
                      : tool.id === 'huangli' ? huangliOpen
                        : tool.id === 'salary' ? salaryOpen
                          : tool.id === 'recorder' ? recorderOpen
                            : tool.id === 'clothesline' ? clotheslineOpen
                              : false
                  const cls = [
                    tool.id === 'recorder' ? 'rec-entry' : '',
                    active ? 'is-active' : '',
                    tool.id === 'sync' && store.syncState.status === 'syncing' ? 'is-syncing' : '',
                  ].filter(Boolean).join(' ')
                  const button = (
                    <button
                      key={tool.id}
                      type="button"
                      className={cls || undefined}
                      aria-label={toolName(tool.id)}
                      aria-pressed={active || undefined}
                      data-tip={toolTip(tool.id)}
                      onClick={() => runTopbarTool(tool.id, toolName(tool.id))}
                    >
                      <TopbarToolIcon id={tool.id} />
                      {tool.id === 'recorder' && recorderActive ? (
                        <i className="rec-dot" aria-hidden="true" />
                      ) : null}
                      {tool.id === 'archive' && archiveLanded > 0 ? (
                        <i
                          key={archivePulseKey}
                          className="arch-land-badge"
                          aria-hidden="true"
                        >{archiveLanded}</i>
                      ) : null}
                    </button>
                  )
                  // 同步图标下方仍挂「上次同步时间」,沿用原 .sync-cluster 包装。
                  if (tool.id === 'sync') {
                    return (
                      <div className="sync-cluster" key={`wrap-${tool.id}`}>
                        {button}
                        <em className="sync-cluster-time">{lastSyncLabel}</em>
                      </div>
                    )
                  }
                  return button
                })}
                {topbar.hidden.length > 0 ? (
                  <button
                    ref={moreBtnRef}
                    type="button"
                    className={moreOpen ? 'is-active' : ''}
                    aria-label={t('topbar.more')}
                    aria-expanded={moreOpen}
                    aria-haspopup="menu"
                    // 菜单展开时撤掉 tooltip:鼠标仍停在按钮上,气泡会盖住菜单头部。
                    data-tip={moreOpen ? undefined : t('topbar.moreCount', { count: topbar.hidden.length })}
                    onClick={() => setMoreOpen((c) => !c)}
                  >
                    <Ellipsis size={16} />
                    <i className="more-dot" aria-hidden="true" />
                  </button>
                ) : null}
                <button
                  type="button"
                  className={isSettingsOpen ? 'is-active' : ''}
                  aria-label={t('topbar.sidebarSettings')}
                  aria-pressed={isSettingsOpen}
                  data-tip={t('topbar.settings')}
                  onClick={openSettingsPage}
                >
                  <Settings size={16} />
                </button>
              </div>

              {/* 溢出菜单:absolute 相对 .todo-sidebar 定位,继承主题变量。
                  工具注册表已有 9 项、topbarSlots 封顶 6 → hidden 恒 ≥3,菜单恒显示,
                  晾衣绳置顶开关(第 7 行)也因此恒可达(R85)。 */}
              {moreOpen && topbar.hidden.length > 0 ? (
                <TopbarMoreMenu
                  hidden={topbar.hidden}
                  shortcutLabels={shortcutLabels}
                  onRun={runTopbarTool}
                  onManage={manageTopbarTools}
                  menuRef={moreMenuRef}
                  topmost={clTopmost}
                  onToggleTopmost={toggleClTopmost}
                  archiveLanded={archiveLanded}
                  archivePulseKey={archivePulseKey}
                  vipBadge={showVip}
                />
              ) : null}
            </header>

            <div className="sidebar-pinned">
              <nav className="tab-bar" role="tablist" aria-label={t('tab.barAria')}>
                {TABS.map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    role="tab"
                    aria-selected={activeTab === tab.key}
                    className={activeTab === tab.key ? 'is-active' : ''}
                    onClick={() => {
                      setActiveTab(tab.key)
                      // 切换 tab 时一律回到当前周期(今天/本周/本月)
                      setSelectedDateKey(todayKey)
                      setWeekAnchor(mondayOf(new Date()).getTime())
                      const now = new Date()
                      setMonthCursor({ year: now.getFullYear(), month: now.getMonth() })
                    }}
                  >
                    {t(tab.labelKey)}
                  </button>
                ))}
              </nav>

              {activeTab === 'day' && (
                <>
                  <div className="date-strip" ref={dateStripRef} aria-label={t('date.stripAria')}>
                    {dateStrip.map((chip) => (
                      <button
                        type="button"
                        key={chip.key}
                        ref={chip.key === selectedDateKey ? selectedChipRef : undefined}
                        className={`date-chip ${chip.key === selectedDateKey ? 'is-selected' : ''} ${
                          chip.dot === 'open' ? 'dot-open' : chip.dot === 'done' ? 'dot-done' : ''
                        }`}
                        aria-pressed={chip.key === selectedDateKey}
                        aria-label={`${chip.dayLabel} ${chip.weekLabel}${
                          chip.dot === 'open' ? t('date.dotOpen') : chip.dot === 'done' ? t('date.dotDone') : ''
                        }`}
                        onClick={() => setSelectedDateKey(chip.key)}
                      >
                        <strong>{chip.dayLabel}</strong>
                        <span>{chip.weekLabel}</span>
                        <i className="date-dot" aria-hidden="true" />
                      </button>
                    ))}
                  </div>
                  <div className="range-label">
                    {selectedDateLabel}
                    <em>{dayTop.length} {t('common.unit')}</em>
                  </div>
                </>
              )}

              {activeTab === 'week' && (
                <>
                  <div className="range-nav">
                    <button
                      type="button"
                      className="range-nav-button"
                      aria-label={t('week.prevAria')}
                      onClick={() => shiftWeek(-1)}
                    >
                      <ChevronLeft size={15} />
                    </button>
                    <div
                      className="range-nav-label is-clickable"
                      role="button"
                      tabIndex={0}
                      title={t('date.pickTitle')}
                      aria-label={t('date.pickTitle')}
                      onClick={() => setRangeSheet('week')}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault()
                          setRangeSheet('week')
                        }
                      }}
                    >
                      <strong>{weekRangeLabel.isCurrent ? t('week.thisWeek') : t('week.aWeek')}</strong>
                      <em>{weekRangeLabel.text}</em>
                    </div>
                    <button
                      type="button"
                      className="range-nav-button"
                      aria-label={t('week.nextAria')}
                      onClick={() => shiftWeek(1)}
                    >
                      <ChevronRight size={15} />
                    </button>
                  </div>
                  {!weekRangeLabel.isCurrent && (
                    <button
                      type="button"
                      className="range-today-link"
                      onClick={() => setWeekAnchor(mondayOf(new Date()).getTime())}
                    >
                      {t('week.back')}
                    </button>
                  )}
                  <div className="range-label">
                    {t('week.todoTitle')}
                    <em>{weekTotal} {t('common.unit')}</em>
                  </div>
                </>
              )}

              {activeTab === 'month' && (
                <>
                  <div className="range-nav">
                    <button
                      type="button"
                      className="range-nav-button"
                      aria-label={t('month.prevAria')}
                      onClick={() => shiftMonth(-1)}
                    >
                      <ChevronLeft size={15} />
                    </button>
                    <div
                      className="range-nav-label is-clickable"
                      role="button"
                      tabIndex={0}
                      title={t('date.pickTitle')}
                      aria-label={t('date.pickTitle')}
                      onClick={() => setRangeSheet('month')}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault()
                          setRangeSheet('month')
                        }
                      }}
                    >
                      <strong>{monthLabel}</strong>
                    </div>
                    <button
                      type="button"
                      className="range-nav-button"
                      aria-label={t('month.nextAria')}
                      onClick={() => shiftMonth(1)}
                    >
                      <ChevronRight size={15} />
                    </button>
                  </div>
                  {!monthIsCurrent && (
                    <button
                      type="button"
                      className="range-today-link"
                      onClick={() => {
                        const now = new Date()
                        setMonthCursor({ year: now.getFullYear(), month: now.getMonth() })
                      }}
                    >
                      {t('month.back')}
                    </button>
                  )}
                  <div className="range-label">
                    {t('month.todoTitle')}
                    <em>{monthTotal} {t('common.unit')}</em>
                  </div>
                </>
              )}
            </div>

            {/* ★2026-11-24 周/月筛选栏点击 → 底部日期选择弹窗（选完自动切周/月并滚动定位） */}
            {rangeSheet && (
              <RangeDateSheet onPick={pickJumpDate} onClose={() => setRangeSheet(null)} />
            )}

            <div className="sidebar-scroll main-scroll" ref={rangeListRef}>
              {activeTab === 'day' && (
                <div className="tree-list list-anim" key={selectedDateKey}>
                  {dayTop.length === 0 ? (
                    <div className="tree-empty">{t('day.empty')}</div>
                  ) : (
                    dayTop.map((t) => (
                      <TaskNode
                        key={t.id}
                        task={t}
                        level={1}
                        ctx={treeCtx}
                        sibKey={`day:${selectedDateKey}`}
                      />
                    ))
                  )}
                </div>
              )}

              {activeTab === 'week' && (
                <>
                  {weekGroups.map((group) =>
                    group.items.length > 0 ? (
                      <div className="range-group" key={group.key}>
                        {/* data-date：筛选栏弹窗选日期后的滚动定位锚点 */}
                        <div className={`range-group-title ${group.isToday ? 'is-today' : ''}`} data-date={group.key}>
                          <span>{group.label}</span>
                          <div className="range-group-actions">
                            <em>{group.items.filter((item) => !item.done).length} {t('common.pending')}</em>
                            <button
                              type="button"
                              className="icon-button range-group-add"
                              aria-label={t('add.atGroup', { label: group.label })}
                              onClick={() => openAddSheetForDate(group.key)}
                            >
                              <Plus size={13} />
                            </button>
                          </div>
                        </div>
                        <div className="tree-list">
                          {group.items.map((t) => (
                            <TaskNode
                              key={t.id}
                              task={t}
                              level={1}
                              ctx={treeCtx}
                              sibKey={`week:${group.key}`}
                            />
                          ))}
                        </div>
                      </div>
                    ) : null,
                  )}
                  {weekTotal === 0 && <div className="tree-empty">{t('week.empty')}</div>}
                </>
              )}

              {activeTab === 'month' && (
                <>
                  {monthGroups.map((group) => (
                    <div className="range-group" key={group.key}>
                      {/* data-date：筛选栏弹窗选日期后的滚动定位锚点（undated 组无日期不挂） */}
                      <div
                        className={`range-group-title ${group.isToday ? 'is-today' : ''}`}
                        data-date={group.key === 'undated' ? undefined : group.key}
                      >
                        <span>{group.label}</span>
                        <div className="range-group-actions">
                          <em>{group.items.filter((item) => !item.done).length} {t('common.pending')}</em>
                          {/* 「未安排日期」不是真实日期,不提供按日新增入口。 */}
                          {group.key !== 'undated' && (
                            <button
                              type="button"
                              className="icon-button range-group-add"
                              aria-label={t('add.atGroup', { label: group.label })}
                              onClick={() => openAddSheetForDate(group.key)}
                            >
                              <Plus size={13} />
                            </button>
                          )}
                        </div>
                      </div>
                      <div className="tree-list">
                        {group.items.map((t) => (
                          <TaskNode
                            key={t.id}
                            task={t}
                            level={1}
                            ctx={treeCtx}
                            sibKey={`month:${group.key}`}
                          />
                        ))}
                      </div>
                    </div>
                  ))}
                  {monthTotal === 0 && <div className="tree-empty">{t('month.empty')}</div>}
                </>
              )}

              {activeTab === 'birthday' && (
                <div className="birthday-view">
                  <OccasionGroup
                    title={t('birthday.title')}
                    icon={<Cake size={13} />}
                    items={birthdayItems}
                    collapsed={!!occasionCollapsed.birthday}
                    onToggle={() =>
                      setOccasionCollapsed((s) => ({ ...s, birthday: !s.birthday }))
                    }
                    onOpen={setBirthdaySheet}
                    emptyText={t('birthday.empty')}
                    summary={
                      birthdayUpcomingCount > 0
                        ? t('birthday.upcomingSummary', { count: birthdayUpcomingCount })
                        : null
                    }
                  />
                  <OccasionGroup
                    title={t('anniversary.title')}
                    icon={<Gift size={13} />}
                    items={anniversaryItems}
                    collapsed={!!occasionCollapsed.anniversary}
                    onToggle={() =>
                      setOccasionCollapsed((s) => ({ ...s, anniversary: !s.anniversary }))
                    }
                    onOpen={setBirthdaySheet}
                    emptyText={t('anniversary.empty')}
                    summary={null}
                  />
                  {/* 自定义分组:仅在存在时显示,无分组时整段不渲染。 */}
                  {customGroupViews.map((g) => (
                    <OccasionGroup
                      key={g.kind}
                      title={g.name}
                      icon={<OccasionGroupIcon icon={g.icon} />}
                      items={g.items}
                      collapsed={!!occasionCollapsed[g.kind]}
                      onToggle={() =>
                        setOccasionCollapsed((s) => ({ ...s, [g.kind]: !s[g.kind] }))
                      }
                      onOpen={setBirthdaySheet}
                      emptyText={t('occasion.customEmpty')}
                      summary={null}
                    />
                  ))}
                </div>
              )}
            </div>

            {activeTab === 'birthday' ? (
              <div className="fab-row">
                <button
                  type="button"
                  className="fab-add"
                  onClick={() => {
                    // 会员闸门:受限用户不能新增生日(已有记录仍可查看编辑)。
                    if (!fullAccess) {
                      handleLocked(t('feature.addBirthday'))
                      return
                    }
                    setBirthdaySheet('new-birthday')
                  }}
                >
                  <Cake size={16} />
                  {t('feature.addBirthday')}
                </button>
                <button
                  type="button"
                  className="fab-add fab-secondary"
                  onClick={() => {
                    // 会员闸门:受限用户不能新增节日事项。
                    if (!fullAccess) {
                      handleLocked(t('occasion.addFestival'))
                      return
                    }
                    setBirthdaySheet('new-festival')
                  }}
                >
                  <Gift size={16} />
                  {t('occasion.addFestival')}
                </button>
                <button
                  type="button"
                  className="fab-add fab-secondary"
                  onClick={() => {
                    // 会员闸门:受限用户不能管理自定义分组。
                    if (!fullAccess) {
                      handleLocked(t('occasion.manage'))
                      return
                    }
                    setGroupManageOpen(true)
                  }}
                >
                  <Settings size={16} />
                  {t('occasion.manage')}
                </button>
              </div>
            ) : (
              <button type="button" className="fab-add" onClick={() => { trackFeature('add-task'); setAddSheetDateKey(null); setAddSheetOpen(true) }}>
                <Plus size={16} />
                {t('add.task')}
              </button>
            )}

            {addSheetOpen && (
              <AddTaskSheet
                dateLabel={
                  addSheetDateLabel ??
                  (activeTab === 'day'
                    ? selectedDateLabel
                    : activeTab === 'week'
                      ? t('week.thisWeek')
                      : t('month.thisMonth'))
                }
                showDueRange
                dueRangeLabel={t('addSheet.dueRangeLabel')}
                initialDueRange={{
                  start: addSheetDateKey ?? (activeTab === 'day' ? selectedDateKey : todayKey),
                  end: addSheetDateKey ?? (activeTab === 'day' ? selectedDateKey : todayKey),
                }}
                onClose={() => {
                  setAddSheetOpen(false)
                  setAddSheetDateKey(null)
                }}
                onSubmit={handleAddTree}
                onLocked={handleLocked}
              />
            )}
            {settingsTask && (
              <TaskSettingsSheet
                task={settingsTask}
                occurrenceKey={settingsOccurrenceKey}
                subRecurrence={settingsSubRecurrence}
                onClose={() => {
                  setSettingsTaskId(null)
                  setSettingsOccurrenceKey(null)
                }}
                onDeleteSeries={() => {
                  store.deleteTask(settingsTask.id)
                  setSettingsTaskId(null)
                  setSettingsOccurrenceKey(null)
                }}
                onDeleteOccurrence={(dateKey) => {
                  store.deleteOccurrence(settingsTask.id, dateKey)
                  setSettingsTaskId(null)
                  setSettingsOccurrenceKey(null)
                }}
                onDeleteSubThis={() => {
                  if (settingsOccurrenceKey) {
                    store.hideSubtaskOccurrence(settingsTask.id, settingsOccurrenceKey)
                  }
                  setSettingsTaskId(null)
                  setSettingsOccurrenceKey(null)
                }}
                onPinnedChange={(value) => store.setPinned(settingsTask.id, value)}
                onSetRemind={(iso) => store.setRemindAt(settingsTask.id, iso, settingsOccurrenceKey)}
                onSetDueRange={(dueIso, endIso) => store.setDueRange(settingsTask.id, dueIso, endIso)}
                onLocked={handleLocked}
              />
            )}
            {groupManageOpen && (
              <GroupManageSheet
                groups={manageableGroups}
                groupItemCounts={Object.fromEntries(
                  customGroupViews.map((g) => [g.name, g.items.length]),
                )}
                onClose={() => setGroupManageOpen(false)}
                onAddGroup={(name, icon) => {
                  if (!addOccasionGroup(name, icon)) return false
                  setOccasionGroups(loadOccasionGroups())
                  return true
                }}
                onRenameGroup={(oldName, newName, icon) => {
                  if (!renameOccasionGroup(oldName, newName, icon)) return false
                  // 批量把该组记录的 kind 改到新名称,删除折叠状态里的旧键。
                  const oldKind = kindForGroup(oldName)
                  const newKind = kindForGroup(newName) as OccasionKind
                  for (const b of store.birthdays) {
                    if (b.kind === oldKind) store.updateBirthday(b.id, { kind: newKind })
                  }
                  setOccasionCollapsed((s) => {
                    const next = { ...s }
                    if (oldKind in next) {
                      next[newKind] = next[oldKind]
                      delete next[oldKind]
                    }
                    return next
                  })
                  setOccasionGroups(loadOccasionGroups())
                  return true
                }}
                onRemoveGroup={(name) => {
                  // 只有空分组可删:有记录时拒绝。
                  if (customGroupViews.some((g) => g.name === name && g.items.length > 0)) return false
                  removeOccasionGroup(name)
                  setOccasionGroups((gs) => gs.filter((g) => g.name !== name))
                  setOccasionCollapsed((s) => {
                    const next = { ...s }
                    delete next[kindForGroup(name)]
                    return next
                  })
                  return true
                }}
                onMoveGroup={(name, dir) => {
                  moveOccasionGroup(name, dir)
                  setOccasionGroups(loadOccasionGroups())
                }}
                onAddItem={(name) => {
                  setGroupManageOpen(false)
                  setBirthdaySheet(`new-group:${name}`)
                }}
              />
            )}
            {recurScope && (
              <div
                className="sheet-backdrop is-confirm"
                onClick={(e) => {
                  if (e.target === e.currentTarget) setRecurScope(null)
                }}
              >
                <div
                  className="sheet confirm-sheet"
                  role="dialog"
                  aria-label={t('recur.scopeAria')}
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="sheet-grip" aria-hidden="true" />
                  <div className="sheet-title">
                    {recurScope.kind === 'edit' ? t('recur.editTitle') : t('feature.addSubtask')}
                  </div>
                  <p className="confirm-desc">
                    {t('recur.scopeDesc', {
                      action: recurScope.kind === 'edit' ? t('recur.actionEdit') : t('recur.actionOperate'),
                    })}
                  </p>
                  <button
                    type="button"
                    className="sheet-danger"
                    onClick={() => applyRecurScope('this')}
                  >
                    {t('recur.thisOnce', {
                      date: recurScope.dateKey.slice(5),
                      week: t(WEEKDAY_KEYS[parseDayKey(recurScope.dateKey).getDay()]),
                    })}
                  </button>
                  <button
                    type="button"
                    className="sheet-danger is-strong"
                    onClick={() => applyRecurScope('all')}
                  >
                    {t('recur.applyAll')}
                  </button>
                  <div className="sheet-actions">
                    <button type="button" onClick={() => setRecurScope(null)}>
                      {t('common.cancel')}
                    </button>
                  </div>
                </div>
              </div>
            )}
            {birthdaySheet && (
              <BirthdaySheet
                birthday={editingBirthday}
                createKind={
                  birthdaySheet.startsWith('new-group:')
                    ? (kindForGroup(birthdaySheet.slice('new-group:'.length)) as OccasionKind)
                    : birthdaySheet === 'new-festival' || birthdaySheet === 'new-anniversary'
                      ? 'anniversary'
                      : 'birthday'
                }
                // 新建节日可选择归属分组；编辑纪念日/自定义事项也可改分组；生日记录保持锁定。
                groupOptions={
                  (!editingBirthday &&
                    (birthdaySheet === 'new-festival' || birthdaySheet === 'new-anniversary')) ||
                  (editingBirthday && editingBirthday.kind !== 'birthday' && customGroupViews.length > 0)
                    ? occasionGroupOptions
                    : undefined
                }
                onClose={() => setBirthdaySheet(null)}
                onSubmit={(draft) => {
                  if (editingBirthday) {
                    store.updateBirthday(editingBirthday.id, draft)
                  } else if (!store.addBirthday(draft)) {
                    // 会员闸门兜底:入口已拦,这里防止其他路径绕过时静默失败。
                    handleLocked(
                      birthdaySheet === 'new-festival' || birthdaySheet === 'new-anniversary'
                        ? t('occasion.addFestival')
                        : birthdaySheet.startsWith('new-group:')
                          ? t('occasion.addInGroup')
                          : t('feature.addBirthday'),
                    )
                  }
                  setBirthdaySheet(null)
                }}
                onDelete={
                  editingBirthday
                    ? () => {
                        store.deleteBirthday(editingBirthday.id)
                        setBirthdaySheet(null)
                      }
                    : undefined
                }
              />
            )}
            {restoreSheetOpen && (
              <div
                className="sheet-backdrop is-confirm"
                onClick={(e) => {
                  if (e.target === e.currentTarget) setRestoreSheetOpen(false)
                }}
              >
                <div
                  className="sheet confirm-sheet"
                  role="dialog"
                  aria-label={t('feature.restoreCloud')}
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="sheet-grip" aria-hidden="true" />
                  <div className="sheet-title">{t('feature.restoreCloud')}</div>
                  <p className="confirm-desc">
                    {t('restore.desc')}
                  </p>
                  <button type="button" className="sheet-danger is-strong" onClick={() => handleRestore('overwrite')}>
                    {t('restore.overwrite')}
                    <span className="sheet-sub">{t('restore.overwriteSub')}</span>
                  </button>
                  <button type="button" className="sheet-primary" onClick={() => handleRestore('merge')}>
                    {t('restore.merge')}
                    <span className="sheet-sub">{t('restore.mergeSub')}</span>
                  </button>
                  <div className="sheet-actions">
                    <button type="button" onClick={() => setRestoreSheetOpen(false)}>
                      {t('common.cancel')}
                    </button>
                  </div>
                </div>
              </div>
            )}
        </div>

        {toast && (
          <div
            className={`sidebar-toast ${toast.kind === 'ok' ? 'is-ok' : 'is-err'}`}
            role="status"
            aria-live="polite"
          >
            {toast.kind === 'ok' ? <Check size={13} /> : <X size={13} />}
            {toast.text}
          </div>
        )}

        {/* 客服新回复提醒:需用户主动关闭,不自动消失。"查看"直接打开联系客服弹窗。 */}
        {replyNotice ? (
          <div className="reply-notice" role="status" aria-live="polite">
            <span className="reply-notice-text">{t('chat.replyNotice')}</span>
            <button
              type="button"
              className="reply-notice-view"
              onClick={() => {
                setReplyNotice(false)
                // 客服弹窗在设置页组件内。若设置页当前关闭(该组件整棵卸载、监听未注册),
                // 先置模块级标志兜底,再打开设置页;组件挂载后检查标志补开客服弹窗。
                // 同时派发事件,覆盖设置页已打开(组件已挂载)的情况。
                pendingSupportOpen = true
                setIsSettingsOpen(true)
                window.dispatchEvent(new Event(OPEN_SUPPORT_EVENT))
              }}
            >
              {t('chat.replyNoticeView')}
            </button>
            <button
              type="button"
              className="reply-notice-close"
              aria-label={t('chat.replyNoticeDismiss')}
              onClick={() => setReplyNotice(false)}
            >
              <X size={13} />
            </button>
          </div>
        ) : null}
      </aside>
      </div>
      {/* /dock-layer */}

      {/* 三个全局弹窗统一 portal 到 .todo-sidebar:absolute 遮罩 inset:0 只覆盖工具面板,
          与设置页内登录弹窗的视觉基准一致,不压住左侧透明把手区;同时继承主题变量。 */}
      {sidebarHost
        ? createPortal(
            loginModalOpen ? (
              <AccountModal
                view={loginView}
                account={account}
                onClose={() => setLoginModalOpen(false)}
                onOpenReset={() => setLoginView('password')}
                onLoggedIn={(acc) => {
                  setLoginModalOpen(false)
                  void (async () => {
                    try {
                      const migrated = (await store.switchAccountProfile(acc.uid ?? acc.email)) ?? 0
                      if (migrated > 0)
                        setToast({ kind: 'ok', text: t('sync.mergedLocal', { count: migrated }) })
                    } catch (e) {
                      setToast({
                        kind: 'err',
                        text: t('account.switchFail', { message: (e as Error).message }),
                      })
                    }
                    store.setSyncConfig({ enabled: true, endpoint: AUTH_BASE, token: acc.token })
                  })()
                }}
                onPasswordChanged={() => {
                  setLoginModalOpen(false)
                  store.setSyncConfig({ enabled: false, token: '' })
                }}
              />
            ) : null,
            sidebarHost,
          )
        : null}
      {sidebarHost
        ? createPortal(
            <LoginGuideSheet
              open={loginGuide.open}
              onGoLogin={() => {
                setLoginGuide({ open: false })
                setLoginView('auth')
                setLoginModalOpen(true)
              }}
              onClose={() => setLoginGuide({ open: false })}
            />,
            sidebarHost,
          )
        : null}
      {/* 首页更新提示弹窗:状态与设置页共用,展示时机由 isOpen 控制 */}
      {sidebarHost
        ? createPortal(
            updateNoticeOpen && updateNotice ? (
              <ErrorBoundary label="更新提示">
                <UpdateNoticeSheet
                  notice={updateNotice}
                  currentVersion={appVersion}
                  update={updateState}
                  onClose={() => setUpdateNoticeOpen(false)}
                  onInstall={() =>
                    void downloadAndInstall(updateNotice.version, updateNotice.url, setUpdateState)
                  }
                />
              </ErrorBoundary>
            ) : null,
            sidebarHost,
          )
        : null}
    </main>
  )
}

function PanelRightOpenIcon(props: { className?: string; size?: number }) {
  return <PanelRightOpen {...props} />
}
function PanelRightCloseIcon(props: { className?: string; size?: number }) {
  return <PanelRightClose {...props} />
}

/** 顶栏工具的图标映射。注册表只存 id,避免纯数据模块依赖 React。 */
function TopbarToolIcon({ id, size = 16 }: { id: TopbarToolId; size?: number }) {
  switch (id) {
    case 'screenshot':
      return <Camera size={size} />
    case 'note':
      return <StickyNote size={size} />
    case 'clipboard':
      return <ClipboardList size={size} />
    case 'calculator':
      return <Calculator size={size} />
    case 'huangli':
      return <BookOpen size={size} />
    case 'salary':
      return <Coins size={size} />
    case 'recorder':
      return <Mic size={size} />
    case 'clothesline':
      return <Shirt size={size} />
    case 'archive':
      return <Archive size={size} />
    case 'quickNote':
      return <PenLine size={size} />
    case 'sync':
      return <RefreshCw size={size} />
    default:
      return null
  }
}

/**
 * 「⋯ 更多」菜单:列出按面板宽度装不下、被收起的工具。
 * 直接渲染在 .sidebar-header 内(absolute 相对 .todo-sidebar 定位),因此能继承
 * .workspace 的主题变量,暗色下不会像 portal 到 body 那样出现「侧栏黑、卡片白」。
 */
function TopbarMoreMenu({
  hidden,
  shortcutLabels,
  onRun,
  onManage,
  menuRef,
  topmost,
  onToggleTopmost,
  archiveLanded,
  archivePulseKey,
  /** ★2026-11-23 需求：VIP 角标只在「非会员且试用过期未激活」时显示（useAccount().showVip）。 */
  vipBadge,
}: {
  hidden: TopbarTool[]
  shortcutLabels: Partial<Record<TopbarToolId, string>>
  onRun: (id: TopbarToolId, name: string) => void
  onManage: () => void
  menuRef: { current: HTMLDivElement | null }
  /** 晾衣绳置顶开关(0.4.65):＋菜单第 7 行常驻,不可隐藏、不进配置页(R85 单一真源)。 */
  topmost: boolean
  onToggleTopmost: () => void
  /** ★2026-11-22 归档飞入反馈：会话内落地次数 + 脉冲触发键。 */
  archiveLanded: number
  archivePulseKey: number
  vipBadge: boolean
}) {
  const { t } = useI18n()
  return (
    <div className="topbar-menu" ref={menuRef} role="menu" aria-label={t('topbar.more')}>
      <div className="tm-head">
        <span>{t('topbar.more')}</span>
        <em>{t('topbar.collapsedCount', { count: hidden.length })}</em>
      </div>
      {hidden.map((tool) => (
        <button
          type="button"
          className="tm-item"
          key={tool.id}
          role="menuitem"
          onClick={() => onRun(tool.id, toolName(tool.id))}
        >
          <TopbarToolIcon id={tool.id} size={15} />
          <span className="nm">{toolName(tool.id)}</span>
          {tool.id === 'archive' && archiveLanded > 0 ? (
            <i key={archivePulseKey} className="arch-land-badge" aria-hidden="true">{archiveLanded}</i>
          ) : null}
          {tool.vip && vipBadge ? <span className="tm-vip">{t('common.vip')}</span> : null}
          {shortcutLabels[tool.id] ? <span className="kd">{shortcutLabels[tool.id]}</span> : null}
        </button>
      ))}
      <div className="tm-sep" />
      {/* 晾衣绳置顶开关:常驻不可隐藏。点击不关菜单,可连续切换;唯一真源 alwaysOnTop。 */}
      <button
        type="button"
        className="tm-item tm-cl-topmost"
        role="switch"
        aria-checked={topmost}
        onClick={(e) => {
          e.stopPropagation()
          onToggleTopmost()
        }}
      >
        <Shirt size={15} />
        <span className="nm">{t('topbar.clotheslineTopmost')}</span>
        <span className={`tm-mini-switch ${topmost ? 'is-on' : ''}`}>
          <i />
        </span>
      </button>
      <button type="button" className="tm-manage" onClick={onManage}>
        <Settings size={14} />
        {t('topbar.manage')}
      </button>
    </div>
  )
}

/**
 * 设置页「顶栏快捷入口」入口行(0.4.62):8 行配置收进底部弹窗,
 * 不再平铺占用设置页空间;弹窗内是 draft,点「保存」才写回配置。
 */
function TopbarToolsSetting({
  pref,
  panelWidth,
  onChange,
  focusToken,
  onFocusConsumed,
}: {
  pref: TopbarToolsPref
  panelWidth: number
  onChange: (patch: Partial<SidebarSettings>) => void
  focusToken: number
  onFocusConsumed: () => void
}) {
  const [sheetOpen, setSheetOpen] = useState(false)
  const { t } = useI18n()
  const { shown, hidden } = splitTopbarTools(pref, panelWidth)
  // 统计口径与可见工具一致:剔除当前平台不支持的工具。
  const supportedTools = TOPBAR_TOOLS.filter((t) => !t.requires || allows(t.requires))
  const supportedEnabled = pref.enabled.filter((id) => {
    const t = TOPBAR_TOOLS.find((x) => x.id === id)
    return t && (!t.requires || allows(t.requires))
  })
  const offCount = supportedTools.length - supportedEnabled.length

  // 「⋯ 更多 → 管理顶栏入口…」:直接打开配置弹窗(不再滚动到平铺分组)。
  // ★focusToken 是一次性令牌:消费后立即清零。PageShell 延迟挂载本组件,
  //   若只比对「挂载时基线」,设置页尚未挂载时 token 就已自增,会导致本该打开的弹窗被漏掉;
  //   若从不清零,下次普通进入设置页又会误弹。故打开后必须通知父级清零。
  useEffect(() => {
    if (!focusToken) return
    setSheetOpen(true)
    onFocusConsumed()
  }, [focusToken, onFocusConsumed])

  return (
    <div className="settings-group" id="topbar-tools-group">
      <div className="settings-group-title">{t('topbar.groupTitle')}</div>
      <button
        type="button"
        className="tt-entry"
        onClick={() => setSheetOpen(true)}
        aria-label={t('topbar.manageAria')}
      >
        <span className="tt-entry-ico"><Settings size={15} /></span>
        <span className="tt-entry-text">
          <strong>{t('topbar.manageTools')}</strong>
          <em>
            {offCount > 0
              ? t('topbar.statOff', { shown: shown.length, hidden: hidden.length, off: offCount })
              : t('topbar.stat', { shown: shown.length, hidden: hidden.length })}
          </em>
        </span>
        <ChevronRight size={14} />
      </button>
      <p className="settings-hint">{t('topbar.hint')}</p>
      {sheetOpen ? (
        <TopbarToolsSheet
          pref={pref}
          panelWidth={panelWidth}
          onSave={(next) => onChange({ topbarTools: next })}
          onClose={() => setSheetOpen(false)}
        />
      ) : null}
    </div>
  )
}

/**
 * 底部弹窗:勾选启用 / 上下移动排序 / 恢复默认,全部改本地 draft,
 * 只有点「保存」才提交;取消 / 点遮罩 / Esc 一律丢弃改动。
 */
function TopbarToolsSheet({
  pref,
  panelWidth,
  onSave,
  onClose,
}: {
  pref: TopbarToolsPref
  panelWidth: number
  onSave: (next: TopbarToolsPref) => void
  onClose: () => void
}) {
  const { closing, requestClose } = useSheetClose(onClose)
  const { t } = useI18n()
  const [draft, setDraft] = useState<TopbarToolsPref>(() => sanitizeTopbarTools(pref))

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') requestClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [requestClose])

  // 平台不支持的工具整行不渲染(如 Mac 的截图/晾衣绳),避免绕过门控。
  const rows = draft.order
    .map((id) => TOPBAR_TOOLS.find((t) => t.id === id))
    .filter((t): t is TopbarTool => Boolean(t))
    .filter((t) => !t.requires || allows(t.requires))

  const toggle = (id: TopbarToolId) => {
    const enabled = draft.enabled.includes(id)
      ? draft.enabled.filter((x) => x !== id)
      : draft.order.filter((x) => x === id || draft.enabled.includes(x))
    // 至少留一个入口,避免顶栏只剩「设置」
    if (enabled.length === 0) return
    setDraft({ ...draft, enabled })
  }

  const move = (id: TopbarToolId, delta: -1 | 1) => {
    const order = [...draft.order]
    const i = order.indexOf(id)
    const j = i + delta
    if (i < 0 || j < 0 || j >= order.length) return
    ;[order[i], order[j]] = [order[j], order[i]]
    setDraft(sanitizeTopbarTools({ ...draft, order }))
  }

  const save = () => {
    onSave(sanitizeTopbarTools(draft))
    requestClose()
  }

  return (
    <div className={`sheet-backdrop ${closing ? 'is-closing' : ''}`} onClick={requestClose}>
      <div
        className={`sheet tt-sheet ${closing ? 'is-closing' : ''}`}
        role="dialog"
        aria-label={t('topbar.groupTitle')}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sheet-grip" aria-hidden="true" />
        <div className="sheet-title">{t('topbar.groupTitle')}</div>
        <p className="settings-hint">{t('topbar.sheetHint')}</p>
        <div className="tt-list">
          {rows.map((tool, i) => {
            const on = draft.enabled.includes(tool.id)
            const pos = topbarPosition(draft, tool.id, panelWidth)
            return (
              <div className={`tt-row ${on ? '' : 'is-off'}`} key={tool.id}>
                <button
                  type="button"
                  className={`tt-check ${on ? 'is-on' : ''}`}
                  aria-pressed={on}
                  aria-label={t(on ? 'topbar.hideAria' : 'topbar.showAria', { name: toolName(tool.id) })}
                  onClick={() => toggle(tool.id)}
                >
                  {on ? <Check size={11} strokeWidth={3} /> : null}
                </button>
                <span className="tt-icon"><TopbarToolIcon id={tool.id} size={15} /></span>
                <span className="tt-nm">{toolName(tool.id)}</span>
                <span className={`tt-pos ${pos === 'top' ? 'is-top' : ''}`}>
                  {pos === 'top' ? t('topbar.pos.top') : pos === 'more' ? t('topbar.pos.more') : t('topbar.pos.off')}
                </span>
                <span className="tt-move">
                  <button
                    type="button"
                    aria-label={t('topbar.moveUpAria', { name: toolName(tool.id) })}
                    disabled={i === 0}
                    onClick={() => move(tool.id, -1)}
                  >
                    <ChevronUp size={11} />
                  </button>
                  <button
                    type="button"
                    aria-label={t('topbar.moveDownAria', { name: toolName(tool.id) })}
                    disabled={i === rows.length - 1}
                    onClick={() => move(tool.id, 1)}
                  >
                    <ChevronDown size={11} />
                  </button>
                </span>
              </div>
            )
          })}
        </div>
        <div className="tt-sheet-actions">
          <button
            type="button"
            className="tt-reset"
            onClick={() => setDraft({ ...DEFAULT_TOPBAR_TOOLS })}
          >
            {t('dataDir.reset')}
          </button>
          <div className="tt-sheet-buttons">
            <button type="button" className="tt-btn" onClick={requestClose}>
              {t('common.cancel')}
            </button>
            <button type="button" className="tt-btn is-primary" onClick={save}>
              {t('common.save')}
            </button>
          </div>
        </div>
        <p className="settings-hint">{t('topbar.saveHint')}</p>
      </div>
    </div>
  )
}

/** 设置页:窗口停靠边 + 目标屏幕。单屏时「显示屏幕」整行禁用(不隐藏)。 */
function DockPositionSetting({
  dockSide,
  targetMonitor,
  fallback,
  onChange,
}: {
  dockSide: DockSide
  targetMonitor: MonitorPref
  fallback: boolean
  onChange: (patch: Partial<SidebarSettings>) => void
}) {
  const { t } = useI18n()
  const [options, setOptions] = useState<DockMonitorOption[]>([
    { value: 'primary', label: t('dock.primary') },
  ])
  const [count, setCount] = useState(0)
  useEffect(() => {
    let cancelled = false
    void (async () => {
      const [opts, n] = await Promise.all([listDockMonitors(), dockMonitorCount()])
      if (cancelled) return
      setOptions(opts)
      setCount(n)
    })()
    return () => {
      cancelled = true
    }
  }, [])
  const multi = count > 1
  // 之前选过的屏被拔掉时,保留该项让用户看得见,配合「已回退」提示。
  const shownOptions = options.some((o) => o.value === targetMonitor)
    ? options
    : [...options, { value: targetMonitor, label: t('dock.unavailable') }]

  return (
    <div className="settings-group" id="dock-position-group">
      <div className="settings-group-title">{t('settings.group.dockPos')}</div>
      <div className="dock-setting-row">
        <span>{t('settings.dock.side')}</span>
        <div className="segmented-control" aria-label={t('settings.dock.side')}>
          <button
            type="button"
            className={dockSide === 'left' ? 'is-selected' : ''}
            onClick={() => onChange({ dockSide: 'left' })}
          >
            {t('settings.dock.left')}
          </button>
          <button
            type="button"
            className={dockSide === 'right' ? 'is-selected' : ''}
            onClick={() => onChange({ dockSide: 'right' })}
          >
            {t('settings.dock.right')}
          </button>
        </div>
      </div>
      <div className={`dock-setting-row ${multi ? '' : 'is-disabled'}`}>
        <span>{t('settings.dock.screen')}</span>
        <select
          className="dock-select"
          value={targetMonitor}
          disabled={!multi}
          aria-label={t('settings.dock.screen')}
          onChange={(e) => onChange({ targetMonitor: e.target.value })}
        >
          {shownOptions.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </div>
      <p className="settings-hint">
        {fallback
          ? t('settings.dock.fallback')
          : multi
            ? t('settings.dock.multi')
            : t('settings.dock.single')}
      </p>
    </div>
  )
}

/** 独立页面过场动画时长(与 CSS --page-ms 保持一致):
 *  右贴从右滑入、向右滑出;左贴由 .workspace.dock-left 的 CSS 整体镜像。 */
const PAGE_EXIT_MS = 240

/**
 * 独立页面(设置 / 万年历)的外壳。
 * - 绝对定位覆盖在待办主视图之上:打开时从右滑入(向左展开),关闭时向右滑出;
 * - 头部:左侧返回图标 + 标题(点击返回即关闭页面回到待办列表),右侧可选操作;
 * - 关闭动画期间保持挂载(PAGE_EXIT_MS),播完再卸载,保证出场动画完整。
 */
function PageShell({
  open,
  title,
  tone,
  onClose,
  actions,
  children,
}: {
  open: boolean
  title: string
  /** settings:使用设置页表面色;默认跟随侧栏背景。 */
  tone?: 'settings'
  onClose: () => void
  actions?: ReactNode
  children: ReactNode
}) {
  const { t } = useI18n()
  const [mounted, setMounted] = useState(open)
  const [closing, setClosing] = useState(false)
  useEffect(() => {
    if (open) {
      setMounted(true)
      setClosing(false)
      return
    }
    if (!mounted) return
    // 关闭:先播出场动画,结束后再卸载。
    setClosing(true)
    const timer = window.setTimeout(() => {
      setMounted(false)
      setClosing(false)
    }, PAGE_EXIT_MS)
    return () => window.clearTimeout(timer)
  }, [open, mounted])
  if (!mounted) return null
  return (
    <div
      className={`page-panel ${tone === 'settings' ? 'tone-settings' : ''} ${
        closing ? 'is-closing' : ''
      }`}
      role="dialog"
      aria-label={title}
    >
      <div className="page-panel-header">
        <div className="page-panel-title">
          <button
            type="button"
            className="page-back-btn"
            aria-label={t('common.back')}
            onClick={onClose}
          >
            <ArrowLeft size={16} strokeWidth={2.2} />
          </button>
          <strong>{title}</strong>
        </div>
        {actions ? <div className="page-panel-actions">{actions}</div> : null}
      </div>
      <div className="page-panel-scroll">{children}</div>
    </div>
  )
}

/** 版本检查 / 安装 / 弹窗去重的实现统一放在 `src/update.ts`。 */

/** 设置页顶部的版本字段:显示当前版本,支持检查更新并站内下载安装。
 *  状态由 App 根持有(首页更新弹窗与这里共用),避免重复检查与状态分叉。 */
function VersionSetting({
  appVersion,
  update,
  setUpdate,
}: {
  appVersion: string
  update: UpdateState
  setUpdate: Dispatch<SetStateAction<UpdateState>>
}) {
  const { t } = useI18n()
  async function checkUpdate() {
    setUpdate({ status: 'checking' })
    try {
      const data = await fetchLatestVersion()
      setUpdate(
        isNewerVersion(data.version, appVersion || '0.0.0')
          ? { status: 'available', version: data.version, url: data.url }
          : { status: 'latest' },
      )
    } catch (err) {
      setUpdate({ status: 'error', message: t('version.checkFail', { message: (err as Error).message }) })
    }
  }
  return (
    <div className="settings-group settings-appearance">
      <div className="settings-group-title">{t('settings.group.version')}</div>
      <div className="sync-now-button" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', background: 'transparent', padding: 0, border: 'none', cursor: 'default' }}>
        <span style={{ fontSize: 13 }}>{t('version.current')}{appVersion ? ` v${appVersion}` : ''}</span>
        <button
          type="button"
          className="sync-now-button"
          style={{ width: 'auto', margin: 0 }}
          onClick={() => void checkUpdate()}
          disabled={update.status === 'checking' || update.status === 'downloading' || !appVersion}
        >
          {update.status === 'checking' ? t('version.checking') : update.status === 'downloading' ? t('version.downloading') : t('version.check')}
        </button>
      </div>
      {update.status === 'available' ? (
        <button
          type="button"
          className="sync-now-button"
          onClick={() => void downloadAndInstall(update.version, update.url, setUpdate)}
        >
          {caps().inAppUpdate
            ? t('version.installInApp', { version: update.version })
            : t('version.goWebsite', { version: update.version })}
        </button>
      ) : null}
      {update.status === 'latest' ? (
        <div className="sync-status" aria-live="polite">{t('version.latest')}</div>
      ) : null}
      {update.status === 'downloading' ? (
        <div className="sync-status" aria-live="polite">{t('version.downloadingLong', { version: update.version })}</div>
      ) : null}
      {update.status === 'installing' ? (
        <div className="sync-status" aria-live="polite">
          {t('version.installing')}
        </div>
      ) : null}
      {update.status === 'error' ? (
        <div className="sync-status" aria-live="polite" style={{ lineHeight: 1.6 }}>
          {update.message}
          {update.url ? (
            <>
              <div style={{ marginTop: 6 }}>
                {t('version.manualDownload')}
              </div>
              <div style={{ marginTop: 4, wordBreak: 'break-all' }}>
                <a href={update.url} target="_blank" rel="noreferrer" style={{ color: 'var(--accent)' }}>
                  {update.url}
                </a>
              </div>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

// ---------------------------------------------------------------------------
// 本地数据存储位置设置:可自定义目录(通过 app_config_dir 下的 junction 间接实现),
// 数据默认本地持久化;开启云同步后与云端定时/手动保持一致。
// ---------------------------------------------------------------------------
function DataDirSetting({ store }: { store: ReturnType<typeof useTaskStore> }) {
  const { t } = useI18n()
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)
  const [current, setCurrent] = useState<string | null>(() => SqliteStore.getDataDir())
  const [scanning, setScanning] = useState(false)
  const [scanResults, setScanResults] = useState<string[]>([])

  // 回显真源是主目录持久化配置(跨更新存活),localStorage 仅作初始值/缓存:
  // 避免缓存丢失/被清后,设置页误显「默认(应用数据目录)」(0.2.9 修复)。
  useEffect(() => {
    if (!isTauriRuntime()) return
    let cancelled = false
    void (async () => {
      try {
        const pcfg = JSON.parse((await invoke('get_persist_config')) as string) as {
          data_dir?: string | null
        }
        if (!cancelled) setCurrent(pcfg.data_dir || null)
      } catch {
        /* 忽略,保留 localStorage 读到的值 */
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!msg) return
    const t = window.setTimeout(() => setMsg(null), 3200)
    return () => clearTimeout(t)
  }, [msg])

  /** 关闭连接 → 交给 Rust 迁移/建立 junction → 重开连接。target=null 表示恢复默认。 */
  async function applyDataDir(target: string | null) {
    await store.closeDbForMigration()
    let dbKey: string
    try {
      dbKey = (await invoke('set_data_dir', { target })) as string
    } catch (e) {
      await store.repointDb().catch(() => {})
      throw e
    }
    // 统一走 setDataDir(写 localStorage 缓存;真源在 Rust 持久化配置,由 set_data_dir 维护)。
    SqliteStore.setDataDir(target)
    SqliteStore.setDbKey(dbKey)
    await store.repointDb()
    setCurrent(target)
  }

  async function pickDir() {
    if (!isTauriRuntime()) {
      setMsg({ kind: 'err', text: t('dataDir.desktopOnly') })
      return
    }
    setBusy(true)
    setMsg(null)
    setScanResults([])
    try {
      const selected = await open({ directory: true, multiple: false })
      if (!selected || typeof selected !== 'string') {
        setBusy(false)
        return
      }
      await applyDataDir(selected)
      setMsg({ kind: 'ok', text: t('dataDir.changed') })
    } catch (e) {
      setMsg({ kind: 'err', text: t('dataDir.changeFail', { message: (e as Error).message }) })
    } finally {
      setBusy(false)
    }
  }

  async function resetDir() {
    if (!isTauriRuntime()) {
      setMsg({ kind: 'err', text: t('dataDir.desktopOnlyShort') })
      return
    }
    setBusy(true)
    setMsg(null)
    try {
      await applyDataDir(null)
      setMsg({ kind: 'ok', text: t('dataDir.resetDone') })
    } catch (e) {
      setMsg({ kind: 'err', text: t('dataDir.resetFail', { message: (e as Error).message }) })
    } finally {
      setBusy(false)
    }
  }

  async function openFolder() {
    if (!isTauriRuntime()) {
      setMsg({ kind: 'err', text: t('dataDir.desktopOnlyShort') })
      return
    }
    try {
      await invoke('reveal_path', { path: current ?? null })
    } catch (e) {
      setMsg({ kind: 'err', text: t('dataDir.openFail', { message: (e as Error).message }) })
    }
  }

  /** 扫描常见位置,找回误丢失的本地数据库目录。 */
  async function scan() {
    if (!isTauriRuntime()) {
      setMsg({ kind: 'err', text: t('dataDir.desktopOnlyShort') })
      return
    }
    setScanning(true)
    setMsg(null)
    setScanResults([])
    try {
      const raw = (await invoke('scan_data_locations')) as string
      const list = JSON.parse(raw) as string[]
      // 过滤掉当前默认位置(todobar_data 内)
      const filtered = list.filter((p) => !p.endsWith('todobar_data'))
      if (filtered.length === 0) {
        setMsg({ kind: 'err', text: t('dataDir.notFound') })
      } else {
        setScanResults(filtered)
        setMsg({ kind: 'ok', text: t('dataDir.found', { count: filtered.length }) })
      }
    } catch (e) {
      setMsg({ kind: 'err', text: t('dataDir.scanFail', { message: (e as Error).message }) })
    } finally {
      setScanning(false)
    }
  }

  async function adopt(dir: string) {
    setBusy(true)
    setMsg(null)
    try {
      await applyDataDir(dir)
      setScanResults([])
      setMsg({ kind: 'ok', text: t('dataDir.adopted') })
    } catch (e) {
      setMsg({ kind: 'err', text: t('dataDir.resetFail', { message: (e as Error).message }) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="settings-group">
      <div className="settings-group-title">{t('settings.group.dataDir')}</div>
      <div className="sync-status" style={{ fontSize: 12, marginBottom: 8 }}>
        {t('dataDir.hint')}
      </div>
      <div className="labeled-input" style={{ marginBottom: 10 }}>
        <span>
          <strong>{t('dataDir.current')}</strong>
        </span>
        <div style={{ fontSize: 12, opacity: 0.85, wordBreak: 'break-all' }}>
          {current || t('dataDir.default')}
        </div>
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button type="button" className="sync-now-button" onClick={() => void pickDir()} disabled={busy}>
          {busy ? t('dataDir.busy') : t('dataDir.change')}
        </button>
        <button type="button" className="account-link" onClick={() => void openFolder()}>
          {t('dataDir.openFolder')}
        </button>
        <button type="button" className="account-link" onClick={() => void scan()} disabled={scanning}>
          {scanning ? t('dataDir.scanning') : t('dataDir.scan')}
        </button>
        {current ? (
          <button type="button" className="account-link" onClick={() => void resetDir()}>
            {t('dataDir.reset')}
          </button>
        ) : null}
      </div>
      {scanResults.length > 0 ? (
        <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ fontSize: 12, opacity: 0.7 }}>{t('dataDir.pickHint')}</div>
          {scanResults.map((dir) => (
            <button
              key={dir}
              type="button"
              className="account-link"
              style={{ textAlign: 'left', wordBreak: 'break-all' }}
              onClick={() => void adopt(dir)}
              disabled={busy}
            >
              {dir}
            </button>
          ))}
        </div>
      ) : null}
      {msg ? (
        <div
          className="sync-status"
          style={{
            fontSize: 12,
            color: msg.kind === 'ok' ? '#16a34a' : '#dc2626',
            marginTop: 8,
          }}
        >
          {msg.text}
        </div>
      ) : null}
    </div>
  )
}

/** 设置页全部快捷键的统一冲突校验（与桌面文件整理设置弹窗共用同一套规则）。
 *  空值合法（不注册快捷键）；静态禁用 → 工具内全部全局快捷键查重 → 主键检查。 */
function sidebarShortcutConflict(
  draft: string,
  settings: SidebarSettings,
  exclude: ShortcutOwner,
): string | null {
  let shot = EMPTY_SCREENSHOT_SHORTCUTS
  try {
    shot = getScreenshotSettings()
  } catch {
    /* 读取失败忽略 */
  }
  return checkGlobalShortcutConflict(draft, collectShortcutOwners(settings, shot), exclude)
}

/** 快捷键注册失败统一提示（与桌面文件整理设置弹窗一致）。 */
function shortcutRegisterError(raw: string | undefined): string {
  const msg = String(raw ?? '').replace(/^Error:\s*/, '')
  return `该快捷键不可用（可能已被系统或其他程序占用），请更换：${msg}`
}

/** 保存窗口快捷键:先让 Rust 重新注册全局快捷键,成功后再持久化到设置。 */
async function commitToggleWindowShortcut(
  v: string,
  onChange: (patch: Partial<SidebarSettings>) => void,
  onToast?: (kind: 'ok' | 'err', text: string) => void,
) {
  try {
    await invoke('set_toggle_window_shortcut', { shortcut: v })
    onChange({ toggleWindowShortcut: v })
    onToast?.('ok', v ? t('toast.shortcut.updatedWindow') : '打开 / 关闭窗口快捷键已清空')
  } catch (e) {
    onToast?.('err', shortcutRegisterError(e instanceof Error ? e.message : String(e)))
  }
}

/**
 * 保存便利签快捷键:**先注册成功、再写进设置**。
 * 顺序不能反 —— 否则会出现「面板显示已启用、快捷键实际没注册」的不同步,
 * 这类不一致在项目里被用户复报过多次,统一以「注册结果」为准。
 */
async function commitNoteShortcut(
  v: string,
  onChange: (patch: Partial<SidebarSettings>) => void,
  onToast?: (kind: 'ok' | 'err', text: string) => void,
) {
  const r = await applyNoteShortcut(v)
  if (!r.ok) {
    onToast?.('err', shortcutRegisterError(r.error || t('toast.shortcut.noteFail')))
    return
  }
  onChange({ noteShortcut: v })
  onToast?.('ok', v ? t('toast.shortcut.noteUpdated') : '新建便利签快捷键已清空')
}

/**
 * 保存剪贴板快捷键:**先注册成功、再写进设置**(与便利签同顺序,避免面板与快捷键不同步)。
 */
async function commitClipboardShortcut(
  v: string,
  onChange: (patch: Partial<SidebarSettings>) => void,
  onToast?: (kind: 'ok' | 'err', text: string) => void,
) {
  const r = await applyClipboardShortcut(v)
  if (!r.ok) {
    onToast?.('err', shortcutRegisterError(r.error || t('toast.shortcut.clipboardFail')))
    return
  }
  onChange({ clipboardShortcut: v })
  onToast?.('ok', v ? t('toast.shortcut.clipboardUpdated') : '打开剪贴板快捷键已清空')
}

/**
 * 保存归档快捷键:**先注册成功、再写进设置**(与便利签/剪贴板同顺序)。
 */
async function commitArchiveShortcut(
  v: string,
  onChange: (patch: Partial<SidebarSettings>) => void,
  onToast?: (kind: 'ok' | 'err', text: string) => void,
) {
  const r = await applyArchiveShortcut(v)
  if (!r.ok) {
    onToast?.('err', shortcutRegisterError(r.error || t('toast.shortcut.archiveFail')))
    return
  }
  onChange({ archiveShortcut: v })
  onToast?.('ok', v ? t('toast.shortcut.archiveUpdated') : '打开归档快捷键已清空')
}

/** 保存全局速记快捷键：**先注册成功、再写进设置**（与其余快捷键同顺序）。 */
async function commitQuickNoteShortcut(
  v: string,
  onChange: (patch: Partial<SidebarSettings>) => void,
  onToast?: (kind: 'ok' | 'err', text: string) => void,
) {
  const r = await applyQuickNoteShortcut(v)
  if (!r.ok) {
    onToast?.('err', shortcutRegisterError(r.error || t('toast.shortcut.quickNoteFail')))
    return
  }
  onChange({ quickNoteShortcut: v })
  onToast?.('ok', v ? t('toast.shortcut.quickNoteUpdated') : '新建随手记快捷键已清空')
}

/** 同步间隔选项的显示文案(值 → 词条 key;label 存库的是纯数值)。 */
const SYNC_INTERVAL_LABEL: Record<number, LocaleKey> = {
  1800: 'sync.interval.1800',
  3600: 'sync.interval.3600',
  7200: 'sync.interval.7200',
}

function SidebarSettingsPanel({
  settings,
  onChange,
  syncConfig,
  syncState,
  onSyncChange,
  onSwitchProfile,
  onSyncNow,
  onOpenRestore,
  onLocked,
  onToast,
  store,
  appVersion,
  updateState,
  setUpdateState,
  topbarFocus,
  onTopbarFocusConsumed,
  dockFallback,
  onOpenFileDesk,
}: {
  appVersion: string
  updateState: UpdateState
  setUpdateState: Dispatch<SetStateAction<UpdateState>>
  /** 「⋯ 更多 → 管理顶栏入口…」的一次性打开 token,消费后由回调清零。 */
  topbarFocus: number
  onTopbarFocusConsumed: () => void
  /** 指定的目标屏幕当前不可用,设置页据此提示「已回退主屏」。 */
  dockFallback: boolean
  settings: SidebarSettings
  onChange: (patch: Partial<SidebarSettings>) => void
  syncConfig: import('./types').SyncConfig
  syncState: import('./types').SyncState
  onSyncChange: (patch: Partial<import('./types').SyncConfig>) => void
  /** 登录成功后切换到该账号的独立本地库(账号数据隔离)。 */
  onSwitchProfile: (profileId: string) => Promise<number>
  onSyncNow: () => void
  onOpenRestore: () => void
  /** 打开「桌面文件整理」页面。 */
  onOpenFileDesk?: () => void
  /** 点击受限同步入口时的回调(功能名),由父组件弹 toast 提示开通会员。 */
  onLocked?: (feature: string) => void
  /** 保存结果提示(快捷键校验失败 / 注册失败等)。 */
  onToast?: (kind: 'ok' | 'err', text: string) => void
  store: ReturnType<typeof useTaskStore>
}) {
  const { t } = useI18n()
  const statusLabel =
    syncState.status === 'idle'
      ? syncState.pending > 0
        ? t('sync.status.pending', { count: syncState.pending })
        : t('sync.status.synced')
      : syncState.status === 'syncing'
        ? t('sync.status.syncing')
        : syncState.status === 'error'
          ? t('sync.status.error', { message: syncState.lastError ?? '' })
          : syncState.status
  const [supportOpen, setSupportOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  // 在线客服入口红点:仅设置页挂载期间 2 分钟查一次,打开弹窗即清零。
  const [chatUnreadCount, setChatUnreadCount] = useState(0)
  useEffect(() => {
    let alive = true
    const tick = () => {
      void chatUnread()
        .then((r) => {
          if (alive) setChatUnreadCount(r.unread)
        })
        .catch(() => {})
    }
    tick()
    const timer = window.setInterval(tick, 2 * 60_000)
    return () => {
      alive = false
      window.clearInterval(timer)
    }
  }, [])

  // ★客服回复提醒联动(2026-12-11):收到主窗「查看」请求 → 打开客服弹窗(默认 chat tab);
  //  客服弹窗开关态变化 → 回传主窗,用于抑制「客服弹窗已打开时的重复 toast」。
  useEffect(() => {
    const onOpen = () => {
      pendingSupportOpen = false
      setSupportOpen(true)
    }
    window.addEventListener(OPEN_SUPPORT_EVENT, onOpen)
    // 挂载兜底:设置页由「查看」按钮打开时,事件在监听注册前就派发完了,
    // 靠模块级标志在这里补开客服弹窗(默认 chat tab)。
    if (pendingSupportOpen) {
      pendingSupportOpen = false
      setSupportOpen(true)
    }
    return () => window.removeEventListener(OPEN_SUPPORT_EVENT, onOpen)
  }, [])
  useEffect(() => {
    window.dispatchEvent(new CustomEvent(SUPPORT_STATE_EVENT, { detail: supportOpen }))
  }, [supportOpen])
  // 版本记录:列表弹窗 + 详情弹窗(点击卡片后挂载第二层)。
  const [changelogOpen, setChangelogOpen] = useState(false)
  const [changelogItem, setChangelogItem] = useState<ReleaseRecord | null>(null)
  // 会员闸门:受限用户不能上传云端 / 从云端恢复,同步区整体置灰。
  const { fullAccess, showVip } = useAccount()
  const syncLocked = !fullAccess
  /** 自动同步开关的「生效值」:未登录 / 试用结束且未激活会员时一律显示为关,
   *  即使之前(试用期内)是打开的。底层 syncConfig.autoSync 保留用户偏好、不写死
   *  false —— 成为会员后开关与定时同步按原偏好自动恢复,不用用户重新打开。 */
  const autoSyncOn = effectiveAutoSync(syncConfig.autoSync, fullAccess)

  return (
    // 嵌套在外层 .settings-scroll 内:底部 76px 预留由外层承担,内层清零。
    <div className="settings-scroll settings-scroll-nested">
      <AccountSetting onSyncChange={onSyncChange} onSwitchProfile={onSwitchProfile} />
      {/* 通用区块(语言/地区切换):独立 i18n 体系,不进 SidebarSettings,插在账号与版本之间 */}
      <GeneralSetting />
      <VersionSetting appVersion={appVersion} update={updateState} setUpdate={setUpdateState} />
      <TopbarToolsSetting
        pref={settings.topbarTools}
        panelWidth={settings.panelWidth}
        onChange={onChange}
        focusToken={topbarFocus}
        onFocusConsumed={onTopbarFocusConsumed}
      />
      <DockPositionSetting
        dockSide={settings.dockSide}
        targetMonitor={settings.targetMonitor}
        fallback={dockFallback}
        onChange={onChange}
      />
      <div className="settings-group settings-appearance">
        <div className="settings-group-title">{t('settings.group.appearance')}</div>
        <div className="segmented-control" aria-label={t('settings.group.appearance')}>
          <button
            type="button"
            className={settings.theme === 'light' ? 'is-selected' : ''}
            onClick={() => onChange({ theme: 'light' })}
          >
            {t('settings.appearance.light')}
          </button>
          <button
            type="button"
            className={settings.theme === 'dark' ? 'is-selected' : ''}
            onClick={() => onChange({ theme: 'dark' })}
          >
            {t('settings.appearance.dark')}
          </button>
        </div>
      </div>

      <div className="settings-group">
        <div className="settings-group-title">{t('settings.group.background')}</div>
        <div className="bg-grid">
          {BACKGROUND_OPTIONS.map((b) => (
            <button
              type="button"
              key={b.key}
              className={`bg-swatch bg-${b.key} ${settings.background === b.key ? 'is-selected' : ''}`}
              onClick={() => onChange({ background: b.key })}
              aria-label={backgroundLabel(b.key)}
              title={backgroundLabel(b.key)}
            >
              <span>{backgroundLabel(b.key)}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="settings-group">
        <div className="settings-group-title">{t('settings.group.desktop')}</div>
        <ToggleSetting
          label={t('settings.launchAtLogin')}
          checked={settings.launchAtLogin}
          onChange={(launchAtLogin) => onChange({ launchAtLogin })}
        />
      </div>

      <div className="settings-group">
        <div className="settings-group-title">{t('settings.group.window')}</div>
        <SliderSetting
          label={t('settings.panelWidth')}
          value={settings.panelWidth}
          min={300}
          max={500}
          step={4}
          suffix="px"
          onChange={(panelWidth) => onChange({ panelWidth })}
        />
        <SliderSetting
          label={t('settings.tabWidth')}
          value={settings.tabWidth}
          min={34}
          max={62}
          step={2}
          suffix="px"
          onChange={(tabWidth) => onChange({ tabWidth })}
        />
      </div>

      <div className="settings-group">
        <div className="settings-group-title">{t('settings.group.handle')}</div>
        <ToggleSetting
          label={t('settings.hoverAutoExpand')}
          checked={settings.hoverAutoExpand}
          onChange={(hoverAutoExpand) => onChange({ hoverAutoExpand })}
        />
        <p className="settings-toggle-hint">{t('settings.hoverAutoExpandHint')}</p>
        <SliderSetting
          label={t('settings.handleHeight')}
          value={settings.handleHeight}
          min={72}
          max={132}
          step={2}
          suffix="px"
          onChange={(handleHeight) => onChange({ handleHeight })}
        />
        <SliderSetting
          label={t('settings.handleY')}
          value={settings.handleY}
          min={0}
          max={100}
          step={1}
          suffix="%"
          onChange={(handleY) => onChange({ handleY })}
        />
      </div>

      <div className="settings-group">
        <div className="settings-group-title">{t('settings.group.fileDesk')}</div>
        <ToggleSetting
          label={t('settings.showFileDeskHandle')}
          checked={settings.showFileDeskHandle}
          onChange={(showFileDeskHandle) => onChange({ showFileDeskHandle })}
        />
        <p className="settings-toggle-hint">{t('settings.showFileDeskHandleHint')}</p>
        {onOpenFileDesk && (
          <button className="fd-main-entry" type="button" onClick={onOpenFileDesk}>
            {t('settings.openFileDesk')} ↗
          </button>
        )}
      </div>

      <div className="settings-group">
        <div className="settings-group-title">{t('settings.group.task')}</div>
        <ToggleSetting
          label={t('settings.showCompleted')}
          checked={settings.showCompleted}
          onChange={(showCompleted) => onChange({ showCompleted })}
        />
        <p className="settings-toggle-hint">{t('settings.showCompletedHint')}</p>
        <SliderSetting
          label={t('settings.rowHeight')}
          value={settings.taskRowHeight}
          min={40}
          max={62}
          step={1}
          suffix="px"
          onChange={(taskRowHeight) => onChange({ taskRowHeight })}
        />
        <SliderSetting
          label={t('settings.rowGap')}
          value={settings.taskGap}
          min={4}
          max={14}
          step={1}
          suffix="px"
          onChange={(taskGap) => onChange({ taskGap })}
        />
        <SliderSetting
          label={t('settings.textSize')}
          value={settings.taskTextSize}
          min={11}
          max={14}
          step={0.5}
          suffix="px"
          onChange={(taskTextSize) => onChange({ taskTextSize })}
        />
        <div className="labeled-select">
          <span>{t('settings.font')}</span>
          <select
            value={settings.taskFont}
            onChange={(e) => onChange({ taskFont: e.target.value })}
            aria-label={t('settings.fontAria')}
          >
            {FONT_OPTIONS.map((f) => (
              <option key={f.key} value={f.key}>
                {fontLabel(f.key)}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="settings-group">
        <div className="settings-group-title">{t('settings.group.sync')}</div>
        <ToggleSetting
          label={t('settings.sync.auto')}
          checked={autoSyncOn}
          onLocked={syncLocked ? () => onLocked?.(t('feature.cloudSync')) : undefined}
          onChange={(autoSync) => onSyncChange({ autoSync })}
        />
        {autoSyncOn ? (
          <OptionSetting
            label={t('settings.sync.interval')}
            value={
              SYNC_INTERVAL_OPTIONS.some((o) => o.value === syncConfig.intervalSec)
                ? syncConfig.intervalSec
                : DEFAULT_SYNC_INTERVAL_SEC
            }
            options={SYNC_INTERVAL_OPTIONS.map((o) => ({
              value: o.value,
              label: t(SYNC_INTERVAL_LABEL[o.value]),
            }))}
            onChange={(intervalSec) => onSyncChange({ intervalSec })}
          />
        ) : null}
        <div className="sync-buttons">
          <button
            type="button"
            className="sync-now-button"
            onClick={() => (syncLocked ? onLocked?.(t('feature.cloudSync')) : onSyncNow())}
            disabled={syncState.status === 'syncing' || !syncConfig.enabled}
          >
            {syncState.status === 'syncing' ? t('sync.syncing') : t('sync.now')}
          </button>
          <button
            type="button"
            className="sync-now-button sync-restore-button"
            onClick={() => (syncLocked ? onLocked?.(t('feature.restoreCloud')) : onOpenRestore())}
            disabled={!syncConfig.enabled}
            aria-label={t('sync.restore')}
          >
            {t('sync.restore')}
          </button>
        </div>
        {syncLocked ? (
          <div className="sheet-hint">{t('sync.memberHint')}</div>
        ) : null}
        <div className="sync-status" aria-live="polite">
          {statusLabel}
          {syncState.status === 'error'
            ? ''
            : syncState.lastPushAt
              ? ` · ${t('sync.lastPush', {
                  time: new Date(syncState.lastPushAt).toLocaleTimeString(getLocale(), {
                    hour: '2-digit',
                    minute: '2-digit',
                  }),
                })}`
              : ''}
        </div>
      </div>

      <DataDirSetting store={store} />

      <div className="settings-group">
        <div className="settings-group-title">{t('settings.group.look')}</div>
        <SliderSetting
          label={t('settings.motion')}
          value={settings.motionMs}
          min={140}
          max={360}
          step={10}
          suffix="ms"
          onChange={(motionMs) => onChange({ motionMs })}
        />
        <SliderSetting
          label={t('settings.radius')}
          value={settings.panelRadius}
          min={12}
          max={28}
          step={1}
          suffix="px"
          onChange={(panelRadius) => onChange({ panelRadius })}
        />
        <SliderSetting
          label={t('settings.opacity')}
          value={settings.surfaceAlpha}
          min={86}
          max={100}
          step={1}
          suffix="%"
          onChange={(surfaceAlpha) => onChange({ surfaceAlpha })}
        />
      </div>

      {/* 三个全局快捷键与紧随其后的「截图 / 贴图」快捷键归在同一区块(0.4.62 用户反馈)。 */}
      <div className="settings-group">
        <div className="settings-group-title">{t('settings.group.shortcuts')}</div>
        <ShortcutField
          label={t('shortcut.openWindow')}
          value={settings.toggleWindowShortcut}
          allowEmpty
          conflictFor={(draft) => sidebarShortcutConflict(draft, settings, 'openWindow')}
          onCommit={(v) => void commitToggleWindowShortcut(v, onChange, onToast)}
        />
        <ShortcutField
          label={t('shortcut.newNote')}
          value={settings.noteShortcut}
          allowEmpty
          conflictFor={(draft) => sidebarShortcutConflict(draft, settings, 'note')}
          onCommit={(v) => void commitNoteShortcut(v, onChange, onToast)}
          locked={!fullAccess}
          onLocked={() => onLocked?.(t('feature.note'))}
          vip={showVip}
        />
        <ShortcutField
          label={t('shortcut.openClipboard')}
          value={settings.clipboardShortcut}
          allowEmpty
          conflictFor={(draft) => sidebarShortcutConflict(draft, settings, 'clipboard')}
          onCommit={(v) => void commitClipboardShortcut(v, onChange, onToast)}
          locked={!fullAccess}
          onLocked={() => onLocked?.(t('feature.clipboard'))}
          vip={showVip}
        />
        {/* ★2026-11-18 归档：归档页全局快捷键（非会员功能,无闸门）。 */}
        <ShortcutField
          label={t('shortcut.openArchive')}
          value={settings.archiveShortcut}
          allowEmpty
          conflictFor={(draft) => sidebarShortcutConflict(draft, settings, 'archive')}
          onCommit={(v) => void commitArchiveShortcut(v, onChange, onToast)}
        />
        {/* ★2026-11-22 全局速记（随手记）：会员专属，默认 Ctrl+Shift+Y。 */}
        <ShortcutField
          label={t('shortcut.quickNote')}
          value={settings.quickNoteShortcut}
          allowEmpty
          conflictFor={(draft) => sidebarShortcutConflict(draft, settings, 'quickNote')}
          onCommit={(v) => void commitQuickNoteShortcut(v, onChange, onToast)}
          locked={!fullAccess}
          onLocked={() => onLocked?.(t('feature.quickNote'))}
          vip={showVip}
        />
        <p className="settings-hint">
          {caps().screenshot ? t('shortcut.hintGlobal') : t('shortcut.hint')}
        </p>
      </div>

      {/* 悬浮入口:固定在设置页底部,滚动时始终可见,两个按钮同一行 */}
      <div className="fab-row">
        <button
          type="button"
          className="fab-support fab-secondary"
          onClick={() => setChangelogOpen(true)}
          aria-label={t('changelog.title')}
        >
          <History size={14} />
          {t('changelog.title')}
        </button>
        <button
          type="button"
          className="fab-support"
          onClick={() => setSupportOpen(true)}
          aria-label={t('support.title')}
        >
          <MessageCircle size={14} />
          {t('support.title')}
          {chatUnreadCount > 0 ? (
            <span className="chat-entry-dot" aria-label={t('chat.unreadAria')} />
          ) : null}
        </button>
      </div>

      {/* 条件渲染:关即卸载,避免复用实例残留 is-closing 遮罩卡死整页 */}
      {changelogOpen ? (
        <ChangelogSheet
          onClose={() => setChangelogOpen(false)}
          onOpenDetail={(r) => setChangelogItem(r)}
        />
      ) : null}
      {changelogItem ? (
        <ChangelogDetailSheet item={changelogItem} onClose={() => setChangelogItem(null)} />
      ) : null}
      {supportOpen ? (
        <SupportSheet
          onClose={() => setSupportOpen(false)}
          onOpenHistory={() => {
            setSupportOpen(false)
            setHistoryOpen(true)
          }}
          onChatRead={() => setChatUnreadCount(0)}
        />
      ) : null}
      {historyOpen ? <SupportHistorySheet onClose={() => setHistoryOpen(false)} /> : null}
    </div>
  )
}

function OptionSetting({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: number
  options: { value: number; label: string }[]
  onChange: (value: number) => void
}) {
  return (
    <div className="option-setting">
      <strong>{label}</strong>
      <div className="option-setting-list" role="radiogroup" aria-label={label}>
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={o.value === value}
            className={o.value === value ? 'is-active' : ''}
            onClick={() => onChange(o.value)}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  )
}

function ToggleSetting({
  label,
  checked,
  onChange,
  onLocked,
}: {
  label: string
  checked: boolean
  onChange: (checked: boolean) => void
  /** 受限(未激活)时的点击回调:阻止勾选并弹提示。入口不置灰,保持可点。 */
  onLocked?: () => void
}) {
  return (
    <label
      className="toggle-setting"
      onClick={(e) => {
        if (!onLocked) return
        // 阻止 label 的默认「激活关联控件」行为,开关不会被真的拨动。
        e.preventDefault()
        onLocked()
      }}
    >
      <span>
        <strong>{label}</strong>
      </span>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <em aria-hidden="true" />
    </label>
  )
}

function SliderSetting({
  label,
  value,
  min,
  max,
  step,
  suffix,
  onChange,
}: {
  label: string
  value: number
  min: number
  max: number
  step: number
  suffix: string
  onChange: (value: number) => void
}) {
  return (
    <label className="slider-setting">
      <span>
        <strong>{label}</strong>
        <em>
          {value}
          {suffix}
        </em>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </label>
  )
}

function atHourOffset(dayOffset: number, hour: number): string {
  const d = new Date()
  d.setDate(d.getDate() + dayOffset)
  d.setHours(hour, 0, 0, 0)
  return d.toISOString()
}

function endOfDayOffset(dayOffset: number): string {
  const d = new Date()
  d.setDate(d.getDate() + dayOffset)
  d.setHours(23, 59, 0, 0)
  return d.toISOString()
}

function startOfDayOffset(dayOffset: number): string {
  const d = new Date()
  d.setDate(d.getDate() + dayOffset)
  d.setHours(0, 1, 0, 0)
  return d.toISOString()
}

function formatDueShort(iso: string): string {
  const d = new Date(iso)
  const pad = (n: number) => String(n).padStart(2, '0')
  const base = `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  if (d.getHours() === 23 && d.getMinutes() === 59) return base
  return `${base} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

type RowDragState = {
  id: string
  sib: string
  y: number
  overId: string | null
  overBefore: boolean
}

type TreeCtx = {
  childMap: Map<string, Task[]>
  onToggleDone: (id: string) => void
  /** 「整组」子任务在某个发生日下的独立勾选(写子任务 completedDates,不影响其他日期)。 */
  onToggleSeriesSub: (subtaskId: string, dateKey: string) => void
  onRename: (task: Task, title: string) => void
  onAddChild: (parentId: string, title: string) => void
  onOpenSettings: (task: Task, occurrenceKey?: string | null) => void
  onOpenSeries: (templateId: string, dateKey?: string) => void
  onRowPointerDown: (event: ReactPointerEvent<HTMLDivElement>, id: string, sib: string) => void
  suppressClick: () => boolean
  rowDrag: RowDragState | null
}

/**
 * 树节点:主任务/子任务/下级共三层。
 * - 点击事项框原地编辑,Enter 或失焦保存,Esc 取消
 * - 右侧常驻 "+"(三层除外)与设置图标
 * - 有下级时显示展开/收起箭头,默认收起(进入页面时子任务不自动展开)
 * - 任意层级都可勾选完成(置灰 + 划线)
 */
function TaskNode({
  task,
  level,
  ctx,
  sibKey,
  occurrenceKey,
}: {
  task: Task
  level: 1 | 2 | 3
  ctx: TreeCtx
  sibKey: string
  /** 所在重复事项实例的发生日(YYYY-MM-DD);非重复实例的子树为 null。 */
  occurrenceKey?: string | null
}) {
  const children = useMemo(() => {
    // 重复事项实例:合并「仅本次」子任务(parentId=实例id)与「整组」子任务(parentId=模板id),
    // 后者会在每个发生日下都显示;已被「仅本次隐藏」(deletedDates 含该发生日)的整组子任务除外。
    const own = ctx.childMap.get(task.id) ?? []
    const dateKey = task.dueDate ?? ''
    const series = task.seriesId
      ? (ctx.childMap.get(task.seriesId) ?? []).filter(
          (c) => !(c.deletedDates ?? []).includes(dateKey),
        )
      : []
    return sortTasks([...own, ...series])
  }, [ctx.childMap, task.id, task.seriesId, task.dueDate])
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(task.title)
  // 进入日/周/月待办页面时,子任务默认收起;用户点箭头或新增下级后再展开。
  const [expanded, setExpanded] = useState(false)
  const [addingChild, setAddingChild] = useState(false)
  const [childDraft, setChildDraft] = useState('')

  // 「整组」子任务(以及它的下级)挂在重复模板下,会在每个发生日重复显示:
  // 它们的完成状态按发生日独立存储在 completedDates,而不是共享的 done 字段。
  // 虚拟实例本身(id 带 @)与「仅本次」子任务(parentId 为实例 id)不适用。
  const occDate = occurrenceKey ?? null
  const isDateUnique =
    task.id.includes('@') || (task.parentId != null && task.parentId.includes('@'))
  const perDate = Boolean(occDate) && !isDateUnique
  const effDone = perDate ? (task.completedDates ?? []).includes(occDate!) : task.done

  const isDragging = ctx.rowDrag?.id === task.id
  const isDropAbove = ctx.rowDrag?.overId === task.id && ctx.rowDrag.overBefore
  const isDropBelow = ctx.rowDrag?.overId === task.id && !ctx.rowDrag.overBefore

  const beginEdit = () => {
    setDraft(task.title)
    setEditing(true)
  }
  const commitEdit = () => {
    const next = draft.trim()
    if (next && next !== task.title) ctx.onRename(task, next)
    setEditing(false)
  }
  const commitChild = () => {
    const next = childDraft.trim()
    if (next) {
      ctx.onAddChild(task.id, next)
      setChildDraft('')
      setExpanded(true)
    }
    setAddingChild(false)
  }

  return (
    <div
      className={`tree-node lv-${level} ${effDone ? 'is-done' : ''} ${
        task.isPinned ? 'is-pinned' : ''
      }`}
    >
      <div
        className={`tree-row ${editing ? 'is-editing' : ''} ${isDragging ? 'is-dragging' : ''} ${
          isDropAbove ? 'is-drop-above' : ''
        } ${isDropBelow ? 'is-drop-below' : ''} ${
          // 有标签/提醒时间等 meta 行时,圆圈需改为与标题首行对齐(见 CSS has-meta 规则)
          !editing && (task.seriesId || task.remindAt || task.isPinned) ? 'has-meta' : ''
        }`}
        data-node-id={task.id}
        data-sib={sibKey}
        onPointerDown={(e) => ctx.onRowPointerDown(e, task.id, sibKey)}
      >
        <span className="tree-toggle">
          {children.length > 0 ? (
            <button
              type="button"
              aria-label={expanded ? t('task.collapseChildren') : t('task.expandChildren')}
              aria-expanded={expanded}
              onClick={(e) => {
                e.stopPropagation()
                setExpanded((v) => !v)
              }}
            >
              {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            </button>
          ) : null}
        </span>
        <button
          type="button"
          className="check-button"
          aria-label={effDone ? t('task.markUndone', { title: task.title }) : t('task.markDone', { title: task.title })}
          onClick={(e) => {
            e.stopPropagation()
            if (perDate) ctx.onToggleSeriesSub(task.id, occDate!)
            else ctx.onToggleDone(task.id)
          }}
        >
          {effDone ? <Check size={13} /> : <Circle size={13} />}
        </button>
        <div
          className="tree-body"
          onClick={() => {
            if (editing || ctx.suppressClick()) return
            // 重复事项的虚拟实例也支持原地编辑;提交时由 onRename 弹出范围确认。
            beginEdit()
          }}
        >
          {editing ? (
            <input
              className="tree-edit-input"
              value={draft}
              autoFocus
              onChange={(e) => setDraft(e.target.value)}
              onClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitEdit()
                if (e.key === 'Escape') setEditing(false)
              }}
              onBlur={commitEdit}
            />
          ) : (
            <>
              <strong className={effDone ? 'is-done' : ''}>{task.title}</strong>
              {(task.seriesId || task.remindAt || task.isPinned) && (
                <span className="tree-meta">
                  {/* 重复周期标签与提醒时间同行显示,避免独占一行挤压标题空间 */}
                  {task.seriesId &&
                    (task.seriesRecurrence ? (
                      <span className="recur-tag">{recurrenceLabel(task.seriesRecurrence)}</span>
                    ) : (
                      <i className="recur-tag">↻</i>
                    ))}
                  {task.remindAt ? `⏰ ${formatDueShort(task.remindAt)}` : ''}
                  {task.isPinned && <i className="pinned-tag">{t('task.pinned')}</i>}
                </span>
              )}
            </>
          )}
        </div>
        <span className="tree-actions" onClick={(e) => e.stopPropagation()}>
          {editing ? (
            <button type="button" className="icon-button" aria-label={t('common.save')} onClick={commitEdit}>
              <Check size={13} />
            </button>
          ) : (
            <>
              {level < 3 && (
                <button
                  type="button"
                  className={`icon-button ${addingChild ? 'is-active' : ''}`}
                  aria-label={t('task.addChildAria', { title: task.title })}
                  onClick={() => {
                    setAddingChild((v) => !v)
                    setExpanded(true)
                  }}
                >
                  <Plus size={13} />
                </button>
              )}
              <button
                type="button"
                className="icon-button"
                aria-label={t('task.settingsAria', { title: task.title })}
                onClick={() => {
                  // 重复事项的虚拟实例没有独立记录,设置入口应打开其模板(整组规则)。
                  if (task.seriesId) {
                    ctx.onOpenSeries(task.seriesId, task.dueDate ?? undefined)
                    return
                  }
                  // 子任务带上所在实例的发生日:删除时才能弹「仅本次/所有重复日」范围确认。
                  ctx.onOpenSettings(task, occurrenceKey ?? null)
                }}
              >
                <Settings size={13} />
              </button>
            </>
          )}
        </span>
      </div>

      {children.length > 0 ? (
        <div className={`tree-children-wrap ${expanded ? 'is-open' : ''}`}>
          <div className="tree-children">
            {children.map((child) => (
              <TaskNode
                key={child.id}
                task={child}
                level={level === 1 ? 2 : 3}
                ctx={ctx}
                sibKey={`p:${task.id}`}
                occurrenceKey={task.seriesId ? task.dueDate ?? null : occurrenceKey ?? null}
              />
            ))}
          </div>
        </div>
      ) : null}

      {addingChild && (
        <div className="tree-child-add">
          <input
            autoFocus
            placeholder={t('task.childInputPlaceholder')}
            value={childDraft}
            onChange={(e) => setChildDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitChild()
              if (e.key === 'Escape') {
                setChildDraft('')
                setAddingChild(false)
              }
            }}
            onBlur={commitChild}
          />
        </div>
      )}
    </div>
  )
}

/**
 * 弹层挂载点:挂进 .workspace 以继承主题变量(--* 变量都定义在 .workspace 上,
 * 挂 document.body 会全部失效→背景透明/颜色丢失);fixed 定位不受
 * .workspace 的 position:relative/overflow:hidden 影响,仍按可视区定位与翻转。
 */
function popPortalHost(): HTMLElement {
  return document.querySelector('.workspace') ?? document.body
}

/**
 * ★2026-11-24 周/月待办筛选栏点击唤起的**底部日期选择弹窗**。
 * 三段选择：年（今年与过去两年）/ 月 / 日；可选范围 = [今天-2年, 今天]
 * （需求明确「支持选择过去 2 年的日期」，未来日期禁用）。点选日期即确认关闭，
 * 由父级 pickJumpDate 切锚点并入队滚动定位。条件挂载：每次打开重置到今天年月。
 */
function RangeDateSheet({
  onPick,
  onClose,
}: {
  onPick: (dayKey: string) => void
  onClose: () => void
}) {
  const now = new Date()
  const minDate = new Date(now.getFullYear() - 2, now.getMonth(), now.getDate())
  const years = [now.getFullYear() - 2, now.getFullYear() - 1, now.getFullYear()]
  const [view, setView] = useState({ y: now.getFullYear(), m: now.getMonth() })
  const minKey = dayKeyOf(minDate)
  const maxKey = dayKeyOf(now)
  // 月导航边界：最早 = 今天-2年的当月，最晚 = 本月
  const canPrev =
    view.y > minDate.getFullYear() ||
    (view.y === minDate.getFullYear() && view.m > minDate.getMonth())
  const canNext =
    view.y < now.getFullYear() ||
    (view.y === now.getFullYear() && view.m < now.getMonth())
  const shiftMonth = (delta: number) => {
    setView((v) => {
      const d = new Date(v.y, v.m + delta, 1)
      return { y: d.getFullYear(), m: d.getMonth() }
    })
  }
  // 42 格月历（周日起始），前后用相邻月份补齐——与表头 WEEKDAY_SHORT_KEYS 一致
  const firstDow = new Date(view.y, view.m, 1).getDay() // 周日=0
  const cells: Date[] = []
  for (let i = 0; i < 42; i += 1) cells.push(new Date(view.y, view.m, 1 - firstDow + i))

  // Esc 关闭（与 SheetDatePicker 行为一致）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  // ★2026-11-24 三版：添加事项弹窗同款骨架 + 提醒日期弹层同款的**月历网格**——
  // 顶部年份胶囊快选（今年与过去两年）+ ‹ › 月导航 + 7 列日历；
  // 范围仍锁定 [今天-2年, 今天]，界外日期禁用。功能与定位逻辑不变。
  return (
    <div className="sheet-backdrop" onClick={onClose} role="dialog" aria-label={t('date.pickTitle')}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-grip" />
        <div className="range-sheet-head">
          <strong className="sheet-title">{t('date.pickTitle')}</strong>
          <button type="button" className="range-sheet-close" aria-label={t('common.close')} onClick={onClose}>
            ✕
          </button>
        </div>
        <div className="rdp-years">
          {years.map((yy) => (
            <button
              key={yy}
              type="button"
              className={`rs-chip ${yy === view.y ? 'is-active' : ''}`}
              onClick={() =>
                setView((v) => ({
                  y: yy,
                  m:
                    yy === now.getFullYear()
                      ? Math.min(v.m, now.getMonth())
                      : yy === minDate.getFullYear()
                        ? Math.max(v.m, minDate.getMonth())
                        : v.m,
                }))
              }
            >
              {yy}
            </button>
          ))}
        </div>
        <div className="rdp-nav">
          <button
            type="button"
            className="range-nav-button"
            disabled={!canPrev}
            aria-label={t('month.prevAria')}
            onClick={() => shiftMonth(-1)}
          >
            ‹
          </button>
          <span className="rdp-nav-title">
            {t('date.monthYear', { year: view.y, month: view.m + 1 })}
          </span>
          <button
            type="button"
            className="range-nav-button"
            disabled={!canNext}
            aria-label={t('month.nextAria')}
            onClick={() => shiftMonth(1)}
          >
            ›
          </button>
        </div>
        <div className="rdp-grid">
          {WEEKDAY_SHORT_KEYS.map((w) => (
            <span key={w} className="rdp-wd">
              {t(w)}
            </span>
          ))}
          {cells.map((d) => {
            const k = dayKeyOf(d)
            const disabled = k < minKey || k > maxKey
            return (
              <button
                key={k}
                type="button"
                disabled={disabled}
                className={[
                  'rdp-day',
                  d.getMonth() === view.m ? '' : 'is-out',
                  k === maxKey ? 'is-today' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                onClick={() => onPick(k)}
              >
                {d.getDate()}
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
}

/**
 * 自绘「日期 + 时间」弹层(提醒用):与 SheetDatePicker 同源的 fixed + Portal 布局,
 * 在月历下方附加 时/分 两个可滚动选择列,替代原生 <input type="datetime-local"> 的 showPicker
 * (后者在 WebView2 贴右缘时会被截断)。
 */
function SheetDateTimePicker({
  value,
  onChange,
  ariaLabel,
  onLocked,
}: {
  /** ISO 时间戳或 ''。 */
  value: string
  onChange: (iso: string | null) => void
  ariaLabel: string
  /** 受限(未激活)时点击的回调:不展开面板,由父组件弹「会员功能」提示。 */
  onLocked?: () => void
}) {
  const [open, setOpen] = useState(false)
  const [view, setView] = useState(() => {
    const base = value ? new Date(value) : new Date()
    return { y: base.getFullYear(), m: base.getMonth() }
  })
  // 选中日期(本地)与时分;打开时从现有值初始化,无值则默认今天 + 当前时间
  const [sel, setSel] = useState<{ date: Date | null; hour: number; minute: number }>(() => {
    const d = value ? new Date(value) : new Date()
    return { date: value ? d : null, hour: d.getHours(), minute: d.getMinutes() }
  })
  const [pos, setPos] = useState({ left: 0, top: 0 })
  const btnRef = useRef<HTMLButtonElement>(null)
  const popRef = useRef<HTMLDivElement>(null)

  const keyOf = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

  const emit = (date: Date | null, hour: number, minute: number) => {
    if (!date) {
      onChange(null)
      return
    }
    const d = new Date(date.getFullYear(), date.getMonth(), date.getDate(), hour, minute, 0, 0)
    onChange(d.toISOString())
  }

  const openPop = () => {
    const d = value ? new Date(value) : new Date()
    setView({ y: d.getFullYear(), m: d.getMonth() })
    setSel({ date: value ? d : null, hour: d.getHours(), minute: d.getMinutes() })
    const r = btnRef.current?.getBoundingClientRect()
    if (r) {
      const popW = 248
      const popH = 430
      // 右缘放不下则整体左移;下方放不下则翻转到输入框上方
      const left = Math.max(8, Math.min(r.left, window.innerWidth - popW - 8))
      const top = r.bottom + 6 + popH > window.innerHeight - 8 ? Math.max(8, r.top - popH - 6) : r.bottom + 6
      setPos({ left, top })
    }
    setOpen(true)
  }

  // 点击弹层/输入框以外区域或按 Esc 关闭
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node
      if (!popRef.current?.contains(t) && !btnRef.current?.contains(t)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  // 打开时把已选时/分滚动到可视区中部
  useEffect(() => {
    if (!open) return
    const scs = popRef.current?.querySelectorAll<HTMLDivElement>('.sheet-dpop-time-scroll')
    scs?.forEach((sc) => {
      const sel = sc.querySelector<HTMLElement>('.is-selected')
      if (sel) sc.scrollTop = sel.offsetTop - sc.clientHeight / 2 + sel.clientHeight / 2
    })
  }, [open])

  // 42 格月历(周日起始,与表头 WEEKDAY_SHORT_KEYS 日→六一致),前后用相邻月份补齐
  const firstDow = new Date(view.y, view.m, 1).getDay() // 周日=0
  const cells: Date[] = []
  for (let i = 0; i < 42; i++) {
    cells.push(new Date(view.y, view.m, 1 - firstDow + i))
  }
  const todayKey = keyOf(new Date())
  const selKey = sel.date ? keyOf(sel.date) : ''

  return (
    <>
      <button
        type="button"
        ref={btnRef}
        className="sheet-dpop-input"
        onClick={onLocked ? onLocked : openPop}
        aria-label={ariaLabel}
        data-open={open || undefined}
      >
        <span className={value ? undefined : 'is-placeholder'}>
          {value ? formatDueShort(value) : t('remind.placeholder')}
        </span>
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <circle cx="10" cy="10" r="6.6" fill="none" stroke="currentColor" strokeWidth="1.6" />
          <path
            d="M10 6.6V10l2.4 1.6"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
      {open &&
        createPortal(
          <div
            className="sheet-dpop"
            ref={popRef}
            style={{ left: pos.left, top: pos.top }}
            role="dialog"
            aria-label={t('remind.placeholder')}
          >
            <div className="sheet-dpop-head">
              <button
                type="button"
                onClick={() => setView((v) => (v.m === 0 ? { y: v.y - 1, m: 11 } : { ...v, m: v.m - 1 }))}
                aria-label={t('month.prevAria')}
              >
                ‹
              </button>
              <span className="sheet-dpop-title">
                {t('date.monthYear', { year: view.y, month: view.m + 1 })}
              </span>
              <button
                type="button"
                onClick={() => setView((v) => (v.m === 11 ? { y: v.y + 1, m: 0 } : { ...v, m: v.m + 1 }))}
                aria-label={t('month.nextAria')}
              >
                ›
              </button>
            </div>
            <div className="sheet-dpop-grid">
              {WEEKDAY_SHORT_KEYS.map((w) => (
                <span key={w} className="sheet-dpop-wd">
                  {t(w)}
                </span>
              ))}
              {cells.map((d) => {
                const k = keyOf(d)
                const inMonth = d.getMonth() === view.m
                const selected = k === selKey
                return (
                  <button
                    key={k}
                    type="button"
                    className={[
                      'sheet-dpop-day',
                      inMonth ? '' : 'is-out',
                      k === todayKey ? 'is-today' : '',
                      selected ? 'is-selected' : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    onClick={() => {
                      const next = new Date(d.getFullYear(), d.getMonth(), d.getDate(), sel.hour, sel.minute, 0, 0)
                      setSel((s) => ({ ...s, date: next }))
                      emit(next, sel.hour, sel.minute)
                    }}
                  >
                    {d.getDate()}
                  </button>
                )
              })}
            </div>
            <div className="sheet-dpop-time">
              <div className="sheet-dpop-time-col">
                <span className="sheet-dpop-time-label">{t('datePick.hour')}</span>
                <div className="sheet-dpop-time-scroll">
                  {Array.from({ length: 24 }, (_, h) => (
                    <button
                      key={h}
                      type="button"
                      className={`sheet-dpop-time-item ${sel.date && sel.hour === h ? 'is-selected' : ''}`}
                      onClick={() => {
                        setSel((s) => ({ ...s, hour: h }))
                        if (sel.date) emit(sel.date, h, sel.minute)
                      }}
                    >
                      {String(h).padStart(2, '0')}
                    </button>
                  ))}
                </div>
              </div>
              <div className="sheet-dpop-time-col">
                <span className="sheet-dpop-time-label">{t('datePick.minute')}</span>
                <div className="sheet-dpop-time-scroll">
                  {Array.from({ length: 60 }, (_, m) => (
                    <button
                      key={m}
                      type="button"
                      className={`sheet-dpop-time-item ${sel.date && sel.minute === m ? 'is-selected' : ''}`}
                      onClick={() => {
                        setSel((s) => ({ ...s, minute: m }))
                        if (sel.date) emit(sel.date, sel.hour, m)
                      }}
                    >
                      {String(m).padStart(2, '0')}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>,
          popPortalHost(),
        )}
    </>
  )
}

/** 底部弹窗:单个任务的设置(删除 / 置顶 / 提醒 / 截止日期) */
function TaskSettingsSheet({
  task,
  occurrenceKey,
  subRecurrence,
  onClose,
  onDeleteSeries,
  onDeleteOccurrence,
  onDeleteSubThis,
  onPinnedChange,
  onSetRemind,
  onSetDueRange,
  onLocked,
}: {
  task: Task
  /** 点击受限提醒入口时的回调(功能名),由父组件弹 toast 提示开通会员。 */
  onLocked?: (feature: string) => void
  /** 重复事项的某个发生日(YYYY-MM-DD);来自具体某次实例时传入,用于「仅删除该日期」。 */
  occurrenceKey?: string | null
  /** 父级是重复模板时非空:表示这是重复事项的子任务,删除时需确认范围。 */
  subRecurrence?: Recurrence | null
  onClose: () => void
  onDeleteSeries: () => void
  onDeleteOccurrence: (dateKey: string) => void
  /** 仅本次隐藏该子任务(写入子任务 deletedDates,不影响其他发生日)。 */
  onDeleteSubThis: () => void
  onPinnedChange: (value: boolean) => void
  onSetRemind: (iso: string | null) => void
  onSetDueRange: (dueIso: string | null, endIso: string | null) => void
}) {
  const { closing, requestClose } = useSheetClose(onClose)
  // 会员闸门:受限用户不能新增/修改提醒(已有提醒仍可清除,历史数据保留)。
  const { fullAccess } = useAccount()
  // 删除确认:重复事项的某次实例点删除时,询问「仅删该日期」还是「删整组」;
  // 重复事项的子任务点删除时,询问「仅本次不显示」还是「删所有重复日」。
  const [confirmScope, setConfirmScope] = useState<'series' | 'subtask' | null>(null)
  const isSeriesInstance = Boolean(task.recurrence) && Boolean(occurrenceKey)
  const isSeriesSubtask = Boolean(subRecurrence) && Boolean(occurrenceKey)
  // 重复事项的某次实例:显示该发生日实际生效的提醒时间
  // (单日例外优先,否则该发生日自己的日期 + 系列默认时刻),不用模板上的陈旧绝对值。
  const seriesRemindAt =
    isSeriesInstance && task.recurrence && occurrenceKey
      ? occurrenceRemindAt(task.recurrence, occurrenceKey)
      : null
  // 重复事项的快捷提醒直接落在发生日当天(写入系列默认时刻),快捷按钮文案随之调整。
  const quickSeriesAt = (hour: number) =>
    `${occurrenceKey}T${String(hour).padStart(2, '0')}:00:00`
  // 提示里展示的当前生效时刻(本地时分);无提醒时待用户选择后再定。
  const seriesRemindTimeText = seriesRemindAt
    ? (() => {
        const d = new Date(seriesRemindAt)
        return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
      })()
    : t('remind.pickedTime')
  const occurrenceLabel = occurrenceKey
    ? `${occurrenceKey.slice(5)} ${t(WEEKDAY_KEYS[parseDayKey(occurrenceKey).getDay()])}`
    : ''
  return (
    <div className={`sheet-backdrop ${closing ? 'is-closing' : ''}`} onClick={requestClose}>
      <div
        className={`sheet ${closing ? 'is-closing' : ''}`}
        role="dialog"
        aria-label={t('taskSettings.aria')}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sheet-grip" aria-hidden="true" />
        <div className="sheet-title">{task.title}</div>
        <div className="sheet-section">{t('taskSettings.remind')}</div>
        {isSeriesInstance ? (
          <div className="sheet-hint" style={{ marginTop: 0 }}>
            {t('taskSettings.seriesRemindHint', { time: seriesRemindTimeText })}
          </div>
        ) : null}
        <SheetDateTimePicker
          ariaLabel={t('remind.timeAria')}
          value={(seriesRemindAt ?? task.remindAt) ?? ''}
          onLocked={fullAccess ? undefined : () => onLocked?.(t('feature.setRemind'))}
          onChange={(v) => onSetRemind(v)}
        />
        <div className="date-picker-quick">
          {isSeriesInstance ? (
            <>
              <button
                type="button"
                onClick={() =>
                  fullAccess ? onSetRemind(quickSeriesAt(20)) : onLocked?.(t('feature.setRemind'))
                }
              >
                {t('remind.seriesQuick20')}
              </button>
              <button
                type="button"
                onClick={() =>
                  fullAccess ? onSetRemind(quickSeriesAt(9)) : onLocked?.(t('feature.setRemind'))
                }
              >
                {t('remind.seriesQuick09')}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() =>
                  fullAccess ? onSetRemind(atHourOffset(0, 20)) : onLocked?.(t('feature.setRemind'))
                }
              >
                {t('remind.tonight')}
              </button>
              <button
                type="button"
                onClick={() =>
                  fullAccess ? onSetRemind(atHourOffset(1, 9)) : onLocked?.(t('feature.setRemind'))
                }
              >
                {t('remind.tomorrowMorning')}
              </button>
            </>
          )}
          <button type="button" className="is-danger" onClick={() => onSetRemind(null)}>
            {t('common.clear')}
          </button>
        </div>
        {fullAccess ? null : <div className="sheet-hint">{t('remind.memberHint')}</div>}
        <div className="sheet-section">{t('taskSettings.dueRange')}</div>
        <div className="sheet-date-row">
          <SheetDatePicker
            ariaLabel={t('due.startAria')}
            value={task.dueDate ? dayKeyOfIso(task.dueDate) ?? '' : ''}
            onChange={(v) => {
              if (!v) {
                onSetDueRange(null, null)
                return
              }
              const startIso = new Date(`${v}T00:01:00`).toISOString()
              // 结束日缺省与开始日同日;已有结束日且不早于新开始日则保留
              const endVal = task.dueEndDate ? dayKeyOfIso(task.dueEndDate) ?? '' : ''
              const effEnd = endVal && endVal >= v ? endVal : v
              onSetDueRange(startIso, new Date(`${effEnd}T23:59:00`).toISOString())
            }}
          />
          <span className="sheet-date-sep" aria-hidden="true">{t('due.to')}</span>
          <SheetDatePicker
            ariaLabel={t('due.endAria')}
            value={
              task.dueEndDate
                ? dayKeyOfIso(task.dueEndDate) ?? ''
                : task.dueDate
                  ? dayKeyOfIso(task.dueDate) ?? ''
                  : ''
            }
            min={task.dueDate ? dayKeyOfIso(task.dueDate) ?? undefined : undefined}
            onChange={(v) => {
              if (!v) {
                onSetDueRange(task.dueDate, null)
                return
              }
              // 尚无开始日时,结束日同时作为开始日(默认同一天)
              const startVal = task.dueDate ? dayKeyOfIso(task.dueDate) ?? v : v
              const effEnd = v >= startVal ? v : startVal
              onSetDueRange(
                new Date(`${startVal}T00:01:00`).toISOString(),
                new Date(`${effEnd}T23:59:00`).toISOString(),
              )
            }}
          />
        </div>
        <div className="date-picker-quick">
          <button type="button" onClick={() => onSetDueRange(startOfDayOffset(0), endOfDayOffset(0))}>{t('date.today')}</button>
          <button type="button" onClick={() => onSetDueRange(startOfDayOffset(1), endOfDayOffset(1))}>{t('date.tomorrow')}</button>
          <button type="button" onClick={() => onSetDueRange(startOfDayOffset(7), endOfDayOffset(7))}>{t('due.inWeek')}</button>
          <button type="button" className="is-danger" onClick={() => onSetDueRange(null, null)}>
            {t('common.clear')}
          </button>
        </div>
        <div className="sheet-hint">{t('due.rangeHint')}</div>
        <label className="toggle-setting sheet-toggle">
          <span>
            <strong>{t('taskSettings.pin')}</strong>
          </span>
          <input
            type="checkbox"
            checked={task.isPinned}
            onChange={(e) => onPinnedChange(e.target.checked)}
          />
          <em aria-hidden="true" />
        </label>
        <button
          type="button"
          className="sheet-danger"
          onClick={() => {
            if (isSeriesInstance) setConfirmScope('series')
            else if (isSeriesSubtask) setConfirmScope('subtask')
            else onDeleteSeries()
          }}
        >
          {t('taskSettings.deleteTask')}
        </button>
        <div className="sheet-actions">
          <button type="button" onClick={requestClose}>
            {t('common.close')}
          </button>
        </div>
      </div>

      {confirmScope && (
        <div
          className="sheet-backdrop is-confirm"
          onClick={(e) => {
            if (e.target === e.currentTarget) setConfirmScope(null)
          }}
        >
          <div
            className="sheet confirm-sheet"
            role="dialog"
            aria-label={confirmScope === 'subtask' ? t('deleteConfirm.subtaskTitle') : t('deleteConfirm.seriesTitle')}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sheet-grip" aria-hidden="true" />
            <div className="sheet-title">
              {confirmScope === 'subtask' ? t('deleteConfirm.subtaskTitle') : t('deleteConfirm.seriesTitle')}
            </div>
            <p className="confirm-desc">
              {confirmScope === 'subtask'
                ? t('recur.subScopeDesc')
                : t('recur.scopeDesc', { action: t('recur.actionDelete') })}
            </p>
            {confirmScope === 'subtask' ? (
              <>
                <button type="button" className="sheet-danger" onClick={onDeleteSubThis}>
                  {t('deleteConfirm.hideSubThisOnce', { label: occurrenceLabel })}
                </button>
                <button type="button" className="sheet-danger is-strong" onClick={onDeleteSeries}>
                  {t('deleteConfirm.deleteSubAll')}
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="sheet-danger"
                  onClick={() => onDeleteOccurrence(occurrenceKey as string)}
                >
                  {t('deleteConfirm.deleteThisOnce', { label: occurrenceLabel })}
                </button>
                <button type="button" className="sheet-danger is-strong" onClick={onDeleteSeries}>
                  {t('deleteConfirm.deleteSeriesAll')}
                </button>
              </>
            )}
            <div className="sheet-actions">
              <button type="button" onClick={() => setConfirmScope(null)}>
                {t('common.cancel')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

/**
 * 底部弹窗的关闭动画:点背景/取消时先播 180ms 下滑动画再真正卸载。
 * 各 sheet 组件共用;`closing` 用于给 backdrop 和 sheet 附加 is-closing 类。
 */
/** 联系客服底部弹窗:tab1 问题反馈 / tab2 需求提报 / tab3 加入反馈群(扫码加开发者微信)。
 *  由父组件条件渲染(关即卸载),与 AddTaskSheet 等弹窗同模式——
 *  不能做成 open 常驻组件:useSheetClose 的 closingRef 关闭后不复位,
 *  复用实例会让下次打开带着 is-closing 遮罩盖死整页。 */
function SupportSheet({
  onClose,
  onOpenHistory,
  onChatRead,
}: {
  onClose: () => void
  onOpenHistory: () => void
  onChatRead?: () => void
}) {
  const { closing, requestClose } = useSheetClose(onClose)
  const [tab, setTab] = useState<'chat' | 'issue' | 'demand' | 'developer'>('chat')
  const [text, setText] = useState('')
  const [contact, setContact] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null)
  const [unread, setUnread] = useState(false)

  // 进入弹窗即拉取本人历史,计算是否存在未读平台回复(仅登录用户有意义)
  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        const items = await fetchFeedbackHistory()
        if (alive) setUnread(items.some((f) => f.unread))
      } catch {
        /* 忽略:未登录或网络异常不显示红点 */
      }
    })()
    return () => {
      alive = false
    }
  }, [])

  const submit = () => {
    // 在线客服 / 加入反馈群 tab 无提交动作(按钮不渲染),此处守卫同时收窄 FeedbackKind 类型
    if (tab !== 'issue' && tab !== 'demand') return
    const content = text.trim()
    if (!content) {
      setStatus({ ok: false, text: t('feedback.emptyContent') })
      return
    }
    setSubmitting(true)
    setStatus(null)
    void (async () => {
      try {
        await submitFeedback(tab, content, contact.trim() || undefined)
        setStatus({ ok: true, text: t('feedback.submitted') })
        setUnread(false)
        window.setTimeout(() => {
          requestClose()
        }, 900)
      } catch (e) {
        setSubmitting(false)
        setStatus({ ok: false, text: e instanceof Error ? e.message : t('feedback.submitFail') })
      }
    })()
  }

  return (
    <div className={`sheet-backdrop ${closing ? 'is-closing' : ''}`} onClick={requestClose}>
      <div
        className={`sheet ${tab === 'chat' ? 'is-chat' : ''} ${closing ? 'is-closing' : ''}`}
        role="dialog"
        aria-label={t('support.title')}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sheet-grip" aria-hidden="true" />
        <div className="sheet-title">{t('support.title')}</div>
        <div className="fb-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'chat'}
            className={tab === 'chat' ? 'is-active' : ''}
            onClick={() => setTab('chat')}
          >
            {t('chat.tab')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'issue'}
            className={tab === 'issue' ? 'is-active' : ''}
            onClick={() => setTab('issue')}
          >
            {t('feedback.tabIssue')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'demand'}
            className={tab === 'demand' ? 'is-active' : ''}
            onClick={() => setTab('demand')}
          >
            {t('feedback.tabDemand')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'developer'}
            className={tab === 'developer' ? 'is-active' : ''}
            onClick={() => setTab('developer')}
          >
            {t('feedback.tabGroup')}
          </button>
        </div>
        {tab === 'chat' ? (
          <ChatPanel onRead={onChatRead} />
        ) : tab === 'developer' ? (
          /* 扫码加开发者微信:无提交动作,表单整体让位给二维码 */
          <div className="fb-developer">
            <div className="fb-dev-qr-wrap">
              <img className="fb-dev-qr" src={devWechatQr} alt={t('feedback.devQrAlt')} draggable={false} />
            </div>
            <div className="fb-dev-tip">{t('feedback.devTip')}</div>
          </div>
        ) : (
          <>
            {/* 字数上限固定显示在文本框右下角(overlay,不占独立行) */}
            <div className="fb-textarea-wrap">
              <textarea
                className="fb-textarea"
                placeholder={
                  tab === 'issue'
                    ? t('feedback.issuePlaceholder')
                    : t('feedback.demandPlaceholder')
                }
                rows={5}
                maxLength={1000}
                value={text}
                onChange={(e) => setText(e.target.value)}
                disabled={submitting}
              />
              <span className="fb-count">{text.length}/1000</span>
            </div>
            <input
              className="fb-contact"
              type="text"
              placeholder={t('feedback.contactPlaceholder')}
              maxLength={60}
              value={contact}
              onChange={(e) => setContact(e.target.value)}
              disabled={submitting}
            />
            {status ? (
              <div className={`fb-status ${status.ok ? 'is-ok' : 'is-err'}`} aria-live="polite">
                {status.text}
              </div>
            ) : null}
          </>
        )}
        {/* 在线客服 tab 只保留关闭;其余沿用「历史 1 : 提交 3」,加入反馈群时历史独占整行 */}
        {tab === 'chat' ? (
          <div className="fb-foot">
            <button type="button" className="fb-submit" onClick={requestClose}>
              {t('chat.close')}
            </button>
          </div>
        ) : (
          <div className="fb-foot">
            <button type="button" className="fb-history-btn" onClick={onOpenHistory}>
              <History size={14} />
              {t('feedback.history')}
              {unread ? <span className="fb-dot" aria-label={t('feedback.unreadAria')} /> : null}
            </button>
            {tab === 'developer' ? null : (
              <button type="button" className="fb-submit" onClick={submit} disabled={submitting}>
                {submitting ? t('feedback.submitting') : t('feedback.submit')}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

/** 本人反馈历史的本地缓存键:打开历史记录弹窗时先画缓存,云端静默刷新。 */
const FBH_CACHE_KEY = 'ticktask.fbHistory.v1'

function readFbHistoryCache(): FeedbackItem[] | null {
  try {
    const raw = localStorage.getItem(FBH_CACHE_KEY)
    if (!raw) return null
    const data = JSON.parse(raw) as unknown
    if (!Array.isArray(data)) return null
    return data.filter(
      (x): x is FeedbackItem =>
        !!x && typeof x === 'object' && typeof (x as FeedbackItem).id === 'number' && Array.isArray((x as FeedbackItem).replies),
    )
  } catch {
    return null
  }
}

/** 历史记录弹窗:展示本人提交的问题反馈与需求提报,以及平台回复与已读状态。
 *  缓存优先渲染(无「加载中」闪烁),云端静默刷新;回复默认收起只显示 1 条。 */
function SupportHistorySheet({ onClose }: { onClose: () => void }) {
  const { closing, requestClose } = useSheetClose(onClose)
  const [items, setItems] = useState<FeedbackItem[] | null>(() => readFbHistoryCache())
  const [err, setErr] = useState<string | null>(null)
  // 记录挂载时是否有缓存(决定失败时是否展示错误,有缓存则静默)
  const hasCacheRef = useRef(items !== null)
  // 展开/收起:记录已展开的反馈 id,默认全部收起(只显示第 1 条回复)
  const [expanded, setExpanded] = useState<Set<number>>(new Set())

  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        const data = await fetchFeedbackHistory()
        if (!alive) return
        setItems(data)
        // 刷新本地缓存(打开即视为已读,缓存中不再保留未读标记)
        try {
          localStorage.setItem(FBH_CACHE_KEY, JSON.stringify(data.map((f) => ({ ...f, unread: false }))))
        } catch {
          /* 存储异常忽略 */
        }
        // 打开即视为已读,清除红点
        await markFeedbackRead()
      } catch (e) {
        if (alive && !hasCacheRef.current) setErr(e instanceof Error ? e.message : t('common.loadFail'))
      }
    })()
    return () => {
      alive = false
    }
  }, [])

  const toggleExpand = (id: number) => {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const statusLabel = (s: FeedbackItem['status']) =>
    s === 'done' ? t('feedback.statusDone') : s === 'replied' ? t('feedback.statusReplied') : t('feedback.statusWaiting')

  return (
    <div className={`sheet-backdrop ${closing ? 'is-closing' : ''}`} onClick={requestClose}>
      <div
        className={`sheet ${closing ? 'is-closing' : ''}`}
        role="dialog"
        aria-label={t('feedback.history')}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sheet-grip" aria-hidden="true" />
        <div className="sheet-title">{t('feedback.history')}</div>
        <div className="fbh-body">
          {items === null && !err ? (
            <div className="fbh-loading">{t('common.loading')}</div>
          ) : err ? (
            <div className="fbh-empty">{err}</div>
          ) : (items ?? []).length === 0 ? (
            <div className="fbh-empty">{t('feedback.emptyHistory')}</div>
          ) : (
            (items ?? []).map((f) => {
              const isExpanded = expanded.has(f.id)
              const shownReplies = isExpanded ? f.replies : f.replies.slice(0, 1)
              return (
                <div className={`fbh-item ${f.unread ? 'is-unread' : ''}`} key={f.id}>
                  <div className="fbh-head">
                    <span className={`fbh-kind ${f.kind === 'demand' ? 'is-demand' : ''}`}>
                      {f.kind === 'demand' ? t('feedback.tabDemand') : t('feedback.tabIssue')}
                    </span>
                    <span className={`fbh-status fbh-status-${f.status}`}>{statusLabel(f.status)}</span>
                    <span className="fbh-time">{fmtTimeShort(f.created_at)}</span>
                  </div>
                  <div className="fbh-content">{f.content}</div>
                  {f.replies.length > 0 ? (
                    <div className="fbh-replies">
                      {shownReplies.map((r) => (
                        <div className="fbh-reply" key={r.id}>
                          <div className="fbh-reply-head">
                            <span className="fbh-reply-tag">{t('feedback.replyTag')}</span>
                            <span className="fbh-reply-time">{fmtTimeShort(r.created_at)}</span>
                          </div>
                          <div className="fbh-reply-body">{r.body}</div>
                        </div>
                      ))}
                      {f.replies.length > 1 ? (
                        <button type="button" className="fbh-toggle" onClick={() => toggleExpand(f.id)}>
                          {isExpanded ? t('common.collapse') : t('feedback.expandReplies', { count: f.replies.length })}
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              )
            })
          )}
        </div>
      </div>
    </div>
  )
}

/** 版本记录列表弹窗:从下载站 `/api/releases` 拉取历史版本,每张卡片含
 *  「版本号 + 发布日期 + 标题」,点击卡片再叠一层详情弹窗。
 *  同 SupportHistorySheet:缓存优先避免加载闪烁,网络失败且无缓存才提示错误。 */
function ChangelogSheet({
  onClose,
  onOpenDetail,
}: {
  onClose: () => void
  onOpenDetail: (r: ReleaseRecord) => void
}) {
  const { closing, requestClose } = useSheetClose(onClose)
  const [list, setList] = useState<ReleaseRecord[] | null>(() => readReleaseCache())
  const [err, setErr] = useState<string | null>(null)
  // 挂载时是否有缓存:有缓存则网络失败也静默,不打扰用户。
  const hasCacheRef = useRef(list !== null)
  const [current, setCurrent] = useState('')

  useEffect(() => {
    let alive = true
    void currentAppVersion().then((v) => {
      if (alive) setCurrent(v)
    })
    void (async () => {
      try {
        const data = await fetchReleases()
        if (alive) setList(data)
      } catch (e) {
        if (alive && !hasCacheRef.current) {
          setErr(e instanceof Error ? e.message : t('common.loadFail'))
        }
      }
    })()
    return () => {
      alive = false
    }
  }, [])

  const rows = list ?? []

  return (
    <div className={`sheet-backdrop ${closing ? 'is-closing' : ''}`} onClick={requestClose}>
      <div
        className={`sheet ${closing ? 'is-closing' : ''}`}
        role="dialog"
        aria-label={t('changelog.title')}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sheet-grip" aria-hidden="true" />
        <div className="sheet-title">{t('changelog.title')}</div>
        <div className="cl-body">
          {rows.length === 0 && !err ? (
            <div className="cl-empty">{t('common.loading')}</div>
          ) : err ? (
            <div className="cl-empty">{err}</div>
          ) : rows.length === 0 ? (
            <div className="cl-empty">{t('changelog.empty')}</div>
          ) : (
            rows.map((r) => {
              const isCurrent = !!current && r.version === current
              return (
                <button
                  type="button"
                  className={`rel-card ${isCurrent ? 'is-current' : ''}`}
                  key={r.version}
                  onClick={() => onOpenDetail(r)}
                >
                  <div className="cl-card-head">
                    <span className="cl-version">v{r.version}</span>
                    {isCurrent ? <span className="cl-current-tag">{t('changelog.currentTag')}</span> : null}
                    <span className="cl-date">{r.release_date || '—'}</span>
                  </div>
                  <div className="cl-title">{r.title || t('changelog.fallbackTitle')}</div>
                  {r.items.length > 0 ? (
                    <div className="cl-count">{t('changelog.itemCount', { count: r.items.length })}</div>
                  ) : null}
                </button>
              )
            })
          )}
        </div>
      </div>
    </div>
  )
}

/** 版本详情弹窗:单条版本记录的完整更新项列表。数据来自列表弹窗,不再二次请求。 */
function ChangelogDetailSheet({ item, onClose }: { item: ReleaseRecord; onClose: () => void }) {
  const { closing, requestClose } = useSheetClose(onClose)

  return (
    <div className={`sheet-backdrop ${closing ? 'is-closing' : ''}`} onClick={requestClose}>
      <div
        className={`sheet ${closing ? 'is-closing' : ''}`}
        role="dialog"
        aria-label={t('changelog.detailAria', { version: item.version })}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sheet-grip" aria-hidden="true" />
        <div className="sheet-title">{t('changelog.detailTitle')}</div>
        <div className="cl-body">
          <div className="cl-detail-head">
            <span className="cl-version is-lg">v{item.version}</span>
            <span className="cl-date">{item.release_date || '—'}</span>
          </div>
          <div className="cl-detail-title">{item.title || t('changelog.fallbackTitle')}</div>
          {item.items.length > 0 ? (
            <ul className="cl-items">
              {item.items.map((note, i) => (
                <li key={i}>{note}</li>
              ))}
            </ul>
          ) : (
            <div className="cl-empty">{t('changelog.noItems')}</div>
          )}
        </div>
      </div>
    </div>
  )
}

/** 生日/纪念日分组:可展开收起的标题 + 列表。 */
function OccasionGroup({
  title,
  icon,
  items,
  collapsed,
  onToggle,
  onOpen,
  emptyText,
  summary,
}: {
  title: string
  icon: ReactNode
  items: Birthday[]
  collapsed: boolean
  onToggle: () => void
  onOpen: (id: string) => void
  emptyText: string
  summary: string | null
}) {
  return (
    <section className="occasion-group">
      <button
        type="button"
        className="occasion-group-header"
        aria-expanded={!collapsed}
        onClick={onToggle}
      >
        <span className="occasion-group-icon" aria-hidden="true">
          {icon}
        </span>
        <span className="occasion-group-title">{title}</span>
        <span className="occasion-group-count">{items.length}</span>
        <ChevronDown
          size={14}
          className={`occasion-group-chevron ${collapsed ? 'is-collapsed' : ''}`}
          aria-hidden="true"
        />
      </button>
      {!collapsed && (
        <div className="occasion-group-body">
          {summary && <div className="birthday-summary">{summary}</div>}
          {items.length === 0 ? (
            <div className="tree-empty">{emptyText}</div>
          ) : (
            <div className="birthday-list list-anim">
              {items.map((b) => (
                <OccasionRow key={b.id} item={b} onOpen={onOpen} />
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  )
}

/** 单条生日/纪念日行。 */
function OccasionRow({ item, onOpen }: { item: Birthday; onOpen: (id: string) => void }) {
  const days = daysUntilBirthday(item.calendar, item.month, item.day, item.isLeapMonth)
  const next = nextBirthdayDate(item.calendar, item.month, item.day, item.isLeapMonth)
  const dateText =
    item.calendar === 'lunar'
      ? t('birthday.lunarDate', { date: formatLunar(item.month, item.day, item.isLeapMonth) })
      : t('birthday.solarDate', { m: item.month, d: item.day })
  const isToday = days === 0
  const isSoon = days !== null && days > 0 && days <= 7
  const avatarSrc = AVATARS[item.avatar ?? '']

  return (
    <div
      className={`birthday-row ${isToday ? 'is-today' : ''}`}
      onClick={() => onOpen(item.id)}
    >
      <div className="birthday-avatar" aria-hidden="true">
        {avatarSrc ? (
          <img src={avatarSrc} alt="" draggable={false} />
        ) : (
          item.name.trim().slice(0, 1) || '?'
        )}
      </div>
      <div className="birthday-main">
        <div className="birthday-name-line">
          <span className="birthday-name">{item.name || t('birthday.unnamed')}</span>
          {item.relation && <span className="birthday-relation">{item.relation}</span>}
          {item.remindEnabled ? (
            <span className="birthday-bell" title={t('birthday.remindOnAria')}>
              🔔
            </span>
          ) : null}
        </div>
        <div className="birthday-sub">
          <span>{dateText}</span>
          <span className="birthday-dot">·</span>
          <span>
            {next
              ? t('birthday.nextDate', {
                  m: next.getMonth() + 1,
                  d: next.getDate(),
                  w: t(WEEKDAY_KEYS[next.getDay()]),
                })
              : '—'}
          </span>
          <span className="birthday-dot">·</span>
          <span className="birthday-calendar-tag">
            {item.calendar === 'lunar' ? t('birthday.calendarLunar') : t('birthday.calendarSolar')}
          </span>
        </div>
      </div>
      <div className={`birthday-countdown ${isToday ? 'is-today' : isSoon ? 'is-soon' : ''}`}>
        <span className="birthday-countdown-value">{countdownLabel(days)}</span>
        {days !== null && days > 1 && (
          <span className="birthday-countdown-unit">{t('date.nDays', { n: days })}</span>
        )}
      </div>
    </div>
  )
}

/**
 * 底部弹窗:新增/编辑一条生日或纪念日记录。
 * `createKind` 只在新建时生效,决定弹窗表单形态(生日带头像/关系,纪念日不带)。
 */
function BirthdaySheet({
  birthday,
  createKind = 'birthday',
  groupOptions,
  onClose,
  onSubmit,
  onDelete,
}: {
  birthday: Birthday | null
  createKind?: OccasionKind
  /** 可选的归属分组；提供则渲染分组选择器，不提供则锁定当前分组。 */
  groupOptions?: { kind: OccasionKind; label: string }[]
  onClose: () => void
  onSubmit: (draft: Partial<Birthday>) => void
  onDelete?: () => void
}) {
  const { closing, requestClose } = useSheetClose(onClose)
  const { t, locale } = useI18n()
  // 节日页表单内可切换归属分组；生日记录不提供分组选择器，kind 仍随记录原值初始化。
  const [kind, setKind] = useState<OccasionKind>(birthday?.kind ?? createKind)
  const isBirthday = kind === 'birthday'
  const isAnniversary = kind === 'anniversary'
  const groupName = groupNameFromKind(kind)
  const isEdit = Boolean(birthday)
  const canPickGroup = Boolean(groupOptions?.length)
  const title = isEdit
    ? isBirthday
      ? t('birthday.editTitle')
      : groupName
        ? t('occasion.editInGroup', { name: groupName })
        : t('anniversary.editTitle')
    : isBirthday
      ? t('birthday.addTitle')
      : groupName
        ? t('occasion.addInGroup', { name: groupName })
        : t('occasion.addFestival')

  const [name, setName] = useState(birthday?.name ?? '')
  const [relation, setRelation] = useState(birthday?.relation ?? '')
  const [avatar, setAvatar] = useState(birthday?.avatar ?? 'a1')
  const [calendar, setCalendar] = useState<CalendarKind>(birthday?.calendar ?? 'solar')
  const [month, setMonth] = useState(birthday?.month ?? 1)
  const [day, setDay] = useState(birthday?.day ?? 1)
  const [isLeapMonth, setIsLeapMonth] = useState(birthday?.isLeapMonth ?? false)
  const [remindEnabled, setRemindEnabled] = useState(birthday?.remindEnabled ?? true)
  const [remindHour, setRemindHour] = useState(birthday?.remindHour ?? 9)
  const [remindMinute, setRemindMinute] = useState(birthday?.remindMinute ?? 0)
  const [remindDaysBefore, setRemindDaysBefore] = useState(birthday?.remindDaysBefore ?? 0)
  const [note, setNote] = useState(birthday?.note ?? '')

  const maxDay = calendar === 'lunar' ? 30 : new Date(2024, month, 0).getDate()
  // 切换月份/历法后,原来的「日」可能越界(如 31 日切到 2 月),这里做一次收敛
  useEffect(() => {
    if (day > maxDay) setDay(maxDay)
  }, [day, maxDay])

  // 修复:闰月开关不再依赖「今年是否有闰月」。闰月只在部分年份出现,
  // 勾选后无闰月的年份自动按平月换算(lunarInSolarYear 已处理该回退),
  // 因此农历下始终可勾选,避免「今年没有闰X月就永远打不开」的问题。

  const preview = useMemo(() => {
    if (!Number.isFinite(month) || !Number.isFinite(day)) return null
    const next = nextBirthdayDate(calendar, month, day, isLeapMonth)
    if (!next) return null
    const days = daysUntilBirthday(calendar, month, day, isLeapMonth)
    const solarText = t('birthday.solarFull', {
      y: next.getFullYear(),
      m: next.getMonth() + 1,
      d: next.getDate(),
      w: t(WEEKDAY_KEYS[next.getDay()]),
    })
    const lunarText =
      calendar === 'lunar'
        ? t('birthday.lunarDate', { date: formatLunar(month, day, isLeapMonth) })
        : t('birthday.solarLabeled', { m: month, d: day })
    return { solarText, lunarText, days }
  }, [calendar, month, day, isLeapMonth, locale])

  const submit = () => {
    if (!name.trim()) return
    onSubmit({
      name: name.trim(),
      kind,
      relation: relation.trim(),
      avatar: isBirthday ? avatar : '',
      calendar,
      month,
      day,
      isLeapMonth: calendar === 'lunar' ? isLeapMonth : false,
      remindEnabled,
      remindHour,
      remindMinute,
      remindDaysBefore,
      note: note.trim(),
    })
  }

  return (
    <div
      className={`sheet-backdrop ${closing ? 'is-closing' : ''}`}
      onClick={requestClose}
    >
      <div
        className={`sheet ${closing ? 'is-closing' : ''}`}
        role="dialog"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sheet-grip" aria-hidden="true" />
        <div className="sheet-title">{title}</div>
        <div className="sheet-subtitle">
          {preview
            ? `${preview.lunarText} → ${preview.solarText}${
                preview.days === 0
                  ? t('birthday.suffixToday')
                  : preview.days === 1
                    ? t('birthday.suffixTomorrow')
                    : t('birthday.suffixDaysLater', { days: preview.days ?? 0 })
              }`
            : isBirthday
              ? t('birthday.hintBirthday')
              : isAnniversary
                ? t('birthday.hintAnniversary')
                : t('occasion.festivalHint')}
        </div>

        {/* 节日页分组选择器：新建节日/编辑纪念日或自定义事项时显示；生日记录不显示。 */}
        {canPickGroup && (
          <>
            <div className="sheet-section">{t('occasion.groupLabel')}</div>
            <div className="date-picker-quick" role="radiogroup" aria-label={t('occasion.groupLabel')}>
              {groupOptions!.map((opt) => (
                <button
                  key={opt.kind}
                  type="button"
                  role="radio"
                  aria-checked={kind === opt.kind}
                  className={kind === opt.kind ? 'is-active' : ''}
                  onClick={() => setKind(opt.kind)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </>
        )}

        <div className="sheet-section">
          {isBirthday
            ? t('birthday.nameLabel')
            : isAnniversary
              ? t('birthday.annivNameLabel')
              : t('occasion.festivalNameLabel')}
        </div>
        <input
          className="sheet-field"
          placeholder={
            isBirthday
              ? t('birthday.namePlaceholder')
              : isAnniversary
                ? t('birthday.annivNamePlaceholder')
                : t('occasion.festivalNamePlaceholder')
          }
          value={name}
          autoFocus
          onChange={(e) => setName(e.target.value)}
        />

        {isBirthday && (
          <>
            <div className="sheet-section">{t('birthday.avatarLabel')}</div>
            <div className="avatar-picker" role="radiogroup" aria-label={t('birthday.avatarAria')}>
              {AVATAR_KEYS.map((key) => (
                <button
                  key={key}
                  type="button"
                  role="radio"
                  aria-checked={avatar === key}
                  className={`avatar-option ${avatar === key ? 'is-active' : ''}`}
                  onClick={() => setAvatar(key)}
                >
                  <img src={AVATARS[key]} alt="" draggable={false} />
                </button>
              ))}
            </div>

            <div className="sheet-section">{t('birthday.relationLabel')}</div>
            <div className="date-picker-quick">
              {BIRTHDAY_RELATION_KEYS.map((k) => {
                const label = t(k)
                return (
                  <button
                    key={k}
                    type="button"
                    className={relation === label ? 'is-active' : ''}
                    onClick={() => setRelation(relation === label ? '' : label)}
                  >
                    {label}
                  </button>
                )
              })}
            </div>
          </>
        )}

        <div className="sheet-section">{t('birthday.calendarLabel')}</div>
        <div className="date-picker-quick">
          <button
            type="button"
            className={calendar === 'solar' ? 'is-active' : ''}
            onClick={() => setCalendar('solar')}
          >
            {t('birthday.calendarSolar')}
          </button>
          <button
            type="button"
            className={calendar === 'lunar' ? 'is-active' : ''}
            onClick={() => setCalendar('lunar')}
          >
            {t('birthday.calendarLunar')}
          </button>
        </div>

        <div className="sheet-section">{t('birthday.dateLabel')}</div>
        <div className="birthday-picker">
          <label className="birthday-picker-field">
            <span>{t('datePick.month')}</span>
            <select value={month} onChange={(e) => setMonth(Number(e.target.value))}>
              {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                <option key={m} value={m}>
                  {calendar === 'lunar' ? CN_MONTHS[m - 1] : t('birthday.monthOption', { m })}
                </option>
              ))}
            </select>
          </label>
          <label className="birthday-picker-field">
            <span>{t('datePick.day')}</span>
            <select value={day} onChange={(e) => setDay(Number(e.target.value))}>
              {Array.from({ length: maxDay }, (_, i) => i + 1).map((d) => (
                <option key={d} value={d}>
                  {calendar === 'lunar' ? CN_DAYS[d - 1] : t('birthday.dayOption', { d })}
                </option>
              ))}
            </select>
          </label>
        </div>

        {calendar === 'lunar' && (
          <label className="toggle-setting sheet-toggle">
            <span>
              <strong>{t('birthday.leapToggle')}</strong>
              <small>
                {leapMonth(new Date().getFullYear()) === month
                  ? t('birthday.leapThisYear', { month: CN_MONTHS[month - 1] })
                  : t('birthday.leapFallback')}
              </small>
            </span>
            <input
              type="checkbox"
              checked={isLeapMonth}
              onChange={(e) => setIsLeapMonth(e.target.checked)}
            />
            <em aria-hidden="true" />
          </label>
        )}

        <div className="sheet-section">{t('birthday.remindSection')}</div>
        <label className="toggle-setting sheet-toggle">
          <span>
            <strong>{t('birthday.remindToggle')}</strong>
            <small>{t('birthday.remindHint')}</small>
          </span>
          <input
            type="checkbox"
            checked={remindEnabled}
            onChange={(e) => setRemindEnabled(e.target.checked)}
          />
          <em aria-hidden="true" />
        </label>

        {remindEnabled && (
          <>
            <div className="birthday-picker">
              <label className="birthday-picker-field">
                <span>{t('datePick.hour')}</span>
                <select value={remindHour} onChange={(e) => setRemindHour(Number(e.target.value))}>
                  {Array.from({ length: 24 }, (_, i) => i).map((h) => (
                    <option key={h} value={h}>{t('birthday.hourOption', { n: pad2(h) })}</option>
                  ))}
                </select>
              </label>
              <label className="birthday-picker-field">
                <span>{t('datePick.minute')}</span>
                <select
                  value={remindMinute}
                  onChange={(e) => setRemindMinute(Number(e.target.value))}
                >
                  {Array.from({ length: 60 }, (_, i) => i).map((m) => (
                    <option key={m} value={m}>{t('birthday.minuteOption', { n: pad2(m) })}</option>
                  ))}
                </select>
              </label>
            </div>
            <div className="date-picker-quick">
              {[0, 1, 3, 7].map((d) => (
                <button
                  key={d}
                  type="button"
                  className={remindDaysBefore === d ? 'is-active' : ''}
                  onClick={() => setRemindDaysBefore(d)}
                >
                  {d === 0 ? t('birthday.remindSameDay') : t('birthday.remindDaysBefore', { n: d })}
                </button>
              ))}
            </div>
          </>
        )}

        <div className="sheet-section">{t('birthday.noteLabel')}</div>
        <input
          className="sheet-field"
          placeholder={
            isBirthday
              ? t('birthday.notePlaceholderBirthday')
              : isAnniversary
                ? t('birthday.notePlaceholderAnniv')
                : t('occasion.festivalNotePlaceholder')
          }
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />

        {onDelete && (
          <button type="button" className="sheet-danger" onClick={onDelete}>
            {t('birthday.deleteRecord')}
          </button>
        )}

        <div className="sheet-actions">
          <button type="button" onClick={requestClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="is-primary" disabled={!name.trim()} onClick={submit}>
            {t('common.save')}
          </button>
        </div>
      </div>
    </div>
  )
}

/** 节日页分组图标选择器：12 个图标；编辑/新建分组共用。 */
function OccasionIconPicker({
  value,
  onChange,
  label,
}: {
  value: OccasionIconKey
  onChange: (icon: OccasionIconKey) => void
  label: string
}) {
  return (
    <div className="occasion-icon-picker" role="radiogroup" aria-label={label}>
      {OCCASION_GROUP_ICONS.map((key, idx) => {
        const Component = OCCASION_ICON_COMPONENTS[key]
        return (
          <button
            key={key}
            type="button"
            role="radio"
            aria-checked={value === key}
            aria-label={`${label} ${idx + 1}`}
            className={value === key ? 'is-active' : ''}
            title={`${label} ${idx + 1}`}
            onClick={() => onChange(key)}
          >
            <Component size={15} />
          </button>
        )
      })}
    </div>
  )
}

/**
 * 节日页「管理分组」弹窗:新建 / 改名 / 换图标 / 排序 / 删除自定义分组。
 * 内置生日/纪念日不在此列,天然不可删。删除仅允许空分组(有记录时拒绝并提示)。
 * 新增记录入口「添加事项」在每个分组行上,点击后回到该分组的新建表单。
 */
function GroupManageSheet({
  groups,
  groupItemCounts,
  onClose,
  onAddGroup,
  onRenameGroup,
  onRemoveGroup,
  onMoveGroup,
  onAddItem,
}: {
  groups: OccasionGroupDef[]
  groupItemCounts: Record<string, number>
  onClose: () => void
  onAddGroup: (name: string, icon: OccasionIconKey) => boolean
  onRenameGroup: (oldName: string, newName: string, icon: OccasionIconKey) => boolean
  onRemoveGroup: (name: string) => boolean
  onMoveGroup: (name: string, dir: -1 | 1) => void
  onAddItem: (name: string) => void
}) {
  const { closing, requestClose } = useSheetClose(onClose)
  const { t } = useI18n()
  const [draft, setDraft] = useState('')
  const [newIcon, setNewIcon] = useState<OccasionIconKey>(DEFAULT_OCCASION_ICON)
  const [editing, setEditing] = useState<string | null>(null)
  const [editDraft, setEditDraft] = useState('')
  const [editIcon, setEditIcon] = useState<OccasionIconKey>(DEFAULT_OCCASION_ICON)
  const [error, setError] = useState('')

  const submitAdd = () => {
    const name = draft.trim()
    if (!name) return
    if (!onAddGroup(name, newIcon)) {
      setError(t('occasion.nameExists'))
      return
    }
    setDraft('')
    setNewIcon(DEFAULT_OCCASION_ICON)
    setError('')
  }

  const commitRename = (oldName: string) => {
    const name = editDraft.trim()
    if (!name) {
      setError(t('occasion.nameExists'))
      return
    }
    // 名称不变但换图标时也要落盘,因此不再对同名提前返回。
    if (!onRenameGroup(oldName, name, editIcon)) {
      setError(t('occasion.nameExists'))
      return
    }
    setEditing(null)
    setError('')
  }

  return (
    <div
      className={`sheet-backdrop ${closing ? 'is-closing' : ''}`}
      onClick={requestClose}
    >
      <div
        className={`sheet ${closing ? 'is-closing' : ''}`}
        role="dialog"
        aria-label={t('occasion.manage')}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sheet-grip" aria-hidden="true" />
        <div className="sheet-title">{t('occasion.manage')}</div>
        <div className="sheet-subtitle">{t('occasion.manageHint')}</div>

        {error && <div className="occasion-error">{error}</div>}

        <div className="occasion-group-list">
          {groups.length === 0 && <div className="tree-empty">{t('occasion.noGroups')}</div>}
          {groups.map((g, idx) => {
            const count = groupItemCounts[g.name] ?? 0
            return (
              <div
                key={g.name}
                className={`occasion-manage-row ${editing === g.name ? 'is-editing' : ''}`}
              >
                {editing === g.name ? (
                  <>
                    <div className="occasion-manage-edit-line">
                      <input
                        className="sheet-field"
                        value={editDraft}
                        autoFocus
                        maxLength={OCCASION_GROUP_NAME_MAX}
                        onChange={(e) => setEditDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') commitRename(g.name)
                        }}
                      />
                      <button
                        type="button"
                        className="occasion-mini is-save"
                        onClick={() => commitRename(g.name)}
                      >
                        {t('common.save')}
                      </button>
                    </div>
                    <div className="sheet-section occasion-icon-label">{t('occasion.iconLabel')}</div>
                    <OccasionIconPicker
                      value={editIcon}
                      onChange={setEditIcon}
                      label={t('occasion.iconLabel')}
                    />
                  </>
                ) : (
                  <>
                    <span className="occasion-manage-icon">
                      <OccasionGroupIcon icon={g.icon} size={14} />
                    </span>
                    <span className="occasion-manage-name" title={g.name}>{g.name}</span>
                    <button
                      type="button"
                      className="occasion-mini"
                      title={t('occasion.addItem')}
                      onClick={() => onAddItem(g.name)}
                    >
                      <Plus size={14} />
                    </button>
                    <button
                      type="button"
                      className="occasion-mini"
                      title={t('occasion.rename')}
                      onClick={() => {
                        setEditing(g.name)
                        setEditDraft(g.name)
                        setEditIcon(g.icon)
                        setError('')
                      }}
                    >
                      <PenLine size={14} />
                    </button>
                    <button
                      type="button"
                      className="occasion-mini"
                      title={t('occasion.moveUp')}
                      disabled={idx === 0}
                      onClick={() => onMoveGroup(g.name, -1)}
                    >
                      <ChevronUp size={14} />
                    </button>
                    <button
                      type="button"
                      className="occasion-mini"
                      title={t('occasion.moveDown')}
                      disabled={idx === groups.length - 1}
                      onClick={() => onMoveGroup(g.name, 1)}
                    >
                      <ChevronDown size={14} />
                    </button>
                    <button
                      type="button"
                      className="occasion-mini is-danger"
                      title={count > 0 ? t('occasion.deleteNonEmpty') : t('occasion.delete')}
                      disabled={count > 0}
                      onClick={() => {
                        if (!onRemoveGroup(g.name)) setError(t('occasion.deleteNonEmpty'))
                      }}
                    >
                      <X size={14} />
                    </button>
                  </>
                )}
              </div>
            )
          })}
        </div>

        <div className="sheet-section">{t('occasion.newGroup')}</div>
        <div className="occasion-add-row">
          <input
            className="sheet-field"
            placeholder={t('occasion.namePlaceholder')}
            value={draft}
            maxLength={OCCASION_GROUP_NAME_MAX}
            onChange={(e) => {
              setDraft(e.target.value)
              setError('')
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') submitAdd()
            }}
          />
          <button type="button" className="occasion-add-btn" disabled={!draft.trim()} onClick={submitAdd}>
            <Plus size={14} />
            {t('occasion.create')}
          </button>
        </div>
        <div className="sheet-section occasion-icon-label">{t('occasion.iconLabel')}</div>
        <OccasionIconPicker
          value={newIcon}
          onChange={setNewIcon}
          label={t('occasion.iconLabel')}
        />

        <div className="sheet-actions">
          <button type="button" className="is-primary" onClick={requestClose}>
            {t('common.close')}
          </button>
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// 未登录引导弹窗:受限功能点击时,未登录用户先看到「去登录」引导,点按才打开登录弹窗。
// 已登录但非会员(试用过期)不走这里,由 handleLocked 直接弹会员提示 toast。
// ---------------------------------------------------------------------------
/** 首页更新提示弹窗:每个新版本最多弹一次(去重在 App 根完成)。
 *  内容来自后台版本记录里精确匹配最新版本的一条;后台漏录时回退 version.json.notes。
 *  跨版本升级只列最新版更新项,中间版本给一行提示,完整记录可在弹窗内展开,
 *  这样不依赖设置页的版本记录弹窗是否已挂载。 */
function UpdateNoticeSheet({
  notice,
  currentVersion,
  update,
  onClose,
  onInstall,
}: {
  notice: UpdateNotice
  currentVersion: string
  update: UpdateState
  onClose: () => void
  onInstall: () => void
}) {
  const [showAll, setShowAll] = useState(false)
  const { t } = useI18n()
  // 弹窗真正渲染成功才消耗「每版本最多一次」额度(幂等,StrictMode 双跑无副作用)。
  useEffect(() => {
    markUpdateShown(notice.version)
  }, [notice.version])
  const busy = update.status === 'downloading' || update.status === 'installing'
  const items = notice.items.slice(0, 5)
  const extraCount = notice.items.length - items.length
  const missed = notice.missed
  // ⚠️ missed 为空(当前版本正好是上一版,没有跳过的中间版本)时不能取
  // missed[-1],否则抛 "Cannot read properties of undefined (reading 'version')",
  // 顶层 ErrorBoundary 会把整个主界面换成错误页(0.4.62/0.4.63 的实际故障)。
  const missedLabel =
    missed.length === 0
      ? ''
      : missed.length === 1
        ? `v${missed[0].version}`
        : `v${missed[missed.length - 1].version} ~ v${missed[0].version}`
  const allNew = notice.releases
    .filter((r) => isNewerVersion(r.version, currentVersion))
    .sort((a, b) => (isNewerVersion(a.version, b.version) ? -1 : 1))

  return (
    <div
      className="account-modal-overlay update-notice-overlay"
      onClick={busy ? undefined : onClose}
      role="presentation"
    >
      <div
        className="account-modal update-notice"
        role="dialog"
        aria-modal="true"
        aria-label={t('updateNotice.aria')}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="account-modal-head">
          <strong>{t('updateNotice.title', { version: notice.version })}</strong>
          <button
            type="button"
            className="account-modal-close"
            onClick={onClose}
            disabled={busy}
            aria-label={t('common.close')}
          >
            ✕
          </button>
        </div>

        <div className="update-notice-body">
          <div className="update-notice-meta">
            <span>v{currentVersion || '—'} → v{notice.version}</span>
            {notice.date ? <span>{notice.date}</span> : null}
          </div>

          {showAll ? (
            <div className="update-notice-all">
              <button type="button" className="account-link" onClick={() => setShowAll(false)}>
                {t('updateNotice.back')}
              </button>
              {allNew.length === 0 ? (
                <div className="cl-empty">{t('changelog.empty')}</div>
              ) : (
                allNew.map((r) => (
                  <div className="update-notice-group" key={r.version}>
                    <div className="update-notice-group-head">
                      <span className="cl-version">v{r.version}</span>
                      <span className="cl-date">{r.release_date || '—'}</span>
                    </div>
                    <div className="update-notice-group-title">{r.title || t('changelog.fallbackTitle')}</div>
                    {r.items.length > 0 ? (
                      <ul className="update-notice-list">
                        {r.items.map((item, i) => <li key={i}>{item}</li>)}
                      </ul>
                    ) : null}
                  </div>
                ))
              )}
            </div>
          ) : (
            <>
              {notice.title ? <div className="update-notice-title">{notice.title}</div> : null}
              {items.length > 0 ? (
                <ul className="update-notice-list">
                  {items.map((item, i) => <li key={i}>{item}</li>)}
                </ul>
              ) : (
                <p className="update-notice-notes">
                  {notice.notes || t('updateNotice.fallbackNotes')}
                </p>
              )}
              {extraCount > 0 ? (
                <div className="update-notice-extra">
                  {t('updateNotice.moreItems', { count: extraCount })}
                </div>
              ) : null}
              {missed.length > 0 ? (
                <div className="update-notice-missed">
                  {t('updateNotice.missedVersions', { count: missed.length, versions: missedLabel })}
                </div>
              ) : null}
              <button
                type="button"
                className="account-link update-notice-all-link"
                onClick={() => setShowAll(true)}
              >
                {t('updateNotice.viewAll')}
              </button>
            </>
          )}

          {update.status === 'error' ? (
            <div className="update-notice-error">{update.message}</div>
          ) : null}
          {update.status === 'installing' ? (
            <div className="update-notice-error is-ok">
              {t('updateNotice.installing')}
            </div>
          ) : null}
        </div>

        <div className="login-guide-actions">
          <button type="button" className="account-link" onClick={onClose} disabled={busy}>
            {t('updateNotice.later')}
          </button>
          <button type="button" className="vip-buy-btn" onClick={onInstall} disabled={busy}>
            {update.status === 'downloading'
              ? t('version.downloading')
              : update.status === 'installing'
                ? t('updateNotice.installingSoon')
                : caps().inAppUpdate
                  ? t('updateNotice.updateNow')
                  : t('updateNotice.goWebsite')}
          </button>
        </div>
      </div>
    </div>
  )
}

function LoginGuideSheet({
  open,
  onGoLogin,
  onClose,
}: {
  open: boolean
  onGoLogin: () => void
  onClose: () => void
}) {
  const { t } = useI18n()
  if (!open) return null
  return (
    <div className="account-modal-overlay" onClick={onClose} role="presentation">
      <div
        className="account-modal login-guide"
        role="dialog"
        aria-modal="true"
        aria-label={t('login.title')}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="account-modal-head">
          <strong>{t('login.title')}</strong>
          <button type="button" className="account-modal-close" onClick={onClose} aria-label={t('common.close')}>
            ✕
          </button>
        </div>
        {/* ⚠️ 不再写「登录后即可使用 XX、解锁全部会员能力」:会员能力还要看账号
            是否在试用期 / 已激活,登录本身不构成可用承诺。 */}
        <div className="login-guide-body">
          <p>{t('login.guideBody')}</p>
        </div>
        <div className="login-guide-actions">
          <button type="button" className="account-link" onClick={onClose}>
            {t('login.notNow')}
          </button>
          <button type="button" className="vip-buy-btn" onClick={onGoLogin}>
            {t('login.goLogin')}
          </button>
        </div>
      </div>
    </div>
  )
}

export default App
