/*
 * 看图的那一屏：选中的那张亮出来——SVG 直接内联进 DOM（矢量随窗口大小都清晰，
 * 也让元素可点）。那排操作（手改、打开文件夹、体检、源栏开关、导出）投到窗口顶栏中段，
 * 导出点开在下拉里挑 PNG / WebP / SVG，能转的图种再摆一项 PowerDesigner OOM，类图另有 ts / js 源码骨架。
 * 右侧源栏收起时画布吃满，展开就摆这张图的输入 JSON。
 *
 * 点跳代码：模型在源 JSON 里给元素/关系带 evidence（path:start-end，相对工作区）时，
 * 单击对应元素或关系线即跳到那处代码——壳先试桥文件通道（配套小扩展能把整段选中），
 * 扩展不在就退回 VS Code CLI 的 goto（只定位到起始行）。
 */

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { DiagramEntry, FocusRequest } from '../diagrams.ts';
import { flash, openManual, svgOf } from '../diagrams.ts';
import { shellInvoke, tauri } from '../tauri.ts';
import type { RasterFormat } from '../umlTool/render.ts';
import { codeFromClassSpec } from '../umlTool/deliverable/code/classCode.ts';
import type { CodeLanguage } from '../umlTool/deliverable/code/classCode.ts';
import { sizeSvg } from '../umlTool/deliverable/canvas.ts';
import { issuesOf } from '../umlTool/diagramIssues.ts';
import { XiaoFile } from '../umlTool/xiaoFile.ts';
import type { DiagramIssues } from '../umlTool/xiaoFile.ts';
import { ExportIssueDialog } from './ExportIssueDialog.tsx';
import { oomOf } from '../umlTool/deliverable/oom/export.ts';
import { buildTraces, coverageOf, verifyTraces, workspaceReader } from '../umlTool/traces.ts';
import type { Trace, TraceHealth, TraceReport } from '../umlTool/traces.ts';
import { validation } from '../umlTool/validation/validation.ts';

/** 一份源 JSON 里可点跳的证据表：元素按图上认得的名字收，关系按两头名字收，另留一份落笔顺序 */
type EvidenceMap = {
    /** DOM 上认得的名字（classId-/flowchart- 的 id 段、data-node、参与者名）→ 证据串（path:start-end） */
    nodes: Map<string, string>;
    /** 图上文字 → 证据串：ID 认不出时的退路 */
    labels: Map<string, string>;
    /** "from->to" → 证据串（关系线与消息） */
    edges: Map<string, string>;
    /** 关系线的落笔顺序 → 证据串（边框型用例图这类线上没有记号的，按文档序对） */
    edgeSeq: string[];
};

/** 看图区手里那张图的三种处境：正读、读到了（svg 原文）、读不到 */
type ShotState = { state: 'loading' } | { state: 'ok'; svg: string } | { state: 'gone' };

/** 源栏的三种处境：正读、读到了、读不到 */
type SourceState = { state: 'loading' } | { state: 'gone' } | {
    state: 'ok'; text: string; file: XiaoFile; evidence: EvidenceMap | null; count: DiagramIssues | null;
};

/** 导出下拉里的格式：png / webp 由管线同一块画布重栅格化，svg 直接落管线交出的那份 */
type ExportFormat = RasterFormat | 'svg';

/** 导出前的问句：图上还剩几个错误与提醒，以及用户点头后真要执行的那一笔导出 */
type ExportAsk = { count: DiagramIssues; run: () => Promise<void> };

/** 下拉里摆的顺序：栅格两种在前，矢量在后（OOM 只四族能转，类图另有 ts / js 代码，均另算） */
const EXPORT_FORMATS: readonly ExportFormat[] = ['png', 'webp', 'svg'];

/** 类图额外能导的两种源码 */
const CODE_LANGUAGES: readonly CodeLanguage[] = ['ts', 'js'];

/** 源栏宽度的三档：默认 380，拖得动的范围 240 ~ 720（双击临界线回默认） */
const SOURCE_WIDTH = 380;
const SOURCE_MIN = 240;
const SOURCE_MAX = 720;

/** 预览区尺寸停稳多久才重新适窗：源栏一次收展有十来帧，逐帧重算等于把整张图重画十几遍 */
const REFIT_SETTLE = 80;

/** 预览缩放：相对「适窗」的倍数范围；100% 就是整张图刚好放进预览区 */
const ZOOM_MIN = 0.2;
const ZOOM_MAX = 6;
/** 滚轮一格的力道：deltaY 100 约缩放 14% */
const ZOOM_WHEEL = 0.0015;
/** 悬停一条关系时给每笔画上的线宽（与样式表那档一致） */
const EDGE_HOVER_WIDTH = '4px';

/** 悬停加宽前那一笔的原样：撤销时逐条还回去（空值 = 原本没有这条声明） */
type SavedWidth = { element: SVGElement; width: string; priority: string };

/**
 * @param entry 正看着的那张图 @param focus 反向跳转要高亮的那条位置
 * @param actionsHost 顶栏中段那格：操作按钮投过去，状态仍归这里
 * @returns 看图区
 */
