/*
 * 设置页（整页，不再是模态框）：顶栏之下一整页，‹ 返回 回主界面。
 * 三件事——六种图各自的自定义样式入口、规则校验与提示词、选定跳转编辑器（缺扩展当场装）。
 */

import { useEffect, useState } from 'react';
import { shellInvoke, tauri } from '../tauri.ts';
import { EditorPickDialog, stateText } from './EditorPickDialog.tsx';
import type { EditorStatus } from './EditorPickDialog.tsx';
import { TipDialog } from './TipDialog.tsx';
import { RULE_GROUPS, ruleOffCount, ruleSet, resetRules, setRuleOn } from '../umlTool/validation/ruleSettings.ts';
import type { RuleKind } from '../umlTool/validation/ruleSettings.ts';
import { PROMPT_DEFAULTS, promptIsCustom, promptPartsOf, resetPrompts, setPromptParts } from '../umlTool/tools/diagramPrompts.ts';
import type { PromptDefaults } from '../umlTool/tools/diagramPrompts.ts';

import classFace from '../assets/kind-faces/class.webp';
import usecaseFace from '../assets/kind-faces/usecase.webp';
import activityFace from '../assets/kind-faces/activity.webp';
import flowFace from '../assets/kind-faces/flow.webp';
import sequenceFace from '../assets/kind-faces/sequence.webp';
import erFace from '../assets/kind-faces/er.webp';
import { DIAGRAM_KIND_NAMES } from '../umlTool/kinds.ts';
import type { DiagramKind } from '../umlTool/kinds.ts';

/** 自定义样式入口分两组：UML 规范的四种，流程图与 E-R 图不是 UML */
const UML_LINKS: DiagramKind[] = ['class', 'usecase', 'activity', 'sequence'];
const OTHER_LINKS: DiagramKind[] = ['flow', 'er'];

/** 图种 → 脸：跟资源管理器里 .xiao 的图标一一对应（同源于 scripts/kind-icons.mjs 的 KIND_FACES） */
const KIND_FACES: Record<string, string> = {
    class: classFace,
    usecase: usecaseFace,
    activity: activityFace,
    flow: flowFace,
    sequence: sequenceFace,
    er: erFace,
};

/**
 * 一行样式入口：一张脸管一个图种
 * @param title 这一组的名字（UML / 其它）
 * @param kinds 这组的图种，按展示次序
 * @param onOpenStyle 点某张脸进它的样式页
 * @returns 标题 + 一排脸
 */
