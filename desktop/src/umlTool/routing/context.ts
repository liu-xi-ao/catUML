import type { ActPoint, ActRect } from '../diagramStyles/act.ts';
import { isBoxKind } from '../diagramStyles/act.ts';
import { FAN_MIN, HEAD, segHitsCircle, segHitsDiamond, segHitsRect, type Connection, type Link, type RouteNode } from './geometry.ts';
import { PortAllocator } from './PortAllocator.ts';

export type Arrow = { at: ActPoint; ux: number; uy: number; box: ActRect };
export type RoutedEdge = Connection & { points: ActPoint[]; arrow: Arrow; text: string };

/** 箭尖及方向由末段决定。预存外接矩形，评分时先快速排除不相交的线段。 */
function arrowOf(points: ActPoint[]): Arrow {
    const at = points[points.length - 1]!, prev = points[points.length - 2]!;
    const length = Math.hypot(at.x - prev.x, at.y - prev.y) || 1;
    const ux = (at.x - prev.x) / length, uy = (at.y - prev.y) / length;
    const back = HEAD.len + 2, half = HEAD.half + 2;
    const w = Math.abs(ux) * back + Math.abs(uy) * half;
    const h = Math.abs(uy) * back + Math.abs(ux) * half;
    return { at, ux, uy, box: { x: at.x - ux * back / 2 - w / 2, y: at.y - uy * back / 2 - h / 2, w, h } };
}

/** 一次排线的几何环境。新线、手改恢复和拐点合并共用同一条登记路径。 */
export class RoutingContext {
    private readonly nodes = new Map<string, RouteNode>();
    private readonly edges = new Map<number, RoutedEdge>();
    private readonly remaining = new Map<RouteNode, Set<RouteNode>>();
    private nextOwner = 0;
    readonly ports = new PortAllocator(this.edges);
    readonly obstacles: readonly RouteNode[];

    constructor(nodes: readonly RouteNode[], links: readonly Link[]) {
        this.obstacles = nodes;
        for (const node of nodes) this.nodes.set(node.id, node);
        // 同泳道扇形分支复用侧顶点，不把第三支翻到对侧。
        const counts = new Map<RouteNode, number>();
        for (const { from, to } of links) {
            const node = this.nodes.get(from), target = this.nodes.get(to);
            if (!node || !target) continue;
            const targets = this.remaining.get(node) ?? new Set<RouteNode>();
            targets.add(target);
            this.remaining.set(node, targets);
            if (node.kind !== 'decision' || node.lane !== target.lane) continue;
            const n = (counts.get(node) ?? 0) + 1;
            counts.set(node, n);
            if (n >= FAN_MIN) this.ports.fan(node);
        }
    }

    get routes(): ReadonlyMap<number, RoutedEdge> { return this.edges; }

    connection(link: Link, owner = this.nextOwner): Connection | null {
        const from = this.nodes.get(link.from), to = this.nodes.get(link.to);
        return from && to ? { owner, from, to } : null;
    }

    /** @param edge 本线 @param points 至少两个点 @param text 分支文字 @returns 更新后的线 */
    commit(edge: Connection, points: ActPoint[], text = ''): RoutedEdge {
        const { owner, from, to } = edge;
        const route = { owner, from, to, points, text, arrow: arrowOf(points) };
        this.nextOwner = Math.max(this.nextOwner, owner + 1);
        this.edges.set(owner, route);
        const pending = this.remaining.get(from);
        if (pending?.delete(to) && pending.size === 0) this.remaining.delete(from);
        this.ports.commit(route);
        return route;
    }

    /** 尚未布线的关系以中心连线作轻量预判，只用于打破平局。 */
    *pending(self: Connection) {
        for (const [from, targets] of this.remaining) {
            for (const to of targets) {
                if (from === self.from && to === self.to) continue;
                yield { start: from.center, end: to.center };
            }
        }
    }
}

/** 缩进一像素判穿框，贴边不算。 */
export function hitsNode(a: ActPoint, b: ActPoint, { kind, center, box }: RouteNode): boolean {
    if (kind === 'decision') return segHitsDiamond(a, b, center, box.w / 2, box.h / 2, 1);
    if (isBoxKind(kind)) return segHitsRect(a, b, box, 1);
    return segHitsCircle(a, b, center, box.w / 2 - 1);
}
