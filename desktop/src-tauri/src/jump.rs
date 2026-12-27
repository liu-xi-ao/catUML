//! 点图跳代码的桌面侧：把「打开某文件并选中某段」这件事交出去。
//!
//! 两条路，一条不成走另一条：
//!
//!   1. **扩展通道**（首选）：往 `%LOCALAPPDATA%\catcodeai-uml\jump.json` 写一条请求（nonce
//!      自增，先写 .tmp 再 rename 防读到半截），装了 uml-jump 扩展的编辑器轮询到就会打开
//!      文件并**选中**行区间——这是 `code -g` 给不了的（它只能定位到起始行）。
//!      扩展回一条 `jump-ack.json`，同号即认账
//!   2. **CLI 兜底**：扩展没装（或编辑器没开）时退回 `code -r -g <路径>:<行>`。只定位不选中，
//!      但绝不会什么也不发生
//!
//! 有没有扩展在线，看 `editors\` 下的在场文件（扩展每 5 秒盖一次时间戳，超过 15 秒算掉线）。
//! MCP 那边的心跳用同一套约定。
//!
//! 为什么不用 `vscode://` 协议：本机的 VS Code 是自编译 fork，协议链路整条是断的
//! （Code.exe 被当 Node 跑、--open-url 不认、收到的 URL 后缀不剥）——排了三轮都是
//! 「路径不存在」。桥文件这条路只要求编辑器开着，不碰协议注册，任何 VS Code 家族都成立。

use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use tauri::{AppHandle, Emitter, Manager};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
use std::collections::{HashMap, HashSet};
#[cfg(windows)]
use windows::core::BOOL;
#[cfg(windows)]
use windows::Win32::Foundation::{CloseHandle, HWND, LPARAM};
#[cfg(windows)]
use windows::Win32::UI::WindowsAndMessaging::*;

/// Windows 子进程标志：不弹黑框（mcp.rs 同款）
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// 在场文件多久算新鲜：扩展 5 秒盖一次，留三倍余量
const PRESENCE_FRESH: Duration = Duration::from_secs(15);

/// 等扩展认账多久：它自己 300ms 轮询一次，1.5 秒够走完「读到→开文件→回执」
const ACK_TIMEOUT: Duration = Duration::from_millis(1500);

/// 跳转请求的序号。同一毫秒内连点两次不能撞号，所以毫秒时间戳之外再叠一个自增计数
static NONCE_SEQ: AtomicU64 = AtomicU64::new(0);

/// PATH 上兜底找着的那条 CLI 的显示名。不在候选清单里（装在哪儿无从知晓），
/// 但扩展家仍是默认的 `.vscode`——扩展放哪儿由用户数据目录定，跟 CLI 装在哪儿无关
const PATH_EDITOR: &str = "VS Code（PATH）";

