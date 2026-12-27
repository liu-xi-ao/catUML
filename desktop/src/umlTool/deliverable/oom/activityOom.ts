/*
 * 活动图 → PowerDesigner .oom（XML）。把 .xiao 里那份活动图抄进 PowerDesigner 16 的
 * 面向对象模型：起始/活动/判断/分叉合并/终止五种节点落成 Start / Activity / Decision /
 * Synchronization / End，连线落成 ActivityFlow（分支文字进 FlowType），
 * 泳道落成 OrganizationUnit 与 SwimlaneSymbol。
 *
 * 内容保住是底线：源里的每个节点、每条连线、每段分支文字与每条泳道都写进去；坐标由
 * 这里现算——泳道从左到右铺开，道内按离起点的层数从上往下排，跨道连线走直角折线。
 *
 * 样板参考本机 PowerDesigner 16.5 亲手建的活动图：ObjectLanguage / WSDL 扩展这条快捷
 * 方式与对应 TargetModels 得在；活动图在 OOM 里是 ActivityDiagram，Flow 的 Object1 是
 * 目的、Object2 是来源（与 Message 同向）。
 *
 * 符号只能挂进泳道：SwimlaneGroupSymbol 的 SubSymbols 里除了泳道再塞别的（比如分叉合并
 * 条），PowerDesigner 打开时整颗丢掉，图上只剩连过来的线头。
 */

import type { ActivityKind, ActivitySchema } from '../../validation/activityValidation.ts';
import { APP_NAME } from '../../../brand.ts';
import { esc, guid, idFactory, now, shortcutXml, targetXml } from './oomShared.ts';

/** 成品图里每条连线的线型：key 是「来源>目的」，值是这对节点之间每条线的出现次序（true = 斜线） */
export type EdgeSlants = Map<string, boolean[]>;

/* ---------------- 版面常量（PowerDesigner 的坐标单位，y 向上为正） ---------------- */

/** 各态默认宽高：活动是圆角长条，判断是菱形，分叉合并是细长条，起止是小圆 */
const NODE_SIZE: Record<ActivityKind, { w: number; h: number }> = {
    initial: { w: 1200, h: 1200 },
    action: { w: 6000, h: 2000 },
    decision: { w: 3800, h: 2100 },
    fork: { w: 4800, h: 700 },
    final: { w: 1200, h: 1200 },
};
/** 分叉合并条两头各探出邻居多少；连线贴上条子时离端头留的余量 */
const FORK_REACH = 800;
const FORK_INSET = 300;
/** 相邻两层之间的中心距 */
const ROW_PITCH = 4600;
/** 泳道最小宽度与两侧留白 */
const LANE_MIN_W = 9000;
const LANE_PAD = 2600;
/** 泳道顶部留给名字、底部留给余量的高 */
const LANE_HEAD = 2800;
const LANE_TAIL = 2600;
/** 跨道连线拐弯处离来源节点的下沉量 */
const FLOW_DROP = 900;
/** 分支文字离折线的抬升与横向留白；同来源的多枚左右让开的步距 */
const LABEL_LIFT = 420;
const LABEL_GAP = 700;
const LABEL_STEP = 3400;
/** 连线符号的矩形在折线外扩出来的边距（PD 用它算选中范围与导出边界） */
const FLOW_PAD_X = 700;
const FLOW_PAD_Y = 900;

/* ---------------- 版面计算 ---------------- */

/** 落了位的节点：模型/符号 id 与四个边的坐标 */
type PlacedNode = {
    node: NonNullable<ActivitySchema['nodes']>[number];
    lane: number;
    centerX: number;
    centerY: number;
    width: number;
    height: number;
    code: string;
    modelId: string;
    symbolId: string;
};
/** 一条泳道：lane 为 null 表示整张图没有泳道（隐式一列） */
type PlacedLane = {
    lane: NonNullable<ActivitySchema['lanes']>[number] | null;
    left: number;
    right: number;
    nodes: PlacedNode[];
    unitId: string;
    symbolId: string;
};
/** 一条连线的落点：同一泳道内的挂在泳道符号下，跨道的挂在整图下 */
type PlacedFlow = {
    edge: NonNullable<ActivitySchema['edges']>[number];
    from: PlacedNode;
    to: PlacedNode;
    /** 成品图里这条线是不是斜线：斜线不写 CornerStyle，曼哈顿写 */
    slant: boolean;
    points: [number, number][];
    labelOffset: [number, number] | null;
    nested: PlacedLane | null;
    modelId: string;
    symbolId: string;
};
/** 一趟版面算下来的全部位置 */
type Layout = { lanes: PlacedLane[]; nodes: PlacedNode[]; flows: PlacedFlow[]; top: number; bottom: number };

/**
 * 铺开整张活动图：泳道横排、道内按层数竖排、最后连折线
 * @param spec 消毒后的入参
 * @param slants 成品图里每条线的线型；缺了就全按曼哈顿
 * @returns 泳道、节点、连线与整图上下边界
 */
