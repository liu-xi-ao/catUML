/*
 * 用例图的「边框型」布局：演员左右两列、用例居中、外框把用例区围成系统边界。
 * 摆位不交 elk：elk 只认「谁连谁」，摆不出「这颗用例挨着它那个演员」。分四步：
 *   ① 演员按泛化并组、按关联边数贪心分左右列；
 *   ② 用例先就位：与演员相连的（锚点）按所连演员分侧，其余按 include/extend/泛化的
 *      连通关系一层层往里排（BFS 深度即列号），列内纵序用重心法扫几遍压低交叉；
 *   ③ 用例摆定后再放演员：每颗演员的纵坐标取所连用例的均值，泛化组整组按树形拼、
 *      正放倒放取更贴用例的那档，组间按高低排开；一颗用例都不连的另起外侧一列，
 *      纵坐标跟着它泛化相连的演员走；外框只围用例区、贴着内容收紧；
 *   ④ 都落位后再查一遍「线是否从不相干的用例身上穿过」，有就把那一列上下挪一档躲开。
 * 三条硬规矩：① 演员绝不进框；② 泛化相连的演员同侧同组；③ 演员贴着自家用例。
 * 线仍中心连中心的直线，压线接受（用户定的口径）。画出来的记号
 * 照手改重画（composeDiagram）那一套发：节点是带 data-node 的 `<g transform="translate">`、
 * 线是 `<line>`、贴线标签是 translate+rotate 的组——「再抽取」认的就是这套，边框型的图
 * 因此能直接进手改（A{n}/U{n} 与结构化入参的 ids 同一套，改了的字能按序写回 JSON）。
 * 样式那几条选择器已同时认两副方言（见 styleApply 的 USECASE_RULES）。
 */

import { textWidth } from '../shared.ts';
import { USECASE_ELLIPSE_RATIO } from '../../diagramStyles/usecase.ts';
import type { SceneSpec, UseCaseSeat, UseCaseText } from './useCaseScene.ts';

/** 与 renderUseCase 同一份入参里有用的几样 */
export type BandSpec = {
    title?: string | null;
    actors: string[];
    useCases: string[];
    relations: { from: string; to: string; kind: 'assoc' | 'include' | 'extend' | 'generalize' }[];
};

/** 一个演员（组）的座位：中心坐标 + 盒 */
type Seat = { x: number; y: number; w: number; h: number };

/** 整份座位表：演员按名字、用例按名字各一本 */
type BandSeats = { actors: Map<string, Seat>; useCases: Map<string, Seat> };

/** 用例在框里的侧别：演员在左/右/两侧都有（穿框而过那类） */
type Side = 'left' | 'right' | 'center';

/** 组内一颗演员的座位：相对组心的位移 + 脚下名字的盒宽 */
type ActorSlot = { actor: string; dx: number; dy: number; w: number };

/** 一颗演员的落位目标：所连用例的纵向均值 + 话语权（关联越多越不肯让位） */
type ActorGoal = { y: number; weight: number };

/** 一颗摆位单元：一列里的一个盒子。用例与演员锚点各算一颗；演员组落位时再整组算一颗 */
type Unit = { id: string; layer: number; w: number; h: number; x: number; y: number; order: number; slots?: ActorSlot[] };

/** 演员火柴人占的地（ACTOR_STICK_PATH 的度量 + 脚下标签）：量宽粗估，够排 */
const ACTOR_BOX = { w: 48, h: 68 };

/** 相邻两颗演员的最小中距：火柴人盒 68 + 脚下标签下伸 + 最小净空——再小下一颗的头会压到
    上一颗的名字（68 + 38 + 18 ≈ 124） */
const ACTOR_STACK_STEP = 124;

/** 没连用例的演员另起的外侧列与主列之间的净空 */
const LOOSE_GAP = 60;

/** 一颗演员单元（组）占的高度：脚下标签比头顶长，盒子得下探到名字底下，不然后一组的人会踩上来 */
const ACTOR_UNIT_H = 140;

/** 组内兄弟演员之间的横向净空：名字盒一般 48~90 宽，再留这点缝就不挤 */
const SIBLING_GAP = 28;

/** 被连线压住的列整列躲线时，每次试挪的步长与最远挪多少（再远就不像重心摆出来的了） */
const DODGE_STEP = 16;
const DODGE_MAX = 128;

/** 边界框与用例之间的留白（框线自己的色/粗细/圆角在 diagramStyles/usecase.ts 的 USECASE_FRAME） */
const FRAME = { pad: 26 };

/** 一列里相邻两颗盒子的纵向净空 */
const ROW_GAP = 24;

/** 带字连线（include/extend）标签的呼吸位；标签本身的宽度在 placeBands 里按标记那一档真量
    （«include» 15 号约 72 宽，写在常量里会量窄；字号调大了留位也跟着长） */
const TAG_PAD = 10;

/** 用例列之间的横向净空 */
const COL_GAP = 56;

/** 演员列与用例列之间的横向净空（框还要吃掉一圈 FRAME.pad，实际视觉留白更小） */
const ACTOR_GAP = 70;

/** 根 id 的序号：每次重渲换一颗，几张图内联进同一份文档也不打架 */
let bandSeq = 0;

