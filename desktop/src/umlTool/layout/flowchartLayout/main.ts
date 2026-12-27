import { FLOWCHART_CSS, FLOWCHART_DEFS } from '../../diagramStyles/flowchart.ts';
import { flowTextOf } from '../../diagramStyles/styleDefs.ts';
import type { FlowSchema } from '../../validation/flowValidation.ts';
import { flowchartGraphOf } from '../graphFromSpec.ts';
import { defineLayout } from '../pipeline.ts';
import { graphStages, prepareGraph } from '../activityLayout/render.ts';
import { flowNodeSvg, flowSize } from './shapes.ts';

/** 与活动图共享排布和走线，只替换节点尺子、图形和配色。 */
export const layoutFlowchart = defineLayout({
    prepare: (spec: FlowSchema, { style }) => prepareGraph(flowchartGraphOf(spec), flowTextOf(style), {
        size: flowSize, svg: flowNodeSvg, diagram: 'flowchart', defs: FLOWCHART_DEFS, css: FLOWCHART_CSS,
    }),
    ...graphStages,
});
