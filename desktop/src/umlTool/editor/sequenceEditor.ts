/*
 * 手改顺序图的模型：模型就是校验后的 SeqSpec，结构由自家布局现排，参与者另带一份手改位移，
 * 消息也能带一份纵位移（拖过的那条在重画时单独错开）。
 * 层的走法是一串序号：[3] 是顶层第 4 步；[3, 1, 0] 是顶层第 4 步那个片段里、
 * 第 2 段（alt 的 else 那一段）的第 1 步——片段在中间，所以每深一层多两个号。
 *
 * 手工加的激活条不进源 JSON：只画进成品 SVG，重开手改区照那张图量回来。
 * 算法照消息画出来的那些条也能改：一动它就从自动那层摘下来、认领成手工条，认领记录也埋在 SVG 里。
 * 手画交互框同理：坐标只活在 SVG 里，源 JSON 只记它框住了哪些消息线的起点（给别处判断用）。
 */

import { FRAGMENT_RULE, sequenceStepsOf } from '../validation/sequenceValidation.ts';
import type { SeqFragmentKind, SeqFrameMove, SeqFrameOffsets, SeqMessageKind, SeqParticipantKind, SeqSchema, SeqStep } from '../validation/sequenceValidation.ts';
import { LIFELINE_TAIL } from '../constants.ts';
import { applyFragmentFrames, bottomLifelines, placeSequenceParticipants } from '../rendering/sequence/sequencePlacement.ts';
import { drawFreeFrames, drawManualActivations, fitFreeFrames, hideAutoActivations, markActivationClaims,
    markMessageShifts, svgMarksOf } from '../rendering/sequence/sequenceSvg.ts';
import { layoutMessageRows } from '../layout/sequenceLayout/main.ts';
import { renderSequenceModel } from '../rendering/sequence/main.ts';
import { applyDiagramTitle } from '../render.ts';
import { applyStyle } from '../rendering/styleApply.ts';
import type { StyleValues } from '../diagramStyles/styleDefs.ts';

/** 手工加的激活条：图上唯一的 id、贴在谁的命线上、上下沿（画布用户单位）、叠着时向右错开多少。
 *  这是画在 SVG 上的墨迹——源 JSON 里不记，重开手改区照存盘那张图量回来 */
export type SeqActivation = { id: string; participant: string; y: number; h: number; offset?: number };

/** 原图自带的激活条被认领过的那几条：只记坐标——贴谁、原来上沿在哪；自动那层别再画它。
 *  `at` 是开条的那条消息的 id：消息被上下拖过之后照着它再认一次 */
export type SeqActivationHide = { participant: string; y: number; at?: string | undefined };

/** 交互框里一条消息线的两头：起点在框里才有这一条。
 *  `text` 是那行消息正文——同一对参与者之间可能有好几条（自消息最常见），光靠 from/to 认不出是哪一条 */
export type SeqFrameLine = { from: string; to: string; text?: string };

/** 交互框的两个角（画布用户单位）：只活在存盘那张 SVG 里，源 JSON 不记 */
export type SeqFreeFrameBox = { x1: number; y1: number; x2: number; y2: number };

/** 手改模型里的一只手画框：图上唯一的 id、坐标（内存里用）、标题与框住了哪些消息线的起点。
 *  坐标只活在 SVG 里，源 JSON 只记标题与成员；`empty` 是从 SVG 读回来的「画在空处、一条线都没碰」的框——
 *  它只活在 SVG 与手改区，不进源 JSON，复制 JSON 重画时自然消失 */
export type SeqFreeFrame = SeqFreeFrameBox & { id: string; title: string; lines?: SeqFrameLine[] | undefined; empty?: boolean | undefined };

/** 手画交互框的默认标题：落手就写这一句，双击可改 */
export const FREE_FRAME_TITLE = '条件';

/** 手改中的一张顺序图：校验后的入参 + 手工激活条 + 已认领的自动激活条 + 手画交互框。
 *  后三份是手改区的墨迹：都画进 SVG，不进源 JSON（交互框的成员清单那一份除外） */
export type SequenceModel = {
    kind: 'sequence'
    title: string | null
    participants: { id: string; kind: SeqParticipantKind; label: string; x?: number; y?: number }[]
    steps: SeqStep[]
    activations: SeqActivation[];
    hiddenActivations: SeqActivationHide[];
    frames: SeqFreeFrame[];
};

/** 新旧激活条叠在一起时往右错开的距离：比条宽小，看着就是叠着的 */
export const ACTIVATION_STEP = 6;

/** @param value 任意值 @returns 保留一位小数；不是有限数给 null */
function tenth(value: unknown): number | null {
    const n = Number(value);
    return Number.isFinite(n) ? Math.round(n * 10) / 10 : null;
}

/**
 * 读源 JSON 里手工加的激活条：参与者按标签认人，上下沿与错开量过一遍数
 * @param raw 源里的 activations @param participants 已解析的参与者
 * @returns 认得出的激活条；参与者认不出、数字坏掉的条目跳过
 */
function activationsOf(raw: unknown, participants: SequenceModel['participants']): SeqActivation[] {
    if (!Array.isArray(raw)) return [];
    const idOf = new Map(participants.map(one => [one.label, one.id]));
    let serial = 0;
    return raw.flatMap(item => {
        if (typeof item !== 'object' || item === null) return [];
        const one = item as { participant?: unknown; y?: unknown; h?: unknown; offset?: unknown };
        const label = String(one.participant ?? '').replace(/\s+/g, ' ').trim();
        const id = idOf.get(label);
        const y = tenth(one.y), h = tenth(one.h), offset = tenth(one.offset);
        if (!id || y === null || h === null) return [];
        return [{
            id: `a${++serial}`, participant: id, y, h: Math.max(1, h),
            ...(offset !== null && offset !== 0 ? { offset } : {}),
        }];
    });
}

/**
 * 读源 JSON 里已认领的自动激活条：参与者按标签认人，原上沿过一遍数，开条消息的序号也顺手捡着
 * @param raw 源里的 hiddenActivations @param participants 已解析的参与者
 * @returns 认得出的认领记录；标签认不出、数字坏掉的条目跳过
 */
