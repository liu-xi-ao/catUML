/*
 * 校验规则开关：设置页勾选哪些规则生效。只收「可以关」的规则——结构、类型、枚举、
 * 引用这些不校验就解析不出入参的检查不在这里，永远生效；活动图的骨架（起点无入边、
 * 全图从起点可达、声明泳道后活动/判断/分叉必须归属泳道）也固定生效，不摆上设置页。
 *
 * localStorage 是桌面端的事实源，另镜像到 `%LOCALAPPDATA%\<APP_ID>\validation.json`：
 * MCP worker 是另一个进程，每次工具调用前读这份桥文件（与 style.json 同一套路，
 * 不赌两个 WebView2 窗口共享 localStorage）。
 */

import { readBridge, writeBridge } from '../../tauri.ts';
import type { DiagramKind } from '../kinds.ts';

/** 可按图种查询规则；仅含可选规则的图种展示在设置页 */
export type RuleKind = DiagramKind;

/** 一条可关的规则：id 在图种内唯一，label 是设置页那一行 */
export type RuleDef = { id: string; label: string };

/** 一个图种的一组规则：数组次序即设置页的次序 */
export type RuleGroup = { kind: RuleKind; name: string; rules: RuleDef[] };

/** 规则表：清单由项目维护者定，UI 只照它长出来 */
export const RULE_GROUPS: RuleGroup[] = [
    {
        kind: 'class', name: '类图', rules: [
            { id: 'relation-pair', label: '一对类只留一种关系' },
            { id: 'isolated-class', label: '类与接口不许孤立于图中（提醒）' },
            { id: 'relation-semantics', label: '继承只存在于类与类、接口与接口之间' },
            { id: 'class-interface-implement', label: '类和接口之间只能是实现关系' },
            { id: 'inherit-cycle', label: '继承不许成无向环' },
            { id: 'multi-inherit', label: '多重继承的父类之间不许有同名属性或方法' },
        ],
    },
    {
        kind: 'usecase', name: '用例图', rules: [
            { id: 'relation-ends', label: '关系两端种类必须匹配' },
            { id: 'actor-single-end', label: '参与者只连 include/extend 两端用例中的一个' },
            { id: 'generalize-cycle', label: '泛化不许成环' },
            { id: 'generalize-single', label: '不许多重泛化（一个元素只能有一个父）' },
            { id: 'inherited-assoc', label: '抽象演员的关联不许被子演员重复声明' },
            { id: 'generalized-assoc', label: '参与者不直接关联被泛化的抽象用例（提醒）' },
            { id: 'include-single', label: 'include 只被一个用例使用（提醒）' },
            { id: 'isolated-element', label: '参与者与用例不许孤立于图中（提醒）' },
        ],
    },
    {
        kind: 'activity', name: '活动图', rules: [
            { id: 'action-only-text', label: '非活动节点不许带文字' },
            { id: 'decision-label', label: '判断的每条出边必须带标签' },
            { id: 'decision-degree', label: '决策/合并节点：恰一条入边、至少两条出边' },
            { id: 'decision-label-unique', label: '同一判断的出边标签不许重名' },
            { id: 'fork-degree', label: '分叉/汇合条：一进多出或多进一出' },
            { id: 'initial-degree', label: '起点：恰一条出边' },
            { id: 'final-degree', label: '终点：至少一条入边、无出边' },
            { id: 'action-degree', label: '动作：一进或多进、恰一条出边' },
            { id: 'evidence-line-range', label: '证据行号不越过文件末尾（提醒）' },
        ],
    },
    {
        kind: 'flow', name: '流程图', rules: [
            { id: 'max-nodes', label: '节点数上限（200）' },
            { id: 'max-edges', label: '边数上限（400）' },
            { id: 'self-loop', label: '不许自环' },
            { id: 'duplicate-edge', label: '不许重复边' },
            { id: 'decision-degree', label: '判断框：至少两条出边' },
        ],
    },
];

/** 关掉的规则：只记 false，没记过就是开 */
type RuleStore = Partial<Record<RuleKind, Record<string, boolean>>>;

/** 桌面端存哪 */
const STORE_KEY = 'xiao:validation-rules';

/** 桥文件：MCP worker 读这一份（与 style.json 同一目录） */
const BRIDGE_FILE = 'validation.json';

/** 规则集：校验器查「这条开着吗」 */
export type RuleSet = (id: string) => boolean;

/** worker 读桥文件后的缓存；桌面端为 null，直接读 localStorage */
let bridge: RuleStore | null = null;

/**
 * 把一段 JSON 读成规则表：坏 JSON 或形状不对都当空表（全部按开）
 * @param text JSON 文本；null 交给调用方
 * @returns 规则表
 */
function parseStore(text: string | null): RuleStore {
    if (!text) return {};
    try {
        const value = JSON.parse(text) as unknown;
        return typeof value === 'object' && value !== null ? value as RuleStore : {};
    } catch {
        return {};
    }
}

/** @returns 当前生效的那份规则表：worker 用桥缓存，桌面端读 localStorage */
function storedRules(): RuleStore {
    if (bridge) return bridge;
    if (typeof localStorage === 'undefined') return {};
    try {
        return parseStore(localStorage.getItem(STORE_KEY));
    } catch {
        return {};
    }
}

/**
 * 一种图的规则集：没记过的规则一律算开
 * @param kind 图种 @returns 查询函数
 */
export function ruleSet(kind: RuleKind): RuleSet {
    const saved = storedRules()[kind] ?? {};
    return (id: string): boolean => saved[id] !== false;
}

/**
 * 存一份规则表并镜像到桥文件
 * @param store 规则表 @returns 无
 */
function saveStore(store: RuleStore): void {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(store)); } catch { /* 记不住就只管这一场 */ }
    void writeBridge(BRIDGE_FILE, store);
}

/**
 * 一种图（或不限图种）关掉了多少条
 * @param kind 图种；不传数全部 @returns 关掉的条数
 */
export function ruleOffCount(kind?: RuleKind): number {
    const store = storedRules();
    const groups = kind ? RULE_GROUPS.filter(group => group.kind === kind) : RULE_GROUPS;
    return groups.reduce((total, group) =>
        total + group.rules.filter(rule => store[group.kind]?.[rule.id] === false).length, 0);
}

/**
 * 勾选/取消一条规则：写 localStorage 并镜像到桥文件
 * @param kind 图种 @param id 规则 id @param on 开为 true（开就是删掉这条记录）
 * @returns 无
 */
export function setRuleOn(kind: RuleKind, id: string, on: boolean): void {
    const store = storedRules();
    const group = { ...(store[kind] ?? {}) };
    if (on) delete group[id];
    else group[id] = false;
    if (Object.keys(group).length === 0) delete store[kind];
    else store[kind] = group;
    saveStore(store);
}

/**
 * 恢复默认：清掉部分或全部图的规则开关
 * @param kind 图种；不传清全部 @returns 无
 */
export function resetRules(kind?: RuleKind): void {
    const store = storedRules();
    if (kind) delete store[kind];
    else for (const key of Object.keys(store) as (keyof RuleStore)[]) delete store[key];
    saveStore(store);
}

/**
 * worker 每次工具调用前读一遍桥文件：桌面端改完规则，下一次调用立刻生效
 * @returns 无（没桥文件按全开；桥脏了也只当全开）
 */
export async function refreshRulesFromBridge(): Promise<void> {
    bridge = parseStore(await readBridge(BRIDGE_FILE));
}
