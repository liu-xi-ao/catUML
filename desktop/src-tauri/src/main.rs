// release 构建不要那个黑框。debug 下留着：要看 stderr 的东西全靠这个窗口
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::{Emitter, Manager};

mod brand;
mod heartbeat;
mod jump;
mod mcp;
mod mcp_server;
mod shell_log;
mod updater;

fn main() {
    /* --mcp 分流排在一切之前：Claude Code 拿它当 MCP 服务器（stdio 上说 JSON-RPC），
       不建可见窗口、不注册单实例、不碰心跳与更新。这条路径上 stdout 是协议专线 */
    if std::env::args().any(|a| a == "--mcp") {
        mcp_server::run();
        return;
    }

    /* 开日志排在 Builder 前面：连「壳根本没起来」都要留下痕迹。
       release 是 GUI 进程，没有控制台——这份文件是那台机器上唯一的证人 */
    shell_log::init();

    /* 双击 .xiao 拉起时带上来的文件路径（资源管理器把文件路径当最后一个参数递进来；
       --mcp 那类开关不在其列）。存进状态里等前端来取——setup 时页面还没 listen，
       直接 emit 会丢（前端就绪后用 opened_xiao 命令拉走） */
    let opened = std::env::args()
        .filter(|a| a.to_lowercase().ends_with(".xiao"))
        .collect::<Vec<_>>();
    let launched_for_file = !opened.is_empty();

    let running = tauri::Builder::default()
        // 单实例：MCP 探活可能在几秒内连拉两回（多个会话各拉一次），第二份不另开窗，
        // 把已开的那份顶到前台；带着 .xiao 参数来的（应用已开着又双击了一份图），
        // 顺手把那份路径也转发进去。官方要求它排在所有插件最前面
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            reveal_main(app);
            for arg in argv {
                if arg.to_lowercase().ends_with(".xiao") {
                    let _ = app.emit("xiao:open-file", arg);
                }
            }
        }))
        // 目录选择器（＋新图选目录时用）：原生弹窗
        .plugin(tauri_plugin_dialog::init())
        // 图库读写：侧栏扫 uml-index、亮图读 PNG/SVG、手改与＋新图写回，都走它（capabilities 里圈了范围）
        .plugin(tauri_plugin_fs::init())
        // 自更新。必须注册：UpdaterExt 是去 managed state 里取插件配置的，
        // 少了这一步 updater_builder() 会直接 panic。注册不等于向网页开口子——
        // 没有任何 capability 授予 updater:*，更新这条路只由下面几个自定义命令走
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(updater::UpdaterState::default())
        // 双击 .xiao 的首开路径存这里（单实例那路直接 emit，不进这个账）
        .manage(std::sync::Mutex::new(opened))
        // 自定义命令都不走 ACL（fs 那份范围在 capabilities 里）
        .invoke_handler(tauri::generate_handler![
            open_log_dir,
            open_external,
            webview_log,
            opened_xiao,
            save_file,
            mcp::mcp_check,
            mcp::open_dir,
            jump::jump_evidence,
            jump::editor_status,
            jump::pick_editor,
            updater::update_status,
            updater::update_download,
            updater::install_update
        ])
        .setup(move |app| {
            // 窗口现建（tauri.conf 的 windows 清空了：--mcp 那条路不能让 config 自动开出可见窗口）
            let win = tauri::WebviewWindowBuilder::new(
                app,
                "main",
                tauri::WebviewUrl::App("index.html".into()),
            )
            .title(brand::APP_NAME)
            .inner_size(1180.0, 800.0)
            .min_inner_size(940.0, 620.0)
            .center()
            .decorations(false)
            .disable_drag_drop_handler()
            .build()?;
            /* 双击 .xiao 首开：窗口刚建好就把前台抢过来——由资源管理器拉起的进程，
               前台权不一定落在它头上，不主动抢就会停在别的窗口背后，像没反应一样 */
            if launched_for_file {
                reveal_main(app.handle());
            }
            // 检查器：debug 下自己掀开。顶栏是自绘的、没有系统菜单可按，
            // 插件注入的 Ctrl+Shift+I 又要过 ACL，不留这个口子就没处看控制台
            #[cfg(debug_assertions)]
            win.open_devtools();
            // release 下窗口建好即本分，不另绑定用途
            #[cfg(not(debug_assertions))]
            drop(win);

            // 心跳：MCP 服务器（Claude Code 拉起的那个进程）靠它探活、按需把界面唤起来
            heartbeat::spawn();
            // 改名前的旧跳转扩展装不上新版、也摘不掉：起手悄悄换成自带那版（会起 CLI，别占着启动）
            let handle = app.handle().clone();
            std::thread::spawn(move || jump::migrate_legacy(&handle));
            // 更新只在启动时查这一回：有新版就下，下完立即装并重启
            updater::spawn_startup_check(app.handle().clone());
            Ok(())
        })
        .run(tauri::generate_context!());

    if let Err(err) = running {
        shell_log::info(&format!("壳起不来：{err}"));
        panic!("桌面端起不来：{err}");
    }
}

