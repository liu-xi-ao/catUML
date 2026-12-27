/*
 * 第二步 SVG · 类图的坐标与走线：elk 分层算法定位置与关系折线。
 * 节点位置与候选折线来自同一次布局，选择正交型时才提取、修正折线。
 */

import type { ElkNode } from 'elkjs';
import { LAYERED_LAYOUT } from '../../constants.ts';
import { loadElk } from '../graphLayout.ts';
import type { ActPoint, ActRect } from '../../diagramStyles/act.ts';
import type { ClassSchema } from '../../validation/classValidation.ts';

type ClassPlate = ActRect & { id: string };
type Relation = NonNullable<ClassSchema['relations']>[number];
const flipped = (edge: Relation) => edge.kind === 'generalize' || edge.kind === 'implement';

/** elk 发回来的折线段：只取用得上的三样（起点、拐点、终点） */
type Section = { startPoint: ActPoint; endPoint: ActPoint; bendPoints?: ActPoint[] };

/**
 * 一根边在 elk 那头的折线收成一支点列
 * @param edge elk 发回的那根边（认不出为 undefined）
 * @param flipped 这根边交 elk 时翻过没有
 * @param plates 全部类框（抻一头不够长时的重铺要拿它们探路）
 * @param diamond 起点挂不挂菱形（挂了才管首段，中间段一律原样）
 * @returns 点列（仍从 from 走到 to——翻过的倒回来，落笔那步按两头认菱形与三角）；少于两点为 null
 */
function routeOf(edge: { sections?: Section[] } | undefined, flipped: boolean, plates: readonly ClassPlate[],
    diamond: boolean): ActPoint[] | null {
    const pts: ActPoint[] = [];
    for (const s of edge?.sections ?? []) {
        pts.push(s.startPoint, ...(s.bendPoints ?? []), s.endPoint);
    }
    if (pts.length < 2) return null;
    return stretchEnds(flipped ? pts.reverse() : pts, plates, diamond);
}

/**
 * 两头各抻够：起点那头的菱形、终点那头的三角（每根关系都在 to 那头落笔）。其余段不干预
 * @param pts 一条折线 @param plates 全部类框 @param diamond 起点挂不挂菱形
 * @returns 两头够长的折线（哪头让不出来就哪头保持原样）
 */
function stretchEnds(pts: ActPoint[], plates: readonly ClassPlate[], diamond: boolean): ActPoint[] {
    const out = stretchEnd(pts, plates, diamond, LAYERED_LAYOUT.diamondMin);

    /* 倒过来抻终点那头：同一套抻法，账可能记到菱形那头——把首段压短了就不要这一趟 */
    const back = stretchEnd(out.slice().reverse(), plates, true, LAYERED_LAYOUT.headMin).reverse();
    const first = Math.hypot(back[1]!.x - back[0]!.x, back[1]!.y - back[0]!.y);
    return diamond && first < LAYERED_LAYOUT.diamondMin - 0.1 ? out : back;
}

/**
 * 一头不够长就抻够——**只管挂形状的那一段**：菱形/三角从端点往线里长，段比它短，
 * 形状就压过紧跟着的那个拐角；抻到形状再垫 5，整颗落在拐角之内。其余段不干预。
 * 抻法一：把首个拐点之后那两个拐点一起沿该段方向推（第二段只平移、方向不变，账记在第三段上）；
 * 抻法二（三点折线、或第三段不够让）：整条重铺成 Z——该段照样走满一档，横沟走两框之间再进框，
 * 沟要先探过全部类框（贴边 1px 内不算穿）。两种都落不下就照 elk 原样交回
 * @param pts 一条折线 @param plates 全部类框（重铺的沟要探它们）
 * @param on 这一头挂不挂形状 @param min 这一头的最短长度（形状长 + 5）
 * @returns 这头够长的折线（够不长就原样）
 */
