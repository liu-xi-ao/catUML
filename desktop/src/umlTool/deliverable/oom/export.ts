import type { DiagramEntry } from '../../../diagrams.ts';
import { shellInvoke, tauri } from '../../../tauri.ts';
import { oomXmlOf } from './build.ts';
import { XiaoFile } from '../../xiaoFile.ts';

/*
 * OOM 导出：读 .xiao 的源 → 按图种现算 PowerDesigner 模型 → 用户选个落点存过去。
 */

/** 一次导出的结局：message 为空表示用户取消了（不吵） */
export type OomOutcome = { ok: boolean; message: string };

/**
 * 把一张图转成 .oom 并落盘
 * @param entry 那张顺序图 / 活动图 / 用例图 / 类图
 * @returns 成功带一句「已转出」；取消不带话；失败带原因
 */
export async function oomOf(entry: DiagramEntry): Promise<OomOutcome> {
    const dialog = tauri()?.dialog;
    if (!dialog) return { ok: false, message: '这个环境出不了 OOM（没有保存对话框）' };

    let envelope;
    try {
        envelope = (await XiaoFile.open(entry.path)).content;
    } catch (err) {
        return { ok: false, message: `读源失败：${messageOf(err)}` };
    }

    /* 源转不成就说清楚，别落半份文件 */
    const built = oomXmlOf(entry.kind, envelope.input, envelope.meta.title || entry.title, envelope.svg);
    if (!built.ok) return { ok: false, message: `转不了 OOM：${built.problem}` };

    const target = await dialog.save({ defaultPath: entry.path.replace(/\.xiao$/i, '.oom') });
    if (!target) return { ok: true, message: '' };
    try {
        await shellInvoke('save_file', { path: target, bytes: Array.from(new TextEncoder().encode(built.xml)) });
        return { ok: true, message: `已转出 ${target}` };
    } catch (err) {
        return { ok: false, message: `写 OOM 失败：${messageOf(err)}` };
    }
}

/** @param reason 任意异常 @returns 可读的一句话 */
function messageOf(reason: unknown): string {
    return reason instanceof Error ? reason.message : String(reason);
}
