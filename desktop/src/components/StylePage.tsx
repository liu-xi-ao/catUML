/*
 * 样式页（设置里六种图各进一页）：左边参考图（点图上的元素认角色，hover 描边与字加粗），
 * 右边是纵向目录——每种角色一行，点开展开它的可调项（颜色走色卡 + 十六进制、
 * 数字步进、字体与线型选单、渐变方式与终色），改过默认的角色带一个点标。改一笔立即重渲参考图，
 * 新图渲好**直接换上**（不落中间提示，画面不闪）。类图那页另带走线来路切换。
 * 选择即刻持久化并镜像到桥文件——Claude Code 画的图也用这套样式。
 */

import { useEffect, useRef, useState } from 'react';
import { renderDiagram } from '../umlTool/render.ts';
import { LAYERED_LAYOUT, SEQUENCE_OBJECTS } from '../umlTool/constants.ts';
import { roleOfElement } from '../umlTool/diagramStyles/styleApply.ts';
import { DASH_CHOICES, FONT_CHOICES, GRAD_DIRS, GRAD_RAYS, SHADOW_DIRS, rolesOf, defOf, laneModeOf } from '../umlTool/diagramStyles/styleDefs.ts';
import type { PropDef, RoleDef, StyleValues } from '../umlTool/diagramStyles/styleDefs.ts';
import { loadStyle, saveStyle, resetStyle, readRouting, readSeqObjMode, writeSeqObjMode, readUcLayout, writeUcLayout, ROUTING_KEY } from '../umlTool/styleStore.ts';
import { referenceInputOf } from '../umlTool/samples.ts';
import { DIAGRAM_KIND_NAMES } from '../umlTool/kinds.ts';
import type { DiagramKind } from '../umlTool/kinds.ts';

/** 悬停时加粗的两类记号：图形描边与文字字重 */
const HOVER_GRAPHIC = 'rect, circle, ellipse, polygon, polyline, line, path';
const HOVER_TEXT = 'text, tspan, foreignObject, foreignObject *';

/** 悬停加粗的落笔值：线宽至少 3px、原本更粗的按 1.5 倍长，粗线条也看得出这一档 */
const HOVER_STROKE_MIN = 3;
const HOVER_STROKE_SCALE = 1.5;
const HOVER_FONT_WEIGHT = '700';
/** 类图关系线的命中带：连线本体只有 1px，垫一条同形的透明宽描边把够得着的范围放宽（与查看器同档） */
const EDGE_HIT_W = 12;
/** 命中带的记号：不是角色，指针落上去按它底下那条真线算 */
const HIT_BAND = 'xiao-rel-hit';

/** 悬停前那一笔的原样：撤销时逐条还回去（空值 = 原本没有这条声明） */
type SavedInk = { element: Element & { style: CSSStyleDeclaration }; prop: string; value: string; priority: string };

/**
 * @param kind 哪种图的样式页
 * @param onBack ‹ 返回：回设置页
 * @returns 样式页
 */
