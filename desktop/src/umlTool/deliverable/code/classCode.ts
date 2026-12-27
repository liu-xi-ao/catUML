/*
 * 类图 → TypeScript / JavaScript 源码骨架。关系怎么落成代码，照 tools/renderClassDiagram.ts
 * 里类图那份说明：generalize → extends；implement → implements 并补齐接口成员（JS 没有这个
 * 关键字，只留约定）；compose → 类内自建并持有实例；aggregate / assoc → 持有外部传入的
 * 引用；depend → 只在方法参数里临时出现，不落字段。
 *
 * 内容保住是底线：每个类、每个成员、每条关系都落成可编译的骨架（非 void 方法体抛
 * not implemented）。
 */

import type { ClassSchema } from '../../validation/classValidation.ts';

/** 导哪种语言的源码 */
export type CodeLanguage = 'ts' | 'js';

type RawClass = NonNullable<ClassSchema['classes']>[number];
type RawRelation = NonNullable<ClassSchema['relations']>[number];
type RawMethod = NonNullable<RawClass['methods']>[number];

/** 不能直接当标识符用的词：碰上就在后面补一个下划线 */
const RESERVED = new Set([
    'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger', 'default', 'delete', 'do', 'else', 'enum',
    'export', 'extends', 'false', 'finally', 'for', 'function', 'if', 'implements', 'import', 'in', 'instanceof',
    'interface', 'let', 'new', 'null', 'package', 'private', 'protected', 'public', 'return', 'static', 'super',
    'switch', 'this', 'throw', 'true', 'try', 'typeof', 'undefined', 'var', 'void', 'while', 'with', 'yield',
    'any', 'boolean', 'never', 'number', 'object', 'string', 'symbol', 'unknown', 'constructor',
]);

/** 常见类型名 → TypeScript 类型；没列到的按类名或原样处理 */
const PRIMITIVE_TS: Record<string, string> = {
    String: 'string', string: 'string', char: 'string', Character: 'string',
    int: 'number', Integer: 'number', long: 'number', Long: 'number', short: 'number', Short: 'number',
    byte: 'number', Byte: 'number', float: 'number', double: 'number', number: 'number', Number: 'number',
    BigDecimal: 'number', BigInteger: 'number',
    boolean: 'boolean', Boolean: 'boolean', bool: 'boolean',
    void: 'void', Void: 'void',
    Object: 'unknown', object: 'unknown',
    Date: 'Date',
};

/* ---------------- 小工具：标识符、类型、参数名 ---------------- */

/**
 * 图上的名字折成合法标识符：不许当标识符的字符换成下划线，开头不是字母就补一个，
 * 撞上保留字再补一个
 * @param raw 图上的名字 @param fallback 名字整段不可用时用的底
 * @returns 能写进源码的标识符
 */
function identOf(raw: string, fallback: string): string {
    const folded = raw.replace(/[^\p{ID_Continue}$]/gu, '_');
    const safe = /^[\p{ID_Start}$_]/u.test(folded) ? folded : `_${folded}`;
    const text = safe.replace(/^_$/, '') || fallback;
    return RESERVED.has(text) ? `${text}_` : text;
}

/**
 * 在一个作用域里多要一个名字：撞了就在后面补 2、3……
 * @param base 想要的名字 @param used 这个作用域已用掉的名字（会被补进新名字）
 * @returns 当下没被占用的名字
 */
function uniqueName(base: string, used: Set<string>): string {
    let name = base;
    for (let i = 2; used.has(name); i++) name = `${base}${i}`;
    used.add(name);
    return name;
}

/**
 * 一个类里已经用掉的方法名：后摆的字段与构造参数要绕开它们
 * @param cls 一个类 @returns 方法名集合
 */
function methodNamesOf(cls: RawClass): Set<string> {
    return new Set((cls.methods ?? []).map(method => identOf(method.name, 'method')));
}

/**
 * 按顶层逗号切开泛型参数（嵌套的 <> 不切）
 * @param text 泛型参数原文 @returns 各段参数
 */
