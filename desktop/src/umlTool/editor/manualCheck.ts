/*
 * 手改图的问题展示：复用源快照里的校验回执。
 * 模型只用来把校验问题里的元素 id 映射到画布上该亮的那一件。
 */
import type { EditModel } from './activityEditor.ts';
import type { ClassDiagramModel, ClassEdge, ClassMember } from './classEditor.ts';
import { flattenFragments, flattenMessages, stepAt, type SequenceModel } from './sequenceEditor.ts';
import type { ManualDiagram, ManualEdge, ManualNode } from './usecaseEditor.ts';
import type { ValidationIssue, ValidationOutcome } from '../validation/validation.ts';
import { type DiagramKind } from '../kinds.ts';
import { fixRequest } from '../promptText.ts';

/** 一条检查结果要亮的那一件：在 .manual-canvas 里按选择器找，index 是同选择器里的第几个，all 表示全部一起亮 */
export type IssueTarget = { selector: string; index?: number; all?: boolean };

/** 一条检查结果：error 拦图，warn 只提醒；target 是点这一条时图上要亮的那一件；fix 是给对话模型的修复请求 */
export type ManualIssue = { level: 'error' | 'warn'; text: string; target?: IssueTarget | undefined; fix?: string | undefined };

/** 源 JSON 校验后能产生的规格；为 null 表示连结构都过不了，要让对话模型修 JSON */
export type ManualModel =
    | ClassDiagramModel | EditModel | ManualDiagram | SequenceModel;

/**
 * 带元素 id 的校验回执收成问题表
 * @param outcome 校验回执 @param locate 按 id 认图上的那一件
 * @returns 错误与提醒各若干条
 */
function issuesOfValidation(outcome: ValidationOutcome<unknown>,
    locate: (issue: ValidationIssue) => IssueTarget | undefined): ManualIssue[] {
    return [
        ...outcome.error.map(issue => ({ level: 'error' as const, text: issue.info, target: locate(issue) })),
        ...outcome.warnings.map(issue => ({ level: 'warn' as const, text: issue.info, target: locate(issue) })),
    ];
}

/**
 * 一行成员拆回入参字段（改 JSON 用）：方法看括号（参数与返回类型照括号与冒号分），属性先摘冒号再摘空格
 * @param member 手改模型里的一行 @returns classValidation 认的成员对象
 */
export function memberSpec(member: ClassMember): {
    visibility: string; name: string; type?: string
    params?: { paramName: string; paramType?: string }[]; returnType?: string
} {
    const visibility = { '+': 'public', '-': 'private', '#': 'protected' }[member.visibility];
    const text = member.text.trim();
    const open = text.indexOf('(');
    if (open >= 0) {
        const close = text.lastIndexOf(')');
        const params = text.slice(open + 1, close > open ? close : text.length).split(',').map(p => p.trim()).filter(Boolean)
            .map(param => {
                const at = param.indexOf(':');
                if (at < 0) return { paramName: param };
                const paramType = param.slice(at + 1).trim();
                return { paramName: param.slice(0, at).trim(), ...(paramType ? { paramType } : {}) };
            });
        const tail = close >= 0 ? text.slice(close + 1).replace(/^\s*:\s*/, '').trim() : '';
        return { visibility, name: text.slice(0, open).trim(), params, ...(tail ? { returnType: tail } : {}) };
    }
    const colon = text.indexOf(':');
    if (colon >= 0) return { visibility, name: text.slice(0, colon).trim(), type: text.slice(colon + 1).trim() };
    const gap = text.search(/\s/);
    if (gap > 0) return { visibility, name: text.slice(0, gap), type: text.slice(gap + 1).trim() };
    return { visibility, name: text };
}

/**
 * 类图：校验器直接给元素 id，类按 id 找、关系按「起点 终点」找那条线
 * @param d 手改模型 @returns 定位器
 */
