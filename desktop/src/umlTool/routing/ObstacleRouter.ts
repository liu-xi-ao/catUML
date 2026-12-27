/* 自研避障走线：活动图、流程图、类图八向型共用。只输出几何，不生成 SVG。 */
import type { ActPoint } from '../diagramStyles/act.ts';
import { anchor, COLLINEAR, endRail, type Connection, type Link, type RouteNode, type Router } from './geometry.ts';
import { RoutingContext, type RoutedEdge } from './context.ts';
import { PathCandidates, samePath } from './PathCandidates.ts';
import { RouteScorer } from './RouteScorer.ts';

type Rail = NonNullable<ReturnType<typeof endRail>>;
type ExistingLink = Link & { id: number; path: ActPoint[] };

/** 将末段前的一整段通道平移到目标轴线上。 */
function rerail(path: ActPoint[], run: Rail, rail: number): ActPoint[] {
    return path.map((point, i) => i < run.lo || i > run.hi ? point : { ...point, [run.axis]: rail });
}

/** 若原端口与目标通道隔着自身节点，再试一次镜像端口，避免横穿自身。 */
function flipEnd(path: ActPoint[], at: number, node: RouteNode, rail: number): ActPoint[] | null {
    const run = endRail(path, at);
    if (!run || Math.abs(run.rail - rail) < 1) return null;
    const { axis } = run, here = path[at]![axis], center = node.center[axis];
    if (Math.sign(rail - here) !== Math.sign(center - here)) return null;
    const next = path.slice();
    next[at] = { ...path[at]!, [axis]: 2 * center - here };
    return next;
}

/** 每张画布一个实例。自动排线提交结果，手改选线只查询已有快照。 */
export class ObstacleRouter implements Router {
    private readonly context: RoutingContext;
    private readonly candidates: PathCandidates;
    private readonly scorer: RouteScorer;

    constructor(nodes: readonly RouteNode[], links: readonly Link[]) {
        this.context = new RoutingContext(nodes, links);
        this.candidates = new PathCandidates(this.context);
        this.scorer = new RouteScorer(this.context);
    }

    /** @param nodes 当前节点 @param edges 带点串的已画连线 @returns 保留手改线号和端口的走线器 */
    static fromExisting(nodes: readonly RouteNode[], edges: readonly ExistingLink[]): ObstacleRouter {
        const router = new ObstacleRouter(nodes, edges);
        for (const link of edges) {
            const edge = router.context.connection(link, link.id);
            if (edge && link.path.length >= 2) router.context.commit(edge, link.path, link.label);
        }
        return router;
    }

    /** @param link 待排关系 @returns 点串；认不出两端或节点重合时不画 */
    route(link: Link): ActPoint[] | null {
        const edge = this.context.connection(link);
        if (!edge) return null;
        const { from, to, owner } = edge;
        const dx = to.center.x - from.center.x, dy = to.center.y - from.center.y;
        const span = Math.hypot(dx, dy);
        if (span < 1) return null;

        // 1. 按中心连线裁出端口，按序比较候选。
        const axis = { x: dx / span, y: dy / span };
        const { ports } = this.context;
        const start = ports.start(from, axis);
        const end = anchor(to, to.box, to.center, -axis.x, -axis.y);
        const { points, cost } = this.select(edge, this.candidates.automatic(edge, start, end, axis), 'auto');

        // 2. 没有合规折线时仍需连通；直线两端分别向空位让开。
        const path = points ?? [start, end];
        if (path.length === 2) {
            path[0] = ports.freeSpot(from, path[0]!, axis, 'out', owner);
            path[1] = ports.freeSpot(to, path[1]!, axis, 'in', owner);
        }

        // 3. 登记后与同落点的旧线尝试并拐，后续候选只看最新位置。
        const line = this.context.commit(edge, path, link.label);
        this.mergeJunction(line, cost);
        return this.context.routes.get(owner)!.points;
    }

    /** 批量绘图必须等全部并拐完成后再取点串，因为后来的线也可能调整先前的线。 */
    routeAll(links: readonly Link[]): RoutedEdge[] {
        for (const link of links) this.route(link);
        return [...this.context.routes.values()];
    }

    /** @param owner 手改线号 @param start 起点 @param end 终点 @returns 曼哈顿候选；不改动原画布 */
    manhattan(owner: number, start: ActPoint, end: ActPoint): ActPoint[] | null {
        const edge = this.context.routes.get(owner);
        if (!edge) return null;
        return this.select(edge, this.candidates.manhattan(start, end), 'manual').points ?? [start, end];
    }

    /** 自动和手改共用修形、合规、去重、评分与同分排序。只有自动排线允许零分提前结束。 */
    private select(edge: Connection, candidates: Iterable<ActPoint[]>, mode: 'auto' | 'manual') {
        const seen: ActPoint[][] = [];
        let points: ActPoint[] | null = null, cost = Infinity;
        for (const raw of candidates) {
            const path = this.candidates.shape(raw, edge);
            if (!this.candidates.wellFormed(path, edge) || seen.some(other => samePath(path, other))) continue;
            seen.push(path);
            const score = this.scorer.score(path, edge);
            if (score > cost || (points && score === cost && this.scorer.rank(path, edge) >= this.scorer.rank(points, edge))) continue;
            cost = score;
            points = path;
            if (mode === 'auto' && !score && !this.scorer.hugs(path, edge)) break;
        }
        return { points, cost };
    }

    /** 同落点优先并入已有通道；若新线会变差，只在旧线评分不变或更好时反向合并。 */
    private mergeJunction(line: RoutedEdge, cost: number): void {
        const { points, arrow } = line;
        const mine = endRail(points, points.length - 1);
        if (!mine) return;
        const mates = [...this.context.routes.values()].flatMap(other => {
            const { at } = other.arrow;
            if (other === line || Math.hypot(at.x - arrow.at.x, at.y - arrow.at.y) > COLLINEAR) return [];
            const run = endRail(other.points, other.points.length - 1);
            return run?.axis === mine.axis ? [{ other, run }] : [];
        }).reverse();

        for (const { run } of mates) {
            const variants = [points, flipEnd(points, 0, line.from, run.rail), flipEnd(points, points.length - 1, line.to, run.rail)];
            for (const variant of variants) {
                if (!variant) continue;
                const path = rerail(variant, mine, run.rail);
                if (!this.candidates.wellFormed(path, line) || this.scorer.score(path, line) > cost) continue;
                this.context.commit(line, path, line.text);
                return;
            }
        }
        for (const { other, run } of mates) {
            const path = rerail(other.points, run, mine.rail);
            if (!this.candidates.wellFormed(path, other) || this.scorer.score(path, other) > this.scorer.score(other.points, other)) continue;
            this.context.commit(other, path, other.text);
            return;
        }
    }
}
