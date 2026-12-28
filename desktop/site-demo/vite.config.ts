/*
 * 只给官网首屏的渲染演示用：把 entry.ts 连同 elk 与各图种的引擎打成一个
 * ES 模块，落进 site/engine/（派生物，已 gitignore；部署前在 site/ 下 npm run build:engine）。
 */

import { defineConfig } from 'vite';
import type { Plugin } from 'vite';
import { readdirSync, rmdirSync, unlinkSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** 官网源码在仓库旁边（与仓库同级）；可用 SITE_ENGINE_DIR 覆盖 */
const ENGINE_DIR = process.env.SITE_ENGINE_DIR
    ?? resolve(fileURLToPath(new URL('.', import.meta.url)), '..', '..', '..', 'site', 'engine');

/**
 * 清空目录：Windows 上 rmSync 的 force 会静默跳过删不掉的项，这里逐项删、删完再收目录
 * @param dir 要清空的目录
 */
function emptyDir(dir: string): void {
    let entries: ReturnType<typeof readdirSync>;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
        const path = `${dir}/${entry.name}`;
        try {
            if (entry.isDirectory()) emptyDir(path);
            else unlinkSync(path);
        } catch { /* 已被别的构建清走/占住：留给 Vite 写 */ }
    }
    try { rmdirSync(dir); } catch { /* 同上 */ }
}

/**
 * 打包前先清掉上一版引擎：outDir 在项目根之外，Vite 不会自动清，旧 hash 的 chunk 会越攒越多
 * @returns buildStart 时删目录的插件
 */
function cleanEngineDir(): Plugin {
    return {
        name: 'clean-engine-dir',
        buildStart() { emptyDir(ENGINE_DIR); },
    };
}

export default defineConfig({
    plugins: [cleanEngineDir()],
    build: {
        target: 'es2022',
        outDir: ENGINE_DIR,
        lib: {
            entry: fileURLToPath(new URL('./entry.ts', import.meta.url)),
            formats: ['es'],
            fileName: () => 'xiao-render.js',
        },
    },
});
