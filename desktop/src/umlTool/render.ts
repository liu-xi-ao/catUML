/*
 * 图源 → 布局 → 标题 → 定尺寸 → 应用样式。需要位图时再对最终 SVG 调用 rasterizeSvgAs。
 *
 * 纯逻辑放各层、组件只管接线。仓里不做单测：纯函数与 DOM 部分一并在真窗口里验，
 * 临时脚本落在 gitignore 的 e2e-out/ 下、跑完即删（活动图的坐标另有 layout/activity/）。
 */

import { layoutOfDiagram, type RenderOptions } from './layout/main.ts';
import { emitSvg } from './rendering/emitSvg.ts';
import type { DiagramSpec } from './validation/validation.ts';
import { applyStyle } from './rendering/styleApply.ts';
import { sizeSvg } from './deliverable/canvas.ts';
import { round } from './layout/shared.ts';
import { TITLE_BAND } from './constants.ts';

export type { RenderOptions } from './layout/main.ts';

/**
 * 布局按样式量字，标题扩展画布后再定尺寸、铺底色。
 * @param spec 已校验的图源 @param options 样式与布局偏好
 * @returns 最终 SVG 及其内在尺寸，不生成位图
 */
export async function renderDiagram(spec: DiagramSpec, options: RenderOptions) {
    const layout = await layoutOfDiagram(spec, options);
    const titled = applyDiagramTitle(emitSvg(layout), spec.title ?? null);
    const sized = sizeSvg(titled);
    const svg = applyStyle(sized.svg, spec.kind, options.style);
    return { svg, width: sized.width, height: sized.height };
}

/**
 * 把标题画在整图顶部居中（或画在指定锚点）：头顶不够就让出高度，注入一颗 17 号加粗的文字组
 * （class="xiao-title"——手改层就认这个记号把它抽成可拖可改的标题节点）。
 * system 边界框的标签画在框顶（参与者在框上方时就在图中部），标题这层才是「图名」的家
 * @param svg 布局确定的 SVG
 * @param title 标题；null/空 原样返回
 * @param at 图名的锚点（text-anchor=middle 那一点、y 是基线；手改拖过就有了）；不给按顶部居中
 * @returns 顶部多了标题的 SVG
 */
export function applyDiagramTitle(svg: string, title: string | null, at?: { x: number; y: number } | null): string {
    if (!title?.trim()) return svg;
    const vb = /viewBox="([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+)"/.exec(svg);
    if (!vb) return svg;
    const [minX, minY, w, h] = [Number(vb[1]), Number(vb[2]), Number(vb[3]), Number(vb[4])];
    const x = at?.x ?? minX + w / 2, y = at?.y ?? minY - TITLE_BAND.baseline;
    /* 头顶那一档只在标题顶到框外时才让：手改区把图名拖进图里之后不必再白留一条 */
    const lift = Math.max(0, minY - (y - 30));
    const wider = `viewBox="${round(minX)} ${round(minY - lift)} ${round(w)} ${round(h + lift)}"`;
    /* 标题出在整条链之后，XML 兜底轮不到它：& < > 在这里自己转义（标题什么字都可能有） */
    const safe = title.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const head = `<g class="xiao-title" transform="translate(${round(x)},${round(y)})">` +
        `<text text-anchor="middle" font-size="17" font-weight="bold" fill="#333">${safe}</text></g>`;
    const openEnd = svg.indexOf('>', svg.indexOf('<svg'));
    if (openEnd < 0) return svg;
    return svg.slice(0, openEnd + 1).replace(/viewBox="[^"]*"/, wider) + head + svg.slice(openEnd + 1);
}

export { MAX_CANVAS_EDGE, RASTER_SCALE } from './constants.ts';
export type { RasterFormat } from './constants.ts';
export { CLASS_STYLE } from './diagramStyles/class.ts';
export { styleSequence } from './rendering/sequence/sequenceSvg.ts';
export { rasterSize, sizeSvg } from './deliverable/canvas.ts';
export { rasterizeSvgAs } from './deliverable/raster.ts';
