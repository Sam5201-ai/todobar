//! 桌面文件整理（Tacco 文件收纳盒）。
//!
//! 设计红线（详见《Tacco桌面文件整理功能方案.md》）：
//! - 所有 Rust 命令只接受条目标识 id，按 id 从 entries.json 查表取路径，不接受前端任意路径
//!   （set_dir / migrate_dir 例外，须经 Rust 严格校验）。
//! - 跨盘移动作为主路径实现：目标目录临时文件 → 流式复制 → 校验 → 原子改名 → 删源，
//!   配合 ops.jsonl pending/done 启动自愈，杜绝双丢失。
//! - 绝不永久删除：删除走「5 秒缓冲区 → 系统回收站」，可撤销。
//! - 默认只接管基线之后新出现的桌面文件；桌面已有文件不动。

use std::collections::{HashMap, HashSet};
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};

#[cfg(windows)]
#[path = "file_desk_win.rs"]
mod file_desk_win;

const CHANGED_EVENT: &str = "file-desk://changed";
// 首次启用默认影子模式；此后完全以 config.json 中用户上次选择为准。
const DEFAULT_MODE: &str = "shadow";
const QUIET_SECS: u64 = 3;
const SUPPRESS_SECS: u64 = 60;
const TICK_MS: u64 = 800;
const RETRY_BASE_SECS: u64 = 15; // 占用文件退避起点：15s → 30s → 60s
const RETRY_MAX_FACTOR: u32 = 2;
const MAX_DESKTOP_ENTRIES: usize = 5000;
const DEFAULT_SCHEDULE_MODE: &str = "realtime"; // realtime | interval | daily
const DEFAULT_INTERVAL_SECS: u64 = 900;
const HEARTBEAT_SECS: u64 = 60;
const VISIBLE_PROBE_SECS: u64 = 2;
const PLAN_WINDOW_EXTRA_SECS: u64 = 2;

fn default_schedule_mode() -> String { DEFAULT_SCHEDULE_MODE.into() }
fn default_interval_secs() -> u64 { DEFAULT_INTERVAL_SECS }
fn default_true() -> bool { true }

const GROUP_ALL: &str = "g_all";
const GROUP_UNGROUPED: &str = "g_ungrouped";

// ---------------------------------------------------------------------------
// 数据结构
// ---------------------------------------------------------------------------

#[derive(Clone, Serialize, Deserialize)]
pub struct DeskGroup {
    pub id: String,
    pub name: String,
    pub system: bool,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct DeskConfig {
    pub enabled: bool,
    pub mode: String, // shadow | auto | off
    pub dir: String,
    pub exclude_shortcuts: bool,
    pub exclude_partial: bool,
    pub take_folders: bool,
    pub quiet_secs: u64,
    #[serde(default)]
    pub paused_until: u64,
    #[serde(default)]
    pub groups: Vec<DeskGroup>,
    #[serde(default = "default_schedule_mode")]
    pub schedule_mode: String, // realtime | interval | daily
    #[serde(default = "default_interval_secs")]
    pub interval_secs: u64,
    #[serde(default)]
    pub daily_times: Vec<String>, // ["HH:MM", ...]
    #[serde(default = "default_true")]
    pub catch_up: bool,
    #[serde(default)]
    pub last_daily_fire: String, // "YYYY-MM-DD HH:MM" 去重，避免重复补做
}

impl Default for DeskConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            mode: DEFAULT_MODE.to_string(),
            dir: default_storage_dir().to_string_lossy().into_owned(),
            exclude_shortcuts: true,
            exclude_partial: true,
            take_folders: false,
            quiet_secs: QUIET_SECS,
            paused_until: 0,
            groups: vec![
                DeskGroup { id: GROUP_ALL.into(), name: "全部".into(), system: true },
                DeskGroup { id: GROUP_UNGROUPED.into(), name: "未分组".into(), system: true },
            ],
            schedule_mode: default_schedule_mode(),
            interval_secs: default_interval_secs(),
            daily_times: Vec::new(),
            catch_up: true,
            last_daily_fire: String::new(),
        }
    }
}

#[derive(Clone, Serialize, Deserialize)]
pub struct DeskEntry {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub size: u64,
    pub time: String,
    pub group_id: String,
    pub origin: String,
    pub stored: String,
    #[serde(default)]
    pub mapped: bool, // 仅用于启动时清理旧版快捷方式映射条目；新版不再产生
    #[serde(default)]
    pub shadow: bool, // 影子模式：文件仍在桌面
    #[serde(default)]
    pub state: String, // done | copying
    /// 仅随 get_state 下发给前端的图片缩略图 data URL；rt.entries 中恒为 None，因此不写入 entries.json。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thumb: Option<String>,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct DeskOp {
    pub id: String,
    pub op: String,
    pub origin: String,
    pub stored: String,
    pub status: String, // pending | done | failed
    pub ts: u64,
    #[serde(default)]
    pub tmp: Option<String>,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct DeskState {
    pub config: DeskConfig,
    pub entries: Vec<DeskEntry>,
    pub recent: Vec<DeskOp>,
    pub desktop_dir: String,
    pub paused: bool,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct DeskPlanItem {
    pub name: String,
    pub path: String,
    pub size: u64,
    pub kind: String,
}

#[derive(Clone, Serialize)]
pub struct DeskPlanExecResult {
    pub done: usize,
    pub failed: Vec<String>,
}

#[derive(Clone)]
struct TrashItem {
    entry: DeskEntry,
    buffer_path: PathBuf,
    at: Instant,
}

#[derive(Clone)]
struct SeenState {
    size: u64,
    mtime_ms: u64,
    first_seen: Instant,
    retry_at: Option<Instant>,
    fails: u32,
}

struct DeskRuntime {
    config: DeskConfig,
    entries: Vec<DeskEntry>,
    baseline: HashSet<String>,
    seen: HashMap<String, SeenState>,
    suppressed: HashMap<String, Instant>,
    trash: Vec<TrashItem>,
    last_tick: Instant,
    initialized: bool,
    last_plan_scan_secs: u64,
    plan_window_until: Instant,
    /// 补做模式下的文件时间上限（Unix 秒）：只收纳该节点之前已在桌面的文件，
    /// 不吞掉节点之后新保存的文件。
    plan_cutoff_secs: Option<u64>,
    /// 启动后首个 active tick 视为一次「唤醒」，保证启动补做一定执行。
    pending_startup_catch_up: bool,
    last_heartbeat: Instant,
    last_visible_probe: Instant,
    /// 图片缩略图缓存：stored 路径 -> (文件修改时间纳秒, data URL)
    thumb_cache: HashMap<String, (u64, String)>,
}

impl DeskRuntime {
    fn new() -> Self {
        let mut config = load_config();
        // 移除已废弃的「快捷方式映射」系统分组与全部旧映射条目（不动真实桌面文件）
        config.groups.retain(|g| g.id != "g_apps");
        let mut entries = load_entries();
        entries.retain(|e| !e.mapped && e.group_id != "g_apps");
        dedup_entries(&mut entries);
        save_config(&config);
        save_entries(&entries);
        Self {
            config,
            entries,
            baseline: HashSet::new(),
            seen: HashMap::new(),
            suppressed: HashMap::new(),
            trash: Vec::new(),
            last_tick: Instant::now(),
            initialized: false,
            last_plan_scan_secs: now_secs(),
            plan_window_until: Instant::now() - Duration::from_secs(1),
            plan_cutoff_secs: None,
            pending_startup_catch_up: true,
            last_heartbeat: Instant::now(),
            last_visible_probe: Instant::now() - Duration::from_secs(VISIBLE_PROBE_SECS),
            thumb_cache: HashMap::new(),
        }
    }
}

static RUNTIME: OnceLock<Mutex<DeskRuntime>> = OnceLock::new();
static WATCHER_ON: AtomicBool = AtomicBool::new(false);
/// 主窗可见性缓存：由主线程异步刷新，避免 watcher 后台线程同步等待主线程 dispatcher
/// （此前同步 is_visible() 在 OLE 模态拖放期间可能交叉阻塞，导致 watcher 静默停摆）。
static MAIN_VISIBLE: AtomicBool = AtomicBool::new(true);
// Windows QPC 时钟粒度约 100ns，仅用秒 + 纳秒低 32 位在批量收纳时必然碰撞，
// 造成不同文件共用 id（选 1 项高亮多项、重命名并发）。用进程内单调序号兜底。
static ID_SEQ: AtomicU64 = AtomicU64::new(0);

fn runtime() -> &'static Mutex<DeskRuntime> {
    RUNTIME.get_or_init(|| Mutex::new(DeskRuntime::new()))
}

/// 当前托管的两项桌面文件整理全局快捷键，供下次注册前注销。
#[derive(Default)]
pub struct FileDeskShortcutState {
    pub open: Mutex<String>,
    pub sweep: Mutex<String>,
}

/// 复用全局静态禁用规则（与 src/shortcutGuard.ts / 设置页全部快捷键一致）。
fn disallowed_file_desk_shortcut(sc: &str) -> Option<&'static str> {
    crate::shortcut_guard::disallowed_global_shortcut(sc)
}

fn bind_file_desk_shortcut(app: &AppHandle, sc: &str, event: &'static str) -> Result<(), String> {
    app.state::<crate::shortcut_registry::GlobalShortcutRegistry>()
        .bind(
            app,
            sc,
            Arc::new(move |app| {
                let _ = app.emit_to("main", event, ());
            }),
        )
}

fn register_file_desk_shortcut(
    app: &AppHandle,
    managed: &Mutex<String>,
    shortcut: String,
    event: &'static str,
    label: &str,
) -> Result<(), String> {
    let registry = app.state::<crate::shortcut_registry::GlobalShortcutRegistry>();
    let prev = managed.lock().map_err(|e| e.to_string())?.clone();
    if !prev.trim().is_empty() {
        registry.unbind(app, prev.as_str());
    }
    let sc = shortcut.trim().to_string();
    if sc.is_empty() {
        *managed.lock().map_err(|e| e.to_string())? = String::new();
        return Ok(());
    }
    if let Some(reason) = disallowed_file_desk_shortcut(&sc) {
        // 旧键已在上方注销，清空托管状态避免配置与实际生效脱节。
        *managed.lock().map_err(|e| e.to_string())? = String::new();
        return Err(format!("{label}快捷键 “{sc}” 不可用：{reason}"));
    }
    if let Err(e) = bind_file_desk_shortcut(app, &sc, event) {
        // 系统级注册失败（被系统或其他程序占用）：回滚重注册旧键，避免配置与实际生效脱节。
        if !prev.trim().is_empty() {
            if bind_file_desk_shortcut(app, &prev, event).is_ok() {
                crate::append_app_log(&format!("[file-desk] {label}快捷键注册失败，已回滚旧键: {prev}"));
            } else {
                let _ = managed.lock().map_err(|err| err.to_string())?.clear();
            }
        }
        return Err(format!("{label}快捷键 “{sc}” 注册失败: {e}"));
    }
    crate::append_app_log(&format!("[file-desk] {label}快捷键已注册: {sc}"));
    *managed.lock().map_err(|e| e.to_string())? = sc;
    Ok(())
}

#[tauri::command]
pub fn register_file_desk_open_shortcut(
    app: AppHandle,
    state: tauri::State<'_, FileDeskShortcutState>,
    shortcut: String,
) -> Result<(), String> {
    register_file_desk_shortcut(&app, &state.open, shortcut, "file-desk-open-trigger", "打开整理页")
}

#[tauri::command]
pub fn register_file_desk_sweep_shortcut(
    app: AppHandle,
    state: tauri::State<'_, FileDeskShortcutState>,
    shortcut: String,
) -> Result<(), String> {
    register_file_desk_shortcut(&app, &state.sweep, shortcut, "file-desk-sweep-trigger", "收纳当前桌面")
}

// ---------------------------------------------------------------------------
// 路径与原子持久化
// ---------------------------------------------------------------------------

fn desk_data_dir() -> PathBuf {
    dirs::home_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(".ticktask")
        .join("file-desk")
}

fn config_path() -> PathBuf {
    desk_data_dir().join("config.json")
}

fn entries_path() -> PathBuf {
    desk_data_dir().join("entries.json")
}

