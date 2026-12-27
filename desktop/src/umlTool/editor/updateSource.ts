/*
 * 手改图的源 JSON 更新：每个函数对应一类语义操作，就地改 .xiao 里那份入参 JSON 的对应字段，
 * 其它字段（evidence、额外键、旧格式）原样保留；拖动位置、折线、框偏移等纯视觉操作不经过这里。
 */
import type { ClassDiagramModel, ClassDraft, ClassNode, EdgeDraft } from './classEditor.ts';
import type { EditModel } from './activityEditor.ts';
import type { ManualDiagram, ManualNode } from './usecaseEditor.ts';
import type { SequenceModel } from './sequenceEditor.ts';
import { memberSpec } from './manualCheck.ts';
import type { ErCardinality } from '../validation/erValidation.ts';

type Rec = Record<string, unknown>;

/** @param v 任意值 @returns 对象（数组与 null 不算） */
const asRec = (v: unknown): Rec | null =>
    typeof v === 'object' && v !== null && !Array.isArray(v) ? v as Rec : null;

/** @param v 任意值 @returns 数组；不是数组给空表 */
const arrOf = (v: unknown): unknown[] => Array.isArray(v) ? v : [];

/** @param input 旧源 @param patch 要盖上去的字段 @returns 新源（旧源非对象时按空对象起底） */
const rebase = (input: unknown, patch: Rec): unknown => ({ ...(asRec(input) ?? {}), ...patch });

/** @param input 源 JSON @returns 顶层对象；坏源给空对象（不在这里修坏源） */
const topOf = (input: unknown): Rec => asRec(input) ?? {};

/* ---------------- 类图 ---------------- */

/** @param input 源 @param id 模型里的类 id @param oldName 改前类名 @returns 旧条目下标；找不到 -1 */
function classIndex(input: unknown, id: string, oldName?: string): number {
    const classes = arrOf(topOf(input).classes).map(asRec);
    let index = classes.findIndex(one => one?.id === id);
    if (index < 0 && oldName !== undefined) index = classes.findIndex(one => one?.name === oldName);
    if (index < 0 && oldName === undefined) index = classes.findIndex(one => one?.name === id);
    return index;
}

/** @param draft 设置弹窗草稿 @returns 源里的 attributes / methods 两份 */
function classMemberLists(draft: ClassDraft): { attributes: unknown[]; methods: unknown[] } {
    const isMethod = (m: { text: string }): boolean => m.text.includes('(');
    return {
        attributes: draft.members.filter(m => !isMethod(m)).map(memberSpec),
        methods: draft.members.filter(isMethod).map(memberSpec),
    };
}

/** @param before 模型 @param end 源里的端点（id 或类名） @returns 对应的模型类 id */
function classResolveEnd(before: ClassDiagramModel, end: unknown): string {
    const text = String(end ?? '');
    const hit = before.classes.find(one => one.id === text || one.name === text);
    return hit?.id ?? text;
}

/** @param before 模型 @param edgeIndex 模型里的关系下标 @returns 源 relations 里的下标；找不到 -1 */
function classRelationIndex(input: unknown, before: ClassDiagramModel, edgeIndex: number): number {
    const edge = before.edges[edgeIndex];
    if (!edge) return -1;
    const relations = arrOf(topOf(input).relations).map(asRec);
    return relations.findIndex(one => !!one && String(one.kind ?? '') === edge.kind
        && classResolveEnd(before, one.from) === edge.a && classResolveEnd(before, one.to) === edge.b);
}

/** @param input 源 @param oldName 改前类名 @param newName 新类名 @returns 关系端点里写的是旧类名的改成新类名 */
function classRenameRelationEnds(input: unknown, oldName: string, newName: string): unknown {
    const relations = arrOf(topOf(input).relations).map(entry => {
        const one = asRec(entry);
        if (!one) return entry;
        return {
            ...one,
            from: one.from === oldName ? newName : one.from,
            to: one.to === oldName ? newName : one.to,
        };
    });
    return rebase(input, { relations });
}

/** @param input 源 @param title 标题 @returns 改了标题的新源 */
export function classSetTitle(input: unknown, title: string): unknown {
    return title ? rebase(input, { title }) : input;
}

/** @param input 源 @param id 类 id @param oldName 改前名 @param newName 新名 @returns 新源 */
export function classRename(input: unknown, id: string, oldName: string, newName: string): unknown {
    const classes = arrOf(topOf(input).classes).map(asRec);
    const index = classIndex(input, id, oldName);
    if (index < 0) return input;
    classes[index] = { ...classes[index], name: newName };
    return classRenameRelationEnds(rebase(input, { classes }), oldName, newName);
}

/** @param input 源 @param id 类 id @param oldName 改前名 @param draft 设置弹窗草稿 @returns 新源 */
export function classApplyDraft(input: unknown, id: string, oldName: string, draft: ClassDraft): unknown {
    const classes = arrOf(topOf(input).classes).map(asRec);
    const index = classIndex(input, id, oldName);
    if (index < 0) return input;
    const oldEntryName = typeof classes[index]?.name === 'string' ? classes[index]!.name as string : oldName;
    classes[index] = {
        ...classes[index], id: classes[index]?.id ?? id,
        name: draft.name, type: draft.kind, ...classMemberLists(draft),
    };
    const next = rebase(input, { classes });
    return oldEntryName !== draft.name ? classRenameRelationEnds(next, oldEntryName, draft.name) : next;
}

/** @param input 源 @param node 新类（模型里最后那颗） @returns 新源 */
export function classAdd(input: unknown, node: ClassNode): unknown {
    return rebase(input, {
        classes: [...arrOf(topOf(input).classes), { id: node.id, name: node.name, type: node.kind, attributes: [], methods: [] }],
    });
}

/** @param input 源 @param id 类 id @param oldName 改前名 @returns 新源（连着这个类的关系一并摘掉） */
export function classRemove(input: unknown, id: string, oldName: string): unknown {
    const classes = arrOf(topOf(input).classes).map(asRec);
    const index = classIndex(input, id, oldName);
    if (index < 0) return input;
    const gone = classes[index];
    const ends = new Set([id, oldName, String(gone?.name ?? '')]);
    classes.splice(index, 1);
    const relations = arrOf(topOf(input).relations).map(asRec)
        .filter(one => !one || (!ends.has(String(one.from ?? '')) && !ends.has(String(one.to ?? ''))));
    return rebase(input, { classes, relations });
}

