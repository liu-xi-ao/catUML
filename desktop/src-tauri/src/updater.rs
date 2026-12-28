//! 应用自更新：启动时查一次 → 有新版先摆出来等用户点 → 下载（界面显示进度）→
//! 下完立即装 → 安装器把应用重启回来。
//!
//! 清单里标了 `mandatory` 的重要版本不等用户点：查到就自己下，前端也不给「稍后」。
//!
//! 只查这一回：之后不再轮询，下次启动再查。整条链都在 Rust 里，前端只是这枚状态的视图；
//! 这样 capabilities 一行不用改（自定义命令不过 ACL）。
//!
//! 字节只在内存里：签名在下完那一步已经验过（tauri-plugin-updater 内部的
//! verify_signature），不落盘，也就不留一份能被替换的文件。安装失败时字节还攥在手里，
//! 用户可以重试；下载失败则把这一份放回「可更新」，让用户再点一次。
//!
//! 旧版本曾把安装包落盘并登记 HKCU 的 RunOnce；启动时先清掉那笔账，免得旧包在下一次
//! 登录时装回来。

use std::path::PathBuf;
use std::sync::Mutex;
use std::time::Duration;

use tauri::{AppHandle, Emitter, Manager, Url};
use tauri_plugin_updater::{Update, UpdaterExt};

use crate::shell_log;

/// Gitee 更新清单：国内优先走这条
const MANIFEST_GITEE: &str = "https://gitee.com/lxa-LXA/cat-uml/raw/master/latest.json";
/// GitHub 更新清单：国外优先走这条；一条连不上会自动退回另一条
const MANIFEST_GITHUB: &str = "https://raw.githubusercontent.com/liu-xi-ao/catUML/main/latest.json";

/// 旧版本把待装包落在这里、并登记 RunOnce；现在只用来清掉那些遗留。
/// `PENDING_EXE` 是旧版留下的文件名，不随展示名改——改了反而清不掉。
const PENDING_DIR: &str = "update";
const PENDING_EXE: &str = "catcodeai-uml-update.exe";
const PENDING_META: &str = "pending.json";

/// 旧版本登记过的 RunOnce 值名；启动时删掉，免得旧包在下一次登录时装回来
/// （前面那个 `!` 是当年「跑完再删」的约定）
#[cfg(windows)]
const RUN_ONCE_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\RunOnce";
#[cfg(windows)]
const RUN_ONCE_NAME: &str = "!xiaoAgentUpdate";

/// 拉清单给多久。只是一份几 KB 的 JSON，宽裕点是防校园网抖动
const CHECK_TIMEOUT: Duration = Duration::from_secs(30);

/// 下载进度每涨一个百分点才往外发一次：一个 20MB 的包按 chunk 发会把界面淹掉
const PCT_STEP: u8 = 1;

/// 更新这件事此刻走到哪一步。取值与前端 UpdateSlice.phase 一一对应
#[derive(Default, Clone, Copy, PartialEq, Eq)]
enum Phase {
    /// 还没查过
    #[default]
    Idle,
    Checking,
    /// 查到了新版本，等用户点「立即更新」
    Available,
    /// 用户点了更新，正在下
    Downloading,
    /// 下好了但安装失败，字节还在内存里，点一下重试
    Ready,
    Uptodate,
    Error,
}

impl Phase {
    /// @returns 递给界面的那个字符串
    fn as_str(self) -> &'static str {
        match self {
            Self::Idle => "idle",
            Self::Checking => "checking",
            Self::Available => "available",
            Self::Downloading => "downloading",
            Self::Ready => "ready",
            Self::Uptodate => "uptodate",
            Self::Error => "error",
        }
    }
}

/// 已下载、待安装的那一份
struct Pending {
    notes: Option<String>,
    bytes: Vec<u8>,
    update: Update,
}