/// 候选清单的一行：编辑器名、CLI 相对安装根的各落点、用户目录下的各扩展家、
/// 自称过的名字、注册的 URL 协议名
type EditorCandidate = (&'static str, &'static [&'static str], &'static [&'static str], &'static [&'static str], &'static [&'static str]);

/// 候选清单。中间三列是列表：同一家的各个发行版会换目录名，也换数据目录名
/// （Trae 国内版装在 `Trae CN`、CLI 叫 trae-cn、扩展家 .trae-cn），落点都列上，
/// 探到哪个算哪个。第四列是暗号：在场文件与回执里记的是 appName，认人先对暗号。
/// 第五列是 URL 协议：装在 D 盘、又没记进 App Paths 的那几家，只有它的注册表记着主程序在哪
const EDITOR_CANDIDATES: &[EditorCandidate] = &[
    ("VS Code", &[r"Microsoft VS Code\bin\code.cmd"], &[".vscode"], &["Visual Studio Code", "VS Code"], &["vscode"]),
    ("VS Code Insiders", &[r"Microsoft VS Code Insiders\bin\code-insiders.cmd"], &[".vscode-insiders"], &["Visual Studio Code - Insiders", "VS Code Insiders"], &["vscode-insiders"]),
    ("VSCodium", &[r"VSCodium\bin\codium.cmd"], &[".vscodium"], &["VSCodium"], &["vscodium"]),
    ("Cursor", &[r"Cursor\bin\cursor.cmd"], &[".cursor"], &["Cursor"], &["cursor"]),
    ("Windsurf", &[r"Windsurf\bin\windsurf.cmd"], &[".windsurf"], &["Windsurf"], &["windsurf"]),
    ("Trae", &[r"Trae CN\bin\trae-cn.cmd", r"Trae\bin\trae.cmd"], &[".trae-cn", ".trae"], &["Trae CN", "Trae"], &["trae-cn", "trae"]),
    ("Kiro", &[r"Kiro\bin\kiro.cmd"], &[".kiro"], &["Kiro"], &["kiro"]),
    ("CodeArts Agent", &[r"CodeArts Agent\bin\codearts-agent.cmd"], &[".codearts-doer-for-coding"], &["CodeArts Agent"], &["codearts-agent"]),
];

/// 本机装着的某家编辑器：开没开（看扩展的在场心跳）、跳转扩展装着哪个版本、是不是自带包里那版
#[derive(serde::Serialize)]
pub struct InstalledEditor {
    pub name: String,
    pub running: bool,
    /// 装着的扩展版本（空 = 没装）
    pub ext_version: String,
    /// 装着的版本不低于自带包里那版（低于 = 该更新；更高是用户自己装的，不往回降）
    pub ext_latest: bool,
}

/// 编辑器这边的近况：装了哪些、各自状态、选定谁当跳转目标、自带的扩展包是哪个版本
#[derive(serde::Serialize)]
pub struct EditorStatus {
    pub installed: Vec<InstalledEditor>,
    pub chosen: String,
    pub vsix: String,
    pub latest: String,
}

/// 一次选定（含装/更新扩展）的结局：哪家编辑器、做了哪件事、成没成、一句话
#[derive(serde::Serialize)]
pub struct ConnectOutcome {
    pub editor: String,
    /// installed（新装）/ updated（换成新版）/ current（已是最新）/ failed
    pub state: String,
    pub ok: bool,
    pub detail: String,
}

/// 一次跳转的走法：extension（选中了）/ cli（只定位）/ none（哪条都没成）
#[derive(serde::Serialize)]
pub struct JumpOutcome {
    pub via: String,
    pub detail: String,
}

/// 桥文件与设置所在的目录：与 shell_log::shared_dir 同一个。
/// 安装版在 %LOCALAPPDATA%，商店版（MSIX）在 %USERPROFILE%——包外的扩展才读得到
fn shared_dir() -> Option<PathBuf> {
    crate::shell_log::shared_dir()
}

/// 桥文件 `jump.json`
fn bridge_path() -> Option<PathBuf> {
    Some(shared_dir()?.join("jump.json"))
}

/// 回执 `jump-ack.json`
fn ack_path() -> Option<PathBuf> {
    Some(shared_dir()?.join("jump-ack.json"))
}

/// 在场目录 `editors\`
fn presence_dir() -> Option<PathBuf> {
    Some(shared_dir()?.join("editors"))
}

/**
 * 跳转请求的序号：毫秒时间戳打底、自增计数垫低位——同毫秒连点两下也不会重号，
 * 而扩展那边是拿「号码变了没」当唯一判据的
 * @returns 只增不减的号码
 */
fn next_nonce() -> u64 {
    let ms = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0);
    ms.wrapping_mul(1000).wrapping_add(NONCE_SEQ.fetch_add(1, Ordering::Relaxed) % 1000)
}

/**
 * 往桥里写一条请求：先写 .tmp 再 rename，扩展绝不会读到半截 json。
 * rename 在 Windows 上会顶掉已存在的目标（本函数要的正是这个语义）
 * @param nonce 本条号码 @param path 目标文件绝对路径 @param start 起始行（1 起）
 * @param end 结束行 @param target 在场文件里挑中的那个编辑器（空 = 谁都行）
 * @returns 成功无声
 */
fn write_bridge(nonce: u64, path: &str, start: u32, end: u32, target: &str) -> Result<(), String> {
    let bridge = bridge_path().ok_or("读不到 LOCALAPPDATA，定位不了桥文件")?;
    if let Some(parent) = bridge.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("建桥目录失败：{e}"))?;
    }
    let body = serde_json::json!({ "nonce": nonce, "path": path, "s": start, "e": end, "target": target }).to_string();
    let tmp = bridge.with_extension("json.tmp");
    std::fs::write(&tmp, body).map_err(|e| format!("写桥文件失败：{e}"))?;
    std::fs::rename(&tmp, &bridge).map_err(|e| format!("替换桥文件失败：{e}"))
}

/// 回执里报的家门：编辑器名、工作区名、进程号——桌面端拿去定位要顶到前台的窗口
struct AckWho {
    name: String,
    ws: String,
    pid: u64,
}

/**
 * 等扩展认账：轮询回执，号码对上就算成
 * @param nonce 本条号码 @param since 写入桥的当时——回执比它早就是上一条的残留
 * @returns 认账时的家门（None = 没等到）
 */
fn await_ack(nonce: u64, since: Instant) -> Option<AckWho> {
    let Some(ack) = ack_path() else { return None };
    let deadline = since + ACK_TIMEOUT;
    while Instant::now() < deadline {
        let hit = std::fs::read_to_string(&ack)
            .ok()
            .and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok())
            .filter(|v| v.get("nonce").and_then(|n| n.as_u64()) == Some(nonce)
                && v.get("ts").and_then(|t| t.as_u64()).is_some_and(|ts| ts >= now_ms().saturating_sub(2000)))
            .map(|v| AckWho {
                name: v.get("name").and_then(|x| x.as_str()).unwrap_or("").to_string(),
                ws: v.get("ws").and_then(|x| x.as_str()).unwrap_or("").to_string(),
                pid: v.get("pid").and_then(|x| x.as_u64()).unwrap_or(0),
            });
        if hit.is_some() {
            return hit;
        }
        std::thread::sleep(Duration::from_millis(60));
    }
    None
}

/// @returns 当下毫秒时间戳
fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/**
 * 选一个在场的编辑器当收件人：设置里点名过一家就优先它（用它自称的名字点名）；
 * 没点名、或点名的那家没开，就挑最后盖时间戳的那个
 * @returns 编辑器的自称名（空 = 没人在线，交给扩展自己判断）
 */
fn pick_target() -> String {
    let Some(dir) = presence_dir() else { return String::new() };
    let mut best = (0u64, String::new());
    let mut fresh: Vec<String> = Vec::new();
    let Ok(entries) = std::fs::read_dir(&dir) else { return String::new() };
    for entry in entries.flatten() {
        let Ok(text) = std::fs::read_to_string(entry.path()) else { continue };
        let Ok(v) = serde_json::from_str::<serde_json::Value>(&text) else { continue };
        let ts = v.get("ts").and_then(|t| t.as_u64()).unwrap_or(0);
        let name = v.get("name").and_then(|n| n.as_str()).unwrap_or("").to_string();
        if now_ms().saturating_sub(ts) <= PRESENCE_FRESH.as_millis() as u64 {
            fresh.push(name.clone());
            if ts > best.0 {
                best = (ts, name);
            }
        }
    }
    let chosen = chosen_editor();
    if !chosen.is_empty() {
        if let Some(live) = fresh.iter().find(|live| same_editor(&chosen, live)) {
            return live.clone();
        }
    }
    best.1
}

/**
 * 候选清单里这一家那一行（名字、各落点、各扩展家、暗号、各协议）
 * @param name 编辑器名 @returns 那一行（没这家 = None）
 */
fn candidate_row(name: &str) -> Option<&'static EditorCandidate> {
    EDITOR_CANDIDATES.iter().find(|(n, _, _, _, _)| *n == name)
}

