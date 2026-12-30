/*
 * 根据最终走线确定关系端头和文字位置。
 */

import { DIAMOND } from '../../constants.ts';
import { CLASS_ARROW_SIZE } from '../../diagramStyles/class.ts';
import { CLASS_RELATIONS, CLASS_RELATION_KINDS } from '../../diagramStyles/classRelations.ts';
import type { ClassRelationKind, RelationHead, RelationTail } from '../../diagramStyles/classRelations.ts';
import type { ActPoint } from '../../diagramStyles/act.ts';
import type { ClassSchema } from '../../validation/classValidation.ts';
import type { Plate, RouteMode } from '../../routing/geometry.ts';
import { midpointOf, round, textWidth } from '../shared.ts';

type Relation = NonNullable<ClassSchema['relations']>[number];
type Anchor = 'start' | 'middle' | 'end';
type Label = ActPoint & { role: 'virtual' | 'label' | 'mult'; anchor: Anchor; value: string };
type End = { what: RelationHead | RelationTail; points: ActPoint[] };
type PlacedRelation = {
    rel: number; kind: ClassRelationKind; mode: RouteMode; isVirtual: boolean;
    points: ActPoint[]; ends: End[]; labels: Label[];
};
const rounded = ({ x, y }: ActPoint) => ({ x: round(x), y: round(y) });

/** @param plates 类框 @param relations 原关系 @param routes 同序点串 @param mode 走线档 @returns 关系几何 */
export function placeRelations(plates: Plate[], relations: Relation[], routes: (ActPoint[] | null)[], mode: RouteMode): PlacedRelation[] {
    const boxes = plates.map(({ box: { x, y, w, h } }) => [x, y, x + w, y + h]);
    const placed: PlacedRelation[] = [];
    for (const [rel, edge] of relations.entries()) {
        const points = routes[rel];
        if (!points || points.length < 2) continue;
        const head0 = points[0]!, neck0 = points[1]!;
        const stop = points[points.length - 1]!, back = points[points.length - 2]!;

        const kind = CLASS_RELATION_KINDS.find(k => k === edge.kind) ?? 'assoc';
        const style = CLASS_RELATIONS[kind];
        const isVirtual = kind === 'generalize' && edge.isVirtual === true;
        const ends: End[] = [];
        if (style.tail) ends.push(headAt(head0, neck0, style.tail));
        ends.push(headAt(stop, back, style.head));
        const labels = placeEdgeTexts(points, edge, isVirtual);
        placed.push({ rel, kind, mode, isVirtual, points: points.map(rounded), ends, labels });
    }
    return placed;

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
     * @param at 落点 @param from 紧邻点
     * @param what 端头画法（见 classRelations.ts）
     * @returns 端头的顶点
     */
    function headAt(at: ActPoint, from: ActPoint, what: RelationHead | RelationTail): End {
        const [ux, uy] = away(at, from);
        const wing = (len: number, half: number) => rounded({ x: at.x + ux * len - uy * half, y: at.y + uy * len + ux * half });
        const tip = rounded(at);
        if (what === 'solid-diamond' || what === 'hollow-diamond') {
            const { long, short } = DIAMOND;
            return { what, points: [tip, wing(long / 2, short / 2), wing(long, 0), wing(long / 2, -short / 2)] };
        }
        const a = wing(CLASS_ARROW_SIZE, CLASS_ARROW_SIZE / 2), b = wing(CLASS_ARROW_SIZE, -CLASS_ARROW_SIZE / 2);
        return { what, points: what === 'open-arrow' ? [a, tip, b] : [tip, a, b] };
    }

    /**
     * 关系上的字：名字摆在折线一侧（竖线摆左右、横线摆上下），重数贴着自己那一头再让到线侧。
     * 逐档试位置，躲开类框与已经落下的字；一圈都躲不开才退回线上老位置（白描边垫底，至少字还认得出）
     * @param points 这条关系的折线
     * @param text 关系名与两端重数 @param virtual 是不是虚拟继承（名字要给 <<virtual>> 让出位置）
     */
    function placeEdgeTexts(points: ActPoint[], text: Relation, virtual: boolean): Label[] {
        const labels: Label[] = [];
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
        if (virtual) ink('virtual', mid.x, mid.y + 4, 'middle', '<<virtual>>');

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

        /** 记录已占的文字框及其基线位置。 */
        function ink(role: Label['role'], x: number, y: number, anchor: Anchor, value: string): void {
            inked.push(textBox(x, y, textWidth(value, '12px sans-serif'), anchor));
            labels.push({ role, ...rounded({ x, y }), anchor, value });
        }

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
            const pick = spot ?? { x: mid.x, y: mid.y - 6 - (virtual ? 12 : 0), anchor: 'middle' as const };
            ink('label', pick.x, pick.y, pick.anchor, text.label);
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
                    if (isFree(textBox(x, y, width, 'middle'))) { ink('mult', x, y, 'middle', value); return; }
                }
            }
            const along = { x: at.x + ux * 13, y: at.y + uy * 13 };
            ink('mult', along.x, along.y, 'middle', value);
        };
        mult(text.fromMult, first, second);
        mult(text.toMult, last, prev);
        return labels;
    }

}