function hiddenActivationsOf(raw: unknown, participants: SequenceModel['participants']): SeqActivationHide[] {
    if (!Array.isArray(raw)) return [];
    const idOf = new Map(participants.map(one => [one.label, one.id]));
    return raw.flatMap(item => {
        if (typeof item !== 'object' || item === null) return [];
        const one = item as { participant?: unknown; y?: unknown; at?: unknown };
        const id = idOf.get(String(one.participant ?? '').replace(/\s+/g, ' ').trim());
        const y = tenth(one.y), at = String(one.at ?? '').trim();
        return id && y !== null ? [{
            participant: id, y,
            ...(at ? { at } : {}),
        }] : [];
    });
}

/** 源 JSON 里一只手画框：标题与成员。坐标是新存法里不该有的，老文件才带一份 */
type RawSeqFrame = { title: string; lines?: SeqFrameLine[]; box?: SeqFreeFrameBox };

/**
 * 读源里交互框记的那些「消息线两头」
 * @param raw 源里那一项的 lines @returns 认得出的线；一条都没有给 undefined
 */
function frameLinesOf(raw: unknown): SeqFrameLine[] | undefined {
    if (!Array.isArray(raw)) return undefined;
    const lines = raw.flatMap(item => {
        if (typeof item !== 'object' || item === null) return [];
        const one = item as { from?: unknown; to?: unknown; text?: unknown };
        const from = String(one.from ?? '').replace(/\s+/g, ' ').trim();
        const to = String(one.to ?? '').replace(/\s+/g, ' ').trim();
        const text = String(one.text ?? '').replace(/\s+/g, ' ').trim();
        return from || to ? [{ from, to, ...(text ? { text } : {}) }] : [];
    });
    return lines.length > 0 ? lines : undefined;
}

/**
 * 读源 JSON 里的手画交互框：标题、框住了哪些线，外加老文件才有的两个角
 * @param raw 源里的 frames @returns 认得出的条目（新存法没有坐标）
 */
function framesOf(raw: unknown): RawSeqFrame[] {
    if (!Array.isArray(raw)) return [];
    return raw.flatMap(item => {
        if (typeof item !== 'object' || item === null) return [];
        const one = item as { x1?: unknown; y1?: unknown; x2?: unknown; y2?: unknown; title?: unknown; lines?: unknown };
        const x1 = tenth(one.x1), y1 = tenth(one.y1), x2 = tenth(one.x2), y2 = tenth(one.y2);
        const box = x1 !== null && y1 !== null && x2 !== null && y2 !== null
            ? { x1: Math.min(x1, x2), y1: Math.min(y1, y2), x2: Math.max(x1, x2), y2: Math.max(y1, y2) }
            : undefined;
        const lines = frameLinesOf(one.lines);
        if (!box && !lines) return [];
        return [{
            title: String(one.title ?? '').replace(/\s+/g, ' ').trim() || FREE_FRAME_TITLE,
            ...(lines ? { lines } : {}), ...(box ? { box } : {}),
        }];
    });
}

/**
 * 存盘那张 SVG 给坐标与标题、JSON 给成员：按先后一一对上。
 * 图上量不到框（图是被复制出去的 JSON 重画过的）就照成员清单里的线现量一只（只圈起点）；
 * 老文件才回头用 JSON 里那份坐标
 * @param placed 从 SVG 量回来的框 @param entries JSON 里的条目 @param svg 手上那张图 @param idOf 参与者标签 → id
 * @returns 手改模型里的框
 */
function mergeFrames(placed: readonly SeqFreeFrame[], entries: readonly RawSeqFrame[],
    svg: string | undefined, idOf: ReadonlyMap<string, string>): SeqFreeFrame[] {
    /* 图上的框分两种：画在空处、一条线都没碰的（带 empty 记号，不进 JSON）与要跟 JSON 成员对上的。
       后者按先后一一配：坐标信图、成员与标题信 JSON */
    const paired = placed.filter(frame => !frame.empty);
    if (placed.length > 0 && (entries.length === 0 || paired.length === entries.length)) {
        let entryAt = 0;
        return placed.map(frame => {
            if (frame.empty) return { ...frame, empty: undefined };
            const entry = entries[entryAt++];
            return {
                ...frame, empty: undefined,
                title: entry?.title ?? frame.title,
                ...(entry?.lines ? { lines: entry.lines } : {}),
            };
        });
    }

    /* 图上没有框（源 JSON 被复制出去重画过），或两边对不上号：照成员清单里的线现量 */
    const labelOf = new Map([...idOf].map(([label, id]) => [id, label]));
    const fitted = svg
        ? fitFreeFrames(svg, entries.flatMap(entry => entry.lines ? [{
            title: entry.title,
            lines: entry.lines.map(one => ({
                from: idOf.get(one.from) ?? one.from,
                to: idOf.get(one.to) ?? one.to,
            })),
        }] : [])).map(frame => ({
            ...frame,
            ...(frame.lines ? {
                lines: frame.lines.map(one => ({
                    from: labelOf.get(one.from) ?? one.from,
                    to: labelOf.get(one.to) ?? one.to,
                })),
            } : {}),
        }))
        : [];
    if (fitted.length > 0) return fitted;
    return entries.flatMap((entry, index) => entry.box
        ? [{
            ...entry.box, id: `fr${index + 1}`, title: entry.title,
            ...(entry.lines ? { lines: entry.lines } : {}),
        }] : []);
}

/**
 * 重开时源 JSON 不带消息 id，校验会按当前顺序重新编号；存盘 SVG 里认领记录的 `at`
 * 还是上一轮的号，照图上消息的先后一一换过来（两边同一套遍历顺序）
 * @param model 刚读出来的手改模型 @param svg 存盘那张图
 * @returns `at` 换成本轮消息 id 的模型
 */
function remapClaimIds(model: SequenceModel, svg: string | undefined): SequenceModel {
    if (!svg) return model;
    const drawn = [...svg.matchAll(/<[^>]*\bdata-et="message"[^>]*>/g)].flatMap(match => {
        const id = /data-id="([^"]*)"/.exec(match[0]);
        return id ? [id[1]!] : [];
    });
    const messages = flattenMessages(model);
    if (drawn.length !== messages.length) return model;
    const idOf = new Map<string, string>();
    drawn.forEach((old, index) => {
        const id = messages[index]!.message.id;
        idOf.set(old, id);
        idOf.set(String(index), id);   // 更老的文件里 at 存的是序号
    });
    return {
        ...model,
        hiddenActivations: model.hiddenActivations.map(one =>
            one.at && idOf.has(one.at) ? { ...one, at: idOf.get(one.at) } : one),
    };
}

