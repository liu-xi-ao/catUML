import { CLASS_EDGE_WIDTH, CLASS_STYLE } from '../../diagramStyles/class.ts';
import { CLASS_RELATIONS, relHeadClass, relLineClass, SOLID_HEAD_CLASS } from '../../diagramStyles/classRelations.ts';
import type { layoutClass } from '../../layout/classLayout/main.ts';
import { SvgShape } from '../SvgShape.tsx';

type Scene = Awaited<ReturnType<typeof layoutClass>>;
type Node = Scene['nodes'][number];
type Edge = Scene['relations'][number];

/** 类和接口共用分区框，行心与分隔线来自同一份布局。 */
class CompartmentBox extends SvgShape<Node> {
    constructor(node: Node) {
        const { grad, border } = node.shell.poke ? CLASS_STYLE.iface : CLASS_STYLE.cls;
        super(node, { fill: `url(#${grad.id})`, stroke: border, strokeWidth: CLASS_STYLE.border });
    }

    render() {
        const { id, index, cx, cy, shell } = this.geometry;
        const { rect, dividers, right, poke, sections, text } = shell;
        const border = this.paint.stroke;
        const dividerClass = poke ? 'xiao-iface-divider' : 'xiao-cls-divider';
        // 手改区按 height 后紧接 style="fill: 识别类框。
        const role = poke ? 'iface-box' : 'cls-box';
        const { style, ...markers } = this.paintProps('fill stroke width radius shadow');
        return <g key={index} className="node default" id={`xiao-cls-classId-${id}-${index}`} transform={`translate(${cx}, ${cy})`}>
            {this.defs()}
            <rect {...rect} style={style} {...markers} data-paint-role={role}/>
            {dividers.map(y => <line key={y} className={dividerClass} x1={rect.x} y1={y} x2={right} y2={y}
                style={{ stroke: border, strokeWidth: CLASS_STYLE.thin }} data-paint="stroke" data-paint-role={role}/>)}
            <g className="label-group text">
                {poke && <>
                    <circle className="xiao-iface-poke" cx={poke.cx} cy={poke.cy} r={poke.r}
                        style={{ fill: 'none', stroke: border, strokeWidth: 1 }} data-paint="stroke"/>
                    <line className="xiao-iface-poke" x1={poke.x1} y1={poke.cy} x2={poke.x2} y2={poke.cy}
                        style={{ stroke: border, strokeWidth: 1 }} data-paint="stroke"/>
                </>}
                {/* 只让字形响应指针，空白处仍能选中框。 */}
                <foreignObject {...rect} pointerEvents="none">
                    <div {...{ xmlns: 'http://www.w3.org/1999/xhtml' }} style={{
                        display: 'flex', flexDirection: 'column', justifyContent: 'center', boxSizing: 'border-box',
                        width: '100%', height: '100%', pointerEvents: 'none', fontFamily: text.font.replaceAll('"', "'"),
                        fontSize: text.size, lineHeight: `${text.rowH}px`, color: '#333333',
                    }}>
                        {sections.map(({ kind, rows }) => <div key={kind} data-xiao-comp={kind} style={{
                            flex: 'none', boxSizing: 'border-box', padding: `${text.padY}px ${text.padX}px`,
                            textAlign: kind === 'name' ? 'center' : 'left',
                        }}>
                            {rows.map(({ text, y }) => <div key={y} data-xiao-row={kind} data-y={y} style={{ whiteSpace: 'nowrap' }}>
                                <span style={{ pointerEvents: 'auto' }}>{text}</span>
                            </div>)}
                        </div>)}
                    </div>
                </foreignObject>
            </g>
        </g>;
    }
}

const pathOf = (points: Edge['points']) => `M${points.map(({ x, y }) => `${x},${y}`).join('L')}`;

/** 躯干和端头用相同的关系号，分层绘制以免虚线覆盖端头或文字。 */
class Relation extends SvgShape<Edge> {
    render() {
        const { rel, kind, points, mode, isVirtual } = this.geometry;
        const { color, dash } = CLASS_RELATIONS[kind];
        return <path key={rel} d={pathOf(points)} fill="none" data-kind={kind} data-rel={rel} data-mode={mode}
            className={relLineClass(kind)} stroke={color} strokeWidth={CLASS_EDGE_WIDTH}
            strokeDasharray={dash ? '2 2' : undefined} data-virtual={isVirtual || undefined} {...this.paintProps('stroke width dash')}/>;
    }

    renderEnds() {
        const { rel, kind, ends } = this.geometry;
        const { color } = CLASS_RELATIONS[kind];
        return ends.map(({ what, points }) => {
            const open = what === 'open-arrow', solid = what === 'solid-diamond';
            const suffix = open ? '' : solid ? ` ${SOLID_HEAD_CLASS}` : ' xiao-hollow';
            return <path key={`${rel}-${what}`} className={relHeadClass(kind) + suffix} d={pathOf(points) + (open ? '' : 'Z')}
                fill={open ? 'none' : solid ? color : '#FFFFFF'} stroke={color} strokeWidth={CLASS_EDGE_WIDTH} data-rel={rel}
                data-paint={solid ? 'fill stroke width' : 'stroke width'}/>;
        });
    }

    renderLabels() {
        const { rel, labels } = this.geometry;
        return labels.map(({ role, x, y, anchor, value }, i) => <text key={`${rel}-${i}`} className={`xiao-rel-${role}`}
            x={x} y={y} textAnchor={anchor} fontSize="12" fill="#333333" paintOrder="stroke" stroke="#FFFFFF"
            strokeWidth="3" strokeLinejoin="round">{value}</text>);
    }
}

/** @param scene 已完成走线的类图 @returns 按类框、关系线、端头、文字叠放的 SVG */
export function classDiagram({ width, height, routing, nodes, relations }: Scene) {
    const edges = relations.map(edge => new Relation(edge));
    return <svg xmlns="http://www.w3.org/2000/svg" width={width} height={height} viewBox={`0 0 ${width} ${height}`}
        className="classDiagram" data-routing={routing}>
        <defs>{[CLASS_STYLE.cls.grad, CLASS_STYLE.iface.grad].map(({ id, from, to }) =>
            <linearGradient key={id} id={id} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" stopColor={from}/><stop offset="1" stopColor={to}/>
            </linearGradient>)}</defs>
        {nodes.map(node => new CompartmentBox(node).render())}
        {edges.map(edge => edge.render())}
        {edges.flatMap(edge => edge.renderEnds())}
        {edges.flatMap(edge => edge.renderLabels())}
    </svg>;
}
