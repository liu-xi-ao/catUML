/*
 * 手改类图的工作区（左侧栏）：拖类调位置、跟着屏幕刷新一帧一画、撤回一步、保存到原图、
 * Ctrl+滚轮缩放视图（只改画布上的显示比例，不碰落盘那张图的尺寸）。
 * 画布三规矩：进工作区首眼适配成预览区那副大小（等比、不放大）；取景框钉死原图那份——
 * 拖动/改字只动内容，画布尺寸与滚动纹丝不动；框快蹭到边了才整块外扩、滚动同帧补差，无感。
 *
 * 悬浮在类框、接口框或连线上提示「双击进入设置」。单击只亮删除钮：
 * 类/接口右上角一颗叉（连带清掉两端关系线），连线中点一颗叉。
 * 双击类/接口打开设置弹窗（名字、种类、成员），双击连线打开关系弹窗（种类、标注、
 * 两端重数、虚实、走法），点「确定」一起落到模型上、退出弹窗；取消/点遮罩/Esc 原样退出。
 * 标题是模型顶层字段，能拖、双击就地改字——它身上没有「成员」这一档。
 *
 * 纯逻辑在 classEditor.ts（模型抽取与重画）；本组件只管指针事件与接线。
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { addClass, addRelation, applyClassDraft, applyEdgeDraft, classBounds, composeClassDiagram, edgeAt, edgeDraftOf, edgeMid, moveClass, moveTitle, removeClass, removeEdge, renameTitle, setEditorText } from '../umlTool/editor/classEditor.ts';
import type { CanvasView, ClassDiagramModel, ClassDraft, EdgeDraft } from '../umlTool/editor/classEditor.ts';
import { classTextOf } from '../umlTool/diagramStyles/styleDefs.ts';
import type { ClassRelationKind } from '../umlTool/validation/classValidation.ts';
import { applyStyle } from '../umlTool/diagramStyles/styleApply.ts';
import type { ActPoint } from '../umlTool/diagramStyles/act.ts';
import { EqEditor } from './EqEditor.tsx';
import { ManualShell, growView, viewOfSvg } from './ManualShell.tsx';
import type { ManualEditor } from './ManualShell.tsx';
import { ClassSettingsDialog } from './ClassSettingsDialog.tsx';
import { EdgeSettingsDialog } from './EdgeSettingsDialog.tsx';
import { ManualGlyph, ManualToolbar } from './ManualToolbar.tsx';
import type { ManualTool } from './ManualToolbar.tsx';
import { useRafRedraw } from '../useRafRedraw.ts';
import { saveManualDiagram } from '../diagrams.ts';
import type { ManualState } from '../diagrams.ts';
import { classAdd, classAddRelation, classApplyDraft, classApplyEdgeDraft, classRemove, classRemoveRelation, classSetTitle } from '../umlTool/editor/updateSource.ts';
import { useManualSource } from '../useManualSource.ts';

/** 判定「这是拖还是点」的位移阈值：手抖个一两像素不算拖，仍算点开改字 */
const TAP_SLOP = 4;

/** 两次落点的间隔上限：比这久的两下是两次单击，不该开输入框 */
const DOUBLE_MS = 400;

/** 就地输入框的高度：开在成员行上方时靠它让出位置（与 .manual-edit 的行高加内边距对齐） */
const EDIT_BOX_H = 30;

/** 双击落在什么上：标题仍就地改字；类/接口进设置弹窗；关系线进关系弹窗 */
type TapTarget =
    | { kind: 'title' }
    | { kind: 'class'; id: string }
    | { kind: 'edge'; index: number };

/** 按下抓住的东西：标题或一颗类（拖动认的就是这两样） */
type DragTarget = { kind: 'title' } | { kind: 'class'; id: string };

/** 类与接口共用原来那颗「加类」按钮：先落一个类，双击进设置可以改成接口 */
const CLASS_TOOLS: readonly ManualTool[] = [
    { key: 'add:class', label: '加类/接口：先落一个类，双击进设置可改成接口',
        icon: <ManualGlyph><rect x="2.5" y="4" width="15" height="12" rx="1" /><path d="M2.5 8 H17.5" /></ManualGlyph> },
];

