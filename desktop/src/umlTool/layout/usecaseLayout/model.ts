/*
 * 用例图两条渲染路径之间的桥：力导向那档直接吃结构化入参（含 id），
 * 边框型那支按标签认人、重名时分不开——有重名就给 undefined，让调用方退回力导向布局。
 */

import type { BandSpec } from './usecaseBands.ts';
import type { UseCaseKind, UseCaseSchema } from '../../validation/useCaseValidation.ts';

/**
 * 把校验后的用例图入参收成按 id/标签直接可用的名单与关系
 * @param spec 消毒后的入参
 * @returns 标题、参与者、用例与关系统一后的那份
 */
export function useCasePartsOf(spec: UseCaseSchema): {
    title: string | null
    actors: { id: string; label: string }[]
    useCases: { id: string; label: string }[]
    relations: { from: string; to: string; kind: UseCaseKind }[]
} {
    const kinds: UseCaseKind[] = ['assoc', 'include', 'extend', 'generalize'];
    const nodes = (list: UseCaseSchema['actors']): { id: string; label: string }[] =>
        (list ?? []).map(one => typeof one === 'string' ? { id: one, label: one } : { id: one.id ?? one.label, label: one.label });
    return {
        title: spec.title ?? null,
        actors: nodes(spec.actors),
        useCases: nodes(spec.useCases),
        relations: (spec.relations ?? []).flatMap(one => {
            const kind = kinds.find(candidate => candidate === one.kind);
            return kind === undefined ? [] : [{ from: one.from, to: one.to, kind }];
        }),
    };
}

/**
 * 结构化入参 → 边框型引擎的入参：它按标签认人，重名时分不开——
 * 有重名就给 undefined，让调用方退回力导向布局（那边按 id 认，重名照样画）
 * @param spec 消毒后的入参
 * @returns 标签版的名单与关系；标签重名时为 undefined
 */
export function bandsSpecOf(spec: ReturnType<typeof useCasePartsOf>): BandSpec | undefined {
    const { actors, useCases, relations } = spec;
    const labels = [...actors, ...useCases].map(node => node.label);
    if (new Set(labels).size !== labels.length) return undefined;
    const labelOf = new Map([...actors, ...useCases].map(node => [node.id, node.label]));
    return {
        title: spec.title ?? null,
        actors: actors.map(node => node.label),
        useCases: useCases.map(node => node.label),
        relations: relations.flatMap(r => {
            const from = labelOf.get(r.from), to = labelOf.get(r.to);
            return from === undefined || to === undefined ? [] : [{ from, to, kind: r.kind }];
        }),
    };
}
