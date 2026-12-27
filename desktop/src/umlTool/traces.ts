/*
 * 图与代码之间的溯源指纹：画图时给每条 evidence 记一份区间指纹，
 * 代码变了就能分出「新鲜 / 位移 / 内容变了 / 失效 / 未知」。
 *
 * 只存归一化后的摘要与符号锚点，不存代码原文——.xiao 要进仓库、要分享。
 * 桌面端与 MCP worker 共用这套纯函数；读文件由调用方给 TextReader。
 */

import { tauri } from '../tauri.ts';

/** 读一份工作区相对路径的文本；读不到为 null */
export type TextReader = (rel: string) => Promise<string | null>;

/** 源 JSON 里可带证据的一件：subject 给人看，pointer 给回写行号用 */
export type TraceSeed = {
    subject: string;
    pointer: (string | number)[];
    evidence: string | null;
    anchor: string;
};

/** 一条证据的指纹：digest 证明「还是同一段」，anchor 只负责找位置 */
export type Trace = {
    subject: string;
    pointer: (string | number)[];
    evidence: string;
    path: string;
    start: number;
    end: number;
    anchor: string;
    anchorOffset: number;
    lineCount: number;
    digest: string;
    normVersion: 1;
};

/** 体检的五种状态 */
export type TraceStatus = 'fresh' | 'moved' | 'changed' | 'missing' | 'unknown';

/** 一条证据此刻的结果：start/end 是建议跳转或更新的行号 */
export type TraceHealth = {
    trace: Trace;
    status: TraceStatus;
    start: number;
    end: number;
    note: string;
};

/** 一张图的体检结果：byEvidence 给看图区按证据串查状态 */
export type TraceReport = {
    items: TraceHealth[];
    counts: Record<TraceStatus, number>;
    byEvidence: Map<string, TraceHealth>;
};

/** 证据覆盖：total 是所有可带证据的元素，traced 是其中真带了的 */
export type TraceCoverage = { total: number; traced: number; uncovered: TraceSeed[] };

/** 归一化后的一行：正文与它在文件里的原始行号（1 起） */
type NormLine = { text: string; lineNo: number };

/** 归一化后的整份文件：空行已去掉 */
type NormFile = { lines: NormLine[] };

/** 证据串 → 工作区相对路径与 1 起行区间 */
export function parseEvidence(text: string | null): { path: string; start: number; end: number } | null {
    if (!text) return null;
    const match = /^(.+?):(\d+)(?:-(\d+))?$/.exec(text.trim());
    if (!match) return null;
    const start = Number(match[2]), end = Number(match[3] ?? match[2]);
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start) return null;
    return { path: match[1]!.replace(/\\/g, '/'), start, end };
}

/** 路径与行区间拼回证据串（统一正斜杠） */
export function evidenceText(path: string, start: number, end: number): string {
    return `${path.replace(/\\/g, '/')}:${start}-${end}`;
}

/**
 * 收集源 JSON 里所有可带证据的元素与关系；带没带都收，覆盖率先要算得出来
 * @param input 源 JSON @param kind 图种代码
 * @returns 可带证据的条目表（认不出的图种为空）
 */
export function extractTraceSeeds(input: unknown, kind: string): TraceSeed[] {
    if (!isRecord(input)) return [];
    if (kind === 'class') return seedsOfClass(input);
    if (kind === 'usecase') return seedsOfUseCase(input);
    if (kind === 'sequence') return seedsOfSequence(input);
    if (kind === 'activity' || kind === 'flow') return seedsOfFlow(input);
    if (kind === 'er') return seedsOfEr(input);
    return [];
}

/** 画图或保存时建立指纹：每条证据解析一次，同一路径只读一次。 */
export async function buildTraces(input: unknown, kind: string, readText: TextReader): Promise<Trace[]> {
    const files = new Map<string, NormFile | null>();
    const traces: Trace[] = [];
    for (const seed of extractTraceSeeds(input, kind)) {
        const at = parseEvidence(seed.evidence);
        if (!at) continue;

        if (!files.has(at.path)) files.set(at.path, await readNormalized(readText, at.path));
        const file = files.get(at.path);
        const block = file ? blockOfRange(file, at.start, at.end) : [];
        traces.push({
            ...seed,
            ...at,
            evidence: evidenceText(at.path, at.start, at.end),
            anchorOffset: block.findIndex(line => containsAnchor(line.text, seed.anchor)),
            lineCount: block.length,
            digest: file ? await digestOf(block.map(line => line.text)) : '',
            normVersion: 1,
        });
    }
    return traces;
}

