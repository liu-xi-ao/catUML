import { APP_ID } from './brand.ts';

/** withGlobalTauri 注入的接口，只声明应用实际用到的部分。 */
type Tauri = {
    core: { invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> };
    event: { listen(event: string, handler: (e: { payload: unknown }) => void): Promise<() => void> };
    window?: { getCurrentWindow(): { minimize(): Promise<void>; toggleMaximize(): Promise<void>; close(): Promise<void> } };
    dialog?: {
        open(options: { directory: true }): Promise<string | null>;
        save(options: { defaultPath: string }): Promise<string | null>;
    };
    path: {
        localDataDir(): Promise<string>;
        resolve(...paths: string[]): Promise<string>;
        isAbsolute(path: string): Promise<boolean>;
    };
    fs: {
        readFile(path: string): Promise<Uint8Array>;
        writeFile(path: string, data: Uint8Array, options?: { createNew: boolean; create: boolean }): Promise<void>;
        readTextFile(path: string): Promise<string>;
        writeTextFile(path: string, text: string): Promise<void>;
        readDir(path: string): Promise<{ name: string; isFile: boolean }[]>;
        exists(path: string): Promise<boolean>;
        mkdir(path: string, options: { recursive: boolean }): Promise<void>;
        remove(path: string): Promise<void>;
    };
};

declare global {
    interface Window { __TAURI__?: Tauri }
}

/** @returns 当前窗口的壳；网页预览和 Node 环境没有壳 */
export function tauri(): Tauri | undefined {
    return globalThis.window?.__TAURI__;
}

/** @returns 必需的文件接口，缺少插件时拒绝落盘 */
export function fileShell() {
    const shell = tauri();
    if (!shell?.fs || !shell.path) throw new Error('当前环境无法访问本地文件');
    return shell;
}

/** @param cmd Rust 命令名 @param args 命令参数 @returns 命令结果，失败时拒绝 Promise */
export async function shellInvoke<T = unknown>(cmd: string, args?: Record<string, unknown>): Promise<T> {
    const core = tauri()?.core;
    if (!core) throw new Error('纯浏览器开发环境，没有 Tauri 壳');
    return core.invoke<T>(cmd, args);
}

/** @param name 应用数据目录下的文件或目录名 @returns 本地绝对路径 */
export async function appDataPath(name: string): Promise<string> {
    const base = await fileShell().path.localDataDir();
    return `${base.replace(/[\\/]$/, '')}\\${APP_ID}\\${name}`;
}

/** @param name 桥文件名 @returns 配置原文；没有桌面壳或文件时由调用方使用默认值 */
export async function readBridge(name: string): Promise<string | null> {
    try {
        return await fileShell().fs.readTextFile(await appDataPath(name));
    } catch { return null; }
}

/**
 * @param name 桥文件名 @param values 桌面端配置
 * @param options 频繁触发的镜像可跳过相同内容 @returns 无；失败不影响本地设置
 */
export async function writeBridge(name: string, values: object, options?: { skipUnchanged: boolean }): Promise<void> {
    try {
        const { fs } = fileShell();
        const text = JSON.stringify(values);
        const path = await appDataPath(name);
        if (options?.skipUnchanged && await fs.readTextFile(path).catch(() => null) === text) return;
        await fs.writeTextFile(path, text);
    } catch { /* Worker 读不到配置时使用默认值 */ }
}