/** 预量演员、用例及边标签，迭代摆位时不再反复量字。 */
export function measureBands(spec: BandSpec, text: UseCaseText, tagText: UseCaseText) {
    const widths = new Map(spec.actors.map(a => [a, Math.max(ACTOR_BOX.w, textWidth(a, `${text.size}px ${text.font}`) + 8)]));
    const boxes = new Map(spec.useCases.map(label => [label, useCaseBox(label, text)]));
    const font = `${tagText.size}px ${tagText.font}`;
    const tagLen = Math.max(textWidth('«include»', font), textWidth('«extend»', font));
    return { kind: 'bands' as const, spec, text, tagText, widths, boxes, tagLen };
}

export function placeUseCaseBands(model: ReturnType<typeof measureBands>) {
    const { spec, text, tagText, boxes } = model;
    /* 第一步：演员并组、挑侧；用例各自认侧、认深度（锚点在最外圈） */
    const groups = clusterActors(spec);
    const left = pickSides(spec, groups);
    const seats = placeBands(model, groups, left);

    /* 第二步：画布。框只围用例区（含自己摆的那几列），演员两列在框外 */
    const all = [...seats.actors.values(), ...seats.useCases.values()];
    const x0 = Math.min(...all.map(s => s.x - s.w / 2)), x1 = Math.max(...all.map(s => s.x + s.w / 2));
    const y0 = Math.min(...all.map(s => s.y - s.h / 2)), y1 = Math.max(...all.map(s => s.y + s.h / 2));
    const margin = 30;

    /* 第三步：座位表从标签键换成 id 键（A{n}/U{n}，手改认的锚也是改字写回 JSON 的序），交给共用画法 */
    const actorId = new Map(spec.actors.map((actor, i) => [actor, `A${i + 1}`]));
    const useCaseId = new Map(spec.useCases.map((useCase, i) => [useCase, `U${i + 1}`]));
    const sceneSpec: SceneSpec = {
        actors: spec.actors.map((label, i) => ({ id: `A${i + 1}`, label })),
        useCases: spec.useCases.map((label, i) => ({ id: `U${i + 1}`, label })),
        relations: spec.relations.flatMap(rel => {
            const from = actorId.get(rel.from) ?? useCaseId.get(rel.from);
            const to = actorId.get(rel.to) ?? useCaseId.get(rel.to);
            return from && to ? [{ from, to, kind: rel.kind }] : [];
        }),
    };
    const sceneSeats = new Map<string, UseCaseSeat>();
    for (const [label, seat] of seats.useCases) sceneSeats.set(useCaseId.get(label)!, seat);
    for (const [label, seat] of seats.actors) sceneSeats.set(actorId.get(label)!, seat);

    /* 根 id 必须有：applyStyle 的规则要靠它加 #id 前缀才压得过管线自己那几条 */
    return { spec: sceneSpec, seats: sceneSeats, text, tagText,
        radiiOf: (label: string) => { const box = boxes.get(label)!; return { rx: box.w / 2, ry: box.h / 2 }; },
        frame: true, framePad: FRAME.pad,
        view: { x: x0 - margin, y: y0 - margin, w: x1 - x0 + margin * 2, h: y1 - y0 + margin * 2 },
        rootId: `xiao-ucb-${++bandSeq}`,
        dataDiagram: 'usecase-bands',
    };
}

/** @param group 一组泛化相连的演员 @returns 组的键（判侧用） */
function clusterId(group: readonly string[]): string {
    return `C:${group.join('|')}`;
}

/**
 * @param label 用例名 @param text 文字档此刻的字号与字体
 * @returns 椭圆盒：字真量出来多宽就撑多宽，最短也留一颗圈住短标签
 */
function useCaseBox(label: string, text: UseCaseText): { w: number; h: number } {
    const rx = Math.max(46, textWidth(label, `${text.size}px ${text.font}`) / 2 + 22);
    return { w: rx * 2, h: rx * 2 * USECASE_ELLIPSE_RATIO };
}

/**
 * 演员按泛化连线并查集成组：连着的整组一颗复合节点（同侧相邻就在这一步定死）
 * @param spec 结构化入参
 * @returns 演员组（单颗也是一组；组内声明序只当摆树的先后，父子上下由 layoutActorGroup 定）
 */
function clusterActors(spec: BandSpec): string[][] {
    const parent = new Map(spec.actors.map(a => [a, a]));
    const find = (a: string): string => (parent.get(a) === a ? a : find(parent.get(a)!));
    for (const rel of spec.relations) {
        if (rel.kind !== 'generalize') continue;
        if (!parent.has(rel.from) || !parent.has(rel.to)) continue;
        parent.set(find(rel.from), find(rel.to));
    }
    const groups = new Map<string, string[]>();
    for (const actor of spec.actors) {
        const root = find(actor);
        groups.set(root, [...(groups.get(root) ?? []), actor]);
    }
    return [...groups.values()];
}

/**
 * 演员组分左右：按组累计关联边数从多到少贪心，往少的那侧放——两列线量大致配平；
 * 整组一起走（泛化相邻的兑现之一）。关联边两头谁写在前都认
 * @param spec 结构化入参 @param groups 演员组
 * @returns 落在**左侧**的组的键（用键判侧，引用判侧在 map 值上会类型打架）
 */
