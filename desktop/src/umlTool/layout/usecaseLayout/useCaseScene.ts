/*
 * 用例图的画法（与布局无关）：座位表定好中心后，这一支负责把线、火柴人、椭圆、箭头与
 * 系统边界框画出来。力导向与边框型两档共用同一套笔——差别只在座位表与椭圆尺子。
 *
 * 记号照手改重画（composeDiagram）那一套发：节点是带 data-node 的
 * `<g transform="translate">`、线是 `<line>`、贴线标签是 translate+rotate 的组——
 * 「再抽取」认的就是这套，因此两种布局的图都能直接进手改。
 */

import { ACTOR_STICK_PATH, DIAGRAM_FONT, TITLE_FONT } from '../../constants.ts';
import { ellipseHeadAt, USECASE_ACTOR_GEN, USECASE_ACTOR_MASK, USECASE_ACTOR_STYLE, USECASE_ELLIPSE_RATIO, USECASE_FRAME, USECASE_GEN_HEAD, USECASE_GRADIENT, USECASE_GRADIENT_EL, USECASE_LABEL, USECASE_STROKE } from '../../diagramStyles/usecase.ts';
import { esc } from '../../svgEscape.ts';
import { afterSvgOpen, svgId, textWidth } from '../shared.ts';

/** 用例图与 ER 图共用的文字档：字号与字体 */
export type UseCaseText = { size: number; font: string };

/** 图上的一颗节点：id 是稳定把手，label 才是那行字 */
export type SceneNode = { id: string; label: string };

/** 一根关系：from/to 都是节点 id */
export type SceneEdge = { from: string; to: string; kind: 'assoc' | 'include' | 'extend' | 'generalize' };

/** 一张用例图的语义：两种布局都吃这一份 */
export type SceneSpec = { actors: SceneNode[]; useCases: SceneNode[]; relations: SceneEdge[] };

/** 一颗节点占的座位：中心 + 盒（盒用于布局与量边，画形时按自己的尺子） */
export type UseCaseSeat = { x: number; y: number; w: number; h: number };

/** 画这张图要的几样：文字档、椭圆尺子、是否带系统边界框、版心与根标签记号 */
type Placement = {
    spec: SceneSpec;
    seats: ReadonlyMap<string, UseCaseSeat>;
    text: UseCaseText;
    tagText: UseCaseText;
    /** 用例椭圆的半宽半高：力导向那档大、边框型那档紧凑，各按自己的尺子 */
    radiiOf: (label: string) => { rx: number; ry: number };
    /** 画不画系统边界框（只有边框型那档有） */
    frame?: boolean;
    framePad?: number;
    /** 整幅 viewBox 四至 */
    view: { x: number; y: number; w: number; h: number };
    /** 根 svg 的 id：applyStyle 的规则表靠它加前缀 */
    rootId: string;
    /** 根上的图种记号（usecase / usecase-bands） */
    dataDiagram: string;
};

/** 带字连线的最短长度里，标签两侧各留的空档（与既有口径一致） */
const TAG_ROOM = 24;

/** 用例标签一行最多量到多宽就折行（与手改区同一口径） */
const LABEL_WRAP_W = 120;

/** 文字行高：15px 字下 21px（与手改区一致） */
const LINE_H = 1.4;

/**
 * 用例标签按真实字宽折行：一行最多 120px，中文逐字断
 * @param label 原文 @param text 文字档
 * @returns 行数组；空标签给一行空串
 */
export function wrapUseCaseLabel(label: string, text: UseCaseText): string[] {
    const body = label.trim();
    if (!body) return [''];
    const font = `${text.size}px ${text.font}`;
    const lines: string[] = [];
    for (let rest = body; rest.length > 0;) {
        let cut = 1;
        while (cut < rest.length && textWidth(rest.slice(0, cut + 1), font) <= LABEL_WRAP_W) cut++;
        lines.push(rest.slice(0, cut));
        rest = rest.slice(cut);
    }
    return lines.length > 0 ? lines : [''];
}

/**
 * 力导向那档的用例椭圆尺子：字越宽椭圆越大，高按行数放行距；下限保住一颗圈住短标签的圆
 * @param label 用例标签 @param text 文字档
 * @returns 半宽半高
 */
export function stressUseCaseRadii(label: string, text: UseCaseText): { rx: number; ry: number } {
    const lines = wrapUseCaseLabel(label, text);
    const widest = Math.max(...lines.map(line => textWidth(line, `${text.size}px ${text.font}`)));
    const rx = Math.max(93, Math.ceil(widest / 2 + 38));
    const byRows = lines.length * Math.round(text.size * LINE_H) + 26;
    return { rx, ry: Math.round(Math.max(rx * USECASE_ELLIPSE_RATIO, byRows)) };
}

/**
 * 力导向那档的参与者盒：火柴人（头顶 -35、脚 28）+ 脚下那行名字，四周再让一档呼吸
 * @param label 参与者标签 @param text 文字档
 * @returns 宽高（以节点中心为原点）
 */
