use std::sync::{Mutex, OnceLock};
use serde::{Deserialize, Serialize};

pub mod linux;
pub mod windows;

/// Default maximum depth when walking the OS accessibility hierarchy.
pub const DEFAULT_MAX_DEPTH: usize = 6;
/// Hard upper bound for accessibility traversal depth.
pub const MAX_ALLOWED_DEPTH: usize = 12;
/// Default maximum number of elements returned per snapshot.
pub const DEFAULT_MAX_ELEMENTS: usize = 150;
/// Hard upper bound for elements returned per snapshot.
pub const MAX_ALLOWED_ELEMENTS: usize = 400;

const MAX_VALUE_CHARS: usize = 240;

/// Structured metadata for a single accessible UI element.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AXElementInfo {
    pub index: usize,
    pub role: String,
    pub title: Option<String>,
    pub description: Option<String>,
    pub value: Option<String>,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub actions: Vec<String>,
    pub focused: bool,
}

/// Snapshot of the focused application's accessibility tree.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AXTreeSnapshot {
    pub app_name: String,
    pub bundle_id: Option<String>,
    pub pid: Option<i32>,
    pub elements: Vec<AXElementInfo>,
    pub truncated: bool,
    pub platform: String,
    pub error: Option<String>,
}

/// Result of attempting to invoke a native accessibility action (e.g. `AXPress`).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct AXActionResult {
    pub success: bool,
    pub action: String,
    pub element_index: usize,
    pub message: String,
}

#[derive(Debug, Clone)]
pub(crate) struct StoredSnapshot {
    pub(crate) pid: Option<i32>,
    pub(crate) max_depth: usize,
    pub(crate) max_elements: usize,
    pub(crate) elements: Vec<AXElementInfo>,
}

static LAST_SNAPSHOT: OnceLock<Mutex<Option<StoredSnapshot>>> = OnceLock::new();

pub(crate) fn last_snapshot_lock() -> &'static Mutex<Option<StoredSnapshot>> {
    LAST_SNAPSHOT.get_or_init(|| Mutex::new(None))
}

pub(crate) fn store_snapshot(pid: Option<i32>, max_depth: usize, max_elements: usize, elements: Vec<AXElementInfo>) {
    let mut guard = last_snapshot_lock().lock().unwrap_or_else(|e| e.into_inner());
    *guard = Some(StoredSnapshot {
        pid,
        max_depth,
        max_elements,
        elements,
    });
}

/// Clamps traversal depth to `1..=MAX_ALLOWED_DEPTH`, defaulting to `DEFAULT_MAX_DEPTH`.
pub fn clamp_max_depth(max_depth: Option<usize>) -> usize {
    max_depth.unwrap_or(DEFAULT_MAX_DEPTH).clamp(1, MAX_ALLOWED_DEPTH)
}

/// Clamps element limit to `1..=MAX_ALLOWED_ELEMENTS`, defaulting to `DEFAULT_MAX_ELEMENTS`.
pub fn clamp_max_elements(max_elements: Option<usize>) -> usize {
    max_elements
        .unwrap_or(DEFAULT_MAX_ELEMENTS)
        .clamp(1, MAX_ALLOWED_ELEMENTS)
}

/// Normalizes an accessibility action name, defaulting empty input to `"AXPress"`.
pub fn normalize_action_name(action: &str) -> String {
    let trimmed = action.trim();
    if trimmed.is_empty() {
        "AXPress".to_string()
    } else {
        trimmed.to_string()
    }
}

/// Truncates a string cleanly on a UTF-8 character boundary.
fn truncate_text(s: &str, max_chars: usize) -> String {
    let trimmed = s.trim();
    if trimmed.chars().count() <= max_chars {
        return trimmed.to_string();
    }
    let mut out: String = trimmed.chars().take(max_chars.saturating_sub(1)).collect();
    out.push('…');
    out
}

/// Cleans optional label text by trimming whitespace and dropping empty strings.
pub(crate) fn clean_opt_text(opt: Option<String>) -> Option<String> {
    opt.map(|s| s.trim().replace('\n', " ").replace('\r', ""))
        .filter(|s| !s.is_empty())
        .map(|s| truncate_text(&s, MAX_VALUE_CHARS))
}

/// Returns true if an AX role represents an inherently interactive control.
pub fn is_interactive_role(role: &str) -> bool {
    matches!(
        role,
        "AXButton"
            | "AXTextField"
            | "AXTextArea"
            | "AXSecureTextField"
            | "AXComboBox"
            | "AXPopUpButton"
            | "AXMenuButton"
            | "AXMenuItem"
            | "AXMenuBarItem"
            | "AXLink"
            | "AXTab"
            | "AXTabGroup"
            | "AXRadioButton"
            | "AXCheckBox"
            | "AXSlider"
            | "AXIncrementor"
            | "AXSwitch"
            | "AXColorWell"
            | "AXDisclosureTriangle"
            | "AXSearchField"
            | "AXSegmentedControl"
            | "AXOutlineRow"
    )
}

/// Determines whether a discovered accessibility node should be kept in the snapshot.
pub fn is_meaningful_element(
    role: &str,
    title: &Option<String>,
    description: &Option<String>,
    value: &Option<String>,
    width: f64,
    height: f64,
    actions: &[String],
    focused: bool,
) -> bool {
    if !(width > 0.0 && height > 0.0) {
        return false;
    }

    let has_label = title.is_some() || description.is_some() || value.is_some();

    if is_interactive_role(role) {
        return true;
    }

    if matches!(role, "AXStaticText" | "AXHeading") && has_label {
        return true;
    }

    if matches!(role, "AXImage" | "AXCell" | "AXRow") && (has_label || !actions.is_empty()) {
        return true;
    }

    if focused && has_label {
        return true;
    }

    false
}

