/*
 * 从一张源图生成全套图标：icons/ 下所有 PNG（含 Square* / StoreLogo）+ icon.ico。
 *
 * 用法：node desktop/scripts/update-icons.mjs <源图.png>
 *
 * 源图多大都行（盒式滤波直接缩到目标尺寸）；四角按 22% 边长做圆角透明。
 * 认 8-bit 的灰度 / RGB / RGBA 非隔行 PNG（logo.png 实际是 RGBA 白底）。
 * icon.icns 不动：macOS 自己会套圆角遮罩，预先圆角会双重圆角。
 * 重跑安全：输出原地覆盖，输入是仓库里另一张图；恢复走 git。
 *
 * 编解码与缩放都在 png-codec.mjs（kind-icons.mjs 也用那一份，别再抄回来）。
 */

import fs from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildIco, decodePng, encodePng, resample, roundCorners } from './png-codec.mjs';

const source = process.argv[2];
if (!source) {
    console.error('用法：node desktop/scripts/update-icons.mjs <源图.png>');
    process.exit(1);
}

const iconsDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'src-tauri', 'icons');

/** 各 PNG 的文件名 → 边长。Square* / StoreLogo 是 MS Store 打包用的，一并同源 */
const PNG_TARGETS = [
    ['32x32.png', 32], ['64x64.png', 64], ['128x128.png', 128], ['128x128@2x.png', 256],
    ['icon.png', 512], ['StoreLogo.png', 50],
    ['Square30x30Logo.png', 30], ['Square44x44Logo.png', 44], ['Square71x71Logo.png', 71],
    ['Square89x89Logo.png', 89], ['Square107x107Logo.png', 107], ['Square142x142Logo.png', 142],
    ['Square150x150Logo.png', 150], ['Square284x284Logo.png', 284], ['Square310x310Logo.png', 310],
];

/** ico 里放的档位。都从源图直接缩，不经过中间尺寸 */
const ICO_SIZES = [16, 32, 48, 64, 128, 256];

/* ---- 跑 ---- */

const { width, height, rgba } = decodePng(fs.readFileSync(source));
console.log(`源图 ${width}x${height} 读入`);

for (const [name, size] of PNG_TARGETS) {
    const scaled = resample(rgba, width, height, size, size);
    roundCorners(scaled, size);
    fs.writeFileSync(join(iconsDir, name), encodePng(size, size, scaled));
    console.log(`${name}: ${size} 完成`);
}

fs.writeFileSync(join(iconsDir, 'icon.ico'), buildIco(ICO_SIZES.map(size => {
    const scaled = resample(rgba, width, height, size, size);
    roundCorners(scaled, size);
    return { size, png: encodePng(size, size, scaled) };
})));
console.log(`icon.ico: ${ICO_SIZES.length} 个尺寸重建完成`);
