//! 资源管理器里 .xiao 的图标：按容器内记的图种挑一张
//!
//! 扩展名那一格（DefaultIcon）只能挂一张图，按文件挑图标就得走 shell 扩展：
//! 安装时在 `<ProgID>\shellex\IconHandler` 记下本 DLL 的 CLSID，资源管理器便先
//! `IPersistFile::Load` 交出文件路径，再问 `IExtractIconW` 要图标位置。
//!
//! .xiao 是浏览器 `CompressionStream('gzip')` 写的 JSON，壳从不解析它——这里是第一个
//! 原生读它的：只取 `meta.kind`，认不出（坏文件或已下线的图种）就落回猫脸

use std::ffi::c_void;
use std::io::Read;
use std::os::windows::ffi::OsStrExt;
use std::path::{Path, PathBuf};
use std::ptr;
use std::sync::Mutex;

use flate2::read::GzDecoder;
use windows::core::{implement, Error, GUID, HRESULT, PCWSTR, PWSTR, Ref, BOOL, IUnknown};
use windows::Win32::Foundation::{
    CLASS_E_CLASSNOTAVAILABLE, CLASS_E_NOAGGREGATION, E_FAIL, E_NOTIMPL, E_POINTER, HMODULE, S_FALSE,
};
use windows::Win32::System::Com::{IClassFactory, IClassFactory_Impl, IPersistFile, IPersistFile_Impl, IPersist_Impl, STGM};
use windows::Win32::System::LibraryLoader::{
    GetModuleFileNameW, GetModuleHandleExW, GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS,
    GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
};
use windows::Win32::UI::Shell::{IExtractIconW, IExtractIconW_Impl, SHDefExtractIconW, GIL_DONTCACHE};
use windows::Win32::UI::WindowsAndMessaging::HICON;

/// 本图标处理器的类 ID。安装脚本 hooks.nsh 里那串 GUID 必须跟它一字不差
const CLSID_HANDLER: GUID = GUID::from_u128(0x8f2e4a71_3d55_4b0c_9e21_6c7d1a0b5e34);

/// 图种 → 随包的那张 ico（都摆在 DLL 旁边，由 prepare-runtime.mjs 从 assets/ 缩放生成）。
/// 每张脸认一种：类图得先想，时序绕得尴尬，活动图走得顺，流程图画着就睡着了，
/// 用例教人意外，ER 一改就想哭。认不出的落回猫脸
fn icon_name(kind: &str) -> &'static str {
    match kind {
        "class" => "xiao-kind-class.ico",
        "sequence" => "xiao-kind-sequence.ico",
        "activity" => "xiao-kind-activity.ico",
        "flow" => "xiao-kind-flow.ico",
        "usecase" => "xiao-kind-usecase.ico",
        "er" => "xiao-kind-er.ico",
        _ => "xiao-kind-default.ico",
    }
}

/* ---- 图种：读容器 ---- */

/// 解压上限。正经容器 1–200KB（meta 在最前），给到 4MB 绰绰有余；
/// 而本 DLL 跑在资源管理器进程里，撞上一个解压炸弹就是一整棵 shell 跟着陪葬
const MAX_UNPACKED: u64 = 4 << 20;

/**
 * 从 .xiao 容器里取出 meta.kind（gzip 包着的 JSON）
 * @param walker 交给 gzip 解压的容器文件
 * @returns 图种字符串；文件打不开、不是 gzip、没有 meta.kind 都返回 None
 */
fn read_kind(walker: std::fs::File) -> Option<String> {
    let unpacked = GzDecoder::new(walker).take(MAX_UNPACKED);
    let text = serde_json::from_reader::<_, serde_json::Value>(unpacked).ok()?;
    text.get("meta")?.get("kind")?.as_str().map(str::to_owned)
}

/* ---- 图标位置：DLL 旁的那张 ---- */

/** 一个只用来取本模块地址的标号：GetModuleHandleExW 认的是地址，不是模块名 */
fn module_anchor() {}

/**
 * 本 DLL 所在目录。图标跟着 DLL 走，取图标时不碰注册表
 * @returns 目录路径；探到模块句柄却没拿到长短时返回 None
 */
