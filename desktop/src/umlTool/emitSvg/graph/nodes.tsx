import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Diamond, Rectangle, SvgShape } from '../SvgShape.tsx';
import type { ActNode, ActPoint } from '../../diagramStyles/act.ts';
import { ACTIVITY_INK, ACTIVITY_PAINT, ACTIVITY_RING } from '../../diagramStyles/activity.ts';
import { FLOWCHART_INK, FLOWCHART_PAINT, FLOWCHART_START_PAINT } from '../../diagramStyles/flowchart.ts';
import type { GraphScene } from '../../layout/activityLayout/graph.ts';
import { ACT_TEXT, type ActText, BOX, DOT, nodeRows, round } from '../../layout/activityLayout/utils.ts';
import { SLANT } from '../../layout/flowchartLayout/shapes.ts';

type Size = { w: number; h: number };
type Rows = ReturnType<typeof nodeRows>;

class Parallelogram extends SvgShape<{ points: string; label: ReactNode }> {
    render() {
        const { points, label } = this.geometry;
        return <>{this.defs()}<polygon points={points} data-paint-role="io" {...this.paintProps()} />{label}</>;
    }
}

class StartDot extends SvgShape<ActPoint> {
    render() {
        const { x, y } = this.geometry;
        return <>{this.defs()}<circle cx={round(x)} cy={round(y)} r={DOT.init} data-paint-role="initial" {...this.paintProps()} /></>;
    }
}

class EndDot extends SvgShape<ActPoint> {
    render() {
        const cx = round(this.geometry.x), cy = round(this.geometry.y);
        return <>{this.defs()}
            <circle className="xiao-hollow" cx={cx} cy={cy} r={DOT.outer} data-paint="stroke width" style={ACTIVITY_RING.outer} />
            <circle cx={cx} cy={cy} r={DOT.inner} {...this.paintProps('fill')} />
        </>;
    }
}

/** 框内文字随形状绘制；泳道图判断节点无字，流程图判断节点有字。 */
function shapeOf(kind: ActNode['kind'], at: ActPoint, box: Size, flow: boolean, label: ReactNode) {
    const hw = box.w / 2, hh = box.h / 2;
    const x = round(at.x - hw), y = round(at.y - hh), right = round(at.x + hw), bottom = round(at.y + hh);
    switch (kind) {
        case 'initial': return new StartDot(at, flow ? FLOWCHART_START_PAINT : ACTIVITY_PAINT.initial).render();
        case 'final': return new EndDot(at, ACTIVITY_RING.inner).render();
        case 'fork':
            return <rect className="xiao-fork-bar" x={x} y={y} width={round(box.w)} height={round(box.h)}
                fill="#0080C0" color="#0080C0" stroke="currentColor" strokeWidth={0} data-paint="fill stroke width shadow" />;
        case 'decision': {
            const points = `${round(at.x)},${y} ${right},${round(at.y)} ${round(at.x)},${bottom} ${x},${round(at.y)}`;
            return new Diamond({ points, role: 'decision', label: flow ? label : null }, flow ? FLOWCHART_PAINT.decision : ACTIVITY_PAINT.decision).render();
        }
        case 'io': {
            const points = `${round(at.x - hw + hh * SLANT)},${y} ${right},${y} ${round(at.x + hw - hh * SLANT)},${bottom} ${x},${bottom}`;
            return new Parallelogram({ points, label }, FLOWCHART_PAINT.io).render();
        }
        default: {
            const rx = kind === 'terminator' ? round(hh) : BOX.radius;
            const paint = kind === 'action' ? ACTIVITY_PAINT.action : FLOWCHART_PAINT[kind];
            const role = kind === 'action' ? 'act-box' : kind === 'process' ? 'process' : undefined;
            return new Rectangle({ x, y, width: box.w, height: box.h, rx, label, role }, paint).render();
        }
    }
}

/** 手改按固定属性序提取节点，形状和文字不再套子组。 */
function graphNode(node: ActNode, at: ActPoint, box: Size, flow: boolean, text: ActText, rows: Rows) {
    const role = flow ? { 'data-flow-text': '1' } : { 'data-act-text': '1' };
    const label = rows.map(({ line, x, y }, i) => <text key={i} {...role} x={x} y={y} textAnchor="middle"
        fontSize={text.size} fontFamily={text.font} fill={flow ? FLOWCHART_INK : ACTIVITY_INK}>{line}</text>);
    return <g key={node.id} data-node={node.id} data-kind={node.kind} data-lane={node.lane} data-at={`${round(at.x)},${round(at.y)}`}>
        {shapeOf(node.kind, at, box, flow, label)}
    </g>;
}

/** React 的数字实体统一为手改识别的 XML 实体。 */
function serialize(nodes: ReactNode) {
    return renderToStaticMarkup(nodes).replaceAll('&#x27;', '&apos;');
}

export function graphNodesSvg({ nodes, diagram, text }: GraphScene) {
    return serialize(nodes.map(node => graphNode(node, node.center, node.box, diagram === 'flowchart', text, node.rows)));
}

/** 手改时只更新框内文字的位置，不重新分配全图坐标。 */
export function nodeSvg(node: ActNode, at: ActPoint, box: Size, flow: boolean, text = ACT_TEXT) {
    return serialize(graphNode(node, at, box, flow, text, nodeRows(node, at, text)));
}