/** 一条消息、一个片段，各自带上它在模型里的层路径 */
export type SeqMessage = Extract<SeqStep, { step: 'message' }>;
export type SeqFragment = Extract<SeqStep, { step: 'fragment' }>;
export type SeqMessageEntry = { message: SeqMessage; path: number[] };
export type SeqFragmentEntry = { fragment: SeqFragment; path: number[] };

/**
 * 一棵手改模型：源 JSON 出结构与文字，存盘那张 SVG 出墨迹（参与者位移、激活条、交互框的坐标）
 * @param spec 已校验的顺序图 @param input 原始手改信息 @param svg 存盘的图 @returns 手改模型
 */
export function extractSequenceModel(spec: SeqSchema, input: unknown, svg?: string): SequenceModel | null {
    if (typeof input !== 'object' || input === null || !('participants' in input)) return null;
    try {
        const raw = input as { activations?: unknown; hiddenActivations?: unknown; frames?: unknown };
        const marks = svg ? svgMarksOf(svg) : null;
        const baseParticipants = (spec.participants ?? []).map(one => ({ id: one.id, kind: one.kind, label: one.label }));
        const idByLabel = new Map(baseParticipants.map(one => [one.label, one.id]));
        const moves = new Map((marks?.participantMoves ?? []).map(one => [one.id, one]));
        const participants = baseParticipants.map(one => {
            const move = moves.get(one.id);
            return move ? { ...one, ...(move.x !== undefined ? { x: move.x } : {}), ...(move.y !== undefined ? { y: move.y } : {}) } : one;
        });
        const placements = new Map((marks?.fragmentPlacements ?? []).map(one => [one.id, one]));
        const placeFragments = (steps: SeqStep[]): SeqStep[] => steps.map(step => {
            if (step.step !== 'fragment') return step;
            const placement = placements.get(step.id);
            const placed = placement
                ? { ...step, ...(placement.frame ? { frame: placement.frame } : {}), ...(placement.move ? { move: placement.move } : {}) }
                : step;
            return { ...placed, sections: placed.sections.map(section => ({ ...section, steps: placeFragments(section.steps) })) };
        });
        const shiftByIndex = new Map((marks?.messageShifts ?? []).map(one => [one.index, one.dy]));
        let messageAt = 0;
        const placeMessages = (steps: SeqStep[]): SeqStep[] => steps.map(step => {
            if (step.step === 'message') {
                const dy = shiftByIndex.get(messageAt++);
                return dy ? { ...step, dy } : step;
            }
            return { ...step, sections: step.sections.map(section => ({ ...section, steps: placeMessages(section.steps) })) };
        });
        return remapClaimIds({
            kind: 'sequence',
            title: spec.title ?? null,
            participants,
            steps: placeMessages(placeFragments(sequenceStepsOf(spec.steps))),
            /* 激活条只活在存盘那张 SVG 里；老文件 JSON 里还留着的那份当迁移兜底 */
            activations: marks && marks.activations.length > 0 ? marks.activations
                : activationsOf(raw.activations, baseParticipants),
            hiddenActivations: marks && marks.hiddenActivations.length > 0 ? marks.hiddenActivations
                : hiddenActivationsOf(raw.hiddenActivations, baseParticipants),
            frames: mergeFrames(marks?.frames ?? [], framesOf(raw.frames), svg, idByLabel),
        }, svg);
    } catch {
        return null;
    }
}

/**
 * 一张顺序图重画成 SVG：自动布局排版、补标题、摘掉已认领的自动激活条、织这张图冻着的样式、
 * 补上手工激活条，最后落手改拖出来的位移
 * @param model 手改模型 @param styleKind 信封里的图种（织样式用） @param style 冻着的那套样式
 * @returns 可直接进画布的 SVG 原文（不合格的模型会抛，调用方接住）
 */
export async function composeSequenceSvg(model: SequenceModel, styleKind: string, style: StyleValues): Promise<string> {
    /* 手写布局一次排完（消息的 quiet/dy 都由布局照模型落） */
    const laidOut = applyDiagramTitle(renderSequenceModel({ ...model, style }), model.title);
    /* 已被认领成手工条的那些自动条：自动那层摘掉，改由 drawManualActivations 画 */
    const svg = drawFreeFrames(hideAutoActivations(laidOut, model.hiddenActivations), model.frames);

    /* 生命线只画到内容真正到底的地方（与预览区一致），且比最底下那条消息/激活条再多伸一截；
       手工激活条拖得更下面时，线跟着它延长 */
    const naturalBottom = viewBottomOf(svg);
    const bottom = naturalBottom === null ? null
        : Math.max(naturalBottom, ...model.activations.map(one => one.y + one.h)) + LIFELINE_TAIL;
    /* 认领记录也埋进成品 SVG：源 JSON 不记它们，重开手改区照这张图量回来 */
    const drawn = markActivationClaims(drawManualActivations(svg, model.activations), model.hiddenActivations);
    /* 手工激活条排在织样式前头：它写的是默认那身行头，织样式那一步照「激活条」那一档再统一换装 */
    const placed = placeSequenceParticipants(
        applyStyle(bottom === null ? drawn : bottomLifelines(drawn, bottom), styleKind, style), model);

    /* 摆过框的片段放到最后：参与者挪过之后框的自动落点才是终值，手拉的偏移与平移叠在它上头 */
    const placements = drawnFragments(model)
        .flatMap(entry => entry.fragment.fragment !== 'rect' && (entry.fragment.frame || entry.fragment.move)
            ? [{ id: entry.fragment.id, frame: entry.fragment.frame, move: entry.fragment.move }] : []);
    const framed = applyFragmentFrames(placed, placements);
    /* 消息的上下位移也埋进成品 SVG：源 JSON 不记它们，重开手改区照这张图量回来 */
    const shifts = flattenMessages(model).flatMap((entry, index) =>
        entry.message.dy ? [{ index, dy: entry.message.dy }] : []);
    return markMessageShifts(framed, shifts);
}

/** @param svg 整张 SVG @returns 取景框的底边；没有 viewBox 给 null */
function viewBottomOf(svg: string): number | null {
    const found = /viewBox="([-\d.]+) ([-\d.]+) ([\d.]+) ([\d.]+)"/.exec(svg);
    return found ? Number(found[2]) + Number(found[4]) : null;
}

/** @param steps 这一层的步 @param out 攒消息 id 用 @returns 无（深度优先收全） */
function collectMessageIds(steps: SeqStep[], out: Set<string>): void {
    for (const step of steps) {
        if (step.step === 'message') { out.add(step.id); continue; }
        for (const section of step.sections) collectMessageIds(section.steps, out);
    }
}

