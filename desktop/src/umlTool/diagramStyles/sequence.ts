/*
 * 顺序图的样式配置（唯一源头）：默认配置 + 用户当前自定义。
 * 人形、对象框、生命线、消息、片段框、激活条、健壮性图标的每一笔默认值都在这一份里。
 */

import { defineDiagramStyle, gradFill, textProps, type RoleDef } from './shared.ts';

/* ---------------- 默认配置：渲染器原生那身 ---------------- */

const thin = 0.4;
export const participantInk = {
    actor: { fill: '#fffbe6', stroke: '#2979ff' },
    box: { stroke: '#0080FF', fill: { from: '#FFFFFF', to: '#EEF9FF' }, width: thin },
};

/** 健壮性图标的填色和描边也供样式编辑器读取。 */
export const ROBUSTNESS_FILL = '#C0FFC0';
export const ROBUSTNESS_STROKE = '#0000FF';
const iconStroke = `stroke:${ROBUSTNESS_STROKE} !important;stroke-width:${thin} !important`;
export const iconInk = { line: `fill:none !important;${iconStroke}`, bowl: `fill:${ROBUSTNESS_FILL} !important;${iconStroke}` };

/** 消息的躯干与两支头同色 */
export const messageInk = { stroke: '#9090C8', width: thin };

/** 交互片段那一身 */
const frameStroke = '#D0D0E8';
export const fragmentInk = {
    stroke: frameStroke,
    frame: `stroke:${frameStroke} !important;stroke-dasharray:none !important`,
    card: `stroke:${frameStroke} !important;filter:none !important`,
    seam: 'stroke:#000000 !important;stroke-width:0.5 !important;stroke-dasharray:6,4 !important',
};

/** 激活条 */
export const activationInk = { width: 16, stroke: '#000080', fill: { from: '#FDFDFF', to: '#D3D3FF' }, strokeWidth: thin };

/** 两支箭头头的几何与落点 */
const base = 10, height = base * 2, tipOver = 2.1, backoff = 4;
const open = `M 0 0 L ${height} ${base / 2} L 0 ${base}`;
const heads: Record<string, { d: string; refX: number; paint?: string }> = {
    arrowhead: { d: `${open} Z`, refX: height - tipOver + backoff },
    'filled-head': {
        d: open, refX: height - tipOver,
        paint: `fill:none !important;stroke:${messageInk.stroke} !important;stroke-width:1 !important`,
    },
};
const markerAttrs: [string, string | number][] = [
    ['markerUnits', 'userSpaceOnUse'], ['refY', base / 2], ['markerWidth', height + 1], ['markerHeight', base + 2],
];
export const arrow = { base, height, open, heads, markerAttrs };

/** 两类生命线的色号与线型 */
const actorLine = { stroke: '#0080FF', width: 2 }, objectLine = { stroke: '#0000FF', width: thin };
export const lifelineInk = {
    actor: `stroke:${actorLine.stroke} !important;stroke-width:${actorLine.width} !important;stroke-dasharray:6,4 !important`,
    object: `stroke:${objectLine.stroke} !important;stroke-width:${objectLine.width} !important;stroke-dasharray:2,2 !important`,
};

/* ---------------- 角色表：用户可调的默认值 ---------------- */

const ROLES: RoleDef[] = [
    { role: 'bg', label: '画布背景', props: gradFill('#FFFFFF', '底色') },
    { role: 'man', label: '人形参与者', props: [
        ...gradFill(participantInk.actor.fill),
        { key: 'stroke', label: '描边', type: 'color', def: participantInk.actor.stroke },
    ] },
    { role: 'objbox', label: '对象', props: [
        ...gradFill(participantInk.box.fill.from, '填充', 'se', participantInk.box.fill.to),
        { key: 'stroke', label: '边框', type: 'color', def: participantInk.box.stroke },
        { key: 'strokeWidth', label: '边框粗细', type: 'number', def: participantInk.box.width, min: 0.1, max: 4, step: 0.1, unit: 'px' },
    ] },
    /* 除标题外所有字（人形与对象的名字、消息文字、片段标题）共用一档：字体样式不再分家 */
    { role: 'text', label: '文字', props: textProps('#333333', 16, 'SimSun,"宋体",serif', 8, 28) },
    { role: 'lifeline-p', label: '人的生命线', props: [
        { key: 'stroke', label: '颜色', type: 'color', def: actorLine.stroke },
        { key: 'strokeWidth', label: '粗细', type: 'number', def: actorLine.width, min: 0.2, max: 6, step: 0.1, unit: 'px' },
        { key: 'dash', label: '线型', type: 'dash', def: 'dashed' },
    ] },
    { role: 'lifeline-o', label: '对象的生命线', props: [
        { key: 'stroke', label: '颜色', type: 'color', def: objectLine.stroke },
        { key: 'strokeWidth', label: '粗细', type: 'number', def: objectLine.width, min: 0.1, max: 6, step: 0.1, unit: 'px' },
        { key: 'dash', label: '线型', type: 'dash', def: 'dashed' },
    ] },
    { role: 'msg', label: '消息线', props: [
        { key: 'stroke', label: '颜色', type: 'color', def: messageInk.stroke },
        { key: 'strokeWidth', label: '粗细', type: 'number', def: 0.75, min: 0.1, max: 6, step: 0.05, unit: 'px' },
    ] },
    { role: 'frag', label: '交互片段框', props: [
        { key: 'stroke', label: '颜色', type: 'color', def: fragmentInk.stroke },
        { key: 'strokeWidth', label: '粗细', type: 'number', def: 2, min: 0.2, max: 6, step: 0.1, unit: 'px' },
    ] },
    { role: 'act-bar', label: '激活条', props: [
        ...gradFill(activationInk.fill.from, '填充', 'se', activationInk.fill.to),
        { key: 'stroke', label: '边框', type: 'color', def: activationInk.stroke },
    ] },
    { role: 'title', label: '标题', props: textProps('#333333', 22, 'SimSun,"宋体",serif', 10, 40) },
];

/** 顺序图的样式配置 */
export const SEQUENCE_STYLE = defineDiagramStyle({
    kind: 'sequence',
    roles: ROLES,
    native: {
        actor: participantInk.actor, objectBox: participantInk.box.fill, objectStroke: participantInk.box.stroke,
        message: messageInk.stroke, fragment: fragmentInk.stroke, activation: activationInk.fill,
        robustness: { fill: ROBUSTNESS_FILL, stroke: ROBUSTNESS_STROKE },
    },
    shadow: { color: '#333333', dir: 'none', gap: 3, blur: 6, opacity: 0.35 },
});
