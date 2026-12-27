/* 活动图与流程图共享的排布引擎，版式规则见 ACTIVITY-LAYOUT.md。 */
import type { ActCol, ActGraph, ActLink, ActText } from './utils.ts';
import type { ActNode, ActPoint, ActRect } from '../../diagramStyles/act.ts';
import {
    branchLabel, COL_GAP, CSS, DECISION_GAP, DEFS, headTriangle, LANE, LANE_TAB, laneSvg, lineSvg,
    markEdge, PAD, RANK_GAP, ROW_PAD, round,
} from './utils.ts';
import { assignSpots } from './layout.ts';
import { ObstacleRouter } from '../../routing/ObstacleRouter.ts';

type GraphKit = {
    size(node: ActNode, text: ActText, vertical?: boolean): { w: number; h: number };
    svg(node: ActNode, at: ActPoint, box: { w: number; h: number }, text: ActText): string;
    diagram?: string;
    defs?: string;
    css?: string;
};

/** @param graph 图模型 @param text 字体 @param kit 节点尺寸和画法 @returns 拓扑行列，尚无物理坐标 */
export function prepareGraph(graph: ActGraph, text: ActText, kit: GraphKit) {
    if (!graph.lanes.length) graph.lanes.push({ id: '', name: '' });
    const { spot } = assignSpots(graph);
    const row = new Map([...spot].map(([id, at]) => [id, at.row]));
    const col = new Map([...spot].map(([id, at]) => [id, at.col]));
    return { graph, text, kit, row, col, hasLanes: graph.lanes[0]?.id !== '' };
}

/** @param model 已分配行列的图 @returns 所有节点的最终尺寸 */
function measure(model: ReturnType<typeof prepareGraph>) {
    const { graph, row, text, kit } = model;
    // 多数邻居在同一行时用竖条。后续摆位只调整中心，不再改变尺寸。
    const vertical = (node: ActNode): boolean => {
        if (node.kind !== 'fork') return false;
        let across = 0, along = 0;
        for (const link of graph.links) {
            const other = link.from === node.id ? link.to : link.to === node.id ? link.from : null;
            if (other === null || other === node.id) continue;
            if (row.get(other) === row.get(node.id)) across++;
            else along++;
        }
        return across > along;
    };
    const size = new Map(graph.nodes.map(node => [node.id, kit.size(node, text, vertical(node))]));
    return { ...model, size };
}

/** @param measured 已量好的图 @returns 泳道、节点中心、画布和避障矩形 */
function place(measured: ReturnType<typeof measure>) {
    const { graph, size, row, col, hasLanes } = measured;
    // 1. 左右列独立撑开泳道，不为不存在的列预留空间。
    const wideIn = (laneId: string, at: ActCol): number =>
        Math.max(0, ...graph.nodes.filter(node => node.lane === laneId && col.get(node.id) === at)
            .map(node => size.get(node.id)!.w));
    const cols = new Map(graph.lanes.map(lane => [lane.id, {
        left: wideIn(lane.id, -1), mid: wideIn(lane.id, 0), right: wideIn(lane.id, 1),
    }]));
    const sideW = graph.lanes.map(lane => {
        const band = cols.get(lane.id)!;
        const left = band.mid / 2 + (band.left > 0 ? COL_GAP + band.left : 0) + LANE.padX;
        const right = band.mid / 2 + (band.right > 0 ? COL_GAP + band.right : 0) + LANE.padX;
        const extra = Math.max(0, LANE.minW - left - right) / 2;
        return { left: left + extra, right: right + extra };
    });
    const laneW = sideW.map(side => side.left + side.right);
    const laneX: number[] = [];
    let cursor = PAD;
    for (const w of laneW) { laneX.push(cursor); cursor += w; }
    const width = cursor + PAD;

    // 2. 以每行最高的节点定行高，判断行下方额外留出分支文字空间。
    const rows = Math.max(...row.values()) + 1;
    const rowH = new Array<number>(rows).fill(0);
    for (const node of graph.nodes) rowH[row.get(node.id)!] = Math.max(rowH[row.get(node.id)!]!, size.get(node.id)!.h);
    for (let r = 0; r < rows; r++)
        rowH[r] = rowH[r]! + RANK_GAP + (graph.nodes.some(node => node.kind === 'decision' && row.get(node.id) === r) ? DECISION_GAP : 0);
    const rowY: number[] = [];
    let below = hasLanes ? LANE_TAB + ROW_PAD : PAD;
    for (const h of rowH) { rowY.push(below); below += h; }
    const bottom = below + ROW_PAD;
    const height = hasLanes ? bottom : bottom + PAD;

    // 3. 行列转中心坐标。
    const index = new Map(graph.lanes.map((lane, i) => [lane.id, i]));
    const xOf = (node: ActNode): number => {
        const lane = index.get(node.lane)!, at = col.get(node.id)!;
        const band = cols.get(node.lane)!;
        const away = band.mid / 2 + COL_GAP + (at === -1 ? band.left : band.right) / 2;
        return laneX[lane]! + sideW[lane]!.left + at * away;
    };
    const center = new Map(graph.nodes.map(node => [node.id, {
        x: xOf(node), y: rowY[row.get(node.id)!]! + rowH[row.get(node.id)!]! / 2,
    }]));
    const byId = new Map(graph.nodes.map(node => [node.id, node]));

    // 4. 分叉条沿长边对齐非同轴邻居的平均位置；压到同轴节点或邻道已占的格子时留在原处。
    const laneAt = (x: number) => graph.lanes[laneW.findIndex((w, k) => x >= laneX[k]! && x < laneX[k]! + w)]?.id;
    for (const node of graph.nodes) {
        if (node.kind !== 'fork') continue;
        const box = size.get(node.id)!;
        const vertical = box.h > box.w;
        const [axis, span] = vertical ? ['y', 'h'] as const : ['x', 'w'] as const;
        const onAxis = (other: ActNode): boolean => vertical
            ? other.lane === node.lane && col.get(other.id) === col.get(node.id)
            : row.get(other.id) === row.get(node.id);
        const linked = [...new Set(graph.links.flatMap(link => link.from === node.id ? [link.to]
            : link.to === node.id ? [link.from] : []))].map(id => byId.get(id)!).filter(other => !onAxis(other));
        if (linked.length === 0) continue;
        const mid = linked.reduce((sum, other) => sum + center.get(other.id)![axis], 0) / linked.length;
        const clash = graph.nodes.some(other => other !== node && onAxis(other)
            && (Math.abs(center.get(other.id)![axis] - mid) < (size.get(other.id)![span] + box[span]) / 2
                || !vertical && laneAt(mid) === other.lane));
        if (!clash) center.get(node.id)![axis] = mid;
    }
    const boxOf = (node: ActNode): ActRect => {
        const at = center.get(node.id)!, box = size.get(node.id)!;
        return { x: at.x - box.w / 2, y: at.y - box.h / 2, w: box.w, h: box.h };
    };
    return { ...measured, byId, center, boxOf, laneX, laneW, bottom, width, height };
}

