import { actForkOf, actTextOf } from '../../diagramStyles/styleDefs.ts';
import type { ActivitySchema } from '../../validation/activityValidation.ts';
import { activityGraphOf } from '../graphFromSpec.ts';
import { defineLayout } from '../pipeline.ts';
import { graphStages, prepareGraph } from './render.ts';
import { nodeSize, nodeSvg } from './utils.ts';

/** 先按拓扑定横竖，分叉条的实际长厚只由样式决定。 */
export const layoutActivity = defineLayout({
    prepare(spec: ActivitySchema, { style }) {
        const fork = actForkOf(style);
        return prepareGraph(activityGraphOf(spec), actTextOf(style), {
            size: (node, text, vertical) => nodeSize(node, text, vertical, fork), svg: nodeSvg,
        });
    },
    ...graphStages,
});