function splitGenericArgs(text: string): string[] {
    const parts: string[] = [];
    let depth = 0;
    let start = 0;
    for (let i = 0; i < text.length; i++) {
        const ch = text[i]!;
        if (ch === '<') depth++;
        else if (ch === '>') depth--;
        else if (ch === ',' && depth === 0) { parts.push(text.slice(start, i).trim()); start = i + 1; }
    }
    parts.push(text.slice(start).trim());
    return parts.filter(Boolean);
}

/**
 * 图上的类型名 → TypeScript 类型：类名用生成的符号，常见容器摊成数组或 Map
 * @param raw 图上的类型（null / 空按 unknown） @param symbols 类名 → 生成的类符号
 * @returns TypeScript 类型文本
 */
function tsTypeOf(raw: string | null | undefined, symbols: Map<string, string>): string {
    const text = (raw ?? '').trim();
    if (!text) return 'unknown';
    if (PRIMITIVE_TS[text]) return PRIMITIVE_TS[text]!;
    if (symbols.has(text)) return symbols.get(text)!;

    const array = /^(.+)\[\]$/.exec(text);
    if (array) return `${tsTypeOf(array[1]!, symbols)}[]`;

    const generic = /^([\p{L}\p{N}_$]+)\s*<(.+)>$/u.exec(text);
    if (generic) {
        const outer = generic[1]!;
        const args = splitGenericArgs(generic[2]!);
        if (/^(List|ArrayList|Set|HashSet|Collection|Queue|Deque|Vector|LinkedList)$/i.test(outer))
            return `${tsTypeOf(args[0] ?? '', symbols)}[]`;
        if (/^(Map|HashMap|TreeMap|Dictionary)$/i.test(outer))
            return `Map<${tsTypeOf(args[0] ?? '', symbols)}, ${tsTypeOf(args[1] ?? '', symbols)}>`;
        if (/^Optional$/i.test(outer)) return `${tsTypeOf(args[0] ?? '', symbols)} | null`;
        return `${identOf(outer, 'Type')}<${args.map(arg => tsTypeOf(arg, symbols)).join(', ')}>`;
    }
    return identOf(text, 'unknown');
}

/**
 * 参数名从类型名来：取最后一个词并小写开头（List<Employee> → employee）
 * @param type 图上的类型 @param index 第几个参数（兜底名 argN）
 * @returns 候选参数名（还没查重）
 */
function paramBaseNameOf(type: string, index: number): string {
    const words = type.match(/[\p{L}\p{N}_$]+/gu);
    const last = words?.[words.length - 1];
    if (!last) return `arg${index + 1}`;
    return last.charAt(0).toLowerCase() + last.slice(1);
}

/**
 * 一个方法的参数表：有名字用名字，没名字就按类型起名；重名补序号
 * @param method 方法 @param lang 目标语言 @param symbols 类符号表
 * @param used 这个方法里已用掉的名字（含与类字段的避让）
 * @returns 各参数的源码文本
 */
function paramsOf(method: RawMethod, lang: CodeLanguage, symbols: Map<string, string>, used: Set<string>): string[] {
    return (method.params ?? []).map((param, index) => {
        const type = param.paramType ?? '';
        const name = uniqueName(identOf(param.paramName || paramBaseNameOf(type, index), `arg${index + 1}`), used);
        return lang === 'ts' ? `${name}: ${tsTypeOf(type, symbols)}` : name;
    });
}

/**
 * 可见性落成修饰词：public 不写，JS 没有可见性一律不写
 * @param marker 类图里的记号（+ / - / #） @param lang 目标语言
 * @returns 修饰词（带尾空格）
 */
function visibilityOf(marker: string, lang: CodeLanguage): string {
    if (lang === 'js') return '';
    return marker === '-' ? 'private ' : marker === '#' ? 'protected ' : '';
}

/* ---------------- 一个类怎么摆：字段、构造参数、方法 ---------------- */

