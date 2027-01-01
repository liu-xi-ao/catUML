import { useEffect, useState } from 'react';
import { flash } from '../diagrams.ts';
import { shellInvoke, tauri } from '../tauri.ts';
import { TipDialog } from './TipDialog.tsx';
import { RULE_GROUPS, ruleOffCount, ruleSet, resetRules, setRuleOn } from '../umlTool/validation/ruleSettings.ts';
import type { RuleKind } from '../umlTool/validation/ruleSettings.ts';
import { PROMPT_DEFAULTS, promptIsCustom, promptPartsOf, resetPrompts, setPromptParts } from '../umlTool/tools/diagramPrompts.ts';
import type { PromptDefaults } from '../umlTool/tools/diagramPrompts.ts';

import { DIAGRAM_KIND_NAMES } from '../umlTool/kinds.ts';
import type { DiagramKind } from '../umlTool/kinds.ts';

/** 自定义样式入口分两组：UML 规范的四种，流程图与 E-R 图不是 UML */
const UML_LINKS: DiagramKind[] = ['class', 'usecase', 'activity', 'sequence'];
const OTHER_LINKS: DiagramKind[] = ['flow', 'er'];

/** 图种图标的公共画布属性：64 格见方，线描跟着按钮文字色走 */
const KIND_ICON_PROPS = {
    viewBox: '0 0 64 64', width: 50, height: 50, fill: 'none', 'aria-hidden': true,
    stroke: 'currentColor', strokeWidth: 2.2, strokeLinecap: 'round', strokeLinejoin: 'round',
} as const;

/** 各图种的按钮图标 */
const KIND_ICON_ART: Record<DiagramKind, React.JSX.Element> = {
    /* 类框：类名 / 属性 / 方法三层隔间 */
    class: <>
        <rect x="12" y="9" width="40" height="46" rx="4" fill="var(--pink-wash)" />
        <path d="M12 24h40M12 38h40" />
        <path d="M18 17h14" strokeWidth="2.6" />
        <path d="M18 31h18M18 45h22M18 51h12" strokeWidth="1.8" />
    </>,
    /* 用例图：系统边界里两条用例椭圆，边上站着小人 */
    usecase: <>
        <rect x="25" y="8" width="32" height="48" rx="5" fill="var(--pink-wash)" />
        <ellipse cx="41" cy="22" rx="9" ry="5.5" fill="var(--card)" />
        <ellipse cx="41" cy="42" rx="9" ry="5.5" fill="var(--card)" />
        <circle cx="11" cy="21" r="4" fill="var(--card)" />
        <path d="M11 25v11M5 29h12M11 36l-4.5 9M11 36l4.5 9" />
        <path d="M15 22h17M17 29l15 13" />
    </>,
    /* 顺序图：两个对象头垂下生命线，激活条上一条消息、一条虚线返回 */
    sequence: <>
        <rect x="6" y="7" width="18" height="10" rx="2.5" fill="var(--pink-wash)" />
        <rect x="40" y="7" width="18" height="10" rx="2.5" fill="var(--pink-wash)" />
        <path d="M15 17v38M49 17v38" strokeDasharray="1 5" strokeWidth="2.4" />
        <rect x="12" y="23" width="6" height="20" rx="1" fill="var(--card)" />
        <path d="M18 28h22" />
        <path d="M36.5 24.5L40 28l-3.5 3.5" />
        <path d="M46 44H22" strokeDasharray="3 4" />
        <path d="M26 40.5L22 44l4 3.5" />
    </>,
    /* 活动图：起点实心圆 → 圆角动作框 → 判断菱形，一路到终点、一路回环 */
    activity: <>
        <circle cx="32" cy="6.5" r="3.2" fill="currentColor" stroke="none" />
        <path d="M32 9.7V14" />
        <path d="M28.5 11.5L32 15l3.5-3.5" />
        <rect x="14" y="15" width="36" height="13" rx="6.5" fill="var(--pink-wash)" />
        <path d="M32 28v4" />
        <path d="M32 32l13 8.5L32 49 19 40.5z" fill="var(--card)" />
        <path d="M32 49v5.5" />
        <circle cx="32" cy="58" r="3.6" fill="var(--card)" />
        <path d="M45 40.5h8V21.5h-3" />
        <path d="M53.5 18L50 21.5l3.5 3.5" />
    </>,
    /* 流程图：起止圆 → 输入输出平行四边形 → 处理框 */
    flow: <>
        <circle cx="32" cy="7" r="5.6" />
        <path d="M32 13v6" />
        <path d="M28.5 16.5L32 20l3.5-3.5" />
        <polygon points="20,20 56,20 44,30 8,30" fill="var(--card)" />
        <path d="M32 30v7" />
        <path d="M28.5 34.5L32 38l3.5-3.5" />
        <rect x="14" y="38" width="36" height="12" rx="2.5" fill="var(--card)" />
    </>,
    /* ER 图：一个实体矩形连出三个属性椭圆 */
    er: <>
        <path d="M32 14.5V24M26 40l-7 8.5M38 40l7 8.5" />
        <rect x="22" y="24" width="20" height="16" fill="var(--pink-wash)" />
        <path d="M27 32h10" strokeWidth="1.8" />
        <ellipse cx="32" cy="9" rx="10" ry="5.5" fill="var(--card)" />
        <ellipse cx="11" cy="52" rx="10" ry="5.5" fill="var(--card)" />
        <ellipse cx="53" cy="52" rx="10" ry="5.5" fill="var(--card)" />
    </>,
};

