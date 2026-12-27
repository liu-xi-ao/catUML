/*
 * 选跳转编辑器的弹窗：应用自己探到的 VS Code 家族编辑器列成一家一行，
 * 点一家就是三步——记成跳转目标、查这家装没装扩展、没装就装 / 装的是旧版就更新。
 * 探测全在壳里（jump.rs 的 editor_status），这边只管把结局说清楚，装完就地重读一遍。
 */

import { useState } from 'react';
import { flash } from '../diagrams.ts';
import { shellInvoke } from '../tauri.ts';

/** Rust jump.rs 的 InstalledEditor / EditorStatus / ConnectOutcome 原样 */
export type InstalledEditor = { name: string; running: boolean; ext_version: string; ext_latest: boolean };
export type EditorStatus = { installed: InstalledEditor[]; chosen: string; vsix: string; latest: string };
type ConnectOutcome = { editor: string; state: string; ok: boolean; detail: string };

/** 一家此刻该走哪一步：没装 / 旧版待更新 / 已是最新 */
function stepOf(e: InstalledEditor): 'install' | 'update' | 'current' {
    if (e.ext_version === '') return 'install';
    return e.ext_latest ? 'current' : 'update';
}

/** 走到一半时那一行说的那句 */
const BUSY_TEXT = { install: '正在装扩展…', update: '正在更新…', current: '正在选定…' } as const;

/** @param e 一家编辑器 @param latest 自带包那版 @returns 那一行的状态话 */
export function stateText(e: InstalledEditor, latest: string): string {
    const step = stepOf(e);
    if (step === 'install') return '扩展未装';
    if (step === 'update') return `扩展 ${e.ext_version}，待更新到 ${latest}`;
    return `扩展 ${e.ext_version}（最新）`;
}

/**
 * @param status 进弹窗时探到的那份读数 @param onDone 选完（无论成没成）——调用方关弹窗并重读状态
 * @returns 选编辑器的弹窗
 */
export function EditorPickDialog({ status, onDone }: { status: EditorStatus; onDone: () => void }): React.JSX.Element {
    /** 弹窗自己这份读数：装完就地换新，点完的那一行立刻从「未装」变「最新」 */
    const [live, setLive] = useState(status);
    const [busy, setBusy] = useState('');
    const [result, setResult] = useState<ConnectOutcome | null>(null);

    /** 选定一家：壳里一口气做记名 → 查扩展 → 装/更新，等待期间那一行自己说在干什么 */
    async function pick(e: InstalledEditor): Promise<void> {
        setBusy(e.name);
        setResult(null);
        try {
            const out = await shellInvoke<ConnectOutcome>('pick_editor', { name: e.name });
            setResult(out);
            flash(`${e.name}：${out.detail}`, out.ok ? 'ok' : 'error');
        } catch (err) {
            setResult({ editor: e.name, state: 'failed', ok: false, detail: String(err) });
            flash(String(err), 'error');
        }
        /* 结局不论成败都重读：装完的那行要变「最新」，装失败的那行还报着原来那个版本 */
        await shellInvoke<EditorStatus>('editor_status').then(setLive).catch(() => undefined);
        setBusy('');
    }

    return (
        <div className="overlay overlay-under-titlebar" onClick={onDone}>
            <div className="dialog" onClick={ev => ev.stopPropagation()}>
                <h3>选择编辑器</h3>
                <p className="dialog-hint">点一家：装好跳转扩展才能选中整段代码。没装的当场装，装着旧版的当场更新。</p>

                <div className="editor-list">
                    {live.installed.length === 0 && (
                        <p className="settings-note">没找到 VS Code 家族的编辑器（装了但不在常见位置？）</p>
                    )}
                    {live.installed.map(e => (
                        <button
                            type="button"
                            key={e.name}
                            className={`editor-pick${e.name === live.chosen ? ' on' : ''}`}
                            disabled={busy !== ''}
                            onClick={() => void pick(e)}
                        >
                            <span className="editor-pick-name">{e.name}</span>
                            <span className={`link link-${e.running ? 'ready' : 'closed'}`}>{e.running ? '在线' : '未开'}</span>
                            <span className="editor-pick-state">
                                {busy === e.name ? BUSY_TEXT[stepOf(e)] : stateText(e, live.latest)}
                            </span>
                        </button>
                    ))}
                </div>

                {live.vsix === '' && <p className="mcp-detail mcp-bad">自带包里没有扩展（开发态正常；正式版不该这样）</p>}
                {result && <p className={`mcp-detail ${result.ok ? 'mcp-ok' : 'mcp-bad'}`}>{result.editor}：{result.detail}</p>}
                {(result?.state === 'installed' || result?.state === 'updated') && (
                    <p className="settings-note">装好后重载编辑器窗口（Ctrl+Shift+P → Reload Window）才生效。</p>
                )}

                <div className="dialog-actions">
                    <button type="button" className="btn btn-primary" onClick={onDone}>完成</button>
                </div>
            </div>
        </div>
    );
}
