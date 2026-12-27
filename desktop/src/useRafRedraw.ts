/*
 * 手改区拖动时的重画节奏：以前按 60ms 定时器排，指针走得快时屏幕一跳一跳，
 * 走一下才补一帧；改成跟 requestAnimationFrame 走——一帧最多重画一次，落帧时画的
 * 一定是最新那份模型，再用 flushSync 把这次提交压进本帧，浏览器一合成就能看见。
 * 画得比一帧还慢时也只是少画几帧，不会像定时器那样越积越多、拖完还追着补。
 */
import { useCallback, useLayoutEffect, useRef } from 'react';
import { flushSync } from 'react-dom';

/**
 * 把手改区的重画排进浏览器那一帧：同一帧里排几回都并成一次
 * @param draw 落帧时要做的重画（从 ref 里读最新模型，不必等 React 状态）
 * @returns 排一帧；这一帧已经排过就并进那一次
 */
export function useRafRedraw(draw: () => void): () => void {
    const latest = useRef(draw);
    const frame = useRef(0);
    /* 每次提交都换成最新那道重画：落帧时读的永远是新模型，不给上回渲染的闭包留位置 */
    useLayoutEffect(() => { latest.current = draw; });

    /** @returns 无；排上这一帧，落帧时先撤记号（冲帧里还能再排）再把提交压进本帧 */
    const schedule = useCallback((): void => {
        if (frame.current) return;
        frame.current = requestAnimationFrame(() => {
            frame.current = 0;
            flushSync(latest.current);
        });
    }, []);

    /* 换图/退出手改区：把没画的那一帧在卸载提交里就收掉，别让它落到下一张图上 */
    useLayoutEffect(() => () => {
        if (frame.current) cancelAnimationFrame(frame.current);
        frame.current = 0;
    }, []);

    return schedule;
}