function stretchEnd(pts: ActPoint[], plates: readonly ClassPlate[], on: boolean, min: number): ActPoint[] {
    const lenOf = (a: ActPoint, b: ActPoint): number => Math.hypot(b.x - a.x, b.y - a.y);
    /* 先清假拐点：与前一点重合的、与前后两点共线的（elk 偶发同一直线上连拆两个弯） */
    const lean: ActPoint[] = [];
    for (const p of pts) {
        if (lean.length && lenOf(lean[lean.length - 1]!, p) < 0.01) continue;
        lean.push(p);
    }
    for (let i = lean.length - 2; i >= 1; i--) {
        const a = lean[i - 1]!, b = lean[i]!, c = lean[i + 1]!;
        if (Math.abs((c.x - b.x) * (a.y - b.y) - (c.y - b.y) * (a.x - b.x)) < 0.01) lean.splice(i, 1);
    }

    /* 直线上没有拐角可压，不管多短都不动它 */
    if (!on || lean.length < 3) return lean;
    const a = lean[0]!, b = lean[1]!;
    const run = lenOf(a, b) || 1;
    const need = min - run;
    if (need <= 0.01) return lean;
    const ux = (b.x - a.x) / run, uy = (b.y - a.y) / run;
    /** 一条折线有没有扎进类框（贴边 1px 内不算穿） */
    const clearOf = (ps: ActPoint[]): boolean => ps.every((p, i) => i === 0 || plates.every(r =>
        !segPierce(p, ps[i - 1]!, { x: r.x + 1, y: r.y + 1, w: r.w - 2, h: r.h - 2 })));

    /* 第 1 步 借账：这头之后那两个拐点一起推 need，第三段沿这头的账相应变（往回走的反而更长）；
       让完第三段自己也得够一档，不然抻出一截 5px 的小折比原样还难看 */
    if (lean.length >= 4) {
        const c = lean[2]!, d = lean[3]!;
        const cost = (d.x - c.x) * ux + (d.y - c.y) * uy;
        if (cost <= 0.01 || cost - need >= min - 0.5) {
            const moved = [a, { x: b.x + ux * need, y: b.y + uy * need }, { x: c.x + ux * need, y: c.y + uy * need }, ...lean.slice(3)];
            if (clearOf(moved)) return moved;
        }
    }

    /* 第 2 步 重铺成 Z：这头满一档，横沟横穿两框之间的空档，末段直落终点 */
    const end = lean[lean.length - 1]!;
    const sign = Math.sign(uy !== 0 ? uy : ux);
    const [bend1, bend2]: [ActPoint, ActPoint] = uy !== 0
        ? [{ x: a.x, y: a.y + sign * min }, { x: end.x, y: a.y + sign * min }]
        : [{ x: a.x + sign * min, y: a.y }, { x: a.x + sign * min, y: end.y }];
    const z = [a, bend1, bend2, end];
    const lastLeg = Math.hypot(end.x - bend2.x, end.y - bend2.y);
    return lastLeg > 0.5 && clearOf(z) ? z : lean;
}

/** @param p 线段一端 @param q 另一端 @param box 矩形（已内缩过） @returns 线段是否穿过矩形内部（Liang-Barsky，贴边不算） */
function segPierce(p: ActPoint, q: ActPoint, box: { x: number; y: number; w: number; h: number }): boolean {
    let t0 = 0, t1 = 1;
    const dx = q.x - p.x, dy = q.y - p.y;
    for (const [k, m] of [[-dx, p.x - box.x], [dx, box.x + box.w - p.x], [-dy, p.y - box.y], [dy, box.y + box.h - p.y]] as const) {
        if (k === 0) { if (m < 0) return false; continue; }
        const t = m / k;
        if (k < 0) { if (t > t1) return false; if (t > t0) t0 = t; } else { if (t < t0) return false; if (t < t1) t1 = t; }
    }
    return t1 - t0 > 1e-6;
}

/**
 * 类框与关系边交 elk 分层算法排：位置、折线、版心一次拿回；外部渲染库不在这条路上
 * @param plates 每颗类框的尺寸 @param ties 原始关系
 * @returns 按输入顺序排列的框、候选走线提取函数与版心尺寸
 */
export async function placeClassPlates(plates: readonly Omit<ClassPlate, 'x' | 'y'>[], ties: readonly Relation[]) {
    /* 第 1 步 交 elk 排（入参得标成 ElkNode：layout 的返回类型照着入参推，不标就丢掉 width/sections） */
    const elk = await loadElk();
    const pad = LAYERED_LAYOUT.padding;
    const graph: ElkNode = {
        id: 'xiao-cls',
        layoutOptions: {
            'elk.algorithm': LAYERED_LAYOUT.algorithm,
            'elk.direction': LAYERED_LAYOUT.direction,
            'elk.edgeRouting': LAYERED_LAYOUT.edgeRouting,
            'elk.layered.nodePlacement.strategy': LAYERED_LAYOUT.nodePlacement,
            /* 框间距下限横纵各写一把：纵向管层与层、横向管同层相邻——菱形与三角整颗落在两框之间的线上 */
            'elk.layered.spacing.nodeNodeBetweenLayers': String(LAYERED_LAYOUT.gap),
            'elk.spacing.nodeNode': String(LAYERED_LAYOUT.gap),
            'elk.padding': `[top=${pad},left=${pad},bottom=${pad},right=${pad}]`,
        },
        children: plates.map(p => ({ id: p.id, width: p.w, height: p.h })),
        edges: ties.map((t, i) => {
            const [from, to] = flipped(t) ? [t.to, t.from] : [t.from, t.to];
            return { id: `e${i}`, sources: [from], targets: [to] };
        }),
    };
    const laid = await elk.layout(graph);

    /* 第 2 步 保留 ELK 左上角坐标，绘制时才转为框心。 */
    const seat = new Map((laid.children ?? []).map(c => [c.id, c]));
    const placed = plates.map(p => {
        const c = seat.get(p.id);
        return { ...p, x: c?.x ?? 0, y: c?.y ?? 0 };
    });

    /* 第 3 步 折线按关系次序收回（重铺探路用的框是挪过位的这份） */
    const elkRoutes = () => {
        const byId = new Map((laid.edges ?? []).map(e => [e.id, e]));
        return ties.map((t, i) => routeOf(byId.get(`e${i}`), flipped(t), placed, t.kind === 'compose' || t.kind === 'aggregate'));
    };
    return { plates: placed, elkRoutes, width: laid.width ?? 0, height: laid.height ?? 0 };
}