/** @param input 源 @param edge 新关系（模型里最后那条） @returns 新源 */
export function classAddRelation(input: unknown, edge: { a: string; b: string; kind: string }): unknown {
    return rebase(input, {
        relations: [...arrOf(topOf(input).relations), { from: edge.a, to: edge.b, kind: edge.kind }],
    });
}

/** @param input 源 @param before 改前模型 @param index 要删的关系下标 @returns 新源 */
export function classRemoveRelation(input: unknown, before: ClassDiagramModel, index: number): unknown {
    const at = classRelationIndex(input, before, index);
    if (at < 0) return input;
    const relations = arrOf(topOf(input).relations).map(asRec);
    relations.splice(at, 1);
    return rebase(input, { relations });
}

/** @param input 源 @param before 改前模型 @param index 关系下标 @param draft 关系弹窗草稿 @returns 新源 */
export function classApplyEdgeDraft(input: unknown, before: ClassDiagramModel, index: number, draft: EdgeDraft): unknown {
    const at = classRelationIndex(input, before, index);
    if (at < 0) return input;
    const relations = arrOf(topOf(input).relations).map(asRec);
    const one: Rec = { ...relations[at], kind: draft.kind };
    for (const [key, value] of [['label', draft.label], ['fromMult', draft.fromMult], ['toMult', draft.toMult]] as const) {
        if (value.trim() === '') delete one[key];
        else one[key] = value.trim();
    }
    if (draft.kind === 'generalize' && draft.virtual) one.isVirtual = true;
    else delete one.isVirtual;
    relations[at] = one;
    return rebase(input, { relations });
}

/* ---------------- 用例图 / ER 图 ---------------- */

/** @param model 模型 @returns 是不是 ER 图 */
const isErModel = (model: ManualDiagram): boolean =>
    model.nodes.some(n => n.kind === 'entity' || n.kind === 'relation');

/** @param entry 源里一项（字符串或 {id,label}） @returns 标签 */
const labelOfEntry = (entry: unknown): string | null => {
    if (typeof entry === 'string') return entry;
    const one = asRec(entry);
    return typeof one?.label === 'string' ? one.label : null;
};

/** @param list 源里的一份名单 @param id 模型节点 id @param oldLabel 改前标签 @returns 条目下标；找不到 -1 */
function useCaseItemIndex(list: unknown[], id: string, oldLabel: string): number {
    const byId = list.findIndex(entry => asRec(entry)?.id === id);
    if (byId >= 0) return byId;
    const byLabel = list.findIndex(entry => labelOfEntry(entry) === oldLabel);
    if (byLabel >= 0) return byLabel;
    return list.findIndex(entry => entry === id);
}

/** @param list 源里名单 @param index 条目下标 @param label 新标签 @returns 保留原格式的新名单 */
function relabelEntry(list: unknown[], index: number, label: string): unknown[] {
    return list.map((entry, i) => {
        if (i !== index) return entry;
        return typeof entry === 'string' ? label : { ...(asRec(entry) ?? {}), label };
    });
}

/** @param input 源 @param model 模型 @param id 节点 id @returns 节点在源里的引用：有 id 用 id，老源用标签 */
function useCaseRef(input: unknown, model: ManualDiagram, id: string): string {
    const node = model.nodes.find(one => one.id === id);
    if (!node) return id;
    if (node.kind === 'actor' || node.kind === 'usecase') {
        const list = arrOf(topOf(input)[node.kind === 'actor' ? 'actors' : 'useCases']);
        const at = useCaseItemIndex(list, id, node.label);
        const entry = list[at];
        const entryId = asRec(entry)?.id;
        return typeof entryId === 'string' ? entryId : node.label;
    }
    return id;
}

/** @param input 源 @param rawEnd 源里的关系端点 @param model 模型 @returns 模型里的节点 id */
function useCaseEndToModel(input: unknown, rawEnd: unknown, model: ManualDiagram): string {
    const text = String(rawEnd ?? '');
    const direct = model.nodes.find(one => one.id === text);
    if (direct) return direct.id;
    const table = new Map<string, string>();
    for (const list of [arrOf(topOf(input).actors), arrOf(topOf(input).useCases)]) {
        for (const entry of list) {
            const label = labelOfEntry(entry);
            const id = asRec(entry)?.id;
            if (typeof id === 'string') table.set(id, label ?? id);
            if (label) table.set(label, label);
        }
    }
    const label = table.get(text) ?? text;
    const hit = model.nodes.find(one => one.label === label && one.kind !== 'title');
    return hit?.id ?? text;
}

/** @param input 源 @param title 标题 @returns 新源 */
export function useCaseSetTitle(input: unknown, title: string): unknown {
    return title ? rebase(input, { title }) : input;
}

/** @param before 模型 @param nodeId 节点 id @returns 与它相连的邻居节点 id */
const nodeNeighboursOf = (model: ManualDiagram, nodeId: string): string[] =>
    model.edges.flatMap(edge => edge.a === nodeId ? [edge.b] : edge.b === nodeId ? [edge.a] : []);