/// 更新状态的里子。字段凑在一起就是快照的全部内容
#[derive(Default)]
struct Inner {
    /// 在途标记：一次只跑一条检查，启动那次和用户手动那次不会打架
    busy: bool,
    phase: Phase,
    /// 新版版本号（有新版之后才有）
    version: Option<String>,
    /// 新版的说明：manifest 里那份，也就是发版时从 CHANGELOG 抄进去的
    notes: Option<String>,
    /// 失败原因。自动安装失败会摆到顶栏那枚标记里，后台查清单失败只写日志
    message: Option<String>,
    /// 清单里声明的重要版本：启动就下，界面不给「稍后」
    mandatory: bool,
    pct: u8,
    /// 查到了但还没下的那一份；用户点了更新才取走
    available: Option<Update>,
    pending: Option<Pending>,
}

/// 挂在 app 上的那一份。Tauri 要求 manage 的类型 Send + Sync，Mutex 负责这一条
#[derive(Default)]
pub struct UpdaterState(Mutex<Inner>);

/// 启动时查一次：不等待、不轮询；先把旧版本留下的待装包与 RunOnce 登记清掉
///
/// @param app 用来往界面递消息
/// @returns 无
pub fn spawn_startup_check(app: AppHandle) {
    /* 商店版不查更新：MSIX 装在只读目录里，自更新根本落不了地，还会被审核当成绕过商店 */
    if cfg!(feature = "store") {
        return;
    }

    /* 旧版本可能还躺着「下次登录安装」的包与登记：现在改成交互式更新，这笔账先清掉 */
    clear_pending();

    std::thread::spawn(move || {
        /* 异步的下载要落到一个 executor 上；这条线程只负责等和收尾，
           真正的活在 block_on 里头跑 */
        tauri::async_runtime::block_on(check_at_startup(&app));
    });
}

/// 查一次；普通新版摆出来等用户点，重要版本（清单里标了 mandatory）当场自己下
///
/// @param app 用来发事件、读本地版本
/// @returns 无；失败只往外递状态与日志，不往上抛——没人接着
async fn check_at_startup(app: &AppHandle) {
    if !enter(app, Phase::Checking) {
        return;
    }

    match fetch_update(app).await {
        Ok(None) => settle(app, Phase::Uptodate, None, None),
        /* 重要版本没得稍后：同一条线程接着下，不另起线程 */
        Ok(Some(update)) if is_mandatory(&update) => download_and_install(app, update).await,
        Ok(Some(update)) => settle_available(app, update),
        Err(why) => {
            shell_log::info(&format!("检查更新失败：{why}"));
            settle(app, Phase::Error, None, Some(why));
        }
    }
}

/// 清单里声明的重要版本。发版脚本带 `--mandatory` 时写进 latest.json；
/// 更新器把它原样留在 raw_json 里
///
/// @param update 清单里比对出来的那一份
/// @returns 字段缺省、不是布尔或为 false 都算普通版本
fn is_mandatory(update: &Update) -> bool {
    update.raw_json.get("mandatory").and_then(|flag| flag.as_bool()).unwrap_or(false)
}

/// 查到了新版本：记下那一份，等用户点「立即更新」
///
/// @param app 用来落状态并派发
/// @param update 清单里比对出来的那一份
/// @returns 无
fn settle_available(app: &AppHandle, update: Update) {
    let version = update.version.clone();
    let notes = update.body.clone();
    shell_log::info(&format!("发现新版本 v{version}，等待用户确认更新"));

    let state = app.state::<UpdaterState>();
    let mut inner = state.0.lock().unwrap();
    inner.busy = false;
    inner.phase = Phase::Available;
    inner.version = Some(version);
    inner.notes = notes;
    inner.message = None;
    inner.mandatory = false;
    inner.pct = 0;
    inner.pending = None;
    inner.available = Some(update);
    drop_guard_and_emit(app, inner);
}