/**
 * 认人：编辑器自称的名字（在场文件/回执里的 appName）与候选名是不是同一家。
 * 各家自称与安装名常有出入（VS Code 自称 Visual Studio Code），暗号表对不上的
 * 再退一步互相包含——「Trae CN」认得「Trae」靠的就是这一步
 * @param candidate 候选清单里的名 @param live 编辑器自称的名 @returns 同一家与否
 */
fn same_editor(candidate: &str, live: &str) -> bool {
    if let Some((_, _, _, aliases, _)) = candidate_row(candidate) {
        if aliases.iter().any(|a| a.eq_ignore_ascii_case(live)) {
            return true;
        }
    }
    live.eq_ignore_ascii_case(candidate) || candidate.contains(live) || live.contains(candidate)
}

/// 选定的跳转目标编辑器：读 settings.json 里的 editorChoice（空 = 没点过名）
fn chosen_editor() -> String {
    let Some(file) = crate::mcp::settings_path() else { return String::new() };
    std::fs::read_to_string(file)
        .ok()
        .and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok())
        .and_then(|v| v.get("editorChoice")?.as_str().map(String::from))
        .unwrap_or_default()
}

/// 记下选定的编辑器（整份 settings.json 重写，别的键不丢——先读旧再并新）
fn remember_editor(name: &str) -> Result<(), String> {
    let file = crate::mcp::settings_path().ok_or("定位不到设置目录（读不到 USERPROFILE）")?;
    if let Some(parent) = file.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("建设置目录失败：{e}"))?;
    }
    let mut value: serde_json::Value = std::fs::read_to_string(&file)
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_else(|| serde_json::json!({}));
    value["editorChoice"] = serde_json::json!(name);
    std::fs::write(&file, value.to_string()).map_err(|e| format!("写设置失败：{e}"))
}

/// 改名前的扩展 ID：换了 publisher 就是另一个扩展，新版顶不掉它，得单独摘
const LEGACY_EXT_ID: &str = "xiao-agent.uml-jump";

/// 跳转扩展的两任 ID：认扩展、卸旧版都按这份表。
/// 扩展 ID 是发布身份（publisher 不能改），不随展示名走
const EXT_IDS: [&str; 2] = ["catcodeai-uml.uml-jump", LEGACY_EXT_ID];

/**
 * 扩展目录名拆成（哪一任 ID，版本）：目录名是 `<扩展 ID>-<版本>`
 * @param file 扩展目录名 @returns 认不出是哪任扩展 = None
 */
fn split_ext_dir(file: &str) -> Option<(&'static str, &str)> {
    EXT_IDS.iter().find_map(|id| file.strip_prefix(id).and_then(|rest| rest.strip_prefix('-')).map(|version| (*id, version)))
}

/**
 * 某家编辑器装着的跳转扩展（哪一任 ID、版本）：以 extensions.json 为准——卸载当场就
 * 从这份表里消失，而扩展目录要等编辑器完全重启才删；表读不到才退回扫目录名
 * @param name 候选清单里的编辑器名
 * @returns 认得出的跳转扩展
 */
fn installed_extensions(name: &str) -> Vec<(&'static str, String)> {
    let Some(home) = ext_home(name) else { return Vec::new() };
    let Some(user) = std::env::var_os("USERPROFILE") else { return Vec::new() };
    let dir = PathBuf::from(user).join(home).join("extensions");
    installed_from_manifest(&dir).unwrap_or_else(|| installed_from_dirs(&dir))
}

/**
 * 读 extensions.json：`identifier.id` 对上任一任扩展 ID 就算装着
 * @param dir 扩展目录 @returns 装着的那几个；表不在或坏了 = None（交给扫目录兜底）
 */
fn installed_from_manifest(dir: &Path) -> Option<Vec<(&'static str, String)>> {
    let text = std::fs::read_to_string(dir.join("extensions.json")).ok()?;
    let list: Vec<serde_json::Value> = serde_json::from_str(&text).ok()?;
    Some(list.iter().filter_map(|entry| {
        let id = entry.get("identifier")?.get("id")?.as_str()?;
        let id = *EXT_IDS.iter().find(|known| **known == id)?;
        Some((id, entry.get("version")?.as_str()?.to_string()))
    }).collect())
}

/**
 * 兜底扫目录名 `<扩展 ID>-<版本>`：被划进 `.obsolete` 的算没装
 * @param dir 扩展目录 @returns 认得出的跳转扩展
 */
fn installed_from_dirs(dir: &Path) -> Vec<(&'static str, String)> {
    let Ok(entries) = std::fs::read_dir(dir) else { return Vec::new() };
    let struck = obsolete_list(dir);
    entries.flatten()
        .map(|e| e.file_name().to_string_lossy().to_string())
        .filter(|file| !struck.iter().any(|s| s.eq_ignore_ascii_case(file)))
        .filter_map(|file| split_ext_dir(&file).map(|(id, version)| (id, version.to_string())))
        .collect()
}

/**
 * 某家编辑器装着的跳转扩展是什么版本：新旧两任 ID 同时装着时取最高的
 * @param name 候选清单里的编辑器名
 * @returns 装着的最高版本（空 = 没装）
 */
fn extension_version(name: &str) -> String {
    installed_extensions(name)
        .into_iter()
        .map(|(_, version)| version)
        .max_by(|a, b| version_key(a).cmp(&version_key(b)))
        .unwrap_or_default()
}

/**
 * 摘掉改名前的旧扩展：它继续加载的话会有两枚「在图里看」，桥目录也还指着改名前的
 * `%LOCALAPPDATA%\xiao-agent`，跟桌面端对不上。确实装着旧版才动一次 CLI
 * @param name 编辑器名 @param cli 它的 CLI
 * @returns 无
 */
fn drop_legacy_extension(name: &str, cli: &Path) {
    if !installed_extensions(name).iter().any(|(id, _)| *id == LEGACY_EXT_ID) {
        return;
    }
    let mut cmd = Command::new("cmd");
    cmd.args(["/c", &cli.to_string_lossy(), "--uninstall-extension", LEGACY_EXT_ID]);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    let _ = cmd.output();
    crate::shell_log::info(&format!("摘掉改名前的旧扩展 {LEGACY_EXT_ID}（{name}）"));
}

