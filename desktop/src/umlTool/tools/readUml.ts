import { resolveDiagramXiao } from '../../mcpWorker/store.ts';
import { XiaoFile } from '../xiaoFile.ts';
import { tauri } from '../../tauri.ts';
import type { WorkerTool } from './toolShared.ts';
import { ok, fail } from './result.ts';
import * as v from 'valibot';

const schema = v.object({
    path: v.string(),
});

const readUml: WorkerTool = {
    name: 'readUml',
    description:
        'Read the source JSON of an existing diagram. Diagrams are stored as .xiao files (gzip containers) ' +
        '— a plain file-reading tool cannot read them; use this. ' +
        'Give it the absolute path of the .xiao file. ' +
        'The source is the structured input the diagram was drawn from, pretty-printed with 2-space indent. ' +
        'Feed exact excerpts of it to editUml as old_string.',
    input_schema: {
        type: 'object',
        properties: {
            path: {
                type: 'string',
                description: 'absolute path of xiao file in computer, including the specific filename and its ext(.xiao)',
            },
        },
        required: ['path'],
    },
    /* 只解包读源，不碰盘：客户端可以放心并行、不必弹确认 */
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: async args => {
        /* 运行时校验 */
        const result = v.safeParse(schema, args);
        if (!result.success) return fail(`invalid input. ${JSON.stringify(v.flatten(result.issues))}`);
        const path = result.output.path.trim();
        const absolute = await tauri()?.path?.isAbsolute(path);
        if (!absolute || !path.toLowerCase().endsWith('.xiao'))
            return fail(`path must be an absolute path to a .xiao file: '${path}'.`);

        /* 找不到对应.xiao文件就报错 */
        const xiao = await resolveDiagramXiao(path);
        if (!xiao) return fail(`No .xiao file found at '${path}'.`);

        const file = await XiaoFile.open(xiao).catch(() => null);
        if (!file) return fail(`Cannot read the source of ${xiao}.`);
        return ok(`${file.path}\n\n${file.source}`);
    },
};

export default readUml;
