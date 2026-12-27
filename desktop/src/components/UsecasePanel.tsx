/*
 * 手改用例图的工作区（左侧栏）：拖节点调位置、双击改文字、跟着屏幕刷新一帧一画、
 * 撤回一步、保存到原图、Ctrl+滚轮缩放视图（只改画布上的显示比例，不碰落盘那张图的尺寸）。
 * 画布与视图窗口分家：取景框（viewBox）进工作区后钉死——拖动、改字、加删元素只动内容，
 * 窗口在画布上的位置与大小纹丝不动；图快蹭到框边了才整块外扩，滚动同帧补差，用户无感。
 * 纯逻辑在 usecaseEditor.ts（模型抽取与重画）；本组件只管指针事件与接线。
 *
 * 缩放与钉窗那一套与类图那份同一套口径（视图倍数由统一模板管）——画布怎么摆是画布的事，
 * 与模型是哪一种无关（统一模板的 growView）。
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { addEdge as addManualEdge, addNode as addManualNode, composeDiagram, nodeExtent, removeEdge, removeNode, renameNode, reverseEdge, setEdgeLabel, setEdgeMark, manualSize, LABEL_DROP } from '../umlTool/editor/usecaseEditor.ts';
import type { CanvasView, ManualDiagram, ManualEdge, ManualNode, ManualNodeKind } from '../umlTool/editor/usecaseEditor.ts';
import { applyStyle } from '../umlTool/diagramStyles/styleApply.ts';
import { EqEditor } from './EqEditor.tsx';
import { ManualShell, growView, viewOfSvg } from './ManualShell.tsx';
import type { ManualEditor } from './ManualShell.tsx';
import type { ManualBounds } from './ManualShell.tsx';
import { ManualField } from './ManualField.tsx';
import { LINE_TOOL, ManualGlyph, ManualToolbar } from './ManualToolbar.tsx';
import type { ManualTool } from './ManualToolbar.tsx';
import { useRafRedraw } from '../useRafRedraw.ts';
import { saveManualDiagram } from '../diagrams.ts';
import type { ManualState } from '../diagrams.ts';
import { useCaseAddEdge, useCaseAddNode, useCaseRemoveEdge, useCaseRemoveNode, useCaseRenameNode, useCaseReverseEdge, useCaseSetTitle, useCaseUpdateEdgeLabel } from '../umlTool/editor/updateSource.ts';
import { useManualSource } from '../useManualSource.ts';

/** 判定「这是拖还是点」的位移阈值：手抖个一两像素不算拖，仍算点开改字 */
const TAP_SLOP = 4;

/** 两次落点的间隔上限：比这久的两下是两次单击，不该开输入框 */
const DOUBLE_MS = 400;

/** 就地输入框的高度：开在用例上方时靠它让出位置（与 .manual-edit 的行高加内边距对齐） */
const EDIT_BOX_H = 30;

/** @param d 用例/ER 模型 @returns 所有节点（含图名）的包围盒 */
function diagramBounds(d: ManualDiagram): ManualBounds {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const n of d.nodes) {
        const { hw, hh } = nodeExtent(n, d.bands);
        minX = Math.min(minX, n.x - hw); maxX = Math.max(maxX, n.x + hw);
        minY = Math.min(minY, n.y - hh); maxY = Math.max(maxY, n.y + hh);
    }
    return {
        minX: Number.isFinite(minX) ? minX : 0, minY: Number.isFinite(minY) ? minY : 0,
        maxX: Number.isFinite(maxX) ? maxX : 0, maxY: Number.isFinite(maxY) ? maxY : 0,
    };
}

/** 用例图能加的两个形状：参与者与用例 */
const USECASE_TOOLS: readonly ManualTool[] = [
    { key: 'add:actor', label: '加参与者', icon: <ManualGlyph><circle cx="10" cy="5.5" r="2.8" /><path d="M10 8.3 V13 M4.5 11.5 H15.5 M10 13 L6 18 M10 13 L14 18" /></ManualGlyph> },
    { key: 'add:usecase', label: '加用例', icon: <ManualGlyph><ellipse cx="10" cy="10" rx="8" ry="5" /></ManualGlyph> },
];

