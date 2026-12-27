import { descriptionOf, type PromptDefaults } from './promptStore.ts';
import { EVIDENCE_PROPERTY, renderAndSaveDiagram, type WorkerTool } from './toolShared.ts';
import { APP_NAME } from '../../brand.ts';

/** 用例图的默认三段提示词 */
export const usecasePrompt: PromptDefaults = {
    kind: 'usecase', name: '用例图',
    usage:
        'Render a UML use-case diagram from structured input into a .xiao diagram file under UML/ of the current working directory; ' +
        'absolute paths are returned and the picture opens in the user\'s ' + APP_NAME + ' desktop app. ' +
        'The title is drawn big and bold at the top center of the whole image, and is also the file name of the .xiao. ' +
        'You list actors, use cases and relations with JSON format. ' +
        'The tool draws the diagram and lays it out from this JSON, so you never write any diagram source yourself. ' +
        'When the diagram derives from analyzed source files, include an optional evidence field on each actor, each use case and each relation with its provenance as \'path/to/file.ext:startLine-endLine\' (relative to the workspace, lines 1-based, both ends inclusive); ' +
        'each actor and use case is {id, label}; the id is a unique handle used by relations and the label is the text drawn. Evidence rides on the same object. The desktop app makes such elements clickable to jump to that code in VS Code. ' +
        "When the user needs a picture file (PNG / SVG / WebP / OOM), call deliver with this .xiao's absolute path and the formats wanted. " +
        'To revise later, call readUml or editUml. ' +
        'Each render of the same title writes a new timestamped .xiao and the newest one wins — ' +
        'still, keep one stable title per evolving diagram.\n',
    guide:
        'A usecase is the end goal an actor wants to achieve and the value it delivers to that actor, not an execution step or an internal system processing procedure. For example, \'query products\' should not be written as two of \'establish a database connection\' and \'execute SQL statements\'.' +
        'An actor is usually a person who uses the system, but it can sometimes also be an external system, an external factor, time, or some other external entity. ' +
        'relations from/to refer to the node ids given in actors/useCases (labels may repeat, ids may not). Kinds: ' +
        '\'assoc\' — an actor participates in the execution of the use case. In the diagram it is a solid line without an arrowhead, because information is almost always exchanged in both directions between an actor and a use case; ' +
        '\'include\' — indicates that a \'base use case(from)\' contains the behavior of a \'sub-use case(to)\', usually for the sake of reuse of use-case behavior, which also means the included use case is often referenced by multiple base use cases. (dashed «include»); ' +
        '\'extend\' — means the \'base use case(to)\' cannot handle certain situations, so it delegates that behavior to \'another use case(from)\', indicating that the behavior has been extended. (dashed «extend»); ' +
        '\'generalize\' — indicates that an abstract description of an actor can be shared by one or more concrete actors, and the \'concrete actors(from)\' participate in all the use cases of the \'abstract actor(to)\'.' +
        'The \'specialized use case(from)\' inherits all the attributes and behavior of the \'generalized use case(to)\' and participates in all the relationships of the generalized use case. (solid line, hollow triangle at the parent). \n',
    constraints:
        'There are some constraints you must follow: ' +
        '1. Give every actor and use case a unique id (no whitespace); relations point at those ids. Labels may repeat. Actors relate to each other only by generalize, and generalization must not form a cycle. ' +
        '2. Labels must be within 10 Chinese characters or 30 letters and must not contain ( ) | " < > ; # \\ — rename such labels. ' +
        '3. A typical use-case name should follow the pattern \'(adverbial) verb + (adjective) object\', i.e., a verb-object structure, where the verb may be preceded by an appropriate adverbial modifier and the object may be preceded by an attributive modifier.' +
        '4. You need to watch out for the \'CRUD\' issue in use-case definitions—create, read, update and delete should be consolidated into a single \'manage\' use case.' +
        '5. An actor that generalizes another actor inherits all of that actor\'s assoc lines — do not send an assoc for a use case the parent already participates in because that line has been drawn once at the parent.' +
        '6. An actor may participate in only one use case on either side of an include/extend pair — if it is already associated with one end, do not draw an assoc to the other use case of that relation.',
};

export const renderUseCase: WorkerTool = {
    name: 'renderUseCase',
    get description(): string { return descriptionOf('usecase'); },
    input_schema: {
        type: 'object',
        properties: {
            title: {
                type: 'string',
                description: 'Optional diagram title: drawn bold at the top center of the image, and used as the file name of the .xiao.',
            },
            actors: {
                type: 'array',
                description: 'The actors (stick figures). Every node needs its own unique id; labels may repeat.',
                items: {
                    type: 'object',
                    properties: {
                        id: { type: 'string', description: 'Unique node id, e.g. \'a1\'. No whitespace.' },
                        label: { type: 'string', description: 'Actor label drawn under the figure. No ( ) | " < > ; # \\\\.' },
                        evidence: EVIDENCE_PROPERTY,
                    },
                    required: ['id', 'label'],
                },
            },
            useCases: {
                type: 'array',
                description: 'The use cases (ellipses). Every node needs its own unique id; labels may repeat.',
                items: {
                    type: 'object',
                    properties: {
                        id: { type: 'string', description: 'Unique node id, e.g. \'u1\'. No whitespace.' },
                        label: { type: 'string', description: 'Use-case label drawn in the ellipse. No ( ) | " < > ; # \\\\.' },
                        evidence: EVIDENCE_PROPERTY,
                    },
                    required: ['id', 'label'],
                },
            },
            relations: {
                type: 'array',
                description: 'Relations between the node ids above. generalize: from = child, to = parent.',
                items: {
                    type: 'object',
                    properties: {
                        from: { type: 'string', description: 'Source node id (child for generalize).' },
                        to: { type: 'string', description: 'Target node id (parent for generalize).' },
                        kind: { type: 'string', description: "'assoc' | 'include' | 'extend' | 'generalize'.", enum: ['assoc', 'include', 'extend', 'generalize'] },
                        evidence: EVIDENCE_PROPERTY,
                    },
                    required: ['from', 'to', 'kind'],
                },
            },
        },
        required: ['actors', 'useCases', 'relations'],
    },
    run: args => renderAndSaveDiagram({ ...args, kind: 'usecase' }),
};

export default renderUseCase;