/** 六种关系的中文名 */
const RELATION_NAMES: Record<ClassRelationKind, string> = {
    assoc: '关联', generalize: '继承', implement: '实现', compose: '组合', aggregate: '聚合', depend: '依赖',
};

/** 右栏那六档线：图标画的就是画出来的样子（三角空心、菱形实心/空心、虚线） */
const CLASS_LINES: readonly ManualTool[] = [
    { key: 'line', label: '关联',
        icon: <ManualGlyph><path d="M3.5 16.5 L16.5 3.5" /></ManualGlyph> },
    { key: 'line:generalize', label: '继承',
        icon: <ManualGlyph><path d="M3.5 16.5 L12.6 7.4" /><path d="M16.5 3.5 L14.5 8.6 L11.4 5.5 Z" /></ManualGlyph> },
    { key: 'line:implement', label: '实现',
        icon: <ManualGlyph><path d="M3.5 16.5 L12.6 7.4" strokeDasharray="2.5 2.5" /><path d="M16.5 3.5 L14.5 8.6 L11.4 5.5 Z" /></ManualGlyph> },
    { key: 'line:compose', label: '组合',
        icon: <ManualGlyph><path d="M8.5 11.6 L13 7.1" /><path d="M3.5 16.5 L7.4 15.4 L8.5 11.6 L4.6 13.6 Z" fill="currentColor" /><path d="M12.5 3.5 H16.5 V7.5" /></ManualGlyph> },
    { key: 'line:aggregate', label: '聚合',
        icon: <ManualGlyph><path d="M8.5 11.6 L13 7.1" /><path d="M3.5 16.5 L7.4 15.4 L8.5 11.6 L4.6 13.6 Z" /><path d="M12.5 3.5 H16.5 V7.5" /></ManualGlyph> },
    { key: 'line:depend', label: '依赖',
        icon: <ManualGlyph><path d="M3.5 16.5 L12.5 7.5" strokeDasharray="2.5 2.5" /><path d="M11.5 4 H16 V8.5" /></ManualGlyph> },
];

/**
 * @param key 右侧工具的状态 @returns 画线工具对应的关系种类；不是画线状态给 null
 */
function lineKindOf(key: string): ClassRelationKind | null {
    if (key === 'line') return 'assoc';
    const kind = key.startsWith('line:') ? key.slice('line:'.length) as ClassRelationKind : null;
    return kind && kind in RELATION_NAMES ? kind : null;
}

/**
 * 手改类图的工作区面板。保存写在右上角、人留在工作区；
 * 「返回」时若有没保存的改动先问一句
 * @param manual 工作区状态（原卡 id + 模型 + 原图路径）
 * @returns 面板；SVG 解析不出模型时调用方根本不会打开它
 */
