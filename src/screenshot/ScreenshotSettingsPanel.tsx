// 截图 / 贴图设置面板(2026-10-22 按用户反馈重构):
// - 仅保留「启用开关 + 三组快捷键」;默认模式 / 复制后自动关闭 / 保存·恢复默认
//   按钮 / 贴图历史区块全部移除。
// - 启用开关即拨即存(写入磁盘 ~/.ticktask/screenshot-settings.json 并重注册
//   快捷键),更新版本 / 重启后由 hydrateSettings 从磁盘恢复,不再依赖手动保存。
// - 快捷键:非编辑态置灰只读、双击进入编辑;编辑态录制组合键,右侧 ✓ 保存 /
//   ✕ 取消,点 ✓ 才写入生效。展示一律用键盘缩写(Ctrl / Alt / Esc),不再显示
//   CommandOrControl 全称。
// - 保存结果统一走父组件 toast(与设置页 toast 样式 / 位置 / 自动关闭一致),
//   不再使用内嵌横幅。
import { useCallback, useEffect, useState } from 'react';
import { getSettings, setSettings, onSettingsChanged } from './store';
import type { ScreenshotSettings } from './types';
import { ocrStatus, type OcrStatus } from './ocr/ocrClient';
import './screenshot.css';
import { applyShortcuts } from './shortcuts';
import { ShortcutField } from '../ShortcutField';
import { useAccount } from '../membership';
import { VipBadge } from '../VipBadge';
import { useI18n } from '../i18n';
import type { SidebarSettings } from '../sidebarSettings';
import {
  checkGlobalShortcutConflict,
  collectShortcutOwners,
  type ShortcutOwner,
} from '../shortcutGuard';

type ShortcutKey = 'shotShortcut' | 'pinShortcut' | 'exitShortcut';
const SHORTCUT_LABELS: Record<ShortcutKey, string> = {
  shotShortcut: '截图快捷键',
  pinShortcut: '贴图快捷键',
  exitShortcut: '退出快捷键',
};
/** 字段名 → 全局查重表的 owner 名（排除自身必须传 owner，否则永远与自身判重）。 */
const SHORTCUT_OWNERS: Record<ShortcutKey, ShortcutOwner> = {
  shotShortcut: 'shot',
  pinShortcut: 'pin',
  exitShortcut: 'exit',
};

/** 与待办设置页 / 桌面文件整理弹窗共用同一套全局冲突规则（空值合法）。 */
function conflictFor(
  draft: string,
  key: ShortcutKey,
  sidebar: SidebarSettings,
): string | null {
  return checkGlobalShortcutConflict(
    draft,
    collectShortcutOwners(sidebar, { ...getSettings(), [key]: draft }),
    SHORTCUT_OWNERS[key],
  );
}

