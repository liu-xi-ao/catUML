import { ACTOR_STICK_PATH, MAN_FEET_PER_R } from '../../constants.ts';
import { arrow, iconInk, lifelineInk, participantInk } from '../../diagramStyles/sequence.ts';
import { ACTOR_R, type layoutSequence } from '../../layout/sequenceLayout/main.ts';
import { round } from '../../layout/shared.ts';
import { esc, escAttr } from '../../svgEscape.ts';
import { SvgShape } from '../SvgShape.tsx';

const actor = { top: -35, span: 63 };
const inset = 4;
const icon = {
    shape: 'xiao-robustness', radius: 24, centerDrop: 42, textGap: 14, lineStep: 16,
    barGap: 5, barSpan: 0.8, arrowAngle: 45, arrowScale: 0.8,
};

type Head = Awaited<ReturnType<typeof layoutSequence>>['heads'][number];
type ObjectHead = Exclude<Head, { kind: 'actor' }>;

/** 火柴人和图标按同一个取整后的变换对齐。 */
function stickPlacement(radius: number) {
    const scale = round(radius * (1 + MAN_FEET_PER_R) / actor.span);
    const y = round(-actor.top * scale);
    return { scale, y, center: y + (actor.top + actor.span / 2) * scale };
}

/** 图标共用圆身，另画边界的 T、实体的底线或控制的切向箭头。 */
function robustnessGlyph({ kind, cx }: ObjectHead, cy: number): string {
    const r = icon.radius;
    const bowl = `<circle class="${icon.shape}" cx="${round(cx)}" cy="${round(cy)}" ` +
        `r="${r}" style="${iconInk.bowl}"></circle>`;
    const path = `<path class="${icon.shape}" style="${iconInk.line}" `;
    if (kind === 'boundary') {
        const bar = round(cx - r - icon.barGap), half = round(r * icon.barSpan);
        return bowl + path + `d="M ${bar} ${round(cy - half)} V ${round(cy + half)} ` +
            `M ${bar} ${round(cy)} H ${round(cx - r)}"></path>`;
    }
    if (kind === 'entity') {
        return bowl + path + `d="M ${round(cx - r)} ${round(cy + r)} H ${round(cx + r)}"></path>`;
    }

    const angle = icon.arrowAngle * Math.PI / 180;
    const x = round(cx + r * Math.cos(angle)), y = round(cy - r * Math.sin(angle));
    return bowl + path + `transform="translate(${x} ${y}) rotate(${-icon.arrowAngle - 90}) scale(${icon.arrowScale}) ` +
        `translate(${-arrow.height / 2} ${-arrow.base / 2})" d="${arrow.open}"></path>`;
}

/** 布局已按呈现档给出最终高度，方框只需左右内收。 */
function objectBox(head: ObjectHead, id: string): string {
    const { stroke, width } = participantInk.box;
    const ink = `fill:url(#${id}-actor-fill) !important;stroke:${stroke} !important;stroke-width:${width} !important`;
    return `<rect class="actor actor-top" name="${escAttr(head.id)}" x="${head.left + inset}" y="0" ` +
        `width="${head.width - 2 * inset}" height="${head.height}" fill="#eaeaea" stroke="#666" style="${ink}"></rect>`;
}

/** 头牌保留手改区使用的组、标签和归属记号。 */
export class Participant extends SvgShape<Head> {
    render(id: string, actorPresent: boolean, bce: boolean): string {
        const head = this.geometry;
        const name = escAttr(head.id), cx = head.cx;
        if (head.kind === 'actor') {
            const { scale, y } = stickPlacement(head.radius);
            const { fill, stroke } = participantInk.actor;
            const ink = `fill:${fill} !important;stroke:${stroke} !important;stroke-width:${round(2 / scale)} !important`;
            return `<g class="actor-man actor-top" name="${name}" data-et="participant" data-type="actor" data-id="${name}">` +
                `<path class="xiao-actor-stick" transform="translate(${round(cx)} ${y}) scale(${scale})" style="${ink}" d="${ACTOR_STICK_PATH}"></path>` +
                `<text class="actor actor-man" x="${cx}" y="${head.labelY}" text-anchor="middle" ` +
                `dominant-baseline="middle" alignment-baseline="middle">${esc(head.label)}</text></g>`;
        }

        const cy = actorPresent ? stickPlacement(ACTOR_R).center : icon.centerDrop;
        const mark = bce ? ` data-robustness="${esc(head.stereo.slice(2, -2))}"` : '';
        const shape = bce ? robustnessGlyph(head, cy) : objectBox(head, id);
        const texts = [head.stereo, head.label].map((line, index) => {
            const y = bce ? cy + icon.radius + icon.textGap + index * icon.lineStep : head.height / 2;
            const dy = bce ? 0 : index === 0 ? -8 : 8;
            return `<text class="actor actor-box" x="${cx}" y="${y}" text-anchor="middle" ` +
                `dominant-baseline="central" alignment-baseline="central">` +
                `<tspan x="${cx}" dy="${dy}">${esc(line)}</tspan></text>`;
        }).join('');
        return `<g data-et="participant" data-type="${head.kind}" data-id="${name}"${mark}>${shape}${texts}</g>`;
    }
}

/** 生命线从头牌下沿起笔，长图延伸至图底。 */
export class Lifeline extends SvgShape<Head> {
    render(bottom: number): string {
        const { id, kind, cx, height } = this.geometry;
        const name = escAttr(id), ink = kind === 'actor' ? lifelineInk.actor : lifelineInk.object;
        return `<line class="actor-line 200" name="${name}" data-et="life-line" data-id="${name}" ` +
            `x1="${cx}" y1="${height}" x2="${cx}" y2="${bottom}" ` +
            `stroke-width="0.5px" stroke="#999" style="${ink}"></line>`;
    }
}
