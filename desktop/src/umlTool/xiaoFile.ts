/* .xiao 单文件图文档 */

import type { StyleValues } from './diagramStyles/styleDefs.ts';
import { applyMovedRanges, buildTraces, carryTraceFingerprints, workspaceReader, type Trace, type TraceHealth } from './traces.ts';
import type { DiagramKind } from './kinds.ts';
import { diagramBaseName, diagramFileName } from './diagramFileName.ts';
import { issuesOf } from './diagramIssues.ts';
import { documentMeta, findEntry, removeEntry, writeEntry, type DiagramEntry } from './xiaoIndex.ts';
import { fileShell } from '../tauri.ts';
import type { CheckedDiagram } from './validation/validation.ts';

/* ---------------- 信封与压缩 ---------------- */

/** 一张图的问题数：error 有问题但图照画，warn 只提醒 */
export type DiagramIssues = { error: number; warn: number };

/** 文档只保存内容，不记录自身路径和图库身份。 */
export type XiaoMeta = {
    title: string;
    name: string;
    kind: DiagramKind;
    workspace: string;
    createdAt: number;
    /** 画图或改图时的检查结果；老文件缺少时只补索引。 */
    issues?: DiagramIssues;
};

/** 一份 .xiao 的内容：v 是容器版本，往后加字段从这里升 */
export type XiaoEnvelope = {
    v: 1;
    meta: XiaoMeta;
    /** 重画源头：结构化工具入参原样 */
    input: unknown;
    /** 织好样式的 SVG 原文（展示与导 PNG 用；丢了可从 input 重画） */
    svg: string;
    /** 生成这张图时的样式快照：此后查看、手改、重渲、导 PNG 一律只认它，不再跟全局样式走。
     *  老文件没有这字段——读的时候按当前全局补、下次写盘就冻上 */
    style?: StyleValues;
    /** 每条 evidence 的区间指纹：画图/改图/手改保存时建立，打开图时据此体检。
     *  只存归一化摘要与符号锚点，不存代码原文；老文件没有这字段，体检按「无基线」报 */
    traces?: Trace[] | undefined;
    /** 类图关系走线用的是哪支笔（'elk' 正交型 / 'own' 八向型）：画图时按用户当时的自定义样式定下，
     *  此后重渲、手改、查看一律只认它；每条关系各自的档另写在 SVG 的 data-mode 上。
     *  老文件没有这字段——读的时候按当前全局补、下次写盘就冻上 */
    routing?: 'elk' | 'own';
};

/**
 * 信封打包成 .xiao 的字节（gzip 压的 UTF-8 JSON）
 * @param envelope 元数据 + 源 + svg
 * @returns gzip 字节流
 */
