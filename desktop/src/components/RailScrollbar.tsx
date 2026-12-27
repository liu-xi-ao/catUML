import { useEffect, useRef } from 'react';

/**
 * 图库的悬浮滚动条：单独一层画在列表右侧，不占列宽，条目该 2px 还是 2px
 * @param list 要跟随的滚动容器
 * @returns 滚动条层；内容装得下时整层不显示
 */
export function RailScrollbar({ list }: { list: React.RefObject<HTMLDivElement | null> }): React.JSX.Element {
    const track = useRef<HTMLDivElement>(null);
    const thumb = useRef<HTMLDivElement>(null);
    /** 拖动中：起点指针、起点滚动量、每像素换算出的滚动量 */
    const drag = useRef<{ pointer: number; scroll: number; ratio: number } | null>(null);

    useEffect(() => {
        const el = list.current;
        const bar = track.current;
        const grip = thumb.current;
        if (!el || !bar || !grip) return;

        /** 照列表的视口与内容高度摆条：装得下就整层收起 */
        const sync = (): void => {
            const view = el.clientHeight;
            const maxScroll = el.scrollHeight - view;
            bar.style.display = maxScroll <= 1 ? 'none' : 'block';
            if (maxScroll <= 1) return;
            const height = Math.max(28, (view * view) / el.scrollHeight);
            grip.style.height = `${height}px`;
            grip.style.transform = `translateY(${(el.scrollTop / maxScroll) * (view - height)}px)`;
        };

        sync();
        el.addEventListener('scroll', sync, { passive: true });
        /* 列表长高（新图进来）、列宽变化都要重算，条才不会停在旧位置 */
        const resize = new ResizeObserver(sync);
        resize.observe(el);
        const mutation = new MutationObserver(sync);
        mutation.observe(el, { childList: true });
        return () => {
            el.removeEventListener('scroll', sync);
            resize.disconnect();
            mutation.disconnect();
        };
    }, [list]);

    /** 按住条拖动：按滚动量比例换算，拖到底就是滚到底 */
    const startDrag = (event: React.PointerEvent<HTMLDivElement>): void => {
        const el = list.current;
        if (!el) return;
        const travel = Math.max(1, el.clientHeight - (thumb.current?.offsetHeight ?? 0));
        drag.current = { pointer: event.clientY, scroll: el.scrollTop, ratio: (el.scrollHeight - el.clientHeight) / travel };
        event.currentTarget.setPointerCapture(event.pointerId);
        event.preventDefault();
    };
    const moveDrag = (event: React.PointerEvent<HTMLDivElement>): void => {
        const el = list.current;
        if (!el || !drag.current) return;
        el.scrollTop = drag.current.scroll + (event.clientY - drag.current.pointer) * drag.current.ratio;
    };
    const endDrag = (): void => { drag.current = null; };

    return (
        <div className="rail-scrollbar" ref={track} aria-hidden="true">
            <div className="rail-scrollbar-thumb" ref={thumb}
                onPointerDown={startDrag} onPointerMove={moveDrag}
                onPointerUp={endDrag} onPointerCancel={endDrag} />
        </div>
    );
}
