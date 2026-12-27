/*
 * 手改活动图的工作区（左侧栏）：拖节点、拖连接点、**拖分支文字**、**拖图名**、双击改字（活动框 / 道名 / 分支文字 / 图名）、
 * 点线出「删掉」与「换线型」两颗按钮、点泳道空白处从道顶出删除钮（连道里的节点与它们的线一起删）、
 * 按住泳道空白处左右拖能换位（一根长竖虚线标落点，道里的节点跟着走）、
 * 拖泳道左 / 右边界调宽、拖图底调高、跟着屏幕刷新一帧一画、撤回一步、保存到原图、Ctrl+滚轮缩放视图。
 *
 * 指针命中按「热区先于本体」的次序认（见 grabOf）：**分支文字那颗字**（它画在最上层，而下面的连接点热区
 * 是按几何认的、无视 target）→ 泳道左 / 右边界与图底这几条热区 → 连接点（落点那 6px 半圆，**或箭尖那块三角，
 * 两头一样**）→ 节点 → 点在哪条线上（按几何找最近的，见 edgeUnder）。线与节点、分支文字都是
 * **单击出按钮、双击改字**，节点、分支文字与图名还能拖；道名身上没有拖这一说，按下只认下「点的是谁」。
 * **第二下一律照松手算**（见 onPointerUp 那段缘由）。
 *
 * **屏幕上那几件家具（线上两颗按钮、节点与泳道那颗删除钮、就地输入框）是 HTML，不在图里**，按面板像素绝对定位——
 * SVG 缩放、画布滚动、模型重画都不会带着它们走，所以每回重画之后由 `seatOverlays` 照记号重摆一遍
 * （节点一挪、线跟着重接，按钮就顺着线滑过去；输入框钉在它改的那一件上）。
 *
 * 纯逻辑在 activityEditor.ts（模型抽取与重画、八套手势）；本组件只管指针事件与接线。
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
    addEdge as addActivityEdge, addLane, addNode as addActivityNode, composeActivitySvg, contentView, dragPort, dropEdge,
    dropLane, dropNode, edgeUnder, editableTextHints, laneDropX, laneHandles, midOf, moveLabel, moveNode, portUnder,
    moveTitle, renameEdge, renameLane, renameNode, renameTitle, reorderLane, reverseEdge, resizeHeight, resizeLane,
    resizeLaneLeft, slantOf, slideLane, toggleEdge,
} from '../umlTool/editor/activityEditor.ts';
import type { EditModel } from '../umlTool/editor/activityEditor.ts';
import type { ActKind, ActPoint, ActRect } from '../umlTool/diagramStyles/act.ts';
import { applyDiagramTitle } from '../umlTool/render.ts';
import { applyStyle } from '../umlTool/diagramStyles/styleApply.ts';
import { EqEditor } from './EqEditor.tsx';
import { ManualShell, VIEW_GROW_AT, growView, viewOfSvg } from './ManualShell.tsx';
import type { ManualEditor } from './ManualShell.tsx';
import { ManualGlyph, ManualToolbar } from './ManualToolbar.tsx';
import type { ManualTool } from './ManualToolbar.tsx';
import { useRafRedraw } from '../useRafRedraw.ts';
import { saveManualDiagram } from '../diagrams.ts';
import type { ManualState } from '../diagrams.ts';
import { activityAddEdge, activityAddLane, activityAddNode, activityDropEdge, activityDropLane, activityDropNode, activityRenameEdge, activityRenameLane, activityRenameNode, activityReorderLanes, activityReverseEdge, activitySetTitle } from '../umlTool/editor/updateSource.ts';
import { useManualSource } from '../useManualSource.ts';

/** 判定「这是拖还是点」的位移阈值：手抖个一两像素不算拖，仍算点开改字 */
const TAP_SLOP = 4;

/** 两次落点的间隔上限：比这久的两下是两次单击，不该开输入框 */
const DOUBLE_MS = 400;

/** 就地输入框的高度：开在原文字上方时靠它让出位置（与 .manual-edit 的行高加内边距对齐） */
const EDIT_BOX_H = 30;

/** 线上那两颗按钮离弧长中点多远：沿切向两侧分开摆，不压住线本身 */
const TOOL_GAP = 20;

/** 两处字面的记号（道名 / 图名）：它们身上没有拖这一说，按下只认下「点的是谁」。
 *  分支文字那颗字不在这里——它能拖，跟前两处一样要走 grabOf（见下） */
const TEXT_SEL = '[data-lane-name], g.xiao-title';

/** 画布底垫那颗 rect（applyStyle 插在根标签后头）：屏幕上的手改区不要它，画布自己就是白底；
 *  落盘、导出那张照留——那是图的一部分 */
const BG_RECT = /<rect class="xiao-st-bg"[^>]*\/>/;