export function DiagramViewer({ entry, focus, actionsHost }: {
    entry: DiagramEntry;
    focus: FocusRequest | null;
    actionsHost: HTMLElement | null;
}): React.JSX.Element {
    /* 图的内联载体：svg 原文（json 现画那张也是 svg）；在读时给个空位，别闪上一张 */
    const [shot, setShot] = useState<ShotState>({ state: 'loading' });
    /* 图的天然尺寸：缩放是把倍数乘进 svg 的布局尺寸（见 .viewer-canvas 的样式），这里留个基准 */
    const [natural, setNatural] = useState({ w: 640, h: 480 });
    /* 体检、点跳和行号回写保留原始源，不能换成清洗后的 spec */
    const [source, setSource] = useState<SourceState>({ state: 'loading' });
    const input = source.state === 'ok' ? source.file.content.input : null;
    const evidence = source.state === 'ok' ? source.evidence : null;
    const [traces, setTraces] = useState<Trace[]>([]);
    const [health, setHealth] = useState<TraceReport | null>(null);
    const [checking, setChecking] = useState(false);
    const [healthOpen, setHealthOpen] = useState(false);
    /** 老图没有指纹：这次只在内存里建了一份，没写盘 */
    const [baseline, setBaseline] = useState(false);
    /* 右侧源栏：摆这张图的源文，收不收、多宽都是这一栏自己的习惯 */
    const [sourceOpen, setSourceOpen] = useState(readSourceOpen);
    const [sourceWidth, setSourceWidth] = useState(readSourceWidth);
    /* 复制成功的勾：按钮上挂一秒，到点自己复原 */
    const [copied, setCopied] = useState(false);
    const copyTimer = useRef<number | undefined>(undefined);
    /* 拖动中的那一趟：起点、起点宽、以及最后落到的宽（松手时记这个） */
    const resizing = useRef<{ startX: number; startWidth: number; width: number } | null>(null);
    /* 导出下拉的开合 */
    const [exportOpen, setExportOpen] = useState(false);
    /* 图上还有问题时，导出前先弹一句问话；点「仍要导出」再走保存对话框 */
    const [exportAsk, setExportAsk] = useState<ExportAsk | null>(null);
    const body = useRef<HTMLDivElement>(null);
    const canvas = useRef<HTMLDivElement>(null);
    const exportBox = useRef<HTMLDivElement>(null);

    /* 预览取景：fit 是「整张图放进预览区」的比例，zoom 是用户在其上的倍数；x/y 是画布左上角的位移 */
    const stage = useRef<HTMLDivElement>(null);
    const [fit, setFit] = useState(1);
    const [view, setView] = useState({ zoom: 1, x: 0, y: 0 });
    const [panning, setPanning] = useState(false);
    const viewRef = useRef(view);
    viewRef.current = view;
    /* 拖完松手浏览器会补一个 click：这一下不能当成点选去跳代码 */
    const suppressClick = useRef(false);
    /* 用户没动过视图时，预览区尺寸变了就重新适窗；动过就保留他现在的取景 */
    const autoFit = useRef(true);
    /* 源栏正在收展或被拖动：这段时间逐帧适窗＝逐帧把整张图重画一遍，先攒着，落定再算 */
    const railBusy = useRef(false);
    /* 等尺寸停稳的那一趟：每次尺寸变化都往后推，停了才算 */
    const refitTimer = useRef<number | undefined>(undefined);
    /* 拖动中的那一趟：起点指针与起点位移 */
    const panFrom = useRef<{ id: number; x: number; y: number; ox: number; oy: number } | null>(null);
    const panningRef = useRef(false);
    /* 悬停中的那条关系：号与每条笔画的原样线宽——同号的躯干与端头一起亮（见 hoverRelation） */
    const hoveredRel = useRef<{ rel: string; ink: SavedWidth[] } | null>(null);
    /* 换图与改图共用这一趟读盘：revisedAt 变了（智能体刚用 editUml 改过这份 .xiao）就原地重读。
       换图才收起下拉、重置取景；重读只换数据，不打断用户正看的画面 */
    const seenEntry = useRef<string | null>(null);
    useEffect(() => () => window.clearTimeout(copyTimer.current), []);
    useEffect(() => {
        let alive = true;
        const switched = seenEntry.current !== entry.path;
        seenEntry.current = entry.path;
        if (switched) {
            setSource({ state: 'loading' });
            setExportOpen(false);
            setExportAsk(null);
            setTraces([]);
            setHealth(null);
            setChecking(false);
            setHealthOpen(false);
            setBaseline(false);
            setCopied(false);
            setFit(1);
            setView({ zoom: 1, x: 0, y: 0 });
            setPanning(false);
            panFrom.current = null;
            panningRef.current = false;
            hoveredRel.current = null;
            autoFit.current = true;
            railBusy.current = false;
            window.clearTimeout(refitTimer.current);
            suppressClick.current = false;
            setShot({ state: 'loading' });
        }
        void XiaoFile.open(entry.path).catch(() => null).then(async file => {
            if (!alive) return;
            if (!file) {
                if (switched) setShot({ state: 'gone' });
                setSource({ state: 'gone' });
                setTraces([]);
                setHealth(null);
                return;
            }
            const envelope = file.content;
            const input = envelope.input;
            const traces = envelope.traces ?? [];
            const { spec, count, evidence } = checkSource(input);
            setSource({ state: 'ok', text: file.source, file, count, evidence });
            void svgOf(envelope, entry, spec).catch(() => null).then(out => {
                if (!alive) return;
                if (!out) {
                    if (switched) setShot({ state: 'gone' });
                    return;
                }
                /* 手改图按 viewBox 补尺寸；只改源时沿用原取景 */
                const sized = sizeSvg(out);
                setNatural({ w: sized.width, h: sized.height });
                setShot(prev => prev.state === 'ok' && prev.svg === sized.svg ? prev : { state: 'ok', svg: sized.svg });
            });
            if (!input) {
                setTraces([]);
                setHealth(null);
                return;
            }
            if (traces.length > 0) {
                setTraces(traces);
                setChecking(true);
                const report = await verifyTraces(traces, workspaceReader(entry.workspace)).catch(() => null);
                if (!alive) return;
                setChecking(false);
                setHealth(report);
                setBaseline(false);
                return;
            }
            /* 老图没有指纹：只在内存里按当前代码建一份供高亮，不写盘；体检照实报「没有基线」 */
            const built = await buildTraces(input, entry.kind, workspaceReader(entry.workspace)).catch(() => []);
            if (!alive) return;
            setTraces(built);
            setHealth(null);
            setBaseline((coverageOf(input, entry.kind)?.traced ?? 0) > 0);
        });
        return () => { alive = false; };
    }, [entry.path, entry.revisedAt]);
    /* 图到手后再取景：此刻 svg 才在 DOM 里，天然宽高量得到；layout 阶段量完再画，避免先闪一下原尺寸。
       同一张图被重渲/重读（改了连线类型、智能体刚 editUml 过）时只换画面：用户已经挪过、缩过视图
       就不再适窗，缩放与平移不能被一次改图清零（与 autoFit 那条同一规矩） */
    useLayoutEffect(() => {
        if (shot.state === 'ok' && canRefit()) fitView();
    }, [shot]);
    /* 预览区尺寸变了（收起源栏、开体检、拉窗口）：没动过视图就跟过去。
       源栏收展是一串过渡帧，逐帧适窗＝逐帧把整张图按中间尺寸重画一遍，卡就卡在这儿：
       收展期间先攒着，过渡收尾（rail 的 width 收尾）或尺寸停稳了再算一次 */
    useEffect(() => {
        const area = stage.current;
        if (!area) return;
        const observer = new ResizeObserver(() => {
            if (!canRefit()) return;
            if (!railBusy.current) {
                fitView();
                return;
            }
            window.clearTimeout(refitTimer.current);
            refitTimer.current = window.setTimeout(() => {
                railBusy.current = false;
                if (canRefit()) fitView();
            }, REFIT_SETTLE);
        });
        observer.observe(area);
        return () => {
            window.clearTimeout(refitTimer.current);
            observer.disconnect();
        };
    }, []);
    /* 滚轮缩放：React 的 onWheel 是 passive 的，拦不住页面滚动，只能原生挂 */
    useEffect(() => {
        const area = stage.current;
        if (!area) return;
        const zoomByWheel = (event: WheelEvent): void => {
            event.preventDefault();
            zoomAtPoint(event.clientX, event.clientY, Math.exp(-event.deltaY * ZOOM_WHEEL));
        };
        area.addEventListener('wheel', zoomByWheel, { passive: false });
        return () => area.removeEventListener('wheel', zoomByWheel);
    }, []);

    /** 适窗：整张图缩进预览区并居中（不放大超过原始尺寸） */
    function fitView(): void {
        const area = stage.current;
        const svg = canvas.current?.querySelector('svg');
        if (!area || !(svg instanceof SVGSVGElement)) return;
        const { w, h } = naturalSize(svg);
        const next = Math.min(1, (area.clientWidth - 24) / w, (area.clientHeight - 24) / h);
        const scale = next > 0 ? next : 1;
        setFit(scale);
        setView({ zoom: 1, x: (area.clientWidth - w * scale) / 2, y: (area.clientHeight - h * scale) / 2 });
        autoFit.current = true;
    }

    /** @returns 现在该不该跟尺寸重新适窗：用户没动过视图、还停在整张刚好放进来的那一档 */
    function canRefit(): boolean {
        return autoFit.current && viewRef.current.zoom === 1;
    }

    /** 尺寸落定（源栏收展的过渡收尾就是这时候）：撤掉等着的计时，立刻适窗一次 */
    function refitNow(): void {
        window.clearTimeout(refitTimer.current);
        railBusy.current = false;
        if (canRefit()) fitView();
    }

    /** 以预览区里某一点为中心缩放 @param clientX 指针屏幕坐标 @param clientY 指针屏幕坐标 @param factor 倍数 */
    function zoomAtPoint(clientX: number, clientY: number, factor: number): void {
        const area = stage.current;
        if (!area) return;
        const rect = area.getBoundingClientRect();
        const px = clientX - rect.left, py = clientY - rect.top;
        setView(current => {
            const zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, current.zoom * factor));
            if (zoom === current.zoom) return current;
            const k = zoom / current.zoom;
            return { zoom, x: px - (px - current.x) * k, y: py - (py - current.y) * k };
        });
        autoFit.current = false;
    }

    /** @param factor 倍数；按钮缩放围着预览区中心 */
    function zoomAtCenter(factor: number): void {
        const area = stage.current;
        if (!area) return;
        const rect = area.getBoundingClientRect();
        zoomAtPoint(rect.left + rect.width / 2, rect.top + rect.height / 2, factor);
    }

    /** 开始拖拽查看：先只记起点，真拖起来才捕获指针（普通点击才不会被抢走） @param event 指针按下 */
    function startPan(event: React.PointerEvent<HTMLDivElement>): void {
        if (event.button !== 0) return;
        panFrom.current = { id: event.pointerId, x: event.clientX, y: event.clientY, ox: viewRef.current.x, oy: viewRef.current.y };
    }

    /** 拖拽查看：过 4px 才算拖，免得点元素时手抖吞掉跳转 @param event 指针移动 */
    function movePan(event: React.PointerEvent<HTMLDivElement>): void {
        const from = panFrom.current;
        if (!from || from.id !== event.pointerId) return;
        const dx = event.clientX - from.x, dy = event.clientY - from.y;
        if (!panningRef.current && Math.hypot(dx, dy) < 4) return;
        if (!panningRef.current) {
            panningRef.current = true;
            setPanning(true);
            suppressClick.current = true;
            autoFit.current = false;
            event.currentTarget.setPointerCapture(event.pointerId);
        }
        setView(current => ({ ...current, x: from.ox + dx, y: from.oy + dy }));
    }

    /** 松手收摊；真拖过就吞掉随后补发的 click @param event 指针抬起 */
    function endPan(event: React.PointerEvent<HTMLDivElement>): void {
        const from = panFrom.current;
        if (!from) return;
        panFrom.current = null;
        if (event.currentTarget.hasPointerCapture(from.id)) event.currentTarget.releasePointerCapture(from.id);
        if (!panningRef.current) return;
        panningRef.current = false;
        setPanning(false);
        setTimeout(() => { suppressClick.current = false; }, 0);
    }

    /**
     * 悬停一条关系：按 data-rel 收齐躯干与端头，一起加宽到一档（样式页也是这么认的）。
     * 只认「进/出」两态——同一号内换笔画不算重进，不来回抖
     * @param target 指针落到的元素（移出时传 relatedTarget）
     * @returns 无
     */
    function hoverRelation(target: EventTarget | null): void {
        const hit = target instanceof Element ? target.closest('[data-rel]') : null;
        const rel = hit?.getAttribute('data-rel') ?? null;
        const current = hoveredRel.current;
        if (rel === (current?.rel ?? null)) return;
        for (const { element, width, priority } of current?.ink ?? [])
            element.style.setProperty('stroke-width', width, priority);
        hoveredRel.current = null;
        if (rel === null || !canvas.current) return;
        /* 命中带不算笔画：它是 12px 的透明垫，跟着缩成 4px 会把指针抖出命中范围 */
        const parts = [...canvas.current.querySelectorAll<SVGElement>('[data-rel]')]
            .filter(part => !part.classList.contains('jump-hit') && part.getAttribute('data-rel') === rel);
        hoveredRel.current = {
            rel,
            ink: parts.map(element => {
                const ink = {
                    element,
                    width: element.style.getPropertyValue('stroke-width'),
                    priority: element.style.getPropertyPriority('stroke-width'),
                };
                element.style.setProperty('stroke-width', EDGE_HOVER_WIDTH, 'important');
                return ink;
            }),
        };
    }

    /** @param element 图上元素；把它挪到预览区正中（反向跳转用） */
    function centerOn(element: Element): void {
        const area = stage.current;
        if (!area) return;
        const areaRect = area.getBoundingClientRect();
        const elementRect = element.getBoundingClientRect();
        const dx = areaRect.left + areaRect.width / 2 - (elementRect.left + elementRect.width / 2);
        const dy = areaRect.top + areaRect.height / 2 - (elementRect.top + elementRect.height / 2);
        setView(current => ({ ...current, x: current.x + dx, y: current.y + dy }));
        autoFit.current = false;
    }
    /* 下拉开着时：点外面或按 Esc 收起 */
    useEffect(() => {
        if (!exportOpen) return;
        const clickAway = (event: MouseEvent): void => {
            if (!exportBox.current?.contains(event.target as Node)) setExportOpen(false);
        };
        const escape = (event: KeyboardEvent): void => {
            if (event.key === 'Escape') setExportOpen(false);
        };
        document.addEventListener('mousedown', clickAway);
        document.addEventListener('keydown', escape);
        return () => {
            document.removeEventListener('mousedown', clickAway);
            document.removeEventListener('keydown', escape);
        };
    }, [exportOpen]);
    /* 图与证据表都到手后，给真点得动的那些打上类——悬停加宽只认这个类，别整图都亮；
       有体检结果时顺带按状态描边，漂移一眼看得见 */
    useEffect(() => {
        if (shot.state !== 'ok' || !evidence || !canvas.current) return;
        markJumpable(canvas.current, evidence, health);
    }, [shot, evidence, health]);
    /* 反向跳转：代码里点的那一行落到这张图上时，把对应元素亮一会儿并挪到视野中央 */
    useEffect(() => {
        if (!focus || shot.state !== 'ok' || !evidence || !canvas.current || traces.length === 0) return;
        const hit = traces.find(trace => sameTracePath(trace.path, focus.path)
            && focus.line >= trace.start && focus.line <= trace.end)
            ?? traces.find(trace => sameTracePath(trace.path, focus.path));
        if (!hit) return;
        const element = highlightEvidence(canvas.current, evidence, hit.evidence);
        /* 等适窗那一帧先落定，再按最终取景把元素挪到正中 */
        if (element) requestAnimationFrame(() => centerOn(element));
    }, [focus, shot, evidence, traces]);

    /** 收起 / 展开右侧源栏，顺手把习惯记下来 */
    function toggleSource(): void {
        railBusy.current = true;
        setSourceOpen(!sourceOpen);
        rememberSourceOpen(!sourceOpen);
    }

    /** 临界线按下：记下起点，指针捕获住——拖出这一条也能一直收到移动 */
    function startResize(event: React.PointerEvent<HTMLDivElement>): void {
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        railBusy.current = true;
        resizing.current = { startX: event.clientX, startWidth: sourceWidth, width: sourceWidth };
        document.body.classList.add('source-resizing');
    }

    /** 拖动中：临界线往右拖（clientX 变大）源栏就变窄 */
    function moveResize(event: React.PointerEvent<HTMLDivElement>): void {
        if (!resizing.current) return;
        const next = clampSourceWidth(resizing.current.startWidth + resizing.current.startX - event.clientX, body.current?.clientWidth ?? 0);
        resizing.current.width = next;
        setSourceWidth(next);
    }

    /** 松手：宽度落地记一份，拖动态收摊，取景跟着落定 */
    function endResize(): void {
        if (!resizing.current) return;
        rememberSourceWidth(resizing.current.width);
        resizing.current = null;
        document.body.classList.remove('source-resizing');
        refitNow();
    }

    /** 临界线也能用键盘：← 加宽、→ 收窄 */
    function nudgeSource(event: React.KeyboardEvent<HTMLDivElement>): void {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        const next = clampSourceWidth(sourceWidth + (event.key === 'ArrowLeft' ? 16 : -16), body.current?.clientWidth ?? 0);
        setSourceWidth(next);
        rememberSourceWidth(next);
    }

    /** 双击临界线：宽度回默认 */
    function resetSourceWidth(): void {
        setSourceWidth(SOURCE_WIDTH);
        rememberSourceWidth(SOURCE_WIDTH);
    }

    /** 只回写挪了行的那几条证据：证据不参与排版，svg 不用重画 */
    async function updateMoved(): Promise<void> {
        if (!health || source.state !== 'ok' || input === null) return;
        try {
            const updated = await source.file.updateEvidence(health.items, entry.workspace);
            if (!updated) return;
            await source.file.save();
            if (seenEntry.current !== entry.path) return;
            const { input: patched, traces: next = [] } = source.file.content;
            setSource({
                ...source, text: source.file.source,
                evidence: evidence && buildEvidence(entry.kind, patched),
            });
            setTraces(next);
            setHealth(await verifyTraces(next, workspaceReader(entry.workspace)).catch(() => null));
            flash(`已更新 ${updated} 条证据行号（图不用重画）`, 'ok');
        } catch (err) {
            flash(`更新失败：${err instanceof Error ? err.message : String(err)}`, 'error');
        }
    }

    /** 把非新鲜的条目与未带证据的元素抄成一份清单，方便贴给智能体或留档；带上 .xiao 路径，智能体才知道改哪份 */
    async function copyHealth(): Promise<void> {
        if (!health) return;
        const lines = [
            `${entry.title} [${entry.kind}] 证据 ${coverage?.traced ?? 0}/${coverage?.total ?? 0}`,
            `文件：${entry.path}`,
        ];
        for (const item of health.items) {
            if (item.status === 'fresh') continue;
            lines.push(`${item.status}: ${item.trace.subject} ${item.trace.evidence} ${healthNote(item)}`);
        }
        lines.push("请调用readUml和editUml工具帮我修复xiao文件里面由于代码变动已失效的证据。")
        for (const seed of coverage?.uncovered ?? []) lines.push(`untraced: ${seed.subject}`);
        try {
            await navigator.clipboard.writeText(lines.join('\n'));
            flash('体检清单已复制', 'ok');
        } catch {
            flash('复制不了（剪贴板没给权限）', 'error');
        }
    }

    /** 复制源栏里的原文：按钮上的字换成勾，一秒后自己换回来 */
    async function copySource(text: string): Promise<void> {
        try {
            await navigator.clipboard.writeText(text);
            setCopied(true);
            window.clearTimeout(copyTimer.current);
            copyTimer.current = window.setTimeout(() => setCopied(false), 1000);
        } catch {
            flash('复制不了（剪贴板没给权限）', 'error');
        }
    }

    const scale = fit * view.zoom;
    const coverage = input !== null ? coverageOf(input, entry.kind) : null;
    const issues = health
        ? health.counts.moved + health.counts.changed + health.counts.missing + health.counts.unknown
        : 0;

    /**
     * 导出前的把关：先数一数图上的问题，有错或提醒就先问一句；一条都没有就直接导
     * @param run 真要执行的那一笔导出（用户点头后才走）
     * @returns 无
     */
    function beginExport(run: () => Promise<void>): void {
        const count = (source.state === 'ok' ? source.count : null) ?? entry.issues;
        if (count && count.error + count.warn > 0) setExportAsk({ count, run });
        else void run();
    }

    /* 那一排操作投到顶栏中段：开合状态、下拉开没收都还归这里管 */
    const actions = (
        <div className="viewer-actions">
            <button type="button" className="btn" onClick={() => void openManual(entry.path)}>✏️ 手改</button>
            <button type="button" className={`btn${healthOpen ? ' btn-active' : ''}`} aria-expanded={healthOpen} onClick={() => setHealthOpen(open => !open)}>
                🩺 体检{issues > 0 ? ` · ${issues}` : ''}
            </button>
            <button type="button" className={`btn${sourceOpen ? ' btn-active' : ''}`} aria-expanded={sourceOpen} onClick={toggleSource}>📄 源</button>
            <div className="export-menu" ref={exportBox}>
                <button type="button" className="btn" aria-haspopup="menu" aria-expanded={exportOpen} onClick={() => setExportOpen(open => !open)}>导出 ▾</button>
                {exportOpen && (
                    <div className="export-list" role="menu">
                        {EXPORT_FORMATS.map(format => (
                            <button key={format} type="button" role="menuitem"
                                onClick={() => {
                                    setExportOpen(false);
                                    beginExport(() => exportShot(entry, shot, format));
                                }}>{format}</button>
                        ))}
                        {canOom(entry.kind) && (
                            <button type="button" role="menuitem"
                                onClick={() => {
                                    setExportOpen(false);
                                    beginExport(() => exportOom(entry));
                                }}>oom</button>
                        )}
                        {entry.kind === 'class' && CODE_LANGUAGES.map(language => (
                            <button key={language} type="button" role="menuitem"
                                onClick={() => { setExportOpen(false); beginExport(() => exportCode(entry, language)); }}>{language}</button>
                        ))}
                    </div>
                )}
            </div>
        </div>
    );

    return (
        <section className="panel viewer-panel">
            {actionsHost && createPortal(actions, actionsHost)}
            {healthOpen && (
                <div className="viewer-health">
                    <div className="viewer-health-head">
                        <span className="viewer-health-title">证据 {coverage ? `${coverage.traced}/${coverage.total}` : '—'}</span>
                        <span className="viewer-health-counts">
                            {checking ? '在核对…' : health ? countsText(health.counts) : baseline ? '没有指纹基线' : '没有可核对的证据'}
                        </span>
                        <button type="button" className="btn btn-mini" disabled={!health || health.counts.moved === 0} onClick={() => void updateMoved()}>更新行号</button>
                        <button type="button" className="btn btn-mini" disabled={!health} onClick={() => void copyHealth()}>复制</button>
                        <button type="button" className="btn btn-mini" onClick={() => setHealthOpen(false)}>收起</button>
                    </div>
                    {baseline && <p className="viewer-hint">旧图没有指纹基线：这次只在内存里对了一遍，重画或手改保存一次才会固化。</p>}
                    {!coverage && <p className="viewer-hint">这张图没有可体检的证据（没有元素带 evidence）。</p>}
                    {health && (
                        <ul className="viewer-health-list">
                            {health.items.filter(item => item.status !== 'fresh').map(item => (
                                <li key={`${item.trace.evidence}|${item.trace.pointer.join('.')}`} className={`viewer-health-row trace-${item.status}`}>
                                    <span className="viewer-health-status">{STATUS_OF[item.status]}</span>
                                    <span className="viewer-health-subject" title={item.trace.evidence}>{item.trace.subject}</span>
                                    <span className="viewer-health-note">{healthNote(item)}</span>
                                    <button type="button" className="btn btn-mini" onClick={() => void jumpToHealth(entry, item)}>定位</button>
                                </li>
                            ))}
                            {health.items.every(item => item.status === 'fresh') && <li className="viewer-health-row is-fresh">全部证据与代码一致</li>}
                        </ul>
                    )}
                </div>
            )}
            <div className="viewer-body" ref={body}>
                <div
                    ref={stage}
                    className={`viewer-stage${sourceOpen ? ' viewer-stage-joined' : ''}${panning ? ' is-panning' : ''}`}
                    onPointerDown={startPan}
                    onPointerMove={movePan}
                    onPointerUp={endPan}
                    onPointerCancel={endPan}
                    onLostPointerCapture={endPan}
                    onDragStart={event => event.preventDefault()}
                >
                    {shot.state === 'ok'
                        ? (
                            <div
                                ref={canvas}
                                className="viewer-canvas"
                                style={{
                                    transform: `translate(${view.x}px, ${view.y}px)`,
                                    width: natural.w * scale,
                                    height: natural.h * scale,
                                }}
                                onClick={event => {
                                    if (suppressClick.current) return;
                                    void jumpToEvidence(event.target instanceof Element ? event.target : null, entry, evidence);
                                }}
                                onMouseOver={event => hoverRelation(event.target)}
                                onMouseOut={event => hoverRelation(event.relatedTarget)}
                                dangerouslySetInnerHTML={{ __html: shot.svg }}
                            />
                        )
                        : <p className="viewer-hint viewer-empty">{shot.state === 'loading' ? '在读图…' : '图读不到了（.xiao 刚被删或被挪？稍候图库会自动清掉这条）'}</p>}
                    {shot.state === 'ok' && (
                        <div className="viewer-zoom" onPointerDown={event => event.stopPropagation()}>
                            <button type="button" title="缩小" aria-label="缩小" onClick={() => zoomAtCenter(1 / 1.2)}>−</button>
                            <button type="button" className="viewer-zoom-value" title="回到适窗大小" onClick={fitView}>{Math.round(scale * 100)}%</button>
                            <button type="button" title="放大" aria-label="放大" onClick={() => zoomAtCenter(1.2)}>＋</button>
                        </div>
                    )}
                </div>
                {/* 临界线：0 宽不占位，画布与源栏因此贴在一起；只把那条共用的线画出来，
                    悬停 / 拖动时转橘红。收起时还能收起（源栏宽度照旧过渡到 0） */}
                <div
                    className={`viewer-seam${sourceOpen ? '' : ' viewer-seam-off'}`}
                    role="separator"
                    aria-orientation="vertical"
                    aria-valuenow={sourceWidth}
                    aria-valuemin={SOURCE_MIN}
                    aria-valuemax={SOURCE_MAX}
                    aria-hidden={!sourceOpen}
                    tabIndex={sourceOpen ? 0 : -1}
                    title="拖动调整源栏宽度（双击回默认）"
                    onPointerDown={startResize}
                    onPointerMove={moveResize}
                    onPointerUp={endResize}
                    onPointerCancel={endResize}
                    onDoubleClick={resetSourceWidth}
                    onKeyDown={nudgeSource}
                />
                {/* 收起不卸载：外框宽度收到 0、里面淡出——跟左栏同一套过渡。
                    真卸载的话过渡还没演就没了 */}
                <div
                    className={`viewer-rail${sourceOpen ? '' : ' viewer-rail-closed'}`}
                    style={{ width: sourceOpen ? sourceWidth : 0 }}
                    aria-hidden={!sourceOpen}
                    onTransitionEnd={event => {
                        if (event.target === event.currentTarget && event.propertyName === 'width') refitNow();
                    }}
                >
                    <aside className={`viewer-source${sourceOpen ? ' viewer-source-joined' : ''}`} style={{ width: sourceWidth }}>
                        <div className="viewer-source-head">
                            <span className="viewer-source-label">{source.state === 'ok' ? '输入 JSON' : '源'}</span>
                            <div className="viewer-source-tools">
                                {source.state === 'ok' && (
                                    <button type="button" className="btn btn-mini" onClick={() => void copySource(source.text)}>{copied ? '✓' : '复制'}</button>
                                )}
                                <button type="button" className="btn btn-mini" title="收起源栏" onClick={toggleSource}>›</button>
                            </div>
                        </div>
                        {source.state === 'ok'
                            ? <pre className="viewer-source-text">{source.text}</pre>
                            : <p className="viewer-hint">{source.state === 'loading' ? '在读源…' : '读不到这份源（.xiao 文件不在了？）'}</p>}
                    </aside>
                </div>
            </div>
            {exportAsk && (
                <ExportIssueDialog issues={exportAsk.count}
                    onCancel={() => setExportAsk(null)}
                    onExport={() => {
                        const run = exportAsk.run;
                        setExportAsk(null);
                        void run();
                    }} />
            )}
        </section>
    );
}