fn ops_path() -> PathBuf {
    desk_data_dir().join("ops.jsonl")
}

fn trash_buffer_dir() -> PathBuf {
    desk_data_dir().join(".trash-buffer")
}

fn default_storage_dir() -> PathBuf {
    dirs::document_dir()
        .or_else(dirs::home_dir)
        .unwrap_or_else(|| PathBuf::from("."))
        .join("Tacco文件整理")
}

fn desktop_dir() -> Option<PathBuf> {
    dirs::desktop_dir()
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn atomic_write(path: &Path, bytes: &[u8]) -> io::Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let tmp = path.with_extension(format!("tmp-{}", std::process::id()));
    {
        let mut f = File::create(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
    }
    fs::rename(&tmp, path)?;
    Ok(())
}

fn load_config() -> DeskConfig {
    let mut cfg = fs::read(config_path())
        .ok()
        .and_then(|b| serde_json::from_slice::<DeskConfig>(&b).ok())
        .unwrap_or_default();
    // 确保系统分组恒在，兼容旧配置
    for g in [
        (GROUP_ALL, "全部"),
        (GROUP_UNGROUPED, "未分组"),
    ] {
        if !cfg.groups.iter().any(|x| x.id == g.0) {
            cfg.groups.push(DeskGroup {
                id: g.0.into(),
                name: g.1.into(),
                system: true,
            });
        }
    }
    if cfg.dir.trim().is_empty() {
        cfg.dir = default_storage_dir().to_string_lossy().into_owned();
    }
    // 自愈历史配置中 `D:Folder` 这类缺根反斜杠的盘符路径。
    cfg.dir = normalize_win_drive(&cfg.dir);
    if !matches!(cfg.schedule_mode.as_str(), "realtime" | "interval" | "daily") {
        cfg.schedule_mode = default_schedule_mode();
    }
    cfg.interval_secs = cfg.interval_secs.clamp(60, 86400);
    cfg.daily_times = normalize_daily_times(&cfg.daily_times);
    if cfg.daily_times.is_empty() {
        cfg.daily_times.push("18:00".into());
    }
    cfg
}

fn normalize_daily_times(times: &[String]) -> Vec<String> {
    let mut out: Vec<String> = times.iter()
        .filter_map(|s| {
            let t = s.trim();
            let mut it = t.split(':');
            let h = it.next()?.parse::<u32>().ok()?;
            let m = it.next()?.parse::<u32>().ok()?;
            if it.next().is_some() || h > 23 || m > 59 { return None; }
            Some(format!("{h:02}:{m:02}"))
        })
        .collect();
    out.sort();
    out.dedup();
    out
}

/// 返回本地时间 (YYYY-MM-DD, HH:MM, 秒)。定时节点必须按用户所在地时区判定。
fn local_now_hms() -> (String, String, u32) {
    #[cfg(windows)]
    {
        use windows::Win32::System::SystemInformation::GetLocalTime;
        let st = unsafe { GetLocalTime() };
        return (
            format!("{:04}-{:02}-{:02}", st.wYear, st.wMonth, st.wDay),
            format!("{:02}:{:02}", st.wHour, st.wMinute),
            st.wSecond as u32,
        );
    }
    #[cfg(not(windows))]
    {
        // macOS:用 POSIX localtime_r 取系统本地时区(含夏令时),不再按 UTC 判定每日节点。
        #[cfg(target_os = "macos")]
        {
            let t = now_secs() as libc::time_t;
            let mut tm: libc::tm = unsafe { std::mem::zeroed() };
            if !unsafe { libc::localtime_r(&t, &mut tm) }.is_null() {
                return (
                    format!(
                        "{:04}-{:02}-{:02}",
                        tm.tm_year + 1900,
                        tm.tm_mon + 1,
                        tm.tm_mday
                    ),
                    format!("{:02}:{:02}", tm.tm_hour, tm.tm_min),
                    tm.tm_sec as u32,
                );
            }
        }
        // 其他平台 / macOS localtime_r 失败时的 UTC 兜底。
        let secs = now_secs();
        let (y, m, d) = civil_from_days(secs / 86400);
        let rem = secs % 86400;
        (
            format!("{y:04}-{m:02}-{d:02}"),
            format!("{:02}:{:02}", rem / 3600, (rem % 3600) / 60),
            (rem % 60) as u32,
        )
    }
}

fn local_day_slot() -> (String, String) {
    let (day, slot, _) = local_now_hms();
    (day, slot)
}

/// Unix 天数 -> 公历年月日（1970-01-01 = 0）。
#[cfg(not(windows))]
fn civil_from_days(z: u64) -> (u32, u32, u32) {
    let z = (z as i64) + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = (z - era * 146097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = if m <= 2 { y + 1 } else { y };
    (y as u32, m as u32, d as u32)
}

fn save_config(cfg: &DeskConfig) {
    if let Ok(bytes) = serde_json::to_vec_pretty(cfg) {
        let _ = atomic_write(&config_path(), &bytes);
    }
}

fn load_entries() -> Vec<DeskEntry> {
    let mut entries: Vec<DeskEntry> = fs::read(entries_path())
        .ok()
        .and_then(|b| serde_json::from_slice::<Vec<DeskEntry>>(&b).ok())
        .unwrap_or_default();
    // 自愈历史坏路径：`D:TickTask\桌面文件整理\xx.jpg` 缺根反斜杠，Rust 视作相对路径，
    // 文件曾被真实移到「进程工作目录\TickTask\桌面文件整理\」下，而 stored 仍记为盘符相对路径，
    // 导致双击报「打开文件失败，系统返回 2」(SE_ERR_FNF)、拖出报「所选文件已不存在」。
    let cfg_dir = storage_dir_of(&load_config());
    let mut bases = vec![cfg_dir.clone(), default_storage_dir()];
    if let Some(d) = desktop_dir() { bases.push(d); }
    if let Ok(c) = std::env::current_dir() { bases.push(c); }
    // 双击 exe 启动时 cwd 不确定；从 exe 目录逐级向上回溯，定位历史相对路径落点
    // （如 src-tauri\target\debug 向上两级到 src-tauri\TickTask\桌面文件整理\）。
    if let Ok(exe) = std::env::current_exe() {
        let mut p = exe.parent().map(|x| x.to_path_buf());
        for _ in 0..6 {
            match p {
                Some(dir) => {
                    bases.push(dir.clone());
                    p = dir.parent().map(|x| x.to_path_buf());
                }
                None => break,
            }
        }
    }
    let mut changed = false;
    for e in &mut entries {
        // 提取盘符相对部分（如 TickTask\桌面文件整理\测试图盘1.jpg），用于在候选 base 下还原真实位置。
        let rel = {
            let b = e.stored.as_bytes();
            if b.len() > 2 && b[0].is_ascii_alphabetic() && b[1] == b':'
                && b[2] != b'\\' && b[2] != b'/'
            {
                Some(e.stored[2..].trim_start_matches(['\\', '/']).to_string())
            } else {
                None
            }
        };
        let fixed = normalize_win_drive(&e.stored);
        if fixed != e.stored {
            e.stored = fixed;
            changed = true;
        }
        if !Path::new(&e.stored).exists() {
            'search: for base in &bases {
                let mut cands = Vec::new();
                if let Some(ref r) = rel { cands.push(base.join(r)); }
                cands.push(base.join(&e.name));
                for cand in cands {
                    if cand.exists() {
                        // 若真实文件散落在「工作目录\TickTask\...」等历史错误位置，顺手迁回当前收纳目录。
                        let target = cfg_dir.join(&e.name);
                        let final_path = if cand != target && !target.exists() && cfg_dir.exists() {
                            match fs::rename(&cand, &target) {
                                Ok(()) => target,
                                Err(err) => {
                                    crate::append_app_log(&format!(
                                        "[file-desk] 自愈迁移回收纳目录失败: {err}"
                                    ));
                                    cand
                                }
                            }
                        } else {
                            cand
                        };
                        crate::append_app_log(&format!(
                            "[file-desk] 自愈失效路径: {} -> {}", e.stored, final_path.display()
                        ));
                        e.stored = final_path.to_string_lossy().into_owned();
                        changed = true;
                        break 'search;
                    }
                }
            }
            if !Path::new(&e.stored).exists() {
                crate::append_app_log(&format!(
                    "[file-desk] 自愈未找到实体: stored={} origin={}", e.stored, e.origin
                ));
            }
        }
    }
    if changed {
        save_entries(&entries);
    }
    entries
}

/// 自愈：同一真实文件（按 stored）只保留一条；并修复旧版本 new_id 碰撞产生的重复 id。
fn dedup_entries(entries: &mut Vec<DeskEntry>) {
    let mut seen = HashSet::new();
    entries.retain(|e| seen.insert(e.stored.clone()));
    let mut ids = HashSet::new();
    for e in entries.iter_mut() {
        while !ids.insert(e.id.clone()) {
            e.id = new_id();
        }
    }
}

fn save_entries(entries: &[DeskEntry]) {
    let mut cleaned = entries.to_vec();
    dedup_entries(&mut cleaned);
    if let Ok(bytes) = serde_json::to_vec_pretty(&cleaned) {
        let _ = atomic_write(&entries_path(), &bytes);
    }
}

fn append_op(op: &DeskOp) {
    if let Ok(line) = serde_json::to_string(op) {
        if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(ops_path()) {
            let _ = writeln!(f, "{line}");
        }
    }
}

fn load_ops() -> Vec<DeskOp> {
    fs::read_to_string(ops_path())
        .unwrap_or_default()
        .lines()
        .filter_map(|l| serde_json::from_str::<DeskOp>(l).ok())
        .collect()
}

fn emit_changed(app: &AppHandle) {
    let _ = app.emit(CHANGED_EVENT, ());
}

fn new_id() -> String {
    let seq = ID_SEQ.fetch_add(1, Ordering::Relaxed);
    format!("{:x}-{:x}-{:x}", now_secs(), std::process::id(), seq)
}

fn hhmm() -> String {
    let secs = now_secs() % 86400;
    format!("{:02}:{:02}", secs / 3600, (secs % 3600) / 60)
}

// ---------------------------------------------------------------------------
// 文件分类、校验与安全移动
// ---------------------------------------------------------------------------

fn kind_of(path: &Path) -> &'static str {
    // 目录优先判定，避免「v1.0」这类带点的文件夹被误判为其他类型
    if path.is_dir() {
        return "folder";
    }
    let ext = path.extension().and_then(|s| s.to_str()).unwrap_or("").to_ascii_lowercase();
    match ext.as_str() {
        "doc" | "docx" | "rtf" | "odt" | "txt" | "md" | "wps" => "doc",
        "xls" | "xlsx" | "csv" | "ods" | "et" => "sheet",
        "pdf" => "pdf",
        "png" | "jpg" | "jpeg" | "gif" | "bmp" | "webp" | "heic" | "svg" => "img",
        "zip" | "rar" | "7z" | "tar" | "gz" => "zip",
        "lnk" | "url" => "app",
        "" => "folder",
        _ => "other",
    }
}

fn is_partial_or_temp(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower.starts_with("~$")
        || lower.starts_with(".tacco-part-")
        || lower == "desktop.ini"
        || lower == ".ds_store"
        || lower.ends_with(".crdownload")
        || lower.ends_with(".part")
        || lower.ends_with(".partial")
        || lower.ends_with(".tmp")
        || lower.ends_with(".download")
}

fn is_shortcut(path: &Path) -> bool {
    matches!(kind_of(path), "app")
}

fn validate_name(name: &str) -> Result<(), String> {
    let s = name.trim();
    if s.is_empty() || s.len() > 200 {
        return Err("文件名不能为空或超过 200 字符".into());
    }
    if s.chars().any(|c| matches!(c, '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|')) {
        return Err("文件名包含非法字符".into());
    }
    let stem = s.split('.').next().unwrap_or("");
    if matches!(
        stem.to_ascii_uppercase().as_str(),
        "CON" | "PRN" | "AUX" | "NUL" | "COM1" | "COM2" | "COM3" | "COM4" | "COM5"
            | "COM6" | "COM7" | "COM8" | "COM9" | "LPT1" | "LPT2" | "LPT3" | "LPT4"
            | "LPT5" | "LPT6" | "LPT7" | "LPT8" | "LPT9"
    ) {
        return Err("文件名使用了系统保留名称".into());
    }
    Ok(())
}

