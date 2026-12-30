//! Windows 原生文件操作：系统回收站、CF_HDROP 剪贴板、OLE 拖出。
//!
//! 仅在 cfg(windows) 下编译；非 Windows 平台由 file_desk.rs 提供等价的安全降级。

#![cfg(windows)]

use std::ffi::OsStr;
use std::os::windows::ffi::OsStrExt;
use std::path::{Path, PathBuf};

use std::cell::Cell;
use std::ffi::c_void;
use std::mem::ManuallyDrop;

use windows::core::{implement, BOOL, Error, HRESULT, Interface, PCWSTR};
use windows::Win32::Foundation::{DATA_S_SAMEFORMATETC, HANDLE, HGLOBAL, HWND};
use windows::Win32::System::Com::{
    CoTaskMemFree, DATADIR_GET, DVASPECT_CONTENT, FORMATETC, IAdviseSink,
    IDataObject, IDataObject_Impl, IEnumFORMATETC, IEnumFORMATETC_Impl, IEnumSTATDATA, STGMEDIUM,
    STGMEDIUM_0, TYMED_HGLOBAL,
};
use windows::Win32::System::DataExchange::{
    CloseClipboard, EmptyClipboard, OpenClipboard, SetClipboardData,
};
use windows::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE};
use windows::Win32::System::Ole::{
    DROPEFFECT, DROPEFFECT_COPY, DROPEFFECT_MOVE, IDropSource, IDropSource_Impl,
    OleInitialize, OleUninitialize, CF_HDROP,
};
use windows::Win32::UI::Input::KeyboardAndMouse::GetAsyncKeyState;
use windows::Win32::UI::Shell::Common::ITEMIDLIST;
use windows::Win32::UI::Shell::{
    ILCreateFromPathW, ILFindLastID, SHCreateDataObject, SHFileOperationW, FO_DELETE,
    FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_SILENT, SHFILEOPSTRUCTW,
};

// 直接声明 shell32 的 SHDoDragDrop，以便同时拿到精确 HRESULT 与最终 DROPEFFECT。
// 从 Vista 起 pdsrc 传 NULL 时 Shell 会创建与资源管理器一致的标准 IDropSource，
// 并自动提供拖动图像（pdata 由 SHCreateDataObject 构造）。
#[link(name = "shell32")]
extern "system" {
    fn SHDoDragDrop(
        hwnd: HWND,
        pdata: *const std::ffi::c_void,
        pdsrc: *const std::ffi::c_void,
        dweffect: u32,
        pdweffect: *mut u32,
    ) -> i32;
}
#[link(name = "ole32")]
extern "system" {
    fn ReleaseStgMedium(pstm: *const STGMEDIUM);
}
const CF_HDROP_U32: u32 = CF_HDROP.0 as u32;
const CF_HDROP_U16: u16 = CF_HDROP.0 as u16;
const DRAGDROP_S_USEDEFAULTCURSORS: HRESULT = HRESULT(0x0004_0102);
const DRAGDROP_S_CANCEL: HRESULT = HRESULT(0x0004_0179);
const DRAGDROP_S_DROP: HRESULT = HRESULT(0x0004_0178);
const S_OK: HRESULT = HRESULT(0);
const S_FALSE: HRESULT = HRESULT(1);
const E_NOTIMPL: HRESULT = HRESULT(0x8000_4001u32 as i32);
const DV_E_FORMATETC: HRESULT = HRESULT(0x8004_0064u32 as i32);
// WinUser.h: MK_LBUTTON = 0x0001, MK_RBUTTON = 0x0002。
// ★此前误写 0x02（MK_RBUTTON）：左键一直按着时该位恒为 0，导致拖放刚进入
// QueryContinueDrag 首帧就返回 DRAGDROP_S_DROP，目标根本收不到文件。
const MK_LBUTTON: u32 = 0x0001;