/**
 * 点跳：命中的元素/关系线带证据就开 VS Code（没带证据或认不出元素就不动声色）
 * @param target 点击命中的 DOM 元素 @param entry 那张图 @param evidence 证据表
 */
async function jumpToEvidence(target: Element | null, entry: DiagramEntry, evidence: EvidenceMap | null): Promise<void> {
    const at = evidenceAt(target, evidence);
    if (at) await jumpToRange(entry, at);
}

/**
 * 跳到一段证据：体检里的「定位」与点图共用
 * @param entry 那张图 @param at 证据串（path:start-end）
 */
async function jumpToRange(entry: DiagramEntry, at: string): Promise<void> {
    /* 证据 path:start-end → 绝对路径 + 行区间。装了小扩展的编辑器会把整段选中，
       没装则退回 CLI goto 只定位起始行（走哪条由壳决定，回执里写明落在了哪家） */
    const m = /^(.+?):(\d+)(?:-(\d+))?$/.exec(at);
    if (!m) return;
    const abs = `${entry.workspace}/${m[1]!.replace(/\\/g, '/')}`.replace(/\\/g, '/');
    const start = Number(m[2]);
    try {
        const out = await shellInvoke<{ via: string; detail: string }>('jump_evidence', { path: abs, start, end: Number(m[3]) || start });
        flash(out.detail, out.via === 'none' ? 'error' : 'ok');
    } catch (err) {
        flash(String(err), 'error');
    }
}

