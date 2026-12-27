/*
 * 流程图的样式配置：默认配置 + 用户当前自定义。
 * 起始点、终点、三种框（处理、判断、输入输出）、连线与箭头、框内文字与分支文字的默认值都在这一份里；
 * 起始点与终点和活动图同一身配色；渐变 id 与色号自成一族，不跟其它图种借用。
 */

import { defineDiagramStyle, gradFill, lineProps, textProps, type PropDef, type RoleDef } from './shared.ts';

/* ---------------- 默认配置：渲染器原生那身 ---------------- */

/** 四种框的边框：颜色各一支，粗细统一 */
export const FLOWCHART_BORDER = { process: '#6C8EBF', terminator: '#82B366', io: '#9673A6', decision: '#D79B00', width: 0.45 };

/** 判断框那枚径向渐变（连 id）：流程图自己一份 */
export const FLOWCHART_DECISION_GRADIENT_ID = 'xiao-flow-dec';

/** 起始圆那枚线性渐变（连 id）：配色与活动图起始点同一身 */
export const FLOWCHART_START_GRADIENT_ID = 'xiao-flow-init';

/** 全图渐变 defs：开始点与三种矩形框用线性、判断用径向，方向一律右下 → 左上 */
export const FLOWCHART_DEFS = '<defs>'
    + `<linearGradient id="${FLOWCHART_START_GRADIENT_ID}" x1="1" y1="1" x2="0" y2="0">`
    + '<stop offset="0" stop-color="#1F8AC0"/><stop offset="1" stop-color="#94B1C0"/></linearGradient>'
    + '<linearGradient id="xiao-flow-process" x1="1" y1="1" x2="0" y2="0">'
    + '<stop offset="0" stop-color="#DAE8FC"/><stop offset="1" stop-color="#F7FBFF"/></linearGradient>'
    + '<linearGradient id="xiao-flow-term" x1="1" y1="1" x2="0" y2="0">'
    + '<stop offset="0" stop-color="#D5E8D4"/><stop offset="1" stop-color="#F3FBF2"/></linearGradient>'
    + '<linearGradient id="xiao-flow-io" x1="1" y1="1" x2="0" y2="0">'
    + '<stop offset="0" stop-color="#E1D5E7"/><stop offset="1" stop-color="#FAF6FC"/></linearGradient>'
    + `<radialGradient id="${FLOWCHART_DECISION_GRADIENT_ID}" cx="50%" cy="50%" r="50%">`
    + '<stop offset="0" stop-color="#FFFFFB"/><stop offset="1" stop-color="#FFE2B8"/></radialGradient>'
    + '</defs>';

/** 样式表：这张图的字一律宋体 */
export const FLOWCHART_CSS = '<style>text{font-family:SimSun,"宋体",serif}</style>';

/** 四种框各自的填充 */
export const FLOWCHART_PAINT: Record<'process' | 'terminator' | 'io' | 'decision', string> = {
    process: `fill:url(#xiao-flow-process);stroke:${FLOWCHART_BORDER.process};stroke-width:${FLOWCHART_BORDER.width}`,
    terminator: `fill:url(#xiao-flow-term);stroke:${FLOWCHART_BORDER.terminator};stroke-width:${FLOWCHART_BORDER.width}`,
    io: `fill:url(#xiao-flow-io);stroke:${FLOWCHART_BORDER.io};stroke-width:${FLOWCHART_BORDER.width}`,
    decision: `fill:url(#${FLOWCHART_DECISION_GRADIENT_ID});stroke:${FLOWCHART_BORDER.decision};stroke-width:${FLOWCHART_BORDER.width}`,
};

/** 开始点：与活动图起始点同一笔；终点牛眼的外圈留白、内点实心 */
export const FLOWCHART_START_PAINT = `fill:url(#${FLOWCHART_START_GRADIENT_ID});stroke:#0080FF`;
export const FLOWCHART_RING = { outer: 'fill:#ffffff;stroke:#1F8AC0', inner: 'fill:#1F8AC0;stroke:none' };

/** 图里的字与连线：引擎落笔直接引这一组 */
export const FLOWCHART_INK = '#333';
export const FLOWCHART_LINE = '#0080FF';

/* ---------------- 角色表：用户可调的默认值 ---------------- */

/** 一种框的边框那两件：颜色与粗细 */
function borderProps(def: string): PropDef[] {
    return [
        { key: 'stroke', label: '边框', type: 'color', def },
        { key: 'strokeWidth', label: '边框粗细', type: 'number', def: FLOWCHART_BORDER.width, min: 0.1, max: 4, step: 0.05, unit: 'px' },
    ];
}

const ROLES: RoleDef[] = [
    { role: 'bg', label: '画布背景', props: gradFill('#FFFFFF', '底色') },
    { role: 'initial', label: '起始点', props: [...gradFill('#1F8AC0', '填充', 'nw', '#94B1C0'), { key: 'stroke', label: '描边', type: 'color', def: '#0080FF' }] },
    { role: 'final', label: '终止点', props: [...gradFill('#1F8AC0', '内心颜色'), { key: 'stroke', label: '外圈描边', type: 'color', def: '#1F8AC0' }] },
    { role: 'process', label: '处理框', props: [...gradFill('#DAE8FC', '填充', 'nw', '#F7FBFF'), ...borderProps(FLOWCHART_BORDER.process)] },
    { role: 'decision', label: '判断框', props: [...gradFill('#FFFFFB', '填充', 'radial', '#FFE2B8'), ...borderProps(FLOWCHART_BORDER.decision)] },
    { role: 'io', label: '输入输出框', props: [...gradFill('#E1D5E7', '填充', 'nw', '#FAF6FC'), ...borderProps(FLOWCHART_BORDER.io)] },
    { role: 'flow', label: '连线', props: lineProps(FLOWCHART_LINE) },
    { role: 'arrow', label: '箭头', props: gradFill(FLOWCHART_LINE, '颜色') },
    { role: 'flow-text', label: '框内文字', props: textProps(FLOWCHART_INK, 15, 'SimSun,"宋体",serif') },
    { role: 'branch-text', label: '分支文字（是/否）', props: textProps(FLOWCHART_INK, 13, 'SimSun,"宋体",serif', 8, 24) },
    { role: 'title', label: '标题', props: textProps(FLOWCHART_INK, 22, 'SimSun,"宋体",serif', 10, 40) },
];

/** 流程图的样式配置 */
export const FLOWCHART_STYLE = defineDiagramStyle({
    kind: 'flow',
    roles: ROLES,
    native: { border: FLOWCHART_BORDER, paint: FLOWCHART_PAINT, ink: FLOWCHART_INK, line: FLOWCHART_LINE },
    shadow: { color: '#333333', dir: 'none', gap: 3, blur: 6, opacity: 0.35 },
});
