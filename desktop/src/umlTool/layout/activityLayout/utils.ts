/*
 * 活动图引擎的底料：类型、版式常量与纯工具。
 *
 * 常量这一节就是用户的版式规格（色号是当面给的，照抄，不掺仓里的调色板），
 * 记档在 ACTIVITY-LAYOUT.md；下面的工具全是纯函数——量字、折行、箭头、文字摆位。
 * 渲染与手改（activityEditor）都从这里取，谁也不依赖谁。
 * 走线那一族的记录、常数与几何判据在 ../../routing/geometry.ts（走线器搬走时分的家）。
 */

import type { ActNode, ActPoint, ActRect } from '../../diagramStyles/act.ts';

/** 一条连线：label 是线上那行小字，可空 */
export type ActLink = { from: string; to: string; label: string };

/** 一条泳道：id 只是门牌，name 才画在头上 */
export type ActLane = { id: string; name: string };

/** 泳道里的列：菱形扇形展开时三条分支各占一列，中列永远是道中间那一条（−1 左 / 0 中 / 1 右） */
export type ActCol = -1 | 0 | 1;

/** 一颗节点落在哪：第几行、本道的第几列 */
export type ActSpot = { row: number; col: ActCol };

/** 解析出来的整张图 */
export type ActGraph = { lanes: ActLane[]; nodes: ActNode[]; links: ActLink[] };

/* ---------- 版式常量：色号是用户当面给的硬规格，照抄，不掺仓里的调色板 ---------- */

/** 起始圆、终止牛眼（外圈/内点）的半径 */
export const DOT = { init: 10, outer: 14, inner: 8 };
/** 判断的外接框半宽半高 */
export const DIAMOND = { halfW: 20, halfH: 13 };
/** 分叉合并条默认尺寸，横竖只交换宽高。 */
export const FORK = { len: 54, thick: 6 };
/** 条子的固定长度与厚度（样式页可调） */
export type ActFork = { len: number; thick: number };
/** 活动框：一行时高 34（= 行距 20 + 上下各 7）、左右各留 18 的内边距，再窄也不低于 84 */
export const BOX = { lineH: 20, padX: 18, padY: 7, minW: 84, minH: 34, radius: 8 };
/** 活动文字一行最多几个字（用户定的）：一句长话折成几行，框就不必横着长成一条 */
export const WRAP = 10;
/** 折行的断口优先挑标点：这几个字后面断开，一行读起来是一句一顿；标点太靠前就当没有 */
export const BREAK_AT = /[，。、；：！？,;:!?]/;
/** 泳道头那条标签带的高度 */
export const LANE_TAB = 26;
/** 中列与左右两列之间的空档 */
export const COL_GAP = 26;
/** 泳道的最小宽度与左右留白：一条节点都没有的空泳道也照画，别画成一条缝 */
export const LANE = { minW: 130, padX: 22 };
/** 整图四周的余量 */
export const PAD = 24;
/** 行距：一行的高度 = 该行最高的一颗 + 这一档 */
export const RANK_GAP = 36;
/** 判断那一行下面再放宽一档：分支文字与分出去的线都挤在这一段里 */
export const DECISION_GAP = 20;
/** 泳道头带之下、第一行之上，以及最后一行之下——别让节点贴着泳道的边 */
export const ROW_PAD = 26;
/** 分支文字：离连线的垂距（用户定的 4px）、白描边把线从字底下抹开的宽度、字号、字的边缘离起点多远 */
export const LABEL = { gap: 4, halo: 3, size: 13, edge: 8 };
/** 活动文字的字号，与几何居中后墨迹偏沉的那点基线补偿 */
export const TEXT = { size: 15, lift: 5 };

/** 活动文字的字号与字体：样式层递进来，量宽与画字共用这一份 */
export type ActText = { size: number; font: string };

/** 活动文字的缺省字号与字体（与 ACTIVITY_STYLE 里 act-text 的缺省同一口径） */
export const ACT_TEXT: ActText = { size: TEXT.size, font: 'SimSun,"宋体",serif' };

/** @param text 活动文字档 @returns 量宽用的 CSS 字体串：字号与字体都照着画出来那份写，量出的宽才等于画出来的宽 */
export const actFontOf = (text: ActText): string => `${text.size}px ${text.font}`;
/** 分支文字的字体串，同上 */
export const LABEL_FONT = `${LABEL.size}px SimSun,"宋体",serif`;

/* ---------- 量字与折行：框的宽跟着字走 ---------- */

import { textWidth } from '../shared.ts';
export { textWidth };

/**
 * 活动文字折行：一行最多 WRAP 个字（用户定的），断口尽量落在标点上
 * @param text 活动那一句正文
 * @returns 每一行一段；一句话也至少给一段，量与画都靠它对齐
 */
