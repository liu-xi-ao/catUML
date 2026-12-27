import { useSyncExternalStore } from 'react';
import { leftRail } from '../leftRail.ts';

/**
 * 左栏那颗收 / 展开的小胶囊：左栏顶栏、收起后浮在窗口边、手改区「‹ 返回」左边都用它。
 * 样子照源栏那颗（btn btn-mini），状态与动作都来自 leftRail 那一份，谁摆都不用再传一遍
 * @param className 摆位用的类
 * @param onlyWhenClosed 只在收起时出现：浮在窗口边和手改区那两个用它
 * @returns 小胶囊按钮；收起态朝右（展开），展开态朝左（收起）
 */
export function LeftRailToggle({ className, onlyWhenClosed = false }: {
    className?: string; onlyWhenClosed?: boolean;
}): React.JSX.Element | null {
    const open = useSyncExternalStore(leftRail.subscribe, leftRail.isOpen);
    if (open && onlyWhenClosed) return null;
    return (
        <button type="button" className={`btn btn-mini${className ? ` ${className}` : ''}`}
            title={open ? '收起左栏' : '展开左栏'} onClick={leftRail.toggle}>
            {open ? '‹' : '›'}
        </button>
    );
}
