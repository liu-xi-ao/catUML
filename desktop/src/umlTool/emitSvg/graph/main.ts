import type { ActPoint } from '../../diagramStyles/act.ts';
import { ACTIVITY_CSS, ACTIVITY_DEFS, ACTIVITY_INK, ACTIVITY_LANE_BAR, ACTIVITY_LANE_INK, ACTIVITY_LINE } from '../../diagramStyles/activity.ts';
import { FLOWCHART_CSS, FLOWCHART_DEFS } from '../../diagramStyles/flowchart.ts';
import type { GraphScene } from '../../layout/activityLayout/graph.ts';
import { type ActLane, type branchLabel, LABEL, LANE_TAB, round } from '../../layout/activityLayout/utils.ts';
import { HEAD } from '../../routing/geometry.ts';
import { graphNodesSvg } from './nodes.tsx';

/** 属性值和正文共用的 XML 转义，手改热区也使用这份。 */
export function escapeXml(text: string): string {
    return text.replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[ch]!));
}

/** 手改按首个矩形读取泳道位置，深浅道共用同一角色。 */
export function laneSvg(lane: ActLane, x: number, w: number, h: number, dark: boolean): string {
    const id = escapeXml(lane.id);
    return `<g data-lane="${id}">`
        + `<rect x="${round(x)}" y="0" width="${round(w)}" height="${round(h)}" data-lane-body="${dark ? 'dark' : 'light'}" `
        + `fill="${dark ? '#F4FBFF' : '#FFFFFF'}" stroke="${ACTIVITY_LANE_INK}" data-paint="fill stroke width"/>`
        + `<rect x="${round(x)}" y="0" width="${round(w)}" height="${LANE_TAB}" fill="${ACTIVITY_LANE_BAR}" stroke="${ACTIVITY_LANE_INK}" data-paint="fill stroke width"/>`
        + `<text data-lane-name="${id}" x="${round(x + w / 2)}" y="${LANE_TAB / 2 + 5}" text-anchor="middle" `
        + `font-size="14" font-weight="bold" fill="${ACTIVITY_INK}">${escapeXml(lane.name)}</text></g>`;
}

/** 手改通过 data-edge 和两端节点 id 直接还原走线。 */
export function lineSvg(path: ActPoint[], owner: number, from: string, to: string): string {
    return `<path data-edge="${owner}" d="M${path.map(point => `${round(point.x)},${round(point.y)}`).join('L')}" `
        + `fill="none" stroke="${ACTIVITY_LINE}" stroke-width="1" data-paint="stroke width dash" data-from="${escapeXml(from)}" data-to="${escapeXml(to)}"/>`;
}

/** 同一落点的箭尖去重，不单独归属某条线。 */
export function headTriangle(tip: ActPoint, ux: number, uy: number): string {
    const bx = tip.x - ux * HEAD.len, by = tip.y - uy * HEAD.len;
    const nx = -uy * HEAD.half, ny = ux * HEAD.half;
    return `<path d="M${round(tip.x)},${round(tip.y)}L${round(bx + nx)},${round(by + ny)}`
        + `L${round(bx - nx)},${round(by - ny)}Z" fill="${ACTIVITY_LINE}" data-paint="fill"/>`;
}

/** 手改偏移紧跟 data-edge，文字位置由布局决定。 */
export function branchSvg({ x, y, text }: ReturnType<typeof branchLabel>, owner: number, shift?: ActPoint | null): string {
    const offset = shift ? ` data-shift="${round(shift.x)},${round(shift.y)}"` : '';
    return `<text data-edge="${owner}"${offset} class="xiao-halo" x="${x}" y="${y}" text-anchor="middle" font-size="${LABEL.size}" `
        + `fill="${ACTIVITY_INK}" paint-order="stroke" stroke="#ffffff" stroke-width="${LABEL.halo}" `
        + `stroke-linejoin="round">${escapeXml(text)}</text>`;
}

/** @param scene 最终几何 @returns 按泳道、线、节点、箭头、标签顺序装配的 SVG */
export function emitGraphSvg(scene: GraphScene): string {
    const { diagram, routes, width, height } = scene;
    const defs = diagram === 'flowchart' ? FLOWCHART_DEFS + FLOWCHART_CSS : ACTIVITY_DEFS + ACTIVITY_CSS;
    const lanes = scene.lanes.map(({ lane, x, w, h }, i) => laneSvg(lane, x, w, h, i % 2 !== 0));
    const heads = new Set<string>();
    const lines: string[] = [], labels: string[] = [];
    for (const { points, owner, from, to, arrow, label } of routes) {
        lines.push(lineSvg(points, owner, from.id, to.id));
        heads.add(headTriangle(arrow.at, arrow.ux, arrow.uy));
        if (label) labels.push(branchSvg(label, owner));
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${round(width)} ${round(height)}" `
        + `data-diagram="${diagram}" data-canvas="${round(width)},${round(height)}">`
        + `${defs}${lanes.join('')}${lines.join('')}${graphNodesSvg(scene)}${[...heads].join('')}${labels.join('')}</svg>`;
}
