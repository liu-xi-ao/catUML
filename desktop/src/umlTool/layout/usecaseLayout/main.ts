import { ucEdgeTextOf, ucTextOf } from '../../diagramStyles/styleDefs.ts';
import type { UseCaseSchema } from '../../validation/useCaseValidation.ts';
import { defineLayout, type RenderOptions } from '../pipeline.ts';
import { bandsSpecOf, useCasePartsOf } from './model.ts';
import { measureBands, placeUseCaseBands } from './usecaseBands.ts';
import { measureStress, placeUseCaseStress } from './usecaseStress.ts';
import { route, emitSvg } from './useCaseScene.ts';

export const layoutUseCase = defineLayout({ prepare, measure, place, route, emitSvg });

/** 边框型按标签排布，重名时回退到按 id 排布的力导向。 */
function prepare(spec: UseCaseSchema, { style, ucLayout }: RenderOptions) {
    const parts = useCasePartsOf(spec);
    const bands = ucLayout === 'bands' ? bandsSpecOf(parts) : undefined;
    return { parts, bands, text: ucTextOf(style), tagText: ucEdgeTextOf(style) };
}

function measure({ parts, bands, text, tagText }: ReturnType<typeof prepare>) {
    return bands ? measureBands(bands, text, tagText) : measureStress(parts, text, tagText);
}

async function place(model: ReturnType<typeof measure>) {
    return model.kind === 'bands' ? placeUseCaseBands(model) : placeUseCaseStress(model);
}
