/** 去掉控制字符和空白字符的内容 */
export const foldedText = (s: unknown): string => String(s ?? '').replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim();

/** @param text 文字内容 @returns 宽度：汉字 3、其余 1 */
export function textWidth(text: string): number {
    let width = 0;
    for (const ch of text) width += /[㐀-䶿一-鿿]/.test(ch) ? 3 : 1;
    return width;
}

/** 返回`${from} ${to}`定位键 */
export const edgeKey = (from: string, to: string) => `${from} ${to}`
