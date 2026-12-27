/*
 * OOM 转换的统一入口：按图种把源交给对应转换器，活动图从成品 SVG 读回线型、
 * 用例图与类图从成品 SVG 读出节点位置。桌面端导出与 MCP 产物共用这一份，
 * 图种分发只维护这里。
 */

import { extractActivityDiagram, slantOf } from '../../editor/activityEditor.ts';
import { validation } from '../../validation/validation.ts';
import { activitySpecToOom, slantsOfSpec, type EdgeSlants } from './activityOom.ts';
import { classSpecToOom } from './classOom.ts';
import { sequenceSpecToOom } from './sequenceOom.ts';
import { useCaseSpecToOom } from './useCaseOom.ts';

export type OomBuild = { ok: true; xml: string } | { ok: false; problem: string };

/**
 * 一张图 → PowerDesigner .oom 的 XML
 * @param kind 图种 @param input .xiao 里的源 @param title 图里的标题
 * @param svg 成品 SVG（活动图读线型、用例图与类图读节点位置）
 * @returns 成功带整份 XML；失败带一句人话
 */
export function oomXmlOf(kind: string, input: unknown, title: string, svg = ''): OomBuild {
    const { spec, error } = validation(input);
    if (!spec || spec.kind !== kind) return { ok: false, problem: error[0]?.info ?? '源缺失或图种与索引不符' };
    if (spec.kind === 'activity') {
        const slants = slantsOf(svg);
        return { ok: true, xml: activitySpecToOom(spec, title, slants && slantsOfSpec(slants, spec)) };
    }
    if (spec.kind === 'usecase') return { ok: true, xml: useCaseSpecToOom(spec, title, svg) };
    if (spec.kind === 'class') return { ok: true, xml: classSpecToOom(spec, title, svg) };
    if (spec.kind === 'sequence') return { ok: true, xml: sequenceSpecToOom(spec, title) };
    return { ok: false, problem: `No OOM converter for ${kind} diagrams (use-case, class, sequence and activity only).` };
}

/**
 * 从成品 SVG 读回每条连线的线型：斜线不写 CornerStyle，曼哈顿写
 * @param svg 信封里的成品 SVG
 * @returns 「来源>目的」→ 每条线的线型；图上没有记号时为 undefined（全按曼哈顿）
 */
function slantsOf(svg: string): EdgeSlants | undefined {
    const model = extractActivityDiagram(svg);
    if (!model) return undefined;
    const slants = new Map<string, boolean[]>();
    for (const edge of model.edges) {
        const key = `${edge.from}>${edge.to}`;
        slants.set(key, [...(slants.get(key) ?? []), slantOf(edge.path)]);
    }
    return slants;
}