/**
 * 体检清单里的「定位」：位移去新位置，内容变了去符号所在行，其余回原区间
 * @param entry 那张图 @param item 那一条体检结果
 */
async function jumpToHealth(entry: DiagramEntry, item: TraceHealth): Promise<void> {
    const at = item.status === 'moved'
        ? `${item.trace.path}:${item.start}-${item.end}`
        : item.status === 'changed'
            ? `${item.trace.path}:${item.start}`
            : item.trace.evidence;
    await jumpToRange(entry, at);
}

/**
 * 命中判定——点跳与悬停标记共用这一套，保证「悬停会加宽的」恰好是「点了会跳的」：
 * 元素按四层认（data-node、旧版渲染器的节点组 id、顺序图参与者、组内文字），
 * 关系线按记号认（旧版产物的 data-id、顺序图消息的两头、自画线的几何两头），
 * 都没有记号的老产物退到文档序
 * @param target 命中的 DOM 元素 @param evidence 证据表 @returns 证据串（null = 没带上）
 */
function evidenceAt(target: Element | null, evidence: EvidenceMap | null): string | null {
    if (!target || !evidence) return null;
    /* 第一步：元素——活动图/流程图/边框型用例图的节点组、旧版渲染器的节点组、顺序图的参与者 */
    const node = target.closest('[data-node]');
    if (node) {
        const at = evidence.nodes.get(node.getAttribute('data-node') ?? '');
        if (at) return at;
    }
    const group = target.closest('g.node');
    if (group) {
        const at = nodeIdEvidence(evidence, group.getAttribute('id') ?? '')
            ?? labelEvidence(evidence, group.textContent ?? '');
        if (at) return at;
    }
    const lifeline = target.closest('[data-et="participant"]');
    if (lifeline) {
        const at = evidence.nodes.get(lifeline.getAttribute('data-id') ?? '');
        if (at) return at;
    }
    /* 第二步：关系线——旧版产物的线带 data-id，顺序图的消息线带两头 */
    const tagged = target.closest('path[data-id]');
    if (tagged) {
        const at = edgeIdEvidence(evidence, tagged.getAttribute('data-id') ?? '');
        if (at) return at;
    }
    const message = target.closest('[data-et="message"]');
    if (message) {
        const at = evidence.edges.get(`${message.getAttribute('data-from') ?? ''}->${message.getAttribute('data-to') ?? ''}`);
        if (at) return at;
    }
    const spoken = target.closest('text.messageText');
    if (spoken) {
        const at = evidence.edgeSeq[nthAmong(spoken, 'text.messageText')] ?? null;
        if (at) return at;
    }
    /* 类图的关系线被自家换过装，data-id 没留下——只留了 data-kind，按文档序对关系表 */
    const classEdge = target.closest('path[data-kind]');
    if (classEdge) {
        const at = evidence.edgeSeq[nthAmong(classEdge, 'path[data-kind]')] ?? null;
        if (at) return at;
    }
    /* 第三步：自己画的线——活动图/流程图按两头最近的节点认，边框型用例图按落笔顺序认 */
    const drawn = drawnEdgeOf(target);
    if (drawn) {
        const ends = pathEnds(drawn);
        const from = ends ? nearestNodeId(drawn, ends[0]) : null;
        const to = ends ? nearestNodeId(drawn, ends[1]) : null;
        const at = from && to ? evidence.edges.get(`${from}->${to}`) ?? null : null;
        if (at) return at;
    }
    const band = target.closest('line.edge-thickness-normal');
    if (band) {
        const at = evidence.edgeSeq[nthAmong(band, 'line.edge-thickness-normal')] ?? null;
        if (at) return at;
    }
    /* 第四步：老产物按文档序记的 data-rel */
    const legacy = target.closest('path[data-rel]');
    return legacy ? evidence.edgeSeq[Number(legacy.getAttribute('data-rel'))] ?? null : null;
}

