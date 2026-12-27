/*
 * 流程图的节点：起始点与终点（与活动图同两颗圆）、处理（矩形）、判断（菱形）、输入输出（平行四边形）。
 * 量字与画字共用这一把尺子——框宽跟着字走，字调大了框也长，渲染与手改都从这里取。
 * 量字、折行、转义这几件纯工具与活动图共用（同一套宋体口径），色号与渐变只认流程图自己那份。
 */

import type { ActNode, ActPoint } from '../../diagramStyles/act.ts';
import type { ActText } from '../activityLayout/utils.ts';
import { DOT, escapeXml, round, textWidth, wrapText } from '../activityLayout/utils.ts';
import { FLOWCHART_INK, FLOWCHART_PAINT, FLOWCHART_RING, FLOWCHART_START_PAINT } from '../../diagramStyles/flowchart.ts';

/** 一种框的版式：一行 20 高、左右各 18 的内边距，再窄也不低于 84×34 */
export const FLOW_BOX = { lineH: 20, padX: 18, padY: 7, minW: 84, minH: 34, radius: 8 };

/** 流程图文字的缺省字号与字体（与 FLOWCHART_STYLE 里 flow-text 的缺省同一口径） */
export const FLOW_TEXT: ActText = { size: 15, font: 'SimSun,"宋体",serif' };

/** 胶囊两端各让出的半个高（圆头不压字） */
const STADIUM = 0.6;

/** 平行四边形斜边的比例（相对框高） */
const SLANT = 0.32;

/** 菱形文字块四周的留白：判据是 |x|/hw + |y|/hh ≤ 1 */
const DIAMOND_PAD = 14;

/** @param size 字号 @returns 这一档字号下的行高、内边距与下限（15px 时就是 FLOW_BOX 原值） */
function metricsOf(size: number): { lineH: number; padX: number; padY: number; minW: number; minH: number; lift: number } {
    const k = size / FLOW_TEXT.size;
    return { lineH: FLOW_BOX.lineH * k, padX: FLOW_BOX.padX * k, padY: FLOW_BOX.padY * k,
        minW: FLOW_BOX.minW * k, minH: FLOW_BOX.minH * k, lift: 5 * k };
}

/** @param node 这颗节点 @param text 文字档 @returns 折好的几行、行宽与版式 */
function bodyOf(node: ActNode, text: ActText): { lines: string[]; wide: number; box: ReturnType<typeof metricsOf> } {
    const lines = wrapText(node.text);
    const wide = Math.max(...lines.map(line => textWidth(line, `${text.size}px ${text.font}`, text.size)));
    return { lines, wide, box: metricsOf(text.size) };
}

/**
 * 四态各自的画布尺寸：矩形框横向由最长那行撑开、纵向由行数长高；
 * 胶囊多留两个圆头，平行四边形多留两条斜边，菱形按字块的外接矩形撑到棱外
 * @param node 这颗节点 @param text 文字档（字号与字体）
 * @returns 宽高
 */
export function flowSize(node: ActNode, text: ActText = FLOW_TEXT): { w: number; h: number } {
    /* 开始与终点和活动图同一颗符号：没有框，尺寸就是圆的直径 */
    if (node.kind === 'initial') return { w: DOT.init * 2, h: DOT.init * 2 };
    if (node.kind === 'final') return { w: DOT.outer * 2, h: DOT.outer * 2 };
    const { lines, wide, box } = bodyOf(node, text);
    const h = Math.max(Math.round(box.minH), Math.round(lines.length * box.lineH + 2 * box.padY));
    const base = Math.max(Math.round(box.minW), Math.round(wide) + Math.round(2 * box.padX));
    if (node.kind === 'terminator') return { w: base + Math.round(h * STADIUM), h };
    if (node.kind === 'io') return { w: base + Math.round(2 * h * SLANT), h };
    if (node.kind !== 'decision') return { w: base, h };
    /* 菱形：字块四角都得落在 |x|/hw + |y|/hh ≤ 1 以内，hh 先让出上下留白，hw 反解出来再放宽一档 */
    const th = lines.length * box.lineH, tw = wide;
    const hh = Math.max(13 * text.size / FLOW_TEXT.size, th / 2 + DIAMOND_PAD);
    const hw = Math.max(20 * text.size / FLOW_TEXT.size, tw * (th + 2 * DIAMOND_PAD) / (4 * DIAMOND_PAD) + 6);
    return { w: Math.round(hw * 2), h: Math.round(hh * 2) };
}

