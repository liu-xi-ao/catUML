import { ruleSet } from '../validation/ruleSettings.ts';
import { readWorkspaceText } from '../../mcpWorker/store.ts';
import { descriptionOf, type PromptDefaults } from './promptStore.ts';
import { EVIDENCE_PROPERTY, renderAndSaveDiagram, type WorkerTool } from './toolShared.ts';
import { APP_NAME } from '../../brand.ts';

/** 活动图的默认三段提示词 */
export const activityPrompt: PromptDefaults = {
    kind: 'activity', name: '活动图',
    usage:
        'Render UML activity diagrams (business process flows) from structured input, outputting .xiao diagram files into UML/ under the current working directory; ' +
        'returns the absolute path, and the image will open in the user\'s ' + APP_NAME + ' desktop application. ' +
        'The title is drawn in large bold text centered at the top of the entire image, and is also the filename of the .xiao. ' +
        'You list swimlanes, nodes, and edges in JSON format, and the layout is completed automatically in the application. ' +
        'When the diagram is derived from analyzed source code files, an evidence field should be included on each node and each edge, indicating its source as \'path/to/file.ext:startLine-endLine\' (relative to the workspace, line numbers starting from 1, both ends inclusive); ' +
        'the desktop application makes these elements clickable to jump to the corresponding code in VS Code. ' +
        "When the user needs a picture file (PNG / SVG / WebP / OOM), call deliver with this .xiao's absolute path and the formats wanted. " +
        'To modify later, call readUml or editUml. ' +
        'Each rendering of the same title writes a new timestamped .xiao, and the latest one takes effect—but still maintain a stable title for each evolving diagram.\n',
    guide:
        'An activity diagram describes the flow between actions, emphasizing the execution sequence and conditions of behavior, and is mainly used to describe the internal behavioral characteristics of a method, mechanism, or use case. ' +
        "Node types: 'initial'——— the unique start (solid dot); " +
        "'action'——— the smallest unit of behavior (rounded rectangle); " +
        "'decision'——— a branch node, drawn as a diamond, carrying no text: exactly one incoming edge splits into two or more outgoing edges, and each outgoing edge's label says where that branch goes; " +
        "'fork'——— a fork/join bar: one incoming edge with multiple outgoing edges indicates concurrent split execution, multiple incoming edges with one outgoing edge indicates concurrent flows merging into one output flow. " +
        'Swimlanes are an optional partition, drawn as vertical swimlanes arranged from left to right in the order you list them; ' +
        'each swimlane is {id, name}, and nodes refer to it by that id in their lane field; lane names may repeat, ids must be unique. ' +
        'When there are no swimlanes, the entire diagram flows in a single column.\n',
    constraints:
        'You must follow the following constraints: ' +
        '1. Exactly one initial node and at least one end node. ' +
        '2. A decision takes exactly one incoming edge and branches into at least two outgoing edges; to merge flows use a fork bar (multiple in, one out). Every edge originating from a \'decision\' must carry a label (no more than 8 Chinese characters or 16 letters), explaining where the branch goes, and the label must be a verb-object phrase, a modifier-head phrase, or a locative phrase. If a branch covers multiple cases, name the branch itself rather than enumerating these cases one by one. Labels on other edges are optional. ' +
        '3. When swimlanes are declared, every action, decision, and fork must specify its swimlane; an automatically added final sits in the swimlane of the node it ends. ' +
        '4. Swimlane ids are unique and node ids are unique among nodes; every node\'s lane must name a declared lane id; the from/to of each edge must specify declared node ids; self-loops are not allowed, and duplicate edges are not allowed. ' +
        '5. Action names must be no more than 12 characters or 24 letters. Labels and node ids must not duplicate. ' +
        '6. An action is a step in a business process, written as a verb phrase (e.g., "verify order"), rather than an internal system processing step such as "execute SQL statement". ' +
        '7. The names of all elements must not contain punctuation or spaces in Chinese and must not contain punctuation when English letters are included.',
};

/** 证据文件检查最多报几条：一张图的证据可能很多，回执别刷屏 */
const MAX_EVIDENCE_WARNINGS = 5;

/**
 * 证据的起止行是否还落在文件里：文件读不到就不提（证据可能指向另一台机器上的工作区）
 * @param entries 元素名与它的证据
 * @returns 提醒列表，最多 5 条；其余折成一句
 */
