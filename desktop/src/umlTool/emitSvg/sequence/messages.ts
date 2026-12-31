import { arrow, messageInk } from '../../diagramStyles/sequence.ts';
import type { LabeledMessage } from '../../layout/sequenceLayout/messages.ts';
import { esc, escAttr as attr } from '../../svgEscape.ts';
import { SvgShape } from '../SvgShape.tsx';

/** 消息线与文字分层落笔，保留手改区按消息编号和端点定位的记号。 */
export class Message extends SvgShape<LabeledMessage> {
    static markers(id: string): string {
        const attrs = `refY="${arrow.base / 2}" markerWidth="${arrow.height + 1}" markerHeight="${arrow.base + 2}"`;
        const markers = Object.entries(arrow.heads).map(([kind, { d, refX, paint }]) => {
            const ink = paint ? `fill="none" stroke="#333" style="${paint}"` : 'fill="#333"';
            return `<marker id="${attr(id)}-${kind}" refX="${refX}" ${attrs} orient="auto" markerUnits="userSpaceOnUse">` +
                `<path d="${d}" ${ink}></path></marker>`;
        });
        return `<defs>${markers.join('')}</defs>`;
    }

    renderLine(id: string): string {
        const { step, x1, x2, y, fold } = this.geometry;
        const back = step.kind === 'return';
        const marker = step.kind === 'sync' ? 'arrowhead' : 'filled-head';
        const dash = back ? 'stroke-dasharray: 3, 3;' : '';
        const ink = `stroke:${messageInk.stroke} !important;stroke-width:${messageInk.width} !important`;
        const quiet = step.quiet ? ' data-quiet="1"' : '';
        const common = `class="messageLine${back ? 1 : 0}" data-et="message" data-id="${attr(step.id)}" ` +
            `data-from="${attr(step.from)}" data-to="${attr(step.to)}" stroke-width="2" ` +
            `marker-end="url(#${attr(id)}-${marker})"${back ? '' : quiet} style="${dash}${ink}"${back ? quiet : ''}`;
        return fold
            ? `<path d="M ${x1} ${y} H ${fold.x} V ${fold.y} H ${x1}" fill="none" ${common}></path>`
            : `<line x1="${x1}" y1="${y}" x2="${x2}" y2="${y}" ${common}></line>`;
    }

    renderLabel(): string {
        const { step, labelX, labelY, rows } = this.geometry;
        const text = `<text x="${labelX}" y="${labelY}" class="messageText" data-et="message-text" data-id="${attr(step.id)}"`;
        if (!rows) return `${text} dy="1em" text-anchor="middle">${esc(step.text)}</text>`;

        const lift = (rows.length - 1) / 2;
        const spans = rows.map((row, i) => `<tspan x="${labelX}" dy="${i === 0 ? -lift : 1}em">${esc(row)}</tspan>`);
        return `${text} dy="0" text-anchor="start">${spans.join('')}</text>`;
    }
}
