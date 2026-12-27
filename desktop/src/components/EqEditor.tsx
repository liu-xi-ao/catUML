/*
 * 就地改字的小输入框：双击参与者名字或用例，在它边上开一个；
 * 类图那边双击成员行是同一颗框，只在左边多一串可见性按钮（公有/私有/保护）。
 *
 * 刻意不用 window.prompt——WebView 里它弹出的是系统框，字体、配色、中文输入法都不一定跟得上；
 * 而且它一弹就打断整屏。这里就是画布上层一个绝对定位的 input（.manual-edit 那套样式），
 * 位置由调用方给（原文字在画布上的屏幕坐标，缩放变过也照给）。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { SuggestionCombo } from './SuggestionCombo.tsx';

/** 输入框最小宽度：太窄了看不见自己打了什么 */
const MIN_WIDTH = 120;
/** 输入框最大宽度：长标签也不该横穿整屏 */
const MAX_WIDTH = 320;

/** 整排再往左让开这么多：按钮的边别贴着正文的头一个字 */
const ROW_GAP = 4;

/** 成员行左侧那颗按钮的三档：公有 / 私有 / 保护（UML 记号 + 中文名，档位本身就是按钮的说明） */
export const VIS_CHOICES = [
    { value: '+', mark: '+', name: '公有' },
    { value: '-', mark: '−', name: '私有' },
    { value: '#', mark: '#', name: '保护' },
] as const;

/**
 * 就地改字的输入框
 * @param at 开在哪儿（相对于面板的左上角；居中还是左对齐由 align 定）
 * @param initial 原文字，预选好——重打还是微调都不用先删一遍
 * @param onCommit 确认（Enter 或失焦）时的文字；默认空串当作没改
 * @param onCancel 取消（Esc）
 * @param visibility 带可见性按钮时给当前档（类图的成员行）；参与者/用例/标题不给
 * @param onVisibility 点了可见性按钮：立刻换档，输入框不关（改字与换档是两件事，各走各的）
 * @param align 'center' 锚点当中心（用例图那套）；'left' 整排往左铺（类图的成员行：右沿落在行文字左沿，排开的按钮与输入框正好落在正文左侧，不盖住它）
 * @param anchor 量右沿靠谁：整排右沿落在它左沿——成员行给那一行文字的 CSS 选择器（每颗类各在一处，只有量出来才认得准）
 * @param emptyAsCommit 空提交也走 onCommit（类图成员行：清空=删行）；默认空仍当取消
 * @param choices 给了就换成带候选的下拉输入（顺序图片段关键字那类）：聚焦先摆全部候选，打字按前缀筛
 * @returns 那颗输入框（带按钮或候选时外层套一颗 wrapper）
 */
export function EqEditor({ at, initial, onCommit, onCancel, visibility, onVisibility, align = 'center', anchor, emptyAsCommit = false, choices }: {
    at: { x: number; y: number };
    initial: string;
    onCommit: (text: string) => void;
    onCancel: () => void;
    visibility?: '+' | '-' | '#';
    onVisibility?: (value: '+' | '-' | '#') => void;
    align?: 'center' | 'left';
    anchor?: string;
    emptyAsCommit?: boolean;
    choices?: readonly string[] | undefined;
}): React.JSX.Element {
    const [text, setText] = useState(initial);
    const input = useRef<HTMLInputElement | null>(null);
    const wrap = useRef<HTMLDivElement | null>(null);
    /* 每次开框都从原文重来：同一个输入框换个人用，不该留上一位的字。
       带候选时输入框在 SuggestionCombo 里，从外框那颗 wrapper 找 */
    useEffect(() => {
        const el = input.current ?? wrap.current?.querySelector('input');
        if (!el) return;
        el.focus();
        el.select();
        setText(initial);
    }, [initial]);

    /* 整排挪到哪儿：挪的就是 left 自己，量出 anchor 那颗元素离面板左沿多远填进去。
       量的是元素左沿相对面板的位置，与缩放无关；anchor 换了（换一行改）得重量一次 */
    const seatLeft = useCallback((): void => {
        const el = wrap.current;
        const host = el?.parentElement;
        if (!el || !host) return;
        const line = anchor ? host.querySelector(anchor) : null;
        el.style.left = line ? `${line.getBoundingClientRect().left - host.getBoundingClientRect().left}px` : '';
    }, [anchor]);
    useEffect(() => {
        if (!anchor) return;   // 没有要量的行（普通居中开框、带候选那版）就用内联 left，别去动它
        seatLeft();
        window.addEventListener('resize', seatLeft);
        return () => window.removeEventListener('resize', seatLeft);
    }, [seatLeft, anchor]);

    /* 宽度跟字数走：中文按一个字宽估（fontSize 那一档），两端夹住 */
    const width = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, text.length * 15 + 30));

    const close = (value: string): void => { if (value.trim() || emptyAsCommit) onCommit(value); else onCancel(); };
    const onKeyDown = (event: React.KeyboardEvent<Element>): void => {
        if (event.key === 'Enter') close(text);
        else if (event.key === 'Escape') onCancel();
    };

    const box = (
        <input
            ref={input}
            className="manual-edit"
            /* 带按钮那版由 wrapper 定位，框自己回到文档流里；居中那版仍按 at.x 撇一半 */
            style={align === 'center' ? { left: at.x - width / 2, top: at.y, width } : { width }}
            value={text}
            title="回车确认 · Esc 取消"
            onChange={event => setText(event.target.value)}
            onKeyDown={onKeyDown}
            /* 点别处也算改完：与 Enter 同一套收尾，不丢用户已经打好的字 */
            onBlur={() => close(text)}
            /* 拖节点那套指针事件不看这儿，但也别让它冒到画布上 */
            onPointerDown={event => event.stopPropagation()}
        />
    );
    /* 带候选的那版：外框沿用 .manual-edit，里面的输入框交给 SuggestionCombo（聚焦弹候选、打字按前缀筛）。
       回车在没有候选可挑时提交，Esc 先收候选再收框，点别处也算改完 */
    if (choices && choices.length > 0) {
        return (
            <div ref={wrap} className="manual-edit manual-edit-combo"
                style={align === 'center' ? { left: at.x - width / 2, top: at.y, width } : { width }}
                onPointerDown={event => event.stopPropagation()}
                onKeyDown={event => {
                    if (event.key === 'Enter') close(text);
                    else if (event.key === 'Escape') onCancel();
                }}
                onBlur={() => close(text)}>
                <SuggestionCombo value={text} suggestions={choices} onChange={setText}
                    onChoose={value => close(value)} openAll />
            </div>
        );
    }
    if (!visibility || !onVisibility) return box;

    /* 有按钮时整排一起挪：按钮在左、输入框在右，右沿落在行文字左沿再让开 ROW_GAP
       （seatLeft 量出来的，量不到才退回 at.x）——整排因此在正文左边，不盖住它 */
    return (
        <div className="manual-edit-wrap" ref={wrap}
            style={{ left: at.x, top: at.y, transform: `translateX(calc(-100% - ${ROW_GAP}px))` }}>
            {VIS_CHOICES.map(choice => (
                <button key={choice.value} type="button" title={choice.name}
                    className={`manual-edit-vis${visibility === choice.value ? ' on' : ''}`}
                    onPointerDown={event => event.stopPropagation()}
                    onMouseDown={event => event.preventDefault()}   /* 别把输入框的焦点抢走 */
                    onClick={() => onVisibility(choice.value)}>
                    {choice.mark}
                </button>
            ))}
            {box}
        </div>
    );
}
