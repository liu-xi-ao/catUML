/*
 * 手改顺序图的落点：模型里每个参与者带一份位移（相对自动排版那一列/那一行），
 * 这一步把位移落到成品 SVG 上——头牌组、生命线、消息两端那行字、激活条、片段框一起挪，
 * 图才不会散架。纯字符串手术，坐标都是旧版那一套。
 */

import { CONTROL_GROUP, FRAGMENT_LABEL, FRAGMENT_LABEL_TEXT, LIFELINE } from '../../constants.ts';
import { attrNumber, attrText, groupEnd, round, setAttr, withAttr } from '../shared.ts';
import type { SeqFragmentKind, SeqFrameMove, SeqFrameOffsets, SeqStep } from '../../validation/sequenceValidation.ts';
import type { SequenceModel } from '../../editor/sequenceEditor.ts';

/* applyStyle 会在类名后面追加 xiao-st-*，这里又跑在样式之后：类名一律只认前缀。
   消息线、消息文字、片段框这几样在 constants.ts 里的原正则押的是整串相等，只能各留一份 */
const MESSAGE_TAG = /<(?:line|path)\b[^>]*\bclass="messageLine[01](?: [^"]*)?"[^>]*>/g;

const MESSAGE_TEXT_TAG = /<text\b[^>]*\bclass="messageText(?: [^"]*)?"[^>]*>[\s\S]*?<\/text>/g;

const FRAME_TAG = /<line\b[^>]*\bclass="loopLine[^"]*"[^>]*>|<rect\b[^>]*\bclass="rect(?: [^"]*)?"[^>]*>/g;

const RECT_FRAGMENT_TAG = /<rect\b[^>]*\bclass="rect(?: [^"]*)?"[^>]*>/g;

const FRAME_TITLE_TAG = /<text\b[^>]*\bclass="(?:loopText|sectionTitle)(?: [^"]*)?"[^>]*>[\s\S]*?<\/text>/g;

/** 片段顶部那行条件（紧挨着角标右沿）：角标跟着左上角挪，它也得跟着，免得离了卡片 */
const LOOP_TITLE_TAG = /<text\b[^>]*\bclass="loopText(?: [^"]*)?"[^>]*>[\s\S]*?<\/text>/g;

/** 一位参与者挪多远：横向落点 + 整行纵向落点，单位是 SVG 用户单位 */
type Move = { dx: number; dy: number };

/** 一个交互片段在模型里的范围：种类 + 里面（含嵌套）用到的参与者 */
type FragmentSpan = { kind: SeqFragmentKind; members: Set<string> };

/** @param model 手改模型 @returns 参与者 id → 位移；没拖动的人没有条目 */
function movesOf(model: SequenceModel): Map<string, Move> {
    const moves = new Map<string, Move>();
    for (const one of model.participants) {
        const dx = one.x ?? 0, dy = one.y ?? 0;
        if (dx !== 0 || dy !== 0) moves.set(one.id, { dx, dy });
    }
    return moves;
}

/** @param model 手改模型 @returns 按落笔先后（从内到外）的片段范围——图里 control-structure 组就是这个次序 */
function fragmentSpansOf(model: SequenceModel): FragmentSpan[] {
    const out: FragmentSpan[] = [];
    const collect = (steps: SeqStep[], into: Set<string>): void => {
        for (const step of steps) {
            if (step.step === 'message') { into.add(step.from); into.add(step.to); continue; }
            step.sections.forEach(section => collect(section.steps, into));
        }
    };
    const walk = (steps: SeqStep[]): void => {
        for (const step of steps) {
            if (step.step !== 'fragment') continue;
            walk(step.sections.flatMap(section => section.steps));
            const members = new Set<string>();
            collect(step.sections.flatMap(section => section.steps), members);
            out.push({ kind: step.fragment, members });
        }
    };
    walk(model.steps);
    return out;
}