function layoutActivity(spec: ActivitySchema, slants?: EdgeSlants): Layout {
    /* 1. 泳道：声明的按顺序铺开；没声明就一条隐式列 */
    const laneIndexOf = new Map((spec.lanes ?? []).map((lane, i) => [lane.id, i]));
    const lanes: PlacedLane[] = ((spec.lanes ?? []).length > 0 ? (spec.lanes ?? []) : [null]).map(lane => ({
        lane, left: 0, right: 0, nodes: [], unitId: '', symbolId: '',
    }));
    const laneOfNode = new Map<string, number>();
    for (const node of (spec.nodes ?? [])) {
        const bySelf = node.lane ? laneIndexOf.get(node.lane) : undefined;
        laneOfNode.set(node.id, bySelf ?? neighborLane(node, spec, laneIndexOf));
    }

    /* 2. 层数：从唯一起点往下走最长路；没被走到的排在最后 */
    const rank = ranksOf(spec);

    /* 3. 宽度：每条道取最宽节点加两侧留白，从左到右首尾相接 */
    const widths = lanes.map(() => NODE_SIZE.action.w);
    for (const node of (spec.nodes ?? [])) {
        const i = laneOfNode.get(node.id)!;
        widths[i] = Math.max(widths[i]!, nodeWidth(node));
    }
    let x = 0;
    lanes.forEach((lane, i) => {
        const width = Math.max(LANE_MIN_W, widths[i]! + LANE_PAD * 2);
        lane.left = x;
        lane.right = x + width;
        x = lane.right;
    });

    /* 4. 节点：同一条道里按层数往下排；同一层撞车就顺次再降一层 */
    const cursor = lanes.map(() => 0);
    const order = (spec.nodes ?? [])
        .map((node, i) => ({ node, i }))
        .sort((a, b) => rank.get(a.node.id)! - rank.get(b.node.id)! || a.i - b.i);
    const nodes: PlacedNode[] = [];
    for (const { node } of order) {
        const li = laneOfNode.get(node.id)!;
        const lane = lanes[li]!;
        const size = NODE_SIZE[node.kind];
        const height = size.h;
        const centerY = Math.min(-rank.get(node.id)! * ROW_PITCH, cursor[li]!);
        cursor[li] = centerY - ROW_PITCH;
        const placed: PlacedNode = {
            node, lane: li, centerX: (lane.left + lane.right) / 2, centerY,
            width: nodeWidth(node), height, code: '', modelId: '', symbolId: '',
        };
        nodes.push(placed);
        lane.nodes.push(placed);
    }

    /* 5. 分叉合并条对准它连着的几颗：中点取邻居的平均列，长度取跨度的一半（最长不超过一条道） */
    const spotById = new Map(nodes.map(placed => [placed.node.id, placed]));
    for (const placed of nodes) {
        if (placed.node.kind !== 'fork') continue;
        const around = (spec.edges ?? [])
            .filter(edge => edge.from === placed.node.id || edge.to === placed.node.id)
            .map(edge => spotById.get(edge.from === placed.node.id ? edge.to : edge.from)!)
            .filter(neighbor => neighbor !== undefined);
        if (around.length === 0) continue;
        const xs = around.map(neighbor => neighbor.centerX);
        const left = Math.min(...xs), right = Math.max(...xs), lane = lanes[placed.lane]!;
        placed.centerX = (left + right) / 2;
        placed.width = Math.min(lane.right - lane.left, Math.max(NODE_SIZE.fork.w, right - left + FORK_REACH * 2)) / 2;
    }

    /* 每种节点从 1 起编号：Start_1 / Activity_1 / Decision_1 / End_1 */
    const counters: Record<ActivityKind, number> = { initial: 0, action: 0, decision: 0, fork: 0, final: 0 };
    for (const placed of nodes) placed.code = `${modelTag(placed.node.kind)}_${++counters[placed.node.kind]}`;

    /* 5. 上下边界：最高节点的顶再让出泳道头，最低节点的底再留一截 */
    const topEdge = nodes.length > 0 ? Math.max(...nodes.map(n => n.centerY + n.height / 2)) : 0;
    const bottomEdge = nodes.length > 0 ? Math.min(...nodes.map(n => n.centerY - n.height / 2)) : -NODE_SIZE.action.h;
    const top = topEdge + LANE_HEAD;
    const bottom = bottomEdge - LANE_TAIL;

    /* 6. 连线：同道的挂进泳道，跨道的挂整图；线型照成品图里那条线有没有拐点 */
    const byId = new Map(nodes.map(n => [n.node.id, n]));
    const marks = new Map([...(slants ?? [])].map(([key, list]) => [key, [...list]]));
    const flows: PlacedFlow[] = (spec.edges ?? []).map(edge => {
        const from = byId.get(edge.from)!, to = byId.get(edge.to)!;
        const slant = marks.get(`${edge.from}>${edge.to}`)?.shift() ?? false;
        return {
            edge, from, to, slant, points: flowPoints(from, to, slant), labelOffset: null, modelId: '', symbolId: '',
            nested: (spec.lanes ?? []).length > 0 && from.lane === to.lane ? lanes[from.lane]! : null,
        };
    });

    /* 7. 分支文字：PD 默认把它们都堆在来源点，同一决策的两条分支会叠住，这里逐枚定好落点 */
    placeFlowLabels(flows);
    return { lanes, nodes, flows, top, bottom };
}