/** @param id 旧版渲染器节点组的 id（classId-名字-序 / flowchart-号-序）@returns 中间那段名字对应的证据 */
function nodeIdEvidence(evidence: EvidenceMap, id: string): string | null {
    const name = /^(?:classId|flowchart)-(.+)-\d+$/.exec(id)?.[1];
    return name !== undefined ? evidence.nodes.get(name) ?? null : null;
}

/**
 * 线的 data-id（L_from_to_序 / id_from_to_序）对证据表：两头名字拼成的钥匙整段打头就算命中。
 * 名字里带下划线也拆不错——不是按位置切，而是拿表里的钥匙逐个比
 * @param evidence 证据表 @param id 线的 data-id
 * @returns 证据串（null = 认不出这条线）
 */
function edgeIdEvidence(evidence: EvidenceMap, id: string): string | null {
    const body = id.replace(/^(?:L|id)_/, '');
    for (const [key, at] of evidence.edges) {
        const [from, to] = key.split('->');
        if (from && to && body.startsWith(`${from}_${to}_`)) return at;
    }
    return null;
}

/** 组内文字对名表：名表里的某个名字整段出现在文字里就算命中（取最长的那条，防子串误中） */
function labelEvidence(evidence: EvidenceMap, text: string): string | null {
    let best: string | null = null;
    for (const [name] of evidence.labels) {
        if (!text.includes(name)) continue;
        if (best === null || name.length > best.length) best = name;
    }
    return best !== null ? evidence.labels.get(best)! : null;
}

/**
 * 点中的那一件属于哪条线：活动图/流程图的分支文字与箭尖跟线共用同一个 data-edge 号，
 * 顺着号找回线本体——拿箭尖那颗小三角自己的两头去认节点，只会认成同一颗
 * @param target 点击命中 @returns 线本体（不在线上就是 null）
 */
function drawnEdgeOf(target: Element): Element | null {
    const owner = target.closest('[data-edge]')?.getAttribute('data-edge');
    if (!owner) return null;
    const root = (target as SVGElement).ownerSVGElement ?? target.ownerDocument;
    return root.querySelector(`path[data-edge="${owner}"]:not(.xiao-st-arrow):not(.jump-hit)`);
}

/**
 * 一条线的两头坐标：活动图/流程图的线没有 id 记号，只能靠几何认是从哪颗到哪颗
 * @param path 线本体 @returns 起止点（浏览器不支持几何量时为 null）
 */