/** @param input 源 @param before 改前模型 @param nodeId 节点 id @param newLabel 新文字 @returns 新源 */
export function useCaseRenameNode(input: unknown, before: ManualDiagram, nodeId: string, newLabel: string): unknown {
    const node = before.nodes.find(one => one.id === nodeId);
    if (!node) return input;
    const oldLabel = node.label;
    if (node.kind === 'title') return useCaseSetTitle(input, newLabel);
    const top = topOf(input);

    if (isErModel(before)) {
        if (node.kind === 'entity') {
            /* 关系两端写的是实体 id，改标签不用动关系 */
            const entities = arrOf(top.entities);
            const at = entities.findIndex(entry => labelOfEntry(entry) === oldLabel);
            const nextEntities = at >= 0
                ? entities.map((entry, i) => i === at ? { ...(asRec(entry) ?? {}), label: newLabel } : entry)
                : entities;
            return rebase(input, { entities: nextEntities });
        }
        if (node.kind === 'relation') {
            const relations = arrOf(top.relations).map(entry => {
                const one = asRec(entry);
                return one && one.label === oldLabel ? { ...one, label: newLabel } : entry;
            });
            return rebase(input, { relations });
        }
        /* ER 的属性椭圆：改挂了它的实体 / 关系条目里的 attributes */
        const ownerId = nodeNeighboursOf(before, nodeId).find(id => {
            const kind = before.nodes.find(one => one.id === id)?.kind;
            return kind === 'entity' || kind === 'relation';
        });
        const owner = ownerId ? before.nodes.find(one => one.id === ownerId) : undefined;
        if (!owner) return input;
        if (owner.kind === 'entity') {
            const entities = arrOf(top.entities).map(entry => {
                const one = asRec(entry);
                if (!one || one.label !== owner.label) return entry;
                return { ...one, attributes: arrOf(one.attributes).map(attr => attr === oldLabel ? newLabel : attr) };
            });
            return rebase(input, { entities });
        }
        const relations = arrOf(top.relations).map(entry => {
            const one = asRec(entry);
            if (!one || one.label !== owner.label) return entry;
            return { ...one, attributes: arrOf(one.attributes).map(attr => attr === oldLabel ? newLabel : attr) };
        });
        return rebase(input, { relations });
    }

    /* 用例图：演员 / 用例各归各的名单，关系端点里若写的是老标签一并换掉 */
    const list = arrOf(node.kind === 'actor' ? top.actors : top.useCases);
    const at = useCaseItemIndex(list, nodeId, oldLabel);
    const nextList = at >= 0 ? relabelEntry(list, at, newLabel) : list;
    const relations = arrOf(top.relations).map(entry => {
        const one = asRec(entry);
        if (!one) return entry;
        return {
            ...one,
            from: one.from === oldLabel ? newLabel : one.from,
            to: one.to === oldLabel ? newLabel : one.to,
        };
    });
    return rebase(input, node.kind === 'actor' ? { actors: nextList, relations } : { useCases: nextList, relations });
}

/** @param entities 源里的实体名单 @returns 实体标签 → 实体 id（标签不重名，关系两端写 id） */
function erEntityIdByLabel(entities: unknown[]): Map<string, string> {
    const map = new Map<string, string>();
    for (const entry of entities) {
        const label = labelOfEntry(entry);
        const id = asRec(entry)?.id;
        if (label && typeof id === 'string') map.set(label, id);
    }
    return map;
}

/** @param entities 源里的实体名单 @returns 不与现有 id 重复的新实体 id */
function nextErEntityId(entities: unknown[]): string {
    const ids = new Set(entities.map(entry => asRec(entry)?.id).filter((id): id is string => typeof id === 'string'));
    let n = entities.length + 1;
    while (ids.has(`E${n}`)) n++;
    return `E${n}`;
}

/**
 * 把一条 ER 关系条目按模型里的关系菱形及其两端重写（关系在 ER 图里是图推出来的，改一条边就更新这一条）
 * @param input 源 @param after 改后模型 @param relationId 关系节点 id @returns 新源
 */
function erSyncRelation(input: unknown, after: ManualDiagram, relationId: string): unknown {
    const top = topOf(input);
    const relation = after.nodes.find(one => one.id === relationId && one.kind === 'relation');
    if (!relation) return input;
    const nodeOf = new Map(after.nodes.map(one => [one.id, one]));
    const entityEnds: { label: string; tag: string }[] = [];
    const attributes: string[] = [];
    for (const edge of after.edges) {
        if (edge.a !== relationId && edge.b !== relationId) continue;
        const other = nodeOf.get(edge.a === relationId ? edge.b : edge.a);
        if (!other) continue;
        if (other.kind === 'entity') entityEnds.push({ label: other.label, tag: edge.label });
        else if (other.kind === 'usecase') attributes.push(other.label);
    }

    const relations = arrOf(top.relations);
    const previousAt = relations.findIndex(entry => asRec(entry)?.label === relation.label);
    const previous = previousAt >= 0 ? asRec(relations[previousAt]) ?? {} : {};
    if (entityEnds.length !== 2) {
        if (previousAt < 0) return input;
        const next = relations.filter((_, i) => i !== previousAt);
        return rebase(input, { relations: next });
    }
    const tags = entityEnds.map(one => one.tag.trim().toUpperCase()).sort().join('|');
    const fallback = '1:N';
    const cardinality: ErCardinality = tags === '1|1' ? '1:1'
        : tags === 'M|N' ? 'N:M'
        : tags === '1|N' ? (previous.cardinality === 'N:1' || previous.cardinality === '1:N' ? previous.cardinality : '1:N')
        : (['1:1', '1:N', 'N:1', 'N:M'] as string[]).includes(String(previous.cardinality)) ? previous.cardinality as ErCardinality : fallback;
    const entityIdByLabel = erEntityIdByLabel(arrOf(top.entities));
    const entry: Rec = {
        ...previous, label: relation.label,
        entities: entityEnds.map(one => entityIdByLabel.get(one.label) ?? one.label),
        cardinality,
        ...(attributes.length > 0 ? { attributes } : previous.attributes ? { attributes } : {}),
    };
    if (attributes.length === 0) delete entry.attributes;
    const next = previousAt >= 0
        ? relations.map((one, i) => i === previousAt ? entry : one)
        : [...relations, entry];
    return rebase(input, { relations: next });
}

/**
 * ER 图局部同步：把受影响的实体属性表与关系条目按改后模型重算这一小块，其它条目原样留着
 * @param input 源 @param after 改后模型 @param nodeIds 受影响的节点 id @returns 新源
 */
function erSyncNodes(input: unknown, after: ManualDiagram, nodeIds: string[]): unknown {
    let next = input;
    const nodeOf = new Map(after.nodes.map(one => [one.id, one]));
    const affected = new Set(nodeIds);
    for (const nodeId of affected) {
        const node = nodeOf.get(nodeId);
        if (node?.kind === 'relation') next = erSyncRelation(next, after, nodeId);
    }
    const entities = arrOf(topOf(next).entities);
    let changedEntities = false;
    const nextEntities = entities.map(entry => {
        const one = asRec(entry);
        if (!one) return entry;
        const owner = after.nodes.find(n => n.kind === 'entity' && n.label === one.label);
        if (!owner || !affected.has(owner.id)) return entry;
        const attrs = nodeNeighboursOf(after, owner.id)
            .map(id => nodeOf.get(id))
            .filter((n): n is ManualNode => n?.kind === 'usecase')
            .map(n => n.label);
        changedEntities = true;
        return { ...one, attributes: attrs };
    });
    if (changedEntities) next = rebase(next, { entities: nextEntities });
    return next;
}

