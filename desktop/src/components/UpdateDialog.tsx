import { useEffect, useState } from 'react';
import type { UpdateWire } from '../diagrams.ts';
import { shellInvoke } from '../tauri.ts';
import { Markdown } from './Markdown.tsx';

/*
 * 更新弹窗：发现新版时自动摆出来，用户点「立即更新」后才开始下载；
 * 下载中显示进度条，下完由 Rust 立即安装并重启。安装失败时这一份字节还在内存里，
 * 弹窗原地给「重试安装」，不用重新下载。
 *
 * 重要版本（update.mandatory）启动就自己下，弹窗不给「稍后」，Esc 与点遮罩也关不掉。
 */

/**
 * @param update 更新快照（Rust 那份状态的视图）
 * @param onClose 收起弹窗；下载会继续，顶栏那枚标记还看得见进度
 * @returns 可更新 / 下载中 / 安装失败三种状态共用的模态框
 */
export function UpdateDialog({ update, onClose }: { update: UpdateWire; onClose: () => void }): React.JSX.Element | null {
    const [actionError, setActionError] = useState('');
    const version = update.version ?? '';
    /* 重要版本没得稍后：弹窗只能等它下完装完 */
    const mandatory = update.mandatory;

    /* Esc 收起；下载中收起也不停，后台线程接着下。重要版本不理 Esc */
    useEffect(() => {
        const onKey = (event: KeyboardEvent): void => { if (event.key === 'Escape' && !mandatory) onClose(); };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [onClose, mandatory]);

    /* 换一版或换一种状态，上一次按钮报的错就不作数了 */
    useEffect(() => { setActionError(''); }, [update.phase, version]);

    if (update.phase !== 'available' && update.phase !== 'downloading' && update.phase !== 'ready') return null;

    const problem = actionError || update.message || '';
    const failed = update.phase === 'ready';

    /**
     * @param cmd 要跑的更新命令
     * @returns 无；命令报错就摆在弹窗里
     */
    function run(cmd: string): void {
        setActionError('');
        void shellInvoke(cmd).catch(error => setActionError(messageOf(error)));
    }

    return (
        <div className="overlay overlay-under-titlebar" onClick={mandatory ? undefined : onClose}>
            <div className="dialog update-dialog" onClick={event => event.stopPropagation()}>
                <h3>
                    {update.phase === 'available'
                        ? `${mandatory ? '重要版本' : '发现新版本'} v${version}`
                        : update.phase === 'downloading'
                            ? `正在下载 v${version}`
                            : `更新到 v${version} 没成功`}
                </h3>

                {update.phase === 'available' && <>
                    <p className="update-dialog-sub">
                        {mandatory
                            ? '这一版需要更新后才能继续使用，下载完成后会自动安装并重启应用。'
                            : '下载完成后会自动安装并重启应用。'}
                    </p>
                    <div className="update-notes">
                        {update.notes
                            ? <Markdown text={update.notes} />
                            : <p className="update-empty">无更新说明</p>}
                    </div>
                    {problem && <p className="update-dialog-error">{problem}</p>}
                    <div className="update-actions">
                        {!mandatory && <button type="button" className="btn" onClick={onClose}>稍后</button>}
                        <button type="button" className="btn btn-primary" onClick={() => run('update_download')}>
                            {problem ? '重新下载' : '立即更新'}
                        </button>
                    </div>
                </>}

                {update.phase === 'downloading' && <>
                    <div className="update-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={update.pct}>
                        <div className="update-progress-fill" style={{ width: `${update.pct}%` }} />
                    </div>
                    <p className="update-progress-text">正在下载 v{version}（{update.pct}%）…</p>
                    {!mandatory && (
                        <div className="update-actions">
                            <button type="button" className="btn" onClick={onClose}>收起</button>
                        </div>
                    )}
                </>}

                {failed && <>
                    <p className="update-dialog-error">{problem || '安装器没有给出原因'}</p>
                    <p className="update-dialog-sub">安装包已经下好，重试不用重新下载。</p>
                    <div className="update-actions">
                        {!mandatory && <button type="button" className="btn" onClick={onClose}>稍后</button>}
                        <button type="button" className="btn btn-primary" onClick={() => run('install_update')}>重试安装</button>
                    </div>
                </>}
            </div>
        </div>
    );
}

/**
 * @param reason 任意异常
 * @returns 可读的一句话
 */
function messageOf(reason: unknown): string {
    return reason instanceof Error ? reason.message : String(reason);
}
