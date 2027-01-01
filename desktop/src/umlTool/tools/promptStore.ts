/*
 * 提示词的覆盖存储与桥文件同步：默认三段由各工具文件提供，经 diagramPrompts.ts 注册进来；
 * 用户改过的段落存 localStorage，并镜像到 `%LOCALAPPDATA%\<APP_ID>\prompts.json`——
 * MCP worker 是另一个进程，报到（mcp_worker_ready）之前读一遍桥文件，与规则开关同一套路。
 */

import type { DiagramKind } from '../kinds.ts';
import { FORBIDDEN_TEXT_CHARS } from '../validation/utils.ts';
import { readBridge, writeBridge } from '../../tauri.ts';

export const TEXT_RULE = `The title and all displayed text must not contain any of these characters: ${[...FORBIDDEN_TEXT_CHARS].map(ch => `'${ch}'`).join(' ')}.`;

/** 可编辑的三段 */
export type PromptPart = 'usage' | 'guide' | 'constraints';

/** 一段提示词资产：工具 id、设置页里的名字、三段默认文本 */
export type PromptDefaults = { kind: DiagramKind; name: string; usage: string; guide: string; constraints: string };

/** 可编辑的三段文本 */
export type PromptParts = { usage: string; guide: string; constraints: string };

/** 用户改过的段落：只记改过的部分，没记过就是默认 */
type PromptStore = Partial<Record<DiagramKind, Partial<PromptParts>>>;

/** 桌面端存哪 */
const STORE_KEY = 'xiao:prompt-overrides';

/** 桥文件：MCP worker 读这一份（与 style.json、validation.json 同一目录） */
const BRIDGE_FILE = 'prompts.json';

/** 各图种的默认三段（由 diagramPrompts.ts 注册） */
let promptDefaults: PromptDefaults[] = [];

/** worker 读桥文件后的缓存；桌面端为 null，直接读 localStorage */
let bridge: PromptStore | null = null;

/**
 * 注册各图种的默认三段，供提示词覆盖回退与设置页列表使用
 * @param defaults 全部图种的默认值
 * @returns 无
 */
export function registerPromptDefaults(defaults: PromptDefaults[]): void {
    promptDefaults = defaults;
}

/**
 * 把一段 JSON 读成提示词表：坏 JSON 或形状不对都当空表（全部用默认）
 * @param text JSON 文本
 * @returns 提示词表
 */
function parseStore(text: string | null): PromptStore {
    if (!text) return {};
    try {
        const value = JSON.parse(text) as unknown;
        return typeof value === 'object' && value !== null ? value as PromptStore : {};
    } catch {
        return {};
    }
}

/** @returns 当前生效的那份提示词表：worker 用桥缓存，桌面端读 localStorage */
function storedPrompts(): PromptStore {
    if (bridge) return bridge;
    if (typeof localStorage === 'undefined') return {};
    try {
        return parseStore(localStorage.getItem(STORE_KEY));
    } catch {
        return {};
    }
}

/**
 * 一种图的默认三段
 * @param kind 图种 @returns 默认使用方法、组成部分解释与约束
 */
export function defaultPartsOf(kind: DiagramKind): PromptParts {
    const def = promptDefaults.find(item => item.kind === kind)!;
    return { usage: def.usage, guide: def.guide, constraints: def.constraints };
}

/**
 * 一种图此刻生效的三段：改过用改过的，没改过用默认
 * @param kind 图种 @returns 使用方法、组成部分解释与约束
 */
export function promptPartsOf(kind: DiagramKind): PromptParts {
    const saved = storedPrompts()[kind] ?? {};
    const def = defaultPartsOf(kind);
    return {
        usage: saved.usage ?? def.usage,
        guide: saved.guide ?? def.guide,
        constraints: saved.constraints ?? def.constraints,
    };
}

/**
 * 一种图有没有被用户改过
 * @param kind 图种 @returns 任一可编辑段落存在覆盖时为 true
 */
export function promptIsCustom(kind: DiagramKind): boolean {
    const saved = storedPrompts()[kind];
    return saved !== undefined && Object.values(saved).some(text => text !== undefined);
}

/**
 * 一种图完整的工具描述：三段可编辑文本按顺序相接（段末换行本来就在文本里，原样相接）
 * @param kind 图种 @returns 交给 MCP 的 description
 */
export function descriptionOf(kind: DiagramKind): string {
    const parts = promptPartsOf(kind);
    return parts.usage + parts.guide + parts.constraints;
}

/**
 * 保存一种图的三段：与默认相同的段落不落记录，全同则整条删掉
 * @param kind 图种 @param parts 编辑后的三段
 * @returns 无
 */
export function setPromptParts(kind: DiagramKind, parts: PromptParts): void {
    const store = storedPrompts();
    const def = defaultPartsOf(kind);
    const saved: Partial<PromptParts> = {};
    if (parts.usage !== def.usage) saved.usage = parts.usage;
    if (parts.guide !== def.guide) saved.guide = parts.guide;
    if (parts.constraints !== def.constraints) saved.constraints = parts.constraints;
    if (Object.keys(saved).length === 0) delete store[kind];
    else store[kind] = saved;
    try { localStorage.setItem(STORE_KEY, JSON.stringify(store)); } catch { /* 记不住就只管这一场 */ }
    void writeBridge(BRIDGE_FILE, store);
}

/**
 * 恢复默认：清掉一种图（或不传则全部图）的提示词覆盖
 * @param kind 图种；不传清全部 @returns 无
 */
export function resetPrompts(kind?: DiagramKind): void {
    const store = storedPrompts();
    if (kind) delete store[kind];
    else for (const key of Object.keys(store) as DiagramKind[]) delete store[key];
    try { localStorage.setItem(STORE_KEY, JSON.stringify(store)); } catch { /* 同上 */ }
    void writeBridge(BRIDGE_FILE, store);
}

/**
 * worker 报到前读一遍桥文件：设置页改过的提示词，下一次拉起 MCP 即生效
 * @returns 无（没桥文件按默认；桥脏了也只当默认）
 */
export async function refreshPromptsFromBridge(): Promise<void> {
    bridge = parseStore(await readBridge(BRIDGE_FILE));
}
