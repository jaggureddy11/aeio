use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Component, Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FileMatch {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub size_bytes: u64,
}

/// Resolves a path by canonicalizing its longest existing ancestor and re-appending
/// any non-existent trailing segments so symlink and `..` escapes are detected.
fn resolve_for_sensitivity_check(path: &Path) -> PathBuf {
    if let Ok(canon) = fs::canonicalize(path) {
        return canon;
    }
    if let Ok(target) = fs::read_link(path) {
        let abs_target = if target.is_absolute() {
            target
        } else if let Some(parent) = path.parent() {
            parent.join(target)
        } else {
            target
        };
        if let Ok(canon) = fs::canonicalize(&abs_target) {
            return canon;
        }
        return abs_target;
    }

    let mut suffix: Vec<std::ffi::OsString> = Vec::new();
    let mut cursor = path;
    while !cursor.exists() {
        if let Some(name) = cursor.file_name() {
            suffix.push(name.to_os_string());
        } else {
            break;
        }
        match cursor.parent() {
            Some(parent) if !parent.as_os_str().is_empty() => cursor = parent,
            _ => return path.to_path_buf(),
        }
    }

    let mut resolved = fs::canonicalize(cursor).unwrap_or_else(|_| cursor.to_path_buf());
    for part in suffix.into_iter().rev() {
        resolved.push(part);
    }
    resolved
}

fn is_sensitive_path_raw(path: &Path) -> bool {
    let normalized = path.to_string_lossy().replace('\\', "/").to_ascii_lowercase();
    if matches!(
        normalized.as_str(),
        "/etc/shadow" | "/etc/passwd" | "/private/etc/shadow" | "/private/etc/passwd"
    ) {
        return true;
    }

    for component in path.components() {
        if let Component::Normal(os_str) = component {
            let name = os_str.to_string_lossy().to_ascii_lowercase();
            if matches!(name.as_str(), ".ssh" | ".aws" | ".gnupg") {
                return true;
            }
        }
    }

    if let Some(file_name) = path.file_name().and_then(|n| n.to_str()) {
        let lower_name = file_name.to_ascii_lowercase();
        if lower_name == ".env" || lower_name.starts_with(".env.") {
            return true;
        }
    }

    false
}

/// Returns true if `path` (or its canonicalized target) points to a sensitive
/// credential or system file (`.ssh`, `.aws`, `.gnupg`, `.env`, `.env.*`, `/etc/shadow`, `/etc/passwd`).
pub fn is_sensitive_path(path: &Path) -> bool {
    if is_sensitive_path_raw(path) {
        return true;
    }
    let resolved = resolve_for_sensitivity_check(path);
    is_sensitive_path_raw(&resolved)
}

pub fn read_file(path_str: &str) -> Result<String, String> {
    let path = Path::new(path_str);
    if is_sensitive_path(path) {
        return Err(format!("Access denied: sensitive path is blocked: {}", path_str));
    }
    if !path.exists() {
        return Err(format!("File does not exist: {}", path_str));
    }

    let metadata = fs::metadata(path).map_err(|e| e.to_string())?;
    if metadata.is_dir() {
        return Err(format!("Path is a directory, not a file: {}", path_str));
    }

    const MAX_READ_BYTES: u64 = 1_048_576; // 1 MB safe limit
    if metadata.len() > MAX_READ_BYTES {
        return Err(format!(
            "File size ({} bytes) exceeds 1MB limit for inline read",
            metadata.len()
        ));
    }

    fs::read_to_string(path).map_err(|e| format!("Failed to read file: {}", e))
}

pub fn write_file(path_str: &str, content: &str) -> Result<String, String> {
    let path = Path::new(path_str);
    if is_sensitive_path(path) {
        return Err(format!("Access denied: sensitive path is blocked: {}", path_str));
    }
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() && !parent.exists() {
            fs::create_dir_all(parent).map_err(|e| format!("Failed to create parent directories: {}", e))?;
        }
    }
    fs::write(path, content).map_err(|e| format!("Failed to write file: {}", e))?;
    Ok(format!("Successfully wrote {} bytes to {}", content.len(), path_str))
}

pub fn search_files(dir_str: &str, query: &str) -> Result<Vec<FileMatch>, String> {
    let dir = Path::new(dir_str);
    if !dir.exists() {
        return Err(format!("Directory does not exist: {}", dir_str));
    }
    if !dir.is_dir() {
        return Err(format!("Path is not a directory: {}", dir_str));
    }

    let mut matches = Vec::new();
    let query_lower = query.to_lowercase();

    fn walk_dir(
        current: &Path,
        query_lower: &str,
        matches: &mut Vec<FileMatch>,
        depth: usize,
    ) {
        if depth > 4 || matches.len() >= 50 {
            return;
        }

        if let Ok(entries) = fs::read_dir(current) {
            for entry in entries.flatten() {
                let path = entry.path();
                let file_name = path
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("")
                    .to_string();

                // Skip hidden folders
                if file_name.starts_with('.') {
                    continue;
                }

                let is_dir = path.is_dir();
                let size = entry.metadata().map(|m| m.len()).unwrap_or(0);

                let name_matches = file_name.to_lowercase().contains(query_lower);

                if query_lower.is_empty() || name_matches {
                    matches.push(FileMatch {
                        name: file_name,
                        path: path.to_string_lossy().to_string(),
                        is_dir,
                        size_bytes: size,
                    });
                }

                if is_dir {
                    walk_dir(&path, query_lower, matches, depth + 1);
                }
            }
        }
    }

    walk_dir(dir, &query_lower, &mut matches, 0);
    Ok(matches)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_read_file_nonexistent() {
        let res = read_file("/tmp/aeio_definitely_nonexistent_file_12345.txt");
        assert!(res.is_err());
        assert!(res.unwrap_err().contains("File does not exist"));
    }

    #[test]
    fn test_read_file_directory_rejected() {
        let temp_dir = std::env::temp_dir();
        let temp_path = temp_dir.to_str().unwrap();
        let res = read_file(temp_path);
        assert!(res.is_err());
        assert!(res.unwrap_err().contains("Path is a directory"));
    }

    #[test]
    fn test_search_files_nonexistent_dir() {
        let res = search_files("/tmp/aeio_nonexistent_dir_98765", "test");
        assert!(res.is_err());
        assert!(res.unwrap_err().contains("Directory does not exist"));
    }

    #[test]
    fn test_is_sensitive_path_and_access_denial() {
        for sensitive in [
            "/home/user/.ssh/id_rsa",
            "/home/user/.aws/credentials",
            "/home/user/.gnupg/secring.gpg",
            "/project/.env",
            "/project/.env.local",
            "/project/.env.production",
            "/etc/shadow",
            "/etc/passwd",
        ] {
            assert!(
                is_sensitive_path(Path::new(sensitive)),
                "Expected sensitive path to be blocked: {}",
                sensitive
            );
            assert!(read_file(sensitive).unwrap_err().contains("sensitive path"));
            assert!(write_file(sensitive, "x").unwrap_err().contains("sensitive path"));
        }

        assert!(!is_sensitive_path(Path::new("/tmp/aeio_notes.txt")));
        assert!(!is_sensitive_path(Path::new("/tmp/my.environment.txt")));
    }
}
