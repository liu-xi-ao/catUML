import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

/**
 * 手写递归删除：这台机器的 Node 24.9.0 对非 ASCII 路径（仓库在「前端进阶」下）的
 * fs.rmSync 会**静默不动**——正常返回、文件还在，vite 自带的清空 outDir 因此从未
 * 生效过。unlinkSync / rmdirSync 不受影响，就按「先清空再摘目录」自底向上删。
 * @param at 要删的文件或目录
 */
function rmTree(at: string): void {
    if (!fs.existsSync(at)) return;   // 不存在即已删完
    if (!fs.lstatSync(at).isDirectory()) { fs.unlinkSync(at); return; }   // 文件与软链直接摘
    for (const name of fs.readdirSync(at)) rmTree(path.join(at, name));
    fs.rmdirSync(at);
}

/**
 * 构建前清空产物目录。assets 的文件名带内容哈希，每构建一次就新起一批名，旧文件没人
 * 引用却不会自己消失；而 tauri 打包是把 frontendDist **整个目录**收进安装包（brotli
 * 压完还是 2.5:1），不清就滚雪球：实测攒 18 轮后 dist 达 73 MB——其中 68 MB 是
 * 1465 个零引用副本，安装包从 18.3 MB 一路涨到 30 MB。emptyOutDir 也一并开着：
 * Node 正常的机器走 vite 自己那条路，本机走不了才由这个插件兜底。
 * @param outDir 这次要清的产物目录
 * @returns 插件
 */
const cleanDist = (outDir: string): Plugin => ({
    name: 'xiao:clean-dist',
    apply: 'build',
    buildStart() {
        rmTree(fileURLToPath(new URL(`./${outDir}`, import.meta.url)));
    },
});

const appVersion = (JSON.parse(fs.readFileSync(fileURLToPath(new URL('./package.json', import.meta.url)), 'utf8')) as { version: string }).version;

export default defineConfig(() => {
    return {
        plugins: [react(), cleanDist('dist')],
        define: {
            __APP_VERSION__: JSON.stringify(appVersion),
        },
        build: {
            outDir: 'dist',
            emptyOutDir: true,
            /* 双入口：index.html 给图库，mcp-worker.html 给 --mcp 模式的隐藏工具页（Rust 侧
               WebviewWindowBuilder 指名加载它）。平铺产物，frontendDist 原样收进安装包 */
            rollupOptions: {
                input: {
                    main: fileURLToPath(new URL('./index.html', import.meta.url)),
                    worker: fileURLToPath(new URL('./mcp-worker.html', import.meta.url)),
                },
            },
        },
        server: {
            /* 1420 是 Tauri 的约定端口，也在 sidecar 的 Origin 白名单里（见 src/server/security.ts）。
               strictPort：端口被占就该报错，而不是悄悄换个号——那会让白名单对不上，报一个
               「连不上」的错，查半天才发现是端口换了 */
            port: 1420,
            strictPort: true,
        },
    };
});