/** ER 图能加的两个形状：实体矩形与关系菱形 */
const ER_TOOLS: readonly ManualTool[] = [
    { key: 'add:entity', label: '加实体', icon: <ManualGlyph><rect x="2.5" y="5.5" width="15" height="9" rx="1" /></ManualGlyph> },
    { key: 'add:relation', label: '加关系', icon: <ManualGlyph><path d="M10 2.5 L17.5 10 L10 17.5 L2.5 10 Z" /></ManualGlyph> },
];

/** 用例图多出来的那档线：虚线加开口箭头，画完在线上选 «include» 还是 «extend» */
const DASHED_LINE_TOOL: ManualTool = {
    key: 'line:dashed',
    label: '«include»/«extend»：从一个用例里拖到另一个用例里',
    icon: <ManualGlyph><path d="M4 16 L12.5 7.5" strokeDasharray="2.5 2.5" /><path d="M11.5 4 H16 V8.5" /></ManualGlyph>,
};

/** 继承：实线，尖头是空心三角，从子元素拖到父元素 */
const GENERALIZE_LINE_TOOL: ManualTool = {
    key: 'line:generalize',
    label: '继承：从子元素拖到父元素',
    icon: <ManualGlyph><path d="M3.5 16.5 L12.6 7.4" /><path d="M16.5 3.5 L14.5 8.6 L11.4 5.5 Z" /></ManualGlyph>,
};

/**
 * @param key 右侧工具的状态 @returns 画线工具对应的线型；不是画线状态给 null
 */
function lineKindOf(key: string): ManualEdge['kind'] | null {
    if (key === 'line') return 'assoc';
    if (key === 'line:dashed') return 'dashed';
    return key === 'line:generalize' ? 'generalize' : null;
}

/** 单击选中的那一件：节点亮右上角删叉，连线亮浮层上的删除与标记 */
type ManualPick = { kind: 'node'; id: string } | { kind: 'edge'; index: number } | null;

/**
 * 手改用例图的工作区面板
 * @param manual 工作区状态（原卡 id + 模型 + 原图路径）
 * @returns 面板；SVG 解析不出模型时调用方根本不会打开它
 */
