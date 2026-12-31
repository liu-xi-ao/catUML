import { Fragment } from 'react';
import { ACTOR_STICK_PATH } from '../../constants.ts';
import { USECASE_ACTOR_INK, USECASE_FRAME, USECASE_GRADIENT, USECASE_GRADIENT_EL, USECASE_STROKE } from '../../diagramStyles/usecase.ts';
import { round } from '../../layout/shared.ts';
import type { layoutUseCase } from '../../layout/usecaseLayout/main.ts';
import { Ellipse, SvgShape } from '../SvgShape.tsx';

type Scene = Awaited<ReturnType<typeof layoutUseCase>>;
type Edge = Scene['edges'][number];

function point({ x, y }: { x: number; y: number }) {
    return `${round(x)},${round(y)}`;
}

class SystemFrame extends SvgShape<NonNullable<Scene['frame']>> {
    render() {
        const { x, y, width, height } = this.geometry;
        return <rect className="xiao-uc-frame" data-paint-role="uc-frame" {...this.paintProps('stroke width dash radius')} x={round(x)} y={round(y)} width={round(width)} height={round(height)}
            rx={USECASE_FRAME.radius} fill="none" stroke={USECASE_FRAME.stroke} strokeWidth={USECASE_FRAME.width}/>;
    }
}

/** 遮挡椭圆留在节点组外；手改依靠组内火柴人和文字辨认参与者。 */
class Actor extends SvgShape<Scene['actors'][number]> {
    render() {
        const { id, x, y, rx, ry, drop, label, size } = this.geometry;
        return <Fragment key={id}>
            <ellipse data-node={id} className="xiao-actor-mask xiao-hollow" cx={round(x)} cy={round(y)} rx={rx} ry={ry}
                style={{ fill: '#ffffff !important', stroke: 'none !important' }}/>
            <g data-node={id} style={{ cursor: 'grab' }} transform={`translate(${point(this.geometry)})`}>
                <path className="basic label-container usecase-actor-stick" data-paint-role="actor" {...this.paintProps()} d={ACTOR_STICK_PATH}/>
                <g className="label" transform={`translate(0, ${drop})`} data-paint-role="uc-text">
                    <text textAnchor="middle" fontSize={size} fill="#333">{label}</text>
                </g>
            </g>
        </Fragment>;
    }
}

class UseCase extends SvgShape<Scene['useCases'][number]> {
    render() {
        const { id, rx, ry, lines, size } = this.geometry;
        const label = <g className="label" data-paint-role="uc-text"><text textAnchor="middle" fontSize={size} fill="#333">
            {lines.map(({ line, y }, i) => <tspan key={i} x="0" y={round(y)}>{line}</tspan>)}
        </text></g>;
        const ellipse = new Ellipse({ role: 'uc-ellipse', rx: round(rx), ry: round(ry), label }, {
            fill: `url(#${USECASE_GRADIENT.id})`, stroke: USECASE_STROKE, strokeWidth: 1, ...this.paint,
        });
        return <g key={id} data-node={id} style={{ cursor: 'grab' }} transform={`translate(${point(this.geometry)})`}>
            {ellipse.render()}
        </g>;
    }
}

/** 手改按顺序读四个端点属性，虚实和泛化另外留标记，不依赖用户选的线型。 */
class Relation extends SvgShape<Edge> {
    render() {
        const { a, b, kind, tag } = this.geometry;
        return <>
            <line x1={round(a.x)} y1={round(a.y)} x2={round(b.x)} y2={round(b.y)} stroke="#333333" strokeWidth="1.4"
                className={`edge-thickness-normal edge-pattern-${tag ? 'dashed' : 'solid'}`} data-paint-role="edge" {...this.paintProps('stroke width dash shadow')}
                strokeDasharray={tag ? '2 2' : undefined} data-kind={kind === 'generalize' ? kind : undefined}/>
            {tag && <g className="edgeLabel" transform={`translate(${point(tag)}) rotate(${round(tag.deg)})`} data-paint-role="edge-label">
                <text y={tag.drop} textAnchor="middle" fontSize={tag.size} fill="#333">{tag.label}</text>
            </g>}
        </>;
    }
}

class ArrowHead extends SvgShape<Edge> {
    render() {
        const { head, kind } = this.geometry;
        if (!head) return null;
        const d = `M ${point(head.tip)} L ${point(head.left)} L ${point(head.right)} z`;
        return kind === 'generalize'
            ? <path d={d} fill="#FFFFFF" stroke="#333333" strokeWidth="1" className="xiao-hollow" {...this.paintProps('stroke width')}/>
            : <path d={d} fill="#333333" {...this.paintProps('fill')}/>;
    }
}

/** 关系线在节点底下，箭头在最上层，避免被参与者遮挡椭圆盖住。 */
export function useCaseSvg({ rootId, dataDiagram, view, frame, edges, actors, useCases }: Scene) {
    const { x, y, w, h } = view;
    return <svg id={rootId} xmlns="http://www.w3.org/2000/svg" data-diagram={dataDiagram} viewBox={[x, y, w, h].map(round).join(' ')}>
        <defs dangerouslySetInnerHTML={{ __html: USECASE_GRADIENT_EL }}/>
        {frame && new SystemFrame(frame).render()}
        {edges.map((edge, i) => <Fragment key={i}>{new Relation(edge).render()}</Fragment>)}
        {actors.map(actor => new Actor(actor, { ...USECASE_ACTOR_INK, strokeWidth: 2 }).render())}
        {useCases.map(node => new UseCase(node).render())}
        {edges.map((edge, i) => <Fragment key={i}>{new ArrowHead(edge).render()}</Fragment>)}
    </svg>;
}
