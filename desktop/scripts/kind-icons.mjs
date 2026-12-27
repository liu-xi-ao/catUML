/*
 * .xiao 文件按图种分图标：每张脸认一种，猫脸兜底。
 *
 * 图种 → 脸的对应写在 icon-handler/src/lib.rs 的 icon_name()，两边的文件名必须一字不差。
 * 脸都是透明底的，先按不透明外框裁齐、再摆进正方形画布：直接整幅缩放会把脸压扁，
 * 16px 下还偏到一边。猫脸（应用图标 icon.png）自带圆角白底、画满整帧，整幅缩就行。
 *
 * 用法：node desktop/scripts/kind-icons.mjs [输出目录]
 * 输出目录默认 resources/icon-handler/，要与 xiao-icon-handler.dll 并排
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { alphaBox, buildIco, decodePng, encodePng, resampleRegion } from './png-codec.mjs';

const here = dirname(fileURLToPath(import.meta.url));

/** 图种 → 脸：应用内与资源管理器里 .xiao 的图标共用这一份对应 */
export const KIND_FACES = [
    ['class', 'thinking'],
    ['sequence', 'awkward'],
    ['activity', 'laugh'],
    ['flow', 'sleep'],
    ['usecase', 'surprise'],
    ['er', 'cry'],
];

/** 源图名 → 输出文件名。[源图, ico 名, 要不要按不透明外框裁齐] */
const KIND_ICONS = [
    ...KIND_FACES.map(([kind, face]) => [face, `xiao-kind-${kind}.ico`, true]),
    ['icon', 'xiao-kind-default.ico', false],
];

/** ico 档位：与 xiao-file.ico 的那份对齐（含 24，资源管理器小图标视图用得上） */
const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256];

/** 脸四周留白占边长的比例。缩到 16px 会被取整掉，小尺寸等于满幅 */
const PADDING_RATIO = 0.04;

/* ---- 画布 ---- */

/**
 * 把取景框扩成正方形（内容居中，缺的部分在缩放时按透明算）
 * @param box 不透明外框 { x, y, w, h }
 * @returns 正方形取景框
 */
function squareBox(box) {
    const side = Math.max(box.w, box.h);
    return { x: box.x - (side - box.w) / 2, y: box.y - (side - box.h) / 2, w: side, h: side };
}

/**
 * 取景框缩成一档正方形帧
 * @param pad 四周留白占边长的比例
 * @returns PNG 字节
 */
function frame(rgba, width, height, box, size, pad) {
    const inset = Math.round(size * pad);
    const side = size - inset * 2;
    const scaled = resampleRegion(rgba, width, height, box, side, side);

    const out = new Uint8Array(size * size * 4);
    for (let y = 0; y < side; y++) {
        out.set(scaled.subarray(y * side * 4, (y + 1) * side * 4), ((y + inset) * size + inset) * 4);
    }
    return encodePng(size, size, out);
}

/**
 * 一张脸按 .xiao 图标的取景缩成正方形 PNG（设置页的小图用同一套裁法）
 * @param name 源图名（thinking / awkward / laugh / sleep / surprise / cry）
 * @param size 正方形边长 @returns PNG 字节
 */
export function facePng(name, size) {
    const { width, height, rgba } = decodePng(readFileSync(sourcePath(name)));
    const box = squareBox(alphaBox(rgba, width, height));
    return frame(rgba, width, height, box, size, PADDING_RATIO);
}

/* ---- 跑 ---- */

/** 源图路径：六张脸在仓库根的 assets/，猫脸是应用图标 */
function sourcePath(name) {
    return name === 'icon'
        ? resolve(here, '..', 'src-tauri', 'icons', 'icon.png')
        : resolve(here, '..', '..', 'assets', `${name}.png`);
}

/**
 * 生成六张图种图标
 * @param outDir 输出目录（同目录下就是 DLL，handler 按 DLL 位置找图标）
 */
export function writeKindIcons(outDir) {
    mkdirSync(outDir, { recursive: true });

    for (const [name, file, cropped] of KIND_ICONS) {
        const { width, height, rgba } = decodePng(readFileSync(sourcePath(name)));
        const box = cropped ? squareBox(alphaBox(rgba, width, height)) : { x: 0, y: 0, w: width, h: height };
        const pad = cropped ? PADDING_RATIO : 0;

        const ico = buildIco(ICO_SIZES.map(size => ({ size, png: frame(rgba, width, height, box, size, pad) })));
        writeFileSync(join(outDir, file), ico);
        console.log(`${file}: ${ICO_SIZES.length} 个尺寸完成`);
    }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    writeKindIcons(process.argv[2] ? resolve(process.argv[2]) : resolve(here, '..', 'src-tauri', 'resources', 'icon-handler'));
}
