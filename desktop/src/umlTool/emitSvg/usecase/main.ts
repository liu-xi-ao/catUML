import { renderToStaticMarkup } from 'react-dom/server';
import { DIAGRAM_FONT, TITLE_FONT } from '../../constants.ts';
import { afterSvgOpen, svgId } from '../svgTags.ts';
import type { layoutUseCase } from '../../layout/usecaseLayout/main.ts';
import { useCaseSvg } from './shapes.tsx';

/** @param scene 两种布局共享的场景 @returns 保留样式与手改标记的 SVG */
export function emitUseCaseSvg(scene: Awaited<ReturnType<typeof layoutUseCase>>): string {
    return withUsecaseRules(renderToStaticMarkup(useCaseSvg(scene)));
}

/** 用例与 ER 共用图内字体规则，标题单独使用标题字体。 */
export function withUsecaseRules(svg: string): string {
    const id = svgId(svg);
    if (!id) return svg;
    const rule = `<style>#${id} text{font-family:${DIAGRAM_FONT} !important}` +
        `#${id} .label{font-family:${DIAGRAM_FONT} !important}` +
        `#${id} .xiao-title text{font-family:${TITLE_FONT} !important}</style>`;
    return afterSvgOpen(svg, rule);
}
