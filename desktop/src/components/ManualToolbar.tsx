/*
 * 手改区右边那一列工具：最上面是鼠标箭头（拖动/选择），中间按图种摆可加的元素，
 * 最下面按图种摆线型（默认只有关联线，用例图多 «include»/«extend» 与继承两档）。
 * 选中哪个由面板记着（active），这里只管摆按钮、把点到的 key 报回去。
 *
 * key 的约定：'select' 是拖动状态、'line' / 'line:xxx' 是画线状态，其余（add:xxx）都是某一种元素。
 */
import type { ReactNode } from 'react';

/** 一件可放进这列的东西：点一下进入「往画布上加这种东西」的状态 */
export type ManualTool = { key: string; label: string; icon: React.JSX.Element };

/** @param body 一笔图形 @returns 统一尺寸与线宽的那颗图标 */
export function ManualGlyph({ children }: { children: ReactNode }): React.JSX.Element {
    return <svg viewBox="0 0 20 20" width="19" height="19" fill="none" stroke="currentColor"
        strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">{children}</svg>;
}

/** 箭头：右下角那颗白底的尖角 */
const ARROW = <svg viewBox="0 0 20 20" width="19" height="19" fill="currentColor" stroke="none">
    <path d="M4 2.5 L4 16 L7.8 12.4 L10.2 17.2 L12.6 16 L10.2 11.3 L15.2 10.6 Z" />
</svg>;

/** 画线：一条斜线加一个箭头 */
const LINE = <ManualGlyph><path d="M4 16 L16 4" /><path d="M11.5 4 H16 V8.5" /></ManualGlyph>;

/** 画关联线那一档：各图种都有，面板可以再往后添自己的线型 */
export const LINE_TOOL: ManualTool = { key: 'line', label: '画线：从一个元素里拖到另一个元素里', icon: LINE };

/**
 * 手改区右侧的工具列
 * @param tools 这个图种能加的元素 @param active 当前状态（'select' / 'line' / 某个工具 key）
 * @param onSelect 点了哪个状态 @param lines 画线那几档（默认只有关联线）
 * @param selectLabel 拖动/选择那一档的说明；没有右键退回的说法时由面板改
 * @returns 一列按钮
 */
export function ManualToolbar({ tools, active, onSelect, lines = [LINE_TOOL], selectLabel = '拖动/选择（右键也回到这里）' }: {
    tools: readonly ManualTool[];
    active: string;
    onSelect: (key: string) => void;
    lines?: readonly ManualTool[];
    selectLabel?: string;
}): React.JSX.Element {
    /** @param key 工具状态 @param label 悬停说明 @param icon 图标 @returns 一颗带选中态的按钮 */
    const button = (key: string, label: string, icon: React.JSX.Element): React.JSX.Element => (
        <button key={key} type="button" className={`manual-rail-btn${active === key ? ' on' : ''}`}
            title={label} aria-label={label} aria-pressed={active === key} onClick={() => onSelect(key)}>
            {icon}
        </button>
    );

    return (
        <div className="manual-rail" role="toolbar" aria-label="手改工具">
            {button('select', selectLabel, ARROW)}
            {tools.length > 0 && <span className="manual-rail-sep" />}
            {tools.map(tool => button(tool.key, tool.label, tool.icon))}
            {lines.length > 0 && <span className="manual-rail-sep" />}
            {lines.map(tool => button(tool.key, tool.label, tool.icon))}
        </div>
    );
}