/**
 * 消息线与它那行字跟着两端走：线两头各按发信人/收信人的位移挪，字按中点挪
 * @param svg 整张 SVG @param moves 参与者位移
 * @returns 消息挪好的 SVG
 */
function shiftMessages(svg: string, moves: Map<string, Move>): string {
    /* 中途重画会把消息那行字搬到文档末尾（drawActivations 的手笔），所以只能按先后一一对上，
       不能再押「字挨在线前头」 */
    const events = [...svg.matchAll(MESSAGE_TAG)].map(match => {
        const from = moves.get(attrText(match[0], 'data-from'))?.dx ?? 0;
        const to = moves.get(attrText(match[0], 'data-to'))?.dx ?? 0;
        return { from, to, text: (from + to) / 2 };
    });

    let lineAt = 0;
    const out = svg.replace(MESSAGE_TAG, tag => {
        const event = events[lineAt++];
        return shiftMessageLine(tag, event?.from ?? 0, event?.to ?? 0);
    });
    let textAt = 0;
    return out.replace(MESSAGE_TEXT_TAG, tag => shiftTextX(tag, events[textAt++]?.text ?? 0));
}

/** @param tag 一条消息的 `<line>` 或自调用 `<path>` @param dxFrom 发信人位移 @param dxTo 收信人位移 @returns 挪过两头的标签 */
function shiftMessageLine(tag: string, dxFrom: number, dxTo: number): string {
    /* 自调用是一条 path、两头同一个人：`d` 里偶数位都是横坐标 */
    if (tag.startsWith('<path')) return shiftPathX(tag, dxFrom);
    const from = dxFrom === 0 ? tag : withAttr(tag, 'x1', round((attrNumber(tag, 'x1') ?? 0) + dxFrom));
    return dxTo === 0 ? from : withAttr(from, 'x2', round((attrNumber(from, 'x2') ?? 0) + dxTo));
}

/** @param tag 一条 `<path>` @param dx 横向位移 @returns `d` 里每个 x 都挪过位的标签 */
function shiftPathX(tag: string, dx: number): string {
    if (dx === 0) return tag;
    let at = 0;
    const d = attrText(tag, 'd').replace(/-?\d+(?:\.\d+)?/g, number =>
        at++ % 2 === 0 ? String(round(Number(number) + dx)) : number);
    return withAttr(tag, 'd', d);
}

/** @param tag 那行字 @param dx 横向位移 @returns 整块字（含 tspan 自己的 x）挪好的标签 */
function shiftTextX(tag: string, dx: number): string {
    if (dx === 0) return tag;
    const open = tag.slice(0, tag.indexOf('>') + 1), x = attrNumber(open, 'x');
    const moved = x === null ? tag : withAttr(tag, 'x', round(x + dx));
    return moved.replace(/(<tspan\b[^>]*?)\bx="([-\d.]+)"/g,
        (_all, head: string, value: string) => `${head}x="${round(Number(value) + dx)}"`);
}

/**
 * 一组头牌的 transform：把已有的平移累起来再添这一笔，始终只留一条 translate
 * （连着拖几次也不会叠成一长串，下一次再读还是那个总位移）
 * @param tag 头牌组的开标签 @param dx 横向增量 @param dy 纵向增量
 * @returns 换好 transform 的标签
 */
function shiftTranslate(tag: string, dx: number, dy: number): string {
    const existing = attrText(tag, 'transform');
    const moves = [...existing.matchAll(/translate\(\s*(-?[\d.]+)[ ,]+(-?[\d.]+)\s*\)/g)];
    const x = moves.reduce((sum, move) => sum + Number(move[1]), 0) + dx;
    const y = moves.reduce((sum, move) => sum + Number(move[2]), 0) + dy;
    const rest = existing.replace(/translate\([^)]*\)/g, '').trim();
    return setAttr(tag, 'transform', `translate(${round(x)} ${round(y)})${rest ? ` ${rest}` : ''}`);
}