/** @param input 源 @param after 改后模型 @param node 新加节点 @returns 新源 */
export function useCaseAddNode(input: unknown, after: ManualDiagram, node: ManualNode): unknown {
    void after;
    const top = topOf(input);
    if (isErModel(after)) {
        /* ER 只把实体/属性椭圆写进源：关系菱形与属性要等连线后由 erSyncNodes 落进去 */
        if (node.kind === 'entity') {
            const entities = arrOf(top.entities);
            return rebase(input, { entities: [...entities, { id: nextErEntityId(entities), label: node.label, attributes: [] }] });
        }
        return input;
    }
    const key = node.kind === 'actor' ? 'actors' : 'useCases';
    return rebase(input, { [key]: [...arrOf(top[key]), { id: node.id, label: node.label }] });
}

/** @param input 源 @param before 改前模型 @param after 改后模型 @param nodeId 删掉的节点 id @returns 新源 */
export function useCaseRemoveNode(input: unknown, before: ManualDiagram, after: ManualDiagram, nodeId: string): unknown {
    void after;
    const node = before.nodes.find(one => one.id === nodeId);
    if (!node) return input;
    const top = topOf(input);
    if (isErModel(before)) {
        if (node.kind === 'entity') {
            const entities = arrOf(top.entities);
            const removedId = erEntityIdByLabel(entities).get(node.label);
            const relations = arrOf(top.relations).filter(entry => {
                const one = asRec(entry);
                return !one || !removedId || !arrOf(one.entities).includes(removedId);
            });
            return rebase(input, { entities: entities.filter(entry => labelOfEntry(entry) !== node.label), relations });
        }
        if (node.kind === 'relation') {
            const relations = arrOf(top.relations).filter(entry => asRec(entry)?.label !== node.label);
            return rebase(input, { relations });
        }
        /* 属性椭圆被删：从挂了它的实体/关系里摘掉 */
        const ownerId = nodeNeighboursOf(before, nodeId).find(id => {
            const kind = before.nodes.find(one => one.id === id)?.kind;
            return kind === 'entity' || kind === 'relation';
        });
        const owner = ownerId ? before.nodes.find(one => one.id === ownerId) : undefined;
        if (!owner) return input;
        if (owner.kind === 'entity') {
            const entities = arrOf(top.entities).map(entry => {
                const one = asRec(entry);
                return one && one.label === owner.label
                    ? { ...one, attributes: arrOf(one.attributes).filter(attr => attr !== node.label) } : entry;
            });
            return rebase(input, { entities });
        }
        const relations = arrOf(top.relations).map(entry => {
            const one = asRec(entry);
            return one && one.label === owner.label
                ? { ...one, attributes: arrOf(one.attributes).filter(attr => attr !== node.label) } : entry;
        });
        return rebase(input, { relations });
    }
    const key = node.kind === 'actor' ? 'actors' : 'useCases';
    const list = arrOf(top[key]).filter(entry => labelOfEntry(entry) !== node.label && asRec(entry)?.id !== nodeId);
    const relations = arrOf(top.relations).filter(entry => {
        const one = asRec(entry);
        return !one || (one.from !== node.label && one.to !== node.label && one.from !== nodeId && one.to !== nodeId);
    });
    return rebase(input, { [key]: list, relations });
}

/** @param input 源 @param before 改前模型 @param after 改后模型 @param index 模型里新线的下标 @returns 新源 */
export function useCaseAddEdge(input: unknown, before: ManualDiagram, after: ManualDiagram, index: number): unknown {
    void before;
    const edge = after.edges[index];
    if (!edge) return input;
    if (isErModel(after)) return erSyncNodes(input, after, [edge.a, edge.b]);
    const kind = edge.kind === 'generalize' ? 'generalize'
        : edge.kind === 'dashed' ? (/extend/i.test(edge.label) ? 'extend' : 'include') : 'assoc';
    return rebase(input, {
        relations: [...arrOf(topOf(input).relations), {
            from: useCaseRef(input, after, edge.a), to: useCaseRef(input, after, edge.b), kind,
        }],
    });
}

/** @param input 源 @param before 改前模型 @param after 改后模型 @param index 删掉的线下标 @returns 新源 */
export function useCaseRemoveEdge(input: unknown, before: ManualDiagram, after: ManualDiagram, index: number): unknown {
    void after;
    const edge = before.edges[index];
    if (!edge) return input;
    if (isErModel(before)) return erSyncNodes(input, after, [edge.a, edge.b]);
    const kind = edge.kind === 'generalize' ? 'generalize'
        : edge.kind === 'dashed' ? (/extend/i.test(edge.label) ? 'extend' : 'include') : 'assoc';
    const relations = arrOf(topOf(input).relations);
    const at = relations.findIndex(entry => {
        const one = asRec(entry);
        if (!one || String(one.kind ?? '') !== kind) return false;
        const from = useCaseEndToModel(input, one.from, before), to = useCaseEndToModel(input, one.to, before);
        return from === edge.a && to === edge.b;
    });
    if (at < 0) return input;
    const next = relations.filter((_, i) => i !== at);
    return rebase(input, { relations: next });
}