/** 由关系长出来的一条字段 */
type RelationField = {
    /** 写在这条字段上方的说明（不加注释前后缀） */
    note: string;
    /** 带缩进与分号的整行 */
    line: string;
    /** 需要由构造函数注入时的参数；自建实例的组合关系没有 */
    ctor?: { name: string; type: string; fallback: string };
};

/**
 * 关系落到类上的字段名：优先用关系标签，没有就用目标类名小写开头
 * @param relation 那条关系 @param target 目标类符号 @param used 本类已用掉的名字
 * @returns 不撞名的字段名
 */
function fieldNameOf(relation: RawRelation, target: string, used: Set<string>): string {
    const base = relation.label ? identOf(relation.label, 'ref') : target.charAt(0).toLowerCase() + target.slice(1);
    return uniqueName(base, used);
}

/** @param relation 关系 @returns 类型尾端的多重性是不是「多个」（带 * 就算） */
function isMany(relation: RawRelation): boolean {
    return (relation.toMult ?? '').includes('*');
}

/**
 * 组合 / 聚合 / 关联各生成一条字段：组合由整体自建，聚合与关联只收外部引用
 * @param relation 那条关系 @param spec 整张图（查目标类是不是接口） @param symbols 类符号表（按类名）
 * @param nameOf 节点 id → 类名 @param lang 目标语言 @param used 本类已用掉的名字
 * @returns 字段；depend / generalize / implement 不在这里处理，返回 null
 */
function relationFieldOf(relation: RawRelation, spec: ClassSchema, symbols: Map<string, string>,
    nameOf: Map<string, string>, lang: CodeLanguage, used: Set<string>): RelationField | null {
    if (relation.kind !== 'compose' && relation.kind !== 'aggregate' && relation.kind !== 'assoc') return null;
    const target = symbols.get(nameOf.get(relation.to) ?? '')!;
    const targetClass = (spec.classes ?? []).find(entry => entry.id === relation.to);
    const name = fieldNameOf(relation, target, used);
    const many = isMany(relation);
    const mults = `${relation.fromMult ?? '*'} → ${relation.toMult ?? '*'}`;
    const type = lang === 'ts' ? (many ? `${target}[]` : target) : null;

    /* 组合：整体负责创建部分，生命周期一致 */
    if (relation.kind === 'compose') {
        const note = `组合${relation.label ? ` ${relation.label}` : ''}（${mults}）：整体创建并持有部分，生命周期一致`;
        if (many) return { note, line: fieldLine(visibilityOf('-', lang) + readonlyOf(lang) + name, type, '[]', lang) };
        if (targetClass?.type === 'interface') {
            const nullable = lang === 'ts' ? `${target} | null` : null;
            return { note, line: fieldLine(visibilityOf('-', lang) + name, nullable, 'null', lang, false) };
        }
        return { note, line: fieldLine(visibilityOf('-', lang) + readonlyOf(lang) + name, type, `new ${target}()`, lang) };
    }

    /* 聚合 / 关联：引用由外部创建后传进来，这里只持有 */
    const kindLabel = relation.kind === 'aggregate' ? '聚合' : '关联';
    const why = relation.kind === 'aggregate' ? '部分由外部创建，整体只持有引用' : '只持有引用，不涉及所有权';
    const note = `${kindLabel}${relation.label ? ` ${relation.label}` : ''}（${mults}）：${why}`;
    const fieldType = lang === 'ts' ? (many ? `${target}[]` : `${target} | null`) : null;
    return {
        note,
        line: fieldLine(visibilityOf('-', lang) + readonlyOf(lang) + name, fieldType, '', lang, false),
        ctor: { name, type: lang === 'ts' ? fieldType! : '', fallback: lang === 'ts' ? (many ? '[]' : 'null') : (many ? '[]' : 'null') },
    };
}

/** @param lang 目标语言 @returns TypeScript 才有的 readonly 修饰（含尾空格） */
function readonlyOf(lang: CodeLanguage): string {
    return lang === 'ts' ? 'readonly ' : '';
}

