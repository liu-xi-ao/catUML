/*
 * 用例图的力导向档：结构化入参直接量出各节点的盒与连线，交 graphLayout 排坐标，
 * 再按同一套画法出图。这一档不经过任何外部渲染库，椭圆按自家尺子量。
 */

import { STRESS_LAYOUT } from '../../constants.ts';
import { layoutGraph, USECASE_DENSITY, viewBoxOf } from '../graphLayout.ts';
import type { Edge, NodeBox } from '../graphLayout.ts';
import { stressActorBox, stressUseCaseRadii, useCaseTagRoom, type SceneSpec, type UseCaseSeat, type UseCaseText } from './useCaseScene.ts';

/** 根 id 的序号：每次重渲换一颗，几张图内联进同一份文档也不打架 */
let stressSeq = 0;

/** 量出节点盒和标签所需的最短边长，椭圆半径留给走线和绘制复用。 */
export function measureStress(parts: SceneSpec, text: UseCaseText, tagText: UseCaseText) {
    const nodes: NodeBox[] = [];
    const sizes = new Map<string, { rx: number; ry: number }>();
    for (const node of parts.actors) {
        const box = stressActorBox(node.label, text);
        nodes.push({ name: node.id, w: box.w, h: box.h, actor: true });
    }
    for (const node of parts.useCases) {
        const radii = stressUseCaseRadii(node.label, text);
        sizes.set(node.label, radii);
        nodes.push({ name: node.id, w: 2 * radii.rx + 2 * STRESS_LAYOUT.pad, h: 2 * radii.ry + 2 * STRESS_LAYOUT.pad });
    }

    const tagged = useCaseTagRoom(tagText);
    const edges: Edge[] = parts.relations.map(rel => ({
        from: rel.from, to: rel.to,
        min: rel.kind === 'include' || rel.kind === 'extend' ? tagged : 0,
    }));

    return { kind: 'stress' as const, parts, nodes, edges, sizes, text, tagText };
}

export async function placeUseCaseStress({ parts, nodes, edges, sizes, text, tagText }: ReturnType<typeof measureStress>) {
    const placed = await layoutGraph(nodes, edges, USECASE_DENSITY);
    const seats = new Map<string, UseCaseSeat>();
    for (const [id, box] of placed) seats.set(id, { x: box.x + box.w / 2, y: box.y + box.h / 2, w: box.w, h: box.h });

    return { spec: parts, seats, text, tagText,
        radiiOf: (label: string) => sizes.get(label)!,
        view: viewBoxOf(placed),
        rootId: `xiao-ucs-${++stressSeq}`,
        dataDiagram: 'usecase',
    };
}