/** @param input 源 @param before 改前模型 @param after 改后模型 @param index 改字/换标记的线下标 @returns 新源 */
export function useCaseUpdateEdgeLabel(input: unknown, before: ManualDiagram, after: ManualDiagram, index: number): unknown {
    void before;
    const edge = after.edges[index];
    if (!edge) return input;
    if (isErModel(after)) return erSyncNodes(input, after, [edge.a, edge.b]);
    const beforeEdge = before.edges[index] ?? edge;
    const oldKind = beforeEdge.kind === 'generalize' ? 'generalize'
        : beforeEdge.kind === 'dashed' ? (/extend/i.test(beforeEdge.label) ? 'extend' : 'include') : 'assoc';
    const newKind = edge.kind === 'generalize' ? 'generalize'
        : edge.kind === 'dashed' ? (/extend/i.test(edge.label) ? 'extend' : 'include') : 'assoc';
    const relations = arrOf(topOf(input).relations).map(entry => {
        const one = asRec(entry);
        if (!one || String(one.kind ?? '') !== oldKind) return entry;
        const from = useCaseEndToModel(input, one.from, after), to = useCaseEndToModel(input, one.to, after);
        return from === edge.a && to === edge.b ? { ...one, kind: newKind } : entry;
    });
    return rebase(input, { relations });
}

/** @param input 源 @param before 改前模型 @param after 改后模型 @param index 掉头的线下标 @returns 新源 */
export function useCaseReverseEdge(input: unknown, before: ManualDiagram, after: ManualDiagram, index: number): unknown {
    const edge = after.edges[index];
    const beforeEdge = before.edges[index];
    if (!edge || !beforeEdge) return input;
    if (isErModel(after)) return erSyncNodes(input, after, [edge.a, edge.b]);
    const relations = arrOf(topOf(input).relations).map(entry => {
        const one = asRec(entry);
        if (!one) return entry;
        const from = useCaseEndToModel(input, one.from, before), to = useCaseEndToModel(input, one.to, before);
        if (from !== beforeEdge.a || to !== beforeEdge.b) return entry;
        return { ...one, from: one.to, to: one.from };
    });
    return rebase(input, { relations });
}

/* ---------------- 活动图 / 流程图 ---------------- */

/** @param model 模型 @returns 是不是流程图模型（流程图有 process/io/terminator 或带字的 decision） */
const isFlowModel = (model: EditModel): boolean =>
    model.nodes.some(n => n.kind === 'process' || n.kind === 'io' || n.kind === 'terminator'
        || (n.kind === 'decision' && n.text.trim() !== ''));

/** @param input 源 @returns 源里是不是流程图（看已有节点的种类） */
const inputIsFlow = (input: unknown): boolean =>
    arrOf(topOf(input).nodes).some(entry => {
        const kind = String(asRec(entry)?.kind ?? '');
        return kind === 'start' || kind === 'process' || kind === 'io' || kind === 'terminator';
    });

/** @param model 模型 @param kind 模型里的节点种类 @returns 源 JSON 里的种类（流程图开始点写 start） */
const activityJsonKind = (model: EditModel, kind: string): string =>
    isFlowModel(model) && kind === 'initial' ? 'start' : kind;

/** @param input 源 @param model 模型 @param id 节点 id @returns 源 nodes 里的下标；找不到 -1 */
function activityNodeIndex(input: unknown, id: string): number {
    return arrOf(topOf(input).nodes).findIndex(entry => asRec(entry)?.id === id);
}

/** @param input 源 @param id 节点 id @param patch 字段 @returns 新源 */
function activityPatchNode(input: unknown, id: string, patch: Rec): unknown {
    const at = activityNodeIndex(input, id);
    if (at < 0) return input;
    const nodes = arrOf(topOf(input).nodes).map((entry, i) => {
        if (i !== at) return entry;
        const one = asRec(entry) ?? {};
        const out: Rec = { ...one };
        for (const [key, value] of Object.entries(patch)) {
            if (value === undefined || value === null) delete out[key];
            else out[key] = value;
        }
        return out;
    });
    return rebase(input, { nodes });
}

/** @param input 源 @param before 改前模型 @param edgeIndex 模型里的线下标 @returns 源 edges 下标；找不到 -1 */
function activityEdgeIndex(input: unknown, before: EditModel, edgeIndex: number): number {
    const edge = before.edges.find(one => one.id === edgeIndex);
    if (!edge) return -1;
    return arrOf(topOf(input).edges).findIndex(entry => {
        const one = asRec(entry);
        return !!one && String(one.from ?? '') === edge.from && String(one.to ?? '') === edge.to;
    });
}

/** @param input 源 @param title 标题 @returns 新源 */
export function activitySetTitle(input: unknown, title: string): unknown {
    return title ? rebase(input, { title }) : input;
}

/** @param input 源 @param after 改后模型 @param node 新节点 @returns 新源 */
export function activityAddNode(input: unknown, after: EditModel, node: EditModel['nodes'][number]): unknown {
    const kind = activityJsonKind(after, node.kind);
    const isFlow = inputIsFlow(input) || isFlowModel(after);
    const entry: Rec = { id: node.id, kind };
    if (isFlow || node.text) entry.text = node.text;
    if (!isFlow && node.lane) entry.lane = node.lane;
    return rebase(input, { nodes: [...arrOf(topOf(input).nodes), entry] });
}

/** @param input 源 @param id 节点 id @param text 新文字 @returns 新源 */
export function activityRenameNode(input: unknown, id: string, text: string): unknown {
    if (activityNodeIndex(input, id) < 0) return input;
    const old = asRec(arrOf(topOf(input).nodes)[activityNodeIndex(input, id)]);
    const kind = String(old?.kind ?? '');
    if (kind === 'initial' || kind === 'start') return input;
    if (kind === 'action' || kind === 'process' || kind === 'io' || kind === 'terminator'
        || (kind === 'decision' && inputIsFlow(input)))
        return activityPatchNode(input, id, { text });
    return input;
}

/** @param input 源 @param before 改前模型 @param after 改后模型 @param nodeId 删的节点 id @returns 新源 */
export function activityDropNode(input: unknown, before: EditModel, after: EditModel, nodeId: string): unknown {
    const gone = new Set([nodeId]);
    const nodes = arrOf(topOf(input).nodes).filter(entry => !gone.has(String(asRec(entry)?.id ?? '')));
    const edges = arrOf(topOf(input).edges).filter(entry => {
        const one = asRec(entry);
        return !!one && !gone.has(String(one.from ?? '')) && !gone.has(String(one.to ?? ''));
    });
    void before; void after;
    return rebase(input, { nodes, edges });
}

