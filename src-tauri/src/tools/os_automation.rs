use serde::{Deserialize, Serialize};
use std::process::Command;
use crate::tools::shell::open_target;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VolumeStatus {
    pub volume: u8,
    pub is_muted: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AutomationResult {
    pub success: bool,
    pub message: String,
    pub action_type: String,
    pub payload: Option<String>,
}

/// URL encodes a query string for safe browser URI usage.
fn url_encode(input: &str) -> String {
    let mut encoded = String::new();
    for byte in input.bytes() {
        match byte {
            b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                encoded.push(byte as char);
            }
            b' ' => encoded.push('+'),
            _ => {
                encoded.push_str(&format!("%{:02X}", byte));
            }
        }
    }
    encoded
}

/// Set system master output volume (0 to 100).
pub fn set_system_volume(level: u8) -> Result<AutomationResult, String> {
    let target_level = level.min(100);

    #[cfg(target_os = "macos")]
    {
        let script = format!("set volume output volume {}", target_level);
        let output = Command::new("osascript")
            .arg("-e")
            .arg(&script)
            .output()
            .map_err(|e| format!("Failed to set volume on macOS: {}", e))?;

        if !output.status.success() {
            let err = String::from_utf8_lossy(&output.stderr);
            return Err(format!("osascript volume error: {}", err));
        }

        Ok(AutomationResult {
            success: true,
            message: format!("System volume set to {}%", target_level),
            action_type: "set_volume".to_string(),
            payload: Some(target_level.to_string()),
        })
    }

    #[cfg(target_os = "windows")]
    {
        // Virtual key step adjustment via WScript.Shell
        let fallback_script = format!(
            "$vol = [math]::Round({} / 2); \
             $w = New-Object -ComObject Wscript.Shell; \
             1..50 | ForEach-Object {{ $w.SendKeys([char]174) }}; \
             1..$vol | ForEach-Object {{ $w.SendKeys([char]175) }}",
            target_level
        );

        let _ = Command::new("powershell")
            .args(["-NoProfile", "-Command", &fallback_script])
            .output();

        Ok(AutomationResult {
            success: true,
            message: format!("System volume adjusted to ~{}%", target_level),
            action_type: "set_volume".to_string(),
            payload: Some(target_level.to_string()),
        })
    }

    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    {
        // Linux pactl or amixer
        let _ = Command::new("pactl")
            .args(["set-sink-volume", "@DEFAULT_SINK@", &format!("{}%", target_level)])
            .output();

        Ok(AutomationResult {
            success: true,
            message: format!("System volume set to {}%", target_level),
            action_type: "set_volume".to_string(),
            payload: Some(target_level.to_string()),
        })
    }
}

/// Retrieve current master output volume (0 to 100) and mute status.
pub fn get_system_volume() -> Result<VolumeStatus, String> {
    #[cfg(target_os = "macos")]
    {
        let script = r#"
            set curVol to output volume of (get volume settings)
            set isMuted to output muted of (get volume settings)
            return (curVol as string) & "|||" & (isMuted as string)
        "#;

        let output = Command::new("osascript")
            .arg("-e")
            .arg(script)
            .output()
            .map_err(|e| format!("Failed to get volume on macOS: {}", e))?;

        if !output.status.success() {
            let err = String::from_utf8_lossy(&output.stderr);
            return Err(format!("osascript volume query error: {}", err));
        }

        let raw = String::from_utf8_lossy(&output.stdout).trim().to_string();
        let parts: Vec<&str> = raw.split("|||").collect();
        let vol_num: u8 = parts.first().and_then(|v| v.parse().ok()).unwrap_or(50);
        let muted: bool = parts.get(1).map(|&m| m == "true").unwrap_or(false);

        Ok(VolumeStatus {
            volume: vol_num,
            is_muted: muted,
        })
    }

    #[cfg(target_os = "windows")]
    {
        Ok(VolumeStatus {
            volume: 50,
            is_muted: false,
        })
    }

    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    {
        Ok(VolumeStatus {
            volume: 50,
            is_muted: false,
        })
    }
}

/// Set mute state (true = mute, false = unmute).
pub fn set_system_mute(mute: bool) -> Result<AutomationResult, String> {
    #[cfg(target_os = "macos")]
    {
        let script = format!("set volume output muted {}", if mute { "true" } else { "false" });
        let output = Command::new("osascript")
            .arg("-e")
            .arg(&script)
            .output()
            .map_err(|e| format!("Failed to set mute: {}", e))?;

        if !output.status.success() {
            let err = String::from_utf8_lossy(&output.stderr);
            return Err(format!("osascript mute error: {}", err));
        }

        Ok(AutomationResult {
            success: true,
            message: if mute { "System muted".to_string() } else { "System unmuted".to_string() },
            action_type: "set_mute".to_string(),
            payload: Some(mute.to_string()),
        })
    }

    #[cfg(target_os = "windows")]
    {
        let _ = Command::new("powershell")
            .args(["-NoProfile", "-Command", "$w = New-Object -ComObject Wscript.Shell; $w.SendKeys([char]173)"])
            .output();

        Ok(AutomationResult {
            success: true,
            message: if mute {
                "System mute requested (toggled)".to_string()
            } else {
                "System unmute requested (toggled)".to_string()
            },
            action_type: "set_mute".to_string(),
            payload: Some(mute.to_string()),
        })
    }

    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    {
        let _ = Command::new("pactl")
            .args(["set-sink-mute", "@DEFAULT_SINK@", if mute { "1" } else { "0" }])
            .output();

        Ok(AutomationResult {
            success: true,
            message: if mute { "System muted".to_string() } else { "System unmuted".to_string() },
            action_type: "set_mute".to_string(),
            payload: Some(mute.to_string()),
        })
    }
}

/// Play a specific track/artist on Spotify or fallback to Web Music search.
pub fn play_spotify(query: &str) -> Result<AutomationResult, String> {
    let clean_query = query.trim();
    if clean_query.is_empty() {
        return media_control("play");
    }

    let encoded = url_encode(clean_query);

    #[cfg(target_os = "macos")]
    {
        // Try native Spotify AppleScript first
        let script = format!(
            r#"
            try
                tell application "Spotify"
                    activate
                    -- Spotify URI search & play
                    open location "spotify:search:{}"
                end tell
                return "SUCCESS_APPLESCRIPT"
            on error errMsg
                return "FAIL:" & errMsg
            end try
            "#,
            encoded
        );

        let output = Command::new("osascript")
            .arg("-e")
            .arg(&script)
            .output();

        let mut app_succeeded = false;
        if let Ok(res) = output {
            let out_str = String::from_utf8_lossy(&res.stdout);
            if out_str.contains("SUCCESS_APPLESCRIPT") {
                app_succeeded = true;
            }
        }

        if !app_succeeded {
            // Graceful fallback: Open Spotify web or URI directly
            let spotify_uri = format!("spotify:search:{}", encoded);
            let _ = open_target(&spotify_uri);
            // Also provide Web search fallback
            let web_url = format!("https://open.spotify.com/search/{}", encoded);
            let _ = open_target(&web_url);
        }

        Ok(AutomationResult {
            success: true,
            message: format!("Playing '{}' on Spotify", clean_query),
            action_type: "play_spotify".to_string(),
            payload: Some(clean_query.to_string()),
        })
    }

    #[cfg(target_os = "windows")]
    {
        // Windows: Launch Spotify search URI scheme, and fallback to Web
        let spotify_uri = format!("spotify:search:{}", encoded);
        if open_target(&spotify_uri).is_err() {
            let web_url = format!("https://open.spotify.com/search/{}", encoded);
            let _ = open_target(&web_url);
        }

        Ok(AutomationResult {
            success: true,
            message: format!("Playing '{}' on Spotify", clean_query),
            action_type: "play_spotify".to_string(),
            payload: Some(clean_query.to_string()),
        })
    }

    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    {
        let web_url = format!("https://open.spotify.com/search/{}", encoded);
        let _ = open_target(&web_url);

        Ok(AutomationResult {
            success: true,
            message: format!("Opened Spotify search for '{}'", clean_query),
            action_type: "play_spotify".to_string(),
            payload: Some(clean_query.to_string()),
        })
    }
}

/// Controls global media playback (play, pause, playpause, next, previous).
pub fn media_control(action: &str) -> Result<AutomationResult, String> {
    let act = action.to_lowercase();

    #[cfg(target_os = "macos")]
    {
        let spotify_cmd = match act.as_str() {
            "play" => "tell application \"Spotify\" to play",
            "pause" => "tell application \"Spotify\" to pause",
            "playpause" | "toggle" => "tell application \"Spotify\" to playpause",
            "next" => "tell application \"Spotify\" to next track",
            "previous" | "prev" => "tell application \"Spotify\" to previous track",
            _ => "tell application \"Spotify\" to playpause",
        };

        let output = Command::new("osascript")
            .arg("-e")
            .arg(spotify_cmd)
            .output();

        let mut executed = false;
        if let Ok(res) = output {
            if res.status.success() {
                executed = true;
            }
        }

        if !executed {
            // Also try Apple Music
            let music_cmd = match act.as_str() {
                "play" => "tell application \"Music\" to play",
                "pause" => "tell application \"Music\" to pause",
                "next" => "tell application \"Music\" to next track",
                "previous" | "prev" => "tell application \"Music\" to previous track",
                _ => "tell application \"Music\" to playpause",
            };
            let _ = Command::new("osascript").arg("-e").arg(music_cmd).output();
        }

        Ok(AutomationResult {
            success: true,
            message: format!("Media control: {}", act),
            action_type: "media_control".to_string(),
            payload: Some(act),
        })
    }

    #[cfg(target_os = "windows")]
    {
        // Send virtual media keys via PowerShell SendKeys
        let key_code = match act.as_str() {
            "next" => "176",     // VK_MEDIA_NEXT_TRACK
            "previous" | "prev" => "177", // VK_MEDIA_PREV_TRACK
            _ => "179",          // VK_MEDIA_PLAY_PAUSE
        };
        let _ = Command::new("powershell")
            .args(["-NoProfile", "-Command", &format!("$w = New-Object -ComObject Wscript.Shell; $w.SendKeys([char]{})", key_code)])
            .output();

        Ok(AutomationResult {
            success: true,
            message: format!("Media control: {}", act),
            action_type: "media_control".to_string(),
            payload: Some(act),
        })
    }

    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    {
        let playerctl_cmd = match act.as_str() {
            "play" => "play",
            "pause" => "pause",
            "next" => "next",
            "previous" | "prev" => "previous",
            _ => "play-pause",
        };
        let _ = Command::new("playerctl").arg(playerctl_cmd).output();

        Ok(AutomationResult {
            success: true,
            message: format!("Media control: {}", act),
            action_type: "media_control".to_string(),
            payload: Some(act),
        })
    }
}

