use serde::{Deserialize, Serialize};
use std::process::Command;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShellOutput {
    pub stdout: String,
    pub stderr: String,
    pub exit_code: i32,
    pub is_destructive: bool,
}

pub fn is_destructive_command(command: &str) -> bool {
    let lower = command.trim().to_lowercase();
    let destructive_patterns = [
        "rm ", "rm\t", "/bin/rm", "/usr/bin/rm", "rm -fr", "rm -rf",
        "rmdir", "del ", "del\t", "erase ", "unlink ", "shred ",
        "format ", "dd ", "mkfs", "fdisk", "parted", "wipefs", "srm ",
        "chmod -r", "chmod 777", "chown -r", "> /dev/", "> /etc/", "> /system/",
        ":(){ :|:& };:", "drop database", "drop table", "drop schema", "truncate table",
        "git reset --hard", "git clean", "killall", "shutdown", "reboot", "halt",
        "shutil.rmtree",
    ];

    if destructive_patterns.iter().any(|&p| lower.contains(p)) {
        return true;
    }

    // Catch inline Python scripts invoking rmtree (e.g. `python -c "from shutil import rmtree; rmtree(...)"`)
    let invokes_python = lower.contains("python ")
        || lower.contains("python\t")
        || lower.contains("python3 ")
        || lower.contains("python3\t")
        || lower.contains("/python");
    if invokes_python && lower.contains("-c") && lower.contains("rmtree") {
        return true;
    }

    false
}

pub fn run_shell_command(command: &str, cwd: Option<&str>) -> Result<ShellOutput, String> {
    if is_destructive_command(command) {
        return Err(format!(
            "Command refused: destructive command detected and blocked from execution: {}",
            command.trim()
        ));
    }

    #[cfg(target_os = "windows")]
    let mut cmd = {
        let mut c = Command::new("cmd");
        c.args(["/C", command]);
        c
    };

    #[cfg(not(target_os = "windows"))]
    let mut cmd = {
        let mut c = Command::new("sh");
        let current_path = std::env::var("PATH").unwrap_or_default();
        let home = std::env::var("HOME").unwrap_or_default();
        let extended_path = format!(
            "{}/.cargo/bin:{}/.local/bin:/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin:/usr/local/sbin:{}",
            home, home, current_path
        );
        c.env("PATH", extended_path);
        c.args(["-c", command]);
        c
    };

    if let Some(dir) = cwd {
        if !dir.trim().is_empty() {
            cmd.current_dir(dir);
        }
    }

    let output = cmd.output().map_err(|e| format!("Failed to execute command: {}", e))?;

    let stdout = String::from_utf8_lossy(&output.stdout).to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).to_string();
    let exit_code = output.status.code().unwrap_or(-1);

    Ok(ShellOutput {
        stdout,
        stderr,
        exit_code,
        is_destructive: false,
    })
}

pub fn open_target(target: &str) -> Result<String, String> {
    let target = target.trim();
    if target.is_empty() {
        return Err("Target path or URL cannot be empty".to_string());
    }

    #[cfg(target_os = "macos")]
    let mut cmd = Command::new("open");

    #[cfg(target_os = "windows")]
    let mut cmd = {
        let mut c = Command::new("cmd");
        c.args(["/C", "start", "", target]);
        c
    };

    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    let mut cmd = Command::new("xdg-open");

    #[cfg(not(target_os = "windows"))]
    cmd.arg(target);

    cmd.spawn()
        .map_err(|e| format!("Failed to open target '{}': {}", target, e))?;

    Ok(format!("Opened {}", target))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_destructive_command_detection() {
        assert!(is_destructive_command("rm -rf /tmp/test"));
        assert!(is_destructive_command("rm -fr /tmp/test"));
        assert!(is_destructive_command("/bin/rm -f /tmp/test"));
        assert!(is_destructive_command("/usr/bin/rm /tmp/test"));
        assert!(is_destructive_command("python -c \"import shutil; shutil.rmtree('/tmp/test')\""));
        assert!(is_destructive_command("python3 -c 'from shutil import rmtree; rmtree(\".\")'"));
        assert!(is_destructive_command("del /f important.txt"));
        assert!(is_destructive_command("format C:"));
        assert!(is_destructive_command("dd if=/dev/zero of=/dev/sda"));
        assert!(is_destructive_command("DROP TABLE users;"));
        assert!(is_destructive_command("TRUNCATE TABLE logs;"));
        assert!(is_destructive_command("git reset --hard HEAD~1"));
        assert!(is_destructive_command("git clean -fd"));
        assert!(is_destructive_command("unlink secret.key"));
        assert!(is_destructive_command("erase test.log"));
        assert!(is_destructive_command("shutdown -h now"));

        // Safe non-destructive commands
        assert!(!is_destructive_command("git status"));
        assert!(!is_destructive_command("ls -la"));
        assert!(!is_destructive_command("echo 'hello world'"));
        assert!(!is_destructive_command("pwd"));
        assert!(!is_destructive_command("cat package.json"));
    }

    #[test]
    fn test_shell_command_execution() {
        let res = run_shell_command("echo 'aeio_test_ok'", None);
        assert!(res.is_ok());
        let output = res.unwrap();
        assert_eq!(output.exit_code, 0);
        assert!(output.stdout.contains("aeio_test_ok"));
        assert!(!output.is_destructive);
    }

    #[test]
    fn test_shell_command_failure_captures_stderr_and_exit_code() {
        let res = run_shell_command("ls /definitely_missing_dir_12345", None);
        assert!(res.is_ok());
        let output = res.unwrap();
        assert_ne!(output.exit_code, 0);
        assert!(!output.stderr.is_empty());
    }

    #[test]
    fn test_destructive_command_refused_without_execution() {
        let marker = std::env::temp_dir().join(format!("aeio_destructive_guard_{}", std::process::id()));
        let _ = std::fs::write(&marker, "keep");
        let cmd = format!("/bin/rm -f {}", marker.display());
        let res = run_shell_command(&cmd, None);
        assert!(res.is_err());
        assert!(res.unwrap_err().contains("destructive command"));
        assert!(marker.exists(), "Destructive command must not execute");
        let _ = std::fs::remove_file(&marker);
    }
}