/**
 * 装着的那版是不是自带的这版（或更新）。旧版要更新、新版不往回压
 * @param installed 装着的版本（空 = 没装）@param bundled 自带包里那版
 * @returns 够新与否
 */
fn ext_current(installed: &str, bundled: &str) -> bool {
    !installed.is_empty() && version_key(installed) >= version_key(bundled)
}

/**
 * 某家编辑器的扩展家：同一家的各个发行版落在不同夹子里（Trae 国际版 .trae、
 * 国内版 .trae-cn），装了扩展的那个就是它，都没装就取列表里第一个（装的时候往它那儿装）。
 * PATH 上兜底找着的那条不在候选清单里（装的位置非标准），但扩展家仍是默认的 .vscode
 * ——扩展放哪儿由用户数据目录定，与装在哪儿无关
 * @param name 编辑器名 @returns 夹子名
 */
fn ext_home(name: &str) -> Option<&'static str> {
    if name == PATH_EDITOR {
        return Some(".vscode");
    }
    let (_, _, homes, _, _) = candidate_row(name)?;
    let user = PathBuf::from(std::env::var_os("USERPROFILE")?);
    homes.iter().find(|home| user.join(home).join("extensions").is_dir()).or_else(|| homes.first()).copied()
}

/**
 * 编辑器划掉的那串扩展（`.obsolete` 里记着 true 的目录名）。
 * 在编辑器里点卸载，目录当场不会消失——编辑器把它记进 `.obsolete`，留着下次完全重启再删。
 * 只认目录在不在，会把「卸了但编辑器还没重启」认成装着，于是永远补不上
 * @param dir 扩展目录 @returns 已被划掉的目录名
 */
fn obsolete_list(dir: &Path) -> Vec<String> {
    let Ok(text) = std::fs::read_to_string(dir.join(".obsolete")) else { return Vec::new() };
    serde_json::from_str::<serde_json::Value>(&text)
        .ok()
        .and_then(|v| v.as_object().map(|o| o.iter().filter(|(_, m)| m.as_bool() == Some(true)).map(|(k, _)| k.clone()).collect()))
        .unwrap_or_default()
}

/// vsix 文件名里抠版本（uml-jump-0.2.1.vsix → 0.2.1；认不出给空 = 不挑版本）
fn version_of(vsix: &Path) -> String {
    vsix.file_stem()
        .and_then(|s| s.to_str())
        .and_then(|s| s.strip_prefix("uml-jump-"))
        .unwrap_or("")
        .to_string()
}

/// 注册表里 App Paths 的键头：VS Code 家族装的时候都会往这儿记一笔主程序全路径，
/// 装在哪儿都记（D 盘、移动硬盘同理），标准三个根探不到时靠它
#[cfg(windows)]
const APP_PATHS: &str = r"Software\Microsoft\Windows\CurrentVersion\App Paths";

/**
 * 问注册表要一个键的默认值（字符串）。键不存在、值是空串都当没记过
 * @param hive 当前用户或本机 @param key 键全路径（不含 hive）@returns 值原文
 */
#[cfg(windows)]
fn reg_default(hive: windows::Win32::System::Registry::HKEY, key: &str) -> Option<String> {
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::ERROR_SUCCESS;
    use windows::Win32::System::Registry::{RegGetValueW, RRF_RT_REG_EXPAND_SZ, RRF_RT_REG_SZ};
    /* 空 value 名 = 读默认值；不传 RRF_NOEXPAND，值里的 %ProgramFiles% 之类替我们展开 */
    let path: Vec<u16> = key.encode_utf16().chain([0]).collect();
    let mut buf = [0u16; 2048];
    let mut len = (buf.len() * 2) as u32;
    let rc = unsafe {
        RegGetValueW(hive, PCWSTR(path.as_ptr()), PCWSTR::null(), RRF_RT_REG_SZ | RRF_RT_REG_EXPAND_SZ, None, Some(buf.as_mut_ptr().cast()), Some(&mut len))
    };
    if rc != ERROR_SUCCESS {
        return None;
    }
    let text = String::from_utf16_lossy(&buf[..(len as usize / 2).min(buf.len())]);
    Some(text.trim_end_matches('\0').trim().to_string())
}

/**
 * 问注册表要主程序全路径，上一级就是安装根。当前用户、本机两处都问
 * （用户级安装记在前者、装的时候选了「所有用户」记在后者；旧的那条可能已经搬走，所以都给）
 * @param exe 主程序名（code.exe / kiro.exe）@returns 记过的安装根
 */
#[cfg(windows)]
fn app_paths_roots(exe: &str) -> Vec<PathBuf> {
    use windows::Win32::System::Registry::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};
    [HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE]
        .into_iter()
        .filter_map(|hive| reg_default(hive, &format!("{APP_PATHS}\\{exe}")))
        .filter_map(|text| Path::new(text.trim_matches('"')).parent().map(Path::to_path_buf))
        .collect()
}

/// 非 Windows：没有注册表这条道
#[cfg(not(windows))]
fn app_paths_roots(_exe: &str) -> Vec<PathBuf> {
    Vec::new()
}

/**
 * 候选表里那条 CLI 的主程序名：同一个根名字换个后缀（bin\kiro.cmd → kiro.exe）
 * @param tail 候选表第二列 @returns App Paths 的键名
 */
fn exe_of(tail: &str) -> String {
    let stem = Path::new(tail).file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
    format!("{stem}.exe")
}

/**
 * 安装根下的 CLI 位置：注册表只给到安装根，候选表那条却还带着产品目录那一层
 * （Microsoft VS Code\bin\code.cmd），去掉头一层才是根下的相对位置
 * @param tail 候选表第二列 @returns 相对安装根的 CLI 路径
 */
