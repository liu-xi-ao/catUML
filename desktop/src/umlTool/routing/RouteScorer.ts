import { isBoxKind, type ActPoint, type ActRect } from '../diagramStyles/act.ts';
import { hitsNode, type RoutedEdge, type RoutingContext } from './context.ts';
import { COLLINEAR, HEAD, MIN_SEG, segCross, segGap, segHitsRect, segRides, type Connection } from './geometry.ts';

// 横穿和反向压线按关系去重并封顶；尚未排的关系只用弦打破平局。
const CROSS = 300, CROSS_CAP = 600, SHADOW = 40;
const near = (a: ActPoint, b: ActPoint) => Math.hypot(a.x - b.x, a.y - b.y) < COLLINEAR;

function outside(a: ActPoint, b: ActPoint, box: ActRect): boolean {
    return Math.min(a.x, b.x) > box.x + box.w || Math.max(a.x, b.x) < box.x
        || Math.min(a.y, b.y) > box.y + box.h || Math.max(a.y, b.y) < box.y;
}

/** 同向汇入同一落点、在同一分叉条汇聚，都不算穿过箭头。 */
function hitsArrow(a: ActPoint, b: ActPoint, line: RoutedEdge, self: Connection): boolean {
    if (line.to.kind === 'fork' && (line.to === self.from || line.to === self.to)) return false;
    const { at, ux, uy, box } = line.arrow;
    if (outside(a, b, box)) return false;
    if (near(b, at) && (b.x - a.x) * ux + (b.y - a.y) * uy > 0
        && segRides(a, b, { x: at.x - ux * HEAD.len, y: at.y - uy * HEAD.len }, at)) return false;
    return segHitsRect(a, b, box, 2);
}

/** 一张画布共用一套碰撞代价；比较候选时排除本线已有的几何。 */
export class RouteScorer {
    private readonly context: RoutingContext;
    constructor(context: RoutingContext) { this.context = context; }

    /** @param path 候选点串 @param self 本线身份 @returns 累计碰撞代价，越低越好 */
    score(path: ActPoint[], self: Connection): number {
        const { obstacles, routes, ports } = this.context;
        const legs: [ActPoint, ActPoint][] = [];
        let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
        let sum = 0;
        for (let i = 1; i < path.length; i++) {
            const a = path[i - 1]!, b = path[i]!;
            if (Math.hypot(a.x - b.x, a.y - b.y) <= 0.5) continue;
            legs.push([a, b]);
            x0 = Math.min(x0, a.x, b.x); x1 = Math.max(x1, a.x, b.x);
            y0 = Math.min(y0, a.y, b.y); y1 = Math.max(y1, a.y, b.y);
            for (const node of obstacles) if (!outside(a, b, node.box) && hitsNode(a, b, node)) sum += 10000;
        }

        // 每条已走线只记一次交叉；不再维护一份可能与点串不同步的线段表。
        let crossings = 0;
        for (const line of routes.values()) {
            if (line.owner === self.owner) continue;
            const points = line.points;
            let crossed = false;
            for (const [a, b] of legs) {
                if (hitsArrow(a, b, line, self)) sum += 900;
                if (crossed || crossings >= CROSS_CAP) continue;
                for (let i = 1; i < points.length; i++) {
                    const c = points[i - 1]!, d = points[i]!;
                    if (Math.min(a.x, b.x) > Math.max(c.x, d.x) || Math.min(c.x, d.x) > Math.max(a.x, b.x)
                        || Math.min(a.y, b.y) > Math.max(c.y, d.y) || Math.min(c.y, d.y) > Math.max(a.y, b.y)) continue;
                    if (!segCross(a, b, c, d) && !segRides(a, b, c, d, true)) continue;
                    crossed = true;
                    crossings += CROSS;
                    break;
                }
            }
            // 线压过别的顶点会看成岔口；共用端点和沿同一主干汇合除外。
            for (const [i, tip] of points.entries()) {
                if (tip.x < x0 - 2.5 || tip.x > x1 + 2.5 || tip.y < y0 - 2.5 || tip.y > y1 + 2.5) continue;
                if (near(tip, path[0]!) || near(tip, path[path.length - 1]!)) continue;
                if (!legs.some(([a, b]) => segGap(a, b, tip) < 2.5)) continue;
                const prev = points[i - 1], next = points[i + 1];
                if (legs.some(([a, b]) => (prev && segRides(a, b, prev, tip)) || (next && segRides(a, b, tip, next)))) continue;
                sum += 200;
            }
        }
        sum += Math.min(crossings, CROSS_CAP);
        for (const { start, end } of this.context.pending(self)) {
            if (legs.some(([a, b]) => segCross(a, b, start, end))) { sum += SHADOW; break; }
        }
        if (ports.crowded(self.from, path[0]!, 'out', self.owner)) sum += 400;
        if (ports.crowded(self.to, path[path.length - 1]!, 'in', self.owner)) sum += 400;
        return sum;
    }

    /** 几乎平行地擦着自身框边离开，虽不穿框也不能作为零分提前停止的依据。 */
    hugs(path: ActPoint[], edge: Connection): boolean {
        return [0, path.length - 1].some(at => {
            const node = at === 0 ? edge.from : edge.to;
            if (!isBoxKind(node.kind)) return false;
            const { center, box } = node;
            const p = path[at]!, q = path[at === 0 ? 1 : path.length - 2]!;
            const thin = (COLLINEAR / MIN_SEG) * Math.hypot(q.x - p.x, q.y - p.y);
            if (Math.abs(Math.abs(p.x - center.x) - box.w / 2) < 1) return Math.abs(q.x - p.x) < thin;
            if (Math.abs(Math.abs(p.y - center.y) - box.h / 2) < 1) return Math.abs(q.y - p.y) < thin;
            return false;
        });
    }

    /** 同分优先少拐，再考虑跨道正交；贴框的候选最后选。 */
    rank(path: ActPoint[], edge: Connection): number {
        const skew = path.length === 2 && Math.abs(path[0]!.x - path[1]!.x) > 1 && Math.abs(path[0]!.y - path[1]!.y) > 1;
        return path.length * 2 + (edge.from.lane !== edge.to.lane && skew ? 1 : 0) + (this.hugs(path, edge) ? 100 : 0);
    }
}