/**
 * 头牌那一组整体平移（框与名字一起走）；生命线只挪 x 与上端，下端仍在图底
 * @param svg 整张 SVG @param moves 参与者位移
 * @returns 头牌与生命线挪好的 SVG
 */
function shiftParticipantFrames(svg: string, moves: Map<string, Move>): string {
    let out = svg;
    for (const [id, move] of moves) {
        const group = new RegExp(`<g\\b[^>]*\\bdata-et="participant"[^>]*\\bdata-id="${id}"[^>]*>`);
        out = out.replace(group, tag => shiftTranslate(tag, move.dx, move.dy));
    }
    return out.replace(LIFELINE, tag => {
        const move = moves.get(attrText(tag, 'name'));
        if (!move) return tag;
        const x = move.dx === 0 ? tag
            : withAttr(withAttr(tag, 'x1', round((attrNumber(tag, 'x1') ?? 0) + move.dx)),
                'x2', round((attrNumber(tag, 'x2') ?? 0) + move.dx));
        return move.dy === 0 ? x : withAttr(x, 'y1', round((attrNumber(tag, 'y1') ?? 0) + move.dy));
    });
}

/**
 * 激活条跟着它那条生命线走：条子的横向中心原本就落在生命线上
 * @param svg 整张 SVG @param lineX 各条生命线原来的 x @param moves 参与者位移
 * @returns 激活条挪好的 SVG
 */
function shiftActivations(svg: string, lineX: Map<string, number>, moves: Map<string, Move>): string {
    const open = svg.indexOf('<g class="xiao-activations">');
    const end = open < 0 ? -1 : groupEnd(svg, open);
    if (end < 0) return svg;

    const body = svg.slice(open, end).replace(/<rect\b[^>]*>/g, tag => {
        const x = attrNumber(tag, 'x'), width = attrNumber(tag, 'width');
        if (x === null || width === null) return tag;
        const owner = [...lineX].find(([, at]) => Math.abs(at - (x + width / 2)) < 0.5);
        const dx = owner ? moves.get(owner[0])?.dx ?? 0 : 0;
        return dx === 0 ? tag : withAttr(tag, 'x', round(x + dx));
    });
    return svg.slice(0, open) + body + svg.slice(end);
}

/** @param members 片段里用到的参与者 @param lineX 生命线原来的 x @param moves 位移 @returns 原来的左右沿与挪完的左右沿；一个参与者都不在图上给 null */
function spanOf(members: Set<string>, lineX: Map<string, number>, moves: Map<string, Move>):
    { oldMin: number; oldMax: number; newMin: number; newMax: number } | null {
    const pairs = [...members].flatMap(id => {
        const x = lineX.get(id);
        return x === undefined ? [] : [{ old: x, dx: moves.get(id)?.dx ?? 0 }];
    });
    if (pairs.length === 0) return null;
    return {
        oldMin: Math.min(...pairs.map(pair => pair.old)), oldMax: Math.max(...pairs.map(pair => pair.old)),
        newMin: Math.min(...pairs.map(pair => pair.old + pair.dx)), newMax: Math.max(...pairs.map(pair => pair.old + pair.dx)),
    };
}

/**
 * 一个片段组的框跟着成员那几条生命线伸缩：左右沿照原来的留白重算，横线与竖线各认自己那头，
 * 角标（连里面那行 `opt`/`alt`）与标题跟着左沿走
 * @param group 一个 `g[data-et="control-structure"]` 的原文 @param span 成员生命线的左右沿
 * @returns 框线伸缩好的组
 */