export function StylePage({ kind, onBack }: { kind: DiagramKind; onBack: () => void }): React.JSX.Element {
    const [values, setValues] = useState<StyleValues>(() => loadStyle(kind));
    const [role, setRole] = useState<string | null>(null);
    const [svg, setSvg] = useState<string | null>(null);
    const [routing, setRouting] = useState(readRouting());
    const [ucLayout, setUcLayout] = useState<'stress' | 'bands'>(readUcLayout());
    const [seqObjMode, setSeqObjMode] = useState<'box' | 'bce'>(readSeqObjMode());
    /* 悬停按「角色 + 所在节点组 + 关系号」记状态，不按单件元素：同一角色可能落在好几件元素上
       （类框与内部分隔线、关系线的躯干与两头），按元素记会在它们之间来回切换、每切一次重加宽一次 */
    const hoveredRole = useRef<{ name: string; scope: Element; rel: string | null } | null>(null);
    const savedInk = useRef<SavedInk[]>([]);
    /* 每件元素的原始线宽：加粗带过渡，回落途中取 computed 会读到中间值，拿它再放大就越滚越宽 */
    const baseStroke = useRef(new WeakMap<Element, number>());
    const canvasRef = useRef<HTMLDivElement | null>(null);

    /* 参考图与新图走同一管道，切换布局时只展示最新一次结果。 */
    useEffect(() => {
        const reference = referenceInputOf(kind);
        if (!reference) {
            setSvg('<p>渲染失败：没有这个图种的参考图</p>');
            return;
        }
        let active = true;
        void renderDiagram(reference, { style: values, routing, ucLayout }).then(
            out => { if (active) setSvg(out.svg); },
            err => { if (active) setSvg(`<p>渲染失败：${String(err)}</p>`); },
        );
        return () => { active = false; };
    }, [kind, values, routing, ucLayout, seqObjMode]);

    /* 类图的关系线垫命中带：在每颗新图换上来之后、按真线克隆一条透明的宽描边插在它前面。
       带子不画东西也不带角色，指针落上去时按底下那条线认角色（见 edgeTarget） */
    useEffect(() => {
        const root = canvasRef.current;
        if (!root || kind !== 'class') return;
        for (const line of root.querySelectorAll<SVGPathElement>('path[class*="xiao-rel-"][class*="-line"]')) {
            if (line.previousElementSibling?.classList.contains(HIT_BAND)) continue;
            const band = line.cloneNode(false) as SVGElement;
            band.removeAttribute('style');
            band.removeAttribute('data-rel');   // 带子不参与按关系号归组，指针落上去先折回真线
            band.setAttribute('class', HIT_BAND);
            band.style.setProperty('fill', 'none');
            band.style.setProperty('stroke', 'transparent');   // 透明也算已描，pointer-events:stroke 才吃得到
            band.style.setProperty('stroke-width', `${EDGE_HIT_W}px`);
            band.style.setProperty('pointer-events', 'stroke');
            line.before(band);
        }
    }, [kind, svg]);

    /**
     * 悬停收笔：把刚才盖上的那几笔逐条换回原样
     * @returns 无
     */
    function restoreHoverInk(): void {
        for (const { element, prop, value, priority } of savedInk.current)
            element.style.setProperty(prop, value, priority);
        savedInk.current = [];
    }

    /**
     * 往一颗元素上盖一笔加粗，先记下它原来的声明——顺序图的线宽是行内 !important，样式表压不过，撤销只能靠还原
     * @param element 目标元素 @param prop 属性 @param value 加粗值
     * @returns 无
     */
    function inkElement(element: Element, prop: string, value: string): void {
        const styled = element as SavedInk['element'];
        if (!styled.style) return;
        savedInk.current.push({
            element: styled, prop, value: styled.style.getPropertyValue(prop), priority: styled.style.getPropertyPriority(prop),
        });
        styled.style.setProperty(prop, value, 'important');
    }

    /**
     * 悬停加粗到几：按这颗图形第一次悬停时的线宽算，至少 3px、更粗的按倍数长
     * @param element 图形元素
     * @returns 加粗后的线宽
     */
    function hoverWidth(element: Element): string {
        let base = baseStroke.current.get(element);
        if (base === undefined) {
            base = Number.parseFloat(getComputedStyle(element).strokeWidth) || 0;
            baseStroke.current.set(element, base);
        }
        return `${Math.max(HOVER_STROKE_MIN, Math.round(base * HOVER_STROKE_SCALE * 100) / 100)}px`;
    }

    /**
     * 指针落点折到真线：命中带本身不带角色，认角色与加粗都按它底下那条线（带子生成时紧插在线前面）
     * @param target 事件目标
     * @returns 真线；不是命中带就原样返回
     */
    function edgeTarget(target: EventTarget | null): Element | null {
        if (!(target instanceof Element)) return null;
        return target.closest(`.${HIT_BAND}`)?.nextElementSibling ?? target;
    }

    /**
     * 参考图的悬停反馈：命中哪个角色，就把这个角色的所有元素一起加粗——线加宽、框里的字加粗一档
     * （底色不算）。只认「命中/未命中」两态：同一个角色内换元素不算重进，不重新落笔
     * @param target 指针此刻落到（或移出后接力）的元素
     * @returns 无
     */
    function hoverRole(target: EventTarget | null): void {
        const hit = target instanceof Element ? target.closest('[class*="xiao-st-"]') : null;
        const name = hit && !hit.classList.contains('xiao-st-bg')
            ? /xiao-st-([a-z-]+)/.exec(hit.getAttribute('class') ?? '')?.[1] ?? null : null;
        const rel = hit?.getAttribute('data-rel') ?? null;
        /* 一件图形可能拆成几笔：类框的边框与内部分隔线同属一个节点组；关系线拆成躯干与两头
           （菱形/三角），三件同吃一个 data-rel，按关系号归成一颗图形。悬停哪一笔都一起亮 */
        const scope = hit && name !== null
            ? rel !== null ? hit.closest('svg') ?? hit : hit.closest('g.node, g[data-node], g[data-class]') ?? hit
            : null;
        const current = hoveredRole.current;
        if (name === (current?.name ?? null) && scope === (current?.scope ?? null) && rel === (current?.rel ?? null)) return;
        restoreHoverInk();
        hoveredRole.current = null;
        if (name === null || !scope) return;
        hoveredRole.current = { name, scope, rel };

        const members = rel !== null
            ? [...scope.querySelectorAll(`[data-rel="${rel}"]:not(.${HIT_BAND})`)]
            : [...scope.querySelectorAll(`[class~="xiao-st-${name}"]`)];
        if (rel === null && scope.classList.contains(`xiao-st-${name}`)) members.unshift(scope);
        /* 别的角色可能嵌在这个角色的元素里（接口的球与柄住在文字组里）：只收归本角色的，
           不然悬浮文字会把球与柄也一起加粗 */
        const owns = (element: Element): boolean => {
            const own = /xiao-st-([a-z-]+)/.exec(element.getAttribute('class') ?? '')?.[1];
            return own === undefined || own === name;
        };
        const graphics = new Set<Element>(), texts = new Set<Element>();
        for (const member of members) {
            member.querySelectorAll(HOVER_GRAPHIC).forEach(element => { if (owns(element)) graphics.add(element); });
            member.querySelectorAll(HOVER_TEXT).forEach(element => { if (owns(element)) texts.add(element); });
            if (member.matches(HOVER_GRAPHIC)) graphics.add(member);
            if (member.matches('text, tspan, foreignObject')) texts.add(member);
        }
        for (const element of graphics) inkElement(element, 'stroke-width', hoverWidth(element));
        for (const element of texts) inkElement(element, 'font-weight', HOVER_FONT_WEIGHT);
    }

    /** @param key 属性键 @param value 新值 @returns 无（记进改值表并落盘） */
    function change(key: string, value: string | number): void {
        const next = { ...values, [role!]: { ...values[role!], [key]: value } };
        setValues(next);
        saveStyle(kind, next);
    }

    /** 一个角色此刻的渐变方式：终色要开了渐变才摆、角度要选了自定义档才摆，不摆假起止色 */
    function gradDirOf(entryRole: string): string {
        return String(values[entryRole]?.fillDir ?? defOf(kind, entryRole, 'fillDir') ?? 'none');
    }

    /** 一行可调项当下摆不摆：角度只在自定义角度档、终色只在开了渐变、半径只在两式辐射档（线性没有边界可糊） */
    function propHidden(key: string, entryRole: string): boolean {
        /* 条子的边框关了，下面两件（颜色、粗细）无处着落，一并收起 */
        if (entryRole === 'fork' && (key === 'stroke' || key === 'strokeWidth'))
            return Number(values.fork?.border ?? 0) === 0;
        if (key === 'fill2') return gradDirOf(entryRole) === 'none';
        if (key === 'fillDeg') return gradDirOf(entryRole) !== 'deg';
        if (key === 'fillRadius') return !['radial', 'xray'].includes(gradDirOf(entryRole));
        if (key === 'fillDark') return laneModeOf(values) !== 'alternating';
        return false;
    }

    /** 泳道底浅道那件的标签跟档位走：交替档叫「浅道填充」（旁边还摆着深道那件），统一档独一件就叫「填充」 */
    function laneFillLabel(prop: PropDef, entryRole: string): PropDef {
        if (entryRole !== 'lane-body' || prop.key !== 'fill') return prop;
        return laneModeOf(values) === 'uniform' ? { ...prop, label: '填充' } : prop;
    }

    /** 这一个角色回默认；@returns 无 */
    function resetRole(): void {
        const next = { ...values };
        delete next[role!];
        setValues(next);
        saveStyle(kind, next);
    }

    /** 全部回默认；@returns 无 */
    function resetAll(): void {
        resetStyle(kind);
        setValues({});
    }

    /** 切走线来路（只类图有）：改全局常量、记住、触发重渲 */
    function pickRouting(next: 'elk' | 'own'): void {
        LAYERED_LAYOUT.routing = next;
        try { localStorage.setItem(ROUTING_KEY, next); } catch { /* 记不住就只管这一场 */ }
        setRouting(next);
    }

    /** 切用例图布局（力导向｜边框型）：记住（真图跟着走）、触发重渲 */
    function pickUcLayout(next: 'stress' | 'bands'): void {
        writeUcLayout(next);
        setUcLayout(next);
    }

    /** 切顺序图对象呈现档（对象框｜BCE 图标）：改全局常量（真图跟着走）、记住、触发重渲 */
    function pickSeqObjMode(next: 'box' | 'bce'): void {
        SEQUENCE_OBJECTS.bce = next === 'bce';
        writeSeqObjMode(next);
        setSeqObjMode(next);
    }

    /** @param entryRole 角色 @returns 这一行此刻摆不摆：系统边界框只有边框型那档才画得出来 */
    function roleHidden(entryRole: string): boolean {
        return entryRole === 'uc-frame' && ucLayout !== 'bands';
    }

    /** @param entry 角色定义 @returns 这一行算不算改过默认：只数这角色眼下还开着的项，撤掉的角色（如边界框的阴影）不算 */
    function roleDirty(entry: RoleDef): boolean {
        return entry.props.some(prop => values[entry.role]?.[prop.key] !== undefined);
    }

    return (
        <section className="settings-page style-page">
            <div className="settings-head">
                <button type="button" className="btn" onClick={onBack}>‹ 返回</button>
                <h2>{DIAGRAM_KIND_NAMES[kind]}样式自定义</h2>
            </div>

            <div className="style-body">
                {/* 左：参考图。点哪个元素认哪种角色（认领时打的 xiao-st- 类名就是凭据） */}
                <div
                    className="style-canvas"
                    ref={canvasRef}
                    onClick={event => setRole(roleOfElement(edgeTarget(event.target)))}
                    onMouseOver={event => hoverRole(edgeTarget(event.target))}
                    onMouseOut={event => hoverRole(edgeTarget(event.relatedTarget))}
                    dangerouslySetInnerHTML={{ __html: svg ?? '<p class="viewer-hint">在渲…</p>' }}
                />
                {/* 右：纵向目录。类图的走线器类型、用例图的布局档也在这一栏（头一件），点一行展开那一角色的可调项 */}
                <aside className="style-panel">
                    {kind === 'class' && (
                        <div className="style-routing">
                            <p className="folder-head">布线型</p>
                            <div className="seg">
                                <button type="button" className={`seg-btn${routing === 'elk' ? ' seg-on' : ''}`} onClick={() => pickRouting('elk')}>正交型</button>
                                <button type="button" className={`seg-btn${routing === 'own' ? ' seg-on' : ''}`} onClick={() => pickRouting('own')}>八向型</button>
                            </div>
                        </div>
                    )}
                    {kind === 'usecase' && (
                        <div className="style-routing">
                            <p className="folder-head">布局</p>
                            <div className="seg">
                                <button type="button" className={`seg-btn${ucLayout === 'stress' ? ' seg-on' : ''}`} onClick={() => pickUcLayout('stress')}>力导向</button>
                                <button type="button" className={`seg-btn${ucLayout === 'bands' ? ' seg-on' : ''}`} onClick={() => pickUcLayout('bands')}>边框型</button>
                            </div>
                        </div>
                    )}
                    <p className="settings-note">点左图的元素，或点下面某一行展开</p>
                    {rolesOf(kind).filter(entry => !roleHidden(entry.role)).map(entry => {
                        const open = entry.role === role;
                        const dirty = roleDirty(entry);
                        return (
                            <div key={entry.role} className={`style-item${open ? ' style-item-open' : ''}`}>
                                <button type="button" className="style-item-head" onClick={() => setRole(open ? null : entry.role)}>
                                    <span className="style-caret">{open ? '▾' : '▸'}</span>
                                    <span className="style-item-name">{entry.label}</span>
                                    {dirty && <span className="style-dirty" title="改过默认">●</span>}
                                </button>
                                {open && (
                                    <div className="style-item-body">
                                        {kind === 'sequence' && entry.role === 'objbox' && (
                                            <>
                                                <div className="seg style-item-seg">
                                                    <button type="button" className={`seg-btn${seqObjMode === 'box' ? ' seg-on' : ''}`} onClick={() => pickSeqObjMode('box')}>对象框</button>
                                                    <button type="button" className={`seg-btn${seqObjMode === 'bce' ? ' seg-on' : ''}`} onClick={() => pickSeqObjMode('bce')}>BCE 图标样式</button>
                                                </div>
                                            </>
                                        )}
                                        {kind === 'activity' && entry.role === 'lane-body' && (
                                            <div className="seg style-item-seg">
                                                <button type="button" className={`seg-btn${laneModeOf(values) === 'uniform' ? ' seg-on' : ''}`} onClick={() => change('mode', 'uniform')}>统一</button>
                                                <button type="button" className={`seg-btn${laneModeOf(values) === 'alternating' ? ' seg-on' : ''}`} onClick={() => change('mode', 'alternating')}>交替</button>
                                            </div>
                                        )}
                                        {entry.props.map(prop => (propHidden(prop.key, entry.role) ? null : (
                                            <PropRow key={prop.key} prop={laneFillLabel(prop, entry.role)} def={defOf(kind, entry.role, prop.key) ?? prop.def} value={values[entry.role]?.[prop.key]} onChange={v => change(prop.key, v)} />
                                        )))}
                                        {dirty && (
                                            <div className="style-actions">
                                                <button type="button" className="btn" onClick={resetRole}>重置为默认</button>
                                            </div>
                                        )}
                                    </div>
                                )}
                            </div>
                        );
                    })}
                    <div className="style-actions style-foot-actions">
                        <button type="button" className="btn" onClick={resetAll}>全部回默认</button>
                    </div>
                </aside>
            </div>
        </section>
    );
}

