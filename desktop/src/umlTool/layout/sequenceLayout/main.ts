/*
 * 顺序图的手写布局：参与者排一行、消息按步序往下、片段套区间。
 * 吐出来的 SVG 沿用旧版那一套记号——`styleSequence` 的换装、`applyStyle` 的角色识别、
 * 手改区按 data-et/data-from 量几何，全都照旧认。真正的排版只在这里做一次。
 */

import { MAN_FEET_PER_R, SEQUENCE_OBJECTS, STICK_SPAN } from '../../constants.ts';
import { esc } from '../../svgEscape.ts';
import { styleSequence } from './sequenceSvg.ts';
import { sequenceStepsOf, type SeqSchema, type SeqParticipantKind, type SeqStep } from '../../validation/sequenceValidation.ts';
import { defineLayout } from '../pipeline.ts';

export const layoutSequence = defineLayout({ prepare, measure, place, route, emitSvg });

/** 量字用的字号：与样式默认那档一致（汉字一个字号、西文半个） */
const FONT_SIZE = 16;

/** 参与者框的高度；BCE 图标档要把图标与两行字都装下，框子留高些（框随后被图标替掉，只借它的底线） */
const BOX_H = 52, BCE_ICON_H = 110;

/** 火柴人的头半径：挑一档，让换出来的小人正好 63 高、与图标那颗圆齐中线 */
const ACTOR_R = 12;
const ACTOR_STICK_H = STICK_SPAN * (ACTOR_R * (1 + MAN_FEET_PER_R) / STICK_SPAN);

/** 人形那行字在脚尖下面空出的位置、组底再空出的位置 */
const ACTOR_LABEL_DROP = 18, ACTOR_TAIL = 12;

/** 参与者之间的横向空档 */
const HEAD_GAP = 60;

/** 第一条消息离参与者那一排的空档 */
const FIRST_ROW_GAP = 44;

/** 消息行的规律：第一行从游标下 30 起，画完再让 30；自消息折返占 20 */
const MESSAGE_OFFSET = 30, ROW_GAP = 30, SELF_H = 20;

/** 消息文字基准与自调用折返宽度 */
const LABEL_LIFT = 28, SELF_W = 60;

/** 片段框的留白：框顶到内容、每段条件行、段底、片段之后 */
const FRAME_TOP = 20, FRAME_HEAD = 42, SECTION_HEAD = 36, FRAME_TAIL = 16, FRAME_GAP = 32;

/** 片段框左右比最外那条生命线再让出的空档（styleFragments 还会再让 8） */
const FRAME_X_PAD = 30;

/** 画布四周留白 */
const MARGIN = 40;

/** 生命线下端：先给个大的，shrinkActorBoxes 会拉回取景框底 */
const LIFELINE_END = 2000;

/** 非 actor 的三种在标签头一行里的刻板印象写法 */
const STEREOTYPE: Record<Exclude<SeqParticipantKind, 'actor'>, string> =
    { boundary: 'Boundary', control: 'Control', entity: 'Entity' };

/** 一根生命线 / 一位参与者的版面 */
type Head = {
    id: string;
    kind: SeqParticipantKind;
    label: string;
    cx: number;
    left: number;
    width: number;
    height: number;
    lifelineTop: number;
};

/** 排好的一条消息 */
type PlacedMessage = { step: Extract<SeqStep, { step: 'message' }>; from: number; to: number; y: number };

/** 排好的一个片段：分组画（非 rect）或一块底色（rect） */
type PlacedFragment = {
    step: Extract<SeqStep, { step: 'fragment' }>;
    id: string;
    top: number;
    bottom: number;
    left: number;
    right: number;
    sections: { label: string | null; sepY: number | null; top: number; bottom: number }[];
};

/** 一趟版面算出来的东西 */
type Layout = {
    messages: PlacedMessage[];
    fragments: PlacedFragment[];
    rects: PlacedFragment[];
};

/** @param text 一行字 @returns 按 16px 估的像素宽 */
function textWidth(text: string): number {
    return [...text].reduce((sum, ch) =>
        sum + (ch.charCodeAt(0) > 0x2e80 ? FONT_SIZE : FONT_SIZE / 2), 0);
}

/** @param value 小数 @returns 保留一位小数 */
function round(value: number): number {
    return Math.round(value * 10) / 10;
}

/** 一张图的根 id 计数器 */
let handSeq = 0;

type SequenceInput = { participants: readonly Pick<Head, 'id' | 'kind' | 'label'>[]; steps: SeqStep[] };

