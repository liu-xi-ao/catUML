/*
 * 手改区统一模板：所有图种共用一个壳——
 *   · 顶上：返回按钮 + UML 图名；右侧是模板统一的缩放读数、撤回/保存，外加各图种自己的小按钮；
 *   · 中间：画布 + 右栏；右栏的按钮各图种单独设计；
 *   · 左栏：由 manualIssues 驱动，进区换成错误与警告表，离开退回图库。
 * 画布视图的 Ctrl+滚轮缩放也在这里：中心钉在光标底下，普通滚轮仍留给画布自己滚；
 * 倍数只落到画布上那张 svg 的宽高，不重织内容——滚轮每来一下都重排一遍整张 DOM 太费。
 * 进区首眼也由这里统一管：enterView 撑满取景框、居中那一下收尾——各图种不用再各算一遍。
 * 各面板只管算好自己的问题表、画布与右栏内容，别再各拼一套头与栏。
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';
import { backFromManual } from '../diagrams.ts';
import { manualIssues } from '../manualIssues.ts';
import type { ManualIssue } from '../umlTool/editor/manualCheck.ts';
import { LeftRailToggle } from './LeftRailToggle.tsx';
import { ManualLeaveDialog } from './ManualLeaveDialog.tsx';
import { ManualZoomButton } from './ManualZoomButton.tsx';

/** 视图缩放的上下限：再小看不清节点，再大连线都散了 */
const ZOOM_RANGE = { min: 0.3, max: 5 };

/** 滚轮每一像素的缩放强度：对 deltaY 取指数，滚得慢就缩放得细 */
const ZOOM_PER_PIXEL = 0.0015;

/** 缩放中心那一手要等新尺寸落上屏：记下锚点，等倍数落地的那一帧再补滚动 */
type ZoomAnchor = { zoom: number; prev: number; at: { x: number; y: number }; cursor: { x: number; y: number } };

/** 手改画布的取景框（viewBox）：统一模板里各图种共用这一副形状 */
export type ManualView = { minX: number; minY: number; w: number; h: number };

/** 内容包围盒：往里长取景框时按它判哪一侧快蹭到边 */
export type ManualBounds = { minX: number; minY: number; maxX: number; maxY: number };

/** 内容离取景框边还剩这么近就整块外扩、一次扩这么多（与类图/用例图工作区同一把手感） */
export const VIEW_GROW_AT = 40, VIEW_GROW_BY = 160;

/** @param svg 整张 SVG @returns 根上的取景框；没有 viewBox 给 null */
export function viewOfSvg(svg: string): ManualView | null {
    const found = /viewBox="([-\d.]+) ([-\d.]+) ([\d.]+) ([\d.]+)"/.exec(svg);
    return found ? { minX: Number(found[1]), minY: Number(found[2]), w: Number(found[3]), h: Number(found[4]) } : null;
}

/** @param first 取景框 @param second 取景框 @returns 把两张都装进去的取景框（只长不缩） */
export function unionView(first: ManualView, second: ManualView): ManualView {
    const minX = Math.min(first.minX, second.minX), minY = Math.min(first.minY, second.minY);
    const maxX = Math.max(first.minX + first.w, second.minX + second.w);
    const maxY = Math.max(first.minY + first.h, second.minY + second.h);
    return { minX, minY, w: maxX - minX, h: maxY - minY };
}

/**
 * 内容快蹭到取景框边了吗：哪一侧余量小于 VIEW_GROW_AT 就往那侧整块外扩。
 * 内容已经甩出去更远（拖得快）就照差多少长多少，避免追不上；左/上外扩会把内容原点平移，
 * 滚动得补上同一笔（按当前倍数折像素，上屏那一帧落账）
 * @param view 现在的取景框 @param bounds 内容包围盒 @param zoom 当前显示倍数
 * @returns 没蹭到 null；蹭到了给新取景框与滚动补差
 */
