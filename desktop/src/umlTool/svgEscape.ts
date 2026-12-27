/**
 * 转义 XML 的三个特殊字符
 * @param s 原文字
 * @returns 可直接写进标签体的文字
 */
export function esc(s: string): string {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
