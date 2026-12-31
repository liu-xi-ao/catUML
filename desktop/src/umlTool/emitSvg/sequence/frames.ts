import { fragmentInk } from '../../diagramStyles/sequence.ts';
import type { PlacedFragment } from '../../layout/sequenceLayout/main.ts';
import { esc, escAttr } from '../../svgEscape.ts';
import { FREE_LABEL_HEIGHT } from '../../layout/sequenceLayout/frames.ts';
import { round } from '../../layout/shared.ts';
import type { SeqFreeFrame } from '../../editor/sequenceEditor.ts';
import { SvgShape } from '../SvgShape.tsx';

const fragment = { titleGap: 8, labelWidth: 50, labelCut: 7 };

function line(x1: number, y1: number, x2: number, y2: number) {
    return `<line class="loopLine" x1="${round(x1)}" y1="${round(y1)}" x2="${round(x2)}" y2="${round(y2)}" style="${fragmentInk.frame}"></line>`;
}

/** 手改区按上、右、下、左依次读四边。 */
function outline(left: number, top: number, right: number, bottom: number) {
    return line(left, top, right, top) + line(right, top, right, bottom)
        + line(left, bottom, right, bottom) + line(left, top, left, bottom);
}

/** 手改区按上、右、下、左识别四边，其后才是分界线、角标和各段条件。 */
export class Fragment extends SvgShape<PlacedFragment & { sectionLeft: number }> {
    render(): string {
        const { left, right, top, bottom, sections, step, sectionLeft } = this.geometry;
        const separators = sections.map(({ sepY }) => sepY === null ? '' : line(left, sepY, right, sepY)).join('');
        const w = fragment.labelWidth, h = 35, cut = fragment.labelCut;
        const corner = Math.round((left + w - cut * 1.2) * 10) / 10;
        const card = `<polygon class="labelBox xiao-hollow" points="${left},${top} ${left + w},${top} ` +
            `${left + w},${top + h - cut} ${corner},${top + h} ${left},${top + h}" style="${fragmentInk.card}"></polygon>` +
            `<text class="labelText" x="${left + w / 2}" y="${top + 20}" text-anchor="middle" ` +
            `dominant-baseline="middle" alignment-baseline="middle">${esc(step.keyword ?? step.fragment)}</text>`;
        const titles = sections.map(({ label, sepY }) => {
            if (label === null) return '';
            const x = (sepY === null ? left + w : sectionLeft) + fragment.titleGap;
            const name = sepY === null ? 'loopText' : 'sectionTitle';
            const title = label.startsWith('[') && label.endsWith(']') ? label.slice(1, -1) : label;
            return `<text class="${name}" x="${x}" y="${(sepY ?? top) + 20}" text-anchor="start" ` +
                `style="text-anchor:start !important"><tspan x="${x}">${esc(title)}</tspan></text>`;
        }).join('');
        return `<g data-et="control-structure" data-id="${escAttr(step.id)}">` +
            outline(left, top, right, bottom) + separators + card + titles + '</g>';
    }
}

export class FragmentBackground extends SvgShape<PlacedFragment> {
    render(): string {
        const { step, left, top, right, bottom } = this.geometry;
        const fill = step.sections[0]?.label || 'rgba(200,200,255,0.28)';
        return `<rect class="rect" data-et="control-structure" data-id="${escAttr(step.id)}" x="${left}" y="${top}" ` +
            `width="${right - left}" height="${bottom - top}" fill="${escAttr(fill)}" style="${fragmentInk.frame}"></rect>`;
    }
}

/** 手画框不参与自动步序；角标和标题随框一起移动。 */
export class FreeFrame extends SvgShape<SeqFreeFrame> {
    render() {
        const one = this.geometry;
        const left = Math.min(one.x1, one.x2), right = Math.max(one.x1, one.x2);
        const top = Math.min(one.y1, one.y2), bottom = Math.max(one.y1, one.y2);
        const w = fragment.labelWidth, h = FREE_LABEL_HEIGHT, cut = fragment.labelCut;
        const empty = one.lines?.length ? '' : ' data-seq-free-empty="1"';
        return `<g data-et="free-frame" data-id="${escAttr(one.id)}"${empty}>`
            + outline(left, top, right, bottom)
            + `<polygon class="labelBox xiao-hollow" points="${round(left)},${round(top)} ${round(left + w)},${round(top)} `
            + `${round(left + w)},${round(top + h - cut)} ${round(left + w - cut * 1.2)},${round(top + h)} `
            + `${round(left)},${round(top + h)}" style="fill:#FFFFFF !important;${fragmentInk.card}"></polygon>`
            + `<text class="labelText" x="${round(left + w / 2)}" y="${round(top + h / 2)}" `
            + `text-anchor="middle" dominant-baseline="middle" alignment-baseline="middle">opt</text>`
            + `<text class="loopText" x="${round(left + w + fragment.titleGap)}" y="${round(top + h / 2)}" `
            + `text-anchor="start" dominant-baseline="middle" alignment-baseline="middle">${esc(one.title)}</text></g>`;
    }
}
