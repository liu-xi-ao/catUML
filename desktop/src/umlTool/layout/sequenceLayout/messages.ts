import { round } from '../shared.ts';
import type { RoutedMessage, Head } from './main.ts';

const LABEL_GAP = 6, SPAN_OFFSET = 2, GLYPH = 17;
type View = { x: number; y: number; w: number; h: number };
export type LabeledMessage = RoutedMessage & { rows: string[] | null };

/** 画布和片段框共用同一份估宽：全角按一字，半角按半字。 */
export function rowsWidth(rows: readonly string[]): number {
    return rows.reduce((max, row) => Math.max(max, [...row].reduce((sum, ch) =>
        sum + (ch.charCodeAt(0) > 0x2e80 ? GLYPH : GLYPH / 2), 0)), 0);
}

/** 按原文字码点切行，避免截断代理对或转义后的 XML 实体。 */
function splitSelfLabel(text: string, span: number): string[] {
    if (span <= 1 || text.length <= span) return [text];
    const chars = [...text], rows: string[] = [];
    for (let i = 0; i < chars.length; i += span) rows.push(chars.slice(i, i + span).join(''));
    return rows;
}

/**
 * 将自调用标签放到折线竖段右侧，按相邻生命线间最长消息的字数减二换行。
 * @param messages 已布线的消息 @param heads 从左到右的头牌 @param view 初始取景框
 * @returns 含标签坐标和分行的消息，以及容纳标签右沿的取景框
 */
export function placeMessageLabels(messages: readonly RoutedMessage[], heads: readonly Head[], view: View) {
    const index = new Map(heads.map(({ id }, i) => [id, i]));
    const longest = heads.map(() => 0);
    for (const { step } of messages) {
        const from = index.get(step.from), to = index.get(step.to);
        if (from === undefined || to === undefined || Math.abs(from - to) !== 1) continue;
        const strip = Math.min(from, to);
        longest[strip] = Math.max(longest[strip], [...step.text].length);
    }

    let right = view.x + view.w;
    const labeled = messages.map((message): LabeledMessage => {
        const { fold, step, y } = message;
        if (!fold) return { ...message, rows: null };

        // 末位参与者没有右邻，取左边一格；独自一人时不换行。
        const strip = Math.min(index.get(step.from) ?? -1, heads.length - 2);
        const rows = splitSelfLabel(step.text, (longest[strip] ?? 0) - SPAN_OFFSET);
        const labelX = round(fold.x + LABEL_GAP), labelY = round((y + fold.y) / 2);
        right = Math.max(right, labelX + rowsWidth(rows));
        return { ...message, labelX, labelY, rows };
    });
    return { messages: labeled, view: { ...view, w: round(right - view.x) } };
}