/**
 * 一行可调项：按属性类型出控件
 * @param prop 属性定义 @param def 展示用的缺省（「对象」那两色按档取，见 styleDefs 的 defOf）
 * @param value 当前值（缺省为 undefined → 控件显示默认） @param onChange 改动回调
 * @returns 那一行
 */
function PropRow({ prop, def, value, onChange }: { prop: PropDef; def?: string | number; value: string | number | undefined; onChange: (v: string | number) => void }): React.JSX.Element {
    const shown = value ?? def ?? prop.def;
    return (
        <label className="style-row">
            <span className="style-label">{prop.label}</span>
            {prop.type === 'color' && <>
                <input type="color" value={String(shown)} onChange={e => onChange(e.target.value)} />
                <input
                    className="style-hex"
                    value={String(shown)}
                    spellCheck={false}
                    onChange={e => { if (/^#[0-9a-fA-F]{6}$/.test(e.target.value)) onChange(e.target.value.toLowerCase()); }}
                />
            </>}
            {prop.type === 'number' && <>
                <input
                    type="number" className="style-num" value={String(shown)}
                    min={prop.min} max={prop.max} step={prop.step}
                    onChange={e => { const n = Number(e.target.value); if (Number.isFinite(n) && n >= prop.min && n <= prop.max) onChange(n); }}
                />
                <span className="style-unit">{prop.unit}</span>
            </>}
            {prop.type === 'font' &&
                <select value={String(shown)} onChange={e => onChange(e.target.value)}>
                    {FONT_CHOICES.map(([name, css]) => <option key={css} value={css}>{name}</option>)}
                </select>}
            {prop.type === 'dash' &&
                <select value={String(shown)} onChange={e => onChange(e.target.value)}>
                    {DASH_CHOICES.map(([name, v]) => <option key={v} value={v}>{name}</option>)}
                </select>}
            {prop.type === 'gradDir' &&
                <select value={String(shown)} onChange={e => onChange(e.target.value)}>
                    <option value="none">无（纯色）</option>
                    <optgroup label="线性">
                        {GRAD_DIRS.map(([v, name]) => <option key={v} value={v}>{name}</option>)}
                        <option value="deg">自定义角度</option>
                    </optgroup>
                    <optgroup label="辐射">
                        {GRAD_RAYS.map(([v, name]) => <option key={v} value={v}>{name}</option>)}
                    </optgroup>
                </select>}
            {prop.type === 'bool' &&
                <select value={String(shown)} onChange={e => onChange(Number(e.target.value))}>
                    <option value="1">有</option>
                    <option value="0">无</option>
                </select>}
            {prop.type === 'shadowDir' &&
                <select value={String(shown)} onChange={e => onChange(e.target.value)}>
                    <option value="none">无（原地发光）</option>
                    {SHADOW_DIRS.map(([v, name]) => <option key={v} value={v}>{name}</option>)}
                </select>}
        </label>
    );
}
