import { descriptionOf, type PromptDefaults } from './promptStore.ts';
import { EVIDENCE_PROPERTY, renderAndSaveDiagram, type WorkerTool } from './toolShared.ts';
import { APP_NAME } from '../../brand.ts';

/** 顺序图的默认三段提示词 */
export const sequencePrompt: PromptDefaults = {
    kind: 'sequence', name: '顺序图',
    usage:
        'Render a UML sequence diagram from structured input, outputting .xiao diagram files into UML/ under the current working directory; ' +
        'returns the absolute path, and the image will open in the user\'s ' + APP_NAME + ' desktop application. ' +
        'The title is drawn in large bold text centered at the top of the entire image, and is also the filename of the .xiao. ' +
        'You list the participants, the messages in the order they happen, and any combined fragments around them in JSON format; the tool draws and lays the diagram out itself, so you never write any diagram source yourself. ' +
        'When the diagram is derived from analyzed source code files, an evidence field should be included on each participant and each message, indicating its source as \'path/to/file.ext:startLine-endLine\' (relative to the workspace, line numbers starting from 1, both ends inclusive); ' +
        'the desktop application makes these elements clickable to jump to the corresponding code in VS Code. ' +
        "When the user needs a picture file (PNG / SVG / WebP / OOM), call deliver with this .xiao's absolute path and the formats wanted. " +
        'To revise, call this tool again with the whole model re-sent; do NOT use editUml on this diagram. ' +
        'Each rendering of the same title writes a new timestamped .xiao, and the latest one takes effect—but still maintain a stable title for each evolving diagram.\n',
    guide:
        'Participants are lifelines drawn across the top, left to right in the order you list them. ' +
        'Participant \'kind\' is \'actor\' (a person), or one of the robustness-analysis kinds \'boundary\' ' +
        '(a screen, a UI, a device the actor talks to), \'control\' (the logic coordinating one use case) and ' +
        '\'entity\' (the durable data it works on). Every non-actor participant must be one of those three; ' +
        'they are drawn either as plain rectangles with the stereotype line or as the standard BCE icons, ' +
        'depending on the app style. ' +
        'Labels must be unique — every message names its sender and receiver by that label. ' +
        'Messages: kind \'sync\' is a call — solid line, filled arrowhead; \'return\' is the reply — dashed line, ' +
        'open arrowhead; \'async\' is fire-and-forget — solid line, open arrowhead. ' +
        'steps is ONE array in chronological order holding both messages and fragments; each entry is either ' +
        '{step:\'message\', from, to, kind, text} or {step:\'fragment\', fragment, sections}. ' +
        'Fragments are optional; each wraps the steps of one interaction. \'alt\' (alternative branches, ' +
        'sections drawn after \'else\'), \'par\' (parallel, sections after \'and\') and \'critical\' (sections after ' +
        '\'option\') take at least 2 sections; \'opt\' (one condition), \'loop\', \'break\' and \'rect\' take exactly 1. ' +
        'A section is {label, steps}: label is the condition written on that branch line — required for ' +
        'alt/par/critical, optional for the rest, and for \'rect\' it is the fill colour instead, given as an ' +
        'rgb(...) triple like \'rgb(255,240,200)\' (omit it for the default fill). A section\'s steps may hold ' +
        'fragments of their own, so fragments nest — a loop inside an alt is normal.\n',
    constraints:
        'You must follow the following constraints: ' +
        '1. At least one participant, and at least one message or fragment. ' +
        '2. A participant label is 1-64 chars and may not hold : , ; < > @ | " \\ ; a message text is 1-120 and ' +
        'may not hold # ; < > | " ; a fragment or section label is 1-80 and may not hold # ; < > | " ; line ' +
        'breaks are folded to spaces. Reword the offending text, do not resend it as is. ' +
        '3. alt, par and critical need at least 2 sections; opt, loop, break and rect take exactly 1; alt/par/critical sections must carry a label, the rest may omit it.',
};

