//! `--mcp` 模式的壳：Claude Code 直接拉起本进程当 MCP 服务器（stdio 上说 JSON-RPC），
//! 协议层手写在这份文件里（~300 行，serde_json 就够，不引 rmcp——七个方法的自动机
//! 不值得为它拖一整套异步框架）。工具逻辑与渲染在隐藏窗口 `mcp-worker` 里的那张
//! 页面上跑（mcp-worker.html），派发经 `run_on_main_thread + eval`（WebView2 的 COM
//! 约束：eval 只能在主线程），回执经 `mcp_reply` 命令按 ticket 对回。
//!
//! 三条铁律：
//! 1. **stdout 是协议专线**——只有协议线程写它；这条路径上不调 `shell_log::init`
//!    （那会截断正开着的桌面端的账本），日志一律 `shell_log::info` 追加；
//! 2. **不注册 single-instance**——多个 Claude Code 会话各起一份进程是刚需；
//! 3. **不跑心跳与更新**——那是可见桌面端的事，这里顶替不了它。

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde_json::{json, Value};
use tauri::{AppHandle, WebviewWindow, WebviewWindowBuilder};

use crate::shell_log;

/// 一次工具调用等 worker 回执的上限（与 node 版单图 30 秒同口径）
const CALL_TIMEOUT: Duration = Duration::from_secs(30);

/// tools/list 等 worker 就绪的上限：冷启（WebView2 首拉）也要留足
const READY_TIMEOUT: Duration = Duration::from_secs(20);

/// 桌面端心跳判活的窗口：它每 3 秒一跳，15 秒没动静按死了
const DESKTOP_STALE: u64 = 15;

/// 拉起桌面端的冷却：多会话同时画图不该连开好几份界面
const LAUNCH_COOLDOWN: Duration = Duration::from_secs(20);

/// 一次工具调用的回执三件（worker 的 mcp_reply 折成的形状）
struct Reply {
    is_error: bool,
    text: String,
}

/// 协议层的共享账：票号、在途调用的回执通道表、worker 就绪缓存、拉起冷却
struct Hub {
    ticket: AtomicU64,
    table: Mutex<HashMap<u64, mpsc::Sender<Reply>>>,
    ready: Mutex<Option<Value>>,
    ready_cv: Condvar,
    started: Instant,
    launch_cooldown: Mutex<Option<Instant>>,
}

impl Hub {
    fn new() -> Hub {
        Hub {
            ticket: AtomicU64::new(1),
            table: Mutex::new(HashMap::new()),
            ready: Mutex::new(None),
            ready_cv: Condvar::new(),
            started: Instant::now(),
            launch_cooldown: Mutex::new(None),
        }
    }
}

/// manage 进 app 的那一层壳（命令里用 tauri::State 取）
struct HubState(Arc<Hub>);

/**
 * `--mcp` 模式的入口：装 fs 插件（worker 落盘要过它）与三个自定义命令，建隐藏窗口，
 * 起 stdio 循环。事件循环收摊后兜底退出——WebView2 偶有拖尾线程，别让进程赖着
 * @returns 无（不回来）
 */
pub fn run() {
    shell_log::info(&format!("===== MCP worker 启动 pid={} =====", std::process::id()));
    let cwd = std::env::current_dir().unwrap_or_default().display().to_string();
    let hub = Arc::new(Hub::new());
    let page_hub = hub.clone();
    let running = tauri::Builder::default()
        .plugin(tauri_plugin_fs::init())
        .invoke_handler(tauri::generate_handler![
            mcp_worker_ready,
            mcp_reply,
            mcp_ensure_desktop
        ])
        .manage(HubState(hub.clone()))
        .setup(move |app| {
            let win = WebviewWindowBuilder::new(app, "mcp-worker", tauri::WebviewUrl::App("mcp-worker.html".into()))
                .visible(false)
                .skip_taskbar(true)
                .inner_size(480.0, 360.0)
                .on_page_load(move |webview, payload| {
                    shell_log::info(&format!(
                        "worker 页事件 {:?}（url={}）",
                        payload.event(),
                        webview.url().map(|u| u.to_string()).unwrap_or_default()
                    ));
                    /* 页面重新开始加载：派发函数随之消失，就绪标记要撤回（等新页面再报一次） */
                    if payload.event() == tauri::webview::PageLoadEvent::Started {
                        *page_hub.ready.lock().unwrap() = None;
                    }
                })
                .build()?;
            spawn_stdio(app.handle().clone(), win, cwd, hub);
            Ok(())
        })
        .run(tauri::generate_context!());
    if let Err(err) = running {
        shell_log::info(&format!("MCP 壳起不来：{err}"));
    }
    std::process::exit(0);
}

