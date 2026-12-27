//! MCP 服务器的健康自检与配套设置：
//! - mcp_check：把自己以 `--mcp` 拉起来（内置引擎，随壳自带）、发一条 initialize、
//!   读到 serverInfo 就算通（20 秒上限）。三种失败**分型报**：拉不起来（spawn 错）/
//!   秒退（退出码 + stderr 尾巴）/ 超时（stdout 一无所获）。stderr 从不丢：它是这台机器上
//!   唯一的证人
//! - open_dir：把某个图文件夹在资源管理器里亮出来。白名单：路径得真实存在、是目录、
//!   且里头放着一张 `.xiao`（手动画的图落在用户选的目录）或它落在某个 `UML` 目录里
//!   （MCP 画图的记号）——别的目录一概不开

use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use tauri::AppHandle;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

/// Windows 子进程标志：不弹黑框
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// initialize 握手等多久：WebView2 冷启 + worker 页加载，20 秒足够；超时按不通报
const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(20);

/// stderr 尾巴留多长：够看清一句崩溃原因就行，别把回执撑爆
const STDERR_TAIL: usize = 600;

/// 自检结果：通与不通、一句话详情（进界面）、内置引擎用的哪个 exe（接入命令要抄它）
#[derive(serde::Serialize)]
pub struct McpCheckOutcome {
    pub ok: bool,
    pub detail: String,
    pub exe: String,
}

/** 一次握手的结局：读到回执 / 进程先走了（带退出码与 stderr 尾巴）/ 到点没动静 */
enum Reply {
    ServerInfo,
    Died { code: Option<i32>, stderr: String },
    Timeout { stderr: String },
}

/**
 * 健康自检：spawn 自身 --mcp → 发 initialize → 等回执，结局分型进 detail
 * @param _app 壳（保留形参：调用方语义与将来定位资源都还用得上）
 * @returns 通与不通，及内置引擎 exe 的位置
 */
pub fn check(_app: &AppHandle) -> McpCheckOutcome {
    let exe = match std::env::current_exe() {
        Ok(path) => path,
        Err(e) => {
            let detail = format!("定位不到自己的 exe：{e}");
            crate::shell_log::info(&format!("MCP 自检：{detail}"));
            return McpCheckOutcome { ok: false, detail, exe: String::new() };
        }
    };
    let shown_exe = exe.display().to_string();

    let mut child = match spawn_handshake(&exe) {
        Ok(c) => c,
        Err(e) => {
            let detail = format!("内置引擎拉不起来：{e}");
            crate::shell_log::info(&format!("MCP 自检：{detail}"));
            return McpCheckOutcome { ok: false, detail, exe: shown_exe };
        }
    };

    let reply = wait_reply(&mut child);
    let _ = child.kill();
    let _ = child.wait();
    let outcome = match reply {
        Reply::ServerInfo => McpCheckOutcome {
            ok: true,
            detail: "initialize 握手通过".to_string(),
            exe: shown_exe.clone(),
        },
        Reply::Died { code, stderr } => {
            let detail = format!("内置引擎起来就退了（退出码 {}）：{}", code.unwrap_or(-1), stderr);
            McpCheckOutcome { ok: false, detail, exe: shown_exe.clone() }
        }
        Reply::Timeout { stderr } => {
            let detail = if stderr.is_empty() {
                "20 秒无回执（stdout/stderr 一无所获——杀软拦了？）".to_string()
            } else {
                format!("20 秒无回执。stderr：{stderr}")
            };
            McpCheckOutcome { ok: false, detail, exe: shown_exe.clone() }
        }
    };
    crate::shell_log::info(&format!("MCP 自检：{}（exe={}）", if outcome.ok { "通过" } else { outcome.detail.as_str() }, shown_exe));
    outcome
}

/// 拉起内置 MCP 引擎并发出 initialize 请求（stdio 上的换行分隔 JSON-RPC）
///
/// @param exe 壳自己的 exe（--mcp 那条路就是服务器）
/// @returns 挂着管道的子进程；spawn 或写管道失败都算拉不起来
fn spawn_handshake(exe: &Path) -> Result<Child, String> {
    let mut cmd = Command::new(exe);
    cmd.arg("--mcp").stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    let mut child = cmd.spawn().map_err(|e| e.to_string())?;
    let init = r#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"xiao-desktop","version":"0.2.0"}}}"#;
    let stdin = child.stdin.as_mut().ok_or("拿不到子进程的 stdin")?;
    stdin.write_all(format!("{init}\n").as_bytes()).map_err(|e| e.to_string())?;
    stdin.flush().map_err(|e| e.to_string())?;
    Ok(child)
}

