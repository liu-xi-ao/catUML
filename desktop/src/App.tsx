import { useEffect, useState, useSyncExternalStore } from 'react';
import { DiagramViewer } from './components/DiagramViewer.tsx';
import { Flash } from './components/Flash.tsx';
import { ManualWorkspace } from './components/ManualWorkspace.tsx';
import { McpConnectDialog } from './components/McpConnectDialog.tsx';
import { NewDiagramDialog } from './components/NewDiagramDialog.tsx';
import { SettingsPage } from './components/SettingsPage.tsx';
import { Sidebar } from './components/Sidebar.tsx';
import { StylePage } from './components/StylePage.tsx';
import { TitleBar } from './components/TitleBar.tsx';
import { diagrams } from './diagrams.ts';
import { leftRail } from './leftRail.ts';
import { manualIssues } from './manualIssues.ts';
import { shellInvoke, tauri } from './tauri.ts';
import { normalizeKind } from './umlTool/kinds.ts';

/*
 * 顶栏 + 两栏的外壳：图库列表 / 看图（或手改工作区）。
 *
 * 界面自己不持有任何图数据——它 subscribe 图库那份状态，其余一概是算出来的。
 * Claude Code 画一张新图，轮询发现索引条目，侧栏就多一条。
 * 整页的还有设置与五种图的样式页（都在拖拽栏之下，各自 ‹ 返回）。
 */

/** 拖拽栏之下放哪一页：主界面 / 设置 / 某图种的样式页 */
type Page = 'main' | 'settings' | `style:${string}`;

export function App(): React.JSX.Element {
    const state = useSyncExternalStore(diagrams.subscribe, diagrams.getSnapshot);
    const active = state.entries.find(e => e.path === state.activePath);
    /* 齿轮与各页的进出都在外壳这一层管着 */
    const [page, setPage] = useState<Page>('main');
    /* ＋新图的弹窗也挂这一层：入口在侧栏，画完的落点却与侧栏无关 */
    const [composing, setComposing] = useState(false);
    /* MCP 连接弹窗：入口在顶栏，与下面开着哪一页无关 */
    const [connecting, setConnecting] = useState(false);
    /* 左栏收不收是外壳的事：宽度是 .shell 那行 grid-template-columns 定的；手改区顶栏也读这一份 */
    const sidebarOpen = useSyncExternalStore(leftRail.subscribe, leftRail.isOpen);
    /* 手改区贴出来的合规问题：面板写、左栏读；区外为 null */
    const issues = useSyncExternalStore(manualIssues.subscribe, manualIssues.getSnapshot);
    /* 顶栏中段那格的 DOM：看图区把操作按钮投进来（状态还留在看图区，这里只借个位置） */
    const [titleActions, setTitleActions] = useState<HTMLDivElement | null>(null);

    /* 双击 .xiao：图已经在 store 里选中了，这一页得让出来——设置/样式页开着也拨回主界面，
       ＋新图的弹窗也收掉，否则用户看着的还是挡在前面的那一层，像没反应一样 */
    useEffect(() => {
        if (state.opened === 0) return;
        setPage('main');
        setComposing(false);
        setConnecting(false);
    }, [state.opened]);

    const styleKind = styleKindOf(page);

    return (
        <div className="app">
            <TitleBar
                onConnect={() => setConnecting(true)}
                onSettings={() => setPage(page === 'settings' ? 'main' : 'settings')}
                onActionsHost={setTitleActions}
            />
            {/* 设置/样式页是顶栏之下的一整页：开着的时候主界面整个让位（不卸载——图库与手改的状态都留着） */}
            <div className={`shell${sidebarOpen ? '' : ' shell-narrow'}${page !== 'main' ? ' shell-hidden' : ''}`}>
                <Sidebar open={sidebarOpen} onNewDiagram={() => setComposing(true)}
                    issues={state.view === 'manual' ? issues : null} />
                <main className="stage">
                    {state.view === 'manual' && state.manual
                        ? <ManualWorkspace manual={state.manual} />
                        : active
                            ? <DiagramViewer entry={active} focus={state.focus}
                                actionsHost={page === 'main' ? titleActions : null} />
                            : <Welcome />}
                    {/* 提示挂在外壳这一层：手改收摊了它还得活着说一声 */}
                    <Flash flash={state.flash} />
                </main>
            </div>
            {page === 'settings' && <SettingsPage onBack={() => setPage('main')}
                onOpenStyle={kind => setPage(`style:${kind}`)} />}
            {styleKind && <StylePage kind={styleKind} onBack={() => setPage('settings')} />}
            {composing && <NewDiagramDialog onClose={() => setComposing(false)} />}
            {connecting && <McpConnectDialog onClose={() => setConnecting(false)} />}
        </div>
    );
}

/**
 * @param page 当前页
 * @returns 样式页的图种；不是样式页或认不出为 null
 */
function styleKindOf(page: Page) {
    return page.startsWith('style:') ? normalizeKind(page.slice('style:'.length)) : null;
}

/** 教程页地址：只在系统浏览器里开，不在 WebView 里导航 */
const TUTORIAL_URL = 'https://www.catcodeai.com/tutorial.html';

/**
 * 教程链接点击：拦下 WebView 的默认跳转，交给系统默认浏览器——直接在这一屏里
 * 打开就回不到应用了。纯浏览器开发时退回新标签页
 * @param event 点击事件
 * @returns 无
 */
function openTutorial(event: React.MouseEvent<HTMLAnchorElement>): void {
    event.preventDefault();
    if (!tauri()) {
        window.open(TUTORIAL_URL, '_blank', 'noreferrer');
        return;
    }
    void shellInvoke('open_external', { url: TUTORIAL_URL }).catch(() => {
        void shellInvoke('webview_log', { message: `打开教程失败：${TUTORIAL_URL}` }).catch(() => undefined);
    });
}

/** 图库里还没第一张图时主区放什么：一句能立刻上手的话 */
function Welcome(): React.JSX.Element {
    return (
        <div className="feed">
            <div className="welcome">
                <p className="welcome-warn">点左上角「MCP 连接」或猫脸开始你的第一张 UML</p>
                <p className="welcome-warn">教程：<a href={TUTORIAL_URL} title="在默认浏览器中打开" onClick={openTutorial}>{TUTORIAL_URL}</a></p>
            </div>
        </div>
    );
}