fn cli_under_root(tail: &str) -> PathBuf {
    let full = Path::new(tail);
    match (full.parent().and_then(Path::file_name), full.file_name()) {
        (Some(bin), Some(cli)) => PathBuf::from(bin).join(cli),
        _ => PathBuf::from(tail),
    }
}

/**
 * 问注册表要这条 CLI：安装根下拼回 bin\<cli>，取第一个真在盘上的。
 * 主程序名有两种写法——跟 CLI 同名（kiro.exe），或跟产品目录同名（Trae CN.exe），都问一次
 * @param tail 候选表里的一个落点 @returns CLI 路径（没记过 / 拼出来的位置都没这文件 = None）
 */
fn app_paths_cli(tail: &str) -> Option<PathBuf> {
    let rel = cli_under_root(tail);
    let names = [exe_of(tail), exe_of(tail.split('\\').next().unwrap_or(tail))];
    names.iter().flat_map(|exe| app_paths_roots(exe)).map(|root| root.join(&rel)).find(|cli| cli.is_file())
}

/**
 * 问 URL 协议要主程序在哪：值长这样 `"D:\软件\CodeArts Agent\codearts-agent.exe" "--open-url" "--" "%1"`，
 * 引号里那一截就是主程序，它所在的目录就是安装根
 * @param command 协议键的默认值 @returns 主程序路径
 */
fn exe_of_protocol(command: &str) -> Option<PathBuf> {
    let body = command.trim();
    let exe = match body.strip_prefix('"') {
        Some(rest) => rest.split('"').next()?,
        None => body.split_whitespace().next()?,
    };
    Some(PathBuf::from(exe)).filter(|p| p.is_file())
}

/**
 * 问 URL 协议要这条 CLI：不记 App Paths、又装在 D 盘这类非标准位置的那几家，
 * 只剩协议注册表记着主程序在哪（CodeArts Agent 就是这种）
 * @param proto 候选表第五列的协议名 @param tail 候选表里的一个落点 @returns CLI 路径（没注册 / 装不上 = None）
 */
#[cfg(windows)]
fn protocol_cli(proto: &str, tail: &str) -> Option<PathBuf> {
    use windows::Win32::System::Registry::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};
    let key = format!("Software\\Classes\\{proto}\\shell\\open\\command");
    [HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE]
        .into_iter()
        .filter_map(|hive| reg_default(hive, &key))
        .filter_map(|command| exe_of_protocol(&command).and_then(|exe| exe.parent().map(Path::to_path_buf)))
        .map(|root| root.join(cli_under_root(tail)))
        .find(|cli| cli.is_file())
}

/// 非 Windows：没有注册表这条道
#[cfg(not(windows))]
fn protocol_cli(_proto: &str, _tail: &str) -> Option<PathBuf> {
    None
}

/**
 * 一行里的几个落点，逐个去标准安装根下拼一遍（Trae 先试 `Trae CN\bin\trae-cn.cmd`，
 * 再试国际版的 `Trae\bin\trae.cmd`）
 * @param tails 一行的各落点 @param roots 标准安装根 @returns 第一个真在盘上的 CLI
 */
fn cli_under_roots(tails: &[&str], roots: &[PathBuf]) -> Option<PathBuf> {
    for tail in tails {
        for root in roots {
            let cli = root.join(tail);
            if cli.is_file() {
                return Some(cli);
            }
        }
    }
    None
}

/**
 * 找机器上装着的 VS Code 家族编辑器：候选清单 × 三个安装根，探不到的问注册表要安装根
 * （装在 D 盘这类非标准位置时只有它记着），还没探到就问 URL 协议，最后兜 PATH 上的 code
 * @returns (显示名, CLI 路径)，按路径去重
 */
fn editor_clis() -> Vec<(String, PathBuf)> {
    let mut roots: Vec<PathBuf> = Vec::new();
    for key in ["LOCALAPPDATA", "PROGRAMFILES", "PROGRAMFILES(X86)"] {
        if let Ok(base) = std::env::var(key) {
            roots.push(PathBuf::from(format!("{base}\\Programs")));
            roots.push(PathBuf::from(base));
        }
    }
    let mut found: Vec<(String, PathBuf)> = Vec::new();
    for (name, tails, _, _, protos) in EDITOR_CANDIDATES {
        let cli = cli_under_roots(tails, &roots)
            .or_else(|| tails.iter().find_map(|tail| app_paths_cli(tail)))
            .or_else(|| tails.iter().find_map(|tail| protos.iter().find_map(|proto| protocol_cli(proto, tail))));
        if let Some(cli) = cli.filter(|p| !found.iter().any(|(_, f)| f == p)) {
            found.push(((*name).to_string(), cli));
        }
    }
    for bare in ["code.cmd", "code"] {
        if let Some(cli) = which(bare) {
            if !found.iter().any(|(_, p)| p == &cli) {
                found.push((PATH_EDITOR.to_string(), cli));
            }
        }
    }
    found
}

/**
 * PATH 里找可执行文件（带 PATHEXT 的几个尾巴都试）。
 * 不用 `where`：那要起一个进程，而这里每次点按钮都要查一遍
 * @param name 文件名（可带扩展名）@returns 绝对路径
 */
fn which(name: &str) -> Option<PathBuf> {
    let path = std::env::var_os("PATH")?;
    let exts: Vec<String> = if Path::new(name).extension().is_some() {
        vec![String::new()]
    } else {
        std::env::var("PATHEXT").unwrap_or_else(|_| ".COM;.EXE;.BAT;.CMD".into())
            .split(';')
            .map(|e| e.to_ascii_lowercase())
            .collect()
    };
    for dir in std::env::split_paths(&path) {
        for ext in &exts {
            let candidate = dir.join(format!("{name}{ext}"));
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    None
}

/**
 * 打好的扩展包在哪：resources/editor/ 下的 .vsix 里版本最高的那个。
 * 按目录扫而不是写死版本号——版本一升就不用手改代码。
 * 取最高而不是取第一个：升级安装时 NSIS 不清理旧文件，目录里会同时躺着几个版本的包，
 * 而 read_dir 的顺序没有保证——不排一下，装出去的可能是上一版
 * @param app 壳（定位资源目录）@returns vsix 路径
 */
fn vsix_path(app: &AppHandle) -> Option<PathBuf> {
    let dir = resource_sub(app, "editor")?;
    std::fs::read_dir(dir)
        .ok()?
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|x| x.eq_ignore_ascii_case("vsix")))
        .max_by(|a, b| version_key(&version_of(a)).cmp(&version_key(&version_of(b))))
}