/**
 * 改源之后保住旧账：证据串没变的那几条沿用原指纹（摘要、锚点、行数）——
 * 改别处、哪怕整份源重输一遍，也不该把「这段代码早变过」的事实抹平；
 * 证据串换了才算重新立账，往后就按新算的指纹核对
 * @param next 按新源重建的指纹 @param prev 改之前的指纹（老图没有就传空表）
 * @returns 证据串对上旧账的用旧指纹，余下用新算的
 */
export function carryTraceFingerprints(next: Trace[], prev: Trace[]): Trace[] {
    const before = new Map(prev.map(trace => [trace.evidence, trace]));
    return next.map(trace => {
        const old = before.get(trace.evidence);
        return old
            ? { ...trace, digest: old.digest, lineCount: old.lineCount, anchor: old.anchor, anchorOffset: old.anchorOffset }
            : trace;
    });
}

/** 打开图时核对：新鲜、位移、内容变了、失效、未知 */
export async function verifyTraces(traces: Trace[], readText: TextReader): Promise<TraceReport> {
    const counts: Record<TraceStatus, number> = { fresh: 0, moved: 0, changed: 0, missing: 0, unknown: 0 };
    const files = new Map<string, NormFile | null>();
    for (const trace of traces) {
        if (!files.has(trace.path)) files.set(trace.path, await readNormalized(readText, trace.path));
    }
    const items: TraceHealth[] = [];
    const byEvidence = new Map<string, TraceHealth>();
    for (const trace of traces) {
        const health = await verifyOne(trace, files.get(trace.path) ?? null);
        items.push(health);
        counts[health.status]++;
        byEvidence.set(trace.evidence, health);
    }
    return { items, counts, byEvidence };
}

/**
 * 证据覆盖：没带证据的元素也列出来，用户才知道哪里点了没反应
 * @param input 源 JSON @param kind 图种代码
 * @returns 覆盖情况；认不出的图种为 null
 */
export function coverageOf(input: unknown, kind: string): TraceCoverage | null {
    const seeds = extractTraceSeeds(input, kind);
    if (seeds.length === 0) return null;
    const uncovered = seeds.filter(seed => parseEvidence(seed.evidence) === null);
    return { total: seeds.length, traced: seeds.length - uncovered.length, uncovered };
}

/** 把位移的那几条证据行号写回源 JSON（证据不参与排版，svg 不用重画） */
export function applyMovedRanges(input: unknown, items: TraceHealth[]): { input: unknown; updated: number } {
    const next = JSON.parse(JSON.stringify(input)) as unknown;
    let updated = 0;
    for (const item of items) {
        if (item.status !== 'moved') continue;
        if (setPointer(next, item.trace.pointer, evidenceText(item.trace.path, item.start, item.end))) updated++;
    }
    return { input: next, updated };
}

/** 工作区读文件：桌面端与 worker 共用；不在壳里或读不到为 null */
export function workspaceReader(workspace: string): TextReader {
    const shell = tauri();
    const root = workspace.replace(/[\\/]$/, '');
    return async rel => {
        if (!shell?.fs) return null;
        try {
            return await shell.fs.readTextFile(`${root}\\${rel.replace(/\//g, '\\')}`);
        } catch {
            return null;
        }
    };
}

/* ---------------- 各图种的证据抽取 ---------------- */

