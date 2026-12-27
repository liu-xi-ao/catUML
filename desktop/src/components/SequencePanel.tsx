/* 顺序图手改区 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
    stepAt, ACTIVATION_STEP, addActivation, addFreeFrame, addMessage, addParticipant, composeSequenceSvg,
    drawnFragments, flattenMessages, FREE_FRAME_TITLE, materializeActivation, moveActivation, moveMessage,
    removeActivation, removeFragment, removeFreeFrame, removeMessage, removeParticipant, renameFragment, renameMessage,
    renameParticipant, renameSection, renameTitle, resizeActivation, setFragmentFrame, setFragmentMove, setFreeFrame,
    setFreeFrameLines, setFreeFrameTitle, shiftMessage, stepsAtPath, wrapStepsInFragment,
} from '../umlTool/editor/sequenceEditor.ts';
import type { AddableKind, SeqFragmentEntry, SeqFrameLine, SequenceModel } from '../umlTool/editor/sequenceEditor.ts';
import type { SeqFragmentKind, SeqFrameOffsets, SeqMessageKind, SeqStep } from '../umlTool/validation/sequenceValidation.ts';
import { frameBoxAt, placeSequenceParticipants } from '../umlTool/layout/sequenceLayout/sequencePlacement.ts';
import { FRAME_PAD, FRAME_PAD_TOP } from '../umlTool/layout/sequenceLayout/sequenceSvg.ts';
import { EqEditor } from './EqEditor.tsx';
import { ManualShell, VIEW_GROW_AT, VIEW_GROW_BY, growView, unionView, viewOfSvg, withViewBox } from './ManualShell.tsx';
import type { ManualEditor } from './ManualShell.tsx';
import type { CanvasView } from '../umlTool/editor/classEditor.ts';
import { ManualGlyph, ManualToolbar } from './ManualToolbar.tsx';
import type { ManualTool } from './ManualToolbar.tsx';
import { saveManualDiagram } from '../diagrams.ts';
import type { ManualState } from '../diagrams.ts';
import { sequenceAddMessage, sequenceAddParticipant, sequenceMoveMessage, sequenceRemoveFragment, sequenceRemoveMessage, sequenceRemoveParticipant, sequenceRenameMessage, sequenceRenameParticipant, sequenceRenameSection, sequenceSetFragmentKind, sequenceSetTitle, sequenceWrapSteps } from '../umlTool/editor/updateSource.ts';
import { useManualSource } from '../useManualSource.ts';
import { attrNumber } from '../umlTool/layout/shared.ts';

/** 判定「这是拖还是点」的位移阈值：手抖个一两像素不算拖 */
const TAP_SLOP = 4;

/** 两次落点的间隔上限：比这久的两下是两次单击，不该开输入框 */
const DOUBLE_MS = 400;

/** 就地输入框向上让出的高度：框底落在原字上方 */
const EDIT_BOX_H = 30;

/** 对象框之间至少留的横向空隙（SVG 用户单位）：松手处比这还近就往最近的可放处挪 */
const MIN_GAP = 24;

/** 贴着画布边留出的呼吸：框不许拖出画布 */
const EDGE = 2;

/** 手工激活条：点一下先给这么高，之后拖着改；再短就看不清了 */
const DEFAULT_ACT_H = 60, MIN_ACT_H = 8;

/** 点离生命线这么近才算落在它身上（加激活条、拉消息都用这一档） */
const LIFELINE_RANGE = 40;

/** 片段框拉到最小时留的宽/高：再小四条边就叠在一起了 */
const MIN_FRAME_W = 40, MIN_FRAME_H = 30;

/** 片段框的边离取景框边至少留这么多：四角那颗把手的半个身子才露得出来 */
const FRAME_EDGE = 8;

/** 片段框的删除钮离右上角让开的距离：别压着角上那颗把手 */
const FRAME_KILL_GAP = 10;

/** 右栏能加的四样：火柴人（参与者）、对象、激活条、交互框 */
const SEQUENCE_TOOLS: readonly ManualTool[] = [
    { key: 'add:actor', label: '加参与者：进入后点一下画布，落在点击处、高度跟其他人对齐',
        icon: <ManualGlyph><circle cx="10" cy="5.5" r="2.8" /><path d="M10 8.3 V13 M4.5 11.5 H15.5 M10 13 L6 18 M10 13 L14 18" /></ManualGlyph> },
    { key: 'add:boundary', label: '加对象：进入后点一下画布，落在点击处、高度跟其他人对齐',
        icon: <ManualGlyph><rect x="3" y="3" width="14" height="6" rx="1" /><path d="M10 9 V17" /></ManualGlyph> },
    { key: 'add:activation', label: '加激活条：进入后点一下生命线附近，在生命线上落一条',
        icon: <ManualGlyph>
            <defs><linearGradient id="xiao-seq-act-icon" x1="1" y1="1" x2="0" y2="0">
                <stop offset="0" stopColor="#A9AEDA" /><stop offset="1" stopColor="#FDFDFF" />
            </linearGradient></defs>
            <rect x="7" y="2.5" width="6" height="15" rx="1" fill="url(#xiao-seq-act-icon)" />
        </ManualGlyph> },
    { key: 'add:fragment', label: '加交互框：进入后在画布上拖出一块范围，落手把穿过的消息线两头包进来并留出呼吸',
        icon: <ManualGlyph>
            <path d="M3.5 16.5 V3.5 H16.5 V16.5 H3.5" />
            <path d="M3.5 3.5 H8.5 V7 H3.5" />
        </ManualGlyph> },
];

/** 右栏那三档消息线：同步（实心三角）、异步（开口头）、返回（虚线 + 开口头） */
const MESSAGE_TOOLS: readonly ManualTool[] = [
    { key: 'msg:sync', label: '同步消息：从一条生命线拖到另一条',
        icon: <ManualGlyph><path d="M3.5 16.5 L16.5 3.5" /><path d="M12.4 3.5 L16.5 3.5 L16.5 7.6 Z" fill="currentColor" /></ManualGlyph> },
    { key: 'msg:async', label: '异步消息：从一条生命线拖到另一条',
        icon: <ManualGlyph><path d="M3.5 16.5 L16.5 3.5" /><path d="M12.4 3.5 H16.5 V7.6" /></ManualGlyph> },
    { key: 'msg:return', label: '返回消息：从一条生命线拖到另一条',
        icon: <ManualGlyph><path d="M3.5 16.5 L12.5 7.5" strokeDasharray="2.5 2.5" /><path d="M11.5 4 H16 V8.5" /></ManualGlyph> },
];

/** 双击要改的那一处（文字当场带上，开框就用它预选） */
type EditTarget =
    | { kind: 'message'; path: number[]; text: string }
    | { kind: 'participant'; id: string; text: string }
    | { kind: 'section'; path: number[]; section: number; text: string }
    | { kind: 'fragmentKind'; path: number[]; text: string }
    | { kind: 'freeTitle'; id: string; text: string }
    | { kind: 'title'; text: string };

/** 改片段关键字时下拉里摆的常用种类（供参考，也可以直接打） */
const FRAGMENT_KINDS: readonly SeqFragmentKind[] = ['opt', 'alt', 'loop', 'par'];

/** 开着的那颗框：改哪儿 + 开在面板里的哪个点 */
type Editing = { target: EditTarget; at: { x: number; y: number } };

/** 拖动中的一头：屏幕起点 + 画布坐标里的框 + 同行的其他头牌 */
type Drag = {
    id: string;
    element: SVGElement;
    others: SVGElement[];
    startX: number;
    startY: number;
    box: { left: number; top: number; width: number; height: number };
    othersBoxes: { left: number; top: number; width: number; height: number }[];
    bottomLimit: number;
    scale: number;
    view: { w: number; h: number };
    dx: number;
    dy: number;
    moved: boolean;
};

/** 按下的那一笔：松手时若没拖成，就拿它认双击改字的那一处 */
type Press = { target: Element; drag: Drag | null; startX: number; startY: number };

/** 正在拖的激活条：拖的是手工条（认 id）还是原图自带那条（认谁 + 原上沿），拖上沿、下沿还是整条挪 */
type ActDrag = {
    target: { kind: 'manual'; id: string } | { kind: 'auto'; participant: string; from: number };
    edge: 'top' | 'bottom' | 'move';
    startY: number;
    top: number;
    height: number;
    scale: number;
    rect: SVGRectElement;
};

/** 正在上下拖的消息线：id、线本身与它那行字、占到的上下沿、这一趟挪了多少 */
type MessageDrag = {
    id: string;
    line: SVGElement;
    label: SVGTextElement | null;
    top: number;
    bottom: number;
    startY: number;
    scale: number;
    dy: number;
    moved: boolean;
};

/** 拖框时要跟着挪的一行字：外层的 x/y 与 tspan 自己的 x 原值都留着，免得来回拖越差越远 */
type FrameText = {
    el: SVGTextElement;
    x: number;
    y: number;
    spans: { el: SVGTSpanElement; x: number }[];
};

/** 拉/挪的是图里真片段还是手画框，各自认图上唯一的 id */
type FrameTarget = { kind: 'fragment'; id: string } | { kind: 'free'; id: string };

/** 正在平移的片段框：按下时的框与已存的平移，这一趟挪了多少，四颗把手与删除钮都跟着走 */
type FrameMove = {
    target: FrameTarget;
    startX: number;
    startY: number;
    scale: number;
    box: { left: number; top: number; right: number; bottom: number };
    offsets: SeqFrameOffsets;
    move: { x: number; y: number };
    dx: number;
    dy: number;
    moved: boolean;
    group: SVGGElement;
    handles: SVGGElement[];
    buttonX: number;
    buttonY: number;
};

/** 正在拉的片段框角：拉的是哪一角、按下时的框与框线/角标/标题原值，以及这一趟四边各让了多少 */
type FrameDrag = {
    target: FrameTarget;
    corner: 'tl' | 'tr' | 'bl' | 'br';
    startX: number;
    startY: number;
    scale: number;
    /** 真挪过阈值才算一次拉角：原地按一下不动，别让框自己补长一截 */
    moved: boolean;
    box: { left: number; top: number; right: number; bottom: number };
    offsets: SeqFrameOffsets;
    move: { x: number; y: number };
    lines: { el: SVGLineElement; x1: number; y1: number; x2: number; y2: number }[];
    label: { el: SVGPolygonElement; points: string } | null;
    labelText: { el: SVGTextElement; x: number; y: number } | null;
    titles: FrameText[];
    handles: { el: SVGGElement; corner: 'tl' | 'tr' | 'bl' | 'br' }[];
    edge: { left: number; top: number; right: number; bottom: number };
    buttonX: number;
    buttonY: number;
};

/** @param n 数值 @returns 保留一位小数：源文与坐标都不需要更细 */
function round(n: number): number {
    return Math.round(n * 10) / 10;
}