/**
 * 一条字段的整行
 * @param head 修饰词 + 名字 @param type 类型文本（JS 忽略） @param initializer 初始值；空串表示只声明
 * @param lang 目标语言 @param definite 是否要 TypeScript 的 !（不初始化又必须声明时）
 * @returns 带缩进与分号的一行
 */
function fieldLine(head: string, type: string | null, initializer: string, lang: CodeLanguage, definite = true): string {
    const bang = lang === 'ts' && definite && !initializer ? '!' : '';
    const annotation = lang === 'ts' ? `: ${type ?? 'unknown'}` : '';
    return `    ${head}${bang}${annotation}${initializer ? ` = ${initializer}` : ''};`;
}

/**
 * 一个方法落成源码：返回 void 的给空体，其余抛 not implemented 占位
 * @param method 方法 @param lang 目标语言 @param symbols 类符号表 @param used 参数名要避开的名字
 * @param indent 缩进 @param isInterface 是否写在接口里（只给签名）
 * @returns 方法的各行
 */
function methodCodeOf(method: RawMethod, lang: CodeLanguage, symbols: Map<string, string>, used: Set<string>,
    indent: string, isInterface: boolean): string[] {
    const params = paramsOf(method, lang, symbols, new Set(used));
    const returns = tsTypeOf(method.returnType ?? 'void', symbols);
    const sig = `${visibilityOf(method.visibility, lang)}${identOf(method.name, 'method')}(${params.join(', ')})${lang === 'ts' ? `: ${returns}` : ''}`;
    if (isInterface) return [`${indent}${sig};`];
    if (returns === 'void') return [`${indent}${sig} {}`];
    return [`${indent}${sig} {`, `${indent}    throw new Error('not implemented');`, `${indent}}`];
}

/**
 * 依赖关系的落法：类里已有方法把目标类型当参数或返回值，就算已经落成；否则补一个
 * 只收目标实例、不持有它的方法
 * @param relation 依赖关系 @param cls 落在哪个类 @param symbols 类符号表（按类名）
 * @param nameOf 节点 id → 类名 @param lang 目标语言 @param methodNames 本类已用掉的名字（方法名落在里面，用来避让）
 * @returns 要补的方法各行；已经落成时为 null
 */
function dependencyCodeOf(relation: RawRelation, cls: RawClass, symbols: Map<string, string>,
    nameOf: Map<string, string>, lang: CodeLanguage, methodNames: Set<string>): string[] | null {
    const target = symbols.get(nameOf.get(relation.to) ?? '')!;
    const touches = (cls.methods ?? []).some(method =>
        method.returnType != null && tsTypeOf(method.returnType, symbols) === target
        || (method.params ?? []).some(param => tsTypeOf(param.paramType ?? null, symbols) === target));
    if (touches) return null;

    const base = relation.label ? identOf(relation.label, 'use') : `use${target}`;
    const name = uniqueName(base, methodNames);
    const param = uniqueName(identOf(target.charAt(0).toLowerCase() + target.slice(1), 'target'), new Set<string>());
    const sig = `${name}(${param}${lang === 'ts' ? `: ${target}` : ''})${lang === 'ts' ? ': void' : ''}`;
    return [
        `    /** 依赖${relation.label ? ` ${relation.label}` : ''}：只在方法里临时借用 ${target}，不长期持有 */`,
        `    ${sig} {}`,
    ];
}

/**
 * 实现关系的落法：接口里有、类里没有的成员补成公开成员，保证 TypeScript 能编译
 * @param ifaceName 接口原名 @param iface 接口定义 @param cls 实现它的类
 * @param symbols 类符号表 @param lang 目标语言 @param used 本类已用掉的名字
 * @returns 补齐的成员各行；接口成员都已在类里时为 null
 */
