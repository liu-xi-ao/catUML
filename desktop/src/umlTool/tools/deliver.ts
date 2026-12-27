import type { XiaoEnvelope } from '../xiaoFile.ts';
import { rasterizeSvgAs } from '../render.ts';
import { decodeBase64, XiaoFile } from '../xiaoFile.ts';
import { tauri } from '../../tauri.ts';
import { fail, ok } from './result.ts';
import type { WorkerTool } from './toolShared.ts';
import { oomXmlOf } from '../deliverable/oom/build.ts';

/** 可与 .xiao 同名并排落的产物格式 */
export type ArtifactFormat = 'png' | 'svg' | 'webp' | 'oom';

/** 认得的所有格式（也是 render 的 formats 枚举与提示词里那份名单） */
export const ARTIFACT_FORMATS: readonly ArtifactFormat[] = ['png', 'svg', 'webp', 'oom'];

/** 写出去的一份产物：格式与它的绝对路径（回执用） */
export type ArtifactFile = { format: ArtifactFormat; path: string };

/**
 * 把这张图的产物按点名的格式与 .xiao 同名并排写出去
 * @param xiaoPath 那份 .xiao 的绝对路径（产物与它同名，只换后缀）
 * @param envelope 信封：成品 SVG、源与标题都从这里取
 * @param formats 这次要写哪几种
 * @returns 写成的文件表与写不成的原因（OOM 不支持这种图也在这里说）
 */
export async function writeArtifactFiles(
    xiaoPath: string, envelope: XiaoEnvelope, formats: ArtifactFormat[],
): Promise<{ files: ArtifactFile[]; problems: string[] }> {
    const fs = tauri()?.fs;
    const base = xiaoPath.replace(/\.xiao$/i, '');
    const files: ArtifactFile[] = [];
    const problems: string[] = [];
    if (!fs) return { files, problems: ['Cannot write artifacts: no Tauri shell.'] };

    for (const format of formats) {
        const path = `${base}.${format}`;
        try {
            if (format === 'svg') {
                await fs.writeTextFile(path, envelope.svg);
            } else if (format === 'oom') {
                const built = oomXmlOf(envelope.meta.kind, envelope.input, envelope.meta.title, envelope.svg);
                if (!built.ok) {
                    problems.push(built.problem);
                    continue;
                }
                await fs.writeFile(path, new TextEncoder().encode(built.xml));
            } else {
                await fs.writeFile(path, decodeBase64((await rasterizeSvgAs(envelope.svg, format)).base64));
            }
            files.push({ format, path });
        } catch (err) {
            problems.push(`Could not write ${path}: ${err instanceof Error ? err.message : String(err)}`);
        }
    }
    return { files, problems };
}

/**
 * 把 formats 入参读成去重后的格式表：空表、非数组、没见过的格式都打回
 * @param raw 参数里的 formats 原样
 * @returns 成功带格式表；失败带一句模型能纠正的英文
 */
function formatsOf(raw: unknown): { ok: true; value: ArtifactFormat[] } | { ok: false; problem: string } {
    if (!Array.isArray(raw) || raw.length === 0)
        return { ok: false, problem: "Give 'formats': a non-empty array of 'png' | 'svg' | 'webp' | 'oom'." };
    const names = raw.map(format => String(format).trim().toLowerCase());
    const unknown = names.filter(name => !(ARTIFACT_FORMATS as readonly string[]).includes(name));
    if (unknown.length > 0)
        return { ok: false, problem: `Unknown artifact format(s): ${unknown.join(', ')}. Use 'png' | 'svg' | 'webp' | 'oom'.` };
    return { ok: true, value: [...new Set(names)] as ArtifactFormat[] };
}

const deliver: WorkerTool = {
    name: 'deliver',
    description:
        'Generate deliverable files (artifacts) from an existing .xiao diagram. Give the absolute path of the .xiao and the formats to write: ' +
        "'png' (raster image, handy for embedding in documents), 'svg' (vector source), 'webp' (smaller raster) and 'oom' " +
        '(PowerDesigner model of a use-case, class, sequence or activity diagram; full build only). ' +
        'Each artifact is written beside the .xiao with the same basename — C:\\work\\UML\\订单类图.xiao becomes ' +
        'C:\\work\\UML\\订单类图.png and so on. Drawing a diagram writes only the .xiao: call deliver after ' +
        'renderUseCase/renderClassDiagram/... whenever the user needs a picture file to embed or open.',
    input_schema: {
        type: 'object',
        properties: {
            path: {
                type: 'string',
                description: "Absolute path of the .xiao file, e.g. 'C:\\work\\UML\\订单类图.xiao'. Relative paths are rejected.",
            },
            formats: {
                type: 'array',
                description: "Formats to write, at least one: 'png' | 'svg' | 'webp' | 'oom'. Duplicates are ignored.",
                items: { type: 'string', enum: [...ARTIFACT_FORMATS] },
            },
        },
        required: ['path', 'formats'],
    },
    run: async args => {
        const path = String(args.path ?? '').trim();
        if (!path) return fail("Give 'path': the absolute path of the .xiao file to render artifacts from.");
        if (!/^([A-Za-z]:[\\/]|\\\\|\/)/.test(path))
            return fail(`'${path}' is not an absolute path — give the full path of the .xiao file.`);
        const formats = formatsOf(args.formats);
        if (!formats.ok) return fail(formats.problem);
        const envelope = await XiaoFile.open(path).then(file => file.content, () => null);
        if (!envelope) return fail(`Cannot read ${path} as a .xiao diagram (missing file or broken container).`);
        if (!envelope.svg)
            return fail(`${path} stores no rendered picture. Open it in the desktop app, or call editUml with render='true', then retry.`);

        const { files, problems } = await writeArtifactFiles(path, envelope, formats.value);
        if (files.length === 0) return fail(`No artifact was written:\n${problems.map(problem => `- ${problem}`).join('\n')}`);
        return ok(
            `Rendered ${files.length} artifact(s) beside ${path}:\n` +
            files.map(file => `- ${file.path}`).join('\n') +
            (problems.length > 0 ? `\n\nNotes:\n${problems.map(problem => `- ${problem}`).join('\n')}` : ''),
        );
    },
};

export default deliver;
export { oomXmlOf };
