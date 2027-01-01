import type { ValidationIssue } from './validation.ts';

/** 去掉控制字符和空白字符的内容 */
export const foldedText = (s: unknown): string => String(s ?? '').replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim();

export const FORBIDDEN_TEXT_CHARS = ',.，。、';
const forbidden = new RegExp(`[${FORBIDDEN_TEXT_CHARS}]`, 'g');

/** @param text 已折叠空白的文字 @param what 字段说明 @returns 禁用字符提示，合规则返回 null */
export function captionProblem(text: string, what: string): string | null {
    const index = text.search(forbidden);
    return index < 0 ? null : `${what} contains a forbidden character "${text[index]}".`;
}

/** @param text 已折叠空白的必填文字 @param what 字段说明 @returns 非空与禁用字符检查结果 */
export function textProblem(text: string, what: string): string | null {
    return text ? captionProblem(text, what) : `${what} is empty.`;
}

/**
 * 报告文字问题，只在渲染副本中移除禁用字符。
 * @param raw 原文 @param what 字段说明 @param error 问题列表 @param id 图上定位
 * @returns 清洗后的文字
 */
export function cleanText(raw: unknown, what: string, error: ValidationIssue[], id: string | null): string {
    const text = foldedText(raw);
    const info = textProblem(text, what);
    if (!info) return text;
    error.push({ info, id });
    return text.replace(forbidden, '').trim();
}

/** 返回`${from} ${to}`定位键 */
export const edgeKey = (from: string, to: string) => `${from} ${to}`