/**
 * 一颗节点：四种框的画法。宽高由调用方给（全是 flowSize 量的那一份），这里只摆位置
 * @param node 这颗节点 @param at 它的中心 @param box 它的画布尺寸 @param text 文字档
 * @returns 一颗 `<g data-node>` 包住的图形，记号与活动图同一套（手改层照它抽取）
 */
export function flowNodeSvg(node: ActNode, at: ActPoint, box: { w: number; h: number }, text: ActText = FLOW_TEXT): string {
    const tag = `<g data-node="${escapeXml(node.id)}" data-kind="${node.kind}" `
        + `data-lane="${escapeXml(node.lane)}" data-at="${round(at.x)},${round(at.y)}">`;
    /* 开始与终点照活动图那两颗画：实心起始圆、空心外圈套实心内点的牛眼 */
    if (node.kind === 'initial')
        return tag + `<circle cx="${round(at.x)}" cy="${round(at.y)}" r="${DOT.init}" style="${FLOWCHART_START_PAINT}"/></g>`;
    if (node.kind === 'final')
        return tag + `<circle class="xiao-hollow" cx="${round(at.x)}" cy="${round(at.y)}" r="${DOT.outer}" style="${FLOWCHART_RING.outer}"/>`
            + `<circle cx="${round(at.x)}" cy="${round(at.y)}" r="${DOT.inner}" style="${FLOWCHART_RING.inner}"/></g>`;

    const body = bodySvg(node, at, text);
    const hw = box.w / 2, hh = box.h / 2;
    if (node.kind === 'decision')
        return tag + `<polygon style="${FLOWCHART_PAINT.decision}" points="${round(at.x)},${round(at.y - hh)} `
            + `${round(at.x + hw)},${round(at.y)} ${round(at.x)},${round(at.y + hh)} ${round(at.x - hw)},${round(at.y)}"/>`
            + body + '</g>';
    if (node.kind === 'io')
        return tag + `<polygon style="${FLOWCHART_PAINT.io}" points="${round(at.x - hw + hh * SLANT)},${round(at.y - hh)} `
            + `${round(at.x + hw)},${round(at.y - hh)} ${round(at.x + hw - hh * SLANT)},${round(at.y + hh)} `
            + `${round(at.x - hw)},${round(at.y + hh)}"/>` + body + '</g>';
    /* 起止框是胶囊：圆角正好取半个高；处理框是普通圆角矩形 */
    const radius = node.kind === 'terminator' ? box.h / 2 : FLOW_BOX.radius;
    const paint = node.kind === 'terminator' ? FLOWCHART_PAINT.terminator : FLOWCHART_PAINT.process;
    return tag + `<rect x="${round(at.x - hw)}" y="${round(at.y - hh)}" width="${box.w}" height="${box.h}" `
        + `rx="${round(radius)}" style="${paint}"/>` + body + '</g>';
}

/**
 * 框里那几行字：以框心为准上下摊开
 * @param node 这颗节点 @param at 框心 @param text 文字档
 * @returns 每个折行一颗 `<text>`
 */
function bodySvg(node: ActNode, at: ActPoint, text: ActText): string {
    const { lines, box } = bodyOf(node, text);
    const first = at.y - (lines.length - 1) * box.lineH / 2 + box.lift;
    return lines.map((line, i) => `<text data-flow-text="1" x="${round(at.x)}" y="${round(first + i * box.lineH)}" `
        + `text-anchor="middle" font-size="${text.size}" font-family='${escapeXml(text.font)}' fill="${FLOWCHART_INK}">`
        + `${escapeXml(line)}</text>`).join('');
}
