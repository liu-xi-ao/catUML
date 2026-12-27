export type ToolResult = { content: { type: 'text'; text: string }[]; is_error: boolean };

/**
 * 成功结果
 * @param data 字符串原样给出，其余序列化成缩进 2 的 JSON
 * @returns is_error 为 false 的工具结果，正文是模型可读的文本
 */
export function ok(data: unknown): ToolResult {
    const text = typeof data === 'string' ? data : JSON.stringify(data, null, 2);
    return { content: [{ type: 'text', text }], is_error: false };
}

/** @param message 给模型看的失败原因 @returns is_error 为 true 的工具结果（模型能自己纠正） */
export function fail(message: string): ToolResult {
    return { content: [{ type: 'text', text: message }], is_error: true };
}

/**
 * 校验放行但值得提醒的事：图照画，话照说；有问题时点名 editUml 让模型自己修
 * @param receipt 原来的成功回执 @param warnings 只提醒的 @param errors 画得出来但有问题
 * @param name 图名（给出时附一句怎么改）
 * @param drawn 这份回执背后有没有重画（text-only 编辑为 false）
 * @returns 有提醒就接在回执后面；没有原样返回
 */
export function withIssues(receipt: string, warnings: string[], errors: string[], name?: string, drawn = true): string {
    const unique = (items: string[]): string[] => [...new Set(items)];
    warnings = unique(warnings);
    errors = unique(errors);
    if (warnings.length === 0 && errors.length === 0) return receipt;
    const when = drawn ? 'the diagram was still drawn' : 'the source was saved without re-rendering';
    const blocks = [receipt];
    if (warnings.length > 0)
        blocks.push(`Warnings (${when}):\n${warnings.map(item => `- ${item}`).join('\n')}`);
    if (warnings.length > 0 && errors.length === 0)
        blocks.push(`${name ? `If you want to address the warnings, call editUml on '${name}'` : 'If you want to address the warnings, call editUml with the .xiao path above'} — ` +
            "patch the source with old_string/new_string.");
    if (errors.length > 0) {
        blocks.push(`Problems (${drawn ? 'the diagram was still drawn; drawable problems are kept on the picture' : 'the source was saved as-is'}):\n${errors.map(item => `- ${item}`).join('\n')}`);
        blocks.push(`${name ? `Fix them by calling editUml on '${name}'` : 'Fix them by calling editUml with the .xiao path above'} — ` +
            "patch the source with old_string/new_string; call deliver for PNG / SVG / WebP / OOM.");
    }
    return blocks.join('\n\n');
}
