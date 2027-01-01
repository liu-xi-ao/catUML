import { descriptionOf, TEXT_RULE, type PromptDefaults } from './promptStore.ts';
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
        'Give each participant a unique id and use those ids for message endpoints. ' +
        'Messages: kind \'sync\' is a call — solid line, filled arrowhead; \'return\' is the reply — dashed line, ' +
        'open arrowhead; \'async\' is fire-and-forget — solid line, open arrowhead. ' +
        'List messages {from, to, kind, text} and fragments together in chronological order in steps. ' +
        'Use {operator, label, steps} for opt, loop, break or assert. For alt and par use {operator, branch}. ' +
        'Each alt branch is {condition, steps}; each par branch is {steps}. Fragments can nest.\n',
    constraints:
        'You must follow the following constraints: ' +
        '1. At least one participant, and at least one message or fragment. ' +
        `2. Participant labels and message text must be non-empty. ${TEXT_RULE} This includes fragment labels and branch conditions. ` +
        '3. Both alt and par require at least two branches.',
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
                        label: { type: 'string', description: "The name drawn under the figure or box, e.g. '用户' or '订单服务'." },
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
                    text: { type: 'string', description: "The wording on the message arrow, e.g. '提交订单'." },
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
