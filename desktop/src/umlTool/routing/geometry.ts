/*
 * 走线器的底料：落点身份、走线段记录、走线常数与纯几何判据。
 */

import type { ActKind, ActPoint, ActRect } from '../diagramStyles/act.ts';
import { isBoxKind } from '../diagramStyles/act.ts';

/**
 * 一个落点的身份（用户定的第 7 条）：落点只按"这一端是起点还是终点"分两组，**同组可以合用一个点**。
 * 折线（曼哈顿）与斜线（中心连中心的直线段）**一视同仁**——都只有这两种身份，斜线的落点不是第三种；
 * 只有**一个起点跟一个终点**要落在同一点上时才让开（重合了就是一支双向箭头，第 6 条），见 PortAllocator.crowded
 */
export type ActSeat = 'out' | 'in';

export type Plate = { id: string; box: ActRect };
export type RouteNode = Plate & { kind: ActKind; lane: string; center: ActPoint };
export type Link = { from: string; to: string; label?: string };
export type Segment = { start: ActPoint; end: ActPoint };
export type Connection = { owner: number; from: RouteNode; to: RouteNode };
export type RouteMode = 'diagonal' | 'manhattan';

/** 同一画布内按次序走线；认不出端点或无法连线时返回 null。 */
export interface Router<E extends Link = Link> {
    route(edge: E): ActPoint[] | null;
}

/* ---------- 走线常数：当面调定的规格，记档在 activitySvg/ACTIVITY-LAYOUT.md ---------- */

/** 实心三角：高 14、底边只有高的一半（半宽 3.5）——很瘦长，正是 PowerDesigner 那个味道 */
export const HEAD = { len: 14, half: 3.5 };
/** 折线每一段至少要比三角的高多这么些（用户定的）：短了拐点就缩进三角里，曼哈顿的线也不许有这么短的腿 */
export const MIN_SEG = HEAD.len + 4;
/** 一个菱形出边到几条才扇形展开（用户定的：3 条及以上） */
export const FAN_MIN = 3;
/** 曼哈顿绕行时贴着本列外侧再让出多远：一档 8，每多绕一层再加 6（都在泳道那 22px 的留白里） */
export const CORRIDOR = { out: 8, step: 6 };
/**
 * 落点一档一档让开：同一颗节点上第二条线落到**同一个点**上时沿图形边界挪开的档位（像素）。
 * 两条线共用一个落点，箭头叠在一处，看着就是"两条线指着同一颗节点"
 */
export const SLIDE = [0, 7, -7, 14, -14];
/** 近到这个距离以内就算落在同一个点上；也是认"两段线压在同一条线上"的容差 */
export const COLLINEAR = 1.5;

/* ---------- 落点 ---------- */

/**
 * 连线落点：圆落在半径上、活动框落在框边上、**菱形只认四个顶点**（用户定的第 2 条）
 *
 * 菱形取顶点照**中心连中心那一笔**来：这笔线从中心射出去扎在菱形哪条棱上（`|x|/hw + |y|/hh = 1`
 * 解出来），**离交点最近的那个顶点**就是它（用户当面定的："我想找连线跟菱形边的交点，
 * 交点离哪个顶点最近就取哪个顶点"）。⚠️ 不能拿"冲着目标"的点积最大去挑：菱形横竖半轴一般不等
 * （HW 20 / HH 13），一斜就有偏——真图 `提示重心偏移并建议前后换位重摆` 那条的交点离下顶点 7.5px、
 * 离左顶点 16.3px，点积却判给左边，白占了左顶点，把本该走左顶点的 `平衡` 那条挤到下头去
 *
 * 一个菱形出去好几条边时，**一条占一个顶点**：都挤在同一个顶点上，两条边会有一截完全重叠、
 * 看着像一条线，线上那行字也分不清是哪条边的（先到先得，由 taken 记账）
 * @param node 这一端的节点
 * @param size 它的画布尺寸
 * @param center 它的中心
 * @param ux 从中心指向另一端的单位向量 x
 * @param uy 同上 y
 * @param taken 这颗菱形已被别的出边占掉的顶点（只有出边的源端要传）
 * @returns 连线在这一端的落点
 */
