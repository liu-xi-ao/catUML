/*
 * 官网首屏那台「＋新图」的引擎：检查源与桌面端同一套规则（checkSource），画图与桌面端
 * 同一支笔（renderDiagram → rasterizeSvgAs），样式固定用默认值；
 * 产物只回给网页——PNG 在浏览器里下载，不落盘。
 * 构建：cd desktop && npx vite build --config site-demo/vite.config.ts
 */

import { renderDiagram, rasterizeSvgAs } from '../src/umlTool/render.ts';
import { SEQUENCE_OBJECTS } from '../src/umlTool/constants.ts';
import type { DiagramKind } from '../src/umlTool/kinds.ts';
import type { DiagramSpec } from '../src/umlTool/validation/validation.ts';

export { checkSource } from './composeSource.ts';

/** 一张渲好的图：SVG 直接亮在灯箱里，PNG base64 交给浏览器的下载钮 */
export type WebShot = { svg: string; pngBase64: string; width: number; height: number; kind: DiagramKind };

/**
 * 把一份源 JSON 渲成默认样式的 SVG + PNG
 * @param input checkSource 给出的源（第一层带 kind）
 * @returns SVG、PNG base64、像素尺寸与图种
 */
export async function renderSource(input: DiagramSpec): Promise<WebShot> {
    SEQUENCE_OBJECTS.bce = false;
    const { svg } = await renderDiagram(input, { style: {} });
    const { base64: pngBase64, width, height } = await rasterizeSvgAs(svg, 'png');
    return { svg, pngBase64, width, height, kind: input.kind };
}
