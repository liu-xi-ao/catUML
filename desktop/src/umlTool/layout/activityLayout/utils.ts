/*
 * 活动图引擎的底料：类型、版式常量与纯工具。
 *
 * 常量这一节就是用户的版式规格（色号是当面给的，照抄，不掺仓里的调色板），
 * 记档在 ACTIVITY-LAYOUT.md；下面的工具全是纯函数——量字、折行、箭头、文字摆位。
 * 渲染与手改（activityEditor）都从这里取，谁也不依赖谁。
 * 走线那一族的记录、常数与几何判据在 ../../routing/geometry.ts（走线器搬走时分的家）。
 */

import type { ActNode, ActPoint, ActRect } from '../../diagramStyles/act.ts';
import { HEAD } from '../../routing/geometry.ts';
import { ACTIVITY_INK, ACTIVITY_LANE_BAR, ACTIVITY_LANE_INK, ACTIVITY_LINE } from '../../diagramStyles/activity.ts';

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
/** 分叉合并条的定色（用户给的色号，照抄）与无边框 */
export const FORK_FILL = '#0080C0';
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

/** 图里所有的字都这一个黑、连线与描边的蓝、泳道的底色，与类图同一族的宋体——一屏里三张图是一套字 */
export const INK = ACTIVITY_INK;
export const LINE = ACTIVITY_LINE;
export const LANE_INK = ACTIVITY_LANE_INK;
export const LANE_BAR = ACTIVITY_LANE_BAR;

/** @param text 活动文字档 @returns 量宽用的 CSS 字体串：字号与字体都照着画出来那份写，量出的宽才等于画出来的宽 */
export const actFontOf = (text: ActText): string => `${text.size}px ${text.font}`;
/** 分支文字的字体串，同上 */
export const LABEL_FONT = `${LABEL.size}px SimSun,"宋体",serif`;

/* 渐变、样式表与三态填充的唯一源头在 diagramStyles/activity.ts（活动图那份样式配置）；
   这里引进来转出老名字，渲染与手改照旧从本模块取 */
import {
    ACTIVITY_BOX_BORDER as BOX_BORDER,
    ACTIVITY_CSS as CSS,
    ACTIVITY_DECISION_GRADIENT_DEF as DECISION_GRADIENT_DEF,
    ACTIVITY_DECISION_GRADIENT_ID as DECISION_GRADIENT_ID,
    ACTIVITY_DEFS as DEFS,
    ACTIVITY_DIAMOND_BORDER as DIAMOND_BORDER,
    ACTIVITY_PAINT as PAINT,
    ACTIVITY_RING as RING,
} from '../../diagramStyles/activity.ts';

export { BOX_BORDER, CSS, DECISION_GRADIENT_DEF, DECISION_GRADIENT_ID, DEFS, DIAMOND_BORDER, PAINT, RING };

/* ---------- 量字与折行：框的宽跟着字走 ---------- */

/** 量字的画布：只建一次，之后换字体串重复用 */
let measure: CanvasRenderingContext2D | null | undefined;

/**
 * 量一行字画出来有多宽：活动框的宽要跟着字走
 * @param text 那一行字
 * @param font CSS 字体串
 * @param fallback 量不出来时按这个字号粗估（一个全角字约等于它）
 * @returns 宽度（像素）
 */
export function textWidth(text: string, font: string, fallback = TEXT.size): number {
    if (measure === undefined) measure = document.createElement('canvas').getContext('2d');
    if (!measure) return text.length * fallback;
    measure.font = font;
    return measure.measureText(text).width;
}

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
function boxMetrics(size: number): { lineH: number; padX: number; padY: number; minW: number; minH: number; lift: number } {
    const k = size / TEXT.size;
    return {
        lineH: BOX.lineH * k, padX: BOX.padX * k, padY: BOX.padY * k,
        minW: BOX.minW * k, minH: BOX.minH * k, lift: TEXT.lift * k,
    };
}

/**
 * 各态的画布尺寸：活动框**横向由最长那行撑开、纵向由行数长高**，其余是死尺寸；
 * 分叉合并条照 **连接活动在哪一侧** 可横可竖（`vertical` 由渲染层按行号定）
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

/** 文字进 XML 前必须转义：内核那份禁用表里没有 `&`，不转一份真会被 decode 拒收 */
export function escapeXml(text: string): string {
    return text.replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[ch]!));
}

