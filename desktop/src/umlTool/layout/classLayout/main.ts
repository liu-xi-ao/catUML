/*
 * 类图先量成员行，ELK 分层后选择走线。节点和关系直接消费同一份几何数据。
 */

import type { ClassSchema } from '../../validation/classValidation.ts';
import { CLS_LAYOUT, LAYERED_LAYOUT } from '../../constants.ts';
import { CLASS_STYLE } from '../../diagramStyles/class.ts';
import { esc } from '../../svgEscape.ts';
import { round, textWidth } from '../shared.ts';
import { classTextOf } from '../../diagramStyles/styleDefs.ts';
import { defineLayout, type RenderOptions } from '../pipeline.ts';
import { placeClassPlates } from './classElkLayout.ts';
import { routeClassEdges } from './classRouting.ts';
import { emitRelations, type ClassText } from './classSvg.ts';

export const layoutClass = defineLayout({ prepare, measure, place, route, emitSvg });

/** 类框文字的水平内边距 */
const PAD_X = 6;
/** 接口名字两侧各让出的一档：足够放下球半径 + 柄长（见 lollipopOf） */
const POKE_W = 18;
const MIN_HALF = 30;
/** 接口的棒棒糖：球半径与柄长——球贴在最左边、与成员行的可见性记号同列 */
const POKE_R = 4;
const POKE_STICK = 10;
/** 类名折行宽：与 classEditor 的 WRAP_PX 同档（旧版渲染器 createText 的默认折行宽 200px） */
const WRAP_PX = 200;

/** 一行文字落在哪一仓：类名、属性、方法（构造型行不画，接口由棒棒糖代言） */
type RowKind = 'name' | 'attr' | 'method';
/** 一行文字与它相对框心的 y */
type ShellRow = { kind: RowKind; text: string; y: number };
/** 一颗类框的几何：节点 id、名字、半宽、整高、逐仓的行位与分隔线 */
type Shell = { id: string; name: string; iface: boolean; half: number; height: number; rows: ShellRow[]; dividers: number[] };

