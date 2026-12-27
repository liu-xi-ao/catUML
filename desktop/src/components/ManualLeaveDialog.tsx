/*
 * 手改工作区的返回守卫：有没保存的改动时，问一句要不要先存。
 * 保存成功才真的返回；保存失败就留在这儿，红字由 Flash 说。
 */

/**
 * 「有未保存的改动」的模态框
 * @param onCancel 留在这儿接着改
 * @param onDiscard 不保存，直接返回（这次改动丢掉）
 * @param onSave 保存到原图再返回
 * @returns 模态框
 */
export function ManualLeaveDialog({ onCancel, onDiscard, onSave }: {
    onCancel: () => void;
    onDiscard: () => void;
    onSave: () => void;
}): React.JSX.Element {
    return (
        <div className="overlay overlay-under-titlebar" onClick={onCancel}>
            <div className="dialog" onClick={event => event.stopPropagation()}>
                <h3>还有没保存的改动</h3>
                <p className="dialog-hint">直接返回的话，这次改的位置和文字都会丢掉。</p>
                <div className="dialog-actions">
                    <button type="button" className="btn" onClick={onCancel}>取消</button>
                    <button type="button" className="btn btn-danger" onClick={onDiscard}>不保存</button>
                    <button type="button" className="btn btn-primary" onClick={onSave}>保存</button>
                </div>
            </div>
        </div>
    );
}
