import { renderToStaticMarkup } from 'react-dom/server';
import type { layoutClass } from '../../layout/classLayout/main.ts';
import { classDiagram } from './shapes.tsx';

/** 手改区按自闭合 path 抽取关系，保留原有 SVG 格式。 */
export function emitClassSvg(scene: Awaited<ReturnType<typeof layoutClass>>): string {
    return renderToStaticMarkup(classDiagram(scene)).replaceAll('></path>', '/>');
}