/** @param input 源 @param lane 新泳道 @param movedNodes 被收进新泳道的节点 @returns 新源 */
export function activityAddLane(input: unknown, lane: { id: string; name: string }, movedNodes: string[]): unknown {
    const moved = new Set(movedNodes);
    const nodes = arrOf(topOf(input).nodes).map(entry => {
        const one = asRec(entry);
        return one && moved.has(String(one.id ?? '')) ? { ...one, lane: lane.id } : entry;
    });
    const lanes = [...arrOf(topOf(input).lanes), { id: lane.id, name: lane.name }];
    return rebase(input, { lanes, nodes });
}

/** @param input 源 @param id 泳道 id @param name 新名 @returns 新源 */
export function activityRenameLane(input: unknown, id: string, name: string): unknown {
    const lanes = arrOf(topOf(input).lanes).map(entry => {
        const one = asRec(entry);
        return one?.id === id ? { ...one, name } : entry;
    });
    return rebase(input, { lanes });
}

/** @param input 源 @param before 改前模型 @param after 改后模型 @param laneId 删的泳道 id @returns 新源 */
export function activityDropLane(input: unknown, before: EditModel, after: EditModel, laneId: string): unknown {
    const goneNodes = new Set(before.nodes.filter(n => n.lane === laneId && n.kind !== 'final').map(n => n.id));
    const lanes = arrOf(topOf(input).lanes).filter(entry => asRec(entry)?.id !== laneId);
    const nodes = arrOf(topOf(input).nodes).filter(entry => !goneNodes.has(String(asRec(entry)?.id ?? '')));
    const edges = arrOf(topOf(input).edges).filter(entry => {
        const one = asRec(entry);
        return !!one && !goneNodes.has(String(one.from ?? '')) && !goneNodes.has(String(one.to ?? ''));
    });
    void after;
    return rebase(input, { lanes, nodes, edges });
}

/** @param input 源 @param before 改前模型 @param after 改后模型 @returns 新源（按改后模型里的泳道次序重排） */
export function activityReorderLanes(input: unknown, before: EditModel, after: EditModel): unknown {
    const old = new Map(arrOf(topOf(input).lanes).map(entry => [String(asRec(entry)?.id ?? ''), entry]));
    const lanes = after.lanes.map(lane => old.get(lane.id)).filter((entry): entry is unknown => entry !== undefined);
    void before;
    return rebase(input, { lanes });
}

/** @param input 源 @param edge 新边（from/to 为节点 id） @returns 新源 */
export function activityAddEdge(input: unknown, edge: { from: string; to: string }): unknown {
    return rebase(input, { edges: [...arrOf(topOf(input).edges), { from: edge.from, to: edge.to }] });
}

/** @param input 源 @param before 改前模型 @param edgeId 线下标 @returns 新源 */
export function activityDropEdge(input: unknown, before: EditModel, edgeId: number): unknown {
    const at = activityEdgeIndex(input, before, edgeId);
    if (at < 0) return input;
    return rebase(input, { edges: arrOf(topOf(input).edges).filter((_, i) => i !== at) });
}

/** @param input 源 @param before 改前模型 @param edgeId 线下标 @param label 新标签 @returns 新源 */
export function activityRenameEdge(input: unknown, before: EditModel, edgeId: number, label: string): unknown {
    const at = activityEdgeIndex(input, before, edgeId);
    if (at < 0) return input;
    const edges = arrOf(topOf(input).edges).map((entry, i) => i === at
        ? { ...(asRec(entry) ?? {}), ...(label ? { label } : {}) } : entry);
    if (!label) return rebase(input, {
        edges: arrOf(topOf(input).edges).map((entry, i) => {
            if (i !== at) return entry;
            const one: Rec = { ...(asRec(entry) ?? {}) };
            delete one.label;
            return one;
        }),
    });
    return rebase(input, { edges });
}

/** @param input 源 @param before 改前模型 @param edgeId 线下标 @returns 新源（起点终点互换） */
export function activityReverseEdge(input: unknown, before: EditModel, edgeId: number): unknown {
    const at = activityEdgeIndex(input, before, edgeId);
    if (at < 0) return input;
    const edges = arrOf(topOf(input).edges).map((entry, i) => {
        const one = asRec(entry);
        return i === at && one ? { ...one, from: one.to, to: one.from } : entry;
    });
    return rebase(input, { edges });
}

/* ---------------- 顺序图 ---------------- */

/** @param step 源里一步 @returns 多段片段（alt / par）的 branch 表；其它给 null */
function sequenceBranchesOf(step: Rec): unknown[] | null {
    return Array.isArray(step.branch) ? step.branch : null;
}

/** @param step 源里一步 @returns 是不是带步骤的片段（单段看 steps，alt / par 看 branch） */
function sequenceHasSteps(step: Rec): boolean {
    return Array.isArray(step.branch) || Array.isArray(step.steps);
}

/** @param step 源里一步 @returns 各段的 steps 表：单段片段就是自己的 steps，alt / par 按 branch 摊开 */
function sequenceSectionStepsOf(step: Rec): unknown[][] {
    const branches = sequenceBranchesOf(step);
    return branches ? branches.map(one => arrOf(asRec(one)?.steps)) : [arrOf(step.steps)];
}

/** @param step 源里一步 @param section 段下标 @returns 那一段的 steps 表 */
function sequenceSectionSteps(step: Rec, section: number): unknown[] {
    return sequenceSectionStepsOf(step)[section] ?? [];
}

/** @param step 源里一步 @param section 段下标 @param steps 新的 steps @returns 换过那一段 steps 的步 */
function sequenceWithSectionSteps(step: Rec, section: number, steps: unknown[]): Rec {
    const branches = sequenceBranchesOf(step);
    if (!branches) return { ...step, steps };
    return {
        ...step,
        branch: branches.map((one, index) => {
            if (index !== section) return one;
            const rec = asRec(one);
            return rec ? { ...rec, steps } : { steps };
        }),
    };
}