/** 保留两位小数：路径数据不需要十几位 */
export function round(n: number): number {
    return Math.round(n * 100) / 100;
}

/* ---------- 画一颗泳道、画一颗节点：引擎与手改层共用这一份 ---------- */

/**
 * 一条泳道那三件：底框（隔道换一档白）、头带、道名。
 * 抽出来是给手改层重画的（见 activityEditor 的 composeActivitySvg）——画法两处各写一份迟早漂
 * @param lane 这条泳道 @param x 左沿 @param w 宽 @param h 高（几条道共用同一个） @param dark 底框用暗一档的白
 * @returns 一颗 `<g data-lane>` 包住的三件；道名另带 `data-lane-name`，双击改道名认它；
 *           底框另带 `data-lane-body="light|dark"`——样式落笔靠它分浅道深道两笔认领
 */
export function laneSvg(lane: ActLane, x: number, w: number, h: number, dark: boolean): string {
    const id = escapeXml(lane.id);
    return `<g data-lane="${id}">`
        + `<rect data-lane-body="${dark ? 'dark' : 'light'}" x="${round(x)}" y="0" width="${round(w)}" height="${round(h)}" `
        + `fill="${dark ? '#F4FBFF' : '#FFFFFF'}" stroke="${LANE_INK}"/>`
        + `<rect x="${round(x)}" y="0" width="${round(w)}" height="${LANE_TAB}" fill="${LANE_BAR}" stroke="${LANE_INK}"/>`
        + `<text data-lane-name="${id}" x="${round(x + w / 2)}" y="${LANE_TAB / 2 + 5}" text-anchor="middle" `
        + `font-size="14" font-weight="bold" fill="${INK}">${escapeXml(lane.name)}</text></g>`;
}

/**
 * 一颗节点：起始圆 / 活动框（带折好的几行字）/ 判断菱形 / 终止牛眼 / 分叉合并条，五态的画法。
 * **宽高由调用方给**（全是 nodeSize 量的那一份），这里只摆位置——量字与画字共守同一把尺子
 * @param node 这颗节点 @param at 它的中心 @param box 它的画布尺寸
 * @param text 活动文字档（字号与字体）：字号决定基线补偿，字折几行以框心为准摊开
 * @returns 一颗 `<g data-node>` 包住的图形（记号见 ACTIVITY-LAYOUT.md 第 23 条）
 */
export function nodeSvg(node: ActNode, at: ActPoint, box: { w: number; h: number }, text: ActText = ACT_TEXT): string {
    const tag = `<g data-node="${escapeXml(node.id)}" data-kind="${node.kind}" `
        + `data-lane="${escapeXml(node.lane)}" data-at="${round(at.x)},${round(at.y)}">`;
    if (node.kind === 'final')
        return tag + `<circle class="xiao-hollow" cx="${round(at.x)}" cy="${round(at.y)}" r="${DOT.outer}" style="${RING.outer}"/>`
            + `<circle cx="${round(at.x)}" cy="${round(at.y)}" r="${DOT.inner}" style="${RING.inner}"/></g>`;
    if (node.kind === 'decision') {
        const hw = box.w / 2, hh = box.h / 2;
        return tag + `<polygon style="${PAINT.decision}" points="${round(at.x)},${round(at.y - hh)} `
            + `${round(at.x + hw)},${round(at.y)} ${round(at.x)},${round(at.y + hh)} ${round(at.x - hw)},${round(at.y)}"/></g>`;
    }
    /* 分叉合并条：一颗实心长条，原生无边框；横竖由宽高自己带出来（见 nodeSize）。
       类名 xiao-fork-bar 是样式落笔认它的记号（颜色、边框、阴影都往这支 rect 上打）。
       描边先备好一条与填充同色的 0 宽线（color 就是填充色）：图上不见边，
       悬停时样式页把线宽抬到 3px 便自然长粗一档 */
    if (node.kind === 'fork')
        return tag + `<rect class="xiao-fork-bar" x="${round(at.x - box.w / 2)}" y="${round(at.y - box.h / 2)}" `
            + `width="${round(box.w)}" height="${round(box.h)}" fill="${FORK_FILL}" `
            + `color="${FORK_FILL}" stroke="currentColor" stroke-width="0"/></g>`;
    if (node.kind === 'initial')
        return tag + `<circle cx="${round(at.x)}" cy="${round(at.y)}" r="${DOT.init}" style="${PAINT.initial}"/></g>`;
    /* 折好的几行以框心为准上下摊开：一行时就是原来那条基线（随字号缩放的 lift）；
       字体串走单引号包（双引号在字体名里），measureText 与画出来的字共用同一份 */
    const metrics = boxMetrics(text.size);
    const lines = wrapText(node.text), first = at.y - (lines.length - 1) * metrics.lineH / 2 + metrics.lift;
    return tag + `<rect x="${round(at.x - box.w / 2)}" y="${round(at.y - box.h / 2)}" width="${box.w}" `
        + `height="${box.h}" rx="${BOX.radius}" style="${PAINT.action}"/>`
        + lines.map((line, i) => `<text data-act-text="1" x="${round(at.x)}" y="${round(first + i * metrics.lineH)}" `
            + `text-anchor="middle" font-size="${text.size}" font-family='${escapeXml(text.font)}' fill="${INK}">`
            + `${escapeXml(line)}</text>`).join('') + '</g>';
}

