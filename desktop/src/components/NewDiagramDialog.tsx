/* 新图模态框 */

import { useMemo, useState } from 'react';
import { addLocalDiagram } from '../diagrams.ts';
import { tauri } from '../tauri.ts';
import { DIAGRAM_KIND_NAMES, type DiagramKind } from '../umlTool/kinds.ts';
import { INPUT_SCHEMA, fixRequest, promptOf } from '../umlTool/promptText.ts';
import { validation } from '../umlTool/validation/validation.ts';

/** 上次用的目录记在哪：换个图不用再翻一遍文件夹 */
const ROOT_KEY = 'xiao:uml-root';

/** 图种按钮：次序与提示词资产一致 */
const PROMPTS: { key: DiagramKind; label: string }[] =
    (Object.keys(INPUT_SCHEMA) as DiagramKind[]).map(key => ({ key, label: DIAGRAM_KIND_NAMES[key] }));

/** 空白画布里那第一份内容：各图校验器认可的最小骨架 */
const BLANK_DRAFTS: Record<DiagramKind, Record<string, unknown>> = {
    class: { classes: [{ id: 'c1', name: '类1', attributes: [], methods: [] }], relations: [] },
    usecase: { actors: [], useCases: [{ id: 'u1', label: '用例1' }], relations: [] },
    activity: { lanes: [], nodes: [{ id: 'n1', kind: 'initial' }], edges: [] },
    sequence: {
        participants: [{ id: 'P1', kind: 'actor', label: '参与者1' }, { id: 'P2', kind: 'control', label: '系统' }],
        steps: [{ from: 'P1', to: 'P2', kind: 'sync', text: '消息' }],
    },
    er: { entities: [{ id: 'E1', label: '实体1', attributes: [] }], relations: [] },
    flow: { nodes: [{ id: 'n1', kind: 'start' }], edges: [] },
};

/**
 * @param key 图种
 * @returns 该图种可直接画的空白画布 JSON：点按钮填进输入框，改改就能画
 */
function blankCanvasOf(key: DiagramKind): string {
    return JSON.stringify({ kind: key, title: `${DIAGRAM_KIND_NAMES[key]}空白画布`, ...BLANK_DRAFTS[key] }, null, 2);
}

/**
 * @param onClose 关掉（存好了 / 取消）
 * @returns 弹窗
 */