/// 把主窗顶到最前：先还原（缩到任务栏时 show 只显示不还原）、再显示、再抢前台。
/// 双击 .xiao 的两条来路都走它——首次拉起与「应用已开着」的转交
fn reveal_main(app: &tauri::AppHandle) {
    let Some(win) = app.get_webview_window("main") else { return };
    let _ = win.unminimize();
    let _ = win.show();
    #[cfg(windows)]
    if let Ok(hwnd) = win.hwnd() {
        force_foreground(hwnd);
        return;
    }
    let _ = win.set_focus();
}

/// 抢前台：SetForegroundWindow 只对「自己就是前台」的进程放行，被资源管理器叫醒的
/// 这一路大多在后台，第一下常被系统静默拒掉。第二下走 SwitchToThisWindow——系统给
/// 「用户刚点过的那一份」留的后门，不必有前台权。还不行就把自己挂到当前前台那根输入
/// 队列上再试（挂上期间两边共用一个前台权，用完立刻摘）。每一步都尽力而为：抢不到
/// 前台，窗口也已经显示出来了
#[cfg(windows)]
fn force_foreground(hwnd: windows::Win32::Foundation::HWND) {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::System::Threading::AttachThreadInput;
    use windows::Win32::UI::WindowsAndMessaging::*;
    unsafe {
        if IsIconic(hwnd).as_bool() {
            let _ = ShowWindow(hwnd, SW_RESTORE);
        } else {
            let _ = ShowWindow(hwnd, SW_SHOW);
        }
        if SetForegroundWindow(hwnd).as_bool() { return; }
        SwitchToThisWindow(hwnd, true);
        if GetForegroundWindow() == hwnd { return; }

        let front: HWND = GetForegroundWindow();
        if front.is_invalid() { return; }
        let front_thread = GetWindowThreadProcessId(front, None);
        let mine = GetWindowThreadProcessId(hwnd, None);
        if mine == front_thread || !AttachThreadInput(mine, front_thread, true).as_bool() {
            let _ = BringWindowToTop(hwnd);
            return;
        }
        if !SetForegroundWindow(hwnd).as_bool() {
            let _ = BringWindowToTop(hwnd);
        }
        let _ = AttachThreadInput(mine, front_thread, false);
    }
}

/// 在资源管理器里把日志目录亮出来：装到别人机器上出问题时，得让人一键把文件找出来发回来。
///
/// 不带参数——路径由壳自己算，前端递什么都到不了命令行；这也不是给 WebView 开了 shell
/// 能力（capabilities 不动），只是把一个固定目录亮出来
#[tauri::command]
fn open_log_dir() -> Result<String, String> {
    let dir = shell_log::dir().ok_or("定位不到日志目录（读不到 LOCALAPPDATA）")?;
    std::fs::create_dir_all(&dir).map_err(|e| format!("建日志目录失败：{e}"))?;
    std::process::Command::new("explorer")
        .arg(&dir)
        .spawn()
        .map_err(|e| format!("打开日志目录失败：{e}"))?;
    Ok(dir.display().to_string())
}

/// WebView 侧的日志出口：图库扫描那类不便弹给用户看的错，从这儿落进 shell.log——
/// 装好的版本没有控制台，这份文件是 webview 里发生什么唯一的证人
#[tauri::command]
fn webview_log(message: String) {
    shell_log::info(&format!("[webview] {message}"));
}

/// 外部链接的出口：交给系统默认浏览器打开。WebView 里直接导航过去就回不来了——
/// 应用界面被一幅网页顶掉，用户没处点返回。只放行 http/https：别的协议一概不开
#[tauri::command]
fn open_external(url: String) -> Result<(), String> {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err(format!("只开 http/https 链接：{url}"));
    }
    launch_browser(&url).map_err(|e| format!("打不开浏览器：{e}"))
}

/**
 * 起一个外部进程，把 URL 交给默认浏览器。Windows 走 rundll32 的 FileProtocolHandler：
 * 不经 cmd，URL 里的 & 之类不会被当成命令分隔符；CREATE_NO_WINDOW 不许闪黑框
 * @param url 已校验过的 http/https 链接
 * @returns 进程起没起来
 */
#[cfg(windows)]
fn launch_browser(url: &str) -> std::io::Result<()> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    std::process::Command::new("rundll32.exe")
        .args(["url.dll,FileProtocolHandler", url])
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map(|_| ())
}

#[cfg(target_os = "macos")]
fn launch_browser(url: &str) -> std::io::Result<()> {
    std::process::Command::new("open").arg(url).spawn().map(|_| ())
}

#[cfg(all(not(windows), not(target_os = "macos")))]
fn launch_browser(url: &str) -> std::io::Result<()> {
    std::process::Command::new("xdg-open").arg(url).spawn().map(|_| ())
}

/// 双击 .xiao 的首开路径：前端 listener 挂好后调用，取走（取完清账——只开一次）
#[tauri::command]
fn opened_xiao(state: tauri::State<std::sync::Mutex<Vec<String>>>) -> Option<String> {
    state.lock().ok()?.pop()
}

/// 导出 PNG 的落盘口：用户在保存对话框里选了哪儿就写到哪儿——fs 插件的写范围
/// 圈在 UML/ 里，导出是用户自己的事，不该被那份范围拦住（自定义命令不过 ACL）
#[tauri::command]
fn save_file(path: String, bytes: Vec<u8>) -> Result<(), String> {
    std::fs::write(&path, bytes).map_err(|e| format!("写不了 {path}：{e}"))
}
