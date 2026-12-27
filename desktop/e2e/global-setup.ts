import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import type { Stats } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DESKTOP, EXE, STATE_FILE, clearAppState, rmTree, snapshotStyleFile, snapshotValidationFile } from './app-state.ts';

/** 等应用把 CDP 端口开出来最多多久 */
const READY_MS = 30_000;

/** 源码里这些位置比 exe 新，就说明测的不是这次改动 */
const FRESH_WATCH = [
    join(DESKTOP, 'src'),
    join(DESKTOP, 'dist'),
    join(DESKTOP, 'src-tauri', 'src'),
    join(DESKTOP, 'index.html'),
    join(DESKTOP, 'mcp-worker.html'),
    join(DESKTOP, 'src-tauri', 'tauri.conf.json'),
    join(DESKTOP, 'src-tauri', 'Cargo.toml'),
    join(DESKTOP, 'src-tauri', 'build.rs'),
];

/**
 * 拉 release exe 跑真软件，验证拼起来以后能正常工作。
 * 样式、规则开关会落到用户自己的文件：起应用之前各抄一份，收尾原样还回去。
 * 用独立的 WebView2 用户目录：既能带调试参数，也不碰用户已经开着的那一份的设置。
 * @returns 无；应用起不来就收掉进程、还回文件再失败
 */
export default async function globalSetup(): Promise<void> {
    ensureFreshBuild();
    clearAppState();
    snapshotStyleFile();
    snapshotValidationFile();

    const port = await freePort();
    /* 独立用户目录：不抢默认目录里已跑着的 WebView2，否则新参数不生效、CDP 端口根本不开 */
    const profile = mkdtempSync(join(tmpdir(), 'xiao-e2e-'));
    const child = spawn(EXE, [], {
        cwd: dirname(EXE),
        env: {
            ...process.env,
            WEBVIEW2_USER_DATA_FOLDER: profile,
            WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port} --remote-allow-origins=*`,
        },
        stdio: 'ignore',
    });
    if (child.pid === undefined) {
        rmTree(profile);
        throw new Error(`拉不起 ${EXE}`);
    }

    let exited: string | null = null;
    child.once('error', err => { exited = err.message; });
    child.once('exit', code => { exited = `进程退出码 ${code}`; });
    try {
        await waitForCdp(port, () => exited);
    } catch (err) {
        killTree(child.pid);
        await sleep(1_000);
        /* WebView2 可能还攥着用户目录：删不掉就算了，不能盖住真正的错 */
        try { rmTree(profile); } catch { /* 留给系统临时目录 */ }
        throw err;
    }

    mkdirSync(dirname(STATE_FILE), { recursive: true });
    writeFileSync(STATE_FILE, JSON.stringify({ pid: child.pid, port, profile }, null, 2));
}

/**
 * @returns 无；exe 缺失或比源码旧就中止，别拿上一版冒充这一版
 */
function ensureFreshBuild(): void {
    if (!statSafe(EXE)) {
        throw new Error(`找不到 exe：${EXE}\n先跑 pnpm tauri:build。`);
    }
    const newest = newestFile(FRESH_WATCH);
    if (newest && newest.at > statSafe(EXE)!.mtimeMs + 2_000) {
        throw new Error(`产物比源码旧，测的会是上一版：\n  最新改动 ${newest.path}\n  产物 ${EXE}\n先重新 pnpm tauri:build。`);
    }
}

/**
 * @param port CDP 端口
 * @param exited 应用提前退出时返回原因
 * @returns 无；端口上出现应用页面就算就绪
 */
async function waitForCdp(port: number, exited: () => string | null): Promise<void> {
    const until = Date.now() + READY_MS;
    while (Date.now() < until) {
        const why = exited();
        if (why) {
            throw new Error(`应用没起来：${why}\n如果应用已经开着，先关掉再测（单实例会拦住第二份）。`);
        }
        try {
            const pages = await fetch(`http://127.0.0.1:${port}/json/list`).then(res => res.json()) as { type: string; url: string }[];
            if (pages.some(page => page.type === 'page' && page.url.includes('tauri.localhost'))) return;
        } catch { /* 端口还没开，接着等 */ }
        await sleep(200);
    }
    throw new Error(`${READY_MS / 1000} 秒内没等到应用页面（CDP 端口 ${port}）。`);
}

/**
 * @returns 找一个空闲的本地端口给 CDP 用
 */
function freePort(): Promise<number> {
    return new Promise((done, fail) => {
        const server = createServer();
        server.unref();
        server.on('error', fail);
        server.listen(0, '127.0.0.1', () => {
            const port = (server.address() as AddressInfo).port;
            server.close(() => done(port));
        });
    });
}

/**
 * @param paths 要看的文件或目录
 * @returns 其中最新的那个文件的路径与时间；一个都没有就是 null
 */
function newestFile(paths: string[]): { path: string; at: number } | null {
    let newest: { path: string; at: number } | null = null;
    const visit = (at: string): void => {
        const stat = statSafe(at);
        if (!stat) return;
        if (stat.isDirectory()) {
            for (const name of readdirSync(at)) visit(join(at, name));
            return;
        }
        /* 规则说明这类 .md 不进构建，改了它不算产物过期 */
        if (at.endsWith('.md')) return;
        if (!newest || stat.mtimeMs > newest.at) newest = { path: at, at: stat.mtimeMs };
    };
    for (const path of paths) visit(path);
    return newest;
}

/**
 * @param at 文件或目录
 * @returns 它的 stat；不存在给 null
 */
function statSafe(at: string): Stats | null {
    try { return statSync(at); } catch { return null; }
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

/** @param ms 毫秒 @returns 等一会儿 */
function sleep(ms: number): Promise<void> {
    return new Promise(done => setTimeout(done, ms));
}