export function growView(view: ManualView, bounds: ManualBounds, zoom: number):
    { view: ManualView; scrollDx: number; scrollDy: number } | null {
    let { minX, minY, w, h } = view, scrollDx = 0, scrollDy = 0;
    if (bounds.minX - minX < VIEW_GROW_AT) {
        const by = Math.max(VIEW_GROW_BY, minX - bounds.minX + VIEW_GROW_AT);
        minX -= by; w += by; scrollDx += by * zoom;
    }
    if (minX + w - bounds.maxX < VIEW_GROW_AT) w += Math.max(VIEW_GROW_BY, bounds.maxX - (minX + w) + VIEW_GROW_AT);
    if (bounds.minY - minY < VIEW_GROW_AT) {
        const by = Math.max(VIEW_GROW_BY, minY - bounds.minY + VIEW_GROW_AT);
        minY -= by; h += by; scrollDy += by * zoom;
    }
    if (minY + h - bounds.maxY < VIEW_GROW_AT) h += Math.max(VIEW_GROW_BY, bounds.maxY - (minY + h) + VIEW_GROW_AT);
    return minX !== view.minX || minY !== view.minY || w !== view.w || h !== view.h
        ? { view: { minX, minY, w, h }, scrollDx, scrollDy } : null;
}

/**
 * 把一张 SVG 的取景框换成给定的一副：根上的 viewBox 与铺底那块底色一起换，
 * 画布长大了底色也跟着铺满，内容不会落在白页外被当成「遮挡」
 * @param svg 整张 SVG @param view 新取景框
 * @returns 换好取景框的 SVG
 */
export function withViewBox(svg: string, view: ManualView): string {
    const moved = svg.replace(/viewBox="[^"]*"/,
        `viewBox="${view.minX} ${view.minY} ${view.w} ${view.h}"`);
    return moved.replace(/<rect\b[^>]*\bclass="xiao-st-bg"[^>]*>/g, tag => tag
        .replace(/\bx="[^"]*"/, `x="${view.minX}"`)
        .replace(/\by="[^"]*"/, `y="${view.minY}"`)
        .replace(/\bwidth="[^"]*"/, `width="${view.w}"`)
        .replace(/\bheight="[^"]*"/, `height="${view.h}"`));
}

/** 模板交给面板的画布工具：缩放读数、进区首眼，以及撤回栈要记的两笔 */
export type ManualEditor<M> = {
    zoom: number;
    /** 进区首眼：按画布大小适配一档倍数，再把取景框对称撑满，返回入场要用的那副框 */
    enterView: (view: ManualView) => ManualView;
    remember: (before: M) => void;
    settle: (model: M) => void;
};

/**
 * 手改区的统一外壳：缩放、撤回、保存、返回守卫都在这里，面板只给模型与存盘动作
 * @param title 图名（顶栏那行字）
 * @param initialModel 进区时盘上那一份（撤回栈与「有没有没保存的改动」都从它起算）
 * @param onRestore 点了撤回、拿到上一份模型时怎么办（面板自己落回模型并重画）
 * @param save 存盘动作：写盘成功给 true（模板据此清掉未保存标记）
 * @param shortcutsBlocked 弹窗/就地输入框开着时不抢 Ctrl+Z / Ctrl+S
 * @param actions 顶栏右侧额外的按钮 @param issues 左栏这一版要列的错误与警告
 * @param canvas 画布：按模板给的倍数现画 @param rail 右栏（各图种的工具） @param overlays 绝对定位的浮层、改字框等
 * @param panelRef 面板自身的 ref（浮层与输入框按它定位）
 * @returns 手改区外壳
 */