fn unique_path(dir: &Path, name: &str) -> PathBuf {
    let candidate = dir.join(name);
    if !candidate.exists() {
        return candidate;
    }
    let dot = name.rfind('.');
    let (stem, ext) = match dot {
        Some(i) if i > 0 => (&name[..i], &name[i..]),
        _ => (name, ""),
    };
    let mut n = 2;
    loop {
        let cand = dir.join(format!("{stem} ({n}){ext}"));
        if !cand.exists() {
            return cand;
        }
        n += 1;
    }
}

fn same_volume(a: &Path, b: &Path) -> bool {
    #[cfg(windows)]
    {
        let ra = a.as_os_str().to_string_lossy().to_ascii_lowercase();
        let rb = b.as_os_str().to_string_lossy().to_ascii_lowercase();
        let pa: Vec<char> = ra.chars().collect();
        let pb: Vec<char> = rb.chars().collect();
        return pa.len() > 1 && pb.len() > 1 && pa[0] == pb[0] && pa[1] == ':' && pb[1] == ':';
    }
    #[cfg(not(windows))]
    {
        use std::os::unix::fs::MetadataExt;
        match (fs::metadata(a), fs::metadata(b)) {
            (Ok(ma), Ok(mb)) => ma.dev() == mb.dev(),
            _ => false,
        }
    }
}

fn fnv_hash_file(path: &Path) -> io::Result<u64> {
    let mut f = File::open(path)?;
    let mut buf = [0u8; 65536];
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    loop {
        let n = f.read(&mut buf)?;
        if n == 0 {
            break;
        }
        for &b in &buf[..n] {
            hash ^= b as u64;
            hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
        }
    }
    Ok(hash)
}

/// 占用退避：15s → 30s → 60s 封顶，避免频繁探测与跨卷复制。
fn retry_backoff(fails: u32) -> Duration {
    Duration::from_secs(RETRY_BASE_SECS.saturating_mul(1u64 << fails.min(RETRY_MAX_FACTOR)))
}

/// 移动前预判文件是否被其他程序占用（一次 CreateFile，不做任何复制）。
/// 目录不能按文件方式写打开，跳过预判；占用时由调用方退避重试，避免反复触发跨卷复制。
fn is_file_locked(path: &Path) -> bool {
    if path.is_dir() {
        return false;
    }
    OpenOptions::new().read(true).write(true).open(path).is_err()
}

/// 递归统计目录内所有文件总字节（含子目录，带上限保护避免超大目录阻塞 watcher）。
fn dir_size(path: &Path) -> u64 {
    let mut total = 0u64;
    let mut stack = vec![path.to_path_buf()];
    let mut visited = 0usize;
    while let Some(dir) = stack.pop() {
        if visited >= 20000 {
            break;
        }
        if let Ok(rd) = fs::read_dir(&dir) {
            for item in rd.flatten() {
                visited += 1;
                let Ok(ft) = item.file_type() else { continue };
                if ft.is_symlink() {
                    continue;
                }
                let p = item.path();
                if ft.is_dir() {
                    stack.push(p);
                } else if let Ok(md) = item.metadata() {
                    total = total.saturating_add(md.len());
                }
            }
        }
    }
    total
}

/// 跨卷递归复制目录树并逐文件校验（大小 + FNV 哈希）。
/// 遇到符号链接 / 联接点（junction）直接报错：避免递归死循环或误删源目录。
fn copy_dir_verified(src: &Path, dst: &Path) -> Result<(), String> {
    fs::create_dir_all(dst).map_err(|e| format!("创建目标文件夹失败: {e}"))?;
    let rd = fs::read_dir(src).map_err(|e| format!("读取源文件夹失败: {e}"))?;
    for item in rd.flatten() {
        let name = item.file_name();
        let ft = item.file_type().map_err(|e| format!("读取文件类型失败: {e}"))?;
        if ft.is_symlink() {
            return Err(format!("文件夹包含符号链接/联接点「{}」，为防数据风险已跳过", name.to_string_lossy()));
        }
        let sp = item.path();
        let dp = dst.join(&name);
        if ft.is_dir() {
            copy_dir_verified(&sp, &dp)?;
            continue;
        }
        if is_partial_or_temp(&name.to_string_lossy()) {
            continue;
        }
        let mut reader = File::open(&sp).map_err(|e| format!("读取「{}」失败: {e}", name.to_string_lossy()))?;
        let mut writer = File::create(&dp).map_err(|e| format!("写入「{}」失败: {e}", name.to_string_lossy()))?;
        io::copy(&mut reader, &mut writer).map_err(|e| format!("复制「{}」失败: {e}", name.to_string_lossy()))?;
        writer.sync_all().map_err(|e| format!("落盘「{}」失败: {e}", name.to_string_lossy()))?;
        drop(writer);
        drop(reader);
        let sa = fs::metadata(&sp).map_err(|e| e.to_string())?.len();
        let sb = fs::metadata(&dp).map_err(|e| e.to_string())?.len();
        if sa != sb || fnv_hash_file(&sp).map_err(|e| e.to_string())? != fnv_hash_file(&dp).map_err(|e| e.to_string())? {
            return Err(format!("「{}」复制校验不一致，已保留源文件夹", name.to_string_lossy()));
        }
    }
    Ok(())
}

/// 同卷原子 rename；跨卷走「目标临时文件 → 流式复制 → 校验 → 原子改名 → 删源」。
/// 目录：同卷直接 rename 整棵树；跨卷递归复制并逐文件校验，全部成功后才删源目录。
fn safe_move(src: &Path, dst: &Path) -> Result<(), String> {
    if src == dst {
        return Ok(());
    }
    if same_volume(src, dst) {
        // 同卷优先原子 rename；失败通常是文件被程序占用，直接返回让 watcher 稍后重试，
        // 不落进跨卷复制分支（否则会白复制大文件，且删源仍会失败）。
        return fs::rename(src, dst).map_err(|e| format!("移动失败（文件可能被占用）: {e}"));
    }
    let is_dir = src.is_dir();
    let tmp = dst.with_file_name(format!(".tacco-part-{}-{}", if is_dir { "dir" } else { "file" }, new_id()));
    let result = (|| -> Result<(), String> {
        if is_dir {
            copy_dir_verified(src, &tmp)?;
            let final_dst = unique_path(dst.parent().unwrap_or(dst), dst.file_name().and_then(|s| s.to_str()).unwrap_or(""));
            fs::rename(&tmp, &final_dst).map_err(|e| format!("原子改名失败: {e}"))?;
            fs::remove_dir_all(src).map_err(|e| format!("删除源文件夹失败（内容已完整迁移）: {e}"))?;
            return Ok(());
        }
        let mut reader = File::open(src).map_err(|e| format!("读取源文件失败: {e}"))?;
        let mut writer = File::create(&tmp).map_err(|e| format!("创建临时文件失败: {e}"))?;
        io::copy(&mut reader, &mut writer).map_err(|e| format!("复制失败: {e}"))?;
        writer.sync_all().map_err(|e| format!("落盘失败: {e}"))?;
        drop(writer);
        drop(reader);
        let sa = fs::metadata(src).map_err(|e| e.to_string())?.len();
        let sb = fs::metadata(&tmp).map_err(|e| e.to_string())?.len();
        if sa != sb || fnv_hash_file(src).map_err(|e| e.to_string())? != fnv_hash_file(&tmp).map_err(|e| e.to_string())? {
            return Err("复制校验不一致，已保留源文件".into());
        }
        // 调用方已确保 dst 不存在；若并发出现同名，用自动编号避免覆盖
        let final_dst = unique_path(dst.parent().unwrap_or(dst), dst.file_name().and_then(|s| s.to_str()).unwrap_or(""));
        fs::rename(&tmp, &final_dst).map_err(|e| format!("原子改名失败: {e}"))?;
        fs::remove_file(src).map_err(|e| format!("删除源文件失败: {e}"))?;
        Ok(())
    })();
    if result.is_err() {
        if tmp.is_dir() {
            let _ = fs::remove_dir_all(&tmp);
        } else {
            let _ = fs::remove_file(&tmp);
        }
    }
    result
}

/// 校验用户自定义收纳目录：禁桌面自身/子目录/父目录、盘符根、系统目录、掉线网络盘。
/// 修复 `D:Folder` → `D:\Folder`（Windows 盘符后缺反斜杠会被 Rust 视为相对路径）。
fn normalize_win_drive(s: &str) -> String {
    let b = s.as_bytes();
    if b.len() >= 2 && b[0].is_ascii_alphabetic() && b[1] == b':'
        && (b.len() == 2 || (b[2] != b'\\' && b[2] != b'/'))
    {
        format!("{}\\{}", &s[..2], &s[2..])
    } else {
        s.to_string()
    }
}

fn validate_storage_dir(path: &Path) -> Result<PathBuf, String> {
    let fixed = normalize_win_drive(&path.to_string_lossy());
    let path = Path::new(&fixed);
    let abs = if path.is_absolute() {
        path.to_path_buf()
    } else {
        std::env::current_dir().map_err(|e| e.to_string())?.join(path)
    };
    let mut parts: Vec<String> = Vec::new();
    for c in abs.components() {
        match c {
            std::path::Component::ParentDir => {
                parts.pop().ok_or_else(|| "路径越界".to_string())?;
            }
            std::path::Component::Normal(s) => parts.push(s.to_string_lossy().into_owned()),
            std::path::Component::Prefix(p) => parts.push(p.as_os_str().to_string_lossy().into_owned()),
            std::path::Component::RootDir => {}
            std::path::Component::CurDir => {}
        }
    }
    let clean = if parts.len() == 1 && parts[0].len() == 2 && parts[0].ends_with(':') {
        return Err("不能选择盘符根目录".into());
    } else {
        let mut p = PathBuf::new();
        for (i, part) in parts.into_iter().enumerate() {
            // 盘符前缀必须带根反斜杠，否则 PathBuf::push("D:") + push("TickTask")
            // 会得到相对路径 `D:TickTask`（曾导致 config.dir 与 stored 路径损坏）。
            if i == 0 && part.len() == 2 && part.ends_with(':') {
                p.push(format!("{part}\\"));
            } else {
                p.push(part);
            }
        }
        p
    };
    if let Some(desktop) = desktop_dir() {
        if clean == desktop || clean.starts_with(&desktop) || desktop.starts_with(&clean) {
            return Err("收纳目录不能是桌面本身、桌面子目录或桌面父目录".into());
        }
    }
    if let Some(home) = dirs::home_dir() {
        if clean == home {
            return Err("不能选择用户主目录".into());
        }
    }
    fs::create_dir_all(&clean).map_err(|e| format!("无法创建目录: {e}"))?;
    let probe = clean.join(format!(".tacco-probe-{}", now_secs()));
    File::create(&probe).map_err(|e| format!("目录不可写: {e}"))?;
    let _ = fs::remove_file(&probe);
    Ok(clean)
}

fn file_mtime_ms(path: &Path) -> u64 {
    fs::metadata(path)
        .ok()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn entry_from_path(path: &Path, origin: Option<&Path>, group_id: &str, shadow: bool) -> DeskEntry {
    let name = path.file_name().and_then(|s| s.to_str()).unwrap_or("").to_string();
    let size = if path.is_dir() {
        dir_size(path)
    } else {
        fs::metadata(path).map(|m| m.len()).unwrap_or(0)
    };
    DeskEntry {
        id: new_id(),
        name: name.clone(),
        kind: kind_of(path).to_string(),
        size,
        time: hhmm(),
        group_id: group_id.to_string(),
        origin: origin.unwrap_or(path).to_string_lossy().into_owned(),
        stored: path.to_string_lossy().into_owned(),
        mapped: false,
        shadow,
        state: "done".into(),
        thumb: None,
    }
}

fn storage_dir_of(cfg: &DeskConfig) -> PathBuf {
    PathBuf::from(&cfg.dir)
}

// ---------------------------------------------------------------------------
// 启动自愈与桌面 watcher
// ---------------------------------------------------------------------------

fn recover_pending() {
    let ops = load_ops();
    for op in ops.iter().filter(|o| o.status == "pending") {
        if let Some(tmp) = op.tmp.as_deref() {
            let tmp = Path::new(tmp);
            let src = Path::new(&op.origin);
            let dst = Path::new(&op.stored);
            if tmp.exists() && src.exists() && !dst.exists() {
                if fs::rename(tmp, dst).is_ok() {
                    let _ = fs::remove_file(src);
                    let mut done = op.clone();
                    done.status = "done".into();
                    done.tmp = None;
                    append_op(&done);
                    continue;
                }
            }
            let _ = fs::remove_file(tmp);
        }
        let mut failed = op.clone();
        failed.status = "failed".into();
        append_op(&failed);
    }
}

fn days_in_month(year: u32, month: u32) -> u32 {
    match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 => if year % 4 == 0 && (year % 100 != 0 || year % 400 == 0) { 29 } else { 28 },
        _ => 30,
    }
}

