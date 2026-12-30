/* 顺序图：参与者横排，消息与嵌套片段按步序纵排。自动图和手改区共用同一套几何。 */
import { MAN_FEET_PER_R, SEQUENCE_BOX_HEIGHT, SEQUENCE_OBJECTS } from '../../constants.ts';
import { sequenceStepsOf, type SeqSchema, type SeqParticipantKind, type SeqStep } from '../../validation/sequenceValidation.ts';
import { defineLayout, type RenderOptions } from '../pipeline.ts';
import { valueOf, type StyleValues } from '../../diagramStyles/styleDefs.ts';
import { textWidth as measureText } from '../shared.ts';

export const layoutSequence = defineLayout({ prepare, measure, place, route });

const FONT_SIZE = 16, MARGIN = 40;
const BCE_ICON_H = 110, HEAD_GAP = 60;
const ACTOR_R = 12, ACTOR_LABEL_DROP = 18, ACTOR_TAIL = 12;
const FIRST_ROW_GAP = 44, MESSAGE_OFFSET = 30, ROW_GAP = 30;
const LABEL_LIFT = 28, SELF_W = 60, SELF_H = 20;
const FRAME_TOP = 20, FRAME_HEAD = 42, SECTION_HEAD = 36, FRAME_TAIL = 16, FRAME_GAP = 32, FRAME_X_PAD = 30;
const STEREOTYPE = { boundary: '<<Boundary>>', control: '<<Control>>', entity: '<<Entity>>' };

type SequenceInput = {
    style?: StyleValues;
    participants: readonly { id: string; kind: SeqParticipantKind; label: string }[];
    steps: SeqStep[];
};
type Head = ReturnType<typeof measure>['sizes'][number] & { cx: number; left: number };
type PlacedMessage = { step: Extract<SeqStep, { step: 'message' }>; from: number; to: number; y: number };
type PlacedFragment = {
    step: Extract<SeqStep, { step: 'fragment' }>;
    top: number; bottom: number; left: number; right: number;
    sections: { label: string | null; sepY: number | null }[];
};
type Layout = { messages: PlacedMessage[]; fragments: PlacedFragment[]; rects: PlacedFragment[] };

/** 默认沿用原有半角宽度，换字体时用画布实测。 */
function textMeasure(style: StyleValues) {
    const size = Number(valueOf('sequence', style, 'text', 'fontSize') ?? FONT_SIZE);
    const font = valueOf('sequence', style, 'text', 'fontFamily');
    if (style.text?.fontFamily && font) return (text: string) => measureText(text, `${size}px ${font}`);
    return (text: string) => [...text].reduce((sum, ch) => sum + (ch.charCodeAt(0) > 0x2e80 ? size : size / 2), 0);
}

/** 顺序图保留一位小数，与手改区读回的坐标一致。 */
function round(value: number): number {
    return Math.round(value * 10) / 10;
}

function prepare(spec: SeqSchema, { style }: RenderOptions): SequenceInput {
    return { participants: spec.participants ?? [], steps: sequenceStepsOf(spec.steps), style };
}

/** 测量头牌，连同刻板印象和人形留白一起交给渲染层。 */
function measure({ participants, steps, style = {} }: SequenceInput) {
    const textWidth = textMeasure(style);
    const sizes = participants.map(({ id, kind, label }) => {
        if (kind === 'actor') {
            const height = ACTOR_R * (1 + MAN_FEET_PER_R) + ACTOR_LABEL_DROP + ACTOR_TAIL;
            return { id, kind, label, width: Math.max(64, textWidth(label) + 16), height,
                radius: ACTOR_R, labelY: round(height - ACTOR_TAIL - 4) };
        }
        const stereo = STEREOTYPE[kind];
        const width = Math.max(88, Math.max(textWidth(label), textWidth(stereo)) + 30);
        return { id, kind, label, width, height: SEQUENCE_OBJECTS.bce ? BCE_ICON_H : SEQUENCE_BOX_HEIGHT, stereo };
    });
    return { sizes, steps, textWidth };
}

