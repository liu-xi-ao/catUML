import { DIAGRAM_FONT, TITLE_FONT } from '../../constants.ts';
import { activationInk, messageInk, participantInk } from '../../diagramStyles/sequence.ts';
import { linearGradientDef } from '../../diagramStyles/shared.ts';
import { layoutSequenceModel, type layoutSequence } from '../../layout/sequenceLayout/main.ts';
import type { SequenceModel } from '../../editor/sequenceEditor.ts';
import { Fragment, FragmentBackground, FreeFrame } from './frames.ts';
import { Message } from './messages.ts';
import { Lifeline, Participant } from './participants.ts';
import { Activation } from './shapes.ts';

type Scene = Awaited<ReturnType<typeof layoutSequence>>;
type Edits = Pick<SequenceModel, 'activations' | 'hiddenActivations' | 'frames'>;
let handSeq = 0;

/** 图内规则只作用于当前实例，避免同时打开的样式预览与主图串色。 */
function sequenceRules(id: string) {
    return `<style>#${id} text{font-family:${DIAGRAM_FONT} !important}` +
        `#${id} .xiao-title text{font-family:${TITLE_FONT} !important}` +
        `#${id} [id$="-arrowhead"] path, #${id} [id$="-filled-head"] path` +
        `{fill:${messageInk.stroke} !important;stroke:${messageInk.stroke} !important}</style>`;
}

/** 先按原坐标认领，消息拖动后再按开条消息的落点认领。 */
function visibleBars(scene: Scene, hidden: Edits['hiddenActivations']) {
    if (!hidden.length) return scene.activations;
    const byId = new Map(scene.messages.map(m => [m.step.id, m]));
    const claimed = new Set<Scene['activations'][number]>();
    for (const { participant, y, at } of hidden) {
        const find = (top: number) => scene.activations.find(bar => bar.participant === participant && Math.abs(bar.y - top) < 0.5);
        let bar = find(y);
        const opener = at && byId.get(at);
        if (!bar && opener && opener.step.kind !== 'return' && opener.step.to === participant)
            bar = find(opener.fold?.y ?? opener.y);
        if (bar) claimed.add(bar);
    }
    return scene.activations.filter(bar => !claimed.has(bar));
}

/** @param scene 最终几何 @param edits 手改层 @returns 按遮挡顺序一次装配的顺序图 */
export function emitSequenceSvg(scene: Scene, edits: Partial<Edits> = {}): string {
    const { heads, fragments, rects, view, bottom, bce } = scene;
    const id = `xiao-dg-${++handSeq}`;
    const actorPresent = heads.some(head => head.kind === 'actor');
    const messages = scene.messages.map(item => new Message(item));
    const auto = visibleBars(scene, edits.hiddenActivations ?? []);
    const columns = new Map(heads.map(head => [head.id, head.cx]));
    const manual = edits.activations?.flatMap(owner => {
        const x = columns.get(owner.participant);
        return x === undefined ? [] : [new Activation({ x, y: owner.y, h: owner.h, owner }).render(id)];
    }) ?? [];
    const free = edits.frames ?? [];
    const layered = scene.activations.length || manual.length || free.length;

    const parts = [sequenceRules(id)];
    if (scene.activations.length || manual.length)
        parts.push(`<defs>${linearGradientDef({ id: `${id}-activation-fill`, ...activationInk.fill })}</defs>`);
    parts.push(`<defs>${linearGradientDef({ id: `${id}-actor-fill`, ...participantInk.box.fill })}</defs>`, Message.markers(id));
    for (const rect of rects) parts.push(new FragmentBackground(rect).render());
    for (const head of heads) parts.push(new Participant(head).render(id, actorPresent, bce), new Lifeline(head).render(bottom));
    for (const message of messages) {
        if (!layered) parts.push(message.renderLabel());
        parts.push(message.renderLine(id));
    }
    // 激活条压在线上，片段与消息文字盖在条上。认领完仍保留自动层的空组。
    if (scene.activations.length) parts.push('<g class="xiao-activations">', auto.map(bar => new Activation(bar).render(id)).join(''), '</g>');
    if (free.length) parts.push('<g class="xiao-free-frames">', free.map(frame => new FreeFrame(frame).render()).join(''), '</g>');
    if (manual.length) parts.push('<g class="xiao-manual-activations">', manual.join(''), '</g>');
    for (const frame of fragments) parts.push(new Fragment(frame).render());
    if (layered) for (const message of messages) parts.push(message.renderLabel());

    return `<svg id="${id}" xmlns="http://www.w3.org/2000/svg" viewBox="${view.x} ${view.y} ${view.w} ${view.h}" ` +
        `role="graphics-document document" aria-roledescription="sequence" ` +
        `width="${scene.width}" height="${scene.height}">${parts.join('')}</svg>`;
}

/** 手改与自动排版共用绘制器，不再从 SVG 反推参与者及消息坐标。 */
export function renderSequenceModel(model: Parameters<typeof layoutSequenceModel>[0] & Partial<Edits>): string {
    return emitSequenceSvg(layoutSequenceModel(model, model.activations), model);
}