/**
 * 起止点没报泳道时落在哪条道上：起点跟着后继、终点跟着前驱，找不到邻居才落第一条
 * @param node 待定泳道的节点 @param spec 整张图 @param laneIndexOf 泳道 id → 下标
 * @returns 泳道下标
 */
function neighborLane(node: NonNullable<ActivitySchema['nodes']>[number], spec: ActivitySchema, laneIndexOf: Map<string, number>): number {
    const linked = node.kind === 'initial'
        ? (spec.edges ?? []).filter(edge => edge.from === node.id).map(edge => edge.to)
        : (spec.edges ?? []).filter(edge => edge.to === node.id).map(edge => edge.from);
    for (const id of linked) {
        const neighbor = (spec.nodes ?? []).find(other => other.id === id);
        const bySelf = neighbor?.lane ? laneIndexOf.get(neighbor.lane) : undefined;
        if (bySelf !== undefined) return bySelf;
    }
    return 0;
}

/**
 * 每个节点离起点有几层：先摘回边、再在前向这张无环图上取最长路。
 * 回边（回到祖先的那条，如「修正 → 终审」）不摘掉的话，每松弛一遍就把环上那几颗再推高一层，
 * 二十颗节点能推到七十层，整张图拉成三四十万单位高的长条——看着就是挤成一列
 * @param spec 消毒后的入参
 * @returns 节点 id → 层数（起点为 0）
 */
function ranksOf(spec: ActivitySchema): Map<string, number> {
    /* 1. 深度优先把回边记下来（走到栈上那颗就是回边） */
    const next = new Map<string, string[]>((spec.nodes ?? []).map(node => [node.id, []]));
    for (const edge of (spec.edges ?? [])) next.get(edge.from)?.push(edge.to);
    const back = new Set<string>();
    const state = new Map<string, 1 | 2>();   // 1 在栈上、2 走完
    const walk = (id: string): void => {
        state.set(id, 1);
        for (const to of next.get(id) ?? []) {
            if (state.get(to) === 1) { back.add(`${id}>${to}`); continue; }
            if (!state.has(to)) walk(to);
        }
        state.set(id, 2);
    };
    for (const node of (spec.nodes ?? [])) if (!state.has(node.id)) walk(node.id);

    /* 2. 剩下的边一层层往下推；层数顶多到节点数减一 */
    const rank = new Map<string, number>((spec.nodes ?? []).map(node => [node.id, -1]));
    const initial = (spec.nodes ?? []).find(node => node.kind === 'initial');
    if (!initial) return rank;
    rank.set(initial.id, 0);
    for (let pass = 0; pass < (spec.nodes ?? []).length; pass++) {
        let changed = false;
        for (const edge of (spec.edges ?? [])) {
            if (back.has(`${edge.from}>${edge.to}`)) continue;
            const from = rank.get(edge.from)!, to = rank.get(edge.to)!;
            if (from < 0 || to >= from + 1) continue;
            rank.set(edge.to, from + 1);
            changed = true;
        }
        if (!changed) break;
    }
    let last = Math.max(0, ...rank.values());
    for (const node of (spec.nodes ?? [])) {
        if (rank.get(node.id)! < 0) rank.set(node.id, ++last);
    }
    return rank;
}

/** @param node 节点 @returns 活动按文字长短放宽，其余用默认宽 */
function nodeWidth(node: NonNullable<ActivitySchema['nodes']>[number]): number {
    if (node.kind !== 'action') return NODE_SIZE[node.kind].w;
    return Math.max(NODE_SIZE.action.w, Math.min(10000, (node.text?.length ?? 0) * 320 + 1600));
}

/**
 * @param node 这一端的节点 @param towardX 对面那一端在哪一列
 * @returns 连线贴在这一端上用的 x：分叉合并条挑朝对面的那一段（几支各贴各的），其余一律取正中
 */
function anchorX(node: PlacedNode, towardX: number): number {
    if (node.node.kind !== 'fork') return node.centerX;
    const half = node.width / 2 - FORK_INSET;
    return Math.max(node.centerX - half, Math.min(node.centerX + half, towardX));
}

/**
 * 一条连线的折线：斜线两端直连；曼哈顿线从来源底边出来，下探一截、横到目标所在列，再落进目标顶边
 * @param from 来源节点 @param to 目的节点 @param slant 成品图里这条线是不是斜线
 * @returns 折线点（PowerDesigner 的 y 向上）
 */