function stretchFragment(group: string, span: ReturnType<typeof spanOf>): string {
    if (!span) return group;
    let oldLeft = Infinity, oldRight = -Infinity;
    for (const tag of group.match(FRAME_TAG) ?? []) {
        if (tag.startsWith('<rect')) {
            const x = attrNumber(tag, 'x'), width = attrNumber(tag, 'width');
            if (x !== null && width !== null) { oldLeft = Math.min(oldLeft, x); oldRight = Math.max(oldRight, x + width); }
            continue;
        }
        for (const name of ['x1', 'x2']) {
            const x = attrNumber(tag, name);
            if (x !== null) { oldLeft = Math.min(oldLeft, x); oldRight = Math.max(oldRight, x); }
        }
    }
    if (!Number.isFinite(oldLeft) || !Number.isFinite(oldRight)) return group;

    const left = span.newMin - (span.oldMin - oldLeft);
    const right = span.newMax + (oldRight - span.oldMax);
    const mapX = (x: number): number => Math.abs(x - oldLeft) <= Math.abs(x - oldRight) ? left : right;
    const shift = left - oldLeft;

    return group.replace(FRAME_TAG, tag => {
        if (tag.startsWith('<rect')) return withAttr(withAttr(tag, 'x', round(left)), 'width', round(right - left));
        const x1 = attrNumber(tag, 'x1'), x2 = attrNumber(tag, 'x2');
        if (x1 === null || x2 === null) return tag;
        return withAttr(withAttr(tag, 'x1', round(mapX(x1))), 'x2', round(mapX(x2)));
    }).replace(FRAGMENT_LABEL, tag => shiftPointsX(tag, shift))
        .replace(FRAGMENT_LABEL_TEXT, tag => shiftTextX(tag, shift))
        .replace(FRAME_TITLE_TAG, tag => shiftTextX(tag, shift));
}

/** @param tag `<polygon class="labelBox" points="…">` @param dx 横向位移 @returns 每个点都挪过位的标签 */
function shiftPointsX(tag: string, dx: number): string {
    const points = attrText(tag, 'points');
    if (!points || dx === 0) return tag;
    return withAttr(tag, 'points', points.replace(/(-?[\d.]+),(-?[\d.]+)/g,
        (_all, x: string, y: string) => `${round(Number(x) + dx)},${y}`));
}

/** @param tag 一个 `rect` 片段的底色块 @param span 成员生命线的左右沿 @returns 跟着成员伸缩的底色块 */
function stretchRectFragment(tag: string, span: ReturnType<typeof spanOf>): string {
    const x = attrNumber(tag, 'x'), width = attrNumber(tag, 'width');
    if (!span || x === null || width === null) return tag;
    const left = span.newMin - (span.oldMin - x);
    const right = span.newMax + (x + width - span.oldMax);
    return withAttr(withAttr(tag, 'x', round(left)), 'width', round(right - left));
}

/**
 * 生命线下端统一停到一根线上：手改区里它不跟着取景框往下跌，只画到内容真正到底的地方。
 * 照生命线一路拉到底的自动激活条也一起收口（它是按拉动前的 y2 画的，不收会垂在生命线下面）
 * @param svg 整张 SVG @param bottom 下端停在哪（画布用户单位）
 * @returns 收/放好生命线与自动激活条的 SVG
 */
export function bottomLifelines(svg: string, bottom: number): string {
    /* 收口前的生命线下端：一直拉到这儿的自动激活条算「还开着」，得跟着一起收/放 */
    const oldBottoms = [...svg.matchAll(LIFELINE)]
        .map(match => attrNumber(match[0], 'y2')).filter((one): one is number => one !== null);
    const lines = svg.replace(LIFELINE, tag =>
        attrNumber(tag, 'y2') === null ? tag : withAttr(tag, 'y2', round(bottom)));
    const clamped = lines.replace(/(<g class="xiao-activations">)([\s\S]*?)(<\/g>)/,
        (_m, open: string, body: string, close: string) => open + body.replace(/<rect\b[^>]*>/g, tag => {
            const y = attrNumber(tag, 'y'), h = attrNumber(tag, 'height');
            if (y === null || h === null) return tag;
            const barBottom = y + h;
            const wasOpen = oldBottoms.some(one => barBottom >= one - 0.5);
            return wasOpen ? withAttr(tag, 'height', round(Math.max(0, bottom - y))) : tag;
        }) + close);
    return withViewBottom(clamped, bottom);
}