export function ManualShell<M>({ title, initialModel, onRestore, save,
    shortcutsBlocked = false, actions, issues, canvas, rail, overlays, panelRef }: {
    title: string;
    initialModel: M;
    onRestore: (model: M) => void;
    save: () => Promise<boolean>;
    shortcutsBlocked?: boolean;
    actions?: ReactNode;
    issues: ManualIssue[];
    canvas: (editor: ManualEditor<M>) => ReactNode;
    rail: ReactNode;
    overlays?: ReactNode;
    panelRef?: RefObject<HTMLElement | null>;
}): React.JSX.Element {
    const [zoom, setZoom] = useState(1);
    const [leaving, setLeaving] = useState(false);
    const session = useManualSession(initialModel);
    const shell = useRef<HTMLElement | null>(null);          // 外壳本身：从它里面找画布挂滚轮
    const wheelTarget = useRef<HTMLDivElement | null>(null); // 当前那颗画布（换过 DOM 就重挂）
    const zoomLive = useRef(zoom);                           // 滚轮事件里读最新倍数，不等 React
    const anchor = useRef<ZoomAnchor | null>(null);          // 缩放中心：落完新尺寸再补滚动
    const centered = useRef(false);                          // 进区首眼还没居中；enterView 每回撑完框也置回 false
    zoomLive.current = zoom;

    /** @returns 手改画布那颗滚动框；还没挂上时 null */
    const canvasEl = (): HTMLDivElement | null =>
        shell.current?.querySelector<HTMLDivElement>('.manual-canvas') ?? null;

    /** @param w 图宽 @param h 图高 @returns 适配进可视框的倍数（等比、不放大） */
    const fit = (w: number, h: number): number => {
        const el = canvasEl();
        const fitted = el && el.clientWidth > 0 && el.clientHeight > 0
            ? Math.min(el.clientWidth / w, el.clientHeight / h, 1) : 1;
        setZoom(fitted);
        return fitted;
    };

    /**
     * 进区首眼：按画布大小适配一档倍数，再把取景框对称撑到不小于可视框——
     * 图完整露出来、落在正中间；面板把这副框存成自己的取景框，之后重画都照它
     * @param view 图自然的取景框
     * @returns 撑到填满画布的取景框（量不到画布就原样退回）
     */
    const enterView = (view: ManualView): ManualView => {
        const el = canvasEl();
        if (!el || el.clientWidth === 0 || el.clientHeight === 0) return view;

        const fitted = fit(view.w, view.h);
        const extraW = el.clientWidth - view.w * fitted, extraH = el.clientHeight - view.h * fitted;
        /* 只有框真长大了才重排一次：没长就还是原来那一张，别凭空翻出一次居中 */
        if (extraW > 1 || extraH > 1) centered.current = false;
        return {
            minX: view.minX - (extraW > 1 ? extraW / (2 * fitted) : 0),
            minY: view.minY - (extraH > 1 ? extraH / (2 * fitted) : 0),
            w: view.w + (extraW > 1 ? extraW / fitted : 0),
            h: view.h + (extraH > 1 ? extraH / fitted : 0),
        };
    };

    /** @returns 无；存盘成功就从这一份重新起算未保存标记，撤回栈留着，没退出手改区仍可撤回 */
    const saveNow = async (): Promise<boolean> => {
        const done = await save();
        if (done) session.saved();
        return done;
    };

    /** @returns 无；退回上一份模型（由面板落回并重画） */
    const undo = (): void => {
        const model = session.undo();
        if (model !== null) onRestore(model);
    };

    /** @param event 原生滚轮 @returns 无；按住 Ctrl 才缩放，普通滚轮留给画布自己滚 */
    const onWheel = (event: WheelEvent): void => {
        const el = wheelTarget.current;
        if (!event.ctrlKey || !el) return;
        event.preventDefault();
        const rect = el.getBoundingClientRect();
        const cursor = { x: event.clientX - rect.left - el.clientLeft, y: event.clientY - rect.top - el.clientTop };
        const prev = zoomLive.current;
        const next = Math.min(ZOOM_RANGE.max, Math.max(ZOOM_RANGE.min, prev * Math.exp(-event.deltaY * ZOOM_PER_PIXEL)));
        if (next === prev) return;
        anchor.current = {
            zoom: next, prev,
            at: { x: (cursor.x + el.scrollLeft) / el.clientWidth, y: (cursor.y + el.scrollTop) / el.clientHeight },
            cursor,
        };
        setZoom(next);
    };

    /** @returns 无；有没保存的改动先问一句 */
    const onBack = (): void => {
        if (session.hasChanges()) { setLeaving(true); return; }
        backFromManual();
    };

    /** @returns 无；先存再走，存不成（浮话已说）就留在工作区 */
    const saveAndLeave = async (): Promise<void> => {
        if (!await saveNow()) return;
        setLeaving(false);
        backFromManual();
    };

    /* 快捷键：Ctrl+Z 撤回、Ctrl+S 保存（与右上角两颗钮同开关） */
    useManualShortcuts(
        () => { if (!shortcutsBlocked && session.canUndo) undo(); },
        () => { if (!shortcutsBlocked && session.dirty) void saveNow(); },
    );

    /* 进区先亮一块空表，随后由 issues 换成这一版的结果；离开退回图库 */
    useEffect(() => {
        manualIssues.enter();
        return () => manualIssues.leave();
    }, []);

    useEffect(() => {
        manualIssues.show(issues);
    }, [issues]);

    /* 原生监听：React 的 onWheel 是 passive 的，preventDefault 拦不住 WebView 自己的缩放 */
    useLayoutEffect(() => {
        const el = canvasEl();
        if (!el) return;
        wheelTarget.current = el;
        el.addEventListener('wheel', onWheel, { passive: false });
        return () => {
            el.removeEventListener('wheel', onWheel);
            if (wheelTarget.current === el) wheelTarget.current = null;
        };
    });

    /* 倍数落到画布上那张 svg 的宽高：面板每交来一张新图都照当前倍数补一次，不重织内容。
       模板是面板的子组件、layout effect 子先父后：尺寸先落，面板那边补滚动才不会被旧 scrollWidth 截断 */
    useLayoutEffect(() => {
        const svg = canvasEl()?.querySelector<SVGSVGElement>('svg');
        if (svg) sizeCanvasSvg(svg, zoom);
    });

    /* 新尺寸上屏后，把滚轮那一下的滚动补到光标底下 */
    useLayoutEffect(() => {
        const pending = anchor.current;
        const el = wheelTarget.current;
        if (!pending || !el || pending.zoom !== zoom) return;
        anchor.current = null;
        const ratio = pending.zoom / pending.prev;
        el.scrollLeft = pending.at.x * el.clientWidth * ratio - pending.cursor.x;
        el.scrollTop = pending.at.y * el.clientHeight * ratio - pending.cursor.y;
    }, [zoom]);

    /* 首眼居中：取景框撑满后只剩零头，把画布滚到正中一回；没取景框那套（模块图）也靠它落中间 */
    useLayoutEffect(() => {
        if (centered.current) return;
        const el = canvasEl();
        if (!el || !el.querySelector('svg')) return;   // 图还没上屏：等下一帧
        centered.current = true;
        el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2;
        el.scrollTop = (el.scrollHeight - el.clientHeight) / 2;
    });

    const editor: ManualEditor<M> = { zoom, enterView, remember: session.remember, settle: session.settle };

    return (
        <section className="panel manual-panel" ref={element => {
            shell.current = element;
            if (panelRef) panelRef.current = element;
        }}>
            <div className="manual-head">
                {/* 左栏收着的时候它就候在这儿：排在返回钮左边、同一排，中间隔一道 gap */}
                <LeftRailToggle onlyWhenClosed />
                <button type="button" className="btn btn-mini" title="返回看图区" onClick={onBack}>‹ 返回</button>
                <h3>✏️ {title || '手改图'}</h3>
                <div className="manual-head-actions">
                    <ManualZoomButton zoom={zoom} onReset={() => setZoom(1)} />
                    {actions}
                    <button type="button" className="btn btn-mini" disabled={!session.canUndo}
                        title="Ctrl+Z" onClick={undo}>撤回</button>
                    <button type="button" className="btn btn-mini" disabled={!session.dirty}
                        title="Ctrl+S" onClick={() => void saveNow()}>保存</button>
                </div>
            </div>
            <div className="manual-body">
                {canvas(editor)}
                {rail}
            </div>
            {overlays}
            {leaving &&
                <ManualLeaveDialog onCancel={() => setLeaving(false)}
                    onDiscard={() => { setLeaving(false); backFromManual(); }}
                    onSave={() => void saveAndLeave()} />}
        </section>
    );
}

