/*
 * 左栏收不收：外壳（网格列宽、左栏顶栏那两枚钮）与手改区顶栏（收起后顶替它位置的「展开」钮）
 * 共读这一份。
 */

/** 收起与否记在这儿：只记布尔，不涉及任何图数据 */
const KEY = 'xiao.sidebar.collapsed';

/** @returns 上次是不是收着的；读不到（隐私模式会抛）就当没收起 */
function readCollapsed(): boolean {
    try { return localStorage.getItem(KEY) === '1'; } catch { return false; }
}

/** @param collapsed 这一次收起与否；写不进去就算了，为一次展开不了弹横幅不值得 */
function remember(collapsed: boolean): void {
    try { localStorage.setItem(KEY, collapsed ? '1' : '0'); } catch { /* 记不住就算了 */ }
}

let open = !readCollapsed();
const listeners = new Set<() => void>();

/** 左栏开合的唯一一份：谁要跟着它变就 subscribe，谁要按钮就 toggle */
export const leftRail = {
    /**
     * @param listener 状态变了要叫谁
     * @returns 退订
     */
    subscribe(listener: () => void): () => void {
        listeners.add(listener);
        return () => listeners.delete(listener);
    },
    /** @returns 现在是不是展开着 */
    isOpen: (): boolean => open,
    /** 收起 / 展开，顺手把习惯记下来 */
    toggle(): void {
        open = !open;
        remember(!open);
        for (const notify of listeners) notify();
    },
};