/**
 * 起 stdio 的两条线程：排空线程逐行喂，协议线程逐行办。排空线程一断（stdin EOF，
 * 客户端退场）通道关闭，协议线程随之收摊
 * @param app 壳的把手（派发要借主线程） @param win 隐藏的 worker 窗口
 * @param cwd 会话工作目录 @param hub 共享账（与 mcp_worker_ready 命令同一份）
 */
fn spawn_stdio(app: AppHandle, win: WebviewWindow, cwd: String, hub: Arc<Hub>) {
    let (line_tx, line_rx) = mpsc::channel::<String>();
    std::thread::spawn(move || {
        for line in BufReader::new(std::io::stdin()).lines() {
            match line {
                Ok(text) => { if line_tx.send(text).is_err() { break; } }
                Err(_) => break,
            }
        }
        /* 走到这即 EOF：drop 掉 tx，协议线程那头自然 Disconnected */
    });
    std::thread::spawn(move || protocol_loop(app, win, cwd, hub, line_rx));
}

/**
 * 协议主循环：一行一个 JSON-RPC。initialize 立即回（不等 worker——客户端的超时比
 * worker 冷启紧）；tools/list 等 worker 就绪；tools/call 派发后堵在回执通道上等，
 * 全程串行（stdout 单写者由此结构性保证，不必再加锁）
 * @param app 壳的把手 @param win worker 窗口 @param cwd 会话工作目录
 * @param hub 共享账 @param rx 喂进来的协议行
 */
fn protocol_loop(app: AppHandle, win: WebviewWindow, cwd: String, hub: Arc<Hub>, rx: mpsc::Receiver<String>) {
    let version = app.package_info().version.to_string();
    loop {
        let line = match rx.recv() {
            Ok(text) => text,
            Err(_) => {
                /* stdin EOF：客户端退场，整壳收摊 */
                app.exit(0);
                return;
            }
        };
        let trimmed = line.trim();
        if trimmed.is_empty() { continue; }
        let msg: Value = match serde_json::from_str(trimmed) {
            Ok(value) => value,
            Err(_) => continue,   /* 不是 JSON 的行：装没看见，别断线 */
        };
        let id = msg.get("id").cloned();
        let method = msg.get("method").and_then(Value::as_str).unwrap_or_default().to_string();
        match method.as_str() {
            "initialize" => send_ok(id, json!({
                /* 协议版本回显客户端报的，缺省给老的一档（mcp.rs 自检同一口径） */
                "protocolVersion": msg.pointer("/params/protocolVersion").and_then(Value::as_str).unwrap_or("2024-11-05"),
                "capabilities": { "tools": {} },
                "serverInfo": { "name": crate::brand::APP_NAME, "version": version },
            })),
            "ping" => send_ok(id, json!({})),
            "tools/list" => match wait_ready(&hub) {
                Some(tools) => send_ok(id, json!({ "tools": tools })),
                None => send_err(id, -32000, "worker page not ready in time"),
            },
            "tools/call" => handle_call(&app, &win, &cwd, &hub, id, &msg),            other => {
                /* 没听过的带 id 方法守规矩地打回；通知（无 id）一律静默 */
                if id.is_some() {
                    send_err(id, -32601, &format!("method not found: {other}"));
                }
            }
        }
    }
}

