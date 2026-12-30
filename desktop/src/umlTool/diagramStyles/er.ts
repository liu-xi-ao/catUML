/*
 * ER 图的样式配置（唯一源头）：默认配置 + 用户当前自定义。
 * 实体矩形、属性椭圆、关系菱形各穿自己的一身——色号哪怕与用例图相同也各写一份，
 * 渐变 id 也另起（xiao-er-*），同一份文档里两张图不会撞。
 */

import {
    defineDiagramStyle, gradFill, lineProps, linearGradientDef, radialGradientDef, textProps,
    type RoleDef,
} from './shared.ts';

/* ---------------- 默认配置：渲染器原生那身 ---------------- */

/** 实体矩形与属性椭圆那枚线性渐变 */
export const ER_GRADIENT = { id: 'xiao-er-gradient', from: '#F4FFFF', to: '#C8FFFF' };

export const ER_GRADIENT_EL = linearGradientDef(ER_GRADIENT);

/** 实体与属性的描边 */
export const ER_STROKE = '#0080FF';

/** 属性椭圆的高宽比（宽用满预留包围盒，高收扁） */
export const ER_ELLIPSE_RATIO = 0.72;

/** 关系菱形那枚径向渐变（活动图另有同名同值的一枚，各写各的） */
export const ER_REL_GRADIENT = { id: 'xiao-er-dec', from: '#FFFFFD', to: '#FFFFC7' };

export const ER_REL_GRADIENT_DEF = radialGradientDef(ER_REL_GRADIENT);

/** 关系菱形的边：跟活动图那档细边同值，此处独立一份 */
export const ER_REL_BORDER = { color: '#A7A845', width: 0.45 };

/* ---------------- 角色表：用户可调的默认值 ---------------- */

const ROLES: RoleDef[] = [
    { role: 'bg', label: '画布背景', props: gradFill('#FFFFFF', '底色') },
    { role: 'ent-rect', label: '实体框', props: [
        ...gradFill(ER_GRADIENT.from, '填充', 'se', ER_GRADIENT.to),
        { key: 'stroke', label: '边框', type: 'color', def: ER_STROKE },
        { key: 'strokeWidth', label: '边框粗细', type: 'number', def: 1, min: 0.2, max: 6, step: 0.1, unit: 'px' },
    ] },
    { role: 'attr-ellipse', label: '属性椭圆', props: [
        ...gradFill(ER_GRADIENT.from, '填充', 'se', ER_GRADIENT.to),
        { key: 'stroke', label: '描边', type: 'color', def: ER_STROKE },
        { key: 'strokeWidth', label: '描边粗细', type: 'number', def: 1, min: 0.2, max: 6, step: 0.1, unit: 'px' },
    ] },
    { role: 'rel-diamond', label: '关系菱形', props: [
        ...gradFill(ER_REL_GRADIENT.from, '填充', 'radial', ER_REL_GRADIENT.to),
        { key: 'stroke', label: '边框', type: 'color', def: ER_REL_BORDER.color },
        { key: 'strokeWidth', label: '边框粗细', type: 'number', def: ER_REL_BORDER.width, min: 0.1, max: 4, step: 0.05, unit: 'px' },
    ] },
    { role: 'er-text', label: '文字（实体/属性/关系）', props: textProps('#333333', 15, 'SimSun,"宋体",serif') },
    { role: 'edge', label: '连线', props: lineProps('#333333') },
    { role: 'edge-label', label: '端标（1/N/M）', props: textProps('#333333', 13, 'SimSun,"宋体",serif', 8, 24) },
    { role: 'title', label: '标题', props: textProps('#333333', 22, 'SimSun,"宋体",serif', 10, 40) },
];

/** ER 图的样式配置 */
export const ER_STYLE = defineDiagramStyle({
    kind: 'er',
    roles: ROLES,
    native: { entity: ER_GRADIENT, entityStroke: ER_STROKE, ratio: ER_ELLIPSE_RATIO, relation: ER_REL_GRADIENT, relationBorder: ER_REL_BORDER },
    shadow: { color: '#333333', dir: 'none', gap: 3, blur: 6, opacity: 0.35 },
});
