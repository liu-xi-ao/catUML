import { ruleSet, type RuleSet } from './ruleSettings.ts';
import type { ValidationIssue, ValidationOutcome } from './validation.ts';
import { foldedText, textWidth, edgeKey } from './utils.ts';
import * as v from 'valibot'

/** 关系六种：泛化/实现（空心三角）、组合/聚合（菱形）、关联、依赖（虚线箭头） */
export type ClassRelationKind = 'generalize' | 'implement' | 'compose' | 'aggregate' | 'assoc' | 'depend';

/** 可见性三档 → UML 记号 */
const MARKER: Record<string, string> = { public: '+', private: '-', protected: '#' };

/** 类名与成员共用一道闸：空白，以及会搅乱 id、XML 属性与成员语法的记号 */
const IDENT_FORBIDDEN = /[\s{}()"<>|:;,#\\]|[\u0000-\u001f]/;
/** 宽度上限：10 个汉字或 20 个字母——汉字记 2、其余记 1，折成同一根尺子 */
const IDENT_MAX_WIDTH = 20;
/** 标签/多重性里不许带的：引号会收掉多重性、冒号会截断关系标签 */
const LABEL_FORBIDDEN = /["\n\r]|[\u0000-\u001f]/;
/** 节点 id 的形状：不带空白与引号、尖括号、反斜杠、&；其余（汉字、点、冒号）都放行 */
const ID_OK = /^[^\s"<>&\\]+$/u;

/**
 * 名字兜底：剥掉渲染器认不了的字符、超宽截断，保证坏名字也能落进图里
 * @param text 折过空白的原名 @param fallback 剥空时的替身
 * @returns 能画的名字
 */
function renderableName(text: string, fallback: string): string {
    const cleaned = text.replace(new RegExp(IDENT_FORBIDDEN.source, 'g'), '');
    let out = '';
    let width = 0;
    for (const ch of cleaned) {
        const w = /[㐀-䶿一-鿿]/.test(ch) ? 3 : 1;
        if (width + w > IDENT_MAX_WIDTH) break;
        out += ch;
        width += w;
    }
    return out || fallback;
}

/**
 * 一段文本过闸：折空白后查空（结构必须）、查宽、查字符（后两条受规则开关控制）
 * @param raw 原文 @param what 点名用（错误里说清楚是谁不合格）
 * @param checks 宽度与字符这两条规则此刻开不开
 * @returns 合格带折好的正文；不合格带英文原因
 */
function textProblem(raw: unknown, what: string, checks: { length: boolean; chars: boolean }): { ok: true; text: string } | { ok: false; problem: string } {
    const text = foldedText(raw);
    if (!text) return { ok: false, problem: `${what} is empty` };
    if (checks.length && textWidth(text) > IDENT_MAX_WIDTH)
        return { ok: false, problem: `${what} "${text.slice(0, 20)}…" is too long — keep it to 10 Chinese characters or 20 letters` };
    if (checks.chars && IDENT_FORBIDDEN.test(text))
        return { ok: false, problem: `${what} "${text}" contains a forbidden character — whitespace or any of {}()"<>|:;,#\\` };
    return { ok: true, text };
}

/**
 * 一个类连同祖先的成员名：属性与方法同名同算（多重继承时两两比对的就是这份）
 * @param name 类名 @param byName 类名 → 类 @param parentMap 类名 → 父类表
 * @param seen 这一趟已走过的类（吃环）
 * @returns 成员名集合
 */
function allMemberNames(name: string, byName: Map<string, ClassItem>, parentMap: Map<string, string[]>,
    seen = new Set<string>()): Set<string> {
    if (seen.has(name)) return new Set();
    seen.add(name);
    const self = byName.get(name);
    const names = new Set(self ? [...(self.attributes ?? []).map(a => a.name), ...(self.methods ?? []).map(m => m.name)] : []);
    for (const parent of parentMap.get(name) ?? [])
        for (const member of allMemberNames(parent, byName, parentMap, seen)) names.add(member);
    return names;
}

/**
 * 在继承图上找一条绕回当前路径的边（DFS）
 * @param edges 边表：[起点, 终点]
 * @param twoWay 是否把边当无向边（反向也连；跳过来时的类，否则原路返回也算环）
 * @returns 环上的类名表（首尾同名）；无环为 null
 */
function findCycle(edges: [string, string][], twoWay: boolean): string[] | null {
    const neighbors = new Map<string, string[]>();
    const link = (from: string, to: string): void => { neighbors.set(from, [...(neighbors.get(from) ?? []), to]); };
    for (const [from, to] of edges) {
        link(from, to);
        if (twoWay) link(to, from);
    }

    /* 这趟走过的类记在 path 里，撞上 path 里的点就收下环；走完的类进 done，不再重走 */
    const done = new Set<string>();
    const path: string[] = [];
    /**
     * 从 name 出发找一条绕回当前路径的边
     * @param name 当前类 @param parent 来时的类（只有无向遍历要跳过）
     * @returns 环上的类名表；无环为 null
     */
    const walk = (name: string, parent: string | null): string[] | null => {
        path.push(name);
        for (const next of neighbors.get(name) ?? []) {
            if (twoWay && next === parent) continue;
            const at = path.indexOf(next);
            if (at >= 0) return [...path.slice(at), next];
            if (done.has(next)) continue;
            const cycle = walk(next, name);
            if (cycle) return cycle;
        }
        done.add(name);
        path.pop();
        return null;
    };

    for (const name of neighbors.keys()) {
        if (done.has(name)) continue;
        const cycle = walk(name, null);
        if (cycle) return cycle;
    }
    return null;
}

/**
 * 绕开当前类还能走到的那些邻居：同一类身上彼此又连得上的父类（或子类）算一组
 * @param neighbors 无向邻接表 @param members 这一侧的邻居表（父类或子类） @param from 起点邻居 @param blocked 当前类（整颗挖掉）
 * @returns 同一组里的邻居（含起点）
 */
function connectedNeighborGroup(neighbors: Map<string, Set<string>>, members: Map<string, boolean>, from: string, blocked: string): string[] {
    const group = [from];
    const seen = new Set([from, blocked]);
    const queue = [from];
    while (queue.length) {
        const at = queue.pop()!;
        for (const next of neighbors.get(at) ?? []) {
            if (seen.has(next)) continue;
            seen.add(next);
            if (members.has(next)) group.push(next);
            queue.push(next);
        }
    }
    return group;
}

/**
 * 一类的两侧邻居分组：父类看绕开它还能走通的，子类同理
 * @param members 这一侧的邻居表 @param neighbors 无向邻接表 @param node 当前类
 * @returns 每组邻居（至少两颗的组才收）
 */
function connectedNeighborGroups(members: Map<string, boolean>, neighbors: Map<string, Set<string>>, node: string): string[][] {
    const groups: string[][] = [];
    const grouped = new Set<string>();
    for (const start of members.keys()) {
        if (grouped.has(start)) continue;
        const group = connectedNeighborGroup(neighbors, members, start, node);
        for (const one of group) grouped.add(one);
        if (group.length >= 2) groups.push(group);
    }
    return groups;
}

/**
 * 泛化图的两张表：子类 →（父类 → 是否虚拟）、父类 →（子类 → 是否虚拟）。
 * 同一对重复出现时只有全虚拟才算虚拟
 * @param generalize 泛化关系表
 * @returns 两张表
 */
function generalizationTables(generalize: RelationItem[]): {
    parentsOf: Map<string, Map<string, boolean>>; childrenOf: Map<string, Map<string, boolean>>;
} {
    const parentsOf = new Map<string, Map<string, boolean>>();
    const childrenOf = new Map<string, Map<string, boolean>>();
    const record = (table: Map<string, Map<string, boolean>>, key: string, value: string, virtual: boolean): void => {
        const entries = table.get(key) ?? new Map<string, boolean>();
        entries.set(value, (entries.get(value) ?? true) && virtual);
        table.set(key, entries);
    };
    for (const relation of generalize) {
        record(parentsOf, relation.from, relation.to, relation.isVirtual === true);
        record(childrenOf, relation.to, relation.from, relation.isVirtual === true);
    }
    return { parentsOf, childrenOf };
}

/** @param generalize 泛化关系表 @returns 无向邻接表 */
function generalizationLinks(generalize: RelationItem[]): Map<string, Set<string>> {
    const neighbors = new Map<string, Set<string>>();
    for (const relation of generalize) {
        neighbors.set(relation.from, (neighbors.get(relation.from) ?? new Set()).add(relation.to));
        neighbors.set(relation.to, (neighbors.get(relation.to) ?? new Set()).add(relation.from));
    }
    return neighbors;
}

/**
 * 两个类之间的一条路（无向 BFS，绕开 blocked）
 * @param neighbors 无向邻接表 @param from 起点 @param to 终点 @param blocked 不让走的类
 * @returns 从 from 到 to 的类名表；走不通给 null
 */
function pathBetween(neighbors: Map<string, Set<string>>, from: string, to: string, blocked: string): string[] | null {
    const previous = new Map<string, string>();
    const seen = new Set([from, blocked]);
    const queue = [from];
    while (queue.length) {
        const at = queue.shift()!;
        for (const next of neighbors.get(at) ?? []) {
            if (seen.has(next)) continue;
            seen.add(next);
            previous.set(next, at);
            if (next === to) {
                const path = [to];
                for (let node = to; node !== from;) {
                    node = previous.get(node)!;
                    path.unshift(node);
                }
                return path;
            }
            queue.push(next);
        }
    }
    return null;
}

/**
 * 哪些泛化算「解掉了」：分叉处（出边）或汇合处（入边）同一组邻居全标了虚拟继承，
 * 这一组边就不再参与成环；只标一边不算——环还在。摘掉别的边之后某组可能才凑齐，所以摘到不再变为止
 * @param generalize 泛化关系表 @returns 解掉的泛化键（`子\u0000父`）
 */
function resolvedVirtualEdges(generalize: RelationItem[]): Set<string> {
    const { parentsOf, childrenOf } = generalizationTables(generalize);
    const resolved = new Set<string>();
    for (let changed = true; changed;) {
        changed = false;
        const neighbors = generalizationLinks(generalize.filter(relation => !resolved.has(`${relation.from}\u0000${relation.to}`)));
        /**
         * 这一侧整组标虚拟继承就记成解掉的
         * @param node 当前类 @param members 这一侧的邻居表 @param outgoing 这一组的边是不是从当前类出去
         * @returns 无
         */
        const settle = (node: string, members: Map<string, boolean> | undefined, outgoing: boolean): void => {
            if (!members || members.size < 2) return;
            for (const group of connectedNeighborGroups(members, neighbors, node)) {
                if (!group.every(one => members.get(one) === true)) continue;
                for (const one of group) {
                    const key = outgoing ? `${node}\u0000${one}` : `${one}\u0000${node}`;
                    if (resolved.has(key)) continue;
                    resolved.add(key);
                    changed = true;
                }
            }
        };
        for (const node of new Set([...parentsOf.keys(), ...childrenOf.keys()])) {
            settle(node, parentsOf.get(node), true);
            settle(node, childrenOf.get(node), false);
        }
    }
    return resolved;
}

/**
 * 环上报哪几条泛化要补虚拟继承：优先「正标着一半」的那组（用户正在标的一侧），
 * 都没标一半就优先汇合处（菱形里被重复继承的那一头）那一组，最后才看分叉处。
 * 一组里没标的边全报出来——一边只有一条虚拟时就是那一条，两边都没标就是那两条
 * @param cycle 环上的类名表（首尾同名） @param generalize 泛化关系表
 * @returns 该补虚拟继承的泛化（子 → 父）；找不到给空表
 */
function edgesNeedingVirtual(cycle: string[], generalize: RelationItem[]): { child: string; parent: string }[] {
    const { parentsOf, childrenOf } = generalizationTables(generalize);
    const neighbors = generalizationLinks(generalize);

    const candidates: { edges: { child: string; parent: string }[]; half: boolean; merge: boolean }[] = [];
    for (const node of new Set(cycle)) {
        /* 汇合看子类（入边），分叉看父类（出边）：两边任一组标全都算解掉 */
        const sides: { members: Map<string, boolean> | undefined; merge: boolean; edgeFor: (one: string) => { child: string; parent: string } }[] = [
            { members: childrenOf.get(node), merge: true, edgeFor: child => ({ child, parent: node }) },
            { members: parentsOf.get(node), merge: false, edgeFor: parent => ({ child: node, parent }) },
        ];
        for (const { members, merge, edgeFor } of sides) {
            if (!members || members.size < 2) continue;
            for (const group of connectedNeighborGroups(members, neighbors, node)) {
                const missing = group.filter(one => members.get(one) !== true);
                if (missing.length === 0) continue;
                candidates.push({ edges: missing.map(edgeFor), half: missing.length < group.length, merge });
            }
        }
    }

    return (candidates.find(one => one.half) ?? candidates.find(one => one.merge) ?? candidates[0])?.edges ?? [];
}

/**
 * 报错里那句修法：点名该补虚拟继承的泛化（一条或一组）
 * @param edges 要补的泛化（节点 id） @param nameOf id → 类名 @returns 英文修法
 */
function virtualFixText(edges: { child: string; parent: string }[], nameOf: Map<string, string>): string {
    const name = (id: string): string => nameOf.get(id) ?? id;
    if (edges.length === 0) return 'mark the generalizations at the fork as virtual';
    if (edges.length === 1) return `mark the generalization from "${name(edges[0]!.child)}" to "${name(edges[0]!.parent)}" as virtual`;
    return `mark the generalizations ${edges.map(edge => `from "${name(edge.child)}" to "${name(edge.parent)}"`).join(' and ')} as virtual`;
}

/**
 * 一对父类构成的菱形里哪几条泛化要补虚拟继承：父类之间有路就按那条路找汇合处/分叉处那一组，
 * 没有路（两个不相干的父类）就退而补子类出去的那几条
 * @param child 子类 @param left 一个父类 @param right 另一个父类
 * @param parents 子类的父类表（父类 → 是否虚拟） @param generalize 泛化关系表
 * @returns 该补虚拟继承的泛化
 */
function requiredFixForDiamond(child: string, left: string, right: string,
    parents: Map<string, boolean>, generalize: RelationItem[]): { child: string; parent: string }[] {
    const path = pathBetween(generalizationLinks(generalize), left, right, child);
    if (path) return edgesNeedingVirtual([child, ...path], generalize);
    return [left, right].filter(parent => parents.get(parent) !== true).map(parent => ({ child, parent }));
}

/**
 * 继承成环校验，两趟：
 * 1. 有向环——顺着泛化箭头能绕回自己，标什么都不是继承；
 * 2. 无向环——分叉处（出边）或汇合处（入边）同一组泛化全标虚拟继承才算解掉，解完还绕成圈就报。
 * @param relations 已对上 id 的关系表 @param nameOf id → 类名（报错里点名用）
 * @returns 第一处环的英文原因与要点亮的类；无环为 null
 */
function inheritCycleProblem(relations: RelationItem[], nameOf: Map<string, string>): ValidationIssue | null {
    const generalize = relations.filter(relation => relation.kind === 'generalize');
    const name = (id: string): string => nameOf.get(id) ?? id;

    const directed = findCycle(generalize.map(relation => [relation.from, relation.to] as [string, string]), false);
    if (directed) {
        const listed = directed.map(id => `"${name(id)}"`).join(' → ');
        return { info: `generalization contains a cycle: ${listed} — inheritance must not loop back on itself.`, id: edgeKey(directed[0]!, directed[1]!) };
    }

    const resolved = resolvedVirtualEdges(generalize);
    const remaining = generalize
        .filter(relation => !resolved.has(`${relation.from}\u0000${relation.to}`))
        .map(relation => [relation.from, relation.to] as [string, string]);
    const undirected = findCycle(remaining, true);
    if (undirected) {
        const listed = undirected.map(id => `"${name(id)}"`).join(' → ');
        const fix = edgesNeedingVirtual(undirected, generalize);
        return {
            info: `generalization forms an undirected cycle: ${listed} — the same ancestor is reachable along two inheritance paths; `
                + `${virtualFixText(fix, nameOf)}, or drop the redundant one.`,
            id: fix[0] ? edgeKey(fix[0].child, fix[0].parent) : edgeKey(undirected[0]!, undirected[1]!),
        };
    }
    return null;
}

/**
 * 多重继承校验：一个类同时继承多个父类时，这些父类（连各自继承来的成员）两两不许有同名属性或方法；
 * 菱形同一组泛化全标了虚拟继承就放行——分叉处或汇合处任一侧都算，与成环校验同一条口径。
 * @param classes 已消毒的类表 @param relations 已对上 id 的关系表 @param nameOf id → 类名（报错里点名用）
 * @returns 第一处冲突的英文原因与要点亮的类；无冲突为 null
 */
function multiInheritProblem(classes: ClassItem[], relations: RelationItem[],
    nameOf: Map<string, string>): ValidationIssue | null {
    const byName = new Map(classes.flatMap(entry => entry.id === undefined ? [] : [[entry.id, entry] as const]));
    const generalize = relations.filter(relation => relation.kind === 'generalize');
    const { parentsOf: parentFlags } = generalizationTables(generalize);
    const parentMap = new Map([...parentFlags].map(([child, flags]) => [child, [...flags.keys()]]));   // 给 allMemberNames 用
    const fullNeighbors = generalizationLinks(generalize);

    /* 摘掉整组都标了虚拟继承的边之后，两个父类不再相遇，就算这个菱形解掉了 */
    const resolved = resolvedVirtualEdges(generalize);
    const leftNeighbors = generalizationLinks(generalize.filter(relation => !resolved.has(`${relation.from}\u0000${relation.to}`)));

    /* 逐个子类查它同时继承的父类：两两取成员名交集，撞上一个就报——除非那头已经解掉 */
    for (const [child, flags] of parentFlags) {
        const parents = [...flags.keys()];
        if (parents.length < 2) continue;
        const names = parents.map(parent => allMemberNames(parent, byName, parentMap));
        for (let i = 0; i < parents.length; i++)
            for (let j = i + 1; j < parents.length; j++) {
                const left = parents[i]!, right = parents[j]!;
                const shared = [...names[i]!].find(member => names[j]!.has(member));
                if (!shared) continue;
                const bothVirtual = flags.get(left) === true && flags.get(right) === true;
                const metBefore = pathBetween(fullNeighbors, left, right, child) !== null;
                if (bothVirtual || (metBefore && pathBetween(leftNeighbors, left, right, child) === null)) continue;
                const fix = requiredFixForDiamond(child, left, right, flags, generalize);
                const name = (id: string): string => nameOf.get(id) ?? id;
                return {
                    info: `"${name(child)}" inherits both "${name(left)}" and "${name(right)}", which share the member name "${shared}" — ${virtualFixText(fix, nameOf)}.`,
                    id: fix[0] ? edgeKey(fix[0].child, fix[0].parent) : child,
                };
            }
    }
    return null;
}

/** 一个参数入参：名字必填、类型可空 */
type RawParam = { paramName: string; paramType?: string };
/** 一个成员读回来的中间形状：属性忽略 params，方法用它 */
type MemberDraft = { visibility: string; name: string; extra: string | null; params: RawParam[] | undefined };
/** 一仓成员的入参形状：属性只认 type，方法认 params / returnType */
type RawMember = {
    visibility: string; name: string; type?: string; params?: RawParam[];
    returnType?: string;
};

/**
 * 读一仓成员：名字过闸，坏成员跳过、坏类型/参数剥掉；返回能画的那份
 * @param rawList 参数原样 @param what 点名用 @param rules 规则开关 @param error 问题收集器
 * @param id 所属类的 id（成员问题点亮那颗类）
 * @returns 成员草稿
 */
function readMembers(rawList: RawMember[] | undefined,
    what: string, rules: RuleSet, error: ValidationIssue[], id: string): MemberDraft[] {
    if (rawList === undefined) return [];
    /* 09 成员：名字/类型宽 ≤20（汉字算 2）、禁用空白与 {}()"<>|:;,#\ 及控制字符 */
    const list: MemberDraft[] = [];
    for (const item of rawList) {
        let visibility = item.visibility;
        if (!(visibility in MARKER)) {
            error.push({ info: `${what} visibility must be public / private / protected, got '${String(item.visibility)}'.`, id });
            visibility = 'public';
        }
        const checked = textProblem(item.name, `${what} name`, { length: rules('member-length'), chars: rules('member-chars') });
        if (!checked.ok) error.push({ info: `${checked.problem}.`, id });
        const name = checked.ok ? checked.text : renderableName(foldedText(item.name), `${what === 'a method' ? 'method' : 'member'}${list.length + 1}`);
        if (!name) continue;

        let extra: string | null = null;
        const typeRaw = foldedText(item.type);
        const returnRaw = foldedText(item.returnType);
        if (typeRaw) {
            const type = textProblem(item.type, `${what} type`, { length: rules('member-length'), chars: rules('member-chars') });
            if (!type.ok) error.push({ info: `${type.problem}.`, id });
            extra = type.ok ? type.text : renderableName(typeRaw, 'type');
        } else if (returnRaw) {
            const returnType = textProblem(item.returnType, `${what} return type`, { length: rules('member-length'), chars: rules('member-chars') });
            if (!returnType.ok) error.push({ info: `${returnType.problem}.`, id });
            extra = returnType.ok ? returnType.text : renderableName(returnRaw, 'type');
        }
        list.push({ visibility: MARKER[visibility]!, name, extra, params: item.params });
    }
    return list;
}

/**
 * 方法参数过闸：paramName 与可空的 paramType 分别校验，坏名字清洗后照画
 * @param rawParams 参数原样 @param rules 规则开关 @param error 问题收集器 @param id 所属类的 id
 * @returns 合格参数表
 */
function readParams(rawParams: RawParam[] | undefined, rules: RuleSet, error: ValidationIssue[],
    id: string): RawParam[] {
    const params: RawParam[] = [];
    for (const p of rawParams ?? []) {
        const nameCheck = textProblem(p.paramName, 'a param name', { length: rules('member-length'), chars: rules('member-chars') });
        if (!nameCheck.ok) error.push({ info: `${nameCheck.problem}.`, id });
        const paramName = nameCheck.ok ? nameCheck.text : renderableName(foldedText(p.paramName), '');
        const typeRaw = foldedText(p.paramType);
        let paramType: string | undefined;
        if (typeRaw) {
            const typeCheck = textProblem(p.paramType, 'a param type', { length: rules('member-length'), chars: rules('member-chars') });
            if (!typeCheck.ok) error.push({ info: `${typeCheck.problem}.`, id });
            paramType = typeCheck.ok ? typeCheck.text : renderableName(typeRaw, 'type');
        }
        if (!paramName && !paramType) continue;
        params.push({ paramName, ...(paramType === undefined ? {} : { paramType }) });
    }
    return params;
}

const InputSchema = v.strictObject({
    kind: v.picklist(['class']),
    title: v.exactOptional(v.string()),
    classes: v.exactOptional(v.array(v.strictObject({
        id: v.exactOptional(v.string()),
        name: v.string(),
        type: v.exactOptional(v.string()),
        attributes: v.exactOptional(v.array(v.strictObject({
            visibility: v.string(),
            name: v.string(),
            type: v.exactOptional(v.string())
        }))),
        methods: v.exactOptional(v.array(v.strictObject({
            visibility: v.string(),
            name: v.string(),
            params: v.exactOptional(v.array(
                v.strictObject({
                    paramName: v.string(),
                    paramType: v.exactOptional(v.string()),
                }),
            )),
            returnType: v.exactOptional(v.string()),
        }))),
        evidence: v.exactOptional(v.string()),
    }))),
    relations: v.exactOptional(v.array(v.strictObject({
        from: v.string(),
        to: v.string(),
        kind: v.string(),
        label: v.exactOptional(v.string()),
        fromMult: v.exactOptional(v.string()),
        toMult: v.exactOptional(v.string()),
        isVirtual: v.exactOptional(v.boolean()),
        evidence: v.exactOptional(v.string()),
    }))),
});

export type ClassSchema = v.InferOutput<typeof InputSchema>
type ClassItem = NonNullable<ClassSchema['classes']>[number];
type RelationItem = NonNullable<ClassSchema['relations']>[number];

/**
 * @param raw 工具参数原样（运行时才知道长什么样）
 * @returns 清洗后的 spec 与两份问题表
 */
export function classValidation(raw: unknown): ValidationOutcome<ClassSchema> {
    const rules = ruleSet('class');

    /* 00 入参是 JSON 对象：数组、null 与标量都不是一张图 */
    const result = v.safeParse(InputSchema, raw)
    if (!result.success) {
        return {
            spec: null,
            error: [{ info: JSON.stringify(v.flatten(result.issues)), id: null }],
            warnings: [],
        };
    }
    const input = result.output;
    let validInput = structuredClone(input)

    const error: ValidationIssue[] = [];
    const warnings: ValidationIssue[] = [];

    const classes: ClassItem[] = [];
    const seen = new Set<string>();
    /** 名字 → 至今出现过的那几颗是否都靠唯一 id 认人（都是就允许重名） */
    const explicitNames = new Map<string, boolean>();
    const usedIds = new Set<string>();
    /** 原入参里的 id / 名字 → 节点 id：关系按节点 id 认，老源按类名兜底 */
    const idOf = new Map<string, string>();
    for (const [index, item] of (input.classes ?? []).entries()) {
        const wanted = foldedText(item.id);
        const idHint = wanted && ID_OK.test(wanted) ? wanted : null;
        const original = foldedText(item.name);

        /* 01 类名非空 */
        if (!original) {
            error.push({ info: 'a class name is empty', id: idHint });
            continue;
        }
        /* 02–03 类名：宽 ≤20（汉字算 2）、禁用空白与 {}()"<>|:;,#\ 及控制字符 */
        const checked = textProblem(item.name, 'a class name', { length: rules('name-length'), chars: rules('name-chars') });
        if (!checked.ok) error.push({ info: `${checked.problem}.`, id: idHint });
        const name = checked.ok ? checked.text : renderableName(original, `class${classes.length + 1}`);

        /* 04 类 id：模型给的合格且未占用就用；缺失（老源）静默补 C1/C2…，写坏了或撞了就报一句再补 */
        const explicit = Boolean(wanted && ID_OK.test(wanted) && !usedIds.has(wanted) && !idOf.has(wanted));
        let id = explicit ? wanted : '';
        if (wanted && !id) {
            error.push({
                info: ID_OK.test(wanted)
                    ? `duplicate class id "${wanted}" — ids must be unique and must not repeat a class name.`
                    : `class id "${wanted}" must not contain whitespace, quotes, < > & or \\.`,
                id: ID_OK.test(wanted) ? wanted : null,
            });
        }
        if (!id) {
            let n = index + 1;
            while (usedIds.has(`C${n}`) || idOf.has(`C${n}`)) n++;
            id = `C${n}`;
        }
        usedIds.add(id);
        idOf.set(id, id);
        if (!idOf.has(original)) idOf.set(original, id);
        if (!idOf.has(name)) idOf.set(name, id);

        /* 05 名字重复照画：两颗都靠唯一 id 认人就不算错，还有谁靠名字认人才报一句 */
        if (seen.has(name) && !(explicitNames.get(name) === true && explicit))
            error.push({ info: `duplicate class name "${name}" — give both nodes their own id and keep them apart.`, id });
        seen.add(name);
        explicitNames.set(name, (explicitNames.get(name) ?? true) && explicit);

        /* 06 type 只能是 class / interface */
        let type: 'class' | 'interface' = 'class';
        if (item.type !== undefined && item.type !== 'class' && item.type !== 'interface') {
            error.push({ info: `type must be 'class' or 'interface', got '${String(item.type)}'.`, id });
        } else if (item.type === 'interface') {
            type = 'interface';
        }

        /* 07 属性与方法：成员问题都点亮这颗类 */
        const attributes = readMembers(item.attributes, 'an attribute', rules, error, id);
        const methods = readMembers(item.methods, 'a method', rules, error, id);
        classes.push({
            id, name, type,
            attributes: attributes.map(a => ({ visibility: a.visibility, name: a.name, ...(a.extra === null ? {} : { type: a.extra }) })),
            methods: methods.map(m => ({
                visibility: m.visibility, name: m.name,
                params: readParams(m.params, rules, error, id),
                ...(m.extra === null ? {} : { returnType: m.extra }),
            })),
        });
    }
    validInput.classes &&= classes

    const KINDS = ['generalize', 'implement', 'compose', 'aggregate', 'assoc', 'depend'] as const;
    const isRelationKind = (kind: string): kind is ClassRelationKind => KINDS.some(one => one === kind);
    const named = classes.flatMap(c => c.id === undefined ? [] : [[c.id, c] as const]);
    const typeOf = new Map(named.map(([id, c]) => [id, c.type ?? 'class']));
    const nameOf = new Map(named.map(([id, c]) => [id, c.name]));
    /* 一对类只留一种关系：再报一条就是同一对之间并行两根线，图读不出来 */
    const pairs = new Set<string>();
    const relations: RelationItem[] = [];
    for (const item of input.relations ?? []) {
        const from = idOf.get(foldedText(item.from)), to = idOf.get(foldedText(item.to));

        /* 08 两端认得 */
        if (!from || !to) {
            const missing = !from ? foldedText(item.from) : foldedText(item.to);
            error.push({ info: `relations refers to unknown class "${missing}". Known: ${[...seen].join(', ')}.`, id: from ?? to ?? null });
            continue;
        }
        const id = edgeKey(from, to);

        /* 09 kind 只能是 generalize / implement / compose / aggregate / assoc / depend */
        if (!isRelationKind(item.kind)) {
            error.push({ info: `relations kind must be one of ${KINDS.join(' / ')}, got '${String(item.kind)}'.`, id });
            continue;
        }

        /* 10–11 语义护栏：继承只在同类之间、类与接口之间只能实现——画错一头仍照画，问题照报 */
        const fromName = nameOf.get(from)!, toName = nameOf.get(to)!;
        const fromType = typeOf.get(from), toType = typeOf.get(to);
        if (rules('relation-semantics') && item.kind === 'generalize' && fromType !== toType)
            error.push({ info: `generalize only joins two classes or two interfaces — "${fromName}" is a ${fromType} and "${toName}" is a ${toType}.`, id });
        if (rules('class-interface-implement')) {
            if (item.kind === 'implement' && toType !== 'interface')
                error.push({ info: `implement must point at an interface, but "${toName}" is a class.`, id });
            /* 跨类与接口的继承已由上面那条管，这里只报其余画错的关系 */
            else if (fromType !== toType && item.kind !== 'implement' && item.kind !== 'generalize')
                error.push({ info: `a class and an interface can only be linked by implement — "${fromName}" → "${toName}" is ${item.kind}.`, id });
        }

        /* 17 方向反着报也算同一对：正反各一条同样是两根线 */
        const pair = from < to ? `${from}\u0000${to}` : `${to}\u0000${from}`;
        /* 重复的一对也照画，只报错——手改区要从图上把这条重复线认出来 */
        if (rules('relation-pair') && pairs.has(pair))
            error.push({ info: `"${fromName}" and "${toName}" already have a relation — keep one per pair.`, id });
        pairs.add(pair);

        /* 13 关系标签：不许引号与控制字符 */
        let label = foldedText(item.label) || null;
        if (rules('label-chars') && label && LABEL_FORBIDDEN.test(label)) {
            error.push({ info: `relations label "${label}" contains a forbidden character.`, id });
            label = label.replace(/["\n\r]/g, ' ').trim() || null;
        }
        /* 14 两端多重性：不许引号与控制字符 */
        const mult = (rawMult: string | undefined): string | null => {
            const text = foldedText(rawMult) || null;
            if (!text || !rules('mult-chars') || !LABEL_FORBIDDEN.test(text)) return text;
            error.push({ info: `a multiplicity "${text}" contains a forbidden character.`, id });
            return text.replace(/["\n\r]/g, ' ').trim() || null;
        };
        const fromMult = mult(item.fromMult), toMult = mult(item.toMult);
        relations.push({
            from, to, kind: item.kind, isVirtual: item.isVirtual === true,
            ...(label === null ? {} : { label }),
            ...(fromMult === null ? {} : { fromMult }),
            ...(toMult === null ? {} : { toMult }),
        });
    }
    validInput.relations &&= relations;

    /* 20 继承成环与 21 多重继承：图照画，问题照报（布局算法吃得下环） */
    if (rules('inherit-cycle')) {
        const cycle = inheritCycleProblem(relations, nameOf);
        if (cycle) error.push(cycle);
    }
    if (rules('multi-inherit')) {
        const conflict = multiInheritProblem(classes, relations, nameOf);
        if (conflict) error.push(conflict);
    }

    const spec = { ...validInput, classes, relations };

    /* 24 孤立元素：一条关系都不沾的类或接口，图里只是一颗孤零零的框（只提醒，不拦图） */
    const linked = new Set(relations.flatMap(relation => [relation.from, relation.to]));
    if (rules('isolated-class'))
        for (const one of classes) {
            if (one.id === undefined || linked.has(one.id)) continue;
            warnings.push({
                info: `${one.type === 'interface' ? 'interface' : 'class'} "${one.name}" has no relation — connect it to the diagram or remove it.`,
                id: one.id,
            });
        }

    return { spec, error, warnings };
}
