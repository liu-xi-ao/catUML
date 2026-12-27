//! 桌面端心跳：后台线程每 3 秒把自身写进共享目录的 `desktop.json`
//! （exe 路径 + pid + 时间戳）。MCP 服务器画图前读它探活——过期就按里面的 exe 把界面拉起来。
//! 临时文件 + rename：读者永远看到完整的一份，不会读到写了一半的 JSON。
//!
//! 目录由 shell_log::shared_dir 决定：安装版在 %LOCALAPPDATA%，商店版（MSIX）在
//! %USERPROFILE%——后者不参与包虚拟化，包外的 MCP 进程才读得到。

use std::time::{Duration, SystemTime, UNIX_EPOCH};

/// 心跳间隔：MCP 侧 15 秒判死，3 秒一跳余量充足
const BEAT: Duration = Duration::from_secs(3);

/// 起心跳线程。写不动也不喊：这份文件只影响「要不要拉起界面」，不该有能力把应用拖挂
pub fn spawn() {
    std::thread::spawn(|| loop {
        beat_once();
        std::thread::sleep(BEAT);
    });
}

/// 写一次心跳：exe 定位不到就跳过这一轮，下一轮再试
fn beat_once() {
    let Some(dir) = crate::shell_log::shared_dir() else { return };
    let Ok(exe) = std::env::current_exe() else { return };
    let ts = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let body = serde_json::json!({
        "exe": exe.display().to_string(),
        "pid": std::process::id(),
        "ts": ts,
    })
    .to_string();
    let _ = std::fs::create_dir_all(&dir);
    /* rename 的原子性靠「目标允许被替换」——Windows 上对已存在的目标 rename 语义正好是替换 */
    let tmp = dir.join("desktop.json.tmp");
    let fin = dir.join("desktop.json");
    if std::fs::write(&tmp, body).is_ok() {
        let _ = std::fs::rename(&tmp, &fin);
    }
}
