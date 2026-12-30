// 截图 / 贴图:全局快捷键的注册与触发。
// 设置存于 localStorage,因此注册由前端驱动:读取设置 → 调用 Rust 命令注册,
// 并在设置变化时重新注册(先注销上一批)。Rust 侧快捷键触发后,通过
// `screenshot-trigger` 事件把动作发回主窗口,这里监听后启动对应流程。
import { invoke } from '@tauri-apps/api/core';
import { emitTo, listen } from '@tauri-apps/api/event';
import { getSettings } from './store';
import type { ScreenshotSettings } from './types';
import { isFullAccess, loadAccount } from '../account';
import { OVERLAY_LABEL, shotLog, startCapture, pinFromClipboardOrLast } from './bridge';

let lastApplied: { shot: string; pin: string } | null = null;
let initialized = false;

/** 根据当前设置注册 / 注销全局快捷键。返回是否成功(失败多为冲突)。
 *  override 用于「先注册成功、再落盘」：传入待生效的新设置，不改动本地存储。 */
export async function applyShortcuts(override?: ScreenshotSettings): Promise<{ ok: boolean; error?: string }> {
  const s = override ?? getSettings();
  const unregister = lastApplied ? [lastApplied.shot, lastApplied.pin] : [];
  // 会员闸门:非会员强制注销快捷键,截图 / 贴图功能不可用。
  if (!isFullAccess(loadAccount())) {
    try {
      await invoke('register_screenshot_shortcuts', {
        unregister,
        shot: '',
        pin: '',
      });
    } catch {
      /* 注销失败可忽略 */
    }
    lastApplied = { shot: '', pin: '' };
    return { ok: true };
  }
  if (!s.enabled) {
    try {
      await invoke('register_screenshot_shortcuts', {
        unregister,
        shot: '',
        pin: '',
      });
      lastApplied = { shot: '', pin: '' };
    } catch {
      /* 注销失败可忽略 */
    }
    return { ok: true };
  }
  try {
    await invoke('register_screenshot_shortcuts', {
      unregister,
      shot: s.shotShortcut,
      pin: s.pinShortcut,
    });
    lastApplied = { shot: s.shotShortcut, pin: s.pinShortcut };
    return { ok: true };
  } catch (e) {
    // 注册失败：尽力恢复上一次已生效的快捷键，避免旧键也一起失效。
    if (lastApplied) {
      try {
        await invoke('register_screenshot_shortcuts', {
          unregister: [],
          shot: lastApplied.shot,
          pin: lastApplied.pin,
        });
      } catch {
        /* 回滚失败忽略 */
      }
    }
    return { ok: false, error: String(e) };
  }
}

/** 应用启动时调用一次:建立触发监听并应用当前设置。 */
export async function initScreenshotShortcuts(): Promise<void> {
  if (initialized) return;
  initialized = true;
  try {
    await listen<string>('screenshot-trigger', (event) => {
      const kind = event.payload;
      void shotLog(`shortcut triggered: ${kind}`);
      // 会员闸门:非会员即便热键被意外注册,也不启动截图。
      if (!isFullAccess(loadAccount())) return;
      if (kind === 'shot') {
        // 触发时固定以「区域」模式进入,CaptureOverlay 工具栏可现场切换窗口/全屏。
        void startCapture('region');
      } else if (kind === 'pin') {
        // 覆盖层激活中:转发给覆盖层,钉**当前正在截的选区**;
        // 否则走「上次选区 / 剪贴板」流程。
        void (async () => {
          try {
            const active = await invoke<boolean>('is_overlay_active');
            if (active) {
              await emitTo(OVERLAY_LABEL, 'pin-hotkey');
              return;
            }
          } catch {
            /* 查询失败走默认流程 */
          }
          void pinFromClipboardOrLast();
        })();
      }
    });
  } catch {
    /* 事件监听在非 Tauri 环境不可用 */
  }
  await applyShortcuts();
}
