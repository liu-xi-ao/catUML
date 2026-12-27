/*
 * MCP worker 页的入口：把十个工具装上派发入口、预热渲染管线，然后向 Rust 报到——
 * Rust 那一侧（mcp_server.rs）等 mcp_worker_ready 这一声才回 tools/list，
 * initialize 则不等（客户端的超时比 worker 冷启紧）。此后每个工具调用都是
 * Rust eval 进来的 window.__xiaoMcpDispatch，回执经 mcp_reply 命令按 ticket 对回去。
 */

import { RENDER_TOOLS } from '../umlTool/tools/tools.ts';
import deliver from '../umlTool/tools/deliver.ts';
import checkUml from '../umlTool/tools/checkUml.ts';
import editUml from '../umlTool/tools/editUml.ts';
import readUml from '../umlTool/tools/readUml.ts';
import { setWorkspace } from './store.ts';
import { refreshRulesFromBridge } from '../umlTool/validation/ruleSettings.ts';
import { refreshPromptsFromBridge } from '../umlTool/tools/diagramPrompts.ts';
import { renderInWorker } from './render.ts';
import { shellInvoke } from '../tauri.ts';
import type { WorkerTool } from '../umlTool/tools/toolShared.ts';

/** 工具清单：顺序只是展示次序，工具之间互不依赖——先拿已有 .xiao 调 readUml / editUml / render 也一样 */
const TOOLS: WorkerTool[] = [...RENDER_TOOLS, deliver, checkUml, readUml, editUml];

/** Rust 派发信封：一次工具调用的全部来文（cwd 是 Claude Code 拉起进程时的工作目录） */
type Dispatch = { ticket: number; name: string; args: Record<string, unknown>; cwd: string };

declare global {
    interface Window {
        /** tools/list 的元数据来源（Rust 启动后另有一条 mcp_worker_ready 上行带同一份） */
        __xiaoTools(): ReturnType<typeof toolListings>;
        /** Rust 的工具派发入口：回执经 invoke('mcp_reply') 按 ticket 对回 */
        __xiaoMcpDispatch(env: Dispatch): void;
    }
}

/** 元数据瘦身一份（不带 run） */
function toolListings() {
    return TOOLS.map(t => ({
        name: t.name,
        description: t.description,
        inputSchema: t.input_schema as Record<string, unknown>,
        ...(t.annotations ? { annotations: t.annotations } : {}),
    }));
}

window.__xiaoTools = toolListings;

window.__xiaoMcpDispatch = (env: Dispatch): void => {
    void dispatch(env);
};

/**
 * 一次工具调用的全程：装工作区 → 跑 run → 回执折成三件（ok/text/isError）交还 Rust。
 * 任何异常都折成 is_error 回执（英文，模型可读）——派发入口绝不能把 promise 扔在页里没人收
 * @param env Rust 的派发信封
 */
async function dispatch(env: Dispatch): Promise<void> {
    let ok = true;
    let text = '';
    let isError = false;
    try {
        setWorkspace(env.cwd);
        await refreshRulesFromBridge();   /* 设置页写下的规则开关在另一进程，读桥文件对齐一次 */
        const tool = TOOLS.find(t => t.name === env.name);
        if (!tool) throw new Error(`unknown tool: ${env.name}`);

        const out = await tool.run(env.args ?? {});
        text = out.content[0]?.text ?? '';
        isError = out.is_error;
        ok = !isError;   /* 回执语义见 mcp_reply：命令层只认 ok 位，正文两态都带 */
    } catch (err) {
        ok = false;
        isError = true;
        text = `Tool crashed: ${err instanceof Error ? err.message : String(err)}`;
    }
    try {
        await shellInvoke('mcp_reply', { ticket: env.ticket, ok, text, isError });
    } catch {
        /* Rust 那头已收摊（超时摘了表）：回执到站无人认领，只能丢——日志都没有，页里不吵 */
    }
}

/* 预热：连上即渲一张小的，不等首图（对 node 版 warmRenderer 的同一招） */
void renderInWorker({
    kind: 'class', title: 'Warm',
    classes: [{ id: 'C1', name: 'Warm', attributes: [{ visibility: 'public', name: 'id' }], methods: [] }],
    relations: [],
}).catch(() => undefined);

/**
 * 报到：先读设置页写下的提示词覆盖（另一进程，走桥文件），再带上工具元数据上行——
 * Rust 拿到这一声才回 tools/list，所以描述里要用的覆盖必须在这之前就位
 * @returns 无
 */
async function announce(): Promise<void> {
    await refreshPromptsFromBridge();
    await shellInvoke('mcp_worker_ready', { tools: toolListings() });
}

void announce().catch(() => undefined);
