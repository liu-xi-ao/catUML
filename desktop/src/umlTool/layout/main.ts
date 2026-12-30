import type { DiagramSpec } from '../validation/validation.ts';
import type { RenderOptions } from './pipeline.ts';
import { layoutClass } from './classLayout/main.ts';
import { layoutSequence } from './sequenceLayout/main.ts';
import { layoutUseCase } from './usecaseLayout/main.ts';
import { layoutActivity } from './activityLayout/main.ts';
import { layoutFlowchart } from './flowchartLayout/main.ts';
import { layoutEr } from './e-rLayout/main.ts';

export type { RenderOptions } from './pipeline.ts';

/**
 * 仅按图种分流，算法选择留在各自的布局入口。
 * @param spec 已校验的图源 @param options 样式与布局偏好
 * @returns 保留图种与几何数据对应关系的场景
 */
export async function layoutOfDiagram(spec: DiagramSpec, options: RenderOptions) {
    switch (spec.kind) {
        case 'class':    return { kind: spec.kind, scene: await layoutClass(spec, options) };
        case 'sequence': return { kind: spec.kind, scene: await layoutSequence(spec, options) };
        case 'usecase':  return { kind: spec.kind, scene: await layoutUseCase(spec, options) };
        case 'activity': return { kind: spec.kind, scene: await layoutActivity(spec, options) };
        case 'flow':     return { kind: spec.kind, scene: await layoutFlowchart(spec, options) };
        case 'er':       return { kind: spec.kind, scene: await layoutEr(spec, options) };
    }
}

export type DiagramScene = Awaited<ReturnType<typeof layoutOfDiagram>>;
