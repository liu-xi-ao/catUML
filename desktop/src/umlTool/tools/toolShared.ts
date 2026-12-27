import { renderInWorker } from '../../mcpWorker/render.ts';
import { umlRoot, workspaceOf } from '../../mcpWorker/store.ts';
import { XiaoFile } from '../xiaoFile.ts';
import { fileShell, shellInvoke } from '../../tauri.ts';
import { fail, ok, withIssues, type ToolResult } from './result.ts';
import type { Tool } from '@anthropic-ai/sdk/resources/messages/messages';
import { validation, type DiagramSpec } from '../validation/validation.ts';

/** 元素与关系上的证据：工作区相对路径 + 起止行（1 起、含两端），桌面端据此点图跳代码 */
export const EVIDENCE_PROPERTY = {
    type: 'string',
    description: "Optional, only when the diagram is derived from source files: where this item lives, as " +
        "'path/to/file.ext:startLine-endLine' (relative to the workspace, lines 1-based, both ends inclusive). " +
        'The desktop app makes the item clickable to jump to that code in VS Code.',
};

/** MCP 工具注解：客户端据此判断能不能并行、要不要确认（协议字段名就是 annotations） */
export type ToolAnnotations = {
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
    idempotentHint?: boolean;
    openWorldHint?: boolean;
};

/** 一个 MCP 工具的形状：官方 Tool 定义 + 本地派发要的注解与 run */
export type WorkerTool = Tool & {
    annotations?: ToolAnnotations;
    run(args: Record<string, unknown>): Promise<ToolResult>;
};

/**
 * MCP 首画入口：校验一次，用 spec 渲染，保留源 JSON 供后续编辑。
 * @param input 工具补好 kind 的源
 * @param extraWarnings 渲染成功后才检查的附加提醒 @returns MCP 回执
 */
export async function renderAndSaveDiagram(
    input: Record<string, unknown> & { kind: DiagramSpec['kind'] },
    extraWarnings?: (spec: DiagramSpec) => Promise<string[]>,
): Promise<ToolResult> {
    const checked = validation(input);
    const { spec, error, warnings } = checked;
    if (!spec) return fail(error[0]?.info ?? 'The diagram could not be built.');

    void shellInvoke('mcp_ensure_desktop');
    let rendered;
    try {
        rendered = await renderInWorker(spec);
    } catch (err) {
        return fail(`Diagram rendering failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    const root = umlRoot();
    await fileShell().fs.mkdir(root, { recursive: true });
    const file = await XiaoFile.create({ root, workspace: workspaceOf(), checked, rendered });
    const { name, path } = await file.save();
    const receipt = `Rendered ${input.kind} diagram ${name} (${rendered.width}x${rendered.height}px):\n- ${path}`;
    const notes = warnings.map(one => one.info);
    if (extraWarnings) notes.push(...await extraWarnings(spec));
    return ok(withIssues(receipt, notes, error.map(one => one.info), name));
}