function flowPoints(from: PlacedNode, to: PlacedNode, slant: boolean): [number, number][] {
    const sx = anchorX(from, to.centerX), sy = from.centerY - from.height / 2;
    const tx = anchorX(to, from.centerX), ty = to.centerY + to.height / 2;
    if (slant || sx === tx) return [[sx, sy], [tx, ty]];
    const bendY = Math.max(ty + 300, sy - FLOW_DROP);
    return [[sx, sy], [sx, bendY], [tx, bendY], [tx, ty]];
}

/**
 * 分支文字落哪：折线的横段垫到线上方居中，直落线贴在线右侧取中段；
 * 同一来源岔出的几枚若仍撞在一起，就依次往右让开
 * @param flows 已算好折线的连线
 * @returns 无（偏移写回 labelOffset，相对连线首点）
 */
function placeFlowLabels(flows: PlacedFlow[]): void {
    const taken: { x: number; y: number }[] = [];
    for (const flow of flows) {
        if (!flow.edge.label) continue;
        const [sx, sy] = flow.points[0]!;
        const ty = flow.points[flow.points.length - 1]![1];
        const horizontal = longestHorizontal(flow.points);
        let dx = LABEL_GAP, dy = (sy + ty) / 2 - sy;
        if (horizontal) {
            dx = horizontal.midX - sx;
            dy = horizontal.y - sy + LABEL_LIFT;
        }
        while (taken.some(at => Math.abs(at.x - (sx + dx)) < LABEL_STEP && Math.abs(at.y - (sy + dy)) < 700)) {
            dx += LABEL_STEP;
        }
        taken.push({ x: sx + dx, y: sy + dy });
        flow.labelOffset = [Math.round(dx), Math.round(dy)];
    }
}

/** @param points 折线 @returns 最长水平段的中点与纵坐标（没有水平段给 null） */
function longestHorizontal(points: [number, number][]): { midX: number; y: number } | null {
    let best: { midX: number; y: number; len: number } | null = null;
    for (let i = 1; i < points.length; i++) {
        const a = points[i - 1]!, b = points[i]!;
        if (a[1] !== b[1]) continue;
        const len = Math.abs(b[0] - a[0]);
        if (best && best.len >= len) continue;
        best = { midX: (a[0] + b[0]) / 2, y: a[1], len };
    }
    return best ? { midX: best.midX, y: best.y } : null;
}

/* ---------------- XML 拼装 ---------------- */

/**
 * 结构化活动图 → 整份 .oom 文本
 * @param spec 已消毒的结构化入参 @param fallbackTitle 源里没标题时用的名字
 * @param slants 成品图里每条线的线型 @returns 可直接落盘的 XML
 */