/**
 * 取景框的底边不够就往高里撑到那儿：生命线收口后露出的那一截也得留在框里
 * @param svg 整张 SVG @param bottom 要包住的底边
 * @returns 底边够了的 SVG
 */
function withViewBottom(svg: string, bottom: number): string {
    const found = /viewBox="([-\d.]+) ([-\d.]+) ([\d.]+) ([\d.]+)"/.exec(svg);
    if (!found) return svg;
    const top = Number(found[2]), height = Number(found[4]);
    return top + height >= bottom ? svg
        : svg.replace(/viewBox="[^"]*"/, `viewBox="${found[1]} ${found[2]} ${found[3]} ${round(bottom - top)}"`);
}

/**
 * 手工加的激活条跟着它那条生命线横移：条上记着 owner（参与者 id），不用拿中心去对生命线
 * @param svg 整张 SVG @param moves 参与者位移
 * @returns 横移好的 SVG
 */
function shiftManualActivations(svg: string, moves: Map<string, Move>): string {
    return svg.replace(/<rect\b[^>]*\bdata-seq-owner="([^"]+)"[^>]*>/g, (tag, owner: string) => {
        const dx = moves.get(owner)?.dx ?? 0;
        const x = attrNumber(tag, 'x');
        return dx === 0 || x === null ? tag : withAttr(tag, 'x', round(x + dx));
    });
}

/**
 * 把参与者位移落到整张顺序图上：消息 → 头牌与生命线 → 激活条 → 片段框 → 手工激活条
 * @param svg 已织好样式的顺序图 @param model 手改模型
 * @returns 挪好的 SVG；一个人都没挪过时原样返回
 */
export function placeSequenceParticipants(svg: string, model: SequenceModel): string {
    const moves = movesOf(model);
    if (moves.size === 0) return svg;

    /* 先把各条生命线原来的 x 量下：激活条与片段框都靠它认人 */
    const lineX = new Map<string, number>();
    for (const match of svg.matchAll(LIFELINE)) {
        const name = attrText(match[0], 'name'), x = attrNumber(match[0], 'x1');
        if (name && x !== null) lineX.set(name, x);
    }

    /* 片段组按落笔先后（从内到外）一颗颗对上；`rect` 那种底色块不在组里，另按次序对 */
    const spans = fragmentSpansOf(model);
    const groupSpans = spans.filter(span => span.kind !== 'rect');
    let at = 0;
    let out = '', cursor = 0;
    const withMessages = shiftParticipantFrames(shiftMessages(svg, moves), moves);
    for (const match of withMessages.matchAll(CONTROL_GROUP)) {
        const end = groupEnd(withMessages, match.index);
        if (end < 0) continue;
        const fragment = groupSpans[at++];
        const span = fragment ? spanOf(fragment.members, lineX, moves) : null;
        out += withMessages.slice(cursor, match.index) + stretchFragment(withMessages.slice(match.index, end), span);
        cursor = end;
    }
    const groupDone = out + withMessages.slice(cursor);

    let rectAt = 0;
    const rectSpans = spans.filter(span => span.kind === 'rect');
    const rectDone = groupDone.replace(RECT_FRAGMENT_TAG, tag => {
        const fragment = rectSpans[rectAt++];
        return stretchRectFragment(tag, fragment ? spanOf(fragment.members, lineX, moves) : null);
    });
    return shiftManualActivations(shiftActivations(rectDone, lineX, moves), moves);
}

