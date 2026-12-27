/*
 * 网页版「＋新图」的源检查：与桌面端弹窗同一套次序——先剥掉对话模型爱带的围栏，
 * 再按第一层的 kind 分流。官网只收结构化 JSON。
 * 检查与渲染共用这份源，网页端不另立一套规则。
 */

import { validation, type DiagramSpec } from '../src/umlTool/validation/validation.ts';
import { DIAGRAM_KIND_NAMES, normalizeKind, type DiagramKind } from '../src/umlTool/kinds.ts';

/** 检查结果：过了带补好 kind 的源、图种与图种名；没过带一句人话 */
export type SourceCheck =
    | { ok: true; input: DiagramSpec; kind: DiagramKind; label: string }
    | { ok: false; problem: string };

/**
 * 贴进来的源过一遍检查，并给静态检查那行一个图种名
 * @param raw 文本框里的原文 @param picked 刚点过的图种（源里没写 kind 时由页面补上）
 * @returns 成功带源与图种名；失败带原因
 */
export function checkSource(raw: string, picked?: DiagramKind): SourceCheck {
    const text = unfence(raw);
    if (!text.startsWith('{'))
        return { ok: false, problem: '源得是结构化 JSON：点上面的类图 / 顺序图按钮复制提示词，让对话模型只回一个 JSON 代码块' };

    let parsed: Record<string, unknown>;
    try {
        parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
        return { ok: false, problem: 'JSON 解析不了：括号或逗号不对，让对话模型只回一个 JSON 代码块' };
    }
    /* 第一层的 kind：有就认它；没有就看页面刚点过哪个图种；两样都没有就不认 */
    const given = parsed.kind;
    const kind = given === undefined ? normalizeKind(picked) : normalizeKind(given);
    if (!kind) {
        return {
            ok: false,
            problem: given === undefined
                ? '源的第一层缺少 kind：在 JSON 最外层补一个 kind'
                : `源的第一层的 kind "${String(given)}" 不认识`,
        };
    }

    /* 贴到一半的 JSON 不该把页面带崩：校验器抛出的错收成一条检查结果 */
    try {
        const { spec, error } = validation({ ...parsed, kind });
        return spec ? { ok: true, input: spec, kind, label: DIAGRAM_KIND_NAMES[kind] }
            : { ok: false, problem: error[0]?.info ?? '源无法构图' };
    } catch (err) {
        return { ok: false, problem: `JSON 结构不对：${err instanceof Error ? err.message : String(err)}` };
    }
}

/**
 * 剥代码围栏：对话模型几乎总把答案包在 ```json 里，前后还爱带一句说明
 * @param raw 贴进来的原文
 * @returns 围栏里的内容；没有围栏就原样去掉首尾空白
 */
function unfence(raw: string): string {
    const fenced = /```[\w-]*[ \t]*\r?\n([\s\S]*?)```/.exec(raw);
    return (fenced ? fenced[1]! : raw).trim();
}