/** @param input 源 @param path 层路径 @param change 改一步 @returns 新源 */
function sequenceRewriteStep(input: unknown, path: number[], change: (step: Rec) => Rec): unknown {
    const steps = arrOf(topOf(input).steps);
    const rewrite = (list: unknown[], rest: number[]): unknown[] => {
        const index = rest[0];
        if (index === undefined || index < 0 || index >= list.length) return list;
        const found = asRec(list[index]);
        if (!found) return list;
        if (rest.length === 1) return list.map((one, i) => i === index ? change(found) : one);
        if (!sequenceHasSteps(found)) return list;
        const sectionIndex = rest[1];
        if (sectionIndex === undefined || sectionIndex < 0 || sectionIndex >= sequenceSectionStepsOf(found).length) return list;
        const inner = rewrite(sequenceSectionSteps(found, sectionIndex), rest.slice(2));
        return list.map((one, i) => i === index ? sequenceWithSectionSteps(found, sectionIndex, inner) : one);
    };
    return rebase(input, { steps: rewrite(steps, path) });
}

/** @param input 源 @param title 标题 @returns 新源 */
export function sequenceSetTitle(input: unknown, title: string | null): unknown {
    return title ? rebase(input, { title }) : input;
}

/** @param input 源 @param id 参与者模型 id @param oldLabel 改前标签 @param newLabel 新标签 @returns 新源（消息端点用 id，不受改名影响） */
export function sequenceRenameParticipant(input: unknown, id: string, oldLabel: string, newLabel: string): unknown {
    const top = topOf(input);
    const participants = arrOf(top.participants).map(entry => {
        const one = asRec(entry);
        if (!one) return entry;
        if (one.id === id || one.label === oldLabel) return { ...one, label: newLabel };
        return entry;
    });
    return rebase(input, { participants });
}

/** @param input 源 @param participant 新参与者 @returns 新源 */
export function sequenceAddParticipant(input: unknown, participant: { id: string; kind: string; label: string }): unknown {
    return rebase(input, {
        participants: [...arrOf(topOf(input).participants), { id: participant.id, kind: participant.kind, label: participant.label }],
    });
}

/** @param input 源 @param before 改前模型 @param after 改后模型 @param id 删的参与者 @param label 其标签 @returns 新源 */
export function sequenceRemoveParticipant(input: unknown, before: SequenceModel, after: SequenceModel,
    id: string, label: string): unknown {
    const participants = arrOf(topOf(input).participants).filter(entry => {
        const one = asRec(entry);
        return !one || (one.id !== id && one.label !== label);
    });
    const prune = (steps: unknown[]): unknown[] => steps.flatMap(raw => {
        const step = asRec(raw);
        if (!step) return [];
        if ('from' in step) return step.from === id || step.to === id ? [] : [raw];
        if (sequenceBranchesOf(step)) {
            const branch = sequenceBranchesOf(step)!.map(one => {
                const rec = asRec(one);
                return rec ? { ...rec, steps: prune(arrOf(rec.steps)) } : one;
            });
            return branch.some(one => arrOf(asRec(one)?.steps).length > 0) ? [{ ...step, branch }] : [];
        }
        if (sequenceHasSteps(step)) {
            const inner = prune(arrOf(step.steps));
            return inner.length > 0 ? [{ ...step, steps: inner }] : [];
        }
        return [raw];
    });
    void before; void after;
    return rebase(input, { participants, steps: prune(arrOf(topOf(input).steps)) });
}

/**
 * 把一步插进指定容器层：顶层或某片段某段
 * @param list 这一层的步骤 @param containerPath 容器路径 @param index 插入位置 @param item 要插的步
 * @returns 插好之后这一层；路径断了原样退回
 */
function sequenceInsertStep(list: unknown[], containerPath: number[], index: number, item: unknown): unknown[] {
    if (containerPath.length === 0) {
        const steps = [...list];
        steps.splice(Math.max(0, Math.min(index, steps.length)), 0, item);
        return steps;
    }
    const fragIndex = containerPath[0], sectionIndex = containerPath[1];
    const frag = fragIndex === undefined ? null : asRec(list[fragIndex]);
    if (!frag || !sequenceHasSteps(frag) || sectionIndex === undefined) return list;
    const sections = sequenceSectionStepsOf(frag);
    if (sectionIndex < 0 || sectionIndex >= sections.length) return list;
    const inner = sequenceInsertStep(sequenceSectionSteps(frag, sectionIndex), containerPath.slice(2), index, item);
    return list.map((one, i) => i === fragIndex ? sequenceWithSectionSteps(frag, sectionIndex, inner) : one);
}

/**
 * 从某层摘下路径指的那一步
 * @param list 这一层的步骤 @param path 步的层路径 @returns 剩下的步骤表与被摘下的那一步；路径断了给 null
 */
function sequenceExtractStep(list: unknown[], path: number[]): { list: unknown[]; item: unknown } | null {
    const index = path[0];
    if (index === undefined || index < 0 || index >= list.length) return null;
    if (path.length === 1) return { list: list.filter((_, i) => i !== index), item: list[index] };
    const frag = asRec(list[index]);
    if (!frag || !sequenceHasSteps(frag)) return null;
    const sectionIndex = path[1];
    if (sectionIndex === undefined || sectionIndex < 0 || sectionIndex >= sequenceSectionStepsOf(frag).length) return null;
    const inner = sequenceExtractStep(sequenceSectionSteps(frag, sectionIndex), path.slice(2));
    if (!inner) return null;
    return {
        list: list.map((one, i) => i === index ? sequenceWithSectionSteps(frag, sectionIndex, inner.list) : one),
        item: inner.item,
    };
}

/**
 * 在指定层（顶层或某片段某段）的 steps 里插一条消息
 * @param input 源 @param containerPath 容器路径：[] 顶层，[片段下标, 段下标, ...] 逐层深入
 * @param index 那一层的插入位置 @param message 新消息（from/to 是参与者 id） @returns 新源
 */
export function sequenceAddMessage(input: unknown, containerPath: number[], index: number,
    message: { from: string; to: string; kind: string; text: string }): unknown {
    const steps = sequenceInsertStep(arrOf(topOf(input).steps), containerPath, index,
        { from: message.from, to: message.to, kind: message.kind, text: message.text });
    return rebase(input, { steps });
}

/**
 * 把一条消息挪到另一层（或同层另一个位置）：原样搬过去，evidence 等字段保留
 * @param input 源 @param fromPath 消息的层路径 @param containerPath 目标容器路径 @param index 目标层插入位置
 * @returns 新源；路径或目标容器无效时原样退回
 */