export function stressActorBox(label: string, text: UseCaseText): { w: number; h: number } {
    const labelW = textWidth(label, `${text.size}px ${text.font}`);
    return { w: Math.max(2 * USECASE_ACTOR_MASK.rx, labelW + 8) + 16, h: 35 + USECASE_LABEL.drop + text.size + 16 };
}

/**
 * 带字连线要留出来的长度：标签真量出来的宽 + 两侧空档
 * @param tagText 连线标记那一档
 * @returns include/extend 边的 min 长度
 */
export function useCaseTagRoom(tagText: UseCaseText): number {
    const font = `${tagText.size}px ${tagText.font}`;
    return Math.max(textWidth('«include»', font), textWidth('«extend»', font)) + TAG_ROOM * 2;
}

/** 两种布局都连接节点中心，箭尖取直线与目标轮廓的交点。 */
export function route(layout: Placement) {
    const { spec, seats, radiiOf } = layout;
    const ellipses = new Map(spec.useCases.map(node => [node.id, radiiOf(node.label)]));
    const edges = spec.relations.map(({ from, to, kind }) => {
        const a = seats.get(from)!, b = seats.get(to)!;
        const head = kind === 'assoc' ? null : ellipseHeadAt(a, b, ellipses.get(to) ?? USECASE_ACTOR_GEN);
        return { a, b, kind, head };
    });
    return { ...layout, edges, ellipses };
}

/** @param opts 两种布局共享的场景 @returns 边界、连线、节点和箭头按层叠放的 SVG */
export function emitSvg(opts: ReturnType<typeof route>): string {
    const { spec, seats, text, tagText, edges, ellipses } = opts;
    const at = (id: string): UseCaseSeat => seats.get(id)!;
    const parts: string[] = [];

    /* 第一步：系统边界框（只有边框型那档）——只围用例区，演员两列在框外 */
    if (opts.frame) {
        const pad = opts.framePad ?? 26;
        const boxes = spec.useCases.map(node => {
            const seat = at(node.id), radii = ellipses.get(node.id)!;
            return { x: seat.x, y: seat.y, rx: radii.rx, ry: radii.ry };
        });
        if (boxes.length > 0) {
            const fx0 = Math.min(...boxes.map(b => b.x - b.rx)) - pad;
            const fx1 = Math.max(...boxes.map(b => b.x + b.rx)) + pad;
            const fy0 = Math.min(...boxes.map(b => b.y - b.ry)) - pad;
            const fy1 = Math.max(...boxes.map(b => b.y + b.ry)) + pad;
            parts.push(`<rect class="xiao-uc-frame" x="${r(fx0)}" y="${r(fy0)}" width="${r(fx1 - fx0)}" height="${r(fy1 - fy0)}" `
                + `rx="${USECASE_FRAME.radius}" fill="none" stroke="${USECASE_FRAME.stroke}" stroke-width="${USECASE_FRAME.width}"/>`);
        }
    }

    /* 第二步：线（画在形底下）：关联实线、include/extend 虚线带标签、泛化实线带空心三角 */
    for (const { a, b, kind } of edges) {
        parts.push(useCaseEdge(a, b, kind));
        if (kind === 'include' || kind === 'extend') parts.push(edgeTag(a, b, kind, tagText));
    }

    /* 第三步：形：参与者 = 遮挡椭圆 + 火柴人 + 脚下标签；用例 = 渐变椭圆 + 居中文字 */
    for (const node of spec.actors) {
        const seat = at(node.id);
        parts.push(`<ellipse data-node="${esc(node.id)}" class="xiao-actor-mask xiao-hollow" cx="${r(seat.x)}" cy="${r(seat.y)}" `
            + `rx="${USECASE_ACTOR_MASK.rx}" ry="${USECASE_ACTOR_MASK.ry}" style="fill:#ffffff !important;stroke:none !important"></ellipse>`);
        parts.push(`<g data-node="${esc(node.id)}" style="cursor:grab" transform="translate(${r(seat.x)},${r(seat.y)})">`
            + `<path class="basic label-container usecase-actor-stick" ${USECASE_ACTOR_STYLE} d="${ACTOR_STICK_PATH}"></path>`
            + `<g class="label" transform="translate(0, ${USECASE_LABEL.drop})"><text text-anchor="middle" font-size="${text.size}" fill="#333">${esc(node.label)}</text></g></g>`);
    }
    for (const node of spec.useCases) {
        const seat = at(node.id);
        const { rx, ry } = ellipses.get(node.id)!;
        parts.push(`<g data-node="${esc(node.id)}" style="cursor:grab" transform="translate(${r(seat.x)},${r(seat.y)})">`
            + `<ellipse rx="${r(rx)}" ry="${r(ry)}" style="fill:url(#${USECASE_GRADIENT.id});stroke:${USECASE_STROKE}"></ellipse>`
            + `<g class="label">${textLines(node.label, text)}</g></g>`);
    }

    /* 第四步：三角头补在最后（最上层，不被遮挡椭圆埋掉）：泛化空心、include/extend 实心 */
    for (const { head, kind } of edges) if (head) parts.push(edgeHead(head, kind !== 'generalize'));

    const { x, y, w, h } = opts.view;
    return withUsecaseRules(`<svg id="${opts.rootId}" xmlns="http://www.w3.org/2000/svg" data-diagram="${opts.dataDiagram}" `
        + `viewBox="${r(x)} ${r(y)} ${r(w)} ${r(h)}"><defs>${USECASE_GRADIENT_EL}</defs>`
        + parts.join('') + '</svg>');
}

