import { ruleSet } from './ruleSettings.ts';
import type { ValidationIssue, ValidationOutcome } from './validation.ts';
import { foldedText, textProblem, captionProblem, edgeKey } from './utils.ts';
import * as v from 'valibot'

/** 四态：开始点 / 处理框（矩形）/ 判断框（菱形）/ 输入输出框（平行四边形）；终点由解析统一补 */
export type FlowchartKind = 'start' | 'process' | 'decision' | 'io';

/** 四态的白名单，同时是报错里那份「允许值」的次序 */
const KINDS: FlowchartKind[] = ['start', 'process', 'decision', 'io'];

/** 上限：超了就是把整张图当一段文字塞进来 */
const MAX_NODES = 200, MAX_EDGES = 400;

const InputSchema = v.strictObject({
    kind: v.picklist(['flow']),
    title: v.exactOptional(v.string()),
    nodes: v.exactOptional(v.array(v.strictObject({
        id: v.string(),
        kind: v.string(),
        text: v.exactOptional(v.string()),
    }))),
    edges: v.exactOptional(v.array(v.strictObject({
        from: v.string(),
        to: v.string(),
        label: v.exactOptional(v.string()),
    }))),
});

export type FlowSchema = v.InferOutput<typeof InputSchema>

/**
 * 校验并消毒结构化入参：先确认 JSON 是个对象，再按编号逐条过闸，坏项跳过，剩下的照常出图
 * @param raw 工具参数原样（运行时才知道长什么样）
 * @returns 清洗后的 spec 与两份问题表
 */