/// 比版本号大小：逐段按数字比（0.2.10 > 0.2.9），非数字段退化成字符串比
fn version_key(version: &str) -> Vec<u64> {
    version.split('.').map(|part| part.parse::<u64>().unwrap_or(0)).collect()
}

/**
 * 资源目录下的一个子项。末尾剥 `\\?\` verbatim 前缀：Tauri 的 resource_dir 给的是它，
 * Windows API 认、node/CLI 不认（mcp.rs 的 mcp_js_path 同一个坑）
 * @param app 壳 @param name 子项名 @returns 存在的路径
 */
fn resource_sub(app: &AppHandle, name: &str) -> Option<PathBuf> {
    let raw = app.path().resource_dir().ok()?.join(name);
    let shown = raw.display().to_string();
    let plain = shown.strip_prefix(r"\\?\").unwrap_or(&shown);
    let path = PathBuf::from(plain);
    path.exists().then_some(path)
}

/**
 * 电源状态：装了哪些编辑器、各自开没开、扩展装着哪个版本、选定谁、自带的包是哪版
 * @param app 壳 @returns 见 EditorStatus
 */
#[tauri::command]
pub fn editor_status(app: AppHandle) -> EditorStatus {
    /* 在场名单先收一遍（只留新鲜的自称名），下面逐家对着认 */
    let mut live: Vec<String> = Vec::new();
    if let Some(dir) = presence_dir() {
        for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
            let Ok(text) = std::fs::read_to_string(entry.path()) else { continue };
            let Ok(v) = serde_json::from_str::<serde_json::Value>(&text) else { continue };
            let ts = v.get("ts").and_then(|t| t.as_u64()).unwrap_or(0);
            if now_ms().saturating_sub(ts) <= PRESENCE_FRESH.as_millis() as u64 {
                live.push(v.get("name").and_then(|n| n.as_str()).unwrap_or("").to_string());
            }
        }
    }
    /* 扩展那栏按「装着的最高版本」对数，跟自带包里那版比——对不上就是该更新，而不是没装 */
    let vsix = vsix_path(&app);
    let latest = vsix.as_deref().map(version_of).unwrap_or_default();
    let installed = editor_clis()
        .into_iter()
        .map(|(name, _)| {
            let ext = extension_version(&name);
            InstalledEditor { running: live.iter().any(|l| same_editor(&name, l)), ext_latest: ext_current(&ext, &latest), ext_version: ext, name }
        })
        .collect::<Vec<_>>();
    let vsix = vsix.map(|p| p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default()).unwrap_or_default();
    let chosen = chosen_editor();
    crate::shell_log::info(&format!("编辑器状态：装着 {} 家，在线 {} 个，选定 {}，扩展包 {}", installed.len(), live.len(), if chosen.is_empty() { "—" } else { &chosen }, if vsix.is_empty() { "缺" } else { &vsix }));
    EditorStatus { installed, chosen, vsix, latest }
}

/**
 * 选定跳转目标编辑器：点一下就是三步——记进设置、摘掉改名前的旧扩展，
 * 再查这家装没装扩展（没装就装、旧版就更新）；完事敲一下页面让它重读
 * @param app 壳 @param name 候选清单里的编辑器名 @returns 结局（state 说清走了哪一步）
 */
#[tauri::command(async)]
pub fn pick_editor(app: AppHandle, name: String) -> ConnectOutcome {
    let Some(cli) = editor_clis().into_iter().find(|(n, _)| n == &name).map(|(_, cli)| cli) else {
        return ConnectOutcome { editor: name, state: "failed".into(), ok: false, detail: "本机没找到这家编辑器的命令行".into() };
    };
    if let Err(e) = remember_editor(&name) {
        return ConnectOutcome { editor: name, state: "failed".into(), ok: false, detail: e };
    }
    drop_legacy_extension(&name, &cli);
    let outcome = connect_extension(&app, &name, &cli);
    /* 记名花了一格，装成没装成都要敲：页面那行的「已选」与扩展版本至少变了一样 */
    push_status(&app);
    outcome
}

/**
 * 选定之后的第二、三步：查这家装着的扩展是哪版，没装就装、旧版就更新
 * @param app 壳（定位自带包）@param name 编辑器名 @param cli 它的 CLI @returns 结局
 */
fn connect_extension(app: &AppHandle, name: &str, cli: &Path) -> ConnectOutcome {
    let Some(vsix) = vsix_path(app) else {
        return ConnectOutcome { editor: name.to_string(), state: "failed".into(), ok: false, detail: "找不到扩展包（资源里没有 editor/*.vsix）".into() };
    };
    let installed = extension_version(name);
    let bundled = version_of(&vsix);
    if ext_current(&installed, &bundled) {
        return ConnectOutcome { editor: name.to_string(), state: "current".into(), ok: true, detail: format!("选定完成，扩展已是 {installed}（自带 {bundled}）") };
    }
    if installed.is_empty() {
        return install_to(name, cli, &vsix, "installed", "已装好");
    }
    install_to(name, cli, &vsix, "updated", &format!("已从 {installed} 更新到 {bundled}"))
}

/**
 * 起手把改名前的旧扩展换成自带的新版：旧扩展盯的是改名前的桥目录，留着就是
 * 「点了没反应 / 提示桌面端没开」。只动用户选定过的那一家——没点过名就不会是它装进来的；
 * 换完要重载编辑器窗口才生效，日志里记一笔
 * @param app 壳（定位自带包）
 * @returns 无
 */