/* ---------- 画一条线那一串：引擎与手改层共用这一份 ---------- */

/* 画出来的每一件都贴上本线的号：手改层照 `data-edge` 认「这一段属于哪条线」，
   点它出按钮、删它、换它（见 ACTIVITY-LAYOUT.md 第 23 条） */

/**
 * 一条线的 path 元素
 * @param path 点串 @param owner 本线在 routes 里的号 @param from 起点节点 id @param to 终点节点 id
 * @returns 一颗带记号 `<path>`：`data-from` / `data-to` 让手改层直接认两头，不必拿几何反推
 */
export function lineSvg(path: ActPoint[], owner: number, from: string, to: string): string {
    return `<path data-edge="${owner}" d="M${path.map(point => `${round(point.x)},${round(point.y)}`).join('L')}" `
        + `fill="none" stroke="${LINE}" stroke-width="1" data-from="${escapeXml(from)}" data-to="${escapeXml(to)}"/>`;
}

/**
 * 给已经画好的一件（分支文字那颗 `<text>` 或箭尖那颗 `<path>`）补上本线的号——
 * 记在**开标签**上，手改层 `closest('[data-edge]')` 才认得出点的是哪条线
 * @param svg 一件画好的元素 @param owner 本线在 routes 里的号
 * @returns 补过记号的同一件
 */
export function markEdge(svg: string, owner: number): string {
    return svg.replace(/<([a-z]+)/, `<$1 data-edge="${owner}"`);
}

/* ---------- 箭头 ---------- */

/**
 * 箭尖那颗实心三角：尖钉在形状边界上，底边只有高的一半
 * @param tip 箭尖（也就是目标形状上的落点）
 * @param ux 连线的单位向量 x
 * @param uy 同上 y
 * @returns 一颗三角的 path
 */
export function headTriangle(tip: ActPoint, ux: number, uy: number): string {
    const bx = tip.x - ux * HEAD.len, by = tip.y - uy * HEAD.len;
    const nx = -uy * HEAD.half, ny = ux * HEAD.half;
    return `<path d="M${round(tip.x)},${round(tip.y)}L${round(bx + nx)},${round(by + ny)}`
        + `L${round(bx - nx)},${round(by - ny)}Z" fill="${LINE}"/>`;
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
 * @returns 那一颗 text 与它占的矩形（后续的分支文字要躲它）
 */
export function branchLabel(points: ActPoint[], text: string, blocks: ActRect[], frame: ActRect,
    shift?: ActPoint): { svg: string; box: ActRect } {
    const wide = textWidth(text, LABEL_FONT);
    const anchor = nearStart(points, wide);
    /** 在 `anchor` 那一点朝线的垂向挪 `side` px：正数落在行进方向的左手边（横线上就是线的上方）；
        `dx`/`dy` 再整颗字平移一段——手改拖过的那条线才带得动 */
    const beside = (side: number, dx = 0, dy = 0): { svg: string; box: ActRect } => {
        const x = anchor.at.x + anchor.uy * side + dx, y = anchor.at.y - anchor.ux * side + dy;
        return {
            svg: `<text class="xiao-halo" x="${round(x)}" y="${round(y + LABEL.size / 3)}" text-anchor="middle" font-size="${LABEL.size}" `
                + `fill="${INK}" paint-order="stroke" stroke="#ffffff" stroke-width="${LABEL.halo}" `
                + `stroke-linejoin="round">${escapeXml(text)}</text>`,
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
