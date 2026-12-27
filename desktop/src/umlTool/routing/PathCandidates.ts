import { isBoxKind, type ActPoint, type ActRect } from '../diagramStyles/act.ts';
import { hitsNode, type RoutingContext } from './context.ts';
import { anchor, CORRIDOR, lengthenLegs, MIN_SEG, SLIDE, type Connection, type RouteNode } from './geometry.ts';
import { slide } from './PortAllocator.ts';

const distance = (a: ActPoint, b: ActPoint) => Math.hypot(a.x - b.x, a.y - b.y);
export const samePath = (a: ActPoint[], b: ActPoint[]) => a.length === b.length
    && a.every((p, i) => Math.abs(p.x - b[i]!.x) < 0.01 && Math.abs(p.y - b[i]!.y) < 0.01);

/** 去掉连续共线的中间点，保留两端。 */
function tidy(path: ActPoint[]) {
    return path.filter((p, i) => i === 0 || i === path.length - 1
        || Math.abs((path[i + 1]!.x - p.x) * (p.y - path[i - 1]!.y)
            - (path[i + 1]!.y - p.y) * (p.x - path[i - 1]!.x)) > 0.01);
}

/** 菱形的首段换方向时重选顶点，后续各段跟随平移，保持原来的横竖方向。 */
function resnap(path: ActPoint[], node: RouteNode): ActPoint[] {
    if (path.length <= 2) return path;
    const start = path[0]!, next = path[1]!, len = distance(start, next);
    const first = node.kind !== 'decision' || len < 1 ? start : anchor(node, node.box, node.center,
        (next.x - start.x) / len, (next.y - start.y) / len);
    const out = [first];
    for (let i = 1; i < path.length; i++) {
        const prev = out[i - 1]!, here = path[i]!;
        out.push(Math.abs(path[i - 1]!.y - here.y) < 1 ? { x: here.x, y: prev.y } : { x: prev.x, y: here.y });
    }
    return out;
}

/** 候选走线生成器 */
export class PathCandidates {
    private readonly context: RoutingContext;
    constructor(context: RoutingContext) { this.context = context; }

    /** 按来向纠正贴边的首末段。扇形菱形保留共用的侧顶点；直线只挪本端。 */
    private settleEnd(path: ActPoint[], at: number, near: number, node: RouteNode): ActPoint[] {
        const { center: hub, box } = node;
        const a = path[at]!, b = path[near]!;
        const flat = Math.abs(a.y - b.y) < 1, plumb = Math.abs(a.x - b.x) < 1;
        if (flat === plumb) return path;
        let spot: ActPoint;
        if (node.kind === 'decision') {
            if (this.context.ports.isFan(node)) return path;
            const run = distance(a, b) || 1;
            spot = anchor(node, box, hub, (b.x - a.x) / run, (b.y - a.y) / run);
            if (distance(spot, a) < 0.5) return path;
        } else {
            if (!isBoxKind(node.kind)) return path;
            const flush = flat ? Math.abs(Math.abs(a.y - hub.y) - box.h / 2) < 1
                : Math.abs(Math.abs(a.x - hub.x) - box.w / 2) < 1;
            if (!flush) return path;
            spot = flat ? { x: hub.x + (b.x < hub.x ? -1 : 1) * box.w / 2, y: hub.y }
                : { x: hub.x, y: hub.y + (b.y < hub.y ? -1 : 1) * box.h / 2 };
        }
        const next = path.slice();
        next[at] = spot;
        if (path.length > 2) next[near] = flat ? { x: b.x, y: spot.y } : { x: spot.x, y: b.y };
        return next;
    }

    /** 先终点后起点，清理共线点后再延长短腿。 */
    shape(raw: ActPoint[], edge: Connection): ActPoint[] {
        const path = tidy(raw);
        const end = this.settleEnd(path, path.length - 1, path.length - 2, edge.to);
        return tidy(lengthenLegs(tidy(this.settleEnd(end, 0, 1, edge.from))));
    }

    /** 最多双拐、每段足长，且再次修整不再改变路径。 */
    wellFormed(path: ActPoint[], edge: Connection): boolean {
        return path.length >= 2 && path.length <= 4
            && path.every((p, i) => !i || distance(path[i - 1]!, p) >= MIN_SEG - 0.5)
            && samePath(this.shape(path, edge), path);
    }

    /** 两个单拐方向优先；最近两块与最远一块障碍的四边各留一条双拐通道。 */
    *manhattan(start: ActPoint, end: ActPoint): Generator<ActPoint[]> {
        // 横平竖直的弦不试单拐，避免退化的肘在重对齐时挪走终点。
        if (Math.abs(start.x - end.x) >= 1 && Math.abs(start.y - end.y) >= 1) {
            yield [start, { x: end.x, y: start.y }, end];
            yield [start, { x: start.x, y: end.y }, end];
        }
        const gap = (box: ActRect) => Math.hypot(box.x + box.w / 2 - start.x, box.y + box.h / 2 - start.y);
        const blocked = this.context.obstacles.filter(node => hitsNode(start, end, node))
            .sort((a, b) => gap(a.box) - gap(b.box));
        const picked = new Set(blocked.slice(0, 2));
        if (blocked.length > 2) picked.add(blocked[blocked.length - 1]!);
        for (const { box } of picked) {
            for (const y of [box.y - CORRIDOR.out, box.y + box.h + CORRIDOR.out])
                yield [start, { x: start.x, y }, { x: end.x, y }, end];
            for (const x of [box.x - CORRIDOR.out, box.x + box.w + CORRIDOR.out])
                yield [start, { x, y: start.y }, { x, y: end.y }, end];
        }
    }

    /** 每组端口依次尝试直连、平移、单拐、双拐。 */
    private *ladder(edge: Connection, start: ActPoint, end: ActPoint, axis: ActPoint): Generator<ActPoint[]> {
        yield [start, end];
        const { ports } = this.context;
        const side = ports.side(start, axis, edge.owner) || ports.side(end, axis, edge.owner);
        for (const step of SLIDE.slice(1)) {
            const offset = side < 0 ? -step : step;
            yield [slide(edge.from, start, axis, offset), slide(edge.to, end, axis, offset)];
        }
        for (const path of this.manhattan(start, end)) yield resnap(path, edge.from);
    }

    /** 按需尝试天然端口、起点换边、终点换边，最后尝试目标侧边。 */
    *automatic(edge: Connection, start: ActPoint, end: ActPoint, axis: ActPoint): Generator<ActPoint[]> {
        const { from, to } = edge;
        yield* this.ladder(edge, start, end, axis);
        yield* this.ladder(edge, anchor(from, from.box, from.center, -axis.x, -axis.y), end, axis);
        yield* this.ladder(edge, start, anchor(to, to.box, to.center, axis.x, axis.y), axis);
        for (const side of [-1, 1]) yield* this.manhattan(start, anchor(to, to.box, to.center, side, 0));
    }
}
