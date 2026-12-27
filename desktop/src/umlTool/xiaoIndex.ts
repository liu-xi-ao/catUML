import { appDataPath, fileShell } from '../tauri.ts';
import { isIssueCount } from './diagramIssues.ts';
import { normalizeKind } from './kinds.ts';
import type { XiaoMeta } from './xiaoFile.ts';

/** 图库只认路径；工作区与登记时间允许不同于原文档。 */
export type DiagramEntry = XiaoMeta & { path: string; revisedAt?: number };

/** @param path 绝对路径 @returns Windows 比较键，实际读写仍保留原大小写 */
export function pathKey(path: string): string {
    const full = path.replace(/\//g, '\\').replace(/^\\\\\?\\UNC\\/i, '\\\\').replace(/^\\\\\?\\/, '');
    const unc = full.startsWith('\\\\');
    const parts: string[] = [];
    for (const part of full.toLowerCase().split('\\')) {
        if (!part || part === '.') continue;
        if (part !== '..') parts.push(part);
        else if (parts.length > (unc ? 2 : 1)) parts.pop();
    }
    return (unc ? '\\\\' : '') + parts.join('\\');
}

/** @returns 当前应用的图库索引目录 */
async function indexDir(): Promise<string> {
    return appDataPath('uml-index');
}

/** @param path 图路径 @returns 仅用于存储的索引文件名，不写进文档 */
async function indexName(path: string): Promise<string> {
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(pathKey(path)));
    return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('') + '.json';
}

/** @param raw 信封或索引中的元数据 @param path 真实路径 @returns 不含旧身份字段的文档元数据 */
export function documentMeta(raw: Record<string, unknown>, path: string): XiaoMeta {
    const name = typeof raw.name === 'string' && raw.name || path.split(/[\\/]/).pop()?.replace(/\.xiao$/i, '') || 'diagram';
    return {
        name, title: typeof raw.title === 'string' && raw.title || name, kind: normalizeKind(raw.kind) ?? 'flow',
        workspace: typeof raw.workspace === 'string' ? raw.workspace : '',
        createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : 0,
        ...(isIssueCount(raw.issues) ? { issues: raw.issues } : {}),
    };
}

/** @param text 新旧索引 JSON @returns 以实际图路径为键的登记信息 */
function parseEntry(text: string): DiagramEntry {
    const raw = JSON.parse(text);
    const path = raw?.path ?? raw?.dir;
    if (typeof path !== 'string' || !/^(?:[a-z]:[\\/]|[\\/]{2}).+\.xiao$/i.test(path) || typeof raw.name !== 'string')
        throw new Error('索引缺少图路径或名称');
    return {
        ...documentMeta(raw, path), path,
        ...(typeof raw.revisedAt === 'number' ? { revisedAt: raw.revisedAt } : {}),
    };
}

/** @param entry 图库条目 @returns 已登记条目 */
export async function writeEntry(entry: DiagramEntry): Promise<DiagramEntry> {
    const { fs } = fileShell();
    const dir = await indexDir();
    await fs.mkdir(dir, { recursive: true });
    await fs.writeTextFile(`${dir}\\${await indexName(entry.path)}`, JSON.stringify(entry));
    return entry;
}

/** @param path 图路径 @returns 登记条目；未迁移时也能找到旧记录 */
export async function findEntry(path: string): Promise<DiagramEntry | undefined> {
    const { fs } = fileShell();
    const at = `${await indexDir()}\\${await indexName(path)}`;
    if (!await fs.exists(at)) return (await listIndexEntries()).find(e => pathKey(e.path) === pathKey(path));
    const entry = parseEntry(await fs.readTextFile(at));
    if (pathKey(entry.path) !== pathKey(path)) throw new Error('图库索引路径不匹配');
    return entry;
}

/** @param path 图路径 @returns 无，只移除登记 */
export async function removeEntry(path: string): Promise<void> {
    const { fs } = fileShell();
    const at = `${await indexDir()}\\${await indexName(path)}`;
    if (await fs.exists(at)) await fs.remove(at);
}

/** @param options 桌面扫描时迁移旧登记，Worker 默认只读 @returns 按路径去重的登记表 */
export async function listIndexEntries(options?: { migrate: boolean; report: (message: string) => void }): Promise<DiagramEntry[]> {
    const { fs } = fileShell();
    const dir = await indexDir();
    if (!await fs.exists(dir)) return [];
    const entries = new Map<string, DiagramEntry>();
    for (const file of await fs.readDir(dir)) {
        if (!file.isFile || !file.name.endsWith('.json')) continue;
        const at = `${dir}\\${file.name}`;
        try {
            const entry = parseEntry(await fs.readTextFile(at));
            const key = pathKey(entry.path);
            const legacy = !/^[a-f0-9]{64}\.json$/i.test(file.name);
            if (!legacy || !entries.has(key)) entries.set(key, entry);
            if (!legacy || !options?.migrate) continue;

            // 新条目优先，确认能读回同一路径后才删除旧登记。
            const target = `${dir}\\${await indexName(entry.path)}`;
            if (!await fs.exists(target)) await writeEntry(entry);
            const saved = parseEntry(await fs.readTextFile(target));
            if (pathKey(saved.path) !== key) throw new Error('迁移后索引路径不匹配');
            entries.set(key, saved);
            await fs.remove(at);
        } catch (err) { options?.report(`图库索引 ${file.name}：${String(err)}`); }
    }
    return [...entries.values()];
}