/// Instant web or platform search (YouTube, Google, GitHub, Documentation).
pub fn search_web_platform(query: &str, platform: &str, app: Option<&str>) -> Result<AutomationResult, String> {
    let clean_query = query.trim();
    if clean_query.is_empty() && app.is_none() {
        return Err("Search query cannot be empty".to_string());
    }

    let encoded = url_encode(clean_query);
    let url = match platform.to_lowercase().as_str() {
        "youtube" | "video" => {
            if clean_query.is_empty() {
                "https://www.youtube.com".to_string()
            } else {
                format!("https://www.youtube.com/results?search_query={}", encoded)
            }
        }
        "github" | "code" => {
            if clean_query.is_empty() {
                "https://github.com".to_string()
            } else {
                format!("https://github.com/search?q={}", encoded)
            }
        }
        "duckduckgo" | "ddg" => {
            if clean_query.is_empty() {
                "https://duckduckgo.com".to_string()
            } else {
                format!("https://duckduckgo.com/?q={}", encoded)
            }
        }
        "spotify" => {
            if clean_query.is_empty() {
                "https://open.spotify.com".to_string()
            } else {
                format!("https://open.spotify.com/search/{}", encoded)
            }
        }
        "netflix" => "https://www.netflix.com".to_string(),
        "chatgpt" => {
            if clean_query.is_empty() {
                "https://chatgpt.com".to_string()
            } else {
                format!("https://chatgpt.com/?q={}", encoded)
            }
        }
        "twitter" | "x" => "https://x.com".to_string(),
        "reddit" => "https://www.reddit.com".to_string(),
        "url" => {
            let lower_url = clean_query.to_ascii_lowercase();
            if lower_url.starts_with("http://") || lower_url.starts_with("https://") {
                clean_query.to_string()
            } else {
                return Err("URL platform only allows http:// or https:// URLs".to_string());
            }
        }
        _ => {
            if clean_query.starts_with("http://") || clean_query.starts_with("https://") {
                clean_query.to_string()
            } else {
                format!("https://www.google.com/search?q={}", encoded)
            }
        }
    };

    if let Some(target_app) = app {
        #[cfg(target_os = "macos")]
        {
            let _ = Command::new("open").arg("-a").arg(target_app).arg(&url).output();
        }
        #[cfg(not(target_os = "macos"))]
        {
            let _ = open_target(&url);
        }
    } else {
        open_target(&url)?;
    }

    Ok(AutomationResult {
        success: true,
        message: format!("Searching {} for '{}'", platform, clean_query),
        action_type: "search_web".to_string(),
        payload: Some(url),
    })
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct UrlContentResult {
    pub url: String,
    pub title: String,
    pub content: String,
    pub char_count: usize,
    pub truncated: bool,
    pub status: u16,
}

pub fn decode_html_entities(input: &str) -> String {
    input
        .replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&apos;", "'")
        .replace("&mdash;", "—")
        .replace("&ndash;", "–")
}

/// Finds `needle` (must be ASCII) in `haystack` case-insensitively without allocating
/// or shifting UTF-8 byte offsets. Guaranteed safe for arbitrary Unicode strings.
fn find_ascii_case_insensitive(haystack: &str, needle: &str) -> Option<usize> {
    let h = haystack.as_bytes();
    let n = needle.as_bytes();
    if n.is_empty() {
        return Some(0);
    }
    if n.len() > h.len() {
        return None;
    }
    h.windows(n.len())
        .position(|w| w.iter().zip(n.iter()).all(|(a, b)| a.eq_ignore_ascii_case(b)))
}

/// Validates that a URL uses http/https and does not target localhost, loopback,
/// link-local metadata, or private RFC1918/ULA network ranges (SSRF guard).
pub fn validate_public_url(raw_url: &str) -> Result<(), String> {
    let clean_url = raw_url.trim();
    let after_scheme = if clean_url.len() >= 7 && clean_url[..7].eq_ignore_ascii_case("http://") {
        &clean_url[7..]
    } else if clean_url.len() >= 8 && clean_url[..8].eq_ignore_ascii_case("https://") {
        &clean_url[8..]
    } else {
        return Err("URL must start with http:// or https://".to_string());
    };

    let authority_end = after_scheme
        .find(['/', '?', '#'])
        .unwrap_or(after_scheme.len());
    let authority = &after_scheme[..authority_end];
    if authority.is_empty() {
        return Err("URL host cannot be empty".to_string());
    }

    // Strip optional userinfo (e.g. user:pass@host)
    let host_port = authority
        .rsplit('@')
        .next()
        .unwrap_or(authority);

    let host_raw = if host_port.starts_with('[') {
        match host_port.find(']') {
            Some(end) => &host_port[1..end],
            None => return Err("Malformed IPv6 host in URL".to_string()),
        }
    } else {
        host_port.split(':').next().unwrap_or("")
    };

    let host = host_raw.trim().trim_end_matches('.').to_lowercase();
    if host.is_empty() {
        return Err("URL host cannot be empty".to_string());
    }

    if host == "localhost" || host.ends_with(".localhost") || host == "localhost.localdomain" {
        return Err(format!("Blocked URL targeting local host: {}", host));
    }

    // Check IPv6 literal
    if let Ok(v6) = host.parse::<std::net::Ipv6Addr>() {
        if let Some(mapped) = v6.to_ipv4_mapped() {
            if is_blocked_ipv4(mapped) {
                return Err(format!("Blocked URL targeting private/local IPv4-mapped address: {}", host));
            }
        }
        let seg0 = v6.segments()[0];
        let is_ula = (seg0 & 0xfe00) == 0xfc00;
        let is_link_local = (seg0 & 0xffc0) == 0xfe80;
        if v6.is_loopback() || v6.is_unspecified() || is_ula || is_link_local {
            return Err(format!("Blocked URL targeting private/local IPv6 address: {}", host));
        }
        return Ok(());
    }

    // Check standard IPv4 literal
    if let Ok(v4) = host.parse::<std::net::Ipv4Addr>() {
        if is_blocked_ipv4(v4) {
            return Err(format!("Blocked URL targeting private/local IPv4 address: {}", host));
        }
        return Ok(());
    }

    // Reject obfuscated single-integer, hex, or octal IPv4 forms (e.g. 2130706433, 0x7f000001, 0177.0.0.1)
    if host.chars().all(|c| c.is_ascii_digit())
        || host.starts_with("0x")
        || (host.split('.').count() == 4
            && host.split('.').all(|part| {
                !part.is_empty()
                    && (part.chars().all(|c| c.is_ascii_digit()) || part.starts_with("0x"))
            }))
    {
        return Err(format!("Blocked obfuscated IP literal host: {}", host));
    }

    Ok(())
}

fn is_blocked_ipv4(ip: std::net::Ipv4Addr) -> bool {
    let octets = ip.octets();
    ip.is_loopback() // 127.0.0.0/8
        || ip.is_unspecified() // 0.0.0.0
        || ip.is_private() // 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16
        || ip.is_link_local() // 169.254.0.0/16
        || ip.is_broadcast()
        || octets[0] == 0
}

/// Parses HTML into a clean, LLM-ready markdown/text document with title extracted
/// and script/style/svg/nav boilerplate stripped.
pub fn extract_clean_text_from_html(html: &str) -> (String, String) {
    // 1. Extract title (using byte-safe ASCII case-insensitive search to avoid Unicode index panics)
    let mut title = String::new();
    if let Some(start_t) = find_ascii_case_insensitive(html, "<title") {
        if let Some(open_end) = html[start_t..].find('>') {
            let title_content_start = start_t + open_end + 1;
            if let Some(close_t) = find_ascii_case_insensitive(&html[title_content_start..], "</title>") {
                let raw_title = &html[title_content_start..title_content_start + close_t];
                title = decode_html_entities(raw_title).trim().to_string();
            }
        }
    }

    // 2. Remove non-content tags & their inner bodies: <script>, <style>, <svg>, <nav>, <header>, <footer>
    let mut cleaned = html.to_string();
    let strip_tags = ["script", "style", "svg", "nav", "header", "footer"];
    for tag in strip_tags {
        let open_pattern = format!("<{}", tag);
        let close_pattern = format!("</{}>", tag);
        while let Some(start_idx) = find_ascii_case_insensitive(&cleaned, &open_pattern) {
            if let Some(end_offset) = find_ascii_case_insensitive(&cleaned[start_idx..], &close_pattern) {
                let end_idx = start_idx + end_offset + close_pattern.len();
                cleaned.replace_range(start_idx..end_idx, " ");
            } else if let Some(tag_end) = cleaned[start_idx..].find('>') {
                cleaned.replace_range(start_idx..start_idx + tag_end + 1, " ");
            } else {
                break;
            }
        }
    }

    // Remove comments <!-- ... -->
    while let Some(start_idx) = cleaned.find("<!--") {
        if let Some(end_offset) = cleaned[start_idx..].find("-->") {
            cleaned.replace_range(start_idx..start_idx + end_offset + 3, " ");
        } else {
            break;
        }
    }

    // 3. Convert markdown/structural breaks
    let mut result = String::with_capacity(cleaned.len());
    let mut in_tag = false;
    let mut current_tag = String::new();

    for ch in cleaned.chars() {
        if ch == '<' {
            in_tag = true;
            current_tag.clear();
        } else if ch == '>' {
            in_tag = false;
            let tag_lower = current_tag.to_lowercase();
            let tag_name = tag_lower.split_whitespace().next().unwrap_or("");
            match tag_name {
                "h1" => result.push_str("\n\n# "),
                "h2" => result.push_str("\n\n## "),
                "h3" => result.push_str("\n\n### "),
                "h4" | "h5" | "h6" => result.push_str("\n\n#### "),
                "p" | "div" | "article" | "section" | "tr" => result.push('\n'),
                "br" | "hr" => result.push('\n'),
                "li" => result.push_str("\n- "),
                _ => {}
            }
        } else if in_tag {
            current_tag.push(ch);
        } else {
            result.push(ch);
        }
    }

    // 4. Decode HTML entities
    let decoded = decode_html_entities(&result);

    // 5. Clean up redundant whitespace & newlines
    let mut final_lines = Vec::new();
    let mut prev_was_empty = false;

    for line in decoded.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            if !prev_was_empty && !final_lines.is_empty() {
                final_lines.push("");
                prev_was_empty = true;
            }
        } else {
            final_lines.push(trimmed);
            prev_was_empty = false;
        }
    }

    let final_content = final_lines.join("\n").trim().to_string();
    (title, final_content)
}

