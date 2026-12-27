/*
 * 设置页六个样式入口的脸：与资源管理器里 .xiao 的图种图标一一对应（同一份 KIND_FACES）。
 * 源图是仓库根 assets/ 的 1 MB 大图，这里按图标取景缩成 160px 小图、再压成 webp 进前端包，
 * 六张加起来还是几十 KB；源图换了重跑一次。
 *
 * 用法：node desktop/scripts/style-faces.mjs
 * 输出到 desktop/src/assets/kind-faces/，按图种命名，前端直接 import
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import sharp from 'sharp';

import { KIND_FACES, facePng } from './kind-icons.mjs';

/** 显示约 80px，两倍图够清晰 */
const FACE_SIZE = 160;

/** 脸是平涂色块，92 已经看不出差别；alpha 满分——耳朵边缘那片透明不能糊 */
const WEBP_QUALITY = 92;

const outDir = fileURLToPath(new URL('../src/assets/kind-faces/', import.meta.url));
mkdirSync(outDir, { recursive: true });

for (const [kind, face] of KIND_FACES) {
    const webp = await sharp(facePng(face, FACE_SIZE))
        .webp({ quality: WEBP_QUALITY, alphaQuality: 100, effort: 6 })
        .toBuffer();
    writeFileSync(`${outDir}${kind}.webp`, webp);
    console.log(`${kind}.webp ← ${face}.png`);
}
