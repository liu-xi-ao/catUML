/*
 * 图的落盘名：有标题就叫标题，没标题就叫「未命名xx图」；同目录里重名就往后加号
 * （标题.xiao → 标题_2.xiao → 标题_3.xiao）。
 * 老的时间戳命名（20261117-193312-439-diagram.xiao）原样留着，不改名、不迁移，
 * 找图时新老两种名字都认——唯一性问盘要，不另记一本账。
 */

import { DIAGRAM_KIND_NAMES, type DiagramKind } from './kinds.ts';
import { fileShell } from '../tauri.ts';

/** 加号最多试到这个数：真有 999 份同名图就退回时间戳，别为起名转圈 */
const MAX_DUP = 999;

/**
 * 侧栏与图顶的回落标题：没给标题就按图种叫「未命名xx图」
 * @param name 指定的文件名或图标题 @param kind 图种代码
 * @returns 能当标题、也能当文件名主干的字
 */
export function diagramFileName(name: string | undefined, kind: DiagramKind): string {
    return name?.replace(/[<>:"/\\|?*]+/g, '').trim() || `未命名${DIAGRAM_KIND_NAMES[kind]}`;
}

/**
 * 这一刻能用的基名：目录里没人占就用标题，占了就加 `_2`、`_3`……
 * @param dir 落点目录（MCP 是工作区 UML/，手动画的是用户选的目录）
 * @param label 已清洗并补好默认值的文件名
 * @returns 可直接拼 `.xiao` 的基名
 */
export async function diagramBaseName(dir: string, label: string): Promise<string> {
    for (let n = 1; n <= MAX_DUP; n++) {
        const base = n === 1 ? label : `${label}_${n}`;
        if (!await fileShell().fs.exists(`${dir.replace(/[\\/]$/, '')}\\${base}.xiao`)) return base;
    }
    return `${label}_${Date.now()}`;
}