function prepare(spec: SeqSchema): SequenceInput {
    return { participants: spec.participants ?? [], steps: sequenceStepsOf(spec.steps) };
}

/** 测量参与者头牌。消息行高与自调用折返高度为固定值。 */
function measure({ participants, steps }: SequenceInput) {
    const sizes = participants.map(({ id, kind, label }) => {
        const width = kind === 'actor' ? Math.max(64, textWidth(label) + 16)
            : Math.max(88, Math.max(textWidth(label), textWidth(`<<${STEREOTYPE[kind]}>>`)) + 30);
        const height = kind === 'actor' ? ACTOR_STICK_H + ACTOR_LABEL_DROP + ACTOR_TAIL
            : SEQUENCE_OBJECTS.bce ? BCE_ICON_H : BOX_H;
        return { id, kind, label, width, height };
    });
    return { sizes, steps };
}

/** 横向排生命线，纵向递归展开消息与嵌套片段。 */
function place({ sizes, steps }: ReturnType<typeof measure>) {
    let cursor = 0;
    const heads = sizes.map(size => {
        const left = cursor;
        cursor += size.width + HEAD_GAP;
        return { ...size, left, cx: left + size.width / 2, lifelineTop: size.height };
    });
    const indexOf = new Map(heads.map((head, index) => [head.id, index]));
    const layout: Layout = { messages: [], fragments: [], rects: [] };
    const top = Math.max(...heads.map(head => head.lifelineTop), 0) + FIRST_ROW_GAP;
    const contentBottom = layoutSteps(steps, top, heads, indexOf, layout);
    return { heads, layout, contentBottom };
}

/** 消息横连两根生命线；自调用从同一根生命线出发并折返。 */
function route({ heads, layout, contentBottom }: ReturnType<typeof place>) {
    const messages = layout.messages.map(({ step, from, to, y }) => {
        const x1 = heads[from]!.cx, x2 = heads[to]!.cx;
        const fold = from === to ? { x: round(x1 + SELF_W), y: round(y + SELF_H) } : null;
        return { step, x1: round(x1), x2: round(x2), y, fold, labelX: round(fold ? x1 + 6 : (x1 + x2) / 2) };
    });
    return { heads, layout, messages, view: viewOf(heads, layout, contentBottom) };
}

function emitSvg({ heads, layout, messages, view }: ReturnType<typeof route>): string {
    const id = `xiao-dg-${++handSeq}`;
    const parts = [markersOf(id)];
    /* `rect` 那种底色块垫在最底下：生命线、消息、激活条都从它上面过 */
    for (const rect of layout.rects) parts.push(rectMarkup(rect));
    for (const head of heads) parts.push(headMarkup(head), lifelineMarkup(head));
    for (const message of messages) parts.push(...messageMarkup(id, message));
    for (const fragment of layout.fragments) parts.push(fragmentMarkup(fragment));

    const svg = `<svg id="${id}" xmlns="http://www.w3.org/2000/svg" viewBox="${round(view.x)} ${round(view.y)} ` +
        `${round(view.w)} ${round(view.h)}" role="graphics-document document" aria-roledescription="sequence" ` +
        `width="${round(view.w)}" height="${round(view.h)}">${parts.join('')}</svg>`;
    return styleSequence(svg);
}

/** 手改模型已经有编号步序，不再从原始 Schema 转换。 */
export function renderSequenceModel(model: SequenceInput): string {
    const placed = place(measure(model));
    return emitSvg(route(placed));
}

/** 计算激活条位移只需消息行，不生成和解析 SVG。 */
export function layoutMessageRows(model: SequenceInput) {
    return place(measure(model)).layout.messages.map(({ step, y }) => ({ id: step.id, from: step.from, to: step.to, y }));
}

/**
 * 按发生顺序摊开步序：消息占一行，片段先让出关键字带、每段依次往下
 * @param steps 这一层的内容 @param start 这一层的起点 @param heads 参与者那一排
 * @param indexOf 参与者 id → 下标 @param layout 攒位置用
 * @returns 这一层排完之后的游标
 */
