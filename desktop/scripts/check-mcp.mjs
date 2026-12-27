/*
 * 打包后的 MCP 冒烟自检：对刚编出的壳（release）以 --mcp 拉起，发 initialize + tools/list + 一次真实
 * tools/call，断言 serverInfo、十个工具名、以及真画出一张图（.xiao 落盘）——装出去的包在用户机器上起不来 MCP、
 * 或工具调用挂在就绪竞速上，这类事故当场拦在构建尾。挂 tauri build 之后跑（beforeBuildCommand
 * 那个时点 cargo 还没编出 exe）。
 * tools/call 必须紧跟 initialize 发、中间不夹 tools/list：那才是客户端真实的开场顺序，也正是
 * 「派发函数还没装上就 eval」这条竞速的复现路径。
 * 范式照搬从前 prepare-runtime 的 initializeHandshake：回执到手先掐，但等进程真的退出才算完
 * （Windows 上 kill 后句柄要等退出才放，提前收场会撞 EPERM）。
 */

import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const brand = JSON.parse(readFileSync(resolve(here, '..', '..', 'app.brand.json'), 'utf8'));
const exe = resolve(here, '..', 'src-tauri', 'target', 'release', 'xiao-desktop.exe');

if (!existsSync(exe)) {
    console.error(`\n✗ 找不到 ${exe}——本自检要挂在 tauri build 之后跑。\n`);
    process.exit(1);
}

const WANT = ['renderUseCase', 'renderClassDiagram', 'renderSequenceDiagram', 'renderActivityDiagram', 'renderFlowchart', 'renderErDiagram', 'deliver', 'checkUml', 'readUml', 'editUml'];
const line = await handshake();
const checks = [
    ['serverInfo', line.includes('serverInfo') && line.includes(brand.name)],
    ['工具十个齐', await toolsMatch()],
    ['真画一张图', await callWorks()],
];
const bad = checks.filter(([, ok]) => !ok).map(([name]) => name);
if (bad.length > 0) {
    console.error(`\n✗ MCP 自检没过：${bad.join('、')}。第一行回执是：\n${line}\n`);
    process.exit(1);
}
console.log('MCP 自检通过（内置引擎 initialize 握手 + 十个工具 + 真画一张图）');

/** 起 --mcp 进程发 initialize，拿到第一行回执（无回执按失败文案返回） */
function handshake() {
    return new Promise((done) => {
        const child = spawn(exe, ['--mcp'], { stdio: ['pipe', 'pipe', 'pipe'], cwd: tmpdir() });
        const init = `{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"check-mcp","version":"0"}}}`;
        child.stdin.write(init + '\n');
        let out = '';
        let settled = false;
        const finish = (text) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            try { child.kill(); } catch { /* 已经走了 */ }
            child.once('exit', () => done(text));
        };
        const timer = setTimeout(() => finish(`(20 秒无回执。stdout：${out})`), 20_000);
        child.stdout.on('data', (buf) => {
            out += buf;
            if (out.includes('\n')) finish(out.split('\n')[0] ?? '');
        });
        child.on('exit', (code) => { if (!settled) finish(`(进程退出码 ${code}，stdout：${out})`); });
    });
}

/** initialize 之后接着要 tools/list，比对十个名字（工具之间无先后依赖，顺序不限） */
async function toolsMatch() {
    return new Promise((done) => {
        const child = spawn(exe, ['--mcp'], { stdio: ['pipe', 'pipe', 'pipe'], cwd: tmpdir() });
        child.stdin.write(`{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"check-mcp","version":"0"}}}\n`);
        child.stdin.write(`{"jsonrpc":"2.0","method":"notifications/initialized"}\n`);
        child.stdin.write(`{"jsonrpc":"2.0","id":2,"method":"tools/list"}\n`);
        let out = '';
        let settled = false;
        const finish = (ok) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            try { child.kill(); } catch { /* 已经走了 */ }
            child.once('exit', () => done(ok));
        };
        const timer = setTimeout(() => finish(false), 25_000);
        child.stdout.on('data', (b) => {
            /* 回执带七份工具描述、动辄几十 KB，会被拆成多个 stdout 块：按行切，半行留在缓冲等下块 */
            out += b;
            let nl;
            while ((nl = out.indexOf('\n')) >= 0) {
                const lineOut = out.slice(0, nl).trim();
                out = out.slice(nl + 1);
                if (!lineOut.includes('"id":2')) continue;
                try {
                    const names = JSON.parse(lineOut).result?.tools?.map(t => t.name) ?? [];
                    finish(names.length === WANT.length && WANT.every(name => names.includes(name)));
                } catch { finish(false); }
                return;
            }
        });
        child.on('exit', () => { if (!settled) finish(false); });
    });
}

/**
 * 真画一张图：initialize 之后紧跟 tools/call（中间不给 tools/list 兜底），
 * 回执 isError 为假、cwd 下 UML/ 里那份 .xiao 落盘才算过（成品文件由 render 按需另出，这里不产）。
 * 用最简单的类图冒烟。
 * @returns 真画出来了为 true
 */
async function callWorks() {
    const cwd = mkdtempSync(join(tmpdir(), 'xiao-mcp-check-'));
    const init = `{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"check-mcp","version":"0"}}}`;
    const call = JSON.stringify({
        jsonrpc: '2.0', id: 2, method: 'tools/call',
        params: {
            name: 'renderClassDiagram',
            arguments: { title: 'smoke', classes: [{ name: 'Smoke', attributes: [], methods: [] }], relations: [] },
        },
    });
    return new Promise((done) => {
        const child = spawn(exe, ['--mcp'], { stdio: ['pipe', 'pipe', 'pipe'], cwd });
        child.stdin.write(`${init}\n`);
        child.stdin.write(`{"jsonrpc":"2.0","method":"notifications/initialized"}\n`);
        child.stdin.write(`${call}\n`);
        let out = '';
        let settled = false;
        const finish = (ok) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            try { child.kill(); } catch { /* 已经走了 */ }
            child.once('exit', () => done(ok));
        };
        /* 30 秒收不到就判它挂住了（这与 Rust 侧 CALL_TIMEOUT 同长，够它先自己回超时） */
        const timer = setTimeout(() => finish(false), 35_000);
        child.stdout.on('data', (b) => {
            out += b;
            let nl;
            while ((nl = out.indexOf('\n')) >= 0) {
                const lineOut = out.slice(0, nl).trim();
                out = out.slice(nl + 1);
                if (!lineOut.includes('"id":2')) continue;
                let ok = false;
                try {
                    const reply = JSON.parse(lineOut).result;
                    ok = reply?.isError === false && reply?.content?.[0]?.text?.includes('Rendered');
                } catch { ok = false; }
                finish(ok && xiaoExists(cwd));
                return;
            }
        });
        child.on('exit', () => { if (!settled) finish(false); });
    });
}

/** @param cwd 冒烟的工作目录 @returns UML/ 里至少落了一份 .xiao */
function xiaoExists(cwd) {
    const uml = join(cwd, 'UML');
    if (!existsSync(uml)) return false;
    return readdirSync(uml).some(f => f.endsWith('.xiao'));
}