/// 拉清单比对
///
/// @param app 用来读配置并构造 updater
/// @returns 有新版就是那一份，没有就是 None
async fn fetch_update(app: &AppHandle) -> Result<Option<Update>, String> {
    let endpoints = manifest_urls()?;
    shell_log::info(&format!(
        "检查更新：{}",
        endpoints.iter().map(|url| url.as_str()).collect::<Vec<_>>().join(" → ")
    ));

    app.updater_builder()
        .endpoints(endpoints)
        .map_err(|e| format!("更新地址不合规：{e}"))?
        .timeout(CHECK_TIMEOUT)
        // 安装器接管前留一行话：那台机器上过后能查到的就只剩日志了
        .on_before_exit(|| shell_log::info("安装器即将接管，本进程退出，由它重启回来"))
        .build()
        .map_err(|e| format!("更新器起不来：{e}"))?
        .check()
        .await
        .map_err(|e| format!("拉更新清单失败：{e}"))
}

/// 下载：用户点了「立即更新」，或重要版本启动时自己进来。下完立即装；
/// 下载失败退回「可更新」，安装失败退回「待重试」
///
/// @param app 用来推进度、落状态
/// @param update 清单里比对出来的那一份
/// @returns 无；失败都落在状态里，前端据此显示原因与重试按钮
async fn download_and_install(app: &AppHandle, update: Update) {
    let version = update.version.clone();
    let notes = update.body.clone();
    let mandatory = is_mandatory(&update);
    shell_log::info(&format!("开始下载 v{version}{}", if mandatory { "（重要版本）" } else { "" }));
    mark(app, Phase::Downloading, Some(version.clone()), notes.clone(), mandatory);

    /* 累计字节留在闭包里，别去状态里反推——百分之一是四舍五入过的，反推只会越走越偏 */
    let mut received: u64 = 0;
    let mut shown: u8 = 0;
    let downloaded = update
        .download(
            |chunk, total| {
                received += chunk as u64;
                let Some(total) = total.filter(|t| *t > 0) else { return };
                let pct = (received.saturating_mul(100) / total).min(100) as u8;
                if pct >= shown + PCT_STEP {
                    shown = pct;
                    report_pct(app, pct);
                }
            },
            || {},
        )
        .await;

    let bytes = match downloaded {
        Ok(bytes) => bytes,
        Err(err) => {
            let why = format!("下载更新包失败：{err}");
            shell_log::info(&why);
            restore_available(app, update, why);
            return;
        }
    };

    report_pct(app, 100);
    shell_log::info(&format!("更新包已就绪（{} 字节），立即安装", bytes.len()));
    /* 安装失败时把这一份放回状态里，前端给一枚「更新没成功」，点开还能重试 */
    match install_of(Pending { notes, bytes, update }) {
        /* 正常情况下 install() 之后进程已经退出；真回来了也别把状态卡在 downloading */
        Ok(()) => settle(app, Phase::Idle, None, None),
        Err((pending, why)) => {
            shell_log::info(&format!("安装更新失败：{why}"));
            restore_pending(app, pending, why);
        }
    }
}

/// 下载没成功：把这一份放回「可更新」，前端可以再点一次
///
/// @param app 用来落状态并派发
/// @param update 刚没下成的那一份
/// @param message 失败原因
/// @returns 无
fn restore_available(app: &AppHandle, update: Update, message: String) {
    let state = app.state::<UpdaterState>();
    let mut inner = state.0.lock().unwrap();
    inner.busy = false;
    inner.phase = Phase::Available;
    inner.version = Some(update.version.clone());
    inner.notes = update.body.clone();
    inner.message = Some(message);
    /* 重要版本下载失败也还是没得稍后：修好网络点「重新下载」 */
    inner.mandatory = is_mandatory(&update);
    inner.pct = 0;
    inner.available = Some(update);
    inner.pending = None;
    drop_guard_and_emit(app, inner);
}

