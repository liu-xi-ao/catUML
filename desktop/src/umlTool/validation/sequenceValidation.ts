import { ruleSet, type RuleSet } from './ruleSettings.ts';
import type { ValidationIssue, ValidationOutcome } from './validation.ts';
import { foldedText } from './utils.ts';
import * as v from 'valibot'

/** 消息三类：同步（实线 + 实心三角）、返回（虚线 + 开放箭头）、异步（实线 + 开放箭头） */
export type SeqMessageKind = 'sync' | 'return' | 'async';

/** 交互片段：源语法支持的全套，段数与段间分隔词见 FRAGMENT_RULE */
export type SeqFragmentKind = 'alt' | 'opt' | 'loop' | 'par' | 'break' | 'critical' | 'rect' | 'assert';

/** 参与者四种：actor 画成人形（渲染层换成自家火柴人），
    余下三种是健壮性分析（BCE）那三件——边界类、控制类、实体类，统一画成矩形或统一画成图标 */
export type SeqParticipantKind = 'actor' | 'boundary' | 'control' | 'entity';

/** 手改区把交互片段的框拉过之后，四条边各让出多少（相对自动排版排出来的框，负数是往里收） */
export type SeqFrameOffsets = { left?: number | undefined; top?: number | undefined; right?: number | undefined; bottom?: number | undefined };

/** 整框平移：框（连同它的角标与标题）横竖各挪多少，里面的消息不动 */
export type SeqFrameMove = { x: number; y: number };

/** 交互框和连接线 */
export type SeqStep =
    | { step: 'message'; id: string; from: string; to: string; kind: SeqMessageKind; text: string; quiet?: boolean | undefined; dy?: number | undefined }
    | { step: 'fragment'; id: string; fragment: SeqFragmentKind; keyword?: string | undefined; frame?: SeqFrameOffsets | undefined; move?: SeqFrameMove | undefined; sections: SeqSection[] };

/** 片段的一段：label 是这一段的条件（rect 那一段是填充色），没有就是空的 */
export type SeqSection = { label: string | null; steps: SeqStep[] };

/**
 * 片段七种的规矩：单段还是多段（多段至少两段，第一段是主分支）、段与段之间发什么词、段的 label 必不必填。
 * `rect` 走单段那一档——它那一段的 label 是填充色，不是条件。
 */
export const FRAGMENT_RULE: Record<SeqFragmentKind, { single: boolean; separator: string; label: 'required' | 'optional' }> = {
    alt: { single: false, separator: 'else', label: 'required' },
    par: { single: false, separator: 'and', label: 'required' },
    critical: { single: false, separator: 'option', label: 'required' },
    opt: { single: true, separator: '', label: 'optional' },
    loop: { single: true, separator: '', label: 'optional' },
    break: { single: true, separator: '', label: 'optional' },
    rect: { single: true, separator: '', label: 'optional' },
    assert: { single: true, separator: '', label: 'optional' },
};

/**
 * 按 steps 的先后给消息与片段编号：消息发 `s1`、`s2`，片段发 `f1`、`f2`。
 * 只在读入时跑一遍：分配后 id 就不再改，手改区新增取下一个空闲号、删除留空号，
 * 免得选中与认领记录跟着漂
 * @param steps 这一层的步
 * @returns 编好号的新步表（原对象不动）
 */
export function numberSequenceSteps(steps: SeqStep[]): SeqStep[] {
    let messageSerial = 0, fragmentSerial = 0;
    const walk = (list: SeqStep[]): SeqStep[] => list.map(step => {
        if (step.step === 'message') return { ...step, id: `s${++messageSerial}` };
        const id = `f${++fragmentSerial}`;
        return { ...step, id, sections: step.sections.map(section => ({ ...section, steps: walk(section.steps) })) };
    });
    return walk(steps);
}

const TEXT_FORBIDDEN = /[，。,.、]/;