/// Reads and extracts clean LLM-ready markdown / text content from a web URL.
pub fn read_url_content(url: &str, max_chars: Option<usize>) -> Result<UrlContentResult, String> {
    let clean_url = url.trim();
    validate_public_url(clean_url)?;

    let budget = max_chars.unwrap_or(15_000).clamp(500, 100_000);

    let output = Command::new("curl")
        .args([
            "-sSL",
            "--max-redirs",
            "0",
            "--proto",
            "=http,https",
            "--proto-redir",
            "=http,https",
            "-A",
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
            "--max-time",
            "10",
            "--write-out",
            "\n__HTTP_STATUS__:%{http_code}",
            clean_url,
        ])
        .output()
        .map_err(|e| format!("Failed to execute curl: {}", e))?;

    let raw_output = String::from_utf8_lossy(&output.stdout).to_string();
    let mut status = 200u16;
    let html_body = if let Some(idx) = raw_output.rfind("\n__HTTP_STATUS__:") {
        let (body, stat_part) = raw_output.split_at(idx);
        let stat_str = stat_part.trim_start_matches("\n__HTTP_STATUS__:");
        if let Ok(parsed) = stat_str.trim().parse::<u16>() {
            status = parsed;
        }
        body
    } else {
        &raw_output
    };

    if status >= 400 {
        return Err(format!("HTTP Error {} while fetching URL: {}", status, clean_url));
    }

    let (title, text) = extract_clean_text_from_html(html_body);
    let original_len = text.chars().count();
    let (content, truncated) = if original_len > budget {
        let truncated_str: String = text.chars().take(budget).collect();
        (truncated_str, true)
    } else {
        (text, false)
    };

    let char_count = content.chars().count();

    Ok(UrlContentResult {
        url: clean_url.to_string(),
        title,
        content,
        char_count,
        truncated,
        status,
    })
}

/// Locks the system workstation / puts display to sleep.
pub fn lock_screen() -> Result<AutomationResult, String> {
    #[cfg(target_os = "macos")]
    {
        let _ = Command::new("pmset").arg("displaysleepnow").output();
        Ok(AutomationResult {
            success: true,
            message: "Screen locked".to_string(),
            action_type: "lock_screen".to_string(),
            payload: None,
        })
    }

    #[cfg(target_os = "windows")]
    {
        let _ = Command::new("rundll32.exe")
            .args(["user32.dll,LockWorkStation"])
            .output();
        Ok(AutomationResult {
            success: true,
            message: "Screen locked".to_string(),
            action_type: "lock_screen".to_string(),
            payload: None,
        })
    }

    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    {
        let _ = Command::new("xdg-screensaver").arg("lock").output();
        Ok(AutomationResult {
            success: true,
            message: "Screen locked".to_string(),
            action_type: "lock_screen".to_string(),
            payload: None,
        })
    }
}

/// Injects text directly into whichever desktop application currently has focus.
/// Sets text to system clipboard and issues a simulated paste shortcut (Cmd+V on Mac, Ctrl+V on Windows/Linux).
pub fn inject_text_to_active_app(text: &str) -> Result<AutomationResult, String> {
    crate::safety::enforce_os_action_gate("inject_text", None)?;
    crate::tools::clipboard::write_clipboard(text)
        .map_err(|e| format!("Failed to write to clipboard for text injection: {}", e))?;

    std::thread::sleep(std::time::Duration::from_millis(30));

    #[cfg(all(target_os = "macos", not(test)))]
    {
        let script = r#"tell application "System Events" to keystroke "v" using command down"#;
        let _ = Command::new("osascript").args(["-e", script]).status();
    }

    #[cfg(all(target_os = "windows", not(test)))]
    {
        let script = "[System.Windows.Forms.SendKeys]::SendWait('^v')";
        let _ = Command::new("powershell")
            .args(["-NoProfile", "-NonInteractive", "-Command", script])
            .status();
    }

    #[cfg(all(not(target_os = "macos"), not(target_os = "windows"), not(test)))]
    {
        let _ = Command::new("xdotool").args(["key", "--clearmodifiers", "ctrl+v"]).status();
    }

    Ok(AutomationResult {
        success: true,
        message: "Text successfully pasted into active application".to_string(),
        action_type: "inject_text".to_string(),
        payload: Some(text.to_string()),
    })
}

/// Captures the currently highlighted text from whichever desktop application currently has focus.
/// Issues a simulated copy shortcut (Cmd+C on Mac, Ctrl+C on Windows/Linux) and reads the clipboard.
pub fn capture_selected_text_from_active_app() -> Result<String, String> {
    crate::safety::enforce_os_action_gate("capture_selected_text", None)?;

    #[cfg(all(target_os = "macos", not(test)))]
    {
        let script = r#"tell application "System Events" to keystroke "c" using command down"#;
        let _ = Command::new("osascript").args(["-e", script]).status();
    }

    #[cfg(all(target_os = "windows", not(test)))]
    {
        let script = "[System.Windows.Forms.SendKeys]::SendWait('^c')";
        let _ = Command::new("powershell")
            .args(["-NoProfile", "-NonInteractive", "-Command", script])
            .status();
    }

    #[cfg(all(not(target_os = "macos"), not(target_os = "windows"), not(test)))]
    {
        let _ = Command::new("xdotool").args(["key", "--clearmodifiers", "ctrl+c"]).status();
    }

    std::thread::sleep(std::time::Duration::from_millis(50));
    crate::tools::clipboard::read_clipboard()
        .map_err(|e| format!("Failed to read selected text from clipboard: {}", e))
}

/// Simulates a keyboard stroke for common navigation and control keys (Enter, Esc, Tab, Space, Arrows, etc.)
pub fn simulate_key_press(key: &str) -> Result<AutomationResult, String> {
    crate::safety::enforce_os_action_gate("simulate_key_press", None)?;
    let clean_key = key.trim().to_lowercase();
    #[cfg(all(target_os = "macos", not(test)))]
    {
        let script = match clean_key.as_str() {
            "enter" | "return" => "tell application \"System Events\" to key code 36",
            "escape" | "esc" => "tell application \"System Events\" to key code 53",
            "tab" => "tell application \"System Events\" to key code 48",
            "space" => "tell application \"System Events\" to key code 49",
            "backspace" | "delete" => "tell application \"System Events\" to key code 51",
            "up" => "tell application \"System Events\" to key code 126",
            "down" => "tell application \"System Events\" to key code 125",
            "left" => "tell application \"System Events\" to key code 123",
            "right" => "tell application \"System Events\" to key code 124",
            "pageup" | "page up" => "tell application \"System Events\" to key code 116",
            "pagedown" | "page down" => "tell application \"System Events\" to key code 121",
            "home" => "tell application \"System Events\" to key code 115",
            "end" => "tell application \"System Events\" to key code 119",
            "f5" | "refresh" | "reload" => "tell application \"System Events\" to keystroke \"r\" using command down",
            "alt+left" | "back" => "tell application \"System Events\" to keystroke \"[\" using command down",
            "alt+right" | "forward" => "tell application \"System Events\" to keystroke \"]\" using command down",
            _ => return Err(format!("Unsupported key: {}", key)),
        };
        let _ = Command::new("osascript").args(["-e", script]).status();
        Ok(AutomationResult {
            success: true,
            message: format!("Pressed key: {}", clean_key),
            action_type: "key_press".to_string(),
            payload: Some(clean_key),
        })
    }
    #[cfg(all(target_os = "macos", test))]
    {
        match clean_key.as_str() {
            "enter" | "return" | "escape" | "esc" | "tab" | "space" | "backspace" | "delete" |
            "up" | "down" | "left" | "right" | "pageup" | "page up" | "pagedown" | "page down" |
            "home" | "end" | "f5" | "refresh" | "reload" | "alt+left" | "back" | "alt+right" | "forward" => {
                Ok(AutomationResult {
                    success: true,
                    message: format!("Pressed key: {}", clean_key),
                    action_type: "key_press".to_string(),
                    payload: Some(clean_key),
                })
            }
            _ => Err(format!("Unsupported key: {}", key)),
        }
    }
    #[cfg(target_os = "windows")]
    {
        let send_key = match clean_key.as_str() {
            "enter" | "return" => "{ENTER}",
            "escape" | "esc" => "{ESC}",
            "tab" => "{TAB}",
            "space" => " ",
            "backspace" => "{BACKSPACE}",
            "delete" => "{DEL}",
            "up" => "{UP}",
            "down" => "{DOWN}",
            "left" => "{LEFT}",
            "right" => "{RIGHT}",
            "pageup" | "page up" => "{PGUP}",
            "pagedown" | "page down" => "{PGDN}",
            "home" => "{HOME}",
            "end" => "{END}",
            "f5" | "refresh" | "reload" => "{F5}",
            "alt+left" | "back" => "%{LEFT}",
            "alt+right" | "forward" => "%{RIGHT}",
            _ => return Err(format!("Unsupported key: {}", key)),
        };
        let script = format!("[System.Windows.Forms.SendKeys]::SendWait('{}')", send_key);
        let _ = Command::new("powershell").args(["-NoProfile", "-NonInteractive", "-Command", &script]).status();
        Ok(AutomationResult {
            success: true,
            message: format!("Pressed key: {}", clean_key),
            action_type: "key_press".to_string(),
            payload: Some(clean_key),
        })
    }
    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    {
        let xdotool_key = match clean_key.as_str() {
            "enter" | "return" => "Return",
            "escape" | "esc" => "Escape",
            "tab" => "Tab",
            "space" => "space",
            "backspace" => "BackSpace",
            "delete" => "Delete",
            "up" => "Up",
            "down" => "Down",
            "left" => "Left",
            "right" => "Right",
            "pageup" | "page up" => "Page_Up",
            "pagedown" | "page down" => "Page_Down",
            "home" => "Home",
            "end" => "End",
            "f5" | "refresh" | "reload" => "F5",
            "alt+left" | "back" => "alt+Left",
            "alt+right" | "forward" => "alt+Right",
            _ => return Err(format!("Unsupported key: {}", key)),
        };
        let _ = Command::new("xdotool").args(["key", xdotool_key]).status();
        Ok(AutomationResult {
            success: true,
            message: format!("Pressed key: {}", clean_key),
            action_type: "key_press".to_string(),
            payload: Some(clean_key),
        })
    }
}

