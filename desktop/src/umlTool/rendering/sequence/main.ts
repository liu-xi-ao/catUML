import { layoutSequenceModel, type layoutSequence } from '../../layout/sequenceLayout/main.ts';
import { styleSequence } from './sequenceSvg.ts';
import { Fragment, FragmentBackground, Lifeline, Message, Participant } from './shapes.ts';

let handSeq = 0;

/**
 * 保持 SVG 的类名、属性和落笔顺序，让样式和手改区仍能按原记号识别图元。
 * @param scene 排好版的顺序图 @returns 不含整图标题的 SVG
 */
export function emitSequenceSvg(scene: Awaited<ReturnType<typeof layoutSequence>>): string {
    const { heads, messages, fragments, rects, view } = scene;
    const id = `xiao-dg-${++handSeq}`;
    const parts = [Message.markers(id)];
    for (const rect of rects) parts.push(new FragmentBackground(rect).render());
    for (const head of heads) parts.push(new Participant(head).render(), new Lifeline(head).render());
    for (const message of messages) parts.push(new Message(message).render(id));
    for (const fragment of fragments) parts.push(new Fragment(fragment).render());

    const svg = `<svg id="${id}" xmlns="http://www.w3.org/2000/svg" viewBox="${view.x} ${view.y} ${view.w} ${view.h}" ` +
        `role="graphics-document document" aria-roledescription="sequence" ` +
        `width="${view.w}" height="${view.h}">${parts.join('')}</svg>`;
    return styleSequence(svg);
}

/** 手改区保留同步入口，复用自动图的场景渲染。 */
export function renderSequenceModel(model: Parameters<typeof layoutSequenceModel>[0]): string {
    return emitSequenceSvg(layoutSequenceModel(model));
}
