/** 图种及对应中文 */
export const DIAGRAM_KIND_NAMES = {
    class: '类图', usecase: '用例图', sequence: '顺序图', activity: '活动图', flow: '流程图', er: 'ER 图',
};

export type DiagramKind = keyof typeof DIAGRAM_KIND_NAMES;

/** @param kind 任意值 @returns 图种代码；不认识给 null */
export function normalizeKind(kind: unknown) {
    return typeof kind === 'string' && Object.keys(DIAGRAM_KIND_NAMES).includes(kind) ? (kind as DiagramKind) : null;
}
