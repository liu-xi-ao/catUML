import { useEffect, useState } from 'react';
import type { UpdateWire } from '../diagrams.ts';
import { Markdown } from './Markdown.tsx';

/*
 * 顶栏的更新标记。分两类：
 *
 *   可更新 / 下载中 / 安装失败  「新版本 v0.1.1 可更新」「正在下载 42%」——
 *                              点一下打开更新弹窗；真要看进度、点按钮都在弹窗里
 *   刚更新完第一次打开            「已更新到 v0.1.1 · 看看改了什么」——就地展开说明，
 *                              点过「知道了」后靠 localStorage 记住，不再冒头
 *
 * 检查中、已是最新、检查失败都不冒头：用户没要求盯着它做，失败只写日志。
 */

/** 记「哪一版的说明已经看过了」 */
const SEEN_KEY = 'xiao.update.seenVersion';

/** 说明里那一行小标题 */
const HEAD = '这次更新带来的改动';

/**
 * @param update 更新快照（Rust 那份状态的视图）
 * @param onOpen 点可操作的那几拍：打开更新弹窗
 * @returns 那枚胶囊；没有可说的时什么都不画
 */
export function UpdatePill({ update, onOpen }: { update: UpdateWire; onOpen: () => void }): React.JSX.Element | null {
    const [open, setOpen] = useState(false);
    const current = update.current;

    /* 首次运行：悄悄把当前版本记成「已看过」，标记不冒头。
       写在读之前——顺序反了的话，同一帧里 current 与 seen(空) 对不上，当场冒一枚假的「已更新」 */
    if (current && readSeen() === null) rememberSeen(current);

    useEffect(() => {
        if (!open) return;
        const close = (): void => setOpen(false);
        const onKey = (event: KeyboardEvent): void => { if (event.key === 'Escape') close(); };
        document.addEventListener('click', close);
        document.addEventListener('keydown', onKey);
        return () => {
            document.removeEventListener('click', close);
            document.removeEventListener('keydown', onKey);
        };
    }, [open]);

    /* 有动作可做的那几拍：胶囊只是一个入口，细节在更新弹窗里 */
    if (update.phase === 'available' || update.phase === 'downloading' || update.phase === 'ready') {
        const failed = update.phase === 'ready';
        const label = failed
            ? `更新到 v${update.version} 没成功 · 点此查看`
            : update.phase === 'downloading'
                ? `正在下载 v${update.version}（${update.pct}%）`
                : `新版本 v${update.version} 可更新`;
        return (
            <div className="update-pill-wrap">
                <button type="button" className={`update-pill${failed ? ' update-pill-fail' : ''}`}
                    title={label} onClick={onOpen}>
                    {label}
                </button>
            </div>
        );
    }

    /* 刚更新过：说明只摆一次，「知道了」之后不再出现 */
    const updated = current && update.currentNotes && current !== readSeen() ? current : null;
    if (!updated) return null;

    /** 「知道了」：记下这一版看过了，标记从此不再出现 */
    const ack = (): void => {
        rememberSeen(updated);
        setOpen(false);
    };

    return (
        <div className="update-pill-wrap">
            <button
                type="button"
                className="update-pill"
                aria-expanded={open}
                title={`已更新到 v${updated}`}
                onClick={event => { event.stopPropagation(); setOpen(!open); }}
            >
                已更新到 v{updated}
            </button>

            {open && (
                <div className="update-panel" onClick={event => event.stopPropagation()}>
                    <p className="update-panel-head">已更新到 v{updated}</p>
                    <p className="update-panel-sub">{HEAD}</p>
                    <div className="update-notes">
                        {update.currentNotes
                            ? <Markdown text={update.currentNotes} />
                            : <p className="update-empty">无更新说明</p>}
                    </div>
                    <div className="update-actions">
                        <button type="button" className="btn btn-primary" onClick={ack}>知道了</button>
                    </div>
                </div>
            )}
        </div>
    );
}

/**
 * @returns 上一次「知道了」记下的版本；没记过、或读不到（隐私模式会抛）就是 null
 */
function readSeen(): string | null {
    try { return localStorage.getItem(SEEN_KEY); } catch { return null; }
}

/**
 * @param version 这一版的版本号
 * @returns 无；记不住就算了，大不了下次开面板再问一遍
 */
function rememberSeen(version: string): void {
    try { localStorage.setItem(SEEN_KEY, version); } catch { /* 记不住就算了 */ }
}