function layoutSteps(steps: SeqStep[], start: number, heads: readonly Head[],
    indexOf: ReadonlyMap<string, number>, layout: Layout): number {
    let cursor = start;

    for (const step of steps) {
        if (step.step === 'message') {
            const from = indexOf.get(step.from) ?? 0, to = indexOf.get(step.to) ?? 0;
            const y = cursor + MESSAGE_OFFSET;
            layout.messages.push({ step, from, to, y: round(y + (step.dy ?? 0)) });
            cursor = y + (from === to ? SELF_H : 0) + ROW_GAP;
            continue;
        }

        if (step.fragment === 'rect') {
            const top = cursor + FRAME_TOP;
            const content = layoutSteps(step.sections.flatMap(section => section.steps), top + 12,
                heads, indexOf, layout);
            const bottom = content + 12;
            const placed: PlacedFragment = {
                step, id: '', top, bottom,
                left: 0, right: 0, sections: step.sections.map(section => ({ label: section.label, sepY: null, top, bottom })),
            };
            spanOf(placed, step, indexOf, heads);
            placed.id = step.id;
            layout.rects.push(placed);
            cursor = bottom + FRAME_GAP;
            continue;
        }

        const placed: PlacedFragment = {
            step, id: '', top: cursor + FRAME_TOP, bottom: 0, left: 0, right: 0, sections: [],
        };
        let y = placed.top + FRAME_HEAD;
        step.sections.forEach((section, index) => {
            let sepY: number | null = null;
            if (index > 0) { sepY = y; y += SECTION_HEAD; }
            const contentTop = y;
            y = layoutSteps(section.steps, y, heads, indexOf, layout);
            const bottom = y + FRAME_TAIL;
            placed.sections.push({ label: section.label, sepY, top: contentTop, bottom });
            y = bottom;
        });
        placed.bottom = y;
        spanOf(placed, step, indexOf, heads);
        /* 与旧版落笔先后一致：里层先收口、外层后画（`drawnFragments` 就是按这个次序认组的） */
        placed.id = step.id;
        layout.fragments.push(placed);
        cursor = placed.bottom + FRAME_GAP;
    }
    return cursor;
}

/**
 * 片段框的左右沿：取这一段里用到的参与者的中线，外扩一档；空片段用全体
 * @param placed 片段 @param step 片段步 @param indexOf 参与者 id → 下标 @param heads 参与者那一排
 * @returns 无（就地写 left/right）
 */
function spanOf(placed: PlacedFragment, step: Extract<SeqStep, { step: 'fragment' }>,
    indexOf: ReadonlyMap<string, number>, heads: readonly Head[]): void {
    const used = new Set<number>();
    /** @param steps 这一层 @returns 无；把消息两头的人收进来 */
    const walk = (steps: SeqStep[]): void => {
        for (const item of steps) {
            if (item.step === 'message') {
                const from = indexOf.get(item.from), to = indexOf.get(item.to);
                if (from !== undefined) used.add(from);
                if (to !== undefined) used.add(to);
                continue;
            }
            for (const section of item.sections) walk(section.steps);
        }
    };
    for (const section of step.sections) walk(section.steps);
    const indexes = used.size > 0 ? [...used] : heads.map((_, index) => index);
    const xs = indexes.map(index => heads[index]!.cx);
    placed.left = Math.min(...xs) - FRAME_X_PAD;
    placed.right = Math.max(...xs) + FRAME_X_PAD;
}

/**
 * 一个参与者的头牌：人形画成一枚头 + 几笔身子（styleSequence 会换成自家火柴人），
 * 对象画成 rect 加两行字；BCE 图标档把框留高，随后由 styleSequence 换成图标
 * @param head 版面 @returns 头牌组
 */