/** @param operator 片段种类原文 @returns 是不是 FRAGMENT_RULE 里的种类 */
const isSeqFragmentKind = (operator: string): operator is SeqFragmentKind => Object.prototype.hasOwnProperty.call(FRAGMENT_RULE, operator);

/**
 * 校验后的 steps（消息 / operator 片段）→ 布局与手改区认的带编号 SeqStep
 * @param nodes 校验后的步表
 * @returns 编好 s/f 号的步表
 */
export function sequenceStepsOf(nodes: Node[] | undefined): SeqStep[] {
    const convert = (list: Node[]): SeqStep[] => {
        const out: SeqStep[] = [];
        for (const item of list) {
            if ('from' in item) { out.push({ step: 'message', id: '', from: item.from, to: item.to, kind: item.kind, text: item.text }); continue; }
            if ('branch' in item) {
                const sections = item.operator === 'alt'
                    ? item.branch.map(branch => ({ label: branch.condition || null, steps: convert(branch.steps) }))
                    : item.branch.map(branch => ({ label: null, steps: convert(branch.steps) }));
                out.push({ step: 'fragment', id: '', fragment: item.operator, sections });
                continue;
            }
            if (!isSeqFragmentKind(item.operator)) continue;
            out.push({ step: 'fragment', id: '', fragment: item.operator, sections: [{ label: item.label || null, steps: convert(item.steps) }] });
        }
        return out;
    };
    return numberSequenceSteps(convert(nodes ?? []));
}

/**
 * 一段文本过闸：折空白后查空（结构必须）、查长、查字符（后两条受规则开关控制）
 * @param raw 原文 @param what 点名用（错误里说清楚是谁不合格）
 * @param forbidden 不许带的字符集 @param maxChars 长度上限
 * @param checks 长度与字符这两条规则此刻开不开
 * @returns 合格带折好的正文；不合格带英文原因
 */
function textProblem(raw: unknown, what: string, forbidden: RegExp, maxChars: number, checks: { length: boolean; chars: boolean }): { ok: true; text: string } | { ok: false; problem: string } {
    const text = foldedText(raw);
    if (!text) return { ok: false, problem: `${what} is empty` };
    if (checks.length && text.length > maxChars) return { ok: false, problem: `${what} "${text.slice(0, 30)}…" is over ${maxChars} chars` };
    if (checks.chars && forbidden.test(text)) return { ok: false, problem: `${what} "${text}" contains a forbidden character` };
    return { ok: true, text };
}

/**
 * 一段文本过闸，并把渲染器认不了的字符剥掉：画得出来优先，问题照报
 * @param raw 原文 @param what 点名用 @param forbidden 不许带的字符集 @param maxChars 长度上限
 * @param checks 规则开关 @param error 问题收集器 @param id 要点亮的那一件
 * @returns 清洗后的正文（可能为空串）
 */
function cleanText(raw: unknown, what: string, forbidden: RegExp, maxChars: number, checks: { length: boolean; chars: boolean },
    error: ValidationIssue[], id: string | null): string {
    const checked = textProblem(raw, what, forbidden, maxChars, checks);
    if (checked.ok) return checked.text;
    error.push({ info: `${checked.problem}.`, id });
    const global = new RegExp(forbidden.source, forbidden.flags.includes('g') ? forbidden.flags : `${forbidden.flags}g`);
    let text = foldedText(raw).replace(global, '');
    if (checks.length && text.length > maxChars) text = [...text].slice(0, maxChars).join('');
    return text;
}

/** @param path 步骤下标链 @returns 问题里点亮这一步/片段的 id */
function stepKey(path: number[]): string {
    return `step:${path.join('.')}`;
}

export type Message = {
    from: string;
    to: string;
    kind: 'sync' | 'return' | 'async';
    text: string;
    evidence?: string;
};

export type Fragment = {
    operator: string;
    label: string;
    steps: Node[];
};

export type AltBranch = {
    condition: string;
    steps: Node[];
};

export type AltFragment = {
    operator: 'alt';
    branch: AltBranch[];
};

export type ParBranch = {
    steps: Node[];
};

