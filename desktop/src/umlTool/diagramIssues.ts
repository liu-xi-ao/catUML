import type { ValidationOutcome } from './validation/validation.ts';
import type { DiagramIssues } from './xiaoFile.ts';

/**
 * @param outcome 输入边界的校验回执
 * @returns 错误和提醒数；无法构图记一个结构错误
 */
export function issuesOf(outcome: ValidationOutcome<unknown>): DiagramIssues {
    return outcome.spec
        ? { error: outcome.error.length, warn: outcome.warnings.length }
        : { error: 1, warn: 0 };
}

/**
 * @param value 索引或信封里那个字段
 * @returns 是不是一份可用的计数；坏的按没记录处理，会重算一次
 */
export function isIssueCount(value: unknown): value is DiagramIssues {
    if (typeof value !== 'object' || value === null) return false;
    const count = value as DiagramIssues;
    return Number.isFinite(count.error) && Number.isFinite(count.warn);
}
