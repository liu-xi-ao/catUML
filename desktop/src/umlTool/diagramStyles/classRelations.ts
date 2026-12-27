/*
 * 类图关系线的样式表：五种关系各占一行，色号、虚实、端头形状全写在自己这一行里——
 * 改一种不会牵动另一种（从前实现与关联共用过一支黑色，改一处另一处跟着变）。
 * 渲染管线（classSvg）与手改区（classEditor）都照这张表落笔，样式面板（class.ts）也由它取默认色。
 */

import type { ClassRelationKind } from '../validation/classValidation.ts';

export type { ClassRelationKind };

/** 终点端头：空心三角（泛化/实现）、开放 V 形（依赖/关联/组合聚合的箭头端） */
export type RelationHead = 'hollow-triangle' | 'open-arrow';
/** 起点端头：实心菱形（组合）、空心菱形（聚合） */
export type RelationTail = 'solid-diamond' | 'hollow-diamond';

/** 一种关系的完整画法 */
export type ClassRelationStyle = {
    /** 样式面板里认哪一行（组合与聚合共用「组合/聚合线」那一行） */
    role: string;
    /** 线色（默认画法；运行期由样式层覆写） */
    color: string;
    /** 虚线（实现/依赖） */
    dash: boolean;
    /** 起点端头：只有组合/聚合有 */
    tail?: RelationTail;
    /** 终点端头 */
    head: RelationHead;
};

/** 六种关系的样式：一条一条独立写，互不引用 */
export const CLASS_RELATIONS: Record<ClassRelationKind, ClassRelationStyle> = {
    generalize: { role: 'rel-gen', color: '#9F9FFF', dash: false, head: 'hollow-triangle' },
    implement: { role: 'rel-impl', color: '#A5A5FF', dash: true, head: 'hollow-triangle' },
    depend: { role: 'rel-dep', color: '#A5A5FF', dash: true, head: 'open-arrow' },
    assoc: { role: 'rel-assoc', color: '#0080FF', dash: false, head: 'open-arrow' },
    compose: { role: 'rel-comp', color: '#0080FF', dash: false, tail: 'solid-diamond', head: 'open-arrow' },
    aggregate: { role: 'rel-comp', color: '#0080FF', dash: false, tail: 'hollow-diamond', head: 'open-arrow' },
};

/** 关系的六种（样式面板里是五行：组合与聚合共用一行） */
export const CLASS_RELATION_KINDS = Object.keys(CLASS_RELATIONS) as ClassRelationKind[];

/** 线上的记号：样式层按它认领（颜色相同的关系也分得开） */
export const relLineClass = (kind: ClassRelationKind): string => `xiao-rel-${kind}-line`;

/** 端头上的记号：线与端头各认各的，虚线不会落到端头上 */
export const relHeadClass = (kind: ClassRelationKind): string => `xiao-rel-${kind}-head`;

/** 实心端头的记号（组合菱形）：填充跟着线色一起换 */
export const SOLID_HEAD_CLASS = 'xiao-rel-solid';