/** @param steps 这一层的步 @param base 这一层从哪条路径起算 @param out 攒消息用 @returns 无（深度优先摊平） */
function walkMessages(steps: SeqStep[], base: number[], out: SeqMessageEntry[]): void {
    steps.forEach((step, index) => {
        const path = [...base, index];
        if (step.step === 'message') { out.push({ message: step, path }); return; }
        step.sections.forEach((section, at) => walkMessages(section.steps, [...path, at], out));
    });
}

/** @param steps 这一层的步 @param base 这一层从哪条路径起算 @param out 攒片段用 @returns 无（深度优先摊平） */
function walkFragments(steps: SeqStep[], base: number[], out: SeqFragmentEntry[]): void {
    steps.forEach((step, index) => {
        if (step.step !== 'fragment') return;
        const path = [...base, index];
        out.push({ fragment: step, path });
        step.sections.forEach((section, at) => walkFragments(section.steps, [...path, at], out));
    });
}

/** @param model 手改模型 @returns 从上到下的全部消息（与图上画出来的先后一致） */
export function flattenMessages(model: SequenceModel): SeqMessageEntry[] {
    const out: SeqMessageEntry[] = [];
    walkMessages(model.steps, [], out);
    return out;
}

/** @param model 手改模型 @returns 从外到内的全部片段（外层片段排在里层前面） */
export function flattenFragments(model: SequenceModel): SeqFragmentEntry[] {
    const out: SeqFragmentEntry[] = [];
    walkFragments(model.steps, [], out);
    return out;
}

/**
 * @param steps 这一层 @param base 这一层从哪条路径起算 @param out 攒片段用
 * @returns 无：先走各段里的子片段，再把这一片压进去（配对收口时才落笔画框）
 */
function walkDrawnFragments(steps: SeqStep[], base: number[], out: SeqFragmentEntry[]): void {
    steps.forEach((step, index) => {
        if (step.step !== 'fragment') return;
        const path = [...base, index];
        step.sections.forEach((section, at) => walkDrawnFragments(section.steps, [...path, at], out));
        out.push({ fragment: step, path });
    });
}

/** @param model 手改模型 @returns 按图上落笔先后（从内到外）的片段：图里 control-structure 组就是这个次序 */
export function drawnFragments(model: SequenceModel): SeqFragmentEntry[] {
    const out: SeqFragmentEntry[] = [];
    walkDrawnFragments(model.steps, [], out);
    return out;
}

/**
 * 按层路径找一步
 * @param model 手改模型 @param path 层路径
 * @returns 那一步；路径断了给 null
 */
export function stepAt(model: SequenceModel, path: number[]): SeqStep | null {
    const at = (steps: SeqStep[], rest: number[]): SeqStep | null => {
        const step = steps[rest[0] ?? -1];
        if (!step) return null;
        if (rest.length === 1) return step;
        if (step.step !== 'fragment') return null;
        const section = step.sections[rest[1] ?? -1];
        return section ? at(section.steps, rest.slice(2)) : null;
    };
    return at(model.steps, path);
}

/**
 * 改一步：把那一层重排成新数组
 * @param model 手改模型 @param path 要改的那步 @param change 收原步、给新步
 * @returns 改过的新模型（原对象不动）
 */
function updateStep(model: SequenceModel, path: number[], change: (step: SeqStep) => SeqStep): SequenceModel {
    const rewrite = (steps: SeqStep[], rest: number[]): SeqStep[] => {
        const index = rest[0] ?? -1;
        const step = steps[index];
        if (!step) return steps;
        if (rest.length === 1) return steps.map((one, i) => i === index ? change(step) : one);
        if (step.step !== 'fragment') return steps;
        const sectionIndex = rest[1] ?? -1;
        const sections = step.sections.map((section, i) =>
            i === sectionIndex ? { ...section, steps: rewrite(section.steps, rest.slice(2)) } : section);
        return steps.map((one, i) => i === index ? { ...step, sections } : one);
    };
    return { ...model, steps: rewrite(model.steps, path) };
}

/** @param model 手改模型 @param path 哪条消息 @param text 新正文 @returns 改过的新模型 */
export function renameMessage(model: SequenceModel, path: number[], text: string): SequenceModel {
    return updateStep(model, path, step => step.step === 'message' ? { ...step, text } : step);
}

/**
 * 把一步插进指定容器层：顶层或某片段某段
 * @param steps 这一层 @param containerPath 容器路径：[] 顶层，[片段下标, 段下标, ...] 逐层深入
 * @param index 插到这一层第几步之前 @param item 要插的步 @returns 插好之后的这一层；路径断了原样退回
 */
function insertStepIn(steps: SeqStep[], containerPath: number[], index: number, item: SeqStep): SeqStep[] {
    if (containerPath.length === 0) {
        const list = [...steps];
        list.splice(Math.max(0, Math.min(index, list.length)), 0, item);
        return list;
    }
    const stepIndex = containerPath[0], sectionIndex = containerPath[1];
    const step = stepIndex === undefined ? undefined : steps[stepIndex];
    if (!step || step.step !== 'fragment' || sectionIndex === undefined) return steps;
    if (!step.sections[sectionIndex]) return steps;
    const sections = step.sections.map((section, at) => at === sectionIndex
        ? { ...section, steps: insertStepIn(section.steps, containerPath.slice(2), index, item) } : section);
    return steps.map((one, at) => at === stepIndex ? { ...step, sections } : one);
}

/**
 * 在指定层（顶层或某片段某段）的 steps 里插一条消息（先给个正文，双击可改）。
 * 手改区画的消息一律 quiet：不自动补激活条，要条子自己拿激活条工具加
 * @param model 手改模型 @param containerPath 容器路径：[] 顶层，[片段下标, 段下标, ...] 逐层深入
 * @param index 插到这一层第几步之前 @param from 发信人 @param to 收信人
 * @param kind 线型：同步 / 异步 / 返回 @param text 正文
 * @returns 添过的新模型
 */
export function addMessage(model: SequenceModel, containerPath: number[], index: number,
    from: string, to: string, kind: SeqMessageKind, text = '消息'): SequenceModel {
    const message: SeqStep = { step: 'message', id: nextMessageId(model), from, to, kind, text, quiet: true };
    return { ...model, steps: insertStepIn(model.steps, containerPath, index, message) };
}

/** @param model 手改模型 @returns 下一个空闲的消息 id（s1、s2…） */
function nextMessageId(model: SequenceModel): string {
    const taken = new Set<string>();
    collectMessageIds(model.steps, taken);
    let serial = 1;
    while (taken.has(`s${serial}`)) serial++;
    return `s${serial}`;
}

