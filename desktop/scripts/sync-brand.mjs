/*
 * 品牌同步：把根目录 app.brand.json（应用名字的唯一来源）摊到各构建系统读得到的地方。
 *
 *   pnpm brand:sync    写生成物与 Tauri / 扩展清单
 *   pnpm brand:check   只校验有没有漂移（发版前 / CI 用）
 *
 * 生成物一律带「不要手改」的抬头；改名字只改 app.brand.json 的 name，再跑一次。
 * 机器标识（id）不参与改名：数据目录、许可、扩展 publisher、更新地址都靠它兼容老用户。
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', '..');
const desktop = join(root, 'desktop');
const check = process.argv.includes('--check');

const brand = JSON.parse(readFileSync(join(root, 'app.brand.json'), 'utf8'));
for (const key of ['name', 'slug', 'id']) {
    if (typeof brand[key] !== 'string' || !brand[key]) throw new Error(`app.brand.json 缺 ${key}`);
}

/** 生成物：文件 → 完整内容 */
const GENERATED = new Map([
    [join(desktop, 'src', 'brand.ts'), `/*
 * 应用名字——由根目录 app.brand.json 生成，不要手改。
 * 改名字：编辑 app.brand.json 后跑 \`pnpm brand:sync\`。
 */

/** 展示名：窗口标题、安装包、快捷方式、MCP 服务名 */
export const APP_NAME = '${brand.name}';

/** 机器标识：数据目录、许可、扩展 ID 等兼容标识，不要跟着展示名改 */
export const APP_ID = '${brand.id}';

/** 小写 slug：npm 包名、文件名这类只能小写的地方 */
export const APP_SLUG = '${brand.slug}';
`],
    [join(desktop, 'src-tauri', 'src', 'brand.rs'), `//! 应用名字——由根目录 app.brand.json 生成，不要手改。
//! 改名字：编辑 app.brand.json 后跑 \`pnpm brand:sync\`。

/// 展示名：窗口标题、安装包、快捷方式、MCP 服务名
pub const APP_NAME: &str = "${brand.name}";

/// 机器标识：数据目录、许可、扩展 ID 等兼容标识，不要跟着展示名改
pub const APP_ID: &str = "${brand.id}";
`],
    [join(root, 'vscode-extension', 'brand.js'), `/*
 * 应用名字——由根目录 app.brand.json 生成，不要手改。
 * 改名字：编辑 app.brand.json 后跑 \`pnpm brand:sync\`。
 */
module.exports = { APP_NAME: '${brand.name}', APP_ID: '${brand.id}' };
`],
]);

/** 只替换一处字面量，保留文件其余排版 */
const PATCHED = [
    [join(desktop, 'src-tauri', 'tauri.conf.json'), /"productName": "[^"]*"/, `"productName": "${brand.name}"`],
    [join(desktop, 'index.html'), /<title>[^<]*<\/title>/, `<title>${brand.name}</title>`],
    [join(desktop, 'mcp-worker.html'), /<title>[^<]*<\/title>/, `<title>${brand.name} MCP worker</title>`],
    [join(root, 'vscode-extension', 'package.json'), /"displayName": "[^"]*"/, `"displayName": "${brand.name} 跳转"`],
    [join(root, 'vscode-extension', 'package.json'), /"description": "[^"]*"/, `"description": "${brand.name} 的双向跳转：点图打开证据文件并选中行区间；代码依据块头上方的「在图里看」把桌面端拉到对应元素。顺带给 .xiao 文件换上自家图标"`],
    [join(root, 'vscode-extension', 'package.json'), /"title": "[^"]*"/, `"title": "${brand.name}：在图里找"`],
    [join(root, 'vscode-extension', 'package.json'), /"aliases": \["[^"]*"\]/, `"aliases": ["${brand.name}"]`],
];

/** @param file 目标文件 @param text 期望内容 @returns 是否已一致；write 模式内容不同才落盘 */
function settle(file, text) {
    const expected = text.replace(/\r\n/g, '\n');
    if (readFileSync(file, 'utf8').replace(/\r\n/g, '\n') === expected) return true;
    if (check) return false;
    writeFileSync(file, expected);
    return true;
}

const drift = [];
for (const [file, text] of GENERATED) {
    if (!settle(file, text)) drift.push(file);
}

for (const [file, pattern, replacement] of PATCHED) {
    const text = readFileSync(file, 'utf8');
    if (!pattern.test(text)) throw new Error(`${file} 里找不到要替换的 ${pattern}`);
    const next = text.replace(pattern, replacement);
    if (!settle(file, next)) drift.push(file);
}

if (drift.length > 0) {
    console.error(`\n✗ 品牌生成物与 app.brand.json 不一致：\n  ${drift.join('\n  ')}\n  跑 pnpm brand:sync 重新生成\n`);
    process.exit(1);
}
console.log(check ? `✓ 品牌一致（${brand.name}）` : `✓ 已同步品牌（${brand.name}，机器标识 ${brand.id}）`);
