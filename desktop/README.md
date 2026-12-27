# catUML 桌面端（xiao-desktop）

同一个内核的第二个产品。命令行版见仓库根目录，这里是 Tauri 桌面端。

## 开发

UI 的绝大部分不需要 Rust，在普通 Chrome 里写就行，全功能 HMR：

```bash
pnpm dev:server          # 仓库根，起内核，打印 {"xiao":"ready","port":N,"token":"…"}
cd desktop && pnpm dev   # 按打印出来的值打开 http://localhost:1420/?port=N&token=…
```

接壳验证再跑 `pnpm tauri dev`。**debug 构建里 Rust 直接跑 `src/server/main.ts`**
（tsx 现场转译），所以改内核源码立刻生效；release 里这条分支被 `cfg` 掉，只认随包的运行时。

## 打包

```bash
pnpm tauri build
```

`beforeBuildCommand` 依次跑 `pnpm build`（前端，含 `--mcp` 模式的 worker 页 mcp-worker.html）
与 `node scripts/prepare-runtime.mjs`。后者只剩一件事：把 VS Code 跳转扩展打成 vsix 摆进
`src-tauri/resources/editor/`，顺带清掉旧机器上残留的 `resources/runtime/`（node 内核时代的
遗产）——MCP 引擎已内置进壳（`src/mcp_server.rs` + 隐藏 WebView2 的 worker 页），
`bundle.resources` 也只剩 `{"resources/editor": "editor"}` 一个映射。

`tauri build` 跑完还会自动执行 `scripts/check-mcp.mjs`：对刚编出的 exe 以 `--mcp` 拉起，
initialize + tools/list 各握手一遍——装出去的包在用户机器上起不来 MCP 这类事故，当场拦在构建尾。

### NSIS 工具链要预先放好

首次打包时 Tauri 会去 GitHub 下 `nsis-3.11.zip` 与 `nsis_tauri_utils.dll`。它的 HTTP
客户端带全局超时，在慢网络下会以 `failed to bundle project: timeout: global` 收场。
**重试没用**——每次都会撞同一个超时（实测直连约 38 秒，超过它的阈值）。

手动放好即可跳过全部下载：Tauri 只检查目录存在、13 个必需文件齐全、以及那个 DLL 的 SHA1。

```bash
CACHE="$LOCALAPPDATA/tauri"
mkdir -p "$CACHE" && cd "$CACHE"

curl -L -C - --retry 6 \
  "https://github.com/tauri-apps/binary-releases/releases/download/nsis-3.11/nsis-3.11.zip" -o nsis.zip
sha1sum nsis.zip   # 应为 EF7FF767E5CBD9EDD22ADD3A32C9B8F4500BB10D
unzip -q nsis.zip && mv nsis-3.11 NSIS

mkdir -p NSIS/Plugins/x86-unicode/additional
curl -L -C - --retry 6 \
  "https://github.com/tauri-apps/nsis-tauri-utils/releases/download/nsis_tauri_utils-v0.5.3/nsis_tauri_utils.dll" \
  -o NSIS/Plugins/x86-unicode/additional/nsis_tauri_utils.dll
sha1sum NSIS/Plugins/x86-unicode/additional/nsis_tauri_utils.dll   # 应为 75197FEE3C6A814FE035788D1C34EAD39349B860
```

### 快捷方式与安装目录（nsis-hooks/hooks.nsh）

模板把快捷方式命名为 `${PRODUCTNAME}`（现在是 catUML）；安装目录与安装包文件名也由 productName 决定
（`%LOCALAPPDATA%\catUML`、`catUML_<版本>_x64-setup.exe`）。改 productName 等于换一个应用身份：
旧安装不会被覆盖，升级前先卸旧版；**数据目录不变**，仍在 `%LOCALAPPDATA%\catcodeai-uml`。

钩子里两处坑不变：include 位次早于 `!define PRODUCTNAME`，所以宏里能用 `${PRODUCTNAME}`、
`Function` 体里不能；完成页勾选框晚于 POSTINSTALL，桌面快捷方式只能等 `.onGUIEnd` 收。

### 改应用名（app.brand.json）

展示名只有一个来源：根目录 `app.brand.json` 的 `name`。

- `name`：窗口标题、安装包/快捷方式、MCP 服务名，可改
- `id`：数据目录、扩展 publisher、更新地址用的历史标识（`catcodeai-uml`），
  **不要跟着展示名改**——它被编译进已经装出去的客户端，改了会断老用户的数据与更新链
- `slug`：npm 包名这类只能小写的地方

改完跑 `pnpm brand:sync`：会更新 `desktop/src/brand.ts`、`src-tauri/src/brand.rs`、
`vscode-extension/brand.js`、三份 Tauri 配置、VSCode 清单与两个页面标题。
`pnpm brand:check` 只校验不写，发版脚本与 `pnpm tauri*` 在构建前都会跑同步/校验。

