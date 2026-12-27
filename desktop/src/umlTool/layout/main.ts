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
 * @returns 尚未添加标题的 SVG
 */
export function layoutOfDiagram(spec: DiagramSpec, options: RenderOptions): Promise<string> {
    switch (spec.kind) {
        case 'class':    return layoutClass(spec, options);
        case 'sequence': return layoutSequence(spec, options);
        case 'usecase':  return layoutUseCase(spec, options);
        case 'activity': return layoutActivity(spec, options);
        case 'flow':     return layoutFlowchart(spec, options);
        case 'er':       return layoutEr(spec, options);
    }
}
