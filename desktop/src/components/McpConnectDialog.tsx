/*
 * MCP 连接弹窗：顶栏「MCP 连接」点开后摆出接入说明。
 * 打开即静默自检（应用自身 --mcp 握手）——自检定的是内置引擎，
 * 不拿来卡接入文本：拿不到 exe 才不给文本，自检失败照给并附排查路。
 */

import { useEffect, useState } from 'react';
import { runMcpCheck } from '../mcpCheck.ts';
import type { McpCheckOutcome } from '../mcpCheck.ts';
import { APP_NAME } from '../brand.ts';

/** 命令行那段的说明。command 用应用自己的 exe，--mcp 打开内置引擎 */
const CLI_NOTE = '命令提示符方式（以 claude code 为例）：';

/** 配置段那段的说明：读 mcpServers JSON 的客户端一家一段通用（Cline / Cursor / Windsurf / VS Code…） */
const JSON_NOTE = '配置段方式：';

/** MCP 自检结果缓存：上次连没连上先亮着，检测完无声换新 */
const OUTCOME_KEY = 'xiao:mcp-outcome';

/**
 * @returns 缓存的那份自检结果；没存过为 null
 */
function cachedOutcome(): McpCheckOutcome | null {
    try {
        const raw = localStorage.getItem(OUTCOME_KEY);
        return raw ? JSON.parse(raw) as McpCheckOutcome : null;
    } catch {
        return null;
    }
}

/**
 * 命令行接入的那一条（终端粘贴回车）
 * @param exe 应用自己的 exe 落点 @returns 命令行
 */
function claudeCmd(exe: string): string {
    return `claude mcp add --scope user ${APP_NAME} -- "${exe}" --mcp`;
}

/**
 * 配置段接入的那一份：mcpServers 最小形状，只带各家都认的键
 * （Cline 自家的 disabled / autoApprove 缺省即用，不写进来保通用）。
 * 按 JSON 标准缩进摊开——贴进各家配置后，行序与缩进跟周围那段对得上
 * @param exe 应用自己的 exe 落点 @returns JSON 文本
 */
function mcpServersJson(exe: string): string {
    return JSON.stringify({ mcpServers: { [APP_NAME]: { command: exe, args: ['--mcp'], env: {} } } }, null, 2);
}

/**
 * @param o 自检结果 @returns 一行诊断：详情 + exe，方便原样贴给客服
 */
function diagnosticText(o: McpCheckOutcome): string {
    return `MCP 自检未通过：${o.detail}\nexe：${o.exe || '（未取到）'}`;
}

/**
 * @param onClose 点遮罩或完成：关弹窗
 * @returns MCP 连接弹窗
 */