function classIssueLocator(d: ClassDiagramModel): (issue: ValidationIssue) => IssueTarget | undefined {
    const classIds = new Set(d.classes.map(one => one.id));
    /** @param from 起点 id @param to 终点 id @returns 它们之间的线（正反都算，重复连线会有多条） */
    const edgesBetween = (from: string, to: string): ClassEdge[] =>
        d.edges.filter(one => (one.a === from && one.b === to) || (one.a === to && one.b === from));
    /** @param edges 要亮的线 @returns 点这一条时图上亮的定位；多条一起亮 */
    const edgesTarget = (edges: ClassEdge[]): IssueTarget | undefined => {
        const selectors = [...new Set(edges.map(one => `path[data-from="${CSS.escape(one.a)}"][data-to="${CSS.escape(one.b)}"]`))];
        return selectors.length === 0 ? undefined : { selector: selectors.join(','), all: selectors.length > 1 };
    };

    return issue => {
        /* 标题没有元素 id：仍按那句话认标题这一件 */
        if (issue.id === null) return /^title\b/i.test(issue.info) ? { selector: 'g.xiao-title' } : undefined;
        const [from, to] = issue.id.split(' ');
        if (to !== undefined) {
            const target = edgesTarget(edgesBetween(from!, to));
            if (target) return target;
            return classIds.has(from!) ? { selector: `g[data-class="${CSS.escape(from!)}"]` } : undefined;
        }
        return classIds.has(issue.id) ? { selector: `g[data-class="${CSS.escape(issue.id)}"]` } : undefined;
    };
}

/** @param edge 手改模型里的一条边 @returns 校验器认的关系种类：虚线里写了 extend 才算扩展，其余按 include */
export function useCaseRelationKind(edge: ManualEdge): 'assoc' | 'include' | 'extend' | 'generalize' {
    if (edge.kind === 'generalize') return 'generalize';
    if (edge.kind === 'dashed') return /extend/i.test(edge.label) ? 'extend' : 'include';
    return 'assoc';
}

/**
 * 用例图：校验器直接给元素 id，节点按 id 找，关系按「起点 终点」找那条线
 * @param d 手改模型 @returns 定位器
 */
function useCaseLocator(d: ManualDiagram): (issue: ValidationIssue) => IssueTarget | undefined {
    const nodeIds = new Set(d.nodes.map(one => one.id));
    /** @param from 起点 id @param to 终点 id @returns 那条线在模型里的序号，正反都认；找不到为 -1 */
    const edgeIndexBetween = (from: string, to: string): number =>
        d.edges.findIndex(edge => (edge.a === from && edge.b === to) || (edge.a === to && edge.b === from));

    return issue => {
        /* 标题没有元素 id：仍按那句话认标题这一件 */
        if (issue.id === null) return /^title\b/i.test(issue.info) ? { selector: 'g.xiao-title' } : undefined;
        const [from, to] = issue.id.split(' ');
        if (to !== undefined) {
            const index = edgeIndexBetween(from!, to);
            if (index >= 0) return { selector: `[data-edge="${index}"]` };
            return nodeIds.has(from!) ? { selector: `g[data-node="${CSS.escape(from!)}"]` } : undefined;
        }
        return nodeIds.has(issue.id) ? { selector: `g[data-node="${CSS.escape(issue.id)}"]` } : undefined;
    };
}

/**
 * ER 图：实体、关系与属性都以标签为身份，标签就是校验器给的 id
 * @param d 手改模型 @returns 定位器
 */
function erIssueLocator(d: ManualDiagram): (issue: ValidationIssue) => IssueTarget | undefined {
    const nodeByLabel = (label: string): ManualNode | undefined => d.nodes.find(one => one.label === label);
    return issue => {
        if (issue.id === null) return /^title\b/i.test(issue.info) ? { selector: 'g.xiao-title' } : undefined;
        const node = nodeByLabel(issue.id);
        return node ? { selector: `g[data-node="${CSS.escape(node.id)}"]` } : undefined;
    };
}

/**
 * 活动图：校验器直接给元素 id，节点按 id 找、线按「起点 终点」找、泳道按 id 找
 * @param model 手改模型 @returns 定位器
 */