fn prev_day_str(day: &str) -> String {
    let p: Vec<u32> = day.split('-').filter_map(|s| s.parse().ok()).collect();
    if p.len() != 3 { return day.into(); }
    let (mut y, mut m, mut d) = (p[0], p[1], p[2]);
    if d > 1 { d -= 1; }
    else if m > 1 { m -= 1; d = days_in_month(y, m); }
    else { y -= 1; m = 12; d = 31; }
    format!("{y:04}-{m:02}-{d:02}")
}

const DAILY_DUE_TOLERANCE_SECS: u64 = 90;

/// 把 "YYYY-MM-DD HH:MM" 的本地时间转为 Unix 秒（用当前本地时区偏移推算）。
fn local_epoch_of_key(key: &str) -> Option<u64> {
    fn naive_secs(date: &str, hms: &str) -> Option<u64> {
        let p: Vec<u32> = date.split('-').filter_map(|s| s.parse().ok()).collect();
        let t: Vec<u32> = hms.split(':').filter_map(|s| s.parse().ok()).collect();
        if p.len() != 3 || (t.len() != 2 && t.len() != 3) || p[1] < 1 || p[1] > 12
            || t[0] > 23 || t[1] > 59 || (t.len() == 3 && t[2] > 59)
        {
            return None;
        }
        let (y, m, d) = (p[0], p[1], p[2]);
        if d < 1 || d > days_in_month(y, m) { return None; }
        let mut days = 0u64;
        for yy in 1970..y as u64 {
            days += if yy % 4 == 0 && (yy % 100 != 0 || yy % 400 == 0) { 366 } else { 365 };
        }
        for mm in 1..m {
            days += days_in_month(y, mm) as u64;
        }
        Some((days + d as u64 - 1) * 86400
            + t[0] as u64 * 3600 + t[1] as u64 * 60 + if t.len() == 3 { t[2] as u64 } else { 0 })
    }
    let (day, slot, sec) = local_now_hms();
    let now_local_naive = naive_secs(&day, &format!("{slot}:{sec:02}"))?;
    // 东八区 offset = +28800：epoch = 本地时间按 UTC 解读的秒数 - offset
    let offset = (now_local_naive as i64) - (now_secs() as i64);
    let (d, t) = key.split_once(' ')?;
    let secs = (naive_secs(d, t)? as i64) - offset;
    if secs < 0 { None } else { Some(secs as u64) }
}

/// 当前时刻正好到达某个每日节点（允许 90 秒容差，覆盖 tick 抖动）。
/// 只在节点真正到点时触发，不会因「已经过去的节点」在普通 tick 中反复触发。
fn daily_due_now(cfg: &DeskConfig) -> Option<String> {
    if cfg.daily_times.is_empty() { return None; }
    let (day, _) = local_day_slot();
    let now = now_secs();
    let mut best: Option<(u64, String)> = None;
    for t in &cfg.daily_times {
        let key = format!("{day} {t}");
        if cfg.last_daily_fire == key { continue; }
        if let Some(fire) = local_epoch_of_key(&key) {
            if now >= fire && now - fire <= DAILY_DUE_TOLERANCE_SECS
                && best.as_ref().map(|(s, _)| fire > *s).unwrap_or(true)
            {
                best = Some((fire, key));
            }
        }
    }
    best.map(|(_, k)| k)
}

/// 仅在启动/唤醒（tick 间隔 >10 秒）时调用：补做最近一个「已错过」的每日节点。
/// 回溯最近 2 天覆盖关机/休眠跨天；配合 last_daily_fire 去重，保证每个错过节点只补做一次。
fn daily_catch_up_due(cfg: &DeskConfig) -> Option<String> {
    if !cfg.catch_up || cfg.daily_times.is_empty() { return None; }
    let (day, slot) = local_day_slot();
    let day1 = prev_day_str(&day);
    let day2 = prev_day_str(&day1);
    let now = now_secs();
    let mut best: Option<(u64, String)> = None;
    for (d, back) in [(&day, 0u8), (&day1, 1), (&day2, 2)] {
        for t in &cfg.daily_times {
            if back > 0 || t.as_str() < slot.as_str() {
                let key = format!("{d} {t}");
                if cfg.last_daily_fire == key { continue; }
                if let Some(fire) = local_epoch_of_key(&key) {
                    // 90 秒容差内的节点归 daily_due_now 处理，避免重复触发
                    if now >= fire + DAILY_DUE_TOLERANCE_SECS
                        && best.as_ref().map(|(s, _)| fire > *s).unwrap_or(true)
                    {
                        best = Some((fire, key));
                    }
                }
            }
        }
    }
    best.map(|(_, k)| k)
}

pub fn start_watcher(app: AppHandle) {
    if WATCHER_ON.swap(true, Ordering::SeqCst) {
        return;
    }
    recover_pending();
    std::thread::spawn(move || {
        loop {
            std::thread::sleep(Duration::from_millis(TICK_MS));
            // catch_unwind 兜底：任何意外 panic 都不能让 watcher 线程永久死亡
            // （此前静默停摆导致自动收纳完全不生效，且无任何日志）。
            if std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| tick(&app))).is_err() {
                crate::append_app_log("[file-desk] watcher tick 异常，已自动恢复继续运行");
            }
        }
    });
}

fn tick(app: &AppHandle) {
    let desktop = match desktop_dir() {
        Some(d) => d,
        None => return,
    };
    // try_lock 避免后台 watcher 因某个命令长期持锁而永久阻塞，心跳可继续输出定位。
    let mut rt = match runtime().try_lock() {
        Ok(g) => g,
        Err(_) => return,
    };
    // 删除缓冲超过 5 秒即真正移入系统回收站（无需等下一次删除操作）
    if !rt.trash.is_empty() {
        flush_expired_trash(&mut rt);
    }
    let now_instant = Instant::now();
    let now_secs_v = now_secs();

    // 主窗可见性改由主线程异步刷新原子值，彻底避免后台线程同步等待主线程 dispatcher。
    if now_instant.duration_since(rt.last_visible_probe) >= Duration::from_secs(VISIBLE_PROBE_SECS) {
        rt.last_visible_probe = now_instant;
        let a = app.clone();
        let _ = app.run_on_main_thread(move || {
            let vis = a.get_webview_window("main")
                .and_then(|w| w.is_visible().ok())
                .unwrap_or(false);
            MAIN_VISIBLE.store(vis, Ordering::Relaxed);
        });
    }
    // 生命周期：仅在「开关开 && 主窗可见 && 未暂停 && 模式非 off」时接管。
    let active = rt.config.enabled
        && rt.config.mode != "off"
        && MAIN_VISIBLE.load(Ordering::Relaxed)
        && rt.config.paused_until <= now_secs_v;

    // 每 60 秒心跳：证明 watcher 存活并暴露当前计划/过滤状态，便于排查「未收纳」。
    if now_instant.duration_since(rt.last_heartbeat) >= Duration::from_secs(HEARTBEAT_SECS) {
        rt.last_heartbeat = now_instant;
        crate::append_app_log(&format!(
            "[file-desk] watcher 心跳 active={} mode={} plan={} interval={}s daily={:?} baseline={} seen={} suppressed={}",
            active, rt.config.mode, rt.config.schedule_mode, rt.config.interval_secs,
            rt.config.daily_times, rt.baseline.len(), rt.seen.len(), rt.suppressed.len()
        ));
    }

    let tick_gap = now_instant.duration_since(rt.last_tick);
    rt.last_tick = now_instant;

    if !active {
        // 停用时刷新基线，恢复后不把期间存量当成新文件全吞。
        if let Ok(rd) = fs::read_dir(&desktop) {
            rt.baseline = rd
                .flatten()
                .filter_map(|e| e.file_name().to_str().map(|s| s.to_string()))
                .collect();
        }
        rt.seen.clear();
        rt.initialized = true;
        return;
    }

    // 休眠唤醒 / 时间跳变 / 启动首个 active tick：重置基线，防止存量被误判为新增一次全吞。
    let resumed = rt.pending_startup_catch_up || tick_gap > Duration::from_secs(10);
    rt.pending_startup_catch_up = false;
    if resumed {
        rt.baseline.clear();
        rt.seen.clear();
        rt.initialized = false;
    }

    // 计划门控：realtime 每轮扫描；interval 到点触发一次；daily 仅在真实节点到点，
    // 或启动/唤醒时按 catch_up 补做最近一个错过节点。
    // 触发后开一个 quiet_secs+2 秒的「稳定判定窗口」，让窗口内多轮 tick 累积 seen，
    // 从而复用写入完成静默期、占用预判与退避等全部安全边界。
    let plan = rt.config.schedule_mode.clone();
    let mut triggered = false;
    let mut cutoff: Option<u64> = None;
    if plan == "interval" {
        if now_secs_v.saturating_sub(rt.last_plan_scan_secs) >= rt.config.interval_secs {
            triggered = true;
        }
    } else if plan == "daily" {
        if let Some(key) = daily_due_now(&rt.config) {
            rt.config.last_daily_fire = key.clone();
            save_config(&rt.config);
            triggered = true;
            crate::append_app_log(&format!("[file-desk] 每日节点到点扫描 key={key}"));
        } else if resumed {
            if let Some(key) = daily_catch_up_due(&rt.config) {
                rt.config.last_daily_fire = key.clone();
                save_config(&rt.config);
                // 补做只收纳节点之前已在桌面的文件，节点之后新保存的文件留到下一真实节点
                cutoff = local_epoch_of_key(&key)
                    .map(|s| s + rt.config.quiet_secs.max(1) + PLAN_WINDOW_EXTRA_SECS);
                triggered = true;
                crate::append_app_log(&format!("[file-desk] 每日节点补做扫描 key={key} cutoff={cutoff:?}"));
            }
        }
    }
    let in_window = now_instant < rt.plan_window_until;
    if triggered {
        rt.baseline.clear();
        rt.plan_window_until = now_instant + Duration::from_secs(rt.config.quiet_secs.max(1) + PLAN_WINDOW_EXTRA_SECS);
        rt.plan_cutoff_secs = cutoff;
        rt.last_plan_scan_secs = now_secs_v;
        crate::append_app_log(&format!("[file-desk] 计划触发扫描 plan={} interval={}s", plan, rt.config.interval_secs));
    }
    if plan != "realtime" && !triggered && !in_window {
        return; // 非扫描时刻完全不枚举桌面，真正降低设备负载
    }

    let entries = match fs::read_dir(&desktop) {
        Ok(rd) => rd,
        Err(_) => return,
    };
    let mut current = HashSet::new();
    let mut new_names = Vec::new();
    for item in entries.flatten().take(MAX_DESKTOP_ENTRIES) {
        let name = match item.file_name().to_str() {
            Some(s) => s.to_string(),
            None => continue,
        };
        current.insert(name.clone());
        if !rt.initialized || rt.baseline.contains(&name) {
            continue;
        }
        // 补做模式：节点之后才出现的文件不参与本次补做，留到下一个真实节点
        if let Some(cutoff) = rt.plan_cutoff_secs {
            if let Ok(mtime) = item.metadata().and_then(|m| m.modified()) {
                if let Ok(d) = mtime.duration_since(UNIX_EPOCH) {
                    if d.as_secs() > cutoff {
                        continue;
                    }
                }
            }
        }
        // 已收纳文件的同路径回流短时抑制（防止「另存即打开」循环搬运）
        if rt.suppressed.get(&name).map(|t| *t > now_instant).unwrap_or(false) {
            continue;
        }
        let path = item.path();
        if rt.config.exclude_partial && is_partial_or_temp(&name) {
            continue;
        }
        if rt.config.exclude_shortcuts && is_shortcut(&path) {
            continue;
        }
        let is_dir = item.file_type().map(|t| t.is_dir()).unwrap_or(false);
        if is_dir && !rt.config.take_folders {
            continue;
        }
        let size = item.metadata().map(|m| m.len()).unwrap_or(0);
        let mtime = file_mtime_ms(&path);
        let ready = match rt.seen.get(&name) {
            Some(s) => {
                let s = s.clone();
                if s.size == size && s.mtime_ms == mtime {
                    // 退避期内不重复探测，避免被占用文件每轮触发 CreateFile / 跨卷复制
                    if s.retry_at.map(|t| now_instant < t).unwrap_or(false) {
                        false
                    } else if now_instant.duration_since(s.first_seen) < Duration::from_secs(rt.config.quiet_secs) {
                        false
                    } else if is_file_locked(&path) {
                        // 移动前预判占用：只做一次无副作用打开，不写 ops.jsonl、不复制文件
                        rt.seen.insert(name.clone(), SeenState {
                            size, mtime_ms: mtime, first_seen: s.first_seen,
                            retry_at: Some(now_instant + retry_backoff(s.fails)),
                            fails: (s.fails + 1).min(RETRY_MAX_FACTOR),
                        });
                        false
                    } else {
                        true
                    }
                } else {
                    rt.seen.insert(name.clone(), SeenState {
                        size, mtime_ms: mtime, first_seen: now_instant,
                        retry_at: None, fails: 0,
                    });
                    false
                }
            }
            None => {
                rt.seen.insert(name.clone(), SeenState {
                    size, mtime_ms: mtime, first_seen: now_instant,
                    retry_at: None, fails: 0,
                });
                false
            }
        };
        if ready {
            new_names.push((name, path));
        }
    }
    if now_instant >= rt.plan_window_until {
        rt.baseline = current;
        rt.plan_cutoff_secs = None;
    }
    // 计划触发后的稳定判定窗口内保留空 baseline，让 seen 持续累积至 quiet_secs。
    rt.initialized = true;

    if new_names.is_empty() {
        return;
    }

    let mode = rt.config.mode.clone();
    let dir = storage_dir_of(&rt.config);
    let mut changed = false;
    let mut collected = 0usize;
    for (name, path) in new_names {
        rt.seen.remove(&name);
        if mode == "shadow" {
            let origin = path.to_string_lossy().into_owned();
            if rt.entries.iter().any(|e| e.origin == origin) {
                continue;
            }
            rt.suppressed.insert(name.clone(), now_instant + Duration::from_secs(SUPPRESS_SECS));
            let mut e = entry_from_path(&path, Some(&path), GROUP_UNGROUPED, true);
            e.id = new_id();
            rt.entries.insert(0, e);
            changed = true;
            collected += 1;
            continue;
        }
        // auto 模式：物理移动到收纳目录
        if let Err(e) = fs::create_dir_all(&dir) {
            crate::append_app_log(&format!("[file-desk] 创建收纳目录失败: {e}"));
            break;
        }
        let dst = unique_path(&dir, &name);
        let mut op = DeskOp {
            id: new_id(),
            op: "collect".into(),
            origin: path.to_string_lossy().into_owned(),
            stored: dst.to_string_lossy().into_owned(),
            status: "pending".into(),
            ts: now_secs(),
            tmp: None,
        };
        append_op(&op);
        if let Err(e) = safe_move(&path, &dst) {
            op.status = "failed".into();
            append_op(&op);
            crate::append_app_log(&format!("[file-desk] 收纳失败 {name}: {e}"));
            // 退避后重试，不因一次占用而永久漏收；失败时不写 suppressed，否则会卡 60s
            let fails = rt.seen.get(&name).map(|s| s.fails).unwrap_or(0);
            rt.suppressed.remove(&name);
            rt.seen.insert(name.clone(), SeenState {
                size: fs::metadata(&path).map(|m| m.len()).unwrap_or(0),
                mtime_ms: file_mtime_ms(&path),
                first_seen: now_instant,
                retry_at: Some(now_instant + retry_backoff(fails)),
                fails: (fails + 1).min(RETRY_MAX_FACTOR),
            });
            continue;
        }
        op.status = "done".into();
        append_op(&op);
        rt.suppressed.insert(name.clone(), now_instant + Duration::from_secs(SUPPRESS_SECS));
        let entry = entry_from_path(&dst, Some(&path), GROUP_UNGROUPED, false);
        rt.entries.insert(0, entry);
        changed = true;
        collected += 1;
    }
    if changed {
        save_entries(&rt.entries);
        if collected > 0 && mode == "auto" {
            crate::append_app_log(&format!("[file-desk] 自动收纳 {collected} 项"));
        }
    }
    // ★先释放 runtime 锁再发事件，避免与主线程收尾的锁等待形成交叉阻塞。
    drop(rt);
    if changed {
        emit_changed(app);
    }
}

