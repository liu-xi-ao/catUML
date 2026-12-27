import { useRef, useState, useSyncExternalStore } from 'react';
/* 猫脸就是应用图标：src-tauri/icons 那几张由根目录 logo.png 生成，界面这边不另存一份 */
import catFace from '../../src-tauri/icons/64x64.png';
import type { DiagramEntry } from '../diagrams.ts';
import { diagrams, openDiagramFolder, removeDiagram, selectDiagram } from '../diagrams.ts';
import type { IssueTarget, ManualIssue } from '../umlTool/editor/manualCheck.ts';
import type { DiagramIssues } from '../umlTool/xiaoFile.ts';
import { DIAGRAM_KIND_NAMES, type DiagramKind } from '../umlTool/kinds.ts';
import { LeftRailToggle } from './LeftRailToggle.tsx';
import { RailScrollbar } from './RailScrollbar.tsx';

/*
 * 左栏：图库列表——Claude Code 每画一张新图就多一条，标题用图的标题，
 * 副标题是工作区（哪个项目画的）。× 删条目 = 删那份 .xiao（索引一起走），删前弹框问一句。
 * 顶栏左边那枚猫脸是新建（右下角挂个加号），右边那枚小胶囊收 / 展开整列；
 * 进手改区后左边换成「合规检查」那行字，小胶囊仍在原地。
 */

/**
 * 左栏：顶栏（新建 + 收起）、图库表；进手改区后整列换成合规检查的问题表
 * @param open 是否展开；收起后整列缩到 0 宽，只剩顶栏那颗小胶囊留在窗口边
 * @param onNewDiagram 点猫脸开贴源弹窗
 * @param issues 手改区这一轮的检查结果；null = 不在手改区，照旧列图库
 * @returns 左栏
 */
export function Sidebar({ open, onNewDiagram, issues }: {
    open: boolean; onNewDiagram: () => void; issues: ManualIssue[] | null;
}): React.JSX.Element {
    const state = useSyncExternalStore(diagrams.subscribe, diagrams.getSnapshot);
    /** 等着确认的那条：删图就是删盘上的文件，不能点了就动 */
    const [pending, setPending] = useState<DiagramEntry | null>(null);
    /** 图库列表本体：悬浮滚动条跟着它算位置 */
    const listRef = useRef<HTMLDivElement>(null);

    return (
        <aside className={`sidebar${open ? '' : ' sidebar-collapsed'}`}>
            {/* 内容单独一层：收起时的裁切只裁它，钮探在外层才不会被一并裁掉 */}
            <div className="sidebar-inner">
                <header className="sidebar-head">
                    {issues === null ? <NewDiagramButton onClick={onNewDiagram} /> : <IssueHead issues={issues} />}
                    <LeftRailToggle className="sidebar-fold" />
                </header>

                <div className="sessions-shell">
                    <div className={`sessions${issues === null ? ' sessions-gallery' : ''}`} ref={listRef}>
                        {issues === null
                            ? state.entries.map(entry => (
                                <DiagramTab key={entry.path} entry={entry} active={state.activePath === entry.path} onDelete={setPending} />
                            ))
                            : <IssueList issues={issues} />}
                    </div>
                    {/* 滚动条单独一层：不占列宽，条目左右那 2px 不会被它挤掉 */}
                    {issues === null && <RailScrollbar list={listRef} />}
                </div>
            </div>

            {/* 列里那颗跟着列一起淡出：收起后接手的是这一颗，钉在窗口左上角，鼠标不用满屏去找。
                手改区不归它管——那儿由「‹ 返回」那一排接手 */}
            {issues === null && <LeftRailToggle className="sidebar-fold-closed" onlyWhenClosed />}

            {pending && (
                <DeleteDialog
                    entry={pending}
                    onCancel={() => setPending(null)}
                    onConfirm={() => {
                        void removeDiagram(pending.path);
                        setPending(null);
                    }}
                />
            )}
        </aside>
    );
}

/**
 * 新建钮：一枚小猫脸（应用图标），右下角挂个加号；两样图形都不进读屏，名字照 title 念
 * @param onClick 开贴源弹窗
 * @returns 按钮
 */