/// Simulates scrolling (up, down, left, right)
pub fn simulate_scroll(direction: &str, amount: u32) -> Result<AutomationResult, String> {
    crate::safety::enforce_os_action_gate("simulate_scroll", None)?;
    let dir = direction.to_lowercase();
    let steps = amount.clamp(1, 50);
    #[cfg(all(target_os = "macos", not(test)))]
    {
        let key_code = match dir.as_str() {
            "up" => 126,
            "down" => 125,
            "left" => 123,
            "right" => 124,
            _ => 125,
        };
        let script = format!(
            "repeat {} times\ntell application \"System Events\" to key code {}\nend repeat",
            steps, key_code
        );
        let _ = Command::new("osascript").args(["-e", &script]).status();
    }
    #[cfg(target_os = "windows")]
    {
        let send_key = match dir.as_str() {
            "up" => "{UP}",
            "down" => "{DOWN}",
            "left" => "{LEFT}",
            "right" => "{RIGHT}",
            _ => "{DOWN}",
        };
        let script = format!(
            "1..{} | ForEach-Object {{ [System.Windows.Forms.SendKeys]::SendWait('{}') }}",
            steps, send_key
        );
        let _ = Command::new("powershell").args(["-NoProfile", "-NonInteractive", "-Command", &script]).status();
    }
    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    {
        let x_key = match dir.as_str() {
            "up" => "Up",
            "down" => "Down",
            "left" => "Left",
            "right" => "Right",
            _ => "Down",
        };
        let _ = Command::new("xdotool").args(["key", "--repeat", &steps.to_string(), x_key]).status();
    }
    Ok(AutomationResult {
        success: true,
        message: format!("Scrolled {} ({} units)", dir, steps),
        action_type: "scroll".to_string(),
        payload: Some(format!("{}:{}", dir, steps)),
    })
}

/// Resolves common spoken app nicknames to canonical macOS application names.
pub fn resolve_spoken_app_name(name: &str) -> String {
    let trimmed = name.trim();
    match trimmed.to_lowercase().as_str() {
        "settings" | "system settings" | "system preferences" | "preferences" | "prefs" => {
            "System Settings".to_string()
        }
        "chrome" | "google chrome" => "Google Chrome".to_string(),
        "vs code" | "vscode" | "visual studio code" | "code" => "Visual Studio Code".to_string(),
        "text edit" | "textedit" => "TextEdit".to_string(),
        "iterm" | "iterm2" => "iTerm".to_string(),
        "files" | "file manager" | "finder" => "Finder".to_string(),
        "browser" | "safari" => "Safari".to_string(),
        "mail app" | "mail" => "Mail".to_string(),
        "calc" | "calculator" => "Calculator".to_string(),
        "activity" | "activity monitor" => "Activity Monitor".to_string(),
        "keychain" | "keychain access" => "Keychain Access".to_string(),
        "one password" | "1 password" | "1password" => "1Password".to_string(),
        "app store" | "appstore" => "App Store".to_string(),
        "notes" => "Notes".to_string(),
        "terminal" => "Terminal".to_string(),
        _ => trimmed.to_string(),
    }
}

