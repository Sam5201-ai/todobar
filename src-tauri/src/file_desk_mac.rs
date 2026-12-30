//! macOS 原生文件操作（桌面文件整理）。
//!
//! 仅在 cfg(target_os = "macos") 下编译；Windows 侧对应实现见 file_desk_win.rs。
//! AppKit / NSPasteboard 访问必须派发主线程（见 clipboard.rs 的线程约束），
//! Foundation 的 NSFileManager 可在后台线程调用。

#![cfg(target_os = "macos")]

use std::cell::RefCell;
use std::path::{Path, PathBuf};
use std::sync::{mpsc, Mutex};
use std::time::Duration;

use objc2::rc::Retained;
use objc2::runtime::{NSObjectProtocol, ProtocolObject};
use objc2::{AnyThread, DefinedClass, MainThreadMarker, MainThreadOnly};
use objc2_app_kit::{
    NSApplication, NSDragOperation, NSDraggingContext, NSDraggingItem, NSDraggingSession,
    NSDraggingSource, NSEventType, NSPasteboard, NSPasteboardWriting, NSWindow,
};
use objc2_foundation::{NSArray, NSObject, NSPoint, NSRect, NSSize, NSString, NSURL};
use tauri::{AppHandle, Emitter, Manager};

/// 把文件或目录移入系统废纸篓（替代直接 remove_file/remove_dir_all）。
/// 失败时返回 Err，调用方应保留源文件，绝不能降级为永久删除。
pub fn move_to_trash(path: &Path) -> Result<(), String> {
    use objc2_foundation::NSFileManager;

    if !path.exists() {
        return Ok(());
    }
    let s = path.to_string_lossy();
    let url = NSURL::fileURLWithPath(&NSString::from_str(&s));
    NSFileManager::defaultManager()
        .trashItemAtURL_resultingItemURL_error(&url, None)
        .map_err(|e| format!("移入废纸篓失败: {e:?}"))
}

/// 把文件对象（public.file-url）写入系统剪贴板，供 Finder / 其他 App 直接粘贴文件。
/// NSPasteboard 有主线程约束，故同步派发主线程并等待结果（2s 超时）。
pub fn copy_files_to_pasteboard(app: &AppHandle, paths: &[PathBuf]) -> Result<(), String> {
    if paths.is_empty() {
        return Err("没有可复制的文件".into());
    }
    let paths = paths.to_vec();
    let (tx, rx) = mpsc::channel();
    app.run_on_main_thread(move || {
        let result = (|| -> Result<(), String> {
            let writers: Vec<Retained<ProtocolObject<dyn NSPasteboardWriting>>> = paths
                .iter()
                .map(|p| {
                    let url = NSURL::fileURLWithPath(&NSString::from_str(&p.to_string_lossy()));
                    ProtocolObject::<dyn NSPasteboardWriting>::from_retained(url)
                })
                .collect();
            let array = NSArray::from_retained_slice(&writers);
            let pb = NSPasteboard::generalPasteboard();
            pb.clearContents();
            if !pb.writeObjects(&array) {
                return Err("写入系统剪贴板失败".into());
            }
            Ok(())
        })();
        let _ = tx.send(result);
    })
    .map_err(|e| format!("派发主线程复制文件失败: {e}"))?;
    rx.recv_timeout(Duration::from_secs(2))
        .map_err(|_| "写入系统剪贴板超时".to_string())?
}

struct DragSourceIvars {
    on_end: Mutex<Option<Box<dyn FnOnce(NSDragOperation) + Send>>>,
}

objc2::define_class!(
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[ivars = DragSourceIvars]
    struct DeskDragSource;

    unsafe impl NSObjectProtocol for DeskDragSource {}

    unsafe impl NSDraggingSource for DeskDragSource {
        #[unsafe(method(draggingSession:sourceOperationMaskForDraggingContext:))]
        fn draggingSession_sourceOperationMaskForDraggingContext(
            &self,
            _session: &NSDraggingSession,
            _context: NSDraggingContext,
        ) -> NSDragOperation {
            // 允许复制到其他 App，迁移到 Finder/桌面由 ended 回调的 operation 判定。
            NSDragOperation::Copy | NSDragOperation::Move
        }

        #[unsafe(method(draggingSession:endedAtPoint:operation:))]
        fn draggingSession_endedAtPoint_operation(
            &self,
            _session: &NSDraggingSession,
            _screen_point: NSPoint,
            operation: NSDragOperation,
        ) {
            if let Ok(mut cb) = self.ivars().on_end.lock() {
                if let Some(cb) = cb.take() {
                    cb(operation);
                }
            }
            ACTIVE_SOURCE.with(|s| *s.borrow_mut() = None);
        }
    }
);