/** Rust jump.rs 的 InstalledEditor / EditorStatus / ConnectOutcome 原样 */
export type InstalledEditor = { name: string; running: boolean; ext_version: string; ext_latest: boolean };
type EditorStatus = { installed: InstalledEditor[]; chosen: string; vsix: string; latest: string };
type ConnectOutcome = { editor: string; state: string; ok: boolean; detail: string };

/** 走到一半时那一行说的那句 */
const BUSY_TEXT = { install: '正在装扩展…', update: '正在更新…', current: '正在选定…' } as const;

/**
 * 一家此刻该走哪一步
 * @param e 一家编辑器
 * @returns 没装 / 旧版待更新 / 已是最新
 */
function stepOf(e: InstalledEditor): 'install' | 'update' | 'current' {
    if (e.ext_version === '') return 'install';
    return e.ext_latest ? 'current' : 'update';
}

/**
 * @param e 一家编辑器 @param latest 自带包那版
 * @returns 那一行的状态话
 */
function editorStateText(e: InstalledEditor, latest: string): string {
    const step = stepOf(e);
    if (step === 'install') return '扩展未装';
    if (step === 'update') return `扩展 ${e.ext_version}，待更新到 ${latest}`;
    return `扩展 ${e.ext_version}（最新）`;
}

/** 左栏分区：Windows 设置那种左右结构，点左栏哪一项右栏就换哪一块 */
type Section = 'style' | 'rules' | 'prompts' | 'editor' | 'about';

/** VS Code 标志的实心路径：编辑器跳转那一项用它的剪影 */
const VSCODE_MARK = 'M23.15 2.587L18.21.21a1.494 1.494 0 0 0-1.705.29l-9.46 8.63-4.12-3.128a.999.999 0 0 0-1.276.057L.327 7.261A1 1 0 0 0 .326 8.74L3.899 12 .326 15.26a1 1 0 0 0 .001 1.479L1.65 17.94a.999.999 0 0 0 1.276.057l4.12-3.128 9.46 8.63a1.492 1.492 0 0 0 1.704.29l4.942-2.377A1.5 1.5 0 0 0 24 20.06V3.939a1.5 1.5 0 0 0-.85-1.352zm-5.146 14.861L10.826 12l7.178-5.448v10.896z';

