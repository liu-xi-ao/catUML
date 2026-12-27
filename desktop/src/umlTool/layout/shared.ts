/*
 * 布局层共用机器：认标签与取改属性的小刀、量字。
 * 三支图都要过的都在这里；只有一支用的留在那一支里。
 */

/** 从 <g …> 开标签处数 <g>/</g> 配平，返回整组的结束下标（带闭标签）；配不平返回 -1 */
export function groupEnd(svg: string, open: number): number {
    const tag = /<g[\s>]|<\/g>/g;
    tag.lastIndex = open;
    let depth = 0;
    for (let m = tag.exec(svg); m; m = tag.exec(svg)) {
        depth += m[0] === '</g>' ? -1 : 1;
        if (depth === 0) return tag.lastIndex;
    }
    return -1;
}

/**
 * 根 `<svg>` 的 id：往图里注入规则或 defs 时拿它做命名空间——这张 SVG 也可能被内联进页面
 * @param svg 整张 SVG
 * @returns 那个 id；认不出时是空串（两道注入的工序都据此原样返回，宁可不换也别乱挂）
 */
export function svgId(svg: string): string {
    return /\bid="([^"]+)"/.exec(svg.slice(0, svg.indexOf('>') + 1))?.[1] ?? '';
}

/**
 * 往根 `<svg>` 的开标签后面塞一段：样式规则与渐变 defs 都这么挂
 * @param svg 整张 SVG @param markup 要塞进去的那一段
 * @returns 塞好的 SVG
 */
export function afterSvgOpen(svg: string, markup: string): string {
    const head = svg.indexOf('>', svg.indexOf('<svg')) + 1;
    return svg.slice(0, head) + markup + svg.slice(head);
}

/**
 * 标签属性里取一个数
 * @param attrs 标签里 `<>` 之间那一串 @param name 属性名
 * @returns 那个数；没有这个属性、或它不是个数时返回 null（不拿 0 冒充）
 */
export function attrNumber(attrs: string, name: string): number | null {
    const value = new RegExp(`\\b${name}="([^"]+)"`).exec(attrs)?.[1];
    if (!value) return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
}

/**
 * 标签属性里取一段原文
 * @param attrs 标签里 `<>` 之间那一串 @param name 属性名
 * @returns 那个值；没有这个属性时是空串（调用方只拿它去比对，不必分辨「没有」与「空」）
 */
export function attrText(attrs: string, name: string): string {
    return new RegExp(`\\b${name}="([^"]*)"`).exec(attrs)?.[1] ?? '';
}

/**
 * 给一条已渲染的元素标签补行内样式（标签尾部可能是 `>` 也可能是 `/>`）
 * @param tag 元素标签原文 @param style 要写进 style="…" 的声明串
 * @returns 补好样式的标签；本来带 style 的就并进去（行内 !important 压得过里面原有的声明）
 */
export function withInlineStyle(tag: string, style: string): string {
    const at = tag.lastIndexOf('>');
    const head = tag.slice(0, at).replace(/\/\s*$/, '');
    return / style="[^"]*"/.test(head)
        ? `${head.replace(/ style="([^"]*)"/, (_m, old: string) => ` style="${old};${style}"`)}>`
        : `${head} style="${style}">`;
}

/**
 * 把一个属性换成新值（几何那几笔都这么改）
 * @param tag 元素标签原文 @param name 属性名 @param value 新值
 * @returns 换好的标签；没有这个属性时原样返回（`\b` 顺手挡掉 `y` 撞上 `ry` 这类同尾的名字）
 */
export function withAttr(tag: string, name: string, value: string | number): string {
    const at = new RegExp(`(\\b${name}=")[^"]*(")`);
    return at.test(tag) ? tag.replace(at, `$1${value}$2`) : tag;
}

/**
 * 把一个属性定成新值：本来就有就换掉，本来没有就补在标签末尾
 * @param tag 元素标签原文 @param name 属性名 @param value 新值
 * @returns 定好这个属性的标签（与 withAttr 的分别就在「没有时补上」）
 */
export function setAttr(tag: string, name: string, value: string | number): string {
    return new RegExp(`\\b${name}="`).test(tag) ? withAttr(tag, name, value) : tag.replace(/(\s*\/?>)$/, ` ${name}="${value}"$1`);
}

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
export function textWidth(text: string, font: string): number {
    if (measure === undefined) measure = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
    const size = Number.parseFloat(font) || 16;
    if (!measure) return text.length * size;
    measure.font = font;
    return measure.measureText(text).width;
}

