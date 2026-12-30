/*
 * 流程图的节点：起始点与终点（与活动图同两颗圆）、处理（矩形）、判断（菱形）、输入输出（平行四边形）。
 * 量字与画字共用这一把尺子——框宽跟着字走，字调大了框也长，渲染与手改都从这里取。
 * 量字、折行与活动图共用同一套宋体口径。
 */

import type { ActNode } from '../../diagramStyles/act.ts';
import type { ActText } from '../activityLayout/utils.ts';
import { ACT_TEXT, boxMetrics, DOT, textWidth, wrapText } from '../activityLayout/utils.ts';

/** 胶囊两端各让出的半个高（圆头不压字） */
const STADIUM = 0.6;

/** 平行四边形斜边的比例（相对框高） */
export const SLANT = 0.32;

/** 菱形文字块四周的留白：判据是 |x|/hw + |y|/hh ≤ 1 */
const DIAMOND_PAD = 14;

/**
 * 四态各自的画布尺寸：矩形框横向由最长那行撑开、纵向由行数长高；
 * 胶囊多留两个圆头，平行四边形多留两条斜边，菱形按字块的外接矩形撑到棱外
 * @param node 这颗节点 @param text 文字档（字号与字体）
 * @returns 宽高
 */
export function flowSize(node: ActNode, text: ActText = ACT_TEXT): { w: number; h: number } {
    /* 开始与终点和活动图同一颗符号：没有框，尺寸就是圆的直径 */
    if (node.kind === 'initial') return { w: DOT.init * 2, h: DOT.init * 2 };
    if (node.kind === 'final') return { w: DOT.outer * 2, h: DOT.outer * 2 };
    const lines = wrapText(node.text), box = boxMetrics(text.size);
    const wide = Math.max(...lines.map(line => textWidth(line, `${text.size}px ${text.font}`, text.size)));
    const h = Math.max(Math.round(box.minH), Math.round(lines.length * box.lineH + 2 * box.padY));
    const base = Math.max(Math.round(box.minW), Math.round(wide) + Math.round(2 * box.padX));
    if (node.kind === 'terminator') return { w: base + Math.round(h * STADIUM), h };
    if (node.kind === 'io') return { w: base + Math.round(2 * h * SLANT), h };
    if (node.kind !== 'decision') return { w: base, h };
    /* 菱形：字块四角都得落在 |x|/hw + |y|/hh ≤ 1 以内，hh 先让出上下留白，hw 反解出来再放宽一档 */
    const th = lines.length * box.lineH, tw = wide;
    const hh = Math.max(13 * text.size / ACT_TEXT.size, th / 2 + DIAMOND_PAD);
    const hw = Math.max(20 * text.size / ACT_TEXT.size, tw * (th + 2 * DIAMOND_PAD) / (4 * DIAMOND_PAD) + 6);
    return { w: Math.round(hw * 2), h: Math.round(hh * 2) };
}