function pickSides(spec: BandSpec, groups: string[][]): Set<string> {
    const degree = (actor: string): number => spec.relations.filter(rel =>
        (rel.from === actor && spec.useCases.includes(rel.to)) || (rel.to === actor && spec.useCases.includes(rel.from))).length;
    const left = new Set<string>(), weight = { left: 0, right: 0 };
    for (const group of [...groups].sort((a, b) => b.reduce((s, a) => s + degree(a), 0) - a.reduce((s, a) => s + degree(a), 0))) {
        const total = group.reduce((s, a) => s + degree(a), 0);
        if (weight.left <= weight.right) { left.add(clusterId(group)); weight.left += total; }
        else weight.right += total;
    }
    return left;
}

/**
 * 用例之间的邻接表（include/extend/泛化，不分方向）：排深度只看谁和谁连着，
 * 方向只在画箭头时用——从锚点往里一层层铺，关系反过来写也照样认
 * @param spec 结构化入参 @returns 用例名 → 相邻用例名
 */
function useCaseAdjacency(spec: BandSpec): Map<string, string[]> {
    const adj = new Map(spec.useCases.map(uc => [uc, [] as string[]]));
    for (const rel of spec.relations) {
        if (rel.kind === 'assoc') continue;
        const from = adj.get(rel.from), to = adj.get(rel.to);
        if (!from || !to) continue;
        from.push(rel.to); to.push(rel.from);
    }
    return adj;
}

/**
 * 用例认侧认深度：与它相连的演员组都在一侧就是那一侧，两侧都有就居中；
 * 再从锚点沿用例关系做 BFS，深度即「离演员隔几层」。整片不挂演员的连通片整片居中
 * @param spec 结构化入参 @param adj 用例邻接表 @param actorSide 演员 → 侧别
 * @returns 用例 → 侧别与深度
 */
function spreadUseCases(spec: BandSpec, adj: ReadonlyMap<string, string[]>, actorSide: ReadonlyMap<string, Side>): Map<string, { side: Side; depth: number }> {
    const anchored = new Map<string, Side>();
    for (const rel of spec.relations) {
        if (rel.kind !== 'assoc') continue;
        const actor = spec.actors.includes(rel.from) ? rel.from : spec.actors.includes(rel.to) ? rel.to : null;
        const uc = actor === null ? null : actor === rel.from ? rel.to : rel.from;
        const side = actor === null ? undefined : actorSide.get(actor);
        if (uc === null || side === undefined) continue;
        const seen = anchored.get(uc);
        anchored.set(uc, seen && seen !== side ? 'center' : side);
    }

    const at = new Map<string, { side: Side; depth: number }>();
    /** @param wave 起点队列（就地变长） @returns 无；从每个起点沿用例关系铺满深度 */
    const drain = (wave: string[]): void => {
        for (let head = 0; head < wave.length; head++) {
            const here = at.get(wave[head]!)!;
            for (const next of adj.get(wave[head]!) ?? []) {
                if (at.has(next)) continue;
                at.set(next, { side: here.side, depth: here.depth + 1 });
                wave.push(next);
            }
        }
    };
    /* 锚点一律先占好第 0 层：锚点之间本身也可能有 include/extend，不能被别的锚点的 BFS 顺走 */
    const wave: string[] = [];
    for (const [uc, side] of anchored) {
        if (at.has(uc)) continue;
        at.set(uc, { side, depth: 0 });
        wave.push(uc);
    }
    drain(wave);
    /* 一颗演员都不挂的连通片：整片居中，声明序第一颗当根 */
    for (const uc of spec.useCases) {
        if (at.has(uc)) continue;
        at.set(uc, { side: 'center', depth: 0 });
        drain([uc]);
    }
    return at;
}

/**
 * 一组泛化演员摆成树：父在上、子在下，兄弟横向并排（单链时就是原来的一条竖线）——
 * 分叉若都摞在同一竖线上，几条泛化线会完全重合、三角只剩一个；横向错开才画得出几支。
 * 这里的 dy 只定树的上下序，真正落位时按用例的纵坐标重新摊开、可整组翻过来
 * @param spec 结构化入参
 * @param group 同组演员（泛化边连成一片）
 * @param widths 预量的演员宽度
 * @returns 组内每颗相对组心的位移、组盒（宽取横向最外两颗）
 */
