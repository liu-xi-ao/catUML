import type { ActPoint } from '../diagramStyles/act.ts';
import { anchor, COLLINEAR, HEAD, SLIDE, type ActSeat, type RouteNode } from './geometry.ts';
import type { Arrow, RoutedEdge } from './context.ts';

type Landing = { at: ActPoint; seat: ActSeat };

/** 菱形顶点编号按上、右、下、左，与 anchor 一致。 */
function vertexOf(node: RouteNode, at: ActPoint): number {
    const { center, box } = node, hw = box.w / 2, hh = box.h / 2;
    const gaps = [[0, -hh], [hw, 0], [0, hh], [-hw, 0]].map(([dx, dy]) =>
        Math.hypot(center.x + dx - at.x, center.y + dy - at.y));
    return gaps.indexOf(Math.min(...gaps));
}

/** 垂向投影决定沿菱形哪条棱滑动，整档到相邻顶点，兜底最多滑六成。 */
function slideDiamond(node: RouteNode, at: ActPoint, axis: ActPoint, offset: number, partial: boolean): ActPoint {
    const { x, y } = node.center, hw = node.box.w / 2, hh = node.box.h / 2;
    const vertices = [{ x, y: y - hh }, { x: x + hw, y }, { x, y: y + hh }, { x: x - hw, y }];
    const here = vertexOf(node, at);
    const adjacent = [vertices[(here + 1) % 4]!, vertices[(here + 3) % 4]!];
    const lean = (p: ActPoint) => (p.x - at.x) * -axis.y + (p.y - at.y) * axis.x;
    const facing = adjacent.filter(p => lean(p) * offset > 0);
    const next = (facing.length ? facing : adjacent).reduce((a, b) => Math.abs(lean(b)) > Math.abs(lean(a)) ? b : a);
    if (!partial) return next;
    const t = Math.min(0.6, Math.abs(offset) / Math.max(Math.abs(lean(next)), 1));
    return { x: at.x + (next.x - at.x) * t, y: at.y + (next.y - at.y) * t };
}

/** 沿线的垂向偏移后重新裁到图形边界，圆形和矩形不悬空。 */
export function slide(node: RouteNode, at: ActPoint, axis: ActPoint, offset: number): ActPoint {
    if (!offset) return at;
    if (node.kind === 'decision') return slideDiamond(node, at, axis, offset, false);
    const dx = at.x - axis.y * offset - node.center.x, dy = at.y + axis.x * offset - node.center.y;
    const length = Math.hypot(dx, dy) || 1;
    return anchor(node, node.box, node.center, dx / length, dy / length);
}

function inside(tip: Arrow, point: ActPoint): boolean {
    const dx = tip.at.x - point.x, dy = tip.at.y - point.y;
    const back = dx * tip.ux + dy * tip.uy;
    return back > 0 && back < HEAD.len + 2 && Math.abs(dx * -tip.uy + dy * tip.ux) < HEAD.half + 2;
}

/** 同向端口可共用，起点撞终点才让位。候选不占位，只有最终路径才登记。 */
export class PortAllocator {
    private readonly landed = new Map<RouteNode, Map<number, Landing>>();
    private readonly fanned = new Set<RouteNode>();
    private readonly routes: ReadonlyMap<number, RoutedEdge>;

    constructor(routes: ReadonlyMap<number, RoutedEdge>) { this.routes = routes; }
    fan(node: RouteNode) { this.fanned.add(node); }
    isFan(node: RouteNode) { return this.fanned.has(node); }

    start(node: RouteNode, axis: ActPoint): ActPoint {
        if (node.kind !== 'decision' || this.isFan(node)) return anchor(node, node.box, node.center, axis.x, axis.y);
        // 从当前落点推导已占顶点，改道后不保留旧顶点的占用记录。
        const taken = new Set<number>();
        for (const { seat, at } of this.landed.get(node)?.values() ?? []) {
            if (seat === 'out') taken.add(vertexOf(node, at));
        }
        return anchor(node, node.box, node.center, axis.x, axis.y, taken);
    }

    commit({ from, to, owner, points }: RoutedEdge): void {
        const put = (node: RouteNode, at: ActPoint, seat: ActSeat) => {
            const occupied = this.landed.get(node) ?? new Map<number, Landing>();
            occupied.set(owner, { at, seat });
            this.landed.set(node, occupied);
        };
        put(from, points[0]!, 'out');
        put(to, points[points.length - 1]!, 'in');
    }

    crowded(node: RouteNode, at: ActPoint, seat: ActSeat, owner: number): boolean {
        for (const [id, seen] of this.landed.get(node) ?? []) {
            if (id !== owner && seen.seat !== seat && Math.hypot(seen.at.x - at.x, seen.at.y - at.y) <= COLLINEAR) return true;
        }
        return false;
    }

    /** 相撞时向已有线来向的反侧让。看另一端而非最近拐点，共线时保持默认次序。 */
    side(at: ActPoint, axis: ActPoint, owner: number): number {
        let near = Infinity, from = at;
        for (const line of this.routes.values()) {
            if (line.owner === owner) continue;
            const start = line.points[0]!, end = line.arrow.at;
            for (const [seat, far] of [[end, start], [start, end]]) {
                const gap = Math.hypot(seat.x - at.x, seat.y - at.y);
                if (gap > COLLINEAR || gap >= near) continue;
                near = gap;
                from = far;
            }
        }
        const lean = (from.x - at.x) * -axis.y + (from.y - at.y) * axis.x;
        return lean > COLLINEAR ? -1 : lean < -COLLINEAR ? 1 : 0;
    }

    /** 天然落点优先；直线的两端分别寻找不撞异向落点和箭头的位置。 */
    freeSpot(node: RouteNode, raw: ActPoint, axis: ActPoint, seat: ActSeat, owner: number): ActPoint {
        const open = (p: ActPoint) => {
            if (this.crowded(node, p, seat, owner)) return false;
            for (const edge of this.routes.values()) if (inside(edge.arrow, p)) return false;
            return true;
        };
        if (open(raw)) return raw;
        const sign = this.side(raw, axis, owner) < 0 ? -1 : 1;
        for (const offset of SLIDE.slice(1)) {
            const point = node.kind === 'decision' ? slideDiamond(node, raw, axis, offset, true) : slide(node, raw, axis, offset * sign);
            if (open(point)) return point;
        }
        return raw;
    }
}
