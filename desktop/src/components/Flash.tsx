/*
 * 浮在对话上的一行话：「已保存」这类说一声就够、不值得进对话流的反馈。
 * 自己会走——留着不走的话，下次瞥见它还得先想一下这是哪一次的事。
 *
 * 分两种口气：成事的是绿贴纸，一眼就够；没成事的（手改的原型找不到）多停一会儿，
 * 那句话是给人看的诊断，两秒半读不完。
 */
import { useEffect } from 'react';
import { clearFlash } from '../diagrams.ts';
import type { FlashState } from '../diagrams.ts';

/** 停留多久：够看清一行字，又不至于赖在屏幕上；红话给足读完的时间 */
const FLASH_MS = { ok: 2600, error: 7000 };

/**
 * 一闪而过的提示
 * @param flash 要说的那句话与口气；null = 没有，什么都不渲染
 * @returns 浮在对话下缘居中那颗
 */
export function Flash({ flash }: { flash: FlashState | null }): React.JSX.Element | null {
    const text = flash?.text;
    const tone = flash?.tone ?? 'ok';
    /* 计时挂在文字上：连着说两句，后一句重新计时，不会被上一句的闹钟提前收走 */
    useEffect(() => {
        if (!text || !flash) return;
        const timer = setTimeout(() => clearFlash(flash), FLASH_MS[tone]);
        return () => clearTimeout(timer);
    }, [text, tone, flash]);
    if (!text) return null;
    return <div className={`flash flash-${tone}`} role={tone === 'error' ? 'alert' : 'status'}>{text}</div>;
}
