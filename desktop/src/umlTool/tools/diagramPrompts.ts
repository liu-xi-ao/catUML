/*
 * 提示词资产的汇总入口：六个画图工具的默认三段来自各自工具文件。
 * 设置页「提示词设置」里可看可改，覆盖存储与桥文件同步在 promptStore.ts。
 */

import { registerPromptDefaults, type PromptDefaults } from './promptStore.ts';
import { usecasePrompt } from './renderUseCase.ts';
import { classPrompt } from './renderClassDiagram.ts';
import { sequencePrompt } from './renderSequenceDiagram.ts';
import { activityPrompt } from './renderActivityDiagram.ts';
import { flowPrompt } from './renderFlowchart.ts';
import { erPrompt } from './renderErDiagram.ts';

export { defaultPartsOf, promptPartsOf, promptIsCustom, descriptionOf, setPromptParts, resetPrompts, refreshPromptsFromBridge } from './promptStore.ts';
export type { PromptPart, PromptDefaults, PromptParts } from './promptStore.ts';

/** 设置页与拼装都用这一份；usage 说明工具怎么用，排在描述最前 */
export const PROMPT_DEFAULTS: PromptDefaults[] = [
    usecasePrompt,
    classPrompt,
    sequencePrompt,
    activityPrompt,
    flowPrompt,
    erPrompt,
];

registerPromptDefaults(PROMPT_DEFAULTS);