pub fn migrate_legacy(app: &AppHandle) {
    let name = chosen_editor();
    if name.is_empty() {
        return;
    }
    let Some(cli) = editor_clis().into_iter().find(|(n, _)| n == &name).map(|(_, cli)| cli) else { return };
    if !installed_extensions(&name).iter().any(|(id, _)| *id == LEGACY_EXT_ID) {
        return;
    }
    drop_legacy_extension(&name, &cli);
    let outcome = connect_extension(app, &name, &cli);
    crate::shell_log::info(&format!("自动迁移跳转扩展：{}", outcome.detail));
}

/**
 * 敲一下页面：编辑器这边刚动过（点名、装扩展），该重读了。空手敲——状态本身由页面
 * 回头问 editor_status 拿，这里再扫一遍扩展目录纯属白扫
 *
 * 走 app.emit：前端订的是 shell.event.listen，那是 Tauri 的事件插件，
 * 网页里 dispatch 的 DOM 事件到不了它手里
 * @param app 壳
 */
fn push_status(app: &AppHandle) {
    if let Err(e) = app.emit("xiao:editors", ()) {
        crate::shell_log::info(&format!("编辑器状态敲不响：{e}"));
    }
}

/**
 * 往一家编辑器装扩展。.cmd 要经 cmd 起（直接 spawn 一个 .cmd 在 Windows 上不成立），
 * CREATE_NO_WINDOW 不许闪黑框。`--force` 让「装着的旧版」被新包顶掉
 * @param name 编辑器名 @param cli 它的 CLI @param vsix 扩展包
 * @param state 装成时算哪一步（installed / updated）@param done 成功那句的头
 * @returns 结局
 */
fn install_to(name: &str, cli: &Path, vsix: &Path, state: &str, done: &str) -> ConnectOutcome {
    let mut cmd = Command::new("cmd");
    cmd.args(["/c", &cli.to_string_lossy(), "--install-extension", &vsix.to_string_lossy(), "--force"]);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    let (ok, detail) = match cmd.output() {
        Ok(out) if out.status.success() => (true, format!("{done}，重载窗口后生效")),
        Ok(out) => (false, format!("装失败：{}", tail(&String::from_utf8_lossy(&out.stderr), 200))),
        Err(e) => (false, format!("起不来：{e}")),
    };
    crate::shell_log::info(&format!("选定编辑器 {name}（{}）：{detail}", cli.display()));
    ConnectOutcome { editor: name.to_string(), state: if ok { state.to_string() } else { "failed".into() }, ok, detail }
}

/// @param text 原文 @param max 留多长 @returns 尾巴（CLI 的报错常在最后一行）
fn tail(text: &str, max: usize) -> String {
    let trimmed = text.trim();
    if trimmed.len() <= max {
        return trimmed.to_string();
    }
    trimmed[trimmed.len() - max..].to_string()
}

/**
 * 点图跳代码：先走扩展桥（能选中行区间），扩展不在就退回 CLI goto（只定位）。
 * 之所以要等回执而不是写完就走：接口回的是「走哪条」，界面据此才知道该不该提示用户
 * 「装了扩展才能选中」；回执里同时写清跳进了哪家编辑器——多装几家时用户才知道
 * 刚才那一跳落在谁头上
 * @param path 目标文件绝对路径 @param start 起始行（1 起）@param end 结束行
 * @returns 实际走的哪条路
 */
#[tauri::command(async)]
pub fn jump_evidence(path: String, start: u32, end: u32) -> JumpOutcome {
    if !Path::new(&path).is_file() {
        return JumpOutcome { via: "none".into(), detail: format!("文件不存在：{path}") };
    }
    let nonce = next_nonce();
    let since = Instant::now();
    let chosen = chosen_editor();
    let target = pick_target();
    let bridged = write_bridge(nonce, &path, start, end, &target);
    if bridged.is_ok() {
        if let Some(who) = await_ack(nonce, since) {
            /* 文件开进编辑器了，但人还盯着桌面端——把编辑器顶到最上层，这一跳才算到 */
            raise_editor(&who);
            return JumpOutcome { via: "extension".into(), detail: format!("已在 {} 选中 {start}-{end} 行", who.name) };
        }
    }
    let (via, label) = cli_fallback(&path, start, &chosen);
    let detail = if via == "none" {
        format!("{label} 的 CLI 起不来（没装，或不在 PATH 上？）")
    } else {
        format!("已在 {label} 定位到第 {start} 行（装扩展后可选中整段）")
    };
    JumpOutcome { via, detail }
}

/**
 * 兜底：编辑器自家 CLI 的 goto。选定的编辑器认得出 CLI 就用它的（就算它没开，CLI 也会
 * 把它拉起来），认不出再退回 PATH 上的 code。`-r` 复用现有窗口，原生参数不吃中文
 * 路径的编码亏；CREATE_NO_WINDOW 让 cmd 只当跳板，不许闪黑框
 * @param path 目标文件 @param line 起始行 @param chosen 选定的编辑器名（空 = 没点过名）
 * @returns (走没走成, 实际用的编辑器名)
 */
fn cli_fallback(path: &str, line: u32, chosen: &str) -> (String, String) {
    let (label, cli) = match editor_clis().into_iter().find(|(n, _)| n == chosen) {
        Some((name, cli)) => (name, cli.to_string_lossy().to_string()),
        None => ("VS Code".to_string(), "code".to_string()),
    };
    let mut cmd = Command::new("cmd");
    cmd.args(["/c", &cli, "-r", "-g", &format!("{path}:{line}")]);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
            crate::shell_log::info(&format!("跳转兜底失败：{e}（{cli} 起不来）"));
            return ("none".into(), label);
        }
    };
    /* 不等它：CLI 自己把窗口顶到前台要走几百毫秒，界面不该跟着卡 */
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    ("cli".into(), label)
}

