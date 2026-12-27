import { spawnSync } from 'node:child_process';
import { cleanupArtifacts, clearAppState, readAppState, restoreStyleFile, restoreValidationFile, rmTree } from './app-state.ts';

/**
 * 收掉 globalSetup 拉起的应用，把样式与规则开关还回原样，
 * 再删掉这次专用的用户目录与画图产物。
 * @returns 无
 */
export default async function globalTeardown(): Promise<void> {
    const state = readAppState();
    if (state) {
        /* 先关应用再还文件：它退出时可能还会把样式写一遍 */
        killTree(state.pid);
        await wait(500);
        rmTree(state.profile);
        clearAppState();
    }

    cleanupArtifacts();
    restoreStyleFile();
    restoreValidationFile();
}

/**
 * @param pid 应用进程号
 * @returns 无；Windows 上要用 taskkill 才能带上 WebView2 那几层子进程
 */
function killTree(pid: number): void {
    if (process.platform === 'win32') {
        spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
        return;
    }
    try { process.kill(pid); } catch { /* 已经走了 */ }
}

/** @param ms 毫秒 @returns 等一会儿，给进程留出退出的时间 */
function wait(ms: number): Promise<void> {
    return new Promise(done => setTimeout(done, ms));
}