fn module_dir() -> Option<PathBuf> {
    let anchor = module_anchor as fn() as *const u16;
    let mut module = HMODULE::default();
    unsafe {
        GetModuleHandleExW(
            GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
            PCWSTR(anchor),
            &mut module,
        )
        .ok()?;
    }

    let mut path = vec![0u16; 1024];
    let len = unsafe { GetModuleFileNameW(Some(module), &mut path) } as usize;
    if len == 0 || len >= path.len() {
        return None;
    }
    PathBuf::from(String::from_utf16_lossy(&path[..len])).parent().map(Path::to_path_buf)
}

/** @param file 要拷给 shell 的路径 @returns 带结尾 0 的宽字符串 */
fn to_wide(file: &Path) -> Vec<u16> {
    file.as_os_str().encode_wide().chain(std::iter::once(0)).collect()
}

/* ---- COM 对象 ---- */

/// 图标的提供者：shell 先 Load 路径，再来问图标
#[implement(IPersistFile, IExtractIconW)]
struct IconHandler {
    /// Load 交来的 .xiao 路径。问图标之前必到，没到就交不出东西
    path: Mutex<Option<PathBuf>>,
}

impl IconHandler {
    /**
     * 按路径里的图种挑出那张 ico 的完整路径
     * @returns 路径；没 Load 过、文件坏了、图标不在包里都返回 None（shell 落回 DefaultIcon）
     */
    fn icon_file(&self) -> Option<PathBuf> {
        let file = self.path.lock().ok()?.clone()?;
        let name = icon_name(&read_kind(std::fs::File::open(file).ok()?)?);
        let candidate = module_dir()?.join(name);
        candidate.exists().then_some(candidate)
    }
}

impl IPersist_Impl for IconHandler_Impl {
    /** @returns 本处理器的 CLSID（shell 用它核对象身份） */
    fn GetClassID(&self) -> windows::core::Result<GUID> {
        Ok(CLSID_HANDLER)
    }
}

impl IPersistFile_Impl for IconHandler_Impl {
    /** 只读不写，永远不脏 */
    fn IsDirty(&self) -> HRESULT {
        S_FALSE
    }

    /**
     * 记住要问图标的那个文件
     * @param pszfilename 资源管理器给的 .xiao 路径
     * @returns 始终成功；路径不是合法宽字符就算了（问图标时落回 DefaultIcon）
     */
    fn Load(&self, pszfilename: &PCWSTR, _dwmode: STGM) -> windows::core::Result<()> {
        let file = unsafe { pszfilename.to_string() }.unwrap_or_default();
        if let Ok(mut slot) = self.path.lock() {
            *slot = (!file.is_empty()).then(|| PathBuf::from(file));
        }
        Ok(())
    }

    /** 图标处理器没有可写的状态 @returns 始终成功 */
    fn Save(&self, _pszfilename: &PCWSTR, _fremember: BOOL) -> windows::core::Result<()> {
        Ok(())
    }

    /** 配合 Save 的收尾，无状态可谈 @returns 始终成功 */
    fn SaveCompleted(&self, _pszfilename: &PCWSTR) -> windows::core::Result<()> {
        Ok(())
    }

    /** 没有「当前文件」这个概念；不给，shell 就只走 Load 那条路 */
    fn GetCurFile(&self) -> windows::core::Result<PWSTR> {
        Err(Error::from_hresult(E_NOTIMPL))
    }
}

impl IExtractIconW_Impl for IconHandler_Impl {
    /**
     * 把图标所指的文件名写进 shell 给的缓冲
     * @param psziconfile 输出缓冲 @param cchmax 缓冲能放几个宽字符（含结尾 0）
     * @param piindex 输出：图标在文件里的序号 @param pwflags 输出：取图方式
     * @returns 缓冲不够或挑不出图标时失败，shell 便落回 DefaultIcon 那张
     */
    fn GetIconLocation(&self, _uflags: u32, psziconfile: PWSTR, cchmax: u32, piindex: *mut i32, pwflags: *mut u32) -> windows::core::Result<()> {
        let wide = to_wide(&self.icon_file().ok_or_else(|| Error::from_hresult(E_FAIL))?);
        if psziconfile.is_null() || wide.len() > cchmax as usize {
            return Err(Error::from_hresult(E_FAIL));
        }

        unsafe {
            ptr::copy_nonoverlapping(wide.as_ptr(), psziconfile.0, wide.len());
            *piindex = 0;
            // 图种会被改：不让 shell 长期缓存，否则改完还是旧脸
            *pwflags = GIL_DONTCACHE;
        }
        Ok(())
    }

