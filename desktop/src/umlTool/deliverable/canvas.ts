/*
 * 第三步 canvas：先给 SVG 定内在尺寸（Chromium 栅格化没有内在尺寸会落到 300x150 的缺省），
 * 再照倍数铺进画布——超大图降倍数压进单边上限。
 */

import { MAX_CANVAS_EDGE, RASTER_SCALE } from '../constants.ts';

/**
 * 给 SVG 定下内在尺寸：Chromium 栅格化无内在尺寸的 SVG 会落到 300x150 缺省
 * @param svg 渲染产物 SVG 原文
 * @returns 注入了 width/height 属性的 SVG 与尺寸；viewBox 和显式属性都没有时回退 800x600
 */
export function sizeSvg(svg: string): { svg: string; width: number; height: number } {
    const viewBox = /viewBox="\s*([\d.eE+-]+)[ ,]+([\d.eE+-]+)[ ,]+([\d.eE+-]+)[ ,]+([\d.eE+-]+)/.exec(svg);
    if (viewBox) {
        const w = Math.ceil(Number(viewBox[3]));
        const h = Math.ceil(Number(viewBox[4]));
        if (Number.isFinite(w) && w > 0 && Number.isFinite(h) && h > 0)
            return { svg: withSize(svg, w, h), width: w, height: h };
    }
    const attrWidth = /width="\s*([\d.]+)/.exec(svg);
    const attrHeight = /height="\s*([\d.]+)/.exec(svg);
    if (attrWidth && attrHeight) {
        const w = Math.ceil(Number(attrWidth[1]));
        const h = Math.ceil(Number(attrHeight[1]));
        if (w > 0 && h > 0) return { svg: withSize(svg, w, h), width: w, height: h };
    }
    return { svg: withSize(svg, 800, 600), width: 800, height: 600 };
}

/**
 * 把根 <svg> 标签的宽高属性换成给定的值（顺带摘掉 max-width 样式，别让它压住内在尺寸）——sizeSvg 的下手
 * @param svg SVG 原文
 * @param width 要写入的宽
 * @param height 要写入的高
 * @returns 改过根标签的 SVG；找不到根标签就原样返回
 */
function withSize(svg: string, width: number, height: number): string {
    const open = svg.indexOf('<svg');
    const tagEnd = svg.indexOf('>', open);
    if (open < 0 || tagEnd < 0) return svg;
    const head = svg.slice(open, tagEnd)
        .replace(/\swidth="[^"]*"/g, '')
        .replace(/\sheight="[^"]*"/g, '')
        .replace(/max-width:[^;"]*;?/g, '')
        .replace(/\sstyle="\s*"/, '');
    return `${svg.slice(0, open)}${head} width="${width}" height="${height}"${svg.slice(tagEnd)}`;
}

/**
 * 栅格化的目标尺寸：常规放大 RASTER_SCALE 倍，超大图降 scale 压进单边上限
 * （本就超边的图允许降到 1 以下——这条闸管的是画布内存，不是保真下限）
 * @param width SVG 的宽
 * @param height SVG 的高
 * @returns 画布的像素尺寸与实际采用的倍数
 */
export function rasterSize(width: number, height: number): { width: number; height: number; scale: number } {
    const longest = Math.max(width, height);
    const scale = longest * RASTER_SCALE > MAX_CANVAS_EDGE ? MAX_CANVAS_EDGE / longest : RASTER_SCALE;
    return { width: Math.round(width * scale), height: Math.round(height * scale), scale };
}

/**
 * 把定过尺寸的 SVG 铺进画布（先 decode 成图，再照倍数画上去）
 * @param sized 已注入 width/height 的 SVG 与它的尺寸
 * @returns 画布、它的像素尺寸与降过的倍数
 */
export async function svgToCanvas(sized: { svg: string; width: number; height: number }):
Promise<{ canvas: HTMLCanvasElement; width: number; height: number; scale: number }> {
    /* encodeURIComponent 必须用：btoa 吃不了中文标签；data: URL 同源干净，canvas 不会被污染 */
    const img = new Image();
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(sized.svg)}`;
    await img.decode().catch(err => {
        throw new Error(`Rasterizing the SVG failed: ${err instanceof Error ? err.message : String(err)}`);
    });

    const raster = rasterSize(sized.width, sized.height);
    const canvas = document.createElement('canvas');
    canvas.width = raster.width;
    canvas.height = raster.height;
    const ctx2d = canvas.getContext('2d');
    if (!ctx2d) throw new Error('Canvas 2D context unavailable');
    /* 图本身的背景是透明的：不铺白底，PNG 放进深色查看器里会发黑 */
    ctx2d.fillStyle = '#fff';
    ctx2d.fillRect(0, 0, raster.width, raster.height);
    ctx2d.drawImage(img, 0, 0, raster.width, raster.height);
    return { canvas, width: raster.width, height: raster.height, scale: raster.scale };
}