/** @param lines 框线原文 @returns 所有端点的外接框；认不出给 null */
function boxOfLines(lines: readonly string[]): { left: number; top: number; right: number; bottom: number } | null {
    let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
    for (const tag of lines) {
        if (!tag.startsWith('<line')) continue;
        for (const name of ['x1', 'x2'] as const) {
            const x = attrNumber(tag, name);
            if (x !== null) { left = Math.min(left, x); right = Math.max(right, x); }
        }
        for (const name of ['y1', 'y2'] as const) {
            const y = attrNumber(tag, name);
            if (y !== null) { top = Math.min(top, y); bottom = Math.max(bottom, y); }
        }
    }
    return Number.isFinite(left) && Number.isFinite(top) ? { left, top, right, bottom } : null;
}

/**
 * @param svg 整张 SVG @param id 片段的唯一 id
 * @returns 那个片段框的四边；找不着给 null
 */
export function frameBoxAt(svg: string, id: string): { left: number; top: number; right: number; bottom: number } | null {
    for (const match of svg.matchAll(CONTROL_GROUP)) {
        if (attrText(match[0], 'data-id') !== id) continue;
        const end = groupEnd(svg, match.index);
        if (end < 0) continue;
        return boxOfLines(svg.slice(match.index, end).match(FRAME_TAG) ?? []);
    }
    return null;
}

/** 一个片段框在手改区被摆成什么样：四边偏移 + 整框平移 */
export type SeqFramePlacement = { frame?: SeqFrameOffsets | undefined; move?: SeqFrameMove | undefined };

/**
 * 手改区摆过框的片段：照存下的四边偏移重摆框线，再把整框平移叠上去——
 * 平移落在组上（角标、标题、各段横线跟着走），组里没有消息，所以内容留在原地
 * @param svg 已落好参与者位移的顺序图
 * @param placements 按片段 id 记的摆法（没动过的不必给）
 * @returns 框改好的 SVG；没有人动过框时原样退回
 */
export function applyFragmentFrames(svg: string,
    placements: readonly ({ id: string } & SeqFramePlacement)[]): string {
    if (placements.length === 0) return svg;
    const byId = new Map(placements.map(one => [one.id, one]));
    let cursor = 0, out = '';
    for (const match of svg.matchAll(CONTROL_GROUP)) {
        const end = groupEnd(svg, match.index);
        if (end < 0) continue;
        const placement = byId.get(attrText(match[0], 'data-id'));
        let group = svg.slice(match.index, end);
        if (placement?.frame) group = resizeFragmentFrame(group, placement.frame);
        if (placement?.move && (placement.move.x !== 0 || placement.move.y !== 0))
            group = translateGroup(group, placement.move);
        if (placement) group = markFragmentPlacement(group, placement);
        out += svg.slice(cursor, match.index) + group;
        cursor = end;
    }
    return out + svg.slice(cursor);
}

/**
 * 把片段的框偏移与平移埋进组标签：源 JSON 不记它们，重开手改区照这里读回
 * @param group 片段组原文 @param placement 这一只的偏移与平移
 * @returns 开标签多带 data-seq-frag-frame / data-seq-frag-move 的组
 */
function markFragmentPlacement(group: string, placement: SeqFramePlacement): string {
    const at = group.indexOf('>') + 1;
    let open = group.slice(0, at);
    if (placement.frame) {
        const parts = [placement.frame.left, placement.frame.top, placement.frame.right, placement.frame.bottom]
            .map(value => value === undefined ? '' : String(value));
        open = setAttr(open, 'data-seq-frag-frame', parts.join('|'));
    }
    if (placement.move) open = setAttr(open, 'data-seq-frag-move', `${placement.move.x}|${placement.move.y}`);
    return open + group.slice(at);
}

/**
 * @param group 片段组原文 @param move 横竖各挪多少 @returns 加了平移的组
 */
function translateGroup(group: string, move: SeqFrameMove): string {
    const at = group.indexOf('>') + 1;
    const open = group.slice(0, at);
    const existing = attrText(open, 'transform');
    return setAttr(open, 'transform', `${existing ? `${existing} ` : ''}translate(${round(move.x)} ${round(move.y)})`)
        + group.slice(at);
}