export function activitySpecToOom(spec: ActivitySchema, fallbackTitle: string, slants?: EdgeSlants): string {
    const title = (spec.title ?? '').trim() || fallbackTitle.trim() || 'ActivityDiagram';
    const layout = layoutActivity(spec, slants);
    const id = idFactory();
    const rootId = id(), modelId = id(), javaId = id(), wsdlId = id(), diagramId = id();
    const created = now();

    /* 1. 先发模型与符号 id：连线要引用两端节点的符号 */
    for (const lane of layout.lanes) {
        lane.unitId = lane.lane ? id() : '';
        lane.symbolId = lane.lane ? id() : '';
    }
    for (const node of layout.nodes) {
        node.modelId = id();
        node.symbolId = id();
    }
    for (const flow of layout.flows) {
        flow.modelId = id();
        flow.symbolId = id();
    }
    const groupId = layout.lanes.some(lane => lane.lane) ? id() : '';
    const targetIds = [id(), id()];

    const out: string[] = [];
    out.push('<?xml version="1.0" encoding="UTF-8"?>');
    out.push(`<?PowerDesigner AppLocale="UTF16" ID="{${guid()}}" Label="" LastModificationDate="${created}" Name="ObjectOrientedModel_1" ` +
        `Objects="${13 + layout.lanes.length + layout.nodes.length + layout.flows.length}" ` +
        `Symbols="${layout.nodes.length + layout.flows.length + layout.lanes.filter(l => l.lane).length + (groupId ? 1 : 0)}" ` +
        'Target="Java" TargetLink="Reference" Type="{18112060-1A4B-11D1-83D9-444553540000}" signature="CLD_OBJECT_MODEL" version="16.5.0.3982"?>');
    out.push('<!-- do not edit this file -->');
    out.push('');
    out.push('<Model xmlns:a="attribute" xmlns:c="collection" xmlns:o="object">');
    out.push('');

    /* 2. 模型头与两条快捷方式 */
    out.push(`<o:RootObject Id="${rootId}">`);
    out.push('<c:Children>');
    out.push(`<o:Model Id="${modelId}">`);
    out.push(`<a:ObjectID>${guid()}</a:ObjectID>`);
    out.push(`<a:Name>${esc(title)}</a:Name>`);
    out.push('<a:Code>ObjectOrientedModel_1</a:Code>');
    out.push(`<a:CreationDate>${created}</a:CreationDate>`);
    out.push(`<a:Creator>${APP_NAME}</a:Creator>`);
    out.push(`<a:ModificationDate>${created}</a:ModificationDate>`);
    out.push(`<a:Modifier>${APP_NAME}</a:Modifier>`);
    out.push('<c:ObjectLanguage>');
    out.push(shortcutXml(javaId, 'Java', 'Java', '0DEDDB90-46E2-45A0-886E-411709DA0DC9', '1811206C-1A4B-11D1-83D9-444553540000', created));
    out.push('</c:ObjectLanguage>');
    out.push('<c:ExtendedModelDefinitions>');
    out.push(shortcutXml(wsdlId, 'WSDL for Java', 'WSDLJava', 'C8F5F7B2-CF9D-4E98-8301-959BB6E86C8A', '186C8AC3-D3DC-11D3-881C-00508B03C75C', created));
    out.push('</c:ExtendedModelDefinitions>');
    out.push(`<c:DefaultDiagram><o:ActivityDiagram Ref="${diagramId}"/></c:DefaultDiagram>`);

    /* 3. 模型对象：先连线、再五种节点（活动/判断/分叉合并）、再泳道 */
    out.push('<c:Flows>');
    for (const flow of layout.flows) out.push(flowXml(flow, created));
    out.push('</c:Flows>');
    out.push('<c:Activities>');
    for (const node of layout.nodes.filter(n => n.node.kind === 'action')) {
        out.push(activityXml(node, layout.lanes, created));
    }
    out.push('</c:Activities>');
    out.push('<c:Decisions>');
    for (const node of layout.nodes.filter(n => n.node.kind === 'decision')) {
        out.push(terminalXml('Decision', node, layout.lanes, created));
    }
    out.push('</c:Decisions>');
    out.push('<c:Synchronizations>');
    for (const node of layout.nodes.filter(n => n.node.kind === 'fork')) {
        out.push(synchronizationXml(node, created));
    }
    out.push('</c:Synchronizations>');
    out.push('<c:OrganizationUnits>');
    layout.lanes.filter(l => l.lane).forEach((lane, i) => out.push(organizationUnitXml(lane, i + 1, created)));
    out.push('</c:OrganizationUnits>');

    /* 4. 活动图本体：跨道连线与整组泳道在顶层，道内连线与节点挂进各自泳道 */
    out.push('<c:ActivityDiagrams>');
    out.push(`<o:ActivityDiagram Id="${diagramId}">`);
    out.push(`<a:ObjectID>${guid()}</a:ObjectID>`);
    out.push(`<a:Name>${esc(title)}</a:Name>`);
    out.push('<a:Code>ActivityDiagram_1</a:Code>');
    out.push(`<a:CreationDate>${created}</a:CreationDate>`);
    out.push(`<a:Creator>${APP_NAME}</a:Creator>`);
    out.push(`<a:ModificationDate>${created}</a:ModificationDate>`);
    out.push(`<a:Modifier>${APP_NAME}</a:Modifier>`);
    out.push('<a:PaperSize>(8268, 11693)</a:PaperSize>');
    out.push('<a:PageMargins>((315,354), (433,354))</a:PageMargins>');
    out.push('<a:PageOrientation>1</a:PageOrientation>');
    out.push('<a:PaperSource>1</a:PaperSource>');
    out.push('<c:Symbols>');
    for (const flow of layout.flows.filter(f => !f.nested)) out.push(flowSymbolXml(flow, created));
    for (const node of layout.nodes.filter(n => layout.lanes[n.lane]!.lane === null)) {
        out.push(nodeSymbolXml(node, created));
    }
    if (groupId) out.push(swimlaneGroupXml(groupId, layout, created));
    out.push('</c:Symbols>');
    out.push('</o:ActivityDiagram>');
    out.push('</c:ActivityDiagrams>');

    /* 5. 起点与终点模型 */
    out.push('<c:Starts>');
    for (const node of layout.nodes.filter(n => n.node.kind === 'initial')) {
        out.push(terminalXml('Start', node, layout.lanes, created));
    }
    out.push('</c:Starts>');
    out.push('<c:Ends>');
    for (const node of layout.nodes.filter(n => n.node.kind === 'final')) {
        out.push(terminalXml('End', node, layout.lanes, created));
    }
    out.push('</c:Ends>');

    /* 6. 目标模型：两条快捷方式的落点 */
    out.push('<c:TargetModels>');
    out.push(targetXml(targetIds[0]!, 'Java', 'Java', 'file:///%_OBJLANG%/java5-j2ee14.xol',
        '0DEDDB90-46E2-45A0-886E-411709DA0DC9', '1811206C-1A4B-11D1-83D9-444553540000', '1302065259', javaId, created));
    out.push(targetXml(targetIds[1]!, 'WSDL for Java', 'WSDLJava', 'file:///%_XEM%/WSDLJ2EE.xem',
        'C8F5F7B2-CF9D-4E98-8301-959BB6E86C8A', '186C8AC3-D3DC-11D3-881C-00508B03C75C', '1096028631', wsdlId, created));
    out.push('</c:TargetModels>');

    out.push('</o:Model>');
    out.push('</c:Children>');
    out.push('</o:RootObject>');
    out.push('');
    out.push('</Model>');
    return out.join('\n');
}

