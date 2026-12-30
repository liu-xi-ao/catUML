/*
 * 用例图的样式配置（唯一源头）：默认配置 + 用户当前自定义。
 * 颜色/渐变/字体/尺寸都在这一份里写全，不向别的图种借，也不给别的图种借。
 */

import { defineDiagramStyle, gradFill, lineProps, linearGradientDef, textProps, type RoleDef } from './shared.ts';

/* ---------------- 默认配置：渲染器原生那身 ---------------- */

/** 用例椭圆的渐变：左上浅 → 右下深（ER 图有自己的同名一份，不共用） */
export const USECASE_GRADIENT = { id: 'xiao-uc-gradient', from: '#F4FFFF', to: '#C8FFFF' };

/** 用例椭圆的描边 */
export const USECASE_STROKE = '#0080FF';

/** 用例椭圆的高宽比（宽用满预留包围盒，高收扁成经典 UML 椭圆） */
export const USECASE_ELLIPSE_RATIO = 0.72;

/** 火柴人的配色：自家那支笔的兜底色 */
export const USECASE_ACTOR_INK = { fill: '#fffbe6', stroke: '#2979ff' };

/** 火柴人的整条 style 属性 */
export const USECASE_ACTOR_STYLE =
    `style="fill:${USECASE_ACTOR_INK.fill} !important;stroke:${USECASE_ACTOR_INK.stroke} !important;stroke-width:2px !important"`;

/** 边框型那圈系统边界框的线色、粗细与圆角：黑实线直角（力导向档没有这圈框） */
export const USECASE_FRAME = { stroke: '#000000', width: 1.2, radius: 0 };

/** 火柴人的遮挡椭圆：连线从参与者中心出发、被它盖住 */
export const USECASE_ACTOR_MASK = { rx: 23, ry: 40 };

/** 泛化三角指向演员时贴的那颗椭圆：上边与遮挡椭圆齐（比头顶高 5）、下边收到脚尖（+28）——
    中心比演员原点高 6、半高 34，箭头朝下时头顶留一道缝，朝上时也不压脚下的名字 */
export const USECASE_ACTOR_GEN = { rx: USECASE_ACTOR_MASK.rx, ry: 34, cy: -6 };

/** 箭头瞄准的一颗椭圆：半宽、半高，以及中心相对节点中心的纵向偏移（演员那颗不是正中的） */
export type HeadEllipse = { rx: number; ry: number; cy?: number };

/**
 * 中心连线与目标椭圆边界的交点：射线从父中心朝子那头走，解二次方程取正根，
 * 三角尖落在椭圆边上、朝向取连线的反方向
 * @param child 子节点中心 @param parent 父节点中心 @param ellipse 父那颗椭圆
 * @returns 交点坐标与三角尖朝向（度）；两点重合返回 null
 */
export function ellipseHeadAt(
    child: { x: number; y: number }, parent: { x: number; y: number }, ellipse: HeadEllipse,
): { x: number; y: number; deg: number } | null {
    const dx = child.x - parent.x, dy = child.y - parent.y;
    const len = Math.hypot(dx, dy);
    if (len === 0) return null;
    const ux = dx / len, uy = dy / len, oy = ellipse.cy ?? 0;
    const a = (ux / ellipse.rx) ** 2 + (uy / ellipse.ry) ** 2;
    const b = -2 * uy * oy / ellipse.ry ** 2;
    const c = (oy / ellipse.ry) ** 2 - 1;
    const t = (-b + Math.sqrt(b * b - 4 * a * c)) / (2 * a);
    return { x: parent.x + ux * t, y: parent.y + uy * t, deg: Math.atan2(-uy, -ux) * 180 / Math.PI };
}

/** 泛化三角的底边长与半宽 */
export const USECASE_GEN_HEAD = { back: 14, half: 7 };

/** 标签下移 / 上抬 / 字形下垂三档（火柴人脚下那行字） */
export const USECASE_LABEL = { drop: 58, lift: 6, droop: 16 };

/** 用例椭圆那枚渐变的 markup（ER 图另写自己的一枚，不借这一份） */
export const USECASE_GRADIENT_EL = linearGradientDef(USECASE_GRADIENT);

/* ---------------- 角色表：用户可调的默认值 ---------------- */

const ROLES: RoleDef[] = [
    { role: 'bg', label: '画布背景', props: gradFill('#FFFFFF', '底色') },
    { role: 'actor', label: '演员火柴人', props: [
        ...gradFill(USECASE_ACTOR_INK.fill),
        { key: 'stroke', label: '描边', type: 'color', def: USECASE_ACTOR_INK.stroke },
        { key: 'strokeWidth', label: '描边粗细', type: 'number', def: 2, min: 0.2, max: 6, step: 0.1, unit: 'px' },
    ] },
    /* 边框型那圈系统边界框（力导向档没有这圈，样式照存、只在那档不落笔；一圈线框不摊阴影） */
    { role: 'uc-frame', label: '系统边界框', noShadow: true, props: [
        { key: 'stroke', label: '线色', type: 'color', def: USECASE_FRAME.stroke },
        { key: 'strokeWidth', label: '线宽', type: 'number', def: USECASE_FRAME.width, min: 0.2, max: 6, step: 0.1, unit: 'px' },
        { key: 'dash', label: '线型', type: 'dash', def: 'solid' },
        { key: 'radius', label: '圆角', type: 'number', def: USECASE_FRAME.radius, min: 0, max: 40, step: 1, unit: 'px' },
    ] },
    { role: 'uc-ellipse', label: '用例椭圆', props: [
        ...gradFill(USECASE_GRADIENT.from, '填充', 'se', USECASE_GRADIENT.to),
        { key: 'stroke', label: '描边', type: 'color', def: USECASE_STROKE },
        { key: 'strokeWidth', label: '描边粗细', type: 'number', def: 1, min: 0.2, max: 6, step: 0.1, unit: 'px' },
    ] },
    { role: 'uc-text', label: '文字（演员与用例）', props: textProps('#333333', 15, 'SimSun,"宋体",serif') },
    { role: 'edge', label: '连线', props: lineProps('#333333') },
    { role: 'edge-label', label: '连线标记', props: textProps('#333333', 13, 'SimSun,"宋体",serif', 8, 24) },
    { role: 'title', label: '标题', props: textProps('#333333', 22, 'SimSun,"宋体",serif', 10, 40) },
];

/** 用例图的样式配置：样例、MCP、手贴 JSON 都按它取 */
export const USECASE_STYLE = defineDiagramStyle({
    kind: 'usecase',
    roles: ROLES,
    native: { gradient: USECASE_GRADIENT, stroke: USECASE_STROKE, actor: USECASE_ACTOR_INK, mask: USECASE_ACTOR_MASK },
    shadow: { color: '#333333', dir: 'none', gap: 3, blur: 6, opacity: 0.35 },
});
