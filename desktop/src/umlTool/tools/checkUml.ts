/*
 * checkUml 的 worker 侧实现：只读体检。每张图在画的时候把 evidence 的区间指纹
 * 存进了 .xiao；这里拿指纹和当前代码对一遍，告诉智能体哪些还新鲜、哪些只是挪了行、
 * 哪些内容变了、哪些符号找不到了，顺带报证据覆盖率——它据此决定要不要 editUml。
 *
 * 不写盘：没有指纹基线（老图）就照实说没有，不替用户补基线。
 */

import { listDiagrams, listWorkspaceXiao, workspaceOf } from '../../mcpWorker/store.ts';
import { coverageOf, verifyTraces, workspaceReader } from '../traces.ts';
import type { TraceCoverage } from '../traces.ts';
import type { XiaoEnvelope } from '../xiaoFile.ts';
import { fail, ok } from './result.ts';
import type { WorkerTool } from './toolShared.ts';

/** 未带证据的元素最多列几条：一张图可能几十个节点，回执别刷屏 */
const MAX_UNTRACED = 20;

const checkUml: WorkerTool = {
    name: 'checkUml',
    description:
        'Check whether diagrams still match the code their evidence points at. Read-only: nothing is written. ' +
        'Each evidence range (path:startLine-endLine, recorded when the diagram was drawn) is compared with the ' +
        'current file and reported as fresh, moved (same lines, new position), changed (the symbol is still there ' +
        'but the lines differ), missing (the symbol is gone), or unknown (the file cannot be read). ' +
        'Also reports evidence coverage: how many elements and relations have evidence, and which do not. ' +
        'Omit name to check every diagram under UML/ of the current working directory. ' +
        'Diagrams drawn before fingerprints existed have no baseline; edit them once with editUml to establish one. ' +
        'Use this before trusting a diagram, then readUml/editUml to fix what drifted.',
    input_schema: {
        type: 'object',
        properties: {
            name: {
                type: 'string',
                description: "Optional diagram name to check (the title it was drawn with). Omit to check every diagram under UML/.",
            },
        },
        required: [],
    },
    /* 只读代码和图，不落盘：客户端可以放心并行、不必弹确认 */
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: async args => {
        const rawName = typeof args.name === 'string' ? args.name.trim() : '';
        const wanted = rawName ? rawName.replace(/[<>:"/\\|?*]+/g, '').trim() : '';
        const latest = latestByName(await listWorkspaceXiao());
        const targets = wanted ? latest.filter(item => item.envelope.meta.name === wanted) : latest;
        if (targets.length === 0) {
            const known = (await listDiagrams()).map(d => `${d.name} (${d.title})`).join(', ');
            return fail(wanted
                ? `No diagram named '${wanted}' in this workspace.${known ? ` Known diagrams: ${known}.` : ''}`
                : 'No diagrams under UML/ in this workspace.');
        }
        const reader = workspaceReader(workspaceOf());
        const blocks: string[] = [];
        for (const target of targets) blocks.push(await reportOf(target.envelope, reader));
        return ok(blocks.join('\n\n'));
    },
};

export default checkUml;

/**
 * 同名图只留最新的一份：每次重画都会多一份同名文件（后画的带 `_2`、`_3`），
 * 老的版本不该再进体检
 * @param items 工作区里所有 .xiao
 * @returns 每个图名最新的那一份
 */
function latestByName(items: { path: string; envelope: XiaoEnvelope }[]): { path: string; envelope: XiaoEnvelope }[] {
    const latest = new Map<string, { path: string; envelope: XiaoEnvelope }>();
    for (const item of items) {
        const key = item.envelope.meta.name;
        const prev = latest.get(key);
        if (!prev || item.envelope.meta.createdAt > prev.envelope.meta.createdAt) latest.set(key, item);
    }
    return [...latest.values()];
}

/**
 * 一张图的体检报告：覆盖率先说，再看指纹；没有基线就明说没有
 * @param envelope 那张图的信封 @param reader 工作区读文件
 * @returns 给模型看的多行报告
 */
async function reportOf(envelope: XiaoEnvelope, reader: ReturnType<typeof workspaceReader>): Promise<string> {
    const coverage = coverageOf(envelope.input, envelope.meta.kind);
    const head = `${envelope.meta.name} [${envelope.meta.kind}]`;
    const lines = [head];
    if (coverage) lines.push(`coverage: ${coverage.traced}/${coverage.total} traced`);

    const traces = envelope.traces ?? [];
    if (traces.length === 0) {
        if (!coverage) lines.push('no evidence to check (no traceable elements)');
        if (coverage && coverage.traced > 0)
            lines.push('no fingerprint baseline (drawn before fingerprints existed; edit it once with editUml)');
        if (coverage) lines.push(...untracedLines(coverage));
        return lines.join('\n');
    }

    const report = await verifyTraces(traces, reader);
    const counts = report.counts;
    lines.push(`fresh ${counts.fresh}, moved ${counts.moved}, changed ${counts.changed}, missing ${counts.missing}, unknown ${counts.unknown}`);
    for (const item of report.items) {
        if (item.status === 'fresh') continue;
        const moved = item.status === 'moved' ? ` -> ${item.trace.path}:${item.start}-${item.end}` : '';
        const changed = item.status === 'changed' ? ` (symbol at line ${item.start})` : '';
        lines.push(`- ${item.status}: ${item.trace.subject} ${item.trace.evidence}${moved}${changed}`);
    }
    if (coverage) lines.push(...untracedLines(coverage));
    return lines.join('\n');
}

/** @param coverage 覆盖情况 @returns 未带证据的条目行，超出上限折成一句 */
function untracedLines(coverage: TraceCoverage): string[] {
    const lines = coverage.uncovered.slice(0, MAX_UNTRACED).map(seed => `- untraced: ${seed.subject}`);
    if (coverage.uncovered.length > MAX_UNTRACED)
        lines.push(`- untraced: …and ${coverage.uncovered.length - MAX_UNTRACED} more`);
    return lines;
}
