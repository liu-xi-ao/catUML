import { ruleSet, type RuleSet } from './ruleSettings.ts';
import type { ValidationIssue, ValidationOutcome } from './validation.ts';
import { foldedText, textWidth, edgeKey } from './utils.ts';
import * as v from 'valibot'

/** 节点种类：起始（实心圆）/ 活动（圆角矩形）/ 判断（空菱形）/ 分叉合并（长条）；终止（牛眼）只由算法补 */
export type ActivityKind = 'initial' | 'action' | 'decision' | 'final' | 'fork';

/** 入参白名单，同时是报错里那份「允许值」的次序 */
const KINDS: ActivityKind[] = ['initial', 'action', 'decision', 'fork', 'final'];

/** 证据：工作区相对路径 + 1 起的起止行（含两端），桌面端据此点图跳代码 */
export type ActivityEvidence = { path: string; startLine: number; endLine: number };

/** 字符数上限：分支文字是一行短标签 */
const LABEL_MAX_CHARS = 40;

/** 一段文字过闸：先折空白（图里文字都是一行），再查空 */
function textProblem(raw: unknown, subject: string): { ok: true; text: string } | { ok: false; problem: string } {
    const text = foldedText(raw);
    if (!text) return { ok: false, problem: `${subject} is empty.` };
    return { ok: true, text };
}

/** @param text 折过空白的名字 @param subject 报错里点名用 @returns 带空格的原因（含英文字母时放行）；干净时为 null */
function spaceProblem(text: string, subject: string): string | null {
    return !/[A-Za-z]/.test(text) && /\s/.test(text) ? `${subject} contains a space — Chinese text joins words directly.` : null;
}

/**
 * 名字与图上文字过闸：活动正文、泳道名、连线标签、标题共用这把尺子
 * 标点一律不许；含英文字母时词间空格照留，纯中文不写空格
 * @param text 折过空白的正文 @param subject 报错里点名用
 * @returns 不合格原因；干净时为 null
 */
function captionProblem(text: string, subject: string): string | null {
    if (/\p{P}/u.test(text)) return `${subject} must not contain punctuation.`;
    return spaceProblem(text, subject);
}

/**
 * id 过闸：只查非空——id 不进图，长度与字符没有观感可言；唯一性由 claimId 把关
 * @param raw 入参里的 id @param what 报错里点名用
 * @returns 合格带折好空白的 id；不合格带英文原因
 */
function idProblem(raw: unknown, what: string): { ok: true; text: string } | { ok: false; problem: string } {
    const text = foldedText(raw);
    if (!text) return { ok: false, problem: `a ${what} id is empty.` };
    return { ok: true, text };
}

/**
 * 证据串过闸：'path/to/file.ext:startLine-endLine'，路径相对工作区，行号 1 起、末端不早于起点
 * 格式不对点图就跳不过去，这一条必须一直生效
 * @param raw 入参里的 evidence @param subject 报错里点名用
 * @returns 合格带解析后的坐标（空值给 null）；不合格带英文原因
 */
function checkEvidenceFormat(raw: unknown, subject: string): { ok: true; evidence: ActivityEvidence | null } | { ok: false; problem: string } {
    /** 证据串：工作区相对路径 + 起止行，形如 src/a.ts:10-20 */
    const EVIDENCE_RE = /^(.+):(\d+)-(\d+)$/;
    const ABSOLUTE_PATH = /^([A-Za-z]:|[\\/])/;
    const PARENT_SEGMENT = /(^|[\\/])\.\.([\\/]|$)/;

    const text = String(raw ?? '').trim();
    if (!text) return { ok: true, evidence: null };

    const match = EVIDENCE_RE.exec(text);
    if (!match) return { ok: false, problem: `${subject} evidence "${text}" is malformed — expected 'path/to/file.ext:startLine-endLine'.` };
    const path = match[1]!.trim(), startLine = Number(match[2]), endLine = Number(match[3]);
    if (!path || ABSOLUTE_PATH.test(path) || PARENT_SEGMENT.test(path))
        return { ok: false, problem: `${subject} evidence path "${path}" must be relative to the workspace.` };
    if (startLine < 1 || endLine < startLine)
        return { ok: false, problem: `${subject} evidence "${text}" needs 1-based lines with endLine >= startLine.` };
    return { ok: true, evidence: { path, startLine, endLine } };
}