function layoutActorGroup(spec: BandSpec, group: readonly string[], widths: ReadonlyMap<string, number>): { slots: ActorSlot[]; w: number } {
    const members = new Set(group);
    const parentsOf = new Map<string, string[]>();
    for (const rel of spec.relations) {
        if (rel.kind !== 'generalize' || !members.has(rel.from) || !members.has(rel.to)) continue;
        parentsOf.set(rel.from, [...(parentsOf.get(rel.from) ?? []), rel.to]);
    }

    /* 第一步：深度——根（没有父）在第 0 行，其余取所有父的最深一档 + 1；松弛到不动
       （成环已由入参拦下，这里只按组员数兜底） */
    const depth = new Map(group.map(actor => [actor, 0]));
    for (let pass = 0; pass <= group.length; pass++)
        for (const [child, parents] of parentsOf)
            depth.set(child, Math.max(depth.get(child)!, ...parents.map(parent => depth.get(parent)! + 1)));
    const rows = new Map<number, string[]>();
    for (const actor of group) {
        const d = depth.get(actor)!;
        rows.set(d, [...(rows.get(d) ?? []), actor]);
    }

    /* 第二步：逐行横排——子往父的重心靠，排完把整行平移到重心均值上；扫几遍就落稳 */
    const labelW = (actor: string): number => widths.get(actor)!;
    const order = new Map(group.map((actor, i) => [actor, i]));
    const dx = new Map(group.map(actor => [actor, 0]));
    for (let pass = 0; pass < 4; pass++) {
        for (const d of [...rows.keys()].sort((a, b) => a - b)) {
            const row = rows.get(d)!;
            const want = (actor: string): number => {
                const parents = parentsOf.get(actor) ?? [];
                return parents.length === 0 ? dx.get(actor)! : parents.reduce((s, parent) => s + dx.get(parent)!, 0) / parents.length;
            };
            row.sort((a, b) => want(a) - want(b) || order.get(a)! - order.get(b)!);
            let cursor = 0;
            for (const actor of row) { dx.set(actor, cursor + labelW(actor) / 2); cursor += labelW(actor) + SIBLING_GAP; }
            const shift = row.reduce((s, actor) => s + want(actor) - dx.get(actor)!, 0) / row.length;
            for (const actor of row) dx.set(actor, dx.get(actor)! + shift);
        }
    }

    /* 第三步：拆座位——横向把树的包围盒摆到组心，纵向按行摊开（与竖排同一步长） */
    const left = Math.min(...group.map(actor => dx.get(actor)! - labelW(actor) / 2));
    const right = Math.max(...group.map(actor => dx.get(actor)! + labelW(actor) / 2));
    const mid = (left + right) / 2, maxDepth = Math.max(...group.map(actor => depth.get(actor)!));
    const slots = group.map(actor => ({
        actor, w: labelW(actor), dx: dx.get(actor)! - mid, dy: depth.get(actor)! * ACTOR_STACK_STEP - maxDepth * ACTOR_STACK_STEP / 2,
    }));
    return { slots, w: right - left };
}

/**
 * 线段是否穿过椭圆：把椭圆缩成单位圆，取线段上离圆心最近的点看落没落在圆内
 * @param a 线段起点 @param b 线段终点
 * @param cx 椭圆中心横坐标 @param cy 椭圆中心纵坐标 @param rx 半宽 @param ry 半高
 * @returns 穿过（含擦边）为 true
 */
function crossesEllipse(a: { x: number; y: number }, b: { x: number; y: number }, cx: number, cy: number, rx: number, ry: number): boolean {
    const ax = (a.x - cx) / rx, ay = (a.y - cy) / ry, bx = (b.x - cx) / rx, by = (b.y - cy) / ry;
    const dx = bx - ax, dy = by - ay, span = dx * dx + dy * dy;
    const t = span === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / span));
    const px = ax + t * dx, py = ay + t * dy;
    return px * px + py * py < 1;
}

/**
 * 第二轮：压线自检——某颗用例被一条不相干的连线穿过（两端的列隔着它）时，把那一列整体
 * 上下挪一档躲开，列内间距不动。候选位移从小到大试，挑「压线最少、挪得最少」的那档；
 * 扫两遍，因为挪一列会带着它身上的线一起摆，可能压到别列
 * @param spec 结构化入参
 * @param units 用例单元（此时横纵坐标都已定妥；演员不参与挪列）
 * @param ucUnit 用例 → 单元
 * @param actorUnit 演员 → 所属组单元
 * @returns 无（就地改 y）
 */
function dodgeEdgeCrossings(spec: BandSpec, units: readonly Unit[], ucUnit: ReadonlyMap<string, Unit>, actorUnit: ReadonlyMap<string, Unit>): void {
    const columns = new Map<number, Unit[]>();
    for (const unit of units) columns.set(unit.layer, [...(columns.get(unit.layer) ?? []), unit]);

    /** @param label 关系端点的名字 @returns 这端当前的画线点与所属单元；演员按组内槽位落点 */
    const endOf = (label: string): { x: number; y: number; unit: Unit } | null => {
        const useCase = ucUnit.get(label);
        if (useCase) return { x: useCase.x, y: useCase.y, unit: useCase };
        const group = actorUnit.get(label), slot = group?.slots?.find(s => s.actor === label);
        return group && slot ? { x: group.x + slot.dx, y: group.y + slot.dy, unit: group } : null;
    };
    /** @returns 当前全部关系的画线端点（端点跟着列走，每次重算） */
    const endpoints = (): { a: { x: number; y: number }; b: { x: number; y: number }; from: Unit; to: Unit }[] =>
        spec.relations.flatMap(rel => {
            const a = endOf(rel.from), b = endOf(rel.to);
            return a && b ? [{ a, b, from: a.unit, to: b.unit }] : [];
        });
    /** @param edges 画线端点表 @returns 全图「用例椭圆被不相干连线穿过」的处数（只认真穿进椭圆，擦边不算） */
    const hits = (edges: ReturnType<typeof endpoints>): number => {
        let count = 0;
        for (const col of columns.values())
            for (const unit of col)
                for (const edge of edges) {
                    if (edge.from === unit || edge.to === unit) continue;
                    if (crossesEllipse(edge.a, edge.b, unit.x, unit.y, unit.w / 2, unit.h / 2)) count++;
                }
        return count;
    };

    /* 排序：最先试 0（能不动就不动），再按步长往两边扩 */
    const shifts = [0];
    for (let step = 1; step * DODGE_STEP <= DODGE_MAX; step++) shifts.push(step * DODGE_STEP, -step * DODGE_STEP);
    for (let pass = 0; pass < 2; pass++) {
        for (const col of columns.values()) {
            /** @param shift 整列试挪的量 @returns 挪完（已还原）的压线处数 */
            const tryShift = (shift: number): number => {
                for (const unit of col) unit.y += shift;
                const count = hits(endpoints());
                for (const unit of col) unit.y -= shift;
                return count;
            };
            let bestShift = 0, bestHits = tryShift(0);
            for (const shift of shifts) {
                if (bestHits === 0) break;
                const count = tryShift(shift);
                if (count < bestHits) { bestHits = count; bestShift = shift; }
            }
            for (const unit of col) unit.y += bestShift;
        }
    }
}