/** @param a 一块框 @param b 另一块框 @returns 两块合起来的最小框 */
function unionRect(a: ActRect, b: ActRect): ActRect {
    const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
    return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

/**
 * 内容快蹭到取景框边了吗：交给统一模板的 growView（哪一侧余量小就往那侧整块外扩）
 * @param model 现下的模型 @param view 现在的取景框 @param zoom 当前显示倍数
 * @returns 没蹭到 null；蹭到了给新取景框与滚动补差
 */
function growViewOf(model: EditModel, view: ActRect, zoom: number): { view: ActRect; scrollDx: number; scrollDy: number } | null {
    const content = contentView(model);
    const grown = growView(
        { minX: view.x, minY: view.y, w: view.w, h: view.h },
        { minX: content.x, minY: content.y, maxX: content.x + content.w, maxY: content.y + content.h },
        zoom);
    return grown ? {
        view: { x: grown.view.minX, y: grown.view.minY, w: grown.view.w, h: grown.view.h },
        scrollDx: grown.scrollDx, scrollDy: grown.scrollDy,
    } : null;
}

/** 一次按下认住的靶子：`home` 是按下那一刻的原值（中心 / 道宽 / 图高 / 那行字的偏移），
 *  拖出来的位移一律照它算绝对值再回头问现值——这样别处（改字、删线）同时动过也不打架。
 *  `before` 是按下前那一份模型：真拖动了才记进撤回栈（没动的单击不占一格） */
type Grab = { from: ActPoint; moved: number; before: EditModel } & (
    | { mode: 'node'; id: string; home: ActPoint; key: string }
    | { mode: 'label'; id: number; home: ActPoint; key: string }
    | { mode: 'port'; id: number; end: 'src' | 'dst' }
    | { mode: 'wide'; id: string; home: number }
    | { mode: 'left'; id: string; home: number }
    | { mode: 'lane'; id: string; home: number }
    | { mode: 'title'; home: ActPoint; key: string }
    | { mode: 'tall'; home: number });

/** 就地改字钉在哪一件上：`sel` 是那一类的选择器、`name` 是它身上的记号——
   位置不存，每回重摆都照记号现量（元素挪了框就跟着挪） */
type Anchor = { sel: string; name: string; value: string };

/** 就地改字的框：钉在谁身上、原文字、确认时怎么落；`spot` 是记号还没落到图上时（给一条没字的线加字）
   现摆位置的线号——按它的弧长中点摆，与那两颗按钮同一个地方 */
type Open = { anchor: Anchor; initial: string; commit: (text: string) => void; spot?: number | undefined };

/** 这一下点的是哪一件「按两下才开」的东西（字面 / 线）：松手时才判是不是第二下 */
type Press = { key: string; open: () => void };

/** 两颗按钮里的图标画的是**要变成的那个样子**：斜线时画直角、曼哈顿线时画斜线 */
const ICON = {
    cross: <path d="M5 5 L15 15 M15 5 L5 15" />,
    elbow: <path d="M4 4 V16 H16" />,
    slash: <path d="M4 16 L16 4" />,
};

/** @param shape 一笔图形 @returns 那颗图标；线宽与圆头只写这一处 */
function Icon({ shape }: { shape: React.JSX.Element }): React.JSX.Element {
    return <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor"
        strokeWidth="1.8" strokeLinecap="round">{shape}</svg>;
}

/** 活动图能加的五种形状：起始圆、活动框、判断菱形、分叉条、终止圆 */
const ACTIVITY_TOOLS: readonly ManualTool[] = [
    { key: 'add:initial', label: '加起始', icon: <ManualGlyph><circle cx="10" cy="10" r="6" /></ManualGlyph> },
    { key: 'add:action', label: '加活动', icon: <ManualGlyph><rect x="2.5" y="5" width="15" height="10" rx="3" /></ManualGlyph> },
    { key: 'add:decision', label: '加判断', icon: <ManualGlyph><path d="M10 2.5 L17.5 10 L10 17.5 L2.5 10 Z" /></ManualGlyph> },
    { key: 'add:fork', label: '加分叉/合并', icon: <ManualGlyph><path d="M3 10 H17" strokeWidth="3" /></ManualGlyph> },
    { key: 'add:final', label: '加终止', icon: <ManualGlyph><circle cx="10" cy="10" r="7" /><circle cx="10" cy="10" r="4" fill="currentColor" /></ManualGlyph> },
    /* 泳道：两条长条并排、各带头带——外框 + 一横一竖，读起来就是个「田」 */
    { key: 'add:lane', label: '加泳道：点一下就在最右边加一条', icon: <ManualGlyph><rect x="2.5" y="3.5" width="15" height="13" rx="1" /><path d="M2.5 7.5 H17.5 M10 3.5 V16.5" /></ManualGlyph> },
];

/** 流程图能加的四种形状：开始点、处理、判断、输入输出（终点由解析统一补，不给按钮） */
const FLOW_TOOLS: readonly ManualTool[] = [
    { key: 'add:initial', label: '加开始', icon: <ManualGlyph><circle cx="10" cy="10" r="6" /></ManualGlyph> },
    { key: 'add:process', label: '加处理', icon: <ManualGlyph><rect x="2.5" y="5.5" width="15" height="9" rx="1" /></ManualGlyph> },
    { key: 'add:decision', label: '加判断', icon: <ManualGlyph><path d="M10 2.5 L17.5 10 L10 17.5 L2.5 10 Z" /></ManualGlyph> },
    { key: 'add:io', label: '加输入输出', icon: <ManualGlyph><path d="M5 5.5 H17.5 L15 14.5 H2.5 Z" /></ManualGlyph> },
];

/** 新节点带什么默认字：只有框里写字的形状给；活动图的判断框本来就不写字（判断什么写在出边上） */
const ADD_TEXT: Partial<Record<ActKind, string>> = {
    action: '活动', process: '处理', io: '输入/输出',
};

/**
 * 手改活动图 / 流程图的工作区面板（两张图共用一套模型与手势，只换框的画法）
 * @param manual 工作区状态（原卡 id + 模型 + 原图路径）
 * @returns 面板；认不出泳道与节点时（老图没记号）调用方根本不会打开它
 */
export function ActivityPanel({ manual }: { manual: ManualState & { kind: 'activity' | 'flow' } }): React.JSX.Element {
    const [live, setLive] = useState<EditModel>(manual.model);            // 拖动中的模型（跟着那一帧落这里）
    const source = useManualSource(manual);
    /* 屏幕上的取景框：进工作区按「画布 + 内容包围盒」再留一档余量撑开，之后只增不减；
       存盘那份不带它，按内容包围盒裁一圈 */
    const baseView = unionRect(
        { x: 0, y: 0, w: manual.model.width, h: manual.model.height }, contentView(manual.model));
    const viewRef = useRef<ActRect>({
        x: baseView.x - VIEW_GROW_AT - 1, y: baseView.y - VIEW_GROW_AT - 1,
        w: baseView.w + (VIEW_GROW_AT + 1) * 2, h: baseView.h + (VIEW_GROW_AT + 1) * 2,
    });
    const [svg, setSvg] = useState(() => picture(manual.model, true));    // 当前展示的重画结果（不带把手）
    const [editing, setEditing] = useState<Open | null>(null);
    const [tool, setTool] = useState<number | null>(null);                // 开着按钮的那条线（位置现算）
    const [pick, setPick] = useState<string | null>(null);                // 选中的那颗节点（右上角那颗删除钮跟着它）
    const [lanePick, setLanePick] = useState<string | null>(null);        // 选中的那条泳道（道顶那颗删除钮跟着它）
    const [laneSlot, setLaneSlot] = useState<number | null>(null);        // 拖泳道时那根落点虚线的画布横坐标
    const svgHost = useRef<HTMLDivElement | null>(null);
    const panel = useRef<HTMLElement | null>(null);                       // 面板本身：那几件家具的定位锚
    const delBtn = useRef<HTMLButtonElement | null>(null);
    const typeBtn = useRef<HTMLButtonElement | null>(null);
    const killBtn = useRef<HTMLButtonElement | null>(null);
    const laneKillBtn = useRef<HTMLButtonElement | null>(null);
    const slotLine = useRef<HTMLDivElement | null>(null);                  // 拖泳道那根落点虚线：挪它就是挪那条道
    const editSeat = useRef<HTMLDivElement | null>(null);                  // 输入框的座位：挪它就是挪那颗框
    const pending = useRef<EditModel>(manual.model);                      // 最近一次手势的结果
    const drag = useRef<Grab | null>(null);
    const tap = useRef<{ key: string; at: number } | null>(null);         // 上一次落点：够近够快就是双击
    const press = useRef<Press | null>(null);                            // 这一下按在字面或线上：松手时判第二下
    const zoomRef = useRef(1);                                            // 当前倍数的影子：滚动补差按它折像素
    const editor = useRef<ManualEditor<EditModel> | null>(null);           // 模板给的工具：缩放与撤回栈
    const scrollDebt = useRef<{ dx: number; dy: number } | null>(null);   // 外扩左/上侧欠的滚动位移，上屏那一帧补上
    /* 右侧那列工具的状态：select 拖动、line 画线、add:xxx 加某种元素 */
    const [mode, setMode] = useState('select');
    /* 画线预览：起点钉在按下那颗节点上，终点跟着指针走（面板像素，盖在画布上层画） */
    const [preview, setPreview] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
    const lineFrom = useRef<{ id: string } | null>(null);
    const tools = manual.kind === 'flow' ? FLOW_TOOLS : ACTIVITY_TOOLS;
    /* 选中的那条道照**现下的模型**再认一遍：撤回之类的改动能让它不再存在 */
    const lanePicked = lanePick === null ? null : live.lanes.find(one => one.id === lanePick) ?? null;

    /** @param model 手改模型 @param screen 屏幕上那份要不要做屏幕专用处理（只有屏幕上要）
     *  @returns 屏幕与落盘都用这一份：标题由 render.ts 补（它自己会往上扩 viewBox），
     *  再按这张图冻着的那套样式织（manual.style）——顺序不能倒，底色与整幅渐变要照扩完的 viewBox 铺 */
    function picture(model: EditModel, screen = false): string {
        const view = screen ? viewRef.current : undefined;
        const svg = applyStyle(applyDiagramTitle(composeActivitySvg(model, view), model.title, model.titleAt),
            manual.styleKind, manual.style);
        if (!screen) return svg;
        /* 屏幕上那份去掉画布底垫：手改区的画布自己就是白底，铺满 viewBox 的白 rect 只会把图区之外盖成一块 */
        return editableTextHints(svg.replace(BG_RECT, ''));
    }

    /** @param model 现下的模型 @returns 无；内容快蹭到取景框边就整块外扩（左/上那侧记一笔滚动补差） */
    function extendView(model: EditModel): void {
        const grow = growViewOf(model, viewRef.current, zoomRef.current);
        if (!grow) return;
        viewRef.current = grow.view;
        scrollDebt.current = { dx: grow.scrollDx, dy: grow.scrollDy };
    }

    /** @param model 一份定下来的新模型 @returns 无；住手那份与展示那份一起换（家具的位置由 seatOverlays 现摆） */
    function applyModel(model: EditModel): void {
        /* 取景框只随道与节点外扩：换走法、改标注只换线，画布与滚动一个像素都不该动 */
        const before = contentView(pending.current, false), after = contentView(model, false);
        const moved = before.x !== after.x || before.y !== after.y || before.w !== after.w || before.h !== after.h;
        pending.current = model;
        source.keep(model);
        setLive(model);
        /* 画布本身也并进取景框（加节点会把画布撑大）；内容再往外就照蹭边外扩 */
        viewRef.current = unionRect(viewRef.current, { x: 0, y: 0, w: model.width, h: model.height });
        if (moved) extendView(model);
        setSvg(picture(model, true));
    }

    /** @param model 一份改好的新模型 @param input 对应更新后的源 JSON @returns 无；先记下改前那份，再落定（删线、换线型、改字、删节点都走它） */
    function commitModel(model: EditModel, input: unknown = source.get()): void {
        editor.current?.remember(pending.current);
        source.commit(model, input);
        applyModel(model);
        editor.current?.settle(model);
    }

    /** @param grab 收手的那次按下 @returns 真拖动了给 true：改动已在 pending 里，顺手记一笔撤回 */
    function settleDrag(grab: Grab): boolean {
        if (grab.moved <= TAP_SLOP) return false;
        editor.current?.remember(grab.before);
        source.keep(pending.current);
        editor.current?.settle(pending.current);
        applyModel(pending.current);   // 取景框按拖完的内容长一长（只增不减），顺带重画一帧
        return true;
    }

    /** @param grab 收手的一条泳道 @returns 无；照按下前那份排出新次序，各道里的节点跟着自己的道走 */
    function settleLane(grab: Grab & { mode: 'lane' }): void {
        const lane = pending.current.lanes.find(one => one.id === grab.id);
        const settled = reorderLane(grab.before, grab.id, (lane?.x ?? grab.home) - grab.home);
        setLaneSlot(null);
        if (settled === grab.before) { applyModel(grab.before); return; }
        editor.current?.remember(grab.before);
        const input = activityReorderLanes(source.get(), grab.before, settled);
        source.commit(settled, input);
        applyModel(settled);
        editor.current?.settle(settled);
    }

    /* 拖动落定：跟着屏幕刷新走，一帧只画一次（挪节点会牵着一堆线重接） */
    const scheduleRedraw = useRafRedraw((): void => {
        /* 拖动中也照蹭边外扩：内容拖到框边时整块长出去，不会在拖的时候被框住 */
        extendView(pending.current);
        setLive(pending.current);
        setSvg(picture(pending.current, true));
    });

    /* 屏幕坐标 → 画布坐标（viewBox）：拖动位移与命中都照真实尺寸换算，缩放变过也对得上 */
    const toCanvas = (clientX: number, clientY: number): ActPoint => {
        const ctm = svgHost.current?.querySelector('svg')?.getScreenCTM();
        if (!ctm) return { x: clientX, y: clientY };
        const p = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse());
        return { x: p.x, y: p.y };
    };

    /** @param clientX 指针屏幕坐标 @param clientY 指针屏幕坐标 @returns 面板像素坐标（预览线按它画） */
    const toPanel = (clientX: number, clientY: number): ActPoint => {
        const box = panel.current?.getBoundingClientRect();
        return { x: clientX - (box?.left ?? 0) - (panel.current?.clientLeft ?? 0), y: clientY - (box?.top ?? 0) - (panel.current?.clientTop ?? 0) };
    };

    /** @param node 一颗节点 @returns 它中心在面板里的像素位置 */
    const nodeInPanel = (node: { cx: number; cy: number }): ActPoint => {
        const box = panel.current?.getBoundingClientRect();
        const ctm = svgHost.current?.querySelector('svg')?.getScreenCTM();
        if (!box || !ctm) return { x: 0, y: 0 };
        const p = new DOMPoint(node.cx, node.cy).matrixTransform(ctm);
        return { x: p.x - box.left - (panel.current?.clientLeft ?? 0), y: p.y - box.top - (panel.current?.clientTop ?? 0) };
    };

    /** @param key 右侧工具的状态 @returns 无；换状态时把线上的按钮、选中节点与画线的半截账一并收掉。
     *  「加泳道」不按画布落点，点一下按钮就直接添一条，随后退回拖动状态 */
    const chooseTool = (key: string): void => {
        setEditing(null);
        setTool(null);
        setPick(null);
        setLanePick(null);
        lineFrom.current = null;
        setPreview(null);
        if (key === 'add:lane') {
            setMode('select');
            const next = addLane(pending.current);
            const lane = next.lanes[next.lanes.length - 1];
            const oldLaneOf = new Map(pending.current.nodes.map(n => [n.id, n.lane]));
            const moved = next.nodes.filter(n => n.kind !== 'final' && oldLaneOf.get(n.id) !== n.lane).map(n => n.id);
            if (lane) commitModel(next, activityAddLane(source.get(), lane, moved));
            return;
        }
        setMode(key);
    };

    /** @param at 画布坐标 @returns 无；照当前元素工具在这个位置加一颗，工具不退出，可以接着加 */
    const addAt = (at: ActPoint): void => {
        const kind = mode.slice('add:'.length) as ActKind;
        const text = kind === 'decision' && manual.kind === 'flow' ? '判断？' : ADD_TEXT[kind] ?? '';
        const next = addActivityNode(pending.current, kind, at.x, at.y, text);
        const added = next.nodes[next.nodes.length - 1];
        if (added) commitModel(next, activityAddNode(source.get(), next, added));
    };

    /** @param anchor 一个记号 @returns 画布上写着这个记号的那一件；重画过之后照旧找得回（记号是引擎打的） */
    const markedOf = (anchor: Anchor): Element | null =>
        Array.from(svgHost.current?.querySelectorAll(anchor.sel) ?? [])
            .find(el => el.getAttribute(anchor.name) === anchor.value) ?? null;

    /* 那几件家具都按面板像素摆，图上怎么动它们不跟着：每回重画、每次缩放与滚动之后都照记号重摆一遍。
       useLayoutEffect 排在浏览器上屏之前，所以看不见跳动 */
    const seatOverlays = (): void => {
        const host = panel.current;
        const box = host?.getBoundingClientRect();
        const ctm = svgHost.current?.querySelector('svg')?.getScreenCTM();
        if (!box || !ctm) return;
        /* 画布坐标 → 面板像素 */
        const seat = (at: ActPoint): ActPoint => {
            const p = new DOMPoint(at.x, at.y).matrixTransform(ctm);
            return { x: p.x - box.left - (host?.clientLeft ?? 0), y: p.y - box.top - (host?.clientTop ?? 0) };
        };

        /* 1. 线上那两颗：弧长中点为心、沿切向两侧各让 TOOL_GAP——线重接完自己就滑到新中点上去 */
        const edge = tool === null ? null : live.edges.find(one => one.id === tool);
        const mid = edge ? midOf(edge.path) : null;
        if (mid && delBtn.current && typeBtn.current) {
            const here = seat(mid.at), along = seat({ x: mid.at.x + mid.ux, y: mid.at.y + mid.uy });
            const run = Math.hypot(along.x - here.x, along.y - here.y) || 1;
            const ux = (along.x - here.x) / run, uy = (along.y - here.y) / run;
            const place = (el: HTMLElement, side: number): void => {
                el.style.left = `${here.x + ux * TOOL_GAP * side}px`;
                el.style.top = `${here.y + uy * TOOL_GAP * side}px`;
            };
            place(delBtn.current, -1);
            place(typeBtn.current, 1);
        }

        /* 2. 选中那颗节点右上角那颗删除钮：照它现在的外框角摆（拖动时一帧一拍跟着它走） */
        const doomed = pick === null ? null : markedOf({ sel: 'g[data-node]', name: 'data-node', value: pick });
        if (doomed && killBtn.current) {
            const kill = doomed.getBoundingClientRect();
            killBtn.current.style.left = `${kill.right - box.left - (host?.clientLeft ?? 0)}px`;
            killBtn.current.style.top = `${kill.top - box.top - (host?.clientTop ?? 0)}px`;
        }

        /* 3. 选中那条泳道右上角的删除钮：钉在道框的顶角上（缩放、滚动之后照旧贴回去） */
        if (lanePicked && laneKillBtn.current) {
            const corner = seat({ x: lanePicked.x + lanePicked.w, y: 0 });
            laneKillBtn.current.style.left = `${corner.x}px`;
            laneKillBtn.current.style.top = `${corner.y}px`;
        }

        /* 4. 拖泳道的落点虚线：从道顶到道底拉一根长竖线，标出松手后这条道左沿落在哪 */
        if (laneSlot !== null && slotLine.current) {
            const top = seat({ x: laneSlot, y: 0 }), bottom = seat({ x: laneSlot, y: live.height });
            slotLine.current.style.left = `${top.x}px`;
            slotLine.current.style.top = `${top.y}px`;
            slotLine.current.style.height = `${bottom.y - top.y}px`;
        }

        /* 5. 就地输入框：钉在它改的那一件上（那一件挪了框就跟着挪）；还没有那一件（给一条没字的线加字）
             就按这条线的弧长中点现摆——与那两颗按钮同一处，字打完框一收、下次开就钉在那行新字上了 */
        const frame = editSeat.current;
        if (!frame || !editing) return;
        const marked = markedOf(editing.anchor);
        if (!marked) {
            const line = editing.spot === undefined ? null : live.edges.find(one => one.id === editing.spot);
            const spot = line ? midOf(line.path) : null;
            if (!spot) return;
            const here = seat(spot.at);
            frame.style.transform = `translate(${here.x}px, ${here.y - EDIT_BOX_H}px)`;
            return;
        }
        const own = marked.getBoundingClientRect();
        const left = own.left + own.width / 2 - box.left - (host?.clientLeft ?? 0);
        frame.style.transform = `translate(${left}px, ${own.top - box.top - (host?.clientTop ?? 0) - EDIT_BOX_H}px)`;
    };
    /* 进工作区的头一件事（只跑一次）：首眼交给模板的 enterView——适配缩放，再把取景框对称撑到
       不小于可视框，图落正中；此后取景框只增不减，滚动补差才算得准 */
    useLayoutEffect(() => {
        const vb = viewOfSvg(svg);
        if (!vb) return;
        const view = editor.current?.enterView(vb) ?? vb;
        viewRef.current = { x: view.minX, y: view.minY, w: view.w, h: view.h };
        setSvg(picture(pending.current, true));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    /* 取景框往左/上外扩之后把滚动补上同一笔：内容在屏幕上原地不动，拖拽坐标才不会跳 */
    useLayoutEffect(() => {
        const el = svgHost.current;
        const debt = scrollDebt.current;
        if (!el || !debt) return;
        scrollDebt.current = null;
        el.scrollLeft += debt.dx;
        el.scrollTop += debt.dy;
    });

    useLayoutEffect(seatOverlays);

    /* 滚动与改窗口大小都不重渲染（滚动是画布自己的事），家具得手动跟着走 */
    useEffect(() => {
        const el = svgHost.current;
        const follow = (): void => seatOverlays();
        el?.addEventListener('scroll', follow, { passive: true });
        window.addEventListener('resize', follow);
        return () => {
            el?.removeEventListener('scroll', follow);
            window.removeEventListener('resize', follow);
        };
    });

    /**
     * 同一件东西上够近够快的第二下：是就给 true 并把这一笔账清掉（改字那几处走的是同一把尺子）
     * @param key 认哪一件（节点 / 道名 / 分支文字 / 图名各是一个号）
     * @returns 是第二下给 true
     */
    const latch = (key: string): boolean => {
        const now = Date.now();
        const twice = tap.current?.key === key && now - tap.current.at < DOUBLE_MS;
        tap.current = twice ? null : { key, at: now };
        return twice;
    };

    /**
     * 开就地输入框：钉在哪一件上、原字是什么、确认时改哪一份。四处改字（活动框 / 道名 / 分支文字 / 图名）
     * 共用这一条；开框的同时把两处把手都收掉——线上的那两颗正摆在这条线的弧长中点上，
     * 节点那颗正摆在那颗节点的角上，都会跟框叠在一处
     * @param anchor 钉在谁身上 @param initial 原文字（预选好，重打还是微调都不用先删一遍）
     * @param apply 确认时照它改模型（底一律取**确认那一刻**的 `pending`，开框期间别处动过也不打架）
     * @param spot 记号还没落到图上时（给一条没字的线加字）按这条线的弧长中点现摆
     * @returns 无
     */
    const open = (anchor: Anchor, initial: string,
        apply: (model: EditModel, text: string) => { model: EditModel; input: unknown }, spot?: number): void => {
        setTool(null);
        setPick(null);
        setLanePick(null);
        setEditing({ anchor, initial, spot,
            /* 落字与收框是同一件事——回车与点别处（失焦）走的都是这个 commit */
            commit: text => { setEditing(null); const next = apply(pending.current, text); commitModel(next.model, next.input); } });
    };

    /* 三处字面各开各的框，写法逐个对齐：记号 → 原字 → 改哪一份 */
    const openLane = (id: string): void => open({ sel: 'text[data-lane-name]', name: 'data-lane-name', value: id },
        pending.current.lanes.find(one => one.id === id)?.name ?? '', (model, text) => {
            const next = renameLane(model, id, text);
            const name = next.lanes.find(one => one.id === id)?.name ?? text;
            return { model: next, input: activityRenameLane(source.get(), id, name) };
        });

    const openLabel = (id: number): void => open({ sel: 'text[data-edge]', name: 'data-edge', value: String(id) },
        pending.current.edges.find(one => one.id === id)?.label ?? '', (model, text) => {
            const next = renameEdge(model, id, text);
            const edge = next.edges.find(one => one.id === id);
            return { model: next, input: activityRenameEdge(source.get(), model, id, edge?.label ?? text) };
        }, id);

    const openTitle = (): void => open({ sel: 'g.xiao-title', name: 'class', value: 'xiao-title' },
        pending.current.title ?? '', (model, text) => {
            const next = renameTitle(model, text);
            return { model: next, input: activitySetTitle(source.get(), next.title ?? '') };
        });

    /**
     * 按下时认靶子：**分支文字那颗字最先**（它画在最上层，可连接点的热区是**按几何**认的、
     * 无视 target，排在它前面就会把按在字上的那一下抢走）；再是泳道左 / 右边界与图底那几条**热区**，
     * 再是连接点那圈热区（半圆或箭尖三角），最后才是节点
     * @param target 指针底下那一件 @param at 指针的画布位置
     * @returns 认住的靶子；认得的东西一样没有（空白）就给 null
     */
    const grabOf = (target: Element, at: ActPoint): Grab | null => {
        const model = pending.current;
        const stand = { from: at, moved: 0, before: model };
        const label = target.closest('text[data-edge]');
        if (label) {
            const id = Number(label.getAttribute('data-edge'));
            const edge = model.edges.find(one => one.id === id);
            if (edge) return { ...stand, mode: 'label', id, home: edge.shift ?? { x: 0, y: 0 }, key: `label:${id}` };
        }
        const wide = target.closest('[data-wide]');
        if (wide) {
            const id = wide.getAttribute('data-wide')!;
            const lane = model.lanes.find(one => one.id === id);
            return lane ? { ...stand, mode: 'wide', id, home: lane.w } : null;
        }
        const left = target.closest('[data-left]');
        if (left) {
            const id = left.getAttribute('data-left')!;
            const lane = model.lanes.find(one => one.id === id);
            return lane ? { ...stand, mode: 'left', id, home: lane.w } : null;
        }
        if (target.closest('[data-tall]')) return { ...stand, mode: 'tall', home: model.height };

        const port = portUnder(model, at);
        if (port) return { ...stand, mode: 'port', id: port.id, end: port.end };

        const group = target.closest('[data-node]');
        const id = group?.getAttribute('data-node');
        const node = model.nodes.find(one => one.id === id);
        if (!node) return null;
        return { ...stand, mode: 'node', id: node.id, home: { x: node.cx, y: node.cy }, key: `node:${node.id}` };
    };

    /**
     * 道名那颗字是什么：认它的是哪个号、双击了开哪个框（图名能拖，不走这一条）
     * @param el 命中那一件（道名那颗 `<text>`）
     * @returns 号与开框那一手；不是道名给 null
     */
    const textAt = (el: Element): Press | null => {
        const lane = el.getAttribute('data-lane-name');
        return lane ? { key: `lane:${lane}`, open: () => openLane(lane) } : null;
    };

    const onPointerDown = (event: React.PointerEvent<Element>): void => {
        if (event.button !== 0) return;
        const target = event.target as Element;
        if (mode.startsWith('add:')) {
            addAt(toCanvas(event.clientX, event.clientY));
            return;
        }
        if (mode === 'line') {
            const id = target.closest('[data-node]')?.getAttribute('data-node');
            const node = pending.current.nodes.find(one => one.id === id);
            if (!node) return;
            lineFrom.current = { id: node.id };
            const start = nodeInPanel(node);
            setPreview({ x1: start.x, y1: start.y, x2: start.x, y2: start.y });
            (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
            return;
        }
        const at = toCanvas(event.clientX, event.clientY);
        /* 道名、图名先认：它们压在泳道里、图顶上，被下面那几套热区抢走就再也改不了字。
           **图名能拖**：按住拖它换位置，没拖就是单击/双击（松手再判）；道名只认号、不拖。
           分支文字那颗字也能拖，落在下面 grabOf 里认 */
        const text = target.closest(TEXT_SEL);
        if (text) {
            setLanePick(null);
            const spot = /translate\(([-\d.]+),\s*([-\d.]+)\)/
                .exec(text.closest('g.xiao-title')?.getAttribute('transform') ?? '');
            if (spot) {
                press.current = null;
                drag.current = { from: at, moved: 0, before: pending.current, mode: 'title',
                    home: { x: +spot[1]!, y: +spot[2]! }, key: 'title' };
                (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
                return;
            }
            press.current = textAt(text);
            return;
        }
        const grab = grabOf(target, at);
        drag.current = grab;
        /* 抓着了就**别**收那两颗按钮：拖的正是这条线上的东西时，它们得跟着线一起走。
           抓的若是节点，它就是当前选中的那颗——右上角那颗删除钮跟着它走（活动、菱形、圆都一样） */
        if (grab) {
            press.current = null;
            setLanePick(null);
            if (grab.mode === 'node') { setPick(grab.id); setTool(null); }
            else setPick(null);
            (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
            return;
        }
        /* 没抓着：点在线上出那两颗按钮；点空白就认脚下这条道（道顶冒删除钮，按住还能拖它换位置），
           不在道里就把把手都收掉 */
        const id = edgeUnder(pending.current, at);
        const lane = id === null
            ? pending.current.lanes.find(one => at.x >= one.x && at.x <= one.x + one.w) ?? null
            : null;
        setTool(id);
        setPick(null);
        setLanePick(lane?.id ?? null);
        press.current = id === null ? null : { key: `label:${id}`, open: () => openLabel(id) };
        if (!lane) return;
        drag.current = { from: at, moved: 0, before: pending.current, mode: 'lane', id: lane.id, home: lane.x };
        (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    };

    const onPointerMove = (event: React.PointerEvent<Element>): void => {
        if (mode === 'line' && lineFrom.current) {
            const to = toPanel(event.clientX, event.clientY);
            setPreview(prev => prev ? { ...prev, x2: to.x, y2: to.y } : prev);
            return;
        }
        const grab = drag.current;
        if (!grab) return;
        const at = toCanvas(event.clientX, event.clientY);
        const dx = at.x - grab.from.x, dy = at.y - grab.from.y;
        grab.moved = Math.max(grab.moved, Math.hypot(dx, dy));

        /* 拖泳道：先过 TAP_SLOP（单击只是选道），此后道跟道里的节点一起走，虚线标出会落进哪一格。
           一律照按下前那份算绝对位移，预览里道叠着别人也不影响归属 */
        if (grab.mode === 'lane') {
            if (grab.moved <= TAP_SLOP) return;
            if (!grab.before.lanes.some(one => one.id === grab.id)) return;
            /* 不夹在画布内：夹住的话宽道永远越不过同宽/更窄的尾道，换不到最后一格 */
            pending.current = slideLane(grab.before, grab.id, dx);
            /* 落点只在跨过一条道时才变：同值不动 state，免得每一次移动都重铺那颗大 SVG */
            const slot = laneDropX(grab.before, grab.id, grab.home + dx);
            setLaneSlot(prev => prev === slot ? prev : slot);
            scheduleRedraw();
            return;
        }

        /* 一律照「按下那一刻的原值 + 位移」算绝对值，再回头问现值该挪多少：拖动途中若有别的手势
           （改字落定之类）改过这份模型，这里也不会把它覆盖回去 */
        const model = pending.current;
        if (grab.mode === 'node') pending.current = moveNode(model, grab.id, grab.home.x + dx, grab.home.y + dy,
            grab.moved > TAP_SLOP);
        else if (grab.mode === 'label') pending.current = moveLabel(model, grab.id, grab.home.x + dx, grab.home.y + dy);
        else if (grab.mode === 'port') pending.current = dragPort(model, grab.id, grab.end, at);
        else if (grab.mode === 'title') pending.current = moveTitle(grab.before, grab.home.x + dx, grab.home.y + dy);
        else if (grab.mode === 'wide') {
            const lane = model.lanes.find(one => one.id === grab.id);
            if (lane) pending.current = resizeLane(model, grab.id, grab.home + dx - lane.w);
        } else if (grab.mode === 'left') {
            const lane = model.lanes.find(one => one.id === grab.id);
            /* 右边界钉住：左沿往左拖就是加宽（目标宽 = 按下时的宽 - 横向位移） */
            if (lane) pending.current = resizeLaneLeft(model, grab.id, grab.home - dx - lane.w);
        } else pending.current = resizeHeight(model, grab.home + dy - model.height);
        scheduleRedraw();
    };

    /* 松手：拖过就是拖动，一动没动（TAP_SLOP 以内）才当双击。两次落点自己记——指针被画布捕获
       之后 up 的 target 已经是画布本身，认不出刚才是点在哪颗节点上。
       ⚠️ 字面与线那两处**必须**等到这一下才开框（用户报"双击改不了字"就是这个）：按下就开的话，
       紧接着的那记 mousedown 会把焦点从刚开的框上抢走，框的 onBlur 立刻把它收掉——一轮里白开 */
    const onPointerUp = (event: React.PointerEvent<Element>): void => {
        if (mode.startsWith('add:')) return;
        if (mode === 'line' && lineFrom.current) {
            const from = lineFrom.current.id;
            lineFrom.current = null;
            setPreview(null);
            if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
            /* 指针被画布捕获着，event.target 不一定是松手处的元素：现问屏幕上那一点压着谁 */
            const under = document.elementFromPoint(event.clientX, event.clientY);
            const to = under?.closest('[data-node]')?.getAttribute('data-node') ?? null;
            if (to && to !== from) {
                const next = addActivityEdge(pending.current, from, to);
                const added = next.edges[next.edges.length - 1];
                if (next !== pending.current && added) commitModel(next, activityAddEdge(source.get(), added));
            }
            return;
        }
        const held = press.current;
        press.current = null;
        if (held) {
            if (latch(held.key)) held.open();
            return;
        }
        const grab = drag.current;
        drag.current = null;
        /* 拖着泳道：真拖了才重排；没超过阈值就是单击选道（删除钮已经在了） */
        if (grab?.mode === 'lane') {
            if (grab.moved > TAP_SLOP) settleLane(grab);
            else setLaneSlot(null);
            return;
        }
        /* 真拖动了就到此为止（拖没拖动都算一步，不再往下判双击） */
        if (!grab || settleDrag(grab)) return;
        /* 只有节点、分支文字、图名这三套带 `key`（能拖、也双击改字）；连接点与两条边界热区没有，
           别喂给 `latch` */
        if ((grab.mode !== 'node' && grab.mode !== 'label' && grab.mode !== 'title') || !latch(grab.key)) return;
        if (grab.mode === 'label') {
            openLabel(grab.id);
            return;
        }
        if (grab.mode === 'title') {
            openTitle();
            return;
        }
        open({ sel: 'g[data-node]', name: 'data-node', value: grab.id },
            pending.current.nodes.find(one => one.id === grab.id)?.text ?? '',
            (model, text) => {
                const next = renameNode(model, grab.id, text);
                const node = next.nodes.find(one => one.id === grab.id);
                return { model: next, input: activityRenameNode(source.get(), grab.id, node?.text ?? text) };
            });
    };

    /* 存盘：svg（**不带把手**的那一份——热区是手动编辑的家具，不是图）与模型一起交上去，
       源 JSON 跟着模型改（不合规也照样回写）；PNG 不在存盘时生成，用户要图走查看器的「导出」 */
    const save = async (): Promise<boolean> => {
        const model = pending.current;
        return saveManualDiagram({ svg: picture(model), model, ...source.snapshot() });
    };

    const openEdge = tool === null ? null : live.edges.find(one => one.id === tool) ?? null;

    return (
        <ManualShell panelRef={panel} title={live.title || (manual.kind === 'flow' ? '流程图' : '活动图')}
            issues={source.issues} initialModel={manual.model} save={save}
            shortcutsBlocked={editing !== null}
            onRestore={model => {
                setTool(null);
                setPick(null);
                setLanePick(null);
                setEditing(null);
                source.restore(model);
                applyModel(model);
            }}
            canvas={api => {
                editor.current = api;
                zoomRef.current = api.zoom;
                return <div className={`manual-canvas manual-canvas-pin${mode === 'select' ? '' : ' manual-canvas-draw'}`} ref={svgHost}
                    /* 泳道左右边界与图底那几条热区只长在屏幕上这一份里（落盘的图不带） */
                    dangerouslySetInnerHTML={{ __html: svg.replace('</svg>', `${laneHandles(live)}</svg>`) }}
                    onPointerDown={onPointerDown}
                    onPointerMove={onPointerMove}
                    onPointerUp={onPointerUp}
                    /* 右键：从加元素/画线退回拖动状态 */
                    onContextMenu={event => { event.preventDefault(); chooseTool('select'); }}
                    /* 指针被系统抽走（切窗口、系统手势）时也得撒手：留着那次按下的账，下一次移动会接着拖。
                       真拖动了照拖动收尾——改动已经在 pending 里 */
                    onPointerCancel={() => {
                        press.current = null;
                        lineFrom.current = null;
                        setPreview(null);
                        const grab = drag.current;
                        drag.current = null;
                        if (grab?.mode === 'lane') settleLane(grab);
                        else if (grab) settleDrag(grab);
                    }}
                />;
            }}
            rail={<ManualToolbar tools={tools} active={mode} onSelect={chooseTool} />}
            overlays={<>
            {/* 拖泳道的落点：一根整道高的长竖虚线，位置由 seatOverlays 现摆 */}
            {laneSlot !== null && <div className="manual-lane-slot" ref={slotLine} />}
            {/* 画线的预览：钉在面板上，不吃画布缩放与滚动（坐标已经换算成面板像素） */}
            {preview && (
                <svg className="manual-line-preview">
                    <line x1={preview.x1} y1={preview.y1} x2={preview.x2} y2={preview.y2}
                        stroke="#e9437d" strokeWidth="1.5" strokeDasharray="5 4" strokeLinecap="round" />
                </svg>
            )}
            {/* 线上那两颗按钮与改字的框都盖在画布上层：不在画布里，就不吃画布那套缩放与拖动。
                位置一律由 seatOverlays 摆（那才是「跟着线走、钉着元素」的地方） */}
            {(tool !== null || pick !== null || lanePicked !== null) && (
                <span className="activity-tools">
                    {tool !== null && (
                        <>
                            <button type="button" className="act-tool" ref={delBtn} title="删掉这条线"
                                onClick={() => { commitModel(dropEdge(pending.current, tool), activityDropEdge(source.get(), pending.current, tool)); setTool(null); }}>
                                <Icon shape={ICON.cross} />
                            </button>
                            <button type="button" className="act-tool" ref={typeBtn}
                                title={openEdge && slantOf(openEdge.path) ? '这条线改成横平竖直' : '这条线改成一条斜线'}
                                onClick={() => commitModel(toggleEdge(pending.current, tool))}>
                                <Icon shape={openEdge && slantOf(openEdge.path) ? ICON.elbow : ICON.slash} />
                            </button>
                            <button type="button" className="act-tool" title="把这条线的方向反过来"
                                onClick={() => commitModel(reverseEdge(pending.current, tool), activityReverseEdge(source.get(), pending.current, tool))}>⇄</button>
                        </>
                    )}
                    {pick !== null && (
                        <button type="button" className="act-tool" ref={killBtn} title="删掉这颗活动与它身上的连线"
                            onClick={() => { const next = dropNode(pending.current, pick); commitModel(next, activityDropNode(source.get(), pending.current, next, pick)); setPick(null); }}>
                            <Icon shape={ICON.cross} />
                        </button>
                    )}
                    {lanePicked && (
                        <button type="button" className="act-tool" ref={laneKillBtn} title="删掉这条泳道、道里的节点和它们身上的连线"
                            onClick={() => { const next = dropLane(pending.current, lanePicked.id); commitModel(next, activityDropLane(source.get(), pending.current, next, lanePicked.id)); setLanePick(null); }}>
                            <Icon shape={ICON.cross} />
                        </button>
                    )}
                </span>
            )}
            {editing && (
                <div className="manual-edit-seat" ref={editSeat}>
                    <EqEditor at={{ x: 0, y: 0 }} initial={editing.initial}
                        onCommit={editing.commit} onCancel={() => setEditing(null)} />
                </div>
            )}
            </>}
        />
    );
}