fn to_wide(s: &OsStr) -> Vec<u16> {
    s.encode_wide().chain(Some(0)).collect()
}

/// 把文件移入系统回收站（不永久删除）。
pub fn move_to_recycle_bin(path: &Path) -> Result<(), String> {
    let mut wide: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
    wide.push(0); // SHFileOperationW 要求双 NUL 结尾
    let mut op = SHFILEOPSTRUCTW {
        hwnd: HWND::default(),
        wFunc: FO_DELETE,
        pFrom: PCWSTR(wide.as_ptr()),
        pTo: PCWSTR::null(),
        fFlags: (FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_SILENT).0 as u16,
        fAnyOperationsAborted: BOOL::default(),
        hNameMappings: std::ptr::null_mut(),
        lpszProgressTitle: PCWSTR::null(),
    };
    // SAFETY: wide 生命周期覆盖整个调用；pTo / lpszProgressTitle 为 null。
    let rc = unsafe { SHFileOperationW(&mut op) };
    if rc != 0 {
        return Err(format!("移入回收站失败: 0x{rc:08X}"));
    }
    Ok(())
}

fn build_hdrop(paths: &[PathBuf]) -> Result<Vec<u16>, String> {
    if paths.is_empty() {
        return Err("没有可操作的文件".to_string());
    }
    // DROPFILES 20 字节：DWORD pFiles; POINT pt; BOOL fNC; BOOL fWide
    let mut data: Vec<u16> = vec![0; 10];
    data[0] = 20; // pFiles = sizeof(DROPFILES)
    data[8] = 1;  // fWide 低 16 位 = TRUE；此前误写 data[9] 使 fWide=0x00010000，
                  // 部分目标严格判 fWide==1 时拒绝数据（effect=0）。
    for p in paths {
        data.extend(p.as_os_str().encode_wide());
        data.push(0);
    }
    data.push(0); // 双 NUL 结束
    Ok(data)
}

fn alloc_and_copy(data: &[u16]) -> Result<HGLOBAL, String> {
    let bytes = data.len() * 2;
    // SAFETY: GlobalAlloc 返回可移动内存块，GlobalLock 写入后立即解锁。
    unsafe {
        let hmem = GlobalAlloc(GMEM_MOVEABLE, bytes)
            .map_err(|e| format!("分配剪贴板内存失败: {e}"))?;
        let ptr = GlobalLock(hmem);
        if ptr.is_null() {
            return Err("无法锁定剪贴板内存".to_string());
        }
        std::ptr::copy_nonoverlapping(data.as_ptr() as *const u8, ptr as *mut u8, bytes);
        let _ = GlobalUnlock(hmem);
        Ok(hmem)
    }
}

/// 写 CF_HDROP 到系统剪贴板（微信/QQ 可直接 Ctrl+V 发送文件）。
pub fn write_cf_hdrop(paths: &[PathBuf]) -> Result<(), String> {
    let data = build_hdrop(paths)?;
    let hmem = alloc_and_copy(&data)?;
    // SAFETY: 标准剪贴板流程；任一步失败即关闭剪贴板并返回错误。
    unsafe {
        OpenClipboard(None).map_err(|e| format!("无法打开剪贴板: {e}"))?;
        if let Err(e) = EmptyClipboard()
            .and_then(|_| SetClipboardData(CF_HDROP_U32, Some(HANDLE(hmem.0))))
            .and_then(|_| CloseClipboard())
        {
            let _ = CloseClipboard();
            return Err(format!("写入文件剪贴板失败: {e}"));
        }
    }
    Ok(())
}