/* ---------------- XML 片段 ---------------- */

/** @returns 一条连线的模型对象：Object1 是目的、Object2 是来源，分支文字进 FlowType */
function flowXml(flow: PlacedFlow, created: number): string {
    const type = flow.edge.label ? `<a:FlowType>${esc(flow.edge.label)}</a:FlowType>` : '';
    return `<o:ActivityFlow Id="${flow.modelId}"><a:ObjectID>${guid()}</a:ObjectID>` +
        `<a:CreationDate>${created}</a:CreationDate><a:Creator>${APP_NAME}</a:Creator>` +
        `<a:ModificationDate>${created}</a:ModificationDate><a:Modifier>${APP_NAME}</a:Modifier>${type}` +
        `<c:Object1><o:${modelTag(flow.to.node.kind)} Ref="${flow.to.modelId}"/></c:Object1>` +
        `<c:Object2><o:${modelTag(flow.from.node.kind)} Ref="${flow.from.modelId}"/></c:Object2></o:ActivityFlow>`;
}

/** @returns 活动模型：Name 是圆角框里那句正文，所属泳道写成 OrganizationUnit */
function activityXml(node: PlacedNode, lanes: PlacedLane[], created: number): string {
    const unit = lanes[node.lane]!.unitId
        ? `<c:OrganizationUnit><o:OrganizationUnit Ref="${lanes[node.lane]!.unitId}"/></c:OrganizationUnit>` : '';
    return `<o:Activity Id="${node.modelId}"><a:ObjectID>${guid()}</a:ObjectID>` +
        `<a:Name>${esc(node.node.text ?? '')}</a:Name><a:Code>${node.code}</a:Code>` +
        `<a:CreationDate>${created}</a:CreationDate><a:Creator>${APP_NAME}</a:Creator>` +
        `<a:ModificationDate>${created}</a:ModificationDate><a:Modifier>${APP_NAME}</a:Modifier>` +
        `<a:ActionType>UNDEF</a:ActionType>${unit}</o:Activity>`;
}

/** @returns 起点/判断/终点模型（三者的泳道字段名各不相同） */
function terminalXml(kind: 'Start' | 'Decision' | 'End', node: PlacedNode, lanes: PlacedLane[], created: number): string {
    const lane = lanes[node.lane]!;
    const unit = lane.unitId
        ? `<c:Base${kind}.OrganizationUnit><o:OrganizationUnit Ref="${lane.unitId}"/></c:Base${kind}.OrganizationUnit>` : '';
    const termination = kind === 'End' ? '<a:ActivityTermination>1</a:ActivityTermination>' : '';
    return `<o:${kind} Id="${node.modelId}"><a:ObjectID>${guid()}</a:ObjectID>` +
        `<a:Name>${node.code}</a:Name><a:Code>${node.code}</a:Code>` +
        `<a:CreationDate>${created}</a:CreationDate><a:Creator>${APP_NAME}</a:Creator>` +
        `<a:ModificationDate>${created}</a:ModificationDate><a:Modifier>${APP_NAME}</a:Modifier>` +
        `${termination}${unit}</o:${kind}>`;
}

/** @returns 分叉合并模型：PowerDesigner 的 Synchronization（条子没有泳道字段，样板里也不带） */
function synchronizationXml(node: PlacedNode, created: number): string {
    return `<o:Synchronization Id="${node.modelId}"><a:ObjectID>${guid()}</a:ObjectID>` +
        `<a:Name>${node.code}</a:Name><a:Code>${node.code}</a:Code>` +
        `<a:CreationDate>${created}</a:CreationDate><a:Creator>${APP_NAME}</a:Creator>` +
        `<a:ModificationDate>${created}</a:ModificationDate><a:Modifier>${APP_NAME}</a:Modifier></o:Synchronization>`;
}

/** @returns 泳道模型 */
function organizationUnitXml(lane: PlacedLane, nth: number, created: number): string {
    return `<o:OrganizationUnit Id="${lane.unitId}"><a:ObjectID>${guid()}</a:ObjectID>` +
        `<a:Name>${esc(lane.lane!.name)}</a:Name><a:Code>Lane_${nth}</a:Code>` +
        `<a:CreationDate>${created}</a:CreationDate><a:Creator>${APP_NAME}</a:Creator>` +
        `<a:ModificationDate>${created}</a:ModificationDate><a:Modifier>${APP_NAME}</a:Modifier></o:OrganizationUnit>`;
}