/**
 * 等回执：stdout 逐行找 serverInfo；同时攒 stderr 尾巴、盯进程死活。
 * 读线程与 try_wait 轮询并行——秒退与真超时在这里分家
 *
 * @param child 握手中的子进程
 * @returns 见 Reply
 */
fn wait_reply(child: &mut Child) -> Reply {
    let stdout = child.stdout.take();
    let stderr_tail = Arc::new(Mutex::new(String::new()));
    let (tx, rx) = std::sync::mpsc::channel::<String>();
    if let Some(out) = stdout {
        std::thread::spawn(move || {
            for line in BufReader::new(out).lines() {
                match line {
                    Ok(text) => {
                        if tx.send(text).is_err() {
                            break; // 主线程已离场，别再啃了
                        }
                    }
                    Err(_) => break,
                }
            }
            drop(tx);
        });
    }
    if let Some(err) = child.stderr.take() {
        let tail = stderr_tail.clone();
        std::thread::spawn(move || {
            let mut sink = String::new();
            for line in BufReader::new(err).lines() {
                match line {
                    Ok(text) => {
                        sink.push_str(&text);
                        sink.push('\n');
                        if sink.len() > STDERR_TAIL * 4 {
                            sink = sink.split_off(sink.len() - STDERR_TAIL * 2);
                        }
                    }
                    Err(_) => break,
                }
            }
            *tail.lock().unwrap() = sink[sink.len().saturating_sub(STDERR_TAIL)..].to_string();
        });
    }

    let deadline = Instant::now() + HANDSHAKE_TIMEOUT;
    loop {
        let Some(rest) = deadline.checked_duration_since(Instant::now()) else {
            return Reply::Timeout { stderr: take_tail(&stderr_tail) };
        };
        /* 每一小段醒一次：既等 stdout，也顺便看进程死没死（try_wait 不阻塞） */
        match rx.recv_timeout(rest.min(Duration::from_millis(100))) {
            Ok(line) if line.contains("serverInfo") => return Reply::ServerInfo,
            Ok(_) => continue,
            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {
                if let Ok(Some(code)) = child.try_wait() {
                    /* stdout 已关或没话：等 stderr 那条线程把尾巴写完再走 */
                    std::thread::sleep(Duration::from_millis(150));
                    return Reply::Died { code: code.code(), stderr: take_tail(&stderr_tail) };
                }
            }
            Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => {
                /* stdout 关了：进程在收尾，等它咽气拿退出码 */
                if let Ok(status) = child.wait() {
                    std::thread::sleep(Duration::from_millis(150));
                    return Reply::Died { code: status.code(), stderr: take_tail(&stderr_tail) };
                }
            }
        }
    }
}

/** @param tail 攒尾巴的那份 @returns 取走（原位清空） */
fn take_tail(tail: &Mutex<String>) -> String {
    std::mem::take(&mut *tail.lock().unwrap())
}

/// `%USERPROFILE%\.catcodeai-uml\settings.json`：桌面端自己的杂项设置（选定的编辑器等）。
/// 与心跳同一个共享目录——包外的 MCP 进程要读它，放进 %LOCALAPPDATA% 会被 MSIX 关进包内
pub(crate) fn settings_path() -> Option<PathBuf> {
    crate::shell_log::shared_dir().map(|d| d.join("settings.json"))
}

/// 设置面板主动发起的自检（async：最坏要等 20 秒，不能按住主线程）
#[tauri::command(async)]
pub fn mcp_check(app: AppHandle) -> McpCheckOutcome {
    check(&app)
}

/// 在资源管理器里亮出某个图文件夹：白名单见模块注释
#[tauri::command]
pub fn open_dir(path: String) -> Result<(), String> {
    let dir = Path::new(&path);
    if !dir.is_dir() {
        return Err("目录不存在".into());
    }
    let has_uml = dir.ancestors().any(|a| a.file_name().is_some_and(|n| n.eq_ignore_ascii_case("uml")));
    /* 手动画的图不建 UML/：这种目录凭「里头放着 .xiao」认，不必看名字 */
    let has_diagram = std::fs::read_dir(dir)
        .map(|entries| entries.flatten().any(|e| e.path().extension().is_some_and(|x| x.eq_ignore_ascii_case("xiao"))))
        .unwrap_or(false);
    if !has_uml && !has_diagram {
        return Err("只允许打开放图的目录".into());
    }
    Command::new("explorer").arg(dir).spawn().map_err(|e| format!("打开目录失败：{e}"))?;
    Ok(())
}