## 已知前提

浏览器工具用 `chromium.launch({ channel: "chrome" })`
（`src/tools/browserTools/utils/sharedBrowser.ts`），所以**目标机器要装 Google Chrome**，
或用 `XIAO_CHROME_PATH` 指定一个可执行文件。没装 Chrome 时其余功能不受影响，
只有浏览器类工具会失败。

## 诊断文件

每一轮对话回到可输入状态时（含工作流整段跑完或中途夭折），serve 层会把那一场
的上下文快照写进 **`desktop-tmp.json`**——sidecar 的 cwd 下：开发时是仓库根
（挨着 CLI 的 `tmp.json`），打包后是用户主目录。内容：sessionId、工作目录、
三段上下文各占多少 token、实测上下文长度、离压缩线多远，以及完整的消息原文。
主对话请求撞上限流/断线会带退避重试（5s/15s/30s，界面上有一行「N 秒后重试」），
重试也救不回来时，看这份文件就知道那一轮的上下文长什么样。

## 日志

**`%LOCALAPPDATA%\catcodeai-uml\logs\shell.log`**，一行一条。界面上的「打开日志」按钮
（内核没连上时在空态页，平时在设置卡里）直接开这个目录——出问题的那台机器上，
这份文件是唯一能带回来的东西。

要它是因为：release 的 GUI 进程没有控制台（`windows_subsystem = "windows"`），
`eprintln` 一个字出不来，**内核 stderr 继承过来也是同一个黑洞**。而内核崩在最开始的
import 上时，原因恰好只写在 stderr 里——「Dynamic require of "util" is not supported」
那一次就是因此查了一整圈。现在内核的 stdout 与 stderr 两路都有排空线程抄进这份文件。

记的是：壳启动（pid、exe 路径）→ 内核拿哪份 node、起的哪条命令 → 内核吐的每一行
→ 握手成功与否 → 失败时的 `tell` 文案（也就是界面上那一句）。Node 的获取过程整条都在：
走系统 PATH 还是缓存还是下载、每个镜像的成败与耗时、sha256 与 spawn 复验的结果。

单文件、追加写，**启动时截断到最近 2000 行**（长期使用不会无限膨胀）。时间戳是 UTC，
尾巴带 `Z`。握手行里带的令牌在写进日志前会被 `mask_token` 抹掉——日志会留在磁盘上、
还会被发出去给人看，而令牌是那一条命的口令。
## 运行时获取（Node 不再随包）

安装包不再携带 node.exe（省 ~80MB）。启动时按「系统 PATH 的 Node（>=20）→ 用户缓存 → 下载」获取：