/**
 * 一次工具调用：先等 worker 页把派发函数装上，再发 ticket、eval 派发、堵等回执
 * （超时折 is_error）。页面没就绪就 eval，`&&` 守卫会把它整个吞掉——对客户端就是
 * 干等 30 秒，所以这一等不能省
 * @param app 壳的把手 @param win worker 窗口 @param cwd 会话工作目录
 * @param hub 共享账 @param id 请求 id @param msg 原始请求
 */
fn handle_call(app: &AppHandle, win: &WebviewWindow, cwd: &str, hub: &Arc<Hub>, id: Option<Value>, msg: &Value) {
    let Some(id) = id else { return };
    let name = msg.pointer("/params/name").and_then(Value::as_str).unwrap_or_default().to_string();
    /* 第一步：等就绪（mcp_worker_ready 是在派发函数装好之后才上行的） */
    if wait_ready(hub).is_none() {
        shell_log::info(&format!("工具 {name} 打回：worker 页 {}s 内没就绪", READY_TIMEOUT.as_secs()));
        return send_ok(Some(id), tool_error(&format!("Tool {name} failed: MCP worker page not ready after {} seconds.", READY_TIMEOUT.as_secs())));
    }
    let ticket = hub.ticket.fetch_add(1, Ordering::Relaxed);
    let (tx, verdict) = mpsc::channel::<Reply>();
    hub.table.lock().unwrap().insert(ticket, tx);
    let envelope = json!({
        "ticket": ticket,
        "name": name,
        "args": msg.pointer("/params/arguments").cloned().unwrap_or_else(|| json!({})),
        "cwd": cwd,
    });
    /* 第二步：eval 只能在主线程（WebView2 的 COM 约束） */
    let script = format!(
        "window.__xiaoMcpDispatch&&window.__xiaoMcpDispatch({})",
        serde_json::to_string(&envelope).unwrap_or_default()
    );
    let eval_target = win.clone();
    let _ = app.clone().run_on_main_thread(move || {
        if let Err(err) = eval_target.eval(&script) {
            shell_log::info(&format!("派发脚本 eval 失败：{err}"));
        }
    });
    /* 第三步：等回执 */
    let outcome = verdict.recv_timeout(CALL_TIMEOUT);
    hub.table.lock().unwrap().remove(&ticket);
    match outcome {
        Ok(reply) => send_ok(Some(id), json!({
            "content": [{ "type": "text", "text": reply.text }],
            "isError": reply.is_error,
        })),
        Err(_) => send_ok(Some(id), tool_error(&format!("Tool {name} timed out after {} seconds.", CALL_TIMEOUT.as_secs()))),
    }
}

/// 折一条 is_error 的工具回执（超时、未就绪这类协议层的失败都走这里）
fn tool_error(text: &str) -> Value {
    json!({ "content": [{ "type": "text", "text": text }], "isError": true })
}

/// 等 worker 就绪并取走工具元数据；超时给 None（tools/list 回错）
fn wait_ready(hub: &Arc<Hub>) -> Option<Value> {
    let mut guard = hub.ready.lock().unwrap();
    let deadline = Instant::now() + READY_TIMEOUT;
    while guard.is_none() {
        let now = Instant::now();
        if now >= deadline {
            break;
        }
        let (next, _) = hub.ready_cv.wait_timeout(guard, deadline - now).unwrap();
        guard = next;
    }
    guard.clone()
}

/// 回一条成功响应（result 字段）并立刻冲刷 stdout
fn send_ok(id: Option<Value>, result: Value) {
    let Some(id) = id else { return };
    send_line(json!({ "jsonrpc": "2.0", "id": id, "result": result }));
}

/// 回一条错误响应（error 字段）
fn send_err(id: Option<Value>, code: i64, message: &str) {
    let Some(id) = id else { return };
    send_line(json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } }));
}

