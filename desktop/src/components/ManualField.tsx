/*
 * 手改图浮层里的通用小输入框：失焦或回车才落定（免得每敲一下都记一笔撤回）。
 * 手改面板共用这一份，字段名同时当占位。
 */

/**
 * @param label 字段名（同时当占位） @param value 初始字 @param onCommit 落定时交出去的字
 * @returns 输入框
 */
export function ManualField({ label, value, onCommit }: { label: string; value: string; onCommit: (value: string) => void }): React.JSX.Element {
    return <input className="manual-field" title={label} placeholder={label} defaultValue={value}
        onBlur={event => onCommit(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }} />;
}
