//! 壳侧日志：写到 `%LOCALAPPDATA%\catcodeai-uml\logs\shell.log`，一行一条。
//!
//! release 的 GUI 进程没有控制台（`windows_subsystem = "windows"`），`eprintln` 一个字
//! 都出不来——内核的 stderr 继承过来也是同一个黑洞。于是「装到别人机器上起不来」时，
//! 内核临死前那句原因（未捕获异常的栈、找不到模块、端口被占）**全都扔掉了**，
//! 只剩界面上一句「内核没连上」。这份日志就是那个缺口的补丁。
//!
//! 刻意**不依赖 AppHandle**：sidecar 的排空线程、node 的下载线程都要写，传宿主进来只会
//! 逼着每个调用点先去捞一个。路径只跟环境变量有关，那就只跟环境变量有关。
//!
//! 故意做小：追加写、单文件、启动时截断到最近 2000 行，不引日志框架。所有写都吞错误——
//! 日志失败绝不能反过来把应用搞死。

use std::fs::OpenOptions;
use std::io::Write;
use std::path::{Path, PathBuf};

/// 日志文件名
const FILE: &str = "shell.log";

/// 日志最多留这么多行；超了在下次启动时从头截掉（保留最新的）
const MAX_LINES: usize = 2000;

/// 应用在用户目录下的根：日志与 Node 缓存都挂在它下面。**路径只此一处**，
/// 改这里等于同时改这两样的落点（README 与 node.rs 引用的都是它）
pub fn app_dir() -> Option<PathBuf> {
    Some(PathBuf::from(std::env::var("LOCALAPPDATA").ok()?).join(crate::brand::APP_ID))
}

/// 日志目录：`%LOCALAPPDATA%\catcodeai-uml\logs\`
pub fn dir() -> Option<PathBuf> {
    Some(app_dir()?.join("logs"))
}

/// 跨进程共享的文件目录（心跳、跳转桥、设置）。
///
/// 安装版沿用 `%LOCALAPPDATA%\catcodeai-uml`，老用户与老扩展不受影响。
/// 商店版是 MSIX 包，写入 AppData 会被重定向到包私有目录，由 Claude Code 拉起的 `--mcp`
/// 进程和 VS Code 扩展都在包外，根本看不见——改放 `%USERPROFILE%\.catcodeai-uml`，
/// 这个点目录不参与虚拟化，包内包外读到的是同一份
pub fn shared_dir() -> Option<PathBuf> {
    if cfg!(feature = "store") {
        return Some(PathBuf::from(std::env::var("USERPROFILE").ok()?).join(format!(".{}", crate::brand::APP_ID)));
    }
    app_dir()
}

/// 应用启动时调一次：截断旧日志，落下本次启动的分隔行
pub fn init() {
    let Some(dir) = dir() else { return };
    truncate(&dir);
    /* exe 路径是有用的一行：出问题时第一件要问的就是「你装的是哪一份」 */
    info(&format!("===== 壳启动 pid={} =====", std::process::id()));
    info(&format!("exe={} log={}", exe_path(), dir.join(FILE).display()));
}

/// 追加一行带时间戳的日志
pub fn info(message: &str) {
    let Some(dir) = dir() else { return };
    let _ = append(&dir, &format!("[{}] {message}", stamp()));
}

/// 往 `dir/shell.log` 追加一行。
///
/// 每个调用点各自建一次目录：init 没跑过（或那次建失败了）也不该让日志整个哑掉。
/// 写不进去就什么都不说——日志失败绝不能反过来把应用搞死
///
/// @param dir 日志目录
/// @param line 不带换行的一行
/// @returns 写的结果；调用方一般忽略
fn append(dir: &Path, line: &str) -> std::io::Result<()> {
    std::fs::create_dir_all(dir)?;
    let mut file = OpenOptions::new().create(true).append(true).open(dir.join(FILE))?;
    file.write_all(format!("{line}\n").as_bytes())
}

/// 把日志截到最近 MAX_LINES 行。读不动（首启、损坏）就当空文件，不动它
///
/// @param dir 日志目录
/// @returns 无
fn truncate(dir: &Path) {
    let _ = std::fs::create_dir_all(dir);
    let file = dir.join(FILE);
    let Ok(text) = std::fs::read_to_string(&file) else { return };
    let lines: Vec<&str> = text.lines().collect();
    if lines.len() <= MAX_LINES {
        return;
    }
    let kept = lines[lines.len() - MAX_LINES..].join("\n");
    let _ = std::fs::write(&file, kept + "\n");
}

/// 当前可执行文件路径
fn exe_path() -> String {
    std::env::current_exe().map(|p| p.display().to_string()).unwrap_or_else(|_| "?".into())
}

/// UTC 时间戳 `2026-09-28 12:34:56Z`。
///
/// **是 UTC 不是本机时间**：算时区要碰系统 API，为一行日志不值当；尾巴上那个 Z
/// 就是为了让人一眼看出差在哪儿，而不是对着日志猜「时间怎么不对」。
fn stamp() -> String {
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let (y, mo, d) = civil_from_days((secs / 86_400) as i64);
    let (h, mi, s) = ((secs % 86_400) / 3600, (secs % 3600) / 60, secs % 60);
    format!("{y:04}-{mo:02}-{d:02} {h:02}:{mi:02}:{s:02}Z")
}

/// 天数 → 公历（Howard Hinnant 的算法，无依赖版）
fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (if m <= 2 { y + 1 } else { y }, m, d)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn epoch_is_1970() {
        assert_eq!(civil_from_days(0), (1970, 1, 1));
        assert_eq!(civil_from_days(19_723), (2024, 1, 1)); // 闰年边界
        assert_eq!(civil_from_days(-1), (1969, 12, 31));
    }

    /* 下面两个测的是真的落盘那几行：这份文件是别人机器上唯一的证人，
       它自己坏了就等于没装 */

    #[test]
    fn appends_and_makes_the_directory() {
        let dir = scratch("append").join("logs"); // 故意不先建：自建目录正是要测的那条
        append(&dir, "[t] 一").unwrap();
        append(&dir, "[t] 二").unwrap();
        assert_eq!(std::fs::read_to_string(dir.join(FILE)).unwrap(), "[t] 一\n[t] 二\n");
    }

    #[test]
    fn keeps_only_the_latest_lines() {
        let dir = scratch("truncate");
        let long: String = (0..MAX_LINES + 10).map(|i| format!("第 {i} 行\n")).collect();
        std::fs::write(dir.join(FILE), long).unwrap();
        truncate(&dir);
        let kept = std::fs::read_to_string(dir.join(FILE)).unwrap();
        let lines: Vec<&str> = kept.lines().collect();
        assert_eq!(lines.len(), MAX_LINES);
        assert_eq!(lines[0], format!("第 {} 行", 10));                       // 最老的十行没了
        assert_eq!(lines[MAX_LINES - 1], format!("第 {} 行", MAX_LINES + 9)); // 最新一行留着
    }

    /// 每个用例一个自己的空临时目录（上回留下的先清掉）
    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("xiao-log-test-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }
}