/// stdout 的唯一写点：一行一条 JSON，写完就冲（协议线程独占，无需加锁）
fn send_line(value: Value) {
    let mut out = std::io::stdout().lock();
    let _ = writeln!(out, "{value}");
    let _ = out.flush();
}

/// worker 页的报到：存下工具元数据、唤醒 tools/list 的等待
#[tauri::command]
fn mcp_worker_ready(state: tauri::State<HubState>, tools: Value) {
    shell_log::info(&format!("worker 就绪（距启动 {}ms，{} 个工具）", state.0.started.elapsed().as_millis(), tools.as_array().map(Vec::len).unwrap_or(0)));
    *state.0.ready.lock().unwrap() = Some(tools);
    state.0.ready_cv.notify_all();
}

/// worker 的回执：按 ticket 找到在途通道塞回去；表里没有（超时已摘）就丢一行日志
#[tauri::command]
fn mcp_reply(state: tauri::State<HubState>, ticket: u64, ok: bool, text: String, is_error: bool) {
    let sender = state.0.table.lock().unwrap().remove(&ticket);
    match sender {
        Some(tx) => {
            let _ = tx.send(Reply { is_error: is_error || !ok, text });
        }
        None => shell_log::info(&format!("迟到的回执 ticket={ticket}（调用已超时收摊）")),
    }
}

/// 画图前后唤起桌面端：心跳活着就不动；死了经 explorer 代拉（逃出 Claude Code 的进程树连坐），带冷却
#[tauri::command(async)]
fn mcp_ensure_desktop(state: tauri::State<HubState>) {
    if desktop_alive() {
        return;
    }
    let mut cooldown = state.0.launch_cooldown.lock().unwrap();
    if let Some(last) = *cooldown {
        if last.elapsed() < LAUNCH_COOLDOWN {
            return;
        }
    }
    let Some(exe) = pick_desktop_exe() else {
        shell_log::info("想拉起桌面端但定位不到 exe（心跳文件不在、环境变量没设、默认安装位也没有）");
        return;
    };
    let _ = std::process::Command::new("explorer").arg(&exe).spawn();
    *cooldown = Some(Instant::now());
}

/// 桌面端是否活着：读 desktop.json 的 ts，距今 DESKTOP_STALE 秒内算活
fn desktop_alive() -> bool {
    let Some(body) = read_desktop_json() else { return false };
    let ts = body.get("ts").and_then(Value::as_u64).unwrap_or(0);
    let now = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    now.saturating_sub(ts) < DESKTOP_STALE
}

/// 桌面端 exe 的三层来路：心跳文件里记的 → XIAO_DESKTOP_EXE 环境变量 → 自己（同一份安装）
fn pick_desktop_exe() -> Option<String> {
    let from_heartbeat = read_desktop_json()
        .and_then(|body| body.get("exe").and_then(Value::as_str).map(str::to_string))
        .filter(|exe| std::path::Path::new(exe).is_file());
    if from_heartbeat.is_some() {
        return from_heartbeat;
    }
    let from_env = std::env::var("XIAO_DESKTOP_EXE").ok()
        .filter(|exe| std::path::Path::new(exe).is_file());
    if from_env.is_some() {
        return from_env;
    }
    /* --mcp 进程就是桌面端那枚 exe（不带 --mcp 启动即界面），默认安装位的猜测可以全免 */
    std::env::current_exe().ok().map(|exe| exe.display().to_string())
}

/// 读 desktop.json（桌面端心跳 tmp+rename 原子写的，整读不会见到半份）；不在或坏了给 None。
/// 与心跳用同一个共享目录——商店版的 AppData 被 MSIX 关进包内，读 app_dir 会永远空
fn read_desktop_json() -> Option<Value> {
    let path = crate::shell_log::shared_dir()?.join("desktop.json");
    let body = std::fs::read_to_string(path).ok()?;
    serde_json::from_str(&body).ok()
}