function implementsStubsOf(ifaceName: string, iface: RawClass, cls: RawClass, symbols: Map<string, string>,
    lang: CodeLanguage, used: Set<string>): string[] | null {
    const own = new Set([...(cls.attributes ?? []).map(attribute => identOf(attribute.name, 'field')),
        ...(cls.methods ?? []).map(method => identOf(method.name, 'method'))]);
    const lines: string[] = [];
    for (const attribute of iface.attributes ?? []) {
        const name = identOf(attribute.name, 'field');
        if (own.has(name)) continue;
        own.add(name);
        lines.push(lang === 'ts' ? `    ${name}!: ${tsTypeOf(attribute.type, symbols)};` : `    ${name};`);
    }
    for (const method of iface.methods ?? []) {
        const name = identOf(method.name, 'method');
        if (own.has(name)) continue;
        own.add(name);
        lines.push(`    /** ${ifaceName} 的接口约定 */`);
        lines.push(...methodCodeOf({ ...method, visibility: '+' }, lang, symbols, used, '    ', false));
    }
    return lines.length ? lines : null;
}

/* ---------------- 拼一个类 / 一个接口 ---------------- */

/**
 * 一个类拼成源码：字段、构造函数、方法、接口补齐、依赖方法按顺序排
 * @param cls 类 @param spec 整张图 @param symbols 类符号表 @param nameOf 节点 id → 类名 @param lang 目标语言
 * @returns 类的各行（含 export）
 */
function classCodeOf(cls: RawClass, spec: ClassSchema, symbols: Map<string, string>,
    nameOf: Map<string, string>, lang: CodeLanguage): string {
    const clsName = symbols.get(cls.name)!;
    const relations = (spec.relations ?? []).filter(relation => relation.from === cls.id);
    const parents = relations.filter(relation => relation.kind === 'generalize');
    const interfaces = relations.filter(relation => relation.kind === 'implement');
    const used = methodNamesOf(cls);

    /* 先摆字段：自己的属性在前，关系字段在后 */
    const fields: RelationField[] = [];
    const attributes = (cls.attributes ?? []).map(attribute => {
        const name = uniqueName(identOf(attribute.name, 'field'), used);
        return fieldLine(visibilityOf(attribute.visibility, lang) + name, tsTypeOf(attribute.type, symbols), '', lang);
    });
    for (const relation of relations) {
        const field = relationFieldOf(relation, spec, symbols, nameOf, lang, used);
        if (field) fields.push(field);
    }
    const ctorParams = fields.flatMap(field => field.ctor ? [field.ctor] : []);

    /* 再摆方法：自己的在前，接口补齐的、依赖补的各成一组，组间空一行 */
    const ownMethods = (cls.methods ?? []).flatMap(method => methodCodeOf(method, lang, symbols, used, '    ', false));
    const stubMethods = interfaces.flatMap(relation => {
        const iface = (spec.classes ?? []).find(entry => entry.id === relation.to);
        return iface ? implementsStubsOf(iface.name, iface, cls, symbols, lang, used) ?? [] : [];
    });
    const dependencyMethods = relations.flatMap(relation =>
        relation.kind === 'depend' ? dependencyCodeOf(relation, cls, symbols, nameOf, lang, used) ?? [] : []);
    const methods = [ownMethods, stubMethods, dependencyMethods]
        .filter(group => group.length > 0)
        .flatMap((group, index) => index ? ['', ...group] : group);

    const typeName = (id: string): string => symbols.get(nameOf.get(id) ?? '') ?? '';
    const heading = relations.filter(relation => relation.kind === 'generalize').slice(1)
        .map(relation => `    // 还泛化自 ${typeName(relation.to)}：${lang === 'ts' ? 'TypeScript' : 'JavaScript'} 只支持单继承，按 isVirtual 合并其成员`);
    const head = [`export class ${clsName}${parents[0] ? ` extends ${typeName(parents[0].to)}` : ''}` +
        `${lang === 'ts' && interfaces.length ? ` implements ${interfaces.map(relation => typeName(relation.to)).join(', ')}` : ''} {`];

    const fieldLines = [
        ...attributes,
        ...fields.flatMap(field => [`    /** ${field.note} */`, field.line]),
    ];
    const ctor = ctorParams.length
        ? [
            `    constructor(${ctorParams.map(param => lang === 'ts' ? `${param.name}: ${param.type} = ${param.fallback}` : `${param.name} = ${param.fallback}`).join(', ')}) {`,
            ...ctorParams.map(param => `        this.${param.name} = ${param.name};`),
            '    }',
        ]
        : [];

    const body = [heading, fieldLines, ctor, methods]
        .filter(group => group.length > 0)
        .flatMap((group, index) => index ? ['', ...group] : group);
    if (body.length === 0) return `${head[0].slice(0, -2)} {}`;
    return [...head, ...body, '}'].join('\n');
}