// ---------------------------------------------------------------------------
// 命令实现
// ---------------------------------------------------------------------------

fn persist(rt: &DeskRuntime, app: &AppHandle) {
    save_config(&rt.config);
    save_entries(&rt.entries);
    emit_changed(app);
}

/// 生成图片缩略图 data URL（≤120px PNG，仅用于整理页条目）。
/// image crate 已提升为通用依赖，Windows / macOS 均可用。
fn make_thumb_data_url(p: &Path) -> Option<String> {
    use base64::Engine;
    let meta = fs::metadata(p).ok()?;
    if !meta.is_file() || meta.len() > 20 * 1024 * 1024 {
        return None;
    }
    let img = image::open(p).ok()?;
    let thumb = img.thumbnail(120, 120);
    let mut buf = std::io::Cursor::new(Vec::new());
    thumb.write_to(&mut buf, image::ImageFormat::Png).ok()?;
    let b64 = base64::engine::general_purpose::STANDARD.encode(buf.into_inner());
    Some(format!("data:image/png;base64,{b64}"))
}

/// 按 stored 路径 + 修改时间缓存缩略图，随 get_state 一并下发，避免前端二次 invoke 与渲染竞态。
fn thumb_for_entry(cache: &mut HashMap<String, (u64, String)>, e: &DeskEntry) -> Option<String> {
    if e.kind != "img" || e.stored.is_empty() {
        return None;
    }
    let p = Path::new(&e.stored);
    let meta = fs::metadata(p).ok()?;
    let mtime = meta.modified().ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_nanos() as u64)
        .unwrap_or(0);
    if let Some((cached_mtime, url)) = cache.get(&e.stored) {
        if *cached_mtime == mtime {
            return Some(url.clone());
        }
    }
    let url = make_thumb_data_url(p)?;
    if cache.len() >= 80 {
        cache.clear();
    }
    cache.insert(e.stored.clone(), (mtime, url.clone()));
    Some(url)
}

#[tauri::command]
pub fn file_desk_get_state() -> Result<DeskState, String> {
    let (mut entries, config, recent, desktop, paused, mut thumb_cache) = {
        let rt = runtime().lock().map_err(|e| e.to_string())?;
        (rt.entries.clone(), rt.config.clone(), load_ops().into_iter().rev().take(30).collect(),
         desktop_dir().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default(),
         rt.config.paused_until > now_secs(), rt.thumb_cache.clone())
    };
    let mut generated = 0;
    for e in &mut entries {
        if let Some(url) = thumb_for_entry(&mut thumb_cache, e) {
            e.thumb = Some(url);
            generated += 1;
        }
    }
    if generated > 0 {
        crate::append_app_log(&format!("[file-desk] get_state 附带图片缩略图 {generated} 项"));
    }
    if let Ok(mut rt) = runtime().lock() {
        rt.thumb_cache = thumb_cache;
    }
    Ok(DeskState {
        config,
        entries,
        recent,
        desktop_dir: desktop,
        paused,
    })
}

/// 启用自动收纳 / 切换到自动收纳时立即收纳桌面现有文件，避免「开关开了却没反应、
/// 必须手动点预览计划才生效」。仍遵守安全边界：排除下载中/锁定文件、快捷方式、
/// 文件夹（按配置）、同名不覆盖、逐条 ops.jsonl 记录可撤销。
fn sweep_desktop_on_auto(rt: &mut DeskRuntime, app: &AppHandle) {
    if !rt.config.enabled || rt.config.mode != "auto" || rt.config.paused_until > now_secs() {
        return;
    }
    // 生命周期与 watcher 一致：主窗不可见时不接管（开机自启场景）
    let main_visible = app
        .get_webview_window("main")
        .and_then(|w| w.is_visible().ok())
        .unwrap_or(false);
    if !main_visible {
        return;
    }
    let desktop = match desktop_dir() { Some(d) => d, None => return };
    let dir = storage_dir_of(&rt.config);
    if fs::create_dir_all(&dir).is_err() {
        crate::append_app_log("[file-desk] 创建收纳目录失败，跳过首次收纳");
        return;
    }
    let items: Vec<(String, PathBuf)> = match fs::read_dir(&desktop) {
        Ok(rd) => rd.flatten().take(MAX_DESKTOP_ENTRIES)
            .map(|e| (e.file_name().to_string_lossy().into_owned(), e.path()))
            .collect(),
        Err(_) => return,
    };
    let mut collected = 0usize;
    let mut retry_names: HashSet<String> = HashSet::new();
    for (name, path) in items {
        if is_partial_or_temp(&name) || (rt.config.exclude_shortcuts && is_shortcut(&path)) {
            continue;
        }
        let is_dir = path.is_dir();
        if is_dir && !rt.config.take_folders {
            continue;
        }
        if rt.suppressed.get(&name).map(|t| *t > Instant::now()).unwrap_or(false) {
            continue;
        }
        // 已有同源/同名条目（例如影子模式展示过）不重复建条目
        let origin = path.to_string_lossy().into_owned();
        if rt.entries.iter().any(|e| e.origin == origin || e.name == name) {
            continue;
        }
        // 移动前预判占用：直接跳过，不写 ops.jsonl、不触发跨卷复制；交给 watcher 退避重试
        if is_file_locked(&path) {
            retry_names.insert(name);
            continue;
        }
        let dst = unique_path(&dir, &name);
        let mut op = DeskOp {
            id: new_id(), op: "auto_sweep".into(),
            origin: origin.clone(), stored: dst.to_string_lossy().into_owned(),
            status: "pending".into(), ts: now_secs(), tmp: None,
        };
        append_op(&op);
        if let Err(e) = safe_move(&path, &dst) {
            op.status = "failed".into();
            append_op(&op);
            crate::append_app_log(&format!("[file-desk] 首次自动收纳失败 {name}: {e}"));
            retry_names.insert(name);
            continue;
        }
        op.status = "done".into();
        append_op(&op);
        rt.entries.insert(0, entry_from_path(&dst, Some(Path::new(&origin)), GROUP_UNGROUPED, false));
        rt.suppressed.insert(name, Instant::now() + Duration::from_secs(SUPPRESS_SECS));
        collected += 1;
    }
    if collected > 0 {
        crate::append_app_log(&format!("[file-desk] 启用自动收纳，首次收纳桌面 {collected} 项"));
    }
    // 重置基线，避免 sweep 后残留项在下一 tick 被当作新文件；
    // 但本次因占用失败的文件继续交给 watcher 重试。
    rt.baseline = fs::read_dir(&desktop).ok().map(|rd| rd.flatten()
        .filter_map(|e| e.file_name().to_str().map(|s| s.to_string()))
        .filter(|s| !retry_names.contains(s)).collect())
        .unwrap_or_default();
    rt.seen.clear();
    rt.initialized = true;
    persist(rt, app);
}

#[tauri::command]
pub fn file_desk_set_enabled(enabled: bool, app: AppHandle) -> Result<(), String> {
    let mut rt = runtime().lock().map_err(|e| e.to_string())?;
    rt.config.enabled = enabled;
    rt.baseline.clear();
    rt.seen.clear();
    rt.initialized = false;
    if enabled {
        sweep_desktop_on_auto(&mut rt, &app);
    }
    persist(&rt, &app);
    Ok(())
}