/** @param model 手改模型 @param id 哪个参与者 @param label 新名字 @returns 改过的新模型 */
export function renameParticipant(model: SequenceModel, id: string, label: string): SequenceModel {
    return { ...model, participants: model.participants.map(one => one.id === id ? { ...one, label } : one) };
}

/**
 * 把一条消息上下挪：只记位移，重画时照它把线连同那行字错开自动排版排的那一行
 * @param model 手改模型 @param path 哪条消息 @param dy 新的纵向位移（用户单位，0 就是回原位）
 * @returns 改过的新模型；路径不指消息或位移没变时原样退回
 */
export function shiftMessage(model: SequenceModel, path: number[], dy: number): SequenceModel {
    const target = stepAt(model, path);
    const next = tenthOf(dy);
    if (!target || target.step !== 'message' || (target.dy ?? 0) === next) return model;
    return updateStep(model, path, step => step.step === 'message'
        ? { ...step, dy: next === 0 ? undefined : next } : step);
}

/**
 * 把一条消息挪到另一层（或同层另一个位置）：从原处摘下、插进目标容器；
 * 临时纵位移清掉，位置交给 JSON 里的先后次序与片段归属
 * @param model 手改模型 @param fromPath 消息的层路径 @param containerPath 目标容器路径 @param index 目标层插入位置
 * @returns 改过的新模型；路径或目标无效时原样退回
 */
export function moveMessage(model: SequenceModel, fromPath: number[], containerPath: number[], index: number): SequenceModel {
    const target = stepAt(model, fromPath);
    if (!target || target.step !== 'message') return model;
    const removed = dropStep(model.steps, fromPath);
    const moved: SeqStep = { ...target, dy: undefined };
    const steps = insertStepIn(removed, containerPath, index, moved);
    return steps === removed ? model : { ...model, steps };
}

/**
 * 删掉一条消息：只去这一步，重画时照剩下的重排
 * @param model 手改模型 @param path 消息的层路径
 * @returns 改过的新模型；路径不指消息时原样退回
 */
export function removeMessage(model: SequenceModel, path: number[]): SequenceModel {
    const target = stepAt(model, path);
    if (!target || target.step !== 'message') return model;
    return {
        ...model,
        steps: dropStep(model.steps, path),
        /* 这条消息开的自动激活条认领记录一并摘掉；别的消息 id 不动，记录照旧有效 */
        hiddenActivations: model.hiddenActivations.filter(one => one.at !== target.id),
    };
}

/**
 * 去掉一层路径指的那一步：片段里的那一步拿掉后，空段与空片段都留着（框还在）
 * @param steps 这一层 @param rest 还剩的层路径 @returns 去掉那一步之后的这一层
 */
function dropStep(steps: SeqStep[], rest: number[]): SeqStep[] {
    const index = rest[0] ?? -1;
    const step = steps[index];
    if (!step) return steps;
    if (rest.length === 1) return steps.filter((_, at) => at !== index);
    if (step.step !== 'fragment') return steps;
    const sectionIndex = rest[1] ?? -1;
    const sections = step.sections.map((section, at) => at === sectionIndex
        ? { ...section, steps: dropStep(section.steps, rest.slice(2)) } : section);
    return steps.map((one, at) => at === index ? { ...step, sections } : one);
}

/**
 * 删掉一位参与者：发给他、由他发出的消息一并走（生命线与激活条都是照消息现画的），
 * 只剩空架子的片段也一起收掉
 * @param model 手改模型 @param id 要删的参与者
 * @returns 改过的新模型；模型里没有这条参与者就原样退回
 */
export function removeParticipant(model: SequenceModel, id: string): SequenceModel {
    if (!model.participants.some(one => one.id === id)) return model;

    /** @param steps 这一层 @returns 剔掉与它有关的消息之后的这一层（空了的片段整只收掉） */
    const prune = (steps: SeqStep[]): SeqStep[] => steps.flatMap((step): SeqStep[] => {
        if (step.step === 'message') return step.from === id || step.to === id ? [] : [step];
        const sections = step.sections.map(section => ({ ...section, steps: prune(section.steps) }));
        return sections.some(section => section.steps.length > 0) ? [{ ...step, sections }] : [];
    });

    const steps = prune(model.steps);
    const alive = new Set<string>();
    collectMessageIds(steps, alive);
    return {
        ...model,
        participants: model.participants.filter(one => one.id !== id),
        activations: model.activations.filter(one => one.participant !== id),
        /* 只留下开条消息还在的认领记录：消息 id 不重排，其余记录照旧有效 */
        hiddenActivations: model.hiddenActivations.filter(one =>
            one.participant !== id && (one.at === undefined || alive.has(one.at))),
        steps,
    };
}

/**
 * 手工加一条激活条：点在哪条生命线的哪一高度就落在哪，已有叠着的条就往右错开一档。
 * 原图自带（照消息画出来的）那些条不在模型里，它们占的那一档由面板量完从 base 递进来
 * @param model 手改模型 @param participant 贴在哪位参与者身上 @param y 上沿 @param h 高
 * @param base 原图自带的条已经占到的错开量（没有就是 0）
 * @returns 添过的新模型
 */
export function addActivation(model: SequenceModel, participant: string, y: number, h: number, base = 0): SequenceModel {
    const overlapping = model.activations.filter(one =>
        one.participant === participant && one.y < y + h && y < one.y + one.h);
    const offset = Math.max(
        overlapping.length === 0 ? 0 : Math.max(...overlapping.map(one => one.offset ?? 0)) + ACTIVATION_STEP,
        base);
    return {
        ...model,
        activations: [...model.activations, {
            id: nextActivationId(model),
            participant, y: Math.round(y * 10) / 10, h: Math.round(h * 10) / 10,
            ...(offset > 0 ? { offset } : {}),
        }],
    };
}

/** @param model 手改模型 @returns 下一个没被占用的激活条 id */
function nextActivationId(model: SequenceModel): string {
    const taken = new Set(model.activations.map(one => one.id));
    let serial = model.activations.length + 1;
    while (taken.has(`a${serial}`)) serial++;
    return `a${serial}`;
}

