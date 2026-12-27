import { descriptionOf, type PromptDefaults } from './promptStore.ts';
import { EVIDENCE_PROPERTY, renderAndSaveDiagram, type WorkerTool } from './toolShared.ts';
import { APP_NAME } from '../../brand.ts';

/** 类图的默认三段提示词 */
export const classPrompt: PromptDefaults = {
    kind: 'class', name: '类图',
    usage:
        'Render a UML class diagram from structured input, outputting .xiao diagram files into UML/ under the current working directory; ' +
        'returns the absolute path, and the image will open in the user\'s ' + APP_NAME + ' desktop application. ' +
        'The title is drawn in large bold text centered at the top of the entire image, and is also the filename of the .xiao. ' +
        'You list classes with their attributes and methods, and the relations between them in JSON format. Then the layout will be completed automatically in the application. ' +
        'When the diagram is derived from analyzed source code files, an evidence field should be included on each class and each relation, indicating its source as \'path/to/file.ext:startLine-endLine\' (relative to the workspace, line numbers starting from 1, both ends inclusive); ' +
        'the desktop application makes these elements clickable to jump to the corresponding code in VS Code. ' +
        "When the user needs a picture file (PNG / SVG / WebP / OOM), call deliver with this .xiao's absolute path and the formats wanted. " +
        'To modify later, call readUml then editUml. ' +
        'Each rendering of the same title writes a new timestamped .xiao, and the latest one takes effect—but still maintain a stable title for each evolving diagram.\n',
    guide:
        'A class is a rectangle split into three compartments: the class name on top, attributes in the middle, and operations at the bottom. ' +
        'Every class and interface must carry at least one attribute or method. ' +
        "visibility on each attribute/method is 'public' (+), 'private' (-) or 'protected' (#); type is the attribute's type; params is the method's parameter list, each entry carries paramName and paramType; returnType is the method's return type. " +
        "A class with type 'interface' is drawn as an interface (its own tint, lollipop mark) — point 'implement' relations at it from the realizing class. " +
        'relations from/to refer to the class ids given in classes (ids must be unique). Kinds: ' +
        '\'generalize\' — from inherits to, class to class only (solid line, hollow triangle at to); ' +
        '\'implement\' — from realizes to, a class pointing at an interface (dashed line, hollow triangle at to); ' +
        '\'compose\' — A composition association is a whole-part relationship in which the whole and the part share the same lifecycle. In code, it is typically implemented by creating an instance of another class within a class. (filled diamond at from); ' +
        '\'aggregate\' — An aggregation association is a whole-part relationship in which the whole and the part have different lifecycles. In code, it is typically implemented as one class holding a pointer to an instance of another class; semantically, it denotes ownership, for example, a class has students (hollow diamond at from). ' +
        '\'assoc\' — In code, it is similar to aggregation in that it holds a pointer to an instance of another class, but semantically the two classes are not in an ownership relationship—for example, the type of sport a student likes. This is a plain association (plain open arrow, without a diamond). ' +
        '\'depend\' — Unlike the three kinds of association, a dependency does not store a pointer to or an instance of another class as an attribute; instead, one of its methods temporarily uses a method of \'another class (to)\' (dashed open arrow). ' +
        "Optional fromMult/toMult are multiplicities like '1' or '0..*'; label is the relation's name.\n",
    constraints:
        'You must follow the following constraints: ' +
        '1. Give every class a unique id (no whitespace) and refer to ids in relations; a relation pointing at an unknown id is rejected. Class names should still be unique when possible. ' +
        '2. A class name, an attribute/method name, a type, a return type and a param share one rule: no whitespace and none of {}()"<>|:;,#\\, and each is at most 10 Chinese characters or 20 letters. Reword the offending text, do not resend it as is. ' +
        '3. At most one relation per pair of classes: a second relation between the same two classes — either direction, any kind — is rejected. Keep the single strongest one (a part that is composed is not also merely associated) and drop the rest. ' +
        '4. Generalization joins classes to classes and implementation points from a class at an interface; do not mix the two ends. When a class generalizes to more than one parent, those parents — including what they inherit — must not share an attribute or method name —' +
        ' unless both of those generalize relations set isVirtual (virtual inheritance); the shared member is then merged and the line is drawn with <<virtual>> at its midpoint. ' +
        '5. A relation label or multiplicity may not hold quotes or line breaks; the title is optional.',
};