function activityIssueLocator(model: EditModel): (issue: ValidationIssue) => IssueTarget | undefined {
    const nodeIds = new Set(model.nodes.map(node => node.id));
    const laneIds = new Set(model.lanes.map(lane => lane.id));
    /** @param from 起点 id @param to 终点 id @returns 那条线；正反方向都认，找不到为 undefined */
    const findEdge = (from: string, to: string): EditModel['edges'][number] | undefined =>
        model.edges.find(edge => (edge.from === from && edge.to === to) || (edge.from === to && edge.to === from));

    return issue => {
        /* 标题没有元素 id：仍按那句话认标题这一件 */
        if (issue.id === null) return /^title\b/i.test(issue.info) ? { selector: 'g.xiao-title' } : undefined;
        const [from, to] = issue.id.split(' ');
        if (to !== undefined) {
            const edge = findEdge(from!, to);
            if (edge) return { selector: `[data-edge="${edge.id}"]` };
            return nodeIds.has(from!) ? { selector: `g[data-node="${CSS.escape(from!)}"]` } : undefined;
        }
        if (nodeIds.has(issue.id)) return { selector: `g[data-node="${CSS.escape(issue.id)}"]` };
        return laneIds.has(issue.id) ? { selector: `g[data-lane="${CSS.escape(issue.id)}"]` } : undefined;
    };
}

/**
 * 顺序图：校验器给参与者 id 或 step:/section: 路径，直接认到图上那一件
 * @param model 手改模型 @returns 定位器
 */
function sequenceIssueLocator(model: SequenceModel): (issue: ValidationIssue) => IssueTarget | undefined {
    const messages = flattenMessages(model);
    const fragments = flattenFragments(model);
    const samePath = (first: number[], second: number[]): boolean =>
        first.length === second.length && first.every((value, index) => value === second[index]);
    /** @param path 层路径 @returns 图上那条消息的线（按 id） */
    const messageTarget = (path: number[]): IssueTarget | undefined => {
        const entry = messages.find(one => samePath(one.path, path));
        return entry
            ? { selector: `[data-et="message"][data-id="${CSS.escape(entry.message.id)}"]` }
            : undefined;
    };
    /** @param path 层路径 @returns 图上那个片段（按 id） */
    const fragmentTarget = (path: number[]): IssueTarget | undefined => {
        const entry = fragments.find(one => samePath(one.path, path));
        if (!entry) return undefined;
        return {
            selector: entry.fragment.fragment === 'rect'
                ? `rect[class~="rect"][data-id="${CSS.escape(entry.fragment.id)}"]`
                : `g[data-et="control-structure"][data-id="${CSS.escape(entry.fragment.id)}"]`,
        };
    };
    /** @param key 点分隔的步骤下标链 @returns 数字路径 */
    const stepPath = (key: string): number[] => key ? key.split('.').map(Number) : [];

    return issue => {
        if (issue.id === null) return /^title\b/i.test(issue.info) ? { selector: 'g.xiao-title' } : undefined;
        if (issue.id.startsWith('step:')) {
            const path = stepPath(issue.id.slice(5));
            return stepAt(model, path)?.step === 'message' ? messageTarget(path) : fragmentTarget(path);
        }
        if (issue.id.startsWith('section:')) {
            const [key] = issue.id.slice(8).split('#');
            return fragmentTarget(stepPath(key!));
        }
        const participant = model.participants.find(one => one.id === issue.id);
        return participant ? { selector: `[data-et="participant"][data-id="${CSS.escape(participant.id)}"]` } : undefined;
    };
}

/**
 * 把已有检查结果定位到手改模型；结构错误只给一份可复制的修复请求
 * @param kind 图种 @param input 当前源 JSON @param model 当前手改模型（只用于定位问题元素）
 * @param outcome 打开旧图时复用读盘结果，用户改源才重新检查
 * @returns 问题表
 */
export function checkManualInput(kind: DiagramKind, input: unknown, model: ManualModel, outcome: ValidationOutcome<unknown>): ManualIssue[] {
    if (!outcome.spec) {
        const problem = outcome.error.map(issue => issue.info).join('\n');
        return [{
            level: 'error',
            text: 'JSON 格式不合法，复制后让对话模型修复并粘贴回来重画',
            fix: fixRequest(problem, JSON.stringify(input, null, 2) ?? String(input), kind),
        }];
    }
    if (kind === 'class')
        return issuesOfValidation(outcome, classIssueLocator(model as ClassDiagramModel));
    if (kind === 'usecase')
        return issuesOfValidation(outcome, useCaseLocator(model as ManualDiagram));
    if (kind === 'er')
        return issuesOfValidation(outcome, erIssueLocator(model as ManualDiagram));
    if (kind === 'activity' || kind === 'flow')
        return issuesOfValidation(outcome, activityIssueLocator(model as EditModel));
    return issuesOfValidation(outcome, sequenceIssueLocator(model as SequenceModel));
}
