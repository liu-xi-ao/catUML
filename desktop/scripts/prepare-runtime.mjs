/*
 * 打包前的资源准备。从前这里还现构建 MCP 服务器（mcp.js + renderer.js + 真实 node_modules）
 * 摆进 resources/runtime/——协议层已移进 Tauri 壳（src-tauri/src/mcp_server.rs）、工具逻辑
 * 住进隐藏 WebView2 的 worker 页（随前端一起进 dist/），node 那条链整体退役：
 * 现在只剩三件事——编译 .xiao 图标处理器连同各图种图标进 resources/icon-handler/，
 * 把 VS Code 跳转扩展打成 vsix 摆进 resources/editor/，清掉旧机器上残留的
 * resources/runtime/（跑过旧版打包的机器上有 34MB 在那躺着，不清就会照旧进安装包）。
 *
 * 两处都得现做：DLL 与 ico 是同一个目录里互相找的，改了图种对应或换了脸却没重跑，
 * 装出去的就是上一版的样子，从现象看不出是打包漏的。
 */

import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, rmdirSync, statSync, unlinkSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

import { writeKindIcons } from './kind-icons.mjs';

/** 同一个动作隔一会儿再来，直到成功或用完次数。刚写完的 vsix 会被杀毒/索引服务攥住
    一小会儿：stat 报 EACCES、unlink 报 EPERM，一次没成不代表东西不在
    @param attempt 返回 true 算成功；抛错或返回 false 都只算这一轮没成
    @returns 是否成功 */
function retry(attempt, times = 10, gap = 60) {
    for (let round = 0; round < times; round++) {
        try { if (attempt()) return true; } catch { /* 锁着，下一轮再试 */ }
        if (round < times - 1) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, gap);
    }
    return false;
}

/** 删一个文件，不存在就算了。不走 rmSync：这台机器的 Node 24.9.0 对非 ASCII 路径
    （仓库就在「前端进阶」下）的 fs.rmSync 会静默不动——正常返回、文件还在 */
const rmFile = (at) => retry(() => {
    try { unlinkSync(at); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    return true;
});

/** 自底向上删一棵树，返回删掉的字节数。走的还是同一个非 ASCII 路径，理由同 rmFile */
function removeTree(at) {
    const info = statSync(at);
    if (!info.isDirectory()) { rmFile(at); return info.size; }
    let freed = 0;
    for (const name of readdirSync(at)) freed += removeTree(join(at, name));
    try { rmdirSync(at); } catch { /* 没删空就留着 */ }
    return freed;
}

const here = dirname(fileURLToPath(import.meta.url));
const editor = resolve(here, '..', 'src-tauri', 'resources', 'editor');
const runtime = resolve(here, '..', 'src-tauri', 'resources', 'runtime');
const iconHandler = resolve(here, '..', 'src-tauri', 'resources', 'icon-handler');

/** 图标处理器的 Rust 工程：单独一个 cdylib crate，与壳同层，壳的 release 开了 strip 带不了它 */
const HANDLER_SRC = resolve(here, '..', 'icon-handler');

/** 跳转扩展的源目录：extname 那套打包清单（package.json / extension.js / icon.png）都在里面 */
const EXT_SRC = resolve(here, '..', '..', 'vscode-extension');

buildIconHandler();
packageExtension();
pruneStaleRuntime();
console.log('资源就绪：icon-handler/（.xiao 分图种图标）、editor/（跳转扩展）');

/**
 * 编译图标处理器，连同六张图种 ico 摆进 resources/icon-handler/。
 *
 * 资源管理器按 `<ProgID>\shellex\IconHandler` 里记的 CLSID 加载这个 DLL，DLL 再按
 * 容器内的图种去同目录取 ico——两者必须并排，目录整个由 tauri.conf.json 的 resources
 * 带进安装包。这里直接 cargo build：产物只当数据被拷走，不涉及 devUrl 那套嵌入。
 */
function buildIconHandler() {
    execFileSync('cargo', ['build', '--release'], { cwd: HANDLER_SRC, stdio: 'inherit' });

    const built = join(HANDLER_SRC, 'target', 'release', 'xiao_icon_handler.dll');
    if (!existsSync(built)) {
        console.error('\n✗ 图标处理器没编出来：target/release/xiao_icon_handler.dll 不在。\n');
        process.exit(1);
    }

    mkdirSync(iconHandler, { recursive: true });
    copyFileSync(built, join(iconHandler, 'xiao-icon-handler.dll'));
    writeKindIcons(iconHandler);
    console.log('图标处理器就绪：icon-handler/（DLL + 各图种图标）');
}

/**
 * 把 vscode-extension/ 打成 vsix 摆进 resources/editor/。
 *
 * 「连接 VS Code」按钮装的就是这一份。**必须现打**：手工跑一次 vsce 留下的那个
 * vsix 是死件，改了 extension.js 忘了重打，装出去的就是上一版代码——而表现是
 * 「点图跳不对」，从现象看不出是打包漏的。
 *
 * 名字里带版本号，Rust 那边按后缀扫目录、不认死名字（见 jump.rs 的 vsix_path）；
 * 新版打完顺手把旧版删掉，免得 resources 里堆一串。
 */
function packageExtension() {
    const pkg = JSON.parse(readFileSync(join(EXT_SRC, 'package.json'), 'utf8'));
    const name = `${pkg.name}-${pkg.version}.vsix`;
    mkdirSync(editor, { recursive: true });
    for (const file of readdirSync(editor)) {
        if (file.endsWith('.vsix')) rmFile(join(editor, file));
    }
    execFileSync('npx', ['--yes', 'vsce', 'package', '--allow-missing-repository', '--skip-license', '--out', join(editor, name)], {
        cwd: EXT_SRC, stdio: 'inherit', shell: true,
    });
    /* 认「真有这个文件、且不是 0 字节」，不认 existsSync 的一次结果：刚写完那一刻
       文件可能正被扫描器独占，stat 报 EACCES 会被当成不存在，白拦一次发版 */
    const target = join(editor, name);
    if (!retry(() => statSync(target).size > 0)) {
        console.error(`\n✗ 扩展没打出来：${name} 不在 resources/editor/ 下（目录里现在是：${readdirSync(editor).join('、') || '空'}）。\n`);
        process.exit(1);
    }
    console.log(`跳转扩展就绪：editor/${name}`);
}

/**
 * 清掉历史遗留的 resources/runtime/（node 内核时代的 mcp.js + node_modules）。
 * 幂等：没有就是空操作——新机器上这份目录根本不会再被造出来
 */
function pruneStaleRuntime() {
    if (!existsSync(runtime)) return;
    const freed = removeTree(runtime);
    try { rmSync(runtime, { recursive: true, force: true }); } catch { /* 兜一道：非 ASCII 路径的 rmdir 偶发留壳 */ }
    console.log(`清掉退役的 runtime/（省 ${(freed / 1048576).toFixed(1)} MB）`);
}