impl DeskDragSource {
    fn new(
        mtm: MainThreadMarker,
        on_end: impl FnOnce(NSDragOperation) + Send + 'static,
    ) -> Retained<Self> {
        let this = Self::alloc(mtm).set_ivars(DragSourceIvars {
            on_end: Mutex::new(Some(Box::new(on_end))),
        });
        // SAFETY: NSObject 的 init 无额外要求。
        unsafe { objc2::msg_send![super(this), init] }
    }
}

thread_local! {
    /// 保持 dragging source 存活直至 ended 回调，避免 AppKit 不 retain 时悬垂。
    static ACTIVE_SOURCE: RefCell<Option<Retained<ProtocolObject<dyn NSDraggingSource>>>> =
        RefCell::new(None);
}

/// 发起 macOS 原生拖出（NSDraggingSession），拖到 Finder/桌面时迁移删源（走废纸篓），
/// 拖到其他 App 仅复制、保留源文件。
///
/// ★必须在主线程调用，且依赖当前真实鼠标事件（NSApp.currentEvent）；
/// 任一前置条件不满足即返回 Err 并发 drag-end，绝不崩溃或误删。
pub fn begin_drag_out(
    app: &AppHandle,
    paths: Vec<PathBuf>,
    items: Vec<(String, PathBuf)>,
) -> Result<(), String> {
    if paths.is_empty() {
        let _ = app.emit("file-desk://drag-end", ());
        return Err("所选文件已不存在，无法拖出".into());
    }
    let (tx, rx) = mpsc::channel();
    let app_clone = app.clone();
    app.run_on_main_thread(move || {
        let result = (|| -> Result<(), String> {
            let _mtm = MainThreadMarker::new().ok_or("拖出必须在主线程发起")?;
            let ns_app = NSApplication::sharedApplication(_mtm);
            let event = ns_app.currentEvent().ok_or("未获取到当前鼠标事件")?;
            let et = event.r#type();
            if et != NSEventType::LeftMouseDown && et != NSEventType::LeftMouseDragged {
                return Err("当前鼠标事件不支持原生拖出".into());
            }
            let win = app_clone.get_webview_window("main").ok_or("主窗口不存在")?;
            let ptr = win.ns_window().map_err(|e| e.to_string())?;
            if ptr.is_null() {
                return Err("无法获取主窗口 NSWindow".into());
            }
            // SAFETY: Tauri 在主线程返回的是有效 NSWindow 指针。
            let ns_win: &NSWindow = unsafe { &*ptr.cast::<NSWindow>() };
            let view = ns_win.contentView().ok_or("无法获取主窗口 contentView")?;

            let dragging_items: Vec<Retained<NSDraggingItem>> = paths
                .iter()
                .map(|p| {
                    let url = NSURL::fileURLWithPath(&NSString::from_str(&p.to_string_lossy()));
                    let writer: Retained<ProtocolObject<dyn NSPasteboardWriting>> =
                        ProtocolObject::<dyn NSPasteboardWriting>::from_retained(url);
                    let item =
                        NSDraggingItem::initWithPasteboardWriter(NSDraggingItem::alloc(), &writer);
                    item.setDraggingFrame(NSRect::new(
                        NSPoint::new(0.0, 0.0),
                        NSSize::new(32.0, 32.0),
                    ));
                    item
                })
                .collect();
            let array = NSArray::from_retained_slice(&dragging_items);

            let app_bg = app_clone.clone();
            let source = DeskDragSource::new(_mtm, move |operation| {
                // NSDragOperation::Move 表示 Finder/桌面接受了迁移；其余按复制处理，不删源。
                let is_move = operation.contains(NSDragOperation::Move)
                    || operation.contains(NSDragOperation::Delete);
                let effect = if is_move { 2 } else { 0 };
                let items_bg = items.clone();
                std::thread::spawn(move || {
                    crate::file_desk::finish_drag_out(effect, is_move, items_bg, &app_bg);
                });
            });
            let source_proto: Retained<ProtocolObject<dyn NSDraggingSource>> =
                ProtocolObject::<dyn NSDraggingSource>::from_retained(source);
            ACTIVE_SOURCE.with(|s| *s.borrow_mut() = Some(source_proto.clone()));

            // 先回报「启动成功」，再进入模态拖拽循环（松手后才返回）。
            let _ = tx.send(Ok(()));
            let _session =
                view.beginDraggingSessionWithItems_event_source(&array, &event, &source_proto);
            Ok(())
        })();
        if result.is_err() {
            let _ = tx.send(result.clone());
            let _ = app_clone.emit("file-desk://drag-end", ());
        }
    })
    .map_err(|e| format!("派发主线程拖出失败: {e}"))?;
    rx.recv_timeout(Duration::from_secs(3))
        .map_err(|_| "原生拖出启动超时".to_string())?
}