/** 属性值里的名字：esc 管标签体那三个，引号另转——名字闸关掉时也不把 SVG 撑破 */
const inkAttr = (s: string): string => esc(s).replace(/"/g, '&quot;');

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
function shellOf(entry: NonNullable<ClassSchema['classes']>[number], text: ClassText): Shell {
    const inkFont = `${Math.max(text.size, 16)}px ${text.font}`;
    const rowH = text.size > 16 ? Math.ceil(text.size * 1.35) : CLS_LAYOUT.rowH;
    const iface = entry.type === 'interface';

    /* 三仓取字：属性在名前、方法在后（与旧版产物一样的显示次序） */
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
    const rows: ShellRow[] = [];
    const dividers: number[] = [];
    for (const [i, block] of blocks.entries()) {
        const start = top;
        for (const [j, row] of block.rows.entries())
            rows.push({ kind: block.kind, text: row, y: start + CLS_LAYOUT.pad + rowH * (j + 0.5) });
        top += block.rows.length * rowH + CLS_LAYOUT.pad * 2;
        if (i < blocks.length - 1) dividers.push(top - CLS_LAYOUT.pad);
    }
    return { id: entry.id ?? '', name: entry.name, iface, half, height, rows, dividers };
}

/**
 * 接口的棒棒糖：球贴在最左边、与成员行的可见性记号同列，球右侧再伸出一截短柄
 * @param shell 这颗类框 @param style 接口那套配色
 * @returns 圆与柄两笔；没有名字行时为空串
 */
function lollipopOf(shell: Shell, style: typeof CLASS_STYLE.iface): string {
    const nameRow = shell.rows.find(row => row.kind === 'name');
    if (!nameRow) return '';
    /* 球的左缘落在成员行的起笔列（框左内边 + PAD_X）：名字居中，球与柄都待在名字左边让出的那一档里 */
    const cx = -shell.half + PAD_X + POKE_R, cy = nameRow.y;
    return `<circle class="xiao-iface-poke" cx="${round(cx)}" cy="${round(cy)}" r="${POKE_R}" style="fill:none;stroke:${style.border};stroke-width:1"/>`
        + `<line class="xiao-iface-poke" x1="${round(cx + POKE_R)}" y1="${round(cy)}" x2="${round(cx + POKE_R + POKE_STICK)}" y2="${round(cy)}" style="stroke:${style.border};stroke-width:1"/>`;
}

/**
 * 一个节点组：框、分隔线与一整块三仓文字（foreignObject），坐标相对组心
 * @param shell 这颗类框 @param cx 组心 x @param cy 组心 y @param index 第几颗（节点 id 的尾号）
 * @param text 文字档（字号、字体与行高）
 * @returns 组开标签到闭合标签的整段
 */
function nodeMarkup(shell: Shell, cx: number, cy: number, index: number, text: ClassText): string {
    const style = shell.iface ? CLASS_STYLE.iface : CLASS_STYLE.cls;
    const rowH = text.size > 16 ? Math.ceil(text.size * 1.35) : CLS_LAYOUT.rowH;
    const fontCss = text.font.replaceAll('"', "'");
    const { half, height } = shell;

    /* 框与分隔线：颜色写内联 style，主题 CSS 压不过它。分隔线跟边框同色，
       类名留给样式层：边框色改过分隔线一起跟着换（见 styleApply 的 CLASS_RULES） */
    const rect = `<rect x="${round(-half)}" y="${round(-height / 2)}" width="${round(half * 2)}" height="${round(height)}" style="fill:url(#${style.grad.id});stroke:${style.border};stroke-width:${CLASS_STYLE.border}"/>`;
    const dividerClass = shell.iface ? 'xiao-iface-divider' : 'xiao-cls-divider';
    const lines = shell.dividers.map(y =>
        `<line class="${dividerClass}" x1="${round(-half)}" y1="${round(y)}" x2="${round(half)}" y2="${round(y)}" style="stroke:${style.border};stroke-width:${CLASS_STYLE.thin}"/>`);

    /* 一整块 HTML：三仓靠左/居中各有各的对齐，行高定死、行心写在 data-y（手改区按它还原） */
    const sections = new Map<RowKind, string[]>(shell.rows.map(row => [row.kind, []]));
    /* 文字只让字形那片响应指针：整块 div 铺满框宽，样式页按指针落点认角色，
       不收回来的话框内空白处也会命中文字角色、挡掉下面的类框 */
    for (const row of shell.rows)
        sections.get(row.kind)!.push(`<div data-xiao-row="${row.kind}" data-y="${round(row.y)}" style="white-space:nowrap;"><span style="pointer-events:auto;">${esc(row.text)}</span></div>`);
    const blocks = [...sections.entries()]
        .map(([kind, rows]) => `<div data-xiao-comp="${kind}" style="flex:none;box-sizing:border-box;padding:${CLS_LAYOUT.pad}px ${PAD_X}px;text-align:${kind === 'name' ? 'center' : 'left'};">${rows.join('')}</div>`)
        .join('');
    const label = `<g class="label-group text">`
        + (shell.iface ? lollipopOf(shell, CLASS_STYLE.iface) : '')
        /* 整块 foreignObject 也让指针穿过：它自身铺满框宽，只收内层 div 的话空白处仍会命中它 */
        + `<foreignObject x="${round(-half)}" y="${round(-height / 2)}" width="${round(half * 2)}" height="${round(height)}" pointer-events="none">`
        + `<div xmlns="http://www.w3.org/1999/xhtml" style="display:flex;flex-direction:column;justify-content:center;box-sizing:border-box;width:100%;height:100%;pointer-events:none;font-family:${fontCss};font-size:${text.size}px;line-height:${rowH}px;color:#333333;">`
        + `${blocks}</div></foreignObject></g>`;

    return `<g class="node default" id="xiao-cls-classId-${inkAttr(shell.id)}-${index}" transform="translate(${round(cx)}, ${round(cy)})">`
        + rect + lines.join('') + label + '</g>';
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
    return { shells, plates, relations, text, routing };
}

/** @param model 已量好的类框 @returns 保留原关系次序的 ELK 结果 */
async function place(model: ReturnType<typeof measure>) {
    const { plates, elkRoutes, width, height } = await placeClassPlates(model.plates, model.relations);
    // 与节点组的 translate 和局部 rect 使用相同精度，避免端点在框边漂移。
    const nodes = plates.map(({ id, x, y, w, h }, i) => {
        const cx = round(x + w / 2), cy = round(y + h / 2);
        const box = { x: cx + round(-w / 2), y: cy + round(-h / 2), w: round(w), h: round(h) };
        return { id, box, cx, cy, shell: model.shells[i]! };
    });
    return { nodes, elkRoutes, width, height, relations: model.relations, text: model.text, routing: model.routing };
}

/** @param layout 框位和 ELK 候选线 @returns 最终点串；自研走线不做 ELK 折线后处理 */
function route({ elkRoutes, ...layout }: Awaited<ReturnType<typeof place>>) {
    const routes = layout.routing === 'elk' ? elkRoutes() : routeClassEdges(layout.nodes, layout.relations);
    return { ...layout, routes };
}

function emitSvg({ nodes, relations, routes, routing, text, width, height }: ReturnType<typeof route>) {
    const frames = nodes.map(({ shell, cx, cy }, i) => nodeMarkup(shell, cx, cy, i, text)).join('');
    const edges = emitRelations(nodes, relations, routes, routing === 'elk' ? 'manhattan' : 'diagonal');
    const w = round(width), h = round(height);
    const defs = `<defs>${gradDef(CLASS_STYLE.cls.grad)}${gradDef(CLASS_STYLE.iface.grad)}</defs>`;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" class="classDiagram" data-routing="${routing}">`
        + defs + frames + edges + '</svg>';
}

/** @param grad 渐变三件 @returns 同一向量（左上 from、右下 to）的一份 defs 片段 */
function gradDef(grad: { id: string; from: string; to: string }): string {
    return `<linearGradient id="${grad.id}" x1="0" y1="0" x2="1" y2="1">` +
        `<stop offset="0" stop-color="${grad.from}"/><stop offset="1" stop-color="${grad.to}"/></linearGradient>`;
}