/** 类图：类名与关系两头（关系写的是类 id，给人看时换回类名） */
function seedsOfClass(raw: Record<string, unknown>): TraceSeed[] {
    const seeds: TraceSeed[] = [];
    const nameOf = new Map<string, string>();
    asObjects(raw.classes).forEach((item, i) => {
        const name = String(item.name ?? '');
        if (typeof item.id === 'string') nameOf.set(item.id, name);
        nameOf.set(name, name);
        seeds.push({ subject: name, pointer: ['classes', i, 'evidence'], evidence: evidenceOf(item), anchor: name });
    });
    asObjects(raw.relations).forEach((item, i) => {
        const from = nameOf.get(String(item.from ?? '')) ?? String(item.from ?? '');
        const to = nameOf.get(String(item.to ?? '')) ?? String(item.to ?? '');
        seeds.push({ subject: `${from} -> ${to}`, pointer: ['relations', i, 'evidence'], evidence: evidenceOf(item), anchor: from || to });
    });
    return seeds;
}

/** 用例图：演员与用例可能裸标签也可能 {id, label, evidence}，关系写的是节点 id */
function seedsOfUseCase(raw: Record<string, unknown>): TraceSeed[] {
    const seeds: TraceSeed[] = [];
    const labelOfId = new Map<string, string>();
    for (const key of ['actors', 'useCases'] as const) {
        asList(raw[key]).forEach((item, i) => {
            const label = labelOf(item);
            if (typeof item === 'object' && item !== null && typeof (item as { id?: unknown }).id === 'string')
                labelOfId.set((item as { id: string }).id, label);
            labelOfId.set(label, label);
            seeds.push({ subject: label, pointer: [key, i], evidence: evidenceOf(item), anchor: label });
        });
    }
    asObjects(raw.relations).forEach((item, i) => {
        const from = labelOfId.get(String(item.from ?? '')) ?? String(item.from ?? '');
        const to = labelOfId.get(String(item.to ?? '')) ?? String(item.to ?? '');
        seeds.push({ subject: `${from} -> ${to}`, pointer: ['relations', i, 'evidence'], evidence: evidenceOf(item), anchor: from || to });
    });
    return seeds;
}

/** 顺序图：参与者与消息；片段里的消息一层层摊平 */
function seedsOfSequence(raw: Record<string, unknown>): TraceSeed[] {
    const seeds: TraceSeed[] = [];
    asObjects(raw.participants).forEach((item, i) => {
        const label = String(item.label ?? '');
        seeds.push({ subject: label, pointer: ['participants', i, 'evidence'], evidence: evidenceOf(item), anchor: label });
    });
    /** 摊平这一层的消息：片段只管自己那几段 @param steps 这一层的动作表 @param base 这一层在源 JSON 里的指针 */
    const walk = (steps: unknown, base: (string | number)[]): void => {
        asObjects(steps).forEach((step, i) => {
            const at = [...base, i];
            if (step.step === 'message') {
                const text = String(step.text ?? '');
                seeds.push({
                    subject: text || `${String(step.from ?? '')} -> ${String(step.to ?? '')}`,
                    pointer: [...at, 'evidence'],
                    evidence: evidenceOf(step),
                    anchor: text,
                });
                return;
            }
            asObjects(step.sections).forEach((section, k) => walk(section.steps, [...at, 'sections', k, 'steps']));
        });
    };
    walk(raw.steps, ['steps']);
    return seeds;
}

/** 活动图与流程图：节点按文字（没有就用 id）、连线按标签，没有标签退回 id */
function seedsOfFlow(raw: Record<string, unknown>): TraceSeed[] {
    const seeds: TraceSeed[] = [];
    asObjects(raw.nodes).forEach((item, i) => {
        const id = String(item.id ?? ''), text = String(item.text ?? '');
        seeds.push({ subject: text || id, pointer: ['nodes', i, 'evidence'], evidence: evidenceOf(item), anchor: text || id });
    });
    asObjects(raw.edges).forEach((item, i) => {
        const from = String(item.from ?? ''), to = String(item.to ?? '');
        seeds.push({
            subject: `${from} -> ${to}`,
            pointer: ['edges', i, 'evidence'],
            evidence: evidenceOf(item),
            anchor: String(item.label ?? '') || from,
        });
    });
    return seeds;
}

/** ER 图：实体与关系菱形 */
function seedsOfEr(raw: Record<string, unknown>): TraceSeed[] {
    const seeds: TraceSeed[] = [];
    asObjects(raw.entities).forEach((item, i) => {
        const label = String(item.label ?? '');
        seeds.push({ subject: label, pointer: ['entities', i, 'evidence'], evidence: evidenceOf(item), anchor: label });
    });
    asObjects(raw.relations).forEach((item, i) => {
        const label = String(item.label ?? '');
        seeds.push({ subject: label, pointer: ['relations', i, 'evidence'], evidence: evidenceOf(item), anchor: label });
    });
    return seeds;
}

