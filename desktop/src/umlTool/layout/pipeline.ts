import type { StyleValues } from '../diagramStyles/styleDefs.ts';
import type { DiagramSpec } from '../validation/validation.ts';

export type RenderOptions = {
    style: StyleValues;
    ucLayout?: 'stress' | 'bands';
    routing?: 'elk' | 'own';
};

/** 统一阶段，不统一各图种的中间模型。布局引擎可以随坐标交回候选路径。 */
type LayoutStages<S, Model, Measured, Placed, Scene> = {
    prepare: (spec: S, options: RenderOptions) => Model;
    measure: (model: Model) => Measured;
    place: (measured: Measured) => Placed | Promise<Placed>;
    route: (placed: Placed) => Scene;
    emitSvg: (scene: Scene) => string;
};

/** @param stages 图种的五个阶段 @returns 从已校验图源到无标题 SVG 的布局入口 */
export function defineLayout<S extends DiagramSpec, Model, Measured, Placed, Scene>(
    stages: LayoutStages<S, Model, Measured, Placed, Scene>,
) {
    return async (spec: S, options: RenderOptions): Promise<string> => {
        const model = stages.prepare(spec, options);
        const measured = stages.measure(model);
        const placed = await stages.place(measured);
        const scene = stages.route(placed);
        return stages.emitSvg(scene);
    };
}