/** 横向排生命线，纵向递归展开消息与嵌套片段。 */
function place({ sizes, steps, textWidth }: ReturnType<typeof measure>) {
    let cursor = 0;
    const heads = sizes.map(size => {
        const left = cursor;
        cursor += size.width + HEAD_GAP;
        return { ...size, left, cx: left + size.width / 2 };
    });
    const indexOf = new Map(heads.map((head, index) => [head.id, index]));
    const layout: Layout = { messages: [], fragments: [], rects: [] };
    const top = Math.max(...heads.map(head => head.height), 0) + FIRST_ROW_GAP;
    const contentBottom = layoutSteps(steps, top, heads, indexOf, layout);
    return { heads, layout, contentBottom, textWidth };
}

/**
 * 消息占一行，片段先让出关键字带，再依次排各段。
 * @param steps 当前层的内容 @param start 起点 @param heads 参与者头牌
 * @param indexOf 参与者下标 @param layout 记录各行位置
 * @returns 当前层排完后的游标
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

        const first = layout.messages.length;
        const rect = step.fragment === 'rect';
        const top = cursor + FRAME_TOP;
        const sections: PlacedFragment['sections'] = [];
        let y = top + (rect ? 12 : FRAME_HEAD);
        for (const section of step.sections) {
            const sepY = !rect && sections.length > 0 ? y : null;
            sections.push({ label: section.label, sepY });
            if (sepY !== null) y += SECTION_HEAD;
            y = layoutSteps(section.steps, y, heads, indexOf, layout);
            if (!rect) y += FRAME_TAIL;
        }
        const bottom = rect ? y + 12 : y;
        /* 本片段展开期间追加的消息已含嵌套内容，无需再次遍历步序。空片段取全体。 */
        let left = Infinity, right = -Infinity;
        for (let i = first; i < layout.messages.length; i++) {
            const { from, to } = layout.messages[i];
            left = Math.min(left, heads[from].cx, heads[to].cx);
            right = Math.max(right, heads[from].cx, heads[to].cx);
        }
        if (first === layout.messages.length) {
            left = heads[0]?.cx ?? 0;
            right = heads.at(-1)?.cx ?? 0;
        }
        /* 手改区按从内到外的落笔次序识别片段。 */
        const frames = rect ? layout.rects : layout.fragments;
        frames.push({ step, top, bottom, left: left - FRAME_X_PAD, right: right + FRAME_X_PAD, sections });
        cursor = bottom + FRAME_GAP;
    }
    return cursor;
}

/** 消息横连两根生命线；自调用从同一根生命线出发并折返。 */
function route({ heads, layout, contentBottom, textWidth }: ReturnType<typeof place>) {
    const messages = layout.messages.map(({ step, from, to, y }) => {
        const x1 = heads[from]!.cx, x2 = heads[to]!.cx;
        const fold = from === to ? { x: round(x1 + SELF_W), y: round(y + SELF_H) } : null;
        return { step, x1: round(x1), x2: round(x2), y, fold,
            labelX: round(fold ? x1 + 6 : (x1 + x2) / 2), labelY: round(y - LABEL_LIFT) };
    });
    const view = viewOf(heads, layout, contentBottom, textWidth);
    return { heads, fragments: layout.fragments, rects: layout.rects, messages, view };
}

/**
 * @param heads 参与者 @param layout 消息和片段 @param contentBottom 内容底
 * @returns 包住头牌、片段、消息文字及背景块的取景框
 */
function viewOf(heads: readonly Head[], layout: Layout, contentBottom: number, textWidth: ReturnType<typeof textMeasure>) {
    let left = 0, right = 0, top = 0, bottom = contentBottom;
    for (const head of heads) {
        left = Math.min(left, head.left);
        right = Math.max(right, head.left + head.width);
        bottom = Math.max(bottom, head.height);
    }
    for (const frame of [...layout.fragments, ...layout.rects]) {
        left = Math.min(left, frame.left);
        right = Math.max(right, frame.right);
        /* 条件从角标右边起笔，长条件可能伸出框外；rect 的标签是颜色。 */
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
    return { x: round(left - MARGIN), y: round(minY), w: round(right - left + 2 * MARGIN), h: round(bottom + 60 - minY) };
}

/** 手改模型已经有编号步序，不再从原始 Schema 转换。 */
export function layoutSequenceModel(model: SequenceInput) {
    return route(place(measure(model)));
}

/** 计算激活条位移只需消息行，不生成和解析 SVG。 */
export function layoutMessageRows(model: SequenceInput) {
    return place(measure(model)).layout.messages.map(({ step, y }) => ({ id: step.id, from: step.from, to: step.to, y }));
}
