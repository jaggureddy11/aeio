use std::collections::VecDeque;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use base64::Engine;
use chrono::Utc;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter};

/// Represents an available display or capture target.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CaptureSource {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub width: u32,
    pub height: u32,
    pub is_primary: bool,
}

fn default_capture_backend() -> String {
    "unavailable".to_string()
}

/// Telemetry summary of the live screen stream worker.
///
/// # Phase 2 Upgrade Hook
/// - **macOS**: Swap `CGDisplayCreateImage` for `ScreenCaptureKit` (`SCStream`) to enable
///   hardware-accelerated multi-display/window streaming with lower CPU overhead and
///   zero per-frame full-surface copies.
/// - **Windows**: Swap the GDI/PowerShell `CopyFromScreen` fallback for
///   `Windows.Graphics.Capture` (`IGraphicsCaptureItem` + Direct3D11 frame pool).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ScreenStreamStatus {
    pub running: bool,
    pub fps: f32,
    pub max_frames: usize,
    pub diff_threshold: f32,
    pub latest_seq: u64,
    pub frames_captured: u64,
    pub frames_skipped_unchanged: u64,
    pub frames_dropped_stale: u64,
    pub buffered_frames: usize,
    #[serde(default)]
    pub last_capture_ms: Option<f64>,
    #[serde(default = "default_capture_backend")]
    pub capture_backend: String,
}

fn default_scale_factor() -> f64 {
    1.0
}

/// Single ephemeral in-memory frame captured by the stream worker.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EphemeralFrame {
    pub seq: u64,
    pub timestamp_ms: i64,
    pub width: u32,
    pub height: u32,
    #[serde(default)]
    pub logical_width: u32,
    #[serde(default)]
    pub logical_height: u32,
    #[serde(default)]
    pub origin_x: f64,
    #[serde(default)]
    pub origin_y: f64,
    #[serde(default = "default_scale_factor")]
    pub scale_factor: f64,
    pub hash: String,
    pub changed: bool,
    pub base64: String,
    pub mime: String,
}

/// Integer rectangle in physical capture pixel coordinates (top-left origin).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct PixelRect {
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
}

/// Converts a logical-point accessibility rectangle `(lx, ly, lw, lh)` into physical
/// capture pixel coordinates on a display with origin `(origin_x, origin_y)`, scale factor
/// `scale_factor`, and pixel size `(frame_width, frame_height)`.
///
/// Clips cleanly to the frame bounds and returns `None` if the rectangle is degenerate
/// or lies completely outside the display.
pub fn map_logical_rect_to_capture_pixels(
    lx: f64,
    ly: f64,
    lw: f64,
    lh: f64,
    origin_x: f64,
    origin_y: f64,
    scale_factor: f64,
    frame_width: u32,
    frame_height: u32,
) -> Option<PixelRect> {
    if !lx.is_finite() || !ly.is_finite() || !lw.is_finite() || !lh.is_finite() {
        return None;
    }
    if lw <= 0.0 || lh <= 0.0 || frame_width == 0 || frame_height == 0 {
        return None;
    }
    let scale = if scale_factor.is_finite() && scale_factor > 0.0 {
        scale_factor
    } else {
        1.0
    };

    let rel_x0 = (lx - origin_x) * scale;
    let rel_y0 = (ly - origin_y) * scale;
    let rel_x1 = (lx + lw - origin_x) * scale;
    let rel_y1 = (ly + lh - origin_y) * scale;

    let fw = frame_width as f64;
    let fh = frame_height as f64;

    let x0 = rel_x0.floor().clamp(0.0, fw);
    let y0 = rel_y0.floor().clamp(0.0, fh);
    let x1 = rel_x1.ceil().clamp(0.0, fw);
    let y1 = rel_y1.ceil().clamp(0.0, fh);

    if x1 <= x0 || y1 <= y0 {
        return None;
    }

    Some(PixelRect {
        x: x0 as u32,
        y: y0 as u32,
        width: (x1 - x0) as u32,
        height: (y1 - y0) as u32,
    })
}

/// Returns `(logical_width, logical_height, origin_x, origin_y, scale_factor)` for a display ID.
fn resolve_display_geometry(display_id: u32, pixel_width: u32, pixel_height: u32) -> (u32, u32, f64, f64, f64) {
    #[cfg(target_os = "macos")]
    {
        #[repr(C)]
        #[derive(Copy, Clone)]
        struct CGPoint {
            x: f64,
            y: f64,
        }
        #[repr(C)]
        #[derive(Copy, Clone)]
        struct CGSize {
            width: f64,
            height: f64,
        }
        #[repr(C)]
        #[derive(Copy, Clone)]
        struct CGRect {
            origin: CGPoint,
            size: CGSize,
        }
        #[link(name = "CoreGraphics", kind = "framework")]
        extern "C" {
            fn CGDisplayBounds(display: u32) -> CGRect;
        }
        unsafe {
            let rect = CGDisplayBounds(display_id);
            if rect.size.width > 0.0 && rect.size.height > 0.0 {
                let lw = rect.size.width.round() as u32;
                let lh = rect.size.height.round() as u32;
                let scale = if lw > 0 { pixel_width as f64 / lw as f64 } else { 1.0 };
                return (lw, lh, rect.origin.x, rect.origin.y, scale);
            }
        }
    }
    (pixel_width, pixel_height, 0.0, 0.0, 1.0)
}

