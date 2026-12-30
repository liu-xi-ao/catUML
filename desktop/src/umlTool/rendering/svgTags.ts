/* SVG 的标签和属性操作，供渲染与手改入口复用。 */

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

