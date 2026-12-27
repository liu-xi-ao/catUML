import { ruleSet, type RuleSet } from './ruleSettings.ts';
import type { ValidationIssue, ValidationOutcome } from './validation.ts';
import { foldedText, textWidth } from './utils.ts';
import * as v from 'valibot'

/** 几对几的四种写法（校验用）；拆成线上的 1/N/M 见 END_TAGS */
const CARDINALITIES = ['1:1', '1:N', 'N:1', 'N:M'] as const;
export type ErCardinality = typeof CARDINALITIES[number];

/** 标签长度上限：再长就是把句子往图里塞 */
const LABEL_MAX_CHARS = 80;

/** @param label 重名的标签 @returns 报错那句 */
const duplicateLabel = (label: string): string =>
    `duplicate label "${label}" — labels must be unique across entities, relations and attributes.`;

/**
 * 标签过闸：先折空白（图里标签是一行），再查空（结构必须）、查长、查字符（后两条受规则开关控制）
 * @param raw 原始标签 @param checks 长度与字符这两条规则此刻开不开
 * @returns 合格带折好的正文；不合格带英文原因（不带句号，调用方拼前缀）
 */
function labelProblem(raw: string, checks: { length: boolean; chars: boolean }): { ok: true; text: string } | { ok: false; problem: string } {
    const text = foldedText(raw);
    if (!text) return { ok: false, problem: 'a label is empty' };
    if (checks.length && textWidth(text) > LABEL_MAX_CHARS) return { ok: false, problem: `label "${text}" is over ${LABEL_MAX_CHARS} chars` };
    if (checks.chars && /[(){}[\]|"<>;#\\]|[\u0000-\u001f]/.test(text)) return { ok: false, problem: `label "${text}" contains one of ( ) [ ] { } | " < > ; # \\` };
    return { ok: true, text };
}

/**
 * 名单过闸：逐个当标签验；坏项记进 error，能用的照收
 * @param rawList 参数原样 @param what 名单的名字（错误里点名用） @param rules 规则开关
 * @param error 问题收集器 @param ownerId 名单所属元素的标签（坏项定位用） @param prefix 报错前缀
 * @returns 折好的标签表
 */
function readLabels(rawList: string[] | undefined, what: string, rules: RuleSet, error: ValidationIssue[], ownerId: string, prefix: string): string[] {
    if (rawList === undefined) return [];
    const labels: string[] = [];
    for (const item of rawList) {
        const raw = foldedText(item);
        const label = labelProblem(String(item ?? ''), { length: rules('label-length'), chars: rules('label-chars') });
        if (!label.ok) { error.push({ info: `${prefix}${what}: ${label.problem}.`, id: raw || ownerId }); continue; }
        labels.push(label.text);
    }
    return labels;
}

const InputSchema = v.strictObject({
    kind: v.picklist(['er']),
    title: v.exactOptional(v.string()),
    entities: v.exactOptional(v.array(v.strictObject({
        id: v.string(),
        label: v.string(),
        attributes: v.exactOptional(v.array(v.string())),
    }))),
    relations: v.exactOptional(v.array(v.strictObject({
        label: v.string(),
        entities: v.array(v.string()),
        cardinality: v.picklist(['1:1', '1:N', 'N:1', 'N:M']),
        attributes: v.exactOptional(v.array(v.string())),
    }))),
});
export type ErSchema = v.InferOutput<typeof InputSchema>

/**
 * 校验并消毒结构化入参：先确认 JSON 是个对象，再按编号逐条过闸，坏项跳过，剩下的照常出图
 * @param raw 工具参数原样（运行时才知道长什么样）
 * @param rules 规则开关（默认读设置页那份）
 * @returns 清洗后的 spec 与两份问题表
 */
export function erValidation(raw: unknown): ValidationOutcome<ErSchema> {
    const rules = ruleSet('er');

    /* 00 入参是 JSON 对象：数组、null 与标量都不是一张图 */
    const result = v.safeParse(InputSchema, raw)
    if (!result.success) {
        return {
            spec: null,
            error: [{ info: JSON.stringify(v.flatten(result.issues)), id: null }],
            warnings: [],
        };
    }
    const validInput = structuredClone(result.output)

    const error: ValidationIssue[] = [];
    const warnings: ValidationIssue[] = [];
    const used = new Set<string>();
    const usedEntityIds = new Set<string>();

    /* 01 实体名单 */
    const entities: NonNullable<ErSchema['entities']> = [];
    const entityIdByInputId = new Map<string, string>();
    for (const item of validInput.entities ?? []) {
        const rawLabel = foldedText(item.label);

        /* 02 实体标签：非空、≤80 字符、禁用 ( ) [ ] { } | " < > ; # \ 与控制字符 */
        const label = labelProblem(String(item.label ?? ''), { length: rules('label-length'), chars: rules('label-chars') });
        if (!label.ok) { error.push({ info: `entities: ${label.problem}.`, id: rawLabel || null }); continue; }
        /* 03 标签全局唯一 */
        if (used.has(label.text)) { error.push({ info: duplicateLabel(label.text), id: label.text }); continue; }
        used.add(label.text);

        /* 04 实体 id：非空且唯一，关系两端按它指认 */
        const inputId = foldedText(item.id);
        if (!inputId) { error.push({ info: `entities "${label.text}": id is empty.`, id: label.text }); continue; }
        if (usedEntityIds.has(inputId)) { error.push({ info: `duplicate entity id "${inputId}" — every entity needs its own id.`, id: label.text }); continue; }
        usedEntityIds.add(inputId);

        /* 05 属性：同 02，且与实体/关系/其他属性不重名 */
        const attrs = readLabels(item.attributes, 'attributes', rules, error, label.text, 'entities: ');
        const uniqueAttrs = attrs.filter(attr => {
            if (!used.has(attr)) { used.add(attr); return true; }
            error.push({ info: duplicateLabel(attr), id: attr });
            return false;
        });
        entityIdByInputId.set(inputId, `E${entities.length + 1}`);
        entities.push({ id: `E${entities.length + 1}`, label: label.text, attributes: uniqueAttrs });
    }

    /* 06 关系名单 */
    const relations: NonNullable<ErSchema['relations']> = [];
    for (const item of validInput.relations ?? []) {
        const rawLabel = foldedText(item.label);

        /* 07 关系标签：非空、≤80 字符、禁用 ( ) [ ] { } | " < > ; # \ 与控制字符 */
        const label = labelProblem(String(item.label ?? ''), { length: rules('label-length'), chars: rules('label-chars') });
        if (!label.ok) { error.push({ info: `relations: ${label.problem}.`, id: rawLabel || null }); continue; }
        if (used.has(label.text)) { error.push({ info: duplicateLabel(label.text), id: label.text }); continue; }

        /* 08 两端必须恰好两个已声明实体的 id，且不能指向同一个实体 */
        const ends = (item.entities ?? []).map(end => foldedText(end));
        if (ends.length !== 2) {
            error.push({ info: `relations "${label.text}": entities must list exactly the two ends.`, id: label.text });
            continue;
        }
        const [fromInput, toInput] = ends;
        const fromId = entityIdByInputId.get(fromInput), toId = entityIdByInputId.get(toInput);
        if (!fromId || !toId) {
            error.push({ info: `relations "${label.text}" refers to unknown entity id "${!fromId ? fromInput : toInput}". Known entity ids: ${[...entityIdByInputId.keys()].join(', ')}.`, id: label.text });
            continue;
        }
        if (fromId === toId) {
            error.push({ info: `relations "${label.text}": the two ends must be different entities.`, id: label.text });
            continue;
        }

        /* 09 几对几白名单：写错时按 1:1 画，错误照报——总比整张图不出强 */
        const cardinality = CARDINALITIES.find(one => one === item.cardinality);
        if (!cardinality) error.push({ info: `relations "${label.text}": cardinality must be one of ${CARDINALITIES.join(' / ')}, got '${String(item.cardinality)}'.`, id: label.text });

        used.add(label.text);
        /* 10 关系属性：同 05 */
        const attrs = readLabels(item.attributes, 'attributes', rules, error, label.text, 'relations: ');
        const uniqueAttrs = attrs.filter(attr => {
            if (!used.has(attr)) { used.add(attr); return true; }
            error.push({ info: duplicateLabel(attr), id: attr });
            return false;
        });
        relations.push({ label: label.text, entities: [fromId, toId], cardinality: cardinality ?? '1:1', attributes: uniqueAttrs });
    }
    Object.assign(validInput, { entities, relations });

    const spec = { ...validInput, entities, relations };
    return { spec, error, warnings };
}