    /**
     * 直接交出位图。只在 shell 不走文件名那条路时调用，走的是同一张 ico
     * @param phiconlarge 输出大图标 @param phiconsmall 输出小图标 @param niconsize 大图标边长
     * @returns 两个输出都为空、或取图标失败时返回失败
     */
    fn Extract(&self, _pszfile: &PCWSTR, niconindex: u32, phiconlarge: *mut HICON, phiconsmall: *mut HICON, niconsize: u32) -> windows::core::Result<()> {
        let large = (!phiconlarge.is_null()).then_some(phiconlarge);
        let small = (!phiconsmall.is_null()).then_some(phiconsmall);
        if large.is_none() && small.is_none() {
            return Err(Error::from_hresult(E_FAIL));
        }

        let wide = to_wide(&self.icon_file().ok_or_else(|| Error::from_hresult(E_FAIL))?);
        unsafe { SHDefExtractIconW(PCWSTR(wide.as_ptr()), niconindex as i32, 0, large, small, niconsize) }.ok()
    }
}

/// 类工厂：shell 拿 CLSID 进来，要一个能 Load 路径、能报图标位置的对象
#[implement(IClassFactory)]
struct Factory;

impl IClassFactory_Impl for Factory_Impl {
    /**
     * 建一个全新的处理器对象（每个文件各一个，路径互不干扰）
     * @param punkouter 聚合用的外层对象，本实现不支持 @param riid 想要的接口 @param ppvobject 输出的接口指针
     * @returns 要不到那个接口即失败
     */
    fn CreateInstance(&self, punkouter: Ref<'_, IUnknown>, riid: *const GUID, ppvobject: *mut *mut c_void) -> windows::core::Result<()> {
        if ppvobject.is_null() || riid.is_null() {
            return Err(Error::from_hresult(E_POINTER));
        }
        unsafe { *ppvobject = ptr::null_mut() };
        if !punkouter.is_null() {
            return Err(Error::from_hresult(CLASS_E_NOAGGREGATION));
        }

        let handler: IUnknown = IconHandler { path: Mutex::new(None) }.into();
        unsafe { windows::core::Interface::query(&handler, riid, ppvobject) }.ok()
    }

    /** 没有跨调用要守的东西 @returns 始终成功 */
    fn LockServer(&self, _flock: BOOL) -> windows::core::Result<()> {
        Ok(())
    }
}

/* ---- 导出的入口 ---- */

/**
 * 按 CLSID 交出类工厂。资源管理器靠它认出 `<ProgID>\shellex\IconHandler` 里那个 GUID
 * @param rclsid 求的类 @param riid 想要的接口 @param ppvobject 输出
 * @returns 不是本处理器、或要不到那个接口即失败
 */
#[no_mangle]
pub extern "system" fn DllGetClassObject(rclsid: *const GUID, riid: *const GUID, ppvobject: *mut *mut c_void) -> HRESULT {
    if ppvobject.is_null() || rclsid.is_null() || riid.is_null() {
        return E_POINTER;
    }
    unsafe { *ppvobject = ptr::null_mut() };
    if unsafe { *rclsid } != CLSID_HANDLER {
        return CLASS_E_CLASSNOTAVAILABLE;
    }

    let factory: IClassFactory = Factory.into();
    unsafe { windows::core::Interface::query(&factory, riid, ppvobject) }
}

/** 从不持有跨调用状态，干脆不卸：回 S_FALSE 让 shell 留着本 DLL @returns 恒为 S_FALSE */
#[no_mangle]
pub extern "system" fn DllCanUnloadNow() -> HRESULT {
    S_FALSE
}