export function anchor(node: { kind: ActKind }, size: { w: number; h: number }, center: ActPoint, ux: number, uy: number, taken?: Set<number>): ActPoint {
    const hw = size.w / 2, hh = size.h / 2;
    if (node.kind === 'decision') {
        const corners: [number, number, number][] = [[0, -hh, 0], [hw, 0, 1], [0, hh, 2], [-hw, 0, 3]];
        /* 交点：这一笔跟菱形的那条棱碰在哪儿（方向为零向量时退回中心，交点离谁近都不影响挑顶点） */
        const reach = 1 / Math.max(Math.abs(ux) / hw + Math.abs(uy) / hh, 1e-9);
        const hit = { x: center.x + ux * reach, y: center.y + uy * reach };
        const gap = (corner: [number, number, number]): number =>
            Math.hypot(center.x + corner[0] - hit.x, center.y + corner[1] - hit.y);
        const free = corners.filter(corner => !taken?.has(corner[2]));
        /* 先在不被占的顶点里挑冲着目标的那一侧：被占就退到对侧的顶点，线要横穿菱形本身，
           更糟的是横穿到对面那颗框上，看着像指着它 */
        const facing = free.filter(corner => corner[0] * ux + corner[1] * uy > 0);
        const pick = (facing.length > 0 ? facing : free.length > 0 ? free : corners)
            .reduce((best, at) => (gap(at) < gap(best) ? at : best));
        taken?.add(pick[2]);
        return { x: center.x + pick[0], y: center.y + pick[1] };
    }
    if (isBoxKind(node.kind)) {
        const t = Math.min(ux === 0 ? Infinity : hw / Math.abs(ux), uy === 0 ? Infinity : hh / Math.abs(uy));
        return { x: center.x + ux * t, y: center.y + uy * t };
    }
    return { x: center.x + ux * hw, y: center.y + uy * hh };
}

/* ---------- 折线的形状：用户定的那几条硬规矩 ---------- */

/**
 * 折线一头的「道」：从挨着落点的那个拐点往回数，一路同坐标的那一串点——接长腿（lengthenLegs）
 * 与并拐点（routing 的 mergeJunction）量的都是它。横的腿量 x、竖的腿量 y；斜腿不是曼哈顿，没有道
 * @param path 点串
 * @param at 落点那一头在点串里的号（0 或末位）
 * @returns 道上那串点的范围与坐标（`axis` 是腿量的那个轴、`rail` 是道的坐标）；探不到道就给 null
 */
export function endRail(path: ActPoint[], at: number): { axis: 'x' | 'y'; lo: number; hi: number; rail: number } | null {
    const n = path.length;
    if (n < 3) return null;
    const near = at === 0 ? 1 : n - 2;
    const a = path[at]!, b = path[near]!;
    const axis = Math.abs(a.y - b.y) < 1 ? 'x' : Math.abs(a.x - b.x) < 1 ? 'y' : null;
    if (axis === null) return null;
    /* 道里**不许含端点**：探到对面的端点就把那头的落点也挪走了，只探到拐点自己（下一段正接着落点）
       挪了会把下一段拽歪——这两种都没有能挪的道 */
    const rail = b[axis], step = at === 0 ? 1 : -1;
    let far = near;
    while (far + step > 0 && far + step < n - 1 && path[far + step]![axis] === rail) far += step;
    if (path[far + step]?.[axis] === rail) return null;
    return { axis, lo: Math.min(near, far), hi: Math.max(near, far), rail };
}

