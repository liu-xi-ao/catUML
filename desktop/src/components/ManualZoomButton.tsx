/*
 * 手改区右上角的缩放读数：只在缩放过时露面，点一下回到原始大小。
 * 悬停把读数换成「还原」，一眼看得出这枚钮是做什么的。
 */

/**
 * @param zoom 当前显示倍数（1 是原始大小，此时不出钮）
 * @param onReset 点了回到原始大小
 * @returns 读数与「还原」叠在同一格切换的胶囊钮
 */
export function ManualZoomButton({ zoom, onReset }: { zoom: number; onReset: () => void }): React.JSX.Element | null {
    if (zoom === 1) return null;

    return (
        <button type="button" className="btn btn-mini manual-zoom" onClick={onReset}>
            <span className="manual-zoom-read">{Math.round(zoom * 100)}%</span>
            <span className="manual-zoom-reset">还原</span>
        </button>
    );
}