/* ---- 状态存取：读改写与派发都收在这几处，别处不直接碰 Mutex ---- */

/// 立起在途标记
///
/// @param app 用来取状态
/// @param phase 要落到的阶段
/// @returns 这次是否真的开跑了；已有在途、可更新或已下好一份就是 false
fn enter(app: &AppHandle, phase: Phase) -> bool {
    let state = app.state::<UpdaterState>();
    let mut inner = state.0.lock().unwrap();
    /* 已经查到了或下好了就别再查：重查只会白下一遍 */
    if inner.busy || inner.available.is_some() || inner.pending.is_some() {
        return false;
    }
    inner.busy = true;
    inner.phase = phase;
    inner.message = None;
    inner.mandatory = false;
    drop_guard_and_emit(app, inner);
    true
}

/// 中途换个阶段：在途标记**不动**，同一趟检查还得接着往下走
///
/// @param app 用来取状态并派发
/// @param phase 走到哪一步了
/// @param version 新版版本号
/// @param notes 新版的说明
/// @param mandatory 是不是清单里的重要版本
/// @returns 无
fn mark(app: &AppHandle, phase: Phase, version: Option<String>, notes: Option<String>, mandatory: bool) {
    let state = app.state::<UpdaterState>();
    let mut inner = state.0.lock().unwrap();
    inner.phase = phase;
    inner.version = version;
    inner.notes = notes;
    inner.mandatory = mandatory;
    drop_guard_and_emit(app, inner);
}

/// 收尾：落下终态，放掉在途标记
///
/// @param app 用来取状态并派发
/// @param phase 终态
/// @param version 新版版本号（没有新版或失败时给 None）
/// @param message 失败原因（成事时给 None）
/// @returns 无
fn settle(app: &AppHandle, phase: Phase, version: Option<String>, message: Option<String>) {
    let state = app.state::<UpdaterState>();
    let mut inner = state.0.lock().unwrap();
    inner.busy = false;
    inner.phase = phase;
    inner.version = version;
    inner.message = message;
    inner.mandatory = false;
    inner.available = None;
    drop_guard_and_emit(app, inner);
}

/// 取走已就绪的那一份（安装用）。取走之后状态就空了，装不起来也不会留个假标记
///
/// @param app 用来取状态
/// @returns 那一份；没有就是 None
fn take_pending(app: &AppHandle) -> Option<Pending> {
    let state = app.state::<UpdaterState>();
    let mut inner = state.0.lock().unwrap();
    let pending = inner.pending.take();
    if pending.is_some() {
        inner.phase = Phase::Idle;
        inner.version = None;
        inner.notes = None;
        inner.mandatory = false;
        inner.pct = 0;
    }
    pending
}

/// 装下好的那一份。成功的话这个进程到此为止——install() 拉开安装器后自己 exit，
/// 重启由安装器的 /R 完成；失败则把那一份原样交回来
///
/// @param pending 已经下好、验过签的那一份
/// @returns 装不上时返回那一份与原因
fn install_of(pending: Pending) -> Result<(), (Pending, String)> {
    shell_log::info(&format!("开始静默安装 v{}", pending.update.version));
    match pending.update.install(&pending.bytes) {
        Ok(()) => Ok(()),
        Err(err) => Err((pending, format!("安装更新失败：{err}"))),
    }
}

/// 手动重试：把状态里那一份取出来再装一次，失败就放回去让顶栏继续可点
///
/// @param app 用来取状态、重新落状态
/// @returns 只有失败才返回
fn install_pending(app: &AppHandle) -> Result<(), String> {
    let pending = take_pending(app).ok_or("没有已经下载好的更新")?;
    match install_of(pending) {
        Ok(()) => Ok(()),
        Err((pending, why)) => {
            restore_pending(app, pending, why.clone());
            Err(why)
        }
    }
}

