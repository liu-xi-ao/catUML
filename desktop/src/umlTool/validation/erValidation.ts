import type { ValidationIssue, ValidationOutcome } from './validation.ts';
import { foldedText, textProblem } from './utils.ts';
import * as v from 'valibot'

/** 几对几的四种写法（校验用）；拆成线上的 1/N/M 见 END_TAGS */
const CARDINALITIES = ['1:1', '1:N', 'N:1', 'N:M'] as const;
export type ErCardinality = typeof CARDINALITIES[number];

/** @param label 重名的标签 @returns 报错那句 */
const duplicateLabel = (label: string): string =>
    `duplicate label "${label}" — labels must be unique across entities, relations and attributes.`;

/**
 * 名单过闸：逐个当标签验；坏项记进 error，能用的照收
 * @param rawList 参数原样 @param what 名单的名字（错误里点名用）
 * @param error 问题收集器 @param ownerId 名单所属元素的标签（坏项定位用） @param prefix 报错前缀
 * @returns 折好的标签表
 */
function readLabels(rawList: string[] | undefined, what: string, error: ValidationIssue[], ownerId: string, prefix: string): string[] {
    if (rawList === undefined) return [];
    const labels: string[] = [];
    for (const item of rawList) {
        const label = foldedText(item);
        const problem = textProblem(label, 'a label');
        if (problem) { error.push({ info: `${prefix}${what}: ${problem}`, id: label || ownerId }); continue; }
        labels.push(label);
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
 * @returns 清洗后的 spec 与两份问题表
 */
export function erValidation(raw: unknown): ValidationOutcome<ErSchema> {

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
        /* 02 实体标签 */
        const label = foldedText(item.label);
        const problem = textProblem(label, 'a label');
        if (problem) { error.push({ info: `entities: ${problem}`, id: label || null }); continue; }
        /* 03 标签全局唯一 */
        if (used.has(label)) { error.push({ info: duplicateLabel(label), id: label }); continue; }
        used.add(label);

        /* 04 实体 id：非空且唯一，关系两端按它指认 */
        const inputId = foldedText(item.id);
        if (!inputId) { error.push({ info: `entities "${label}": id is empty.`, id: label }); continue; }
        if (usedEntityIds.has(inputId)) { error.push({ info: `duplicate entity id "${inputId}" — every entity needs its own id.`, id: label }); continue; }
        usedEntityIds.add(inputId);

        /* 05 属性：同 02，且与实体/关系/其他属性不重名 */
        const attrs = readLabels(item.attributes, 'attributes', error, label, 'entities: ');
        const uniqueAttrs = attrs.filter(attr => {
            if (!used.has(attr)) { used.add(attr); return true; }
            error.push({ info: duplicateLabel(attr), id: attr });
            return false;
        });
        entityIdByInputId.set(inputId, `E${entities.length + 1}`);
        entities.push({ id: `E${entities.length + 1}`, label, attributes: uniqueAttrs });
    }

    /* 06 关系名单 */
    const relations: NonNullable<ErSchema['relations']> = [];
    for (const item of validInput.relations ?? []) {
        /* 07 关系标签 */
        const label = foldedText(item.label);
        const problem = textProblem(label, 'a label');
        if (problem) { error.push({ info: `relations: ${problem}`, id: label || null }); continue; }
        if (used.has(label)) { error.push({ info: duplicateLabel(label), id: label }); continue; }

        /* 08 两端必须恰好两个已声明实体的 id，且不能指向同一个实体 */
        const ends = (item.entities ?? []).map(end => foldedText(end));
        if (ends.length !== 2) {
            error.push({ info: `relations "${label}": entities must list exactly the two ends.`, id: label });
            continue;
        }
        const [fromInput, toInput] = ends;
        const fromId = entityIdByInputId.get(fromInput), toId = entityIdByInputId.get(toInput);
        if (!fromId || !toId) {
            error.push({ info: `relations "${label}" refers to unknown entity id "${!fromId ? fromInput : toInput}". Known entity ids: ${[...entityIdByInputId.keys()].join(', ')}.`, id: label });
            continue;
        }
        if (fromId === toId) {
            error.push({ info: `relations "${label}": the two ends must be different entities.`, id: label });
            continue;
        }

        /* 09 几对几白名单：写错时按 1:1 画，错误照报——总比整张图不出强 */
        const cardinality = CARDINALITIES.find(one => one === item.cardinality);
        if (!cardinality) error.push({ info: `relations "${label}": cardinality must be one of ${CARDINALITIES.join(' / ')}, got '${String(item.cardinality)}'.`, id: label });

        used.add(label);
        /* 10 关系属性：同 05 */
        const attrs = readLabels(item.attributes, 'attributes', error, label, 'relations: ');
        const uniqueAttrs = attrs.filter(attr => {
            if (!used.has(attr)) { used.add(attr); return true; }
            error.push({ info: duplicateLabel(attr), id: attr });
            return false;
        });
        relations.push({ label, entities: [fromId, toId], cardinality: cardinality ?? '1:1', attributes: uniqueAttrs });
    }
    Object.assign(validInput, { entities, relations });

    const spec = { ...validInput, entities, relations };
    return { spec, error, warnings };
}