/**
 * 用例先落位、演员再就位：锚点列在最外圈，其余用例按 BFS 深度往里长，列内纵序用重心法
 * 来回扫、各列按邻居重心整列平移；用例定妥后，演员按所连用例的纵坐标就近摊进两侧，
 * 最后横向按列宽依次落位
 * @param model 测量结果 @param groups 演员组 @param left 左侧组 id
 * @returns 演员与用例两张座位表
 */
function placeBands(model: ReturnType<typeof measureBands>, groups: string[][], left: ReadonlySet<string>): BandSeats {
    const { spec, widths, boxes, tagLen } = model;
    /* 第一步：用例认侧认深度，再把「深度」翻成全局列号：左列从 0 往里长、右列从最右往里长、居中的夹中间 */
    const actorSide = new Map(groups.flatMap(g => g.map(a => [a, left.has(clusterId(g)) ? 'left' : 'right'] as const)));
    const at = spreadUseCases(spec, useCaseAdjacency(spec), actorSide);
    const deepest: Record<Side, number> = { left: 0, right: 0, center: 0 };
    for (const { side, depth } of at.values()) deepest[side] = Math.max(deepest[side], depth);
    const span = (side: Side): number => [...at.values()].some(v => v.side === side) ? deepest[side] + 1 : 0;
    const layerOf = (side: Side, depth: number): number =>
        side === 'left' ? depth
            : side === 'center' ? span('left') + depth
                : span('left') + span('center') + (deepest.right - depth);
    const rightActorLayer = span('left') + span('center') + span('right');

    /* 第二步：用例一颗一颗成单元；演员也一颗一颗成锚点——这时只借它的位置把用例摆好，
       泛化树留到用例摆定后再拼 */
    const units: Unit[] = [];
    const ucUnit = new Map<string, Unit>();
    spec.useCases.forEach((uc, i) => {
        const box = boxes.get(uc)!;
        const here = at.get(uc)!;
        const unit: Unit = { id: `U:${uc}`, layer: layerOf(here.side, here.depth), w: box.w, h: box.h, x: 0, y: 0, order: i };
        units.push(unit);
        ucUnit.set(uc, unit);
    });
    const anchorUnit = new Map<string, Unit>();
    spec.actors.forEach((actor, i) => {
        const unit: Unit = {
            id: `A:${actor}`, layer: actorSide.get(actor) === 'left' ? -1 : rightActorLayer,
            w: ACTOR_BOX.w, h: ACTOR_UNIT_H, x: 0, y: 0, order: i,
        };
        units.push(unit);
        anchorUnit.set(actor, unit);
    });

    /* 第三步：连线表（演员-用例、用例-用例）。泛化两头都是演员的在这里自然落空——它只是同组依据 */
    const neighbors = new Map(units.map(u => [u.id, [] as Unit[]]));
    const link = (a: Unit | undefined, b: Unit | undefined): void => {
        if (!a || !b || a === b) return;
        neighbors.get(a.id)!.push(b);
        neighbors.get(b.id)!.push(a);
    };
    for (const rel of spec.relations) {
        const actor = spec.actors.includes(rel.from) ? rel.from : spec.actors.includes(rel.to) ? rel.to : null;
        if (actor !== null) {
            link(anchorUnit.get(actor), ucUnit.get(actor === rel.from ? rel.to : rel.from));
            continue;
        }
        link(ucUnit.get(rel.from), ucUnit.get(rel.to));
    }

    /* 第四步：列内纵序。重心 = 邻列邻居的 y 均值；同列相邻两颗至少隔 ROW_GAP（中间那条边
       带字的按标签长度留），整列再挪到「全体重心」的均值上——用例因此贴着所连的演员锚点 */
    /** @param a 一颗 @param b 另一颗 @returns 无序对子的键（找带字边用） */
    const pairKey = (a: Unit, b: Unit): string => (a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`);
    const tagged = new Set(spec.relations
        .filter(rel => rel.kind === 'include' || rel.kind === 'extend')
        .flatMap(rel => {
            const a = ucUnit.get(rel.from), b = ucUnit.get(rel.to);
            return a && b ? [pairKey(a, b)] : [];
        }));
    /* 带字边的标签按标记那一档画（见 edgeTag），留位也按它真量出来的宽：同列竖排、跨列横排都吃这一段 */
    /** @param a 上一颗 @param b 下一颗 @returns 两颗之间该留的净空；带字的那一对要放得下竖排标签，
        高矮不等时标签中心会偏向矮的一侧，再按高差的一半补 */
    const rowGap = (a: Unit, b: Unit): number => tagged.has(pairKey(a, b))
        ? tagLen + TAG_PAD + Math.abs(a.h - b.h) / 2
        : ROW_GAP;
    const byLayer = new Map<number, Unit[]>();
    for (const unit of units) byLayer.set(unit.layer, [...(byLayer.get(unit.layer) ?? []), unit]);
    const layers = [...byLayer.keys()].sort((a, b) => a - b);
    const baryOf = (unit: Unit): number => {
        const linked = neighbors.get(unit.id)!.filter(v => v.layer !== unit.layer);
        return linked.length === 0 ? unit.y : linked.reduce((s, v) => s + v.y, 0) / linked.length;
    };
    /** @param col 一列 @returns 无；按当前顺序竖着摞好，再整列平移到邻居重心的均值上 */
    const pack = (col: Unit[]): void => {
        let cursor = 0;
        col.forEach((unit, i) => {
            if (i > 0) cursor += rowGap(col[i - 1]!, unit);
            unit.y = cursor + unit.h / 2;
            cursor += unit.h;
        });
        const want = col.reduce((s, unit) => s + baryOf(unit), 0) / col.length;
        const shift = want - col.reduce((s, unit) => s + unit.y, 0) / col.length;
        for (const unit of col) unit.y += shift;
    };
    /** @param col 一列 @returns 无；按邻居重心重排本列（重心相同就按声明序） */
    const sortByBary = (col: Unit[]): void => {
        col.sort((a, b) => baryOf(a) - baryOf(b) || a.order - b.order);
        col.forEach((unit, i) => unit.order = i);
    };
    for (const layer of layers) pack(byLayer.get(layer)!);
    for (let pass = 0; pass < 6; pass++) {
        for (const layer of layers) { const col = byLayer.get(layer)!; sortByBary(col); pack(col); }
        for (const layer of [...layers].reverse()) { const col = byLayer.get(layer)!; sortByBary(col); pack(col); }
    }

    /* 第五步：断开的连通片归拢到同一中线。重心法只管片内的相对高低，片与片之间（比如右侧
       只有一颗用例 + 一个演员）没有边牵着，会整片晾在顶上、把框拉出一大块空地。
       只动「列互不重叠」的片——同列两片一挪就可能叠上，那种就保持原样 */
    const root = new Map(units.map(unit => [unit.id, unit.id]));
    const find = (id: string): string => (root.get(id) === id ? id : find(root.get(id)!));
    for (const unit of units)
        for (const peer of neighbors.get(unit.id)!) root.set(find(unit.id), find(peer.id));
    const pieces = new Map<string, Unit[]>();
    for (const unit of units) pieces.set(find(unit.id), [...(pieces.get(find(unit.id)) ?? []), unit]);
    /* 归拢只看用例：演员锚点只是临时借位，算进去会把中线带偏 */
    const ucsOf = (list: Unit[]): Unit[] => list.filter(unit => unit.id.startsWith('U:'));
    const centerOf = (list: Unit[]): number => {
        const ucs = ucsOf(list);
        return (Math.min(...ucs.map(u => u.y - u.h / 2)) + Math.max(...ucs.map(u => u.y + u.h / 2))) / 2;
    };
    const main = [...pieces.values()].sort((a, b) => ucsOf(b).length - ucsOf(a).length || b.length - a.length)[0]!;
    const mainLayers = new Set(main.map(u => u.layer));
    for (const piece of pieces.values()) {
        if (piece === main || ucsOf(piece).length === 0 || piece.some(u => mainLayers.has(u.layer))) continue;
        const shift = centerOf(main) - centerOf(piece);
        for (const unit of piece) unit.y += shift;
    }

    /* 第六步：演员就近落位——用例已定，每颗演员取所连用例的纵向均值；泛化组按树形接进这一列，
       整列按目标等距摊开，关联越多的演员越不肯让位。没连用例的另起外侧一列，跟着所连演员走 */
    const fallback = [...ucUnit.values()].reduce((s, unit) => s + unit.y, 0) / ucUnit.size;
    const groupUnits = seatActorGroups(spec, groups, left, rightActorLayer, actorGoals(spec, ucUnit), fallback, widths);
    const actorUnit = new Map<string, Unit>();
    for (const unit of groupUnits) for (const slot of unit.slots!) actorUnit.set(slot.actor, unit);

    /* 第七步：横向落位——列宽取本列最宽那颗，列间留 COL_GAP；演员列两侧各让一档 ACTOR_GAP，
       外侧那列再往外让一档 LOOSE_GAP，带字边（include/extend）跨的那两列也按标签长度多留一段 */
    for (const unit of groupUnits) byLayer.set(unit.layer, [...(byLayer.get(unit.layer) ?? []), unit]);
    const horizontalLayers = [...byLayer.keys()].sort((a, b) => a - b);
    const taggedLayers = new Set<string>();
    for (const rel of spec.relations) {
        if (rel.kind !== 'include' && rel.kind !== 'extend') continue;
        const a = ucUnit.get(rel.from), b = ucUnit.get(rel.to);
        if (a && b && a.layer !== b.layer) taggedLayers.add(`${Math.min(a.layer, b.layer)}|${Math.max(a.layer, b.layer)}`);
    }
    /** @param from 左列号 @param to 右列号 @returns 两列之间该留的净空：演员列、外侧列、带字跨列各一档 */
    const columnGap = (from: number, to: number): number =>
        from === -2 || to === rightActorLayer + 1 ? LOOSE_GAP
            : from === -1 || to === rightActorLayer ? ACTOR_GAP
                : taggedLayers.has(`${from}|${to}`) ? tagLen + TAG_PAD
                    : COL_GAP;
    let cursor = 0;
    for (const [i, layer] of horizontalLayers.entries()) {
        const col = byLayer.get(layer)!;
        const width = Math.max(...col.map(unit => unit.w));
        for (const unit of col) unit.x = cursor + width / 2;
        const next = horizontalLayers[i + 1];
        cursor += width + (next === undefined ? 0 : columnGap(layer, next));
    }

    /* 第八步：压线自检——列都落位后，若某条线从一颗不相干的用例身上穿过，整列上下躲开 */
    dodgeEdgeCrossings(spec, [...ucUnit.values()], ucUnit, actorUnit);

    /* 第九步：拆回座位——演员按树里的位移落到组心四周，用例一颗一座。演员的盒按「头顶到脚下
       名字」放宽（画布外接盒要用，火柴人本身仍按中心画） */
    const seats: BandSeats = { actors: new Map(), useCases: new Map() };
    for (const [useCase, unit] of ucUnit)
        seats.useCases.set(useCase, { x: unit.x, y: unit.y, w: unit.w, h: unit.h });
    for (const unit of groupUnits)
        for (const slot of unit.slots!)
            seats.actors.set(slot.actor, { x: unit.x + slot.dx, y: unit.y + slot.dy, w: slot.w, h: ACTOR_UNIT_H });
    return seats;
}

/**
 * 演员的目标纵坐标与话语权：目标 = 所连用例纵坐标的均值，话语权按关联条数算；
 * 一颗用例都不连的不进这张表，落位时另排到外侧一列
 * @param spec 结构化入参 @param ucUnit 用例 → 单元
 * @returns 有连用例的演员 → 目标与话语权
 */
function actorGoals(spec: BandSpec, ucUnit: ReadonlyMap<string, Unit>): Map<string, ActorGoal> {
    const goal = new Map<string, ActorGoal>();
    for (const actor of spec.actors) {
        const ys = spec.relations.flatMap(rel => {
            if (rel.kind !== 'assoc' || (rel.from !== actor && rel.to !== actor)) return [];
            const unit = ucUnit.get(rel.from === actor ? rel.to : rel.from);
            return unit ? [unit.y] : [];
        });
        if (ys.length > 0) goal.set(actor, { y: ys.reduce((s, y) => s + y, 0) / ys.length, weight: 1 + ys.length });
    }
    return goal;
}

/**
 * 演员落位：有连用例的按所连用例的纵坐标在主列就近摊开；
 * 一颗用例都不连的另起外侧一列，纵坐标跟着它泛化相连的那位走
 * @param spec 结构化入参 @param groups 演员组 @param left 左侧组 id @param rightActorLayer 右侧演员列号
 * @param goal 有连用例的演员 → 目标与话语权 @param fallback 泛化邻居都不在本图时的落点
 * @param widths 预量的演员宽度
 * @returns 演员单元（主列整组一颗、外侧一颗一位；x 留到横向落位再补，y 与槽位已定）
 */
function seatActorGroups(
    spec: BandSpec, groups: string[][], left: ReadonlySet<string>, rightActorLayer: number,
    goal: ReadonlyMap<string, ActorGoal>, fallback: number, widths: ReadonlyMap<string, number>,
): Unit[] {
    /* 第一步：每组按泛化树成形，正放倒放取残差小的那档；有连用例的与没连的分开 */
    const entries = groups.map((group, i) => {
        const tree = layoutActorGroup(spec, group, widths);
        const dir = fitDirection(tree.slots, goal);
        const slots = tree.slots
            .map(slot => ({ ...slot, dy: dir * slot.dy }))
            .sort((a, b) => a.dy - b.dy || a.dx - b.dx);
        const fixed = slots.filter(slot => goal.has(slot.actor));
        return {
            slots, fixed, loose: slots.filter(slot => !goal.has(slot.actor)), order: i,
            layer: left.has(clusterId(group)) ? -1 : rightActorLayer,
            want: fixed.length === 0 ? Number.POSITIVE_INFINITY
                : fixed.reduce((s, slot) => s + goal.get(slot.actor)!.y, 0) / fixed.length,
        };
    });

    /* 第二步：主列——有连用例的按目标高低接成一列、等距摊开 */
    const units: Unit[] = [];
    const actorY = new Map<string, number>();
    for (const layer of [-1, rightActorLayer]) {
        const column = entries.filter(entry => entry.layer === layer).sort((a, b) => a.want - b.want || a.order - b.order);
        const fixed = column.flatMap(entry => entry.fixed);
        const ys = fitRows(fixed.map(slot => goal.get(slot.actor)!.y), fixed.map(slot => goal.get(slot.actor)!.weight), ACTOR_STACK_STEP);
        fixed.forEach((slot, k) => actorY.set(slot.actor, ys[k]!));
        for (const entry of column) {
            if (entry.fixed.length === 0) continue;
            const center = entry.fixed.reduce((s, slot) => s + actorY.get(slot.actor)!, 0) / entry.fixed.length;
            const slots = entry.fixed.map(slot => ({ ...slot, dy: actorY.get(slot.actor)! - center }));
            /* 树是按整组（含外侧那几位）算的位移，主列只取有连的半边，横向重新居中 */
            const leftEdge = Math.min(...slots.map(slot => slot.dx - slot.w / 2));
            const rightEdge = Math.max(...slots.map(slot => slot.dx + slot.w / 2));
            const mid = (leftEdge + rightEdge) / 2;
            const placed = slots.map(slot => ({ ...slot, dx: slot.dx - mid }));
            const h = Math.max(...placed.map(slot => slot.dy)) - Math.min(...placed.map(slot => slot.dy)) + ACTOR_UNIT_H;
            units.push({ id: `G:${entry.order}`, layer, w: rightEdge - leftEdge, h, x: 0, y: center, order: entry.order, slots: placed });
        }
    }

    /* 第三步：外侧一列——没连用例的盯着泛化邻居里已有落点的那位，按它的纵坐标就近排 */
    const indexOf = new Map(spec.actors.map((actor, i) => [actor, i]));
    /** @param actor 演员 @returns 与它泛化相连的邻居名字 */
    const generalNeighbors = (actor: string): string[] => spec.relations
        .filter(rel => rel.kind === 'generalize' && (rel.from === actor || rel.to === actor))
        .map(rel => (rel.from === actor ? rel.to : rel.from));
    for (const side of [-1, rightActorLayer]) {
        const loose = entries.filter(entry => entry.layer === side).flatMap(entry => entry.loose);
        if (loose.length === 0) continue;
        /* 先借主列邻居的 y，再在松散这几颗之间来回传，传到不再长；实在没有邻居就落到 fallback */
        const want = new Map<string, number>();
        for (const slot of loose) {
            const near = generalNeighbors(slot.actor).map(actor => actorY.get(actor)).filter((y): y is number => y !== undefined);
            if (near.length > 0) want.set(slot.actor, near.reduce((s, y) => s + y, 0) / near.length);
        }
        for (let pass = 0; pass < loose.length; pass++) {
            let grew = false;
            for (const slot of loose) {
                if (want.has(slot.actor)) continue;
                const near = generalNeighbors(slot.actor).map(actor => want.get(actor)).filter((y): y is number => y !== undefined);
                if (near.length === 0) continue;
                want.set(slot.actor, near.reduce((s, y) => s + y, 0) / near.length);
                grew = true;
            }
            if (!grew) break;
        }
        const sorted = [...loose].sort((a, b) =>
            (want.get(a.actor) ?? fallback) - (want.get(b.actor) ?? fallback) || indexOf.get(a.actor)! - indexOf.get(b.actor)!);
        const ys = fitRows(sorted.map(slot => want.get(slot.actor) ?? fallback), sorted.map(() => 1), ACTOR_STACK_STEP);
        const layer = side === -1 ? -2 : rightActorLayer + 1;
        sorted.forEach((slot, k) => {
            const y = ys[k]!;
            actorY.set(slot.actor, y);
            units.push({ id: `L:${slot.actor}`, layer, w: slot.w, h: ACTOR_UNIT_H, x: 0, y, order: indexOf.get(slot.actor)!, slots: [{ ...slot, dx: 0, dy: 0 }] });
        });
    }
    return units;
}

/**
 * 泛化树正放还是倒放：两种摆法各按目标等距摊开一次，取加权残差更小的那档——
 * 用例偏下时就倒过来，父在上还是子在上由用例说话；没连用例的槽位不参与比较
 * @param slots 树形槽位（dy 是相对组心的位移） @param goal 有连用例的演员 → 目标与话语权
 * @returns 1 正放、-1 倒放
 */
function fitDirection(slots: readonly ActorSlot[], goal: ReadonlyMap<string, ActorGoal>): 1 | -1 {
    const fixed = slots.filter(slot => goal.has(slot.actor));
    if (fixed.length === 0) return 1;
    /** @param dir 1 正放、-1 倒放 @returns 按这档摆开的加权残差 */
    const error = (dir: number): number => {
        const ordered = [...fixed].sort((a, b) => dir * a.dy - dir * b.dy || a.dx - b.dx);
        const wants = ordered.map(slot => goal.get(slot.actor)!.y);
        const ys = fitRows(wants, ordered.map(slot => goal.get(slot.actor)!.weight), ACTOR_STACK_STEP);
        return ys.reduce((s, y, i) => s + goal.get(ordered[i]!.actor)!.weight * (y - wants[i]!) ** 2, 0);
    };
    return error(-1) < error(1) ? -1 : 1;
}

/**
 * 一维等距落位：给定自上而下的顺序与各自目标，求间距不小于 step、离目标最近的一列纵坐标。
 * 变换 z_i = want_i - i*step 后就是「非降序列的最小加权平方误差」，PAVA 合并逆序块即可
 * @param wants 各自的目标纵坐标（顺序即落位顺序） @param weights 话语权（关联越多越不肯让）
 * @param step 相邻两颗的最小间距
 * @returns 落位后的纵坐标（与 wants 同序）
 */
function fitRows(wants: readonly number[], weights: readonly number[], step: number): number[] {
    const blocks: { sum: number; weight: number; count: number }[] = [];
    wants.forEach((want, i) => {
        blocks.push({ sum: (want - i * step) * weights[i]!, weight: weights[i]!, count: 1 });
        for (let last = blocks.length - 1; last > 0; last--) {
            const prev = blocks[last - 1]!, here = blocks[last]!;
            if (prev.sum / prev.weight <= here.sum / here.weight) break;
            blocks.splice(last - 1, 2, { sum: prev.sum + here.sum, weight: prev.weight + here.weight, count: prev.count + here.count });
        }
    });
    const fitted: number[] = [];
    for (const block of blocks) {
        const z = block.sum / block.weight;
        for (let k = 0; k < block.count; k++) fitted.push(z + fitted.length * step);
    }
    return fitted;
}
