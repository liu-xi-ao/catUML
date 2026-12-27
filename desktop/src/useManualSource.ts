import { useRef, useState } from 'react';
import { validation } from './umlTool/validation/validation.ts';
import { checkManualInput, type ManualModel } from './umlTool/editor/manualCheck.ts';
import type { DiagramKind } from './umlTool/kinds.ts';

type Snapshot = { input: unknown; checked: ReturnType<typeof validation> };

/**
 * 手改会话里那份源 JSON 的账：当前值，以及每份模型对象对应的源（撤回时按模型找回来）
 * @param manual 进入手改区的模型与源 @param kind 实际图种（用例与 ER 共用面板）
 * @returns 当前问题表与源操作；视觉调整和撤回复用已有检查结果
 */
export function useManualSource<M extends ManualModel>(manual: Snapshot & { model: M; kind: DiagramKind }, kind = manual.kind) {
    const current = useRef<Snapshot>({ input: manual.input, checked: manual.checked });
    const byModel = useRef(new WeakMap<M, Snapshot>());
    if (!byModel.current.has(manual.model)) byModel.current.set(manual.model, current.current);
    const [issues, setIssues] = useState(() => checkManualInput(kind, manual.input, manual.model, manual.checked));

    /** @param model 当前模型 @param next 对应的源与检查结果 @returns 无 */
    function select(model: M, next: Snapshot): void {
        current.current = next;
        byModel.current.set(model, next);
        setIssues(checkManualInput(kind, next.input, model, next.checked));
    }

    return {
        /** @returns 当前源 JSON */
        get: (): unknown => current.current.input,
        issues,
        snapshot: (): Snapshot => current.current,
        /** @param model 新模型 @param input 对应的源 @returns 无；两者一起记下 */
        commit: (model: M, input: unknown): void => {
            select(model, input === current.current.input ? current.current : { input, checked: validation(input) });
        },
        /** @param model 只动了模型的视觉操作 @returns 无；把当前源挂到这份模型上 */
        keep: (model: M): void => {
            byModel.current.set(model, current.current);
        },
        /** @param model 撤回后的模型 @returns 无 */
        restore: (model: M): void => select(model, byModel.current.get(model) ?? current.current),
    };
}
