/*
 * ER 图三种形状的尺子：实体矩形、关系菱形、属性椭圆都按真实字宽量，
 * 画图与手改共用同一份口径——从图里再抽取时尺寸才不会突然变样。
 */

import { ER_ATTR } from '../../constants.ts';
import { ER_ELLIPSE_RATIO } from '../../diagramStyles/er.ts';
import { textWidth } from '../shared.ts';

/** ER 图的文字档：字号与字体 */
export type ErText = { size: number; font: string };

/** 缺省字号与字体（与 ER_STYLE 里 er-text 的缺省同一口径） */
export const ER_TEXT: ErText = { size: 15, font: 'SimSun,"宋体",serif' };

/** 标签一行最多量到多宽就折行（与用例/手改同一口径） */
const WRAP_W = 120;

/** 文字行高：15px 字下 21px（与手改区一致） */
const LINE_H = 1.4;

/**
 * 按真实字宽折行：一行最多 120px，中文逐字断
 * @param label 原文 @param text 文字档
 * @returns 行数组；空标签给一行空串
 */
export function wrapErLabel(label: string, text: ErText = ER_TEXT): string[] {
    const body = label.trim();
    if (!body) return [''];
    const font = `${text.size}px ${text.font}`;
    const lines: string[] = [];
    for (let rest = body; rest.length > 0;) {
        let cut = 1;
        while (cut < rest.length && textWidth(rest.slice(0, cut + 1), font) <= WRAP_W) cut++;
        lines.push(rest.slice(0, cut));
        rest = rest.slice(cut);
    }
    return lines.length > 0 ? lines : [''];
}

/** @param label 原文 @param text 文字档 @returns 最长一行的像素宽 */
function widestOf(label: string, text: ErText): number {
    const font = `${text.size}px ${text.font}`;
    return Math.max(...wrapErLabel(label, text).map(line => textWidth(line, font)));
}

/**
 * 实体矩形：宽跟最长一行真量字宽加边距，高按行数
 * @param label 实体标签 @param text 文字档
 * @returns 宽高
 */
export function entitySizeOf(label: string, text: ErText = ER_TEXT): { w: number; h: number } {
    const lines = wrapErLabel(label, text);
    const lineH = Math.round(text.size * LINE_H);
    return { w: Math.max(96, Math.ceil(widestOf(label, text)) + 36), h: Math.max(40, lines.length * lineH + 14) };
}

/**
 * 关系菱形：半宽跟字走（下限保住「菱」的样子），高按行数，扁不到宽的六成
 * @param label 关系标签 @param text 文字档
 * @returns 半宽半高
 */
export function relationRadiiOf(label: string, text: ErText = ER_TEXT): { rx: number; ry: number } {
    const lines = wrapErLabel(label, text);
    const lineH = Math.round(text.size * LINE_H);
    const rx = Math.max(56, Math.ceil(widestOf(label, text) / 2) + 22);
    return { rx, ry: Math.round(Math.max(rx * 0.62, Math.ceil((lines.length * lineH) / 2) + 14)) };
}

/**
 * 属性椭圆：贴着字量半径（不按整个字的包围盒留大圈），高仍走 ER 那档 0.72 比例
 * @param label 属性标签 @param text 文字档
 * @returns 半宽半高
 */
export function attributeRadiiOf(label: string, text: ErText = ER_TEXT): { rx: number; ry: number } {
    const lines = wrapErLabel(label, text);
    const lineH = Math.round(text.size * LINE_H);
    const rx = Math.max(ER_ATTR.floor, Math.ceil(widestOf(label, text) / 2) + ER_ATTR.pad);
    return { rx, ry: Math.max(rx * ER_ELLIPSE_RATIO, Math.ceil((lines.length * lineH) / 2) + 6) };
}
