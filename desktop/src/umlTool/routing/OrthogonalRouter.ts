/*
 * 手改类图的「仿 ELK」走线：只给拖过框之后那几条被碰到的线用，其余线照旧。
 *
 * ELK 的直角走线形状是：从端口**垂直**离开框边 → 走到两道之间的通道 → 横着过去 → 再垂直扎进对面框。
 * 两框错开时因此是 2 拐的 Z，不会出现 1 拐 L 里的那一段贴着框边走。本模块照这个形状排，
 * 端口沿用原图落在框边的位置（拖哪颗框就平移哪一头），候选只做横平竖直。
 */

import type { ActPoint, ActRect } from '../diagramStyles/act.ts';
import { segCross, segHitsRect, type Link, type Plate, type Router, type Segment } from './geometry.ts';

/** 端口落在框的哪条边 */
type ElkSide = 'top' | 'right' | 'bottom' | 'left';
/** 一个端口：框边上的绝对坐标与它所在的那条边 */
export type ElkPort = { at: ActPoint; side: ElkSide };
export type Ports = { from: ElkPort; to: ElkPort };
type OrthogonalLink = Link & { ports?: Ports | undefined };

/** 端口外第一段至少留这么长 */
const CLEAR = 12;
/** 离框边这么近又跟它平行，就算贴着框走 */
const HUG = 6;
/** 平行着贴到 HUG 以内、离到这么远就开始扣分（逼通道往中间走） */
const NEAR = 18;
const BOX_COST = 12000;
const CROSS_COST = 300;
const BEND_COST = 12;
/** 分低到这一档就算排干净了：原端口能排干净就不必再试换边 */
const CLEAN_MAX = 1000;

/** @returns 各条边的单位外法线 */
const NORMAL: Record<ElkSide, ActPoint> = {
    top: { x: 0, y: -1 }, right: { x: 1, y: 0 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 },
};

/** @param side 一条边 @returns 这条边是不是上下边（竖着出框） */
const upright = (side: ElkSide): boolean => side === 'top' || side === 'bottom';

/** @param box 框 @returns 框心 */
const centerOf = (box: ActRect): ActPoint => ({ x: box.x + box.w / 2, y: box.y + box.h / 2 });

/** @param box 框 @param side 哪条边 @returns 那条边的中点 */
function sidePoint(box: ActRect, side: ElkSide): ActPoint {
    if (side === 'top') return { x: box.x + box.w / 2, y: box.y };
    if (side === 'bottom') return { x: box.x + box.w / 2, y: box.y + box.h };
    if (side === 'left') return { x: box.x, y: box.y + box.h / 2 };
    return { x: box.x + box.w, y: box.y + box.h / 2 };
}

/**
 * 一个点落在框的哪条边上（按离四条边最近的那一条认）
 * @param box 框 @param at 点
 * @returns 哪条边
 */
function sideOf(box: ActRect, at: ActPoint): ElkSide {
    const gaps: [ElkSide, number][] = [
        ['top', Math.abs(at.y - box.y)], ['bottom', Math.abs(at.y - (box.y + box.h))],
        ['left', Math.abs(at.x - box.x)], ['right', Math.abs(at.x - (box.x + box.w))],
    ];
    return gaps.reduce((best, one) => one[1] < best[1] ? one : best)[0];
}

/**
 * 一个点是不是真的落在这颗框的边上（不是只跟某条边的延长线挨着）
 * @param box 框 @param at 点
 * @returns 落在边上给 true
 */
function onBorder(box: ActRect, at: ActPoint): boolean {
    const inside = at.x >= box.x - 2 && at.x <= box.x + box.w + 2 && at.y >= box.y - 2 && at.y <= box.y + box.h + 2;
    if (!inside) return false;
    return Math.min(Math.abs(at.x - box.x), Math.abs(at.x - (box.x + box.w)),
        Math.abs(at.y - box.y), Math.abs(at.y - (box.y + box.h))) <= 2;
}

/**
 * 把原图的一条折线收成两头的端口：全横平竖直、两头都贴着各自的框边才算原图是正交走法；
 * 有斜段（自家八向走线器画的）给 null，那条线仍交回原来那支走线器
 * @param a 起点框 @param b 终点框 @param route 原图折线
 * @returns 两头的端口；不是正交走法给 null
 */
