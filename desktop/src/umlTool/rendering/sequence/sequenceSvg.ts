/* 只处理存盘 SVG 的读回、旧版片段补框与手改标记；新图按场景直接绘制。 */
import { fragment, lifeline, message, participant } from './marks.ts';
import { attrNumber, attrText, groupEnd } from '../svgTags.ts';
import { FRAME_PAD, FRAME_PAD_TOP, SELF_ROW_HALF } from '../../layout/sequenceLayout/frames.ts';
import { rowsWidth } from '../../layout/sequenceLayout/messages.ts';
import { round } from '../../layout/shared.ts';
import { escAttr } from '../../svgEscape.ts';
import { resizeFragmentFrame } from './sequencePlacement.ts';
import type { SeqFramePlacement } from './sequencePlacement.ts';
import type { SeqActivation, SeqActivationHide, SeqFrameLine, SeqFreeFrame } from '../../editor/sequenceEditor.ts';

/** 那行字的正文（标签剥掉；自消息的正文里不会有多行，`<br/>` 一并当作没有） */
function labelText(tag: string): string {
    return unesc(tag.replace(/<[^>]+>/g, ''));
}

/**
 * 片段框兜住内容：框里那些消息的两头（自消息连竖段右边那行字）要是露在框外，
 * 把框往露出去的那一头补到留出一档呼吸——只往外长，不往里收
 * @param svg 存盘的 SVG @returns 框兜住内容的 SVG；没有要补的时原样返回
 */
export function fitFragmentContents(svg: string): string {
    /* 这两条只认前缀：这一手正常跑在织样式之前，但也容得下已经织过样式的存盘 SVG */
    const messages = [...svg.matchAll(message.line)].map(match => ({
        from: attrText(match[0], 'from'),
        to: attrText(match[0], 'to'),
        ends: messagePoints(match[0]),
    }));
    const labels = [...svg.matchAll(message.text)].map(match => match[0]);
    const boxes: { x1: number; y1: number; x2: number; y2: number }[] = [];

    let cursor = 0, out = '';
    for (const match of svg.matchAll(fragment.group)) {
        const end = groupEnd(svg, match.index);
        if (end < 0) continue;
        const group = svg.slice(match.index, end);
        /* 组上带 transform 的（手改区整框挪过、存进 SVG 的那种）：坐标是局部的，这一手不碰它 */
        if (/\btransform="/.test(match[0])) {
            out += svg.slice(cursor, match.index) + group;
            cursor = end;
            continue;
        }
        const box = fragmentBoxOf(group);
        const content = box ? contentBoxOf(box, messages, labels) : null;
        if (!box || !content) {
            out += svg.slice(cursor, match.index) + group;
            cursor = end;
            continue;
        }
        /* 只往外长：框已经够大就不动它 */
        const nextBox = {
            x1: Math.min(box.x1, content.x1), y1: Math.min(box.y1, content.y1),
            x2: Math.max(box.x2, content.x2), y2: Math.max(box.y2, content.y2),
        };
        const resized = nextBox.x1 === box.x1 && nextBox.y1 === box.y1 && nextBox.x2 === box.x2 && nextBox.y2 === box.y2
            ? group : resizeFragmentFrame(group, {
                left: round(nextBox.x1 - box.x1), top: round(nextBox.y1 - box.y1),
                right: round(nextBox.x2 - box.x2), bottom: round(nextBox.y2 - box.y2),
            });
        boxes.push(nextBox);
        out += svg.slice(cursor, match.index) + resized;
        cursor = end;
    }
    const done = out + svg.slice(cursor);
    return fitBackground(boxes.length > 0 ? includeBoxesInView(done, boxes) : done);
}

/**
 * 存盘那张图里垫底那块白：取景框被撑大后跟着铺满，边上别留一条透明
 * @param svg 整张 SVG @returns 底块铺满取景框的 SVG；没有底块、或没有 viewBox 时原样退回
 */