export function sequenceMoveMessage(input: unknown, fromPath: number[], containerPath: number[], index: number): unknown {
    const top = arrOf(topOf(input).steps);
    const taken = sequenceExtractStep(top, fromPath);
    if (!taken) return input;
    const steps = sequenceInsertStep(taken.list, containerPath, index, taken.item);
    return steps === taken.list ? input : rebase(input, { steps });
}

/** @param input 源 @param path 消息路径 @returns 新源（删掉那一步） */
export function sequenceRemoveMessage(input: unknown, path: number[]): unknown {
    const remove = (list: unknown[], rest: number[]): unknown[] => {
        const index = rest[0];
        if (index === undefined || index < 0 || index >= list.length) return list;
        if (rest.length === 1) return list.filter((_, i) => i !== index);
        const frag = asRec(list[index]);
        if (!frag || !sequenceHasSteps(frag)) return list;
        const sectionIndex = rest[1];
        if (sectionIndex === undefined || sectionIndex < 0 || sectionIndex >= sequenceSectionStepsOf(frag).length) return list;
        const inner = remove(sequenceSectionSteps(frag, sectionIndex), rest.slice(2));
        return list.map((one, i) => i === index ? sequenceWithSectionSteps(frag, sectionIndex, inner) : one);
    };
    return rebase(input, { steps: remove(arrOf(topOf(input).steps), path) });
}

/** @param input 源 @param path 消息路径 @param text 新正文 @returns 新源 */
export function sequenceRenameMessage(input: unknown, path: number[], text: string): unknown {
    return sequenceRewriteStep(input, path, step => ({ ...step, text }));
}

/** @param input 源 @param path 片段路径 @param section 段下标 @param label 新条件 @returns 新源 */
export function sequenceRenameSection(input: unknown, path: number[], section: number, label: string): unknown {
    return sequenceRewriteStep(input, path, step => {
        if (!sequenceBranchesOf(step)) return { ...step, label: label.trim() };
        if (step.operator !== 'alt') return step;
        return {
            ...step,
            branch: sequenceBranchesOf(step)!.map((one, index) => {
                const rec = asRec(one);
                return index === section && rec ? { ...rec, condition: label.trim() } : one;
            }),
        };
    });
}

/**
 * 按改后模型的片段种类与各段标签重排源里的片段：alt / par 写成 branch，其余写成 label + steps
 * @param step 源里一步片段 @param kind 新种类 @param labels 改后模型的各段标签 @returns 新步
 */
function sequenceStepWithKind(step: Rec, kind: string, labels: readonly (string | null)[]): Rec {
    const sections = sequenceSectionStepsOf(step);
    const labelAt = (index: number): string => labels[index] ?? `条件${index + 1}`;
    if (kind === 'alt') {
        const count = Math.max(labels.length, 2);
        return { operator: kind, branch: Array.from({ length: count }, (_, index) => ({ condition: labelAt(index), steps: sections[index] ?? [] })) };
    }
    if (kind === 'par') {
        const count = Math.max(labels.length, 2);
        return { operator: kind, branch: Array.from({ length: count }, (_, index) => ({ steps: sections[index] ?? [] })) };
    }
    return { operator: kind, label: labels[0] ?? '', steps: sections.flat() };
}

/** @param input 源 @param path 片段路径 @param fragment 改后片段（种类与各段标签） @returns 新源 */
export function sequenceSetFragmentKind(input: unknown, path: number[],
    fragment: { fragment: string; sections: readonly { label: string | null }[] }): unknown {
    return sequenceRewriteStep(input, path, step =>
        sequenceStepWithKind(step, fragment.fragment, fragment.sections.map(one => one.label)));
}

/**
 * 删掉一个交互片段：只去框，里面的步骤原地摊开
 * @param input 源 @param path 片段路径（与模型层路径一致） @param nextModel 改后模型（兼容用，不读）
 * @returns 新源
 */
export function sequenceRemoveFragment(input: unknown, path: number[], nextModel: SequenceModel): unknown {
    void nextModel;
    const steps = arrOf(topOf(input).steps);
    const unwrap = (list: unknown[], rest: number[]): unknown[] => {
        const index = rest[0] ?? -1;
        const step = asRec(list[index]);
        if (step && rest.length === 1 && sequenceHasSteps(step))
            return [...list.slice(0, index), ...sequenceSectionStepsOf(step).flat(), ...list.slice(index + 1)];
        if (!step || !sequenceHasSteps(step)) return list;
        const sectionIndex = rest[1];
        if (sectionIndex === undefined || sectionIndex < 0 || sectionIndex >= sequenceSectionStepsOf(step).length) return list;
        const inner = unwrap(sequenceSectionSteps(step, sectionIndex), rest.slice(2));
        return list.map((one, i) => i === index ? sequenceWithSectionSteps(step, sectionIndex, inner) : one);
    };
    return rebase(input, { steps: unwrap(steps, path) });
}

/**
 * 把目标 steps 层里一段连续步骤原样包进一个 Fragment（只写 schema 字段：operator / label / steps）
 * @param input 源 JSON @param containerPath 目标层 steps 路径 @param start 区间起点 @param end 区间终点（含）
 * @param operator 片段种类 @param label 片段标题
 * @returns 新源；路径或区间无效时原样退回
 */
export function sequenceWrapSteps(input: unknown, containerPath: number[], start: number, end: number,
    operator: string, label: string): unknown {
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start) return input;

    const replace = (list: unknown[], path: number[]): unknown[] | null => {
        if (path.length === 0) {
            if (end >= list.length) return null;
            const wrapped = list.slice(start, end + 1);
            return [...list.slice(0, start), { operator, label, steps: wrapped }, ...list.slice(end + 1)];
        }
        const index = path[0]!;
        const step = asRec(list[index]);
        if (!step || !sequenceHasSteps(step)) return null;
        const inner = replace(sequenceSectionSteps(step, 0), path.slice(1));
        if (!inner) return null;
        return list.map((one, at) => at === index ? sequenceWithSectionSteps(step, 0, inner) : one);
    };
    const steps = replace(arrOf(topOf(input).steps), containerPath);
    return steps ? rebase(input, { steps }) : input;
}