/** @returns 一条连线的符号：折线 + 两端指到节点符号 */
function flowSymbolXml(flow: PlacedFlow, created: number): string {
    const xs = flow.points.map(p => p[0]), ys = flow.points.map(p => p[1]);
    const rect = `((${Math.min(...xs) - FLOW_PAD_X},${Math.min(...ys) - FLOW_PAD_Y}), (${Math.max(...xs) + FLOW_PAD_X},${Math.max(...ys) + FLOW_PAD_Y}))`;
    const points = flow.points.map(p => `(${p[0]},${p[1]})`).join(',');
    const offset = flow.labelOffset
        ? `<a:SourceTextOffset>(${flow.labelOffset[0]}, ${flow.labelOffset[1]})</a:SourceTextOffset>` : '';
    /* PowerDesigner 不认我们的折点：写了 CornerStyle 它自己排直角，不写就拉成一条斜线 */
    const corner = flow.slant ? '' : '<a:CornerStyle>1</a:CornerStyle>';
    return `<o:FlowSymbol Id="${flow.symbolId}"><a:CreationDate>${created}</a:CreationDate>` +
        `<a:ModificationDate>${created}</a:ModificationDate>${offset}<a:Rect>${rect}</a:Rect>` +
        `<a:ListOfPoints>${points}</a:ListOfPoints>${corner}<a:ArrowStyle>1</a:ArrowStyle>` +
        '<a:LineColor>16744448</a:LineColor><a:ShadowColor>12632256</a:ShadowColor>' +
        '<a:FontList>SOURCE 0 新宋体,8,N\nDESTINATION 0 新宋体,8,N</a:FontList>' +
        `<c:SourceSymbol><o:${symbolTag(flow.from.node.kind)} Ref="${flow.from.symbolId}"/></c:SourceSymbol>` +
        `<c:DestinationSymbol><o:${symbolTag(flow.to.node.kind)} Ref="${flow.to.symbolId}"/></c:DestinationSymbol>` +
        `<c:Object><o:ActivityFlow Ref="${flow.modelId}"/></c:Object></o:FlowSymbol>`;
}

/**
 * @returns 整组泳道的外框：几支泳道按左右顺序挂进去。
 *          只挂泳道——往这一层塞别的符号（比如分叉合并条），PowerDesigner 会整颗丢掉不画
 */
function swimlaneGroupXml(id: string, layout: Layout, created: number): string {
    const lanes = layout.lanes.filter(lane => lane.lane).map(lane => swimlaneXml(lane, layout, created)).join('');
    return `<o:SwimlaneGroupSymbol Id="${id}"><a:CreationDate>${created}</a:CreationDate>` +
        `<a:ModificationDate>${created}</a:ModificationDate>` +
        `<a:Rect>((${layout.lanes[0]!.left},${layout.bottom}), (${layout.lanes[layout.lanes.length - 1]!.right},${layout.top}))</a:Rect>` +
        '<a:LineColor>0</a:LineColor>' +
        `<c:SubSymbols>${lanes}</c:SubSymbols></o:SwimlaneGroupSymbol>`;
}

/** @returns 一条泳道：道内连线在前、节点在后（线压在底色上、节点压在线上），分叉合并条也铺在道里 */
function swimlaneXml(lane: PlacedLane, layout: Layout, created: number): string {
    const flows = layout.flows.filter(flow => flow.nested === lane).map(flow => flowSymbolXml(flow, created)).join('');
    const nodes = lane.nodes.map(node => nodeSymbolXml(node, created)).join('');
    return `<o:SwimlaneSymbol Id="${lane.symbolId}"><a:CreationDate>${created}</a:CreationDate>` +
        `<a:ModificationDate>${created}</a:ModificationDate><a:IconMode>-1</a:IconMode>` +
        `<a:Rect>((${lane.left},${layout.bottom}), (${lane.right},${layout.top}))</a:Rect>` +
        '<a:AutoAdjustToText>0</a:AutoAdjustToText><a:LineColor>12615680</a:LineColor><a:FillColor>16773874</a:FillColor>' +
        '<a:ShadowColor>12632256</a:ShadowColor><a:FontList>STRN 0 新宋体,8,N\nDISPNAME 0 新宋体,8,N</a:FontList>' +
        '<a:BrushStyle>6</a:BrushStyle><a:GradientFillMode>512</a:GradientFillMode><a:GradientEndColor>16308424</a:GradientEndColor>' +
        '<a:KeepAspect>1</a:KeepAspect><a:KeepCenter>1</a:KeepCenter>' +
        `<c:SubSymbols>${flows}${nodes}</c:SubSymbols>` +
        `<c:Object><o:OrganizationUnit Ref="${lane.unitId}"/></c:Object></o:SwimlaneSymbol>`;
}