export function portsOfRoute(a: ActRect, b: ActRect, route: readonly ActPoint[]): Ports | null {
    if (route.length < 2) return null;
    for (let i = 1; i < route.length; i++) {
        const p = route[i - 1]!, q = route[i]!;
        if (Math.abs(p.x - q.x) > 0.51 && Math.abs(p.y - q.y) > 0.51) return null;
    }
    const first = route[0]!, last = route[route.length - 1]!;
    if (!onBorder(a, first) || !onBorder(b, last)) return null;
    return { from: { at: first, side: sideOf(a, first) }, to: { at: last, side: sideOf(b, last) } };
}

/**
 * 新关系（原图没有走法可抄）默认从哪两面进出：纵向落差大就走下/上，否则走右/左
 * @param a 起点框 @param b 终点框
 * @returns 两头的端口（各自那边边的中点）
 */
function defaultPorts(a: ActRect, b: ActRect): Ports {
    const ac = centerOf(a), bc = centerOf(b);
    if (Math.abs(bc.y - ac.y) >= Math.abs(bc.x - ac.x)) {
        const from: ElkSide = bc.y >= ac.y ? 'bottom' : 'top';
        const to: ElkSide = from === 'bottom' ? 'top' : 'bottom';
        return { from: { at: sidePoint(a, from), side: from }, to: { at: sidePoint(b, to), side: to } };
    }
    const from: ElkSide = bc.x >= ac.x ? 'right' : 'left';
    const to: ElkSide = from === 'right' ? 'left' : 'right';
    return { from: { at: sidePoint(a, from), side: from }, to: { at: sidePoint(b, to), side: to } };
}

/**
 * 收掉重合点与共线的中间点：留着只会多出零长/直线段
 * @param points 一串点
 * @returns 收干净的点串
 */
function tidy(points: ActPoint[]): ActPoint[] {
    const out: ActPoint[] = [];
    for (const p of points)
        if (!out.length || Math.hypot(p.x - out[out.length - 1]!.x, p.y - out[out.length - 1]!.y) > 0.01) out.push(p);
    return out.filter((p, i) => {
        if (i === 0 || i === out.length - 1) return true;
        const a = out[i - 1]!, c = out[i + 1]!;
        return Math.abs((p.x - a.x) * (c.y - a.y) - (p.y - a.y) * (c.x - a.x)) > 0.01;
    });
}

/** 面对面先试中线、四分线，再试端框及中间障碍物的两侧。横竖仅交换坐标轴。 */
function rails(axis: 'x' | 'y', { from, to }: Ports, a: ActRect, b: ActRect, plates: readonly Plate[]): number[] {
    const other = axis === 'x' ? 'y' : 'x';
    const length = axis === 'x' ? 'w' : 'h', span = axis === 'x' ? 'h' : 'w';
    const start = from.at[axis], end = to.at[axis];
    const out: number[] = [];
    const add = (x: number): void => {
        if (Number.isFinite(x) && !out.some(one => Math.abs(one - x) < 0.5)) out.push(x);
    };
    if (NORMAL[from.side][axis] !== NORMAL[to.side][axis])
        for (const t of [0.5, 0.25, 0.75]) add(start + (end - start) * t);
    add(Math.max(start, end) + CLEAR);
    add(Math.min(start, end) - CLEAR);
    const around = (box: ActRect) => { add(box[axis] - CLEAR); add(box[axis] + box[length] + CLEAR); };
    around(a); around(b);
    const lo = Math.min(from.at[other], to.at[other]) - 1, hi = Math.max(from.at[other], to.at[other]) + 1;
    for (const { box } of plates) {
        if (box[other] + box[span] < lo || box[other] > hi) continue;
        around(box);
    }
    return out;
}

/**
 * 一条线的候选：主通道的 Z、两端各让一档的延伸折线、以及横向侧的对称做法
 * @param a 起点框 @param b 终点框 @param ports 两头端口 @param plates 全部类框
 * @returns 去重后的候选点串
 */
