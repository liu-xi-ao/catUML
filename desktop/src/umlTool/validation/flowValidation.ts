import { ruleSet, type RuleSet } from './ruleSettings.ts';
import type { ValidationIssue, ValidationOutcome } from './validation.ts';
import { foldedText, textWidth, edgeKey } from './utils.ts';
import * as v from 'valibot'

/** 四态：开始点 / 处理框（矩形）/ 判断框（菱形）/ 输入输出框（平行四边形）；终点由解析统一补 */
export type FlowchartKind = 'start' | 'process' | 'decision' | 'io';

/** 四态的白名单，同时是报错里那份「允许值」的次序 */
const KINDS: FlowchartKind[] = ['start', 'process', 'decision', 'io'];

/** 上限：超了就是把整张图当一段文字塞进来 */
const MAX_NODES = 200, MAX_EDGES = 400;

/** 长度的三档：框里文字要成句，线上与名字只是短标签 */
const TEXT_MAX_CHARS = 120, LABEL_MAX_CHARS = 40, ID_MAX_CHARS = 40;

/**
 * 一段文字过闸：先折空白，再查空（结构必须）、查长、查控制字符（后两条受规则开关控制）
 * @param raw 原文 @param subject 点名用 @param max 长度上限
 * @param checks 长度与控制字符这两条规则此刻开不开
 * @returns 合格带折好的正文；不合格带英文原因
 */
function textProblem(raw: unknown, subject: string, max: number, checks: { length: boolean; chars: boolean }): { ok: true; text: string } | { ok: false; problem: string } {
    const text = foldedText(raw);
    if (!text) return { ok: false, problem: `${subject} is empty.` };
    if (checks.length && textWidth(text) > max) return { ok: false, problem: `${subject} is over ${max} chars.` };
    if (checks.chars && /[\u0000-\u001f]/.test(String(raw ?? ''))) return { ok: false, problem: `${subject} contains a control character` };
    return { ok: true, text };
}

/** id 过闸：查非空（结构必须）与长度（可在设置页关掉）——id 不进图，怪字符进不去 */
function idProblem(raw: unknown, rules: RuleSet): { ok: true; text: string } | { ok: false; problem: string } {
    const text = String(raw ?? '').trim();
    if (!text) return { ok: false, problem: 'a node id is empty.' };
    if (rules('id-length') && text.length > ID_MAX_CHARS) return { ok: false, problem: `node id "${text.slice(0, 20)}…" is over ${ID_MAX_CHARS} chars.` };
    return { ok: true, text };
}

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
 * @param rules 规则开关（默认读设置页那份）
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
        /* 02 节点 id 非空、长度合规、不重复 */
        const id = idProblem(item.id, rules);
        if (!id.ok) { error.push({ info: id.problem, id: null }); continue; }
        if (given.some(node => node.id === id.text)) {
            error.push({ info: `duplicate node id "${id.text}".`, id: id.text });
            continue;
        }

        /* 03 kind 只能是 start / process / decision / io（terminator 是旧源） */
        const kindRaw = String(item.kind ?? '');
        const kind = kindRaw === 'terminator' ? 'terminator' : KINDS.find(known => known === kindRaw);
        if (!kind) {
            error.push({ info: `node "${id.text}" has an unknown kind "${kindRaw}"; expected ${KINDS.join(' / ')}.`, id: id.text });
            continue;
        }
        if (kind === 'start') { given.push({ id: id.text, kind, text: '' }); continue; }

        /* 04 框里文字：≤120 字符、不许控制字符；空文字照画 */
        const text = textProblem(item.text, `text of node "${id.text}"`, TEXT_MAX_CHARS, { length: rules('text-length'), chars: rules('control-chars') });
        if (!text.ok) error.push({ info: text.problem, id: id.text });
        /* 空文字也照画（空框），不拿 id 顶替——手改区要能看见「这条没写文字」 */
        given.push({ id: id.text, kind, text: text.ok ? text.text : foldedText(item.text) });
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

        /* 11 线上小字：≤40 字符、不许控制字符 */
        const label = foldedText(item.label);
        if (!label) { edges.push({ from, to }); continue; }
        const checked = textProblem(item.label, `label of edge "${from}" -> "${to}"`, LABEL_MAX_CHARS, { length: rules('label-length'), chars: rules('control-chars') });
        if (!checked.ok) error.push({ info: checked.problem, id: edgeKey(from, to) });
        edges.push({ from, to, label: checked.ok ? checked.text : label });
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