/**
 * 折线两头的"腿"（挨着落点的那一段）短了就往外接长：腿的长短就是**拐点离落点多远**，
 * 要改就改跟腿垂直的那条道——把道上那一串点整体往外挪，道自己还是横平竖直的。
 * 两头都挂在这条道上的（回边那种"出去—下来—回来"）合成一笔账：道上的坐标是大家共定的，
 * 一根腿够长不算数，得道上每根腿都不短于 MIN_SEG。
 * 挪到哪：在道上取离原位最近的那个够长的位置——多半就是往外那一侧。
 * @param path 点串
 * @returns 修过的点串；两头的腿本来就不短、或没有能挪的道（见 endRail）的，原样还回来
 */
export function lengthenLegs(path: ActPoint[]): ActPoint[] {
    const n = path.length;
    if (n < 3) return path;
    /** 这一头：腿量在哪个轴、道上那几个点的号、道上要够长的那几个坐标（后一项见 endOf） */
    type End = NonNullable<ReturnType<typeof endRail>> & { poles: number[] };

    const endOf = (at: number): End | null => {
        const run = endRail(path, at);
        if (run === null || Math.abs(path[at]![run.axis] - run.rail) >= MIN_SEG) return null;
        return { ...run, poles: [path[at]![run.axis]] };
    };

    const ends = [endOf(0), endOf(n - 1)].filter((end): end is End => end !== null);
    const out = path.map(point => ({ x: point.x, y: point.y }));
    for (const axis of ['x', 'y'] as const) {
        /* 同一条道上挂着的几头并成一笔：合起来挑一个够大家用的位置 */
        const rails = new Map<number, End[]>();
        for (const end of ends.filter(one => one.axis === axis))
            rails.set(end.rail, [...(rails.get(end.rail) ?? []), end]);
        for (const [rail, group] of rails) {
            const poles = group.flatMap(end => end.poles);
            const far = [rail, ...poles.flatMap(pole => [pole - MIN_SEG, pole + MIN_SEG])]
                .filter(at => poles.every(pole => Math.abs(at - pole) >= MIN_SEG - 0.5))
                .sort((one, other) => Math.abs(one - rail) - Math.abs(other - rail))[0] ?? rail;
            for (let i = Math.min(...group.map(end => end.lo)); i <= Math.max(...group.map(end => end.hi)); i++)
                if (axis === 'x') out[i]!.x = far;
                else out[i]!.y = far;
        }
    }
    return out;
}

/* ---------- 线段跟图形、线段跟线段：体检那套判据 ---------- */

/** 线段到点的距离：别的连接线的**顶点**离这条线多近，就靠它 */
export function segGap(a: ActPoint, b: ActPoint, p: ActPoint): number {
    const dx = b.x - a.x, dy = b.y - a.y, len = dx * dx + dy * dy;
    const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len));
    return Math.hypot(a.x + dx * t - p.x, a.y + dy * t - p.y);
}

/**
 * 两段线是不是压在同一条上（共线、投影还叠着）
 * @param back 再要求方向**相反**：同向压着是主干/走廊上几条线共走一截（本引擎有意为之），
 *             反向压着才画成一支双向箭头（用户明令不许）
 */
export function segRides(a: ActPoint, b: ActPoint, c: ActPoint, d: ActPoint, back = false): boolean {
    const ax = b.x - a.x, ay = b.y - a.y, len = Math.hypot(ax, ay);
    if (len < 1) return false;
    const gap = (at: ActPoint): number => Math.abs((at.x - a.x) * ay - (at.y - a.y) * ax) / len;
    if (gap(c) > COLLINEAR || gap(d) > COLLINEAR) return false;
    const at = (point: ActPoint): number => ((point.x - a.x) * ax + (point.y - a.y) * ay) / (len * len);
    const one = at(c), other = at(d);
    if (Math.min(Math.max(one, other), 1) - Math.max(Math.min(one, other), 0) <= 1e-6) return false;
    return !back || ax * (d.x - c.x) + ay * (d.y - c.y) < 0;
}

