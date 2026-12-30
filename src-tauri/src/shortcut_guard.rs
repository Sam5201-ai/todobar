/// 全局快捷键静态禁用规则（与 src/shortcutGuard.ts 保持一致）。
///
/// Windows RegisterHotKey 只能探测「被其他进程全局独占注册」的热键，
/// 探测不到 Ctrl+C / Ctrl+V / Ctrl+S 这类由焦点窗口消费的编辑快捷键；
/// 但它们一旦注册成全局热键就会劫持日常复制/粘贴/保存，必须静态拦截。
/// 空字符串表示不注册，属合法状态。
pub fn disallowed_global_shortcut(sc: &str) -> Option<&'static str> {
    let parts: Vec<String> = sc
        .split('+')
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty())
        .collect();
    if parts.len() < 2 {
        return None;
    }
    let norm = parts.join("+");
    const RESERVED: &[&str] = &[
        "commandorcontrol+shift+escape",
        "control+alt+delete",
        "commandorcontrol+alt+delete",
        "commandorcontrol+escape",
        "alt+f4",
        "alt+tab",
        "control+alt+tab",
        "super+l",
        "super+d",
        "super+e",
        "super+r",
        "super+tab",
    ];
    if RESERVED.contains(&norm.as_str()) {
        return Some("与系统保留快捷键冲突");
    }
    let is_mod = |s: &str| {
        matches!(
            s,
            "commandorcontrol"
                | "cmdorctrl"
                | "control"
                | "ctrl"
                | "command"
                | "cmd"
                | "alt"
                | "shift"
                | "super"
                | "meta"
                | "win"
        )
    };
    let main = parts[parts.len() - 1].as_str();
    if is_mod(main) {
        return None;
    }
    let mods = &parts[..parts.len() - 1];
    let has_ctrl = mods.iter().any(|m| {
        matches!(
            m.as_str(),
            "commandorcontrol" | "cmdorctrl" | "control" | "ctrl" | "command" | "cmd"
        )
    });
    let has_win = mods.iter().any(|m| matches!(m.as_str(), "super" | "meta" | "win"));
    let has_alt_or_shift = mods.iter().any(|m| matches!(m.as_str(), "alt" | "shift"));
    if (has_ctrl || has_win) && !has_alt_or_shift {
        return Some("与系统或常用软件快捷键冲突，请加 Alt 或 Shift 等修饰键");
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn disallowed_global_shortcuts_match_frontend_guard() {
        assert!(disallowed_global_shortcut("CommandOrControl+C").is_some());
        assert!(disallowed_global_shortcut("Ctrl+V").is_some());
        assert!(disallowed_global_shortcut("Super+L").is_some());
        assert!(disallowed_global_shortcut("Control+Alt+Delete").is_some());
        assert!(disallowed_global_shortcut("Alt+F4").is_some());
        assert!(disallowed_global_shortcut("CommandOrControl+Shift+C").is_none());
        assert!(disallowed_global_shortcut("Alt+N").is_none());
        assert!(disallowed_global_shortcut("CommandOrControl+Alt+F").is_none());
        assert!(disallowed_global_shortcut("").is_none());
    }
}
