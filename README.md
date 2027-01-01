# catUML

**English** | [简体中文](README.zh-CN.md)

**Let AI draw UML — accurately, and editable.**

A local MCP service + desktop diagram studio for AI agents: describe what you want and get an auto-laid-out, auto-routed UML diagram; then drag to refine, validate on the spot, and jump from diagram back to code.

Tutorial: <https://catcodeai.com/tutorial.html>

## Preview

Activity diagram · tangled workflow. Left is the default style, right has only the style changed — lanes, branches and merges stay exactly where they were; layout and routing are handled by the engine.

<table>
  <tr>
    <td width="50%"><img src="https://catcodeai.com/assets/styles/activity-default.webp" alt="Activity diagram, default style" /></td>
    <td width="50%"><img src="https://catcodeai.com/assets/styles/activity-custom.webp" alt="Activity diagram, custom style" /></td>
  </tr>
</table>

## Why catUML

- **A sentence, a diagram**: connect MCP and let Claude Code / Codex draw and edit diagrams directly — no hand-written syntax, no coordinate tuning.
- **Auto layout, no colliding edges**: orthogonal / 8-direction routing with nodes and lines avoiding each other; class, sequence, activity, use case, flowchart and ER diagrams all work out of the box.
- **Looks good enough for docs**: customize colors, fonts, line styles, corner radius and shadows — restyle the same diagram at will; export to PNG / SVG / WebP, or convert to PowerDesigner `.oom`.
- **Drawing is not the end**: drag nodes and lanes, edit text, add or remove edges, undo freely — and every visual edit is written back into the JSON precisely; static checks and constraint validation flag problems in real time and highlight the exact element on the diagram.
![Real-time static validation](https://catcodeai.com/assets/check/manual-edit-error.webp)
- **Diagram and code stay in sync**: code references recorded while drawing are checked when code changes to detect drift or breakage; click "View in Diagram" in VS Code to locate the element directly.
- **Your data stays on your machine**: a local desktop app; `.xiao` files are stored locally, no online account required.

## Supported diagram types

Class · Use Case (incl. ER) · Sequence · Activity · Flowchart

## Quick Start

1. **Download and install**: grab the installer from [Gitee Releases](https://gitee.com/lxa-LXA/cat-uml/releases) or [GitHub Releases](https://github.com/liu-xi-ao/catUML/releases), then double-click `catUML_<version>_x64-setup.exe` (Windows 10 / 11).
2. **Start drawing**: tell Claude Code "draw a class diagram of the order system with catUML"; the `.xiao` file lands in your project automatically — open the desktop app to view, edit and export.

Ten built-in MCP tools: `renderUseCase`, `renderClassDiagram`, `renderSequenceDiagram`, `renderActivityDiagram`, `renderFlowchart`, `renderErDiagram`, `deliver`, `checkUml`, `readUml`, `editUml`.

## Build exe from source (Windows x64)

### Prerequisites

- Node.js >= 20, pnpm
- Rust toolchain (>= 1.77.2, MSVC target) and C++ build tools
- WebView2 Runtime (bundled with Windows 11)
- The first build downloads the NSIS toolchain online; on a slow network, place it manually into the cache as described in "NSIS 工具链要预先放好" in [desktop/README.md](desktop/README.md)

### Local build

```bash
pnpm install          # run once at the repo root, covers root and desktop
cd desktop
pnpm tauri:build:unsigned
```

Artifacts:

- Executable: `desktop/src-tauri/target/release/xiao-desktop.exe`
- NSIS installer: `desktop/src-tauri/target/release/bundle/nsis/catUML_<version>_x64-setup.exe`

Before building it automatically syncs branding, builds the frontend, compiles the `.xiao` icon processor and packages the VS Code jump extension; after building it runs an MCP smoke test against the freshly built exe (`--mcp` handshake + ten tools + actually drawing a diagram).

#### If you find it useful, don't be shy with your stars! 💕