/**
 * 一个片段组把框拉大/收小：四条外框线与各段那条横线按新的左右上下沿重摆，角标与它那行字跟着左上角挪
 * @param group 片段组原文 @param frame 四边偏移
 * @returns 改好的组；认不出框线时原样退回
 */
export function resizeFragmentFrame(group: string, frame: SeqFrameOffsets): string {
    const box = boxOfLines(group.match(FRAME_TAG) ?? []);
    if (!box) return group;

    const left = box.left + (frame.left ?? 0), right = box.right + (frame.right ?? 0);
    const top = box.top + (frame.top ?? 0), bottom = box.bottom + (frame.bottom ?? 0);
    /* 旧版的落笔顺序是固定的：上、右、下、左，再往后是各段那条横线——按次序认边，
       框被压成 0 高/0 宽时也不会把上下两条认成同一条 */
    let lineAt = 0;
    const moved = group.replace(FRAME_TAG, tag => {
        if (!tag.startsWith('<line')) return tag;
        const which = lineAt++;
        const out = which === 0 ? lineEnds(tag, left, right, top, top)          // 上
            : which === 1 ? lineEnds(tag, right, right, top, bottom)            // 右
                : which === 2 ? lineEnds(tag, left, right, bottom, bottom)      // 下
                    : which === 3 ? lineEnds(tag, left, left, top, bottom)      // 左
                        : lineEnds(tag, left, right, null, null);               // 各段那条横线：只伸两头
        return out;
    });
    const dx = left - box.left, dy = top - box.top;
    return moved
        .replace(FRAGMENT_LABEL, tag => shiftPointsXY(tag, dx, dy))
        .replace(FRAGMENT_LABEL_TEXT, tag => shiftTextXY(tag, dx, dy))
        .replace(LOOP_TITLE_TAG, tag => shiftTextXY(tag, dx, dy));
}

/**
 * @param tag 一条框线 @param x1 新左端 @param x2 新右端 @param y1 新上端（null=不动） @param y2 新下端（null=不动）
 * @returns 端点换好的标签；认不出原坐标时原样退回
 */
function lineEnds(tag: string, x1: number, x2: number, y1: number | null, y2: number | null): string {
    let out = withAttr(withAttr(tag, 'x1', round(x1)), 'x2', round(x2));
    if (y1 !== null) out = withAttr(out, 'y1', round(y1));
    if (y2 !== null) out = withAttr(out, 'y2', round(y2));
    return out;
}

/** @param tag `<polygon class="labelBox" points="…">` @param dx 横向挪多少 @param dy 纵向挪多少 @returns 挪好的角标 */
function shiftPointsXY(tag: string, dx: number, dy: number): string {
    const points = attrText(tag, 'points');
    if (!points || (dx === 0 && dy === 0)) return tag;
    return withAttr(tag, 'points', points.replace(/(-?[\d.]+),(-?[\d.]+)/g,
        (_all, x: string, y: string) => `${round(Number(x) + dx)},${round(Number(y) + dy)}`));
}

/** @param tag 整块 `<text class="labelText">…</text>` @param dx 横向挪多少 @param dy 纵向挪多少 @returns 挪好的那行字 */
function shiftTextXY(tag: string, dx: number, dy: number): string {
    if (dx === 0 && dy === 0) return tag;
    const at = tag.indexOf('>') + 1;
    let head = tag.slice(0, at);
    const x = attrNumber(head, 'x'), y = attrNumber(head, 'y');
    if (x !== null) head = withAttr(head, 'x', round(x + dx));
    if (y !== null) head = withAttr(head, 'y', round(y + dy));
    const body = tag.slice(at).replace(/(<tspan\b[^>]*?)\bx="([-\d.]+)"/g,
        (_all, lead: string, value: string) => `${lead}x="${round(Number(value) + dx)}"`);
    return head + body;
}
