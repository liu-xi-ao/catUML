/*
 * E-R 图的自家渲染：实体矩形、关系菱形、属性椭圆都由这一支直接画，布局交 graphLayout
 * 的 halo 档（骨架力导向、属性环上贴主人）。不拼 DSL，也不做形状换装手术。
 *
 * 记号与手改重画（composeDiagram）那一套对齐：节点是带 data-node 的组、线是 line、
 * 端标是 translate+rotate 的 edgeLabel——「再抽取」照旧认得出实体/关系/属性。
 */

import { STRESS_LAYOUT } from '../../constants.ts';
import { ER_GRADIENT, ER_GRADIENT_EL, ER_REL_BORDER, ER_REL_GRADIENT, ER_REL_GRADIENT_DEF, ER_STROKE } from '../../diagramStyles/er.ts';
import type { ErCardinality, ErSchema } from '../../validation/erValidation.ts';
import { esc } from '../../svgEscape.ts';
import { textWidth } from '../shared.ts';
import { ER_DENSITY, layoutGraph, viewBoxOf } from '../graphLayout.ts';
import { defineLayout, type RenderOptions } from '../pipeline.ts';
import { erTextOf } from '../../diagramStyles/styleDefs.ts';
import { withUsecaseRules } from '../usecaseLayout/useCaseScene.ts';
import { attributeRadiiOf, entitySizeOf, relationRadiiOf, wrapErLabel, type ErText } from './size.ts';

export const layoutEr = defineLayout({ prepare, measure, place, route, emitSvg });

/** 几对几拆成两枚端标：头一端的那枚、第二端的那枚（写在菱形两端的线上） */
const END_TAGS: Record<ErCardinality, [string, string]> = {
    '1:1': ['1', '1'],
    '1:N': ['1', 'N'],
    'N:1': ['N', '1'],
    'N:M': ['M', 'N'],
};

/** 端标两侧的空档：线得长到端标整个落在可见段里 */
const TAG_ROOM = 24;

/** 根 id 的序号：每次重渲换一颗，几张图内联进同一份文档也不打架 */
let erSeq = 0;

/** 先列实体和关系，再列属性；节点与边的次序也是手改区的定位依据。 */
function prepare(spec: ErSchema, { style }: RenderOptions) {
    const entities = spec.entities ?? [], relations = spec.relations ?? [];
    const owners = [
        ...entities.map((e, i) => ({ ...e, id: `E${i + 1}`, kind: 'entity' as const })),
        ...relations.map((e, i) => ({ ...e, id: `R${i + 1}`, kind: 'relation' as const })),
    ];
    let seq = 0;
    const attrs = owners.flatMap(owner => (owner.attributes ?? []).map(label =>
        ({ id: `A${++seq}`, kind: 'attr' as const, label, owner: owner.id })));
    const edges: { from: string; to: string; tag?: string }[] = attrs.map(a => ({ from: a.owner, to: a.id }));
    for (const [i, relation] of relations.entries()) {
        const relationId = `R${i + 1}`;
        const [left, right] = END_TAGS[relation.cardinality];
        const [fromEntity = '', toEntity = ''] = relation.entities;
        edges.push({ from: fromEntity, to: relationId, tag: left }, { from: relationId, to: toEntity, tag: right });
    }
    return { nodes: [...owners, ...attrs], edges, text: erTextOf(style) };
}

function measure({ nodes, edges, text }: ReturnType<typeof prepare>) {
    const tagRoom = Math.max(...Object.values(END_TAGS).flat().map(tag => textWidth(tag, `${text.size}px ${text.font}`))) + TAG_ROOM * 2;
    const measured = nodes.map(({ id, kind, label }) => {
        if (kind === 'entity') return { id, kind, label, ...entitySizeOf(label, text) };
        const { rx, ry } = kind === 'relation' ? relationRadiiOf(label, text) : attributeRadiiOf(label, text);
        return { id, kind, label, w: 2 * rx, h: 2 * ry };
    });
    return { nodes: measured, edges: edges.map(edge => ({ ...edge, min: edge.tag ? tagRoom : 0 })), text };
}

/** 布局盒包含留白，绘制仍用测量时的实际尺寸。 */
async function place(model: ReturnType<typeof measure>) {
    const pad = 2 * STRESS_LAYOUT.pad;
    const boxes = model.nodes.map(n => ({ name: n.id, w: n.w + pad, h: n.h + pad, attr: n.kind === 'attr' }));
    const placed = await layoutGraph(boxes, model.edges, ER_DENSITY);
    const centers = new Map([...placed].map(([id, b]) => [id, { x: b.x + b.w / 2, y: b.y + b.h / 2 }]));
    return { ...model, centers, view: viewBoxOf(placed) };
}