export type ParFragment = {
    operator: 'par';
    branch: ParBranch[];
};

export type Node = Message | Fragment | AltFragment | ParFragment;

/**
 * steps 的递归节点：一条消息或一个交互片段，片段的分支里再套同样的节点
 * @returns 消息与各类片段的联合 schema
 */
function nodeSchema(): v.GenericSchema<Node> {
    return v.union([
        v.strictObject({
            from: v.string(),
            to: v.string(),
            kind: v.picklist(['sync', 'return', 'async']),
            text: v.string(),
            evidence: v.exactOptional(v.string()),
        }),
        v.strictObject({
            operator: v.pipe(
                v.string(),
                v.check((x) => !['alt', 'par'].includes(x), '这里的 operator 不能是 alt 或 par')
            ),
            label: v.string(),
            steps: v.array(v.lazy(nodeSchema)),
        }),
        v.strictObject({
            operator: v.literal('alt'),
            branch: v.pipe(v.array(v.strictObject({
                condition: v.string(),
                steps: v.array(v.lazy(nodeSchema)),
            })), v.minLength(2)),
        }),
        v.strictObject({
            operator: v.literal('par'),
            branch: v.pipe(v.array(v.strictObject({
                steps: v.array(v.lazy(nodeSchema)),
            })), v.minLength(2)),
        }),
    ]);
}

/**
 * 交互框某一段的标签过闸：空串按没写算
 * @param raw 原标签 @param what 点名用 @param id 要点亮的那一件
 * @param rules 规则开关 @param error 问题收集器
 * @returns 清洗后的标签；空串或清洗后为空给 null
 */
function sectionLabel(raw: string, what: string, id: string, rules: RuleSet, error: ValidationIssue[]): string | null {
    if (!foldedText(raw)) return null;
    return cleanText(raw, what, TEXT_FORBIDDEN, 80,
        { length: rules('fragment-length'), chars: rules('fragment-chars') }, error, id) || null;
}

const InputSchema = v.strictObject({
    kind: v.picklist(['sequence']),
    title: v.exactOptional(v.string()),
    participants: v.exactOptional(v.array(v.strictObject({
        id: v.string(),
        kind: v.picklist(['actor', 'boundary', 'control', 'entity']),
        label: v.string(),
        evidence: v.exactOptional(v.string()),
    }))),
    steps: v.exactOptional(v.array(nodeSchema())),
});
export type SeqSchema = v.InferOutput<typeof InputSchema>

/** 返回清洗后的 spec 与两份问题表 */
export function sequenceValidation(raw: unknown): ValidationOutcome<SeqSchema> {
    const rules = ruleSet('sequence');

    /* 00 入参是 JSON 对象：数组、null 与标量都不是一张图 */
    const result = v.safeParse(InputSchema, raw);
    if (!result.success) {
        return {
            spec: null,
            error: [{ info: JSON.stringify(v.flatten(result.issues)), id: null }],
            warnings: [],
        };
    }

    const input = structuredClone(result.output);
    const error: ValidationIssue[] = [];
    const warnings: ValidationIssue[] = [];

    /* 01–05 参与者：逐位过闸；标签全局唯一，消息的 from/to 靠标签认人。
       id 前缀：actor 发 A1..，其余三种发 P1..（各按输入序） */
    const participants: NonNullable<SeqSchema['participants']> = [];
    const idByLabel = new Map<string, string>();
    const usedIds = new Set<string>();
    for (const item of input.participants ?? []) {
        const wanted = foldedText(item.id);

        /* 02 参与者标签：非空、≤64 字符、不许，。、,. */
        const label = cleanText(item.label, 'a participant label', TEXT_FORBIDDEN, 64,
            { length: rules('participant-length'), chars: rules('participant-chars') }, error, wanted || null);
        if (!label) continue;

        /* 03 参与者标签不许重 */
        if (idByLabel.has(label)) {
            error.push({ info: `duplicate participant label "${label}".`, id: wanted || null });
            continue;
        }

        /* 04 参与者 id：源里给且未占用就用，否则按种类补 A1 / P1 序号 */
        let kind = item.kind
        let id = wanted && !usedIds.has(wanted) ? wanted : '';
        if (!id) {
            const prefix = kind === 'actor' ? 'A' : 'P';
            let n = participants.length + 1;
            while (usedIds.has(`${prefix}${n}`)) n++;
            id = `${prefix}${n}`;
        }
        usedIds.add(id);
        idByLabel.set(label, id);
        idByLabel.set(id, id);

        /* 05 标签被清洗/截断过时，模型写的原名也认到同一位——消息不至于因此整条丢掉 */
        const original = foldedText(item.label);
        if (original && original !== label) idByLabel.set(original, id);
        participants.push({ id, kind, label });
    }

    /* 06–11 步骤：逐条见 readSteps（消息两端 / 正文，片段种类 / 段标签） */
    const steps = validateSteps(input.steps ?? [], 'steps', [], idByLabel, rules, error);

    const spec = { ...input, participants, steps };
    return { spec, error, warnings };
}