/** 左栏各项：icon 是 24 格画布上的路径；solid 为 true 时按实心剪影画，不再走线描 */
const SECTIONS: { id: Section; label: string; icon: string[]; solid?: boolean }[] = [
    { id: 'style', label: '外观与样式', icon: [
        'M12 3a9 9 0 1 0 0 18h1.6a2.3 2.3 0 0 0 0-4.6H12a1.7 1.7 0 0 1 0-3.4h4.2A4.8 4.8 0 0 0 21 8.2C21 5.3 17 3 12 3z',
        'M7.5 11.6h.01', 'M8.6 8.2h.01', 'M12 7h.01',
    ] },
    { id: 'rules', label: '规则校验', icon: [
        'M12 3l7 3v5.2c0 4.3-2.9 8-7 9.8-4.1-1.8-7-5.5-7-9.8V6l7-3z', 'M9 12l2 2 4-4',
    ] },
    { id: 'prompts', label: '提示词设置', icon: [
        'M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H9l-5 4V6z', 'M8 9.5h8', 'M8 13h5',
    ] },
    { id: 'editor', label: '编辑器跳转', icon: [VSCODE_MARK], solid: true },
    { id: 'about', label: '其它', icon: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M12 11v5.5', 'M12 7.8h.01'] },
];

/**
 * @param paths SVG 路径（24 格画布） @param solid 实心剪影（不描边、直接填色）
 * @returns 左栏的一枚图标，颜色跟着所在一行走
 */
function NavIcon({ paths, solid }: { paths: string[]; solid?: boolean }): React.JSX.Element {
    return (
        <span className="settings-nav-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="17" height="17" fill={solid ? 'currentColor' : 'none'}
                stroke={solid ? 'none' : 'currentColor'} strokeWidth="1.8"
                strokeLinecap="round" strokeLinejoin="round">
                {paths.map(d => <path key={d} d={d} />)}
            </svg>
        </span>
    );
}

/**
 * 一行样式入口：一枚图种图标管一个图种
 * @param title 这一组的名字（UML / 其它）
 * @param kinds 这组的图种，按展示次序
 * @param onOpenStyle 点某枚图标进它的样式页
 * @returns 标题 + 一排图标
 */
function StyleEntry({ title, kinds, onOpenStyle }: {
    title: string; kinds: DiagramKind[]; onOpenStyle: (kind: DiagramKind) => void;
}): React.JSX.Element {
    return (
        <div className="style-kind-row">
            <div className="style-kind-head">
                <span className="style-kind-title">{title}</span>
            </div>
            <div className="style-faces">
                {kinds.map(kind => (
                    <div key={kind} className="style-face-item">
                        <button type="button" className="style-face" title={`${DIAGRAM_KIND_NAMES[kind]}样式`} onClick={() => onOpenStyle(kind)}>
                            <svg {...KIND_ICON_PROPS}>{KIND_ICON_ART[kind]}</svg>
                        </button>
                        <span className="style-face-name">{DIAGRAM_KIND_NAMES[kind]}</span>
                    </div>
                ))}
            </div>
        </div>
    );
}

/**
 * @param onBack ‹ 返回：回主界面（图库）
 * @param onOpenStyle 点某个图种的链接：进那个图种的样式页
 * @returns 设置页：左栏分区导航，右栏只露选中的那块
 */
export function SettingsPage({ onBack, onOpenStyle }: {
    onBack: () => void; onOpenStyle: (kind: DiagramKind) => void;
}): React.JSX.Element {
    const [section, setSection] = useState<Section>('style');

    return (
        <section className="settings-page">
            <aside className="settings-nav">
                <div className="settings-head">
                    <button type="button" className="btn" onClick={onBack}>‹ 返回</button>
                    <h2>设置</h2>
                </div>
                <nav className="settings-nav-list">
                    {SECTIONS.map(item => (
                        <button key={item.id} type="button" onClick={() => setSection(item.id)}
                            className={`settings-nav-item${section === item.id ? ' settings-nav-on' : ''}`}
                            aria-current={section === item.id ? 'page' : undefined}>
                            <NavIcon paths={item.icon} solid={item.solid === true} />
                            <span>{item.label}</span>
                        </button>
                    ))}
                </nav>
            </aside>

            {/* 五块都挂着，只藏没选中的那块：切走再切回，展开的图种与没保存的提示词都还在 */}
            <div className="settings-content">
                <div className="settings-inner">
                    <StylePane hidden={section !== 'style'} onOpenStyle={onOpenStyle} />
                    <RulesPane hidden={section !== 'rules'} />
                    <PromptsPane hidden={section !== 'prompts'} />
                    <EditorPane hidden={section !== 'editor'} />
                    <AboutPane hidden={section !== 'about'} />
                </div>
            </div>
        </section>
    );
}

/**
 * 外观与样式：六张脸按 UML / 其它分两排
 * @param hidden 左栏没选中这块时为 true @param onOpenStyle 点某张脸进它的样式页
 * @returns 右栏的一块
 */
function StylePane({ hidden, onOpenStyle }: {
    hidden: boolean; onOpenStyle: (kind: DiagramKind) => void;
}): React.JSX.Element {
    return (
        <div className="settings-pane" hidden={hidden}>
            <header className="settings-pane-head">
                <h2>外观与样式</h2>
            </header>
            <div className="setting-card style-card">
                <StyleEntry title="UML" kinds={UML_LINKS} onOpenStyle={onOpenStyle} />
                <StyleEntry title="其它" kinds={OTHER_LINKS} onOpenStyle={onOpenStyle} />
            </div>
        </div>
    );
}

/**
 * 规则校验：按图种分卡片，展开后逐条勾选
 * @param hidden 左栏没选中这块时为 true
 * @returns 右栏的一块
 */
function RulesPane({ hidden }: { hidden: boolean }): React.JSX.Element {
    /** 展开着的图种可以不止一个 */
    const [openKinds, setOpenKinds] = useState<RuleKind[]>([]);
    /** 勾选落在 localStorage，改完加一让这一栏重读那份输出 */
    const [, setTick] = useState(0);

    /**
     * 展开/收起一种图的规则
     * @param kind 图种 @returns 无
     */
    function toggleKind(kind: RuleKind): void {
        setOpenKinds(open => open.includes(kind) ? open.filter(known => known !== kind) : [...open, kind]);
    }

    /**
     * 勾选或取消一条规则
     * @param kind 图种 @param id 规则 id @param on 勾上为 true
     * @returns 无
     */
    function toggleRule(kind: RuleKind, id: string, on: boolean): void {
        setRuleOn(kind, id, on);
        setTick(tick => tick + 1);
    }

    /**
     * 一种图（不传则全部图）的规则恢复默认
     * @param kind 图种；不传清全部
     * @returns 无
     */
    function restoreRules(kind?: RuleKind): void {
        resetRules(kind);
        setTick(tick => tick + 1);
    }

    const offTotal = ruleOffCount();

    return (
        <div className="settings-pane" hidden={hidden}>
            <header className="settings-pane-head">
                <h2>规则校验</h2>
                <span className="settings-pane-note">{offTotal > 0 ? `已关闭 ${offTotal} 条` : '全部生效'}</span>
                {offTotal > 0 && <button type="button" className="btn" onClick={() => restoreRules()}>全部恢复默认</button>}
            </header>
            <div className="rule-list">
                {RULE_GROUPS.map(group => {
                    const off = ruleOffCount(group.kind);
                    const rules = ruleSet(group.kind);
                    const open = openKinds.includes(group.kind);
                    return (
                        <div key={group.kind} className="rule-group">
                            <button type="button" className="rule-group-head" onClick={() => toggleKind(group.kind)}>
                                <span className="rule-group-name">{group.name}</span>
                                <span className="rule-group-note">{off === 0 ? '全部生效' : `已关闭 ${off} 条`}</span>
                                <span className="style-caret">{open ? '▾' : '▸'}</span>
                            </button>
                            {open && <div className="rule-group-body">
                                {group.rules.map(rule => (
                                    <label key={rule.id} className="rule-row">
                                        <input type="checkbox" checked={rules(rule.id)}
                                            onChange={event => toggleRule(group.kind, rule.id, event.target.checked)} />
                                        <span>{rule.label}</span>
                                    </label>
                                ))}
                                {off > 0 && <div className="rule-group-actions">
                                    <button type="button" className="btn" onClick={() => restoreRules(group.kind)}>恢复默认</button>
                                </div>}
                            </div>}
                        </div>
                    );
                })}
            </div>
        </div>
    );
}

/**
 * 提示词设置：MCP 工具描述里可编辑的三段，按图种分卡片
 * @param hidden 左栏没选中这块时为 true
 * @returns 右栏的一块
 */
function PromptsPane({ hidden }: { hidden: boolean }): React.JSX.Element {
    /** 改完加一重算摘要；全部恢复时换 key 让每个子项重新读默认 */
    const [, setTick] = useState(0);
    const [resetKey, setResetKey] = useState(0);
    const modified = PROMPT_DEFAULTS.filter(def => promptIsCustom(def.kind)).length;

    return (
        <div className="settings-pane" hidden={hidden}>
            <header className="settings-pane-head">
                <h2>提示词设置</h2>
                <span className="settings-pane-note">{modified === 0 ? '全部默认' : `已修改 ${modified} 种`}</span>
                {modified > 0 && <button type="button" className="btn" onClick={() => {
                    resetPrompts();
                    setResetKey(key => key + 1);
                    setTick(tick => tick + 1);
                }}>全部恢复默认</button>}
            </header>
            <div className="rule-list" key={resetKey}>
                {PROMPT_DEFAULTS.map(def => (
                    <PromptFolder key={def.kind} def={def} onChanged={() => setTick(tick => tick + 1)} />
                ))}
            </div>
        </div>
    );
}

/**
 * 编辑器跳转：候选一家一行直接摆在卡片里，点一家就记成跳转目标、顺手装/更新扩展
 * @param hidden 左栏没选中这块时为 true
 * @returns 右栏的一块
 */
function EditorPane({ hidden }: { hidden: boolean }): React.JSX.Element {
    const [editors, setEditors] = useState<EditorStatus | null>(null);
    /** 正在选定/装扩展的那一家；空串 = 没在忙 */
    const [busy, setBusy] = useState('');
    /** 上一次选定的结局（成或败）；再点一家就清掉 */
    const [result, setResult] = useState<ConnectOutcome | null>(null);

    /* 编辑器状态只在两处重读：进这一页、壳敲一次（选定/装/更新那一手）。
       壳那边不轮询，这边也就不必跟着轮询——没人在外面动扩展，读数就不会变 */
    useEffect(() => {
        const look = (): void => void shellInvoke<EditorStatus>('editor_status').then(setEditors).catch(() => setEditors(null));
        look();
        const shell = tauri();
        if (!shell?.event) return;
        let off: (() => void) | null = null;
        void shell.event.listen('xiao:editors', () => look()).then(fn => { off = fn; });
        return () => { off?.(); };
    }, []);

    /**
     * 选定一家：壳里一口气做记名 → 查扩展 → 装/更新，等待期间那一行自己说在干什么
     * @param e 候选编辑器
     * @returns 无
     */
    async function pick(e: InstalledEditor): Promise<void> {
        setBusy(e.name);
        setResult(null);
        try {
            const out = await shellInvoke<ConnectOutcome>('pick_editor', { name: e.name });
            setResult(out);
            flash(`${e.name}：${out.detail}`, out.ok ? 'ok' : 'error');
        } catch (err) {
            setResult({ editor: e.name, state: 'failed', ok: false, detail: String(err) });
            flash(String(err), 'error');
        }
        /* 结局不论成败都重读：装完的那行要变「最新」，装失败的那行还报着原来那个版本 */
        await shellInvoke<EditorStatus>('editor_status').then(setEditors).catch(() => undefined);
        setBusy('');
    }

    return (
        <div className="settings-pane" hidden={hidden}>
            <header className="settings-pane-head">
                <h2>编辑器跳转</h2>
                {editors !== null && (
                    <span className="settings-pane-note">{editors.chosen === '' ? '还没点名' : `已选 ${editors.chosen}`}</span>
                )}
            </header>
            <div className="setting-card">
                <div className="setting-row">
                    <div className="setting-row-text">
                        <span className="setting-row-label">跳转用的编辑器</span>
                        <span className="setting-row-desc">点一家：装好跳转扩展才能选中整段代码。没装的当场装，装着旧版的当场更新；没点名时跳转发给当前最新活动的编辑器。</span>
                    </div>
                </div>
                {editors === null && <p className="setting-hint">正在找本机的编辑器…</p>}
                {editors !== null && editors.installed.length === 0 && (
                    <p className="setting-hint">没找到 VS Code 家族的编辑器（装了但不在常见位置？）</p>
                )}
                {editors !== null && editors.installed.length > 0 && (
                    <div className="editor-list">
                        {editors.installed.map(e => (
                            <button type="button" key={e.name} disabled={busy !== ''}
                                className={`editor-pick${e.name === editors.chosen ? ' on' : ''}`}
                                onClick={() => void pick(e)}>
                                <span className="editor-pick-name">{e.name}</span>
                                <span className={`link link-${e.running ? 'ready' : 'closed'}`}>{e.running ? '在线' : '未开'}</span>
                                <span className="editor-pick-state">
                                    {busy === e.name ? BUSY_TEXT[stepOf(e)] : editorStateText(e, editors.latest)}
                                </span>
                            </button>
                        ))}
                    </div>
                )}
                {editors !== null && editors.vsix === '' && (
                    <p className="setting-hint mcp-bad">自带包里没有扩展（开发态正常；正式版不该这样）</p>
                )}
                {result && <p className={`setting-hint ${result.ok ? 'mcp-ok' : 'mcp-bad'}`}>{result.editor}：{result.detail}</p>}
                {(result?.state === 'installed' || result?.state === 'updated') && (
                    <p className="setting-hint">装好后重载编辑器窗口（Ctrl+Shift+P → Reload Window）才生效。</p>
                )}
            </div>
        </div>
    );
}

/**
 * 其它：日志、打赏与版本号
 * @param hidden 左栏没选中这块时为 true
 * @returns 右栏的一块
 */
function AboutPane({ hidden }: { hidden: boolean }): React.JSX.Element {
    const [tipping, setTipping] = useState(false);

    return (
        <div className="settings-pane" hidden={hidden}>
            <header className="settings-pane-head">
                <h2>其它</h2>
            </header>
            <div className="setting-card">
                <div className="setting-row">
                    <div className="setting-row-text">
                        <span className="setting-row-label">打开日志</span>
                    </div>
                    <button type="button" className="btn" onClick={() => void shellInvoke('open_log_dir').catch(() => undefined)}>打开日志</button>
                </div>
                <div className="setting-row">
                    <div className="setting-row-text">
                        <span className="setting-row-label">打赏作者</span>
                        <span className="setting-row-desc">如果觉得好用就给作者一些鼓励</span>
                    </div>
                    <button type="button" className="btn" aria-haspopup="dialog" onClick={() => setTipping(true)}>打赏作者</button>
                </div>
                <div className="setting-row">
                    <div className="setting-row-text">
                        <span className="setting-row-label">版本号</span>
                    </div>
                    <span className="setting-row-value">v{__APP_VERSION__}</span>
                </div>
            </div>
            {tipping && <TipDialog onClose={() => setTipping(false)} />}
        </div>
    );
}

/**
 * 一种图的提示词卡片：展开后三段可编辑，保存写覆盖，恢复默认取回内置文本
 * @param def 该图种的三段默认资产 @param onChanged 保存或恢复之后通知爹页重算摘要
 * @returns 提示词栏里的一个子项
 */
function PromptFolder({ def, onChanged }: { def: PromptDefaults; onChanged: () => void }): React.JSX.Element {
    const [open, setOpen] = useState(false);
    const [usage, setUsage] = useState(() => promptPartsOf(def.kind).usage);
    const [guide, setGuide] = useState(() => promptPartsOf(def.kind).guide);
    const [constraints, setConstraints] = useState(() => promptPartsOf(def.kind).constraints);
    const [custom, setCustom] = useState(() => promptIsCustom(def.kind));
    const [saved, setSaved] = useState(false);

    /** 保存这一种图的三段：与默认相同的段落不落覆盖 */
    function save(): void {
        setPromptParts(def.kind, { usage, guide, constraints });
        setCustom(promptIsCustom(def.kind));
        setSaved(true);
        onChanged();
        setTimeout(() => setSaved(false), 2000);
    }

    /** 取回内置文本，并清掉这种图的覆盖 */
    function restore(): void {
        resetPrompts(def.kind);
        const parts = promptPartsOf(def.kind);
        setUsage(parts.usage);
        setGuide(parts.guide);
        setConstraints(parts.constraints);
        setCustom(false);
        setSaved(false);
        onChanged();
    }

    return (
        <div className="rule-group">
            <button type="button" className="rule-group-head" onClick={() => setOpen(value => !value)}>
                <span className="rule-group-name">{def.name}</span>
                <span className="rule-group-note">{custom ? '已修改' : '默认'}</span>
                <span className="style-caret">{open ? '▾' : '▸'}</span>
            </button>
            {open && <div className="prompt-body">
                <label className="prompt-label" htmlFor={`prompt-usage-${def.kind}`}>工具使用方法</label>
                <textarea id={`prompt-usage-${def.kind}`} className="prompt-text" spellCheck={false}
                    value={usage} onChange={event => setUsage(event.target.value)} />
                <label className="prompt-label" htmlFor={`prompt-guide-${def.kind}`}>各个组成部分的解释和样式</label>
                <textarea id={`prompt-guide-${def.kind}`} className="prompt-text" spellCheck={false}
                    value={guide} onChange={event => setGuide(event.target.value)} />
                <label className="prompt-label" htmlFor={`prompt-constraints-${def.kind}`}>约束</label>
                <textarea id={`prompt-constraints-${def.kind}`} className="prompt-text" spellCheck={false}
                    value={constraints} onChange={event => setConstraints(event.target.value)} />
                <div className="prompt-actions">
                    <button type="button" className="btn btn-primary" onClick={save}>保存</button>
                    {custom && <button type="button" className="btn" onClick={restore}>恢复默认</button>}
                    {saved && <span className="setting-hint setting-hint-inline">已保存，重新连接 MCP 后生效</span>}
                </div>
            </div>}
        </div>
    );
}