export default function ScreenshotSettingsPanel({
  settings: sidebarSettings,
  onToast,
  onLocked,
}: {
  /** 待办设置页当前值，用于跨分组全局快捷键查重。 */
  settings: SidebarSettings;
  /** 保存结果提示:复用设置页顶部 toast(样式 / 位置 / 自动关闭一致)。 */
  onToast?: (kind: 'ok' | 'err', text: string) => void;
  /** 会员专属:非会员试图启用时回调(弹会员提示)。 */
  onLocked?: (feature: string) => void;
}) {
  const [settings, setSettingsState] = useState<ScreenshotSettings>(() => getSettings());
  // 会员闸门:非会员不能启用截图 / 贴图。
  const { fullAccess, showVip } = useAccount();
  const { t: tUi } = useI18n();
  // 本地 OCR 引擎能力探测(一次性;Win 缺语言包时展示系统安装指引)。
  const [ocrSt, setOcrSt] = useState<OcrStatus | null>(null);
  useEffect(() => {
    let alive = true;
    void ocrStatus()
      .then((s) => {
        if (alive) setOcrSt(s);
      })
      .catch(() => {
        /* 探测失败保持 null,展示检查失败文案 */
      });
    return () => {
      alive = false;
    };
  }, []);

  /**
   * 启动后 hydrate 会把磁盘真实值写回 localStorage,此处订阅广播并重新同步显示值,
   * 确保面板显示与快捷键实际注册状态一致(hydrate 之前面板读的是默认值)。
   * 50ms 兜底:万一 hydrate 广播早于本订阅触发,再读一次磁盘值(不影响编辑中的草稿)。
   */
  useEffect(() => {
    const sync = () => {
      const latest = getSettings();
      setSettingsState((prev) =>
        JSON.stringify(prev) === JSON.stringify(latest) ? prev : latest,
      );
    };
    const t = window.setTimeout(sync, 50);
    const off = onSettingsChanged(sync);
    // 挂载后前 3 秒周期对账(500ms 一次):即便广播早于订阅 / 事件丢失,
    // 面板显示也会在数秒内对齐磁盘真实值 —— 「显示停用但快捷键可用」的双保险。
    const iv = window.setInterval(sync, 500);
    const stop = window.setTimeout(() => window.clearInterval(iv), 3000);
    return () => {
      window.clearTimeout(t);
      window.clearTimeout(stop);
      window.clearInterval(iv);
      off();
    };
  }, []);

  /** 启用开关：写入并即时生效；结果用 toast 反馈。 */
  const patch = useCallback(
    async (p: Partial<ScreenshotSettings>) => {
      const next = { ...getSettings(), ...p };
      setSettingsState(next);
      setSettings(next);
      const r = await applyShortcuts();
      if (r.ok) {
        onToast?.('ok', next.enabled ? tUi('shot.savedHotkeyOn') : tUi('shot.savedShotOff'));
      } else {
        onToast?.('err', r.error ?? tUi('shot.errHotkeyRegister'));
      }
    },
    [onToast, tUi],
  );

  /** 快捷键保存：先注册成功再落盘（与待办设置页 / 桌面文件整理一致）；空值即注销。 */
  const commitShortcut = useCallback(
    async (key: ShortcutKey, v: string) => {
      const prev = getSettings();
      const next = { ...prev, [key]: v };
      const r = await applyShortcuts(next);
      if (!r.ok) {
        const msg = String(r.error ?? '').replace(/^Error:\s*/, '');
        onToast?.('err', `该快捷键不可用（可能已被系统或其他程序占用），请更换：${msg}`);
        setSettingsState(prev);
        return;
      }
      setSettingsState(next);
      setSettings(next);
      onToast?.('ok', v ? `${SHORTCUT_LABELS[key]}已更新` : `${SHORTCUT_LABELS[key]}已清空`);
    },
    [onToast],
  );

  return (
    <div className="settings-group shot-settings-group">
      <div className="settings-group-title">{tUi('shot.groupTitle')}</div>

      <label className="toggle-setting">
        <span>
          <strong>{tUi('shot.enableTitle')}</strong>
          {showVip ? <VipBadge /> : null}
        </span>
        <input
          type="checkbox"
          checked={settings.enabled && fullAccess}
          onChange={(e) => {
            // 非会员试图启用 → 弹会员提示,不写入、保持停用。
            if (e.target.checked && !fullAccess) {
              onLocked?.(tUi('shot.groupTitle'))
              return
            }
            void patch({ enabled: e.target.checked })
          }}
        />
        <em />
      </label>

      <p className="settings-hint">{tUi('shot.enableDesc')}</p>

      {settings.enabled && fullAccess ? (
        <>
          <ShortcutField
            label={tUi('shot.hotkeyCapture')}
            value={settings.shotShortcut}
            allowEmpty
            conflictFor={(draft) => conflictFor(draft, 'shotShortcut', sidebarSettings)}
            onCommit={(v) => commitShortcut('shotShortcut', v)}
            onToast={onToast}
          />
          <ShortcutField
            label={tUi('shot.hotkeyPin')}
            value={settings.pinShortcut}
            allowEmpty
            conflictFor={(draft) => conflictFor(draft, 'pinShortcut', sidebarSettings)}
            onCommit={(v) => commitShortcut('pinShortcut', v)}
            onToast={onToast}
          />
          <ShortcutField
            label={tUi('shot.hotkeyExit')}
            value={settings.exitShortcut}
            allowEmpty
            conflictFor={(draft) => conflictFor(draft, 'exitShortcut', sidebarSettings)}
            onCommit={(v) => commitShortcut('exitShortcut', v)}
            onToast={onToast}
          />
          <p className="settings-hint">
            {ocrSt
              ? ocrSt.available
                ? tUi('shot.ocrReady', {
                    langs:
                      [ocrSt.zhAvailable && tUi('shot.langZh'), ocrSt.enAvailable && tUi('shot.langEn')]
                        .filter(Boolean)
                        .join(' / ') || ocrSt.engine,
                  })
                : tUi('shot.ocrUnavailable', { msg: ocrSt.message })
              : tUi('shot.ocrChecking')}
          </p>
        </>
      ) : null}
    </div>
  );
}

// 单独的修饰键(不作为组合主键)与录制逻辑已抽到 ../ShortcutField,本文件不再重复。