/// Returns `(logical_width, logical_height, origin_x, origin_y, scale_factor)` for the main display.
fn resolve_main_display_geometry(pixel_width: u32, pixel_height: u32) -> (u32, u32, f64, f64, f64) {
    #[cfg(target_os = "macos")]
    {
        #[link(name = "CoreGraphics", kind = "framework")]
        extern "C" {
            fn CGMainDisplayID() -> u32;
        }
        return resolve_display_geometry(unsafe { CGMainDisplayID() }, pixel_width, pixel_height);
    }
    #[cfg(not(target_os = "macos"))]
    {
        resolve_display_geometry(0, pixel_width, pixel_height)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct ScreenFrameEvent {
    seq: u64,
    timestamp_ms: i64,
    width: u32,
    height: u32,
    hash: String,
    changed: bool,
}

struct StreamState {
    running: bool,
    fps: f32,
    max_frames: usize,
    diff_threshold: f32,
    latest_seq: u64,
    frames_captured: u64,
    frames_skipped_unchanged: u64,
    frames_dropped_stale: u64,
    frames: VecDeque<EphemeralFrame>,
    last_raw_bytes: Option<Vec<u8>>,
    last_capture_ms: Option<f64>,
    capture_backend: String,
}

impl Default for StreamState {
    fn default() -> Self {
        Self {
            running: false,
            fps: 2.0,
            max_frames: 6,
            diff_threshold: 0.005,
            latest_seq: 0,
            frames_captured: 0,
            frames_skipped_unchanged: 0,
            frames_dropped_stale: 0,
            frames: VecDeque::with_capacity(6),
            last_raw_bytes: None,
            last_capture_ms: None,
            capture_backend: default_capture_backend(),
        }
    }
}

fn status_from_state(state: &StreamState) -> ScreenStreamStatus {
    ScreenStreamStatus {
        running: state.running,
        fps: state.fps,
        max_frames: state.max_frames,
        diff_threshold: state.diff_threshold,
        latest_seq: state.latest_seq,
        frames_captured: state.frames_captured,
        frames_skipped_unchanged: state.frames_skipped_unchanged,
        frames_dropped_stale: state.frames_dropped_stale,
        buffered_frames: state.frames.len(),
        last_capture_ms: state.last_capture_ms,
        capture_backend: state.capture_backend.clone(),
    }
}

fn record_capture_telemetry(backend: &str, capture_ms: Option<f64>) {
    let mut state = stream_lock().lock().unwrap_or_else(|e| e.into_inner());
    state.capture_backend = backend.to_string();
    state.last_capture_ms = capture_ms;
}

/// RAII cleanup guard ensuring temporary capture PNGs are always deleted immediately after reading.
pub struct TempFileGuard(pub PathBuf);

impl Drop for TempFileGuard {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

static STREAM_STATE: OnceLock<Mutex<StreamState>> = OnceLock::new();
static STREAM_GEN: AtomicU64 = AtomicU64::new(0);

fn stream_lock() -> &'static Mutex<StreamState> {
    STREAM_STATE.get_or_init(|| Mutex::new(StreamState::default()))
}

/// Fast deterministic byte-sample change detector returning a normalized difference in `0.0..=1.0`.
/// Samples up to 4096 evenly-spaced positions across the frame payload for O(1) latency.
pub fn compute_frame_diff(prev: &[u8], curr: &[u8]) -> f32 {
    if prev.is_empty() && curr.is_empty() {
        return 0.0;
    }
    if prev.is_empty() || curr.is_empty() {
        return 1.0;
    }
    if prev == curr {
        return 0.0;
    }

    let min_len = prev.len().min(curr.len());
    let max_len = prev.len().max(curr.len());
    let len_ratio_diff = (max_len - min_len) as f32 / max_len as f32;

    const MAX_SAMPLES: usize = 4096;
    let samples = min_len.min(MAX_SAMPLES);
    let step = if samples > 1 {
        (min_len - 1) as f64 / (samples - 1) as f64
    } else {
        1.0
    };

    let mut diff_count = 0usize;
    for i in 0..samples {
        let idx = (i as f64 * step).round() as usize;
        if prev[idx] != curr[idx] {
            diff_count += 1;
        }
    }

    let content_diff = diff_count as f32 / samples as f32;
    let combined = content_diff.max(len_ratio_diff * 0.5 + content_diff * 0.5);
    combined.clamp(0.0, 1.0)
}

fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    format!("{:x}", hasher.finalize())
}

/// Returns active display IDs for multi-monitor capture support.
/// On macOS uses CoreGraphics `CGGetActiveDisplayList`; falls back to `[0]` on other platforms.
pub fn list_active_display_ids() -> Vec<u32> {
    #[cfg(target_os = "macos")]
    {
        #[link(name = "CoreGraphics", kind = "framework")]
        extern "C" {
            fn CGGetActiveDisplayList(
                max_displays: u32,
                active_displays: *mut u32,
                display_count: *mut u32,
            ) -> i32;
            fn CGMainDisplayID() -> u32;
        }
        unsafe {
            let mut displays = [0u32; 16];
            let mut count: u32 = 0;
            if CGGetActiveDisplayList(16, displays.as_mut_ptr(), &mut count) == 0 && count > 0 {
                return displays[..count as usize].to_vec();
            }
            return vec![CGMainDisplayID()];
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        vec![0]
    }
}

/// Lists available displays/capture sources. Uses Tauri monitor enumeration when available.
pub fn list_capture_sources(app: Option<&AppHandle>) -> Vec<CaptureSource> {
    if let Some(app_handle) = app {
        if let Ok(monitors) = app_handle.available_monitors() {
            if !monitors.is_empty() {
                let primary_name = app_handle
                    .primary_monitor()
                    .ok()
                    .flatten()
                    .and_then(|m| m.name().cloned());

                return monitors
                    .into_iter()
                    .enumerate()
                    .map(|(idx, monitor)| {
                        let name = monitor
                            .name()
                            .cloned()
                            .unwrap_or_else(|| format!("Display {}", idx + 1));
                        let size = monitor.size();
                        let is_primary = primary_name
                            .as_deref()
                            .map(|p| p == name.as_str())
                            .unwrap_or(idx == 0);
                        CaptureSource {
                            id: format!("display-{}", idx),
                            name,
                            kind: "screen".to_string(),
                            width: size.width,
                            height: size.height,
                            is_primary,
                        }
                    })
                    .collect();
            }
        }
    }

    vec![CaptureSource {
        id: "display-0".to_string(),
        name: "Primary Display".to_string(),
        kind: "screen".to_string(),
        width: 1920,
        height: 1080,
        is_primary: true,
    }]
}

#[cfg(target_os = "macos")]
mod macos {
    use std::ffi::{c_char, c_void, CString};

    type CFTypeRef = *const c_void;
    type CFAllocatorRef = *const c_void;
    type CFDataRef = *const c_void;
    type CFMutableDataRef = *mut c_void;
    type CFStringRef = *const c_void;
    type CFDictionaryRef = *const c_void;
    type CFIndex = isize;
    type CFStringEncoding = u32;
    type CGDirectDisplayID = u32;
    type CGImageRef = *const c_void;
    type CGImageDestinationRef = *mut c_void;

    const K_CF_STRING_ENCODING_UTF8: CFStringEncoding = 0x0800_0100;

    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFRelease(cf: CFTypeRef);
        fn CFDataCreateMutable(allocator: CFAllocatorRef, capacity: CFIndex) -> CFMutableDataRef;
        fn CFDataGetLength(the_data: CFDataRef) -> CFIndex;
        fn CFDataGetBytePtr(the_data: CFDataRef) -> *const u8;
        fn CFStringCreateWithCString(
            alloc: CFAllocatorRef,
            c_str: *const c_char,
            encoding: CFStringEncoding,
        ) -> CFStringRef;
    }

    type CGColorSpaceRef = *const c_void;
    type CGContextRef = *mut c_void;
    type CGFloat = f64;

    #[repr(C)]
    #[derive(Copy, Clone)]
    struct CGPoint {
        x: CGFloat,
        y: CGFloat,
    }
    #[repr(C)]
    #[derive(Copy, Clone)]
    struct CGSize {
        width: CGFloat,
        height: CGFloat,
    }
    #[repr(C)]
    #[derive(Copy, Clone)]
    struct CGRect {
        origin: CGPoint,
        size: CGSize,
    }

    // kCGImageAlphaPremultipliedLast (1) | kCGBitmapByteOrder32Big (4 << 12) = 0x4001
    const K_CG_BITMAP_INFO_RGBA: u32 = 1 | (4 << 12);

    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGMainDisplayID() -> CGDirectDisplayID;
        fn CGDisplayCreateImage(display_id: CGDirectDisplayID) -> CGImageRef;
        fn CGImageGetWidth(image: CGImageRef) -> usize;
        fn CGImageGetHeight(image: CGImageRef) -> usize;
        fn CGColorSpaceCreateDeviceRGB() -> CGColorSpaceRef;
        fn CGBitmapContextCreate(
            data: *mut c_void,
            width: usize,
            height: usize,
            bits_per_component: usize,
            bytes_per_row: usize,
            space: CGColorSpaceRef,
            bitmap_info: u32,
        ) -> CGContextRef;
        fn CGContextDrawImage(c: CGContextRef, rect: CGRect, image: CGImageRef);
        fn CGContextSetRGBFillColor(
            c: CGContextRef,
            red: CGFloat,
            green: CGFloat,
            blue: CGFloat,
            alpha: CGFloat,
        );
        fn CGContextFillRect(c: CGContextRef, rect: CGRect);
        fn CGBitmapContextCreateImage(c: CGContextRef) -> CGImageRef;
    }

    #[link(name = "ImageIO", kind = "framework")]
    extern "C" {
        fn CGImageDestinationCreateWithData(
            data: CFMutableDataRef,
            type_: CFStringRef,
            count: usize,
            options: CFDictionaryRef,
        ) -> CGImageDestinationRef;
        fn CGImageDestinationAddImage(
            idst: CGImageDestinationRef,
            image: CGImageRef,
            properties: CFDictionaryRef,
        );
        fn CGImageDestinationFinalize(idst: CGImageDestinationRef) -> bool;
    }

    /// RAII guard for owned CoreFoundation / CoreGraphics / ImageIO objects (`CFRelease` on drop).
    struct CFRef(CFTypeRef);

    impl CFRef {
        unsafe fn from_owned(ptr: CFTypeRef) -> Option<Self> {
            if ptr.is_null() {
                None
            } else {
                Some(Self(ptr))
            }
        }

        fn as_ptr(&self) -> CFTypeRef {
            self.0
        }
    }

    impl Drop for CFRef {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe { CFRelease(self.0) };
            }
        }
    }

    /// Paints solid black rectangles over `mask_rects` (top-left pixel coords) on a `CGImageRef`.
    /// CoreGraphics bitmap contexts use a bottom-left origin, so Y is flipped per rectangle.
    unsafe fn apply_masks_to_cgimage(
        image: CGImageRef,
        width: usize,
        height: usize,
        mask_rects: &[super::PixelRect],
    ) -> Result<CFRef, String> {
        let color_space = CFRef::from_owned(CGColorSpaceCreateDeviceRGB() as CFTypeRef)
            .ok_or_else(|| "CGColorSpaceCreateDeviceRGB returned null".to_string())?;
        let bytes_per_row = width
            .checked_mul(4)
            .ok_or_else(|| "Bitmap bytes_per_row overflow".to_string())?;
        let ctx = CFRef::from_owned(CGBitmapContextCreate(
            std::ptr::null_mut(),
            width,
            height,
            8,
            bytes_per_row,
            color_space.as_ptr(),
            K_CG_BITMAP_INFO_RGBA,
        ) as CFTypeRef)
        .ok_or_else(|| "CGBitmapContextCreate returned null".to_string())?;

        let full_rect = CGRect {
            origin: CGPoint { x: 0.0, y: 0.0 },
            size: CGSize {
                width: width as f64,
                height: height as f64,
            },
        };
        CGContextDrawImage(ctx.as_ptr() as CGContextRef, full_rect, image);
        CGContextSetRGBFillColor(ctx.as_ptr() as CGContextRef, 0.0, 0.0, 0.0, 1.0);

        let h_f64 = height as f64;
        for r in mask_rects {
            let cg_y = (h_f64 - (r.y as f64 + r.height as f64)).max(0.0);
            let rect = CGRect {
                origin: CGPoint {
                    x: r.x as f64,
                    y: cg_y,
                },
                size: CGSize {
                    width: r.width as f64,
                    height: r.height as f64,
                },
            };
            CGContextFillRect(ctx.as_ptr() as CGContextRef, rect);
        }

        CFRef::from_owned(CGBitmapContextCreateImage(ctx.as_ptr() as CGContextRef) as CFTypeRef)
            .ok_or_else(|| "CGBitmapContextCreateImage returned null".to_string())
    }

    /// Captures the target display (`display_id`) in-process via CoreGraphics, re-verifies
    /// visible window bounds immediately after capture (masking the union of any window that
    /// moved, resized, appeared, or disappeared), paints solid black rectangles over every
    /// secure/unverified visible region, and encodes via ImageIO.
    pub fn capture_main_display_guarded(
        uti: &str,
        pre_windows: &[crate::accessibility::VisibleWindowInfo],
        scans: &[(u32, crate::accessibility::WindowMaskOutcome)],
    ) -> Result<(Vec<u8>, u32, u32), String> {
        // Select the display containing the topmost normal window, falling back to main display.
        let target_display = unsafe {
            let main_id = CGMainDisplayID();
            let active = super::list_active_display_ids();
            if active.len() > 1 {
                if let Some(top) = pre_windows.iter().find(|w| w.layer == 0) {
                    let cx = top.bounds.x + top.bounds.width * 0.5;
                    let cy = top.bounds.y + top.bounds.height * 0.5;
                    #[link(name = "CoreGraphics", kind = "framework")]
                    extern "C" {
                        fn CGDisplayBounds(display: u32) -> CGRect;
                    }
                    active
                        .into_iter()
                        .find(|&did| {
                            let b = CGDisplayBounds(did);
                            cx >= b.origin.x
                                && cx < b.origin.x + b.size.width
                                && cy >= b.origin.y
                                && cy < b.origin.y + b.size.height
                        })
                        .unwrap_or(main_id)
                } else {
                    main_id
                }
            } else {
                main_id
            }
        };
        capture_display_guarded_by_id(target_display, uti, pre_windows, scans)
    }

    pub fn capture_display_guarded_by_id(
        display_id: u32,
        uti: &str,
        pre_windows: &[crate::accessibility::VisibleWindowInfo],
        scans: &[(u32, crate::accessibility::WindowMaskOutcome)],
    ) -> Result<(Vec<u8>, u32, u32), String> {
        let uti_cstr = CString::new(uti).map_err(|e| format!("Invalid UTI string: {}", e))?;
        unsafe {
            let raw_image = CFRef::from_owned(CGDisplayCreateImage(display_id))
                .ok_or_else(|| "CGDisplayCreateImage returned null".to_string())?;

            // Re-list visible windows immediately after capture to catch any move/resize/popup
            let post_windows = crate::accessibility::list_visible_windows().unwrap_or_default();
            let logical_masks =
                crate::accessibility::compute_masks_for_visible_windows(pre_windows, &post_windows, scans);

            let width = CGImageGetWidth(raw_image.as_ptr());
            let height = CGImageGetHeight(raw_image.as_ptr());
            if width == 0 || height == 0 {
                return Err("CGDisplayCreateImage returned zero-dimension image".to_string());
            }

            let w = u32::try_from(width).unwrap_or(u32::MAX);
            let h = u32::try_from(height).unwrap_or(u32::MAX);

            let (_lw, _lh, origin_x, origin_y, scale_factor) =
                super::resolve_display_geometry(display_id, w, h);
            let pixel_rects: Vec<super::PixelRect> = logical_masks
                .iter()
                .filter_map(|r| {
                    super::map_logical_rect_to_capture_pixels(
                        r.x, r.y, r.width, r.height, origin_x, origin_y, scale_factor, w, h,
                    )
                })
                .collect();

            let masked_holder;
            let image_ptr = if pixel_rects.is_empty() {
                raw_image.as_ptr()
            } else {
                masked_holder = apply_masks_to_cgimage(raw_image.as_ptr(), width, height, &pixel_rects)?;
                masked_holder.as_ptr()
            };

            let data = CFRef::from_owned(CFDataCreateMutable(std::ptr::null(), 0) as CFTypeRef)
                .ok_or_else(|| "CFDataCreateMutable returned null".to_string())?;

            let uti_cf = CFRef::from_owned(CFStringCreateWithCString(
                std::ptr::null(),
                uti_cstr.as_ptr(),
                K_CF_STRING_ENCODING_UTF8,
            ))
            .ok_or_else(|| "CFStringCreateWithCString returned null".to_string())?;

            let dest = CFRef::from_owned(CGImageDestinationCreateWithData(
                data.as_ptr() as CFMutableDataRef,
                uti_cf.as_ptr(),
                1,
                std::ptr::null(),
            ) as CFTypeRef)
            .ok_or_else(|| "CGImageDestinationCreateWithData returned null".to_string())?;

            CGImageDestinationAddImage(
                dest.as_ptr() as CGImageDestinationRef,
                image_ptr,
                std::ptr::null(),
            );

            if !CGImageDestinationFinalize(dest.as_ptr() as CGImageDestinationRef) {
                return Err("CGImageDestinationFinalize failed".to_string());
            }

            let len = CFDataGetLength(data.as_ptr());
            if len <= 0 {
                return Err("Encoded image buffer is empty".to_string());
            }
            let ptr = CFDataGetBytePtr(data.as_ptr());
            if ptr.is_null() {
                return Err("CFDataGetBytePtr returned null".to_string());
            }

            let bytes = std::slice::from_raw_parts(ptr, len as usize).to_vec();
            Ok((bytes, w, h))
        }
    }
}

