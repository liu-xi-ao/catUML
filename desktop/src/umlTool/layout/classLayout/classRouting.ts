import type { ActPoint } from '../../diagramStyles/act.ts';
import type { Link, Plate, RouteMode } from '../../routing/geometry.ts';
import { OrthogonalRouter, type Ports } from '../../routing/OrthogonalRouter.ts';
import { ObstacleRouter } from '../../routing/ObstacleRouter.ts';

type ClassLink = Link & { mode?: RouteMode; ports?: Ports | undefined; route?: ActPoint[] | undefined };

/**
 * 类图按边选策略：自动八向型与手改共用。原图已有的点串保留，正交重排避开它们。
 * @param plates 固定位置的类框 @param edges 按原图顺序排列的关系
 * @returns 与关系同序的点串，退化边保留 null 占位
 */
export function routeClassEdges(plates: Plate[], edges: ClassLink[]): (ActPoint[] | null)[] {
    const pending = edges.filter(e => !e.route || e.route.length < 2);
    const diagonal = pending.filter(e => e.mode !== 'manhattan');
    const orthogonal = pending.length > diagonal.length ? new OrthogonalRouter(plates) : null;
    if (orthogonal) for (const edge of edges) if (edge.route) orthogonal.keep(edge.route);

    // 八向策略只对本组的待排关系做预判，不让保留线参与改道。
    const obstacle = diagonal.length ? new ObstacleRouter(plates.map(({ id, box }) => ({
        id, box, kind: 'action', lane: '', center: { x: box.x + box.w / 2, y: box.y + box.h / 2 },
    })), diagonal) : null;

    return edges.map(edge => {
        if (edge.route && edge.route.length >= 2) return edge.route;
        const router = edge.mode === 'manhattan' ? orthogonal : obstacle;
        return router?.route(edge) ?? null;
    });
}
