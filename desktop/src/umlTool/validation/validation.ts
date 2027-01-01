import { DIAGRAM_KIND_NAMES } from "../kinds";
import { captionProblem } from './utils.ts';
import { activityValidation, type ActivitySchema } from "./activityValidation";
import { classValidation, type ClassSchema } from "./classValidation";
import { erValidation, type ErSchema } from "./erValidation";
import { flowValidation, type FlowSchema } from "./flowValidation";
import { sequenceValidation, type SeqSchema } from "./sequenceValidation";
import { useCaseValidation, type UseCaseSchema } from "./useCaseValidation";

/** 一条校验结果：info 是人读的那句话，id 是图上要亮的那一件（图级问题为 null） */
export type ValidationIssue = { info: string; id: string | null };

/** 校验回执 */
export type ValidationOutcome<T> = {
    spec: T | null
    error: ValidationIssue[]
    warnings: ValidationIssue[]
};

export type DiagramSpec = ClassSchema | SeqSchema | UseCaseSchema | ActivitySchema | FlowSchema | ErSchema;

/** 原始源用于保存，清洗后的 spec 只用于渲染。 */
export type CheckedDiagram<T extends DiagramSpec = DiagramSpec> =
    ValidationOutcome<T> & {
        input: object;
        spec: T;
    };

/** @param raw 外部图源 @returns 解析结果与问题；无法构图时 spec 为 null */
export function validation<K extends DiagramSpec['kind']>(
    raw: { kind: K } & Record<string, unknown>
): CheckedDiagram<Extract<DiagramSpec, { kind: K }>> | ValidationOutcome<never>;
export function validation(
    raw: unknown
): CheckedDiagram | ValidationOutcome<never>;
export function validation(raw: unknown): CheckedDiagram | ValidationOutcome<never> {
    const kindList = Object.keys(DIAGRAM_KIND_NAMES).join(' / ');
    const invalid = (info: string) => ({ spec: null, error: [{ info, id: null }], warnings: [] });
    try { if (typeof raw === 'string') raw = JSON.parse(raw) }
    catch (err) { return invalid(String(err)); }
    if (typeof raw !== 'object' || raw === null)
        return invalid(`the type of input is ${typeof raw} which must be JSON with attribute 'kind' expected one of ${kindList}.`);
    if (Array.isArray(raw))
        return invalid(`the type of input is array which must be JSON with attribute 'kind' expected one of ${kindList}.`);
    if (!('kind' in raw))
        return invalid(`your input misses attribute 'kind' expected one of ${kindList}.`);
    if (typeof raw.kind !== 'string')
        return invalid(`The type of attribute 'kind' must be string, but now its type is ${typeof raw.kind}`);

    let result;
    switch (raw.kind) {
        case 'class': result = classValidation(raw); break;
        case 'sequence': result = sequenceValidation(raw); break;
        case 'usecase': result = useCaseValidation(raw); break;
        case 'activity': result = activityValidation(raw); break;
        case 'flow': result = flowValidation(raw); break;
        case 'er': result = erValidation(raw); break;
        default:
            return invalid(`unknown kind "${raw.kind}"; expected one of ${kindList}.`);
    }

    const { spec, error, warnings } = result;
    if (!spec) return { spec: null, error, warnings };
    const titleProblem = captionProblem(spec.title ?? '', 'Title');
    if (titleProblem) error.push({ info: titleProblem, id: null });
    return { input: raw, spec, error, warnings };
}