- 缓存位置 `%LOCALAPPDATA%/catcodeai-uml/node/node-v22.18.0/`（版本入目录名，`.ok` 标记完整性）；NSIS 卸载不清这个目录，想彻底删需手动
- 下载源：npmmirror 优先、nodejs.org 兜底；zip 的 sha256 与官方 SHASUMS256.txt 一致
- 下载进度经 `xiao:node` 事件递进界面（Welcome 显示百分比进度条）；失败复用 supervise 退避，三次后 dead 文案提示手动去官网安装 Node
- 每一步都写进 [日志](#日志)：走了哪条路、每个镜像的成败与耗时、校验与复验的结果
- 单次**读**超时 60 秒（只收不发的连接会让下载永远停着，界面不动、日志空白、退避也轮不到）
- **首次启动需联网**（除非本机已有 Node >= 20）；缓存一次后永久离线可用

### 一个只在新 Node 上发作的坑（别删 `sidecar::plain`）

Tauri 的 `app.path().resolve(…, BaseDirectory::Resource)` 走 canonicalize，Windows 上给出的是
verbatim 路径 `\\?\E:\…`。**Node 24 的 realpath 认不了它**——模块加载时 ToRealPath 把它拆成
`E:` 去 lstat，直接 `Error: EISDIR: illegal operation on a directory, lstat 'E:'` 起不来；
Node 22.18.0 两种路径都收。

于是**复用系统 Node 那条路比下载那条脆**：本机 Node 越新越会踩，随包下载的 22.18.0 反而没事
——「压根没装 Node」的机器倒不会遇到。`sidecar::plain` 去掉前缀就是全部的解。删掉那个调用后
**在装着 Node 22 的开发机上测不出来**，只有 Node 24+ 的机器会坏。

## 应用内自动更新

**只在启动时查一次**：没有 6 秒等待，也不每刻钟轮询。查到新版先弹更新弹窗，
用户点「立即更新」后才开始下载，弹窗里显示进度；下完立即安装并重启。
点「稍后」收起弹窗，顶栏留一枚「新版本 vX 可更新」，下次点它再开。

| 更新弹窗 / 顶栏标记 | 什么时候出现 | 里面是 |
|---|---|---|
| 发现新版本 v0.1.1 | 启动时查到新版，弹窗自动打开 | 更新说明 + [稍后] / [立即更新] |
| 正在下载 v0.1.1（42%） | 用户点了更新 | 进度条 + [收起]（收起不停） |
| 更新到 v0.1.1 没成功 · 点此查看 | 安装器出错 | 原因 + [稍后] / [重试安装] |
| 已更新到 v0.1.1 · 看看改了什么 | 更新完第一次打开 | 这一版的更新说明 + [知道了] |

- 最后一种靠 `localStorage` 的 `xiao.update.seenVersion` 记「看过了」，点过「知道了」就不再出现
- **首次运行不算更新**：`seenVersion` 还空着的时候当场补记当前版本，不冒这枚标记——
  否则每个人装完第一次打开都会以为刚刚升级过
- 检查中、已是最新不冒头；下载失败退回「可更新」弹窗，直接点「重新下载」
- 安装失败时字节还在内存里，点「重试安装」不用重新下载
- 装的是 NSIS 的 `/P`（passive）模式：一条进度条走完，不问下一步（`basicUi` 会弹完整向导，
  与应用自己那枚标记重复；`quiet` 则一点反馈都没有）

更新说明只有一处来源：仓库根的 [CHANGELOG.md](../CHANGELOG.md)。发版脚本把那一段抄进
`latest.json`，安装包里的应用用 `include_str!` 读同一份文件——所以离线也显示得出，两边也不会漂。

### 它怎么走通的

```
应用启动
        ↓
Rust 拉 latest.json（地址来自 tauri.conf.json 的 plugins.updater.endpoints）
        ↓  版本比本地新 → 状态落 available，前端弹出更新框
用户点「立即更新」
        ↓
后台下载并验签（minisign），进度经 xiao:update 事件进弹窗
        ↓  下好立即 install() 拉起 NSIS → 本进程退出 → 安装器 /R 自己启回来
```

### 仓库怎么分

- **源码仓（私有）**：`catcodeai-uml`，`origin` 指向它；代码、版本提交与标签都在这儿
- **发行仓（公开）**：`xiaoAgent`，只有 `latest.json` 与各版本的发行版附件；更新器匿名读它
- 发版脚本按这条分工走：发行版与清单只进发行仓，`git push` 只进源码仓

几处值得记住的设计：

- **端点是常量**：`src-tauri/src/updater.rs` 的 `MANIFEST` 与 `tauri.conf.json` 的
  `plugins.updater.endpoints` 必须是同一份（发版脚本会断言），因为它被编译进每一个已经装出去的
  客户端——改了等于旧客户端全体失联。**发行仓的名字同理不能改**，它就在那条地址里
- **运行时给端点补 `?t=<unix_ms>`**：Gitee 的 raw 走 CDN，刚发出去的清单可能被旧响应挡住一会儿，
  补一个每次都不同的查询串就绕开了
- **整条链都在 Rust 里，capabilities 一行没改**：没有给网页授予任何 `updater:*` 权限，
  网页侧够不到这条 IPC，只能通过两个自定义命令（`update_status` / `install_update`）
  看它、点它。与 `xiao:node` 那条路同构：后台跑、发事件、页面补水
- **不落盘**：验签在 `download()` 那一步就完成了，验不过的字节没有走到 `install()` 的机会，
  所以那一份字节一直攥在内存里，不在磁盘上多留一份可被替换的东西
- **没有「装完再重启」那一步**：Windows 上 `install()` 拉起安装器之后自己就 `exit` 了，
  重启由安装器的 `/R` 完成，写 `app.restart()` 也是死代码

`latest.json`（源仓根只留一份记录；线上那份由发版脚本写进公开发行仓）：

```json
{
  "version": "0.1.1",
  "notes": "<CHANGELOG 里 0.1.1 那一段>",
  "pub_date": "2026-10-06T12:00:00.000Z",
  "platforms": {
    "windows-x86_64": {
      "signature": "<安装包 .sig 文件的内容>",
      "url": "https://gitee.com/lxa-LXA/xiaoAgent/releases/download/v0.1.1/catUML_0.1.1_x64-setup.exe"
    }
  }
}
```

`signature` 是**文件内容**，不是路径。`url` 指向 Gitee 发行版的附件——匿名可下载（实测 2MB/s+），
但那个 CDN 忽略 Range，没有断点续传；更新包本来也是一次性下完的，无所谓。
`requireSignedVersion`（防止「新版号 + 旧包」的降级攻击）**故意没开**：它要求 `.sig` 的可信注释里
带着版本号，而 tauri-cli 2.11.4 只写 `timestamp` 与 `file`——实测产物解出来是
`timestamp:1791288369\tfile:catcodeai-uml_0.1.0_x64-setup.exe`，一个 `version:` 都没有，
开了会让所有更新都以「签名没带版本」被拒。

### 本地联调（不发版，验整条链）

`XIAO_UPDATE_URL` 覆盖清单地址（`updater.rs` 的 `manifest_url()`），可以指到 `python -m http.server` 上摆的
那份手写清单，把「查 → 弹更新框 → 下载进度 → 安装 → 重启 → 已更新」整条走一遍。两处要注意：

- **release 构建只收 https 端点**（`update.endpoints()` 会当场否掉 http），所以要在
  `tauri.conf.json` 里临时加 `"dangerousInsecureTransportProtocol": true`。**发版前必须删**——
  留着等于允许别人拿明文换掉你的更新包，发版脚本会为此中止
- 装的旧版得是真装上去的那一版（检查与安装都在壳里跑，浏览器里 `tauriCore()` 是 null，
  `update_status` / `install_update` 点了是安静的 no-op）

### 签名密钥

更新包用 minisign 私钥签名，客户端拿公钥验。**私钥在仓库外**：
`%USERPROFILE%\.tauri\catcodeai-uml.key`（公钥是旁边的 `.pub`，它的内容填进 `tauri.conf.json` 的
`plugins.updater.pubkey`，填的是公钥本身而不是路径）。

```bash
cd desktop
pnpm tauri signer generate -w "$USERPROFILE/.tauri/catcodeai-uml.key" -p <口令>
```

- **丢了 = 所有已装出去的客户端永久停在旧版**，只能让大家再手动装一次。生成后立刻备份到
  密码管理器，外加一份离线介质
- **泄了 = 任何人都能给你的用户推一个「签名有效」的更新包。** 所以它在仓库外、`.gitignore`
  里有 `*.key` 兜底、发版脚本还要跑一遍前置断言（在不在仓库里、有没有被 git 跟踪）
- 换密钥等于换身份：公钥一变，旧客户端会以「签名不对」拒掉**所有**新版本。真要换，
  先用旧密钥把过渡版发出去，让新旧两版并存一两轮

生成时不给 `-p`（配 `--ci`）就是空口令，发版脚本对两种都认：有口令就设
`TAURI_SIGNING_PRIVATE_KEY_PASSWORD`，没有就不设。口令缺省时发版脚本会带 `CI=true`——
不带的话 CLI 会去问 stdin，在脚本里就是永远等下去。

### 发版

```bash
cd desktop
GITEE_TOKEN=… TAURI_SIGNING_PRIVATE_KEY="$USERPROFILE/.tauri/catcodeai-uml.key" pnpm release 0.1.1
```

一条命令走完：改四处版本号（`package.json` / `tauri.conf.json` / `Cargo.toml` / `Cargo.lock` 里
`xiao-desktop` 那一条）→ 构建并签名 → 把发行版附件传进**公开发行仓** → 把 `latest.json`
写进同一个发行仓 → 提交 + 打标签 + 推**私有源码仓**。
**根 `package.json` 不动**——那是内核 `catuml@0.2.1`，与桌面端是两条产品线。

两个仓靠 `origin` 与脚本里的 `OWNER/REPO` 分工。改名或换仓之后，**先确认 `origin` 指向私有源码仓**：
指错的话下一次 `git push` 会把源码推进公开的发行仓。

- `CHANGELOG.md` 里没有 `## [0.1.1]` 那一段就当场停下（逼人写更新说明，这正是要的效果）
- 找不到 `.sig` 也停下：签名被静默关掉时发出去，所有客户端都会拒掉这一版
- `--publish-current` 允许版本号与当前相同（第一次发版用）；`--skip-build` 拿上一次的产物接着走
  （构建崩了重跑）；`--skip-upload` 只走本地那一段、不碰 Gitee（演练用）
- 发完在装着旧版的那台机器上开一次应用，启动时会弹出更新框，点「立即更新」后下载安装

**开了签名之后，没带密钥的 `pnpm tauri build` 会失败**。本地随便构建一个不带更新器的包用
`pnpm tauri:build:unsigned`——**发版绝不能用它**（那个包没有 `.sig`）。

**首次装带更新器的这一版得手动来一次**（同版本覆盖安装即可）。`0.1.0` 之前发出去的包里没有更新器，
那台机器上只能手动装一次 `0.1.0`，从那以后才轮到自动更新接手。

**迁移提示**：productName 已从 `catcodeai-uml` 改为 `catUML`，旧安装不会被覆盖——升级前请先卸载旧版。数据目录仍是 `%LOCALAPPDATA%\catcodeai-uml`，设置与索引都还在。
