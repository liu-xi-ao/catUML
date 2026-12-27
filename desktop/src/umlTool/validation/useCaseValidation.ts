import { ruleSet, type RuleSet } from './ruleSettings.ts';
import type { ValidationIssue, ValidationOutcome } from './validation.ts';
import { foldedText, textWidth } from './utils.ts';
import * as v from 'valibot'

/** 关系四种：泛化 from=子、to=父（箭头指父）；include/extend 的 from 是发起的那一个 */
export type UseCaseKind = 'assoc' | 'include' | 'extend' | 'generalize';

/** 四种 kind 的白名单（校验用） */
const KINDS: UseCaseKind[] = ['assoc', 'include', 'extend', 'generalize'];
/** @param kind 关系种类原文 @returns 是不是四种之一 */
const isUseCaseKind = (kind: string): kind is UseCaseKind => KINDS.some(one => one === kind);

/** 一颗节点：id 是稳定把手（重名也分得开），label 才是图上那行字 */
export type UseCaseNode = { id: string; label: string };

/** 节点 id 的形状：不带空白与引号、尖括号、反斜杠、&；其余（汉字、点、冒号）都放行 */
const ID_OK = /^[^\s"<>&\\]+$/u;

/** 标签不许带的字符：圆括号/竖线曾用于旧版 DSL 的双圆与边标签记号，其余字符也一并拦住——老源兼容，图上也不乱 */
const LABEL_FORBIDDEN = /[()|"<>;#\\]|[\u0000-\u001f]/;

/** 标签宽度上限：10 个汉字或 30 个字母——汉字按 3 个字母位算，两者折成同一条尺子 */
const LABEL_MAX_WIDTH = 30;

/**
 * 标签过闸：先折空白，再查空（结构必须）、查宽、查字符（后两条受规则开关控制）
 * @param raw 原始标签 @param rules 规则开关
 * @returns 合格带折好的正文；不合格带英文原因（不带句号，调用方拼前缀）
 */
function labelProblem(raw: string, rules: RuleSet): { ok: true; text: string } | { ok: false; problem: string } {
    const text = foldedText(raw);
    if (!text) return { ok: false, problem: 'a label is empty' };
    const width = textWidth(text);
    if (rules('label-width') && width > LABEL_MAX_WIDTH) return { ok: false, problem: `label "${text}" is ${width} letters wide (one Chinese character counts as 3) — the limit is 10 Chinese characters or 30 letters; shorten it` };
    if (rules('label-chars') && LABEL_FORBIDDEN.test(text)) return { ok: false, problem: `label "${text}" contains one of ( ) | " < > ; # \\` };
    return { ok: true, text };
}

/**
 * 标签过闸并清洗：画得出来优先，问题照报
 * @param raw 原始标签 @param what 这份名单的名字（报错前缀） @param rules 规则开关
 * @param error 问题收集器 @param id 这颗节点在问题里要点亮的 id
 * @returns 能画的标签；空标签给 null
 */
function cleanLabel(raw: string, what: string, rules: RuleSet, error: ValidationIssue[], id: string | null): string | null {
    const checked = labelProblem(raw, rules);
    if (checked.ok) return checked.text;
    error.push({ info: `${what}: ${checked.problem}.`, id });
    let text = foldedText(raw).replace(new RegExp(LABEL_FORBIDDEN.source, 'g'), '');
    if (!text) return null;
    let out = '', width = 0;
    for (const ch of text) {
        const w = /[㐀-䶿一-鿿]/.test(ch) ? 3 : 1;
        if (width + w > LABEL_MAX_WIDTH) break;
        out += ch;
        width += w;
    }
    return out || null;
}

/**
 * 取一个没被占用的 id：模型给的合格且未占用就用它，否则按名单前缀补一个序号
 * @param wanted 模型写来的 id（可能为空） @param prefix 名单前缀 A/U
 * @param used 全局已用 id @param idOf 已有 id / 标签（撞上标签同样会抢关系，得避开）
 * @returns 本颗节点的 id；补号或撞号时另带一条问题
 */
function freshId(wanted: string, prefix: string, used: Set<string>, idOf: Map<string, string>): { id: string; issue: ValidationIssue | null } {
    const taken = (id: string): boolean => used.has(id) || idOf.has(id);
    if (wanted && ID_OK.test(wanted) && !taken(wanted)) return { id: wanted, issue: null };

    let issue: ValidationIssue | null = null;
    if (wanted && !ID_OK.test(wanted))
        issue = { info: `id "${wanted}" must not contain whitespace, quotes, < > & or \\.`, id: null };
    if (wanted && ID_OK.test(wanted))
        issue = { info: `duplicate id "${wanted}" — ids must be unique across actors and useCases and must not repeat a label.`, id: wanted };

    let n = 1;
    while (taken(`${prefix}${n}`)) n++;
    return { id: `${prefix}${n}`, issue };
}

/**
 * 名单过闸：字符串或 {id, label, evidence} 都收；坏标签清洗或跳过，重名只报一句、照画
 * @param rawList 参数原样 @param what 名单的名字（错误里点名用） @param prefix 自动补 id 的前缀
 * @param rules 规则开关 @param safeOf 原标签 → 节点 id @param idOf 节点 id / 标签 → 节点 id
 * @param usedIds 全局已用 id @param seenLabels 标签 → 是否一直由唯一 id 认人 @param error 问题收集器
 * @returns 能画的节点表
 */
function readNodes(rawList: (string | { id?: string; label: string })[] | undefined, what: string, prefix: string, rules: RuleSet, safeOf: Map<string, string>,
    idOf: Map<string, string>, usedIds: Set<string>, seenLabels: Map<string, boolean>, error: ValidationIssue[]): UseCaseNode[] {
    const nodes: UseCaseNode[] = [];
    for (const item of rawList ?? []) {
        /* 带证据的名单项是 {id, label, evidence}：标签照旧过闸，id 是关系两端的把手，evidence 留在源里 */
        const record = typeof item === 'object' ? item : null;
        const raw = record ? record.label : item;
        const original = foldedText(String(raw ?? ''));
        const wanted = record ? foldedText(String(record.id ?? '')) : '';

        /* 02–04 标签：非空、宽 ≤30（汉字算 3、其余算 1）、禁用 ( ) | " < > ; # \ 与控制字符；问题点亮模型给的 id */
        const label = cleanLabel(String(raw ?? ''), what, rules, error, wanted && ID_OK.test(wanted) ? wanted : null);
        if (!label) continue;

        /* 05 标签跨名单唯一：两颗都靠唯一 id 认人时重名无妨；还有谁靠标签认人（老源）才报一句 */
        const explicit = Boolean(wanted && ID_OK.test(wanted));
        if (seenLabels.has(label)) {
            if (!(seenLabels.get(label) === true && explicit))
                error.push({ info: `duplicate label "${label}" — labels should be unique across actors and useCases; a unique id keeps both drawable.`, id: wanted || null });
            seenLabels.set(label, seenLabels.get(label) === true && explicit);
        } else seenLabels.set(label, explicit);

        /* 06 节点 id 合法且全局唯一：不合格或撞号就补 A1 / U1 */
        const fresh = freshId(wanted, prefix, usedIds, idOf);
        if (fresh.issue) error.push(fresh.issue);
        const id = fresh.id;
        usedIds.add(id);
        idOf.set(id, id);
        if (!idOf.has(label)) idOf.set(label, id);
        if (!safeOf.has(original)) safeOf.set(original, id);
        if (!safeOf.has(label)) safeOf.set(label, id);
        nodes.push({ id, label });
    }
    return nodes;
}

/**
 * 关系在问题里的 id：两端节点 id 用空格连（节点 id 不含空白，拆得开）
 * @param from 起点 id @param to 终点 id
 * @returns 定位键；缺一端为 null
 */
function relationKey(from: string, to: string): string | null {
    return from && to ? `${from} ${to}` : null;
}

const NodeSchema = v.union([
    v.string(),
    v.strictObject({
        id: v.exactOptional(v.string()),
        label: v.string(),
    }),
]);
const InputSchema = v.strictObject({
    kind: v.picklist(['usecase']),
    title: v.exactOptional(v.string()),
    actors: v.exactOptional(v.array(NodeSchema)),
    useCases: v.exactOptional(v.array(NodeSchema)),
    relations: v.exactOptional(v.array(v.strictObject({
        from: v.string(),
        to: v.string(),
        kind: v.string(),
    }))),
});
export type UseCaseSchema = v.InferOutput<typeof InputSchema>

/**
 * 校验并消毒结构化入参：先确认 JSON 是个对象，再按编号逐条过闸，坏项跳过、坏标签清洗，剩下的照常出图
 * @param raw 工具参数原样（运行时才知道长什么样）
 * @param rules 规则开关（默认读设置页那份）
 * @returns 清洗后的 spec 与两份问题表
 */
export function useCaseValidation(raw: unknown): ValidationOutcome<UseCaseSchema> {
    const rules = ruleSet('usecase');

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
    const usedIds = new Set<string>();
    const seenLabels = new Map<string, boolean>();
    const safeOf = new Map<string, string>();
    const idOf = new Map<string, string>();

    /* 01–05 两份名单：演员与用例共用同一套标签与 id 规则 */
    const actors = readNodes(input.actors, 'actors', 'A', rules, safeOf, idOf, usedIds, seenLabels, error);
    const useCases = readNodes(input.useCases, 'useCases', 'U', rules, safeOf, idOf, usedIds, seenLabels, error);
    if (useCases.length === 0) error.push({ info: 'a use case diagram needs at least one use case.', id: null });

    /* id 与名字两张表：关系两端先认节点 id，认不出再按标签（老源）兜底 */
    const nameOf = new Map([...actors, ...useCases].map(node => [node.id, node.label]));
    const actorIds = new Set(actors.map(node => node.id));
    const useCaseIds = new Set(useCases.map(node => node.id));

    /* 06 关系名单 */
    const relations: NonNullable<UseCaseSchema['relations']> = [];
    for (const item of input.relations ?? []) {
        const fromRaw = foldedText(String(item.from ?? ''));
        const toRaw = foldedText(String(item.to ?? ''));

        /* 07 kind 只能是 assoc / include / extend / generalize */
        if (!isUseCaseKind(item.kind)) {
            error.push({ info: `relations kind must be one of ${KINDS.join(' / ')}, got '${String(item.kind)}'.`, id: relationKey(fromRaw, toRaw) });
            continue;
        }

        /* 08 两端认得：先认节点 id，再认老源的标签；缺的那一端点不出来 */
        const fromId = idOf.get(fromRaw) ?? safeOf.get(fromRaw);
        const toId = idOf.get(toRaw) ?? safeOf.get(toRaw);
        if (!fromId || !toId) {
            const missing = !fromId ? fromRaw : toRaw;
            error.push({ info: `relations refers to unknown label "${missing}". Known labels: ${[...seenLabels.keys()].join(', ')}.`, id: fromId ?? toId ?? null });
            continue;
        }

        /* 09–12 关系两端的种类：错了点名这条边，但**照画**——手改区要靠图上的这条线把错误捡回来 */
        const from = nameOf.get(fromId)!, to = nameOf.get(toId)!;
        const fromActor = actorIds.has(fromId), toActor = actorIds.has(toId);
        const line = `"${from}" -> "${to}" (${item.kind})`;
        const id = relationKey(fromId, toId);
        if (rules('relation-ends')) {
            /* 09 泛化只在同一种元素之间：演员对演员、用例对用例 */
            if (item.kind === 'generalize' && fromActor !== toActor)
                error.push({ info: `generalize joins an actor to an actor or a use case to a use case — ${line} mixes an actor with a use case; an actor takes part in a use case through 'assoc'.`, id });
            /* 10 演员之间只许泛化 */
            else if (fromActor && toActor && item.kind !== 'generalize')
                error.push({ info: `actors may only generalize each other — ${line} joins two actors; change the kind to 'generalize'.`, id });
            /* 11 assoc 一头演员一头用例 */
            else if (item.kind === 'assoc' && fromActor === toActor)
                error.push({ info: `assoc joins an actor to a use case — ${line} connects two use cases; use 'include', 'extend' or 'generalize' instead.`, id });
            /* 12 include/extend 两端都是用例 */
            else if ((item.kind === 'include' || item.kind === 'extend') && (fromActor || toActor))
                error.push({ info: `${item.kind} joins two use cases — ${line} has actor "${fromActor ? from : to}" on one end; an actor takes part only through 'assoc'.`, id });
        }
        relations.push({ from: fromId, to: toId, kind: item.kind });
    }

    /* 演员—用例的 assoc 对（不分方向）：后面几条关系规则共用 */
    const assocs = relations.flatMap(rel => {
        if (rel.kind !== 'assoc') return [];
        const actorId = actorIds.has(rel.from) ? rel.from : rel.to;
        const useCaseId = actorId === rel.from ? rel.to : rel.from;
        return actorIds.has(actorId) && useCaseIds.has(useCaseId) ? [{ actorId, useCaseId }] : [];
    });

    /* 泛化的父表：环、多重泛化与继承来的 assoc 都从这份表上查；关系一条不删，图上照画 */
    const parentsOf = new Map<string, string[]>();
    for (const rel of relations)
        if (rel.kind === 'generalize') parentsOf.set(rel.from, [...(parentsOf.get(rel.from) ?? []), rel.to]);

    /** @param parents 父表 @returns 环上的 id 表（首尾同名）；无环为 null */
    const cycleThrough = (parents: Map<string, string[]>): string[] | null => {
        const visiting = new Set<string>(), done = new Set<string>();
        const path: string[] = [];
        const walk = (id: string): string[] | null => {
            if (visiting.has(id)) return [...path.slice(path.indexOf(id)), id];
            if (done.has(id)) return null;
            visiting.add(id);
            path.push(id);
            for (const next of parents.get(id) ?? []) {
                const cycle = walk(next);
                if (cycle) return cycle;
            }
            visiting.delete(id);
            path.pop();
            done.add(id);
            return null;
        };
        for (const id of parents.keys()) {
            const cycle = walk(id);
            if (cycle) return cycle;
        }
        return null;
    };

    /* 16 泛化不许成环 */
    if (rules('generalize-cycle')) {
        const cycle = cycleThrough(parentsOf);
        if (cycle) error.push({ info: `generalization contains a cycle through "${nameOf.get(cycle[0]!)}".`, id: cycle[0]! });
    }

    /* 17 不许多重泛化：泛化只讲单亲，多出来的父照画，只报第一处 */
    if (rules('generalize-single')) {
        const multiple = [...parentsOf].find(([, parents]) => new Set(parents).size > 1);
        if (multiple) {
            const child = nameOf.get(multiple[0])!, parentNames = [...new Set(multiple[1])].map(id => `"${nameOf.get(id)}"`).join(', ');
            error.push({ info: `"${child}" generalizes more than one parent (${parentNames}) — multiple generalization is not allowed: an element may have only one parent.`, id: multiple[0]! });
        }
    }

    /* 18 抽象演员的关联线已被具体演员继承：再画一条同样的 assoc 就是重复的线。照画，只点名 */
    if (rules('inherited-assoc')) {
        const assocPairs = new Set(assocs.map(({ actorId, useCaseId }) => `${actorId} ${useCaseId}`));
        /** 顺着泛化的父往上收全部祖先演员 @param id 演员 id @returns 祖先演员 id 表 */
        const actorAncestors = (id: string): Set<string> => {
            const out = new Set<string>();
            const queue = [...(parentsOf.get(id) ?? [])];
            while (queue.length > 0) {
                const parent = queue.shift()!;
                if (out.has(parent) || !actorIds.has(parent)) continue;
                out.add(parent);
                queue.push(...(parentsOf.get(parent) ?? []));
            }
            return out;
        };
        for (const rel of relations) {
            if (rel.kind !== 'assoc') continue;
            const actorId = actorIds.has(rel.from) ? rel.from : rel.to;
            const useCaseId = actorId === rel.from ? rel.to : rel.from;
            if (!assocPairs.has(`${actorId} ${useCaseId}`)) continue;
            const owner = [...actorAncestors(actorId)].find(a => assocPairs.has(`${a} ${useCaseId}`));
            if (!owner) continue;
            error.push({ info: `assoc "${nameOf.get(rel.from)}" -> "${nameOf.get(rel.to)}" repeats an inherited line: "${nameOf.get(actorId)}" generalizes "${nameOf.get(owner)}", which already participates in "${nameOf.get(useCaseId)}" — the 'concrete actors(from)' participate in all the use cases of the 'abstract actor(to)', so the inherited assoc must not be drawn again; drop this relation.`, id: relationKey(rel.from, rel.to) });
        }
    }

    /* 19 同一个演员只能连 include/extend 两端用例中的一个：两端都画 assoc，被包含/扩展的行为就重复声明了。
       照画，只报错——手改区要靠这两条线把问题显示出来 */
    if (rules('actor-single-end')) {
        const actorsOf = new Map<string, Set<string>>();
        for (const { actorId, useCaseId } of assocs)
            actorsOf.set(useCaseId, (actorsOf.get(useCaseId) ?? new Set<string>()).add(actorId));
        for (const rel of relations) {
            if (rel.kind !== 'include' && rel.kind !== 'extend') continue;
            const actorId = [...(actorsOf.get(rel.from) ?? [])].find(id => actorsOf.get(rel.to)?.has(id));
            if (!actorId) continue;
            const secondary = rel.kind === 'include' ? rel.to : rel.from;
            error.push({ info: `actor "${nameOf.get(actorId)}" is associated with both "${nameOf.get(rel.from)}" and "${nameOf.get(rel.to)}" joined by '${rel.kind}' — an actor may participate in only one of the two ends; drop the assoc to "${nameOf.get(secondary)}".`, id: actorId });
        }
    }

    /* 22 include 是给多个用例复用同一段行为的：只被一个用例 include 的，提醒一句，图照画 */
    const includersOf = new Map<string, Set<string>>();
    for (const rel of relations) {
        if (rel.kind !== 'include') continue;
        includersOf.set(rel.to, (includersOf.get(rel.to) ?? new Set<string>()).add(rel.from));
    }
    const includeWarnings: ValidationIssue[] = !rules('include-single') ? [] : [...includersOf]
        .filter(([, includers]) => includers.size === 1)
        .map(([included, includers]) => {
            const includer = [...includers][0]!;
            const includerName = nameOf.get(includer)!, target = nameOf.get(included)!;
            return {
                info: `include "${includerName}" -> "${target}": "${target}" is included by only one use case — «include» is for reusing a behaviour across use cases; with a single includer, we recommand to foldedText it into "${includerName}" or model the variation with 'extend'.`,
                id: relationKey(includer, included),
            };
        });

    /* 23 泛化用例往往作为抽象用例：参与者直接连到有子用例的父用例上，提醒一句，图照画 */
    const generalizedWarnings: ValidationIssue[] = !rules('generalized-assoc') ? [] : (() => {
        /** 被泛化的父用例 -> 子用例 id 表 */
        const childrenOf = new Map<string, string[]>();
        for (const rel of relations)
            if (rel.kind === 'generalize' && rel.from !== rel.to && useCaseIds.has(rel.from) && useCaseIds.has(rel.to))
                childrenOf.set(rel.to, [...(childrenOf.get(rel.to) ?? []), rel.from]);
        /* 同一对演员—用例重复声明 assoc 时只提醒一次 */
        const warned = new Set<string>();
        return assocs.flatMap(({ actorId, useCaseId }) => {
            const children = childrenOf.get(useCaseId);
            if (!children || warned.has(`${actorId} ${useCaseId}`)) return [];
            warned.add(`${actorId} ${useCaseId}`);
            const names = [...new Set(children)].map(id => `"${nameOf.get(id)}"`).join(', ');
            return [{
                info: `actor "${nameOf.get(actorId)}" is directly associated with use case "${nameOf.get(useCaseId)}", which is generalized by ${names} — a generalized use case usually stands as an abstract use case; associate the actor with a concrete use case instead.`,
                id: relationKey(actorId, useCaseId),
            }];
        });
    })();

    /* 24 孤立元素：一条关系都不沾的参与者或用例，图里只是一颗孤零零的节点（只提醒，不拦图） */
    const linked = new Set(relations.flatMap(rel => [rel.from, rel.to]));
    const isolatedWarnings: ValidationIssue[] = !rules('isolated-element') ? [] : [
        ...actors.map(node => ({ id: node.id, label: node.label, what: 'actor' })),
        ...useCases.map(node => ({ id: node.id, label: node.label, what: 'use case' })),
    ].filter(one => !linked.has(one.id))
        .map(one => ({ info: `${one.what} "${one.label}" has no relation — connect it to the diagram or remove it.`, id: one.id }));

    Object.assign(input, { actors, useCases, relations });
    const spec = { ...input, actors, useCases, relations };
    return {
        spec,
        error,
        warnings: [...includeWarnings, ...generalizedWarnings, ...isolatedWarnings],
    };
}