export function flowValidation(raw: unknown): ValidationOutcome<FlowSchema> {
    const rules = ruleSet('flow');

    /* 00 入参是 JSON 对象：数组、null 与标量都不是一张图 */
    const result = v.safeParse(InputSchema, raw)
    if (!result.success) {
        return {
            spec: null,
            error: [{ info: JSON.stringify(v.flatten(result.issues)), id: null }],
            warnings: [],
        };
    }
    const input = structuredClone(result.output);

    const error: ValidationIssue[] = [];
    const warnings: ValidationIssue[] = [];
    const rawNodes = input.nodes ?? [];

    /* 01 节点数上限 */
    if (rules('max-nodes') && rawNodes.length > MAX_NODES)
        error.push({ info: `too many nodes (max ${MAX_NODES}).`, id: null });

    /** 入参里认得的形状；terminator 是旧源兼容，随后按拓扑折成 start/final */
    type GivenKind = FlowchartKind | 'terminator';
    const given: { id: string; kind: GivenKind; text: string }[] = [];
    for (const item of rawNodes) {
        /* 02 节点 id 非空、不重复 */
        const id = item.id.trim();
        if (!id) { error.push({ info: 'a node id is empty.', id: null }); continue; }
        if (given.some(node => node.id === id)) {
            error.push({ info: `duplicate node id "${id}".`, id });
        }

        /* 03 kind 只能是 start / process / decision / io（terminator 是旧源） */
        const kindRaw = String(item.kind ?? '');
        const kind = kindRaw === 'terminator' ? 'terminator' : KINDS.find(known => known === kindRaw);
        if (!kind) {
            error.push({ info: `node "${id}" has an unknown kind "${kindRaw}"; expected ${KINDS.join(' / ')}.`, id });
            continue;
        }
        if (kind === 'start') { given.push({ id, kind, text: '' }); continue; }

        /* 04 空文字照画，便于手改区定位 */
        const text = foldedText(item.text);
        const problem = textProblem(text, `text of node "${id}"`);
        if (problem) error.push({ info: problem, id });
        given.push({ id, kind, text });
    }

    /* 05 连线：可为空；坏边跳过，两端都得在场，不许自环、不许重复 */
    const rawEdges = input.edges ?? [];
    if (rules('max-edges') && rawEdges.length > MAX_EDGES)
        error.push({ info: `too many edges (max ${MAX_EDGES}).`, id: null });

    const byId = new Map(given.map(node => [node.id, node]));
    const edges: NonNullable<FlowSchema['edges']> = [];
    for (const item of rawEdges) {
        const from = String(item.from ?? '').trim(), to = String(item.to ?? '').trim();

        /* 08 两端都得是已声明节点 */
        if (!byId.has(from) || !byId.has(to)) {
            error.push({
                info: `edge from "${from}" refers to an unknown node id "${byId.has(from) ? to : from}". Known: ${[...byId.keys()].join(', ')}.`,
                id: byId.has(from) ? from : byId.has(to) ? to : null,
            });
            continue;
        }
        /* 09 不许自环；10 不许重复边 */
        if (rules('self-loop') && from === to) { error.push({ info: `an edge from "${from}" to itself is not supported.`, id: edgeKey(from, to) }); continue; }
        if (rules('duplicate-edge') && edges.some(edge => edge.from === from && edge.to === to)) {
            error.push({ info: `duplicate edge from "${from}" to "${to}".`, id: edgeKey(from, to) });
            continue;
        }

        const label = foldedText(item.label);
        if (!label) { edges.push({ from, to }); continue; }
        const problem = captionProblem(label, `label of edge "${from}" -> "${to}"`);
        if (problem) error.push({ info: problem, id: edgeKey(from, to) });
        edges.push({ from, to, label });
    }

    /* 12 旧源兼容：terminator 无入边的是开始，有入边没出边的是旧终点；又进又出的说不清，
       转成普通处理框照画，错误照报 */
    const incomingIds = new Set(edges.map(edge => edge.to));
    const outgoingIds = new Set(edges.map(edge => edge.from));
    const legacyEnds = new Set<string>();
    const nodes: NonNullable<FlowSchema['nodes']> = [];
    for (const node of given) {
        if (node.kind !== 'terminator') { nodes.push({ id: node.id, kind: node.kind, text: node.text }); continue; }
        if (!incomingIds.has(node.id)) { nodes.push({ id: node.id, kind: 'start', text: '' }); continue; }
        if (!outgoingIds.has(node.id)) { legacyEnds.add(node.id); continue; }
        error.push({ info: `terminator "${node.id}" has both incoming and outgoing edges — use 'start' for the one start; an end node is added automatically.`, id: node.id });
        nodes.push({ id: node.id, kind: 'process', text: node.id });
    }
    const kept = edges.filter(edge => !legacyEnds.has(edge.to));

    /* 13 开始：最多一颗；多出来的照画（多颗起始圆），错误照报——手改区要看得见 */
    const starts = nodes.filter(node => node.kind === 'start');
    if (starts.length > 1) error.push({ info: 'a flowchart declares more than one start node — there can be only one.', id: starts[1]!.id });
    const start = starts[0];
    /* 14 起点不许有入边 */
    if (start && kept.some(edge => edge.to === start.id))
        error.push({ info: `start node "${start.id}" must not have incoming edges.`, id: start.id });

    /* 15 判断框：出边至少两条，零条或一条都不是分叉（数声明出来的边，补终点之前） */
    if (rules('decision-degree')) {
        const outs = new Map<string, number>();
        for (const edge of kept) outs.set(edge.from, (outs.get(edge.from) ?? 0) + 1);
        for (const node of nodes) {
            if (node.kind !== 'decision') continue;
            const count = outs.get(node.id) ?? 0;
            if (count < 2) error.push({ info: `decision "${node.id}" has ${count} outgoing edges — a decision must branch into at least two outgoing edges.`, id: node.id });
        }
    }

    /* 16 唯一终点：所有没有出边的节点统一接过去；整张图绕成圈时不补 */
    const sources = new Set(kept.map(edge => edge.from));
    const sinks = nodes.filter(node => !sources.has(node.id));
    if (sinks.length > 0) {
        let endId = '#end';
        for (let i = 2; nodes.some(node => node.id === endId); i++) endId = `#end${i}`;
        nodes.push({ id: endId, kind: 'final', text: '' });
        for (const sink of sinks) kept.push({ from: sink.id, to: endId });
    }

    const spec = { ...input, nodes, edges: kept };
    return { spec, error, warnings };
}
