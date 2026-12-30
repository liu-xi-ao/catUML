import { STRESS_LAYOUT } from '../../constants.ts';
import type { ErCardinality, ErSchema } from '../../validation/erValidation.ts';
import { textWidth } from '../shared.ts';
import { ER_DENSITY, layoutGraph, viewBoxOf } from '../graphLayout.ts';
import { defineLayout, type RenderOptions } from '../pipeline.ts';
import { erTextOf, valueOf } from '../../diagramStyles/styleDefs.ts';
import { attributeRadiiOf, entitySizeOf, relationRadiiOf, wrapErLabel } from './size.ts';

export const layoutEr = defineLayout({ prepare, measure, place, route });

const END_TAGS: Record<ErCardinality, [string, string]> = {
    '1:1': ['1', '1'], '1:N': ['1', 'N'], 'N:1': ['N', '1'], 'N:M': ['M', 'N'],
};
const TAG_ROOM = 24;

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
    const text = erTextOf(style);
    const tagText = {
        size: Number(valueOf('er', style, 'edge-label', 'fontSize') ?? text.size),
        font: String(valueOf('er', style, 'edge-label', 'fontFamily') ?? text.font),
    };
    return { nodes: [...owners, ...attrs], edges, text, tagText };
}

function measure({ nodes, edges, text, tagText }: ReturnType<typeof prepare>) {
    const tagRoom = Math.max(...Object.values(END_TAGS).flat().map(tag => textWidth(tag, `${tagText.size}px ${tagText.font}`))) + TAG_ROOM * 2;
    const measured = nodes.map(({ id, kind, label }) => {
        const lines = wrapErLabel(label, text);
        const lineH = Math.round(text.size * 1.4);
        const rows = lines.map((value, i) => ({ value, y: (i - (lines.length - 1) / 2) * lineH + text.size / 3 }));
        if (kind === 'entity') return { id, kind, rows, ...entitySizeOf(label, text) };
        const { rx, ry } = kind === 'relation' ? relationRadiiOf(label, text) : attributeRadiiOf(label, text);
        return { id, kind, rows, w: 2 * rx, h: 2 * ry };
    });
    return { nodes: measured, edges: edges.map(edge => ({ ...edge, min: edge.tag ? tagRoom : 0 })), text, tagText };
}

/** 布局盒包含留白，绘制仍用测量时的实际尺寸。 */
async function place(model: ReturnType<typeof measure>) {
    const pad = 2 * STRESS_LAYOUT.pad;
    const boxes = model.nodes.map(n => ({ name: n.id, w: n.w + pad, h: n.h + pad, attr: n.kind === 'attr' }));
    const placed = await layoutGraph(boxes, model.edges, ER_DENSITY);
    const centers = new Map([...placed].map(([id, b]) => [id, { x: b.x + b.w / 2, y: b.y + b.h / 2 }]));
    return { ...model, centers, view: viewBoxOf(placed) };
}

/** 连线附带端标位置：沿法线提升，反向线保持文字正读。 */
function route({ centers, edges, ...model }: Awaited<ReturnType<typeof place>>) {
    const lines = edges.map(edge => {
        const from = centers.get(edge.from)!, to = centers.get(edge.to)!;
        if (!edge.tag) return { from, to, tag: null };
        const along = Math.atan2(to.y - from.y, to.x - from.x) * 180 / Math.PI;
        const deg = along > 90 ? along - 180 : along <= -90 ? along + 180 : along;
        const rad = deg * Math.PI / 180;
        const x = (from.x + to.x) / 2 + Math.sin(rad) * 13;
        const y = (from.y + to.y) / 2 - Math.cos(rad) * 13;
        return { from, to, tag: { x, y, deg, value: edge.tag } };
    });
    return { ...model, centers, lines };
}