export const renderClassDiagram: WorkerTool = {
    name: 'renderClassDiagram',
    get description(): string { return descriptionOf('class'); },
    input_schema: {
        type: 'object',
        properties: {
            title: {
                type: 'string',
                description: 'Optional diagram title: drawn bold at the top center of the image and used as the file name of the .xiao.',
            },
            classes: {
                type: 'array',
                description: 'The classes. Give every class its own unique id; names may repeat. A class name may not hold whitespace or any of {}()"<>|:;,#\\ and is at most 10 Chinese characters or 20 letters. ' +
                    'Each class needs at least one attribute or method.',
                items: {
                    type: 'object',
                    properties: {
                        id: { type: 'string', description: 'Unique node id, e.g. \'c1\'. No whitespace.' },
                        name: { type: 'string', description: 'Class or interface name, e.g. \'User\' or \'用户\'. No whitespace or {}()"<>|:;,#\\; at most 10 Chinese characters or 20 letters.' },
                        type: { type: 'string', description: "'class' (default) or 'interface'.", enum: ['class', 'interface'] },
                        evidence: EVIDENCE_PROPERTY,
                        attributes: {
                            type: 'array',
                            description: "The class's fields.",
                            items: {
                                type: 'object',
                                properties: {
                                    visibility: { type: 'string', description: "'public' | 'private' | 'protected'.", enum: ['public', 'private', 'protected'] },
                                    name: { type: 'string', description: "Attribute name, e.g. 'id'. No whitespace or {}()\"<>|:;,#\\; at most 10 Chinese characters or 20 letters." },
                                    type: { type: 'string', description: "Optional attribute type, e.g. 'int'. No whitespace or {}()\"<>|:;,#\\; at most 10 Chinese characters or 20 letters." },
                                },
                                required: ['visibility', 'name'],
                            },
                        },
                        methods: {
                            type: 'array',
                            description: "The class's operations.",
                            items: {
                                type: 'object',
                                properties: {
                                    visibility: { type: 'string', description: "'public' | 'private' | 'protected'.", enum: ['public', 'private', 'protected'] },
                                    name: { type: 'string', description: "Method name, e.g. 'login'. No whitespace or {}()\"<>|:;,#\\; at most 10 Chinese characters or 20 letters." },
                                    params: {
                                        type: 'array',
                                        description: "formal parameters passed to a function.",
                                        items: {
                                            type: 'object',
                                            properties: {
                                                paramName: { type: 'string', description: 'name of the param' },
                                                paramType: { type: 'string', description: 'type of the param' }
                                            },
                                            required: ['paramName']
                                        }
                                    },
                                    returnType: { type: 'string', description: "Optional return type, e.g. 'boolean'. No whitespace or {}()\"<>|:;,#\\; at most 10 Chinese characters or 20 letters." },
                                },
                                required: ['visibility', 'name'],
                            },
                        },
                    },
                    required: ['id', 'name'],
                },
            },
            relations: {
                type: 'array',
                description: 'Relations between the class ids above. At most one relation per pair of classes.',
                items: {
                    type: 'object',
                    properties: {
                        from: { type: 'string', description: 'Source class id.' },
                        to: { type: 'string', description: 'Target class id.' },
                        kind: { type: 'string', description: "'generalize' | 'implement' | 'compose' | 'aggregate' | 'assoc' | 'depend'.", enum: ['generalize', 'implement', 'compose', 'aggregate', 'assoc', 'depend'] },
                        label: { type: 'string', description: "Optional relation name, e.g. '下单'. No quotes or line breaks." },
                        fromMult: { type: 'string', description: "Optional multiplicity at from, e.g. '1'. No quotes or line breaks." },
                        toMult: { type: 'string', description: "Optional multiplicity at to, e.g. '0..*'. No quotes or line breaks." },
                        isVirtual: { type: 'boolean', description: 'Generalize only: virtual inheritance. Set it on both generalize relations when a class inherits several parents that share a member; the line then shows <<virtual>> at its midpoint.' },
                        evidence: EVIDENCE_PROPERTY,
                    },
                    required: ['from', 'to', 'kind'],
                },
            },
        },
        required: ['classes'],
    },
    run: args => renderAndSaveDiagram({ ...args, kind: 'class' }),
};

export default renderClassDiagram;