/**
 * 一步一层地读：消息认人、片段验种类与 label 后**递归**读它自己的 steps。
 * 形状与必填项已由 valibot 把过，这里只管语义；坏步跳过，能画的照收
 * @param rawSteps 已通过 schema 的步骤
 * @param path 点名用的路径（`steps[2].steps` 这样一路拼下来）
 * @param indexes 步骤下标链（问题 id 用）
 * @param idByLabel 参与者标签 / id → id @param rules 规则开关 @param error 问题收集器
 * @returns 这一层能画的步骤
 */
function validateSteps(rawSteps: Node[], path: string, indexes: number[],
    idByLabel: Map<string, string>, rules: RuleSet, error: ValidationIssue[]): Node[] {
    const steps: Node[] = [];
    for (let i = 0; i < rawSteps.length; i++) {
        const item = rawSteps[i]!;
        const at = `${path}[${i}]`;
        const stepPath = [...indexes, i];
        const id = stepKey(stepPath);

        if ('from' in item) {
            /* 07 消息的 from/to 必须是已声明的参与者 */
            const from = idByLabel.get(foldedText(item.from)), to = idByLabel.get(foldedText(item.to));
            if (!from || !to) {
                error.push({ info: `${at} refers to unknown participant "${!from ? foldedText(item.from) : foldedText(item.to)}". Known participants: ${[...idByLabel.keys()].join(', ')}.`, id });
                continue;
            }
            /* 08 消息正文：非空、≤120 字符、不许 ，。、,. 清洗后为空给 … */
            const text = cleanText(item.text, `${at}.text`, TEXT_FORBIDDEN, 120,
                { length: rules('message-length'), chars: rules('message-chars') }, error, id) || '…';
            steps.push({ from, to, kind: item.kind, text });
            continue;
        }

        /* 09 alt / par 多段片段：每段各自查标签（par 没有条件）并递归读 steps */
        if ('branch' in item) {
            if (item.operator === 'alt') {
                const branch = item.branch.map((one, j) => ({
                    condition: sectionLabel(one.condition, `${at}.branch[${j}].condition`, id, rules, error) ?? '',
                    steps: validateSteps(one.steps, `${at}.branch[${j}].steps`, [...stepPath, j], idByLabel, rules, error),
                }));
                steps.push({ operator: 'alt', branch });
            } else {
                const branch = item.branch.map((one, j) => ({
                    steps: validateSteps(one.steps, `${at}.branch[${j}].steps`, [...stepPath, j], idByLabel, rules, error),
                }));
                steps.push({ operator: 'par', branch });
            }
            continue;
        }

        /* 10 单段交互框的 label：≤80 字符、不许 ，。、,. */
        const label = sectionLabel(item.label, `${at}.label`, id, rules, error) ?? '';
        const nested = validateSteps(item.steps, `${at}.steps`, [...stepPath, 0], idByLabel, rules, error);
        steps.push({ operator: item.operator, label, steps: nested });
    }
    return steps;
}
