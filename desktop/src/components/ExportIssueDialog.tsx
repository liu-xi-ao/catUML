/*
 * 导出前的提醒：图上还有错误或提醒时，先把数报清楚，再由用户决定导不导。
 * 问题不拦导出——要导的永远按现在图上的样子生成。
 */

import type { DiagramIssues } from '../umlTool/xiaoFile.ts';

/**
 * 「图里还有问题」的模态框
 * @param issues 错误与提醒条数
 * @param onCancel 不导了，留在看图区
 * @param onExport 照导，按现在图上的样子生成
 * @returns 模态框
 */
export function ExportIssueDialog({ issues, onCancel, onExport }: {
    issues: DiagramIssues;
    onCancel: () => void;
    onExport: () => void;
}): React.JSX.Element {
    return (
        <div className="overlay overlay-under-titlebar" onClick={onCancel}>
            <div className="dialog" onClick={event => event.stopPropagation()}>
                <p className="dialog-hint">这张图还有{countsTextOf(issues)}。确定导出？</p>
                <div className="dialog-actions">
                    <button type="button" className="btn" onClick={onCancel}>取消</button>
                    <button type="button" className="btn btn-primary" autoFocus onClick={onExport}>仍要导出</button>
                </div>
            </div>
        </div>
    );
}

/**
 * @param issues 错误与提醒条数
 * @returns 只报非零的那几档：「2 个错误、1 个提醒」
 */
function countsTextOf(issues: DiagramIssues): string {
    return [issues.error > 0 ? `${issues.error} 个错误` : '', issues.warn > 0 ? `${issues.warn} 个提醒` : '']
        .filter(text => text !== '')
        .join('、');
}