export function wrapText(text: string): string[] {
    const body = text.trim();
    if (!body) return [''];
    const lines: string[] = [];
    /* 每行分几个字 = 剩下的字平均分给剩下的行数：一路切满 10 会切出「…提示告 / 警」这种秃尾巴，
       平均分下来行与行只差一个字，深浅才匀 */
    for (let at = 0, left = Math.ceil(body.length / WRAP); at < body.length; left--) {
        const target = Math.ceil((body.length - at) / left);
        /* 断口优先落到标点上：目标左右两字以内有标点就断在它后面，没有就断在目标处 */
        const head = body.slice(at, at + target);
        const stop = head.split('').reduce((last, ch, i) => (BREAK_AT.test(ch) ? i + 1 : last), 0);
        const cut = at + (stop > 0 && stop >= target - 2 ? stop : target);
        lines.push(body.slice(at, cut));
        at = cut;
    }
    return lines;
}

/** 活动框的版式随字号等比缩放：15px 下就是 BOX/TEXT 原值，字调大了行高、内边距与下限一起长 */
export function boxMetrics(size: number): { lineH: number; padX: number; padY: number; minW: number; minH: number; lift: number } {
    const k = size / TEXT.size;
    return {
        lineH: BOX.lineH * k, padX: BOX.padX * k, padY: BOX.padY * k,
        minW: BOX.minW * k, minH: BOX.minH * k, lift: TEXT.lift * k,
    };
}

/**
 * 各态的画布尺寸：活动框**横向由最长那行撑开、纵向由行数长高**，其余是死尺寸；
 * 分叉合并条照 **连接活动在哪一侧** 可横可竖（`vertical` 由布局按行号定）
 * @param node 这颗节点
 * @param text 活动文字档（字号与字体）：框宽按它量、行高与内边距按同一比例长
 * @param vertical 分叉合并条竖不竖：竖条厚在横、长在纵
 * @param fork 分叉合并条的长度与厚度（样式页可调，缺省就是原生那身）
 * @returns 宽高
 */
export function nodeSize(node: ActNode, text: ActText = ACT_TEXT, vertical = false, fork: ActFork = FORK): { w: number; h: number } {
    if (node.kind === 'action') {
        const lines = wrapText(node.text);
        const metrics = boxMetrics(text.size);
        const wide = Math.max(...lines.map(line => textWidth(line, actFontOf(text), text.size)));
        return {
            w: Math.max(Math.round(metrics.minW), Math.round(wide) + Math.round(2 * metrics.padX)),
            h: Math.max(Math.round(metrics.minH), Math.round(lines.length * metrics.lineH + 2 * metrics.padY)),
        };
    }
    if (node.kind === 'decision') return { w: DIAMOND.halfW * 2, h: DIAMOND.halfH * 2 };
    if (node.kind === 'fork') return vertical ? { w: fork.thick, h: fork.len } : { w: fork.len, h: fork.thick };
    const dot = node.kind === 'initial' ? DOT.init : DOT.outer;
    return { w: dot * 2, h: dot * 2 };
}

/** 框内文字折行后以框心为准摊开，活动图、流程图及手改共用。 */
export function nodeRows(node: ActNode, at: ActPoint, text: ActText) {
    const lines = wrapText(node.text), { lineH, lift } = boxMetrics(text.size);
    const first = at.y - (lines.length - 1) * lineH / 2 + lift;
    return lines.map((line, i) => ({ line, x: round(at.x), y: round(first + i * lineH) }));
}

/** 保留两位小数：路径数据不需要十几位 */
export function round(n: number): number {
    return Math.round(n * 100) / 100;
}

/* ---------- 分支文字摆在哪 ---------- */

/** 文字占的那块：宽高各留一点余量，白描边也算进去 */
export function labelBox(x: number, y: number, wide: number): ActRect {
    return { x: x - wide / 2 - 2, y: y - LABEL.size, w: wide + 4, h: LABEL.size * 2 };
}

/** 两块矩形压掉多少**面积**：分开就是 0。挑哪一侧摆字要比大小，光有"压没压上"不够 */
export function crush(a: ActRect, b: ActRect): number {
    const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
    const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
    return w > 0 && h > 0 ? w * h : 0;
}

/** 字框探到画布框**外头**去的面积：探出去那半截字会被 SVG 自己的边裁掉，挑左右侧时得算进来 */
export function stray(box: ActRect, frame: ActRect): number {
    return box.w * box.h - crush(box, frame);
}

