/* 交付层的栅格文件：最终 SVG → PNG / WebP。
   PNG 与 WebP 同一条路，只差 MIME 与 WebP 的编码档——前缀照目标格式切 */

import { RASTER_FORMATS } from '../constants.ts';
import type { RasterFormat } from '../constants.ts';
import { sizeSvg, svgToCanvas } from './canvas.ts';

/**
 * 画布交出一次栅格图
 * @param canvas 已经画好图的那块画布
 * @param format 要哪种图（png 是管线默认；webp 只在用户导出时用）
 * @returns dataUrl 供卡片直接亮图；base64 那份落盘或导出
 */
export function rasterOf(canvas: HTMLCanvasElement, format: RasterFormat): { dataUrl: string; base64: string } {
    const { mime, prefix, quality } = RASTER_FORMATS[format];
    const dataUrl = canvas.toDataURL(mime, quality);
    return { dataUrl, base64: dataUrl.slice(prefix.length) };
}

/**
 * 导出用的栅格化：定尺寸 → 铺画布 → 按点名格式编码
 * @param svg 织好样式的 SVG 原文（根标签要有 viewBox）
 * @param format 要哪种栅格图（png / webp）
 * @returns base64、dataUrl 与像素尺寸
 */
export async function rasterizeSvgAs(svg: string, format: RasterFormat): Promise<{ base64: string; dataUrl: string; width: number; height: number }> {
    const sized = sizeSvg(svg);
    const raster = await svgToCanvas(sized);
    return { ...rasterOf(raster.canvas, format), width: raster.width, height: raster.height };
}