async function packXiao(envelope: XiaoEnvelope): Promise<Uint8Array> {
    const stream = new Blob([JSON.stringify(envelope)]).stream().pipeThrough(new CompressionStream('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * .xiao 的字节解回信封
 * @param bytes gzip 字节流 @param path 实际文件路径
 * @returns 信封；不是 gzip、不是合法 JSON 或版本不认识都抛带人话的错
 */
async function unpackXiao(bytes: Uint8Array, path: string): Promise<XiaoEnvelope> {
    let text: string;
    try {
        text = await new Response(new Blob([bytes.slice()]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
    } catch {
        throw new Error('这不是一份 .xiao（解不开 gzip）');
    }
    let parsed;
    try {
        parsed = JSON.parse(text);
    } catch {
        throw new Error('这不是一份 .xiao（信封不是合法 JSON）');
    }
    if (parsed?.v !== 1 || !parsed.meta || typeof parsed.meta !== 'object' || Array.isArray(parsed.meta) || !('input' in parsed))
        throw new Error(`认不出这份 .xiao 的版本（v=${String(parsed?.v)}）`);
    // 老信封可能带着复制前的 id 和 dir，不能用它们定位文件。
    const meta = documentMeta({ kind: parsed.input?.kind, ...parsed.meta }, path);
    return { ...parsed, meta, svg: typeof parsed.svg === 'string' ? parsed.svg : '' };
}

type Rendered = { svg: string; style: StyleValues; routing?: 'elk' | 'own' };
type NewDiagram = { root: string; workspace: string; name?: string; checked: CheckedDiagram; rendered: Rendered };

/** 一次操作或编辑会话持有一份文档；变动留在内存，save 才写盘。 */
export class XiaoFile {
    private constructor(readonly path: string, private readonly data: XiaoEnvelope, private baseline?: Uint8Array) {}

    /** @param options 目标目录、已检查的源与绘图结果 @returns 尚未落盘的新文档 */
    static async create({ root, workspace, name: requested, checked, rendered }: NewDiagram): Promise<XiaoFile> {
        const { kind, title } = checked.spec;
        const name = diagramFileName(requested?.trim() || title, kind);
        const base = await diagramBaseName(root, name);
        const path = await fileShell().path.resolve(root, `${base}.xiao`);
        const meta = { name, title: title?.trim() || name, kind, workspace, createdAt: Date.now() };
        const file = new XiaoFile(path, { v: 1, meta, input: null, svg: '' });
        await file.updateSource(checked);
        file.updateRender(rendered);
        return file;
    }

    /** @param path 文件位置 @returns 解包后的文档；只查看 SVG 和元数据时不校验源 */
    static async open(path: string): Promise<XiaoFile> {
        const shell = fileShell();
        const absolute = await shell.path.resolve(path);
        if (!/\.xiao$/i.test(absolute)) throw new Error('请选择 .xiao 文件');
        const bytes = await shell.fs.readFile(absolute);
        return new XiaoFile(absolute, await unpackXiao(bytes, absolute), bytes);
    }

    get content(): Readonly<XiaoEnvelope> { return this.data; }
    get source(): string { return JSON.stringify(this.data.input, null, 2); }

    /** @param input 新源 @param workspace 工作区 @returns 保留未变证据历史指纹的新表 */
    private async tracesOf(input: unknown, workspace: string): Promise<Trace[] | undefined> {
        const next = await buildTraces(input, this.data.meta.kind, workspaceReader(workspace));
        return next.length ? carryTraceFingerprints(next, this.data.traces ?? []) : undefined;
    }

    /** @param checked 可构图的源，允许有规范问题 @param workspace 证据所在工作区 @returns 无 */
    async updateSource(checked: CheckedDiagram, workspace = this.data.meta.workspace): Promise<void> {
        const { input, spec } = checked;
        const { meta, traces } = this.data;
        if (spec.kind !== meta.kind) throw new Error('修改图源不能改变图种');
        if (input !== this.data.input || !traces)
            this.data.traces = await this.tracesOf(input, workspace).catch(() => traces);
        this.data.input = input;
        this.data.meta = { ...meta, title: spec.title?.trim() || meta.title, issues: issuesOf(checked) };
    }

    /** @param rendered 与当前源对应的绘图结果 @returns 无，不重算证据 */
    updateRender({ svg, style, routing }: Rendered): void {
        this.data.svg = svg;
        this.data.style = style;
        if (this.data.meta.kind === 'class' && routing) this.data.routing = routing;
    }

    /** @param items 体检结果 @param workspace 证据所在工作区 @returns 修正的行号数，保留现有 SVG */
    async updateEvidence(items: TraceHealth[], workspace: string): Promise<number> {
        const { input, updated } = applyMovedRanges(this.data.input, items);
        if (!updated) return 0;
        this.data.traces = await this.tracesOf(input, workspace);
        this.data.input = input;
        return updated;
    }

    /** @returns 无；拒绝用旧快照覆盖另一个窗口已经保存的内容 */
    private async checkVersion(): Promise<void> {
        if (!this.baseline) throw new Error('文件尚未保存');
        const bytes = await fileShell().fs.readFile(this.path);
        if (bytes.length !== this.baseline.length || !this.baseline.every((byte, i) => bytes[i] === byte))
            throw new Error('文件已被其他窗口修改，请重新打开后再操作');
    }

    /** @returns 保存后的条目；新图入册，旧图只更新已有登记 */
    async save(): Promise<DiagramEntry> {
        const { fs } = fileShell();
        const creating = !this.baseline;
        const previous = creating ? undefined : await findEntry(this.path);
        const bytes = await packXiao(this.data);
        if (!creating) await this.checkVersion();
        await fs.writeFile(this.path, bytes, { createNew: creating, create: creating });
        this.baseline = bytes;

        const entry = { ...this.data.meta, path: this.path };
        if (creating) return writeEntry(entry);
        if (!previous) return entry;
        return writeEntry({ ...entry, workspace: previous.workspace, createdAt: previous.createdAt,
            revisedAt: Math.max(Date.now(), (previous.revisedAt ?? 0) + 1) });
    }

    /** @returns 无；文件删除成功后再移除索引 */
    async remove(): Promise<void> {
        await this.checkVersion();
        await fileShell().fs.remove(this.path);
        await removeEntry(this.path);
    }
}

/** @param base64 任意栅格图的 base64（PNG / WebP 同一条路） @returns 字节流 */
export function decodeBase64(base64: string): Uint8Array {
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
}
