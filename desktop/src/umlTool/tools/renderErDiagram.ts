import { descriptionOf, type PromptDefaults } from './promptStore.ts';
import { EVIDENCE_PROPERTY, renderAndSaveDiagram, type WorkerTool } from './toolShared.ts';
import { APP_NAME } from '../../brand.ts';

/** ER 图的默认三段提示词 */
export const erPrompt: PromptDefaults = {
    kind: 'er', name: 'ER 图',
    usage:
        'Render an entity-relationship (ER) diagram from structured input, outputting .xiao diagram files into UML/ under the current working directory; ' +
        'returns the absolute path, and the image will open in the user\'s ' + APP_NAME + ' desktop application. ' +
        'The title is drawn in large bold text centered at the top of the entire image, and is also the filename of the .xiao. ' +
        'You list entities with their attributes, and the relationships between them with cardinalities in JSON format; the tool draws the diagram and lays it out from this JSON, so you never write any diagram source yourself. ' +
        'When the diagram is derived from analyzed source code files, an evidence field should be included on each entity and each relation, indicating its source as \'path/to/file.ext:startLine-endLine\' (relative to the workspace, line numbers starting from 1, both ends inclusive); ' +
        'the desktop application makes these elements clickable to jump to the corresponding code in VS Code. ' +
        "When the user needs a picture file (PNG / SVG / WebP / OOM), call deliver with this .xiao's absolute path and the formats wanted. " +
        'To modify later, call readUml then editUml. ' +
        'Each rendering of the same title writes a new timestamped .xiao, and the latest one takes effect—but still maintain a stable title for each evolving diagram.\n',
    guide:
        'Entities are drawn as rectangles, attributes as ellipses hanging off their entity (or relation) by plain ' +
        'lines, relationships as diamonds between exactly two entities. Cardinality \'1:N\' / \'N:M\' etc. is written ' +
        'as 1 / N / M tags on the two lines flanking the diamond — entities[0]\'s side gets the first tag. ' +
        'Layout is force-directed (same as use-case diagrams): straight lines, no arrowheads — do not try to ' +
        'control positions.\n',
    constraints:
        'You must follow the following constraints: ' +
        '1. At least one entity, each with its own non-empty id (e.g. E1); every relation lists exactly the two ends by entity id, the two ends must differ, and a relation pointing at an unknown entity id is rejected. ' +
        '2. cardinality is one of 1:1 / 1:N / N:1 / N:M. ' +
        '3. Labels are 1-80 chars, unique across entities, relations and attributes, and must not contain ' +
        '( ) [ ] { } | " < > ; # \\ — rename such labels. Attribute names are labels too, so the same namespace and character rules apply.',
};

export const renderErDiagram: WorkerTool = {
    name: 'renderErDiagram',
    get description(): string { return descriptionOf('er'); },
    input_schema: {
        type: 'object',
        properties: {
            title: {
                type: 'string',
                description: 'Optional diagram title: drawn bold at the top center of the image, and used as the file name of the .xiao.',
            },
            entities: {
                type: 'array',
                description: 'The rectangles: what is being modeled (a table, a concept). Order is not meaningful.',
                items: {
                    type: 'object',
                    properties: {
                        id: { type: 'string', description: 'Unique identity of the entity, such as E1; relations reference entities by this id.' },
                        label: { type: 'string', description: 'Entity name, e.g. \'学生\'. No ( ) [ ] { } | " < > ; # \\.' },
                        attributes: {
                            type: 'array',
                            description: "Ellipses hanging off this entity, e.g. ['学号', '姓名']. Omit for none.",
                            items: { type: 'string' },
                        },
                        evidence: EVIDENCE_PROPERTY,
                    },
                    required: ['id', 'label'],
                },
            },
            relations: {
                type: 'array',
                description: 'The diamonds. Each connects exactly two different entities (by id) and carries a cardinality.',
                items: {
                    type: 'object',
                    properties: {
                        label: { type: 'string', description: 'Relationship name, e.g. \'选修\'. No ( ) [ ] { } | " < > ; # \\.' },
                        entities: {
                            type: 'array',
                            description: "Exactly the two ends, by entity id. '1:N' puts 1 at [0]'s side, N at [1]'s.",
                            items: { type: 'string' },
                        },
                        cardinality: {
                            type: 'string',
                            description: 'How many of each end the relationship pairs up.',
                            enum: ['1:1', '1:N', 'N:1', 'N:M'],
                        },
                        attributes: {
                            type: 'array',
                            description: "Ellipses hanging off the relationship itself (e.g. '成绩' on 选修). Omit for none.",
                            items: { type: 'string' },
                        },
                        evidence: EVIDENCE_PROPERTY,
                    },
                    required: ['label', 'entities', 'cardinality'],
                },
            },
        },
        required: ['entities', 'relations'],
    },
    run: args => renderAndSaveDiagram({ ...args, kind: 'er' }),
};

export default renderErDiagram;
