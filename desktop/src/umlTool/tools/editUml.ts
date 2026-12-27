import { renderInWorker } from '../../mcpWorker/render.ts';
import { listDiagrams, resolveDiagramXiao, workspaceOf } from '../../mcpWorker/store.ts';
import { XiaoFile } from '../xiaoFile.ts';
import { shellInvoke } from '../../tauri.ts';
import { fail, ok } from './result.ts';
import type { WorkerTool } from './toolShared.ts';
import { APP_NAME } from '../../brand.ts';
import * as v from 'valibot'
import { validation } from '../validation/validation.ts';
import type { ValidationIssue, ValidationOutcome } from '../validation/validation.ts';

const schema = v.object({
    path: v.string(),
    old_string: v.string(),
    new_string: v.string(),
    replace_all: v.boolean(),
});

const editUml: WorkerTool = {
    name: 'editUml',
    description:
        `This tool can extract and modify JSON source of the corresponding xiao file and re-render it within the app ${APP_NAME}. ` +
        'Each call triggers a re-render; if the number of errors increases after the modification, the modification will be rejected, ' +
        'so call it when you just need to modify the value of existing attributes and this can reduce the number of redundant .xiao file in the work directory. '+
        'Of course, if you are absolutely confident, you can also use it for simple modifications such as adding or deleting nodes and attributes. '+
        'If executed successfully, the tool will return a new source, based on which you can continue modifying. If the modification fails, you should either call readUml and modify based on that, or simply redraw it. '+
        'After re-rendering, you can export artifacts such as png, svg, oom, webp.',
    input_schema: {
        type: 'object',
        properties: {
            path: {
                type: 'string',
                description: 'absolute path of xiao file in computer, including the specific filename and its ext(.xiao)',
            },
            old_string: {
                type: 'string',
                description: 'Partial edit only: the exact text to find and replace in the diagram source JSON, indentation and line breaks included. Must match the readUml output.',
            },
            new_string: {
                type: 'string',
                description: 'Partial edit only: the text to replace old_string with. Must differ from old_string.',
            },
            replace_all: {
                type: 'boolean',
                description: "This attribute will affect the execution of 'const newSource = validInput.replace_all === true ? content.replaceAll(oldStr, newStr) : content.replace(oldStr, newStr);'",
            }
        },
        required: ['path', 'old_string', 'new_string', 'replace_all'],
    },
    run: async args => {
        /* 运行时校验 */
        const result = v.safeParse(schema, args)
        if (!result.success) {
            return fail(`invalid input. ${JSON.stringify(v.flatten(result.issues))}`)
        }
        const validInput = result.output;

        /* 检查是否能找到对应.xiao文件 */
        const path = validInput.path
        const xiaoPath = await resolveDiagramXiao(path);
        if (!xiaoPath) {
            const known = (await listDiagrams()).map(d => `${d.name} (${d.title})`).join(', ');
            return fail(`No .xiao at '${path}'.${known ? ` Known diagrams: ${known}.` : ''}`);
        }
        const title = xiaoPath.split(/[\\/]/).pop()!.replace(/\.xiao$/, '');

        /* 读取xiao文件的JSON并更改 */
        const file = await XiaoFile.open(xiaoPath).catch(() => null);
        if (!file) return fail(`Cannot read the source of ${xiaoPath}.`);
        const content = file.source;
        const oldStr = validInput.old_string;
        const newStr = validInput.new_string;
        if (!content.includes(oldStr)) return fail(`old_string not found in the source of '${validInput.path}'. Call readUml and retry.`);
        const newSource = validInput.replace_all === true ? content.replaceAll(oldStr, newStr) : content.replace(oldStr, newStr);

        /* 源拼不成图就一笔不动：valibot 的错误随回执交回模型 */
        const res = validation(newSource);
        if (!res.spec) return fail(`invalid edited JSON. ${issueLines(res.error)}`);
        if (res.spec.kind !== file.content.meta.kind) return fail('Cannot change the diagram kind in place.');

        /* 改完的问题数不许比改之前多：降了或持平都放行，多了拒绝修改 */
        const before = file.content.meta.issues?.error ?? Infinity;
        const after = res.error.length;
        if (after > before)
            return fail(`The edit would add problems (${before} -> ${after}); the file was NOT modified:\n${issueLines(res.error)}`);

        /* 源与诊断数先写回 .xiao：渲染失败也保住编辑本身，模型接着改还有底稿 */
        await file.updateSource(res, workspaceOf());
        await file.save();

        void shellInvoke('mcp_ensure_desktop');
        /* 样式与走线档只认这张图自己冻着的那份：全局后来怎么改，都不许把老图重染一遍 */
        let rendered;
        try {
            rendered = await renderInWorker(res.spec, file.content.style, file.content.routing);
        } catch (err) {
            return fail(`Source updated but rendering failed: ${err instanceof Error ? err.message : String(err)}. Fix the source and retry.`);
        }
        file.updateRender(rendered);
        await file.save();
        return ok(receiptOf(title, xiaoPath, rendered, file.source, res));
    },
};

export default editUml;

/**
 * 诊断条目折成多行清单
 * @param items 诊断条目
 * @returns 每行一条；空表给 none
 */
function issueLines(items: ValidationIssue[]): string {
    return items.length ? items.map(one => `- ${one.info}`).join('\n') : 'none';
}

/**
 * 编辑成功的回执：位置与尺寸、改后的源与最新诊断一并交回模型
 * @param title 图名 @param xiao .xiao 路径 @param rendered 渲染产物
 * @param source 新源 @param diag 校验结果
 * @returns 给模型看的文本
 */
function receiptOf(title: string, xiao: string, rendered: { width: number; height: number },
    source: string, diag: ValidationOutcome<unknown>): string {
    return [
        `Edited and re-rendered '${title}':\n- ${xiao} (${rendered.width}x${rendered.height}px)`,
        `New source:\n${source}`,
        `Errors (${diag.error.length}):\n${issueLines(diag.error)}`,
        `Warnings (${diag.warnings.length}):\n${issueLines(diag.warnings)}`,
    ].join('\n\n');
}