/** 折线上从起点沿**弧长**走 `far` px 落脚的那一点，连同它那一截的方向 */
function walk(points: ActPoint[], far: number): { at: ActPoint; ux: number; uy: number } {
    let behind = 0;
    for (let i = 1; i < points.length; i++) {
        const from = points[i - 1]!, dx = points[i]!.x - from.x, dy = points[i]!.y - from.y;
        const run = Math.hypot(dx, dy);
        if (behind + run < far) { behind += run; continue; }
        const share = run > 0 ? (far - behind) / run : 0;
        return { at: { x: from.x + dx * share, y: from.y + dy * share }, ux: run > 0 ? dx / run : 1, uy: run > 0 ? dy / run : 0 };
    }
    return { at: points[points.length - 1]!, ux: 1, uy: 0 };
}

/**
 * 菱形分支线上那行字落脚的那一点，连同它那一截的方向（用户定的）
 * 曼哈顿线取**离起点最近那一段的中点**——字就贴在菱形这一头，不甩到线的那一头去；
 * 斜线那一整根就是一段，"最近那一段的中点"没意义，直接照下面这条底线办。
 * 两种走向共守一条底线：**文字的边缘离起点 `LABEL.edge`**——首段短的时候（46px 的中点离顶点才
 * 23px，字的半边 34px 就压回菱形身上去了）沿线段往外让；让到哪儿由字多宽定，不写死
 * @param points 折线的点串（起点、拐点…终点）
 * @param wide 那行字的宽度——"边缘离起点多远"得拿它折成"中心离起点多远"
 * @returns 那一处锚点与方向
 */
function nearStart(points: ActPoint[], wide: number): { at: ActPoint; ux: number; uy: number } {
    const head = points[0]!, next = points[1] ?? head;
    const run = Math.hypot(next.x - head.x, next.y - head.y);
    const ux = run > 0 ? (next.x - head.x) / run : 1, uy = run > 0 ? (next.y - head.y) / run : 0;
    /* 字框半边在这一截方向上有多长：斜着量得把宽、高按两个方向的分量摊开 */
    const half = (wide / 2 + 2) * Math.abs(ux) + LABEL.size * Math.abs(uy);
    const floor = LABEL.edge + half;
    /* 两点的、横竖都不平，才是斜线 */
    const slant = points.length === 2 && Math.abs(next.x - head.x) > 1 && Math.abs(next.y - head.y) > 1;
    return walk(points, slant ? floor : Math.max(run / 2, floor));
}

/**
 * 分支文字的落点：**离起点最近那一处锚点**，再朝线的垂向挪 4px（用户定的）
 *
 * 从前两套摆法（直线的"沿连线一站一站找空地"、折线的"搁在进目标前那截横线上"）字离线远近不一，
 * 实测 9/11/26px 都有，同一张图里也参差不齐；现在位置只由线的形状与长度定，一条线一个地方。
 * 垂向有两侧，取压框面积小的那一侧；两侧一样（都不压）就留在线**行进方向的左手边**
 * @param points 折线的点串（起点、拐点…终点）
 * @param text 那行小字 @param blocks 图里除这两端以外的所有框，加已摆下的别处文字
 * @param frame 画布框：字骑到画布边上会被裁掉，这一侧的代价得跟压框一起比
 * @param shift 手改拖出来的那一段偏移（见第 21 条末：拖过的字跟着线走）；不给就是引擎自己摆
 * @returns 文字基线和它占的矩形（后续的分支文字要躲它）
 */
export function branchLabel(points: ActPoint[], text: string, blocks: ActRect[], frame: ActRect,
    shift?: ActPoint) {
    const wide = textWidth(text, LABEL_FONT);
    const anchor = nearStart(points, wide);
    /** 在 `anchor` 那一点朝线的垂向挪 `side` px：正数落在行进方向的左手边（横线上就是线的上方）；
        `dx`/`dy` 再整颗字平移一段——手改拖过的那条线才带得动 */
    const beside = (side: number, dx = 0, dy = 0) => {
        const x = anchor.at.x + anchor.uy * side + dx, y = anchor.at.y - anchor.ux * side + dy;
        return {
            text, x: round(x), y: round(y + LABEL.size / 3),
            box: labelBox(x, y, wide),
        };
    };

    const total = (spot: { box: ActRect }): number =>
        blocks.reduce((sum, block) => sum + crush(spot.box, block), 0) + stray(spot.box, frame);
    /* ① 选边照**零偏移**比：把偏移掺进这一比，字被拖过线的另一侧时它会翻边、在线法向跳 2*LABEL.gap，
       而且基准随偏移变，成了循环定义；② 选好边再整颗平移——`最终位置 = 引擎的落点 + shift` 是硬等式 */
    const above = beside(LABEL.gap), below = beside(-LABEL.gap);
    const side = total(above) <= total(below) ? LABEL.gap : -LABEL.gap;
    return beside(side, shift?.x ?? 0, shift?.y ?? 0);
}
