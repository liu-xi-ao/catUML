import { existsSync, readFileSync, statSync, unlinkSync, readdirSync, rmdirSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

/** desktop/：E2E 的定位基准（本文件在 desktop/e2e/ 下） */
export const DESKTOP = resolve(HERE, '..');

/** 品牌唯一来源：根目录 app.brand.json。E2E 只读展示名与兼容标识，不引前端代码 */
const brand = JSON.parse(readFileSync(join(DESKTOP, '..', 'app.brand.json'), 'utf8')) as { name: string; id: string };

/** 被测软件：正常构建的 release exe（与资源并排），由 pnpm tauri:build 产出 */
export const EXE = join(DESKTOP, 'src-tauri', 'target', 'release', 'xiao-desktop.exe');

/** globalSetup 写、用例与 globalTeardown 读：这次拉起的端口与进程号 */
export const STATE_FILE = join(DESKTOP, 'test-results', 'e2e-app.json');

/** 用例画图留下的临时目录：测试自己收不掉时由 globalTeardown 兜底 */
export const ARTIFACT_FILE = join(DESKTOP, 'test-results', 'e2e-artifacts.json');

/** 样式页改一笔就会镜像到这份桥文件：测试前抄一份，测完原样还回去 */
const STYLE_FILE = join(localAppData(), brand.id, 'style.json');

/** 规则开关同理：设置页每动一行，也会镜像到桥文件 */
const VALIDATION_FILE = join(localAppData(), brand.id, 'validation.json');

/** 抄件放在测试产物目录里，进程崩了 globalTeardown 也找得到 */
const STYLE_BACKUP = join(DESKTOP, 'test-results', 'e2e-style-backup.json');
const VALIDATION_BACKUP = join(DESKTOP, 'test-results', 'e2e-validation-backup.json');

/** 一次 E2E 运行持有的应用进程 */
export type AppState = { pid: number; port: number; profile: string };

/**
 * @returns globalSetup 留下的运行状态；没有就是没跑过或已被清掉
 */
export function readAppState(): AppState | null {
    if (!existsSync(STATE_FILE)) return null;
    return JSON.parse(readFileSync(STATE_FILE, 'utf8')) as AppState;
}

/**
 * @param at 要删的文件或目录
 * @returns 无；本项目路径含中文，Node 对非 ASCII 路径的 rmSync 会静默不动，只能自己递归删
 */
export function rmTree(at: string): void {
    if (!existsSync(at)) return;
    if (!statSync(at).isDirectory()) { unlinkSync(at); return; }
    for (const name of readdirSync(at)) rmTree(join(at, name));
    rmdirSync(at);
}

/**
 * @param at 状态文件
 * @returns 无；用 unlinkSync（rmSync 对中文路径会静默不动），删不掉就算了
 */
export function clearAppState(at = STATE_FILE): void {
    try { if (existsSync(at)) unlinkSync(at); } catch { /* 无关紧要 */ }
}

/**
 * 记一笔本轮画图落下的临时目录
 * @param at 临时目录绝对路径
 * @returns 无；写进共享文件，globalTeardown 照单清理
 */
export function trackArtifact(at: string): void {
    mkdirSync(dirname(ARTIFACT_FILE), { recursive: true });
    const known = readArtifacts();
    if (known.includes(at)) return;
    writeFileSync(ARTIFACT_FILE, JSON.stringify([...known, at]));
}

/**
 * @returns 本轮登记过的临时目录；没有就是没画过或已被清掉
 */
export function readArtifacts(): string[] {
    if (!existsSync(ARTIFACT_FILE)) return [];
    try { return JSON.parse(readFileSync(ARTIFACT_FILE, 'utf8')) as string[]; } catch { return []; }
}

/**
 * 清掉一次测试画出来的东西：图库索引里落在临时目录的条目，以及临时目录本身
 * @param root 临时目录
 * @returns 无；清不掉的也不打断测试
 */
export function cleanupArtifact(root: string): void {
    try {
        removeIndexEntriesUnder(root);
        rmTree(root);
    } catch { /* 清不掉不该盖住测试结果 */ }
}

/**
 * 清掉本轮所有用例画出来的东西
 * @returns 无；清不掉的也不打断测试收尾
 */
export function cleanupArtifacts(): void {
    for (const root of readArtifacts()) cleanupArtifact(root);
    try { if (existsSync(ARTIFACT_FILE)) unlinkSync(ARTIFACT_FILE); } catch { /* 无关紧要 */ }
}

/**
 * @returns Tauri 的 localDataDir（Windows 的 %LOCALAPPDATA%）；应用不认 env 覆盖，只能按真身找
 */
function localAppData(): string {
    return process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local');
}

/**
 * @param root 一张临时图的落点目录
 * @returns 无；清理该临时目录对应的新旧索引条目
 */
function removeIndexEntriesUnder(root: string): void {
    const dir = join(localAppData(), brand.id, 'uml-index');
    if (!existsSync(dir)) return;
    const base = withSlash(windowsPath(root));
    for (const name of readdirSync(dir)) {
        if (!name.endsWith('.json')) continue;
        const file = join(dir, name);
        try {
            const meta = JSON.parse(readFileSync(file, 'utf8'));
            const path = meta.path ?? meta.dir;
            if (typeof path === 'string' && windowsPath(path).startsWith(base)) unlinkSync(file);
        } catch { /* 坏条目本来也会被应用自己的扫描清掉 */ }
    }
}

/**
 * @param path 绝对路径
 * @returns 小写反斜杠路径；比前缀用（Windows 不分大小写，正反斜杠不挑）
 */
function windowsPath(path: string): string {
    return path.replace(/\//g, '\\').toLowerCase();
}

/**
 * @param path 已归一化的目录
 * @returns 末尾补一个反斜杠，免得 `…\tmp-abc` 误中 `…\tmp-abcd`
 */
function withSlash(path: string): string {
    return path.endsWith('\\') ? path : `${path}\\`;
}

/**
 * 改样式或规则之前，把用户真实的桥文件抄一份（不存在也记下）。
 * 已有抄件就不再抄：开跑前那份才是用户的真身，跑到一半再抄会把改过的状态当成原件
 * @param file 要抄的桥文件 @param backup 抄件落点
 * @returns 无
 */
function snapshotFile(file: string, backup: string): void {
    if (existsSync(backup)) return;
    mkdirSync(dirname(backup), { recursive: true });
    const existed = existsSync(file);
    writeFileSync(backup, JSON.stringify({ existed, content: existed ? readFileSync(file, 'utf8') : '' }));
}

/**
 * 把桥文件还原成测试前那份；没备份过就什么也不做
 * @param file 要还原的桥文件 @param backup 抄件落点
 * @returns 无；写不回去也不打断测试收尾
 */
function restoreFile(file: string, backup: string): void {
    if (!existsSync(backup)) return;
    try {
        const saved = JSON.parse(readFileSync(backup, 'utf8')) as { existed: boolean; content: string };
        if (saved.existed) {
            mkdirSync(dirname(file), { recursive: true });
            writeFileSync(file, saved.content);
        } else if (existsSync(file)) {
            unlinkSync(file);
        }
    } catch { /* 还原不了只影响这条配置，不盖住测试结果 */ }
    try { unlinkSync(backup); } catch { /* 无关紧要 */ }
}

/** @returns 无；样式页每改一笔都会镜像 style.json，测完得原样还回去 */
export function snapshotStyleFile(): void {
    snapshotFile(STYLE_FILE, STYLE_BACKUP);
}

/** @returns 无；还原测试前那份 style.json */
export function restoreStyleFile(): void {
    restoreFile(STYLE_FILE, STYLE_BACKUP);
}

/** @returns 无；规则开关会镜像 validation.json，同样先抄后还 */
export function snapshotValidationFile(): void {
    snapshotFile(VALIDATION_FILE, VALIDATION_BACKUP);
}

/** @returns 无；还原测试前那份 validation.json */
export function restoreValidationFile(): void {
    restoreFile(VALIDATION_FILE, VALIDATION_BACKUP);
}
