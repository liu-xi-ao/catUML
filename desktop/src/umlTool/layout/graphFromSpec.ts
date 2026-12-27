/*
 * 结构化入参 → 成品图
 *
 * 节点 id 照旧重编（n1…）：桌面端点图跳代码认的就是这套号，改号会把证据对歪；
 * 泳道 id 是源里给的，原样带进成品图——同名泳道靠它分开。节点次序照旧按泳道分组。
 */

import type { ActGraph, ActLane } from './activityLayout/utils.ts';
import type { ActNode } from '../diagramStyles/act.ts';
import type { ActivitySchema } from '../validation/activityValidation.ts';
import type { FlowSchema } from '../validation/flowValidation.ts';

/**
 * 这颗节点进哪条泳道：起止点常常不报泳道（它们不属于哪一条道），报了几条道就按语义就近落——
 * 起点跟着它的后继、终点跟着它的前驱（**终点那颗牛眼跟着它连进来的那颗活动走**，
 * 用户当面定的：它俩得在同一条道里），一路找到第一颗报了门牌的邻居；实在没有才落第一条道
 *
 * 不兜这一下，不报泳道的起止点不会被写进任何 subgraph，边却指着它，
 * 桌面端整个解析不出来（"names a node that is not there"），整张图白画
 * @param spec 消毒后的入参
 * @param node 待定泳道的节点
 * @returns 泳道 id；整张图没有泳道时给 null
 */
export function laneOfNode(spec: ActivitySchema, node: NonNullable<ActivitySchema['nodes']>[number]): string | null {
    if (node.lane) return node.lane;
    const lanes = spec.lanes ?? [];
    if (lanes.length === 0) return null;
    const edges = spec.edges ?? [], nodes = spec.nodes ?? [];
    const linked = node.kind === 'initial'
        ? edges.filter(edge => edge.from === node.id).map(edge => edge.to)
        : edges.filter(edge => edge.to === node.id).map(edge => edge.from);
    for (const id of linked) {
        const neighbor = nodes.find(other => other.id === id);
        if (neighbor?.lane) return neighbor.lane;
    }
    return lanes[0]!.id;
}

/**
 * 活动图入参 → 成品图：泳道沿用源里的 id，节点按泳道分组后编号 n1…
 * @param spec 消毒后的入参
 * @returns 自家引擎认的图；空泳道留在 lanes 里照画，占用它的占位节点不出场
 */
export function activityGraphOf(spec: ActivitySchema): ActGraph {
    const specNodes = spec.nodes ?? [], specLanes = spec.lanes ?? [], specEdges = spec.edges ?? [];
    const idOf = new Map(specNodes.map((node, i) => [node.id, `n${i + 1}`]));
    const lanes: ActLane[] = specLanes.map(lane => ({ id: lane.id, name: lane.name }));
    const nodes: ActNode[] = [];

    /** 一颗节点进图：只有活动带字，其余四态的形状里那个空格渲染不读，留空即可 */
    const add = (node: NonNullable<ActivitySchema['nodes']>[number]): void => {
        nodes.push({
            id: idOf.get(node.id)!, kind: node.kind, text: node.kind === 'action' ? node.text ?? '' : '',
            lane: laneOfNode(spec, node) ?? '', order: nodes.length,
        });
    };

    /* 逐条道收自己的节点：节点次序因此按泳道分组，与早期版本那张一致 */
    for (const lane of specLanes)
        for (const node of specNodes)
            if (laneOfNode(spec, node) === lane.id) add(node);
    /* 没声明泳道：整张图一条隐形成，节点照声明序 */
    if (specLanes.length === 0) for (const node of specNodes) add(node);

    const links = specEdges.map(edge => ({ from: idOf.get(edge.from)!, to: idOf.get(edge.to)!, label: edge.label ?? '' }));
    return { lanes, nodes, links };
}

/** 流程图那条隐形成：排布与走线都要一条 lane 才认得出列，画的时候不画泳道框 */
const GHOST_LANE: ActLane = { id: '', name: '' };

/**
 * 流程图入参 → 成品图：框按声明序编号 n1…，全部收在同一条隐形道上；
 * 开始点按活动图的 initial 画，补出来的终点按 final 画
 * @param spec 消毒后的入参
 * @returns 自家引擎认的图（与早期版本那张逐项相等）
 */
export function flowchartGraphOf(spec: FlowSchema): ActGraph {
    const specNodes = spec.nodes ?? [], specEdges = spec.edges ?? [];
    const idOf = new Map(specNodes.map((node, i) => [node.id, `n${i + 1}`]));
    const nodes: ActNode[] = specNodes.map((node, i) => ({
        id: `n${i + 1}`, kind: flowNodeKindOf(node.kind), text: node.text ?? '', lane: GHOST_LANE.id, order: i,
    }));
    const links = specEdges.map(edge => ({ from: idOf.get(edge.from)!, to: idOf.get(edge.to)!, label: edge.label ?? '' }));
    return { lanes: [GHOST_LANE], nodes, links };
}

/** @param kind 流程图节点种类 @returns 布局层认的节点种类 */
function flowNodeKindOf(kind: string): ActNode['kind'] {
    if (kind === 'start') return 'initial';
    if (kind === 'process' || kind === 'decision' || kind === 'io' || kind === 'final') return kind;
    return 'process';
}
