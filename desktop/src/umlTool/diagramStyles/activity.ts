/*
 * 活动图的样式配置：默认配置 + 用户当前自定义。
 * 活动框、判断菱形、起止点、泳道底、连线与箭头的每一笔默认值都在这一份里。
 */

import { defineDiagramStyle, gradFill, lineProps, textProps, type PropDef, type RoleDef } from './shared.ts';

/* ---------------- 默认配置：渲染器原生那身 ---------------- */

/** 菱形那枚径向渐变（连 id）：活动图自己一份，ER 图另写自己的一份，不共用 */
export const ACTIVITY_DECISION_GRADIENT_ID = 'xiao-act-dec';

export const ACTIVITY_DECISION_GRADIENT_DEF =
    `<radialGradient id="${ACTIVITY_DECISION_GRADIENT_ID}" cx="50%" cy="50%" r="50%">`
    + '<stop offset="0" stop-color="#FFFFFD"/><stop offset="1" stop-color="#FFFFC7"/></radialGradient>';

/** 全图渐变 defs：方向一律右下 → 左上 */
export const ACTIVITY_DEFS = '<defs>'
    + '<linearGradient id="xiao-act-init" x1="1" y1="1" x2="0" y2="0">'
    + '<stop offset="0" stop-color="#1F8AC0"/><stop offset="1" stop-color="#94B1C0"/></linearGradient>'
    + '<linearGradient id="xiao-act-box" x1="1" y1="1" x2="0" y2="0">'
    + '<stop offset="0" stop-color="#C2FFFF"/><stop offset="1" stop-color="#FBFFFF"/></linearGradient>'
    + ACTIVITY_DECISION_GRADIENT_DEF
    + '</defs>';

/** 样式表：这张图的字一律宋体 */
export const ACTIVITY_CSS = '<style>text{font-family:SimSun,"宋体",serif}</style>';

/** 活动框与菱形的边 */
export const ACTIVITY_BOX_BORDER = { color: '#45A9D5', width: 0.45 };
export const ACTIVITY_DIAMOND_BORDER = { color: '#A7A845', width: ACTIVITY_BOX_BORDER.width };

/** 三态各自的填充；终止的牛眼不走渐变 */
export const ACTIVITY_PAINT: Record<'initial' | 'action' | 'decision', string> = {
    initial: 'fill:url(#xiao-act-init);stroke:#0080FF',
    action: `fill:url(#xiao-act-box);stroke:${ACTIVITY_BOX_BORDER.color};stroke-width:${ACTIVITY_BOX_BORDER.width}`,
    decision: `fill:url(#${ACTIVITY_DECISION_GRADIENT_ID});stroke:${ACTIVITY_DIAMOND_BORDER.color};stroke-width:${ACTIVITY_DIAMOND_BORDER.width}`,
};

/** 牛眼两颗圆：外圈留白描边、内点实心 */
export const ACTIVITY_RING = { outer: 'fill:#ffffff;stroke:#1F8AC0', inner: 'fill:#1F8AC0;stroke:none' };

/** 图里的字、连线、泳道头带与泳道边：引擎落笔直接引这一组 */
export const ACTIVITY_INK = '#333';
export const ACTIVITY_LINE = '#0080FF';
export const ACTIVITY_LANE_INK = '#94B1C0';
export const ACTIVITY_LANE_BAR = '#DCEAF2';

/* ---------------- 角色表：用户可调的默认值 ---------------- */

/** 泳道底那套填充件：浅/深两道各一起色，方式/角度/半径/终色共用 */
function laneGradFill(): PropDef[] {
    const [light, ...rest] = gradFill('#FFFFFF', '浅道填充', 'none', '#EAF4FA');
    return [light, { key: 'fillDark', label: '深道填充', type: 'color', def: '#F4FBFF' }, ...rest];
}