export function ClassPanel({ manual }: { manual: ManualState & { kind: 'class' } }): React.JSX.Element {
    /* 手改区的框宽按这张图冻着的那套类文字档量（与预览同一份）；进工作区先记下，再开始画 */
    setEditorText(classTextOf(manual.style));
    const [live, setLive] = useState<ClassDiagramModel>(manual.model);       // 拖动中的模型（跟着那一帧落 reducer）
    const source = useManualSource(manual);
    /* 取景框：进工作区抄原图那份（首眼与预览同一副取景），之后钉死——拖动改字只动内容
       不动取景，画布尺寸与滚动纹丝不动；快到边了才整块外扩（模板的 growView） */
    /* 重画一律按这张图冻着的那套样式织（manual.style）：全局样式后来改过也不影响工作区 */
    const paint = (model: ClassDiagramModel, armed?: string, view?: CanvasView, tips = true): string =>
        applyStyle(composeClassDiagram(model, armed, view, tips), manual.styleKind, manual.style);
    const [svg, setSvg] = useState(() => paint(manual.model, undefined, manual.origin)); // 当前展示的重画结果
    const [titleEdit, setTitleEdit] = useState<{ at: { x: number; y: number } } | null>(null); // 标题就地改字
    const [classEdit, setClassEdit] = useState<string | null>(null);       // 设置弹窗开着的是哪颗类
    const [edgeEdit, setEdgeEdit] = useState<number | null>(null);         // 设置弹窗开着的是哪条线
    const [tool, setTool] = useState<number | null>(null);                 // 选中的那条关系线（删除钮跟着它，位置现算）
    const svgHost = useRef<HTMLDivElement | null>(null);
    const panel = useRef<HTMLElement | null>(null);                        // 面板本身：就地输入框与浮钮的定位锚
    const edgeTools = useRef<HTMLDivElement | null>(null);
    const pending = useRef<ClassDiagramModel>(manual.model);               // 最近一次拖动结果
    const viewRef = useRef<CanvasView | null>(manual.origin ?? null);      // 取景框本体：事件里要同步读改，不走 state
    const zoomRef = useRef(1);                                             // 当前倍数的影子：滚动补差按它折像素
    const scrollDebt = useRef<{ dx: number; dy: number } | null>(null);   // 外扩左/上侧欠的滚动位移，上屏那一帧补上
    /* 拖动中：哪颗类、按下点与类心的偏差、按下的画布坐标（量位移）、拖了多远、
       抓的是标题还是类、按下前那一份模型（真拖动了才进撤回栈） */
    const drag = useRef<{
        id: string; dx: number; dy: number; from: { x: number; y: number }; moved: number; target: DragTarget;
        before: ClassDiagramModel;
    } | null>(null);
    const tap = useRef<{ target: TapTarget; at: number } | null>(null);    // 上一次落点：够近够快就是双击
    const armedRef = useRef<string | null>(null);                          // 叉亮在哪颗类上（画布交互态，只进重画参数）
    const act = useRef<{ kind: 'del'; id: string; x: number; y: number } | null>(null);
    const editor = useRef<ManualEditor<ClassDiagramModel> | null>(null);  // 模板给的工具：缩放与撤回栈
    /* 右侧那列工具的状态：select 拖动、line 画线、add:xxx 加某种元素 */
    const [mode, setMode] = useState('select');
    /* 画线预览：起点钉在按下那颗类上，终点跟着指针走（面板像素，盖在画布上层画） */
    const [preview, setPreview] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
    const lineFrom = useRef<{ id: string } | null>(null);

    /* 模型落定：记进 pending、刷 live 与重画（带上叉的亮法），改模型的各条收尾都走它。
       重画一律用钉死的取景框：内容在框里怎么动，画布尺寸与滚动都不挪。
       取景框只随**类框四至**外扩：改一条线的走法/线上的字不动类框，画布一个像素都不该动 */
    const boundsNow = useRef<{ minX: number; minY: number; maxX: number; maxY: number } | null>(null);
    const applyModel = (next: ClassDiagramModel): void => {
        const after = classBounds(next), before = boundsNow.current ?? after;
        boundsNow.current = after;
        pending.current = next;
        setLive(next);
        const moved = before.minX !== after.minX || before.minY !== after.minY
            || before.maxX !== after.maxX || before.maxY !== after.maxY;
        const grow = viewRef.current && moved ? growView(viewRef.current, after, zoomRef.current) : null;
        if (grow) { viewRef.current = grow.view; scrollDebt.current = { dx: grow.scrollDx, dy: grow.scrollDy }; }
        source.keep(next);
        setSvg(paint(next, armedRef.current ?? undefined, viewRef.current ?? undefined));
    };

    /** @param next 一份改好的新模型 @param input 对应更新后的源 JSON @returns 无；先记下改前那份，再落定（删除、加行、改字、换线型都走它） */
    const commitModel = (next: ClassDiagramModel, input: unknown = source.get()): void => {
        editor.current?.remember(pending.current);
        source.commit(next, input);
        applyModel(next);
        editor.current?.settle(next);
    };

    /** @param d 收手的那次按下 @returns 真拖动了给 true：改动已在 pending 里，顺手记一笔撤回 */
    const settleDrag = (d: { moved: number; before: ClassDiagramModel }): boolean => {
        if (d.moved <= TAP_SLOP) return false;
        editor.current?.remember(d.before);
        editor.current?.settle(pending.current);
        return true;
    };

    /** @param id 亮叉的类；null 收掉所有叉 @returns 无（模型不动，只重画一层） */
    const arm = (id: string | null): void => {
        armedRef.current = id;
        setSvg(paint(pending.current, id ?? undefined, viewRef.current ?? undefined));
    };

    /* 拖动落定：跟着屏幕刷新走，一帧只画一次（关系线按新位置重新求交、端头与标题全套跟上） */
    const scheduleRedraw = useRafRedraw((): void => applyModel(pending.current));

    /* 屏幕坐标 → 画布坐标（viewBox）：拖动的位移换算 */
    const toCanvas = (clientX: number, clientY: number): { x: number; y: number } => {
        const el = svgHost.current?.querySelector('svg');
        const ctm = el?.getScreenCTM();
        if (!ctm) return { x: clientX, y: clientY };
        const p = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse());
        return { x: p.x, y: p.y };
    };

    /* 画布坐标 → 面板像素：就地输入框与浮钮都按面板像素摆（它们不在画布里，就不吃画布那套缩放与滚动） */
    const toPanel = (at: ActPoint): { x: number; y: number } => {
        const box = panel.current?.getBoundingClientRect();
        const ctm = svgHost.current?.querySelector('svg')?.getScreenCTM();
        if (!box || !ctm) return { x: 0, y: 0 };
        const p = new DOMPoint(at.x, at.y).matrixTransform(ctm);
        return { x: p.x - box.left - (panel.current?.clientLeft ?? 0), y: p.y - box.top - (panel.current?.clientTop ?? 0) };
    };

    /** @param clientX 指针屏幕坐标 @param clientY 指针屏幕坐标 @returns 面板像素坐标（预览线的终点） */
    const toPanelAt = (clientX: number, clientY: number): { x: number; y: number } => {
        const box = panel.current?.getBoundingClientRect();
        return { x: clientX - (box?.left ?? 0) - (panel.current?.clientLeft ?? 0), y: clientY - (box?.top ?? 0) - (panel.current?.clientTop ?? 0) };
    };

    /** @param key 右侧工具的状态 @returns 无；换状态时把改字框、选中态与画线的半截账一并收掉 */
    const chooseTool = (key: string): void => {
        setMode(key);
        setTitleEdit(null);
        setClassEdit(null);
        setEdgeEdit(null);
        setTool(null);
        arm(null);
        lineFrom.current = null;
        setPreview(null);
    };

    /** @param at 画布坐标 @returns 无；在这个位置加一个类（接口靠双击进设置改），工具不退出，可以接着加 */
    const addAt = (at: ActPoint): void => {
        const next = addClass(pending.current, at.x, at.y, 'class');
        const added = next.classes[next.classes.length - 1];
        if (added) commitModel(next, classAdd(source.get(), added));
    };

    /* 选中那条关系线的浮层：摆到它的弧长中点上——线重画完自己就滑到新中点上去。
       useLayoutEffect 排在上屏之前，所以看不见跳动 */
    const seatEdgeTools = (): void => {
        const el = edgeTools.current;
        if (!el || tool === null) return;
        const mid = edgeMid(pending.current, tool);
        if (!mid) return;
        const at = toPanel(mid);
        el.style.left = `${at.x}px`;
        el.style.top = `${at.y}px`;
        el.style.setProperty('--edge-lift', `${Math.max(26, 30 * zoomRef.current)}px`);
    };
    useLayoutEffect(seatEdgeTools);

    /* 外扩了左/上侧就把滚动补上同一笔，画上的东西一个像素不挪——「默默放大画布」的秘密就在这一帧里 */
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
        boundsNow.current = classBounds(pending.current);   // 首眼这个取景框对应的内容四至
        setSvg(paint(pending.current, undefined, view));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    /* 滚动与改窗口大小都不重渲染（滚动是画布自己的事），浮钮得手动跟着走 */
    useEffect(() => {
        const el = svgHost.current;
        const follow = (): void => seatEdgeTools();
        el?.addEventListener('scroll', follow, { passive: true });
        window.addEventListener('resize', follow);
        return () => {
            el?.removeEventListener('scroll', follow);
            window.removeEventListener('resize', follow);
        };
    });

    const onPointerDown = (event: React.PointerEvent<Element>): void => {
        if (event.button !== 0) return;
        act.current = null;   // 上一次没抬完的点击作废：别让陈旧的删除动作串到这次手势上
        const target = event.target as Element;
        const at = { x: event.clientX, y: event.clientY };
        if (mode.startsWith('add:')) {
            addAt(toCanvas(at.x, at.y));
            return;
        }
        const lineKind = lineKindOf(mode);
        if (lineKind) {
            const id = target.closest('[data-class]')?.getAttribute('data-class');
            const node = pending.current.classes.find(c => c.id === id);
            if (!node) return;
            lineFrom.current = { id: node.id };
            const start = toPanel({ x: node.x, y: node.y });
            setPreview({ x1: start.x, y1: start.y, x2: start.x, y2: start.y });
            (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
            return;
        }
        /* 删除叉是画布里的图形按钮：按下只记要干什么，抬手没划走才算点——误划成拖不许误删类 */
        const btn = target.closest('[data-del]');
        if (btn) {
            act.current = { kind: 'del', id: btn.closest('[data-class]')?.getAttribute('data-class') ?? '', x: at.x, y: at.y };
            return;
        }
        const canvas = toCanvas(at.x, at.y);
        const hit = onItemDown(target, canvas);
        if (hit) {
            setTool(null);   // 抓着一颗类：两处选择互斥，把线那颗钮收掉
            drag.current = { ...hit, from: canvas, moved: 0, before: pending.current };
            (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
            return;
        }
        /* 都没抓着：够得着哪条关系线就选中它（只亮删除钮），点空白两处一起收。
           双击开设置由 onPointerUp 按落点认，这里不记账 */
        setTool(edgeAt(pending.current, canvas));
        arm(null);
    };
    const onPointerMove = (event: React.PointerEvent<Element>): void => {
        if (lineKindOf(mode) && lineFrom.current) {
            const to = toPanelAt(event.clientX, event.clientY);
            setPreview(prev => prev ? { ...prev, x2: to.x, y2: to.y } : prev);
            return;
        }
        const d = drag.current;
        if (!d) return;
        const at = toCanvas(event.clientX, event.clientY);
        d.moved = Math.max(d.moved, Math.hypot(at.x - d.from.x, at.y - d.from.y));
        pending.current = d.target.kind === 'title'
            ? moveTitle(pending.current, at.x + d.dx, at.y + d.dy)
            : moveClass(pending.current, d.id, at.x + d.dx, at.y + d.dy);
        scheduleRedraw();
    };
    const onPointerUp = (event: React.PointerEvent<Element>): void => {
        if (mode.startsWith('add:')) return;
        const lineKind = lineKindOf(mode);
        if (lineKind && lineFrom.current) {
            const from = lineFrom.current.id;
            lineFrom.current = null;
            setPreview(null);
            if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
            /* 指针被画布捕获着，event.target 不一定是松手处的元素：现问屏幕上那一点压着谁 */
            const under = document.elementFromPoint(event.clientX, event.clientY);
            const to = under?.closest('[data-class]')?.getAttribute('data-class') ?? null;
            if (to && to !== from) {
                const next = addRelation(pending.current, from, to, lineKind);
                const added = next.edges[next.edges.length - 1];
                if (next !== pending.current && added) commitModel(next, classAddRelation(source.get(), added));
            }
            return;
        }
        const a = act.current;
        if (a) {
            act.current = null;
            if (Math.hypot(event.clientX - a.x, event.clientY - a.y) > TAP_SLOP) return;
            /* 删类会动边表，线号跟着错位——选中那条一并收掉 */
            if (a.id) {
                arm(null); setTool(null);
                const oldName = pending.current.classes.find(one => one.id === a.id)?.name ?? '';
                commitModel(removeClass(pending.current, a.id), classRemove(source.get(), a.id, oldName));
            }
            return;
        }
        const d = drag.current;
        drag.current = null;
        if (d) {
            /* 真拖动了就到此为止，这一下不再当点；上一次的落点也作废 */
            if (settleDrag(d)) { tap.current = null; return; }
            /* 单击类亮删除叉；双击同一颗类进设置弹窗。标题仍就地改字 */
            if (d.target.kind === 'title') {
                arm(null);
                openTap({ kind: 'title' }, () => {
                                setTitleEdit({ at: toPanel({ x: live.titleX, y: live.titleY - EDIT_BOX_H }) });
                });
            } else {
                arm(d.id);
                openTap({ kind: 'class', id: d.id }, () => {
                    tap.current = null;
                    arm(null);
                                setTitleEdit(null);
                    setTool(null);
                    setClassEdit(d.id);
                });
            }
            return;
        }
        /* 落在线或空白上：线亮删除钮，双击同一条线进关系弹窗 */
        const index = edgeAt(pending.current, toCanvas(event.clientX, event.clientY));
        setTool(index);
        arm(null);
        if (index === null) { tap.current = null; return; }
        openTap({ kind: 'edge', index }, () => {
            tap.current = null;
            setTool(null);
            arm(null);
                setEdgeEdit(index);
        });
    };

    /**
     * 双击认账：上次落点跟这次是同一个东西、间隔又够短，就把那一笔交出去
     * @param target 这次落在谁身上 @param twice 两次成对时开什么
     * @returns 无
     */
    const openTap = (target: TapTarget, twice: () => void): void => {
        const now = Date.now();
        const last = tap.current;
        const same = last !== null && now - last.at < DOUBLE_MS && sameTap(last.target, target);
        tap.current = same ? null : { target, at: now };
        if (same) twice();
    };

    /** @param a 上一笔落点 @param b 这一笔落点 @returns 是不是同一个东西（标题/同一颗类/同一条线） */
    function sameTap(a: TapTarget, b: TapTarget): boolean {
        if (a.kind !== b.kind) return false;
        if (a.kind === 'class' && b.kind === 'class') return a.id === b.id;
        if (a.kind === 'edge' && b.kind === 'edge') return a.index === b.index;
        return a.kind === 'title';
    }

    /* 按下落在哪儿：标题与类都收下抓取偏差（标题的锚点是行心与基线），拖的时候手抓的那一点不跑——
       两次双击之间夹着一个 down，两条路得走同一套认法，不然抬手时那两个靶子对不上，双击永远不成对 */
    const onItemDown = (root: Element, canvas: { x: number; y: number }): {
        id: string; dx: number; dy: number; target: DragTarget;
    } | null => {
        if (root.closest('[data-title]'))
            return { id: '', dx: pending.current.titleX - canvas.x, dy: pending.current.titleY - canvas.y, target: { kind: 'title' } };
        const group = root.closest('[data-class]');
        const id = group?.getAttribute('data-class');
        if (!group || !id) return null;
        const node = live.classes.find(c => c.id === id);
        /* 抓取偏差得按画布坐标算：拿屏幕坐标去减，面板偏移/滚动/缩放一掺和就成常数大错 */
        return node ? { id, dx: node.x - canvas.x, dy: node.y - canvas.y, target: { kind: 'class', id } } : null;
    };

    /** @param text 标题改完的字 @returns 无；空串当没改 */
    const commitTitle = (text: string): void => {
        setTitleEdit(null);
        const next = renameTitle(pending.current, text.trim());
        if (next !== pending.current) commitModel(next, classSetTitle(source.get(), next.title));
    };

    /* 存盘：svg 与模型一起交上去，源 JSON 跟着模型改（不合规也照样回写）；
       PNG 不在存盘时生成，用户要图走查看器的「导出」。存成也不走，人留在工作区 */
    const save = async (): Promise<boolean> => {
        const model = pending.current;
        return saveManualDiagram({ svg: paint(model, undefined, undefined, false), model, ...source.snapshot() });
    };

    /** @param draft 类设置弹窗的草稿 @returns 问题；null 表示已落定并关窗 */
    const applyClassEdit = (draft: ClassDraft): string | null => {
        if (classEdit === null) return null;
        const result = applyClassDraft(pending.current, classEdit, draft);
        if ('problem' in result) return result.problem;
        const oldName = pending.current.classes.find(one => one.id === classEdit)?.name ?? '';
        if (result.model !== pending.current) commitModel(result.model, classApplyDraft(source.get(), classEdit, oldName, draft));
        setClassEdit(null);
        return null;
    };

    /** @param draft 关系设置弹窗的草稿 @returns 问题；null 表示已落定并关窗 */
    const applyEdgeEdit = (draft: EdgeDraft): string | null => {
        if (edgeEdit === null) return null;
        const result = applyEdgeDraft(pending.current, edgeEdit, draft);
        if ('problem' in result) return result.problem;
        if (result.model !== pending.current) commitModel(result.model, classApplyEdgeDraft(source.get(), pending.current, edgeEdit, draft));
        setEdgeEdit(null);
        return null;
    };

    /* 选中那条关系线的现状：浮层里只剩删除钮，其余设置都在双击打开的弹窗里 */
    const openEdge = tool === null ? null : pending.current.edges[tool] ?? null;

    /** @returns 无；删掉选中的那条关系，浮层一并收起 */
    const removeSelectedEdge = (): void => {
        if (tool === null) return;
        const index = tool;
        setTool(null);
        commitModel(removeEdge(pending.current, index), classRemoveRelation(source.get(), pending.current, index));
    };

    /* 改字的框盖在画布上层：不在画布里，就不吃画布那套缩放与拖动。
       **画布在框盖着的时候必须让开指针**——指针事件比 React 那套合成事件先到，
       框上的事件拦得住合成那条路（stopPropagation），拦不住先落下来的这条：
       不关的话，在框里按下（换句话说：双击成对的那第二下落在框上）就落到画布上，
       成了「再点了同一行两下」，框被当场收起。改完字点别处收尾走 onBlur 那条，
       不依赖画布这一层的指针 */
    return (
        <ManualShell panelRef={panel} title={live.title || '手改类图'} issues={source.issues}
            initialModel={manual.model} save={save}
            shortcutsBlocked={classEdit !== null || edgeEdit !== null || titleEdit !== null}
            onRestore={model => {
                setTitleEdit(null);
                setClassEdit(null);
                setEdgeEdit(null);
                setTool(null);
                arm(null);
                source.restore(model);
                applyModel(model);
            }}
            canvas={api => {
                editor.current = api;
                zoomRef.current = api.zoom;
                return <div className={`manual-canvas manual-canvas-pin${mode === 'select' ? '' : ' manual-canvas-draw'}`} ref={svgHost}
                    style={titleEdit ? { pointerEvents: 'none' } : undefined}
                    dangerouslySetInnerHTML={{ __html: svg }}
                    onPointerDown={onPointerDown}
                    onPointerMove={onPointerMove}
                    onPointerUp={onPointerUp}
                    /* 右键：从加元素/画线退回拖动状态 */
                    onContextMenu={event => { event.preventDefault(); chooseTool('select'); }}
                    /* 指针被系统抽走：拖动与点按的账都撒手；真拖动了照拖动收尾（改动已在 pending 里） */
                    onPointerCancel={() => {
                        act.current = null;
                        lineFrom.current = null;
                        setPreview(null);
                        const d = drag.current;
                        drag.current = null;
                        if (d) settleDrag(d);
                    }}
                />;
            }}
            rail={<ManualToolbar tools={CLASS_TOOLS} active={mode} lines={CLASS_LINES} onSelect={chooseTool} />}
            overlays={<>
            {/* 画线的预览：钉在面板上，不吃画布缩放与滚动（坐标已经换算成面板像素） */}
            {preview && (
                <svg className="manual-line-preview">
                    <line x1={preview.x1} y1={preview.y1} x2={preview.x2} y2={preview.y2}
                        stroke="#e9437d" strokeWidth="1.5" strokeDasharray="5 4" strokeLinecap="round" />
                </svg>
            )}
            {/* 选中那条关系线时只冒一颗删除钮——其余设置双击进弹窗。
                盖在画布上层（不在画布里，就不吃画布那套缩放与拖动），位置由 seatEdgeTools 摆（弧长中点） */}
            {tool !== null && openEdge && (
                <div className="manual-edge-tools" ref={edgeTools} key={`edge:${tool}`}>
                    <button type="button" className="manual-edge-del" title="删掉这条关系"
                        aria-label="删掉这条关系" onClick={removeSelectedEdge}>×</button>
                </div>
            )}
            {/* 标题仍就地改字；类/接口的设置都在双击打开的弹窗里 */}
            {titleEdit &&
                <EqEditor at={titleEdit.at} initial={live.title} align="center"
                    onCommit={commitTitle} onCancel={() => setTitleEdit(null)} />}
            {classEdit !== null && (() => {
                const node = pending.current.classes.find(c => c.id === classEdit);
                return node
                    ? <ClassSettingsDialog node={node} classes={pending.current.classes}
                        onCancel={() => setClassEdit(null)} onApply={applyClassEdit} />
                    : null;
            })()}
            {edgeEdit !== null && pending.current.edges[edgeEdit] &&
                <EdgeSettingsDialog draft={edgeDraftOf(pending.current, pending.current.edges[edgeEdit]!)}
                    onCancel={() => setEdgeEdit(null)} onApply={applyEdgeEdit} />}
            </>}
        />
    );
}