/**
 * 把原图自带的激活条认领成手工条：自动那层按 (参与者, 原上沿) 记一笔不再画，
 * 手工这叠照给定上下沿补一条；之后拉伸、拖动、删除都走手工条那条路
 * @param model 手改模型 @param participant 贴在哪位参与者身上 @param from 原条的上沿（认条用）
 * @param y 新条的上沿 @param h 新条的高 @param at 开条的那条消息的 id（消息挪过之后照样认得出）
 * @returns 认领过的新模型
 */
export function materializeActivation(model: SequenceModel, participant: string,
    from: number, y: number, h: number, at?: string): SequenceModel {
    const claimed = model.hiddenActivations.some(one =>
        one.participant === participant && Math.abs(one.y - from) < 0.5);
    return {
        ...model,
        hiddenActivations: claimed ? model.hiddenActivations
            : [...model.hiddenActivations, { participant, y: from, ...(at !== undefined ? { at } : {}) }],
        activations: [...model.activations, { id: nextActivationId(model), participant, y, h }],
    };
}

/**
 * 拖过上下沿之后把新的上下沿写回模型
 * @param model 手改模型 @param id 哪条激活条 @param y 新的上沿 @param h 新的高
 * @returns 改过的新模型；id 认不出或没变就原样退回
 */
export function resizeActivation(model: SequenceModel, id: string, y: number, h: number): SequenceModel {
    const one = model.activations.find(item => item.id === id);
    if (!one || (one.y === y && one.h === h)) return model;
    return { ...model, activations: model.activations.map(item => item.id === id ? { ...item, y, h } : item) };
}

/**
 * 整条激活条沿着生命线上下挪：只换上沿，高与错开量都不动
 * @param model 手改模型 @param id 哪条激活条 @param y 新的上沿
 * @returns 改过的新模型；id 认不出或没变就原样退回
 */
export function moveActivation(model: SequenceModel, id: string, y: number): SequenceModel {
    const one = model.activations.find(item => item.id === id);
    if (!one || one.y === y) return model;
    return { ...model, activations: model.activations.map(item => item.id === id ? { ...item, y } : item) };
}

/** @param model 手改模型 @param id 哪条激活条 @returns 删掉它之后的新模型；id 认不出原样退回 */
export function removeActivation(model: SequenceModel, id: string): SequenceModel {
    if (!model.activations.some(one => one.id === id)) return model;
    return { ...model, activations: model.activations.filter(one => one.id !== id) };
}

/**
 * 删掉一个交互片段：只去框——里面的消息与子片段按段序摊平，原样留在原处
 * @param model 手改模型 @param path 片段在模型里的层路径
 * @returns 改过的新模型；路径不指片段时原样退回
 */
export function removeFragment(model: SequenceModel, path: number[]): SequenceModel {
    const target = stepAt(model, path);
    if (!target || target.step !== 'fragment') return model;

    /** @param steps 这一层 @param rest 还剩的层路径 @returns 去掉那层框、内容接回原位的这一层 */
    const unwrap = (steps: SeqStep[], rest: number[]): SeqStep[] => {
        const index = rest[0] ?? -1;
        const step = steps[index];
        if (!step) return steps;
        if (rest.length === 1) {
            if (step.step !== 'fragment') return steps;
            const inner = step.sections.flatMap(section => section.steps);
            return [...steps.slice(0, index), ...inner, ...steps.slice(index + 1)];
        }
        if (step.step !== 'fragment') return steps;
        const sectionIndex = rest[1] ?? -1;
        const sections = step.sections.map((section, at) =>
            at === sectionIndex ? { ...section, steps: unwrap(section.steps, rest.slice(2)) } : section);
        return steps.map((one, at) => at === index ? { ...step, sections } : one);
    };
    return { ...model, steps: unwrap(model.steps, path) };
}

/** 手改区能现加的那两种参与者：火柴人（actor）还是对象（boundary，矩形/图标随档位画） */
export type AddableKind = 'actor' | 'boundary';

/** @param frame 任意两个角与标题 @returns 交点摆正、留一位小数的框；标题空的回落默认那句，成员原样留着 */
function normalizeFreeFrame(frame: SeqFreeFrame): SeqFreeFrame {
    return {
        ...frame,
        x1: tenthOf(Math.min(frame.x1, frame.x2)), y1: tenthOf(Math.min(frame.y1, frame.y2)),
        x2: tenthOf(Math.max(frame.x1, frame.x2)), y2: tenthOf(Math.max(frame.y1, frame.y2)),
        title: frame.title.replace(/\s+/g, ' ').trim() || FREE_FRAME_TITLE,
    };
}

/**
 * 按 steps 路径取某一层的步骤表
 * @param model 手改模型 @param path 容器 steps 路径（[] 是顶层；[1] 是顶层第 2 步片段的 steps）
 * @returns 那一层的步骤；路径断了给 null
 */
export function stepsAtPath(model: SequenceModel, path: number[]): SeqStep[] | null {
    let list = model.steps;
    for (const index of path) {
        const step = list[index];
        if (!step || step.step !== 'fragment') return null;
        const section = step.sections[0];
        if (!section) return null;
        list = section.steps;
    }
    return list;
}

/**
 * 排版重排后把激活条跟着消息平移：按每条激活条所贴的参与者，取它条内最上面那条消息的纵位移
 * @param before 改前模型 @param after 改后模型 @returns 激活条与认领记录已跟着消息挪过的新模型
 */
function followActivationShifts(before: SequenceModel, after: SequenceModel): SequenceModel {
    if (before.activations.length === 0 && before.hiddenActivations.length === 0) return after;
    const newY = new Map(layoutMessageRows(after).map(one => [one.id, one.y]));
    const rows = layoutMessageRows(before).flatMap(one => {
        const y = newY.get(one.id);
        return y === undefined ? [] : [{ ...one, delta: y - one.y }];
    });
    if (rows.length === 0) return after;

    /** @param participant 贴谁 @param y 激活条上沿 @param h 激活条高 @returns 跟着哪条消息挪、挪多少 */
    const deltaOf = (participant: string, y: number, h: number): number => {
        const own = rows.filter(one => one.from === participant || one.to === participant);
        const pool = own.length > 0 ? own : rows;
        const inside = pool.filter(one => one.y >= y - 5 && one.y <= y + h + 5);
        if (inside.length > 0) return inside.reduce((top, one) => one.y < top.y ? one : top).delta;
        return pool.reduce((best, one) => Math.abs(one.y - y) < Math.abs(best.y - y) ? one : best).delta;
    };
    return {
        ...after,
        activations: after.activations.map(one => ({ ...one, y: tenthOf(one.y + deltaOf(one.participant, one.y, one.h)) })),
        hiddenActivations: after.hiddenActivations.map(one => ({ ...one, y: tenthOf(one.y + deltaOf(one.participant, one.y, 0)) })),
    };
}