export function UsecasePanel({ manual }: { manual: ManualState & { kind: 'usecase' } }): React.JSX.Element {
    const [live, setLive] = useState<ManualDiagram>(manual.model);       // 拖动中的模型（跟着那一帧落 reducer）
    const isEr = manual.model.nodes.some(n => n.kind === 'entity' || n.kind === 'relation');
    const source = useManualSource(manual, isEr ? 'er' : 'usecase');
    const [pick, setPick] = useState<ManualPick>(null);                   // 单击选中的节点/连线（交互态，不进模型）
    const pickRef = useRef<ManualPick>(null);                             // 选中态的影子：重画要同步读
    const edgeTools = useRef<HTMLDivElement | null>(null);                 // 连线浮层：标记下拉与删除钮的定位锚
    /* 重画一律按这张图冻着的那套样式织（manual.style）：全局样式后来改过也不影响工作区；
       删叉与命中带只在画布上用，存盘那份不带 */
    const paint = (model: ManualDiagram, pickNow: ManualPick, view?: CanvasView): string =>
        applyStyle(composeDiagram(model, view, pickNow?.kind === 'node' ? pickNow.id : undefined), manual.styleKind, manual.style);
    /* 取景框：进工作区抄原图那份（首眼与预览同一副取景），之后钉死——拖动改字只动内容
       不动取景，画布尺寸与滚动纹丝不动；快到边了才整块外扩（模板的 growView） */
    const viewRef = useRef<CanvasView | null>(manual.origin ?? null);
    const [svg, setSvg] = useState(() => paint(manual.model, null, manual.origin)); // 当前展示的重画结果
    /* 正在就地改字的那个节点：at 是输入框在画布里的位置（屏幕坐标，不随缩放变） */
    const [editing, setEditing] = useState<{ node: ManualNode; at: { x: number; y: number } } | null>(null);
    const svgHost = useRef<HTMLDivElement | null>(null);
    const panel = useRef<HTMLElement | null>(null);                       // 面板本身：就地输入框的定位锚
    const pending = useRef<ManualDiagram>(manual.model);                  // 最近一次拖动结果
    const zoomRef = useRef(1);                                            // 当前倍数的影子：滚动补差按它折像素
    const scrollDebt = useRef<{ dx: number; dy: number } | null>(null);   // 外扩左/上侧欠的滚动位移，上屏那一帧补上
    const drag = useRef<{ id: string; dx: number; dy: number; from: { x: number; y: number }; moved: number; before: ManualDiagram } | null>(null);
    const tap = useRef<{ id: string; at: number } | null>(null);          // 上一次落点：够近够快就是双击
    const delAt = useRef<{ id: string; x: number; y: number } | null>(null); // 按下在删叉上：松手够近才真删
    const editor = useRef<ManualEditor<ManualDiagram> | null>(null);     // 模板给的工具：缩放与撤回栈
    /* 右侧那列工具的状态：select 拖动、line / line:dashed / line:generalize 画线、add:xxx 加某种元素 */
    const [mode, setMode] = useState('select');
    /* 画线预览：起点钉在按下那颗节点上，终点跟着指针走（面板像素，盖在画布上层画） */
    const [preview, setPreview] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
    const lineFrom = useRef<{ id: string } | null>(null);
    /* 这张图是用例还是 ER：决定右边摆哪两个元素、哪几档线、左栏跑哪一份校验（两份共用这个面板） */
    const tools = isEr ? ER_TOOLS : USECASE_TOOLS;
    const lines = isEr ? [LINE_TOOL] : [LINE_TOOL, DASHED_LINE_TOOL, GENERALIZE_LINE_TOOL];

    /** @param next 想选的那一件 @param model 当前模型 @returns 还在这份模型里就原样给回；删掉或下标越界了给 null */
    const normalizePick = (next: ManualPick, model: ManualDiagram): ManualPick => {
        if (next?.kind === 'node' && !model.nodes.some(n => n.id === next.id && n.kind !== 'title')) return null;
        return next?.kind === 'edge' && !model.edges[next.index] ? null : next;
    };

    /** @param next 新的选中态 @returns 无；模型不动，只换状态（随后的重画会把删叉带过去） */
    const markPick = (next: ManualPick): void => {
        const keep = normalizePick(next, pending.current);
        pickRef.current = keep;
        setPick(keep);
    };

    /** @param next 新的选中态 @returns 无；换选中态并重画一层（节点删叉画在 SVG 里，连线浮层是 HTML） */
    const selectPick = (next: ManualPick): void => {
        markPick(next);
        setSvg(paint(pending.current, pickRef.current, viewRef.current ?? undefined));
    };

    /* 模型落定：记进 pending、刷 live 与重画（带上选中态）。重画一律用钉死的取景框：
       内容在框里怎么动，窗口在画布上的位置、大小与滚动都不挪 */
    const applyModel = (model: ManualDiagram): void => {
        pending.current = model;
        source.keep(model);
        setLive(model);
        markPick(pickRef.current);   // 选中的那件被删掉/下标挪了：把悬空的选中态收掉
        const grow = viewRef.current ? growView(viewRef.current, diagramBounds(model), zoomRef.current) : null;
        if (grow) { viewRef.current = grow.view; scrollDebt.current = { dx: grow.scrollDx, dy: grow.scrollDy }; }
        setSvg(paint(model, pickRef.current, viewRef.current ?? undefined));
    };

    /** @param id 亮删叉的节点（标题是图名，传它也收掉）；null 收掉 @returns 无（模型不动，只重画一层） */
    const arm = (id: string | null): void => selectPick(id ? { kind: 'node', id } : null);

    /** @param d 收手的那次按下 @returns 真拖动了给 true：改动已在 pending 里，顺手记一笔撤回 */
    const settleDrag = (d: { moved: number; before: ManualDiagram }): boolean => {
        if (d.moved <= TAP_SLOP) return false;
        editor.current?.remember(d.before);
        source.keep(pending.current);
        editor.current?.settle(pending.current);
        return true;
    };

    /* 拖动落定：跟着屏幕刷新走，一帧只画一次（连线/标签/遮挡全套跟着新位置走） */
    const scheduleRedraw = useRafRedraw((): void => applyModel(pending.current));

    /* 外扩了左/上侧就把滚动补上同一笔，画上的东西一个像素不挪 */
    useLayoutEffect(() => {
        const el = svgHost.current;
        const debt = scrollDebt.current;
        if (!el || !debt) return;
        scrollDebt.current = null;
        el.scrollLeft += debt.dx;
        el.scrollTop += debt.dy;
    });

    /* 进工作区的头一件事（只跑一次）：首眼交给模板的 enterView——适配成预览区那副大小（等比、
       不放大），再把取景框对称撑到不小于可视框，图落正中；此后取景框钉死，居中靠首帧滚动而不是
       margin:auto（margin 会在内容比画布小的那一刻插进来挪内容，之后画布撑大又跳回去） */
    useLayoutEffect(() => {
        const vb = viewOfSvg(svg);
        if (!vb) return;
        const view = editor.current?.enterView(vb) ?? vb;
        viewRef.current = view;
        setSvg(paint(pending.current, null, view));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    /* 屏幕坐标 → 画布坐标（viewBox）：拖动的位移换算 */
    const toCanvas = (clientX: number, clientY: number): { x: number; y: number } => {
        const el = svgHost.current?.querySelector('svg');
        const ctm = el?.getScreenCTM();
        if (!ctm) return { x: clientX, y: clientY };
        const p = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse());
        return { x: p.x, y: p.y };
    };

    /** @param clientX 指针屏幕坐标 @param clientY 指针屏幕坐标 @returns 面板像素坐标（预览线按它画） */
    const toPanel = (clientX: number, clientY: number): { x: number; y: number } => {
        const box = panel.current?.getBoundingClientRect();
        return { x: clientX - (box?.left ?? 0) - (panel.current?.clientLeft ?? 0), y: clientY - (box?.top ?? 0) - (panel.current?.clientTop ?? 0) };
    };

    /** @param x 画布坐标 @param y 画布坐标 @returns 面板里的像素位置（浮层与预览线都按它摆） */
    const pointInPanel = (x: number, y: number): { x: number; y: number } => {
        const box = panel.current?.getBoundingClientRect();
        const ctm = svgHost.current?.querySelector('svg')?.getScreenCTM();
        if (!box || !ctm) return { x: 0, y: 0 };
        const p = new DOMPoint(x, y).matrixTransform(ctm);
        return { x: p.x - box.left - (panel.current?.clientLeft ?? 0), y: p.y - box.top - (panel.current?.clientTop ?? 0) };
    };

    /** @param node 一颗节点 @returns 它形心在面板里的像素位置 */
    const nodeInPanel = (node: ManualNode): { x: number; y: number } => pointInPanel(node.x, node.y);

    /** @param model 一份定下来的新模型 @param input 对应更新后的源 JSON @returns 无；记下改前那份再落定 */
    const commit = (model: ManualDiagram, input: unknown = source.get()): void => {
        editor.current?.remember(pending.current);
        source.commit(model, input);
        editor.current?.settle(model);
        applyModel(model);
    };

    /** @returns 选中那条线的中点在画布里的位置；没选中线给 null */
    const selectedEdgeMid = (): { x: number; y: number } | null => {
        const now = pickRef.current;
        const edge = now?.kind === 'edge' ? pending.current.edges[now.index] : undefined;
        const a = edge && pending.current.nodes.find(n => n.id === edge.a);
        const b = edge && pending.current.nodes.find(n => n.id === edge.b);
        return a && b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : null;
    };

    /* 浮层就位：节点那份贴在它右上角，连线那份坐在中点上方。每次上屏摆一回，
       画布滚动、改窗口也跟着走；线的抬升量跟着倍数走——线上的字会缩放，浮层不缩放 */
    const seatEdgeTools = (): void => {
        const el = edgeTools.current, now = pickRef.current;
        if (!el) return;
        if (now?.kind === 'node') {
            const node = pending.current.nodes.find(n => n.id === now.id);
            if (!node) return;
            const size = manualSize(node, pending.current.bands);
            const at = pointInPanel(node.x + size.hw + 10, node.y - size.hh);
            el.style.left = `${at.x}px`;
            el.style.top = `${at.y}px`;
            el.style.setProperty('--edge-lift', '0px');
            return;
        }
        const mid = selectedEdgeMid();
        if (!mid) return;
        const at = pointInPanel(mid.x, mid.y);
        el.style.left = `${at.x}px`;
        el.style.top = `${at.y}px`;
        el.style.setProperty('--edge-lift', `${Math.max(26, 30 * zoomRef.current)}px`);
    };
    useLayoutEffect(seatEdgeTools);
    useEffect(() => {
        const host = svgHost.current;
        const follow = (): void => seatEdgeTools();
        host?.addEventListener('scroll', follow, { passive: true });
        window.addEventListener('resize', follow);
        return () => { host?.removeEventListener('scroll', follow); window.removeEventListener('resize', follow); };
    }, []);

    /* 选中连线后，点浮层外面那一下就算落定（浮层里的下拉与删除钮不在此列）。
       只管连线：节点的删叉还是老规矩，点画布空白处收掉 */
    useEffect(() => {
        if (pick?.kind !== 'edge') return;
        const onOutside = (event: PointerEvent): void => {
            if (edgeTools.current?.contains(event.target as Node)) return;
            selectPick(null);
        };
        document.addEventListener('pointerdown', onOutside, true);
        return () => document.removeEventListener('pointerdown', onOutside, true);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [pick]);

    /** @param mark 选中的虚线标记 @returns 无；改线上的字，选完就收掉浮层 */
    const markEdge = (mark: 'include' | 'extend'): void => {
        const now = pickRef.current;
        if (now?.kind !== 'edge') return;
        const next = setEdgeMark(pending.current, now.index, mark);
        markPick(null);
        if (next !== pending.current) commit(next, useCaseUpdateEdgeLabel(source.get(), pending.current, next, now.index));
    };

    /** @returns 无；删掉选中的那条线 */
    const removeSelectedEdge = (): void => {
        const now = pickRef.current;
        if (now?.kind !== 'edge') return;
        markPick(null);
        const next = removeEdge(pending.current, now.index);
        commit(next, useCaseRemoveEdge(source.get(), pending.current, next, now.index));
    };

    /** @param key 右侧工具的状态 @returns 无；换状态时把改字框、选中态与画线的半截账一并收掉 */
    const chooseTool = (key: string): void => {
        setMode(key);
        setEditing(null);
        lineFrom.current = null;
        setPreview(null);
        if (pickRef.current) selectPick(null);   // 换画法就把连线浮层落定
    };

    /** @param at 画布坐标 @returns 无；照当前元素工具在这个位置加一颗，工具不退出，可以接着加 */
    const addAt = (at: { x: number; y: number }): void => {
        const kind = mode.slice('add:'.length) as ManualNodeKind;
        const next = addManualNode(pending.current, kind, at.x, at.y);
        const added = next.nodes[next.nodes.length - 1];
        if (added) commit(next, useCaseAddNode(source.get(), next, added));
    };

    const onPointerDown = (event: React.PointerEvent<Element>): void => {
        if (event.button !== 0) return;
        if (mode.startsWith('add:')) {
            addAt(toCanvas(event.clientX, event.clientY));
            return;
        }
        if (lineKindOf(mode)) {
            const id = (event.target as Element).closest('[data-node]')?.getAttribute('data-node');
            const node = pending.current.nodes.find(n => n.id === id);
            if (!node) return;
            lineFrom.current = { id: node.id };
            const start = nodeInPanel(node);
            setPreview({ x1: start.x, y1: start.y, x2: start.x, y2: start.y });
            (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
            return;
        }
        /* 删叉：先于节点与连线认领，按下记位置，松手没挪开才算点中 */
        delAt.current = null;
        const del = (event.target as Element).closest('[data-del]');
        if (del) {
            delAt.current = { id: del.getAttribute('data-del') ?? '', x: event.clientX, y: event.clientY };
            return;
        }
        const hit = (event.target as Element).closest('[data-node]');
        const id = hit?.getAttribute('data-node');
        if (!id) {
            /* 没压着节点：压着线就选中那条线（浮层亮删除钮，虚线再多一只标记下拉）；空白就都收掉 */
            const line = (event.target as Element).closest('[data-edge]');
            if (line) { selectPick({ kind: 'edge', index: Number(line.getAttribute('data-edge')) }); return; }
            selectPick(null);
            return;
        }
        if (pickRef.current?.kind === 'edge') markPick(null);               // 抓节点时线浮层先收掉
        if (editing?.node.id === id) return;
        const node = live.nodes.find(n => n.id === id);
        if (!node) return;
        const at = toCanvas(event.clientX, event.clientY);
        drag.current = { id, dx: node.x - at.x, dy: node.y - at.y, from: at, moved: 0, before: pending.current };
        (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    };
    const onPointerMove = (event: React.PointerEvent<Element>): void => {
        if (lineKindOf(mode) && lineFrom.current) {
            const to = toPanel(event.clientX, event.clientY);
            setPreview(prev => prev ? { ...prev, x2: to.x, y2: to.y } : prev);
            return;
        }
        const d = drag.current;
        if (!d) return;
        const at = toCanvas(event.clientX, event.clientY);
        d.moved = Math.max(d.moved, Math.hypot(at.x - d.from.x, at.y - d.from.y));
        pending.current = {
            ...pending.current,
            nodes: pending.current.nodes.map(n => n.id === d.id ? { ...n, x: at.x + d.dx, y: at.y + d.dy } : n),
        };
        scheduleRedraw();
    };
    /* 松手：拖过就是拖动，一动没动（TAP_SLOP 以内）才当双击。两次落点自己记——指针被画布
       捕获之后 up 的 target 已经是画布本身，认不出刚才是点在哪颗节点上 */
    const onPointerUp = (event: React.PointerEvent<Element>): void => {
        if (mode.startsWith('add:')) return;
        const kind = lineKindOf(mode);
        if (kind && lineFrom.current) {
            const from = lineFrom.current.id;
            lineFrom.current = null;
            setPreview(null);
            if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
            /* 指针被画布捕获着，event.target 不一定是松手处的元素：现问屏幕上那一点压着谁 */
            const under = document.elementFromPoint(event.clientX, event.clientY);
            const to = under?.closest('[data-node]')?.getAttribute('data-node') ?? null;
            if (!to || to === from) return;
            /* 新画的虚线先按 include 落纸，紧跟着把标记下拉开在它旁边（默认 include）；泛化线没有标记 */
            const next = addManualEdge(pending.current, from, to, kind, kind === 'dashed' ? '«include»' : '');
            if (next === pending.current) return;
            commit(next, useCaseAddEdge(source.get(), pending.current, next, next.edges.length - 1));
            selectPick({ kind: 'edge', index: next.edges.length - 1 });
            return;
        }
        /* 删叉：松手还在叉上才删（按下就删会让误触直接丢元素），连在它身上的线一起走 */
        const del = delAt.current;
        delAt.current = null;
        if (del) {
            if (Math.hypot(event.clientX - del.x, event.clientY - del.y) <= TAP_SLOP) {
                markPick(null);
                const next = removeNode(pending.current, del.id);
                commit(next, useCaseRemoveNode(source.get(), pending.current, next, del.id));
            }
            return;
        }
        const d = drag.current;
        drag.current = null;
        /* 真拖动了就到此为止（没动的那一下仍当单击，接着判双击） */
        if (!d || settleDrag(d)) return;
        /* 从 pending 里认：还没画上屏的那一帧里拖动过的位置也算数，节点早挪了 */
        const node = pending.current.nodes.find(n => n.id === d.id);
        if (!node) return;
        const now = Date.now();
        const twice = tap.current?.id === d.id && now - tap.current.at < DOUBLE_MS;
        tap.current = twice ? null : { id: d.id, at: now };
        /* 单击：亮出这颗的删叉；双击：收掉叉、开改字框 */
        arm(twice ? null : d.id);
        if (!twice) return;
        setEditing({ node, at: editAnchor(node, event.clientX, event.clientY) });
    };

    /* 输入框开在哪儿：参与者开在名字上方（脚下那颗字，正下方就是火柴人，压上去看不清），
       其余（椭圆/矩形/菱形/标题）开在形心；跟着原文字所在处走，缩放变过也对得上。
       算的是相对面板内边距的坐标——输入框是绝对定位在 .manual-panel 里的 */
    const editAnchor = (node: ManualNode, clientX: number, clientY: number): { x: number; y: number } => {
        const box = panel.current?.getBoundingClientRect();
        const ctm = svgHost.current?.querySelector('svg')?.getScreenCTM();
        if (!box || !ctm) return { x: clientX, y: clientY };
        const toPanel = (dx: number, dy: number): { x: number; y: number } => {
            const p = new DOMPoint(node.x + dx, node.y + dy).matrixTransform(ctm);
            return { x: p.x - box.left - (panel.current?.clientLeft ?? 0), y: p.y - box.top - (panel.current?.clientTop ?? 0) };
        };
        if (node.kind === 'title') return toPanel(0, -EDIT_BOX_H);   // 标题：框开在字上方
        if (node.kind === 'actor') return toPanel(0, LABEL_DROP - EDIT_BOX_H);
        return toPanel(0, manualSize(node, pending.current.bands).hh - EDIT_BOX_H);   // ER 的矩形/菱形与椭圆同一个口径
    };

    /* 改字落定：以 pending 为底（那是最新的一份），模型与展示一起更新，不必等那一帧 */
    const commitLabel = (text: string): void => {
        const opened = editing;
        setEditing(null);
        if (!opened) return;
        const before = pending.current;
        editor.current?.remember(before);
        const next = renameNode(before, opened.node.id, text);
        const label = next.nodes.find(n => n.id === opened.node.id)?.label ?? before.nodes.find(n => n.id === opened.node.id)?.label ?? '';
        const input = opened.node.kind === 'title'
            ? useCaseSetTitle(source.get(), label)
            : useCaseRenameNode(source.get(), before, opened.node.id, label);
        source.commit(next, input);
        editor.current?.settle(next);
        applyModel(next);
    };

    /** 存盘：svg 换新，模型一并递过去——字、元素、连线都写回源 JSON（不合规也照样回写）。
        @returns 存成了给 true；存成也不走，人留在工作区 */
    const save = async (): Promise<boolean> => {
        const model = pending.current;
        return saveManualDiagram({ svg: paint(model, null), model, ...source.snapshot() });
    };

    /* 浮层要显示的那一件：选中的线，且还在这份模型里 */
    const openEdge = pick?.kind === 'edge' ? pending.current.edges[pick.index] ?? null : null;

    /** @param label 线上的新字 @returns 无；ER 的两端基数走这一条 */
    const markEdgeLabel = (label: string): void => {
        if (pick?.kind !== 'edge') return;
        const next = setEdgeLabel(pending.current, pick.index, label);
        commit(next, useCaseUpdateEdgeLabel(source.get(), pending.current, next, pick.index));
    };

    /** @returns 无；起点终点掉个头，箭头与贴线文字跟着走 */
    const flipSelectedEdge = (): void => {
        if (pick?.kind !== 'edge') return;
        const next = reverseEdge(pending.current, pick.index);
        commit(next, useCaseReverseEdge(source.get(), pending.current, next, pick.index));
    };

    return (
        <ManualShell panelRef={panel} title={live.nodes.find(n => n.kind === 'title')?.label || '手改图'}
            issues={source.issues} initialModel={manual.model} save={save}
            shortcutsBlocked={editing !== null}
            onRestore={model => { setEditing(null); source.restore(model); markPick(null); applyModel(model); }}
            canvas={api => {
                editor.current = api;
                zoomRef.current = api.zoom;
                return <div className={`manual-canvas manual-canvas-pin${mode === 'select' ? '' : ' manual-canvas-draw'}`} ref={svgHost}
                    dangerouslySetInnerHTML={{ __html: svg }}
                    onPointerDown={onPointerDown}
                    onPointerMove={onPointerMove}
                    onPointerUp={onPointerUp}
                    /* 右键：从加元素/画线退回拖动状态 */
                    onContextMenu={event => { event.preventDefault(); chooseTool('select'); }}
                    /* 指针被系统抽走：改动已经落在 pending 里，照真拖动收尾 */
                    onPointerCancel={() => {
                        lineFrom.current = null;
                        setPreview(null);
                        delAt.current = null;
                        const d = drag.current;
                        drag.current = null;
                        if (d) settleDrag(d);
                    }}
                />;
            }}
            rail={<ManualToolbar tools={tools} active={mode} lines={lines} onSelect={chooseTool} />}
            overlays={<>
            {/* 连线浮层：线上标记、掉头、删除。用例的虚线多一只 «include»/«extend» 快捷下拉；
                ER 的两端基数就是线上的字（1/N/*），照样走文字框。
                位置由 seatEdgeTools 摆到线的中点上方 */}
            {openEdge && (
                <div className="manual-edge-tools manual-edge-form" ref={edgeTools} key={`edge:${pick?.kind === 'edge' ? pick.index : ''}:${openEdge.kind}:${openEdge.label}`}>
                    {!isEr && openEdge.kind === 'dashed' &&
                        <select className="manual-edge-mark" title="这条虚线标 «include» 还是 «extend»"
                            value={openEdge.label.includes('extend') ? 'extend' : 'include'}
                            onChange={event => markEdge(event.target.value as 'include' | 'extend')}>
                            <option value="include">«include»</option>
                            <option value="extend">«extend»</option>
                        </select>}
                    {isEr &&
                        <ManualField label="基数（1/N/*）" value={openEdge.label} onCommit={markEdgeLabel} />}
                    {/* 关联没有方向，不给掉头；虚线（include/extend）与泛化才要 */}
                    {openEdge.kind !== 'assoc' &&
                        <button type="button" className="manual-edge-btn" title="掉个头：起点终点互换"
                            onClick={flipSelectedEdge}>⇄</button>}
                    <button type="button" className="manual-edge-del" title="删掉这条线"
                        aria-label="删掉这条线" onClick={removeSelectedEdge}>×</button>
                </div>
            )}
            {/* 画线的预览：钉在面板上，不吃画布缩放与滚动（坐标已经换算成面板像素） */}
            {preview && (
                <svg className="manual-line-preview">
                    <line x1={preview.x1} y1={preview.y1} x2={preview.x2} y2={preview.y2}
                        stroke="#e9437d" strokeWidth="1.5" strokeDasharray="5 4" strokeLinecap="round" />
                </svg>
            )}
            {/* 改字的框盖在画布上层：不在画布里，就不吃画布那套缩放与拖动 */}
            {editing &&
                <EqEditor at={editing.at} initial={editing.node.label}
                    onCommit={commitLabel} onCancel={() => setEditing(null)} />}
            </>}
        />
    );
}
