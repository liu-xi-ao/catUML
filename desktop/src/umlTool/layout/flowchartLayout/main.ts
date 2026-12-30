import { flowTextOf } from '../../diagramStyles/styleDefs.ts';
import type { FlowSchema } from '../../validation/flowValidation.ts';
import { flowchartGraphOf } from '../graphFromSpec.ts';
import { defineLayout } from '../pipeline.ts';
import { graphStages, prepareGraph } from '../activityLayout/graph.ts';
import { flowSize } from './shapes.ts';

/** 与活动图共享排布和走线，只替换节点尺子、图形和配色。 */
export const layoutFlowchart = defineLayout({
    prepare: (spec: FlowSchema, { style }) => prepareGraph(flowchartGraphOf(spec), flowTextOf(style), 'flowchart', flowSize),
    ...graphStages,
});