function headMarkup(head: Head): string {
    if (head.kind === 'actor') {
        const cy = head.height - ACTOR_STICK_H - ACTOR_LABEL_DROP - ACTOR_TAIL + ACTOR_R;
        const labelY = head.height - ACTOR_TAIL - 4;
        /* 那四笔与头只是给换装那一步认的，画出来之前就被换掉 */
        const body = `<line x1="${round(head.cx - 10)}" y1="${round(cy)}" x2="${round(head.cx + 10)}" y2="${round(cy)}"></line>`
            + `<line x1="${round(head.cx)}" y1="${round(cy - 8)}" x2="${round(head.cx)}" y2="${round(cy + 16)}"></line>`
            + `<line x1="${round(head.cx)}" y1="${round(cy + 16)}" x2="${round(head.cx - 9)}" y2="${round(cy + 28)}"></line>`
            + `<line x1="${round(head.cx)}" y1="${round(cy + 16)}" x2="${round(head.cx + 9)}" y2="${round(cy + 28)}"></line>`
            + `<circle cx="${round(head.cx)}" cy="${round(cy)}" r="${ACTOR_R}"></circle>`;
        return `<g class="actor-man actor-top" name="${esc(head.id)}" data-et="participant" data-type="actor" data-id="${esc(head.id)}">`
            + body
            + `<text class="actor actor-man" x="${round(head.cx)}" y="${round(labelY)}" text-anchor="middle" ` +
            `dominant-baseline="middle" alignment-baseline="middle">${esc(head.label)}</text></g>`;
    }

    const stereo = STEREOTYPE[head.kind];
    const lines = [`<<${stereo}>>`, head.label];
    const centerY = round(head.height / 2);
    const texts = lines.map((line, index) => {
        const dy = lines.length > 1 ? (index === 0 ? -8 : 8) : 0;
        return `<text class="actor actor-box" x="${round(head.cx)}" y="${centerY}" text-anchor="middle" ` +
            `dominant-baseline="central" alignment-baseline="central">` +
            `<tspan x="${round(head.cx)}" dy="${dy}">${esc(line)}</tspan></text>`;
    }).join('');
    return `<g data-et="participant" data-type="${head.kind}" data-id="${esc(head.id)}">`
        + `<rect class="actor actor-top" name="${esc(head.id)}" x="${round(head.left)}" y="0" ` +
        `width="${round(head.width)}" height="${round(head.height)}" rx="6" ry="6" fill="#eaeaea" stroke="#666"></rect>`
        + texts + '</g>';
}

/** @param head 参与者 @returns 一条生命线（名字与参与者 id 一致，手改区靠它对号） */
function lifelineMarkup(head: Head): string {
    return `<line class="actor-line 200" name="${esc(head.id)}" data-et="life-line" data-id="${esc(head.id)}" ` +
        `x1="${round(head.cx)}" y1="${round(head.lifelineTop)}" x2="${round(head.cx)}" y2="${LIFELINE_END}" ` +
        `stroke-width="0.5px" stroke="#999"></line>`;
}

/**
 * @param id 根 id（拼箭头 marker） @param message 已走线的消息 @returns 标签与线
 */
function messageMarkup(id: string, message: ReturnType<typeof route>['messages'][number]): string[] {
    const { x1, x2, fold, y, labelX } = message;
    const text = message.step.text;
    const messageId = esc(message.step.id);
    const label = `<text x="${labelX}" y="${round(y - LABEL_LIFT)}" ` +
        `class="messageText" data-et="message-text" data-id="${messageId}" dy="1em" text-anchor="middle">${esc(text)}</text>`;

    const kind = message.step.kind;
    const className = kind === 'return' ? 'messageLine1' : 'messageLine0';
    const marker = kind === 'sync' ? `${id}-arrowhead` : `${id}-filled-head`;
    const dash = kind === 'return' ? ' style="stroke-dasharray: 3, 3"' : '';
    const quiet = message.step.quiet ? ' data-quiet="1"' : '';
    const common = `class="${className}" data-et="message" data-id="${messageId}" ` +
        `data-from="${esc(message.step.from)}" data-to="${esc(message.step.to)}" ` +
        `stroke-width="2" marker-end="url(#${marker})"${dash}${quiet}`;

    const line = fold
        ? `<path d="M ${x1} ${y} H ${fold.x} V ${fold.y} H ${x1}" fill="none" ${common}></path>`
        : `<line x1="${x1}" y1="${y}" x2="${x2}" y2="${y}" ${common}></line>`;
    return [label, line];
}

/**
 * 一个片段组：四条框线、各段分界线、左上角那枚角标与条件那几行字
 * @param fragment 版面 @returns 片段组
 */
