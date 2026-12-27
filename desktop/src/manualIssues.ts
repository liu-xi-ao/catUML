/*
 * 手改工作区的合规检查结果：面板每次改完图写进来，左栏读它显示。
 * null = 不在手改区，左栏照旧列图库；数组 = 手改区，左栏改成问题罗列。
 */
import type { ManualIssue } from './umlTool/editor/manualCheck.ts';

let issues: ManualIssue[] | null = null;
const listeners = new Set<() => void>();

/** @returns 无；把新结果发给订阅者 */
function emit(): void {
    for (const listener of listeners) listener();
}

/** 左栏订阅的那一份：手改区里是问题表，区外为 null */
export const manualIssues = {
    /** @param listener 订阅者 @returns 退订 */
    subscribe(listener: () => void): () => void {
        listeners.add(listener);
        return () => listeners.delete(listener);
    },
    /** @returns 当前快照（引用只在真变化时换） */
    getSnapshot(): ManualIssue[] | null {
        return issues;
    },
    /** @param next 这一次检查出来的问题 @returns 无 */
    show(next: ManualIssue[]): void {
        issues = next;
        emit();
    },
    /** @returns 无；进入手改区：左栏先亮一块空表 */
    enter(): void {
        issues = [];
        emit();
    },
    /** @returns 无；离开手改区：左栏退回图库 */
    leave(): void {
        if (issues === null) return;
        issues = null;
        emit();
    },
};