async function evidenceWarnings(entries: { subject: string; evidence: string | undefined }[]): Promise<string[]> {
    const lineCounts = new Map<string, number | null>();
    const warnings: string[] = [];
    for (const { subject, evidence } of entries) {
        if (!evidence) continue;
        const found = /^(.+):(\d+)-(\d+)$/.exec(evidence);
        if (!found) continue;
        const path = found[1]!, startLine = Number(found[2]), endLine = Number(found[3]);
        if (!lineCounts.has(path)) {
            const text = await readWorkspaceText(path);
            lineCounts.set(path, text === null ? null : text.split(/\r?\n/).length);
        }
        const lineCount = lineCounts.get(path)!;
        if (lineCount === null || endLine <= lineCount) continue;
        warnings.push(`${subject} evidence ${path}:${startLine}-${endLine} points past the end of the file (${lineCount} lines).`);
    }
    if (warnings.length <= MAX_EVIDENCE_WARNINGS) return warnings;
    return [...warnings.slice(0, MAX_EVIDENCE_WARNINGS), `…and ${warnings.length - MAX_EVIDENCE_WARNINGS} more evidence ranges point past their files.`];
}

export const renderActivityDiagram: WorkerTool = {
    name: 'renderActivityDiagram',
    get description(): string { return descriptionOf('activity'); },
    input_schema: {
        type: 'object',
        properties: {
            title: {
                type: 'string',
                description: 'Optional diagram title: drawn bold at the top center of the image, and used as the file name of the .xiao.',
            },
            lanes: {
                type: 'array',
                description: 'Optional swimlanes (partitions), drawn left to right in this order, e.g. ' +
                    "[{id:'l1', name:'顾客'}, {id:'l2', name:'系统'}]. Every declared lane is drawn even if it holds no node.",
                items: {
                    type: 'object',
                    properties: {
                        id: { type: 'string', description: "Unique lane id, e.g. 'l1'. No whitespace, quotes, < > & or \\\\. Lane names may repeat; ids must not." },
                        name: { type: 'string', description: "Lane name drawn on its header, e.g. '顾客'." },
                    },
                    required: ['id', 'name'],
                },
            },
            nodes: {
                type: 'array',
                description: 'The steps. Exactly one initial; do not declare finals.',
                items: {
                    type: 'object',
                    properties: {
                        id: { type: 'string', description: "Short handle used by edges' from/to." },
                        kind: {
                            type: 'string',
                            description: "node kind",
                            enum: ['initial', 'action', 'decision', 'fork', 'final'],
                        },
                        text: {
                            type: 'string',
                            description: "The step's wording — REQUIRED for 'action', FORBIDDEN for the other kinds " +
                                '(a decision is an empty diamond, a fork bar carries no word).',
                        },
                        lane: {
                            type: 'string',
                            description: 'Lane id this node belongs to (not the lane name). Required for action/decision/fork when lanes are declared; ' +
                                'optional for initial, which otherwise joins the lane of the node it connects to; finals are generated and inherit the lane of the node they end.',
                        },
                        evidence: EVIDENCE_PROPERTY,
                    },
                    required: ['id', 'kind'],
                },
            },
            edges: {
                type: 'array',
                description: 'The flow. Every edge leaving a decision must carry a label.',
                items: {
                    type: 'object',
                    properties: {
                        from: { type: 'string', description: 'Source node id.' },
                        to: { type: 'string', description: 'Target node id.' },
                        label: {
                            type: 'string', description: 'One short verbal phrase on the line with no spaces, e.g. \'通过\' or ' +
                                "'预约成功'. Required when from is a decision."
                        },
                        evidence: EVIDENCE_PROPERTY,
                    },
                    required: ['from', 'to'],
                },
            },
        },
        required: ['nodes', 'edges'],
    },
    run: args => renderAndSaveDiagram({ ...args, kind: 'activity' }, async spec => {
        if (spec.kind !== 'activity' || !ruleSet('activity')('evidence-line-range')) return [];
        return evidenceWarnings([
            ...(spec.nodes ?? []).map(node => ({ subject: `node "${node.id}"`, evidence: node.evidence })),
            ...(spec.edges ?? []).map(edge => ({ subject: `edge "${edge.from}" -> "${edge.to}"`, evidence: edge.evidence })),
        ]);
    }),
};

export default renderActivityDiagram;