/// Enforces Aeio safety invariants before executing any native accessibility action.
pub fn check_action_safety() -> Result<(), String> {
    if crate::safety::kill_switch::is_halt_active() {
        return Err("Action refused: Emergency Kill Switch is currently active.".to_string());
    }
    crate::session::ensure_session_can_act()
}

/// Formats an `AXTreeSnapshot` into a compact, LLM-friendly indexed representation.
/// Example element line:
/// `[0] AXButton "Save" @(412,240 80x28) actions=[AXPress]`
pub fn format_ax_tree_compact(snapshot: &AXTreeSnapshot) -> String {
    let mut lines: Vec<String> = Vec::new();

    let app_label = if snapshot.app_name.trim().is_empty() {
        "Unknown"
    } else {
        snapshot.app_name.trim()
    };

    let mut header = format!("App: {}", app_label);
    if let Some(ref bundle_id) = snapshot.bundle_id {
        if !bundle_id.trim().is_empty() {
            header.push_str(&format!(" ({})", bundle_id.trim()));
        }
    }
    if let Some(pid) = snapshot.pid {
        header.push_str(&format!(" [pid={}]", pid));
    }
    header.push_str(&format!(" | {} elements", snapshot.elements.len()));
    if snapshot.truncated {
        header.push_str(" (truncated)");
    }
    lines.push(header);

    if let Some(ref err) = snapshot.error {
        lines.push(format!("Error: {}", err));
        return lines.join("\n");
    }

    if snapshot.elements.is_empty() {
        lines.push("(no accessible elements found)".to_string());
        return lines.join("\n");
    }

    for el in &snapshot.elements {
        let mut parts: Vec<String> = Vec::new();
        parts.push(format!("[{}] {}", el.index, el.role));

        let primary_label = el
            .title
            .as_deref()
            .filter(|s| !s.is_empty())
            .or_else(|| el.description.as_deref().filter(|s| !s.is_empty()))
            .or_else(|| el.value.as_deref().filter(|s| !s.is_empty()));

        if let Some(label) = primary_label {
            let escaped = label.replace('"', "\\\"");
            parts.push(format!("\"{}\"", escaped));
        }

        if let Some(ref val) = el.value {
            if !val.is_empty() && primary_label != Some(val.as_str()) {
                let escaped = val.replace('"', "\\\"");
                parts.push(format!("val=\"{}\"", escaped));
            }
        }

        parts.push(format!(
            "@({:.0},{:.0} {:.0}x{:.0})",
            el.x, el.y, el.width, el.height
        ));

        if el.focused {
            parts.push("[focused]".to_string());
        }

        if !el.actions.is_empty() {
            parts.push(format!("actions=[{}]", el.actions.join(",")));
        }

        lines.push(parts.join(" "));
    }

    if snapshot.truncated {
        lines.push(format!(
            "... (truncated at {} elements)",
            snapshot.elements.len()
        ));
    }

    lines.join("\n")
}

/// Captures a bounded accessibility tree snapshot of the currently focused application.
pub fn get_accessibility_tree(
    max_depth: Option<usize>,
    max_elements: Option<usize>,
) -> AXTreeSnapshot {
    let depth_limit = clamp_max_depth(max_depth);
    let element_limit = clamp_max_elements(max_elements);

    #[cfg(target_os = "macos")]
    {
        macos::capture_tree(depth_limit, element_limit)
    }

    #[cfg(target_os = "windows")]
    {
        windows::capture_tree(depth_limit, element_limit)
    }

    #[cfg(target_os = "linux")]
    {
        linux::capture_tree(depth_limit, element_limit)
    }

    #[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
    {
        store_snapshot(None, depth_limit, element_limit, Vec::new());
        AXTreeSnapshot {
            app_name: String::new(),
            bundle_id: None,
            pid: None,
            elements: Vec::new(),
            truncated: false,
            platform: std::env::consts::OS.to_string(),
            error: Some(
                "Native accessibility tree inspection is not implemented on this platform; use visual grounding."
                    .to_string(),
            ),
        }
    }
}

/// Executes a native accessibility action (e.g. `AXPress`, `AXRaise`, `AXConfirm`, `AXShowMenu`)
/// against the indexed element from the latest snapshot without moving the physical cursor or stealing focus.
pub fn perform_accessibility_action(element_index: usize, action_name: &str) -> AXActionResult {
    let action = normalize_action_name(action_name);

    if let Err(err) = check_action_safety() {
        return AXActionResult {
            success: false,
            action,
            element_index,
            message: err,
        };
    }

    #[cfg(target_os = "macos")]
    {
        macos::perform_action(element_index, &action)
    }

    #[cfg(target_os = "windows")]
    {
        windows::perform_windows_uia_action(element_index, &action)
    }

    #[cfg(target_os = "linux")]
    {
        linux::perform_linux_atspi_action(element_index, &action)
    }

    #[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
    {
        AXActionResult {
            success: false,
            action,
            element_index,
            message: "Native accessibility actions are not implemented on this platform; use visual grounding."
                .to_string(),
        }
    }
}

#[cfg(target_os = "macos")]
mod macos {
    use super::*;
    use std::collections::HashMap;
    use std::ffi::{c_char, c_void, CStr, CString};