/**
 * 用例里的文字：按行 tspan 居中；单行也走同一支，字块在椭圆里垂直居中
 * @param label 标签 @param text 文字档
 * @returns 一个 `<text>` 元素
 */
function textLines(label: string, text: UseCaseText): string {
    const lines = wrapUseCaseLabel(label, text);
    const lineH = Math.round(text.size * LINE_H);
    const startY = -((lines.length - 1) * lineH) / 2 + text.size / 3;
    return `<text text-anchor="middle" font-size="${text.size}" fill="#333">`
        + lines.map((line, i) => `<tspan x="0" y="${r(startY + i * lineH)}">${esc(line)}</tspan>`).join('')
        + '</text>';
}

/**
 * 两心连一线：虚实与泛化都记在属性上（composeDiagram 与再抽取共认这一份记号）
 * @param a 起点 @param b 终点 @param kind 关系四种
 * @returns 一条 line
 */
function useCaseEdge(a: UseCaseSeat, b: UseCaseSeat, kind: SceneEdge['kind']): string {
    const dashed = kind === 'include' || kind === 'extend';
    const mark = dashed ? ' stroke-dasharray="2 2"' : kind === 'generalize' ? ' data-kind="generalize"' : '';
    return `<line x1="${r(a.x)}" y1="${r(a.y)}" x2="${r(b.x)}" y2="${r(b.y)}" stroke="#333333" stroke-width="1.4" `
        + `class="edge-thickness-normal edge-pattern-${dashed ? 'dashed' : 'solid'}"${mark}/>`;
}

/**
 * «include»/«extend» 贴线标签：按斜率旋转、沿法线提升
 * @param a 起点 @param b 终点 @param kind 关系种类 @param text 连线标记那一档
 * @returns 标签组
 */
function edgeTag(a: UseCaseSeat, b: UseCaseSeat, kind: string, text: UseCaseText): string {
    const along = Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI;
    const deg = along > 90 ? along - 180 : along <= -90 ? along + 180 : along;
    const rad = deg * Math.PI / 180;
    const lift = USECASE_LABEL.lift + USECASE_LABEL.droop;
    const ax = (a.x + b.x) / 2 + Math.sin(rad) * lift, ay = (a.y + b.y) / 2 - Math.cos(rad) * lift;
    return `<g class="edgeLabel" transform="translate(${r(ax)},${r(ay)}) rotate(${r(deg)})">`
        + `<text y="${USECASE_LABEL.droop}" text-anchor="middle" font-size="${text.size}" fill="#333">«${kind}»</text></g>`;
}

/**
 * 三角头：尖贴着箭头指着的那颗形状的边界、沿连线方向。
 * 三点直接算成画布绝对坐标，不套 translate/rotate 组——空心那笔引整幅坐标渐变。
 * @param head 走线阶段确定的箭尖位置和方向
 * @param solid 实心（include/extend）还是空心（泛化）
 * @returns 三角 path
 */
function edgeHead(head: NonNullable<ReturnType<typeof ellipseHeadAt>>, solid: boolean): string {
    const rad = head.deg * Math.PI / 180, cos = Math.cos(rad), sin = Math.sin(rad);
    /** @param bx 三角本地的横坐标 @param by 三角本地的纵坐标 @returns 画布绝对坐标串 */
    const at = (bx: number, by: number): string => `${r(head.x + bx * cos - by * sin)},${r(head.y + bx * sin + by * cos)}`;
    const d = `M ${r(head.x)},${r(head.y)} L ${at(-USECASE_GEN_HEAD.back, -USECASE_GEN_HEAD.half)} `
        + `L ${at(-USECASE_GEN_HEAD.back, USECASE_GEN_HEAD.half)} z`;
    return solid ? `<path d="${d}" fill="#333333"/>`
        : `<path d="${d}" fill="#FFFFFF" stroke="#333333" stroke-width="1" class="xiao-hollow"/>`;
}

/**
 * 最后一道：图里那行字换成宋体——两条规则都带 !important，压得过上游写下的那几份；
 * 标题（.xiao-title 那颗）除外，仍是 TITLE_FONT 那套
 * @param svg 已画好的 SVG
 * @returns 挂好规则表的 SVG；认不出根 svg 的 id 时原样返回
 */
export function withUsecaseRules(svg: string): string {
    const id = svgId(svg);
    if (!id) return svg;
    const rule = `<style>#${id} text{font-family:${DIAGRAM_FONT} !important}` +
        `#${id} .label{font-family:${DIAGRAM_FONT} !important}` +
        `#${id} .xiao-title text{font-family:${TITLE_FONT} !important}</style>`;
    return afterSvgOpen(svg, rule);
}

/** 两位小数 */
function r(n: number): number {
    return Math.round(n * 100) / 100;
}