/** @returns 一个节点符号；五态各用 PowerDesigner 原生形状与配色 */
function nodeSymbolXml(node: PlacedNode, created: number): string {
    const left = node.centerX - node.width / 2, right = node.centerX + node.width / 2;
    const bottom = node.centerY - node.height / 2, top = node.centerY + node.height / 2;
    const rect = `<a:Rect>((${left},${bottom}), (${right},${top}))</a:Rect>`;
    const head = `<a:CreationDate>${created}</a:CreationDate><a:ModificationDate>${created}</a:ModificationDate><a:IconMode>-1</a:IconMode>`;
    const object = `<c:Object><o:${modelTag(node.node.kind)} Ref="${node.modelId}"/></c:Object>`;
    switch (node.node.kind) {
        case 'initial':
        case 'final': {
            const tag = node.node.kind === 'initial' ? 'StartSymbol' : 'EndSymbol';
            return `<o:${tag} Id="${node.symbolId}">${head}${rect}` +
                '<a:LineColor>12615680</a:LineColor><a:FillColor>12615680</a:FillColor>' +
                '<a:ShadowColor>12632256</a:ShadowColor><a:FontList>STRN 0 新宋体,8,N\nDISPNAME 0 新宋体,8,N</a:FontList>' +
                '<a:BrushStyle>6</a:BrushStyle><a:GradientFillMode>65</a:GradientFillMode><a:GradientEndColor>12632256</a:GradientEndColor>' +
                '<a:KeepAspect>1</a:KeepAspect><a:KeepCenter>1</a:KeepCenter><a:KeepSize>1</a:KeepSize>' +
                `${object}</o:${tag}>`;
        }
        case 'decision':
            return `<o:BaseDecisionSymbol Id="${node.symbolId}">${head}${rect}<a:AutoAdjustToText>0</a:AutoAdjustToText>` +
                '<a:LineColor>32896</a:LineColor><a:FillColor>12648447</a:FillColor><a:ShadowColor>12632256</a:ShadowColor>' +
                '<a:FontList>STRN 0 新宋体,8,N\nDEXP 0 新宋体,8,N\nDEXN 0 新宋体,8,N</a:FontList>' +
                '<a:BrushStyle>6</a:BrushStyle><a:GradientFillMode>512</a:GradientFillMode><a:GradientEndColor>16777215</a:GradientEndColor>' +
                `<a:KeepCenter>1</a:KeepCenter><a:ManuallyResized>1</a:ManuallyResized>${object}</o:BaseDecisionSymbol>`;
        /* 分叉合并条：样板里没有 IconMode 与 FontList，线色填色同为 #0080C0（PD 存的是 BGR，12615680） */
        case 'fork':
            return `<o:BaseSynchronizationSymbol Id="${node.symbolId}">` +
                `<a:CreationDate>${created}</a:CreationDate><a:ModificationDate>${created}</a:ModificationDate>${rect}` +
                '<a:LineColor>12615680</a:LineColor><a:FillColor>12615680</a:FillColor>' +
                '<a:ShadowColor>12632256</a:ShadowColor><a:BrushStyle>6</a:BrushStyle>' +
                '<a:GradientFillMode>512</a:GradientFillMode><a:GradientEndColor>12615680</a:GradientEndColor>' +
                `${object}</o:BaseSynchronizationSymbol>`;
        case 'action':
            return `<o:ActivitySymbol Id="${node.symbolId}">${head}${rect}` +
                '<a:LineColor>12615680</a:LineColor><a:FillColor>16777152</a:FillColor><a:ShadowColor>12632256</a:ShadowColor>' +
                '<a:FontList>STRN 0 新宋体,8,N\nDISPNAME 0 新宋体,8,N\nLABL 0 新宋体,8,N</a:FontList>' +
                '<a:BrushStyle>6</a:BrushStyle><a:GradientFillMode>65</a:GradientFillMode><a:GradientEndColor>16777215</a:GradientEndColor>' +
                `${object}</o:ActivitySymbol>`;
    }
}

/* ---------------- 小映射 ---------------- */

/** @param kind 节点五态 @returns 模型对象标签名（分叉合并是 Synchronization，不是 Activity） */
function modelTag(kind: ActivityKind): 'Start' | 'Activity' | 'Decision' | 'Synchronization' | 'End' {
    return kind === 'initial' ? 'Start' : kind === 'final' ? 'End' : kind === 'decision' ? 'Decision'
        : kind === 'fork' ? 'Synchronization' : 'Activity';
}

/** @param kind 节点五态 @returns 符号标签名 */
function symbolTag(kind: ActivityKind): string {
    return kind === 'initial' ? 'StartSymbol' : kind === 'final' ? 'EndSymbol'
        : kind === 'decision' ? 'BaseDecisionSymbol' : kind === 'fork' ? 'BaseSynchronizationSymbol' : 'ActivitySymbol';
}

/* ---------------- 入口 ---------------- */

/**
 * 结构化入参的成品图把节点重编成 n1…，斜线表照同一套号换回源 id
 * @param slants 成品图里每条线的线型 @param spec 消毒后的入参
 * @returns 按源 id 记账的斜线表
 */
export function slantsOfSpec(slants: EdgeSlants, spec: ActivitySchema): EdgeSlants {
    const sourceId = new Map((spec.nodes ?? []).map((node, i) => [`n${i + 1}`, node.id]));
    const map: EdgeSlants = new Map();
    for (const [key, list] of slants) {
        const [from, to] = key.split('>');
        const renamed = `${sourceId.get(from!) ?? from}>${sourceId.get(to!) ?? to}`;
        map.set(renamed, [...(map.get(renamed) ?? []), ...list]);
    }
    return map;
}