/**
 * 把画布上那张 svg 按倍数补上宽高：倍数只改这两个属性，内容一个节点都不重织。
 * 倍数直接乘进尺寸、不走 transform：布局尺寸=视觉尺寸，滚动条不骗人——transform
 * 不改布局，缩小后右侧/下方会留一段滚得动却没东西的空地
 * @param svg 画布上那张 <svg> @param zoom 当前显示倍数
 * @returns 无
 */
export function sizeCanvasSvg(svg: SVGSVGElement, zoom: number): void {
    /* 读的是活元素上的 viewBox（解析好的四段数），没有这属性的老图按 800×600 兜底 */
    const view = svg.viewBox.baseVal;
    const width = String(Math.ceil((view.width > 0 ? view.width : 800) * zoom));
    const height = String(Math.ceil((view.height > 0 ? view.height : 600) * zoom));
    if (svg.getAttribute('width') !== width) svg.setAttribute('width', width);
    if (svg.getAttribute('height') !== height) svg.setAttribute('height', height);
}

/** 一次手改会话的账：未保存标记、能不能撤回，以及记账的四个动作 */
type ManualSession<M> = {
    /** 现在的模型跟最后一次保存的不是同一份 */
    dirty: boolean;
    /** 还有改动前的快照可退 */
    canUndo: boolean;
    /** 现问一句有没有未保存改动：不等 React 状态刷新，返回键那一下要的是同步答案 */
    hasChanges: () => boolean;
    /** 改动之前记一笔（同一份底连着记只留一份） */
    remember: (before: M) => void;
    /** 当前模型落定：刷新未保存标记 */
    settle: (model: M) => void;
    /** @returns 撤回后的模型；没得撤给 null */
    undo: () => M | null;
    /** 存盘成功：从这一份重新起算未保存标记，撤回历史留着；不传就认眼下这一份 */
    saved: (model?: M) => void;
};

