/*
 * 四个 .oom 转换器共用的一层：XML 转义、GUID / 时间戳 / 发号、快捷方式与 TargetModel 的片段，
 * 以及按 .xiao 里成品 SVG 摆位时的比例与贴边换算。
 * 各图种的模型对象、符号与版面仍在各自的文件里。
 */

import { APP_NAME } from '../../../brand.ts';

/** 连线符号的矩形在两端点外扩出来的边距（PowerDesigner 用它算选中范围与导出边界） */
export const LINK_PAD = 400;
/** 按 SVG 摆位时的净空倍数：按「刚好不叠」量出的比例再放大一点，符号边框才不贴着 */
const SVG_GAP = 1.08;

/** @param s 原文字 @returns 可安全写进 XML 标签体的文字 */
export function esc(s: string): string {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** @returns 一段新的 GUID（大写，与 PowerDesigner 自己的写法一致） */
export function guid(): string {
    return crypto.randomUUID().toUpperCase();
}

/** @returns 当前的 Unix 秒（PowerDesigner 的时间戳） */
export function now(): number {
    return Math.floor(Date.now() / 1000);
}

/** @returns 让 ID 从 o1 一路发下去（PowerDesigner 自己的写法，引用与定义共用这套号） */
export function idFactory(): () => string {
    let n = 0;
    return () => `o${++n}`;
}

/**
 * 拼一个模型对象集合：名单为空就整段不写
 * @param out 正在拼的行 @param container 集合名 @param items 这一族对象 @param emit 单个对象的拼法
 * @returns 无
 */
export function section<T>(out: string[], container: string, items: T[], emit: (item: T) => string): void {
    if (items.length === 0) return;
    out.push(`<c:${container}>`);
    for (const item of items) out.push(emit(item));
    out.push(`</c:${container}>`);
}

/** @returns 一条快捷方式（ObjectLanguage / 扩展定义共用） */
export function shortcutXml(id: string, name: string, code: string, targetId: string, targetClassId: string, created: number): string {
    return `<o:Shortcut Id="${id}"><a:ObjectID>${guid()}</a:ObjectID><a:Name>${esc(name)}</a:Name>` +
        `<a:Code>${esc(code)}</a:Code><a:CreationDate>${created}</a:CreationDate><a:Creator>${APP_NAME}</a:Creator>` +
        `<a:ModificationDate>${created}</a:ModificationDate><a:Modifier>${APP_NAME}</a:Modifier><a:TargetStereotype/>` +
        `<a:TargetID>${targetId}</a:TargetID><a:TargetClassID>${targetClassId}</a:TargetClassID></o:Shortcut>`;
}

/** @returns 一条 TargetModel（快捷方式指向的外部模型） */
export function targetXml(id: string, name: string, code: string, url: string, targetId: string, targetClassId: string,
    modified: string, shortcutId: string, created: number): string {
    return `<o:TargetModel Id="${id}"><a:ObjectID>${guid()}</a:ObjectID><a:Name>${esc(name)}</a:Name>` +
        `<a:Code>${esc(code)}</a:Code><a:CreationDate>${created}</a:CreationDate><a:Creator>${APP_NAME}</a:Creator>` +
        `<a:ModificationDate>${created}</a:ModificationDate><a:Modifier>${APP_NAME}</a:Modifier>` +
        `<a:TargetModelURL>${url}</a:TargetModelURL><a:TargetModelID>${targetId}</a:TargetModelID>` +
        `<a:TargetModelClassID>${targetClassId}</a:TargetModelClassID>` +
        `<a:TargetModelLastModificationDate>${modified}</a:TargetModelLastModificationDate>` +
        `<c:SessionShortcuts><o:Shortcut Ref="${shortcutId}"/></c:SessionShortcuts></o:TargetModel>`;
}

/* ---------------- 按成品 SVG 摆位 ---------------- */

/** 一个节点在 SVG 里的中心与它在 OOM 里的宽高（比例按这份量） */
export type SvgBox = { x: number; y: number; width: number; height: number };
/** 贴边换算要的框：OOM 里的中心与宽高 */
export type CenterBox = { centerX: number; centerY: number; width: number; height: number };

/**
 * 映射比例：OOM 符号是固定尺寸，比例太小两两就会叠——逐对算「这一对要分开得放大多少」，
 * 取最大那档再留净空；比例与 SVG 自身的缩放无关，原图整体放大缩小时摆法不变
 * @param boxes 每个节点的 SVG 中心与 OOM 宽高 @param fallback 一对都算不出时用的比例（只有一个节点时）
 * @param gap 两两之间至少留的空档（0 即刚好贴着，默认）
 * @returns 一个 SVG 像素折多少 OOM 单位
 */
export function scaleOf(boxes: readonly SvgBox[], fallback: number, gap = 0): number {
    let need = 0;
    for (let i = 0; i < boxes.length; i++)
        for (let j = i + 1; j < boxes.length; j++) {
            const a = boxes[i]!, b = boxes[j]!;
            const dx = Math.abs(a.x - b.x), dy = Math.abs(a.y - b.y);
            const pair = Math.min(
                dx > 0 ? ((a.width + b.width) / 2 + gap) / dx : Infinity,
                dy > 0 ? ((a.height + b.height) / 2 + gap) / dy : Infinity,
            );
            if (Number.isFinite(pair)) need = Math.max(need, pair);
        }
    return need > 0 ? need * SVG_GAP : fallback;
}

/**
 * 从框心朝某个点走，落在框边上的那一点（斜着也算：取先撞到的那条边）
 * @param box 框心与宽高 @param toward 朝着的那个点
 * @returns 框边上的落点
 */
export function borderPoint(box: CenterBox, toward: [number, number]): [number, number] {
    const dx = toward[0] - box.centerX, dy = toward[1] - box.centerY;
    if (dx === 0 && dy === 0) return [box.centerX, box.centerY];
    const sx = dx === 0 ? Infinity : (box.width / 2) / Math.abs(dx);
    const sy = dy === 0 ? Infinity : (box.height / 2) / Math.abs(dy);
    const ratio = Math.min(sx, sy);
    const scale = ratio === Infinity ? 0 : ratio;
    return [Math.round(box.centerX + dx * scale), Math.round(box.centerY + dy * scale)];
}