/**
 * id 入表：同一种元素里不许重
 * @param taken 已占用的 id @param id 待入表的 id @param what 报错里点名用
 * @returns 重名给英文原因；否则记进表后返回 null
 */
function claimId(taken: Set<string>, id: string, what: 'node' | 'lane'): string | null {
    if (taken.has(id)) return `duplicate ${what} id "${id}" — ${what} ids must be unique.`;
    taken.add(id);
    return null;
}

/**
 * 泳道表：可选；坏泳道跳过，能画的照收。id 唯一，名字可以重（同名泳道靠 id 分开）
 * @param raw 参数原样 @param laneIds 泳道 id 表 @param rules 规则开关 @param error 问题收集器
 * @returns 能画的泳道
 */
function readLanes(raw: { id: string; name: string }[] | undefined, laneIds: Set<string>, rules: RuleSet, error: ValidationIssue[]): ActivityLane[] {
    /* 01 泳道名单 */
    if (raw === undefined) return [];

    const list: ActivityLane[] = [];
    for (const item of raw) {
        /* 02 泳道 id 非空、不含空白与引号/尖括号/&/反斜杠 */
        const id = idProblem(item.id, 'lane');
        if (!id.ok) { error.push({ info: id.problem, id: null }); continue; }
        if (!/^[^\s"<>&\\]+$/u.test(id.text)) {
            error.push({ info: `lane id "${id.text}" must not contain whitespace, quotes, < > & or \\.`, id: null });
            continue;
        }

        /* 03 泳道名非空、不许标点/中文空格 */
        const name = textProblem(item.name, 'a lane name');
        if (!name.ok) { error.push({ info: name.problem, id: null }); continue; }
        if (rules('lane-name-chars')) {
            const chars = captionProblem(name.text, `lane "${name.text}"`);
            if (chars) error.push({ info: chars, id: id.text });
        }

        /* 04 泳道 id 唯一 */
        const clash = claimId(laneIds, id.text, 'lane');
        if (clash) { error.push({ info: clash, id: id.text }); continue; }
        list.push({ id: id.text, name: name.text });
    }
    return list;
}

const InputSchema = v.strictObject({
    kind: v.picklist(['activity']),
    title: v.exactOptional(v.string()),
    lanes: v.exactOptional(v.array(v.strictObject({
        id: v.string(),
        name: v.string(),
    }))),
    nodes: v.exactOptional(v.array(v.strictObject({
        id: v.string(),
        kind: v.picklist(['initial', 'action', 'decision', 'fork', 'final']),
        text: v.exactOptional(v.string()),
        lane: v.exactOptional(v.string()),
        evidence: v.exactOptional(v.string()),
    }))),
    edges: v.exactOptional(v.array(v.strictObject({
        from: v.string(),
        to: v.string(),
        label: v.exactOptional(v.string()),
        evidence: v.exactOptional(v.string()),
    }))),
});

export type ActivitySchema = v.InferOutput<typeof InputSchema>
export type ActivityLane = NonNullable<ActivitySchema['lanes']>[number];
export type ActivityNode = Omit<NonNullable<ActivitySchema['nodes']>[number], 'kind' | 'text' | 'lane' | 'evidence'> & {
    kind: ActivityKind
    text: string | null
    lane: string | null
    evidence: ActivityEvidence | null
};
export type ActivityEdge = Omit<NonNullable<ActivitySchema['edges']>[number], 'label' | 'evidence'> & {
    label: string | null
    evidence: ActivityEvidence | null
};

/**
 * 校验并消毒结构化入参：先确认 JSON 是个对象，再按编号逐条过闸，坏项跳过，剩下的照常出图
 * @param raw 工具参数原样（运行时才知道长什么样）
 * @param rules 规则开关（默认读设置页那份）
 * @returns 清洗后的 spec 与两份问题表
 */
export function activityValidation(raw: unknown): ValidationOutcome<ActivitySchema> {
    const rules = ruleSet('activity');

    /* 00 入参是 JSON 对象：数组、null 与标量都不是一张图 */
    const result = v.safeParse(InputSchema, raw)
    if (!result.success) {
        return {
            spec: null,
            error: [{ info: JSON.stringify(v.flatten(result.issues)), id: null }],
            warnings: [],
        };
    }

    const input = result.output
    const validInput = structuredClone(input)
    const error: ValidationIssue[] = [];
    const warnings: ValidationIssue[] = [];

    /* 01–04 泳道 */
    const laneIds = new Set<string>();
    const lanes = readLanes(input.lanes, laneIds, rules, error);
    validInput.lanes = lanes

    const nodeIds = new Set<string>();
    const nodes: ActivityNode[] = [];
    for (const item of input.nodes ?? []) {
        /* 05 节点 id 非空且唯一 */
        const id = idProblem(item.id, 'node');
        if (!id.ok) { error.push({ info: id.problem, id: null }); continue; }
        const clash = claimId(nodeIds, id.text, 'node');
        if (clash) { error.push({ info: clash, id: id.text }); continue; }

        /* 06 kind 只能是 initial / action / decision / fork */
        const kindRaw = String(item.kind ?? '');
        const kind = KINDS.find(k => k === kindRaw);
        if (!kind) {
            error.push({ info: `node "${id.text}" has an unknown kind "${kindRaw}"; expected ${KINDS.join(' / ')}.`, id: id.text });
            continue;
        }

        /* 07–09 文字只属于活动：action 必填、宽 ≤24（汉字算 2）、不许标点/中文空格；其余不带字 */
        let text: string | null = null;
        const given = foldedText(item.text);
        if (kind === 'action') {
            if (!given) error.push({ info: `node "${id.text}" needs a non-empty text.`, id: id.text });
            else {
                if (rules('text-chars')) {
                    const chars = captionProblem(given, `text of node "${id.text}"`);
                    if (chars) error.push({ info: chars, id: id.text });
                }
                if (rules('text-width') && textWidth(given) > 24)
                    error.push({ info: `text of node "${id.text}" is too long — keep action names to 12 Chinese characters or 24 letters.`, id: id.text });
            }
            /* 空文字也照画（空框），不拿 id 顶替——手改区要能看见「这条没写文字」 */
            text = given;
        } else if (given && rules('action-only-text')) {
            error.push({ info: `node "${id.text}" must not carry text — only actions carry text.`, id: id.text });
        }

        /* 10 泳道门牌：写的是泳道 id；声明过泳道，活动与判断就必须报；起止可以不报 */
        const laneRaw = foldedText(item.lane);
        let lane: string | null = laneRaw || null;
        if (laneRaw && !laneIds.has(laneRaw)) {
            error.push({
                info: lanes.length === 0
                    ? `node "${id.text}" names lane "${laneRaw}" but the diagram declares no lanes.`
                    : `node "${id.text}" names unknown lane id "${laneRaw}". Known lane ids: ${[...laneIds].join(', ')}.`,
                id: id.text,
            });
            lane = lanes[0]?.id ?? null;
        }
        if (!laneRaw && lanes.length > 0 && (kind === 'action' || kind === 'decision' || kind === 'fork')) {
            error.push({ info: `node "${id.text}" has no lane — when lanes are declared every action, decision and fork must name one.`, id: id.text });
            lane = lanes[0]!.id;
        }

        /* 11 节点 evidence：path/to/file.ext:startLine-endLine，相对路径、行号 1 起；写坏照画只报 */
        const evidence = checkEvidenceFormat(item.evidence, `node "${id.text}"`);
        if (!evidence.ok) error.push({ info: evidence.problem, id: id.text });

        nodes.push({ id: id.text, kind, text, lane, evidence: evidence.ok ? evidence.evidence : null });
    }

    const byId = new Map(nodes.map(node => [node.id, node]));
    const edges: ActivityEdge[] = [];
    for (const item of input.edges ?? []) {
        const from = foldedText(item.from), to = foldedText(item.to);
        const source = byId.get(from);

        /* 18 两端都得是已声明节点 */
        if (!source || !byId.has(to)) {
            error.push({
                info: `edge from "${from}" refers to an unknown node id "${source ? to : from}". Known: ${[...byId.keys()].join(', ')}.`,
                id: source ? from : byId.has(to) ? to : null,
            });
            continue;
        }
        /* 19 不许自环 */
        if (from === to) { error.push({ info: `an edge from "${from}" to itself is not supported.`, id: edgeKey(from, to) }); continue; }
        /* 20 不许重复边 */
        if (edges.some(edge => edge.from === from && edge.to === to)) {
            error.push({ info: `duplicate edge from "${from}" to "${to}".`, id: edgeKey(from, to) });
            continue;
        }
        /* 21 边 evidence */
        const evidence = checkEvidenceFormat(item.evidence, `edge "${from}" -> "${to}"`);
        if (!evidence.ok) error.push({ info: evidence.problem, id: edgeKey(from, to) });

        const labelRaw = foldedText(item.label);
        /* 22 decision 的每条出边都得说清走哪一支 */
        if (rules('decision-label') && source.kind === 'decision' && !labelRaw)
            error.push({ info: `edge from decision "${from}" needs a label — a branch must say where it goes.`, id: edgeKey(from, to) });
        let label: string | null = null;
        if (labelRaw) {
            /* 23–25 分支标签：≤40 字符、decision 出边宽 ≤16（汉字算 2）、不许标点/中文空格 */
            if (rules('label-length') && labelRaw.length > LABEL_MAX_CHARS)
                error.push({ info: `label of edge "${from}" -> "${to}" is over ${LABEL_MAX_CHARS} chars.`, id: edgeKey(from, to) });
            if (rules('label-width') && source.kind === 'decision' && textWidth(labelRaw) > 16)
                error.push({ info: `label "${labelRaw}" of edge "${from}" -> "${to}" is too long — keep branch labels to 8 Chinese characters or 16 letters.`, id: edgeKey(from, to) });
            if (rules('label-chars')) {
                const chars = captionProblem(labelRaw, `label of edge "${from}" -> "${to}"`);
                if (chars) error.push({ info: chars, id: edgeKey(from, to) });
            }
            label = labelRaw;
        }
        edges.push({ from, to, label, evidence: evidence.ok ? evidence.evidence : null });
    }

    /* 26 入口：恰一颗起点；一颗都没有时补一颗，接向所有没有入边的节点（再没有就接第一颗） */
    const initials = nodes.filter(node => node.kind === 'initial');
    if (initials.length !== 1) error.push({ info: 'an activity diagram needs exactly one initial node.', id: initials[1]?.id ?? null });
    if (initials.length === 0) {
        let id = '#start';
        for (let i = 2; byId.has(id); i++) id = `#start${i}`;
        nodes.push({ id, kind: 'initial', text: null, lane: null, evidence: null });
        byId.set(id, nodes[nodes.length - 1]!);
        const target = nodes.find(node => node.kind !== 'initial' && !edges.some(edge => edge.to === node.id));
        if (target) edges.push({ from: id, to: target.id, label: null, evidence: null });
    }

    /* 27 终点：不自动补 final 节点；没有出边的非 final 节点由下面的度数检查直接报错 */
    const sources = new Set(edges.map(edge => edge.from));
    const hasFinal = nodes.some(node => node.kind === 'final');
    if (!hasFinal && nodes.every(node => sources.has(node.id)))
        error.push({ info: 'the flow never ends — every node has an outgoing edge.', id: null });

    /* 28 度数表：先数清每条边落在谁头上，下面各节点按种类取自己那一份 */
    const initial = nodes.find(node => node.kind === 'initial')!;
    const incomingOf = new Map(nodes.map(node => [node.id, [] as string[]]));
    const outgoingOf = new Map(nodes.map(node => [node.id, [] as string[]]));
    for (const edge of edges) {
        outgoingOf.get(edge.from)!.push(edge.to);
        incomingOf.get(edge.to)!.push(edge.from);
    }

    /* 29–34 度数：只允许 final 没有出度、initial 没有入度，其余节点都要有出度和入度 */
    for (const node of nodes) {
        const ins = incomingOf.get(node.id)!.length, outs = outgoingOf.get(node.id)!.length;
        if (node.kind === 'final') {
            if (outs !== 0) error.push({ info: `final node "${node.id}" has ${outs} outgoing edges — a final node must not lead anywhere.`, id: node.id });
            if (rules('final-degree') && ins === 0) error.push({ info: `final node "${node.id}" has no incoming edge — a final node needs a flow leading into it.`, id: node.id });
            continue;
        }
        if (node.kind === 'initial') {
            if (ins !== 0) error.push({ info: `initial node "${node.id}" has ${ins} incoming edges — the initial node must not be entered.`, id: node.id });
            if (rules('initial-degree') && outs === 0) error.push({ info: `initial node "${node.id}" has no outgoing edge — the initial node must lead somewhere.`, id: node.id });
            continue;
        }
        if (node.kind === 'decision' && rules('decision-degree')) {
            if (ins !== 1) error.push({ info: `decision "${node.id}" has ${ins} incoming edges — a decision needs exactly one incoming edge.`, id: node.id });
            if (outs < 2) error.push({ info: `decision "${node.id}" has ${outs} outgoing edges — a decision needs at least two outgoing edges.`, id: node.id });
        }
        if (node.kind === 'fork' && rules('fork-degree')) {
            const split = ins === 1 && outs >= 2;
            const join = ins >= 2 && outs === 1;
            if (!split && !join)
                error.push({ info: `a fork bar is either a split (one in, many out) or a join (many in, one out) — "${node.id}" has ${ins} in and ${outs} out.`, id: node.id });
        }
        if (!rules('action-degree')) continue;
        if (ins === 0) error.push({ info: `node "${node.id}" has no incoming edge — every ${node.kind} must be reached by the flow.`, id: node.id });
        if (outs === 0) error.push({ info: `node "${node.id}" has no outgoing edge — every ${node.kind} must lead somewhere.`, id: node.id });
    }

    /* 35 从起点走不到全域：图照画，问题照报 */
    const reached = new Set([initial.id]);
    const queue = [initial.id];
    while (queue.length > 0) {
        for (const to of outgoingOf.get(queue.shift()!)!) {
            if (reached.has(to)) continue;
            reached.add(to);
            queue.push(to);
        }
    }
    const unreachable = nodes.filter(node => !reached.has(node.id)).map(node => node.id);
    if (unreachable.length > 0)
        error.push({ info: `nodes unreachable from initial "${initial.id}": ${unreachable.join(', ')}.`, id: unreachable[0]! });

    /* 36 同一判断的两条出边不许同名 */
    for (const node of nodes) {
        if (node.kind !== 'decision') continue;
        const labels = edges.filter(edge => edge.from === node.id).map(edge => edge.label ?? '');
        const repeated = labels.find((label, i) => labels.indexOf(label) !== i);
        if (rules('decision-label-unique') && repeated)
            error.push({ info: `decision "${node.id}" has two outgoing edges labeled "${repeated}" — each branch needs its own label.`, id: node.id });
    }

    const evidenceText = (one: ActivityEvidence | null): string | null => one ? `${one.path}:${one.startLine}-${one.endLine}` : null;
    const specNodes: NonNullable<ActivitySchema['nodes']> = [];
    for (const node of nodes) {
        const evidence = evidenceText(node.evidence);
        specNodes.push({
            id: node.id, kind: node.kind,
            ...(node.text === null ? {} : { text: node.text }),
            ...(node.lane === null ? {} : { lane: node.lane }),
            ...(evidence === null ? {} : { evidence }),
        });
    }
    const specEdges: NonNullable<ActivitySchema['edges']> = [];
    for (const edge of edges) {
        const evidence = evidenceText(edge.evidence);
        specEdges.push({
            from: edge.from, to: edge.to,
            ...(edge.label === null ? {} : { label: edge.label }),
            ...(evidence === null ? {} : { evidence }),
        });
    }
    const spec: ActivitySchema = { ...validInput, nodes: specNodes, edges: specEdges };

    return {
        spec,
        error,
        warnings,
    };
}