export const renderSequenceDiagram: WorkerTool = {
    name: 'renderSequenceDiagram',
    get description(): string { return descriptionOf('sequence'); },
    input_schema: {
        type: 'object',
        properties: {
            title: {
                type: 'string',
                description: 'Optional diagram title: drawn bold at the top center of the image, and used as the file name of the .xiao.',
            },
            participants: {
                type: 'array',
                description: 'Who takes part, left to right in this order. Keep the labels unique — messages ' +
                    'refer to them by label.',
                items: {
                    type: 'object',
                    properties: {
                        kind: {
                            type: 'string',
                            description: 'participants in the activity',
                            enum: ['actor', 'boundary', 'control', 'entity'],
                        },
                        label: { type: 'string', description: 'The name drawn under the figure or box, e.g. \'用户\' or \'订单服务\'. No : , ; < > @ | " \\.' },
                        id: { type: 'string', description: 'unique id for participant, such as P1' },
                        evidence: EVIDENCE_PROPERTY,
                    },
                    required: ['kind', 'label', 'id'],
                    additionalProperties: false
                },
            },
            steps: {
                type: 'array',
                description: 'The steps in chronological order: messages and fragments mixed in one array.',
                items: { $ref: '#/$defs/Node' },
            },
        },
        required: ['participants', 'steps'],
        $defs: {
            Node: {
                description: 'One step entry: either a message or a combined fragment that nests more steps.',
                anyOf: [
                    { $ref: '#/$defs/Message' },
                    { $ref: '#/$defs/Fragment' },
                    { $ref: '#/$defs/altFragment' },
                    { $ref: '#/$defs/parFragment' }
                ],
            },
            Message: {
                type: 'object',
                properties: {
                    from: { type: 'string', description: `id of sender participant, such as 'P1'` },
                    to: { type: 'string', description: `id of receiver participant, such as 'P2'` },
                    kind: {
                        type: 'string',
                        description: "message kind",
                        enum: ['sync', 'return', 'async'],
                    },
                    text: { type: 'string', description: 'step=message: the wording on the arrow, e.g. \'提交订单\'. No ,，.。' },
                    evidence: { ...EVIDENCE_PROPERTY, description: `step=message: ${EVIDENCE_PROPERTY.description}` },
                },
                required: ['from', 'to', 'kind', 'text'],
                additionalProperties: false
            },
            Fragment: {
                type: 'object',
                properties: {
                    operator: {
                        type: 'string',
                        description: 'operator of fragment',
                        enum: ['opt', 'loop', 'break', 'assert']
                    },
                    label: {
                        type: 'string',
                        description: `The condition on this branch line, e.g. '库存充足','超出预算'.`,
                    },
                    steps: {
                        type: 'array',
                        description: 'The steps in this section in chronological order: messages and fragments mixed in one array.',
                        items: { $ref: '#/$defs/Node' },
                    },
                },
                required: ['operator', 'label', 'steps'],
                additionalProperties: false
            },
            altBranch: {
                type: 'object',
                properties: {
                    condition: {
                        type: 'string',
                        description: 'The condition text for this branch, such as "Sufficient inventory"',
                    },
                    steps: {
                        type: 'array',
                        description: 'The steps within this branch, in chronological order; Messages and Fragments can be interleaved',
                        items: { $ref: '#/$defs/Node' },
                    },
                },
                required: ['condition', 'steps'],
                additionalProperties: false,
            },
            altFragment: {
                type: 'object',
                properties: {
                    operator: { const: 'alt' },
                    branch: {
                        type: 'array',
                        minItems: 2,
                        description: `each conditional branch corresponds to one { condition, steps }, you need to pass in at least 2 altBranches`,
                        items: { $ref: '#/$defs/altBranch' }
                    }
                },
                required: ['operator', 'branch'],
                additionalProperties: false
            },
            parBranch: {
                type: 'object',
                properties: {
                    steps: {
                        type: 'array',
                        description: 'The steps within this branch, in chronological order; Messages and Fragments can be interleaved',
                        items: { $ref: '#/$defs/Node' },
                    },
                },
                required: ['steps'],
                additionalProperties: false,
            },
            parFragment: {
                type: 'object',
                properties: {
                    operator: { const: 'par' },
                    branch: {
                        type: 'array',
                        minItems: 2,
                        description: `each parallel branch is one parBranch ({ steps }), you need to pass in at least 2 parBranches`,
                        items: { $ref: '#/$defs/parBranch' }
                    }
                },
                required: ['operator', 'branch'],
                additionalProperties: false
            }
        },
    },
    run: args => renderAndSaveDiagram({ ...args, kind: 'sequence' }),
};

export default renderSequenceDiagram;