/** @param layout 已摆放的图 @returns 完成避障和合并拐点的路径与箭尖 */
function route(layout: ReturnType<typeof place>) {
    const { graph, byId, row, center, boxOf } = layout;
    const nodes = graph.nodes.map(node => ({ ...node, box: boxOf(node), center: center.get(node.id)! }));
    const router = new ObstacleRouter(nodes, graph.links);
    // 判断框的本道同排和下行分支先占顶点，跨道及回边后排。
    const firstOut = (link: ActLink): number => {
        const head = byId.get(link.from)!, tail = byId.get(link.to)!;
        return head.kind === 'decision' && head.lane === tail.lane
            && row.get(tail.id)! >= row.get(head.id)! ? 1 : 0;
    };
    const ordered = [...graph.links].sort((a, b) => firstOut(b) - firstOut(a));
    return { ...layout, routes: router.routeAll(ordered) };
}

/** @param scene 最终几何 @returns 按底图、线、节点、箭头、标签顺序装配的 SVG */
function emitSvg(scene: ReturnType<typeof route>): string {
    const { graph, size, center, boxOf, routes, width, height, kit, text } = scene;
    const lanes = scene.hasLanes ? graph.lanes.map((lane, i) => laneSvg(lane, scene.laneX[i]!, scene.laneW[i]!, scene.bottom, i % 2 !== 0)) : [];
    const shapes = graph.nodes.map(node => kit.svg(node, center.get(node.id)!, size.get(node.id)!, text));
    const heads = new Set<string>();
    const lines: string[] = [], labels: string[] = [];
    const blocks = graph.nodes.map(boxOf);
    const frame = { x: 0, y: 0, w: width, h: height };
    for (const edge of routes) {
        const { points, arrow } = edge;
        lines.push(lineSvg(points, edge.owner, edge.from.id, edge.to.id));
        heads.add(headTriangle(arrow.at, arrow.ux, arrow.uy));
        if (!edge.text) continue;
        const spot = branchLabel(points, edge.text, blocks, frame);
        labels.push(markEdge(spot.svg, edge.owner));
        blocks.push(spot.box);
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${round(width)} ${round(height)}" `
        + `data-diagram="${kit.diagram ?? 'activity'}" data-canvas="${round(width)},${round(height)}">`
        + `${kit.defs ?? DEFS}${kit.css ?? CSS}${lanes.join('')}${lines.join('')}${shapes.join('')}`
        + `${[...heads].join('')}${labels.join('')}</svg>`;
}

export const graphStages = { measure, place, route, emitSvg };