/**
 * 把目标层里一段连续步骤原样包进一个 Fragment：已有片段与消息对象不动，激活条跟着消息挪
 * @param model 手改模型 @param containerPath 目标层 steps 路径 @param start 区间起点 @param end 区间终点（含）
 * @param fragment 片段种类 @param label 片段标题
 * @returns 改过的新模型；路径或区间无效时原样退回
 */
export function wrapStepsInFragment(model: SequenceModel, containerPath: number[], start: number, end: number,
    fragment: SeqFragmentKind = 'opt', label = FREE_FRAME_TITLE): SequenceModel {
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start) return model;

    const taken = new Set<string>();
    const collect = (steps: SeqStep[]): void => {
        for (const step of steps) if (step.step === 'fragment') {
            taken.add(step.id);
            step.sections.forEach(section => collect(section.steps));
        }
    };
    collect(model.steps);
    let serial = 1;
    const nextId = (): string => {
        while (taken.has(`f${serial}`)) serial++;
        const id = `f${serial}`;
        taken.add(id);
        return id;
    };

    const replace = (steps: SeqStep[], path: number[]): SeqStep[] | null => {
        if (path.length === 0) {
            if (end >= steps.length) return null;
            const wrapped = steps.slice(start, end + 1);
            const created: SeqStep = { step: 'fragment', id: nextId(), fragment, sections: [{ label, steps: wrapped }] };
            return [...steps.slice(0, start), created, ...steps.slice(end + 1)];
        }
        const index = path[0]!;
        const step = steps[index];
        if (!step || step.step !== 'fragment' || !step.sections[0]) return null;
        const inner = replace(step.sections[0].steps, path.slice(1));
        if (!inner) return null;
        return steps.map((one, at) => at === index && one.step === 'fragment'
            ? { ...one, sections: one.sections.map((section, sectionAt) => sectionAt === 0 ? { ...section, steps: inner } : section) }
            : one);
    };
    const steps = replace(model.steps, containerPath);
    return steps ? followActivationShifts(model, { ...model, steps }) : model;
}

/**
 * 添一只手画的交互框：按两个角记一笔（坐标摆正）并起个好认的标题。
 * 框住了哪些消息线要等它上屏才量得出来，由面板照几何补进 lines
 * @param model 手改模型 @param rect 拖出来的两个角（画布用户单位） @param title 角标旁那行标题（默认「条件」）
 * @returns 添过的新模型
 */
export function addFreeFrame(model: SequenceModel, rect: Pick<SeqFreeFrame, 'x1' | 'y1' | 'x2' | 'y2'>,
    title = FREE_FRAME_TITLE): SequenceModel {
    return {
        ...model,
        frames: [...model.frames, normalizeFreeFrame({ ...rect, id: nextFreeFrameId(model), title })],
    };
}

/** @param model 手改模型 @returns 下一个没被占用的手画框 id */
function nextFreeFrameId(model: SequenceModel): string {
    const taken = new Set(model.frames.map(one => one.id));
    let serial = model.frames.length + 1;
    while (taken.has(`fr${serial}`)) serial++;
    return `fr${serial}`;
}

/**
 * 改一只手画交互框的两个角（平移或拉边之后写回），标题与成员原样留着
 * @param model 手改模型 @param id 框的 id @param rect 新的两个角
 * @returns 改过的新模型；id 认不出或没变时原样退回
 */
export function setFreeFrame(model: SequenceModel, id: string, rect: Pick<SeqFreeFrame, 'x1' | 'y1' | 'x2' | 'y2'>): SequenceModel {
    const before = model.frames.find(one => one.id === id);
    if (!before) return model;
    const next = normalizeFreeFrame({ ...before, ...rect });
    if (before.x1 === next.x1 && before.y1 === next.y1 && before.x2 === next.x2 && before.y2 === next.y2) return model;
    return { ...model, frames: model.frames.map(one => one.id === id ? next : one) };
}

/**
 * 记下框里那些消息线的两头（面板照几何量出来写回，源 JSON 里就存这一份）
 * @param model 手改模型 @param id 框的 id @param lines 框住了哪些线；空表就把这一笔摘掉
 * @returns 改过的新模型；id 认不出或一条没变时原样退回
 */
export function setFreeFrameLines(model: SequenceModel, id: string, lines: SeqFrameLine[]): SequenceModel {
    const before = model.frames.find(one => one.id === id);
    if (!before) return model;
    const old = before.lines ?? [];
    if (old.length === lines.length && old.every((one, at) => one.from === lines[at]!.from
        && one.to === lines[at]!.to && (one.text ?? '') === (lines[at]!.text ?? '')))
        return model;
    return {
        ...model,
        frames: model.frames.map(one => one.id === id
            ? { ...one, lines: lines.length > 0 ? lines : undefined } : one),
    };
}

/**
 * 改手画交互框角标旁那行标题
 * @param model 手改模型 @param id 框的 id @param title 新标题（空串回落默认那句）
 * @returns 改过的新模型；id 认不出或标题没变时原样退回
 */
export function setFreeFrameTitle(model: SequenceModel, id: string, title: string): SequenceModel {
    const before = model.frames.find(one => one.id === id);
    if (!before) return model;
    const next = title.replace(/\s+/g, ' ').trim() || FREE_FRAME_TITLE;
    if (before.title === next) return model;
    return { ...model, frames: model.frames.map(one => one.id === id ? { ...one, title: next } : one) };
}

/** @param model 手改模型 @param id 框的 id @returns 删掉它之后的新模型；id 认不出原样退回 */
export function removeFreeFrame(model: SequenceModel, id: string): SequenceModel {
    if (!model.frames.some(one => one.id === id)) return model;
    return { ...model, frames: model.frames.filter(one => one.id !== id) };
}

/**
 * 添一位参与者（火柴人或对象）：接在最后一位后面，纵向跟现有那排走——
 * 整排一起拖过的话各自都记着同一个 y，照搬过来高度才对得齐
 * @param model 手改模型 @param kind 加火柴人还是对象（默认火柴人）
 * @returns 添过的新模型；新 id 与现有的不撞
 */