/* ---------------- 指纹与核对 ---------------- */

/**
 * 核对一条：原区间摘要一致算新鲜；锚点找到且候选块摘要一致算位移；
 * 锚点在但摘要对不上算内容变了；锚点也找不到算失效
 * @param trace 那条指纹 @param file 当前文件（读不到为 null）
 * @returns 这一条的体检结果
 */
async function verifyOne(trace: Trace, file: NormFile | null): Promise<TraceHealth> {
    if (!file || !trace.digest) return { trace, status: 'unknown', start: trace.start, end: trace.end, note: '文件读不到' };
    const atRange = blockOfRange(file, trace.start, trace.end);
    if (await digestOf(atRange.map(line => line.text)) === trace.digest)
        return { trace, status: 'fresh', start: trace.start, end: trace.end, note: '与代码一致' };
    /* 摘要只证明「同一段」，锚点只产生候选位置——两关都过才敢说只是挪了 */
    const digestCache = new Map<string, string>();
    /** 从 startIdx 起取 lineCount 行对摘要，一致就是挪到了这里 */
    const movedAt = async (startIdx: number): Promise<TraceHealth | null> => {
        if (startIdx < 0 || startIdx + trace.lineCount > file.lines.length) return null;
        const key = `${startIdx}:${trace.lineCount}`;
        let digest = digestCache.get(key);
        if (digest === undefined) {
            digest = await digestOf(file.lines.slice(startIdx, startIdx + trace.lineCount).map(line => line.text));
            digestCache.set(key, digest);
        }
        if (digest !== trace.digest) return null;
        const block = file.lines.slice(startIdx, startIdx + trace.lineCount);
        return { trace, status: 'moved', start: block[0]!.lineNo, end: block[block.length - 1]!.lineNo, note: '行号移动' };
    };

    const hits = anchorHits(file.lines, trace);
    if (trace.lineCount > 0) {
        /* ① 锚点指路：符号在文件里，按锚点偏移对齐后再对摘要 */
        for (const hit of hits) {
            const base = trace.anchorOffset >= 0 ? hit - trace.anchorOffset : hit;
            for (const drift of [0, -1, 1, -2, 2]) {
                const moved = await movedAt(base + drift);
                if (moved) return moved;
            }
        }
        /* ② 锚点是概念标签（不在代码里）时，在原起点附近按同样行数再对一次 */
        const origin = file.lines.findIndex(line => line.lineNo >= trace.start);
        if (origin >= 0) {
            for (const drift of [0, -1, 1, -2, 2]) {
                const moved = await movedAt(origin + drift);
                if (moved) return moved;
            }
        }
    }
    if (hits.length > 0) {
        const line = file.lines[hits[0]!]!.lineNo;
        return { trace, status: 'changed', start: line, end: line, note: '符号还在，内容变了' };
    }
    /* 锚点本来就不在代码里（用例标签、步骤措辞常这样）：没法判断是删了还是挪了，只能报内容变了 */
    if (trace.anchorOffset < 0)
        return { trace, status: 'changed', start: trace.start, end: trace.end, note: '原区间内容变了；锚点不在代码里，无法判断是否只是移动了' };
    return { trace, status: 'missing', start: trace.start, end: trace.end, note: '文件里找不到这个符号' };
}

/** 锚点在文件里出现的位置（归一化下标），离原区间近的排前面 */
function anchorHits(lines: NormLine[], trace: Trace): number[] {
    if (!trace.anchor) return [];
    const hits: number[] = [];
    lines.forEach((line, i) => {
        if (containsAnchor(line.text, trace.anchor)) hits.push(i);
    });
    hits.sort((a, b) => Math.abs(lines[a]!.lineNo - trace.start) - Math.abs(lines[b]!.lineNo - trace.start));
    return hits.slice(0, 20);
}