function fitBackground(svg: string): string {
    const found = /viewBox="([-\d.]+) ([-\d.]+) ([\d.]+) ([\d.]+)"/.exec(svg);
    if (!found) return svg;
    return svg.replace(/<rect\b[^>]*\bclass="xiao-st-bg"[^>]*>/g, tag => tag
        .replace(/\bx="[^"]*"/, `x="${found[1]}"`)
        .replace(/\by="[^"]*"/, `y="${found[2]}"`)
        .replace(/\bwidth="[^"]*"/, `width="${found[3]}"`)
        .replace(/\bheight="[^"]*"/, `height="${found[4]}"`));
}

/** @param group 片段组 @returns 四条框线与各段分界线的外接框；认不出给 null */
function fragmentBoxOf(group: string): { x1: number; y1: number; x2: number; y2: number } | null {
    let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
    for (const line of group.matchAll(fragment.edge)) {
        for (const name of ['x1', 'x2']) {
            const x = attrNumber(line[0], name);
            if (x !== null) { left = Math.min(left, x); right = Math.max(right, x); }
        }
        for (const name of ['y1', 'y2']) {
            const y = attrNumber(line[0], name);
            if (y !== null) { top = Math.min(top, y); bottom = Math.max(bottom, y); }
        }
    }
    return Number.isFinite(left) && Number.isFinite(top) ? { x1: left, y1: top, x2: right, y2: bottom } : null;
}

/**
 * @param box 片段框 @param messages 图上各条消息 @param labels 与消息同序的那行字
 * @returns 兜住框里消息两头（自消息带上文字）并留出一档呼吸的框；一条消息都没有给 null
 */
function contentBoxOf(box: { x1: number; y1: number; x2: number; y2: number },
    messages: readonly { from: string; to: string; ends: { x1: number; y1: number; x2: number; y2: number } | null }[],
    labels: readonly string[]): { x1: number; y1: number; x2: number; y2: number } | null {
    let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
    let any = false;
    /** @param x 横坐标 @param y 纵坐标 @returns 无；把这一点并进外接框 */
    const grow = (x: number, y: number): void => {
        left = Math.min(left, x); right = Math.max(right, x);
        top = Math.min(top, y); bottom = Math.max(bottom, y);
    };

    messages.forEach((message, index) => {
        if (!message.ends) return;
        /* 消息的起点落在框的纵向上就算框里的（横线、自消息都同一个口径） */
        if (message.ends.y1 < box.y1 - 1 || message.ends.y1 > box.y2 + 1) return;
        any = true;
        grow(message.ends.x1, message.ends.y1);
        grow(message.ends.x2, message.ends.y2);
        if (message.from === message.to) growSelfLabel(labels[index], grow);
    });
    if (!any) return null;
    return {
        x1: round(left - FRAME_PAD), y1: round(top - FRAME_PAD),
        x2: round(right + FRAME_PAD), y2: round(bottom + FRAME_PAD),
    };
}

/**
 * 手画框的语义（源 JSON 里那份）：标题 + 框住了哪些消息线。图上没有它们的坐标，
 * 重画时照成员线自己的起点现量一只框
 */
export type SeqFramePlan = { title: string; lines: SeqFrameLine[] };

/**
 * 认领记录埋进成品 SVG：源 JSON 不记它们，重开手改区照这一组空标记读回来
 * @param svg 排好、补过手工激活条的 SVG @param hidden 认领记录
 * @returns 末尾多了一组 `<g class="xiao-seq-claims">` 的 SVG；没有认领时原样退回
 */
export function markActivationClaims(svg: string, hidden: readonly SeqActivationHide[]): string {
    if (hidden.length === 0) return svg;
    const marks = hidden.map(one =>
        `<g data-seq-claim="${escAttr(one.participant)}|${round(one.y)}|${escAttr(one.at ?? '')}"></g>`).join('');
    const at = svg.lastIndexOf('</svg>');
    return at < 0 ? svg : svg.slice(0, at) + `<g class="xiao-seq-claims">${marks}</g>` + svg.slice(at);
}

/** 消息上下拖过的位移：按消息先后序号记，源 JSON 不记 */
export type SeqMessageShift = { index: number; dy: number };

/**
 * 消息的纵向位移埋进成品 SVG：源 JSON 不记，重开手改区照这里读回来
 * @param svg 排好的 SVG @param shifts 按消息先后序号的位移
 * @returns 末尾多了一组 `<g class="xiao-seq-msg-shifts">` 的 SVG；没有位移时原样退回
 */
export function markMessageShifts(svg: string, shifts: readonly SeqMessageShift[]): string {
    if (shifts.length === 0) return svg;
    const marks = shifts.map(one => `<g data-seq-msg-shift="${one.index}|${round(one.dy)}"></g>`).join('');
    const at = svg.lastIndexOf('</svg>');
    return at < 0 ? svg : svg.slice(0, at) + `<g class="xiao-seq-msg-shifts">${marks}</g>` + svg.slice(at);
}

/** 参与者拖过的位移：头牌组上的 translate，源 JSON 不记 */
export type SeqParticipantMove = { id: string; x?: number; y?: number };

/** 存盘那张 SVG 里埋着的手改痕迹：源 JSON 不记这几样，重开手改区照这里量回来 */
export type SeqSvgMarks = {
    activations: SeqActivation[];
    hiddenActivations: SeqActivationHide[];
    frames: SeqFreeFrame[];
    participantMoves: SeqParticipantMove[];
    fragmentPlacements: ({ id: string } & SeqFramePlacement)[];
    messageShifts: SeqMessageShift[];
};

/**
 * 从存盘那张 SVG 里把墨迹读回来
 * @param svg 存盘那张图 @returns 手工激活条、认领记录、手画框的坐标与标题、参与者位移、片段框偏移与平移、消息位移
 */
export function svgMarksOf(svg: string): SeqSvgMarks {
    return {
        activations: activationsInSvg(svg),
        hiddenActivations: claimsInSvg(svg),
        frames: framesInSvg(svg),
        participantMoves: participantMovesInSvg(svg),
        fragmentPlacements: fragmentPlacementsInSvg(svg),
        messageShifts: messageShiftsInSvg(svg),
    };
}

/** @param svg 存盘那张 @returns 各消息的上下位移；没拖过的没有条目 */
function messageShiftsInSvg(svg: string): SeqMessageShift[] {
    return [...svg.matchAll(/<g\b[^>]*\bdata-seq-msg-shift="([^"]*)"[^>]*>/g)].flatMap(match => {
        const [index, dy] = attrText(match[0], 'data-seq-msg-shift').split('|').map(Number);
        return index !== undefined && Number.isInteger(index) && dy !== undefined && Number.isFinite(dy)
            ? [{ index, dy }] : [];
    });
}