/// 写纯文本到系统剪贴板（复制文件路径，CF_UNICODETEXT = 13）。
pub fn write_text(text: &str) -> Result<(), String> {
    let data = to_wide(OsStr::new(text));
    let hmem = alloc_and_copy(&data)?;
    unsafe {
        OpenClipboard(None).map_err(|e| format!("无法打开剪贴板: {e}"))?;
        if let Err(e) = EmptyClipboard()
            .and_then(|_| SetClipboardData(13, Some(HANDLE(hmem.0))))
            .and_then(|_| CloseClipboard())
        {
            let _ = CloseClipboard();
            return Err(format!("写入剪贴板失败: {e}"));
        }
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// OLE DoDragDrop：给微信 / QQ / 资源管理器 / 浏览器上传框投递真实文件路径。
// ---------------------------------------------------------------------------

#[implement(IDropSource)]
struct DeskDropSource;

impl IDropSource_Impl for DeskDropSource_Impl {
    fn QueryContinueDrag(
        &self,
        fescapepressed: BOOL,
        grfkeystate: windows::Win32::System::SystemServices::MODIFIERKEYS_FLAGS,
    ) -> HRESULT {
        if fescapepressed.as_bool() {
            return DRAGDROP_S_CANCEL;
        }
        if (grfkeystate.0 & MK_LBUTTON) == 0 {
            return DRAGDROP_S_DROP;
        }
        S_OK
    }

    fn GiveFeedback(&self, _dweffect: DROPEFFECT) -> HRESULT {
        // 使用系统默认拖放光标（复制/移动/禁止图标）。
        DRAGDROP_S_USEDEFAULTCURSORS
    }
}

/// 同目录多文件：按 Shell 要求传「父目录 PIDL + 相对子 PIDL」。
/// ★实证根因（2026-12-28）：此前传 SHCreateDataObject(None, 绝对PIDL数组)，
///   生成的数据对象格式列表为空，QueryGetData(CF_HDROP)=S_FALSE、
///   GetData(CF_HDROP)=DV_E_FORMATETC → 目标 Drop 后 effect=0，微信收不到文件。
///   正确传法实测可产出 7 种格式（含 CF_HDROP，fWide=1，路径正确）。
unsafe fn try_shell_data_object(parent: &Path, paths: &[PathBuf]) -> Result<IDataObject, String> {
    let parent_wide = to_wide(parent.as_os_str());
    let folder = ILCreateFromPathW(PCWSTR(parent_wide.as_ptr()));
    if folder.is_null() {
        return Err("无法解析存放目录 PIDL".into());
    }
    let mut abs_pids: Vec<*mut ITEMIDLIST> = Vec::with_capacity(paths.len());
    let mut child_pids: Vec<*const ITEMIDLIST> = Vec::with_capacity(paths.len());
    for p in paths {
        let wide = to_wide(p.as_os_str());
        let abs = ILCreateFromPathW(PCWSTR(wide.as_ptr()));
        if abs.is_null() {
            for a in abs_pids { CoTaskMemFree(Some(a as *const c_void)); }
            CoTaskMemFree(Some(folder as *const c_void));
            return Err(format!("无法解析文件路径: {}", p.display()));
        }
        let child = ILFindLastID(abs);
        if child.is_null() {
            for a in abs_pids { CoTaskMemFree(Some(a as *const c_void)); }
            CoTaskMemFree(Some(folder as *const c_void));
            return Err(format!("无法解析子项 PIDL: {}", p.display()));
        }
        abs_pids.push(abs);
        child_pids.push(child as *const ITEMIDLIST);
    }
    let obj: windows_core::Result<IDataObject> =
        SHCreateDataObject(Some(folder), Some(&child_pids), None::<&IDataObject>);
    for a in abs_pids { CoTaskMemFree(Some(a as *const c_void)); }
    CoTaskMemFree(Some(folder as *const c_void));
    obj.map_err(|e| format!("创建系统拖放数据对象失败: hr=0x{:08X}", e.code().0 as u32))
}

/// 跨目录多选兜底：即时渲染标准 CF_HDROP（DROPFILES.fWide=1，双 NUL UTF-16）。
/// SHCreateDataObject 只接受单一父目录，跨目录时由本对象保证微信/QQ/资源管理器都能拿到文件。
#[implement(IDataObject)]
struct DeskDataObject {
    hdrop: Vec<u16>,
}

impl IDataObject_Impl for DeskDataObject_Impl {
    fn GetData(&self, pformatetcin: *const FORMATETC) -> windows_core::Result<STGMEDIUM> {
        if pformatetcin.is_null() {
            return Err(Error::from_hresult(DV_E_FORMATETC));
        }
        let fe = unsafe { *pformatetcin };
        if fe.cfFormat != CF_HDROP_U16
            || fe.dwAspect != DVASPECT_CONTENT.0
            || (fe.tymed & (TYMED_HGLOBAL.0 as u32)) == 0
        {
            return Err(Error::from_hresult(DV_E_FORMATETC));
        }
        let hmem = alloc_and_copy(&self.hdrop)
            .map_err(|_| Error::from_hresult(HRESULT(0x8007_0053u32 as i32)))?; // E_OUTOFMEMORY
        Ok(STGMEDIUM {
            tymed: TYMED_HGLOBAL.0 as u32,
            u: STGMEDIUM_0 { hGlobal: hmem },
            pUnkForRelease: ManuallyDrop::new(None),
        })
    }

    fn GetDataHere(&self, _pformatetc: *const FORMATETC, _pmedium: *mut STGMEDIUM) -> windows_core::Result<()> {
        Err(Error::from_hresult(E_NOTIMPL))
    }

    fn QueryGetData(&self, pformatetc: *const FORMATETC) -> HRESULT {
        if pformatetc.is_null() {
            return DV_E_FORMATETC;
        }
        let fe = unsafe { *pformatetc };
        if fe.cfFormat == CF_HDROP_U16
            && fe.dwAspect == DVASPECT_CONTENT.0
            && (fe.tymed & (TYMED_HGLOBAL.0 as u32)) != 0
        {
            S_OK
        } else {
            S_FALSE
        }
    }

    fn GetCanonicalFormatEtc(&self, _pformatectin: *const FORMATETC, pformatetcout: *mut FORMATETC) -> HRESULT {
        if !pformatetcout.is_null() {
            unsafe {
                *pformatetcout = FORMATETC {
                    cfFormat: CF_HDROP_U16,
                    ptd: std::ptr::null_mut(),
                    dwAspect: DVASPECT_CONTENT.0,
                    lindex: -1,
                    tymed: TYMED_HGLOBAL.0 as u32,
                };
            }
        }
        DATA_S_SAMEFORMATETC
    }

    fn SetData(&self, _pformatetc: *const FORMATETC, _pmedium: *const STGMEDIUM, _frelease: BOOL) -> windows_core::Result<()> {
        Err(Error::from_hresult(E_NOTIMPL))
    }

    fn EnumFormatEtc(&self, dwdirection: u32) -> windows_core::Result<IEnumFORMATETC> {
        if dwdirection != DATADIR_GET.0 as u32 {
            return Err(Error::from_hresult(E_NOTIMPL));
        }
        Ok(DeskFormatEnum { index: Cell::new(0) }.into())
    }

    fn DAdvise(&self, _pformatetc: *const FORMATETC, _advf: u32, _padvsink: windows_core::Ref<'_, IAdviseSink>) -> windows_core::Result<u32> {
        Err(Error::from_hresult(E_NOTIMPL))
    }

    fn DUnadvise(&self, _dwconnection: u32) -> windows_core::Result<()> {
        Err(Error::from_hresult(E_NOTIMPL))
    }

    fn EnumDAdvise(&self) -> windows_core::Result<IEnumSTATDATA> {
        Err(Error::from_hresult(E_NOTIMPL))
    }
}

#[implement(IEnumFORMATETC)]
struct DeskFormatEnum {
    index: Cell<u32>,
}

impl IEnumFORMATETC_Impl for DeskFormatEnum_Impl {
    fn Next(&self, celt: u32, rgelt: *mut FORMATETC, pceltfetched: *mut u32) -> HRESULT {
        let mut n = 0u32;
        while n < celt && self.index.get() < 1 {
            unsafe {
                *rgelt.add(n as usize) = FORMATETC {
                    cfFormat: CF_HDROP_U16,
                    ptd: std::ptr::null_mut(),
                    dwAspect: DVASPECT_CONTENT.0,
                    lindex: -1,
                    tymed: TYMED_HGLOBAL.0 as u32,
                };
            }
            self.index.set(1);
            n += 1;
        }
        if !pceltfetched.is_null() {
            unsafe { *pceltfetched = n; }
        }
        if n < celt { S_FALSE } else { S_OK }
    }

    fn Skip(&self, celt: u32) -> windows_core::Result<()> {
        let cur = self.index.get();
        self.index.set(cur.saturating_add(celt).min(1));
        Ok(())
    }

    fn Reset(&self) -> windows_core::Result<()> {
        self.index.set(0);
        Ok(())
    }

    fn Clone(&self) -> windows_core::Result<IEnumFORMATETC> {
        Ok(DeskFormatEnum { index: Cell::new(self.index.get()) }.into())
    }
}

fn make_shell_data_object(paths: &[PathBuf]) -> Result<IDataObject, String> {
    let parent0 = paths[0].parent().map(|p| p.to_path_buf());
    let same_parent = parent0.is_some() && paths.iter().all(|p| p.parent() == parent0.as_deref());
    if same_parent {
        if let Some(parent) = &parent0 {
            if let Ok(obj) = unsafe { try_shell_data_object(parent, paths) } {
                return Ok(obj);
            }
        }
    }
    Ok(DeskDataObject { hdrop: build_hdrop(paths)? }.into())
}

/// 执行 Shell 拖放循环。必须在已 OleInitialize 的线程上调用；
/// SHDoDragDrop 内部泵送 OLE 模态消息循环，直到 drop 或 cancel 才返回。
/// 回调参数为最终 DROPEFFECT：COPY = 输入框复制，MOVE = 资源管理器/桌面迁移，0 = 目标拒绝。
/// 返回 false 表示 OleInitialize 失败（如主线程已是 MTA），由调用方降级 STA 线程。
fn run_ole_drag(paths: &[PathBuf], on_end: impl FnOnce(u32) + Send, tag: &str) -> bool {
    if let Err(e) = unsafe { OleInitialize(None) } {
        crate::append_app_log(&format!("[file-desk] {tag} OLE 初始化失败 hr=0x{:08X}", e.code().0 as u32));
        return false;
    }
    let data = match make_shell_data_object(paths) {
        Ok(d) => d,
        Err(e) => {
            crate::append_app_log(&format!("[file-desk] {tag} {e}"));
            unsafe { OleUninitialize(); }
            on_end(0);
            return true;
        }
    };
    // 拖出前自检：确认数据对象确实提供 CF_HDROP（此前 effect=0 的根因即数据对象不含此格式）。
    let fe = FORMATETC {
        cfFormat: CF_HDROP_U16,
        ptd: std::ptr::null_mut(),
        dwAspect: DVASPECT_CONTENT.0,
        lindex: -1,
        tymed: TYMED_HGLOBAL.0 as u32,
    };
    let qhr = unsafe { data.QueryGetData(&fe) };
    let ghr = match unsafe { data.GetData(&fe) } {
        Ok(med) => {
            let p = unsafe { GlobalLock(med.u.hGlobal) };
            let info = if p.is_null() {
                "GlobalLock 失败".to_string()
            } else {
                let hdr = unsafe { std::slice::from_raw_parts(p as *const u8, 20) };
                let pfiles = u32::from_le_bytes(hdr[0..4].try_into().unwrap_or([0; 4]));
                let fwide = u32::from_le_bytes(hdr[16..20].try_into().unwrap_or([0; 4]));
                let first = unsafe {
                    std::ffi::CStr::from_ptr(
                        (p as *const u8).add(pfiles as usize) as *const std::ffi::c_char
                    )
                }.to_string_lossy().into_owned();
                unsafe { let _ = GlobalUnlock(med.u.hGlobal); }
                format!("pFiles={pfiles} fWide={fwide} first={first}")
            };
            unsafe { ReleaseStgMedium(&med); }
            info
        }
        Err(e) => format!("GetData 失败 hr=0x{:08X}", e.code().0 as u32),
    };
    crate::append_app_log(&format!(
        "[file-desk] {tag} 数据对象自检 QueryGetData(CF_HDROP)=0x{:08X} {ghr}",
        qhr.0 as u32
    ));
    // 按住 Shift 时只允许 MOVE：跨盘拖到资源管理器/桌面也能强制迁移（同 Windows 资源管理器语义）。
    // 不按 Shift 时 COPY|MOVE 由目标决定：输入框/聊天框选 COPY，资源管理器/桌面同盘选 MOVE。
    let shift_held = unsafe { GetAsyncKeyState(0x10) } < 0; // VK_SHIFT
    let allowed = if shift_held {
        DROPEFFECT_MOVE
    } else {
        DROPEFFECT_COPY | DROPEFFECT_MOVE
    };
    // ★改用 Shell 官方 SHDoDragDrop：pdsrc=NULL 由 Shell 创建标准 IDropSource 与拖动图像，
    //   与资源管理器发起的文件拖放完全同源，避免自定义 IDropSource 的兼容差异。
    let mut effect = 0u32;
    let rc = unsafe {
        SHDoDragDrop(
            HWND::default(),
            // ★必须传 COM 接口指针本身 (data.as_raw())，不能传 &data（那是指向智能指针变量的地址）。
            //   传 &data 会让 Shell 把栈上指针当 vtable 读，直接崩溃/卡死，拖放会话根本不会返回。
            data.as_raw() as *const c_void,
            std::ptr::null(),
            allowed.0,
            &mut effect,
        )
    };
    crate::append_app_log(&format!(
        "[file-desk] {tag} SHDoDragDrop 结束 hr=0x{:08X} effect={} allowed={} shift={}",
        rc as u32, effect, allowed.0, shift_held
    ));
    unsafe { OleUninitialize(); }
    on_end(effect);
    true
}

/// 在主 UI 线程同步启动原生 OLE 拖出。
/// ★根因：WebView2 在 mousedown 后由主 UI 线程持有鼠标捕获（SetCapture），
///   在独立线程调用 DoDragDrop 无法夺取该捕获，OLE 拖放无法接管鼠标 → 拖动无响应。
///   必须在拥有 WebView2 HWND 的主线程调用（与 Electron/Chromium startDrag 一致）。
pub fn drag_out_on_main_thread<F: FnOnce(u32) + Send + Clone + 'static>(
    paths: Vec<PathBuf>,
    on_end: F,
) -> Result<(), String> {
    crate::append_app_log(&format!("[file-desk] 主线程 OLE 拖出开始 files={}", paths.len()));
    if run_ole_drag(&paths, on_end.clone(), "主线程") {
        return Ok(());
    }
    // 主线程 COM 已初始化为 MTA 时降级到独立 STA 线程。
    crate::append_app_log("[file-desk] 主线程 COM 为 MTA，降级 STA 线程拖出");
    std::thread::spawn(move || {
        run_ole_drag(&paths, on_end, "STA线程");
    });
    Ok(())
}

/// 独立 STA 线程入口（run_on_main_thread 派发失败时的兜底）。
pub fn drag_out_async<F: FnOnce(u32) + Send + 'static>(
    paths: Vec<PathBuf>,
    on_end: F,
) -> Result<(), String> {
    std::thread::spawn(move || {
        run_ole_drag(&paths, on_end, "STA线程");
    });
    Ok(())
}
