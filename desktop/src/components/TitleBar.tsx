/*
 * 自绘的窗口顶栏：品牌色拖动条 + 三个窗口钮，中段留给看图操作（由图看区投过来）。
 *
 * 原生标题栏染不了任意色（Windows 只跟系统主题走），要跟 logo 底板同色只能自己画——
 * 所以 tauri.conf.json 关了 decorations，拖动靠 data-tauri-drag-region。
 *
 * 窗口操作经 withGlobalTauri 暴露的全局 __TAURI__ 走，不为三个按钮引整包 @tauri-apps/api。
 * 浏览器里开发（没有 __TAURI__）时，按钮安安静静地变成 no-op，不挡调试。
 */

import { useEffect, useState, useSyncExternalStore } from 'react';
import { UpdateDialog } from './UpdateDialog.tsx';
import { UpdatePill } from './UpdatePill.tsx';
import { diagrams } from '../diagrams.ts';
import { tauri } from '../tauri.ts';

function currentWindow() {
    return tauri()?.window?.getCurrentWindow();
}

/**
 * @param onConnect 点「MCP 连接」做什么 @param onSettings 点齿轮做什么
 * @param onActionsHost 中段的落脚处：看图区把操作按钮投到这里
 * @returns 顶栏
 */
export function TitleBar({ onConnect, onSettings, onActionsHost }: {
    onConnect?: () => void;
    onSettings?: () => void;
    onActionsHost?: (host: HTMLDivElement | null) => void;
}): React.JSX.Element {
    const { update } = useSyncExternalStore(diagrams.subscribe, diagrams.getSnapshot);
    const [updateOpen, setUpdateOpen] = useState(false);

    /* 查到新版或安装失败就自动摆出弹窗；用户点「稍后」关掉后，靠顶栏那枚标记再打开。
       重要版本启动就在下，下载这一拍也得把弹窗亮出来（它也关不掉） */
    useEffect(() => {
        const show = update?.phase === 'available' || update?.phase === 'ready'
            || (update?.mandatory === true && update?.phase === 'downloading');
        if (show) setUpdateOpen(true);
    }, [update?.phase, update?.version, update?.mandatory]);

    return (
        <>
            <div className="titlebar" data-tauri-drag-region>
                <div className="titlebar-left" data-tauri-drag-region>
                    {/* 标题位置放接入入口：拖动区只认挂了属性的元素本身，按钮自己不带着拖 */}
                    {onConnect && (
                        <button type="button" className="titlebar-connect" title="接入 MCP：检测并复制配置" onClick={onConnect}>
                            MCP 连接
                        </button>
                    )}
                    {/* 齿轮紧挨接入钮：node 路径与规则提示词是「图库之外」的事，挂在窗口层贴切 */}
                    {onSettings && (
                        <button
                            type="button"
                            className="titlebar-gear"
                            title="设置：node 路径、规则与提示词"
                            onClick={onSettings}
                        >
                            ⚙️
                        </button>
                    )}
                </div>
                {/* 中段空着：看图区正看着一张图时，把那一排操作（手改 / 文件夹 / 体检 / 源 / 导出）投进来 */}
                <div className="titlebar-center" data-tauri-drag-region ref={onActionsHost} />
                <div className="titlebar-right">
                    {/* 更新标记：贴在窗口钮左边，有话说才冒头（检查中、已是最新都不冒） */}
                    {update && <UpdatePill update={update} onOpen={() => setUpdateOpen(true)} />}
                    <div className="titlebar-controls">
                        <button type="button" title="最小化" onClick={() => currentWindow()?.minimize()}>─</button>
                        <button type="button" title="最大化" onClick={() => currentWindow()?.toggleMaximize()}>▢</button>
                        <button type="button" title="关闭" className="titlebar-close" onClick={() => currentWindow()?.close()}>✕</button>
                    </div>
                </div>
            </div>

            {update && updateOpen && <UpdateDialog update={update} onClose={() => setUpdateOpen(false)} />}
        </>
    );
}