/*
 * 跳完的收尾一步：把编辑器窗口顶到屏幕最上层。
 *
 * 为什么在桌面端做而不是扩展做：VS Code 没给扩展「把本窗口提到前台」的 API，官方
 * CLI 能顶是因为它走的是系统激活那套。这里用 Win32 直来直去：回执里扩展报了自己的
 * 进程号，但那是扩展宿主进程、自己不开窗口——先拍一张全系统进程快照，顺着
 * child→parent 表往上捋到真正的窗口属主（编辑器主进程），再枚举顶层窗口按
 * 「属主对得上 + 标题带编辑器名」挑一扇（标题还带工作区名的优先：同一编辑器多开时，
 * 那扇才装着跳过去的文件），SetForegroundWindow。
 *
 * SetForegroundWindow 成不成，取决于调用方自己是不是前台进程——点跳时桌面端正是
 * 前台，正好；偶尔被系统拒了就拿 BringWindowToTop 垫一步再试。
 */

/// 枚举窗口时的匹配现场：两档候选各记一扇
#[cfg(windows)]
struct FindCtx<'a> {
    who: &'a AckWho,
    ancestors: HashSet<u32>,
    with_workspace: Option<HWND>,
    by_name: Option<HWND>,
}

#[cfg(windows)]
impl<'a> FindCtx<'a> {
    fn new(who: &'a AckWho, ancestors: HashSet<u32>) -> Self {
        Self { who, ancestors, with_workspace: None, by_name: None }
    }
}

/**
 * 顶窗：找到那扇编辑器窗口——最小化的先还原，再提到前台
 * @param who 回执里报的家门 @returns 无
 */
#[cfg(windows)]
fn raise_editor(who: &AckWho) {
    if who.name.is_empty() {
        return;   // 老版扩展的回执没报家门，认不出窗就不硬顶
    }
    let mut ctx = FindCtx::new(who, ancestors_of(who.pid));
    unsafe {
        let _ = EnumWindows(Some(enum_proc), LPARAM(&mut ctx as *mut FindCtx as isize));
    }
    let Some(hwnd) = ctx.with_workspace.or(ctx.by_name) else {
        crate::shell_log::info(&format!("置顶没找到窗口：{}（窗口标题被自定义过？）", who.name));
        return;
    };
    unsafe {
        if IsIconic(hwnd).as_bool() {
            let _ = ShowWindow(hwnd, SW_RESTORE);
        }
        if !SetForegroundWindow(hwnd).as_bool() {
            let _ = BringWindowToTop(hwnd);
            let _ = SetForegroundWindow(hwnd);
        }
    }
}

/// 非 Windows：置顶这步没有，跳转本身照常
#[cfg(not(windows))]
fn raise_editor(_who: &AckWho) {}

/**
 * 枚举回调：只看无主、可见、有标题的顶层窗。标题带编辑器名才算候选，再分两档——
 * 进程属主对得上回执那家是门槛（捋丢了就退回只认标题），标题还带工作区名的记高一档。
 * 一路枚举到头：带工作区名的那扇可能排在后面
 */
#[cfg(windows)]
unsafe extern "system" fn enum_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
    let ctx = &mut *(lparam.0 as *mut FindCtx);
    /* GWL_OWNER 在这套绑定里没有：GWLP_HWNDPARENT 取的就是属主句柄，非零即有主 */
    if !IsWindowVisible(hwnd).as_bool() || GetWindowLongPtrW(hwnd, GWLP_HWNDPARENT) != 0 {
        return true.into();
    }
    let len = GetWindowTextLengthW(hwnd);
    if len <= 0 {
        return true.into();
    }
    let title = title_of(hwnd, len);
    if !title.contains(&ctx.who.name) {
        return true.into();
    }
    let mut pid = 0u32;
    GetWindowThreadProcessId(hwnd, Some(&mut pid));
    if !ctx.ancestors.is_empty() && !ctx.ancestors.contains(&pid) {
        return true.into();
    }
    if !ctx.who.ws.is_empty() && title.contains(&ctx.who.ws) {
        ctx.with_workspace = Some(hwnd);
    } else if ctx.by_name.is_none() {
        ctx.by_name = Some(hwnd);
    }
    true.into()
}

/** @param hwnd 窗口 @param len 标题长度（已探得，省一次往返）@returns 标题原文 */
#[cfg(windows)]
unsafe fn title_of(hwnd: HWND, len: i32) -> String {
    let mut buf = vec![0u16; len as usize + 1];
    GetWindowTextW(hwnd, &mut buf);
    String::from_utf16_lossy(&buf[..len as usize])
}

/**
 * 进程号往上捋：窗口挂在编辑器主进程名下，扩展宿主只是它的后代。拍一张全系统进程
 * 快照建 child→parent 表，从回执的进程走到根
 * @param pid 回执里报的进程号 @returns 祖先进程号集合（空 = 捋不到，调用方退回只认标题）
 */
#[cfg(windows)]
fn ancestors_of(pid: u64) -> HashSet<u32> {
    use windows::Win32::System::Diagnostics::ToolHelp::*;
    let mut ancestors = HashSet::new();
    if pid == 0 {
        return ancestors;   // 老版回执没报进程号
    }
    let Ok(snap) = (unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) }) else {
        return ancestors;
    };
    let mut parent_of = HashMap::new();
    let mut entry = PROCESSENTRY32W { dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
    if unsafe { Process32FirstW(snap, &mut entry) }.is_ok() {
        loop {
            parent_of.insert(entry.th32ProcessID, entry.th32ParentProcessID);
            if unsafe { Process32NextW(snap, &mut entry) }.is_err() {
                break;
            }
        }
    }
    let _ = unsafe { CloseHandle(snap) };
    /* 沿表上溯；进程号复用可能成环，走满十六级就收手 */
    let mut at = pid as u32;
    for _ in 0..16 {
        let Some(&parent) = parent_of.get(&at) else { break };
        if !ancestors.insert(parent) {
            break;
        }
        at = parent;
    }
    ancestors
}