function pathEnds(path: Element): [{ x: number; y: number }, { x: number; y: number }] | null {
    const shape = path as SVGGeometryElement;
    if (typeof shape.getTotalLength !== 'function') return null;
    try {
        const head = shape.getPointAtLength(0), tail = shape.getPointAtLength(shape.getTotalLength());
        return [{ x: head.x, y: head.y }, { x: tail.x, y: tail.y }];
    } catch {
        return null;
    }
}

/**
 * 离这一点最近的节点（活动图的节点把中心写在 data-at 上）
 * @param path 线本体（用它找回整幅 SVG）@param point 线的端点
 * @returns 节点 id
 */
function nearestNodeId(path: Element, point: { x: number; y: number }): string | null {
    const root = (path as SVGElement).ownerSVGElement ?? path;
    let best: string | null = null, bestGap = Number.POSITIVE_INFINITY;
    for (const node of root.querySelectorAll('[data-node][data-at]')) {
        const [x, y] = (node.getAttribute('data-at') ?? '').split(',').map(Number);
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        const gap = Math.hypot(x! - point.x, y! - point.y);
        if (gap < bestGap) {
            bestGap = gap;
            best = node.getAttribute('data-node');
        }
    }
    return best;
}

/** 这一件在同类里排第几（跳过垫上去的命中带——带子不算正主） */
function nthAmong(element: Element, selector: string): number {
    const root = (element as SVGElement).ownerSVGElement ?? element.ownerDocument;
    return [...root.querySelectorAll(`${selector}:not(.jump-hit)`)].indexOf(element);
}

/** 可点的元素组与关系线各自的记号：悬停加宽、手型只给这批 */
const NODE_MARKS = ['g.node', 'g[data-node]', '[data-et="participant"]'];
const EDGE_MARKS = ['path[data-id]', 'path[data-kind]', 'path[data-edge]', 'line.edge-thickness-normal', '[data-et="message"]'];

/**
 * 打悬停标记：给带证据的元素组与关系线加 jumpable 类；每条可点的线再垫一条同形的
 * 隐形宽描边（.jump-hit）——线本体只有 1~2px，正正打中太难，12px 的带子把「够得着」
 * 放宽。悬停带子即悬停线，加宽与手型同一时机亮、同一时机灭
 * @param root 看图区（svg 内联在其中）@param evidence 证据表 @returns 无
 */
function markJumpable(root: HTMLElement, evidence: EvidenceMap, health: TraceReport | null = null): void {
    for (const selector of NODE_MARKS)
        for (const group of root.querySelectorAll(selector)) {
            const at = evidenceAt(group, evidence);
            if (!at) continue;
            group.classList.add('jumpable');
            markTrace(group, at, health);
        }
    for (const selector of EDGE_MARKS)
        for (const edge of root.querySelectorAll(selector)) {
            /* 命中带自己不算正主；一条线可能被几支记号同时认到（顺序图的消息线既有 data-id 又有 data-et） */
            if (edge.classList.contains('jump-hit')) continue;
            const at = evidenceAt(edge, evidence);
            if (!at) continue;
            const already = edge.classList.contains('jumpable');
            edge.classList.add('jumpable');
            markTrace(edge, at, health);
            if (!already) padHit(edge);
            markRelationParts(root, edge);
        }
    /* 线上的字也要能点：顺序图的消息文字、活动图/流程图的分支文字 */
    for (const text of root.querySelectorAll('text.messageText, text[data-edge]')) {
        const at = evidenceAt(text, evidence);
        if (!at) continue;
        text.classList.add('jumpable');
        markTrace(text, at, health);
    }
}

/**
 * 类图一条关系拆成躯干与端头（同吃 data-rel）：躯干被认成可点后，端头也一起可点——
 * 手型与悬停落在哪一笔上都算指着整条关系
 * @param root 看图区 @param edge 关系躯干
 * @returns 无
 */
function markRelationParts(root: HTMLElement, edge: Element): void {
    const rel = edge.getAttribute('data-rel');
    if (rel === null) return;
    for (const part of root.querySelectorAll(`[data-rel="${rel}"]:not(.jump-hit)`))
        part.classList.add('jumpable');
}

/**
 * 按体检状态描边：新鲜不描，位移/内容变了/失效各一色
 * @param element 图上的元素或线 @param at 它的证据串 @param health 体检结果
 */
function markTrace(element: Element, at: string, health: TraceReport | null): void {
    element.classList.remove('trace-fresh', 'trace-moved', 'trace-changed', 'trace-missing', 'trace-unknown');
    const key = normalizeEvidence(at);
    const item = key ? health?.byEvidence.get(key) : null;
    if (item && item.status !== 'fresh') element.classList.add(`trace-${item.status}`);
}

/**
 * 反向跳转的高亮：按证据串找到元素并闪一下，闪光颜色跟着元素自己的边框走
 * @param root 看图区 @param evidence 证据表 @param at 要高亮的那条证据
 * @returns 第一个命中的元素（调用方负责挪到视野中央）；没命中为 null
 */
function highlightEvidence(root: HTMLElement, evidence: EvidenceMap, at: string): Element | null {
    for (const lit of root.querySelectorAll('.trace-focus')) lit.classList.remove('trace-focus');
    /* 读一次布局让「摘类」落地：同一件连点两次，动画也得重新播一遍 */
    void root.getBoundingClientRect();
    let first: Element | null = null;
    for (const selector of [...NODE_MARKS, ...EDGE_MARKS, 'text.messageText', 'text[data-edge]']) {
        for (const element of root.querySelectorAll(selector)) {
            const hit = evidenceAt(element, evidence);
            if (!hit || !sameEvidence(hit, at)) continue;
            const color = flashColorOf(element);
            if (color) (element as SVGElement).style.setProperty('--trace-flash', color);
            else (element as SVGElement).style.removeProperty('--trace-flash');
            element.classList.add('trace-focus');
            first ??= element;
        }
    }
    return first;
}

/**
 * 闪光颜色：优先描边（边框）色，没有可见描边才用填充色
 * @param element 命中的元素（组、线或文字）
 * @returns 能用作颜色的值；两样都没有（或填充是渐变）为 null（走默认的粉）
 */
function flashColorOf(element: Element): string | null {
    const parts = [element, ...element.querySelectorAll('rect, circle, ellipse, polygon, polyline, path, line')];
    for (const part of parts) {
        const style = getComputedStyle(part);
        if (!(Number.parseFloat(style.strokeWidth) > 0)) continue;
        const stroke = paintColor(style.stroke);
        if (stroke) return stroke;
    }
    for (const part of parts) {
        const fill = paintColor(getComputedStyle(part).fill);
        if (fill) return fill;
    }
    return null;
}

/** @param value 计算后的 paint 值 @returns 能当颜色用的那一份；none / 透明 / 渐变引用为 null */
function paintColor(value: string): string | null {
    const text = value.trim();
    if (!text || text === 'none' || text.startsWith('url(')) return null;
    if (text === 'transparent' || /^rgba\([^)]*,\s*0(?:\.0*)?\s*\)$/i.test(text)) return null;
    return text;
}

/** @param a 证据串 @param b 证据串 @returns 是不是同一段（单行区间与显式 -n-n、斜杠写法都算同一段） */
function sameEvidence(a: string, b: string): boolean {
    const left = normalizeEvidence(a), right = normalizeEvidence(b);
    return left !== null && left === right;
}

/** @param at 证据串 @returns 规范写法 path:start-end（正斜杠）；认不出为 null */
function normalizeEvidence(at: string): string | null {
    const m = /^(.+?):(\d+)(?:-(\d+))?$/.exec(at.trim());
    return m ? `${m[1]!.replace(/\\/g, '/')}:${m[2]}-${m[3] ?? m[2]}` : null;
}

/**
 * svg 自身的宽高：优先 viewBox（缩放走布局尺寸，宽高属性只管天然尺寸），其次 width/height 属性
 * @param svg 图里的那只 svg
 * @returns 未缩放时的宽高
 */
function naturalSize(svg: SVGSVGElement): { w: number; h: number } {
    const box = svg.viewBox?.baseVal;
    if (box && box.width > 0 && box.height > 0) return { w: box.width, h: box.height };
    const w = svg.width?.baseVal?.value || 0;
    const h = svg.height?.baseVal?.value || 0;
    return { w: w || 640, h: h || 480 };
}

