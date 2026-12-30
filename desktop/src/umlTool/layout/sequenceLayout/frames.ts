import { round } from '../shared.ts';
import type { PlacedFragment } from './main.ts';
import { rowsWidth, type LabeledMessage } from './messages.ts';

/** 自动片段与手画框共用消息留白；手画框另给角标留出高度。 */
export const FRAME_PAD = 14, FREE_LABEL_HEIGHT = 28, FRAME_PAD_TOP = FREE_LABEL_HEIGHT + 10;
export const FRAME_SPREAD = 8, SELF_ROW_HALF = 9;

type View = { x: number; y: number; w: number; h: number };

function spread(frame: PlacedFragment) {
    return { ...frame, left: frame.left - FRAME_SPREAD, right: frame.right + FRAME_SPREAD };
}

/** 自调用除折线两端外，还要计入竖段右侧居中的多行标签。 */
function messageBounds({ x1, x2, y, fold, rows, labelX, labelY }: LabeledMessage) {
    if (!fold || !rows) return { y, left: Math.min(x1, x2), right: Math.max(x1, x2), top: y, bottom: y };
    const half = Math.max(1, rows.length) * SELF_ROW_HALF;
    return { y, left: Math.min(x1, labelX), right: Math.max(x1, labelX + rowsWidth(rows)),
        top: Math.min(y, labelY - half), bottom: Math.max(fold.y, labelY + half) };
}

/**
 * 先横向放宽片段，再按消息起点所属的原始纵向区间扩框。背景色块只放宽。
 * @param frames 从内到外排列的交互片段
 * @param rects 背景色块
 * @param messages 已完成自调用换行的消息
 * @param view 原取景框
 * @returns 最终片段、背景色块和覆盖片段的取景框
 */
export function fitFrames(frames: readonly PlacedFragment[], rects: readonly PlacedFragment[],
    messages: readonly LabeledMessage[], view: View) {
    const bounds = frames.length ? messages.map(messageBounds) : [];
    let x = view.x, y = view.y, right = x + view.w, bottom = y + view.h;
    const fragments = frames.map(frame => {
        const box = spread(frame);
        const sectionLeft = box.left;
        for (const line of bounds) {
            if (line.y < frame.top - 1 || line.y > frame.bottom + 1) continue;
            box.left = Math.min(box.left, round(line.left - FRAME_PAD));
            box.right = Math.max(box.right, round(line.right + FRAME_PAD));
            box.top = Math.min(box.top, round(line.top - FRAME_PAD));
            box.bottom = Math.max(box.bottom, round(line.bottom + FRAME_PAD));
        }
        x = Math.min(x, box.left);
        y = Math.min(y, box.top);
        right = Math.max(right, box.right);
        bottom = Math.max(bottom, box.bottom);
        /* 与手改扩框一致：只移动角标和主标题，分段标题保留原起笔位置。 */
        return { ...box, sectionLeft };
    });
    return { fragments, rects: rects.map(spread), view: { x: round(x), y: round(y), w: round(right - x), h: round(bottom - y) } };
}
