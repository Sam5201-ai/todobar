//! 会议纪要独立桌面窗（label = meeting-minutes）。
//!
//! 范式照抄 quick_note.rs：Rust 后台线程建窗（visible:false + BROWSER_ARGS 一致 +
//! probe_alive 探活）→ 前端定位居中 → show。绝不同步命令内联 build()（死锁铁律）。
//! 绳卡「纪要」按钮直接 invoke meeting_minutes_open，不经过主窗弹窗，
//! 因此主工具窗口保持静止。待办数据由主窗经事件桥代理写入 SQLite。

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use tauri::{Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

const WINDOW_LABEL: &str = "meeting-minutes";
/// 默认尺寸即最小尺寸：只允许往大拉伸，不低于原有 460×540（保证 6 项元素与富文本工具栏不挤压）。
const WIN_W: f64 = 460.0;
const WIN_H: f64 = 540.0;
/// 上限避免拉到全屏挡住晾衣绳。
const MAX_W: f64 = 960.0;
const MAX_H: f64 = 900.0;

/// 一次性"允许显示"意图 + 目标录音卡 id：只有首次真实建窗才消费。
/// WebView 因热重载/崩溃恢复而重新挂载时意图为空 → 前端保持隐藏，杜绝误弹。
#[derive(Default)]
pub struct MeetingMinutesShowIntent {
    pub show: AtomicBool,
    pub target: Mutex<Option<String>>,
    pub card_id: Mutex<Option<String>>,
}

#[derive(Serialize)]
pub struct MeetingMinutesIntent {
    pub show: bool,
    pub target: Option<String>,
    pub card_id: Option<String>,
}

#[derive(Clone, Serialize)]
pub struct MeetingMinutesReposition {
    pub target: Option<String>,
    pub card_id: Option<String>,
}

#[tauri::command]
pub fn meeting_minutes_take_show_intent(
    intent: tauri::State<'_, MeetingMinutesShowIntent>,
) -> MeetingMinutesIntent {
    MeetingMinutesIntent {
        show: intent.show.swap(false, Ordering::SeqCst),
        target: intent
            .target
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .take(),
        card_id: intent
            .card_id
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .take(),
    }
}

/// 压掉 Win11 给无边框透明窗叠加的系统级窗口圆角+阴影环（同 quick_note.rs）。
#[cfg(windows)]
fn suppress_dwm_frame(win: &WebviewWindow) {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::Graphics::Dwm::{
        DwmSetWindowAttribute, DWMWA_BORDER_COLOR, DWMWA_WINDOW_CORNER_PREFERENCE,
        DWMWCP_DONOTROUND,
    };
    let raw = match win.hwnd() {
        Ok(h) => h,
        Err(_) => return,
    };
    let hwnd = HWND(raw.0);
    unsafe {
        let pref = DWMWCP_DONOTROUND;
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_WINDOW_CORNER_PREFERENCE,
            &pref as *const _ as *const core::ffi::c_void,
            std::mem::size_of_val(&pref) as u32,
        );
        let none: u32 = 0xFFFF_FFEE;
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_BORDER_COLOR,
            &none as *const u32 as *const core::ffi::c_void,
            std::mem::size_of::<u32>() as u32,
        );
    }
}
#[cfg(not(windows))]
fn suppress_dwm_frame(_win: &WebviewWindow) {}

fn probe_alive(win: &WebviewWindow) -> bool {
    win.title().is_ok()
}

/// 显示（或复用）会议纪要独立窗。target = 触发它的晾衣绳录音卡 id，
/// 用于精确绑定当前录音，避免任何入口误取"最近一条历史录音"的纪要。
#[tauri::command]
pub fn meeting_minutes_open(
    app: tauri::AppHandle,
    target: Option<String>,
    card_id: Option<String>,
    intent: tauri::State<'_, MeetingMinutesShowIntent>,
) {
    // State 不可跨线程 move；在 spawn 前把目标录音卡标题与 id 存入全局状态。
    *intent
        .target
        .lock()
        .unwrap_or_else(|e| e.into_inner()) = target.clone();
    *intent
        .card_id
        .lock()
        .unwrap_or_else(|e| e.into_inner()) = card_id.clone();
    std::thread::spawn(move || {
        if let Some(existing) = app.get_webview_window(WINDOW_LABEL) {
            if probe_alive(&existing) {
                // 先 emit 再 show：留 35ms 让前端 reset（重载当前录音/纪要状态）。
                let _ = existing.emit(
                    "meeting-minutes-reposition",
                    MeetingMinutesReposition {
                        target: target.clone(),
                        card_id: card_id.clone(),
                    },
                );
                std::thread::sleep(Duration::from_millis(35));
                let _ = existing.show();
                let _ = existing.set_focus();
                crate::append_app_log("[meeting-minutes] show existing");
                return;
            }
            let _ = existing.close();
            std::thread::sleep(Duration::from_millis(120));
        }

        let builder = WebviewWindowBuilder::new(
            &app,
            WINDOW_LABEL,
            WebviewUrl::App(PathBuf::new()),
        )
        .title("Tacco 会议纪要")
        // ⚠️ 必须与主窗口 additionalBrowserArgs 完全一致（WebView2 铁律）。
        .additional_browser_args(crate::BROWSER_ARGS)
        .inner_size(WIN_W, WIN_H)
        .decorations(false)
        .transparent(true)
        .visible(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .focused(false)
        .resizable(true)
        .min_inner_size(WIN_W, WIN_H)
        .max_inner_size(MAX_W, MAX_H)
        .shadow(false);

        match builder.build() {
            Ok(win) => {
                if probe_alive(&win) {
                    crate::append_app_log("[meeting-minutes] window created");
                    suppress_dwm_frame(&win);
                    if let Some(st) = app.try_state::<MeetingMinutesShowIntent>() {
                        st.show.store(true, Ordering::SeqCst);
                    }
                } else {
                    crate::append_app_log("[meeting-minutes] build() Ok 但探活失败(ghost)");
                    let _ = win.close();
                }
            }
            Err(e) => crate::append_app_log(&format!("[meeting-minutes] window 创建失败: {e}")),
        }
    });
}

/// 独立窗尺寸调整（兼容仅传 height 的历史调用；宽高均钳制在 min/max 范围内）。
#[tauri::command]
pub async fn meeting_minutes_resize(
    app: tauri::AppHandle,
    width: Option<f64>,
    height: Option<f64>,
) -> Result<(), String> {
    let Some(win) = app.get_webview_window(WINDOW_LABEL) else {
        return Err("meeting-minutes window not found".into());
    };
    let w = width.unwrap_or(WIN_W).clamp(WIN_W, MAX_W);
    let h = height.unwrap_or(WIN_H).clamp(WIN_H, MAX_H);
    win.set_size(tauri::LogicalSize::new(w, h))
        .map_err(|e| e.to_string())
}

/// 关闭（前端保存/取消/Esc 调用）。
#[tauri::command]
pub fn meeting_minutes_hide(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(w) = app.get_webview_window(WINDOW_LABEL) {
        let _ = w.hide();
    }
    Ok(())
}

/// 把前端生成的 .docx 字节写入用户在「另存为」对话框选择的完整路径。
#[tauri::command]
pub fn meeting_minutes_write_bytes(data_base64: String, path: String) -> Result<(), String> {
    use base64::engine::general_purpose::STANDARD;
    use base64::Engine;
    let bytes = STANDARD
        .decode(data_base64)
        .map_err(|e| format!("base64 解码失败: {e}"))?;
    std::fs::write(&path, bytes).map_err(|e| format!("写入文件失败: {e}"))
}