function candidates(a: ActRect, b: ActRect, ports: Ports, plates: readonly Plate[]): ActPoint[][] {
    const { from, to } = ports;
    const pA = from.at, pB = to.at;
    const out: ActPoint[][] = [];
    /**
     * 收进候选：两头那一段必须**垂直出框**、而且朝框外走——这是 ELK 形状的底线，
     * 少了它就会出现一段顺着框边滑出去的线（用户说的"贴在类框上"）
     * @param raw 原始点串
     */
    const push = (raw: ActPoint[]): void => {
        const path = tidy(raw);
        if (path.length < 2) return;
        const nA = NORMAL[from.side], nB = NORMAL[to.side];
        const head = { x: path[1]!.x - path[0]!.x, y: path[1]!.y - path[0]!.y };
        const tail = { x: path[path.length - 1]!.x - path[path.length - 2]!.x,
            y: path[path.length - 1]!.y - path[path.length - 2]!.y };
        const outA = head.x * nA.x + head.y * nA.y;
        const inB = tail.x * nB.x + tail.y * nB.y;
        if (outA <= 0.5 || inB >= -0.5) return;
        out.push(path);
    };

    /* 一、主通道：两头都竖着（上下边）就给 Z，都横着（左右边）就给另一种 Z */
    if (upright(from.side) && upright(to.side))
        for (const y of rails('y', ports, a, b, plates)) push([pA, { x: pA.x, y }, { x: pB.x, y }, pB]);
    else if (!upright(from.side) && !upright(to.side))
        for (const x of rails('x', ports, a, b, plates)) push([pA, { x, y: pA.y }, { x, y: pB.y }, pB]);
    /* 一竖一横：拐角是两根法线的交点（这一版本来就是垂直出框的 L） */
    else push([pA, upright(from.side) ? { x: pA.x, y: pB.y } : { x: pB.x, y: pA.y }, pB]);

    /* 二、延伸一档再横过去：管同侧端口、错位端口这类主通道够不着的情况 */
    for (const clearA of [CLEAR, CLEAR * 2]) for (const clearB of [CLEAR, CLEAR * 2]) {
        const qA = { x: pA.x + NORMAL[from.side].x * clearA, y: pA.y + NORMAL[from.side].y * clearA };
        const qB = { x: pB.x + NORMAL[to.side].x * clearB, y: pB.y + NORMAL[to.side].y * clearB };
        push([pA, qA, { x: qB.x, y: qA.y }, qB, pB]);
        push([pA, qA, { x: qA.x, y: qB.y }, qB, pB]);
    }

    /* 去重：点串一模一样的两条只留一条 */
    const seen = new Set<string>();
    return out.filter(path => {
        const key = path.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join('|');
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}

/**
 * 给一条候选打分：穿框最重，贴框次之，交叉再次，拐点最后
 * @param path 候选点串 @param plates 全部类框 @param ink 已经画着的线
 * @returns 分越低越好
 */
function scoreOf(path: ActPoint[], plates: readonly Plate[], ink: readonly Segment[]): number {
    let score = (path.length - 2) * BEND_COST;
    for (let i = 1; i < path.length; i++) {
        const p = path[i - 1]!, q = path[i]!;
        const flat = Math.abs(p.y - q.y) < 0.5, plumb = Math.abs(p.x - q.x) < 0.5;
        const x0 = Math.min(p.x, q.x), x1 = Math.max(p.x, q.x), y0 = Math.min(p.y, q.y), y1 = Math.max(p.y, q.y);
        for (const { box } of plates) {
            if (segHitsRect(p, q, box, 1)) score += BOX_COST;
            const across = flat ? Math.min(x1, box.x + box.w) - Math.max(x0, box.x)
                : plumb ? Math.min(y1, box.y + box.h) - Math.max(y0, box.y) : 0;
            const gap = flat ? Math.min(Math.abs(p.y - box.y), Math.abs(p.y - (box.y + box.h)))
                : plumb ? Math.min(Math.abs(p.x - box.x), Math.abs(p.x - (box.x + box.w))) : Infinity;
            /* 平行着从框边走：贴得越近越难看，用分数把它赶到通道中间去 */
            if (across > 8 && gap < HUG) score += 4000;
            else if (across > 8 && gap < NEAR) score += 200;
        }
        for (const line of ink) if (segCross(p, q, line.start, line.end)) score += CROSS_COST;
    }
    return score;
}

/**
 * 一边的备用端口：换到别的边能绕开贴框/穿框这种排不出来的情况。
 * 落点取对面那个端口投到这条边上的位置（夹在边内），能顺着原方向接上
 * @param box 这一边的框 @param port 原来的端口 @param aim 对面端口的位置 @param plates 全部类框
 * @returns 其它三条边各一个候选（已在别的框里面/贴着的跳过），带换边代价
 */
function altChoices(box: ActRect, port: ElkPort, aim: ActPoint, plates: readonly Plate[]): { port: ElkPort; cost: number }[] {
    const out: { port: ElkPort; cost: number }[] = [];
    const center = centerOf(box);
    for (const side of ['top', 'right', 'bottom', 'left'] as const) {
        if (side === port.side) continue;
        /* 两个落点都试：对面投过来的位置（顺路），以及那条边的中点（不跟对面的框卡在同一条线上） */
        const points = upright(side)
            ? [
                { x: Math.max(box.x + 8, Math.min(box.x + box.w - 8, aim.x)), y: side === 'top' ? box.y : box.y + box.h },
                sidePoint(box, side),
            ]
            : [
                { x: side === 'left' ? box.x : box.x + box.w, y: Math.max(box.y + 8, Math.min(box.y + box.h - 8, aim.y)) },
                sidePoint(box, side),
            ];
        const normal = NORMAL[side];
        const toward = (aim.x - center.x) * normal.x + (aim.y - center.y) * normal.y;
        const opposite = normal.x === -NORMAL[port.side].x && normal.y === -NORMAL[port.side].y;
        for (const [k, at] of points.entries()) {
            /* 这条边上已经压着别的框：换过去也排不干净 */
            if (plates.some(plate => plate.box !== box
                && at.x > plate.box.x && at.x < plate.box.x + plate.box.w
                && at.y > plate.box.y && at.y < plate.box.y + plate.box.h)) continue;
            out.push({ port: { at, side }, cost: (opposite ? 300 : 180) + (toward > 0 ? 0 : 120) + k * 20 });
        }
    }
    return out.sort((one, other) => one.cost - other.cost).slice(0, 4);
}

/**
 * 两头的端口组合：先试原端口（不换边），再试两边各自换一条边的组合
 * @param a 起点框 @param b 终点框 @param ports 原端口 @param plates 全部类框
 * @returns 端口组合与换边代价
 */
function portPairs(a: ActRect, b: ActRect, ports: Ports, plates: readonly Plate[]): { ports: Ports; cost: number }[] {
    const out = [{ ports, cost: 0 }];
    const froms = [{ port: ports.from, cost: 0 }, ...altChoices(a, ports.from, ports.to.at, plates)];
    const toes = [{ port: ports.to, cost: 0 }, ...altChoices(b, ports.to, ports.from.at, plates)];
    for (const from of froms) for (const to of toes)
        if (from.cost || to.cost) out.push({ ports: { from: from.port, to: to.port }, cost: from.cost + to.cost });
    return out;
}

/** 固定矩形位置的正交重排，不重新调用 ELK。已保留的线和新线都参与交叉评分。 */
export class OrthogonalRouter implements Router<OrthogonalLink> {
    private readonly plates: readonly Plate[];
    private readonly boxes: Map<string, ActRect>;
    private readonly ink: Segment[] = [];

    constructor(plates: readonly Plate[]) {
        this.plates = plates;
        this.boxes = new Map(plates.map(p => [p.id, p.box]));
    }

    keep(path: readonly ActPoint[]): void {
        for (let i = 1; i < path.length; i++) this.ink.push({ start: path[i - 1]!, end: path[i]! });
    }

    /** 原端口优先，无法避障时才考虑付出换边代价。 */
    route(edge: OrthogonalLink): ActPoint[] | null {
        const a = this.boxes.get(edge.from), b = this.boxes.get(edge.to);
        if (!a || !b) return null;
        let best: ActPoint[] | null = null, low = Infinity;
        const ports = edge.ports ?? defaultPorts(a, b);
        for (const pair of portPairs(a, b, ports, this.plates)) {
            if (low <= CLEAN_MAX) break;
            for (const path of candidates(a, b, pair.ports, this.plates)) {
                const score = scoreOf(path, this.plates, this.ink) + pair.cost;
                if (score >= low) continue;
                low = score;
                best = path;
            }
        }
        if (best) this.keep(best);
        return best;
    }
}
