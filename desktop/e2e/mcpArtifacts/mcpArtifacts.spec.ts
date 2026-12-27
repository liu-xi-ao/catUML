/*
 * render 工具的 E2E：不点界面，直接以 --mcp 拉起完整版说 JSON-RPC，
 * 验画图只落 .xiao，成品文件由 render 按点名的格式另出。
 * 三条：画图后 UML/ 里只有 .xiao；render 一次出 PNG + WebP + SVG；render 单独产 OOM。
 */
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, basename } from 'node:path';
import { expect, test } from '@playwright/test';
import { cleanupArtifact, trackArtifact } from '../app-state.ts';
import { callMcpTool } from './mcpCall.ts';

/** 类图：一条属性就够，类图与顺序图是免费图种，冒烟不必碰会员闸 */
const CLASS_INPUT = {
    title: 'ArtifactPng',
    classes: [{ name: 'Smoke', attributes: [{ visibility: 'public', name: 'id' }], methods: [] }],
    relations: [],
};

/** 用例图：OOM 转换器认的四族之一 */
const USECASE_INPUT = {
    title: 'ArtifactOom',
    actors: ['Student'],
    useCases: ['Query'],
    relations: [],
};

test.describe.configure({ mode: 'serial' });

/** 这一条用例的工作目录：跑完就删，不留产物 */
let currentWorkspace = '';

test.afterEach(() => {
    if (!currentWorkspace) return;
    cleanupArtifact(currentWorkspace);
    currentWorkspace = '';
});

/**
 * @returns 一次性的工作目录；afterEach 立刻清掉，globalTeardown 只作兜底
 */
function workspace(): string {
    const cwd = mkdtempSync(join(tmpdir(), 'xiao-mcp-artifacts-'));
    trackArtifact(cwd);
    currentWorkspace = cwd;
    return cwd;
}

/**
 * @param cwd 工作目录
 * @returns UML/ 里的全部文件与那张 .xiao 的绝对路径（render 只认绝对路径）
 */
function artifactsOf(cwd: string): { files: string[]; xiao: string } {
    const files = readdirSync(join(cwd, 'UML'));
    const xiao = files.filter(name => name.endsWith('.xiao'));
    expect(xiao, `UML/ 里该只有一份 .xiao，实际：${files.join(', ')}`).toHaveLength(1);
    return { files, xiao: join(cwd, 'UML', xiao[0]!) };
}

test('画图只落 .xiao，不产成品文件', async () => {
    const cwd = workspace();
    const reply = await callMcpTool(cwd, 'renderClassDiagram', CLASS_INPUT);
    expect(reply.isError, reply.text).toBe(false);

    const { files } = artifactsOf(cwd);
    expect(files.filter(name => !name.endsWith('.xiao')), `画图不该产成品文件，实际：${files.join(', ')}`).toEqual([]);
    expect(reply.text).not.toContain('.png');
});

test('render 出 PNG + WebP + SVG', async () => {
    const cwd = workspace();
    const drawn = await callMcpTool(cwd, 'renderClassDiagram', { ...CLASS_INPUT, title: 'ArtifactCombo' });
    expect(drawn.isError, drawn.text).toBe(false);

    const { xiao } = artifactsOf(cwd);
    const base = xiao.replace(/\.xiao$/, '');
    const name = basename(base);
    const reply = await callMcpTool(cwd, 'deliver', { path: xiao, formats: ['png', 'svg', 'webp'] });
    expect(reply.isError, reply.text).toBe(false);

    const files = readdirSync(join(cwd, 'UML'));
    for (const ext of ['png', 'svg', 'webp']) {
        expect(files, `缺少 ${name}.${ext}`).toContain(`${name}.${ext}`);
        expect(reply.text).toContain(`${base}.${ext}`);
    }
    expect(files).not.toContain(`${name}.oom`);

    /* 内容也对：SVG 是那份图，WebP 是 RIFF/WEBP 容器 */
    expect(readFileSync(`${base}.svg`, 'utf8')).toContain('<svg');
    const webp = readFileSync(`${base}.webp`);
    expect(webp.subarray(0, 4).toString('ascii')).toBe('RIFF');
    expect(webp.subarray(8, 12).toString('ascii')).toBe('WEBP');
    /* 真是 PNG：89 50 4E 47 0D 0A 1A 0A */
    const png = readFileSync(`${base}.png`);
    expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
});

test('render 单独产 OOM：调用用例图工具', async () => {
    const cwd = workspace();
    const drawn = await callMcpTool(cwd, 'renderUseCase', USECASE_INPUT);
    expect(drawn.isError, drawn.text).toBe(false);

    const { xiao } = artifactsOf(cwd);
    const base = xiao.replace(/\.xiao$/, '');
    const name = basename(base);
    const reply = await callMcpTool(cwd, 'deliver', { path: xiao, formats: ['oom'] });
    expect(reply.isError, reply.text).toBe(false);

    const files = readdirSync(join(cwd, 'UML'));
    expect(files).toContain(`${name}.oom`);
    expect(reply.text).toContain(`${base}.oom`);
    expect(files).not.toContain(`${name}.png`);
    expect(files).not.toContain(`${name}.svg`);
    expect(files).not.toContain(`${name}.webp`);

    /* 真是一份 PowerDesigner XML */
    expect(readFileSync(`${base}.oom`, 'utf8').trimStart().startsWith('<?xml')).toBe(true);
});