/** @param a 证据里的路径 @param b 另一条路径 @returns 是不是同一个文件（大小写与斜杠都不挑） */
function sameTracePath(a: string, b: string): boolean {
    return a.replace(/\\/g, '/').toLowerCase() === b.replace(/\\/g, '/').toLowerCase();
}

/** 状态的中文短名 */
const STATUS_OF: Record<TraceHealth['status'], string> = {
    fresh: '新鲜', moved: '位移', changed: '变了', missing: '失效', unknown: '未知',
};

/** @param counts 各状态条数 @returns 只列非零的，全新鲜给一句「全部新鲜」 */
function countsText(counts: TraceReport['counts']): string {
    return (['moved', 'changed', 'missing', 'unknown'] as const)
        .filter(status => counts[status] > 0)
        .map(status => `${STATUS_OF[status]} ${counts[status]}`)
        .join('，') || '全部新鲜';
}

/** @param item 一条体检结果 @returns 清单里那行补充说明 */
function healthNote(item: TraceHealth): string {
    if (item.status === 'moved') return `→ ${item.trace.path}:${item.start}-${item.end}`;
    if (item.status === 'changed') return `符号在第 ${item.start} 行，内容对不上`;
    return item.note;
}

/**
 * 给一条线垫命中带：只拷标签与属性（d / 两头坐标 / data-id 都跟着走），
 * 换一身透明粗描边——点带子与点线本体折到同一段证据
 * @param edge 线本体 @returns 无
 */
function padHit(edge: Element): void {
    const band = edge.cloneNode(false) as SVGElement;
    band.classList.remove('jumpable');
    band.classList.add('jump-hit');
    /* 走行内样式而不是属性：旧版产物的样式表按类上色，属性描边压不过它，带子会现形 */
    band.style.setProperty('fill', 'none');
    band.style.setProperty('stroke', 'transparent');   // 透明也算已描，pointer-events:stroke 才吃得到
    band.style.setProperty('stroke-width', '12px');
    band.style.setProperty('pointer-events', 'stroke');
    edge.before(band);
}

/**
 * 旧图源只校验一次；证据从原文提取，保留清洗时丢弃的字段
 * @param input 信封里的原始源
 * @returns 补画用的 spec、导出问题数与点跳证据
 */
function checkSource(input: unknown) {
    try {
        const result = validation(input);
        const spec = result.spec;
        return { spec, count: input === null ? null : issuesOf(result), evidence: spec && buildEvidence(spec.kind, input) };
    } catch {
        return { spec: null, count: null, evidence: null };
    }
}

/**
 * 按图种把源 JSON 里的 evidence 收成表：六族各收各的键
 * @param kind 图种（class / sequence / usecase / activity / flow / er）@param input 源 JSON
 * @returns 证据表（一族都没收着就是空表，图上全部点不动）
 */
function buildEvidence(kind: string, input: unknown): EvidenceMap | null {
    if (typeof input !== 'object' || !input || !('kind' in input)) return null;
    const map: EvidenceMap = { nodes: new Map(), labels: new Map(), edges: new Map(), edgeSeq: [] };
    if (kind === 'class') collectClassEvidence(input, map);
    else if (kind === 'sequence') collectSequenceEvidence(input, map);
    else if (kind === 'usecase') collectUseCaseEvidence(input, map);
    else if (kind === 'er') collectErEvidence(input, map);
    else if (kind === 'activity' || kind === 'flow') collectFlowEvidence(input, map);
    return map;
}

/** 类图：节点 id 与类名都记一把（新图按 id、老图按名字），关系两头同两套钥匙 */
function collectClassEvidence(input: Record<string, unknown>, map: EvidenceMap): void {
    const nameOf = new Map<string, string>();
    for (const item of asArray(input.classes)) {
        const id = String(item.id ?? item.name ?? '');
        const name = String(item.name ?? '');
        addNodeEvidence(map, id, name || id, item);
        if (name && name !== id) addNodeEvidence(map, name, name, item);
        nameOf.set(id, name);
    }
    for (const item of asArray(input.relations)) {
        const from = String(item.from ?? ''), to = String(item.to ?? '');
        addEdgeEvidence(map, from, to, item);
        const fromName = nameOf.get(from) ?? from, toName = nameOf.get(to) ?? to;
        if (fromName !== from || toName !== to) addEdgeEvidence(map, fromName, toName, item, false);
    }
}

/** 顺序图：参与者按标签认，消息按两头的标签认（片段里的 messages 一层层摊平） */
function collectSequenceEvidence(input: Record<string, unknown>, map: EvidenceMap): void {
    for (const item of asArray(input.participants)) {
        const label = String(item.label ?? '');
        addNodeEvidence(map, label, label, item);
    }
    /** 摊平这一步的 messages：片段只管自己那几个 sections，一层层往下收 @param steps 这一步的动作表 */
    const walk = (steps: Record<string, unknown>[]): void => {
        for (const step of steps) {
            if (step.step === 'message') {
                addEdgeEvidence(map, String(step.from ?? ''), String(step.to ?? ''), step);
                continue;
            }
            for (const section of asArray(step.sections)) walk(asArray(section.steps));
        }
    };
    walk(asArray(input.steps));
}

/** 用例图：图上仍按 A1/U1 那套编号认，源里的节点 id 与标签都换成这枚编号（关系上才带得了证据） */
function collectUseCaseEvidence(input: Record<string, unknown>, map: EvidenceMap): void {
    const renderIdOf = new Map<string, string>();
    /* 名单项可能是裸标签，也可能是 {id, label, evidence}：按原数组的下标编号，重名也各有各的号 */
    const list = (v: unknown): unknown[] => Array.isArray(v) ? v : [];
    list(input.actors).forEach((item, i) => {
        const label = labelOf(item), renderId = `A${i + 1}`;
        if (typeof item === 'object' && item !== null && typeof (item as { id?: unknown }).id === 'string')
            renderIdOf.set((item as { id: string }).id, renderId);
        renderIdOf.set(label, renderId);
        addNodeEvidence(map, renderId, label, item);
    });
    list(input.useCases).forEach((item, i) => {
        const label = labelOf(item), renderId = `U${i + 1}`;
        if (typeof item === 'object' && item !== null && typeof (item as { id?: unknown }).id === 'string')
            renderIdOf.set((item as { id: string }).id, renderId);
        renderIdOf.set(label, renderId);
        addNodeEvidence(map, renderId, label, item);
    });
    for (const item of asArray(input.relations)) {
        const from = labelOf(item.from), to = labelOf(item.to);
        addEdgeEvidence(map, renderIdOf.get(from) ?? from, renderIdOf.get(to) ?? to, item);
    }
}

/**
 * 活动图与流程图：成品图把节点按数组序编成了 n1..nN，图上认的就是这个号——
 * 所以 id 与号两把钥匙都记一份；连线按编号后的两头认（图上文字作退路）
 */
function collectFlowEvidence(input: Record<string, unknown>, map: EvidenceMap): void {
    const numbered = new Map<string, string>();
    asArray(input.nodes).forEach((item, i) => {
        const id = String(item.id ?? ''), alias = `n${i + 1}`, text = String(item.text ?? '');
        addNodeEvidence(map, id, text, item);
        addNodeEvidence(map, alias, text, item);
        numbered.set(id, alias);
    });
    for (const item of asArray(input.edges)) {
        const from = String(item.from ?? ''), to = String(item.to ?? '');
        addEdgeEvidence(map, from, to, item);
        addEdgeEvidence(map, numbered.get(from) ?? from, numbered.get(to) ?? to, item, false);
    }
}

/** ER 图：实体按 E1 那套认，关系的证据同时挂到菱形自己与它那两条线上 */
function collectErEvidence(input: Record<string, unknown>, map: EvidenceMap): void {
    const idOf = new Map<string, string>();
    asArray(input.entities).forEach((item, i) => {
        const label = String(item.label ?? '');
        idOf.set(label, `E${i + 1}`);
        addNodeEvidence(map, `E${i + 1}`, label, item);
    });
    asArray(input.relations).forEach((item, i) => {
        const at = evidenceOf(item);
        if (at === null) return;
        map.nodes.set(`R${i + 1}`, at);
        const [from, to] = Array.isArray(item.entities) ? item.entities.map(end => String(end)) : [];
        const fromId = from ? idOf.get(from) : undefined, toId = to ? idOf.get(to) : undefined;
        if (fromId) map.edges.set(`${fromId}->R${i + 1}`, at);
        if (toId) map.edges.set(`R${i + 1}->${toId}`, at);
    });
}