    type CFTypeRef = *const c_void;
    type CFAllocatorRef = *const c_void;
    type CFStringRef = *const c_void;
    type CFArrayRef = *const c_void;
    type CFTypeID = usize;
    type CFIndex = isize;
    type CFStringEncoding = u32;
    type AXUIElementRef = *const c_void;
    type AXValueRef = *const c_void;
    type AXValueType = u32;
    type AXError = i32;

    const K_CF_STRING_ENCODING_UTF8: CFStringEncoding = 0x0800_0100;
    const K_CF_NUMBER_SINT64_TYPE: isize = 4;
    const K_CF_NUMBER_FLOAT64_TYPE: isize = 6;
    const K_AX_VALUE_TYPE_CG_POINT: AXValueType = 1;
    const K_AX_VALUE_TYPE_CG_SIZE: AXValueType = 2;
    const K_AX_ERROR_SUCCESS: AXError = 0;

    #[repr(C)]
    #[derive(Copy, Clone, Debug, Default)]
    struct CGPoint {
        x: f64,
        y: f64,
    }

    #[repr(C)]
    #[derive(Copy, Clone, Debug, Default)]
    struct CGSize {
        width: f64,
        height: f64,
    }

    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFRetain(cf: CFTypeRef) -> CFTypeRef;
        fn CFRelease(cf: CFTypeRef);
        fn CFGetTypeID(cf: CFTypeRef) -> CFTypeID;
        fn CFEqual(cf1: CFTypeRef, cf2: CFTypeRef) -> u8;
        fn CFHash(cf: CFTypeRef) -> usize;
        fn CFStringGetTypeID() -> CFTypeID;
        fn CFStringCreateWithCString(
            alloc: CFAllocatorRef,
            c_str: *const c_char,
            encoding: CFStringEncoding,
        ) -> CFStringRef;
        fn CFStringGetLength(the_string: CFStringRef) -> CFIndex;
        fn CFStringGetMaximumSizeForEncoding(
            length: CFIndex,
            encoding: CFStringEncoding,
        ) -> CFIndex;
        fn CFStringGetCString(
            the_string: CFStringRef,
            buffer: *mut c_char,
            buffer_size: CFIndex,
            encoding: CFStringEncoding,
        ) -> u8;
        fn CFArrayGetTypeID() -> CFTypeID;
        fn CFArrayGetCount(the_array: CFArrayRef) -> CFIndex;
        fn CFArrayGetValueAtIndex(the_array: CFArrayRef, idx: CFIndex) -> CFTypeRef;
        fn CFBooleanGetTypeID() -> CFTypeID;
        fn CFBooleanGetValue(boolean: CFTypeRef) -> u8;
        fn CFNumberGetTypeID() -> CFTypeID;
        fn CFNumberIsFloatType(number: CFTypeRef) -> u8;
        fn CFNumberGetValue(number: CFTypeRef, the_type: isize, value_ptr: *mut c_void) -> u8;
    }

    #[link(name = "ApplicationServices", kind = "framework")]
    extern "C" {
        fn AXIsProcessTrusted() -> bool;
        fn AXUIElementCreateSystemWide() -> AXUIElementRef;
        fn AXUIElementCreateApplication(pid: i32) -> AXUIElementRef;
        fn AXUIElementGetPid(element: AXUIElementRef, pid: *mut i32) -> AXError;
        fn AXUIElementSetMessagingTimeout(
            element: AXUIElementRef,
            timeout_in_seconds: f32,
        ) -> AXError;
        fn AXUIElementCopyAttributeValue(
            element: AXUIElementRef,
            attribute: CFStringRef,
            value: *mut CFTypeRef,
        ) -> AXError;
        fn AXUIElementCopyActionNames(
            element: AXUIElementRef,
            names: *mut CFArrayRef,
        ) -> AXError;
        fn AXUIElementPerformAction(element: AXUIElementRef, action: CFStringRef) -> AXError;
        fn AXValueGetTypeID() -> CFTypeID;
        fn AXValueGetValue(
            value: AXValueRef,
            value_type: AXValueType,
            value_ptr: *mut c_void,
        ) -> u8;
    }

    #[link(name = "objc")]
    extern "C" {
        fn objc_getClass(name: *const c_char) -> *mut c_void;
        fn sel_registerName(name: *const c_char) -> *mut c_void;
        fn objc_msgSend();
        fn objc_autoreleasePoolPush() -> *mut c_void;
        fn objc_autoreleasePoolPop(pool: *mut c_void);
    }

    #[link(name = "AppKit", kind = "framework")]
    extern "C" {}

    /// RAII guard for owned CoreFoundation references (`CFRelease` on drop).
    struct CFRef(CFTypeRef);

    impl CFRef {
        /// Takes ownership of a `+1` retained CoreFoundation object returned by Create/Copy APIs.
        unsafe fn from_owned(ptr: CFTypeRef) -> Option<Self> {
            if ptr.is_null() {
                None
            } else {
                Some(Self(ptr))
            }
        }

        /// Retains a borrowed CoreFoundation object (Get rule).
        unsafe fn retain(ptr: CFTypeRef) -> Option<Self> {
            if ptr.is_null() {
                None
            } else {
                CFRetain(ptr);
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

    /// Pre-allocated attribute name `CFStringRef`s reused across the traversal.
    struct AttrKeys {
        focused_app: CFRef,
        focused_window: CFRef,
        children: CFRef,
        role: CFRef,
        title: CFRef,
        description: CFRef,
        value: CFRef,
        position: CFRef,
        size: CFRef,
        focused: CFRef,
    }

    impl AttrKeys {
        fn new() -> Option<Self> {
            Some(Self {
                focused_app: cf_string("AXFocusedApplication")?,
                focused_window: cf_string("AXFocusedWindow")?,
                children: cf_string("AXChildren")?,
                role: cf_string("AXRole")?,
                title: cf_string("AXTitle")?,
                description: cf_string("AXDescription")?,
                value: cf_string("AXValue")?,
                position: cf_string("AXPosition")?,
                size: cf_string("AXSize")?,
                focused: cf_string("AXFocused")?,
            })
        }
    }

    fn cf_string(s: &str) -> Option<CFRef> {
        let cstr = CString::new(s).ok()?;
        unsafe {
            let ptr = CFStringCreateWithCString(
                std::ptr::null(),
                cstr.as_ptr(),
                K_CF_STRING_ENCODING_UTF8,
            );
            CFRef::from_owned(ptr)
        }
    }

    unsafe fn cf_string_to_rust(ptr: CFTypeRef) -> Option<String> {
        if ptr.is_null() || CFGetTypeID(ptr) != CFStringGetTypeID() {
            return None;
        }
        let len = CFStringGetLength(ptr);
        if len <= 0 {
            return Some(String::new());
        }
        let max_bytes = CFStringGetMaximumSizeForEncoding(len, K_CF_STRING_ENCODING_UTF8);
        if max_bytes <= 0 {
            return None;
        }
        let mut buf = vec![0u8; (max_bytes as usize).saturating_add(1)];
        let ok = CFStringGetCString(
            ptr,
            buf.as_mut_ptr() as *mut c_char,
            buf.len() as CFIndex,
            K_CF_STRING_ENCODING_UTF8,
        );
        if ok == 0 {
            return None;
        }
        let cstr = CStr::from_ptr(buf.as_ptr() as *const c_char);
        Some(cstr.to_string_lossy().into_owned())
    }

    unsafe fn cf_value_to_string(ptr: CFTypeRef) -> Option<String> {
        if ptr.is_null() {
            return None;
        }
        let type_id = CFGetTypeID(ptr);
        if type_id == CFStringGetTypeID() {
            return cf_string_to_rust(ptr);
        }
        if type_id == CFBooleanGetTypeID() {
            return Some(if CFBooleanGetValue(ptr) != 0 {
                "true".to_string()
            } else {
                "false".to_string()
            });
        }
        if type_id == CFNumberGetTypeID() {
            if CFNumberIsFloatType(ptr) != 0 {
                let mut val: f64 = 0.0;
                if CFNumberGetValue(
                    ptr,
                    K_CF_NUMBER_FLOAT64_TYPE,
                    &mut val as *mut f64 as *mut c_void,
                ) != 0
                {
                    if val.fract().abs() < 1e-6 {
                        return Some(format!("{:.0}", val));
                    }
                    return Some(format!("{:.2}", val));
                }
            } else {
                let mut val: i64 = 0;
                if CFNumberGetValue(
                    ptr,
                    K_CF_NUMBER_SINT64_TYPE,
                    &mut val as *mut i64 as *mut c_void,
                ) != 0
                {
                    return Some(val.to_string());
                }
            }
        }
        None
    }

    unsafe fn copy_attr(element: AXUIElementRef, key: &CFRef) -> Option<CFRef> {
        let mut out: CFTypeRef = std::ptr::null();
        let err = AXUIElementCopyAttributeValue(element, key.as_ptr(), &mut out);
        if err != K_AX_ERROR_SUCCESS {
            return None;
        }
        CFRef::from_owned(out)
    }

    unsafe fn get_bool_attr(element: AXUIElementRef, key: &CFRef) -> bool {
        let Some(val) = copy_attr(element, key) else {
            return false;
        };
        if CFGetTypeID(val.as_ptr()) == CFBooleanGetTypeID() {
            CFBooleanGetValue(val.as_ptr()) != 0
        } else {
            false
        }
    }

    unsafe fn get_point_attr(element: AXUIElementRef, key: &CFRef) -> Option<CGPoint> {
        let val = copy_attr(element, key)?;
        if CFGetTypeID(val.as_ptr()) != AXValueGetTypeID() {
            return None;
        }
        let mut pt = CGPoint::default();
        if AXValueGetValue(
            val.as_ptr(),
            K_AX_VALUE_TYPE_CG_POINT,
            &mut pt as *mut CGPoint as *mut c_void,
        ) != 0
        {
            Some(pt)
        } else {
            None
        }
    }

    unsafe fn get_size_attr(element: AXUIElementRef, key: &CFRef) -> Option<CGSize> {
        let val = copy_attr(element, key)?;
        if CFGetTypeID(val.as_ptr()) != AXValueGetTypeID() {
            return None;
        }
        let mut sz = CGSize::default();
        if AXValueGetValue(
            val.as_ptr(),
            K_AX_VALUE_TYPE_CG_SIZE,
            &mut sz as *mut CGSize as *mut c_void,
        ) != 0
        {
            Some(sz)
        } else {
            None
        }
    }

    unsafe fn copy_actions(element: AXUIElementRef) -> Vec<String> {
        let mut names_ref: CFArrayRef = std::ptr::null();
        let err = AXUIElementCopyActionNames(element, &mut names_ref);
        if err != K_AX_ERROR_SUCCESS {
            return Vec::new();
        }
        let Some(arr) = CFRef::from_owned(names_ref) else {
            return Vec::new();
        };
        if CFGetTypeID(arr.as_ptr()) != CFArrayGetTypeID() {
            return Vec::new();
        }
        let count = CFArrayGetCount(arr.as_ptr());
        let mut actions = Vec::with_capacity(count.max(0) as usize);
        for i in 0..count {
            let item = CFArrayGetValueAtIndex(arr.as_ptr(), i);
            if let Some(name) = cf_string_to_rust(item) {
                if !name.is_empty() {
                    actions.push(name);
                }
            }
        }
        actions
    }

    unsafe fn copy_children(element: AXUIElementRef, key: &CFRef) -> Vec<CFRef> {
        let Some(val) = copy_attr(element, key) else {
            return Vec::new();
        };
        if CFGetTypeID(val.as_ptr()) != CFArrayGetTypeID() {
            return Vec::new();
        }
        let count = CFArrayGetCount(val.as_ptr());
        let mut children = Vec::with_capacity(count.max(0) as usize);
        for i in 0..count {
            let item = CFArrayGetValueAtIndex(val.as_ptr(), i);
            if let Some(retained) = CFRef::retain(item) {
                children.push(retained);
            }
        }
        children
    }

    unsafe fn lookup_app_bundle_and_name(pid: i32) -> (Option<String>, Option<String>) {
        let pool = objc_autoreleasePoolPush();
        let result = (|| -> (Option<String>, Option<String>) {
            let cls = objc_getClass(b"NSRunningApplication\0".as_ptr() as *const c_char);
            if cls.is_null() {
                return (None, None);
            }
            let sel_running = sel_registerName(
                b"runningApplicationWithProcessIdentifier:\0".as_ptr() as *const c_char,
            );
            let sel_bundle = sel_registerName(b"bundleIdentifier\0".as_ptr() as *const c_char);
            let sel_name = sel_registerName(b"localizedName\0".as_ptr() as *const c_char);

            let msg_with_pid: extern "C" fn(*mut c_void, *mut c_void, i32) -> *mut c_void =
                std::mem::transmute(objc_msgSend as *const c_void);
            let msg_no_args: extern "C" fn(*mut c_void, *mut c_void) -> CFTypeRef =
                std::mem::transmute(objc_msgSend as *const c_void);

            let running_app = msg_with_pid(cls, sel_running, pid);
            if running_app.is_null() {
                return (None, None);
            }

            let bundle_id = cf_string_to_rust(msg_no_args(running_app, sel_bundle))
                .filter(|s| !s.trim().is_empty());
            let app_name = cf_string_to_rust(msg_no_args(running_app, sel_name))
                .filter(|s| !s.trim().is_empty());
            (bundle_id, app_name)
        })();
        objc_autoreleasePoolPop(pool);
        result
    }

    /// Tracks visited `AXUIElementRef`s via `CFHash` buckets + `CFEqual` to avoid cycles/duplicates.
    struct VisitedSet {
        buckets: HashMap<usize, Vec<CFRef>>,
    }

    impl VisitedSet {
        fn new() -> Self {
            Self {
                buckets: HashMap::new(),
            }
        }

        unsafe fn insert(&mut self, elem: &CFRef) -> bool {
            let hash = CFHash(elem.as_ptr());
            let bucket = self.buckets.entry(hash).or_default();
            for existing in bucket.iter() {
                if CFEqual(existing.as_ptr(), elem.as_ptr()) != 0 {
                    return false;
                }
            }
            if let Some(retained) = CFRef::retain(elem.as_ptr()) {
                bucket.push(retained);
            }
            true
        }
    }

    struct WalkContext<'a> {
        keys: &'a AttrKeys,
        max_depth: usize,
        max_elements: usize,
        visited: VisitedSet,
        elements: Vec<AXElementInfo>,
        truncated: bool,
        match_target: Option<&'a AXElementInfo>,
        matched_element: Option<CFRef>,
        best_fallback: Option<(f64, CFRef)>,
    }

    unsafe fn inspect_element_info(
        elem: AXUIElementRef,
        keys: &AttrKeys,
        index: usize,
    ) -> Option<AXElementInfo> {
        let role = copy_attr(elem, &keys.role)
            .and_then(|r| cf_string_to_rust(r.as_ptr()))
            .filter(|r| !r.is_empty())?;

        let title = clean_opt_text(copy_attr(elem, &keys.title).and_then(|v| cf_string_to_rust(v.as_ptr())));
        let description = clean_opt_text(
            copy_attr(elem, &keys.description).and_then(|v| cf_string_to_rust(v.as_ptr())),
        );
        // Never expose password contents from secure text fields.
        let value = if role == "AXSecureTextField" {
            None
        } else {
            clean_opt_text(copy_attr(elem, &keys.value).and_then(|v| cf_value_to_string(v.as_ptr())))
        };

        let pt = get_point_attr(elem, &keys.position).unwrap_or_default();
        let sz = get_size_attr(elem, &keys.size).unwrap_or_default();
        let actions = copy_actions(elem);
        let focused = get_bool_attr(elem, &keys.focused);

        if !is_meaningful_element(
            &role,
            &title,
            &description,
            &value,
            sz.width,
            sz.height,
            &actions,
            focused,
        ) {
            return None;
        }

        Some(AXElementInfo {
            index,
            role,
            title,
            description,
            value,
            x: pt.x,
            y: pt.y,
            width: sz.width,
            height: sz.height,
            actions,
            focused,
        })
    }

    fn bounds_distance(a: &AXElementInfo, b: &AXElementInfo) -> f64 {
        (a.x - b.x).abs() + (a.y - b.y).abs() + (a.width - b.width).abs() + (a.height - b.height).abs()
    }

    unsafe fn walk(ctx: &mut WalkContext<'_>, elem: &CFRef, depth: usize, is_app_root: bool) {
        if ctx.truncated || ctx.matched_element.is_some() {
            return;
        }
        if !ctx.visited.insert(elem) {
            return;
        }

        if !is_app_root {
            if let Some(info) = inspect_element_info(elem.as_ptr(), ctx.keys, ctx.elements.len()) {
                if let Some(target) = ctx.match_target {
                    let same_role = info.role == target.role;
                    let same_title = info.title == target.title;
                    let same_desc = info.description == target.description;
                    let dist = bounds_distance(&info, target);

                    if same_role && same_title && same_desc && dist <= 2.0 {
                        if info.index == target.index {
                            ctx.matched_element = CFRef::retain(elem.as_ptr());
                            ctx.elements.push(info);
                            return;
                        }
                        let should_replace = ctx
                            .best_fallback
                            .as_ref()
                            .map(|(best_d, _)| dist < *best_d)
                            .unwrap_or(true);
                        if should_replace {
                            if let Some(r) = CFRef::retain(elem.as_ptr()) {
                                ctx.best_fallback = Some((dist, r));
                            }
                        }
                    } else if same_role && same_title && dist <= 6.0 {
                        let score = dist + if same_desc { 0.0 } else { 10.0 };
                        let should_replace = ctx
                            .best_fallback
                            .as_ref()
                            .map(|(best_d, _)| score < *best_d)
                            .unwrap_or(true);
                        if should_replace {
                            if let Some(r) = CFRef::retain(elem.as_ptr()) {
                                ctx.best_fallback = Some((score, r));
                            }
                        }
                    }
                }

                if ctx.elements.len() >= ctx.max_elements {
                    ctx.truncated = true;
                    return;
                }
                ctx.elements.push(info);
            }
        }

        if depth >= ctx.max_depth {
            return;
        }

        // At the application root, inspect the focused window first so active UI controls
        // are prioritized ahead of the global menu bar.
        if is_app_root {
            if let Some(focused_win) = copy_attr(elem.as_ptr(), &ctx.keys.focused_window) {
                walk(ctx, &focused_win, depth + 1, false);
                if ctx.truncated || ctx.matched_element.is_some() {
                    return;
                }
            }
        }

        let children = copy_children(elem.as_ptr(), &ctx.keys.children);
        for child in &children {
            walk(ctx, child, depth + 1, false);
            if ctx.truncated || ctx.matched_element.is_some() {
                return;
            }
        }
    }

    fn ax_error_description(err: AXError) -> &'static str {
        match err {
            0 => "kAXErrorSuccess",
            -25200 => "kAXErrorFailure",
            -25201 => "kAXErrorIllegalArgument",
            -25202 => "kAXErrorInvalidUIElement",
            -25203 => "kAXErrorInvalidUIElementObserver",
            -25204 => "kAXErrorCannotComplete",
            -25205 => "kAXErrorAttributeUnsupported",
            -25206 => "kAXErrorActionUnsupported",
            -25207 => "kAXErrorNotificationUnsupported",
            -25208 => "kAXErrorNotImplemented",
            -25211 => "kAXErrorAPIDisabled",
            -25212 => "kAXErrorNoValue",
            _ => "AXError",
        }
    }

    pub fn capture_tree(max_depth: usize, max_elements: usize) -> AXTreeSnapshot {
        unsafe {
            if !AXIsProcessTrusted() {
                store_snapshot(None, max_depth, max_elements, Vec::new());
                return AXTreeSnapshot {
                    app_name: String::new(),
                    bundle_id: None,
                    pid: None,
                    elements: Vec::new(),
                    truncated: false,
                    platform: "macos".to_string(),
                    error: Some("Accessibility permission not granted".to_string()),
                };
            }

            let Some(keys) = AttrKeys::new() else {
                return AXTreeSnapshot {
                    app_name: String::new(),
                    bundle_id: None,
                    pid: None,
                    elements: Vec::new(),
                    truncated: false,
                    platform: "macos".to_string(),
                    error: Some("Failed to allocate CoreFoundation attribute keys".to_string()),
                };
            };

            let Some(system_wide) = CFRef::from_owned(AXUIElementCreateSystemWide()) else {
                return AXTreeSnapshot {
                    app_name: String::new(),
                    bundle_id: None,
                    pid: None,
                    elements: Vec::new(),
                    truncated: false,
                    platform: "macos".to_string(),
                    error: Some("Failed to create system-wide AXUIElement".to_string()),
                };
            };
            AXUIElementSetMessagingTimeout(system_wide.as_ptr(), 0.5);

            let Some(focused_app) = copy_attr(system_wide.as_ptr(), &keys.focused_app) else {
                store_snapshot(None, max_depth, max_elements, Vec::new());
                return AXTreeSnapshot {
                    app_name: String::new(),
                    bundle_id: None,
                    pid: None,
                    elements: Vec::new(),
                    truncated: false,
                    platform: "macos".to_string(),
                    error: Some("No focused application found".to_string()),
                };
            };
            AXUIElementSetMessagingTimeout(focused_app.as_ptr(), 0.5);

            let mut pid: i32 = 0;
            let pid_opt = if AXUIElementGetPid(focused_app.as_ptr(), &mut pid) == K_AX_ERROR_SUCCESS
                && pid > 0
            {
                Some(pid)
            } else {
                None
            };

            let (bundle_id, ns_app_name) = pid_opt
                .map(|p| lookup_app_bundle_and_name(p))
                .unwrap_or((None, None));

            let app_name = copy_attr(focused_app.as_ptr(), &keys.title)
                .and_then(|t| cf_string_to_rust(t.as_ptr()))
                .filter(|s| !s.trim().is_empty())
                .or(ns_app_name)
                .unwrap_or_else(|| "Unknown".to_string());

            let mut ctx = WalkContext {
                keys: &keys,
                max_depth,
                max_elements,
                visited: VisitedSet::new(),
                elements: Vec::new(),
                truncated: false,
                match_target: None,
                matched_element: None,
                best_fallback: None,
            };

            walk(&mut ctx, &focused_app, 0, true);

            let elements = ctx.elements;
            let truncated = ctx.truncated;
            store_snapshot(pid_opt, max_depth, max_elements, elements.clone());

            AXTreeSnapshot {
                app_name,
                bundle_id,
                pid: pid_opt,
                elements,
                truncated,
                platform: "macos".to_string(),
                error: None,
            }
        }
    }

    pub fn perform_action(element_index: usize, action_name: &str) -> AXActionResult {
        unsafe {
            if !AXIsProcessTrusted() {
                return AXActionResult {
                    success: false,
                    action: action_name.to_string(),
                    element_index,
                    message: "Accessibility permission not granted".to_string(),
                };
            }

            let stored = {
                let guard = last_snapshot_lock().lock().unwrap_or_else(|e| e.into_inner());
                guard.clone()
            };

            let Some(snapshot) = stored else {
                return AXActionResult {
                    success: false,
                    action: action_name.to_string(),
                    element_index,
                    message: "No accessibility tree snapshot cached; call get_accessibility_tree first."
                        .to_string(),
                };
            };

            let Some(target) = snapshot.elements.iter().find(|e| e.index == element_index) else {
                return AXActionResult {
                    success: false,
                    action: action_name.to_string(),
                    element_index,
                    message: format!(
                        "Element index {} is out of range ({} elements in latest snapshot).",
                        element_index,
                        snapshot.elements.len()
                    ),
                };
            };

            let Some(pid) = snapshot.pid else {
                return AXActionResult {
                    success: false,
                    action: action_name.to_string(),
                    element_index,
                    message: "Latest accessibility snapshot has no application PID.".to_string(),
                };
            };

            let Some(keys) = AttrKeys::new() else {
                return AXActionResult {
                    success: false,
                    action: action_name.to_string(),
                    element_index,
                    message: "Failed to allocate CoreFoundation attribute keys.".to_string(),
                };
            };

            let Some(app_elem) = CFRef::from_owned(AXUIElementCreateApplication(pid)) else {
                return AXActionResult {
                    success: false,
                    action: action_name.to_string(),
                    element_index,
                    message: format!("Failed to create AXUIElement for pid {}.", pid),
                };
            };
            AXUIElementSetMessagingTimeout(app_elem.as_ptr(), 0.5);

            let mut ctx = WalkContext {
                keys: &keys,
                max_depth: snapshot.max_depth,
                max_elements: snapshot.max_elements,
                visited: VisitedSet::new(),
                elements: Vec::new(),
                truncated: false,
                match_target: Some(target),
                matched_element: None,
                best_fallback: None,
            };

            walk(&mut ctx, &app_elem, 0, true);

            let target_ref = ctx
                .matched_element
                .or_else(|| ctx.best_fallback.map(|(_, r)| r));

            let Some(el_ref) = target_ref else {
                return AXActionResult {
                    success: false,
                    action: action_name.to_string(),
                    element_index,
                    message: format!(
                        "Could not re-locate element [{}] {} {:?} in pid {}. The UI may have changed.",
                        element_index, target.role, target.title, pid
                    ),
                };
            };

            let supported = copy_actions(el_ref.as_ptr());
            if !supported.is_empty() && !supported.iter().any(|a| a == action_name) {
                return AXActionResult {
                    success: false,
                    action: action_name.to_string(),
                    element_index,
                    message: format!(
                        "Action '{}' is not supported by [{}] {}. Supported actions: [{}]",
                        action_name,
                        element_index,
                        target.role,
                        supported.join(", ")
                    ),
                };
            }

            let Some(cf_action) = cf_string(action_name) else {
                return AXActionResult {
                    success: false,
                    action: action_name.to_string(),
                    element_index,
                    message: format!("Invalid action name '{}'.", action_name),
                };
            };

            // Mark agent input before executing so the human-override monitor does not self-trigger.
            crate::session::mark_agent_input_event();
            let err = AXUIElementPerformAction(el_ref.as_ptr(), cf_action.as_ptr());

            if err == K_AX_ERROR_SUCCESS {
                AXActionResult {
                    success: true,
                    action: action_name.to_string(),
                    element_index,
                    message: format!(
                        "Performed '{}' on [{}] {} {}",
                        action_name,
                        element_index,
                        target.role,
                        target
                            .title
                            .as_deref()
                            .map(|t| format!("\"{}\"", t))
                            .unwrap_or_default()
                    )
                    .trim()
                    .to_string(),
                }
            } else {
                AXActionResult {
                    success: false,
                    action: action_name.to_string(),
                    element_index,
                    message: format!(
                        "AXUIElementPerformAction('{}') failed with {} ({}).",
                        action_name,
                        ax_error_description(err),
                        err
                    ),
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::safety::SAFETY_TEST_LOCK;

    #[test]
    fn test_clamp_bounds_validation() {
        assert_eq!(clamp_max_depth(None), DEFAULT_MAX_DEPTH);
        assert_eq!(clamp_max_depth(Some(0)), 1);
        assert_eq!(clamp_max_depth(Some(8)), 8);
        assert_eq!(clamp_max_depth(Some(999)), MAX_ALLOWED_DEPTH);

        assert_eq!(clamp_max_elements(None), DEFAULT_MAX_ELEMENTS);
        assert_eq!(clamp_max_elements(Some(0)), 1);
        assert_eq!(clamp_max_elements(Some(250)), 250);
        assert_eq!(clamp_max_elements(Some(9999)), MAX_ALLOWED_ELEMENTS);
    }

    #[test]
    fn test_format_ax_tree_compact_with_elements() {
        let snapshot = AXTreeSnapshot {
            app_name: "Notes".to_string(),
            bundle_id: Some("com.apple.Notes".to_string()),
            pid: Some(1234),
            elements: vec![
                AXElementInfo {
                    index: 0,
                    role: "AXButton".to_string(),
                    title: Some("Save".to_string()),
                    description: None,
                    value: None,
                    x: 412.4,
                    y: 239.7,
                    width: 80.0,
                    height: 28.0,
                    actions: vec!["AXPress".to_string()],
                    focused: false,
                },
                AXElementInfo {
                    index: 1,
                    role: "AXTextField".to_string(),
                    title: Some("Title".to_string()),
                    description: None,
                    value: Some("Sprint Plan".to_string()),
                    x: 100.0,
                    y: 120.0,
                    width: 300.0,
                    height: 32.0,
                    actions: vec!["AXConfirm".to_string(), "AXShowMenu".to_string()],
                    focused: true,
                },
            ],
            truncated: true,
            platform: "macos".to_string(),
            error: None,
        };

        let formatted = format_ax_tree_compact(&snapshot);
        assert!(formatted.contains("App: Notes (com.apple.Notes) [pid=1234] | 2 elements (truncated)"));
        assert!(formatted.contains("[0] AXButton \"Save\" @(412,240 80x28) actions=[AXPress]"));
        assert!(formatted.contains("[1] AXTextField \"Title\" val=\"Sprint Plan\" @(100,120 300x32) [focused] actions=[AXConfirm,AXShowMenu]"));
        assert!(formatted.contains("... (truncated at 2 elements)"));
    }

    #[test]
    fn test_format_ax_tree_compact_error_and_empty() {
        let denied = AXTreeSnapshot {
            app_name: String::new(),
            bundle_id: None,
            pid: None,
            elements: Vec::new(),
            truncated: false,
            platform: "macos".to_string(),
            error: Some("Accessibility permission not granted".to_string()),
        };
        let denied_text = format_ax_tree_compact(&denied);
        assert!(denied_text.contains("Error: Accessibility permission not granted"));

        let empty = AXTreeSnapshot {
            app_name: "Finder".to_string(),
            bundle_id: Some("com.apple.finder".to_string()),
            pid: Some(500),
            elements: Vec::new(),
            truncated: false,
            platform: "macos".to_string(),
            error: None,
        };
        let empty_text = format_ax_tree_compact(&empty);
        assert!(empty_text.contains("App: Finder (com.apple.finder) [pid=500] | 0 elements"));
        assert!(empty_text.contains("(no accessible elements found)"));
    }

    #[test]
    fn test_is_meaningful_element_filtering() {
        // Zero bounds are always excluded
        assert!(!is_meaningful_element(
            "AXButton",
            &Some("Save".to_string()),
            &None,
            &None,
            0.0,
            28.0,
            &["AXPress".to_string()],
            false
        ));

        // Interactive element with bounds is kept
        assert!(is_meaningful_element(
            "AXButton",
            &Some("Save".to_string()),
            &None,
            &None,
            80.0,
            28.0,
            &["AXPress".to_string()],
            false
        ));

        // Static text without content is excluded
        assert!(!is_meaningful_element(
            "AXStaticText",
            &None,
            &None,
            &None,
            100.0,
            20.0,
            &[],
            false
        ));

        // Static text with value is kept
        assert!(is_meaningful_element(
            "AXStaticText",
            &None,
            &None,
            &Some("Hello".to_string()),
            100.0,
            20.0,
            &[],
            false
        ));

        // Unlabeled container group is excluded (we still walk its children)
        assert!(!is_meaningful_element(
            "AXGroup",
            &None,
            &None,
            &None,
            500.0,
            400.0,
            &[],
            false
        ));
    }

    #[test]
    fn test_perform_action_respects_kill_switch_and_paused_session() {
        let _guard = SAFETY_TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        crate::safety::kill_switch::reset_kill_switch();
        crate::session::reset_session_for_tests();

        // Active kill switch must block AX actions immediately
        crate::safety::kill_switch::trigger_kill_switch("unit test kill switch");
        let killed = perform_accessibility_action(0, "AXPress");
        assert!(!killed.success);
        assert!(killed.message.contains("Emergency Kill Switch"));
        crate::safety::kill_switch::reset_kill_switch();

        // Paused session must block AX actions
        crate::session::pause_session(None, Some("User moved mouse".to_string()));
        let paused = perform_accessibility_action(0, "");
        assert!(!paused.success);
        assert_eq!(paused.action, "AXPress");
        assert!(paused.message.contains("paused"));

        // Clean up global state
        crate::session::reset_session_for_tests();
    }

    #[test]
    fn test_normalize_action_name() {
        assert_eq!(normalize_action_name(""), "AXPress");
        assert_eq!(normalize_action_name("   "), "AXPress");
        assert_eq!(normalize_action_name(" AXShowMenu "), "AXShowMenu");
    }
}