export function McpConnectDialog({ onClose }: { onClose: () => void }): React.JSX.Element {
    const [outcome, setOutcome] = useState<McpCheckOutcome | null>(() => cachedOutcome());
    const [checking, setChecking] = useState(false);
    const [diagState, copyDiag] = useCopyState();

    /** 检测：拉起自身 --mcp 做 initialize 握手（结果落缓存，下次打开先亮这份） */
    async function check(): Promise<void> {
        setChecking(true);
        const fresh = await runMcpCheck();
        setOutcome(fresh);
        try { localStorage.setItem(OUTCOME_KEY, JSON.stringify(fresh)); } catch { /* 记不住就算了 */ }
        setChecking(false);
    }

    /* 打开就自检一次：有缓存先亮缓存，检测完无声换新；按钮留给重新检测 */
    useEffect(() => { void check(); }, []);

    /* 自检失败也可能只是自检环境的事：exe 拿到就照常给文本，不拿自检当闸门 */
    const exe = outcome?.exe ?? '';

    return (
        <div className="overlay overlay-under-titlebar" onClick={onClose}>
            <div className="dialog dialog-mcp" onClick={ev => ev.stopPropagation()}>
                <h3>MCP 连接</h3>

                <div className="model-row">
                    <button type="button" className="btn" disabled={checking} onClick={() => void check()}>
                        {outcome ? '重新检测' : '检测 MCP'}
                    </button>
                    {checking
                        ? <span className="link link-connecting">检测中（最多 20 秒）</span>
                        : outcome && (
                            <span className={`link link-${outcome.ok ? 'ready' : 'closed'}`}>
                                {outcome.ok ? '内置引擎可用' : '自检未通过'}
                            </span>
                        )}
                </div>

                {outcome && !outcome.ok && <>
                    <p className="mcp-detail mcp-bad">{outcome.detail}</p>
                    {exe !== '' && <>
                        <ol className="mcp-troubleshoot">
                            <li>先照常把下面的接入文本贴过去：自检与智能体启动的环境不完全一样，多数情况能连上。</li>
                            <li>还不行：在安全软件（杀软 / 企业管控）里放行这个应用，再检测一次。</li>
                            <li>仍不行：在终端运行 <code>"{exe}" --mcp</code> 看报错，连同诊断信息一起发给客服。</li>
                        </ol>
                        <button type="button" className="btn mcp-diagnose"
                            onClick={() => void copyDiag(diagnosticText(outcome))}>
                            {diagState === 'done' ? '已复制' : diagState === 'fail' ? '复制失败' : '复制诊断信息'}
                        </button>
                    </>}
                </>}

                {exe !== '' && <>
                    <ConnectBlock note={CLI_NOTE} text={claudeCmd(exe)} />
                    <ConnectBlock note={JSON_NOTE} text={mcpServersJson(exe)} />
                </>}

                <div className="dialog-actions">
                    <button type="button" className="btn btn-primary" onClick={onClose}>完成</button>
                </div>
            </div>
        </div>
    );
}

/**
 * 一段接入文本：说明 + 代码块 + 右上角复制钮
 * @param note 这段的说明 @param text 要贴出去的那段
 * @returns 说明与代码块
 */
function ConnectBlock({ note, text }: { note: string; text: string }): React.JSX.Element {
    return <>
        <p className="settings-note mcp-note">{note}</p>
        <div className="mcp-block">
            <pre className="mcp-cmd">{text}</pre>
            <CopyButton text={text} />
        </div>
    </>;
}

/** @param state 复制钮此刻的状态 @returns 那一枚小图标（一叠纸 / 勾 / 叉） */
function copyIconOf(state: 'idle' | 'done' | 'fail'): React.JSX.Element {
    if (state === 'done') return <path d="M20 6 9 17l-5-5" />;
    if (state === 'fail') return <><path d="M18 6 6 18" /><path d="m6 6 12 12" /></>;
    return <><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></>;
}

/**
 * 复制一手的共用状态：成没成都亮一下，1.5 秒后落回
 * @returns 此刻状态与触发复制的函数
 */
function useCopyState(): ['idle' | 'done' | 'fail', (text: string) => Promise<void>] {
    const [state, setState] = useState<'idle' | 'done' | 'fail'>('idle');

    async function copy(text: string): Promise<void> {
        try {
            await navigator.clipboard.writeText(text);
            setState('done');
        } catch {
            setState('fail');
        }
        setTimeout(() => setState('idle'), 1500);
    }

    return [state, copy];
}

/**
 * 代码块右上角的复制钮：本来是一叠纸，点完当一声变成勾，过一会儿落回原样
 * @param text 要进剪贴板的那段接入文本
 * @returns 复制按钮
 */
function CopyButton({ text }: { text: string }): React.JSX.Element {
    const [state, copy] = useCopyState();

    return (
        <button type="button" className={`mcp-copy mcp-copy-${state}`}
            title={state === 'fail' ? '复制失败' : '复制'} onClick={() => void copy(text)}>
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor"
                strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                {copyIconOf(state)}
            </svg>
        </button>
    );
}
