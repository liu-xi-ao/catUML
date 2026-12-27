/*
 * MCP 自检的薄封装：Rust 那边 mcp.rs 的命令各配一个函数。
 * 设置卡里「检测 MCP」走这里——界面不直接碰 invoke 的字符串。
 */

import { shellInvoke } from './tauri.ts';

/** Rust mcp.rs 的 McpCheckOutcome 原样 */
export type McpCheckOutcome = {
    ok: boolean;
    detail: string;
    exe: string;
};

/**
 * 自检：把自己以 --mcp 拉起来做 initialize 握手（最坏 20 秒）
 * @returns Rust 报回来的结局；纯浏览器开发给一条假失败
 */
export async function runMcpCheck(): Promise<McpCheckOutcome> {
    return shellInvoke<McpCheckOutcome>('mcp_check').catch(() => ({
        ok: false, detail: '纯浏览器开发环境，没有 Tauri 壳', exe: '',
    }));
}