/** 读一份文件并归一化；读不到为 null */
async function readNormalized(readText: TextReader, path: string): Promise<NormFile | null> {
    try {
        const text = await readText(path);
        return text === null ? null : normalizeFile(text);
    } catch {
        return null;
    }
}

/** 归一化：按行切开、压空白、去空行；留下原始行号供回写 */
function normalizeFile(text: string): NormFile {
    const lines: NormLine[] = [];
    text.split(/\r?\n/).forEach((raw, i) => {
        const folded = raw.replace(/\s+/g, ' ').trim();
        if (folded) lines.push({ text: folded, lineNo: i + 1 });
    });
    return { lines };
}

/** 原行区间里的非空行 */
function blockOfRange(file: NormFile, start: number, end: number): NormLine[] {
    return file.lines.filter(line => line.lineNo >= start && line.lineNo <= end);
}

/** 一批归一化行拼起来的摘要 */
async function digestOf(lines: string[]): Promise<string> {
    const bytes = new TextEncoder().encode(lines.join('\n'));
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

/** 锚点判定：ASCII 标识符按整词认，其余（中文、带空格）按子串认 */
function containsAnchor(text: string, anchor: string): boolean {
    if (!anchor) return false;
    if (!/^[A-Za-z_$][\w$]*$/.test(anchor)) return text.includes(anchor);
    return new RegExp(`(^|[^\\w$])${escapeRegExp(anchor)}([^\\w$]|$)`).test(text);
}

/** @param text 原文 @returns 可进正则的字面量 */
function escapeRegExp(text: string): string {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/* ---------------- 回写行号 ---------------- */

/**
 * 把证据写到指针处：指针以 evidence 结尾就改那个字段；
 * 否则指针指向用例的名单项（可能是裸字符串，换成 {label, evidence}）
 * @param root 源 JSON 的副本 @param pointer 位置 @param evidence 新证据串
 * @returns 写进去了 true
 */
function setPointer(root: unknown, pointer: (string | number)[], evidence: string): boolean {
    if (pointer.length === 0) return false;
    const last = pointer[pointer.length - 1]!;
    const parent = pointerAt(root, pointer.slice(0, -1));
    if (last === 'evidence') {
        if (!isRecord(parent)) return false;
        parent.evidence = evidence;
        return true;
    }
    if (Array.isArray(parent) && typeof last === 'number') {
        if (last < 0 || last >= parent.length) return false;
        const current = parent[last];
        parent[last] = isRecord(current) ? { ...current, evidence } : { label: String(current ?? ''), evidence };
        return true;
    }
    if (isRecord(parent) && typeof last === 'string') {
        const current = parent[last];
        parent[last] = isRecord(current) ? { ...current, evidence } : { label: String(current ?? ''), evidence };
        return true;
    }
    return false;
}

/** 顺着指针取节点；半路断了为 null */
function pointerAt(root: unknown, pointer: (string | number)[]): unknown {
    let node: unknown = root;
    for (const key of pointer) {
        if (Array.isArray(node) && typeof key === 'number') { node = node[key]; continue; }
        if (isRecord(node) && typeof key === 'string') { node = node[key]; continue; }
        return null;
    }
    return node ?? null;
}

/* ---------------- 小件 ---------------- */

/** @param value 源 JSON 里的一件 @returns 它的 evidence 串；没有或不是非空字符串为 null */
function evidenceOf(value: unknown): string | null {
    if (!isRecord(value)) return null;
    const at = value.evidence;
    return typeof at === 'string' && at.trim() !== '' ? at.trim() : null;
}

/** @param value 名单项 @returns 名字：字符串原样，对象取 label / name / text */
function labelOf(value: unknown): string {
    if (typeof value === 'string') return value;
    if (!isRecord(value)) return '';
    const name = value.label ?? value.name ?? value.text;
    return typeof name === 'string' ? name : '';
}

/** @param value 任意值 @returns 对象（不含数组） */
function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** @param value 任意值 @returns 数组原样，其余空表 */
function asList(value: unknown): unknown[] {
    return Array.isArray(value) ? value : [];
}

/** @param value 任意值 @returns 数组里的对象项 */
function asObjects(value: unknown): Record<string, unknown>[] {
    return asList(value).filter(isRecord);
}