const ROLES: RoleDef[] = [
    { role: 'bg', label: '画布背景', props: gradFill('#FFFFFF', '底色') },
    { role: 'act-box', label: '活动框', props: [
        ...gradFill('#C2FFFF', '填充', 'nw', '#FBFFFF'),
        { key: 'stroke', label: '边框', type: 'color', def: '#45A9D5' },
        { key: 'strokeWidth', label: '边框粗细', type: 'number', def: 0.45, min: 0.1, max: 4, step: 0.05, unit: 'px' },
        { key: 'radius', label: '圆角', type: 'number', def: 8, min: 0, max: 24, step: 1, unit: 'px' },
    ] },
    { role: 'decision', label: '判断菱形', props: [
        ...gradFill('#FFFFFD', '填充', 'radial', '#FFFFC7'),
        { key: 'stroke', label: '边框', type: 'color', def: '#A7A845' },
        { key: 'strokeWidth', label: '边框粗细', type: 'number', def: 0.45, min: 0.1, max: 4, step: 0.05, unit: 'px' },
    ] },
    /* 分叉合并条：长与厚走渲染管线（改长了行高与道宽跟着长），颜色/边框/阴影走落笔。
       原生是实心、无边框，所以「边框」缺省为 0——面板写「无」，图上一个像素不差 */
    { role: 'fork', label: '分叉合并条', props: [
        { key: 'fill', label: '颜色', type: 'color', def: '#0080C0' },
        { key: 'len', label: '长度', type: 'number', def: 54, min: 20, max: 200, step: 2, unit: 'px' },
        { key: 'thick', label: '厚度', type: 'number', def: 6, min: 2, max: 30, step: 1, unit: 'px' },
        { key: 'border', label: '边框', type: 'bool', def: 0 },
        { key: 'stroke', label: '边框颜色', type: 'color', def: '#00547F' },
        { key: 'strokeWidth', label: '边框粗细', type: 'number', def: 1, min: 0.2, max: 6, step: 0.1, unit: 'px' },
    ] },
    { role: 'initial', label: '起始点', props: [
        ...gradFill('#1F8AC0', '填充', 'nw', '#94B1C0'),
        { key: 'stroke', label: '描边', type: 'color', def: '#0080FF' },
    ] },
    { role: 'final', label: '终止点', props: [
        ...gradFill('#1F8AC0', '内心颜色'),
        { key: 'stroke', label: '外圈描边', type: 'color', def: '#1F8AC0' },
    ] },
    { role: 'flow', label: '连线', props: lineProps('#0080FF') },
    { role: 'arrow', label: '箭头', props: gradFill('#0080FF', '颜色') },
    { role: 'act-text', label: '活动文字', props: textProps('#333333', 15, 'SimSun,"宋体",serif') },
    { role: 'branch-text', label: '分支文字（是/否）', props: textProps('#333333', 13, 'SimSun,"宋体",serif', 8, 24) },
    { role: 'lane-tab', label: '泳道头带', props: [
        ...gradFill('#DCEAF2', '底色'),
        { key: 'stroke', label: '描边', type: 'color', def: '#94B1C0' },
    ] },
    { role: 'lane-body', label: '泳道底', props: [
        ...laneGradFill(),
        { key: 'stroke', label: '边框', type: 'color', def: '#94B1C0' },
        { key: 'strokeWidth', label: '边框粗细', type: 'number', def: 1, min: 0.2, max: 4, step: 0.1, unit: 'px' },
    ] },
    { role: 'lane-text', label: '泳道名', props: textProps('#333333', 14, 'SimSun,"宋体",serif', 8, 24) },
    { role: 'title', label: '标题', props: textProps('#333333', 22, 'SimSun,"宋体",serif', 10, 40) },
];

/** 活动图的样式配置 */
export const ACTIVITY_STYLE = defineDiagramStyle({
    kind: 'activity',
    roles: ROLES,
    native: {
        boxBorder: ACTIVITY_BOX_BORDER, diamondBorder: ACTIVITY_DIAMOND_BORDER,
        paint: ACTIVITY_PAINT, ring: ACTIVITY_RING,
    },
    shadow: { color: '#333333', dir: 'none', gap: 3, blur: 6, opacity: 0.35 },
});
