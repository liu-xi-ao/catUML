import renderUseCase from './renderUseCase.ts';
import renderClassDiagram from './renderClassDiagram.ts';
import renderSequenceDiagram from './renderSequenceDiagram.ts';
import renderActivityDiagram from './renderActivityDiagram.ts';
import renderFlowchart from './renderFlowchart.ts';
import renderErDiagram from './renderErDiagram.ts';
import type { WorkerTool } from './toolShared.ts';

/** 画图工具的清单（顺序只是展示次序） */
export const RENDER_TOOLS: WorkerTool[] = [
    renderUseCase,
    renderClassDiagram,
    renderSequenceDiagram,
    renderActivityDiagram,
    renderFlowchart,
    renderErDiagram,
];