/**
 * 两段线是不是**正经交叉**：解两条直线交点的参数，要求两个参数都严格在 0~1 之间（交点在两段的**内部**）。
 * 端点搭在人家身上（T 字、并到主干上的**汇合点**）、共线压着、只是挨着，一概不算——
 * 全图那些并到主干/走廊上共走一截的线本来就都是 T 字或共线，认了等于把"汇合"整片判成罚分
 * @returns 正经交叉给 true
 */
export function segCross(a: ActPoint, b: ActPoint, c: ActPoint, d: ActPoint): boolean {
    const rx = b.x - a.x, ry = b.y - a.y, sx = d.x - c.x, sy = d.y - c.y;
    const den = rx * sy - ry * sx;
    if (Math.abs(den) < 1e-9) return false;
    const t = ((c.x - a.x) * sy - (c.y - a.y) * sx) / den;
    const u = ((c.x - a.x) * ry - (c.y - a.y) * rx) / den;
    return t > 1e-6 && t < 1 - 1e-6 && u > 1e-6 && u < 1 - 1e-6;
}

/** 线段跟矩形碰没碰上：梁友栋裁剪；`inset` 是四周先缩进去的余量——落点正贴在框边上不算撞 */
export function segHitsRect(a: ActPoint, b: ActPoint, rect: ActRect, inset: number): boolean {
    const low = { x: rect.x + inset, y: rect.y + inset };
    const high = { x: rect.x + rect.w - inset, y: rect.y + rect.h - inset };
    if (low.x >= high.x || low.y >= high.y) return false;
    let from = 0, to = 1;
    const dx = b.x - a.x, dy = b.y - a.y;
    const clip = (along: number, edge: number): boolean => {
        if (along === 0) return edge >= 0;
        const cut = edge / along;
        if (along < 0) { if (cut > to) return false; from = Math.max(from, cut); }
        else { if (cut < from) return false; to = Math.min(to, cut); }
        return true;
    };
    return clip(-dx, a.x - low.x) && clip(dx, high.x - a.x)
        && clip(-dy, a.y - low.y) && clip(dy, high.y - a.y);
}

/**
 * 线段跟菱形碰没碰上：|x|/w + |y|/h ≤ 1 那块是凸的，照四条棱裁一遍，
 * 裁出来的那段还有长度就是扎进去了。**必须走裁剪**、不能只对四条棱求交叉——
 * "从左边那个顶点穿到右边那个顶点"这种正好过顶点的不算严格交叉，四条棱全判不出来
 * @param a 线段起点 @param b 线段终点 @param hub 菱形中心 @param hw 半个宽 @param hh 半个高
 * @param inset 四周先缩进去的余量——落点正贴在棱上不算撞
 * @returns 扎进去了给 true
 */
export function segHitsDiamond(a: ActPoint, b: ActPoint, hub: ActPoint, hw: number, hh: number, inset: number): boolean {
    const w = hw - inset, h = hh - inset;
    if (w <= 0 || h <= 0) return false;
    const dx = b.x - a.x, dy = b.y - a.y;
    let from = 0, to = 1;
    /* 四条棱的外法线：|x|/w + |y|/h ≤ 1 摊成四个半平面 */
    for (const [sx, sy] of [[1, 1], [-1, 1], [1, -1], [-1, -1]] as const) {
        const slope = sx * dx / w + sy * dy / h;
        const here = sx * (a.x - hub.x) / w + sy * (a.y - hub.y) / h - 1;
        if (here <= 0 && here + slope <= 0) continue;
        if (here > 0 && here + slope > 0) return false;
        const cut = -here / slope;
        if (here > 0) from = Math.max(from, cut);
        else to = Math.min(to, cut);
        if (from >= to) return false;
    }
    return from < to;
}

/** 线段跟圆碰没碰上：圆心到这一段的最近距离比半径近就是碰上 */
export function segHitsCircle(a: ActPoint, b: ActPoint, hub: ActPoint, r: number): boolean {
    return segGap(a, b, hub) <= r;
}