/// 安装失败：把那一份放回状态里，错误摆到顶栏——不用重新下一遍
///
/// @param app 用来取状态并派发
/// @param pending 刚才取出来、没装成的那一份
/// @param message 安装器给的错
/// @returns 无
fn restore_pending(app: &AppHandle, pending: Pending, message: String) {
    let state = app.state::<UpdaterState>();
    let mut inner = state.0.lock().unwrap();
    inner.busy = false;
    inner.phase = Phase::Ready;
    inner.version = Some(pending.update.version.clone());
    inner.notes = pending.notes.clone();
    inner.mandatory = is_mandatory(&pending.update);
    inner.pct = 100;
    inner.pending = Some(pending);
    inner.message = Some(message);
    drop_guard_and_emit(app, inner);
}

/* ---- 清理旧版本留下的待装包与 RunOnce ---- */

/// @returns `%LOCALAPPDATA%\catcodeai-uml\update\`；读不到 LOCALAPPDATA 就是 None
fn pending_dir() -> Option<PathBuf> {
    Some(shell_log::app_dir()?.join(PENDING_DIR))
}

/// 撤掉 RunOnce 那一笔。键或值不在都算没事（系统跑完就删，重复清是常态）
#[cfg(windows)]
fn clear_run_once() {
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::ERROR_SUCCESS;
    use windows::Win32::System::Registry::{
        RegCloseKey, RegDeleteValueW, RegOpenKeyExW, HKEY, HKEY_CURRENT_USER, KEY_SET_VALUE,
    };

    let key_path: Vec<u16> = RUN_ONCE_KEY.encode_utf16().chain([0]).collect();
    let value_name: Vec<u16> = RUN_ONCE_NAME.encode_utf16().chain([0]).collect();
    let mut key = HKEY::default();
    let rc = unsafe {
        RegOpenKeyExW(HKEY_CURRENT_USER, PCWSTR(key_path.as_ptr()), None, KEY_SET_VALUE, &mut key)
    };
    if rc != ERROR_SUCCESS {
        return;
    }
    unsafe {
        let _ = RegDeleteValueW(key, PCWSTR(value_name.as_ptr()));
        let _ = RegCloseKey(key);
    }
}

/// 非 Windows：没有登记，自然也不用撤
#[cfg(not(windows))]
fn clear_run_once() {}

/// 清掉待装包、记录与 RunOnce 登记。每一步都尽力而为，清不干净不该把应用拖住
///
/// @returns 无
fn clear_pending() {
    if let Some(dir) = pending_dir() {
        let _ = std::fs::remove_file(dir.join(PENDING_EXE));
        let _ = std::fs::remove_file(dir.join(format!("{PENDING_EXE}.tmp")));
        let _ = std::fs::remove_file(dir.join(PENDING_META));
        let _ = std::fs::remove_dir(&dir);
    }
    clear_run_once();
}

/// 把百分比落到状态上并派发
///
/// @param app 用来取状态
/// @param pct 新的百分比
/// @returns 无
fn report_pct(app: &AppHandle, pct: u8) {
    let state = app.state::<UpdaterState>();
    let mut inner = state.0.lock().unwrap();
    if inner.phase != Phase::Downloading || pct == inner.pct {
        return;
    }
    inner.pct = pct;
    drop_guard_and_emit(app, inner);
}

/// 先落状态、再派发：派发要读同一把锁，攥着 guard 调过去会自己等自己
///
/// @param app 用来取状态并派发
/// @param inner 已经改好的那份状态
/// @returns 无
fn drop_guard_and_emit(app: &AppHandle, inner: std::sync::MutexGuard<'_, Inner>) {
    let payload = status_json(app, &inner);
    drop(inner);
    emit(app, &payload);
}

