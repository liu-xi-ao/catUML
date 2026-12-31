import { Fragment } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { layoutEr } from '../../layout/e-rLayout/main.ts';
import { round as r } from '../../layout/shared.ts';
import { ER_GRADIENT, ER_GRADIENT_EL, ER_REL_BORDER, ER_REL_GRADIENT, ER_REL_GRADIENT_DEF, ER_STROKE } from '../../diagramStyles/er.ts';
import { withUsecaseRules } from '../usecase/main.ts';
import { Diamond, Ellipse, Rectangle, SvgShape } from '../SvgShape.tsx';

type Scene = Awaited<ReturnType<typeof layoutEr>>;
let erSeq = 0;

class TaggedLine extends SvgShape<Scene['lines'][number]> {
    render(index: number, text: Scene['tagText']) {
        const { from, to, tag } = this.geometry;
        return <Fragment key={index}>
            <line x1={r(from.x)} y1={r(from.y)} x2={r(to.x)} y2={r(to.y)}
                className="edge-thickness-normal edge-pattern-solid" data-edge={index}
                data-paint-role="edge" {...this.paintProps('stroke width dash shadow')}/>
            {tag && <g className="edgeLabel" transform={`translate(${r(tag.x)},${r(tag.y)}) rotate(${r(tag.deg)})`} data-paint-role="edge-label">
                <text y="5" textAnchor="middle" fontSize={text.size} fontFamily={text.font} fill="#333333">{tag.value}</text>
            </g>}
        </Fragment>;
    }
}

/** 按形状选择模板，文字和节点共用局部坐标。 */
function shapeOf(node: Scene['nodes'][number], text: Scene['text']) {
    const rx = r(node.w / 2), ry = r(node.h / 2);
    const label = <g className="label" data-paint-role="er-text">
        <text textAnchor="middle" fontSize={text.size} fontFamily={text.font} fill="#333333">
            {node.rows.map(({ value, y }, i) => <tspan key={i} x="0" y={r(y)}>{value}</tspan>)}
        </text>
    </g>;
    const paint = { fill: `url(#${ER_GRADIENT.id})`, stroke: ER_STROKE };
    if (node.kind === 'entity') return new Rectangle({
        className: 'xiao-er-e', role: 'ent-rect', x: -rx, y: -ry, width: r(node.w), height: r(node.h), label,
    }, paint);
    if (node.kind === 'relation') return new Diamond({
        className: 'xiao-er-r', role: 'rel-diamond', points: `0,${-ry} ${rx},0 0,${ry} ${-rx},0`, label,
    }).fill(`url(#${ER_REL_GRADIENT.id})`).stroke(ER_REL_BORDER.color, ER_REL_BORDER.width);
    return new Ellipse({ className: 'xiao-er-a', role: 'attr-ellipse', rx, ry, label }, paint);
}

/** 先画连线与端标，再由节点遮挡穿入框内的线段。 */
export function emitErSvg({ nodes, lines, centers, text, tagText, view }: Scene): string {
    const svg = <svg id={`xiao-er-${++erSeq}`} xmlns="http://www.w3.org/2000/svg" data-diagram="er"
        viewBox={`${r(view.x)} ${r(view.y)} ${r(view.w)} ${r(view.h)}`}>
        <defs dangerouslySetInnerHTML={{ __html: ER_GRADIENT_EL + ER_REL_GRADIENT_DEF }}/>
        {lines.map((line, i) => new TaggedLine(line).stroke('#333333', 1.4).render(i, tagText))}
        {nodes.map(node => {
            const { x, y } = centers.get(node.id)!;
            return <g key={node.id} data-node={node.id} style={{ cursor: 'grab' }} transform={`translate(${r(x)},${r(y)})`}>
                {shapeOf(node, text).render()}
            </g>;
        })}
    </svg>;
    return withUsecaseRules(renderToStaticMarkup(svg));
}
