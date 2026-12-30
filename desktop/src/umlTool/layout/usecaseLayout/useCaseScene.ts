/* 力导向与边框型共用的文字度量和走线；场景只保留图元要用的坐标与内容。 */
import { ellipseHeadAt, USECASE_ACTOR_GEN, USECASE_ACTOR_MASK, USECASE_ELLIPSE_RATIO, USECASE_GEN_HEAD, USECASE_LABEL } from '../../diagramStyles/usecase.ts';
import { textWidth } from '../shared.ts';

export type UseCaseText = { size: number; font: string };
export type SceneNode = { id: string; label: string };
export type SceneEdge = { from: string; to: string; kind: 'assoc' | 'include' | 'extend' | 'generalize' };
export type SceneSpec = { actors: SceneNode[]; useCases: SceneNode[]; relations: SceneEdge[] };
export type UseCaseSeat = { x: number; y: number; w: number; h: number };

type Placement = {
    spec: SceneSpec;
    seats: ReadonlyMap<string, UseCaseSeat>;
    text: UseCaseText;
    tagText: UseCaseText;
    radiiOf: (label: string) => { rx: number; ry: number };
    frame?: boolean;
    framePad?: number;
    view: { x: number; y: number; w: number; h: number };
    rootId: string;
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
export function route({ spec, seats, radiiOf, text, tagText, frame, framePad, view, rootId, dataDiagram }: Placement) {
    const actors = spec.actors.map(({ id, label }) => {
        const { x, y } = seats.get(id)!;
        return { id, x, y, ...USECASE_ACTOR_MASK, label, size: text.size, drop: USECASE_LABEL.drop };
    });
    const useCases = spec.useCases.map(({ id, label }) => {
        const { x, y } = seats.get(id)!;
        const lines = wrapUseCaseLabel(label, text);
        const lineH = Math.round(text.size * LINE_H);
        const startY = -((lines.length - 1) * lineH) / 2 + text.size / 3;
        return { id, x, y, ...radiiOf(label), size: text.size,
            lines: lines.map((line, i) => ({ line, y: startY + i * lineH })) };
    });

    const ellipses = new Map(useCases.map(node => [node.id, node]));
    const edges = spec.relations.map(({ from, to, kind }) => {
        const a = seats.get(from)!, b = seats.get(to)!;
        const head = kind === 'assoc' ? null : ellipseHeadAt(a, b, ellipses.get(to) ?? USECASE_ACTOR_GEN);
        const tag = kind === 'include' || kind === 'extend' ? edgeTag(a, b, kind, tagText) : null;
        return { a, b, kind, tag, head: head && triangle(head) };
    });
    return { rootId, dataDiagram, view, actors, useCases, edges, frame: frame ? frameOf(useCases, framePad) : null };
}

/** 系统边界只围用例区，参与者两列留在框外。 */
function frameOf(boxes: { x: number; y: number; rx: number; ry: number }[], pad = 26) {
    if (!boxes.length) return null;
    const x = Math.min(...boxes.map(b => b.x - b.rx)) - pad;
    const right = Math.max(...boxes.map(b => b.x + b.rx)) + pad;
    const y = Math.min(...boxes.map(b => b.y - b.ry)) - pad;
    const bottom = Math.max(...boxes.map(b => b.y + b.ry)) + pad;
    return { x, y, width: right - x, height: bottom - y };
}

/** 贴线标签按斜率旋转，沿法线提升，字始终朝上。 */
function edgeTag(a: UseCaseSeat, b: UseCaseSeat, kind: string, text: UseCaseText) {
    const along = Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI;
    const deg = along > 90 ? along - 180 : along <= -90 ? along + 180 : along;
    const rad = deg * Math.PI / 180;
    const lift = USECASE_LABEL.lift + USECASE_LABEL.droop;
    const x = (a.x + b.x) / 2 + Math.sin(rad) * lift, y = (a.y + b.y) / 2 - Math.cos(rad) * lift;
    return { x, y, deg, drop: USECASE_LABEL.droop, label: `«${kind}»`, size: text.size };
}

/** 箭头三点用画布绝对坐标，空心箭头才能沿用整幅图的渐变。 */
function triangle(head: NonNullable<ReturnType<typeof ellipseHeadAt>>) {
    const rad = head.deg * Math.PI / 180, cos = Math.cos(rad), sin = Math.sin(rad);
    const { back, half } = USECASE_GEN_HEAD;
    const base = (offset: number) => ({ x: head.x - back * cos - offset * sin, y: head.y - back * sin + offset * cos });
    return { tip: head, left: base(-half), right: base(half) };
}