export function addParticipant(model: SequenceModel, kind: AddableKind = 'actor'): SequenceModel {
    const prefix = kind === 'actor' ? 'A' : 'P';
    const taken = new Set(model.participants.map(one => one.id));
    let serial = model.participants.length + 1;
    while (taken.has(`${prefix}${serial}`)) serial++;
    const y = model.participants.find(one => one.y !== undefined)?.y;
    const added: SequenceModel['participants'][number] = {
        id: `${prefix}${serial}`, kind, label: `${kind === 'actor' ? '参与者' : '对象'}${serial}`,
        ...(y !== undefined ? { y } : {}),
    };
    return { ...model, participants: [...model.participants, added] };
}

/**
 * 换交互片段的种类（左上角那枚角标上的 alt/opt/loop/par）。
 * 单段的换成多段的要补足两段、空条件补个占位（否则 `else`/`and` 那一段在图上没有落脚处）；
 * 多段的换成单段就把各段的内容按段序接成一段
 * @param model 手改模型 @param path 片段在模型里的层路径 @param kind 新种类（大小写不敏感）
 * @returns 改过的新模型；路径不指片段、种类认不出或没变时原样退回
 */
export function setFragmentKind(model: SequenceModel, path: number[], kind: string): SequenceModel {
    const next = kind.trim().toLowerCase() as SeqFragmentKind;
    const rule = FRAGMENT_RULE[next];
    const target = stepAt(model, path);
    if (!rule || !target || target.step !== 'fragment' || target.fragment === next) return model;

    return updateStep(model, path, step => {
        if (step.step !== 'fragment') return step;
        const sections = rule.single
            ? [{ label: step.sections[0]?.label ?? null, steps: step.sections.flatMap(one => one.steps) }]
            : [...step.sections];
        while (!rule.single && sections.length < 2) sections.push({ label: null, steps: [] });
        return {
            ...step, fragment: next,
            sections: sections.map((one, at) => {
                /* par 的段没有条件：换成 par 时清掉旧标签，别的多段片段空条件补占位 */
                if (next === 'par') return one.label === null ? one : { ...one, label: null };
                return one.label === null && !rule.single ? { ...one, label: `条件${at + 1}` } : one;
            }),
        };
    });
}

/**
 * 改片段左上角那枚关键字：写什么都照样落上。
 * 写的正好是源语法认得的种类（opt / alt / loop / par / break / critical / rect，不分大小写）
 * 就换种类，结构该并的并、该补的补；别的字只换角标那行显示，种类与分段结构不动
 * @param model 手改模型 @param path 片段在模型里的层路径 @param text 用户写的字
 * @returns 改过的新模型；路径不指片段、空字或写的一样时原样退回
 */
export function renameFragment(model: SequenceModel, path: number[], text: string): SequenceModel {
    /* 与源文校验同一把尺子：折空白、截到上限（不折的话存盘再打开会变样） */
    const shown = [...String(text).replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim()]
        .slice(0, 40).join('');
    const target = stepAt(model, path);
    if (!shown || !target || target.step !== 'fragment') return model;

    const kind = shown.toLowerCase();
    /* 认不得的关键字：只换角标那行字，底下的种类不动 */
    if (!Object.hasOwn(FRAGMENT_RULE, kind)) {
        if (target.keyword === shown) return model;
        return updateStep(model, path, step => step.step === 'fragment' ? { ...step, keyword: shown } : step);
    }
    /* 认得的：换种类。写的正是种类本名就把手写字撤掉；写成别的样（如 Loop）照写的显示 */
    const changed = setFragmentKind(model, path, kind);
    const display = shown === kind ? undefined : shown;
    if (target.keyword === display) return changed;
    return updateStep(changed, path, step => step.step === 'fragment' ? { ...step, keyword: display } : step);
}

/** @param n 数值 @returns 保留一位小数 */
const tenthOf = (n: number): number => Math.round(n * 10) / 10;

/**
 * 记下片段框拉出来的四边偏移：全 0 就把这笔账摘掉，重画时不再动这个框
 * @param model 手改模型 @param path 片段在模型里的层路径 @param frame 四边偏移（用户单位，负数是往里收）
 * @returns 改过的新模型；路径不指片段或偏移没变时原样退回
 */
export function setFragmentFrame(model: SequenceModel, path: number[], frame: SeqFrameOffsets): SequenceModel {
    const target = stepAt(model, path);
    if (!target || target.step !== 'fragment') return model;

    const clean: SeqFrameOffsets = {
        ...(frame.left ? { left: tenthOf(frame.left) } : {}),
        ...(frame.top ? { top: tenthOf(frame.top) } : {}),
        ...(frame.right ? { right: tenthOf(frame.right) } : {}),
        ...(frame.bottom ? { bottom: tenthOf(frame.bottom) } : {}),
    };
    const before = target.frame ?? {};
    const same = (before.left ?? 0) === (clean.left ?? 0) && (before.top ?? 0) === (clean.top ?? 0)
        && (before.right ?? 0) === (clean.right ?? 0) && (before.bottom ?? 0) === (clean.bottom ?? 0);
    if (same) return model;

    return updateStep(model, path, step => step.step === 'fragment'
        ? { ...step, frame: Object.keys(clean).length > 0 ? clean : undefined } : step);
}

/**
 * 记下整框平移：横竖都 0 就把这笔账摘掉，重画时不再挪这个框
 * @param model 手改模型 @param path 片段在模型里的层路径 @param move 横竖各挪多少（用户单位）
 * @returns 改过的新模型；路径不指片段或平移没变时原样退回
 */
export function setFragmentMove(model: SequenceModel, path: number[], move: SeqFrameMove): SequenceModel {
    const target = stepAt(model, path);
    if (!target || target.step !== 'fragment') return model;

    const clean: SeqFrameMove = { x: tenthOf(move.x), y: tenthOf(move.y) };
    const before = target.move ?? { x: 0, y: 0 };
    if (before.x === clean.x && before.y === clean.y) return model;

    return updateStep(model, path, step => step.step === 'fragment'
        ? { ...step, move: clean.x !== 0 || clean.y !== 0 ? clean : undefined } : step);
}

/** @param model 手改模型 @param path 哪个片段 @param section 第几段 @param label 新条件 @returns 改过的新模型 */
export function renameSection(model: SequenceModel, path: number[], section: number, label: string): SequenceModel {
    return updateStep(model, path, step => step.step === 'fragment'
        ? { ...step, sections: step.sections.map((one, i) => i === section ? { ...one, label: label.trim() || null } : one) }
        : step);
}

/** @param model 手改模型 @param title 新图名 @returns 改过的新模型 */
export function renameTitle(model: SequenceModel, title: string): SequenceModel {
    return { ...model, title: title.trim() || null };
}