/// 组装一份给界面的现状。update_status 命令与 xiao:update 事件共用这一份——
/// 两边各写一遍迟早会漂
///
/// @param app 用来读本地版本
/// @param inner 状态里子
/// @returns 要序列化出去的那份 JSON
fn status_json(app: &AppHandle, inner: &Inner) -> serde_json::Value {
    let current = app.package_info().version.to_string();
    serde_json::json!({
        "phase": inner.phase.as_str(),
        "current": current,
        /* 当前这一版的说明：包内 CHANGELOG 里的那一段。装完第一次打开时，
           「已更新到 vX」那枚标记显示的就是它 */
        "currentNotes": notes_for(&current),
        "version": inner.version,
        "notes": inner.notes,
        /* 重要版本：前端据此不给「稍后」，启动即自动下载 */
        "mandatory": inner.mandatory,
        "pct": inner.pct,
        "message": inner.message,
    })
}

/// 往界面递状态。窗口还没建好时这一声没人收，但页面起来后会自己调 update_status
/// 补一次水，那一次不会漏——所以这里只发事件，不留快照
///
/// 必须走 app.emit 而不是 dispatchEvent：前端订阅的是 shell.event.listen，
/// 它注册在 Tauri 的事件插件上，只有原生事件能叫醒它；网页里自己派的 DOM 事件
/// 传不到那儿去
///
/// @param app 壳（派发要经它的 Emitter）
/// @param payload 已经组装好的那份 JSON
/// @returns 无
fn emit(app: &AppHandle, payload: &serde_json::Value) {
    if let Err(e) = app.emit("xiao:update", payload) {
        shell_log::info(&format!("更新状态发不出去：{e}"));
    }
}

/// 清单地址：按系统语言决定先试哪一家，另一家作为兜底；环境变量可覆盖成本地联调地址
///
/// @returns 可直接用的地址列表
///
/// 中文系统先走 Gitee、其余先走 GitHub；插件按顺序试，第一条连不上会接着试第二条。
/// Gitee 的 raw 走 CDN，刚发出去的清单可能被旧的响应挡住一会儿——补个每次都不同的
/// 查询串就绕开了。这几字节的代价换「发完立刻生效」，值。
fn manifest_urls() -> Result<Vec<Url>, String> {
    let bases: Vec<String> = match std::env::var("XIAO_UPDATE_URL") {
        Ok(base) => vec![base],
        Err(_) if prefers_gitee() => vec![MANIFEST_GITEE.to_string(), MANIFEST_GITHUB.to_string()],
        Err(_) => vec![MANIFEST_GITHUB.to_string(), MANIFEST_GITEE.to_string()],
    };
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_millis());
    bases
        .into_iter()
        .map(|base| {
            let sep = if base.contains('?') { '&' } else { '?' };
            Url::parse(&format!("{base}{sep}t={stamp}")).map_err(|e| format!("更新清单地址不对：{e}"))
        })
        .collect()
}

/// @returns 系统界面语言是不是中文
#[cfg(windows)]
fn prefers_gitee() -> bool {
    use windows::Win32::Globalization::GetUserDefaultLocaleName;

    let mut buffer = [0u16; 85];
    let length = unsafe { GetUserDefaultLocaleName(&mut buffer) };
    if length <= 1 {
        return false;
    }
    let locale = String::from_utf16_lossy(&buffer[..(length - 1) as usize]);
    locale.to_ascii_lowercase().starts_with("zh")
}

/// @returns 非 Windows 平台先试 GitHub
#[cfg(not(windows))]
fn prefers_gitee() -> bool {
    false
}

/* ---- 下面三个是给前端的命令 ---- */

/// 取当前状态。前端连上来时补一次水：Rust 可能抢在页面加载之前就 eval 过了
///
/// @param app 用来读状态
/// @returns 现状
#[tauri::command]
pub fn update_status(app: AppHandle) -> serde_json::Value {
    let state = app.state::<UpdaterState>();
    /* guard 先落成一个变量再传：写成尾表达式的临时值会排在 state 之后析构，
       编译器当场就会顶回来（state does not live long enough） */
    let inner = state.0.lock().unwrap();
    status_json(&app, &inner)
}

