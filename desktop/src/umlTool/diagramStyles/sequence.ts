/*
 * 顺序图的样式配置（唯一源头）：默认配置 + 用户当前自定义。
 * 人形、对象框、生命线、消息、片段框、激活条、健壮性图标的每一笔默认值都在这一份里。
 */

import { defineDiagramStyle, gradFill, textProps, type RoleDef } from './shared.ts';

/* ---------------- 默认配置：渲染器原生那身 ---------------- */

/** 自家火柴人的配色：顺序图这一份自己写（用例图另有自己的一份，不共用） */
export const SEQUENCE_ACTOR_INK = { fill: '#fffbe6', stroke: '#2979ff' };

/** 细那一档的线宽：消息、对象框边、对象生命线共用 */
export const THIN_STROKE = 0.40;

/** 对象框的描边与渐变底 */
export const ACTOR_BOX_STROKE = '#0080FF';
export const ACTOR_BOX_FILL = { from: '#FFFFFF', to: '#EEF9FF' };

/** 健壮性图标那一身 */
export const ROBUSTNESS_FILL = '#C0FFC0';
export const ROBUSTNESS_STROKE = '#0000FF';
export const ROBUSTNESS_LINE_INK = `fill:none !important;stroke:${ROBUSTNESS_STROKE} !important;stroke-width:${THIN_STROKE} !important`;
export const ROBUSTNESS_BOWL_INK = `fill:${ROBUSTNESS_FILL} !important;stroke:${ROBUSTNESS_STROKE} !important;stroke-width:${THIN_STROKE} !important`;

/** 消息的躯干与两支头同色 */
export const MESSAGE_INK = '#9090C8';

/** 交互片段那一身 */
export const FRAGMENT_STROKE = '#D0D0E8';
export const FRAGMENT_SEAM_STROKE = '#000000';
export const FRAGMENT_SEAM_DASH = '6,4';
export const FRAGMENT_SEAM_WIDTH = 0.5;

/** 激活条 */
export const ACTIVATION_WIDTH = 16;
export const ACTIVATION_STROKE = '#000080';
export const ACTIVATION_FILL = { from: '#FDFDFF', to: '#D3D3FF' };

/** 两支箭头头的几何与落点 */
export const ARROW_BASE = 10;
export const ARROW_HEIGHT = ARROW_BASE * 2;
export const ARROW_V = `M 0 0 L ${ARROW_HEIGHT} ${ARROW_BASE / 2} L 0 ${ARROW_BASE}`;
export const OPEN_HEAD_LINE = 1;
export const ARROW_TIP_OVER = 2.1;
export const SOLID_HEAD_BACKOFF = 4;
export const ARROW_HEAD_SHAPES: Record<string, { d: string; refX: number; paint?: string }> = {
    arrowhead: { d: `${ARROW_V} Z`, refX: ARROW_HEIGHT - ARROW_TIP_OVER + SOLID_HEAD_BACKOFF },
    'filled-head': {
        d: ARROW_V, refX: ARROW_HEIGHT - ARROW_TIP_OVER,
        paint: `fill:none !important;stroke:${MESSAGE_INK} !important;stroke-width:${OPEN_HEAD_LINE} !important`,
    },
};
export const ARROW_MARKER_ATTRS: [string, string | number][] = [
    ['markerUnits', 'userSpaceOnUse'],
    ['refY', ARROW_BASE / 2],
    ['markerWidth', ARROW_HEIGHT + 1],
    ['markerHeight', ARROW_BASE + 2],
];

/** 两类生命线的色号与线型 */
export const ACTOR_LIFELINE_INK = 'stroke:#0080FF !important;stroke-width:2 !important;stroke-dasharray:6,4 !important';
export const OBJECT_LIFELINE_INK = `stroke:#0000FF !important;stroke-width:${THIN_STROKE} !important;stroke-dasharray:2,2 !important`;

/* ---------------- 角色表：用户可调的默认值 ---------------- */

const ROLES: RoleDef[] = [
    { role: 'bg', label: '画布背景', props: gradFill('#FFFFFF', '底色') },
    { role: 'man', label: '人形参与者', props: [
        ...gradFill('#fffbe6'),
        { key: 'stroke', label: '描边', type: 'color', def: '#2979ff' },
    ] },
    { role: 'objbox', label: '对象', props: [
        ...gradFill('#FFFFFF', '填充', 'se', '#EEF9FF'),
        { key: 'stroke', label: '边框', type: 'color', def: '#0080FF' },
        { key: 'strokeWidth', label: '边框粗细', type: 'number', def: 0.4, min: 0.1, max: 4, step: 0.1, unit: 'px' },
    ] },
    /* 除标题外所有字（人形与对象的名字、消息文字、片段标题）共用一档：字体样式不再分家 */
    { role: 'text', label: '文字', props: textProps('#333333', 16, 'SimSun,"宋体",serif', 8, 28) },
    { role: 'lifeline-p', label: '人的生命线', props: [
        { key: 'stroke', label: '颜色', type: 'color', def: '#0080FF' },
        { key: 'strokeWidth', label: '粗细', type: 'number', def: 2, min: 0.2, max: 6, step: 0.1, unit: 'px' },
        { key: 'dash', label: '线型', type: 'dash', def: 'dashed' },
    ] },
    { role: 'lifeline-o', label: '对象的生命线', props: [
        { key: 'stroke', label: '颜色', type: 'color', def: '#0000FF' },
        { key: 'strokeWidth', label: '粗细', type: 'number', def: 0.4, min: 0.1, max: 6, step: 0.1, unit: 'px' },
        { key: 'dash', label: '线型', type: 'dash', def: 'dashed' },
    ] },
    { role: 'msg', label: '消息线', props: [
        { key: 'stroke', label: '颜色', type: 'color', def: '#9090C8' },
        { key: 'strokeWidth', label: '粗细', type: 'number', def: 0.75, min: 0.1, max: 6, step: 0.05, unit: 'px' },
    ] },
    { role: 'frag', label: '交互片段框', props: [
        { key: 'stroke', label: '颜色', type: 'color', def: '#D0D0E8' },
        { key: 'strokeWidth', label: '粗细', type: 'number', def: 2, min: 0.2, max: 6, step: 0.1, unit: 'px' },
    ] },
    { role: 'act-bar', label: '激活条', props: [
        ...gradFill('#FDFDFF', '填充', 'se', '#D3D3FF'),
        { key: 'stroke', label: '边框', type: 'color', def: '#000080' },
    ] },
    { role: 'title', label: '标题', props: textProps('#333333', 22, 'SimSun,"宋体",serif', 10, 40) },
];

/** 顺序图的样式配置 */
export const SEQUENCE_STYLE = defineDiagramStyle({
    kind: 'sequence',
    roles: ROLES,
    native: {
        actor: SEQUENCE_ACTOR_INK, objectBox: ACTOR_BOX_FILL, objectStroke: ACTOR_BOX_STROKE,
        message: MESSAGE_INK, fragment: FRAGMENT_STROKE, activation: ACTIVATION_FILL,
        robustness: { fill: ROBUSTNESS_FILL, stroke: ROBUSTNESS_STROKE },
    },
    shadow: { color: '#333333', dir: 'none', gap: 3, blur: 6, opacity: 0.35 },
});