function FaceRow({ title, kinds, onOpenStyle }: {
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
                            <img src={KIND_FACES[kind]} alt={DIAGRAM_KIND_NAMES[kind]} />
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
 * @returns 设置页
 */
export function SettingsPage({ onBack, onOpenStyle }: {
    onBack: () => void; onOpenStyle: (kind: DiagramKind) => void;
}): React.JSX.Element {
    const [editors, setEditors] = useState<EditorStatus | null>(null);
    const [tipping, setTipping] = useState(false);
    /** 选编辑器弹窗开着没有；读数一直用页面这份，装完壳一敲弹窗里那行也跟着变 */
    const [pickerOpen, setPickerOpen] = useState(false);
    /** 规则校验：整栏开没开、哪些图种展开着 */
    const [rulesOpen, setRulesOpen] = useState(false);
    const [openKinds, setOpenKinds] = useState<RuleKind[]>([]);
    /** 勾选落在 localStorage，改完加一让这一栏重读那份输出 */
    const [, setRulesTick] = useState(0);
    /** 提示词：整栏开没开；改完加一重算摘要；全部恢复时换 key 让每个子项重新读默认 */
    const [promptsOpen, setPromptsOpen] = useState(false);
    const [, setPromptsTick] = useState(0);
    const [promptResetKey, setPromptResetKey] = useState(0);

    /* 编辑器状态只在三处重读：进这一页、壳敲一次（选定/装/更新那一手）、弹窗关掉。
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

    /** 开弹窗：现探一遍再摆出来——上次看这页之后又装了家编辑器，要在列表里 */
    function openPicker(): void {
        setPickerOpen(true);
        void shellInvoke<EditorStatus>('editor_status').then(setEditors).catch(() => undefined);
    }

    /** 关弹窗：选定与装/更新都发生在壳里，这边回读一遍，页面那行跟着变 */
    function closePicker(): void {
        setPickerOpen(false);
        void shellInvoke<EditorStatus>('editor_status').then(setEditors).catch(() => undefined);
    }

    /**
     * 展开/收起一种图的规则；展开着的图种可以不止一个
     * @param kind 图种
     * @returns 无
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
        setRulesTick(tick => tick + 1);
    }

    /**
     * 一种图（不传则全部图）的规则恢复默认
     * @param kind 图种；不传清全部
     * @returns 无
     */
    function restoreRules(kind?: RuleKind): void {
        resetRules(kind);
        setRulesTick(tick => tick + 1);
    }

    /* 选定那家的那一行（爹页那一行要报它的扩展状态）；没点名时不报 */
    const chosenRow = editors?.installed.find(e => e.name === editors.chosen);

    /* 改过提示词的图种数：整栏的摘要与「全部恢复默认」都看它 */
    const modifiedPrompts = PROMPT_DEFAULTS.filter(def => promptIsCustom(def.kind)).length;

    return (
        <section className="settings-page">
            <div className="settings-inner">
                <div className="settings-head">
                    <button type="button" className="btn" onClick={onBack}>‹ 返回</button>
                    <h2>设置</h2>
                </div>

                {/* 第一段是样式入口：这一页最常来的就是改图的样子，接 MCP 是一次性的事 */}
                <div className="folder">
                    <p className="folder-head">自定义样式</p>
                    <FaceRow title="UML" kinds={UML_LINKS} onOpenStyle={onOpenStyle} />
                    <FaceRow title="其它" kinds={OTHER_LINKS} onOpenStyle={onOpenStyle} />
                </div>

                {/* 样式之后是规则校验：同样是「图怎么长」的事，收进可展开的目录里不占地 */}
                <div className="folder">
                    <button type="button" className="folder-toggle" onClick={() => setRulesOpen(open => !open)}>
                        <span className="style-caret">{rulesOpen ? '▾' : '▸'}</span>
                        <span>规则校验</span>
                        <span className="settings-note settings-note-inline">
                            {ruleOffCount() > 0 ? `已关闭 ${ruleOffCount()} 条` : '全部生效'}
                        </span>
                    </button>
                    {rulesOpen && <>
                        <div className="rule-list">
                            {RULE_GROUPS.map(group => {
                                const off = ruleOffCount(group.kind);
                                const rules = ruleSet(group.kind);
                                const open = openKinds.includes(group.kind);
                                return (
                                    <div key={group.kind} className="rule-group">
                                        <button type="button" className="rule-group-head" onClick={() => toggleKind(group.kind)}>
                                            <span className="style-caret">{open ? '▾' : '▸'}</span>
                                            <span className="rule-group-name">{group.name}</span>
                                            <span className="settings-note settings-note-inline">
                                                {off === 0 ? '全部生效' : `已关闭 ${off} 条`}
                                            </span>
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
                        {ruleOffCount() > 0 && <div className="rule-foot">
                            <button type="button" className="btn" onClick={() => restoreRules()}>全部恢复默认</button>
                        </div>}
                    </>}
                </div>

                {/* 规则之后是提示词：改的是 MCP 工具描述里可编辑的那三段，与规则一样按图种分目录 */}
                <div className="folder">
                    <button type="button" className="folder-toggle" onClick={() => setPromptsOpen(open => !open)}>
                        <span className="style-caret">{promptsOpen ? '▾' : '▸'}</span>
                        <span>提示词设置</span>
                        <span className="settings-note settings-note-inline">
                            {modifiedPrompts === 0 ? '全部默认' : `已修改 ${modifiedPrompts} 种`}
                        </span>
                    </button>
                    {promptsOpen && <>
                        <div className="rule-list" key={promptResetKey}>
                            {PROMPT_DEFAULTS.map(def => (
                                <PromptFolder key={def.kind} def={def} onChanged={() => setPromptsTick(tick => tick + 1)} />
                            ))}
                        </div>
                        {modifiedPrompts > 0 && <div className="rule-foot">
                            <button type="button" className="btn" onClick={() => {
                                resetPrompts();
                                setPromptResetKey(key => key + 1);
                                setPromptsTick(tick => tick + 1);
                            }}>全部恢复默认</button>
                        </div>}
                    </>}
                </div>

                <div className="folder">
                    <p className="folder-head">编辑器跳转</p>
                    <div className="model-row">
                        <button type="button" className="btn btn-primary" onClick={openPicker}>选择编辑器</button>
                        {editors !== null && editors.chosen !== '' && (
                            <span className="settings-note settings-note-inline">
                                {`已选 ${editors.chosen}（${chosenRow ? stateText(chosenRow, editors.latest) : '本机现在没找到它'}）`}
                            </span>
                        )}
                    </div>
                    {editors !== null && editors.chosen === '' && (
                        <p className="settings-note">还没点名：跳转发给当前最新活动的编辑器；点上面那枚定一家。</p>
                    )}
                    {editors === null && <p className="settings-note">正在找本机的编辑器…</p>}
                    {editors !== null && editors.installed.length === 0 && (
                        <p className="settings-note">没找到 VS Code 家族的编辑器（装了但不在常见位置？）</p>
                    )}
                    {editors !== null && editors.vsix === '' && (
                        <p className="mcp-detail mcp-bad">自带包里没有扩展（开发态正常；正式版不该这样）</p>
                    )}
                </div>

                <div className="settings-foot">
                    <button type="button" className="btn" onClick={() => void shellInvoke('open_log_dir').catch(() => undefined)}>打开日志</button>
                    <button type="button" className="btn" aria-haspopup="dialog" onClick={() => setTipping(true)}>打赏作者</button>
                </div>

                <p className="settings-version">版本号：v{__APP_VERSION__}</p>
            </div>

            {pickerOpen && editors && <EditorPickDialog status={editors} onDone={closePicker} />}
            {tipping && <TipDialog onClose={() => setTipping(false)} />}
        </section>
    );
}

/**
 * 一种图的提示词目录：展开后三段可编辑，保存写覆盖，恢复默认取回内置文本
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
                <span className="style-caret">{open ? '▾' : '▸'}</span>
                <span className="rule-group-name">{def.name}</span>
                <span className="settings-note settings-note-inline">{custom ? '已修改' : '默认'}</span>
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
                    {saved && <span className="settings-note settings-note-inline">已保存，重新连接 MCP 后生效</span>}
                </div>
            </div>}
        </div>
    );
}