function NewDiagramButton({ onClick }: { onClick: () => void }): React.JSX.Element {
    return (
        <button type="button" className="btn-new" title="新建UML图" aria-label="新建UML图" onClick={onClick}>
            <img className="btn-new-face" src={catFace} alt="" />
            <span className="btn-new-plus" aria-hidden="true">
                <svg width="7" height="7" viewBox="0 0 8 8">
                    <path d="M4 1v6M1 4h6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                </svg>
            </span>
        </button>
    );
}

/**
 * 手改区顶栏的左半边：一句「合规检查」加这一轮几条；收起钮跟图库那档一样贴在它右边
 * @param issues 这一轮检查出来的问题
 * @returns 表头文字
 */
function IssueHead({ issues }: { issues: ManualIssue[] }): React.JSX.Element {
    return (
        <div className="issues-head">
            <span>合规检查</span>
            <span className="issues-count">{issues.length === 0 ? '通过' : `${issues.length} 条`}</span>
        </div>
    );
}

/**
 * 手改区的合规问题表：错误拦图、提醒只标黄，通过时留一句；点一条就到图上定位并闪三下
 * @param issues 这一轮检查出来的问题
 * @returns 条目（表头在顶栏里）
 */
function IssueList({ issues }: { issues: ManualIssue[] }): React.JSX.Element {
    if (issues.length === 0) return <p className="issues-empty">没有发现不合规的地方。</p>;
    return (
        <>
            {issues.map((issue, index) => issue.fix ? (
                <div key={index} className={`issue issue-${issue.level}`}>
                    <span className="issue-mark">{issue.level === 'error' ? '✕' : '!'}</span>
                    <span>{issue.text}</span>
                    <button type="button" className="btn btn-mini"
                        onClick={() => { void navigator.clipboard.writeText(issue.fix!); }}>复制</button>
                </div>
            ) : (
                <button key={index} type="button"
                    className={`issue issue-${issue.level} issue-link`}
                    title="在图上定位这处问题"
                    onClick={() => flashIssue(issue.target, issue.level)}>
                    <span className="issue-mark">{issue.level === 'error' ? '✕' : '!'}</span>
                    <span>{issue.text}</span>
                </button>
            ))}
        </>
    );
}

/** 一条：标题 + 图种 + 问题数（悬停整条时图种让位给「打开文件夹」、问题数让位给删除钮）；悬停整条显示工作区路径（文件夹失效的条目根本不进这张表——rescan 清账时已连索引带走） */
function DiagramTab({ entry, active, onDelete }: { entry: DiagramEntry; active: boolean; onDelete: (entry: DiagramEntry) => void }): React.JSX.Element {
    return (
        <div
            className={`tab${active ? ' tab-active' : ''}`}
            onClick={() => selectDiagram(entry.path)}
            title={entry.workspace || entry.title}
        >
            <span className="tab-name">{entry.title}</span>
            {/* 图种那一格：平时摆图种名，鼠标一进来换成打开文件夹（两者叠在同一格里） */}
            <span className="tab-kind">
                <span className="tab-id">{DIAGRAM_KIND_NAMES[entry.kind as DiagramKind] ?? '图'}</span>
                <button
                    type="button"
                    className="tab-folder"
                    title="在资源管理器里打开这张图的文件夹"
                    aria-label="打开文件夹"
                    onClick={event => {
                        event.stopPropagation();
                        void openDiagramFolder(entry);
                    }}
                >
                    📂
                </button>
            </span>
            {/* 末尾那一格：平时摆问题数，鼠标一进来换成删除钮 */}
            <span className="tab-slot">
                {entry.issues && <IssueMark issues={entry.issues} />}
                <button
                    className="tab-close"
                    title="删掉这张图（会删掉那份 .xiao）"
                    onClick={event => {
                        event.stopPropagation();
                        onDelete(entry);
                    }}
                >
                    ×
                </button>
            </span>
        </div>
    );
}

