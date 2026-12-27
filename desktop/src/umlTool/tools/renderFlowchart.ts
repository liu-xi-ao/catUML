import { descriptionOf, type PromptDefaults } from './promptStore.ts';
import { EVIDENCE_PROPERTY, renderAndSaveDiagram, type WorkerTool } from './toolShared.ts';
import { APP_NAME } from '../../brand.ts';

/** 流程图的默认三段提示词 */
export const flowPrompt: PromptDefaults = {
    kind: 'flow', name: '流程图',
    usage:
        'Render a flowchart from structured input, outputting .xiao diagram files into UML/ under the current working directory; ' +
        'returns the absolute path, and the image will open in the user\'s ' + APP_NAME + ' desktop application. ' +
        'The title is drawn in large bold text centered at the top of the entire image, and is also the filename of the .xiao. ' +
        'You describe WHAT happens and in which order in JSON format; you never give coordinates — the layout is completed automatically in the application. ' +
        'When the diagram is derived from analyzed source code files, an evidence field should be included on each node and each edge, indicating its source as \'path/to/file.ext:startLine-endLine\' (relative to the workspace, line numbers starting from 1, both ends inclusive); ' +
        'the desktop application makes these elements clickable to jump to the corresponding code in VS Code. ' +
        "When the user needs a picture file (PNG / SVG / WebP / OOM), call deliver with this .xiao's absolute path and the formats wanted. " +
        'To revise, call this tool again with the whole model re-sent; do NOT use editUml on this diagram. ' +
        'Each rendering of the same title writes a new timestamped .xiao, and the latest one takes effect—but still maintain a stable title for each evolving diagram.\n',
    guide:
        "Node kinds: 'start' — the one and only start (a solid dot, no text, no incoming edges); 'process' — a step (rectangle); " +
        "'decision' — a branch point (diamond, the question is its text); 'io' — input/output (parallelogram). " +
        'Do not declare an end node: the tool adds a single final (a bullseye dot) and connects every node with no outgoing edge to it. ' +
        'Every non-start node carries text. The main line runs top to bottom in the order the edges connect; ' +
        "branch labels go on the edges, e.g. '是' / '否'.\n",
    constraints:
        'You must follow the following constraints: ' +
        '1. Exactly one start node; at most 200 nodes; at most 400 edges. ' +
        '2. Node ids are non-empty and at most 40 chars, and must be unique; every edge refers to declared node ids. ' +
        '3. Every node except start carries text of 1-120 chars; an edge label is optional and 1-40 chars. ' +
        '4. No self-loops and no duplicate edges. ' +
        '5. Texts, labels and names may contain any characters (line breaks are folded into spaces); control characters are rejected.',
};

export const renderFlowchart: WorkerTool = {
    name: 'renderFlowchart',
    get description(): string { return descriptionOf('flow'); },
    input_schema: {
        type: 'object',
        properties: {
            title: {
                type: 'string',
                description: 'Optional diagram title: drawn bold at the top center of the image, and used as the file name of the .xiao.',
            },
            nodes: {
                type: 'array',
                description: 'The boxes, top to bottom along the main line. Declare exactly one start; do not declare an end node — the tool adds one final and connects every node with no outgoing edge to it.',
                items: {
                    type: 'object',
                    properties: {
                        id: { type: 'string', description: "Short handle used by edges' from/to." },
                        kind: {
                            type: 'string',
                            description: "'start' (the unique start, solid dot, no text) | 'process' (a step) | 'decision' (a branch point) | 'io' (input/output).",
                            enum: ['start', 'process', 'decision', 'io'],
                        },
                        text: {
                            type: 'string',
                            description: "Wording inside the box; for a decision it is the question itself, e.g. '库存够？'. Required for every node except 'start'.",
                        },
                        evidence: EVIDENCE_PROPERTY,
                    },
                    required: ['id', 'kind'],
                },
            },
            edges: {
                type: 'array',
                description: 'The flow between the boxes, in the order things happen. Do not draw edges to an end node; the tool adds one.',
                items: {
                    type: 'object',
                    properties: {
                        from: { type: 'string', description: 'Source node id.' },
                        to: { type: 'string', description: 'Target node id.' },
                        label: { type: 'string', description: "Optional wording on the line — a decision branch says which way it goes, e.g. '是' or '否'." },
                        evidence: EVIDENCE_PROPERTY,
                    },
                    required: ['from', 'to'],
                },
            },
        },
        required: ['nodes', 'edges'],
    },
    run: args => renderAndSaveDiagram({ ...args, kind: 'flow' }),
};

export default renderFlowchart;
