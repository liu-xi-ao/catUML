import type { DiagramKind } from './kinds.ts';
import { promptPartsOf } from './tools/diagramPrompts.ts';
import renderActivityDiagram from './tools/renderActivityDiagram.ts';
import renderClassDiagram from './tools/renderClassDiagram.ts';
import renderErDiagram from './tools/renderErDiagram.ts';
import renderFlowchart from './tools/renderFlowchart.ts';
import renderSequenceDiagram from './tools/renderSequenceDiagram.ts';
import renderUseCase from './tools/renderUseCase.ts';

/** 各图种的引子与格式骨架：只写形状与取值；规则段复制时从提示词资产现取 guide 与 constraints */
export const INPUT_SCHEMA: Record<DiagramKind, string> = {
    class: JSON.stringify(renderClassDiagram.input_schema),
    usecase: JSON.stringify(renderUseCase.input_schema),
    activity: JSON.stringify(renderActivityDiagram.input_schema),
    sequence: JSON.stringify(renderSequenceDiagram.input_schema),
    er: JSON.stringify(renderErDiagram.input_schema),
    flow: JSON.stringify(renderFlowchart.input_schema),
};

/**
 * @param key 图种
 * @returns 可直接贴给对话模型的提示词
 */
export function promptOf(key: DiagramKind): string {
    const { guide, constraints } = promptPartsOf(key);
    return `请把下面的内容画成 UML 类图。只回一个 JSON 代码块，不要解释。\n
    格式：\n${INPUT_SCHEMA[key]}\n\n${guide.trim()}\n\n${constraints.trim()}\n
    下面是内容：`;
}

/**
 * 给对话模型看的修正请求：选过哪种图就连原提示词一起带上，没选过就只说问题与源
 * @param problem 错误原文
 * @param source 弹窗里贴的源
 * @param picked 刚才点过的提示词（可无）
 * @returns 可直接粘贴的整段话
 */
export function fixRequest(problem: string, source: string, picked: DiagramKind | null): string {
    const origin = picked ? `【${picked}图绘图要求】\n${INPUT_SCHEMA[picked]}\n\n` : '';
    return `${origin}【上一次的结果有问题】\n${problem}\n
    【我贴进去的源】\n${source.trim()}\n
    请按上面的要求改正，只回一份完整可用的内容，不要解释。`;
}