/**
 * 一张图的问题数：有错红、只有提醒黄、一条都没有绿点
 * @param issues 上一次静态检查的错误与提醒条数
 * @returns 那一格里的数字或绿点
 */
function IssueMark({ issues }: { issues: DiagramIssues }): React.JSX.Element {
    const total = issues.error + issues.warn;
    if (total === 0) return <span className="tab-issues tab-issues-clean" aria-label="没有问题" />;
    return (
        <span className={`tab-issues ${issues.error > 0 ? 'tab-issues-error' : 'tab-issues-warn'}`}
            aria-label={issues.error > 0 ? `${issues.error} 个错误、${issues.warn} 个提醒` : `${issues.warn} 个提醒`}>
            {total}
        </span>
    );
}

/**
 * 删除确认：图库条目与盘上的 .xiao 是一回事，删条目就是把文件从文件夹里拿走
 * @param entry 要删的那条 @param onCancel 取消 @param onConfirm 确定删除
 * @returns 模态框
 */
function DeleteDialog({ entry, onCancel, onConfirm }: { entry: DiagramEntry; onCancel: () => void; onConfirm: () => void }): React.JSX.Element {
    return (
        <div className="overlay overlay-under-titlebar" onClick={onCancel}>
            <div className="dialog" onClick={event => event.stopPropagation()}>
                <h3>删除「{entry.title}」？</h3>
                <p className="dialog-hint">
                    文件夹里对应的 .xiao 文件会一并删除，删掉之后无法恢复。
                </p>
                <div className="dialog-actions">
                    <button type="button" className="btn" onClick={onCancel}>取消</button>
                    <button type="button" className="btn btn-danger" onClick={onConfirm}>确定删除</button>
                </div>
            </div>
        </div>
    );
}

/** 闪三下，每下这么久（与查看器里反向定位的高亮同速） */
const FLASH_MS = 1100;
const FLASH_COUNT = 3;

/** 每一件自己的轮次：连点同一处时，前几回的收尾别把最新那回掐掉 */
const rounds = new WeakMap<Element, number>();

/**
 * 点一条问题：找出对应的元素（可能一件也可能一组）并闪三下；整张图上没有具体元素时让画布边框闪
 * @param target 检查端给的定位（可缺省） @param level 这条是错误还是提醒
 * @returns 无
 */
export function flashIssue(target: IssueTarget | undefined, level: 'error' | 'warn'): void {
    const canvas = document.querySelector<HTMLElement>('.manual-canvas');
    if (!canvas) return;

    const svg = canvas.querySelector<SVGSVGElement>('svg');
    const matches = target && svg ? Array.from(svg.querySelectorAll<SVGGraphicsElement>(target.selector)) : [];
    const index = target?.index ?? 0;
    const picked = target?.all ? matches : matches.slice(index, index + 1);

    /* 先收掉上一回还没闪完的 */
    for (const old of canvas.querySelectorAll('.issue-focus-error, .issue-focus-warn'))
        old.classList.remove('issue-focus-error', 'issue-focus-warn');

    if (picked.length === 0) {
        pulse(canvas, `issue-flash-canvas-${level}`);
        return;
    }
    picked[0]!.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' });
    for (const element of picked) pulse(litOf(element), `issue-focus-${level}`);
}

/** @param element 命中的那一件 @returns 真正该亮的元素：顺序图那条透明热区换成它身后的消息线 */
function litOf(element: SVGElement): SVGElement {
    return element.hasAttribute('data-seq-hit')
        ? (element.nextElementSibling as SVGElement | null) ?? element
        : element;
}

/**
 * 给一件描光并闪三下
 * @param element 图上那一件 @param className 错误还是提醒那一档
 * @returns 无
 */
function pulse(element: Element, className: string): void {
    const round = (rounds.get(element) ?? 0) + 1;
    rounds.set(element, round);

    element.classList.remove(className);
    element.getBoundingClientRect();
    element.classList.add(className);
    setTimeout(() => {
        if (rounds.get(element) === round) element.classList.remove(className);
    }, FLASH_MS * FLASH_COUNT + 60);
}