/** @param text 任意串 @returns 能放进正则里的字面量 */
function regexOf(text: string): string {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 画布坐标里的外接框 */
type CanvasBox = { x1: number; y1: number; x2: number; y2: number };

/** @param rect 框 @param box 另一个框 @returns rect 的四个角落在这个框里的个数 */
function cornersInside(rect: CanvasBox, box: CanvasBox): number {
    const corners = [
        [rect.x1, rect.y1], [rect.x2, rect.y1],
        [rect.x1, rect.y2], [rect.x2, rect.y2],
    ];
    return corners.filter(([x, y]) => x! >= box.x1 && x! <= box.x2 && y! >= box.y1 && y! <= box.y2).length;
}

/** @param a 框 @param b 框 @returns 两框的并集 */
function unionBoxes(a: CanvasBox, b: CanvasBox): CanvasBox {
    return { x1: Math.min(a.x1, b.x1), y1: Math.min(a.y1, b.y1), x2: Math.max(a.x2, b.x2), y2: Math.max(a.y2, b.y2) };
}

/** @param outer 外框 @param inner 内框 @returns inner 是否完整落在 outer 里 */
function boxInsideBox(outer: CanvasBox, inner: CanvasBox): boolean {
    return inner.x1 >= outer.x1 && inner.x2 <= outer.x2 && inner.y1 >= outer.y1 && inner.y2 <= outer.y2;
}

/** @param box 框 @returns 面积 */
function boxArea(box: CanvasBox): number {
    return Math.max(0, box.x2 - box.x1) * Math.max(0, box.y2 - box.y1);
}

/** @param lines 带原坐标的框线 @returns 这些端点的外接框；一条都量不出给 null */
function boxFromLines(lines: readonly { x1: number; y1: number; x2: number; y2: number }[]): FrameDrag['box'] | null {
    let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
    for (const one of lines) {
        left = Math.min(left, one.x1, one.x2); right = Math.max(right, one.x1, one.x2);
        top = Math.min(top, one.y1, one.y2); bottom = Math.max(bottom, one.y1, one.y2);
    }
    return Number.isFinite(left) && Number.isFinite(top) ? { left, top, right, bottom } : null;
}

/**
 * 框线自己的坐标里把已拉过的四边偏移退回去，得到自动排出来的那只框——
 * 手拖的偏移与整框平移都是相对它记的，要量「框里原本有哪几条线」就得先退回这一层
 * @param box 框线自己的外接框（含偏移、不含整框平移） @param offsets 四边偏移
 * @returns 未偏移的自动框
 */
function frameBaseBox(box: FrameDrag['box'], offsets: SeqFrameOffsets):
    { x1: number; y1: number; x2: number; y2: number } {
    return {
        x1: box.left - (offsets.left ?? 0), y1: box.top - (offsets.top ?? 0),
        x2: box.right - (offsets.right ?? 0), y2: box.bottom - (offsets.bottom ?? 0),
    };
}

/**
 * 删除钮跟着框挪一小步：就着它此刻的内联 left/top 累加屏上像素
 * @param el 删除钮 @param dx 屏横增量 @param dy 屏纵增量
 * @returns 无
 */
function nudgeButton(el: HTMLDivElement | null, dx: number, dy: number): void {
    if (!el || (dx === 0 && dy === 0)) return;
    const left = Number.parseFloat(el.style.left), top = Number.parseFloat(el.style.top);
    if (!Number.isFinite(left) || !Number.isFinite(top)) return;
    el.style.left = `${left + dx}px`;
    el.style.top = `${top + dy}px`;
}

/** @param points 角标的多边形点串 @param dx 横向挪多少 @param dy 纵向挪多少 @returns 挪好的点串 */
function shiftPoints(points: string, dx: number, dy: number): string {
    return points.replace(/(-?[\d.]+),(-?[\d.]+)/g,
        (_all, x: string, y: string) => `${round(Number(x) + dx)},${round(Number(y) + dy)}`);
}

/** @param el 一行字 @returns 它的 x/y 与各 tspan 自己的 x；连 x/y 都不全给 null */
function frameTextOf(el: SVGTextElement): FrameText | null {
    const x = el.getAttribute('x'), y = el.getAttribute('y');
    if (x === null || y === null) return null;
    return {
        el, x: Number(x), y: Number(y),
        spans: [...el.querySelectorAll<SVGTSpanElement>('tspan')].flatMap(span => {
            const at = span.getAttribute('x');
            return at === null ? [] : [{ el: span, x: Number(at) }];
        }),
    };
}

/** @param text 那行字 @param dx 横向挪多少 @param dy 纵向挪多少 @returns 无；外层与各 tspan 一起挪 */
function shiftFrameText(text: FrameText, dx: number, dy: number): void {
    text.el.setAttribute('x', String(round(text.x + dx)));
    text.el.setAttribute('y', String(round(text.y + dy)));
    for (const span of text.spans) span.el.setAttribute('x', String(round(span.x + dx)));
}

/** @param text 那行字 @returns 无；放回按下时的位置 */
function restoreFrameText(text: FrameText): void {
    text.el.setAttribute('x', String(text.x));
    text.el.setAttribute('y', String(text.y));
    for (const span of text.spans) span.el.setAttribute('x', String(span.x));
}

/** @param value 数值 @param min 下限 @param max 上限 @returns 夹在中间的数值 */
function clamp(value: number, min: number, max: number): number {
    return Math.max(min, Math.min(max, value));
}

/** @param el 元素 @param name 属性名 @returns 那个属性的数；没有或不是数给 NaN */
function attrOf(el: Element, name: string): number {
    return Number(el.getAttribute(name) ?? NaN);
}

/**
 * @param line 一条消息线（`<line>`；自调用是 `<path>`，拉直前后两种 `d` 都认）
 * @returns 它的起点与终点（画布用户单位）；认不出给 null
 */
function lineEndsOf(line: Element): { x1: number; y1: number; x2: number; y2: number } | null {
    if (line.tagName.toLowerCase() === 'line') {
        const x1 = attrOf(line, 'x1'), y1 = attrOf(line, 'y1'), x2 = attrOf(line, 'x2'), y2 = attrOf(line, 'y2');
        return [x1, y1, x2, y2].every(Number.isFinite) ? { x1, y1, x2, y2 } : null;
    }
    const d = line.getAttribute('d') ?? '';
    /* 自调用拉直之后是 `M x y1 H x2 V y2 H x`：两头都落在同一条生命线上 */
    const folded = /^M\s*([-\d.]+)[ ,\s]+([-\d.]+)\s*H\s*[-\d.]+\s*V\s*([-\d.]+)/.exec(d);
    if (folded) return { x1: Number(folded[1]), y1: Number(folded[2]), x2: Number(folded[1]), y2: Number(folded[3]) };
    const nums = (d.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
    return nums.length >= 4
        ? { x1: nums[0]!, y1: nums[1]!, x2: nums[nums.length - 2]!, y2: nums[nums.length - 1]! } : null;
}

/**
 * 手改顺序图的工作区
 * @param manual 工作区状态（原卡 id + 模型 + 冻着的样式）
 * @returns 面板；源不是结构化顺序图时调用方根本不会打开它
 */
export function SequencePanel({ manual }: { manual: ManualState & { kind: 'sequence' } }): React.JSX.Element {
    const [svg, setSvg] = useState('');                                // 正在展示的那张（异步重画）
    const [title, setTitle] = useState(manual.model.title ?? '');      // 头顶那颗图名
    const source = useManualSource(manual);
    const [editing, setEditing] = useState<Editing | null>(null);      // 开着的改字框
    const [picked, setPicked] = useState<string | null>(null);         // 选中要删的参与者（右上角那颗删除钮跟着它）
    const [mode, setMode] = useState('select');                        // 右栏：select 拖动 / add:xxx 加东西
    const [actPick, setActPick] = useState<string | null>(null);       // 选中的手工激活条 id（上下把手与删除钮跟着它）
    const [msgPick, setMsgPick] = useState<string | null>(null);       // 选中的消息线 id（右上角亮出删除钮）
    const [fragPick, setFragPick] = useState<string | null>(null);     // 选中的交互片段 id
    const [freePick, setFreePick] = useState<string | null>(null);     // 选中的手画交互框 id
    const [preview, setPreview] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null); // 拉消息时那条预览线
    const [fragDraft, setFragDraft] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null); // 拉交互框时的预览框

    const panel = useRef<HTMLElement | null>(null);
    const host = useRef<HTMLDivElement | null>(null);
    const pickedTools = useRef<HTMLDivElement | null>(null);           // 删除钮的座位：贴到选中参与者的右上角
    const pending = useRef<SequenceModel>(manual.model);               // 最近一次落定的模型
    const view = useRef<CanvasView | null>(manual.origin ?? null);     // 取景框：只长不缩，重开时抄存盘那张
    const scrollDebt = useRef<{ dx: number; dy: number } | null>(null); // 取景框向左/上外扩后要补的滚动
    const shown = useRef('');                                          // 屏上那张 SVG 的原文
    const renderToken = useRef(0);                                     // 异步重画的对号：后发的才算数
    const painting = useRef(false);                                    // 重画在路上：这期间不接拖动
    const touched = useRef(false);                                     // 用户动过一笔：那之后才拿几何去改 JSON
    const fitted = useRef(false);
    const fixSpacing = useRef(false);                                  // 删完/添完等新图落屏：量一遍把间距摆对
    const placeNew = useRef<{ id: string; x: number } | null>(null);   // 新加的参与者：等新图落屏摆到点击处
    const press = useRef<Press | null>(null);
    const tap = useRef<{ key: string; at: number } | null>(null);
    const actDrag = useRef<ActDrag | null>(null);                      // 正在拖的激活条
    const msgDrag = useRef<MessageDrag | null>(null);                  // 正在上下拖的消息线
    const frameDrag = useRef<FrameDrag | null>(null);                  // 正在拉的片段框角
    const frameMove = useRef<FrameMove | null>(null);                  // 正在平移的片段框
    const frameDraft = useRef<{ x: number; y: number } | null>(null);  // 拖交互框时按下的那个屏上点
    const revealFree = useRef<string | null>(null);                    // 新画好的框：等它落屏再选中
    const actDel = useRef<{ id: string; x: number; y: number } | null>(null); // 按下在激活条的删除钮上
    const messageFrom = useRef<{ id: string; kind: SeqMessageKind; x: number; y: number; canvasX: number; canvasY: number } | null>(null); // 正拉着的那条消息
    const editor = useRef<ManualEditor<SequenceModel> | null>(null);   // 模板给的工具：缩放与撤回栈
    const addKind: AddableKind | null = mode === 'add:actor' || mode === 'add:boundary'
        ? mode.slice(4) as AddableKind : null;                        // 右栏选中了哪样「加人」
    const messageKind: SeqMessageKind | null = mode === 'msg:sync' ? 'sync'
        : mode === 'msg:async' ? 'async' : mode === 'msg:return' ? 'return' : null; // 右栏选中了哪档消息线

    /* ---------------- 重画 ---------------- */

    /**
     * 照模型重画一张（取景框只长不缩，底色跟着铺满）
     * @param model 要画的模型
     * @param keepView 新加的人还没挪到位时用：别把自动排版里它原本那一格并进来，白长一截
     * @returns 无
     */
    const paint = (model: SequenceModel, keepView = false): Promise<void> => {
        const token = ++renderToken.current;
        painting.current = true;
        return (async (): Promise<void> => {
            const composed = await composeSequenceSvg(model, manual.styleKind, manual.style).catch(() => null);
            if (token !== renderToken.current) return;   // 后发的那一张还没落地，由它收尾
            painting.current = false;
            if (composed === null) {
                revealFree.current = null;   // 这张没画出来：别拿旧图去认新框
                return;
            }

            const natural = viewOfSvg(composed);
            const before = view.current;
            if (natural && !keepView) {
                const next = before ? unionView(natural, before) : natural;
                if (before && (next.minX !== before.minX || next.minY !== before.minY))
                    scrollDebt.current = { dx: before.minX - next.minX, dy: before.minY - next.minY };
                view.current = next;
            }
            const rendered = view.current ? withViewBox(composed, view.current) : composed;
            shown.current = rendered;
            setSvg(rendered);
        })();
    };

    /**
     * @param next 改好的新模型 @param keepView 见 paint：新加的人还没摆好时别并自然框
     * @param input 对应更新后的源 JSON @returns 无；记下改前那份、落定、重画，顺手更新问题表
     */
    const commit = (next: SequenceModel, keepView = false, input: unknown = source.get()): void => {
        if (next === pending.current) return;
        touched.current = true;
        editor.current?.remember(pending.current);
        source.commit(next, input);
        pending.current = next;
        setTitle(next.title ?? '');
        editor.current?.settle(next);
        void paint(next, keepView);
    };

    /**
     * @param next 顺手补好的模型（不是用户点的那一下） @param input 对应源 JSON
     * @returns 无；落定并重画，但不往撤回栈里再记一笔——撤回一次仍回到用户动手之前
     */
    const settle = (next: SequenceModel, input: unknown = source.get()): void => {
        source.commit(next, input);
        pending.current = next;
        editor.current?.settle(next);
        void paint(next);
    };

    /* 进手改区先画一张（左栏问题表由 ManualShell 接上） */
    useEffect(() => {
        void paint(pending.current);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    /* 首眼交给模板的 enterView：适配成预览区那副大小（等比、不放大），取景框对称撑满；
       再把取景框按内容上下对中一回——旧框可能被以前的拖动撑偏，图就贴在一边了。
       之后的拖动与改字不再改缩放 */
    useLayoutEffect(() => {
        if (!svg || fitted.current) return;
        const vb = viewOfSvg(svg);
        if (!vb) return;
        fitted.current = true;
        const entered = editor.current?.enterView(vb) ?? vb;
        const extent = contentExtent();
        const framed = extent && extent.bottom - extent.top <= entered.h
            ? { ...entered, minY: (extent.top + extent.bottom) / 2 - entered.h / 2 } : entered;
        view.current = framed;
        const rendered = withViewBox(svg, framed);
        shown.current = rendered;
        setSvg(rendered);
    }, [svg]);

    /* 取景框向左/上外扩过：画布尺寸换了，把滚动补上同一笔，内容看起来纹丝不动。
       欠账记的是用户单位，这里按屏上那张 SVG 的实际倍数折成像素 */
    useLayoutEffect(() => {
        const debt = scrollDebt.current;
        if (!debt) return;
        scrollDebt.current = null;
        const el = host.current;
        const svgEl = el?.querySelector('svg');
        const view = svgEl?.viewBox.baseVal;
        if (!el || !svgEl || !view || view.width === 0) return;
        const scale = svgEl.getBoundingClientRect().width / view.width;
        el.scrollLeft += debt.dx * scale;
        el.scrollTop += debt.dy * scale;
    }, [svg]);

    /* ---------------- 画布坐标 ---------------- */

    /** @returns 面板内容区的屏幕原点（边框让开） */
    const panelOrigin = (): { left: number; top: number } | null => {
        const el = panel.current;
        if (!el) return null;
        const box = el.getBoundingClientRect();
        return { left: box.left + el.clientLeft, top: box.top + el.clientTop };
    };

    /** @returns 画布里的 SVG 根；还没画出来时 null */
    const svgRoot = (): SVGSVGElement | null => host.current?.querySelector('svg') ?? null;

    /** @returns 屏上这张图的内容上下沿（避开铺底那块白）；量不出给 null */
    const contentExtent = (): { top: number; bottom: number } | null => {
        const root = svgRoot();
        if (!root) return null;
        let top = Infinity, bottom = -Infinity;
        for (const child of root.children) {
            if (!(child instanceof SVGGraphicsElement) || child.classList.contains('xiao-st-bg')) continue;
            const box = child.getBBox();
            if (box.width === 0 && box.height === 0) continue;
            top = Math.min(top, box.y);
            bottom = Math.max(bottom, box.y + box.height);
        }
        return Number.isFinite(top) ? { top, bottom } : null;
    };

    /** @param element 参与者头牌组 @param base SVG 根的屏幕框 @param scale 屏幕像素 / 用户单位 @returns 头牌在画布坐标里的框 */
    const boxOf = (element: Element, base: DOMRect, scale: number): Drag['box'] => {
        const rect = element.getBoundingClientRect();
        return {
            left: (rect.left - base.left) / scale, top: (rect.top - base.top) / scale,
            width: rect.width / scale, height: rect.height / scale,
        };
    };

    /** @param clientX 指针屏横 @param clientY 指针屏纵 @returns 画布（用户单位）坐标 */
    const toCanvas = (clientX: number, clientY: number): { x: number; y: number } => {
        const root = svgRoot();
        const view = root?.viewBox.baseVal;
        const screen = root?.getBoundingClientRect();
        if (!root || !view || !screen || screen.width === 0) return { x: clientX, y: clientY };
        const scale = screen.width / view.width;
        return { x: view.x + (clientX - screen.left) / scale, y: view.y + (clientY - screen.top) / scale };
    };

    /** @param clientX 指针屏横 @param clientY 指针屏纵 @returns 面板像素坐标（预览线按它画） */
    const atPanel = (clientX: number, clientY: number): { x: number; y: number } => {
        const box = panel.current?.getBoundingClientRect();
        return {
            x: clientX - (box?.left ?? 0) - (panel.current?.clientLeft ?? 0),
            y: clientY - (box?.top ?? 0) - (panel.current?.clientTop ?? 0),
        };
    };

    /**
     * @param x 画布坐标里的横坐标 @returns 离它最近的生命线；比 LIFELINE_RANGE 还远就给 null
     */
    const nearestLifeline = (x: number): { id: string; x: number } | null => {
        let found: { id: string; x: number } | null = null, nearest = LIFELINE_RANGE;
        for (const line of svgRoot()?.querySelectorAll('[data-et="life-line"]') ?? []) {
            const id = line.getAttribute('data-id') ?? line.getAttribute('name');
            const at = Number(line.getAttribute('x1'));
            if (!id || !Number.isFinite(at)) continue;
            const distance = Math.abs(x - at);
            if (distance < nearest) { nearest = distance; found = { id, x: at }; }
        }
        return found;
    };

    /**
     * 量下每位参与者在画布坐标（相对取景框原点，与拖动同一套）里的横向框，从左到右排好
     * @returns 参与者 id、左沿与宽；框含名字与图形；图还没画出来时给空表
     */
    const participantBoxes = (): { id: string; left: number; width: number }[] => {
        const root = svgRoot();
        const view = root?.viewBox.baseVal;
        const screen = root?.getBoundingClientRect();
        if (!root || !view || view.width === 0 || !screen || screen.width === 0) return [];

        const scale = screen.width / view.width;
        return [...root.querySelectorAll('[data-et="participant"][data-id]')].flatMap(element => {
            const id = element.getAttribute('data-id');
            if (!id) return [];
            const rect = element.getBoundingClientRect();
            return [{ id, left: (rect.left - screen.left) / scale, width: rect.width / scale }];
        }).sort((first, second) => first.left - second.left);
    };

    /* ---------------- 拖参与者 ---------------- */

    /**
     * 按下头牌时把这一趟要用的账一次量齐：自己的框、别人的框、能拖到的最低处
     * @param event 按下那一笔 @param element 头牌组 @param root SVG 根
     * @returns 拖动状态；量不出画布时 null
     */
    const startDrag = (event: React.PointerEvent<HTMLDivElement>, element: SVGElement, root: SVGSVGElement): Drag | null => {
        const base = root.getBoundingClientRect();
        const view = root.viewBox.baseVal;
        if (painting.current || base.width === 0 || view.width === 0) return null;

        const scale = base.width / view.width;
        const id = element.getAttribute('data-id') ?? '';
        const others = [...(host.current?.querySelectorAll('[data-et="participant"][data-id]') ?? [])]
            .filter(one => one !== element) as SVGElement[];
        const lifeline = host.current?.querySelector(`[data-et="life-line"][data-id="${CSS.escape(id)}"]`);
        const lifelineEnd = Number(lifeline?.getAttribute('y2') ?? NaN);

        return {
            id, element, others,
            startX: event.clientX, startY: event.clientY,
            box: boxOf(element, base, scale),
            othersBoxes: others.map(one => boxOf(one, base, scale)),
            bottomLimit: Number.isFinite(lifelineEnd) ? lifelineEnd - view.y : view.height,
            scale, view: { w: view.width, h: view.height },
            dx: 0, dy: 0, moved: false,
        };
    };

    /** @param element 头牌组 @returns 上一次画好的横向、纵向位移（头牌组上只有这一种 transform） */
    const placedAt = (element: Element): { x: number; y: number } => {
        const found = /translate\(\s*(-?[\d.]+)[ ,]+(-?[\d.]+)\s*\)/.exec(element.getAttribute('transform') ?? '');
        return found ? { x: Number(found[1]), y: Number(found[2]) } : { x: 0, y: 0 };
    };

    /**
     * 把这一趟的增量叠到元素已经落好的位移上（属性里那份不能丢）
     * @param element 头牌组 @param dx 横向增量 @param dy 纵向增量
     * @returns 可直接进 style 的 transform
     */
    const stacked = (element: Element, dx: number, dy: number): string => {
        const base = placedAt(element);
        return `translate(${round(base.x + dx)}px, ${round(base.y + dy)}px)`;
    };

    /**
     * 指针走到哪，框跟到哪：横向随指针（夹在画布内），纵向整行一起抬落
     * @param drag 拖动状态 @param clientX 指针 x @param clientY 指针 y
     * @returns 无
     */
    const follow = (drag: Drag, clientX: number, clientY: number): void => {
        const rawX = (clientX - drag.startX) / drag.scale;
        const rawY = (clientY - drag.startY) / drag.scale;
        const { box } = drag;
        drag.dx = clamp(rawX, EDGE - box.left, drag.view.w - EDGE - box.left - box.width);
        drag.dy = clamp(rawY, EDGE - box.top, Math.min(
            drag.view.h - EDGE - box.top - box.height, drag.bottomLimit - box.top - box.height));

        /* 上一层已经落过的位移写在 transform 属性里：CSS 这一层只叠这一趟的增量 */
        drag.element.style.transform = stacked(drag.element, drag.dx, drag.dy);
        drag.others.forEach(one => { one.style.transform = stacked(one, 0, drag.dy); });
    };

    /**
     * 落点校正：先看离别的框是不是太近，太近就挪到最近的可放位置
     * @param desired 想要的左沿 @param width 这一位的框宽 @param others 别人的框 @param viewW 画布宽
     * @returns 允许的框左沿
     */
    const allowedLeftAt = (desired: number, width: number, others: { left: number; width: number }[], viewW: number): number => {
        const min = EDGE, max = viewW - EDGE - width;
        const fits = (left: number): boolean => others.every(other =>
            left + width + MIN_GAP <= other.left || left >= other.left + other.width + MIN_GAP);
        /* 离得够远就落回原位，只有挤着了才往最近的可放处挪 */
        const anchor = clamp(desired, min, max);
        if (fits(anchor)) return anchor;

        const candidates = [min, max,
            ...others.flatMap(other => [other.left - MIN_GAP - width, other.left + other.width + MIN_GAP])]
            .filter(left => left >= min && left <= max && fits(left));
        const pool = candidates.length > 0 ? candidates : [anchor];

        return pool.reduce((best, left) => Math.abs(left - anchor) < Math.abs(best - anchor) ? left : best, pool[0]!);
    };

    /**
     * 松手定案：横向落到最近的可放处，纵向整行对齐到这一头；模型记好就重画存盘
     * @param drag 拖动状态 @param clientX 指针 x @param clientY 指针 y
     * @returns 无
     */
    const finishDrag = (drag: Drag, clientX: number, clientY: number): void => {
        follow(drag, clientX, clientY);
        drag.dx = allowedLeftAt(drag.box.left + drag.dx, drag.box.width, drag.othersBoxes, drag.view.w) - drag.box.left;
        drag.element.style.transform = stacked(drag.element, drag.dx, drag.dy);

        const one = pending.current.participants.find(item => item.id === drag.id);
        if (!one) return;
        const x = round((one.x ?? 0) + drag.dx), y = round((one.y ?? 0) + drag.dy);
        if (x === (one.x ?? 0) && y === (one.y ?? 0)) {
            drag.element.style.removeProperty('transform');
            drag.others.forEach(item => item.style.removeProperty('transform'));
            return;
        }

        /* 拖动只是平移，不必再整体重排一遍：把这一趟的增量直接落到屏上那张图上，
           模型里存的仍是相对自动排版的总位移。这样松手就定住，不会闪回原位再跳过去 */
        const next: SequenceModel = {
            ...pending.current,
            participants: pending.current.participants.map(item =>
                item.id === drag.id ? { ...item, x, y } : { ...item, y }),
        };
        const step: SequenceModel = {
            ...pending.current,
            participants: pending.current.participants.map(item => ({
                ...item, x: item.id === drag.id ? drag.dx : 0, y: drag.dy,
            })),
        };
        let placed = placeSequenceParticipants(shown.current, step);

        /* 松手后这一排头牌的实际四至：快蹭到取景框边就整块外扩，底色与画布一起长，
           下次再拖就还有地方去，内容也不会停在框外被切成一半 */
        if (view.current) {
            const current = view.current;
            const boxes = [
                { ...drag.box, left: drag.box.left + drag.dx, top: drag.box.top + drag.dy },
                ...drag.othersBoxes.map(other => ({ ...other, top: other.top + drag.dy })),
            ];
            const bounds = {
                minX: Math.min(...boxes.map(box => box.left)) + current.minX,
                minY: Math.min(...boxes.map(box => box.top)) + current.minY,
                maxX: Math.max(...boxes.map(box => box.left + box.width)) + current.minX,
                maxY: Math.max(...boxes.map(box => box.top + box.height)) + current.minY,
            };
            const grown = growView(current, bounds, drag.scale);
            if (grown) {
                view.current = grown.view;
                /* 欠的滚动按用户单位记，上屏时再按当时的显示倍数折像素 */
                scrollDebt.current = { dx: current.minX - grown.view.minX, dy: current.minY - grown.view.minY };
                placed = withViewBox(placed, grown.view);
            }
        }

        editor.current?.remember(pending.current);
        source.commit(next, source.get());
        pending.current = next;
        editor.current?.settle(next);
        shown.current = placed;
        setSvg(placed);
    };

    /* ---------------- 加参与者 ---------------- */

    /**
     * @param event 落下那一笔 @param kind 加火柴人还是对象
     * @returns 无；在最后接一位，等新图落屏挪到点击处
     */
    const addParticipantAt = (event: React.PointerEvent<HTMLDivElement>, kind: AddableKind): void => {
        const at = toCanvas(event.clientX, event.clientY);
        const next = addParticipant(pending.current, kind);
        const id = next.participants[next.participants.length - 1]?.id;
        if (!id) return;
        placeNew.current = { id, x: at.x };
        const added = next.participants[next.participants.length - 1];
        if (added) commit(next, true, sequenceAddParticipant(source.get(), added));
    };

    /* 新参与者先按自动排版的默认位置落屏：量出它和别人的框，再把它摆到点击处——
       挤着谁就往最近的可放位置挪（与拖动松手同一把尺子）；右沿顶出取景框就把框长长 */
    useLayoutEffect(() => {
        const seat = placeNew.current;
        if (!seat || !svg) return;
        placeNew.current = null;

        const boxes = participantBoxes();
        const own = boxes.find(box => box.id === seat.id);
        const frame = view.current;
        if (!own || !frame) return;

        const others = boxes.filter(box => box.id !== seat.id);
        const left = allowedLeftAt(seat.x - frame.minX - own.width / 2, own.width, others, frame.w);
        const shift = round(left - own.left);
        const farRight = Math.max(left + own.width, ...others.map(box => box.left + box.width));
        const over = farRight - frame.w;
        const widened = over > -VIEW_GROW_AT
            ? { ...frame, w: frame.w + Math.max(VIEW_GROW_BY, over + VIEW_GROW_AT) } : frame;
        if (widened !== frame) view.current = widened;

        /* 正好落在点击处、框也不用长：屏上这张就是最终样子 */
        if (shift === 0) {
            if (widened === frame) return;
            const rendered = withViewBox(shown.current, widened);
            shown.current = rendered;
            setSvg(rendered);
            return;
        }

        const next: SequenceModel = {
            ...pending.current,
            participants: pending.current.participants.map(one =>
                one.id === seat.id ? { ...one, x: round((one.x ?? 0) + shift) } : one),
        };
        const input = source.get();
        source.commit(next, input);
        pending.current = next;
        editor.current?.settle(next);
        void paint(next, true);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [svg]);

    /* 新画好的手画框：等它落屏再选中，四角把手与删除钮才好一次摆对 */
    useLayoutEffect(() => {
        const id = revealFree.current;
        if (id === null || !svg || !svg.includes(`data-et="free-frame" data-id="${id}"`)) return;
        revealFree.current = null;
        setFreePick(id);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [svg]);

    /* ---------------- 消息线 ---------------- */

    /** @param id 消息 id @returns 模型里那一条；认不出给 undefined */
    const messageEntryOf = (id: string): ReturnType<typeof flattenMessages>[number] | undefined =>
        flattenMessages(pending.current).find(entry => entry.message.id === id);

    /** @param id 消息 id @returns 屏上那条线 */
    const messageElement = (id: string): Element | null =>
        host.current?.querySelector(`[data-et="message"][data-id="${CSS.escape(id)}"]`) ?? null;

    /** @param id 消息 id @returns 它那行字 */
    const messageLabelOf = (id: string): SVGTextElement | null =>
        host.current?.querySelector<SVGTextElement>(`text.messageText[data-id="${CSS.escape(id)}"]`) ?? null;

    /**
     * @param target 指针压着的那件 @returns 它压在哪条消息上（消息 id）：线本身或它那行字；不是消息给 null
     */
    const messageAt = (target: Element): string | null => {
        const hit = target.closest('[data-et="message"][data-id], text.messageText[data-id]');
        return hit?.getAttribute('data-id') ?? null;
    };

    /**
     * 按住一条已有的消息线：量好它占到的上下沿，记着这一趟
     * @param event 按下那一笔 @param line 屏上那条线 @param id 消息 id
     * @returns 无；量不出线或画布时什么都不做
     */
    const startMessageShift = (event: React.PointerEvent<HTMLDivElement>, line: Element, id: string): void => {
        const root = svgRoot();
        const view = root?.viewBox.baseVal, screen = root?.getBoundingClientRect();
        const ends = lineEndsOf(line);
        if (!view || !screen || screen.width === 0 || !ends) return;
        msgDrag.current = {
            id, line: line as SVGElement, label: messageLabelOf(id),
            top: Math.min(ends.y1, ends.y2), bottom: Math.max(ends.y1, ends.y2),
            startY: event.clientY, scale: screen.width / view.width, dy: 0, moved: false,
        };
    };

    /**
     * @param drag 正在拖的那条消息 @param clientY 指针屏纵
     * @returns 无；线连同那行字就地上下挪（松手才写回模型）
     */
    const followMessageShift = (drag: MessageDrag, clientY: number): void => {
        if (!drag.moved && Math.abs(clientY - drag.startY) <= TAP_SLOP) return;
        drag.moved = true;

        const frame = view.current;
        const by = (clientY - drag.startY) / drag.scale;
        drag.dy = clamp(by, frame ? frame.minY - drag.top : -Infinity, frame ? frame.minY + frame.h - drag.bottom : Infinity);
        const move = `translate(0 ${round(drag.dy)})`;
        drag.line.setAttribute('transform', move);
        drag.label?.setAttribute('transform', move);
    };

    /** @param drag 松手的那条消息 @returns 无；按落点重排所在层与片段归属，位置没变才只记纵位移（撤回算一步） */
    const finishMessageShift = (drag: MessageDrag): void => {
        const entry = messageEntryOf(drag.id);
        if (!entry) return resetMessageShift(drag);

        const desiredY = drag.top + drag.dy;
        const containerPath = messageContainerAtY(pending.current, desiredY) ?? [];
        const layer = layerStepsOf(pending.current, containerPath) ?? pending.current.steps;
        const index = messageIndexIn(layer, desiredY, drag.id);
        const oldContainer = entry.path.slice(0, -1);
        const oldIndex = entry.path[entry.path.length - 1] ?? -1;
        const sameLayer = containerPath.length === oldContainer.length
            && containerPath.every((one, at) => one === oldContainer[at]);

        /* 没跨过别的消息与片段边界：只记这一趟的纵位移 */
        if (sameLayer && index === oldIndex) {
            const dy = round((entry.message.dy ?? 0) + drag.dy);
            const next = shiftMessage(pending.current, entry.path, dy);
            /* 一动没动（或又拖回原位）：模型不变，屏上那条临时平移得撤掉 */
            if (next === pending.current) return resetMessageShift(drag);
            return commit(next);
        }

        /* 跨过了消息或交互框/分支边界：挪进目标层，JSON 的步骤次序与嵌套跟着改 */
        const next = moveMessage(pending.current, entry.path, containerPath, index);
        if (next === pending.current) return resetMessageShift(drag);
        commit(next, false, sequenceMoveMessage(source.get(), entry.path, containerPath, index));
    };

    /** @param drag 被系统抽走的那条消息 @returns 无；线与那行字都放回原处，模型不动 */
    const resetMessageShift = (drag: MessageDrag): void => {
        drag.line.removeAttribute('transform');
        drag.label?.removeAttribute('transform');
    };

    /* ---------------- 手画交互框的成员 ---------------- */

    /**
     * 框里那些消息线：按起点落在框里认，一条是一对 from/to，外加那行正文——
     * 同一对参与者之间可能有好几条（自消息最常见），写进 JSON 才分得清是哪一条
     * @param frame 手画框 @returns 框住了哪几条线的两头与正文
     */
    const frameLinesOf = (frame: SequenceModel['frames'][number]): SeqFrameLine[] => {
        const left = Math.min(frame.x1, frame.x2), right = Math.max(frame.x1, frame.x2);
        const top = Math.min(frame.y1, frame.y2), bottom = Math.max(frame.y1, frame.y2);
        /** @param x 横坐标 @param y 纵坐标 @returns 这一点在不在框里（边上算在里头） */
        const inside = (x: number, y: number): boolean => x >= left && x <= right && y >= top && y <= bottom;
        const labelOf = new Map(pending.current.participants.map(one => [one.id, one.label]));
        const messages = new Map(flattenMessages(pending.current).map(entry => [entry.message.id, entry]));

        return [...(host.current?.querySelectorAll('[data-et="message"][data-id]') ?? [])].flatMap(line => {
            const ends = lineEndsOf(line);
            if (!ends || !inside(ends.x1, ends.y1)) return [];
            const from = labelOf.get(line.getAttribute('data-from') ?? '') ?? '';
            const to = labelOf.get(line.getAttribute('data-to') ?? '') ?? '';
            const text = messages.get(line.getAttribute('data-id') ?? '')?.message.text;
            return [{ from, to, ...(text ? { text } : {}) }];
        });
    };

    /* 框画完、拖过、拉过，或消息挪了/删了之后：按几何把成员清单重算一遍写回模型（源 JSON 只存这份）。
       这一笔不占撤回步，也不动框的坐标；算出来跟存的一样就不重画。
       刚打开还没动手时成员原样用 JSON 里那份，不拿几何去改 */
    useLayoutEffect(() => {
        if (!svg || painting.current || !touched.current || pending.current.frames.length === 0) return;
        let next = pending.current;
        for (const frame of pending.current.frames)
            next = setFreeFrameLines(next, frame.id, frameLinesOf(frame));
        if (next !== pending.current) settle(next);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [svg]);

    /* ---------------- 手工激活条 ---------------- */

    /**
     * 屏上那张补上激活条的家具：上下边中点各一颗黑方点（透明热区大一圈），右上角一颗删除钮
     * @param svg 屏上那张（宽高由统一模板按倍数补）@param index 选中的激活条
     * @returns 带上家具的那张；没选中或找不到那条时原样退回
     */
    const withActivationUi = (svg: string, id: string | null): string => {
        if (id === null) return svg;
        const bar = new RegExp(`<rect\\b[^>]*\\bdata-et="activation"[^>]*\\bdata-id="${regexOf(id)}"[^>]*>`).exec(svg)?.[0] ?? '';
        const x = attrNumber(bar, 'x'), y = attrNumber(bar, 'y');
        const width = attrNumber(bar, 'width'), height = attrNumber(bar, 'height');
        if (x === null || y === null || width === null || height === null) return svg;

        const center = x + width / 2;
        /** @param edge 上沿还是下沿 @param at 边中点的纵坐标 @returns 一颗黑方点（带一圈透明热区） */
        const grip = (edge: 'top' | 'bottom', at: number): string =>
            `<g data-seq-handle="${edge}" data-seq-act="${id}" style="cursor:ns-resize">` +
            `<rect x="${center - 7}" y="${at - 7}" width="14" height="14" fill="transparent"></rect>` +
            `<rect x="${center - 2.5}" y="${at - 2.5}" width="5" height="5" fill="#000"></rect></g>`;
        const killX = x + width + 9, killY = y - 9;
        const kill = `<g data-seq-del="${id}" style="cursor:pointer">` +
            `<circle cx="${killX}" cy="${killY}" r="10" fill="transparent"></circle>` +
            `<circle cx="${killX}" cy="${killY}" r="6" fill="#fff" stroke="#d64545" stroke-width="1.2"></circle>` +
            `<path d="M${killX - 2.2} ${killY - 2.2}L${killX + 2.2} ${killY + 2.2}` +
            `M${killX + 2.2} ${killY - 2.2}L${killX - 2.2} ${killY + 2.2}" stroke="#d64545" stroke-width="1.2" fill="none"></path></g>`;
        return svg.replace('</svg>',
            `<g data-seq-ui>${grip('top', y)}${grip('bottom', y + height)}${kill}</g></svg>`);
    };

    /**
     * @param y 新条的上沿 @param h 新条的高 @param lineX 生命线的 x
     * @returns 原图自带（照消息画出来、不在模型里）的激活条里，有没有落在这一段上的
     */
    const autoActivationAt = (y: number, h: number, lineX: number): boolean => {
        const group = svgRoot()?.querySelector('g.xiao-activations');
        if (!group) return false;
        return [...group.querySelectorAll('rect')].some(bar => {
            const x = Number(bar.getAttribute('x')), top = Number(bar.getAttribute('y'));
            const width = Number(bar.getAttribute('width')), height = Number(bar.getAttribute('height'));
            return Number.isFinite(x) && Number.isFinite(top) && Number.isFinite(width) && Number.isFinite(height)
                && Math.abs(x + width / 2 - lineX) < 1
                && top < y + h && y < top + height;
        });
    };

    /** @param event 落下那一笔 @returns 无；在最近的生命线上落一条激活条（叠着就右移一档） */
    const addActivationAt = (event: React.PointerEvent<HTMLDivElement>): void => {
        const at = toCanvas(event.clientX, event.clientY);
        const line = nearestLifeline(at.x);
        if (!line) return;

        /* 先给的高度不许顶出取景框：落点太高太低就往里收一收 */
        const frame = view.current;
        const y = frame ? clamp(at.y, frame.minY, frame.minY + frame.h - DEFAULT_ACT_H) : at.y;
        /* 原图自带的那条也占了一档；加的时候不选中，免得把手热区把「原地再叠一条」抢走 */
        const base = autoActivationAt(y, DEFAULT_ACT_H, line.x) ? ACTIVATION_STEP : 0;
        commit(addActivation(pending.current, line.id, y, DEFAULT_ACT_H, base));
    };

    /**
     * 按下一条激活条，记下这一趟要用的账
     * @param event 按下那一笔 @param rect 屏上那条矩形 @param target 拖手工条还是原图自带那条 @param edge 拖上沿、下沿，还是按在身上准备整条挪
     * @returns 无
     */
    const startActDrag = (event: React.PointerEvent<HTMLDivElement>, rect: SVGRectElement,
        target: ActDrag['target'], edge: ActDrag['edge']): void => {
        const root = svgRoot();
        const view = root?.viewBox.baseVal;
        const screen = root?.getBoundingClientRect();
        if (!view || !screen || screen.width === 0) return;
        actDrag.current = {
            target, edge, startY: event.clientY,
            top: Number(rect.getAttribute('y') ?? 0), height: Number(rect.getAttribute('height') ?? 0),
            scale: screen.width / view.width, rect,
        };
        /* 拖边时家具先藏起来（上下沿在动，把手跟不上）；整条挪时家具跟着条一起平移，不用藏 */
        if (edge !== 'move') {
            const ui = host.current?.querySelector<SVGGElement>('[data-seq-ui]');
            if (ui) ui.style.display = 'none';
        }
        event.currentTarget.setPointerCapture(event.pointerId);
    };

    /**
     * @param participant 条贴谁 @param top 自动条的上沿（就是开条那条箭头落下的高度）
     * @returns 是哪条消息开的这条（消息 id）；认不出给 undefined
     */
    const openerOf = (participant: string, top: number): string | undefined => {
        const lines = [...(host.current?.querySelectorAll('[data-et="message"][data-id]') ?? [])];
        const opener = lines.find(line => {
            const ends = lineEndsOf(line);
            return ends !== null && !(line.getAttribute('class') ?? '').includes('messageLine1')
                && line.getAttribute('data-to') === participant && Math.abs(ends.y2 - top) < 0.5;
        });
        return opener?.getAttribute('data-id') ?? undefined;
    };

    /**
     * @param drag 收手的那条激活条
     * @returns 无；手工条把量到的上沿/高写回模型；原图自带那条认领成手工条（自动那层摘掉、手工这叠补上，位置不变）
     */
    const finishActDrag = (drag: ActDrag): void => {
        const y = Number(drag.rect.getAttribute('y') ?? drag.top);
        const height = Number(drag.rect.getAttribute('height') ?? drag.height);
        if (drag.target.kind === 'auto') {
            const next = materializeActivation(pending.current, drag.target.participant,
                drag.target.from, round(y), round(height), openerOf(drag.target.participant, drag.target.from));
            setActPick(next.activations[next.activations.length - 1]?.id ?? null);
            commit(next);
            return;
        }
        const id = drag.target.id;
        const next = drag.edge === 'move'
            ? moveActivation(pending.current, id, round(y))
            : resizeActivation(pending.current, id, round(y), round(height));
        if (next === pending.current) {
            /* 一动没动：家具放回来，不必重画；按在条身上没挪就是单击选中 */
            const ui = host.current?.querySelector<SVGGElement>('[data-seq-ui]');
            if (ui) { ui.style.display = ''; ui.removeAttribute('transform'); }
            if (drag.edge === 'move') setActPick(id);
            return;
        }
        commit(next);
    };

    /** @param id 哪条激活条 @returns 无；删掉它，选中态一并收掉 */
    const deleteActivation = (id: string): void => {
        setActPick(null);
        commit(removeActivation(pending.current, id));
    };

    /* ---------------- 片段框 ---------------- */

    /**
     * 屏上那张补上片段框的四角把手：小黑方点（外圈透明热区大一圈），只给选中且带框线的普通片段
     * @param svg 屏上那张（宽高由统一模板按倍数补）@param id 选中的片段 id
     * @returns 带上把手的那张；没选中、是 `rect` 那种、或认不出框时原样退回
     */
    const withFragmentUi = (svg: string, id: string | null): string => {
        if (id === null) return svg;
        const entry = drawnFragments(pending.current).find(one => one.fragment.id === id);
        if (!entry || entry.fragment.fragment === 'rect') return svg;
        const box = frameBoxAt(svg, id);
        if (!box) return svg;

        /* 整框平移是加在组上的 transform，框线属性还是老坐标：摆把手时得把这段平移算进来 */
        const move = entry.fragment.move ?? { x: 0, y: 0 };
        const left = box.left + move.x, right = box.right + move.x;
        const top = box.top + move.y, bottom = box.bottom + move.y;
        const handles = (['tl', 'tr', 'bl', 'br'] as const).map(corner => {
            const x = corner === 'tl' || corner === 'bl' ? left : right;
            const y = corner === 'tl' || corner === 'tr' ? top : bottom;
            const cursor = corner === 'tl' || corner === 'br' ? 'nwse-resize' : 'nesw-resize';
            return `<g data-seq-frame="${id}" data-seq-corner="${corner}" style="cursor:${cursor}">` +
                `<rect x="${x - 7}" y="${y - 7}" width="14" height="14" fill="transparent"></rect>` +
                `<rect x="${x - 2.5}" y="${y - 2.5}" width="5" height="5" fill="#000"></rect></g>`;
        }).join('');
        return svg.replace('</svg>', `<g data-seq-frame-ui>${handles}</g></svg>`);
    };

    /**
     * 屏上那张补上手画框的四角把手：与片段框同款，坐标直接取模型里记的两个角
     * @param svg 屏上那张 @param id 选中的手画框 id
     * @returns 带上把手的那张；没选中或 id 不在图上时原样退回
     */
    const withFreeFrameUi = (svg: string, id: string | null): string => {
        if (id === null) return svg;
        const one = pending.current.frames.find(frame => frame.id === id);
        /* 新画的框还没落屏时先不摆把手，免得它们悬在空处 */
        if (!one || !svg.includes(`data-et="free-frame" data-id="${id}"`)) return svg;
        const left = Math.min(one.x1, one.x2), right = Math.max(one.x1, one.x2);
        const top = Math.min(one.y1, one.y2), bottom = Math.max(one.y1, one.y2);
        const handles = (['tl', 'tr', 'bl', 'br'] as const).map(corner => {
            const x = corner === 'tl' || corner === 'bl' ? left : right;
            const y = corner === 'tl' || corner === 'tr' ? top : bottom;
            const cursor = corner === 'tl' || corner === 'br' ? 'nwse-resize' : 'nesw-resize';
            return `<g data-seq-free-handle="${id}" data-seq-corner="${corner}" style="cursor:${cursor}">` +
                `<rect x="${x - 7}" y="${y - 7}" width="14" height="14" fill="transparent"></rect>` +
                `<rect x="${x - 2.5}" y="${y - 2.5}" width="5" height="5" fill="#000"></rect></g>`;
        }).join('');
        return svg.replace('</svg>', `<g data-seq-free-ui>${handles}</g></svg>`);
    };

    /**
     * 按住片段框的一角，把这一趟要用的原值全部量下来
     * @param event 按下那一笔 @param handle 那一颗把手
     * @returns 无；量不出框时什么都不做
     */
    const startFrameDrag = (event: React.PointerEvent<HTMLDivElement>, handle: SVGGElement): void => {
        const freeId = handle.getAttribute('data-seq-free-handle');
        const target: FrameTarget = freeId !== null
            ? { kind: 'free', id: freeId }
            : { kind: 'fragment', id: handle.getAttribute('data-seq-frame') ?? '' };
        const corner = handle.getAttribute('data-seq-corner') as FrameDrag['corner'];
        const root = svgRoot();
        const group = target.kind === 'free' ? freeFrameElement(target.id) : fragmentElement(target.id);
        const view = root?.viewBox.baseVal, screen = root?.getBoundingClientRect();
        if (!group || !view || !screen || screen.width === 0) return;

        const lines = [...group.querySelectorAll('line')].flatMap(element => {
            const x1 = Number(element.getAttribute('x1')), y1 = Number(element.getAttribute('y1'));
            const x2 = Number(element.getAttribute('x2')), y2 = Number(element.getAttribute('y2'));
            return [x1, y1, x2, y2].every(Number.isFinite) ? [{ el: element, x1, y1, x2, y2 }] : [];
        });
        const box = boxFromLines(lines);
        if (!box) return;

        const entry = target.kind === 'fragment'
            ? drawnFragments(pending.current).find(one => one.fragment.id === target.id) : undefined;
        const offsets = entry?.fragment.frame ?? {};
        const labelEl = group.querySelector<SVGPolygonElement>('polygon.labelBox');
        const textEl = group.querySelector<SVGTextElement>('text.labelText');
        /* 卡片旁那行标题（可能折成好几行）也跟着卡片走 */
        const titles = [...group.querySelectorAll<SVGTextElement>('text.loopText')].flatMap(el => {
            const one = frameTextOf(el);
            return one ? [one] : [];
        });
        /* 四颗黑点都得跟着框走：每颗认住自己是哪一角，拖动时各挪各的 */
        const handles = [...(host.current?.querySelectorAll<SVGGElement>('[data-seq-corner]') ?? [])]
            .flatMap((el): FrameDrag['handles'] => {
                const at = el.getAttribute('data-seq-corner');
                return at === 'tl' || at === 'tr' || at === 'bl' || at === 'br' ? [{ el, corner: at }] : [];
            });
        frameDrag.current = {
            target, corner, startX: event.clientX, startY: event.clientY,
            scale: screen.width / view.width, moved: false, box, offsets,
            move: entry?.fragment.move ?? { x: 0, y: 0 },
            lines, handles, titles,
            label: labelEl ? { el: labelEl, points: labelEl.getAttribute('points') ?? '' } : null,
            labelText: textEl
                ? { el: textEl, x: Number(textEl.getAttribute('x')), y: Number(textEl.getAttribute('y')) } : null,
            edge: { left: 0, top: 0, right: 0, bottom: 0 },
            buttonX: 0, buttonY: 0,
        };
        event.currentTarget.setPointerCapture(event.pointerId);
    };

    /**
     * @param drag 正在拉的那颗角 @param clientX 指针屏横 @param clientY 指针屏纵
     * @returns 无；按新的四边把框线、角标与把手就地摆好（松手才写回模型）
     */
    const followFrameDrag = (drag: FrameDrag, clientX: number, clientY: number): void => {
        if (!drag.moved && Math.hypot(clientX - drag.startX, clientY - drag.startY) <= TAP_SLOP) return;
        drag.moved = true;
        const byX = (clientX - drag.startX) / drag.scale;
        const byY = (clientY - drag.startY) / drag.scale;
        const { box } = drag;
        const hasLeft = drag.corner === 'tl' || drag.corner === 'bl';
        const hasTop = drag.corner === 'tl' || drag.corner === 'tr';
        const hasRight = !hasLeft, hasBottom = !hasTop;

        /* 拉出来的边收在取景框里：把手与框线不会被 SVG 的 viewBox 裁掉，也不许把框拉翻。
           框若整只挪过，取景框先退回框线自己的坐标里再比 */
        const bounds = view.current, pad = FRAME_EDGE, moved = drag.move;
        const minX = bounds ? bounds.minX + pad - moved.x : -Infinity;
        const maxX = bounds ? bounds.minX + bounds.w - pad - moved.x : Infinity;
        const minY = bounds ? bounds.minY + pad - moved.y : -Infinity;
        const maxY = bounds ? bounds.minY + bounds.h - pad - moved.y : Infinity;
        const left = hasLeft ? clamp(box.left + byX, minX, box.right - MIN_FRAME_W) : box.left;
        const right = hasRight ? clamp(box.right + byX, box.left + MIN_FRAME_W, maxX) : box.right;
        const top = hasTop ? clamp(box.top + byY, minY, box.bottom - MIN_FRAME_H) : box.top;
        const bottom = hasBottom ? clamp(box.bottom + byY, box.top + MIN_FRAME_H, maxY) : box.bottom;
        drag.edge = { left: left - box.left, right: right - box.right, top: top - box.top, bottom: bottom - box.bottom };

        /* 自动排版的落笔次序固定：上、右、下、左，再往后是各段那条横线——按次序认边，
           框被压成 0 高/0 宽时也不会把上下两条认成同一条 */
        drag.lines.forEach((one, index) => {
            const [x1, x2, y1, y2]: [number, number, number | null, number | null] = index === 0
                ? [left, right, top, top]
                : index === 1 ? [right, right, top, bottom]
                    : index === 2 ? [left, right, bottom, bottom]
                        : index === 3 ? [left, left, top, bottom]
                            : [left, right, null, null];
            one.el.setAttribute('x1', String(round(x1)));
            one.el.setAttribute('x2', String(round(x2)));
            if (y1 !== null) one.el.setAttribute('y1', String(round(y1)));
            if (y2 !== null) one.el.setAttribute('y2', String(round(y2)));
        });

        /* 角标、角标上那行字与卡片旁那行标题都只跟着左上角走，字号与卡片本身都不动 */
        const dx = left - box.left, dy = top - box.top;
        if (drag.label) drag.label.el.setAttribute('points', shiftPoints(drag.label.points, dx, dy));
        if (drag.labelText) {
            drag.labelText.el.setAttribute('x', String(round(drag.labelText.x + dx)));
            drag.labelText.el.setAttribute('y', String(round(drag.labelText.y + dy)));
        }
        for (const title of drag.titles) shiftFrameText(title, dx, dy);
        /* 四颗黑点各回各位：左上/左下跟着左沿，右上/右下跟着右沿；上排跟着上沿，下排跟着下沿 */
        for (const one of drag.handles) {
            const mx = one.corner === 'tl' || one.corner === 'bl' ? left - box.left : right - box.right;
            const my = one.corner === 'tl' || one.corner === 'tr' ? top - box.top : bottom - box.bottom;
            one.el.setAttribute('transform', `translate(${round(mx)} ${round(my)})`);
        }
        /* 删除钮钉在右上角：右沿或上沿一动，它也得跟着 */
        const buttonX = (right - box.right) * drag.scale, buttonY = (top - box.top) * drag.scale;
        nudgeButton(pickedTools.current, buttonX - drag.buttonX, buttonY - drag.buttonY);
        drag.buttonX = buttonX; drag.buttonY = buttonY;
    };

    /** @param drag 松手的那颗角 @returns 无；把这一趟的偏移写回模型（撤回算一步） */
    const finishFrameDrag = (drag: FrameDrag): void => {
        const { left, top, right, bottom } = drag.edge;
        if (drag.target.kind === 'free') {
            const one = pending.current.frames.find(frame => frame.id === drag.target.id);
            if (!one) return;
            commit(setFreeFrame(pending.current, drag.target.id, extendFrameToLines({
                x1: one.x1 + left, y1: one.y1 + top, x2: one.x2 + right, y2: one.y2 + bottom,
            })));
            return;
        }
        const entry = drawnFragments(pending.current).find(one => one.fragment.id === drag.target.id);
        if (!entry) return;
        /* 拉过的四边先算成屏上这张的终值；框此刻还穿过的线里，哪一头露在外头就往那头补到它 + 呼吸 */
        const base = frameBaseBox(drag.box, drag.offsets);
        const expanded = extendFrameToLines({
            x1: drag.box.left + left + drag.move.x, y1: drag.box.top + top + drag.move.y,
            x2: drag.box.right + right + drag.move.x, y2: drag.box.bottom + bottom + drag.move.y,
        });
        const frame = {
            left: round(expanded.x1 - drag.move.x - base.x1),
            top: round(expanded.y1 - drag.move.y - base.y1),
            right: round(expanded.x2 - drag.move.x - base.x2),
            bottom: round(expanded.y2 - drag.move.y - base.y2),
        };
        const next = setFragmentFrame(pending.current, entry.path, frame);
        commit(next);
    };

    /** @param drag 被系统抽走的那颗角 @returns 无；框线、角标与把手都放回原处，模型不动 */
    const resetFrameDrag = (drag: FrameDrag): void => {
        for (const one of drag.lines) {
            one.el.setAttribute('x1', String(one.x1));
            one.el.setAttribute('x2', String(one.x2));
            one.el.setAttribute('y1', String(one.y1));
            one.el.setAttribute('y2', String(one.y2));
        }
        if (drag.label) drag.label.el.setAttribute('points', drag.label.points);
        if (drag.labelText) {
            drag.labelText.el.setAttribute('x', String(drag.labelText.x));
            drag.labelText.el.setAttribute('y', String(drag.labelText.y));
        }
        for (const title of drag.titles) restoreFrameText(title);
        for (const one of drag.handles) one.el.removeAttribute('transform');
        seatPicked();
    };

    /**
     * 按住片段框的框线或左上角卡片：先记下这一趟的起点，挪过阈值才真的平移
     * （框的组里只有框线、角标与标题，消息与激活条不在里头，所以它们不会被带着走）
     * @param event 按下那一笔 @param target 挪的是图里真片段还是手画框
     * @returns 无；量不出框时什么都不做
     */
    const startFrameMove = (event: React.PointerEvent<HTMLDivElement>, target: FrameTarget): void => {
        const root = svgRoot();
        const group = (target.kind === 'free'
            ? freeFrameElement(target.id) : fragmentElement(target.id)) as SVGGElement | null;
        const view = root?.viewBox.baseVal, screen = root?.getBoundingClientRect();
        if (!group || !view || !screen || screen.width === 0) return;

        const box = boxFromLines([...group.querySelectorAll('line')].flatMap(element => {
            const x1 = Number(element.getAttribute('x1')), y1 = Number(element.getAttribute('y1'));
            const x2 = Number(element.getAttribute('x2')), y2 = Number(element.getAttribute('y2'));
            return [x1, y1, x2, y2].every(Number.isFinite) ? [{ x1, y1, x2, y2 }] : [];
        }));
        if (!box) return;

        const entry = target.kind === 'fragment'
            ? drawnFragments(pending.current).find(one => one.fragment.id === target.id) : undefined;
        const offsets = entry?.fragment.frame ?? {};
        frameMove.current = {
            target, startX: event.clientX, startY: event.clientY,
            scale: screen.width / view.width, box, offsets,
            move: entry?.fragment.move ?? { x: 0, y: 0 },
            dx: 0, dy: 0, moved: false, group,
            handles: [...(host.current?.querySelectorAll<SVGGElement>('[data-seq-corner]') ?? [])],
            buttonX: 0, buttonY: 0,
        };
        event.currentTarget.setPointerCapture(event.pointerId);
    };

    /**
     * @param drag 正在平移的那只框 @param clientX 指针屏横 @param clientY 指针屏纵
     * @returns 无；框连同四颗把手就地挪（松手才写回模型）
     */
    const followFrameMove = (drag: FrameMove, clientX: number, clientY: number): void => {
        if (!drag.moved && Math.hypot(clientX - drag.startX, clientY - drag.startY) <= TAP_SLOP) return;
        drag.moved = true;

        const byX = (clientX - drag.startX) / drag.scale;
        const byY = (clientY - drag.startY) / drag.scale;
        const { box, move } = drag;
        /* 与拉框同一把尺子：整个框收在取景框里，已挪过的那段也算进去 */
        const bounds = view.current, pad = FRAME_EDGE;
        const minX = bounds ? bounds.minX + pad : -Infinity, maxX = bounds ? bounds.minX + bounds.w - pad : Infinity;
        const minY = bounds ? bounds.minY + pad : -Infinity, maxY = bounds ? bounds.minY + bounds.h - pad : Infinity;
        drag.dx = clamp(byX, minX - box.left - move.x, maxX - box.right - move.x);
        drag.dy = clamp(byY, minY - box.top - move.y, maxY - box.bottom - move.y);

        /* 按下时若刚选中这个片段，React 会重画一张、手里的组与把手就脱了：重新找回来再挪 */
        if (!drag.group.isConnected) {
            const group = (drag.target.kind === 'free'
                ? freeFrameElement(drag.target.id) : fragmentElement(drag.target.id)) as SVGGElement | null;
            if (group) {
                drag.group = group;
                drag.handles = [...(host.current?.querySelectorAll<SVGGElement>('[data-seq-corner]') ?? [])];
            }
        }
        drag.group.style.transform = `translate(${round(move.x + drag.dx)}px, ${round(move.y + drag.dy)}px)`;
        for (const handle of drag.handles)
            handle.style.transform = `translate(${round(drag.dx)}px, ${round(drag.dy)}px)`;

        /* 删除钮是面板上的 HTML，不跟着 SVG 走：按这一趟的屏上位移补上，别让它钉在原地 */
        const buttonX = drag.dx * drag.scale, buttonY = drag.dy * drag.scale;
        nudgeButton(pickedTools.current, buttonX - drag.buttonX, buttonY - drag.buttonY);
        drag.buttonX = buttonX; drag.buttonY = buttonY;
    };

    /** @param drag 松手的那只框 @returns 无；把这一趟的平移写回模型（撤回算一步） */
    const finishFrameMove = (drag: FrameMove): void => {
        if (drag.target.kind === 'free') {
            const one = pending.current.frames.find(frame => frame.id === drag.target.id);
            if (!one) return;
            commit(setFreeFrame(pending.current, drag.target.id, extendFrameToLines({
                x1: one.x1 + drag.dx, y1: one.y1 + drag.dy,
                x2: one.x2 + drag.dx, y2: one.y2 + drag.dy,
            })));
            return;
        }
        const entry = drawnFragments(pending.current).find(one => one.fragment.id === drag.target.id);
        if (!entry) return;
        /* 整框挪开之后，**此刻还穿过框的**线露在哪一头就把哪一头拉回来；不碰已经挪开的那些线 */
        const base = frameBaseBox(drag.box, drag.offsets);
        const nextMove = { x: round(drag.move.x + drag.dx), y: round(drag.move.y + drag.dy) };
        const expanded = extendFrameToLines({
            x1: drag.box.left + nextMove.x, y1: drag.box.top + nextMove.y,
            x2: drag.box.right + nextMove.x, y2: drag.box.bottom + nextMove.y,
        });
        const framed = setFragmentFrame(pending.current, entry.path, {
            left: round(expanded.x1 - nextMove.x - base.x1),
            top: round(expanded.y1 - nextMove.y - base.y1),
            right: round(expanded.x2 - nextMove.x - base.x2),
            bottom: round(expanded.y2 - nextMove.y - base.y2),
        });
        const next = setFragmentMove(framed, entry.path, nextMove);
        commit(next);
    };

    /** @param drag 被系统抽走的那只框 @returns 无；框与把手都放回原处，模型不动 */
    const resetFrameMove = (drag: FrameMove): void => {
        drag.group.style.removeProperty('transform');
        for (const handle of drag.handles) handle.style.removeProperty('transform');
        seatPicked();
    };

    /* ---------------- 拉交互框 ---------------- */

    /** @param event 按下那一笔 @returns 无；记下起点，画一块跟着指针变的预览框 */
    const startFragmentDraft = (event: React.PointerEvent<HTMLDivElement>): void => {
        const at = atPanel(event.clientX, event.clientY);
        frameDraft.current = { x: event.clientX, y: event.clientY };
        setFragDraft({ x1: at.x, y1: at.y, x2: at.x, y2: at.y });
        event.currentTarget.setPointerCapture(event.pointerId);
    };

    /**
     * 框穿过的那些消息线：整条线有一条跟框有交叠就算穿过
     * @param rect 框（画布用户单位） @returns 穿过的线及其 id、两头
     */
    const crossedLines = (rect: { x1: number; y1: number; x2: number; y2: number }):
        { line: Element; id: string; ends: { x1: number; y1: number; x2: number; y2: number } }[] => {
        return [...(host.current?.querySelectorAll('[data-et="message"][data-id]') ?? [])].flatMap(line => {
            const id = line.getAttribute('data-id');
            const ends = lineEndsOf(line);
            if (!id || !ends) return [];
            const left = Math.min(ends.x1, ends.x2), right = Math.max(ends.x1, ends.x2);
            const top = Math.min(ends.y1, ends.y2), bottom = Math.max(ends.y1, ends.y2);
            /* 整条线都在框外就不算穿过 */
            if (right < rect.x1 || left > rect.x2 || bottom < rect.y1 || top > rect.y2) return [];
            return [{ line, id, ends }];
        });
    };

    /**
     * 框穿过的那些消息线的两头：整条线有一条跟框有交叠就算穿过；自消息再带上竖段右边那行字的外框
     * @param rect 框（画布用户单位） @returns 要包住的点；一条线都没穿过给空表
     */
    const crossedPoints = (rect: { x1: number; y1: number; x2: number; y2: number }): { x: number; y: number }[] => {
        const points: { x: number; y: number }[] = [];
        for (const { line, id, ends } of crossedLines(rect)) {
            points.push({ x: ends.x1, y: ends.y1 }, { x: ends.x2, y: ends.y2 });
            if (line.getAttribute('data-from') !== line.getAttribute('data-to')) continue;
            const box = messageLabelOf(id)?.getBBox();
            if (box && (box.width > 0 || box.height > 0))
                points.push({ x: box.x, y: box.y }, { x: box.x + box.width, y: box.y + box.height });
        }
        return points;
    };

    /** @param points 要包住的点 @returns 它们的外接框；一个点都没有给 null */
    const boxOfPoints = (points: readonly { x: number; y: number }[]): { x1: number; y1: number; x2: number; y2: number } | null =>
        points.length === 0 ? null : {
            x1: Math.min(...points.map(one => one.x)), y1: Math.min(...points.map(one => one.y)),
            x2: Math.max(...points.map(one => one.x)), y2: Math.max(...points.map(one => one.y)),
        };

    /**
     * @param box 外接框 @returns 四周留出呼吸、并收在取景框里的框——不是直接拿点当四个角
     */
    const paddedFrameOf = (box: { x1: number; y1: number; x2: number; y2: number }):
        { x1: number; y1: number; x2: number; y2: number } => {
        const frame = view.current;
        const x1 = box.x1 - FRAME_PAD, y1 = box.y1 - FRAME_PAD_TOP;
        const x2 = box.x2 + FRAME_PAD, y2 = box.y2 + FRAME_PAD;
        if (!frame) return { x1, y1, x2, y2 };
        const minX = frame.minX + FRAME_EDGE, maxX = frame.minX + frame.w - FRAME_EDGE;
        const minY = frame.minY + FRAME_EDGE, maxY = frame.minY + frame.h - FRAME_EDGE;
        return { x1: clamp(x1, minX, maxX), y1: clamp(y1, minY, maxY), x2: clamp(x2, minX, maxX), y2: clamp(y2, minY, maxY) };
    };

    /**
     * 画完框的吸附：看框被哪些消息线穿过，把它们的两头（自消息连右边那行字）都包进来、四周留点空
     * @param rect 拖出来的框 @returns 吸附好的框；一条线都没穿过就原样
     */
    const snapFrameToLines = (rect: { x1: number; y1: number; x2: number; y2: number }):
        { x1: number; y1: number; x2: number; y2: number } => {
        const box = boxOfPoints(crossedPoints(rect));
        return box ? paddedFrameOf(box) : rect;
    };

    /**
     * 松手后再查一遍：被穿过的线里，起点或终点（自消息那行字也算）露在框外的，把框往那头拉长；
     * 已经全包住的框不动，也不往里缩
     * @param rect 松手时的框 @param points 要包住的点（手画框现量，语义框用按下时记下的那批）
     * @returns 拉长后的框
     */
    const extendFrameToPoints = (rect: { x1: number; y1: number; x2: number; y2: number },
        points: readonly { x: number; y: number }[]): { x1: number; y1: number; x2: number; y2: number } => {
        if (points.length === 0) return rect;
        let { x1, y1, x2, y2 } = rect;
        for (const point of points) {
            if (point.x < x1) x1 = point.x - FRAME_PAD;
            if (point.x > x2) x2 = point.x + FRAME_PAD;
            if (point.y < y1) y1 = point.y - FRAME_PAD_TOP;
            if (point.y > y2) y2 = point.y + FRAME_PAD;
        }
        const frame = view.current;
        if (!frame) return { x1, y1, x2, y2 };
        return {
            x1: Math.max(x1, frame.minX + FRAME_EDGE), y1: Math.max(y1, frame.minY + FRAME_EDGE),
            x2: Math.min(x2, frame.minX + frame.w - FRAME_EDGE), y2: Math.min(y2, frame.minY + frame.h - FRAME_EDGE),
        };
    };

    /**
     * @param rect 松手时的框 @returns 把穿过它的线两头都包进来的框；一条线都没穿过就原样
     */
    const extendFrameToLines = (rect: { x1: number; y1: number; x2: number; y2: number }):
        { x1: number; y1: number; x2: number; y2: number } =>
        extendFrameToPoints(rect, crossedPoints(rect));

    /** @param element 屏上元素 @returns 它在画布坐标（与 toCanvas 同一套）里的外接框；量不出给 null */
    const canvasBoxOf = (element: Element): CanvasBox | null => {
        const root = svgRoot();
        const view = root?.viewBox.baseVal, screen = root?.getBoundingClientRect();
        if (!root || !view || !screen || screen.width === 0) return null;
        const rect = element.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) return null;
        const scale = screen.width / view.width;
        return {
            x1: view.x + (rect.left - screen.left) / scale, y1: view.y + (rect.top - screen.top) / scale,
            x2: view.x + (rect.right - screen.left) / scale, y2: view.y + (rect.bottom - screen.top) / scale,
        };
    };

    /** @param id 片段 id @returns 片段框（框线外接框）在画布坐标里的框；认不出给 null */
    const fragmentBoxOf = (id: string): CanvasBox | null => {
        const element = fragmentElement(id);
        if (!element) return null;
        const boxes = [...element.querySelectorAll('line')].flatMap(line => {
            const box = canvasBoxOf(line);
            return box ? [box] : [];
        });
        return boxes.length > 0 ? boxes.slice(1).reduce(unionBoxes, boxes[0]!) : canvasBoxOf(element);
    };

    /**
     * 按用户框选范围找出该包装哪一层的哪段步骤：
     * 四角都在已有片段内就进该片段递归；跨片段边界就把框扩到包住整个片段；同层连续命中取 min..max
     * @param rect 用户拖出的框（画布坐标）
     * @returns 目标层 steps 路径与连续区间；没命中给 null
     */
    const wrapTargetOf = (rect: CanvasBox): { path: number[]; start: number; end: number } | null => {
        const locate = (path: number[], current: CanvasBox): { path: number[]; start: number; end: number } | null => {
            const steps = stepsAtPath(pending.current, path);
            if (!steps) return null;
            const boxes = new Map<number, CanvasBox>();
            steps.forEach((step, index) => {
                if (step.step !== 'fragment') return;
                const box = fragmentBoxOf(step.id);
                if (box) boxes.set(index, box);
            });

            /* 四个角都在某个已有片段里：进它内部继续找 */
            let inner: { index: number; box: CanvasBox } | null = null;
            for (const [index, box] of boxes) {
                if (cornersInside(current, box) !== 4) continue;
                if (!inner || boxArea(box) < boxArea(inner.box)) inner = { index, box };
            }
            if (inner) return locate([...path, inner.index], current);

            /* 有一到三个角在片段里：把框扩到包住整个片段，直到稳定 */
            let adjusted = current;
            let changed = true;
            while (changed) {
                changed = false;
                for (const box of boxes.values()) {
                    const count = cornersInside(adjusted, box);
                    if (count === 0 || count === 4) continue;
                    const next = unionBoxes(adjusted, box);
                    if (next.x1 !== adjusted.x1 || next.y1 !== adjusted.y1 || next.x2 !== adjusted.x2 || next.y2 !== adjusted.y2) {
                        adjusted = next;
                        changed = true;
                    }
                }
            }

            const crossedIds = new Set(crossedLines(adjusted).map(one => one.id));
            let first = -1, last = -1;
            steps.forEach((step, index) => {
                if (step.step === 'message') {
                    if (!crossedIds.has(step.id)) return;
                } else {
                    const box = boxes.get(index);
                    if (!box || !boxInsideBox(adjusted, box)) return;
                }
                if (first < 0) first = index;
                last = index;
            });
            return first < 0 ? null : { path, start: first, end: last };
        };
        return locate([], rect);
    };

    /**
     * @param draft 按下时的屏上点 @param clientX 指针屏横 @param clientY 指针屏纵
     * @returns 无；按步骤层级把命中范围包成一个 Fragment 写进源 JSON，什么都没命中就留一只只画在 SVG 上的手画框
     */
    const finishFragmentDraft = (draft: { x: number; y: number }, clientX: number, clientY: number): void => {
        if (Math.hypot(clientX - draft.x, clientY - draft.y) <= TAP_SLOP) return;
        const from = toCanvas(draft.x, draft.y), to = toCanvas(clientX, clientY);
        /* 指针被拖出画布时也收在取景框里，框线不会落在看不见的地方 */
        const frame = view.current;
        const minX = frame ? frame.minX + FRAME_EDGE : -Infinity, maxX = frame ? frame.minX + frame.w - FRAME_EDGE : Infinity;
        const minY = frame ? frame.minY + FRAME_EDGE : -Infinity, maxY = frame ? frame.minY + frame.h - FRAME_EDGE : Infinity;
        const x1 = clamp(Math.min(from.x, to.x), minX, maxX), x2 = clamp(Math.max(from.x, to.x), minX, maxX);
        const y1 = clamp(Math.min(from.y, to.y), minY, maxY), y2 = clamp(Math.max(from.y, to.y), minY, maxY);
        /* 手指抖出来的小方块不算：框至少得有半条消息那么大 */
        if (x2 - x1 < 20 || y2 - y1 < 20) return;

        const target = wrapTargetOf({ x1, y1, x2, y2 });
        if (target) {
            const next = wrapStepsInFragment(pending.current, target.path, target.start, target.end, 'opt', FREE_FRAME_TITLE);
            commit(next, false, sequenceWrapSteps(source.get(), target.path, target.start, target.end, 'opt', FREE_FRAME_TITLE));
        } else {
            const added = addFreeFrame(pending.current, snapFrameToLines({ x1, y1, x2, y2 }), FREE_FRAME_TITLE);
            revealFree.current = added.frames[added.frames.length - 1]?.id ?? null;
            commit(added);
        }
        /* 画完就切回选择；选中要等框落屏（否则删除钮会先在半空飘一下） */
        setMode('select');
        setPicked(null);
        setMsgPick(null);
        setActPick(null);
        setFragPick(null);
        setFreePick(null);
    };

    /* ---------------- 拉消息 ---------------- */

    /** @param step 模型里的一步 @returns 它在图上哪一行；认不出给 Infinity */
    const stepTopOf = (step: SeqStep): number => {
        const element = step.step === 'message' ? messageElement(step.id) : fragmentElement(step.id);
        if (!element) return Infinity;
        if (step.step === 'fragment') return canvasBoxOf(element)?.y1 ?? Infinity;
        const y1 = attrNumber(element.outerHTML, 'y1');
        if (y1 !== null) return y1;
        const found = /^\s*M\s*[-\d.]+\s+([-\d.]+)/.exec(element.getAttribute('d') ?? '');
        return found ? Number(found[1]) : Infinity;
    };

    /** @param steps 这一层 @param y 落点纵坐标 @param excludeId 先剔除的某条消息 id @returns 新消息插在这一层第几步之前 */
    const messageIndexIn = (steps: readonly SeqStep[], y: number, excludeId?: string): number => {
        let index = 0;
        for (const step of steps) {
            if (excludeId && step.step === 'message' && step.id === excludeId) continue;
            if (stepTopOf(step) < y) index++;
        }
        return index;
    };

    /** @param model 手改模型 @param containerPath 容器路径 @returns 这一层的步表；路径断了给 null */
    const layerStepsOf = (model: SequenceModel, containerPath: number[]): SeqStep[] | null => {
        let steps = model.steps;
        for (let at = 0; at < containerPath.length; at += 2) {
            const step = steps[containerPath[at]!];
            const section = step?.step === 'fragment' ? step.sections[containerPath[at + 1]!] : undefined;
            if (!section) return null;
            steps = section.steps;
        }
        return steps;
    };

    /** @param entry 屏上画着的一个片段 @returns 它各段在画布坐标里的框（上下沿由框线与分隔线量出来）；认不出给空表 */
    const sectionBoxesOf = (entry: SeqFragmentEntry): CanvasBox[] => {
        const element = fragmentElement(entry.fragment.id);
        if (!element) return [];
        if (entry.fragment.fragment === 'rect') {
            const box = canvasBoxOf(element);
            return box ? [box] : [];
        }
        const boxes = [...element.querySelectorAll('line')].flatMap(line => {
            const box = canvasBoxOf(line);
            return box ? [box] : [];
        });
        const ys = boxes
            .filter(box => box.x2 - box.x1 > box.y2 - box.y1)
            .map(box => (box.y1 + box.y2) / 2)
            .sort((first, second) => first - second);
        if (ys.length < 2) return [];
        const left = Math.min(...boxes.map(box => box.x1)), right = Math.max(...boxes.map(box => box.x2));
        return ys.slice(1).map((bottom, index) => ({ x1: left, x2: right, y1: ys[index]!, y2: bottom }));
    };

    /**
     * @param model 手改模型 @param hit 判断某段画布框是否命中
     * @returns 命中的片段哪一段（嵌套取最内层）的容器路径；都不命中给 null
     */
    const deepestContainer = (model: SequenceModel, hit: (box: CanvasBox) => boolean): number[] | null => {
        let found: { path: number[]; depth: number } | null = null;
        for (const entry of drawnFragments(model)) {
            if (found && entry.path.length <= found.depth) continue;
            const section = sectionBoxesOf(entry).findIndex(hit);
            if (section >= 0) found = { path: [...entry.path, section], depth: entry.path.length };
        }
        return found?.path ?? null;
    };

    /**
     * @param model 手改模型 @param x 起点画布横坐标 @param y 起点画布纵坐标
     * @returns 起点落在哪个片段哪一段的框内（嵌套取最内层）的容器路径；不在任何片段内给 null
     */
    const messageContainerAt = (model: SequenceModel, x: number, y: number): number[] | null =>
        deepestContainer(model, box => x >= box.x1 && x <= box.x2 && y >= box.y1 && y <= box.y2);

    /**
     * @param model 手改模型 @param y 落点画布纵坐标
     * @returns 按高度落在哪个片段哪一段的框内（含分支框上下边界，嵌套取最内层）；不在任何片段内给 null
     */
    const messageContainerAtY = (model: SequenceModel, y: number): number[] | null =>
        deepestContainer(model, box => y >= box.y1 && y <= box.y2);

    /**
     * @param event 按下那一笔 @param kind 这一趟画哪种消息
     * @returns 无；起点附近有生命线才起线，预览跟着指针走
     */
    const startMessageDrag = (event: React.PointerEvent<HTMLDivElement>, kind: SeqMessageKind): void => {
        const at = toCanvas(event.clientX, event.clientY);
        const line = nearestLifeline(at.x);
        if (!line) return;
        const start = atPanel(event.clientX, event.clientY);
        messageFrom.current = { id: line.id, kind, x: event.clientX, y: event.clientY, canvasX: line.x, canvasY: at.y };
        setPreview({ x1: start.x, y1: start.y, x2: start.x, y2: start.y });
        event.currentTarget.setPointerCapture(event.pointerId);
    };

    /* ---------------- 选中与删除 ---------------- */

    /** @param group 普通片段那一组 @returns 它的片段 id；认不出给 null */
    const fragmentIdOf = (group: Element): string | null => {
        const id = group.getAttribute('data-id');
        return id && drawnFragments(pending.current).some(one => one.fragment.id === id) ? id : null;
    };

    /**
     * @param target 指针压着的那件 @returns 它压在哪个交互片段上（片段 id）；不在片段上给 null
     */
    const fragmentAt = (target: Element): string | null => {
        /* 片段里那几行条件还是双击改字的地盘，别被选中抢走 */
        if (target.closest('text.loopText, text.sectionTitle')) return null;
        const group = target.closest('g[data-et="control-structure"][data-id]');
        if (group) return fragmentIdOf(group);

        /* `rect` 那种片段没有组，只有一颗底块 */
        const block = target.closest('rect[class~="rect"][data-id]');
        return block?.getAttribute('data-id') ?? null;
    };

    /** @param id 手画框的 id @returns 屏上那一组 */
    const freeFrameElement = (id: string): SVGGElement | null =>
        host.current?.querySelector<SVGGElement>(`g[data-et="free-frame"][data-id="${CSS.escape(id)}"]`) ?? null;

    /** @param id 片段 id @returns 片段在屏上的外框（普通片段取组，`rect` 片段取底块） */
    const fragmentElement = (id: string): Element | null => {
        const root = host.current;
        const entry = drawnFragments(pending.current).find(one => one.fragment.id === id);
        if (!root || !entry) return null;
        const selector = entry.fragment.fragment === 'rect'
            ? `rect[class~="rect"][data-id="${CSS.escape(id)}"]`
            : `g[data-et="control-structure"][data-id="${CSS.escape(id)}"]`;
        return root.querySelector(selector) ?? null;
    };

    /** @returns 无；删除钮贴到选中的参与者 / 消息 / 交互片段右上角（重画、滚动、缩放之后照记号重摆） */
    const seatPicked = (): void => {
        const el = pickedTools.current;
        const box = panel.current?.getBoundingClientRect();
        const onFrame = msgPick === null && (fragPick !== null || freePick !== null);
        const target = picked !== null
            ? host.current?.querySelector(`[data-et="participant"][data-id="${CSS.escape(picked)}"]`) ?? null
            : msgPick !== null ? messageElement(msgPick)
                : fragPick !== null ? fragmentElement(fragPick)
                    : freePick !== null ? freeFrameElement(freePick) : null;
        if (!el || !box || !target) return;
        const own = target.getBoundingClientRect();
        /* 片段的删除钮往右上角外头再让开一点，别贴着那颗拉伸把手 */
        el.style.left = `${own.right - box.left - (panel.current?.clientLeft ?? 0) + (onFrame ? FRAME_KILL_GAP : 0)}px`;
        el.style.top = `${own.top - box.top - (panel.current?.clientTop ?? 0)}px`;
        el.style.setProperty('--edge-lift', onFrame ? `${FRAME_KILL_GAP}px` : '0px');
    };
    useLayoutEffect(seatPicked);

    /* 滚动与改窗口大小都不重渲染，删除钮得手动跟着走 */
    useEffect(() => {
        const el = host.current;
        const follow = (): void => seatPicked();
        el?.addEventListener('scroll', follow, { passive: true });
        window.addEventListener('resize', follow);
        return () => {
            el?.removeEventListener('scroll', follow);
            window.removeEventListener('resize', follow);
        };
    });

    /** @returns 无；删掉选中的参与者：它的消息、生命线与激活条一起走 */
    const deletePicked = (): void => {
        if (picked === null) return;
        const id = picked;
        const next = removeParticipant(pending.current, id);
        if (next === pending.current) return;
        tap.current = null;
        setPicked(null);
        setActPick(null);            // 人走了，他身上的激活条也跟着走：选中态一并收掉
        setMsgPick(null);
        setFragPick(null);
        fixSpacing.current = true;   // 等新图落屏，把挤在一起的几位挪开
        const label = pending.current.participants.find(one => one.id === id)?.label ?? '';
        commit(next, false, sequenceRemoveParticipant(source.get(), pending.current, next, id, label));
    };

    /** @returns 无；删掉选中的交互片段的框：里面的消息与子片段摊平留在原处 */
    const deleteFragmentPicked = (): void => {
        if (fragPick === null) return;
        const entry = drawnFragments(pending.current).find(one => one.fragment.id === fragPick);
        setFragPick(null);
        if (entry) {
            const next = removeFragment(pending.current, entry.path);
            commit(next, false, sequenceRemoveFragment(source.get(), entry.path, next));
        }
    };

    /** @returns 无；删掉选中的那条消息，重画时照剩下的重排 */
    const deleteMessagePicked = (): void => {
        if (msgPick === null) return;
        const entry = flattenMessages(pending.current).find(one => one.message.id === msgPick);
        setMsgPick(null);
        if (entry) {
            const next = removeMessage(pending.current, entry.path);
            commit(next, false, sequenceRemoveMessage(source.get(), entry.path));
        }
    };

    /** @param id 手画框的 id @returns 无；删掉它，选中态一并收掉 */
    const deleteFreeFrame = (id: string): void => {
        setFreePick(null);
        const next = removeFreeFrame(pending.current, id);
        commit(next);
    };

    /* 删完一位参与者，重画会照剩下的重排：原先分开的两位可能叠在一处。新图落屏后量一遍，
       谁离左边那位不到 MIN_GAP，就连着右边那几位一起往右挪够；右沿顶出取景框就把框长长 */
    useLayoutEffect(() => {
        if (!fixSpacing.current || !svg || !view.current) return;
        fixSpacing.current = false;

        const boxes = participantBoxes();
        const shifts = new Map<string, number>();
        let right = -Infinity;   // 上一位的右沿：下一位最早能落在哪
        for (const box of boxes) {
            const left = right === -Infinity ? box.left : Math.max(box.left, right + MIN_GAP);
            if (left > box.left) shifts.set(box.id, left - box.left);
            right = left + box.width;
        }
        if (shifts.size === 0) return;

        const next: SequenceModel = {
            ...pending.current,
            participants: pending.current.participants.map(one => {
                const by = shifts.get(one.id);
                return by === undefined ? one : { ...one, x: round((one.x ?? 0) + by) };
            }),
        };
        const frame = view.current;
        const farRight = Math.max(...boxes.map(box => box.left + box.width + (shifts.get(box.id) ?? 0)));
        const over = farRight - frame.w;
        if (over > -VIEW_GROW_AT) view.current = { ...frame, w: frame.w + Math.max(VIEW_GROW_BY, over + VIEW_GROW_AT) };

        settle(next);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [svg]);

    /* ---------------- 双击改字 ---------------- */

    /** @param target 指针压着的元素 @returns 命中的片段段标题及其正文 */
    const sectionAt = (target: Element): { path: number[]; section: number; text: string; anchor: Element } | null => {
        const text = target.closest('text.loopText, text.sectionTitle');
        const group = text?.closest('g[data-et="control-structure"][data-id]');
        if (!text || !group) return null;

        const id = group.getAttribute('data-id');
        const entry = drawnFragments(pending.current).find(one => one.fragment.id === id);
        if (!entry) return null;
        const section = text.classList.contains('loopText')
            ? 0 : [...group.querySelectorAll('text.sectionTitle')].indexOf(text) + 1;
        return { path: entry.path, section, text: entry.fragment.sections[section]?.label ?? '', anchor: text };
    };

    /**
     * @param target 指针压着的元素
     * @returns 压着片段左上角那枚角标（alt/opt 那个小卡片或里面的字）时，给片段的层路径与角标上现在显示的字
     */
    const fragmentKindAt = (target: Element): { path: number[]; text: string } | null => {
        const group = target.closest('polygon.labelBox, text.labelText')
            ?.closest('g[data-et="control-structure"][data-id]');
        if (!group) return null;
        const id = group.getAttribute('data-id');
        const entry = drawnFragments(pending.current).find(one => one.fragment.id === id);
        return entry ? { path: entry.path, text: entry.fragment.keyword ?? entry.fragment.fragment } : null;
    };

    /**
     * 指针压着的那一处能不能双击改字
     * @param target 指针压着的元素
     * @returns 改哪一处、拿什么当锚点；不能改字给 null
     */
    const editAt = (target: Element): { key: string; target: EditTarget; anchor: Element } | null => {
        const root = host.current;
        if (!root) return null;

        const group = target.closest('[data-et="participant"][data-id]');
        if (group) {
            const id = group.getAttribute('data-id') ?? '';
            const one = pending.current.participants.find(item => item.id === id);
            return one ? { key: `p:${id}`, target: { kind: 'participant', id, text: one.label }, anchor: group } : null;
        }
        const message = target.closest('text.messageText[data-id]');
        if (message) {
            const id = message.getAttribute('data-id') ?? '';
            const entry = messageEntryOf(id);
            return entry ? {
                key: `m:${id}`,
                target: { kind: 'message', path: entry.path, text: entry.message.text }, anchor: message,
            } : null;
        }
        /* 手画框角标旁那行标题：只有它自己双击改字，框的其他部分只认拖动 */
        const freeTitle = target.closest('text.loopText')?.closest('g[data-et="free-frame"][data-id]');
        if (freeTitle) {
            const id = freeTitle.getAttribute('data-id') ?? '';
            const one = pending.current.frames.find(frame => frame.id === id);
            const anchor = target.closest('text.loopText');
            return one && anchor ? {
                key: `ft:${id}`, target: { kind: 'freeTitle', id, text: one.title }, anchor,
            } : null;
        }
        const kind = fragmentKindAt(target);
        if (kind) return {
            key: `f:${kind.path.join('.')}`,
            target: { kind: 'fragmentKind', path: kind.path, text: kind.text },
            anchor: target.closest('polygon.labelBox, text.labelText') ?? target,
        };
        const section = sectionAt(target);
        if (section) return {
            key: `s:${section.path.join('.')}:${section.section}`,
            target: { kind: 'section', path: section.path, section: section.section, text: section.text },
            anchor: section.anchor,
        };
        const title = target.closest('g.xiao-title');
        return title ? { key: 'title', target: { kind: 'title', text: pending.current.title ?? '' }, anchor: title } : null;
    };

    /**
     * @param target 指针压着的元素
     * @returns 第二下落成了、改字框开着给 true；只是记下这一下给 false
     */
    const tapOn = (target: Element): boolean => {
        const hit = editAt(target);
        if (!hit) return false;
        const now = Date.now(), twice = tap.current?.key === hit.key && now - tap.current.at < DOUBLE_MS;
        tap.current = twice ? null : { key: hit.key, at: now };
        if (!twice) return false;

        const origin = panelOrigin();
        if (!origin) return false;
        const rect = hit.anchor.getBoundingClientRect();
        setEditing({
            target: hit.target,
            at: { x: rect.left + rect.width / 2 - origin.left, y: rect.top - origin.top - EDIT_BOX_H },
        });
        return true;
    };

    /** @param text 框里定下来的字 @returns 无；按开框时认的靶子写回模型 */
    const commitText = (text: string): void => {
        const open = editing;
        setEditing(null);
        if (!open) return;
        const { target } = open;
        if (target.kind === 'participant') {
            const next = renameParticipant(pending.current, target.id, text);
            const oldLabel = pending.current.participants.find(one => one.id === target.id)?.label ?? '';
            const newLabel = next.participants.find(one => one.id === target.id)?.label ?? text;
            commit(next, false, sequenceRenameParticipant(source.get(), target.id, oldLabel, newLabel));
        } else if (target.kind === 'message') {
            const next = renameMessage(pending.current, target.path, text);
            commit(next, false, sequenceRenameMessage(source.get(), target.path, text));
        } else if (target.kind === 'section') {
            const next = renameSection(pending.current, target.path, target.section, text);
            commit(next, false, sequenceRenameSection(source.get(), target.path, target.section, text));
        } else if (target.kind === 'fragmentKind') {
            const next = renameFragment(pending.current, target.path, text);
            const frag = stepAt(next, target.path);
            if (frag?.step === 'fragment') commit(next, false, sequenceSetFragmentKind(source.get(), target.path, frag));
        } else if (target.kind === 'freeTitle') {
            const next = setFreeFrameTitle(pending.current, target.id, text);
            commit(next);
        } else {
            const next = renameTitle(pending.current, text);
            commit(next, false, sequenceSetTitle(source.get(), next.title));
        }
    };

    /* ---------------- 手势 ---------------- */

    /** @param key 右侧工具的状态 @returns 无；换状态时把改字框、选中态与半截手势一并收掉 */
    const chooseTool = (key: string): void => {
        setMode(key);
        setEditing(null);
        setPicked(null);
        setMsgPick(null);
        setActPick(null);
        setFragPick(null);
        setFreePick(null);
        messageFrom.current = null;
        setPreview(null);
        frameDraft.current = null;
        setFragDraft(null);
        tap.current = null;
    };

    const onPointerDown = (event: React.PointerEvent<HTMLDivElement>): void => {
        if (event.button !== 0 || editing) return;
        const target = event.target as Element;
        setMsgPick(null);   // 换了手就先把消息的选中收掉；按在消息上松手时再亮回来

        if (mode === 'select') {
            /* 片段框四角的把手先认：按住就拉框（把手只为选中的那个片段画） */
            const corner = target.closest<SVGGElement>('[data-seq-corner]');
            if (corner) {
                startFrameDrag(event, corner);
                return;
            }
            /* 激活条那几件家具再认：把手、删除钮、条身 */
            const grip = target.closest('[data-seq-handle]');
            if (grip) {
                const id = grip.getAttribute('data-seq-act') ?? '';
                const bar = host.current?.querySelector<SVGRectElement>(
                    `rect[data-et="activation"][data-id="${CSS.escape(id)}"]`);
                if (bar) startActDrag(event, bar, { kind: 'manual', id },
                    grip.getAttribute('data-seq-handle') === 'top' ? 'top' : 'bottom');
                return;
            }
            const kill = target.closest('[data-seq-del]');
            if (kill) {
                actDel.current = { id: kill.getAttribute('data-seq-del') ?? '', x: event.clientX, y: event.clientY };
                event.currentTarget.setPointerCapture(event.pointerId);
                return;
            }
            /* 压在激活条身上：按住能沿生命线上下挪；一动没动，松手时当一次单击选中 */
            const bar = target.closest<SVGRectElement>('[data-et="activation"][data-id]');
            if (bar) {
                const id = bar.getAttribute('data-id') ?? '';
                setPicked(null);
                setFragPick(null);
                setFreePick(null);
                setEditing(null);
                startActDrag(event, bar, { kind: 'manual', id }, 'move');
                return;
            }
            /* 压在原图自带的激活条上：同样能拖、选中后能拉能删——松手时认领成手工条 */
            const autoBar = target.closest<SVGRectElement>('g.xiao-activations rect');
            if (autoBar) {
                const x = Number(autoBar.getAttribute('x')), width = Number(autoBar.getAttribute('width'));
                const line = Number.isFinite(x) && Number.isFinite(width) ? nearestLifeline(x + width / 2) : null;
                if (line) {
                    setPicked(null);
                    setFragPick(null);
                    setFreePick(null);
                    setEditing(null);
                    setActPick(null);
                    startActDrag(event, autoBar,
                        { kind: 'auto', participant: line.id, from: Number(autoBar.getAttribute('y') ?? 0) }, 'move');
                    return;
                }
            }
            /* 压在消息线（或它那行字）上：按住上下挪，单击选中它、右上角亮出删除钮 */
            const message = messageAt(target);
            if (message !== null) {
                setPicked(null);
                setFragPick(null);
                setFreePick(null);
                setActPick(null);
                setEditing(null);
                press.current = { target, drag: null, startX: event.clientX, startY: event.clientY };
                event.currentTarget.setPointerCapture(event.pointerId);
                const line = messageElement(message);
                if (line) startMessageShift(event, line, message);
                return;
            }
            /* 压在手画的交互框上：选中它，按住框线/卡片/标题拖就整只挪；卡片与标题还留着双击改字 */
            const freeGroup = target.closest<SVGGElement>('g[data-et="free-frame"][data-id]');
            if (freeGroup) {
                const id = freeGroup.getAttribute('data-id') ?? '';
                setFreePick(id);
                setFragPick(null);
                setPicked(null);
                setActPick(null);
                setEditing(null);
                if (target.closest('polygon.labelBox, text.labelText, text.loopText')) {
                    press.current = { target, drag: null, startX: event.clientX, startY: event.clientY };
                    event.currentTarget.setPointerCapture(event.pointerId);
                }
                startFrameMove(event, { kind: 'free', id });
                return;
            }
            /* 压在交互片段上（框线、左上角小卡片、片段标题）：选中它，右上角出删除钮 */
            const fragment = fragmentAt(target);
            if (fragment !== null) {
                setFragPick(fragment);
                setFreePick(null);
                setPicked(null);
                setActPick(null);
                setEditing(null);
                /* 框线与左上角卡片都能拖着整只框平移；卡片上还要留着双击改关键字的那条路 */
                const onCard = target.closest('polygon.labelBox, text.labelText');
                if (onCard) {
                    press.current = { target, drag: null, startX: event.clientX, startY: event.clientY };
                    event.currentTarget.setPointerCapture(event.pointerId);
                }
                if (onCard || target.closest('line')) startFrameMove(event, { kind: 'fragment', id: fragment });
                return;
            }
            /* 片段里那几行字（条件、段标题）也算框的一部分：拖着它同样平移整只框，单击不动仍是改字 */
            const titleGroup = target.closest('text.loopText, text.sectionTitle')
                ?.closest('g[data-et="control-structure"][data-id]');
            if (titleGroup) {
                const id = titleGroup.getAttribute('data-id');
                if (id) startFrameMove(event, { kind: 'fragment', id });
            }
        }
        /* 加东西的状态下，点哪儿都是加：家具不挡道，「原地再叠一条」才点得下去 */
        if (mode === 'add:fragment') { startFragmentDraft(event); return; }
        if (mode === 'add:activation') { addActivationAt(event); return; }
        if (addKind) { addParticipantAt(event, addKind); return; }
        if (messageKind) { startMessageDrag(event, messageKind); return; }

        const group = target.closest('[data-et="participant"][data-id]');
        if (group) setFragPick(null);
        setFreePick(null);
        const root = svgRoot();
        const drag = group && root ? startDrag(event, group as SVGElement, root) : null;
        press.current = { target, drag, startX: event.clientX, startY: event.clientY };
        event.currentTarget.setPointerCapture(event.pointerId);
    };

    const onPointerMove = (event: React.PointerEvent<HTMLDivElement>): void => {
        if (frameDraft.current) {
            const at = atPanel(event.clientX, event.clientY);
            setFragDraft(prev => prev ? { ...prev, x2: at.x, y2: at.y } : prev);
            return;
        }
        const resizing = frameDrag.current;
        if (resizing) {
            followFrameDrag(resizing, event.clientX, event.clientY);
            return;
        }
        const moving = frameMove.current;
        if (moving) {
            followFrameMove(moving, event.clientX, event.clientY);
            return;
        }
        const act = actDrag.current;
        if (act) {
            const by = (event.clientY - act.startY) / act.scale;
            const frame = view.current, top0 = frame?.minY ?? -Infinity, bottom0 = frame ? frame.minY + frame.h : Infinity;
            if (act.edge === 'move') {
                if (Math.abs(event.clientY - act.startY) <= TAP_SLOP) return;   // 原地按一下就当单击，别被手抖带跑
                const top = clamp(act.top + by, top0, bottom0 - act.height);
                act.rect.setAttribute('y', String(top));
                /* 家具跟着整条一起平移，看着还是钉在这一条上 */
                const ui = host.current?.querySelector<SVGGElement>('[data-seq-ui]');
                if (ui) ui.setAttribute('transform', `translate(0 ${top - act.top})`);
            } else if (act.edge === 'top') {
                const top = clamp(act.top + by, top0, act.top + act.height - MIN_ACT_H);
                act.rect.setAttribute('y', String(top));
                act.rect.setAttribute('height', String(act.top + act.height - top));
            } else {
                const bottom = clamp(act.top + act.height + by, act.top + MIN_ACT_H, bottom0);
                act.rect.setAttribute('height', String(bottom - act.top));
            }
            return;
        }
        const msg = msgDrag.current;
        if (msg) {
            followMessageShift(msg, event.clientY);
            return;
        }
        if (messageFrom.current) {
            const to = atPanel(event.clientX, event.clientY);
            setPreview(prev => prev ? { ...prev, x2: to.x, y2: to.y } : prev);
            return;
        }
        const drag = press.current?.drag;
        if (!drag) return;
        if (!drag.moved && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) <= TAP_SLOP) return;
        if (!drag.moved && picked !== null) setPicked(null);   // 真拖起来了：删除钮别跟着跑
        drag.moved = true;
        follow(drag, event.clientX, event.clientY);
    };

    const onPointerUp = (event: React.PointerEvent<HTMLDivElement>): void => {
        const draft = frameDraft.current;
        if (draft) {
            frameDraft.current = null;
            if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
            setFragDraft(null);
            finishFragmentDraft(draft, event.clientX, event.clientY);
            return;
        }
        const drawing = messageFrom.current;
        if (drawing) {
            messageFrom.current = null;
            if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
            setPreview(null);
            /* 拖出一段才算数：原地一下不动，别凭空多一条自消息 */
            if (Math.hypot(event.clientX - drawing.x, event.clientY - drawing.y) > TAP_SLOP) {
                const at = toCanvas(event.clientX, event.clientY);
                const line = nearestLifeline(at.x);
                if (line) {
                    const containerPath = messageContainerAt(pending.current, drawing.canvasX, drawing.canvasY) ?? [];
                    const layer = layerStepsOf(pending.current, containerPath) ?? pending.current.steps;
                    const index = messageIndexIn(layer, drawing.canvasY);
                    const next = addMessage(pending.current, containerPath, index, drawing.id, line.id, drawing.kind);
                    commit(next, false, sequenceAddMessage(source.get(), containerPath, index, {
                        from: drawing.id, to: line.id, kind: drawing.kind, text: '消息',
                    }));
                }
            }
            return;
        }

        const resized = frameDrag.current;
        frameDrag.current = null;
        if (resized) {
            if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
            /* 按在角上没拖出去：框线一动没动，别借这一下把框自己补长一截 */
            if (resized.moved) finishFrameDrag(resized);
            return;
        }

        /* 框真被拖动了才算平移；一动没动就放过去，让单击选中与双击改字照旧 */
        const movedFrame = frameMove.current;
        frameMove.current = null;
        if (movedFrame?.moved) {
            if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
            press.current = null;
            tap.current = null;   // 刚拖过框，别把这一下算进下一次双击
            finishFrameMove(movedFrame);
            return;
        }

        const del = actDel.current;
        actDel.current = null;
        if (del) {
            if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
            if (Math.hypot(event.clientX - del.x, event.clientY - del.y) <= TAP_SLOP) deleteActivation(del.id);
            return;
        }
        const act = actDrag.current;
        if (act) {
            actDrag.current = null;
            if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
            finishActDrag(act);
            return;
        }

        /* 消息线：真上下挪过就写回模型；没挪动的按单击办（选中与双击改字） */
        const dragged = msgDrag.current;
        msgDrag.current = null;
        if (dragged?.moved) {
            if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
            press.current = null;
            tap.current = null;
            finishMessageShift(dragged);
            return;
        }

        const held = press.current;
        press.current = null;
        if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
        /* 一口气拖到松手（中间没来 move 事件）也照拖办 */
        if (held?.drag && !held.drag.moved
            && Math.hypot(event.clientX - held.drag.startX, event.clientY - held.drag.startY) > TAP_SLOP)
            held.drag.moved = true;
        if (held?.drag?.moved) { finishDrag(held.drag, event.clientX, event.clientY); return; }
        /* 不是拖参与者、但指针也挪出去了：这是划了一下，不算一次点 */
        if (!held || Math.hypot(event.clientX - held.startX, event.clientY - held.startY) > TAP_SLOP) return;
        /* 单击参与者亮出删除钮；同一处第二下开改字框（框开着就把删除钮收掉） */
        const id = held.target.closest('[data-et="participant"][data-id]')?.getAttribute('data-id') ?? null;
        const opened = tapOn(held.target);
        const message = messageAt(held.target);
        setActPick(null);
        /* 消息线：单击选中（右上角亮删除钮），双击其正文才开框 */
        if (message !== null) {
            setMsgPick(opened ? null : message);
            setPicked(null);
            setFragPick(null);
            setFreePick(null);
            return;
        }
        setPicked(opened ? null : id);
        /* 手画框：单击留着选中（把手与删除钮照旧），第二下开标题框时才把选中收掉 */
        if (held.target.closest('g[data-et="free-frame"]')) {
            if (opened) setFreePick(null);
            return;
        }
        setFreePick(null);
        /* 片段左上角那枚关键字：第一下留着片段选中（删除钮照旧），第二下开框时才把选中收掉 */
        if (held.target.closest('polygon.labelBox, text.labelText')) {
            if (opened) setFragPick(null);
            return;
        }
        setFragPick(null);
    };

    /** @returns 无；拖动被系统抽走：头牌与激活条都放回原处，模型不动 */
    const onPointerCancel = (): void => {
        const drag = press.current?.drag;
        if (drag) {
            drag.element.style.removeProperty('transform');
            drag.others.forEach(one => one.style.removeProperty('transform'));
        }
        press.current = null;
        actDel.current = null;
        messageFrom.current = null;
        setPreview(null);
        frameDraft.current = null;
        setFragDraft(null);

        const resizing = frameDrag.current;
        if (resizing) {
            frameDrag.current = null;
            resetFrameDrag(resizing);
        }
        const moving = frameMove.current;
        if (moving) {
            frameMove.current = null;
            resetFrameMove(moving);
        }
        const act = actDrag.current;
        if (act) {
            actDrag.current = null;
            act.rect.setAttribute('y', String(act.top));
            act.rect.setAttribute('height', String(act.height));
            const ui = host.current?.querySelector<SVGGElement>('[data-seq-ui]');
            if (ui) { ui.style.display = ''; ui.removeAttribute('transform'); }
        }
        const msg = msgDrag.current;
        if (msg) {
            msgDrag.current = null;
            resetMessageShift(msg);
        }
    };

    /* ---------------- 撤回 / 存盘 ---------------- */

    /** @param model 撤回后的模型 @returns 无；落定并重画 */
    const show = (model: SequenceModel): void => {
        pending.current = model;
        setActPick(null);
        setMsgPick(null);
        setFragPick(null);
        setFreePick(null);
        setTitle(model.title ?? '');
        void paint(model);
    };

    /**
     * 存盘：按模型现画一张（取景框用当前那副），源 JSON 跟着模型改
     * @returns 存成了给 true；画不出来或写不进给 false
     */
    const save = async (): Promise<boolean> => {
        const model = pending.current;
        const snapshot = source.snapshot();
        const composed = await composeSequenceSvg(model, manual.styleKind, manual.style).catch(() => null);
        if (composed === null) return false;

        const natural = viewOfSvg(composed);
        if (natural) view.current = view.current ? unionView(natural, view.current) : natural;
        const rendered = view.current ? withViewBox(composed, view.current) : composed;
        return saveManualDiagram({ svg: rendered, model, ...snapshot });
    };

    return (
        <ManualShell panelRef={panel} title={title || '手改顺序图'} issues={source.issues}
            initialModel={manual.model} save={save}
            shortcutsBlocked={editing !== null}
            onRestore={model => { setEditing(null); source.restore(model); show(model); }}
            canvas={api => {
                editor.current = api;
                return <div className={`manual-canvas manual-canvas-pin${mode === 'select' ? '' : ' manual-canvas-draw'}`} ref={host}
                    style={editing ? { pointerEvents: 'none' } : undefined}
                    dangerouslySetInnerHTML={{
                        __html: withActivationUi(
                            withFragmentUi(
                                withFreeFrameUi(svg, mode === 'select' ? freePick : null),
                                mode === 'select' ? fragPick : null),
                            mode === 'select' ? actPick : null),
                    }}
                    onPointerDown={onPointerDown}
                    onPointerMove={onPointerMove}
                    onPointerUp={onPointerUp}
                    onPointerCancel={onPointerCancel}
                    /* 右键：从加人退回拖动状态 */
                    onContextMenu={event => { event.preventDefault(); chooseTool('select'); }}
                />;
            }}
            rail={<ManualToolbar tools={SEQUENCE_TOOLS} lines={MESSAGE_TOOLS} active={mode}
                selectLabel="拖动/选择" onSelect={chooseTool} />}
            overlays={<>
            {/* 拉消息时的预览：钉在面板上，不吃画布缩放与滚动（坐标已经换算成面板像素） */}
            {preview && (
                <svg className="manual-line-preview">
                    <line x1={preview.x1} y1={preview.y1} x2={preview.x2} y2={preview.y2}
                        stroke="#e9437d" strokeWidth="1.5" strokeDasharray="5 4" strokeLinecap="round" />
                </svg>
            )}
            {/* 拉交互框时的预览框：同一套面板像素坐标，松手才真的落一只框 */}
            {fragDraft && (
                <svg className="manual-line-preview">
                    <rect x={Math.min(fragDraft.x1, fragDraft.x2)} y={Math.min(fragDraft.y1, fragDraft.y2)}
                        width={Math.abs(fragDraft.x2 - fragDraft.x1)} height={Math.abs(fragDraft.y2 - fragDraft.y1)}
                        fill="rgba(233,67,125,0.06)" stroke="#e9437d" strokeWidth="1.5" strokeDasharray="5 4" />
                </svg>
            )}
            {/* 选中参与者 / 消息线 / 交互片段时冒出来的删除钮：贴到右上角，位置由 seatPicked 摆（画布缩放、滚动都跟着走） */}
            {(picked !== null || msgPick !== null || fragPick !== null || freePick !== null) && (
                <div className={`manual-edge-tools${fragPick !== null || freePick !== null ? ' manual-edge-tools-frame' : ''}`}
                    ref={pickedTools} key={`pick:${picked ?? ''}:msg:${msgPick ?? ''}:frag:${fragPick ?? ''}:free:${freePick ?? ''}`}>
                    <button type="button" className="manual-edge-del"
                        title={picked !== null
                            ? '删掉这位参与者：它的生命线、激活条与消息一起走'
                            : msgPick !== null
                                ? '删掉这条消息：重画时照剩下的重排'
                                : fragPick !== null
                                    ? '删掉这个交互片段：只去框，里面的消息留在原处'
                                    : '删掉这个手画的交互框'}
                        aria-label={picked !== null ? '删掉这位参与者'
                            : msgPick !== null ? '删掉这条消息'
                                : fragPick !== null ? '删掉这个交互片段' : '删掉这个交互框'}
                        onClick={picked !== null ? deletePicked
                            : msgPick !== null ? deleteMessagePicked
                                : fragPick !== null ? deleteFragmentPicked
                                    : () => { if (freePick !== null) deleteFreeFrame(freePick); }}>×</button>
                </div>)}
            {editing &&
                <EqEditor at={editing.at} initial={editing.target.text}
                    choices={editing.target.kind === 'fragmentKind' ? FRAGMENT_KINDS : undefined}
                    onCommit={commitText} onCancel={() => setEditing(null)} />}
            </>}
        />
    );
}
