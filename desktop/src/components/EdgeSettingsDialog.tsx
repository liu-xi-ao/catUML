/*
 * 关系线的设置弹窗：种类、线上字、两端重数、虚实与走法一次摆开，点「确定」一起落到模型上。
 * 画布上只留删除钮，双击线才进这里；取消/点遮罩/Esc 都原样退出。
 */

import { useEffect, useState } from 'react';
import type { EdgeDraft, EdgeMode } from '../umlTool/editor/classEditor.ts';
import type { ClassRelationKind } from '../umlTool/validation/classValidation.ts';
import { SuggestionCombo } from './SuggestionCombo.tsx';

/** 关系种类下拉：六种关系，继承多一档虚拟继承（落到 generalize + virtual） */
const KIND_OPTIONS: readonly { value: string; name: string }[] = [
    { value: 'assoc', name: '关联' },
    { value: 'generalize', name: '继承' },
    { value: 'generalize:virtual', name: '虚拟继承' },
    { value: 'implement', name: '实现' },
    { value: 'compose', name: '组合' },
    { value: 'aggregate', name: '聚合' },
    { value: 'depend', name: '依赖' },
];

/** 两端重数先给常见几档：聚焦就摆出来，其他写法照样能打 */
const MULTIPLICITY_OPTIONS = ['0..1', '0..*', '1..*', '1..1'] as const;

/**
 * @param draft 草稿 @returns 下拉该亮哪一档：虚拟继承亮带后缀的那档
 */
function kindOptionOf(draft: EdgeDraft): string {
    return draft.kind === 'generalize' && draft.virtual ? 'generalize:virtual' : draft.kind;
}

/**
 * @param value 下拉选中的值 @returns 草稿上落的种类与虚实：只有虚拟继承那档带 virtual
 */
function kindPatchOf(value: string): Partial<EdgeDraft> {
    return value === 'generalize:virtual'
        ? { kind: 'generalize', virtual: true }
        : { kind: value as ClassRelationKind, virtual: false };
}

/**
 * 关系线设置弹窗
 * @param draft 初值（从当前那条关系抄的）
 * @param onCancel 取消：不动模型退出
 * @param onApply 确定：返回问题就留在弹窗里，返回 null 由调用方关窗
 * @returns 模态框
 */
export function EdgeSettingsDialog({ draft: initial, onCancel, onApply }: {
    draft: EdgeDraft;
    onCancel: () => void;
    onApply: (draft: EdgeDraft) => string | null;
}): React.JSX.Element {
    const [draft, setDraft] = useState<EdgeDraft>(() => ({ ...initial }));
    const [problem, setProblem] = useState<string | null>(null);

    useEffect(() => {
        const onKey = (event: KeyboardEvent): void => { if (event.key === 'Escape') onCancel(); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [onCancel]);

    /** @param patch 改哪几样 @returns 无 */
    const patch = (patch: Partial<EdgeDraft>): void => {
        setProblem(null);
        setDraft(now => ({ ...now, ...patch }));
    };
    /** @returns 无：把草稿交上去，问题留在弹窗里 */
    const submit = (): void => setProblem(onApply(draft));

    return (
        <div className="overlay overlay-under-titlebar" onClick={onCancel}>
            <div className="dialog edge-settings" onClick={event => event.stopPropagation()}>
                <h3>关系设置</h3>
                <div className="dialog-inline-row">
                    <label className="dialog-inline" htmlFor="edge-settings-kind">
                        <span className="dialog-label">关系种类</span>
                        <select id="edge-settings-kind" value={kindOptionOf(draft)}
                            onChange={event => patch(kindPatchOf(event.target.value))}>
                            {KIND_OPTIONS.map(option =>
                                <option key={option.value} value={option.value}>{option.name}</option>)}
                        </select>
                    </label>
                    <label className="dialog-inline" htmlFor="edge-settings-route">
                        <span className="dialog-label">走法</span>
                        <select id="edge-settings-route" value={draft.route}
                            onChange={event => patch({ route: event.target.value as EdgeMode })}>
                            <option value="diagonal">八向型</option>
                            <option value="manhattan">正交型</option>
                        </select>
                    </label>
                </div>

                <label className="dialog-label" htmlFor="edge-settings-label">线上标注</label>
                <input id="edge-settings-label" value={draft.label} placeholder="可留空"
                    onChange={event => patch({ label: event.target.value })} />

                <div className="cls-dialog-row">
                    <label>
                        <span className="dialog-label">起点重数</span>
                        <SuggestionCombo value={draft.fromMult} suggestions={MULTIPLICITY_OPTIONS}
                            onChange={fromMult => patch({ fromMult })} />
                    </label>
                    <label>
                        <span className="dialog-label">终点重数</span>
                        <SuggestionCombo value={draft.toMult} suggestions={MULTIPLICITY_OPTIONS}
                            onChange={toMult => patch({ toMult })} />
                    </label>
                </div>

                {problem && <p className="dialog-error">{problem}</p>}
                <div className="dialog-actions">
                    <button type="button" className="btn" onClick={onCancel}>取消</button>
                    <button type="button" className="btn btn-primary" onClick={submit}>确定</button>
                </div>
            </div>
        </div>
    );
}
