/*
 * 六种图样式配置的注册表：按图种取那一份（样例、MCP、手贴 JSON 三条渲染路径都经这里）。
 * 六份各自独立，不互相回落——没登记过的图种返回 undefined，由调用方按默认画。
 */

import type { DiagramStyleConfig } from './shared.ts';
import { CLASS_STYLE_CONFIG } from './class.ts';
import { USECASE_STYLE } from './usecase.ts';
import { ACTIVITY_STYLE } from './activity.ts';
import { FLOWCHART_STYLE } from './flowchart.ts';
import { SEQUENCE_STYLE } from './sequence.ts';
import { ER_STYLE } from './er.ts';

/** 图种 → 那一份样式配置 */
export const DIAGRAM_STYLES: Record<string, DiagramStyleConfig> = {
    class: CLASS_STYLE_CONFIG,
    usecase: USECASE_STYLE,
    activity: ACTIVITY_STYLE,
    flow: FLOWCHART_STYLE,
    sequence: SEQUENCE_STYLE,
    er: ER_STYLE,
};

/**
 * 取一种图的样式配置
 * @param kind 图种
 * @returns 那一份配置；没登记过的图种为 undefined
 */
export function styleConfigOf(kind: string): DiagramStyleConfig | undefined {
    return DIAGRAM_STYLES[kind];
}