/**
 * 读片段组上埋的框偏移与平移；老文件只有 translate 时兜底读平移
 * @param svg 存盘那张 @returns 动过的片段的偏移与平移
 */
function fragmentPlacementsInSvg(svg: string): ({ id: string } & SeqFramePlacement)[] {
    return [...svg.matchAll(/<g\b[^>]*\bdata-et="control-structure"[^>]*\bdata-id="[^"]*"[^>]*>/g)].flatMap(match => {
        const tag = match[0];
        const id = attrText(tag, 'data-id');
        if (!id) return [];

        let frame: SeqFramePlacement['frame'];
        const frameText = attrText(tag, 'data-seq-frag-frame');
        if (frameText) {
            const parts = frameText.split('|');
            const nums = parts.map(part => part === '' ? undefined : Number(part));
            const [left, top, right, bottom] = nums;
            frame = {
                ...(left !== undefined && Number.isFinite(left) ? { left } : {}),
                ...(top !== undefined && Number.isFinite(top) ? { top } : {}),
                ...(right !== undefined && Number.isFinite(right) ? { right } : {}),
                ...(bottom !== undefined && Number.isFinite(bottom) ? { bottom } : {}),
            };
            if (Object.keys(frame).length === 0) frame = undefined;
        }

        let move: SeqFramePlacement['move'];
        const moveText = attrText(tag, 'data-seq-frag-move');
        if (moveText) {
            const [x, y] = moveText.split('|').map(Number);
            if (Number.isFinite(x) && Number.isFinite(y)) move = { x: x!, y: y! };
        } else {
            const found = /translate\(\s*(-?[\d.]+)[ ,]+(-?[\d.]+)\s*\)/.exec(attrText(tag, 'transform'));
            if (found) move = { x: Number(found[1]), y: Number(found[2]) };
        }

        return frame || move ? [{ id, ...(frame ? { frame } : {}), ...(move ? { move } : {}) }] : [];
    });
}

