/* 顺序图沿用严格的 SVG 字符串记号，后续 styleSequence 和手改区都按这些记号定位。 */
import type { layoutSequence } from '../../layout/sequenceLayout/main.ts';
import { round } from '../../layout/shared.ts';
import { activationInk } from '../../diagramStyles/sequence.ts';
import { fragment, lifeline } from './marks.ts';
import type { SeqActivation } from '../../editor/sequenceEditor.ts';
import { esc } from '../../svgEscape.ts';
import { SvgShape } from '../shapes.tsx';

type Scene = Awaited<ReturnType<typeof layoutSequence>>;
type Head = Scene['heads'][number];

/** 人形与对象头牌各自携带标签；人形只需圆心和半径，换装时直接替换为火柴人。 */
export class Participant extends SvgShape<Head> {
    render(): string {
        const head = this.geometry;
        const id = esc(head.id), cx = head.cx;
        if (head.kind === 'actor') {
            return `<g class="actor-man actor-top" name="${id}" data-et="participant" data-type="actor" data-id="${id}">` +
                `<circle cx="${cx}" cy="${head.radius}" r="${head.radius}"></circle>` +
                `<text class="actor actor-man" x="${cx}" y="${head.labelY}" text-anchor="middle" ` +
                `dominant-baseline="middle" alignment-baseline="middle">${esc(head.label)}</text></g>`;
        }

        const texts = [head.stereo, head.label].map((line, index) =>
            `<text class="actor actor-box" x="${cx}" y="${head.height / 2}" text-anchor="middle" ` +
            `dominant-baseline="central" alignment-baseline="central">` +
            `<tspan x="${cx}" dy="${index === 0 ? -8 : 8}">${esc(line)}</tspan></text>`).join('');
        return `<g data-et="participant" data-type="${head.kind}" data-id="${id}">` +
            `<rect class="actor actor-top" name="${id}" x="${head.left}" y="0" ` +
            `width="${head.width}" height="${head.height}" rx="6" ry="6" fill="#eaeaea" stroke="#666"></rect>` +
            texts + '</g>';
    }
}

/** 生命线与参与者同名，长图的下端由 shrinkActorBoxes 延长。 */
export class Lifeline extends SvgShape<Head> {
    render(): string {
        const { id, cx, height } = this.geometry;
        return `<line class="actor-line 200" name="${esc(id)}" data-et="life-line" data-id="${esc(id)}" ` +
            `x1="${cx}" y1="${height}" x2="${cx}" y2="${lifeline.end}" stroke-width="0.5px" stroke="#999"></line>`;
    }
}

/** 消息文字必须紧挨在对应线条之前，供自调用换行及激活条处理识别。 */
export class Message extends SvgShape<Scene['messages'][number]> {
    static markers(id: string): string {
        return '<defs>' +
            `<marker id="${id}-arrowhead" refX="0" refY="0" markerWidth="10" markerHeight="10" orient="auto">` +
            '<path d="M 0 0 L 10 5 L 0 10 z" fill="#333"></path></marker>' +
            `<marker id="${id}-filled-head" refX="0" refY="0" markerWidth="10" markerHeight="10" orient="auto">` +
            '<path d="M 0 0 L 10 5 L 0 10" fill="none" stroke="#333"></path></marker></defs>';
    }

    render(id: string): string {
        const { x1, x2, fold, y, labelX, labelY, step } = this.geometry;
        const messageId = esc(step.id);
        const label = `<text x="${labelX}" y="${labelY}" class="messageText" data-et="message-text" ` +
            `data-id="${messageId}" dy="1em" text-anchor="middle">${esc(step.text)}</text>`;
        const className = step.kind === 'return' ? 'messageLine1' : 'messageLine0';
        const marker = step.kind === 'sync' ? `${id}-arrowhead` : `${id}-filled-head`;
        const dash = step.kind === 'return' ? ' style="stroke-dasharray: 3, 3"' : '';
        const quiet = step.quiet ? ' data-quiet="1"' : '';
        const common = `class="${className}" data-et="message" data-id="${messageId}" ` +
            `data-from="${esc(step.from)}" data-to="${esc(step.to)}" ` +
            `stroke-width="2" marker-end="url(#${marker})"${dash}${quiet}`;
        const line = fold
            ? `<path d="M ${x1} ${y} H ${fold.x} V ${fold.y} H ${x1}" fill="none" ${common}></path>`
            : `<line x1="${x1}" y1="${y}" x2="${x2}" y2="${y}" ${common}></line>`;
        return label + line;
    }
}

/** 片段框按上右下左落笔，再画分界线、角标和各段条件。 */
export class Fragment extends SvgShape<Scene['fragments'][number]> {
    render(): string {
        const { left, right, top, bottom, sections, step } = this.geometry;
        const line = (x1: number, y1: number, x2: number, y2: number): string =>
            `<line class="loopLine" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"></line>`;
        const separators = sections.map(({ sepY }) => sepY === null ? '' : line(left, sepY, right, sepY)).join('');
        const w = fragment.labelWidth, h = 35, cut = fragment.labelCut;
        const corner = Math.round((left + w - cut * 1.2) * 10) / 10;
        const card = `<polygon class="labelBox" points="${left},${top} ${left + w},${top} ` +
            `${left + w},${top + h - cut} ${corner},${top + h} ${left},${top + h}"></polygon>` +
            `<text class="labelText" x="${left + w / 2}" y="${top + 20}" text-anchor="middle" ` +
            `dominant-baseline="middle" alignment-baseline="middle">${esc(step.keyword ?? step.fragment)}</text>`;
        const titles = sections.map(({ label, sepY }) => {
            if (label === null) return '';
            const x = left + fragment.titleGap + (sepY === null ? w : 0);
            const name = sepY === null ? 'loopText' : 'sectionTitle';
            return `<text class="${name}" x="${x}" y="${(sepY ?? top) + 20}" text-anchor="start">` +
                `<tspan x="${x}">${esc(label)}</tspan></text>`;
        }).join('');
        return `<g data-et="control-structure" data-id="${esc(step.id)}">` +
            line(left, top, right, top) + line(right, top, right, bottom) +
            line(left, bottom, right, bottom) + line(left, top, left, bottom) + separators + card + titles + '</g>';
    }
}

export class FragmentBackground extends SvgShape<Scene['rects'][number]> {
    render(): string {
        const { step, left, top, right, bottom } = this.geometry;
        const fill = step.sections[0]?.label || 'rgba(200,200,255,0.28)';
        return `<rect class="rect" data-et="control-structure" data-id="${esc(step.id)}" x="${left}" y="${top}" ` +
            `width="${right - left}" height="${bottom - top}" fill="${esc(fill)}"></rect>`;
    }
}

/** 自动与手工激活条共用几何和墨色，只有手工条需要记录归属。 */
export class Activation extends SvgShape<{ x: number; y: number; h: number; owner?: SeqActivation }> {
    render(id: string | null): string {
        const { x, y, h, owner } = this.geometry;
        const mark = owner ? ` data-et="activation" data-id="${esc(owner.id)}" data-seq-owner="${esc(owner.participant)}"` : '';
        const { width, stroke, strokeWidth } = activationInk;
        const fill = id ? `url(#${id}-activation-fill)` : activationInk.fill.to;
        const ink = `fill:${fill} !important;stroke:${stroke} !important;stroke-width:${strokeWidth} !important`;
        return `<rect${mark} x="${round(x - width / 2 + (owner?.offset ?? 0))}" y="${round(y)}" ` +
            `width="${width}" height="${round(h)}" style="${ink}"></rect>`;
    }
}
