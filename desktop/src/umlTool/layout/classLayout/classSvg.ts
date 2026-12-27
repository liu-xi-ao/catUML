/*
 * 类图关系的输出层：按原始关系与最终点串画线、端头和文字，不从 SVG 反推几何。
 */

import { DIAMOND } from '../../constants.ts';
import { CLASS_ARROW_SIZE, CLASS_EDGE_WIDTH } from '../../diagramStyles/class.ts';
import { CLASS_RELATIONS, CLASS_RELATION_KINDS, relHeadClass, relLineClass, SOLID_HEAD_CLASS } from '../../diagramStyles/classRelations.ts';
import type { ClassRelationKind, RelationHead, RelationTail } from '../../diagramStyles/classRelations.ts';
import type { ActPoint } from '../../diagramStyles/act.ts';
import type { ClassSchema } from '../../validation/classValidation.ts';
import type { Plate, RouteMode } from '../../routing/geometry.ts';
import { midpointOf, round, textWidth } from '../shared.ts';
import { esc } from '../../svgEscape.ts';

/** 类图文字档：字号与字体由样式层递进来，框宽跟着真量出来的字走 */
export type ClassText = { size: number; font: string };

type Relation = NonNullable<ClassSchema['relations']>[number];

/** @param plates 类框 @param relations 原关系 @param routes 同序点串 @param mode 走线档 @returns SVG 关系层 */
export function emitRelations(plates: Plate[], relations: Relation[], routes: (ActPoint[] | null)[], mode: RouteMode): string {
    const boxes = plates.map(({ box: { x, y, w, h } }) => [x, y, x + w, y + h]);
    const lines: string[] = [], shapes: string[] = [], labels: string[] = [];
    for (const [rel, edge] of relations.entries()) {
        const points = routes[rel];
        if (!points || points.length < 2) continue;
        const head0 = points[0]!, neck0 = points[1]!;
        const stop = points[points.length - 1]!, back = points[points.length - 2]!;

        /* 关系种类先认出来，线色、虚实、两端形状都从样式表那一行取 */
        const kind = CLASS_RELATION_KINDS.find(k => k === edge.kind) ?? 'assoc';
        const style = CLASS_RELATIONS[kind];
        const isVirtual = kind === 'generalize' && edge.isVirtual === true;
        const virtual = isVirtual ? ' data-virtual="true"' : '';
        /* 线画到落点为止；端头自画在落点上（追加在文末，最上层，不被框盖）。
           起点形状只有组合/聚合有；箭头一律在终点：尖贴框边、身体在框外 */
        if (style.tail) shapes.push(headAt(away(head0, neck0), head0, style.tail, style.color, kind, rel));
        shapes.push(headAt(away(stop, back), stop, style.head, style.color, kind, rel));
        /* 虚拟继承：把 <<virtual>> 立在线的弧长中点，白描边当垫背、线不穿字 */
        if (isVirtual) {
            const mid = midpointOf(points);
            labels.push(`<text class="xiao-rel-virtual" x="${round(mid.x)}" y="${round(mid.y + 4)}" text-anchor="middle" font-size="12" `
                + `fill="#333333" paint-order="stroke" stroke="#FFFFFF" stroke-width="3" stroke-linejoin="round">&lt;&lt;virtual&gt;&gt;</text>`);
        }
        /* 关系名与两端重数：结构化入参写过才画，逐档避让后落笔（见 writeEdgeTexts） */
        writeEdgeTexts(labels, points, edge, isVirtual);
        const d = `M${points.map(p => round(p.x) + ',' + round(p.y)).join('L')}`;
        lines.push(`<path d="${d}" fill="none" data-kind="${kind}" data-rel="${rel}" data-mode="${mode}" class="${relLineClass(kind)}" stroke="${style.color}" stroke-width="${CLASS_EDGE_WIDTH}"${style.dash ? ' stroke-dasharray="2 2"' : ''}${virtual}/>`);
    }
    return lines.join('') + shapes.join('') + labels.join('');

    /**
     * 从这一端的落点**沿这条线离开框**的方向：形状顺它画（菱形往外长、三角尖贴框边身体在框外）。
     * 从前这个方向取的是框边法线——斜线落到边上时法线跟线不一路，形状就歪着挂在框边
     * @param at 这一端的落点 @param from 紧挨着它的那个点
     * @returns 单位向量
     */
    function away(at: ActPoint, from: ActPoint): [number, number] {
        const run = Math.hypot(from.x - at.x, from.y - at.y) || 1;
        return [(from.x - at.x) / run, (from.y - at.y) / run];
    }

    /**
     * 在落点上画端头（贴着框边、沿连线方向）
     * @param dir 离开框的方向（见 away）
     * @param at 落点
     * @param what 端头画法（见 classRelations.ts）
     * @param color 这一种关系的线色
     * @param kind 关系种类（类名要带它）
     * @param rel 这条关系的号（与躯干同号，样式页悬停时一起亮）
     * @returns 那颗形状的 path
     */
    function headAt(dir: [number, number], at: ActPoint, what: RelationHead | RelationTail,
        color: string, kind: ClassRelationKind, rel: number): string {
        const [ux, uy] = dir, px = -uy, py = ux, { x, y } = at;
        const cls = relHeadClass(kind);
        const wing = (len: number, half: number) =>
            `${round(x + ux * len + px * half)},${round(y + uy * len + py * half)}`;
        const tri = `M${wing(0, 0)}L${wing(CLASS_ARROW_SIZE, CLASS_ARROW_SIZE / 2)}L${wing(CLASS_ARROW_SIZE, -CLASS_ARROW_SIZE / 2)}Z`;
        const diamond = `M${wing(0, 0)}L${wing(DIAMOND.long / 2, DIAMOND.short / 2)}L${wing(DIAMOND.long, 0)}L${wing(DIAMOND.long / 2, -DIAMOND.short / 2)}Z`;
        /* 两头的着色与关系号：躯干、菱形、三角同号，样式页悬停时一起亮 */
        const ink = `stroke="${color}" stroke-width="${CLASS_EDGE_WIDTH}" data-rel="${rel}"`;
        /* 空心三角与空心菱形：内部白底（xiao-hollow 跟画布底色走），描边就是线色 */
        if (what === 'hollow-triangle')
            return `<path class="${cls} xiao-hollow" d="${tri}" fill="#FFFFFF" ${ink}/>`;
        if (what === 'hollow-diamond')
            return `<path class="${cls} xiao-hollow" d="${diamond}" fill="#FFFFFF" ${ink}/>`;
        /* 开放 V 形：两条腰、不封底（依赖与关联用它） */
        if (what === 'open-arrow')
            return `<path class="${cls}" d="M${wing(CLASS_ARROW_SIZE, CLASS_ARROW_SIZE / 2)}L${wing(0, 0)}L${wing(CLASS_ARROW_SIZE, -CLASS_ARROW_SIZE / 2)}" fill="none" ${ink}/>`;
        /* 实心菱形（组合）：填充与描边都是一套线色，改色时两边一起走 */
        return `<path class="${cls} ${SOLID_HEAD_CLASS}" d="${diamond}" fill="${color}" ${ink}/>`;
    }

    /**
     * 关系上的字：名字摆在折线一侧（竖线摆左右、横线摆上下），重数贴着自己那一头再让到线侧。
     * 逐档试位置，躲开类框与已经落下的字；一圈都躲不开才退回线上老位置（白描边垫底，至少字还认得出）
     * @param sink 收字的数组 @param points 这条关系的折线
     * @param text 关系名与两端重数 @param virtual 是不是虚拟继承（名字要给 <<virtual>> 让出位置）
     */
    function writeEdgeTexts(sink: string[], points: ActPoint[], text: Relation, virtual: boolean): void {
        type Anchor = 'start' | 'middle' | 'end';
        const halo = 'fill="#333333" paint-order="stroke" stroke="#FFFFFF" stroke-width="3" stroke-linejoin="round"';
        const first = points[0]!, second = points[1]!;
        const last = points[points.length - 1]!, prev = points[points.length - 2]!;

        /* 落过字的框：后面的字绕开它们，关系名与重数不叠在一起 */
        const inked: number[][] = [];
        const overlaps = (a: number[], b: number[]): boolean =>
            a[0]! < b[2]! && b[0]! < a[2]! && a[1]! < b[3]! && b[1]! < a[3]!;
        /** 12px 字块的估计框：anchor 决定字从 x 往哪边铺，基线上下各让一点 @param x 锚点 @param y 基线 @param width 估宽 @param anchor 对齐 */
        const textBox = (x: number, y: number, width: number, anchor: Anchor): number[] => {
            const left = anchor === 'start' ? x : anchor === 'end' ? x - width : x - width / 2;
            return [left, y - 11, left + width, y + 2];
        };
        /** 这个位置空不空：不压类框、不压已经落下的字 @param box 待放的框 */
        const isFree = (box: number[]): boolean =>
            !boxes.some(b => overlaps(b, box)) && !inked.some(other => overlaps(other, box));

        /* 虚拟继承的 <<virtual>> 已经立在线上：先占住那块，关系名别盖上去 */
        const mid = midpointOf(points);
        if (virtual) inked.push(textBox(mid.x, mid.y + 4, textWidth('<<virtual>>', '12px sans-serif'), 'middle'));

        /**
         * 沿折线走到弧长比例 f 处，连同那一段的方向（字摆到线的侧边，不压在线上）
         * @param f 0~1 的弧长比例 @returns 那一处的位置与该段的方向
         */
        const pointAt = (f: number): { at: ActPoint; dir: [number, number] } => {
            const runs = points.slice(1).map((p, i) => Math.hypot(p.x - points[i]!.x, p.y - points[i]!.y));
            const want = runs.reduce((sum, run) => sum + run, 0) * f;
            let walked = 0;
            for (const [i, run] of runs.entries()) {
                if (walked + run >= want || i === runs.length - 1) {
                    const a = points[i]!, b = points[i + 1]!;
                    const t = run > 0 ? (want - walked) / run : 0;
                    return { at: { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, dir: away(a, b) };
                }
                walked += run;
            }
            return { at: first, dir: [0, -1] };
        };

        /** 落一个字：先记下它的框，再写进 SVG @param cls 类名 @param x 锚点 @param y 基线 @param anchor 对齐 @param value 字 */
        const ink = (cls: string, x: number, y: number, anchor: Anchor, value: string): void => {
            inked.push(textBox(x, y, textWidth(value, '12px sans-serif'), anchor));
            sink.push(`<text class="${cls}" x="${round(x)}" y="${round(y)}" text-anchor="${anchor}" font-size="12" ${halo}>${esc(value)}</text>`);
        };

        /* 关系名：竖线摆左右（端点朝线外，字不横跨线），横线摆上方/下方；弧长中点优先，再往两头挪 */
        if (text.label) {
            const width = textWidth(text.label, '12px sans-serif');
            const lift = virtual ? 26 : 11;
            let spot: { x: number; y: number; anchor: Anchor } | undefined;
            for (const f of [0.5, 0.35, 0.65, 0.2, 0.8]) {
                const { at, dir } = pointAt(f);
                const sides: { x: number; y: number; anchor: Anchor }[] = Math.abs(dir[1]) >= Math.abs(dir[0])
                    ? [{ x: at.x - lift, y: at.y + 4, anchor: 'end' }, { x: at.x + lift, y: at.y + 4, anchor: 'start' }]
                    : [{ x: at.x, y: at.y - 7, anchor: 'middle' }, { x: at.x, y: at.y + 17, anchor: 'middle' }];
                spot = sides.find(c => isFree(textBox(c.x, c.y, width, c.anchor)));
                if (spot) break;
            }
            const fallback = { x: mid.x, y: mid.y - 6 - (virtual ? 12 : 0), anchor: 'middle' as Anchor };
            const pick = spot ?? fallback;
            ink('xiao-rel-label', pick.x, pick.y, pick.anchor, text.label);
        }

        /* 重数：离开框 13px 再往线侧让 10px，两头各试一侧；被关系名占了就再往外让一档 */
        const mult = (value: string | undefined, at: ActPoint, from: ActPoint): void => {
            if (!value) return;
            const width = textWidth(value, '12px sans-serif');
            const [ux, uy] = away(at, from), nx = -uy, ny = ux;
            for (const run of [13, 26]) {
                const along = { x: at.x + ux * run, y: at.y + uy * run };
                for (const side of [1, -1]) {
                    const x = along.x + nx * 10 * side, y = along.y + ny * 10 * side + 4;
                    if (isFree(textBox(x, y, width, 'middle'))) { ink('xiao-rel-mult', x, y, 'middle', value); return; }
                }
            }
            const along = { x: at.x + ux * 13, y: at.y + uy * 13 };
            ink('xiao-rel-mult', along.x, along.y, 'middle', value);
        };
        mult(text.fromMult, first, second);
        mult(text.toMult, last, prev);
    }

}
