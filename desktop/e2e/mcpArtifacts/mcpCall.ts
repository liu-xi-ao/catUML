import { spawn, spawnSync } from 'node:child_process';
import { EXE } from '../app-state.ts';

/*
 * 直连 MCP：把完整版以 `--mcp` 拉起来，按 Claude Code 的开场顺序发
 * initialize → notifications/initialized → tools/call，等那条回执。
 * 不经过界面，验的正是智能体画图时 worker 真正走的那条路。
 */

/** 一条工具回执：正文与 is_error 位 */
export type McpReply = { text: string; isError: boolean };

/** 等回执的上限：E2E 单条 10 秒，留一秒收尾 */
const REPLY_TIMEOUT_MS = 9_000;

/**
 * 拉起完整版发一次 tools/call
 * @param cwd 会话工作目录（图落在它的 UML/ 下）
 * @param tool 工具名 @param args 工具参数
 * @returns 回执正文与 is_error 位
 */
export function callMcpTool(cwd: string, tool: string, args: unknown): Promise<McpReply> {
    const init = '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"e2e-artifacts","version":"0"}}}';
    const call = JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: tool, arguments: args } });

    return new Promise((done, fail) => {
        const child = spawn(EXE, ['--mcp'], { stdio: ['pipe', 'pipe', 'pipe'], cwd });
        let out = '';
        let err = '';
        let settled = false;
        const finish = (result: McpReply | Error): void => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            killTree(child.pid);
            if (result instanceof Error) fail(result);
            else done(result);
        };
        const timer = setTimeout(() => finish(new Error(
            `${REPLY_TIMEOUT_MS / 1000} 秒内没等到回执。stdout：${out.slice(-400)} stderr：${err.slice(-400)}`,
        )), REPLY_TIMEOUT_MS);

        child.on('error', error => finish(error));
        child.on('exit', code => finish(new Error(`MCP 进程提前退出（码 ${code}）。stderr：${err.slice(-600)}`)));
        child.stdin.on('error', () => { /* 进程提前走了：回执那条路会报出来 */ });
        child.stderr.on('data', chunk => { err += chunk; });
        child.stdout.on('data', chunk => {
            out += chunk;
            let breakAt: number;
            while ((breakAt = out.indexOf('\n')) >= 0) {
                const line = out.slice(0, breakAt).trim();
                out = out.slice(breakAt + 1);
                if (!line.includes('"id":2')) continue;
                finish(replyOf(line));
                return;
            }
        });

        child.stdin.write(`${init}\n`);
        child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
        child.stdin.write(`${call}\n`);
    });
}

/**
 * @param line 一行 JSON-RPC 回执
 * @returns 读出来的正文与 is_error；不是合法回执就给一句话
 */
function replyOf(line: string): McpReply | Error {
    try {
        const body = JSON.parse(line) as {
            result?: { isError?: boolean; content?: { text?: string }[] };
            error?: { message?: string };
        };
        if (body.error) return new Error(`MCP 报错：${body.error.message ?? line}`);
        return { text: body.result?.content?.[0]?.text ?? '', isError: body.result?.isError === true };
    } catch {
        return new Error(`MCP 回执不是 JSON：${line.slice(0, 400)}`);
    }
}

/**
 * @param pid 子进程号
 * @returns 无；Windows 上要带着 WebView2 那几层一起收
 */
function killTree(pid: number | undefined): void {
    if (pid === undefined) return;
    if (process.platform === 'win32') {
        spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
        return;
    }
    try { process.kill(pid); } catch { /* 已经走了 */ }
}