/**
 * 记一颗元素的证据：DOM 认名字，名字认不出时再用图上文字对
 * @param map 证据表 @param key DOM 上认的名字 @param label 图上文字 @param item 源 JSON 里的那一件
 */
function addNodeEvidence(map: EvidenceMap, key: string, label: string, item: unknown): void {
    const at = evidenceOf(item);
    if (!at || !key) return;
    map.nodes.set(key, at);
    if (label) map.labels.set(label, at);
}

/**
 * 记一条关系的证据：两头名字拼成 "from->to"；落笔顺序也记一份（线上没有记号的图种按它对）
 * @param map 证据表 @param from 起点名字 @param to 终点名字 @param item 源 JSON 里的那一件
 * @param recordSeq 是否占一个落笔序号（同一条线记第二把钥匙时传 false）
 */
function addEdgeEvidence(map: EvidenceMap, from: string, to: string, item: unknown, recordSeq = true): void {
    const at = evidenceOf(item);
    if (recordSeq) map.edgeSeq.push(at ?? '');
    if (at && from && to) map.edges.set(`${from}->${to}`, at);
}

/** @param item 源 JSON 里的一个元素/关系 @returns 它的 evidence（没有或不是非空字符串就是 null） */
function evidenceOf(item: unknown): string | null {
    if (typeof item !== 'object' || item === null) return null;
    const at = (item as { evidence?: unknown }).evidence;
    return typeof at === 'string' && at.trim() !== '' ? at : null;
}

/** @param item 名单项 @returns 它的名字：字符串原样，对象取 label / name / text */
function labelOf(item: unknown): string {
    if (typeof item === 'string') return item;
    if (typeof item !== 'object' || item === null) return '';
    const one = item as Record<string, unknown>;
    const name = one.label ?? one.name ?? one.text;
    return typeof name === 'string' ? name : '';
}

/** @param v 可能是数组的值 @returns 当数组用（不是数组给空） */
function asArray(v: unknown): Record<string, unknown>[] {
    return Array.isArray(v) ? v.filter(x => typeof x === 'object' && x !== null) as Record<string, unknown>[] : [];
}

/**
 * 导出：svg 直接落管线交出的那份图（织好样式、带着内在尺寸）；png / webp 拿同一份 SVG
 * 走管线的画布重栅格化。用户选个落点存过去（Rust 命令落盘，
 * 不受 fs 插件的写范围约束——导到哪儿是用户的事）
 * @param entry 那张图 @param shot 当下读出来的那张（loading/gone 时无事可导） @param format 要哪种
 */
async function exportShot(entry: DiagramEntry, shot: ShotState, format: ExportFormat): Promise<void> {
    if (shot.state !== 'ok') return flash('图还没读出来，稍等一下再导', 'error');
    const dialog = tauri()?.dialog;
    if (!dialog) return flash(`这个环境出不了 ${format.toUpperCase()}（没有保存对话框）`, 'error');
    const target = await dialog.save({ defaultPath: `${entry.name}.${format}` });
    if (!target) return;
    try {
        const bytes = format === 'svg'
            ? Array.from(new TextEncoder().encode(shot.svg))
            : await rasterBytes(shot.svg, format);
        await shellInvoke('save_file', { path: target, bytes });
        flash(`已导出 ${target}`, 'ok');
    } catch (err) {
        flash(`导出失败：${err instanceof Error ? err.message : String(err)}`, 'error');
    }
}

/**
 * 重栅格化交出的 base64 转成字节数组（invoke 走 JSON，Uint8Array 会折成对象，Rust 那边收不了）
 * @param svg 织好样式的 SVG 原文 @param format png / webp
 * @returns 可直接交给 save_file 的字节
 */
async function rasterBytes(svg: string, format: RasterFormat): Promise<number[]> {
    const { rasterizeSvgAs } = await import('../umlTool/render.ts');
    const { base64 } = await rasterizeSvgAs(svg, format);
    const bin = atob(base64);
    const bytes = new Array<number>(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
}

/** @param kind 图种 @returns 有对应转换器的四族图（顺序 / 活动 / 用例 / 类）才为 true——导出下拉据此决定要不要摆这一项 */
function canOom(kind: string): boolean {
    return kind === 'sequence' || kind === 'activity' || kind === 'usecase' || kind === 'class';
}

/**
 * 转 OOM：转换与保存交给导出模块，回执拿回来只负责说一声
 * @param entry 那张顺序图 / 活动图 / 用例图 / 类图
 */
async function exportOom(entry: DiagramEntry): Promise<void> {
    const out = await oomOf(entry).catch(err => ({ ok: false, message: `写 OOM 失败：${err instanceof Error ? err.message : String(err)}` }));
    if (out.message) flash(out.message, out.ok ? 'ok' : 'error');
}

/**
 * 导出代码：读这份 .xiao 的类图源，按关系落法生成 TypeScript / JavaScript 骨架，
 * 用户选个落点存过去（默认与 .xiao 同名并排，只换后缀）
 * @param entry 那张类图 @param language ts / js
 */
async function exportCode(entry: DiagramEntry, language: CodeLanguage): Promise<void> {
    const dialog = tauri()?.dialog;
    if (!dialog) return flash(`这个环境出不了 ${language.toUpperCase()}（没有保存对话框）`, 'error');
    const envelope = await XiaoFile.open(entry.path).then(file => file.content).catch(err => {
        flash(`读源失败：${err instanceof Error ? err.message : String(err)}`, 'error');
        return null;
    });
    if (!envelope) return;
    /* 源生成不了就说清楚，别落半份文件 */
    const { spec, error } = validation(envelope.input);
    if (spec?.kind !== 'class') return flash(`生成不了 ${language.toUpperCase()}：${error[0]?.info ?? '源不是一张合法的类图'}`, 'error');
    const code = codeFromClassSpec(spec, envelope.meta.title || entry.title, language);
    const target = await dialog.save({ defaultPath: entry.path.replace(/\.xiao$/i, `.${language}`) });
    if (!target) return;
    try {
        await shellInvoke('save_file', { path: target, bytes: Array.from(new TextEncoder().encode(code)) });
        flash(`已导出 ${target}`, 'ok');
    } catch (err) {
        flash(`写代码失败：${err instanceof Error ? err.message : String(err)}`, 'error');
    }
}

/* ---------------- 源栏的开合与宽窄（只记两个数，不涉及任何图数据） ---------------- */

/** 源栏开不开记在这 */
const SOURCE_KEY = 'xiao.viewer.source';

/** 源栏多宽记在这 */
const SOURCE_WIDTH_KEY = 'xiao.viewer.source.width';

/**
 * 把源栏宽度夹到能用的范围：自身不小于 240、不大于 720，并给画布留至少 280
 * @param width 想设的宽 @param bodyWidth 画布与源栏那一行的整宽
 * @returns 夹过的宽
 */
function clampSourceWidth(width: number, bodyWidth: number): number {
    const max = Math.max(SOURCE_MIN, Math.min(SOURCE_MAX, bodyWidth - 280));
    return Math.round(Math.min(Math.max(width, SOURCE_MIN), max));
}

/**
 * @returns 上次源栏是不是开着；读不到（隐私模式会抛）就当开着
 */
function readSourceOpen(): boolean {
    try { return localStorage.getItem(SOURCE_KEY) !== '0'; } catch { return true; }
}

/**
 * @param open 这一次开着与否
 * @returns 无；写不进去就算了
 */
function rememberSourceOpen(open: boolean): void {
    try { localStorage.setItem(SOURCE_KEY, open ? '1' : '0'); } catch { /* 记不住就算了 */ }
}

/**
 * @returns 上次源栏多宽；读不到或不合法就给默认
 */
function readSourceWidth(): number {
    try {
        const saved = Number(localStorage.getItem(SOURCE_WIDTH_KEY));
        return Number.isFinite(saved) && saved > 0 ? clampSourceWidth(saved, Number.POSITIVE_INFINITY) : SOURCE_WIDTH;
    } catch {
        return SOURCE_WIDTH;
    }
}

/**
 * @param width 这一刻的宽
 * @returns 无；写不进去就算了
 */
function rememberSourceWidth(width: number): void {
    try { localStorage.setItem(SOURCE_WIDTH_KEY, String(width)); } catch { /* 记不住就算了 */ }
}