export function NewDiagramDialog({ onClose }: { onClose: () => void }): React.JSX.Element {
    const [name, setName] = useState('');
    const [root, setRoot] = useState(() => localStorage.getItem(ROOT_KEY) ?? '');
    const [source, setSource] = useState('');
    /** 表单自身的问题（没选目录/没贴源）：不拿去问对话模型，旁边不配复制钮 */
    const [formError, setFormError] = useState<string | null>(null);
    /** 渲染或写盘失败：要能整段复制走让别的模型改 */
    const [runtimeProblem, setRuntimeProblem] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    /** 刚才点过哪张图：复制错误时一并带上那份提示词，别处模型才照着同一份格式改 */
    const [picked, setPicked] = useState<DiagramKind | null>(null);
    /** 刚点过谁（按钮上回一句「✓ 图种」） */
    const [copied, setCopied] = useState<string | null>(null);

    /* 静态检查跟着输入走：贴进来就知道拼不拼得出图，不必等点了「画」才报 */
    const checked = useMemo(() => (source.trim() ? validation(source) : null), [source]);
    /** 那行该怎么写字、该亮什么色：拦下红、只提醒黄、通过绿 */
    const check = checked ? checkLineOf(checked) : null;

    /** 📁：系统目录选择框；选到哪个目录，图就落在哪个目录 */
    async function pickRoot(): Promise<void> {
        const picked = await tauri()?.dialog?.open({ directory: true });
        if (picked) setRoot(picked);
    }

    /** 点图种钮：填空白画布、提示词一并复制走备用 */
    async function startCanvas(key: DiagramKind): Promise<void> {
        setSource(blankCanvasOf(key));
        setPicked(key);
        setRuntimeProblem(null);
        setCopied(null);
        try {
            await navigator.clipboard.writeText(promptOf(key));
            setCopied(key);
            setFormError(null);
        } catch {
            setFormError('空白画布已填好；提示词复制失败（剪贴板不让用）');
        }
    }

    /** 错误右边那枚小钮：错误 + 原提示词 + 贴的源一起复制，拿到别处就能让模型改 */
    async function copyProblem(problem: string, where: 'static' | 'runtime'): Promise<void> {
        try {
            await navigator.clipboard.writeText(fixRequest(problem, source, picked));
            setCopied(where);
        } catch {
            setFormError('复制失败（剪贴板不让用）');
        }
    }

    /** 提交时复用输入检查结果，能构图就允许保存。 */
    async function submit(): Promise<void> {
        if (!root.trim()) return setFormError('先选一个目录（图的落点）');
        if (!source.trim()) return setFormError('先贴一段源：点上面的按钮复制提示词，让对话模型生成后贴回来');
        if (!checked?.spec) return setFormError('这段源连图都拼不出来：先把框底下那条改掉');
        setBusy(true);
        setFormError(null);
        setRuntimeProblem(null);
        localStorage.setItem(ROOT_KEY, root);
        const done = await addLocalDiagram(root, name.trim(), checked);
        setBusy(false);
        if (!done.ok) return setRuntimeProblem(done.problem);
        onClose();
    }

    /* 半透明遮罩从顶栏下沿起铺：拖拽栏露在外面，弹窗开着也能拖窗口 */
    return (
        <div className="overlay overlay-under-titlebar" onClick={onClose}>
            <div className="dialog dialog-paged" onClick={e => e.stopPropagation()}>
                <h3>＋ 新图</h3>
                <label className="dialog-label">点一下复制提示词，让对话模型返回 JSON</label>
                <div className="prompt-grid">
                    {PROMPTS.map(item => (
                        <button key={item.key} type="button" className="btn" onClick={() => void startCanvas(item.key)}>
                            {copied === item.key ? `✓ ${item.label}` : item.label}
                        </button>
                    ))}
                </div>

                <label className="dialog-label">图名</label>
                <input value={name} onChange={e => setName(e.target.value)} placeholder="order-model" />
                <label className="dialog-label">落盘目录</label>
                <div className="model-row">
                    <input value={root} onChange={e => { setRoot(e.target.value); setFormError(null); }} placeholder="D:\某个项目" />
                    <button type="button" className="btn" onClick={() => void pickRoot()}>📁</button>
                </div>
                <label className="dialog-label">源：结构化 JSON</label>
                <textarea
                    className="dialog-area"
                    value={source}
                    onChange={e => { setSource(e.target.value); setRuntimeProblem(null); setCopied(null); }}
                    placeholder={'{ "classes": [ … ], "relations": [ … ] }'}
                    rows={10}
                />

                {checked && check && (
                    <div className={`check-line check-${check.tone}`}>
                        <span className="check-text">{check.text}</span>
                        {(!checked.spec || checked.error.length > 0) && (
                            <button type="button" className="btn btn-mini" title="把问题连同源一起复制，交给对话模型修正"
                                onClick={() => void copyProblem(joinIssues(checked.error), 'static')}>
                                {copied === 'static' ? '已复制' : '复制'}
                            </button>
                        )}
                    </div>
                )}
                {runtimeProblem && (
                    <div className="check-line check-bad">
                        <span className="check-text">{runtimeProblem}</span>
                        <button type="button" className="btn btn-mini" title="把错误连同源一起复制，交给对话模型修正"
                            onClick={() => void copyProblem(runtimeProblem, 'runtime')}>
                            {copied === 'runtime' ? '已复制' : '复制'}
                        </button>
                    </div>
                )}
                {formError && <p className="dialog-error">{formError}</p>}

                <div className="dialog-actions">
                    <button type="button" className="btn" onClick={onClose}>取消</button>
                    <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void submit()}>
                        {busy ? '画…' : '画'}
                    </button>
                </div>
            </div>
        </div>
    );
}

/** 校验回执（validation 的返回值） */
type ValidationOutcome = ReturnType<typeof validation>;

/**
 * @param issues 校验问题列表
 * @returns 拼成一段可复制的问题描述
 */
function joinIssues(issues: ValidationOutcome['error']): string {
    return issues.map(issue => issue.info).join('；');
}

/**
 * 静态检查那行的话与色：拼不出图的红、有问题但照画的红、只提醒不拦的黄、通过的绿
 * @param checked 校验回执
 * @returns 色档与那行字
 */
function checkLineOf(checked: ValidationOutcome): { tone: 'ok' | 'warn' | 'bad'; text: string } {
    if (!checked.spec) return { tone: 'bad', text: `静态检查没过：${joinIssues(checked.error)}` };
    if (checked.error.length) {
        const warnings = checked.warnings.length ? `；提醒：${joinIssues(checked.warnings)}` : '';
        return { tone: 'bad', text: `静态检查发现问题（图仍会画）：${joinIssues(checked.error)}${warnings}` };
    }
    return checked.warnings.length
        ? { tone: 'warn', text: `静态检查提醒（图仍会画）：${joinIssues(checked.warnings)}` }
        : { tone: 'ok', text: `静态检查通过：${DIAGRAM_KIND_NAMES[checked.spec.kind]}` };
}