/** @param svg 存盘那张 @returns 各参与者头牌组上的位移；没拖过的没有条目 */
function participantMovesInSvg(svg: string): SeqParticipantMove[] {
    return [...svg.matchAll(participant.group)].flatMap(match => {
        const id = unesc(attrText(match[0], 'data-id'));
        const found = /translate\(\s*(-?[\d.]+)[ ,]+(-?[\d.]+)\s*\)/.exec(attrText(match[0], 'transform'));
        if (!id || !found) return [];
        const x = Number(found[1]), y = Number(found[2]);
        return x === 0 && y === 0 ? []
            : [{ id, ...(x !== 0 ? { x } : {}), ...(y !== 0 ? { y } : {}) }];
    });
}

/** @param svg 存盘那张 @returns 手工激活条：id、贴谁、上下沿、相对生命线的错开量，按图上的先后排好 */
function activationsInSvg(svg: string): SeqActivation[] {
    const lineX = new Map<string, number>();
    for (const tag of svg.match(lifeline.line) ?? []) {
        const name = unesc(attrText(tag, 'name')), x = attrNumber(tag, 'x1');
        if (name && x !== null) lineX.set(name, x);
    }
    return [...svg.matchAll(/<rect\b[^>]*\b(?:data-et="activation"|data-seq-act="\d+")[^>]*>/g)]
        .flatMap((match, index) => {
            const tag = match[0];
            /* 老文件只有 data-seq-act 的序号，读回来补一个对应的 id */
            const id = unesc(attrText(tag, 'data-id'))
                || `a${Number(attrText(tag, 'data-seq-act') || index) + 1}`;
            const owner = unesc(attrText(tag, 'data-seq-owner'));
            const x = attrNumber(tag, 'x'), y = attrNumber(tag, 'y');
            const width = attrNumber(tag, 'width'), height = attrNumber(tag, 'height');
            const at = lineX.get(owner);
            if (!owner || x === null || y === null || width === null || height === null || at === undefined) return [];
            const offset = round(x + width / 2 - at);
            return [{ id, participant: owner, y, h: Math.max(1, height), ...(offset !== 0 ? { offset } : {}) }];
        });
}

/** @param svg 存盘那张 @returns 认领记录（读空标记；at 是开条那条消息的 id） */
function claimsInSvg(svg: string): SeqActivationHide[] {
    return [...svg.matchAll(/<g\b[^>]*\bdata-seq-claim="([^"]*)"[^>]*>/g)].flatMap(match => {
        const [participant = '', y = '', at = ''] = match[1]!.split('|');
        const top = Number(y);
        return participant && Number.isFinite(top)
            ? [{ participant: unesc(participant), y: top, ...(at ? { at: unesc(at) } : {}) }]
            : [];
    });
}