/// 用户点了「立即更新」：把下载放到后台线程，进度经 xiao:update 递出去
///
/// @param app 用来取状态、起线程
/// @returns 已开跑就 Ok；没有可下载的更新就是 Err
#[tauri::command]
pub fn update_download(app: AppHandle) -> Result<(), String> {
    let update = {
        let state = app.state::<UpdaterState>();
        let mut inner = state.0.lock().unwrap();
        if inner.busy || inner.phase != Phase::Available {
            return Err("没有可下载的更新".into());
        }
        let update = inner.available.take().ok_or("没有可下载的更新")?;
        inner.busy = true;
        inner.phase = Phase::Downloading;
        inner.mandatory = is_mandatory(&update);
        inner.pct = 0;
        inner.message = None;
        drop_guard_and_emit(&app, inner);
        update
    };

    let runner = app.clone();
    std::thread::spawn(move || {
        tauri::async_runtime::block_on(download_and_install(&runner, update));
    });
    Ok(())
}

/// 手动重试：安装没成时，弹窗里那个按钮走这儿。成功横竖不回来
///
/// @param app 用来取那一份
/// @returns 只有失败才返回
#[tauri::command]
pub fn install_update(app: AppHandle) -> Result<(), String> {
    install_pending(&app)
}

/* ---- CHANGELOG ---- */

/// 取 CHANGELOG 里某个版本的正文
///
/// @param version 形如 `0.1.0`
/// @returns 那一段 markdown；没有这一版就是 None（此时「已更新」那枚标记不显示）
pub fn notes_for(version: &str) -> Option<String> {
    section(include_str!("../../../CHANGELOG.md"), version)
}

/// 从 CHANGELOG 正文里切出某一版
///
/// @param changelog 整份 CHANGELOG
/// @param version 要的那一版
/// @returns 标题行之后、下一个二级标题之前的正文
///
/// 认的标题形如 `## [0.1.0] - 2026-10-06`。发版脚本按同一个规矩切，
/// 所以清单里的 notes 与这里的正文是同一段话。
fn section(changelog: &str, version: &str) -> Option<String> {
    let head = format!("## [{version}]");
    let mut body = Vec::new();
    let mut inside = false;

    for line in changelog.lines() {
        if line.starts_with("## ") {
            /* 撞见下一个二级标题就是这一版的尽头 */
            if inside {
                break;
            }
            inside = line.starts_with(&head);
            continue;
        }
        if inside {
            body.push(line);
        }
    }

    let text = body.join("\n").trim().to_string();
    (!text.is_empty()).then_some(text)
}

#[cfg(test)]
mod tests {
    use super::section;

    const SAMPLE: &str = "# 更新日志\n\n## [0.2.0] - 2026-02-01\n\n### 新增\n- 乙\n\n## [0.1.0] - 2026-01-01\n\n- 甲\n";

    /// 切最后那一版（后面没有别的二级标题了）
    #[test]
    fn takes_last_section() {
        assert_eq!(section(SAMPLE, "0.1.0").as_deref(), Some("- 甲"));
    }

    /// 切中间那一版：下一个二级标题处必须收住
    #[test]
    fn stops_at_next_section() {
        assert_eq!(section(SAMPLE, "0.2.0").as_deref(), Some("### 新增\n- 乙"));
    }

    /// 没有这一版就是 None —— 此时界面上不该冒出「已更新」那枚标记
    #[test]
    fn missing_version_is_none() {
        assert_eq!(section(SAMPLE, "9.9.9"), None);
    }

    /// 版本号是整段比对的，`0.1` 不该被 `## [0.1.0]` 勾上
    #[test]
    fn prefix_does_not_match() {
        assert_eq!(section(SAMPLE, "0.1"), None);
    }
}