#[tauri::command]
pub fn file_desk_set_mode(mode: String, app: AppHandle) -> Result<(), String> {
    if !matches!(mode.as_str(), "shadow" | "auto" | "off") {
        return Err("无效的接管模式".into());
    }
    let mut rt = runtime().lock().map_err(|e| e.to_string())?;
    rt.config.mode = mode.clone();
    rt.baseline.clear();
    rt.seen.clear();
    rt.initialized = false;
    if mode == "auto" {
        sweep_desktop_on_auto(&mut rt, &app);
    }
    persist(&rt, &app);
    Ok(())
}

/// 设置自动收纳计划：realtime（约 3 秒）/ interval（每隔 N 分钟）/ daily（每日多节点）。
/// catch_up=true 时，错过的每日节点在下次启动/唤醒后补做一次（按节点去重，不重复触发）。
#[tauri::command]
pub fn file_desk_set_schedule(
    mode: String,
    interval_secs: u64,
    daily_times: Vec<String>,
    catch_up: bool,
    app: AppHandle,
) -> Result<(), String> {
    if !matches!(mode.as_str(), "realtime" | "interval" | "daily") {
        return Err("无效的收纳计划".into());
    }
    let mut times = normalize_daily_times(&daily_times);
    if times.is_empty() {
        times.push("18:00".into());
    }
    let mut rt = runtime().lock().map_err(|e| e.to_string())?;
    rt.config.schedule_mode = mode.clone();
    rt.config.interval_secs = interval_secs.clamp(60, 86400);
    rt.config.daily_times = times.clone();
    rt.config.catch_up = catch_up;
    rt.config.last_daily_fire.clear();
    // 切换计划不立即全量吞桌面：interval 从现在开始计时，daily 按节点/补做判定。
    rt.last_plan_scan_secs = now_secs();
    rt.plan_window_until = Instant::now() - Duration::from_secs(1);
    if let Some(d) = desktop_dir() {
        if let Ok(rd) = fs::read_dir(&d) {
            rt.baseline = rd.flatten()
                .filter_map(|e| e.file_name().to_str().map(|s| s.to_string()))
                .collect();
        }
    }
    rt.seen.clear();
    rt.initialized = true;
    crate::append_app_log(&format!(
        "[file-desk] 收纳计划已更新 mode={} interval={}s daily={:?} catch_up={}",
        mode, rt.config.interval_secs, times, catch_up
    ));
    persist(&rt, &app);
    Ok(())
}

/// 更改存放路径并把已收纳文件迁移到新目录。跨盘复制可能耗时，
/// 放到 spawn_blocking 执行，绝不阻塞 Tauri 主线程的 48ms 点击穿透轮询。
#[tauri::command]
pub async fn file_desk_set_dir(path: String, app: AppHandle) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || set_dir_sync(path, &app))
        .await
        .map_err(|e| format!("迁移任务中断: {e}"))?
}

fn set_dir_sync(path: String, app: &AppHandle) -> Result<String, String> {
    let clean = validate_storage_dir(Path::new(&path))?;
    let mut rt = runtime().lock().map_err(|e| e.to_string())?;
    let old_dir = storage_dir_of(&rt.config);
    if clean == old_dir {
        return Ok(rt.config.dir.clone());
    }
    // 事务性迁移：逐条安全移动到新目录；任一条失败则全部回滚并保留原配置，
    // 避免出现「一半文件在旧盘、一半在新盘」而条目路径分叉。
    struct Moved {
        idx: usize,
        src: PathBuf,
        dst: PathBuf,
    }
    let mut moved: Vec<Moved> = Vec::new();
    let mut failed: Vec<String> = Vec::new();
    for (idx, e) in rt.entries.iter().enumerate() {
        if e.shadow {
            continue;
        }
        let src = PathBuf::from(&e.stored);
        if !src.exists() {
            continue;
        }
        let name = src.file_name().and_then(|s| s.to_str()).unwrap_or(&e.name);
        let dst = unique_path(&clean, name);
        // 占用预判：避免对大文件反复跨卷复制
        if is_file_locked(&src) {
            failed.push(e.name.clone());
            continue;
        }
        let mut op = DeskOp {
            id: new_id(),
            op: "migrate".into(),
            origin: e.origin.clone(),
            stored: dst.to_string_lossy().into_owned(),
            status: "pending".into(),
            ts: now_secs(),
            tmp: None,
        };
        append_op(&op);
        if let Err(err) = safe_move(&src, &dst) {
            op.status = "failed".into();
            append_op(&op);
            crate::append_app_log(&format!("[file-desk] 迁移失败 {}: {err}", e.name));
            failed.push(e.name.clone());
            continue;
        }
        op.status = "done".into();
        append_op(&op);
        moved.push(Moved { idx, src, dst });
    }
    if !failed.is_empty() {
        for m in moved.iter().rev() {
            let back = unique_path(
                m.src.parent().unwrap_or(&old_dir),
                m.src.file_name().and_then(|s| s.to_str()).unwrap_or(""),
            );
            if let Err(err) = safe_move(&m.dst, &back) {
                crate::append_app_log(&format!("[file-desk] 迁移回滚失败 {}: {err}", m.dst.display()));
            }
        }
        return Err(format!(
            "有 {} 个文件被占用或移动失败（{}），已保持原存放路径，请关闭相关程序后重试",
            failed.len(),
            failed.iter().take(3).cloned().collect::<Vec<_>>().join("、")
        ));
    }
    for m in &moved {
        rt.entries[m.idx].stored = m.dst.to_string_lossy().into_owned();
    }
    rt.config.dir = clean.to_string_lossy().into_owned();
    rt.baseline.clear();
    rt.seen.clear();
    rt.suppressed.clear();
    rt.initialized = false;
    persist(&rt, app);
    Ok(rt.config.dir.clone())
}

#[tauri::command]
pub fn file_desk_set_option(key: String, value: bool, app: AppHandle) -> Result<(), String> {
    let mut rt = runtime().lock().map_err(|e| e.to_string())?;
    match key.as_str() {
        "exclude_shortcuts" => rt.config.exclude_shortcuts = value,
        "exclude_partial" => rt.config.exclude_partial = value,
        "take_folders" => rt.config.take_folders = value,
        _ => return Err("未知配置项".into()),
    }
    persist(&rt, &app);
    Ok(())
}

#[tauri::command]
pub fn file_desk_pause(minutes: u32, app: AppHandle) -> Result<(), String> {
    let mut rt = runtime().lock().map_err(|e| e.to_string())?;
    rt.config.paused_until = if minutes == 0 { 0 } else { now_secs() + minutes as u64 * 60 };
    persist(&rt, &app);
    Ok(())
}

#[tauri::command]
pub fn file_desk_group_create(name: String, app: AppHandle) -> Result<String, String> {
    let name = name.trim().to_string();
    validate_name(&name)?;
    let mut rt = runtime().lock().map_err(|e| e.to_string())?;
    if rt.config.groups.iter().any(|g| g.name == name) {
        return Err("已存在同名分组".into());
    }
    let id = format!("g_{}", new_id());
    rt.config.groups.push(DeskGroup { id: id.clone(), name, system: false });
    persist(&rt, &app);
    Ok(id)
}

#[tauri::command]
pub fn file_desk_group_rename(id: String, name: String, app: AppHandle) -> Result<(), String> {
    let name = name.trim().to_string();
    validate_name(&name)?;
    let mut rt = runtime().lock().map_err(|e| e.to_string())?;
    if !rt.config.groups.iter().any(|g| g.id == id && !g.system) {
        return Err("系统分组不可改名或分组不存在".into());
    }
    if rt.config.groups.iter().any(|x| x.id != id && x.name == name) {
        return Err("已存在同名分组".into());
    }
    if let Some(g) = rt.config.groups.iter_mut().find(|g| g.id == id) {
        g.name = name;
    }
    persist(&rt, &app);
    Ok(())
}

#[tauri::command]
pub fn file_desk_group_delete(id: String, app: AppHandle) -> Result<(), String> {
    let mut rt = runtime().lock().map_err(|e| e.to_string())?;
    if rt.config.groups.iter().any(|g| g.id == id && g.system) {
        return Err("系统分组不可删除".into());
    }
    rt.config.groups.retain(|g| g.id != id);
    for e in &mut rt.entries {
        if e.group_id == id {
            e.group_id = GROUP_UNGROUPED.into();
        }
    }
    persist(&rt, &app);
    Ok(())
}

/// 长按拖拽调整条目顺序：按前端给出的可见顺序重排 entries.json 数组次序，
/// 未列出的条目保持原相对顺序附在末尾；前端选「自定义排序」时按此顺序展示。
#[tauri::command]
pub fn file_desk_reorder(ordered_ids: Vec<String>, app: AppHandle) -> Result<(), String> {
    let mut rt = runtime().lock().map_err(|e| e.to_string())?;
    let mut rest: Vec<DeskEntry> = rt
        .entries
        .iter()
        .filter(|e| !ordered_ids.contains(&e.id))
        .cloned()
        .collect();
    let mut ordered: Vec<DeskEntry> = Vec::with_capacity(ordered_ids.len());
    for id in &ordered_ids {
        if let Some(e) = rt.entries.iter().find(|e| &e.id == id) {
            ordered.push(e.clone());
        }
    }
    ordered.append(&mut rest);
    rt.entries = ordered;
    save_entries(&rt.entries);
    emit_changed(&app);
    Ok(())
}

#[tauri::command]
pub fn file_desk_entry_group(ids: Vec<String>, group_id: String, app: AppHandle) -> Result<usize, String> {
    let mut rt = runtime().lock().map_err(|e| e.to_string())?;
    if !rt.config.groups.iter().any(|g| g.id == group_id) {
        return Err("分组不存在".into());
    }
    let mut n = 0;
    for e in &mut rt.entries {
        if ids.contains(&e.id) {
            e.group_id = group_id.clone();
            n += 1;
        }
    }
    if n > 0 { persist(&rt, &app); }
    Ok(n)
}

#[tauri::command]
pub fn file_desk_rename_entry(id: String, name: String, app: AppHandle) -> Result<String, String> {
    validate_name(&name)?;
    let old = {
        let rt = runtime().lock().map_err(|e| e.to_string())?;
        let e = rt.entries.iter().find(|e| e.id == id)
            .ok_or_else(|| "条目不存在".to_string())?;
        PathBuf::from(&e.stored)
    };
    let parent = old.parent().ok_or_else(|| "路径无效".to_string())?;
    let new_path = parent.join(&name);
    if new_path.exists() && new_path != old {
        return Err("同名文件已存在，未覆盖".into());
    }
    // 磁盘操作在锁外完成：文件被占用 / 网络盘延迟时绝不阻塞 watcher 与主线程 IPC。
    fs::rename(&old, &new_path).map_err(|e| format!("重命名失败: {e}"))?;
    let (cfg, entries) = {
        let mut rt = runtime().lock().map_err(|e| e.to_string())?;
        if let Some(e) = rt.entries.iter_mut().find(|e| e.id == id) {
            e.name = name.clone();
            e.stored = new_path.to_string_lossy().into_owned();
            if !e.shadow {
                if let Some(origin_parent) = Path::new(&e.origin).parent() {
                    e.origin = origin_parent.join(&name).to_string_lossy().into_owned();
                }
            }
        }
        (rt.config.clone(), rt.entries.clone())
    };
    save_config(&cfg);
    save_entries(&entries);
    emit_changed(&app);
    Ok(name)
}