function route({ centers, edges, ...model }: Awaited<ReturnType<typeof place>>) {
    return { ...model, centers, lines: edges.map(e => ({ from: centers.get(e.from)!, to: centers.get(e.to)!, tag: e.tag })) };
}

function emitSvg({ nodes, lines, centers, text, view }: ReturnType<typeof route>): string {
    const parts: string[] = [];
    lines.forEach(({ from: { x: x1, y: y1 }, to: { x: x2, y: y2 }, tag }, index) => {
        parts.push(`<line x1="${r(x1)}" y1="${r(y1)}" x2="${r(x2)}" y2="${r(y2)}" class="edge-thickness-normal edge-pattern-solid" `
            + `data-edge="${index}" stroke="#333333" stroke-width="1.4"/>`);
        if (tag) parts.push(edgeTag(x1, y1, x2, y2, tag, text));
    });

    for (const node of nodes) {
        const { x: cx, y: cy } = centers.get(node.id)!;
        const inner = shapeOf(node);
        parts.push(`<g data-node="${esc(node.id)}" style="cursor:grab" transform="translate(${r(cx)},${r(cy)})">`
            + inner + labelsOf(node.label, text) + '</g>');
    }

    return withUsecaseRules(`<svg id="xiao-er-${++erSeq}" xmlns="http://www.w3.org/2000/svg" data-diagram="er" `
        + `viewBox="${r(view.x)} ${r(view.y)} ${r(view.w)} ${r(view.h)}">`
        + `<defs>${ER_GRADIENT_EL}${ER_REL_GRADIENT_DEF}</defs>`
        + parts.join('') + '</svg>');
}

/**
 * 一颗节点的形（以形心为局部原点）
 * @param node 已测量的节点
 * @returns 形状标签；标签随后由 labelsOf 补
 */
function shapeOf(node: ReturnType<typeof measure>['nodes'][number]): string {
    const { w, h } = node;
    const rx = w / 2, ry = h / 2;
    if (node.kind === 'entity') {
        return `<rect class="xiao-er-e" x="${r(-rx)}" y="${r(-ry)}" width="${r(w)}" height="${r(h)}" `
            + `style="fill:url(#${ER_GRADIENT.id});stroke:${ER_STROKE}"></rect>`;
    }
    if (node.kind === 'relation') {
        return `<polygon class="xiao-er-r" points="0,${r(-ry)} ${r(rx)},0 0,${r(ry)} ${r(-rx)},0" `
            + `style="fill:url(#${ER_REL_GRADIENT.id});stroke:${ER_REL_BORDER.color};stroke-width:${ER_REL_BORDER.width}"></polygon>`;
    }
    return `<ellipse class="xiao-er-a" rx="${r(rx)}" ry="${r(ry)}" `
        + `style="fill:url(#${ER_GRADIENT.id});stroke:${ER_STROKE}"></ellipse>`;
}

/**
 * 形状里那几行字：按真实字宽折行、整块垂直居中
 * @param label 标签 @param text 文字档
 * @returns 一个 `<g class="label">` 包住的文字组
 */
function labelsOf(label: string, text: ErText): string {
    const lines = wrapErLabel(label, text);
    const lineH = Math.round(text.size * 1.4);
    const startY = -((lines.length - 1) * lineH) / 2 + text.size / 3;
    return `<g class="label"><text text-anchor="middle" font-size="${text.size}" fill="#333333">`
        + lines.map((line, i) => `<tspan x="0" y="${r(startY + i * lineH)}">${esc(line)}</tspan>`).join('')
        + '</text></g>';
}

/**
 * 端标贴线：按斜率旋转、沿法线提升（与用例图的 include/extend 标签同一套摆法）
 * @param x1 起点 x @param y1 起点 y @param x2 终点 x @param y2 终点 y
 * @param text 端标文字 @param style 文字档
 * @returns 标签组
 */
function edgeTag(x1: number, y1: number, x2: number, y2: number, text: string, style: ErText): string {
    const along = Math.atan2(y2 - y1, x2 - x1) * 180 / Math.PI;
    const deg = along > 90 ? along - 180 : along <= -90 ? along + 180 : along;
    const rad = deg * Math.PI / 180;
    const lift = 13;
    const ax = (x1 + x2) / 2 + Math.sin(rad) * lift, ay = (y1 + y2) / 2 - Math.cos(rad) * lift;
    return `<g class="edgeLabel" transform="translate(${r(ax)},${r(ay)}) rotate(${r(deg)})">`
        + `<text y="5" text-anchor="middle" font-size="${style.size}" fill="#333333">${esc(text)}</text></g>`;
}

/** 两位小数 */
function r(n: number): number {
    return Math.round(n * 100) / 100;
}
