/*
 * 活动图 / 流程图共用的图模型：节点形状、节点、画布上的点与矩形。
 *
 * 两个图族的铺排、走线、绘制，以及手改编辑器与 React 面板都从这里取——所以它不挂在任何一家的
 * layout 下面。走线那一族的落点身份、线段记录与几何判据在 ../routing/geometry.ts。
 */

/** 节点形状：活动图那五种（起始圆 / 活动框 / 判断菱形 / 分叉合并条 / 终止牛眼）+ 流程图那三种方框 */
export type ActKind = 'initial' | 'action' | 'decision' | 'final' | 'fork' | 'terminator' | 'process' | 'io';

/** 走线与落点按矩形办的那几种：活动框、分叉合并条与流程图的起止、处理、输入输出框 */
export type ActBoxKind = 'action' | 'fork' | 'process' | 'terminator' | 'io';

/** @param kind 节点形状 @returns 是不是方框——落点、绕行、手改的边界判定都按矩形走 */
export const isBoxKind = (kind: ActKind): kind is ActBoxKind =>
    kind === 'action' || kind === 'fork' || kind === 'process' || kind === 'terminator' || kind === 'io';

/** 一颗节点：只有活动带文字（菱形里没有字，判断什么写在出边上），order 是分支平局时的裁决次序 */
export type ActNode = { id: string; kind: ActKind; text: string; lane: string; order: number };

/** 画布上的一个点 */
export type ActPoint = { x: number; y: number };

/** 画布上的一块矩形：判分支文字会不会压到框或别的字上 */
export type ActRect = { x: number; y: number; w: number; h: number };