/**
 * 手改工作区的会话账
 * @param initial 进工作区时的模型（也就是盘上那一份）
 * @returns 未保存标记、可撤回，以及记账的四个动作
 */
export function useManualSession<M>(initial: M): ManualSession<M> {
    const savedRef = useRef(initial);        // 最后一次保存的那一份
    const currentRef = useRef(initial);      // 眼下这一份（只为了算 dirty）
    const pastRef = useRef<M[]>([]);         // 撤回栈：改动前的快照
    const [flags, setFlags] = useState({ dirty: false, canUndo: false });

    /** 照基线与历史重算两颗按钮的开关；没变就不惊动 React */
    const sync = (): void => {
        const next = { dirty: currentRef.current !== savedRef.current, canUndo: pastRef.current.length > 0 };
        setFlags(prev => prev.dirty === next.dirty && prev.canUndo === next.canUndo ? prev : next);
    };

    const remember = (before: M): void => {
        if (pastRef.current[pastRef.current.length - 1] !== before) pastRef.current.push(before);
        sync();
    };

    const settle = (model: M): void => {
        currentRef.current = model;
        sync();
    };

    const undo = (): M | null => {
        const model = pastRef.current.pop();
        if (model === undefined) return null;
        currentRef.current = model;
        sync();
        return model;
    };

    /** 存盘只挪基线、清未保存标记；撤回栈留着——没退出手改区，保存后仍能往回撤 */
    const saved = (model?: M): void => {
        const base = model ?? currentRef.current;
        savedRef.current = base;
        currentRef.current = base;
        sync();
    };

    /** @returns 眼下这份是不是已经不是最后保存的那一份（同步读，不经过 React） */
    const hasChanges = (): boolean => currentRef.current !== savedRef.current;

    return { dirty: flags.dirty, canUndo: flags.canUndo, hasChanges, remember, settle, undo, saved };
}

/**
 * 给手改面板挂上 Ctrl+Z / Ctrl+S
 * @param undo 撤回一步 @param save 保存到原图
 * @returns 无
 */
export function useManualShortcuts(undo: () => void, save: () => void): void {
    const keys = useRef({ undo, save });
    keys.current = { undo, save };

    useEffect(() => {
        const onKey = (event: KeyboardEvent): void => {
            if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.repeat) return;
            const target = event.target;
            /* 正在就地改字：输入框里的 Ctrl+Z / Ctrl+S 归输入框与浏览器 */
            if (target instanceof Element && target.closest('input, textarea, [contenteditable="true"]')) return;
            const key = event.key.toLowerCase();
            if (key !== 'z' && key !== 's') return;
            event.preventDefault();
            if (key === 'z') keys.current.undo();
            else keys.current.save();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, []);
}
