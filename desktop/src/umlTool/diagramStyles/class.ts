/*
 * 类图的样式配置（唯一源头）：默认配置 + 用户当前自定义。
 * 类框/接口框、箭头与线宽在这一份里写全；五种关系各自的线色/虚实/端头形状住在 classRelations.ts
 * （一条一行，改一种不牵动别种），这里只把它们的默认色转给样式面板与手改区。
 */

import { defineDiagramStyle, gradFill, lineProps, textProps, type PropDef, type RoleDef } from './shared.ts';
import { CLASS_RELATIONS, type ClassRelationKind } from './classRelations.ts';

/* ---------------- 默认配置：渲染器原生那身 ---------------- */

/** 类/接口的渐变、边框与关系配色（关系色取自样式表；内部分隔线跟边框同色，不另配色） */
export const CLASS_STYLE = {
    cls: { grad: { id: 'xiao-cls-grad', from: '#FDFEFF', to: '#B1E5FF' }, border: '#54AAFF' },
    iface: { grad: { id: 'xiao-iface-grad', from: '#FEFEFF', to: '#D1D1FF' }, border: '#B0B0FF' },
    thin: 0.8,
    border: 0.4,
    font: 'SimSun,"宋体",serif',
    relation: {
        compose: CLASS_RELATIONS.compose.color,
        inherit: CLASS_RELATIONS.generalize.color,
        implement: CLASS_RELATIONS.implement.color,
        depend: CLASS_RELATIONS.depend.color,
        assoc: CLASS_RELATIONS.assoc.color,
    },
};

/** 箭头三角的统一尺寸（底=高） */
export const CLASS_ARROW_SIZE = 20;

/** 关系线的粗细：线、菱形描边、空心三角、V 形共用 */
export const CLASS_EDGE_WIDTH = 1;

/* ---------------- 角色表：用户可调的默认值 ---------------- */

/**
 * 关系那一行的可调项：线色与线型都取样式表，面板上的默认值与画法不会走散
 * @param kind 关系种类
 * @returns 线色、线宽、线型三件
 */
const relationProps = (kind: ClassRelationKind): PropDef[] =>
    lineProps(CLASS_RELATIONS[kind].color).map(p =>
        p.key === 'dash' ? { ...p, def: CLASS_RELATIONS[kind].dash ? 'dashed' : 'solid' } as PropDef : p);

const ROLES: RoleDef[] = [
    { role: 'bg', label: '画布背景', props: gradFill('#FFFFFF', '底色') },
    { role: 'cls-box', label: '类框', props: [
        ...gradFill('#FDFEFF', '填充', 'se', '#B1E5FF'),
        { key: 'stroke', label: '边框', type: 'color', def: '#54AAFF' },
        { key: 'strokeWidth', label: '边框粗细', type: 'number', def: 0.4, min: 0.1, max: 4, step: 0.1, unit: 'px' },
        { key: 'radius', label: '圆角', type: 'number', def: 0, min: 0, max: 24, step: 1, unit: 'px' },
    ] },
    { role: 'iface-box', label: '接口框', props: [
        ...gradFill('#FEFEFF', '填充', 'se', '#D1D1FF'),
        { key: 'stroke', label: '边框', type: 'color', def: '#B0B0FF' },
        { key: 'strokeWidth', label: '边框粗细', type: 'number', def: 0.4, min: 0.1, max: 4, step: 0.1, unit: 'px' },
        { key: 'radius', label: '圆角', type: 'number', def: 0, min: 0, max: 24, step: 1, unit: 'px' },
    ] },
    { role: 'cls-text', label: '类名与成员', props: textProps('#333333', 15, 'SimSun,"宋体",serif') },
    { role: 'rel-gen', label: '泛化线（实线空心三角）', props: relationProps('generalize') },
    { role: 'rel-impl', label: '实现线（虚线空心三角）', props: relationProps('implement') },
    { role: 'rel-comp', label: '组合/聚合线（菱形）', props: relationProps('compose') },
    { role: 'rel-dep', label: '依赖线（虚线开放箭头）', props: relationProps('depend') },
    { role: 'rel-assoc', label: '关联线（实线开放箭头）', props: relationProps('assoc') },
    { role: 'title', label: '标题', props: textProps('#333333', 22, 'SimSun,"宋体",serif', 10, 40) },
];

/** 类图的样式配置 */
export const CLASS_STYLE_CONFIG = defineDiagramStyle({
    kind: 'class',
    roles: ROLES,
    native: { cls: CLASS_STYLE.cls, iface: CLASS_STYLE.iface, arrow: CLASS_ARROW_SIZE, edge: CLASS_EDGE_WIDTH },
    shadow: { color: '#333333', dir: 'none', gap: 3, blur: 6, opacity: 0.35 },
});
