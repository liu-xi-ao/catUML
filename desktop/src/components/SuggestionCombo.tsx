/*
 * 带预测的下拉输入框：聚焦弹出候选，随打字按前缀筛（不分大小写），没筛到就只留普通输入。
 * 类成员的类型格与关系两端的重数共用这一份。
 */

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/**
 * 预测输入框：聚焦弹候选，打字按前缀筛
 * @param value 当前文字
 * @param suggestions 预测候选
 * @param onChange 改文字
 * @param onChoose 挑中一条候选之后的通知（就地改字那类拿它直接收尾）
 * @param openAll 聚焦时先摆全部候选（参考用），打字之后才按前缀筛；默认一开就按当前值筛
 * @returns 输入框与悬浮候选
 */
export function SuggestionCombo({ value, suggestions, onChange, onChoose, openAll = false }: {
    value: string;
    suggestions: readonly string[];
    onChange: (value: string) => void;
    onChoose?: (value: string) => void;
    openAll?: boolean;
}): React.JSX.Element {
    const input = useRef<HTMLInputElement | null>(null);
    const menu = useRef<HTMLDivElement | null>(null);
    const [open, setOpen] = useState(false);
    const [active, setActive] = useState(0);
    const [filtering, setFiltering] = useState(false);
    const [seat, setSeat] = useState<{ left: number; top: number; width: number } | null>(null);
    const query = openAll && !filtering ? '' : value.trim().toLowerCase();
    const matches = suggestions.filter(s => s.toLowerCase().startsWith(query));

    /**
     * @param first 弹出来先把第几条点亮；-1 表示一条都不亮（参考用：回车保留原来打的字）
     * @returns 无：把候选框摆到输入框下方（下面放不下就翻到上方）
     */
    const openAt = (first = 0): void => {
        const el = input.current;
        if (!el) return;
        const box = el.getBoundingClientRect();
        const below = box.bottom + 4;
        const top = below + 184 > window.innerHeight ? Math.max(8, box.top - 184) : below;
        setSeat({ left: box.left, top, width: box.width });
        setActive(first);
        setOpen(true);
    };

    /* 弹窗自己会滚，候选框跟着输入框走不了多远：滚一下/改窗口大小就收掉，别悬在半空。
       候选框自己滚不算——那一滚是用户在挑下面的项 */
    useEffect(() => {
        if (!open) return;
        const onScroll = (event: Event): void => { if (event.target !== menu.current) setOpen(false); };
        const onResize = (): void => setOpen(false);
        window.addEventListener('resize', onResize);
        window.addEventListener('scroll', onScroll, true);
        return () => {
            window.removeEventListener('resize', onResize);
            window.removeEventListener('scroll', onScroll, true);
        };
    }, [open]);

    /* 筛完短了别把高亮留在空处 */
    useEffect(() => {
        setActive(index => matches.length === 0 ? 0 : Math.min(index, matches.length - 1));
    }, [matches.length]);

    /** @param option 选中的候选 @returns 无 */
    const choose = (option: string): void => {
        onChange(option);
        onChoose?.(option);
        setOpen(false);
    };

    return (
        <span className="suggest-combo">
            <input ref={input} value={value}
                role="combobox" aria-expanded={open && matches.length > 0} aria-autocomplete="list"
                onFocus={() => { setFiltering(false); openAt(openAll ? -1 : 0); }}
                onBlur={() => setOpen(false)}
                onChange={event => { setFiltering(true); onChange(event.target.value); openAt(0); }}
                onKeyDown={event => {
                    if (event.key === 'ArrowDown' && matches.length > 0) {
                        event.preventDefault();
                        if (!open) { openAt(); return; }
                        setActive(index => Math.min(index + 1, matches.length - 1));
                    } else if (event.key === 'ArrowUp' && matches.length > 0) {
                        event.preventDefault();
                        if (!open) { openAt(); setActive(matches.length - 1); return; }
                        setActive(index => index < 0 ? matches.length - 1 : Math.max(index - 1, 0));
                    } else if (event.key === 'Enter' && open && matches[active]) {
                        event.preventDefault();
                        event.stopPropagation();   /* 这一下是挑候选，外层的「回车提交」别跟着来 */
                        choose(matches[active]!);
                    } else if (event.key === 'Escape' && open) {
                        event.stopPropagation();
                        setOpen(false);
                    }
                }} />
            {open && matches.length > 0 && seat && createPortal(
                <div className="suggest-menu" role="listbox" ref={menu}
                    style={{ left: seat.left, top: seat.top, width: seat.width }}>
                    {matches.map((option, index) => (
                        <div key={option} role="option" aria-selected={index === active}
                            className={`suggest-item${index === active ? ' on' : ''}`}
                            onMouseDown={event => event.preventDefault()}
                            onMouseEnter={() => setActive(index)}
                            onClick={() => choose(option)}>{option}</div>
                    ))}
                </div>, document.body)}
        </span>
    );
}
