import { activationInk } from '../../diagramStyles/sequence.ts';
import type { SeqActivation } from '../../editor/sequenceEditor.ts';
import { round } from '../../layout/shared.ts';
import { escAttr } from '../../svgEscape.ts';
import { SvgShape } from '../SvgShape.tsx';

/** 自动与手工激活条共用几何和墨色，只有手工条需要记录归属。 */
export class Activation extends SvgShape<{ x: number; y: number; h: number; owner?: SeqActivation }> {
    render(id: string): string {
        const { x, y, h, owner } = this.geometry;
        const mark = owner ? ` data-et="activation" data-id="${escAttr(owner.id)}" data-seq-owner="${escAttr(owner.participant)}"` : '';
        const { width, stroke, strokeWidth } = activationInk;
        const ink = `fill:url(#${id}-activation-fill) !important;stroke:${stroke} !important;stroke-width:${strokeWidth} !important`;
        return `<rect${mark} x="${round(x - width / 2 + (owner?.offset ?? 0))}" y="${round(y)}" ` +
            `width="${width}" height="${round(h)}" style="${ink}"></rect>`;
    }
}