function fragmentMarkup(fragment: PlacedFragment): string {
    const { left, right, top, bottom } = fragment;
    const step = fragment.step;
    /** @param x1 左 @param y1 上 @param x2 右 @param y2 下 @returns 一条框线 */
    const line = (x1: number, y1: number, x2: number, y2: number): string =>
        `<line class="loopLine" x1="${round(x1)}" y1="${round(y1)}" x2="${round(x2)}" y2="${round(y2)}"></line>`;

    const separators = fragment.sections
        .filter(section => section.sepY !== null)
        .map(section => line(left, section.sepY!, right, section.sepY!)).join('');
    const w = 50, h = 35, cut = 7;
    const card = `<polygon class="labelBox" points="${round(left)},${round(top)} ${round(left + w)},${round(top)} ` +
        `${round(left + w)},${round(top + h - cut)} ${round(left + w - cut * 1.2)},${round(top + h)} ` +
        `${round(left)},${round(top + h)}"></polygon>` +
        `<text class="labelText" x="${round(left + w / 2)}" y="${round(top + 20)}" text-anchor="middle" ` +
        `dominant-baseline="middle" alignment-baseline="middle">${esc(step.keyword ?? step.fragment)}</text>`;

    const titles = fragment.sections.flatMap((section, index) => {
        if (section.label === null) return [];
        return [index === 0
            ? `<text class="loopText" x="${round(left + w + 8)}" y="${round(top + 20)}" text-anchor="start">` +
                `<tspan x="${round(left + w + 8)}">${esc(section.label)}</tspan></text>`
            : `<text class="sectionTitle" x="${round(left + 8)}" y="${round((section.sepY ?? top) + 20)}" text-anchor="start">` +
                `<tspan x="${round(left + 8)}">${esc(section.label)}</tspan></text>`];
    }).join('');

    return `<g data-et="control-structure" data-id="${fragment.id}">`
        + line(left, top, right, top) + line(right, top, right, bottom)
        + line(left, bottom, right, bottom) + line(left, top, left, bottom)
        + separators + card + titles + '</g>';
}

/**
 * `rect` 那种片段的底色块：一段颜色铺在它包住的那几条消息后面
 * @param rect 版面 @returns 一颗底块
 */
function rectMarkup(rect: PlacedFragment): string {
    const fill = rect.step.sections[0]?.label || 'rgba(200,200,255,0.28)';
    return `<rect class="rect" data-et="control-structure" data-id="${esc(rect.step.id)}" ` +
        `x="${round(rect.left)}" y="${round(rect.top)}" ` +
        `width="${round(rect.right - rect.left)}" height="${round(rect.bottom - rect.top)}" fill="${esc(fill)}"></rect>`;
}

/**
 * 箭头那两支：id 必须带 `-arrowhead` / `-filled-head` 后缀，styleSequence 照它换形状、规则表照它上色
 * @param id 根 id @returns 一截 `<defs>`
 */
function markersOf(id: string): string {
    return '<defs>'
        + `<marker id="${id}-arrowhead" refX="0" refY="0" markerWidth="10" markerHeight="10" orient="auto">` +
        '<path d="M 0 0 L 10 5 L 0 10 z" fill="#333"></path></marker>'
        + `<marker id="${id}-filled-head" refX="0" refY="0" markerWidth="10" markerHeight="10" orient="auto">` +
        '<path d="M 0 0 L 10 5 L 0 10" fill="none" stroke="#333"></path></marker>'
        + '</defs>';
}

/**
 * 取景框：包住头牌、片段框、消息那行字与 `rect` 底块，四周留一档；生命线先给 2000，
 * `shrinkActorBoxes` 会把它拉回这个框的底
 * @param heads 参与者 @param layout 版面 @param contentBottom 内容底 @returns 取景框
 */
function viewOf(heads: readonly Head[], layout: Layout, contentBottom: number):
    { x: number; y: number; w: number; h: number } {
    let left = 0, right = 0, top = 0, bottom = contentBottom;
    for (const head of heads) {
        left = Math.min(left, head.left);
        right = Math.max(right, head.left + head.width);
    }
    for (const frame of [...layout.fragments, ...layout.rects]) {
        left = Math.min(left, frame.left);
        right = Math.max(right, frame.right);
        /* 片段条件那行字从角标右边起笔，长条件会伸出框外：取景框也得让出这一截（rect 那段是颜色，不算字） */
        if (frame.step.fragment === 'rect') continue;
        for (const section of frame.sections)
            if (section.label) right = Math.max(right, frame.left + 58 + textWidth(section.label) + 10);
    }
    for (const message of layout.messages) {
        const fromX = heads[message.from]!.cx, toX = heads[message.to]!.cx;
        const width = textWidth(message.step.text);
        const y = message.y;
        top = Math.min(top, y - 50);
        bottom = Math.max(bottom, y + (message.from === message.to ? SELF_H : 0) + 30);
        if (message.from === message.to) right = Math.max(right, fromX + SELF_W + 6 + width);
        else {
            const mid = (fromX + toX) / 2;
            left = Math.min(left, mid - width / 2);
            right = Math.max(right, mid + width / 2);
        }
    }
    const minY = top - 30;
    const maxY = Math.max(bottom, ...heads.map(head => head.lifelineTop)) + 60;
    return { x: left - MARGIN, y: minY, w: right - left + 2 * MARGIN, h: maxY - minY };
}