#[tauri::command]
pub fn file_desk_duplicate(ids: Vec<String>, app: AppHandle) -> Result<usize, String> {
    let mut rt = runtime().lock().map_err(|e| e.to_string())?;
    let dir = storage_dir_of(&rt.config);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let mut created = Vec::new();
    for id in &ids {
        let src_entry = match rt.entries.iter().find(|e| e.id == *id) {
            Some(e) => e.clone(),
            None => continue,
        };
        let src = Path::new(&src_entry.stored);
        if !src.exists() {
            continue;
        }
        let dot = src_entry.name.rfind('.');
        let (stem, ext) = match dot {
            Some(i) if i > 0 => (&src_entry.name[..i], &src_entry.name[i..]),
            _ => (src_entry.name.as_str(), ""),
        };
        let mut cand = format!("{stem} - 副本{ext}");
        let mut k = 2;
        while dir.join(&cand).exists() {
            cand = format!("{stem} - 副本 ({k}){ext}");
            k += 1;
        }
        let dst = dir.join(&cand);
        fs::copy(src, &dst).map_err(|e| format!("复制失败: {e}"))?;
        let e = entry_from_path(&dst, Some(Path::new(&src_entry.origin)), &src_entry.group_id, false);
        rt.entries.insert(0, e.clone());
        created.push(e);
    }
    if !created.is_empty() {
        append_op(&DeskOp {
            id: new_id(), op: "duplicate".into(), origin: String::new(),
            stored: created.iter().map(|e| e.id.as_str()).collect::<Vec<_>>().join(","),
            status: "done".into(), ts: now_secs(), tmp: None,
        });
        persist(&rt, &app);
    }
    Ok(created.len())
}

#[tauri::command]
pub fn file_desk_trash(ids: Vec<String>, app: AppHandle) -> Result<usize, String> {
    let mut rt = runtime().lock().map_err(|e| e.to_string())?;
    // 先把上一批超过 5 秒的缓冲文件真正移入系统回收站
    flush_expired_trash(&mut rt);
    let buf = trash_buffer_dir();
    fs::create_dir_all(&buf).map_err(|e| e.to_string())?;
    let mut n = 0;
    for id in &ids {
        let pos = rt.entries.iter().position(|e| e.id == *id);
        let pos = match pos {
            Some(p) => p,
            None => continue,
        };
        if rt.entries[pos].shadow {
            rt.entries.remove(pos);
            n += 1;
            continue;
        }
        let e = rt.entries.remove(pos);
        let src = PathBuf::from(&e.stored);
        if src.exists() {
            let target = buf.join(format!("{}-{}", e.id, e.name));
            if safe_move(&src, &target).is_ok() {
                rt.trash.push(TrashItem { entry: e, buffer_path: target, at: Instant::now() });
                n += 1;
            }
        }
    }
    if n > 0 { persist(&rt, &app); }
    Ok(n)
}

fn flush_expired_trash(rt: &mut DeskRuntime) {
    let mut expired = Vec::new();
    let mut remaining = Vec::new();
    for item in rt.trash.drain(..) {
        if item.at.elapsed() >= Duration::from_secs(5) {
            expired.push(item);
        } else {
            remaining.push(item);
        }
    }
    for item in expired {
        #[cfg(windows)]
        {
            if let Err(e) = file_desk_win::move_to_recycle_bin(&item.buffer_path) {
                crate::append_app_log(&format!("[file-desk] 移入回收站失败: {e}"));
            }
        }
        #[cfg(target_os = "macos")]
        {
            // 移入系统废纸篓失败时保留在队列并稍后重试，绝不降级为永久删除。
            if let Err(e) = crate::file_desk_mac::move_to_trash(&item.buffer_path) {
                crate::append_app_log(&format!("[file-desk] 移入废纸篓失败，稍后重试: {e}"));
                let mut retry = item;
                retry.at = Instant::now() - Duration::from_secs(3);
                remaining.push(retry);
            }
        }
        #[cfg(not(any(windows, target_os = "macos")))]
        {
            let _ = fs::remove_file(&item.buffer_path);
        }
    }
    rt.trash = remaining;
}

#[tauri::command]
pub fn file_desk_undo_trash(app: AppHandle) -> Result<usize, String> {
    let mut rt = runtime().lock().map_err(|e| e.to_string())?;
    let items: Vec<TrashItem> = rt.trash.drain(..).collect();
    let n = items.len();
    for item in items {
        let dst = Path::new(&item.entry.stored);
        if let Some(parent) = dst.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let final_dst = unique_path(dst.parent().unwrap_or(dst), dst.file_name().and_then(|s| s.to_str()).unwrap_or(""));
        if safe_move(&item.buffer_path, &final_dst).is_ok() {
            let mut e = item.entry;
            e.stored = final_dst.to_string_lossy().into_owned();
            rt.entries.insert(0, e);
        }
    }
    if n > 0 { persist(&rt, &app); }
    Ok(n)
}

#[tauri::command]
pub fn file_desk_open_entry(id: String) -> Result<(), String> {
    let rt = runtime().lock().map_err(|e| e.to_string())?;
    let e = rt.entries.iter().find(|e| e.id == id).ok_or_else(|| "条目不存在".to_string())?;
    open_path(Path::new(&e.stored))
}

#[tauri::command]
pub fn file_desk_open_dir() -> Result<(), String> {
    let rt = runtime().lock().map_err(|e| e.to_string())?;
    let dir = storage_dir_of(&rt.config);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    reveal_in_explorer(&dir)
}

#[tauri::command]
pub fn file_desk_reveal_entry(id: String) -> Result<(), String> {
    let rt = runtime().lock().map_err(|e| e.to_string())?;
    let e = rt.entries.iter().find(|e| e.id == id).ok_or_else(|| "条目不存在".to_string())?;
    reveal_in_explorer(Path::new(&e.stored))
}

#[tauri::command]
pub fn file_desk_copy_path(ids: Vec<String>) -> Result<(), String> {
    let rt = runtime().lock().map_err(|e| e.to_string())?;
    let paths: Vec<String> = rt.entries.iter().filter(|e| ids.contains(&e.id)).map(|e| e.stored.clone()).collect();
    drop(rt);
    let text = paths.join("\n");
    #[cfg(windows)]
    { file_desk_win::write_text(&text) }
    #[cfg(not(windows))]
    { crate::clipboard::clipboard_write_text(text) }
}

#[tauri::command]
pub fn file_desk_copy_files(ids: Vec<String>, app: AppHandle) -> Result<(), String> {
    let rt = runtime().lock().map_err(|e| e.to_string())?;
    let paths: Vec<PathBuf> = rt.entries.iter().filter(|e| ids.contains(&e.id)).map(|e| PathBuf::from(&e.stored)).collect();
    drop(rt);
    #[cfg(windows)]
    { let _ = &app; file_desk_win::write_cf_hdrop(&paths) }
    #[cfg(target_os = "macos")]
    { crate::file_desk_mac::copy_files_to_pasteboard(&app, &paths) }
    #[cfg(not(any(windows, target_os = "macos")))]
    { let _ = app; Err("当前平台暂不支持复制文件对象".into()) }
}

/// 松手位置是否是资源管理器窗口或桌面（两者均属 explorer.exe）。
/// 用于把「拖入资源管理器/桌面」统一判定为迁移，无需用户按 Shift。
#[cfg(windows)]
fn drop_target_is_explorer() -> bool {
    use windows::Win32::Foundation::POINT;
    use windows::Win32::UI::WindowsAndMessaging::{
        GetAncestor, GetClassNameW, GetCursorPos, WindowFromPoint, GA_ROOT,
    };
    let mut pt = POINT { x: 0, y: 0 };
    if unsafe { GetCursorPos(&mut pt) }.is_err() {
        return false;
    }
    let hwnd = unsafe { WindowFromPoint(pt) };
    if hwnd.is_invalid() {
        return false;
    }
    let root = unsafe { GetAncestor(hwnd, GA_ROOT) };
    let mut buf = [0u16; 128];
    let n = unsafe { GetClassNameW(root, &mut buf) } as usize;
    let cls = String::from_utf16_lossy(&buf[..n.min(buf.len())]);
    let hit = matches!(cls.as_str(), "CabinetWClass" | "Progman" | "WorkerW");
    crate::append_app_log(&format!("[file-desk] 拖出落点窗口类名={cls} 资源管理器/桌面={hit}"));
    hit
}

/// 拖出落点判定（仅 Win32 轻量查询，无锁、无 Shell 操作，可在拖放刚结束时立即调用）。
#[cfg(windows)]
fn drop_target_is_explorer_now() -> bool {
    drop_target_is_explorer()
}

/// OLE 拖出结束回调：仅当「目标接受拖放」且「松手落点确为资源管理器/桌面」时才迁移删源，
/// 且走系统回收站（可找回）；微信/QQ/其他录入框或未真正拖出时一律保留源文件。
/// ★必须在后台线程执行：SHFileOperationW / runtime 锁 / emit 均可能阻塞，
///   绝不可留在主 UI 线程（run_on_main_thread 内），否则主窗直接「未响应」。
pub(crate) fn finish_drag_out(effect: u32, is_explorer: bool, items: Vec<(String, PathBuf)>, app: &AppHandle) {
    // ★安全红线：绝不能仅凭 effect 含 MOVE 就删源。SHDoDragDrop 在拖放被 WebView2 自身
    //   或其他非资源管理器窗口接收时也会返回 effect=3 (COPY|MOVE)，此前短路跳过落点检查
    //   直接 remove_file，导致「没拖出去但文件永久消失」。
    // macOS 桥接层把 NSDragOperationMove 映射为 effect=2 且 is_explorer=true，
    // 与 Windows 的迁移语义对齐；其余复制/取消组合一律不删源。
    let is_move = effect != 0 && is_explorer;
    crate::append_app_log(&format!(
        "[file-desk] 拖出结束判定 effect={} 迁移={} (后台收尾)", effect, is_move
    ));
    if is_move {
        let mut removed = Vec::new();
        for (id, path) in &items {
            #[cfg(windows)]
            let ok = file_desk_win::move_to_recycle_bin(path).is_ok();
            #[cfg(target_os = "macos")]
            let ok = crate::file_desk_mac::move_to_trash(path).is_ok();
            #[cfg(not(any(windows, target_os = "macos")))]
            let ok = if path.is_dir() {
                fs::remove_dir_all(path).is_ok()
            } else {
                fs::remove_file(path).is_ok()
            };
            crate::append_app_log(&format!(
                "[file-desk] 拖出迁移移入回收站 {} ok={}", path.display(), ok
            ));
            if ok {
                removed.push(id.clone());
            }
        }
        if !removed.is_empty() {
            if let Ok(mut rt) = runtime().lock() {
                rt.entries.retain(|e| !removed.contains(&e.id));
                // 拖到桌面/Finder 时系统已把文件复制到桌面；抑制自动收纳 60s，
                // 避免刚拖出去的文件又被 watcher 搬回收纳目录（并减少并发文件操作）。
                #[cfg(any(windows, target_os = "macos"))]
                if is_explorer {
                    let until = Instant::now() + Duration::from_secs(SUPPRESS_SECS);
                    for (_, path) in &items {
                        if let Some(name) = path.file_name().and_then(|s| s.to_str()) {
                            rt.suppressed.insert(name.to_string(), until);
                        }
                    }
                }
                save_entries(&rt.entries);
                drop(rt);
                emit_changed(app);
            }
        }
    }
    let _ = app.emit("file-desk://drag-end", ());
    crate::append_app_log("[file-desk] 拖出收尾完成");
}

