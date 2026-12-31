import type { DiagramScene } from '../layout/main.ts';
import { emitClassSvg } from './class/main.ts';
import { emitSequenceSvg } from './sequence/main.ts';
import { emitUseCaseSvg } from './usecase/main.ts';
import { emitGraphSvg } from './graph/main.ts';
import { emitErSvg } from './er/main.tsx';

/** 按场景类型装配无标题 SVG，活动图和流程图共用图层顺序。 */
export function emitSvg(layout: DiagramScene): string {
    switch (layout.kind) {
        case 'class': return emitClassSvg(layout.scene);
        case 'sequence': return emitSequenceSvg(layout.scene);
        case 'usecase': return emitUseCaseSvg(layout.scene);
        case 'activity':
        case 'flow': return emitGraphSvg(layout.scene);
        case 'er': return emitErSvg(layout.scene);
    }
}
