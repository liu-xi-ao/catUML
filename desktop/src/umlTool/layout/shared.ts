/** @param n 保留两位小数：路径数据不需要十几位 */
export function round(n: number): number {
    return Math.round(n * 100) / 100;
}

/**
 * 折线的弧长中点：按每一段的长短走到总长一半处——<<virtual>> 要立在继承线正中，不能取顶点平均
 * @param points 走线点表（至少两点）
 * @returns 中点坐标；没有线段时给首点
 */
export function midpointOf(points: { x: number; y: number }[]): { x: number; y: number } {
    const runs = points.slice(1).map((point, i) => Math.hypot(point.x - points[i]!.x, point.y - points[i]!.y));
    const half = runs.reduce((sum, run) => sum + run, 0) / 2;
    let walked = 0;
    for (const [i, run] of runs.entries()) {
        if (walked + run >= half && run > 0) {
            const t = (half - walked) / run, a = points[i]!, b = points[i + 1]!;
            return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
        }
        walked += run;
    }
    return points[0] ?? { x: 0, y: 0 };
}

/** 量字的画布：只建一次，之后换字体串重复用（Node 里没有 document，量不了） */
let measure: CanvasRenderingContext2D | null | undefined;

/**
 * 一行字真画出来有多宽：类框与用例标签框的宽都要容下最长的那行
 * @param text 那一行字 @param font CSS 字体串（字号也写在里面）
 * @returns 宽度（像素）；量不出来就按一字一档字号粗估
 */
export function textWidth(text: string, font: string, fallback = Number.parseFloat(font) || 16): number {
    if (measure === undefined) measure = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
    if (!measure) return text.length * fallback;
    measure.font = font;
    return measure.measureText(text).width;
}
