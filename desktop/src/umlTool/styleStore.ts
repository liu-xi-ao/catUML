/*
 * 样式与走线选择的存取：localStorage 是桌面端的事实源，另镜像一份到
 * `%LOCALAPPDATA%\<APP_ID>\style.json`——MCP 那个无头渲染进程读的是这份文件
 * （两个进程各管各的存储，文件是唯一的桥）。
 */

import type { StyleValues } from './diagramStyles/styleDefs.ts';
import type { XiaoEnvelope } from './xiaoFile.ts';
import { LAYERED_LAYOUT, SEQUENCE_OBJECTS } from './constants.ts';
import { writeBridge } from '../tauri.ts';

/** 走线选择记在哪（类图那两支笔） */
export const ROUTING_KEY = 'xiao:class-routing';

/** 顺序图「对象」呈现档记在哪（对象框｜BCE 图标） */
export const SEQ_OBJ_KEY = 'xiao:seq-obj-mode';

/** 用例图布局档记在哪（力导向｜边框型） */
export const UC_LAYOUT_KEY = 'xiao:usecase-layout';

/** 六种图的样式各记一条 */
const KEY_OF = (kind: string): string => `xiao:style:${kind}`;

/**
 * 读一种图已改的样式
 * @param kind 图种
 * @returns 改值表（只含改过的属性；读不到/坏了就是空表——等于全默认）
 */
export function loadStyle(kind: string): StyleValues {
    try {
        const raw = localStorage.getItem(KEY_OF(kind));
        return raw ? JSON.parse(raw) as StyleValues : {};
    } catch {
        return {};
    }
}

/**
 * 一份 .xiao 该用的那套样式：信封里冻着的那份是准绳；
 * 老文件没记过才退回当前全局（下次写盘就冻上，此后不再跟全局变）
 * @param envelope 那份图的信封 @param kind 图种
 * @returns 改值表
 */
export function frozenStyle(envelope: Pick<XiaoEnvelope, 'style'>, kind: string): StyleValues {
    return envelope.style ?? loadStyle(kind);
}

/**
 * 记一种图的样式并镜像到文件（MCP 渲染跟着用）
 * @param kind 图种 @param values 改值表
 */
export function saveStyle(kind: string, values: StyleValues): void {
    try { localStorage.setItem(KEY_OF(kind), JSON.stringify(values)); } catch { /* 记不住就只管这一场 */ }
    void mirrorToFile();
}

/**
 * 清一种图的样式（回到默认）并镜像
 * @param kind 图种
 */
export function resetStyle(kind: string): void {
    try { localStorage.removeItem(KEY_OF(kind)); } catch { /* 同上 */ }
    void mirrorToFile();
}

/** 有自定义样式与呈现档的图种 */
const KINDS = ['class', 'usecase', 'activity', 'flow', 'sequence', 'er'];

/** 六种图全量 + 三档布局/呈现选择：MCP 进程要的那份形状（样式键即图种，档位单独一个键） */
function allStyles(): Record<string, StyleValues | string> {
    const out: Record<string, StyleValues | string> = {};
    for (const kind of KINDS) out[kind] = loadStyle(kind);
    out.seqObjMode = readSeqObjMode();
    out.routing = readRouting();
    out.ucLayout = readUcLayout();
    return out;
}

/**
 * 把当前全部样式写进桥文件。与盘上内容一模一样就不写；写不动就算了：
 * MCP 那头读不到时按默认画
 * @returns 无（文件落定为准）
 */
function mirrorToFile(): Promise<void> {
    return writeBridge('style.json', allStyles(), { skipUnchanged: true });
}

/** 上次选的走线来路；没选过用常量默认档（'elk'） */
export function readRouting(): 'elk' | 'own' {
    try {
        const saved = localStorage.getItem(ROUTING_KEY);
        return saved === 'own' ? 'own' : saved === 'elk' ? 'elk' : 'elk';
    } catch {
        return 'elk';
    }
}

/** 上次选的顺序图对象呈现档；没选过用对象框档 */
export function readSeqObjMode(): 'box' | 'bce' {
    try {
        return localStorage.getItem(SEQ_OBJ_KEY) === 'bce' ? 'bce' : 'box';
    } catch {
        return 'box';
    }
}

/** 上次选的用例图布局档；没选过用力导向 */
export function readUcLayout(): 'stress' | 'bands' {
    try {
        return localStorage.getItem(UC_LAYOUT_KEY) === 'bands' ? 'bands' : 'stress';
    } catch {
        return 'stress';
    }
}

/**
 * 记住顺序图对象呈现档并镜像到桥文件（MCP 渲染跟着用）
 * @param mode 新档位
 */
export function writeSeqObjMode(mode: 'box' | 'bce'): void {
    try { localStorage.setItem(SEQ_OBJ_KEY, mode); } catch { /* 记不住就只管这一场 */ }
    void mirrorToFile();
}

/**
 * 记住用例图布局档并镜像到桥文件（MCP 渲染跟着用）
 * @param mode 新档位
 */
export function writeUcLayout(mode: 'stress' | 'bands'): void {
    try { localStorage.setItem(UC_LAYOUT_KEY, mode); } catch { /* 同上 */ }
    void mirrorToFile();
}

/** 启动时把上次的选择装回全局常量（main.tsx 调一次，之后的渲染跟着它走） */
export function restoreRouting(): void {
    LAYERED_LAYOUT.routing = readRouting();
}

/**
 * 同上，顺序图对象呈现档那一份；顺带把桥文件改写回 localStorage 的样子——桥文件被
 * 外面弄脏（旧探针、手改）时，MCP 那头跟着错到用户下次动样式为止，这一笔让它自愈
 * @returns 无（镜像在后台落盘）
 */
export function restoreSeqObjMode(): void {
    SEQUENCE_OBJECTS.bce = readSeqObjMode() === 'bce';
    void mirrorToFile();
}
