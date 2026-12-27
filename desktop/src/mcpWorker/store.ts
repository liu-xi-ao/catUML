/* MCP 只负责工作区选址和查找，文档读写由 XiaoFile 负责。 */
import { XiaoFile } from '../umlTool/xiaoFile.ts';
import { listIndexEntries, pathKey } from '../umlTool/xiaoIndex.ts';
import { fileShell } from '../tauri.ts';
import { workspaceReader } from '../umlTool/traces.ts';

let workspace = '';

/** @param cwd Rust 派发的会话工作目录 @returns 无 */
export function setWorkspace(cwd: string): void {
    workspace = cwd;
}

/** @returns 会话工作目录 */
export function workspaceOf(): string {
    return workspace;
}

/** @param rel 工作区相对路径 @returns 正文，读取失败返回 null */
export async function readWorkspaceText(rel: string): Promise<string | null> {
    return workspace ? workspaceReader(workspace)(rel) : null;
}

/** @returns MCP 的图文档目录 */
export function umlRoot(): string {
    return `${workspace.replace(/[\\/]$/, '')}\\UML`;
}

/** @param target 文件路径或逻辑图名 @returns 当前工作区匹配的文件，找不到为 null */
export async function resolveDiagramXiao(target: string): Promise<string | null> {
    const { fs, path } = fileShell();
    const name = target.trim();
    if (!name) return null;

    // 1. 明确指定路径时，不在别的工作区按名称猜测。
    if (/\.xiao$/i.test(name) || /[\\/]/.test(name)) {
        for (const root of [workspace, umlRoot()]) {
            const candidate = await path.resolve(root, name);
            if (await fs.exists(candidate)) return candidate;
        }
        return null;
    }

    // 2. 当前工作区的同名图取最近登记的一份。
    const key = pathKey(workspace);
    const entries = (await listIndexEntries())
        .filter(e => e.name === name && pathKey(e.workspace) === key)
        .sort((a, b) => b.createdAt - a.createdAt);
    for (const entry of entries) if (await fs.exists(entry.path)) return entry.path;

    // 3. 没有登记时兼容旧时间戳和新编号文件名。
    const root = umlRoot();
    if (!await fs.exists(root)) return null;
    const files = (await fs.readDir(root))
        .filter(e => e.isFile && seqOf(e.name, name) !== null)
        .map(e => e.name)
        .sort((a, b) => seqOf(a, name)! - seqOf(b, name)! || a.localeCompare(b));
    return files.length ? `${root}\\${files.at(-1)}` : null;
}

/** @param file 文件名 @param name 图名 @returns 同名图序号，旧版时间戳为 0，不匹配为 null */
function seqOf(file: string, name: string): number | null {
    if (!file.endsWith('.xiao')) return null;
    const base = file.slice(0, -5);
    if (base === name) return 1;
    if (base.startsWith(`${name}_`) && /^\d+$/.test(base.slice(name.length + 1)))
        return Number(base.slice(name.length + 1));
    return base.endsWith(`-${name}`) ? 0 : null;
}

/** @returns 工作区 UML 目录里的文档，按创建时间倒序，跳过损坏的文件 */
export async function listWorkspaceXiao() {
    const { fs } = fileShell();
    const root = umlRoot();
    if (!workspace || !await fs.exists(root)) return [];
    const out = [];
    for (const item of await fs.readDir(root)) {
        if (!item.isFile || !item.name.endsWith('.xiao')) continue;
        const file = await XiaoFile.open(`${root}\\${item.name}`).catch(() => null);
        if (file) out.push({ path: file.path, envelope: file.content });
    }
    return out.sort((a, b) => b.envelope.meta.createdAt - a.envelope.meta.createdAt);
}

/** @returns 找不到图时用于提示模型的清单 */
export async function listDiagrams() {
    return (await listIndexEntries()).map(({ name, title, workspace }) => ({ name, title, workspace }));
}
