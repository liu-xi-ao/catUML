/* 兼容旧图与手改区追加的样式类。线/字的组合表达式从各自的记号生成，避免两份规则漂移。 */
export const actor = {
    open: '<g class="actor-man actor-',
    line: /<line\b[^>]*?(?:\/>|><\/line>)/g,
    head: /<circle\b([^>]*?)(?:\/>|><\/circle>)/,
    place: /<path\b[^>]*\bclass="xiao-actor-stick"[^>]*\btransform="translate\(([-\d.]+) ([-\d.]+)\) scale\(([\d.]+)\)"/,
    top: -35, span: 63,
};

const box = /<rect\b[^>]*\bclass="actor actor-[^"]*"[^>]*>/g;
export const participant = {
    group: /<g\b[^>]*\bdata-et="participant"[^>]*>/g,
    text: /<text\b[^>]*\bclass="actor actor-box"[^>]*>[\s\S]*?<\/text>/g,
    dy: /(<tspan\b[^>]*?)\bdy="[^"]*"/g,
    box, block: new RegExp(`${box.source}(?:</rect>)?`, 'g'), inset: 4,
};

/** BCE 图标以火柴人中线为基准，无人形时回退到中心高度。 */
export const bce = {
    label: /<text\b[^>]*\bclass="actor actor-box"[^>]*>\s*(?:<tspan\b[^>]*>)?&lt;&lt;(Boundary|Control|Entity)&gt;&gt;/,
    group: /<g\b[^>]*\bdata-robustness="[^"]*"[^>]*>/g,
    shape: 'xiao-robustness', radius: 24, centerDrop: 42, textGap: 14, lineStep: 16,
    barGap: 5, barSpan: 0.8, arrowAngle: 45, arrowScale: 0.8,
};

export const lifeline = {
    line: /<line\b[^>]*\bclass="actor-line[^"]*"[^>]*>/g,
    end: 2000, bottomGap: 10,
};

const line = /<(?:line|path)\b[^>]*\bclass="messageLine[01](?: [^"]*)?"[^>]*>/g;
const text = /<text\b[^>]*\bclass="messageText(?: [^"]*)?"[^>]*>[\s\S]*?<\/text>/g;
export const message = {
    line, text, withLabel: new RegExp(`${text.source}|${line.source}`, 'g'),
    fold: /^M ([-\d.]+) ([-\d.]+) H ([-\d.]+) V ([-\d.]+) H /,
    arrows: /(<marker\b[^>]*\bid="[^"]*-(arrowhead|filled-head)"[^>]*>)(\s*<path\b[^>]*\bd=")[^"]*("[^>]*>)/g,
    labelGap: 6, spanOffset: 2, glyph: 17,
};

const rect = /<rect\b[^>]*\bclass="rect(?: [^"]*)?"[^>]*>/g;
const edge = /<line\b[^>]*\bclass="loopLine[^"]*"[^>]*>/g;
export const fragment = {
    group: /<g\b[^>]*\bdata-et="control-structure"[^>]*>/g,
    rect, edge, frame: new RegExp(`${edge.source}|${rect.source}`, 'g'),
    label: /<polygon\b[^>]*\bclass="labelBox[^"]*"[^>]*>/g,
    labelText: /<text\b[^>]*\bclass="labelText(?: [^"]*)?"[^>]*>[\s\S]*?<\/text>/g,
    title: /<text\b[^>]*\bclass="(?:loopText|sectionTitle)(?: [^"]*)?"[^>]*>[\s\S]*?<\/text>/g,
    titleX: /(<tspan\b[^>]*?)\bx="[^"]*"/g,
    spread: 8, titleGap: 8, labelWidth: 50, labelCut: 7,
};