#[tauri::command]
pub fn file_desk_drag_out(ids: Vec<String>, app: AppHandle) -> Result<(), String> {
    let rt = runtime().lock().map_err(|e| e.to_string())?;
    let items: Vec<(String, PathBuf)> = rt.entries.iter()
        .filter(|e| ids.contains(&e.id))
        .map(|e| (e.id.clone(), PathBuf::from(&e.stored)))
        .filter(|(_, p)| p.exists())
        .collect();
    drop(rt);
    #[cfg(windows)]
    {
        if items.is_empty() {
            let _ = app.emit("file-desk://drag-end", ());
            return Err("所选文件已不存在，无法拖出".into());
        }
        let paths: Vec<PathBuf> = items.iter().map(|(_, p)| p.clone()).collect();
        let paths_bg = paths.clone();
        let items_main = items.clone();
        let app_main = app.clone();
        let app_err = app.clone();
        // 主 UI 线程只执行 SHDoDragDrop（WebView2 持有鼠标捕获，必须主线程发起），
        // 拖放一结束立即返回；所有收尾（回收站/锁/事件）交给后台线程，杜绝主窗卡死。
        if app.run_on_main_thread(move || {
            let res = file_desk_win::drag_out_on_main_thread(paths, move |effect| {
                #[cfg(windows)]
                let is_explorer = drop_target_is_explorer_now();
                #[cfg(not(windows))]
                let is_explorer = false;
                let app_bg = app_main.clone();
                std::thread::spawn(move || {
                    finish_drag_out(effect, is_explorer, items_main, &app_bg);
                });
            });
            if let Err(e) = res {
                crate::append_app_log(&format!("[file-desk] 主线程拖出失败: {e}"));
                let _ = app_err.emit("file-desk://drag-end", ());
            }
            crate::append_app_log("[file-desk] 主线程拖出调用返回");
        }).is_ok() {
            return Ok(());
        }
        let app_bg = app.clone();
        file_desk_win::drag_out_async(paths_bg, move |effect| {
            #[cfg(windows)]
            let is_explorer = drop_target_is_explorer_now();
            #[cfg(not(windows))]
            let is_explorer = false;
            std::thread::spawn(move || {
                finish_drag_out(effect, is_explorer, items, &app_bg);
            });
        })
    }
    #[cfg(target_os = "macos")]
    {
        let paths: Vec<PathBuf> = items.iter().map(|(_, p)| p.clone()).collect();
        crate::file_desk_mac::begin_drag_out(&app, paths, items)
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    { let _ = (items, app); Err("当前平台暂不支持原生拖出".into()) }
}

#[tauri::command]
pub fn file_desk_plan_current_desktop() -> Result<Vec<DeskPlanItem>, String> {
    let desktop = desktop_dir().ok_or_else(|| "无法定位桌面目录".to_string())?;
    let rt = runtime().lock().map_err(|e| e.to_string())?;
    let shadow_names: HashSet<String> = rt.entries.iter().filter(|e| e.shadow).map(|e| e.name.clone()).collect();
    let exclude_shortcuts = rt.config.exclude_shortcuts;
    let take_folders = rt.config.take_folders;
    drop(rt);
    let mut out = Vec::new();
    if let Ok(rd) = fs::read_dir(&desktop) {
        for item in rd.flatten().take(MAX_DESKTOP_ENTRIES) {
            let path = item.path();
            let name = match path.file_name().and_then(|s| s.to_str()) {
                Some(s) => s.to_string(),
                None => continue,
            };
            if is_partial_or_temp(&name) || (exclude_shortcuts && is_shortcut(&path)) {
                continue;
            }
            if shadow_names.contains(&name) {
                continue;
            }
            let is_dir = item.file_type().map(|t| t.is_dir()).unwrap_or(false);
            if is_dir && !take_folders {
                continue;
            }
            let size = if is_dir {
                dir_size(&path)
            } else {
                item.metadata().map(|m| m.len()).unwrap_or(0)
            };
            out.push(DeskPlanItem {
                size,
                kind: kind_of(&path).into(),
                name,
                path: path.to_string_lossy().into_owned(),
            });
        }
    }
    out.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(out)
}

#[tauri::command]
pub fn file_desk_execute_plan(ids: Vec<String>, app: AppHandle) -> Result<DeskPlanExecResult, String> {
    let mut rt = runtime().lock().map_err(|e| e.to_string())?;
    let dir = storage_dir_of(&rt.config);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let mut n = 0;
    let mut failures: Vec<String> = Vec::new();
    for origin_str in ids {
        let src = Path::new(&origin_str);
        // 安全校验：必须位于桌面顶层，不接受任意路径
        let desktop = desktop_dir().ok_or_else(|| "无法定位桌面目录".to_string())?;
        if src.parent() != Some(desktop.as_path()) || !src.exists() {
            continue;
        }
        let name = match src.file_name().and_then(|s| s.to_str()) {
            Some(s) => s.to_string(),
            None => continue,
        };
        if is_partial_or_temp(&name) || (rt.config.exclude_shortcuts && is_shortcut(src)) {
            continue;
        }
        let dst = unique_path(&dir, &name);
        let op = DeskOp {
            id: new_id(), op: "plan_collect".into(),
            origin: src.to_string_lossy().into_owned(),
            stored: dst.to_string_lossy().into_owned(),
            status: "pending".into(), ts: now_secs(), tmp: None,
        };
        append_op(&op);
        match safe_move(src, &dst) {
            Ok(()) => {
                let mut done = op.clone();
                done.status = "done".into();
                append_op(&done);
                rt.entries.insert(0, entry_from_path(&dst, Some(src), GROUP_UNGROUPED, false));
                rt.suppressed.insert(name, Instant::now() + Duration::from_secs(SUPPRESS_SECS));
                n += 1;
            }
            Err(err) => {
                let mut failed = op;
                failed.status = "failed".into();
                append_op(&failed);
                crate::append_app_log(&format!("[file-desk] 手动收纳失败 {name}: {err}"));
                failures.push(format!("{name}：{err}"));
            }
        }
    }
    if n > 0 { persist(&rt, &app); }
    Ok(DeskPlanExecResult { done: n, failed: failures })
}

/// 生成整理页图片条目的小尺寸缩略图（data URL，≤120px）。
/// 仅允许 entries 中已登记的路径，防止任意文件读取。
#[tauri::command]
pub fn file_desk_log_frontend(msg: String) {
    crate::append_app_log(&format!("[file-desk][fe] {msg}"));
}

#[tauri::command]
pub fn file_desk_thumbnail(path: String) -> Result<String, String> {
    crate::append_app_log(&format!("[file-desk] 缩略图请求 path={path}"));
    let rt = runtime().lock().map_err(|e| e.to_string())?;
    let allowed = rt.entries.iter().any(|e| e.stored == path || e.origin == path);
    drop(rt);
    if !allowed {
        return Err("路径不在整理页条目中".into());
    }
    let p = Path::new(&path);
    if !p.is_file() {
        return Err("不是文件".into());
    }
    use base64::Engine;
    if fs::metadata(p).map(|m| m.len()).unwrap_or(u64::MAX) > 20 * 1024 * 1024 {
        return Err("图片过大".into());
    }
    let img = image::open(p).map_err(|e| {
        let msg = format!("无法解码图片: {e}");
        crate::append_app_log(&format!("[file-desk] 缩略图失败 {}: {msg}", p.display()));
        msg
    })?;
    let thumb = img.thumbnail(120, 120);
    let mut buf = std::io::Cursor::new(Vec::new());
    thumb.write_to(&mut buf, image::ImageFormat::Png).map_err(|e| {
        let msg = format!("生成缩略图失败: {e}");
        crate::append_app_log(&format!("[file-desk] 缩略图失败 {}: {msg}", p.display()));
        msg
    })?;
    let b64 = base64::engine::general_purpose::STANDARD.encode(buf.into_inner());
    let url = format!("data:image/png;base64,{b64}");
    crate::append_app_log(&format!("[file-desk] 缩略图成功 len={} path={}", url.len(), path));
    Ok(url)
}

#[tauri::command]
pub fn file_desk_restore(ids: Vec<String>, app: AppHandle) -> Result<usize, String> {
    let mut rt = runtime().lock().map_err(|e| e.to_string())?;
    let mut n = 0;
    for id in &ids {
        let idx = match rt.entries.iter().position(|e| e.id == *id) {
            Some(p) => p,
            None => continue,
        };
        let e = rt.entries[idx].clone();
        if e.shadow {
            continue;
        }
        let origin = Path::new(&e.origin);
        if let Some(parent) = origin.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let dst = unique_path(origin.parent().unwrap_or(origin), origin.file_name().and_then(|s| s.to_str()).unwrap_or(&e.name));
        let src = PathBuf::from(&e.stored);
        let op = DeskOp {
            id: new_id(), op: "restore".into(),
            origin: src.to_string_lossy().into_owned(),
            stored: dst.to_string_lossy().into_owned(),
            status: "pending".into(), ts: now_secs(), tmp: None,
        };
        append_op(&op);
        if safe_move(&src, &dst).is_ok() {
            let mut done = op;
            done.status = "done".into();
            append_op(&done);
            rt.entries.remove(idx);
            if let Some(name) = dst.file_name().and_then(|s| s.to_str()) {
                rt.suppressed.insert(name.to_string(), Instant::now() + Duration::from_secs(SUPPRESS_SECS));
            }
            n += 1;
        } else {
            let mut failed = op;
            failed.status = "failed".into();
            append_op(&failed);
        }
    }
    if n > 0 { persist(&rt, &app); }
    Ok(n)
}

#[tauri::command]
pub fn file_desk_restore_all(app: AppHandle) -> Result<usize, String> {
    let ids = {
        let rt = runtime().lock().map_err(|e| e.to_string())?;
        rt.entries.iter().filter(|e| !e.shadow).map(|e| e.id.clone()).collect()
    };
    file_desk_restore(ids, app)
}

fn open_path(path: &Path) -> Result<(), String> {
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        use windows::core::PCWSTR;
        use windows::Win32::UI::Shell::ShellExecuteW;
        use windows::Win32::UI::WindowsAndMessaging::SHOW_WINDOW_CMD;
        // 兜底修复历史盘符相对路径（如 D:TickTask\... → D:\TickTask\...）。
        let fixed = normalize_win_drive(&path.to_string_lossy());
        let wide: Vec<u16> = std::ffi::OsStr::new(&fixed).encode_wide().chain(Some(0)).collect();
        // SW_SHOWNORMAL = 1；直接 ShellExecute 避免 cmd /C start 对空格/特殊字符的解析问题。
        let rc = unsafe {
            ShellExecuteW(
                None,
                PCWSTR::null(),
                PCWSTR(wide.as_ptr()),
                PCWSTR::null(),
                PCWSTR::null(),
                SHOW_WINDOW_CMD(1),
            )
        };
        if (rc.0 as usize) <= 32 {
            return Err(format!("打开文件失败: 系统返回 {}", rc.0 as usize));
        }
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open").arg(path).spawn().map_err(|e| e.to_string())?;
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        std::process::Command::new("xdg-open").arg(path).spawn().map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn reveal_in_explorer(path: &Path) -> Result<(), String> {
    #[cfg(windows)]
    {
        std::process::Command::new("explorer")
            .arg(path)
            .spawn()
            .map_err(|e| format!("打开文件夹失败: {e}"))?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open").arg(path).spawn().map_err(|e| e.to_string())?;
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        std::process::Command::new("xdg-open").arg(path).spawn().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod schedule_tests {
    use super::*;

    #[test]
    fn local_epoch_of_key_matches_current_minute() {
        let (day, slot, sec) = local_now_hms();
        let key = format!("{day} {slot}");
        let got = local_epoch_of_key(&key).expect("解析当前分钟节点");
        let expected = now_secs() - sec as u64;
        assert!((got as i64 - expected as i64).abs() <= 1,
            "本地时区偏移换算应精确到秒，got={got} expected={expected}");
    }

    #[test]
    fn disallowed_shortcuts_block_common_keys_but_allow_modified_ones() {
        assert!(disallowed_file_desk_shortcut("CommandOrControl+C").is_some());
        assert!(disallowed_file_desk_shortcut("Ctrl+V").is_some());
        assert!(disallowed_file_desk_shortcut("Super+L").is_some());
        assert!(disallowed_file_desk_shortcut("Control+Alt+Delete").is_some());
        assert!(disallowed_file_desk_shortcut("CommandOrControl+Shift+C").is_none());
        assert!(disallowed_file_desk_shortcut("Alt+N").is_none());
        assert!(disallowed_file_desk_shortcut("CommandOrControl+Alt+F").is_none());
    }

    #[test]
    fn daily_due_now_ignores_past_and_future_nodes() {
        let (day, slot, _) = local_now_hms();
        let (h, m) = slot.split_once(':').unwrap();
        let (h, m): (u32, u32) = (h.parse().unwrap(), m.parse().unwrap());
        if m >= 5 && m + 5 < 60 {
            let past = format!("{:02}:{:02}", h, m - 5);
            let future = format!("{:02}:{:02}", h, m + 5);
            let cfg = DeskConfig {
                daily_times: vec![past.clone(), future],
                ..DeskConfig::default()
            };
            assert_eq!(daily_due_now(&cfg), None, "过去与未来节点都不应在普通 tick 触发");
            let due = daily_catch_up_due(&cfg);
            assert_eq!(due.as_deref(), Some(format!("{day} {}", past).as_str()));
            let cutoff = local_epoch_of_key(&due.unwrap()).unwrap() + 5;
            assert!(now_secs() > cutoff, "补做节点之后的新文件必须被 cutoff 排除");
        }
    }
}