/** @param svg 存盘那张 @returns 手画框的 id、坐标与标题，按图上的先后排好 */
function framesInSvg(svg: string): SeqFreeFrame[] {
    return [...svg.matchAll(/<g\b[^>]*\b(?:data-et="free-frame"|data-seq-free="\d+")[^>]*>([\s\S]*?)<\/g>/g)]
        .flatMap((match, index) => {
            const open = match[0].slice(0, match[0].indexOf('>') + 1);
            const body = match[1]!;
            let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
            for (const line of body.matchAll(/<line\b[^>]*>/g)) {
                for (const name of ['x1', 'x2']) {
                    const x = attrNumber(line[0], name);
                    if (x !== null) { left = Math.min(left, x); right = Math.max(right, x); }
                }
                for (const name of ['y1', 'y2']) {
                    const y = attrNumber(line[0], name);
                    if (y !== null) { top = Math.min(top, y); bottom = Math.max(bottom, y); }
                }
            }
            if (!Number.isFinite(left) || !Number.isFinite(top)) return [];
            const title = /<text\b[^>]*\bclass="loopText[^"]*"[^>]*>([\s\S]*?)<\/text>/.exec(body)?.[1] ?? '';
            const empty = /\bdata-seq-free-empty="1"/.test(open);
            return [{
                id: attrText(open, 'data-id')
                    || `fr${Number(attrText(open, 'data-seq-free') || index) + 1}`,
                x1: left, y1: top, x2: right, y2: bottom, title: unesc(title) || '条件',
                ...(empty ? { empty: true } : {}),
            }];
        });
}

/** @param text 从一个 `<text>` 体里取的原文 @returns 三个 XML 实体还原成人话 */
function unesc(text: string): string {
    return text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
}

/**
 * @param tag 一条消息线（`<line>`；自调用是 `<path>`，拉直前后两种 `d` 都认）
 * @returns 两头的画布坐标；认不出给 null
 */
