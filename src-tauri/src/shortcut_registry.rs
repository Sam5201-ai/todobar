/// 全局快捷键集中注册表（解决「录入快捷键时按键被 RegisterHotKey 吞掉」问题）。
///
/// Windows 下 RegisterHotKey 会把已绑定组合在系统层截获，WebView2 收不到对应 keydown，
/// 导致用户无法把截图键（如 Alt+Z）改回原值、或录入其他已绑定组合。
/// 因此编辑任意快捷键期间必须真正注销全部全局热键，让 OS 把按键正常派发给主窗；
/// 退出编辑后按注册表统一恢复，无需各模块重新读盘或重复注册逻辑。
use std::collections::HashMap;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};
use tauri::AppHandle;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

pub type HotkeyAction = Arc<dyn Fn(&AppHandle) + Send + Sync + 'static>;

static PAUSED: AtomicBool = AtomicBool::new(false);

pub fn shortcuts_paused() -> bool {
    PAUSED.load(Ordering::SeqCst)
}

#[derive(Default)]
pub struct GlobalShortcutRegistry {
    /// 归一化快捷键串 → (原始串, 动作)。只保留当前生效的键，替换旧键时同步移除。
    entries: Mutex<HashMap<String, (String, HotkeyAction)>>,
}

fn norm(sc: &str) -> String {
    sc.replace([' ', '\t'], "").to_ascii_lowercase()
}

impl GlobalShortcutRegistry {
    /// 登记并注册一个全局快捷键。暂停期只登记不绑定，等 resume 统一绑定。
    pub fn bind(&self, app: &AppHandle, sc: &str, action: HotkeyAction) -> Result<(), String> {
        self.entries
            .lock()
            .unwrap()
            .insert(norm(sc), (sc.to_string(), action.clone()));
        if shortcuts_paused() {
            return Ok(());
        }
        if let Err(e) = Self::bind_os(app, sc, action) {
            self.entries.lock().unwrap().remove(&norm(sc));
            return Err(e);
        }
        Ok(())
    }

    fn bind_os(app: &AppHandle, sc: &str, action: HotkeyAction) -> Result<(), String> {
        app.global_shortcut()
            .on_shortcut(sc, move |app, _sc, event| {
                if event.state() == ShortcutState::Pressed {
                    if shortcuts_paused() {
                        return;
                    }
                    action(app);
                }
            })
            .map_err(|e| format!("快捷键 “{sc}” 注册失败: {e}"))
    }

    /// 注销并从注册表移除旧键。
    pub fn unbind(&self, app: &AppHandle, sc: &str) {
        self.entries.lock().unwrap().remove(&norm(sc));
        let _ = app.global_shortcut().unregister(sc);
    }

    /// 进入快捷键编辑态：先置闸门，再注销全部热键，释放 OS 层按键。
    pub fn pause(&self, app: &AppHandle) {
        PAUSED.store(true, Ordering::SeqCst);
        let keys: Vec<String> = self
            .entries
            .lock()
            .unwrap()
            .values()
            .map(|(s, _)| s.clone())
            .collect();
        let gs = app.global_shortcut();
        for sc in keys {
            let _ = gs.unregister(sc.as_str());
        }
    }

    /// 退出编辑态：先重新绑定全部托管热键，再放开动作闸门，避免空窗期漏触发。
    pub fn resume(&self, app: &AppHandle) {
        let entries: Vec<(String, HotkeyAction)> = self
            .entries
            .lock()
            .unwrap()
            .values()
            .cloned()
            .collect();
        let mut failed = Vec::new();
        for (sc, action) in entries {
            if let Err(e) = Self::bind_os(app, &sc, action) {
                failed.push(format!("{sc}({e})"));
            }
        }
        PAUSED.store(false, Ordering::SeqCst);
        if !failed.is_empty() {
            crate::append_app_log(&format!(
                "[shortcut-registry] 恢复快捷键部分失败: {}",
                failed.join(", ")
            ));
        }
    }
}