/**
 * 一个接口拼成源码：TS 是 interface；JS 没有接口，只留一份成员约定注释
 * @param cls 接口定义 @param symbols 类符号表 @param lang 目标语言
 * @returns 接口的各行（含 export 或注释）
 */
function interfaceCodeOf(cls: RawClass, symbols: Map<string, string>, lang: CodeLanguage): string {
    const name = symbols.get(cls.name)!;
    const members = [
        ...(cls.attributes ?? []).map(attribute => lang === 'ts'
            ? `    ${identOf(attribute.name, 'field')}: ${tsTypeOf(attribute.type, symbols)};`
            : ` * ${identOf(attribute.name, 'field')}: ${tsTypeOf(attribute.type, symbols)}`),
        ...(cls.methods ?? []).map(method => {
            const params = paramsOf(method, lang, symbols, new Set<string>());
            const returns = tsTypeOf(method.returnType ?? 'void', symbols);
            return lang === 'ts' ? `    ${identOf(method.name, 'method')}(${params.join(', ')}): ${returns};` : ` * ${identOf(method.name, 'method')}(${params.join(', ')}): ${returns}`;
        }),
    ];
    if (lang === 'ts') return members.length ? [`export interface ${name} {`, ...members, '}'].join('\n') : `export interface ${name} {}`;
    return [
        '/**',
        ` * 接口 ${name}（JavaScript 没有接口，按约定实现下列成员）`,
        ...members,
        ' */',
    ].join('\n');
}

/* ---------------- 入口 ---------------- */

/**
 * .xiao 的源 → 整份 TS / JS 源码
 * @param spec 已校验的类图
 * @param fallbackTitle 源里没标题时用的名字 @param language 导出 ts 还是 js
 * @returns 生成的源码
 */
export function codeFromClassSpec(spec: ClassSchema, fallbackTitle: string, language: CodeLanguage): string {
    const symbols = new Map<string, string>();
    const used = new Set<string>();
    for (const cls of spec.classes ?? []) symbols.set(cls.name, uniqueName(identOf(cls.name, 'Class'), used));

    const title = spec.title ?? fallbackTitle;
    const langName = language === 'ts' ? 'TypeScript' : 'JavaScript';
    const header = [
        '/**',
        ` * 由 xiao 类图「${title}」导出的 ${langName} 骨架。`,
        ` * 关系落法：泛化 → extends；实现 → ${language === 'ts' ? 'implements 并补齐接口成员' : '按约定补齐接口成员（JS 没有 implements）'}；`,
        ' * 组合 → 类内自建并持有；聚合 / 关联 → 持有外部传入的引用；依赖 → 只出现在方法参数里。',
        ' */',
    ];
    const nameOf = new Map((spec.classes ?? []).map(cls => [cls.id ?? '', cls.name]));
    const bodies = (spec.classes ?? []).map(cls => cls.type === 'interface'
        ? interfaceCodeOf(cls, symbols, language)
        : classCodeOf(cls, spec, symbols, nameOf, language));
    return [...header, '', ...bodies.flatMap((body, index) => index ? ['', body] : [body]), ''].join('\n');
}