function messagePoints(tag: string): { x1: number; y1: number; x2: number; y2: number } | null {
    if (tag.startsWith('<line')) {
        const x1 = attrNumber(tag, 'x1'), y1 = attrNumber(tag, 'y1');
        const x2 = attrNumber(tag, 'x2'), y2 = attrNumber(tag, 'y2');
        return [x1, y1, x2, y2].every(one => one !== null)
            ? { x1: x1!, y1: y1!, x2: x2!, y2: y2! } : null;
    }
    const d = attrText(tag, 'd');
    const folded = /^M\s*([-\d.]+)[ ,\s]+([-\d.]+)\s*H\s*[-\d.]+\s*V\s*([-\d.]+)/.exec(d);
    if (folded) return { x1: Number(folded[1]), y1: Number(folded[2]), x2: Number(folded[1]), y2: Number(folded[3]) };
    const nums = (d.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
    return nums.length < 4 ? null
        : { x1: nums[0]!, y1: nums[1]!, x2: nums[nums.length - 2]!, y2: nums[nums.length - 1]! };
}

/**
 * 自消息那行字也圈进来：它摆在竖段右边，光按箭头端点量框会把它漏在外头
 * @param tag 那行字的 `<text>` 原文 @param grow 记边框的那个函数 @returns 无
 */
function growSelfLabel(tag: string | undefined, grow: (x: number, y: number) => void): void {
    if (!tag) return;
    const x = attrNumber(tag, 'x'), y = attrNumber(tag, 'y');
    if (x === null || y === null) return;
    const rows = [...tag.matchAll(/<tspan\b[^>]*>([\s\S]*?)<\/tspan>/g)].map(match => labelText(match[1]!));
    const width = rowsWidth(rows.length > 0 ? rows : [labelText(tag)]);
    const half = Math.max(1, rows.length) * SELF_ROW_HALF;
    grow(x, y - half);
    grow(x + width, y + half);
}

/**
 * 只有语义、没有坐标时（JSON 被复制出去重画过、智能体改了源）照成员清单现量一只框：
 * 只取成员线自己的**两头**（不碰画布上的别的线），自消息连右边那行字一起圈
 * @param svg 已排好的顺序图 @param frames 框的标题与成员（from/to 是参与者 id）
 * @returns 量得出的框；一条线都对不上就不画
 */
export function fitFreeFrames(svg: string, frames: readonly SeqFramePlan[]): SeqFreeFrame[] {
    const labels = [...svg.matchAll(message.text)].map(match => match[0]);
    const lines = [...svg.matchAll(message.line)].map((match, index) => ({
        from: unesc(attrText(match[0], 'from')),
        to: unesc(attrText(match[0], 'to')),
        text: labelText(labels[index] ?? ''),
        ends: messagePoints(match[0]),
    }));

    return frames.flatMap((entry, index) => {
        const used = new Set<number>();
        const kept: SeqFrameLine[] = [];
        let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
        /** @param x 横坐标 @param y 纵坐标 @returns 无；把这一点并进外接框 */
        const grow = (x: number, y: number): void => {
            left = Math.min(left, x); right = Math.max(right, x);
            top = Math.min(top, y); bottom = Math.max(bottom, y);
        };

        let cursor = 0;
        for (const one of entry.lines) {
            /** @param line 图上一条消息 @param index 它在消息里的序号 @returns 这条是不是这一笔 */
            const sameLine = (line: typeof lines[number], index: number): boolean =>
                !used.has(index) && line.ends !== null && line.from === one.from && line.to === one.to;
            /* 成员清单是按消息先后写的：从上一笔之后接着找，同一对参与者之间的来回/自消息才不会
               从整张图的第一条开始乱配（那会把框一下撑到整张图上） */
            let at = one.text ? lines.findIndex((line, index) =>
                index >= cursor && sameLine(line, index) && line.text === one.text) : -1;
            if (at < 0) at = lines.findIndex((line, index) => index >= cursor && sameLine(line, index));
            /* 手写的清单可能没按先后排：后头都找不着了，再退回到整张图里找一条没用过的 */
            if (at < 0) at = lines.findIndex(sameLine);
            if (at < 0) continue;
            used.add(at);
            cursor = at + 1;
            const line = lines[at]!;
            grow(line.ends!.x1, line.ends!.y1);
            grow(line.ends!.x2, line.ends!.y2);
            if (line.from === line.to) growSelfLabel(labels[at], grow);
            kept.push({ from: one.from, to: one.to, ...(line.text ? { text: line.text } : {}) });
        }
        if (kept.length === 0) return [];
        return [{
            id: `fr${index + 1}`,
            x1: round(left - FRAME_PAD), y1: round(top - FRAME_PAD_TOP),
            x2: round(right + FRAME_PAD), y2: round(bottom + FRAME_PAD),
            title: entry.title, lines: kept,
        }];
    });
}

/**
 * 自动量出来/撑开的框可能贴着图边：把取景框撑到包住它们，框线才不会被裁掉
 * @param svg 整张 SVG @param boxes 要包住的框 @returns 取景框够大的 SVG
 */
function includeBoxesInView(svg: string, boxes: readonly { x1: number; y1: number; x2: number; y2: number }[]): string {
    const found = /viewBox="([-\d.]+) ([-\d.]+) ([\d.]+) ([\d.]+)"/.exec(svg);
    if (!found || boxes.length === 0) return svg;
    const x = Number(found[1]), y = Number(found[2]), w = Number(found[3]), h = Number(found[4]);
    const left = Math.min(x, ...boxes.map(one => Math.min(one.x1, one.x2)));
    const top = Math.min(y, ...boxes.map(one => Math.min(one.y1, one.y2)));
    const right = Math.max(x + w, ...boxes.map(one => Math.max(one.x1, one.x2)));
    const bottom = Math.max(y + h, ...boxes.map(one => Math.max(one.y1, one.y2)));
    return left === x && top === y && right === x + w && bottom === y + h ? svg
        : svg.replace(/viewBox="[^"]*"/,
            `viewBox="${round(left)} ${round(top)} ${round(right - left)} ${round(bottom - top)}"`);
}