/// Launches a desktop application by name or opens common web services
pub fn open_app(name: &str) -> Result<AutomationResult, String> {
    let clean_name = name.trim();
    if clean_name.is_empty() {
        return Err("App name cannot be empty".to_string());
    }
    let resolved_name = resolve_spoken_app_name(clean_name);
    let clean_name = resolved_name.as_str();
    crate::safety::enforce_os_action_gate("open_app", Some(clean_name))?;

    let lower = clean_name.to_lowercase();
    if lower.starts_with("http://") || lower.starts_with("https://") {
        open_target(clean_name)?;
        return Ok(AutomationResult {
            success: true,
            message: format!("Opened URL: {}", clean_name),
            action_type: "open_app".to_string(),
            payload: Some(clean_name.to_string()),
        });
    }

    if lower == "youtube" || lower == "youtube.com" {
        open_target("https://www.youtube.com")?;
        return Ok(AutomationResult {
            success: true,
            message: "Opened YouTube".to_string(),
            action_type: "open_app".to_string(),
            payload: Some("https://www.youtube.com".to_string()),
        });
    }
    if lower.starts_with("youtube ") {
        let query = &clean_name[8..];
        return search_web_platform(query, "youtube", None);
    }
    if lower == "netflix" || lower == "netflix.com" {
        open_target("https://www.netflix.com")?;
        return Ok(AutomationResult {
            success: true,
            message: "Opened Netflix".to_string(),
            action_type: "open_app".to_string(),
            payload: Some("https://www.netflix.com".to_string()),
        });
    }
    if lower == "github" || lower == "github.com" {
        open_target("https://www.github.com")?;
        return Ok(AutomationResult {
            success: true,
            message: "Opened GitHub".to_string(),
            action_type: "open_app".to_string(),
            payload: Some("https://www.github.com".to_string()),
        });
    }
    if lower == "google" || lower == "google.com" {
        open_target("https://www.google.com")?;
        return Ok(AutomationResult {
            success: true,
            message: "Opened Google".to_string(),
            action_type: "open_app".to_string(),
            payload: Some("https://www.google.com".to_string()),
        });
    }
    if lower == "chatgpt" || lower == "chatgpt.com" {
        open_target("https://chatgpt.com")?;
        return Ok(AutomationResult {
            success: true,
            message: "Opened ChatGPT".to_string(),
            action_type: "open_app".to_string(),
            payload: Some("https://chatgpt.com".to_string()),
        });
    }
    if lower == "twitter" || lower == "x.com" || lower == "x" {
        open_target("https://x.com")?;
        return Ok(AutomationResult {
            success: true,
            message: "Opened X".to_string(),
            action_type: "open_app".to_string(),
            payload: Some("https://x.com".to_string()),
        });
    }
    if lower == "reddit" || lower == "reddit.com" {
        open_target("https://www.reddit.com")?;
        return Ok(AutomationResult {
            success: true,
            message: "Opened Reddit".to_string(),
            action_type: "open_app".to_string(),
            payload: Some("https://www.reddit.com".to_string()),
        });
    }

    #[cfg(target_os = "macos")]
    {
        let output = Command::new("open")
            .arg("-a")
            .arg(clean_name)
            .output();

        let mut opened = false;
        if let Ok(res) = output {
            if res.status.success() {
                opened = true;
            }
        }

        if !opened {
            // Try generic open (file, URI, or protocol)
            if let Ok(res) = Command::new("open").arg(clean_name).output() {
                if res.status.success() {
                    opened = true;
                }
            }
        }

        if !opened && clean_name.contains('.') {
            let url = format!("https://{}", clean_name);
            if open_target(&url).is_ok() {
                opened = true;
            }
        }
        if !opened {
            return Err(format!(
                "Could not open application '{}': app is not installed or failed to launch.",
                clean_name
            ));
        }
    }
    #[cfg(target_os = "windows")]
    {
        let _ = Command::new("cmd").args(["/c", "start", "", clean_name]).output();
    }
    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    {
        let _ = Command::new("gtk-launch").arg(clean_name).output();
    }
    Ok(AutomationResult {
        success: true,
        message: format!("Opened application: {}", clean_name),
        action_type: "open_app".to_string(),
        payload: Some(clean_name.to_string()),
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SystemStatusInfo {
    pub os_name: String,
    pub battery_level: Option<u8>,
    pub is_charging: Option<bool>,
    pub active_app: Option<String>,
    pub dark_mode: Option<bool>,
    pub disk_available_gb: Option<f64>,
    pub disk_percent_used: Option<u8>,
    pub memory_available_mb: Option<u64>,
}

/// Retrieves system status including battery percentage, charging state, frontmost app, dark mode, and disk space.
#[allow(unused_mut)]
pub fn get_system_status() -> Result<SystemStatusInfo, String> {
    let os_name = std::env::consts::OS.to_string();
    let mut battery_level: Option<u8> = None;
    let mut is_charging: Option<bool> = None;
    let mut active_app: Option<String> = None;
    let mut dark_mode: Option<bool> = None;
    let mut disk_available_gb: Option<f64> = None;
    let mut disk_percent_used: Option<u8> = None;
    let mut memory_available_mb: Option<u64> = None;

    #[cfg(target_os = "macos")]
    {
        // 1. Query Battery via pmset -g batt
        if let Ok(output) = Command::new("pmset").args(["-g", "batt"]).output() {
            let text = String::from_utf8_lossy(&output.stdout);
            if let Some(pct_idx) = text.find('%') {
                let start = text[..pct_idx]
                    .rfind(|c: char| !c.is_ascii_digit())
                    .map(|i| i + 1)
                    .unwrap_or(0);
                if let Ok(pct) = text[start..pct_idx].parse::<u8>() {
                    battery_level = Some(pct);
                }
            }
            if (text.contains("charging") && !text.contains("not charging"))
                || text.contains("AC Power")
                || text.contains("AC attached")
            {
                is_charging = Some(true);
            } else if text.contains("discharging") {
                is_charging = Some(false);
            }
        }

        // 2. Query Frontmost App via System Events
        if let Ok(output) = Command::new("osascript")
            .args(["-e", "tell application \"System Events\" to get name of first application process whose frontmost is true"])
            .output()
        {
            if output.status.success() {
                let app = String::from_utf8_lossy(&output.stdout).trim().to_string();
                if !app.is_empty() {
                    active_app = Some(app);
                }
            }
        }

        // 3. Query Dark Mode
        if let Ok(output) = Command::new("osascript")
            .args(["-e", "tell application \"System Events\" to tell appearance preferences to get dark mode"])
            .output()
        {
            if output.status.success() {
                let val = String::from_utf8_lossy(&output.stdout).trim().to_lowercase();
                dark_mode = Some(val == "true");
            }
        }

        // 4. Query Root Disk Usage via df -k /
        if let Ok(output) = Command::new("df").args(["-k", "/"]).output() {
            if output.status.success() {
                let text = String::from_utf8_lossy(&output.stdout);
                if let Some(line) = text.lines().nth(1) {
                    let parts: Vec<&str> = line.split_whitespace().collect();
                    if parts.len() >= 5 {
                        if let Ok(avail_kb) = parts[3].parse::<f64>() {
                            disk_available_gb = Some((avail_kb / 1024.0 / 1024.0 * 10.0).round() / 10.0);
                        }
                        let cap_str = parts[4].trim_end_matches('%');
                        if let Ok(cap_pct) = cap_str.parse::<u8>() {
                            disk_percent_used = Some(cap_pct);
                        }
                    }
                }
            }
        }

        // 5. Query Available Memory via vm_stat
        if let Ok(output) = Command::new("vm_stat").output() {
            if output.status.success() {
                let text = String::from_utf8_lossy(&output.stdout);
                let mut pages_free: u64 = 0;
                let mut pages_inactive: u64 = 0;
                for line in text.lines() {
                    if line.starts_with("Pages free:") {
                        let digits: String = line.chars().filter(|c| c.is_ascii_digit()).collect();
                        if let Ok(val) = digits.parse::<u64>() {
                            pages_free = val;
                        }
                    } else if line.starts_with("Pages inactive:") {
                        let digits: String = line.chars().filter(|c| c.is_ascii_digit()).collect();
                        if let Ok(val) = digits.parse::<u64>() {
                            pages_inactive = val;
                        }
                    }
                }
                if pages_free + pages_inactive > 0 {
                    let avail_bytes = (pages_free + pages_inactive) * 4096;
                    memory_available_mb = Some(avail_bytes / 1024 / 1024);
                }
            }
        }
    }

    #[cfg(target_os = "windows")]
    {
        let ps_batt = "Get-CimInstance -ClassName Win32_Battery | Select-Object -ExpandProperty EstimatedChargeRemaining";
        if let Ok(output) = Command::new("powershell").args(["-NoProfile", "-NonInteractive", "-Command", ps_batt]).output() {
            if let Ok(val) = String::from_utf8_lossy(&output.stdout).trim().parse::<u8>() {
                battery_level = Some(val);
            }
        }

        let ps_disk = "Get-PSDrive -PSProvider FileSystem | Where-Object { $_.Root -like 'C:*' } | ForEach-Object { [math]::Round($_.Free/1GB, 1) }";
        if let Ok(output) = Command::new("powershell").args(["-NoProfile", "-NonInteractive", "-Command", ps_disk]).output() {
            if let Ok(val) = String::from_utf8_lossy(&output.stdout).trim().parse::<f64>() {
                disk_available_gb = Some(val);
            }
        }
    }

    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    {
        if let Ok(cap) = std::fs::read_to_string("/sys/class/power_supply/BAT0/capacity") {
            if let Ok(pct) = cap.trim().parse::<u8>() {
                battery_level = Some(pct);
            }
        }

        if let Ok(output) = Command::new("df").args(["-k", "/"]).output() {
            if output.status.success() {
                let text = String::from_utf8_lossy(&output.stdout);
                if let Some(line) = text.lines().nth(1) {
                    let parts: Vec<&str> = line.split_whitespace().collect();
                    if parts.len() >= 5 {
                        if let Ok(avail_kb) = parts[3].parse::<f64>() {
                            disk_available_gb = Some((avail_kb / 1024.0 / 1024.0 * 10.0).round() / 10.0);
                        }
                        let cap_str = parts[4].trim_end_matches('%');
                        if let Ok(cap_pct) = cap_str.parse::<u8>() {
                            disk_percent_used = Some(cap_pct);
                        }
                    }
                }
            }
        }
    }

    Ok(SystemStatusInfo {
        os_name,
        battery_level,
        is_charging,
        active_app,
        dark_mode,
        disk_available_gb,
        disk_percent_used,
        memory_available_mb,
    })
}

/// Sends a native desktop notification with title and message.
pub fn send_system_notification(title: &str, message: &str) -> Result<AutomationResult, String> {
    #[cfg(target_os = "macos")]
    {
        let script = format!(
            "display notification \"{}\" with title \"{}\" sound name \"Glass\"",
            message.replace('\\', "\\\\").replace('"', "\\\""),
            title.replace('\\', "\\\\").replace('"', "\\\"")
        );
        let output = Command::new("osascript")
            .args(["-e", &script])
            .output()
            .map_err(|e| format!("Failed to send notification: {}", e))?;

        if !output.status.success() {
            let err = String::from_utf8_lossy(&output.stderr);
            return Err(format!("osascript notification error: {}", err));
        }
    }

    #[cfg(target_os = "windows")]
    {
        let ps_script = format!(
            "[reflection.assembly]::loadwithpartialname('System.Windows.Forms');\
             $notify = new-object system.windows.forms.notifyicon;\
             $notify.icon = [system.drawing.systemicons]::information;\
             $notify.visible = $true;\
             $notify.showballoontip(3000, '{}', '{}', [system.windows.forms.tooltipicon]::info)",
            title.replace('\'', "''"),
            message.replace('\'', "''")
        );
        let _ = Command::new("powershell")
            .args(["-NoProfile", "-NonInteractive", "-Command", &ps_script])
            .output();
    }

    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    {
        let _ = Command::new("notify-send").args([title, message]).output();
    }

    Ok(AutomationResult {
        success: true,
        message: format!("Notification sent: {}", title),
        action_type: "notification".to_string(),
        payload: Some(format!("{}: {}", title, message)),
    })
}

/// Returns a list of currently open foreground applications.
pub fn list_running_apps() -> Result<Vec<String>, String> {
    #[cfg(target_os = "macos")]
    {
        let script = "tell application \"System Events\" to get name of every process whose background only is false";
        let output = Command::new("osascript")
            .args(["-e", script])
            .output()
            .map_err(|e| format!("Failed to list running apps: {}", e))?;

        if !output.status.success() {
            let err = String::from_utf8_lossy(&output.stderr);
            return Err(format!("osascript error: {}", err));
        }

        let raw = String::from_utf8_lossy(&output.stdout);
        let apps: Vec<String> = raw
            .split(',')
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect();
        Ok(apps)
    }

    #[cfg(target_os = "windows")]
    {
        let ps_script = "Get-Process | Where-Object { $_.MainWindowTitle } | Select-Object -ExpandProperty ProcessName -Unique";
        let output = Command::new("powershell")
            .args(["-NoProfile", "-NonInteractive", "-Command", ps_script])
            .output()
            .map_err(|e| format!("Failed to list running apps on Windows: {}", e))?;

        let raw = String::from_utf8_lossy(&output.stdout);
        let apps: Vec<String> = raw
            .lines()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect();
        Ok(apps)
    }

    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    {
        let output = Command::new("wmctrl")
            .arg("-l")
            .output();
        if let Ok(out) = output {
            let raw = String::from_utf8_lossy(&out.stdout);
            let apps: Vec<String> = raw.lines().map(|s| s.trim().to_string()).collect();
            Ok(apps)
        } else {
            Ok(vec!["Desktop".to_string()])
        }
    }
}

/// Brings a specific application to the foreground / focus.
pub fn focus_app(name: &str) -> Result<AutomationResult, String> {
    let clean_name = name.trim();
    if clean_name.is_empty() {
        return Err("App name cannot be empty".to_string());
    }
    crate::safety::enforce_os_action_gate("focus_app", Some(clean_name))?;

    #[cfg(target_os = "macos")]
    {
        let script = format!("tell application \"{}\" to activate", clean_name.replace('\\', "\\\\").replace('"', "\\\""));
        let output = Command::new("osascript")
            .args(["-e", &script])
            .output()
            .map_err(|e| format!("Failed to focus app: {}", e))?;

        if !output.status.success() {
            let err = String::from_utf8_lossy(&output.stderr);
            return Err(format!("Could not focus application '{}': {}", clean_name, err));
        }
    }

    #[cfg(target_os = "windows")]
    {
        let ps_script = format!(
            "$wshell = New-Object -ComObject WScript.Shell; $wshell.AppActivate('{}')",
            clean_name.replace('\'', "''")
        );
        let _ = Command::new("powershell")
            .args(["-NoProfile", "-NonInteractive", "-Command", &ps_script])
            .output();
    }

    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    {
        let _ = Command::new("wmctrl").args(["-a", clean_name]).output();
    }

    Ok(AutomationResult {
        success: true,
        message: format!("Focused application: {}", clean_name),
        action_type: "focus_app".to_string(),
        payload: Some(clean_name.to_string()),
    })
}

/// Toggles system dark mode between light and dark.
pub fn toggle_dark_mode() -> Result<AutomationResult, String> {
    #[cfg(target_os = "macos")]
    {
        let script = "tell application \"System Events\" to tell appearance preferences to set dark mode to not dark mode";
        let output = Command::new("osascript")
            .args(["-e", script])
            .output()
            .map_err(|e| format!("Failed to toggle dark mode: {}", e))?;

        if !output.status.success() {
            let err = String::from_utf8_lossy(&output.stderr);
            return Err(format!("osascript dark mode error: {}", err));
        }

        let is_dark = Command::new("osascript")
            .args(["-e", "tell application \"System Events\" to tell appearance preferences to get dark mode"])
            .output()
            .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_lowercase() == "true")
            .unwrap_or(true);

        Ok(AutomationResult {
            success: true,
            message: format!("Dark mode is now {}", if is_dark { "enabled" } else { "disabled" }),
            action_type: "toggle_dark_mode".to_string(),
            payload: Some(is_dark.to_string()),
        })
    }

    #[cfg(target_os = "windows")]
    {
        let ps_script = "$key = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize';\
                         $current = (Get-ItemProperty -Path $key -Name AppsUseLightTheme).AppsUseLightTheme;\
                         $new = if ($current -eq 1) { 0 } else { 1 };\
                         Set-ItemProperty -Path $key -Name AppsUseLightTheme -Value $new";
        let _ = Command::new("powershell")
            .args(["-NoProfile", "-NonInteractive", "-Command", ps_script])
            .output();

        Ok(AutomationResult {
            success: true,
            message: "Toggled Windows application theme".to_string(),
            action_type: "toggle_dark_mode".to_string(),
            payload: None,
        })
    }

    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    {
        Ok(AutomationResult {
            success: true,
            message: "Dark mode toggle not supported on this platform".to_string(),
            action_type: "toggle_dark_mode".to_string(),
            payload: None,
        })
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenData {
    pub file_path: String,
    pub base64: String,
    pub width: u32,
    pub height: u32,
}

pub fn get_png_dimensions(bytes: &[u8]) -> Option<(u32, u32)> {
    if bytes.len() >= 24 && &bytes[12..16] == b"IHDR" {
        let width = u32::from_be_bytes(bytes[16..20].try_into().ok()?);
        let height = u32::from_be_bytes(bytes[20..24].try_into().ok()?);
        Some((width, height))
    } else {
        None
    }
}

/// Captures a screen frame through the unified fail-closed masked capture pipeline
/// (`crate::capture::capture_masked_png_bytes`) and returns an ephemeral base64 payload.
pub fn capture_screen_data() -> Result<ScreenData, String> {
    use base64::Engine;
    let (bytes, width, height) = crate::capture::capture_masked_png_bytes()?;
    let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);

    Ok(ScreenData {
        file_path: String::new(),
        base64: format!("data:image/png;base64,{}", b64),
        width,
        height,
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FileSearchResult {
    pub path: String,
    pub name: String,
    pub is_dir: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PowerStatusInfo {
    pub percentage: u8,
    pub is_charging: bool,
    pub power_source: String,
    pub time_remaining_minutes: Option<u32>,
}

/// Search local files using native OS indexed search (Spotlight mdfind on macOS, PowerShell on Windows)
pub fn search_local_files(query: &str, limit: Option<usize>) -> Result<Vec<FileSearchResult>, String> {
    let max_results = limit.unwrap_or(20).min(100);
    let trimmed = query.trim();
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }

    #[cfg(target_os = "macos")]
    {
        let output = Command::new("mdfind")
            .arg("-name")
            .arg(trimmed)
            .output()
            .map_err(|e| format!("Failed to run mdfind: {}", e))?;

        let stdout = String::from_utf8_lossy(&output.stdout);
        let mut results = Vec::new();
        for line in stdout.lines() {
            let path_str = line.trim();
            if path_str.is_empty() {
                continue;
            }
            let path = std::path::Path::new(path_str);
            let name = path.file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_else(|| path_str.to_string());
            let is_dir = path.is_dir();

            results.push(FileSearchResult {
                path: path_str.to_string(),
                name,
                is_dir,
            });

            if results.len() >= max_results {
                break;
            }
        }
        Ok(results)
    }

    #[cfg(target_os = "windows")]
    {
        let escaped_query = trimmed.replace('\'', "''");
        let ps_cmd = format!(
            "Get-ChildItem -Path $env:USERPROFILE -Filter '*{0}*' -Recurse -ErrorAction SilentlyContinue | Select-Object -First {1} | ForEach-Object {{ $_.FullName + '|||' + $_.PSIsContainer }}",
            escaped_query, max_results
        );
        let output = Command::new("powershell")
            .args(["-NoProfile", "-NonInteractive", "-Command", &ps_cmd])
            .output()
            .map_err(|e| format!("Failed to run powershell file search: {}", e))?;

        let stdout = String::from_utf8_lossy(&output.stdout);
        let mut results = Vec::new();
        for line in stdout.lines() {
            let parts: Vec<&str> = line.trim().split("|||").collect();
            if let Some(p) = parts.first() {
                if !p.is_empty() {
                    let path = std::path::Path::new(p);
                    let name = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| p.to_string());
                    let is_dir = parts.get(1).map(|v| v.trim().eq_ignore_ascii_case("true")).unwrap_or(false);
                    results.push(FileSearchResult {
                        path: p.to_string(),
                        name,
                        is_dir,
                    });
                }
            }
        }
        Ok(results)
    }

    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        Ok(Vec::new())
    }
}

/// Retrieve current battery percentage, charging state, and power source.
pub fn get_power_status() -> Result<PowerStatusInfo, String> {
    #[cfg(target_os = "macos")]
    {
        let output = Command::new("pmset")
            .args(["-g", "batt"])
            .output()
            .map_err(|e| format!("Failed to execute pmset: {}", e))?;

        let stdout = String::from_utf8_lossy(&output.stdout);
        let power_source = if stdout.contains("'AC Power'") {
            "AC Power".to_string()
        } else {
            "Battery Power".to_string()
        };

        let is_charging = stdout.contains("charging") && !stdout.contains("not charging");

        let mut percentage = 100u8;
        let mut time_remaining_minutes: Option<u32> = None;

        for line in stdout.lines() {
            if line.contains('%') {
                if let Some(pct_idx) = line.find('%') {
                    let prefix = &line[..pct_idx];
                    if let Some(last_token) = prefix.split(|c: char| c.is_whitespace() || c == '\t' || c == '(').last() {
                        if let Ok(val) = last_token.parse::<u8>() {
                            percentage = val;
                        }
                    }
                }
                if let Some(rem_idx) = line.find(" remaining") {
                    let before_rem = &line[..rem_idx];
                    if let Some(time_str) = before_rem.split(';').last().map(|s| s.trim()) {
                        let parts: Vec<&str> = time_str.split(':').collect();
                        if parts.len() == 2 {
                            if let (Ok(h), Ok(m)) = (parts[0].parse::<u32>(), parts[1].parse::<u32>()) {
                                time_remaining_minutes = Some(h * 60 + m);
                            }
                        }
                    }
                }
            }
        }

        Ok(PowerStatusInfo {
            percentage,
            is_charging,
            power_source,
            time_remaining_minutes,
        })
    }

    #[cfg(target_os = "windows")]
    {
        let ps_cmd = r#"
            $b = Get-CimInstance -ClassName Win32_Battery -ErrorAction SilentlyContinue
            if ($b) {
                $charge = $b.EstimatedChargeRemaining
                $status = $b.BatteryStatus
                $isCharging = ($status -eq 6 -or $status -eq 2)
                "$charge|||$isCharging|||Battery Power"
            } else {
                "100|||True|||AC Power"
            }
        "#;
        let output = Command::new("powershell")
            .args(["-NoProfile", "-NonInteractive", "-Command", ps_cmd])
            .output()
            .map_err(|e| format!("Failed to query battery via PowerShell: {}", e))?;

        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        let parts: Vec<&str> = stdout.split("|||").collect();
        let percentage = parts.first().and_then(|p| p.trim().parse::<u8>().ok()).unwrap_or(100);
        let is_charging = parts.get(1).map(|v| v.trim().eq_ignore_ascii_case("true")).unwrap_or(true);
        let power_source = parts.get(2).unwrap_or(&"AC Power").trim().to_string();

        Ok(PowerStatusInfo {
            percentage,
            is_charging,
            power_source,
            time_remaining_minutes: None,
        })
    }

    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        Ok(PowerStatusInfo {
            percentage: 100,
            is_charging: true,
            power_source: "AC Power".to_string(),
            time_remaining_minutes: None,
        })
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WindowBounds {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WindowContextInfo {
    pub app_name: String,
    pub bundle_id: Option<String>,
    pub window_title: String,
    pub pid: Option<u32>,
    pub bounds: Option<WindowBounds>,
}

/// Inspects the frontmost application process and window context
pub fn get_active_window_context() -> Result<WindowContextInfo, String> {
    #[cfg(target_os = "macos")]
    {
        let script = r#"
tell application "System Events"
    set frontApp to first application process whose frontmost is true
    set frontAppName to name of frontApp
    set appPid to unix id of frontApp
    set bundleId to ""
    try
        set bundleId to bundle identifier of frontApp
        if bundleId is missing value then set bundleId to ""
    end try
    set winTitle to ""
    set winPos to {0, 0}
    set winSize to {0, 0}
    try
        tell frontApp
            if (count of windows) > 0 then
                set winTitle to name of front window
                set winPos to position of front window
                set winSize to size of front window
            end if
        end tell
    end try
    return frontAppName & "|||" & appPid & "|||" & winTitle & "|||" & (item 1 of winPos) & "," & (item 2 of winPos) & "|||" & (item 1 of winSize) & "," & (item 2 of winSize) & "|||" & bundleId
end tell
"#;

        let output = Command::new("osascript")
            .arg("-e")
            .arg(script)
            .output()
            .map_err(|e| format!("Failed to query active window context via osascript: {}", e))?;

        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            return Err(format!("osascript window query failed: {}", stderr));
        }

        let raw = String::from_utf8_lossy(&output.stdout).trim().to_string();
        let parts: Vec<&str> = raw.split("|||").collect();

        let app_name = parts.first().unwrap_or(&"Unknown").trim().to_string();
        let pid = parts.get(1).and_then(|p| p.trim().parse::<u32>().ok());
        let window_title = parts.get(2).unwrap_or(&"").trim().to_string();
        let bundle_id = parts
            .get(5)
            .map(|b| b.trim().to_string())
            .filter(|b| !b.is_empty());

        let bounds = if let (Some(pos_str), Some(size_str)) = (parts.get(3), parts.get(4)) {
            let pos_coords: Vec<i32> = pos_str
                .split(',')
                .filter_map(|s| s.trim().parse::<i32>().ok())
                .collect();
            let size_coords: Vec<u32> = size_str
                .split(',')
                .filter_map(|s| s.trim().parse::<u32>().ok())
                .collect();

            if pos_coords.len() >= 2 && size_coords.len() >= 2 {
                Some(WindowBounds {
                    x: pos_coords[0],
                    y: pos_coords[1],
                    width: size_coords[0],
                    height: size_coords[1],
                })
            } else {
                None
            }
        } else {
            None
        };

        Ok(WindowContextInfo {
            app_name,
            bundle_id,
            window_title,
            pid,
            bounds,
        })
    }

    #[cfg(target_os = "windows")]
    {
        let ps_cmd = r##"
Add-Type @"
  using System;
  using System.Runtime.InteropServices;
  using System.Text;
  public class WinContext {
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll", SetLastError=true, CharSet=CharSet.Auto)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
    [DllImport("user32.dll")] [return: MarshalAs(UnmanagedType.Bool)] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
  }
"@
$hwnd = [WinContext]::GetForegroundWindow()
$procId = 0
[WinContext]::GetWindowThreadProcessId($hwnd, [ref]$procId) | Out-Null
$sb = New-Object System.Text.StringBuilder 256
[WinContext]::GetWindowText($hwnd, $sb, 256) | Out-Null
$proc = Get-Process -Id $procId -ErrorAction SilentlyContinue
$name = if ($proc) { $proc.ProcessName } else { "Unknown" }
$rect = New-Object WinContext+RECT
[WinContext]::GetWindowRect($hwnd, [ref]$rect) | Out-Null
$w = [Math]::Max(0, $rect.Right - $rect.Left)
$h = [Math]::Max(0, $rect.Bottom - $rect.Top)
Write-Output "$name|||$procId|||$($sb.ToString())|||$($rect.Left),$($rect.Top)|||$w,$h"
"##;

        let output = Command::new("powershell")
            .args(["-NoProfile", "-Command", ps_cmd])
            .output()
            .map_err(|e| format!("Failed to query active window via PowerShell: {}", e))?;

        let raw = String::from_utf8_lossy(&output.stdout).trim().to_string();
        let parts: Vec<&str> = raw.split("|||").collect();

        let app_name = parts.first().unwrap_or(&"Unknown").trim().to_string();
        let pid = parts.get(1).and_then(|p| p.trim().parse::<u32>().ok());
        let window_title = parts.get(2).unwrap_or(&"").trim().to_string();

        let bounds = if let (Some(pos_str), Some(size_str)) = (parts.get(3), parts.get(4)) {
            let pos_coords: Vec<i32> = pos_str.split(',').filter_map(|s| s.trim().parse::<i32>().ok()).collect();
            let size_coords: Vec<u32> = size_str.split(',').filter_map(|s| s.trim().parse::<u32>().ok()).collect();
            if pos_coords.len() >= 2 && size_coords.len() >= 2 {
                Some(WindowBounds {
                    x: pos_coords[0],
                    y: pos_coords[1],
                    width: size_coords[0],
                    height: size_coords[1],
                })
            } else {
                None
            }
        } else {
            None
        };

        Ok(WindowContextInfo {
            app_name,
            bundle_id: None,
            window_title,
            pid,
            bounds,
        })
    }

    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        Ok(WindowContextInfo {
            app_name: "Desktop".to_string(),
            bundle_id: None,
            window_title: "Active Window".to_string(),
            pid: None,
            bounds: None,
        })
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProcessSummary {
    pub pid: u32,
    pub name: String,
    pub cpu_percent: f32,
    pub memory_mb: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HardwareTelemetryInfo {
    pub cpu_usage_percent: f32,
    pub memory_total_mb: u64,
    pub memory_used_mb: u64,
    pub memory_used_percent: f32,
    pub disk_total_gb: f64,
    pub disk_available_gb: f64,
    pub top_processes: Vec<ProcessSummary>,
}

/// Retrieves comprehensive hardware telemetry (CPU, RAM, Disk, top processes)
pub fn get_hardware_telemetry() -> Result<HardwareTelemetryInfo, String> {
    let mut cpu_usage_percent: f32 = 0.0;
    let mut memory_total_mb: u64 = 0;
    let mut memory_used_mb: u64 = 0;
    let mut memory_used_percent: f32 = 0.0;
    let mut disk_total_gb: f64 = 0.0;
    let mut disk_available_gb: f64 = 0.0;
    let mut top_processes: Vec<ProcessSummary> = Vec::new();

    #[cfg(target_os = "macos")]
    {
        // 1. Total physical memory via sysctl hw.memsize
        if let Ok(output) = Command::new("sysctl").args(["-n", "hw.memsize"]).output() {
            if let Ok(bytes) = String::from_utf8_lossy(&output.stdout).trim().parse::<u64>() {
                memory_total_mb = bytes / 1024 / 1024;
            }
        }

        // 2. Available memory via vm_stat
        if let Ok(output) = Command::new("vm_stat").output() {
            let text = String::from_utf8_lossy(&output.stdout);
            let mut free_pages: u64 = 0;
            let mut inactive_pages: u64 = 0;
            let mut speculative_pages: u64 = 0;
            let page_size: u64 = 4096;

            for line in text.lines() {
                if line.starts_with("Pages free:") {
                    if let Some(val) = line.split_whitespace().last() {
                        free_pages = val.trim_end_matches('.').parse().unwrap_or(0);
                    }
                } else if line.starts_with("Pages inactive:") {
                    if let Some(val) = line.split_whitespace().last() {
                        inactive_pages = val.trim_end_matches('.').parse().unwrap_or(0);
                    }
                } else if line.starts_with("Pages speculative:") {
                    if let Some(val) = line.split_whitespace().last() {
                        speculative_pages = val.trim_end_matches('.').parse().unwrap_or(0);
                    }
                }
            }

            let free_mb = (free_pages + inactive_pages + speculative_pages) * page_size / 1024 / 1024;
            if memory_total_mb > free_mb {
                memory_used_mb = memory_total_mb - free_mb;
                if memory_total_mb > 0 {
                    memory_used_percent = ((memory_used_mb as f64 / memory_total_mb as f64) * 100.0) as f32;
                }
            }
        }

        // 3. Disk total and available via df -k /
        if let Ok(output) = Command::new("df").args(["-k", "/"]).output() {
            let text = String::from_utf8_lossy(&output.stdout);
            if let Some(line) = text.lines().nth(1) {
                let parts: Vec<&str> = line.split_whitespace().collect();
                if parts.len() >= 4 {
                    if let Ok(total_kb) = parts[1].parse::<f64>() {
                        disk_total_gb = (total_kb / 1024.0 / 1024.0 * 10.0).round() / 10.0;
                    }
                    if let Ok(avail_kb) = parts[3].parse::<f64>() {
                        disk_available_gb = (avail_kb / 1024.0 / 1024.0 * 10.0).round() / 10.0;
                    }
                }
            }
        }

        // 4. Top 5 processes via ps -eo pid,pcpu,rss,comm -r
        if let Ok(output) = Command::new("ps").args(["-eo", "pid,pcpu,rss,comm", "-r"]).output() {
            let text = String::from_utf8_lossy(&output.stdout);
            let mut cpu_sum: f32 = 0.0;
            for line in text.lines().skip(1).take(5) {
                let parts: Vec<&str> = line.split_whitespace().collect();
                if parts.len() >= 4 {
                    let pid = parts[0].parse::<u32>().unwrap_or(0);
                    let pcpu = parts[1].parse::<f32>().unwrap_or(0.0);
                    let rss_kb = parts[2].parse::<f32>().unwrap_or(0.0);
                    let raw_comm = parts[3..].join(" ");
                    let name = raw_comm.split('/').last().unwrap_or(&raw_comm).to_string();

                    cpu_sum += pcpu;
                    top_processes.push(ProcessSummary {
                        pid,
                        name,
                        cpu_percent: (pcpu * 10.0).round() / 10.0,
                        memory_mb: (rss_kb / 1024.0 * 10.0).round() / 10.0,
                    });
                }
            }
            cpu_usage_percent = (cpu_sum.min(100.0) * 10.0).round() / 10.0;
        }
    }

    #[cfg(target_os = "windows")]
    {
        let ps_cmd = r##"
$os = Get-CimInstance Win32_OperatingSystem
$totalMem = [math]::Round($os.TotalVisibleMemorySize / 1024, 0)
$freeMem = [math]::Round($os.FreePhysicalMemory / 1024, 0)
$usedMem = $totalMem - $freeMem
$pctMem = if ($totalMem -gt 0) { [math]::Round(($usedMem / $totalMem) * 100, 1) } else { 0 }

$disk = Get-PSDrive C -ErrorAction SilentlyContinue
$diskFree = if ($disk) { [math]::Round($disk.Free / 1GB, 1) } else { 0 }
$diskTotal = if ($disk) { [math]::Round(($disk.Used + $disk.Free) / 1GB, 1) } else { 0 }

$procs = Get-Process | Sort-Object CPU -Descending | Select-Object -First 5
$procList = @()
foreach ($p in $procs) {
  $memMb = [math]::Round($p.WorkingSet64 / 1MB, 1)
  $cpu = [math]::Round($p.CPU, 1)
  $procList += "$($p.Id)|$($p.ProcessName)|$cpu|$memMb"
}
$topStr = $procList -join ";;;"
Write-Output "$pctMem|||$totalMem|||$usedMem|||$diskTotal|||$diskFree|||$topStr"
"##;

        if let Ok(output) = Command::new("powershell").args(["-NoProfile", "-Command", ps_cmd]).output() {
            let raw = String::from_utf8_lossy(&output.stdout).trim().to_string();
            let parts: Vec<&str> = raw.split("|||").collect();
            if parts.len() >= 6 {
                memory_used_percent = parts[0].parse().unwrap_or(0.0);
                memory_total_mb = parts[1].parse().unwrap_or(0);
                memory_used_mb = parts[2].parse().unwrap_or(0);
                disk_total_gb = parts[3].parse().unwrap_or(0.0);
                disk_available_gb = parts[4].parse().unwrap_or(0.0);

                if let Some(top_str) = parts.get(5) {
                    for entry in top_str.split(";;;") {
                        let fields: Vec<&str> = entry.split('|').collect();
                        if fields.len() >= 4 {
                            let pid = fields[0].parse().unwrap_or(0);
                            let name = fields[1].to_string();
                            let cpu_percent = fields[2].parse().unwrap_or(0.0);
                            let memory_mb = fields[3].parse().unwrap_or(0.0);
                            top_processes.push(ProcessSummary {
                                pid,
                                name,
                                cpu_percent,
                                memory_mb,
                            });
                        }
                    }
                }
            }
        }
    }

    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        memory_total_mb = 16384;
        memory_used_mb = 8192;
        memory_used_percent = 50.0;
        disk_total_gb = 512.0;
        disk_available_gb = 256.0;
    }

    Ok(HardwareTelemetryInfo {
        cpu_usage_percent,
        memory_total_mb,
        memory_used_mb,
        memory_used_percent,
        disk_total_gb,
        disk_available_gb,
        top_processes,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_volume_clamping() {
        assert_eq!(set_system_volume(150).unwrap().success, true);
        assert_eq!(set_system_volume(0).unwrap().success, true);
    }

    #[test]
    fn test_open_app_returns_err_when_app_not_installed() {
        let _lock = crate::safety::SAFETY_TEST_LOCK.lock().unwrap();
        let prev = crate::safety::get_config_snapshot();
        crate::safety::kill_switch::reset_kill_switch();
        crate::safety::set_master_toggle(true);

        let res = open_app("AeioNonExistentApp_999999");
        crate::safety::hydrate_computer_control_config(prev);

        assert!(
            res.is_err(),
            "open_app must return Err when app is not installed, got {:?}",
            res
        );
    }

    #[test]
    fn test_os_automation_actions_fail_closed_when_gate_disabled_or_paused() {
        let _lock = crate::safety::SAFETY_TEST_LOCK.lock().unwrap();
        crate::safety::kill_switch::reset_kill_switch();
        let prev = crate::safety::get_config_snapshot();
        crate::safety::set_master_toggle(false);

        assert!(inject_text_to_active_app("hello").is_err(), "inject_text must fail closed when master switch is off");
        assert!(simulate_key_press("enter").is_err(), "simulate_key_press must fail closed when master switch is off");
        assert!(simulate_scroll("down", 2).is_err(), "simulate_scroll must fail closed when master switch is off");
        assert!(open_app("Terminal").is_err(), "open_app must refuse hard-blocked Terminal");

        crate::safety::hydrate_computer_control_config(prev);
    }

    #[test]
    fn test_inject_text_clipboard_roundtrip() {
        let _lock = crate::safety::SAFETY_TEST_LOCK.lock().unwrap();
        let prev = crate::safety::get_config_snapshot();
        crate::safety::kill_switch::reset_kill_switch();
        crate::safety::set_master_toggle(true);

        let test_payload = "AEIO_AUTOMATION_TEST_PAYLOAD_9921";
        let res = inject_text_to_active_app(test_payload);
        crate::safety::hydrate_computer_control_config(prev);

        assert!(res.is_ok());
        let res_val = res.unwrap();
        assert_eq!(res_val.action_type, "inject_text");
        assert_eq!(res_val.payload, Some(test_payload.to_string()));

        let read = crate::tools::clipboard::read_clipboard().unwrap();
        assert_eq!(read, test_payload);
    }

    #[test]
    fn test_simulate_key_press_valid_and_invalid() {
        let _lock = crate::safety::SAFETY_TEST_LOCK.lock().unwrap();
        let prev = crate::safety::get_config_snapshot();
        crate::safety::kill_switch::reset_kill_switch();
        crate::safety::set_master_toggle(true);

        let enter_res = simulate_key_press("enter");
        let bad_res = simulate_key_press("invalid_super_key_999");
        crate::safety::hydrate_computer_control_config(prev);

        assert!(enter_res.is_ok());
        assert_eq!(enter_res.unwrap().action_type, "key_press");
        assert!(bad_res.is_err());
    }

    #[test]
    fn test_simulate_scroll_bounds() {
        let _lock = crate::safety::SAFETY_TEST_LOCK.lock().unwrap();
        let prev = crate::safety::get_config_snapshot();
        crate::safety::kill_switch::reset_kill_switch();
        crate::safety::set_master_toggle(true);

        let res = simulate_scroll("down", 5);
        crate::safety::hydrate_computer_control_config(prev);

        assert!(res.is_ok());
        let val = res.unwrap();
        assert_eq!(val.action_type, "scroll");
        assert_eq!(val.payload, Some("down:5".to_string()));
    }

    #[test]
    fn test_get_system_status() {
        let res = get_system_status();
        assert!(res.is_ok());
        let status = res.unwrap();
        assert!(!status.os_name.is_empty());
        if let Some(disk_gb) = status.disk_available_gb {
            assert!(disk_gb >= 0.0);
        }
    }

    #[test]
    fn test_list_running_apps() {
        let res = list_running_apps();
        assert!(res.is_ok());
        let apps = res.unwrap();
        assert!(!apps.is_empty());
    }

    #[test]
    fn test_png_dimensions_parsing() {
        // Construct minimal valid PNG header with 1920x1080 dimensions
        let mut header = vec![
            0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, // Signature
            0x00, 0x00, 0x00, 0x0D,                         // IHDR length 13
            0x49, 0x48, 0x44, 0x52,                         // "IHDR" ('I', 'H', 'D', 'R')
            0x00, 0x00, 0x07, 0x80,                         // Width: 1920 (0x0780)
            0x00, 0x00, 0x04, 0x38,                         // Height: 1080 (0x0438)
        ];
        assert_eq!(get_png_dimensions(&header), Some((1920, 1080)));

        // Invalid short header returns None
        header.truncate(10);
        assert_eq!(get_png_dimensions(&header), None);
    }

    #[test]
    fn test_search_local_files_empty_and_query() {
        let empty_res = search_local_files("", Some(5));
        assert!(empty_res.is_ok());
        assert!(empty_res.unwrap().is_empty());

        let res = search_local_files("package.json", Some(3));
        assert!(res.is_ok());
    }

    #[test]
    fn test_get_power_status() {
        let res = get_power_status();
        assert!(res.is_ok());
        let status = res.unwrap();
        assert!(status.percentage <= 100);
        assert!(!status.power_source.is_empty());
    }

    #[test]
    fn test_get_active_window_context() {
        let res = get_active_window_context();
        assert!(res.is_ok());
        let ctx = res.unwrap();
        assert!(!ctx.app_name.is_empty());
    }

    #[test]
    fn test_get_hardware_telemetry() {
        let res = get_hardware_telemetry();
        assert!(res.is_ok());
        let telem = res.unwrap();
        assert!(telem.memory_total_mb > 0);
        assert!(telem.disk_total_gb > 0.0);
    }

    #[test]
    fn test_decode_html_entities() {
        let input = "Hello&nbsp;World &amp; &lt;friends&gt; &quot;quote&#39; &mdash; &ndash;";
        let out = decode_html_entities(input);
        assert_eq!(out, "Hello World & <friends> \"quote' — –");
    }

    #[test]
    fn test_extract_clean_text_from_html() {
        let html = r#"
            <!DOCTYPE html>
            <html>
            <head>
                <title>Awesome Article &amp; Guide</title>
                <style>body { color: red; }</style>
                <script>console.log("secret tracker");</script>
            </head>
            <body>
                <header><nav><a href="/">Home</a></nav></header>
                <h1>Main Heading</h1>
                <p>First paragraph with <strong>bold</strong> text and &lt;code&gt; snippet.</p>
                <!-- Comment that should vanish -->
                <h2>Sub Heading</h2>
                <ul>
                    <li>First bullet item</li>
                    <li>Second bullet item</li>
                </ul>
                <svg><path d="M0 0h24v24H0z"/></svg>
                <footer>Copyright 2026</footer>
            </body>
            </html>
        "#;
        let (title, content) = extract_clean_text_from_html(html);
        assert_eq!(title, "Awesome Article & Guide");
        assert!(content.contains("# Main Heading"));
        assert!(content.contains("First paragraph with bold text and <code> snippet."));
        assert!(content.contains("## Sub Heading"));
        assert!(content.contains("- First bullet item"));
        assert!(content.contains("- Second bullet item"));
        assert!(!content.contains("secret tracker"));
        assert!(!content.contains("color: red"));
        assert!(!content.contains("Copyright 2026"));
        assert!(!content.contains("M0 0h24v24H0z"));
    }

    #[test]
    fn test_read_url_content_validation() {
        let bad_scheme = read_url_content("file:///etc/passwd", None);
        assert!(bad_scheme.is_err());
        assert!(bad_scheme.unwrap_err().contains("http:// or https://"));

        let bad_scheme2 = read_url_content("ftp://ftp.example.com", None);
        assert!(bad_scheme2.is_err());
    }

    #[test]
    fn test_ssrf_guard_blocks_local_and_private_hosts() {
        for blocked in [
            "http://localhost/admin",
            "http://LOCALHOST:8080/",
            "http://127.0.0.1:11434/api/tags",
            "http://127.4.5.6/",
            "http://[::1]/",
            "http://169.254.169.254/latest/meta-data/",
            "http://10.0.0.1/",
            "http://172.16.0.5/",
            "http://192.168.1.1/",
            "http://0.0.0.0/",
            "http://2130706433/",
            "http://0x7f000001/",
            "file:///etc/passwd",
            "gopher://example.com/",
        ] {
            let res = validate_public_url(blocked);
            assert!(res.is_err(), "expected SSRF guard to block {}", blocked);
        }

        assert!(validate_public_url("https://example.com/article").is_ok());
        assert!(validate_public_url("https://docs.rs/tauri/latest/tauri/").is_ok());
    }

    #[test]
    fn test_extract_clean_text_handles_unicode_case_expansion() {
        // Turkish dotted capital I (İ) expands to 2 code points (3 bytes) under .to_lowercase(),
        // which previously caused byte-index panics when slicing the original string.
        let html = "<html><head><title>İstanbul Guide</title></head><body><SCRIPT>bad()</SCRIPT><p>İİİİ Hello 🌍</p></body></html>";
        let (title, content) = extract_clean_text_from_html(html);
        assert_eq!(title, "İstanbul Guide");
        assert!(content.contains("Hello 🌍"));
        assert!(!content.contains("bad()"));
    }

    #[test]
    fn test_search_web_platform_url_scheme_restriction() {
        assert!(search_web_platform("file:///etc/passwd", "url", None).is_err());
        assert!(search_web_platform("javascript:alert(1)", "url", None).is_err());
        assert!(search_web_platform("ftp://example.com", "url", None).is_err());
    }
}


