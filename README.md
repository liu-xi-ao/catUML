# catUML

**简体中文** | [English](README.en.md)

**让 AI 画 UML，画得准，还改得动。**

给智能体用的本地 MCP 服务 + 桌面图库：一句需求画出自动布局、自动走线的 UML 图；画完还能拖拽手改、当场校验、从图一键跳回代码。

使用教程：<https://catcodeai.com/tutorial.html>

## 先看效果

活动图 · 交错复杂流程。左边是默认样式，右边只换了样式——泳道、分支、汇合的位置一处没动，布局走线由引擎自动完成。

<table>
  <tr>
    <td width="50%"><img src="https://catcodeai.com/assets/styles/activity-default.webp" alt="活动图默认样式" /></td>
    <td width="50%"><img src="https://catcodeai.com/assets/styles/activity-custom.webp" alt="活动图自定义样式" /></td>
  </tr>
</table>

## 为什么用它

- **说一句话，图就出来**：接上 MCP，让 Claude Code / Codex 直接画图、改图，不用手写语法、不用调坐标。
- **自动布局，连线不打架**：正交／八向走线，节点与线条互相避让，类图、顺序图、活动图、用例图、流程图、ER 图都开箱即用。
- **好看到能进文档**：配色、字体、线型、圆角、阴影可自定义，同一张图随手换风格；导出 PNG / SVG / WebP，还能转 PowerDesigner `.oom`。
- **画完不是终点**：拖节点、拖泳道、改文字、增删连线，撤回自由，并且所有的图形编辑会精准更新到 JSON；静态检查与约束校验实时挑毛病，并高亮到图上的具体元素。
![实时静态校验](https://catcodeai.com/assets/check/manual-edit-error.webp)
- **图和代码对得上**：画图时记下代码依据，代码改了能体检出位移、失效；在 VS Code 里点一下「在图里看」，直接定位到图上的元素。
- **数据在自己电脑上**：本地桌面应用，`.xiao` 文件存本地，不绑定在线账号。

## 支持图种

类图 · 用例图（含 ER 图）· 顺序图 · 活动图 · 流程图

## 快速开始

1. **下载安装**：[Gitee Releases](https://gitee.com/lxa-LXA/cat-uml/releases) 或 [GitHub Releases](https://github.com/liu-xi-ao/catUML/releases)，拿到 `catUML_<版本>_x64-setup.exe` 双击安装（Windows 10 / 11）。
2. **开始画图**：对 Claude Code 说「用 catUML 画一张订单系统的类图」，`.xiao` 文件自动落在项目里，打开桌面端即可查看、手改、导出。

内置十个 MCP 工具：`renderUseCase`、`renderClassDiagram`、`renderSequenceDiagram`、`renderActivityDiagram`、`renderFlowchart`、`renderErDiagram`、`deliver`、`checkUml`、`readUml`、`editUml`。

## 从源码构建 exe（Windows x64）

### 环境准备

- Node.js >= 20、pnpm
- Rust 工具链（>= 1.77.2，MSVC 目标）与 C++ 生成工具
- WebView2 Runtime（Windows 11 自带）
- 首次打包需联网下载 NSIS 工具链；网络慢时按 [desktop/README.md](desktop/README.md) 里的「NSIS 工具链要预先放好」手动放入缓存

### 本地构建

```bash
pnpm install          # 在仓库根执行一次，覆盖根与 desktop
cd desktop
pnpm tauri:build:unsigned
```

产物：

- 可执行程序：`desktop/src-tauri/target/release/xiao-desktop.exe`
- NSIS 安装包：`desktop/src-tauri/target/release/bundle/nsis/catUML_<版本>_x64-setup.exe`

构建前会自动同步品牌、构建前端、编译 `.xiao` 图标处理器并打包 VS Code 跳转扩展；构建完成后自动对刚编出的 exe 做一次 MCP 冒烟自检（`--mcp` 握手 + 十个工具 + 真画一张图）。

#### 如果您觉得好用的话，就不要吝啬您的小星星喔！💕