/// Fail-closed privacy gate checked BEFORE any frame is returned, sent, or saved.
/// Drops the frame if:
/// - the active application bundle ID cannot be determined (indeterminate → fail closed)
/// - secure password input is active (`IsSecureEventInputEnabled()`)
/// - the active application is hard-blocked (password managers, Keychain, terminals, Settings)
pub fn evaluate_frame_privacy_gate(
    active_bundle_id: Option<&str>,
    secure_input_active: bool,
) -> Result<(), String> {
    if secure_input_active {
        return Err("Frame dropped: secure password input is active.".to_string());
    }
    let bundle = active_bundle_id
        .map(|s| s.trim().to_lowercase())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            "Frame dropped (fail closed): active application bundle ID cannot be determined."
                .to_string()
        })?;
    if crate::safety::is_hard_blocked(&bundle) {
        return Err(format!(
            "Frame dropped: sensitive or hard-blocked application '{}' is active.",
            bundle
        ));
    }
    Ok(())
}

/// Checks whether secure password entry is currently active on the host OS.
pub fn is_secure_input_active() -> bool {
    if crate::session::get_session_state().secure_input_detected {
        return true;
    }
    #[cfg(target_os = "macos")]
    {
        #[link(name = "Carbon", kind = "framework")]
        extern "C" {
            fn IsSecureEventInputEnabled() -> bool;
        }
        unsafe {
            return IsSecureEventInputEnabled();
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        false
    }
}

/// Resolves live redaction status and drops the frame if a sensitive app, password
/// input, or indeterminate window is active.
fn check_live_frame_privacy_gate() -> Result<(), String> {
    let secure_input = is_secure_input_active();
    if secure_input {
        return Err("Frame dropped: secure password input is active.".to_string());
    }
    let bundle = crate::tools::os_automation::get_active_window_context()
        .ok()
        .and_then(|ctx| ctx.bundle_id);
    evaluate_frame_privacy_gate(bundle.as_deref(), secure_input)
}

/// Captures a single ephemeral PNG frame into memory with fail-closed privacy gating
/// and pixel-level masking of any `AXSecureTextField` rectangles before encoding.
///
/// Returns `Err` (dropping the frame) if the privacy gate fails or if secure-field
/// rectangles cannot be read from the accessibility tree.
pub fn capture_masked_png_bytes() -> Result<(Vec<u8>, u32, u32), String> {
    capture_ephemeral_bytes()
}

/// Captures a single ephemeral PNG frame into memory, scanning ALL visible windows
/// (not only the focused app) for secure fields and blacking out unverified or moved
/// windows' visible regions before encoding.
fn capture_ephemeral_bytes() -> Result<(Vec<u8>, u32, u32), String> {
    check_live_frame_privacy_gate()?;
    let pre_windows = crate::accessibility::list_visible_windows()
        .map_err(|e| format!("Frame dropped (fail closed): cannot list visible windows: {}", e))?;
    let scans = crate::accessibility::scan_visible_windows(&pre_windows);
    let start = Instant::now();

    #[cfg(target_os = "macos")]
    {
        if let Ok((bytes, width, height)) =
            macos::capture_main_display_guarded("public.png", &pre_windows, &scans)
        {
            let elapsed_ms = start.elapsed().as_secs_f64() * 1000.0;
            record_capture_telemetry("coregraphics_inproc", Some(elapsed_ms));
            return Ok((bytes, width, height));
        }
    }

    // Fail closed if ANY visible window needs masking and we cannot mask on the fallback backend
    let fallback_masks =
        crate::accessibility::compute_masks_for_visible_windows(&pre_windows, &pre_windows, &scans);
    if !fallback_masks.is_empty() {
        return Err(
            "Frame dropped (fail closed): visible window requires masking and pixel masking is unavailable on fallback backend."
                .to_string(),
        );
    }

    let temp_dir = std::env::temp_dir().join("aeio_ephemeral_stream");
    let file_path = temp_dir.join(format!("frame_{}.png", uuid::Uuid::new_v4()));
    let _cleanup = TempFileGuard(file_path.clone());

    let result = (|| -> Result<(Vec<u8>, u32, u32), String> {
        let captured_path = crate::safety::capture_native_screenshot(&file_path)?;
        let bytes = std::fs::read(&captured_path)
            .map_err(|e| format!("Failed to read ephemeral capture bytes: {}", e))?;
        let (width, height) =
            crate::tools::os_automation::get_png_dimensions(&bytes).unwrap_or((1920, 1080));
        Ok((bytes, width, height))
    })();

    let elapsed_ms = start.elapsed().as_secs_f64() * 1000.0;
    match &result {
        Ok(_) => {
            #[cfg(target_os = "macos")]
            let backend = "screencapture_cli";
            #[cfg(not(target_os = "macos"))]
            let backend = "os_capture_cli";
            record_capture_telemetry(backend, Some(elapsed_ms));
        }
        Err(_) => {
            record_capture_telemetry("unavailable", None);
        }
    }

    result
}

fn push_frame_bytes(bytes: Vec<u8>, width: u32, height: u32) -> ScreenFrameEvent {
    let timestamp_ms = Utc::now().timestamp_millis();
    let hash = sha256_hex(&bytes);

    let mut state = stream_lock().lock().unwrap_or_else(|e| e.into_inner());
    let changed = match state.last_raw_bytes.as_deref() {
        None => true,
        Some(prev) => compute_frame_diff(prev, &bytes) >= state.diff_threshold,
    };

    state.latest_seq = state.latest_seq.saturating_add(1);
    let seq = state.latest_seq;
    state.frames_captured = state.frames_captured.saturating_add(1);

    if changed {
        let (logical_width, logical_height, origin_x, origin_y, scale_factor) =
            resolve_main_display_geometry(width, height);
        let base64_payload = format!(
            "data:image/png;base64,{}",
            BASE64_STANDARD.encode(&bytes)
        );
        let frame = EphemeralFrame {
            seq,
            timestamp_ms,
            width,
            height,
            logical_width,
            logical_height,
            origin_x,
            origin_y,
            scale_factor,
            hash: hash.clone(),
            changed: true,
            base64: base64_payload,
            mime: "image/png".to_string(),
        };
        let cap = state.max_frames;
        state.frames.push_back(frame);
        while state.frames.len() > cap {
            state.frames.pop_front();
            state.frames_dropped_stale = state.frames_dropped_stale.saturating_add(1);
        }
        state.last_raw_bytes = Some(bytes);
    } else {
        state.frames_skipped_unchanged = state.frames_skipped_unchanged.saturating_add(1);
    }

    ScreenFrameEvent {
        seq,
        timestamp_ms,
        width,
        height,
        hash,
        changed,
    }
}

/// Starts the background ephemeral screen frame streamer.
pub fn start_screen_stream(
    app: Option<AppHandle>,
    fps: Option<f32>,
    max_frames: Option<usize>,
    diff_threshold: Option<f32>,
) -> ScreenStreamStatus {
    let clamped_fps = fps.unwrap_or(2.0).clamp(0.5, 10.0);
    let clamped_max_frames = max_frames.unwrap_or(6).clamp(1, 30);
    let clamped_threshold = diff_threshold.unwrap_or(0.005).clamp(0.0, 1.0);

    let gen = STREAM_GEN.fetch_add(1, Ordering::SeqCst) + 1;

    let status = {
        let mut state = stream_lock().lock().unwrap_or_else(|e| e.into_inner());
        state.running = true;
        state.fps = clamped_fps;
        state.max_frames = clamped_max_frames;
        state.diff_threshold = clamped_threshold;
        while state.frames.len() > clamped_max_frames {
            state.frames.pop_front();
            state.frames_dropped_stale = state.frames_dropped_stale.saturating_add(1);
        }
        status_from_state(&state)
    };

    if cfg!(not(test)) {
        let interval = Duration::from_secs_f32(1.0 / clamped_fps);
        let _ = std::thread::Builder::new()
            .name(format!("aeio-screen-stream-{}", gen))
            .spawn(move || {
                loop {
                    if STREAM_GEN.load(Ordering::SeqCst) != gen {
                        break;
                    }

                    let tick_start = std::time::Instant::now();
                    if let Ok((bytes, width, height)) = capture_ephemeral_bytes() {
                        if STREAM_GEN.load(Ordering::SeqCst) != gen {
                            break;
                        }
                        let evt = push_frame_bytes(bytes, width, height);
                        if let Some(ref handle) = app {
                            let _ = handle.emit("screen-stream-frame", &evt);
                        }
                    }

                    let elapsed = tick_start.elapsed();
                    if elapsed < interval {
                        std::thread::sleep(interval - elapsed);
                    }
                }
            });
    }

    status
}

/// Stops the live screen stream worker thread cleanly.
pub fn stop_screen_stream() -> ScreenStreamStatus {
    STREAM_GEN.fetch_add(1, Ordering::SeqCst);
    let mut state = stream_lock().lock().unwrap_or_else(|e| e.into_inner());
    state.running = false;
    status_from_state(&state)
}

/// Returns current stream telemetry and ring buffer occupancy.
pub fn get_screen_stream_status() -> ScreenStreamStatus {
    let state = stream_lock().lock().unwrap_or_else(|e| e.into_inner());
    status_from_state(&state)
}

/// Returns the newest buffered ephemeral frame (if any).
pub fn get_latest_frame() -> Option<EphemeralFrame> {
    let state = stream_lock().lock().unwrap_or_else(|e| e.into_inner());
    state.frames.back().cloned()
}

#[cfg(test)]
mod tests {
    use super::*;

    static STREAM_TEST_LOCK: Mutex<()> = Mutex::new(());

    #[test]
    fn test_compute_frame_diff_deterministic() {
        let a = vec![10u8; 1024];
        let b = vec![10u8; 1024];
        assert_eq!(compute_frame_diff(&a, &b), 0.0);

        let c = vec![250u8; 1024];
        assert_eq!(compute_frame_diff(&a, &c), 1.0);

        let mut d = a.clone();
        for i in (0..d.len()).step_by(2) {
            d[i] = 99;
        }
        let diff = compute_frame_diff(&a, &d);
        assert!(diff > 0.4 && diff < 0.6, "expected ~0.5 diff, got {}", diff);

        assert_eq!(compute_frame_diff(&[], &[]), 0.0);
        assert_eq!(compute_frame_diff(&[], &a), 1.0);
        assert_eq!(compute_frame_diff(&a, &[]), 1.0);
    }

    #[test]
    fn test_ring_buffer_skips_unchanged_and_caps_size() {
        let _guard = STREAM_TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        // Reset local stream state
        {
            let mut state = stream_lock().lock().unwrap_or_else(|e| e.into_inner());
            *state = StreamState {
                max_frames: 2,
                diff_threshold: 0.05,
                ..StreamState::default()
            };
        }

        let evt1 = push_frame_bytes(vec![1u8; 128], 100, 100);
        assert!(evt1.changed);

        // Identical frame should be skipped (no redundant base64 pushed)
        let evt2 = push_frame_bytes(vec![1u8; 128], 100, 100);
        assert!(!evt2.changed);
        let st = get_screen_stream_status();
        assert_eq!(st.frames_captured, 2);
        assert_eq!(st.frames_skipped_unchanged, 1);
        assert_eq!(st.buffered_frames, 1);

        // Push 2 more distinct frames; cap of 2 evicts oldest
        let evt3 = push_frame_bytes(vec![2u8; 128], 100, 100);
        let evt4 = push_frame_bytes(vec![3u8; 128], 100, 100);
        assert!(evt3.changed && evt4.changed);
        let final_status = get_screen_stream_status();
        assert_eq!(final_status.buffered_frames, 2);
        assert_eq!(final_status.frames_dropped_stale, 1);
        assert_eq!(get_latest_frame().unwrap().seq, evt4.seq);
    }

    #[test]
    fn test_temp_file_guard_deletes_on_drop() {
        let path = std::env::temp_dir().join(format!("aeio_drop_guard_{}.png", uuid::Uuid::new_v4()));
        std::fs::write(&path, b"dummy").unwrap();
        assert!(path.exists());
        {
            let _guard = TempFileGuard(path.clone());
        }
        assert!(!path.exists());
    }

    #[test]
    fn test_list_capture_sources_fallback() {
        let sources = list_capture_sources(None);
        assert_eq!(sources.len(), 1);
        assert!(sources[0].is_primary);
        assert_eq!(sources[0].kind, "screen");
    }

    #[test]
    fn test_stream_start_clamps_bounds() {
        let _guard = STREAM_TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let started = start_screen_stream(None, Some(99.0), Some(100), Some(2.0));
        assert!(started.running);
        assert_eq!(started.fps, 10.0);
        assert_eq!(started.max_frames, 30);
        assert_eq!(started.diff_threshold, 1.0);
        let stopped = stop_screen_stream();
        assert!(!stopped.running);
    }

    #[test]
    fn test_frame_privacy_gate_fails_closed() {
        assert!(
            evaluate_frame_privacy_gate(None, false).is_err(),
            "Indeterminate bundle ID must drop frame"
        );
        assert!(
            evaluate_frame_privacy_gate(Some(""), false).is_err(),
            "Empty bundle ID must drop frame"
        );
        assert!(
            evaluate_frame_privacy_gate(Some("com.apple.textedit"), true).is_err(),
            "Secure password input must drop frame"
        );
        assert!(
            evaluate_frame_privacy_gate(Some("com.apple.keychainaccess"), false).is_err(),
            "Password manager / hard-blocked app must drop frame"
        );
        assert!(
            evaluate_frame_privacy_gate(Some("com.apple.textedit"), false).is_ok(),
            "Allowlisted non-sensitive app with no secure input may be captured"
        );
    }

    #[test]
    fn test_stream_status_serde_defaults_for_telemetry_fields() {
        let legacy_json = r#"{
            "running": false,
            "fps": 2.0,
            "max_frames": 6,
            "diff_threshold": 0.005,
            "latest_seq": 3,
            "frames_captured": 3,
            "frames_skipped_unchanged": 1,
            "frames_dropped_stale": 0,
            "buffered_frames": 2
        }"#;
        let parsed: ScreenStreamStatus = serde_json::from_str(legacy_json).unwrap();
        assert_eq!(parsed.last_capture_ms, None);
        assert_eq!(parsed.capture_backend, "unavailable");
    }

    #[test]
    fn test_record_capture_telemetry_updates_status() {
        let _guard = STREAM_TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        record_capture_telemetry("coregraphics_inproc", Some(12.5));
        let st = get_screen_stream_status();
        assert_eq!(st.capture_backend, "coregraphics_inproc");
        assert_eq!(st.last_capture_ms, Some(12.5));

        record_capture_telemetry("screencapture_cli", Some(85.25));
        let st2 = get_screen_stream_status();
        assert_eq!(st2.capture_backend, "screencapture_cli");
        assert_eq!(st2.last_capture_ms, Some(85.25));

        record_capture_telemetry("unavailable", None);
        let st3 = get_screen_stream_status();
        assert_eq!(st3.capture_backend, "unavailable");
        assert_eq!(st3.last_capture_ms, None);
    }

    #[test]
    fn test_map_logical_rect_to_capture_pixels() {
        // 1x standard display
        let r1 = map_logical_rect_to_capture_pixels(10.0, 20.0, 100.0, 30.0, 0.0, 0.0, 1.0, 1920, 1080);
        assert_eq!(
            r1,
            Some(PixelRect {
                x: 10,
                y: 20,
                width: 100,
                height: 30,
            })
        );

        // 2x Retina display
        let r2 = map_logical_rect_to_capture_pixels(100.5, 50.25, 200.0, 28.0, 0.0, 0.0, 2.0, 2560, 1600);
        assert_eq!(
            r2,
            Some(PixelRect {
                x: 201,
                y: 100,
                width: 400,
                height: 57,
            })
        );

        // Secondary display offset + partial clipping
        let r3 = map_logical_rect_to_capture_pixels(1400.0, 10.0, 200.0, 40.0, 1440.0, 0.0, 2.0, 2560, 1600);
        assert_eq!(
            r3,
            Some(PixelRect {
                x: 0,
                y: 20,
                width: 320,
                height: 80,
            })
        );

        // Completely off-display or degenerate returns None
        assert_eq!(
            map_logical_rect_to_capture_pixels(2000.0, 10.0, 100.0, 20.0, 0.0, 0.0, 1.0, 1920, 1080),
            None
        );
        assert_eq!(
            map_logical_rect_to_capture_pixels(10.0, 10.0, 0.0, 20.0, 0.0, 0.0, 1.0, 1920, 1080),
            None
        );
    }

    #[test]
    fn test_two_displays_map_background_browser_masks_per_display() {
        // Simulated dual-display setup:
        // Display 0 (Retina laptop): origin (0, 0), logical 1280x800, 2x -> 2560x1600
        // Display 1 (External right): origin (1280, 0), logical 1920x1080, 1x -> 1920x1080
        // Password rect spans across both displays (1180..1480, 200..240)
        let d0 = map_logical_rect_to_capture_pixels(
            1180.0, 200.0, 300.0, 40.0, 0.0, 0.0, 2.0, 2560, 1600,
        );
        let d1 = map_logical_rect_to_capture_pixels(
            1180.0, 200.0, 300.0, 40.0, 1280.0, 0.0, 1.0, 1920, 1080,
        );
        assert_eq!(
            d0,
            Some(PixelRect {
                x: 2360,
                y: 400,
                width: 200,
                height: 80,
            }),
            "Display 0 must mask its visible 2x Retina slice of the spanning password field"
        );
        assert_eq!(
            d1,
            Some(PixelRect {
                x: 0,
                y: 200,
                width: 200,
                height: 40,
            }),
            "Display 1 must mask its visible 1x slice of the spanning password field"
        );
    }

    #[test]
    fn test_no_production_code_bypasses_masked_capture() {
        fn collect_rs_files(dir: &std::path::Path, out: &mut Vec<std::path::PathBuf>) {
            if let Ok(entries) = std::fs::read_dir(dir) {
                for entry in entries.flatten() {
                    let path = entry.path();
                    if path.is_dir() {
                        collect_rs_files(&path, out);
                    } else if path.extension().and_then(|e| e.to_str()) == Some("rs") {
                        out.push(path);
                    }
                }
            }
        }

        let src_root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
        let mut files = Vec::new();
        collect_rs_files(&src_root, &mut files);
        assert!(!files.is_empty(), "Expected Rust source files under src/");

        let mut violations = Vec::new();
        for file in files {
            let rel = file
                .strip_prefix(&src_root)
                .unwrap_or(&file)
                .to_string_lossy()
                .replace('\\', "/");

            // Only capture/mod.rs (single masked choke point) and safety/screenshot.rs (OS primitive)
            // may invoke low-level screen capture APIs.
            if rel == "capture/mod.rs" || rel == "safety/screenshot.rs" {
                continue;
            }

            let content = std::fs::read_to_string(&file).unwrap_or_default();
            for (line_no, line) in content.lines().enumerate() {
                let trimmed = line.trim();
                if trimmed.starts_with("//") {
                    continue;
                }
                if trimmed.contains("capture_native_screenshot(")
                    || trimmed.contains("Command::new(\"screencapture\")")
                    || trimmed.contains("CGDisplayCreateImage(")
                {
                    violations.push(format!("{}:{}: {}", rel, line_no + 1, trimmed));
                }
            }
        }

        assert!(
            violations.is_empty(),
            "Found unmasked screen capture bypass(es) outside capture/mod.rs:\n{}",
            violations.join("\n")
        );
    }
}
