/*
 * 类图先量成员行，ELK 分层后选择走线。节点和关系直接消费同一份几何数据。
 */

import type { ClassSchema } from '../../validation/classValidation.ts';
import { CLS_LAYOUT, LAYERED_LAYOUT } from '../../constants.ts';
import { round, textWidth } from '../shared.ts';
import { classTextOf } from '../../diagramStyles/styleDefs.ts';
import { defineLayout, type RenderOptions } from '../pipeline.ts';
import { placeClassPlates } from './classElkLayout.ts';
import { routeClassEdges } from './classRouting.ts';
import { placeRelations } from './relationGeometry.ts';

export const layoutClass = defineLayout({ prepare, measure, place, route });

/** 类框文字的水平内边距 */
const PAD_X = 6;
const MIN_HALF = 30;
/** 接口的棒棒糖：球半径与柄长——球贴在最左边、与成员行的可见性记号同列 */
const POKE_R = 4;
const POKE_STICK = 10;
const POKE_W = POKE_R * 2 + POKE_STICK;
/** 类名折行宽：与 classEditor 的 WRAP_PX 同档（旧版渲染器 createText 的默认折行宽 200px） */
const WRAP_PX = 200;

/** 一行文字落在哪一仓：类名、属性、方法（构造型行不画，接口由棒棒糖代言） */
type RowKind = 'name' | 'attr' | 'method';

/**
 * 类名折行：按空白切开逐词塞行，一行量过 200px 就换行（名字闸不许空白，长名仍是一行）
 * @param name 类名 @param font 量宽字体
 * @returns 行数组；空名字回一行空串
 */
function nameRows(name: string, font: string): string[] {
    if (textWidth(name, font) <= WRAP_PX) return [name];
    const lines: string[] = [];
    for (const word of name.split(' ')) {
        const last = lines.at(-1);
        if (last !== undefined && textWidth(`${last} ${word}`, font) <= WRAP_PX) lines[lines.length - 1] = `${last} ${word}`;
        else lines.push(word);
    }
    return lines.length ? lines : [name];
}

/**
 * 一颗类的框几何：框宽容下最长的一行（接口另给棒棒糖让出两档），框高 = 各仓行高和 + 上下边距
 * @param entry 解析过的类（名字、成员） @param text 文字档的字号与字体
 * @returns 半宽、整高、逐行行心与分隔线
 */
function shellOf(entry: NonNullable<ClassSchema['classes']>[number], text: ReturnType<typeof classTextOf>) {
    const inkFont = `${Math.max(text.size, 16)}px ${text.font}`;
    const rowH = text.size > 16 ? Math.ceil(text.size * 1.35) : CLS_LAYOUT.rowH;
    const iface = entry.type === 'interface';

    /* 三仓取字：类名、属性、方法。 */
    const names = nameRows(entry.name, inkFont);
    const attrs = (entry.attributes ?? []).map(a => `${a.visibility} ${a.name}${a.type ? ` : ${a.type}` : ''}`);
    const methods = (entry.methods ?? []).map(m =>
        `${m.visibility} ${m.name}(${(m.params ?? []).map(p => p.paramName && p.paramType ? `${p.paramName} : ${p.paramType}` : (p.paramName ?? p.paramType ?? '')).join(', ')})${m.returnType ? ` : ${m.returnType}` : ''}`);
    const blocks: { kind: RowKind; rows: string[] }[] = [
        { kind: 'name', rows: names },
        ...(attrs.length ? [{ kind: 'attr' as const, rows: attrs }] : []),
        ...(methods.length ? [{ kind: 'method' as const, rows: methods }] : []),
    ];

    /* 新几何：框宽容下最长的一行（接口另给棒棒糖让出两档），框高 = 各仓行高和 + 上下边距 */
    const nameW = Math.max(0, ...names.map(row => textWidth(row, inkFont))) + (iface ? POKE_W * 2 : 0);
    const inkW = Math.max(nameW, ...attrs.map(row => textWidth(row, inkFont)), ...methods.map(row => textWidth(row, inkFont)));
    const half = Math.max(MIN_HALF, inkW / 2 + PAD_X);
    const height = blocks.reduce((sum, block) => sum + block.rows.length * rowH + CLS_LAYOUT.pad * 2, 0);

    /* 逐仓排：行心相对框心，分隔线画在仓界 */
    let top = -height / 2;
    const dividers: number[] = [];
    const sections = blocks.map((block, i) => {
        const rows = block.rows.map((value, j) => ({ text: value, y: round(top + CLS_LAYOUT.pad + rowH * (j + 0.5)) }));
        top += block.rows.length * rowH + CLS_LAYOUT.pad * 2;
        if (i < blocks.length - 1) dividers.push(round(top - CLS_LAYOUT.pad));
        return { kind: block.kind, rows };
    });

    const cx = -half + PAD_X + POKE_R;
    const poke = iface ? { cx: round(cx), cy: sections[0]!.rows[0]!.y, r: POKE_R,
        x1: round(cx + POKE_R), x2: round(cx + POKE_R + POKE_STICK) } : null;
    const rect = { x: round(-half), y: round(-height / 2), width: round(half * 2), height: round(height) };
    return { id: entry.id ?? '', half, height, rect, right: round(half), sections, dividers, poke,
        text: { ...text, rowH, padX: PAD_X, padY: CLS_LAYOUT.pad } };
}

function prepare(spec: ClassSchema, { style, routing = LAYERED_LAYOUT.routing }: RenderOptions) {
    const classes = spec.classes ?? [];
    const interfaces = new Set(classes.filter(c => c.type === 'interface').map(c => c.id));
    // 保留旧画法：只有从类指向接口才画实现关系，其余虚线画作依赖。
    const relations = (spec.relations ?? []).map(edge => edge.kind === 'implement'
        && (interfaces.has(edge.from) || !interfaces.has(edge.to)) ? { ...edge, kind: 'depend' } : edge);
    return { classes, relations, text: classTextOf(style), routing };
}

function measure({ classes, relations, text, routing }: ReturnType<typeof prepare>) {
    const shells = classes.map(entry => shellOf(entry, text));
    const plates = shells.map(shell => ({ id: shell.id, w: shell.half * 2, h: shell.height }));
    return { shells, plates, relations, routing };
}

/** @param model 已量好的类框 @returns 保留原关系次序的 ELK 结果 */
async function place(model: ReturnType<typeof measure>) {
    const { plates, elkRoutes, width, height } = await placeClassPlates(model.plates, model.relations);
    // 与节点组的 translate 和局部 rect 使用相同精度，避免端点在框边漂移。
    const nodes = plates.map(({ id, x, y, w, h }, i) => {
        const cx = round(x + w / 2), cy = round(y + h / 2);
        const shell = model.shells[i]!;
        const { rect } = shell;
        const box = { x: cx + rect.x, y: cy + rect.y, w: rect.width, h: rect.height };
        return { id, box, cx, cy, shell, index: i };
    });
    return { nodes, elkRoutes, width: round(width), height: round(height), relations: model.relations, routing: model.routing };
}

/** @param layout 框位和 ELK 候选线 @returns 最终点串；自研走线不做 ELK 折线后处理 */
function route({ elkRoutes, ...layout }: Awaited<ReturnType<typeof place>>) {
    const routes = layout.routing === 'elk' ? elkRoutes() : routeClassEdges(layout.nodes, layout.relations);
    const relations = placeRelations(layout.nodes, layout.relations, routes, layout.routing === 'elk' ? 'manhattan' : 'diagonal');
    return { ...layout, relations };
}
