/*
 * 类图 → PowerDesigner .oom（XML）。把 .xiao 里那份类图抄进 PowerDesigner 16 的面向对象
 * 模型：类落成 Class（带属性与操作）、接口落成 Interface，六种关系分别落成 Association
 * （组合 / 聚合靠 RoleAIndicator 区分）、Generalization、Realization、Dependency。
 *
 * 内容保住是底线：每个类名、每个成员、每条关系及其标签与多重性都写进去。坐标优先照 .xiao
 * 里那张成品 SVG 的类框位置映射——图上怎么摆，OOM 里就怎么摆，连线顺着原图的折线走；
 * 没带 SVG 或认不出类框时退回兜底摆法：按输入顺序分列竖排，连线取两端中心现连。
 *
 * 样板参考本机 PowerDesigner 16.5 亲手建的类图：Object1 是目的端、Object2 是来源端，
 * 组合 / 聚合的整端排在来源端（RoleA），菱形也画在来源端；接口实现用
 * GeneralizationSymbol 配 DashStyle=3 来画。
 */

import { extractClassDiagram } from '../../editor/classEditor.ts';
import type { ClassDiagramModel } from '../../editor/classEditor.ts';
import type { ClassSchema } from '../../validation/classValidation.ts';
import { APP_NAME } from '../../../brand.ts';
import { borderPoint, esc, guid, idFactory, LINK_PAD, now, scaleOf, section, shortcutXml, targetXml } from './oomShared.ts';
import type { CenterBox } from './oomShared.ts';

type RawClass = NonNullable<ClassSchema['classes']>[number];
type RawRelation = NonNullable<ClassSchema['relations']>[number];
/** 一个点（OOM 坐标，y 向上为正） */
type Point = [number, number];

/* ---------------- 版面常量（PowerDesigner 的坐标单位，y 向上为正） ---------------- */

/** PowerDesigner 的符号坐标是 1/7200 英寸：8 号字一个西文约 450 单位、一个汉字约 900（visualLength 已按汉字两倍算） */
const CHAR_W = 450;
/** 类框左右留白、最小宽度与最大宽度（超宽的长操作签名交给 PowerDesigner 折行） */
const PAD_X = 2400;
const MIN_W = 7200;
const MAX_W = 18000;
/** 类名栏、每个成员行、属性 / 操作两栏各自的留白 */
const HEADER_H = 2400;
const LINE_H = 900;
const COMPARTMENT_PAD = 1200;
/** 兜底摆法的列间距、列内相邻两格的间距与最多摆几列 */
const COL_GAP = 2600;
const ROW_GAP = 2100;
const MAX_COLUMNS = 4;
/** 按 SVG 摆位时两颗类框之间至少留的空档：8 号字一行高，约 0.125 英寸 */
const MIN_GAP = 900;
/** 按 SVG 摆位算不出一对约束时用的比例（只有一个类）：图上 1px 合 1/96 英寸，即 75 单位 */
const SVG_SCALE_FALLBACK = 75;
/** 折线上挨得比这还近的两个点算一处小抖：收掉，别让 PowerDesigner 多画一个拐 */
const TINY_STEP = 120;

/* ---------------- 小工具 ---------------- */

/** @param s 一段文字 @returns 按终端显示宽度算的字符数（中文算两个） */
function visualLength(s: string): number {
    let width = 0;
    for (const ch of s) width += /[⺀-鿿＀-￯]/.test(ch) ? 2 : 1;
    return width;
}

/** @param name 图上或入参里的类名 @returns 用于配对的键：空白抹平（旧版渲染器折行会在名字里塞空格） */
function nameKey(name: string): string {
    return name.replace(/\s+/g, '');
}

/* ---------------- 版面计算 ---------------- */

/** 落好位的一个类 */
type PlacedClass = {
    cls: RawClass;
    width: number;
    height: number;
    centerX: number;
    centerY: number;
    modelId: string;
    symbolId: string;
};
/** 一条关系的落点：两端符号与这条折线 */
type PlacedLink = {
    relation: RawRelation;
    from: PlacedClass;
    to: PlacedClass;
    points: Point[];
    name: string;
    modelId: string;
    symbolId: string;
};
/** 一趟版面算下来的全部位置 */
type Layout = { classes: PlacedClass[]; links: PlacedLink[] };
/** 原图那条线的查法：认得出两头就给一条映射回 OOM 坐标、两头压在框边上的折线 */
type RouteLookup = (relation: RawRelation, from: PlacedClass, to: PlacedClass) => Point[] | null;

/**
 * 铺开整张类图：位置优先照成品 SVG，认不出再退回分列兜底，最后连折线
 * @param spec 消毒后的入参 @param svg .xiao 里的成品 SVG（没有就传空串）
 * @returns 类与关系线
 */
function layoutClasses(spec: ClassSchema, svg: string): Layout {
    /* 1. 量好每个框（类框偏宽，列数比正方形网格少一点） */
    const nodes: PlacedClass[] = (spec.classes ?? []).map(cls => ({
        cls, width: boxWidth(cls), height: boxHeight(cls), centerX: 0, centerY: 0, modelId: '', symbolId: '',
    }));

    /* 2. 位置：照原图映射；认不出类框就按输入顺序分列 */
    const routeOf = mapFromSvg(svg, nodes);
    if (!routeOf) placeInColumns(nodes);

    /* 3. 关系：原图上画着这条线就顺着它走，没有就按两端中心现排 */
    const byId = new Map(nodes.map(node => [node.cls.id ?? '', node]));
    const links: PlacedLink[] = (spec.relations ?? []).flatMap(relation => {
        const from = byId.get(relation.from), to = byId.get(relation.to);
        return from && to
            ? [{ relation, from, to, points: routeOf?.(relation, from, to) ?? linkPoints(from, to), name: '', modelId: '', symbolId: '' }]
            : [];
    });
    return { classes: nodes, links };
}

/**
 * 把成品 SVG 里各节点的中心搬进 OOM 坐标：y 轴翻向（SVG 往下、OOM 往上），
 * 整张图摆在原点右侧、竖向以 0 为中心（与兜底摆法同一档）
 * @param svg .xiao 里的成品 SVG（没有就传空串） @param nodes 待落位的类
 * @returns 认得出每条关系原图走法的查线器；没有 SVG 或认不出类框时 null（调用方退回兜底摆法）
 */
function mapFromSvg(svg: string, nodes: PlacedClass[]): RouteLookup | null {
    const diagram = svg ? extractClassDiagram(svg) : null;
    if (!diagram) return null;

    /* 1. 按节点 id 认框（老图 id 对不上再按类名）：图上缺一颗就整张退回兜底（少一颗时两套坐标对不齐） */
    const drawnById = new Map(diagram.classes.map(node => [node.id, node] as const));
    const drawnByName = new Map(diagram.classes.map(node => [nameKey(node.name), node] as const));
    const centers = new Map<string, Point>();
    for (const node of nodes) {
        const match = drawnById.get(node.cls.id ?? '') ?? drawnByName.get(nameKey(node.cls.name));
        if (!match) return null;
        centers.set(node.cls.id ?? '', [match.x, match.y]);
    }

    /* 2. 换算：比例用 OOM 自己那套框宽量，原图整体缩放不影响摆法 */
    const points = [...centers.values()];
    const xs = points.map(point => point[0]), ys = points.map(point => point[1]);
    const minX = Math.min(...xs), midY = (Math.min(...ys) + Math.max(...ys)) / 2;
    const left = Math.max(...nodes.map(node => node.width / 2));
    const scale = scaleOf(nodes.map(node => {
        const [x, y] = centers.get(node.cls.id ?? '')!;
        return { x, y, width: node.width, height: node.height };
    }), SVG_SCALE_FALLBACK, MIN_GAP);
    const toOom = (x: number, y: number): Point =>
        [Math.round((x - minX) * scale + left), Math.round((midY - y) * scale)];
    for (const node of nodes) {
        const [x, y] = centers.get(node.cls.id ?? '')!;
        [node.centerX, node.centerY] = toOom(x, y);
    }

    /* 3. 关系：原图每条线的折线按同一套换算搬过来；原图的折线按类名归堆，源里的两端先换成类名 */
    const routes = routesByEnds(diagram);
    const nameOf = new Map(nodes.map(node => [node.cls.id ?? '', nameKey(node.cls.name)]));
    return (relation, from, to) => {
        const route = takeRoute(routes, nameOf.get(relation.from) ?? relation.from, nameOf.get(relation.to) ?? relation.to);
        return route ? snapRoute(route.map(([x, y]) => toOom(x, y)), from, to) : null;
    };
}

/**
 * 原图每条关系的折线按「来源类名 → 目的类名」归堆
 * @param diagram 从成品 SVG 抽出来的类图
 * @returns 键是「来源\u0000目的」，值是这个方向上按出现次序排的折线
 */
function routesByEnds(diagram: ClassDiagramModel): Map<string, Point[][]> {
    const nameOf = new Map(diagram.classes.map(node => [node.id, nameKey(node.name)]));
    const routes = new Map<string, Point[][]>();
    for (const edge of diagram.edges) {
        const a = nameOf.get(edge.a), b = nameOf.get(edge.b);
        if (!a || !b || a === b || !edge.route || edge.route.length < 2) continue;
        const key = `${a}\u0000${b}`;
        routes.set(key, [...(routes.get(key) ?? []), edge.route.map(point => [point.x, point.y] as Point)]);
    }
    return routes;
}

/**
 * 取这条关系在原图里的那条线：先按原方向找，再倒过来找（原图可能反着画），取到就从队列里划掉
 * @param routes 归好堆的折线（键是来源类名 → 目的类名） @param from 来源类名 @param to 目的类名
 * @returns 原图折线（方向已顺成 from → to）；原图没这条线时 null
 */
function takeRoute(routes: Map<string, Point[][]>, from: string, to: string): Point[] | null {
    for (const [a, b] of [[from, to], [to, from]] as const) {
        const route = routes.get(`${a}\u0000${b}`)?.shift();
        if (route) return a === from ? route : route.reverse();
    }
    return null;
}

/** @param box 框 @param point 一个点 @returns 点是否在框里（贴边不算） */
function isInsideBox(box: CenterBox, point: Point): boolean {
    return point[0] > box.centerX - box.width / 2 && point[0] < box.centerX + box.width / 2
        && point[1] > box.centerY - box.height / 2 && point[1] < box.centerY + box.height / 2;
}

/**
 * 这条线（穿过 base 与 target 的那条）落在框边上的点：取离 target 最近的那个交点——
 * target 在框外时就是线上框边那一头，target 在框里时就是顺着线退出来的那一头；
 * 整条线压根不碰框就退回顺框心方向压边
 * @param box 框 @param base 线上一点 @param target 线上另一点（离想要的交点近的那个）
 * @returns 框边上的交点
 */
function borderAlong(box: CenterBox, base: Point, target: Point): Point {
    const dx = target[0] - base[0], dy = target[1] - base[1];
    if (dx === 0 && dy === 0) return borderPoint(box, target);

    /* Liang-Barsky：p 是方向分量、q 是这一点到框边的距离，tIn / tOut 是线穿框的两头 */
    const left = box.centerX - box.width / 2, right = box.centerX + box.width / 2;
    const bottom = box.centerY - box.height / 2, top = box.centerY + box.height / 2;
    let tIn = -Infinity, tOut = Infinity;
    for (const [p, q] of [[-dx, base[0] - left], [dx, right - base[0]], [-dy, base[1] - bottom], [dy, top - base[1]]]) {
        if (p === 0) {
            if (q < 0) return borderPoint(box, target);
            continue;
        }
        const t = q / p;
        if (p < 0) tIn = Math.max(tIn, t); else tOut = Math.min(tOut, t);
    }
    if (tIn > tOut) return borderPoint(box, target);
    const cross = [tIn, tOut].filter(t => Number.isFinite(t))
        .map(t => [Math.round(base[0] + dx * t), Math.round(base[1] + dy * t)] as Point);
    if (cross.length === 0) return borderPoint(box, target);
    return cross.reduce((best, one) =>
        Math.hypot(one[0] - target[0], one[1] - target[1]) < Math.hypot(best[0] - target[0], best[1] - target[1]) ? one : best);
}

/**
 * 把折线这一头裁到框边：端点偏进框里就从线穿出框的那一点起画，偏在框外就顺着线收回框边；
 * 中间的点原样留着——画出来仍是原图那段走法，只是不再扎进框里
 * @param box 这头的框 @param points 折线 @param fromStart true 裁起点那头、false 裁终点那头
 * @returns 裁过一头的折线（方向不变）
 */
function clipEnd(box: CenterBox, points: Point[], fromStart: boolean): Point[] {
    const order = fromStart ? points : points.slice().reverse();
    const first = order[0]!;
    if (!isInsideBox(box, first)) {
        const clipped = [borderAlong(box, order[1]!, first), ...order.slice(1)];
        return fromStart ? clipped : clipped.reverse();
    }
    for (let i = 1; i < order.length; i++) {
        if (isInsideBox(box, order[i]!)) continue;
        const clipped = [borderAlong(box, order[i - 1]!, order[i]!), ...order.slice(i)];
        return fromStart ? clipped : clipped.reverse();
    }
    return points;
}

/**
 * 收干净一条折线：原图里亚像素的小抖（贴着框边几格宽的错位）并进上一点，近乎竖直 / 水平的那点
 * 掰正——收完仍是原图那种横平竖直的走法，PowerDesigner 也少画两个拐；真斜的段原样留着
 * @param points 一条折线
 * @returns 收过的折线（至少两点）
 */
function tidyRoute(points: Point[]): Point[] {
    const kept: Point[] = [];
    for (const point of points) {
        const last = kept[kept.length - 1];
        if (!last) { kept.push(point); continue; }
        const dx = point[0] - last[0], dy = point[1] - last[1];
        if (Math.abs(dx) <= TINY_STEP && Math.abs(dy) <= TINY_STEP) continue;
        kept.push(Math.abs(dx) <= TINY_STEP ? [last[0], point[1]]
            : Math.abs(dy) <= TINY_STEP ? [point[0], last[1]] : point);
    }
    const out = kept.filter((point, i) => {
        if (i === 0 || i === kept.length - 1) return true;
        const a = kept[i - 1]!, c = kept[i + 1]!;
        return Math.abs((point[0] - a[0]) * (c[1] - a[1]) - (point[1] - a[1]) * (c[0] - a[0])) > 0;
    });
    return out.length >= 2 ? out : points;
}

/**
 * 两端裁进各自的框边，中间的点原样留着（原图的走法就是我们要的走法）
 * @param points 映射过来的折线 @param from 来源类 @param to 目的类
 * @returns 两头落在框边上的折线
 */
function snapRoute(points: Point[], from: PlacedClass, to: PlacedClass): Point[] {
    if (points.length < 2) return points;
    return tidyRoute(clipEnd(to, clipEnd(from, points, true), false));
}

/**
 * 兜底摆法：按输入顺序分列竖排（列内挨着放，列宽取该列最宽的框）
 * @param nodes 待落位的类
 * @returns 无（就地填中心坐标）
 */
function placeInColumns(nodes: PlacedClass[]): void {
    const columns = Math.min(MAX_COLUMNS, Math.max(1, Math.ceil(Math.sqrt(nodes.length / 1.5))));
    const rows = Math.ceil(nodes.length / columns);
    let x = 0;
    for (let col = 0; col < columns; col++) {
        const slice = nodes.slice(col * rows, (col + 1) * rows);
        if (slice.length === 0) continue;
        const width = Math.max(...slice.map(node => node.width));
        let y = 0;
        for (const node of slice) {
            node.centerX = Math.round(x + width / 2);
            node.centerY = Math.round(y - node.height / 2);
            y -= node.height + ROW_GAP;
        }
        x += width + COL_GAP;
    }
}

/** @param cls 一个类 @returns 装得下最长成员行的框宽（超宽时封顶，交给 PowerDesigner 折行） */
function boxWidth(cls: RawClass): number {
    const longest = Math.max(...memberLines(cls).map(visualLength));
    return Math.min(MAX_W, Math.max(MIN_W, Math.round(longest * CHAR_W + PAD_X)));
}

/** @param cls 一个类 @returns 装得下全部成员行与两栏留白的框高（按框宽预估折行数） */
function boxHeight(cls: RawClass): number {
    const width = boxWidth(cls);
    const perLine = Math.max(8, Math.floor((width - PAD_X) / CHAR_W));
    const rows = memberLines(cls).reduce((sum, line) => sum + Math.max(1, Math.ceil(visualLength(line) / perLine)), 0);
    let height = HEADER_H + rows * LINE_H;
    if ((cls.attributes ?? []).length > 0) height += COMPARTMENT_PAD;
    if ((cls.methods ?? []).length > 0) height += COMPARTMENT_PAD;
    if (cls.type === 'interface') height += LINE_H;
    return height;
}

/** @param param 一个方法参数 @returns 图上显示的文本：有名字和类型写 `名字 : 类型`，否则显示有的那一项 */
function paramLabel(param: NonNullable<NonNullable<RawClass['methods']>[number]['params']>[number]): string {
    return param.paramName && param.paramType ? `${param.paramName} : ${param.paramType}` : (param.paramName ?? param.paramType ?? '');
}

/** @param cls 一个类 @returns 会画进框里的文字行（类名与每个成员各一行） */
function memberLines(cls: RawClass): string[] {
    return [
        cls.name,
        ...(cls.attributes ?? []).map(a => `+ ${a.name}${a.type ? ` : ${a.type}` : ''}`),
        ...(cls.methods ?? []).map(m => `+ ${m.name}(${(m.params ?? []).map(paramLabel).join(', ')})${m.returnType ? ` : ${m.returnType}` : ''}`),
    ];
}

/**
 * 两个类框之间的折线（原图上没有这条线时现排）：横向为主就从左右边出发、纵向差走中间竖线，
 * 纵向为主就上下边出发、横向差走中间横线
 * @param a 来源类 @param b 目的类
 * @returns 从来源边框到目的边框的折线顶点
 */
function linkPoints(a: PlacedClass, b: PlacedClass): Point[] {
    const dx = b.centerX - a.centerX, dy = b.centerY - a.centerY;

    /* 1. 横向为主：从左 / 右边出发，竖直差走中间竖线 */
    if (dx !== 0 && Math.abs(dx) >= Math.abs(dy)) {
        const sx = a.centerX + (dx > 0 ? a.width / 2 : -a.width / 2);
        const tx = b.centerX + (dx > 0 ? -b.width / 2 : b.width / 2);
        if (dy === 0) return [[sx, a.centerY], [tx, b.centerY]];
        const midX = Math.round((sx + tx) / 2);
        return [[sx, a.centerY], [midX, a.centerY], [midX, b.centerY], [tx, b.centerY]];
    }

    /* 2. 纵向为主（含同一列）：从上下边出发，横向差走中间横线 */
    const sy = a.centerY + (dy > 0 ? a.height / 2 : -a.height / 2);
    const ty = b.centerY + (dy > 0 ? -b.height / 2 : b.height / 2);
    if (dx === 0) return [[a.centerX, sy], [b.centerX, ty]];
    const midY = Math.round((sy + ty) / 2);
    return [[a.centerX, sy], [a.centerX, midY], [b.centerX, midY], [b.centerX, ty]];
}

/* ---------------- XML 拼装 ---------------- */

/**
 * 结构化类图 → 整份 .oom 文本
 * @param spec 已消毒的结构化入参 @param fallbackTitle 源里没标题时用的名字
 * @param svg .xiao 里的成品 SVG（有就照图摆位）
 * @returns 可直接落盘的 XML
 */
export function classSpecToOom(spec: ClassSchema, fallbackTitle: string, svg = ''): string {
    const title = (spec.title ?? '').trim() || fallbackTitle.trim() || 'ClassDiagram';
    const layout = layoutClasses(spec, svg);
    const id = idFactory();
    const rootId = id(), modelId = id(), javaId = id(), wsdlId = id(), diagramId = id();
    const created = now();

    /* 1. 先发模型与符号 id：关系线要引用两端符号 */
    for (const node of layout.classes) {
        node.modelId = id();
        node.symbolId = id();
    }
    const counters = new Map<string, number>();
    for (const link of layout.links) {
        link.modelId = id();
        link.symbolId = id();
        const prefix = modelTagOf(link.relation.kind);
        const nth = (counters.get(prefix) ?? 0) + 1;
        counters.set(prefix, nth);
        link.name = link.relation.label ?? `${prefix}_${nth}`;
    }
    const targetIds = [id(), id()];

    const out: string[] = [];
    out.push('<?xml version="1.0" encoding="UTF-8"?>');
    out.push(`<?PowerDesigner AppLocale="UTF16" ID="{${guid()}}" Label="" LastModificationDate="${created}" Name="ObjectOrientedModel_1" ` +
        `Objects="${13 + layout.classes.length + layout.links.length}" ` +
        `Symbols="${layout.classes.length + layout.links.length}" ` +
        'Target="Java" TargetLink="Reference" Type="{18112060-1A4B-11D1-83D9-444553540000}" signature="CLD_OBJECT_MODEL" version="16.5.0.3982"?>');
    out.push('<!-- do not edit this file -->');
    out.push('');
    out.push('<Model xmlns:a="attribute" xmlns:c="collection" xmlns:o="object">');
    out.push('');

    /* 2. 模型头与两条快捷方式 */
    out.push(`<o:RootObject Id="${rootId}">`);
    out.push('<c:Children>');
    out.push(`<o:Model Id="${modelId}">`);
    out.push(`<a:ObjectID>${guid()}</a:ObjectID>`);
    out.push(`<a:Name>${esc(title)}</a:Name>`);
    out.push('<a:Code>ObjectOrientedModel_1</a:Code>');
    out.push(`<a:CreationDate>${created}</a:CreationDate>`);
    out.push(`<a:Creator>${APP_NAME}</a:Creator>`);
    out.push(`<a:ModificationDate>${created}</a:ModificationDate>`);
    out.push(`<a:Modifier>${APP_NAME}</a:Modifier>`);
    out.push('<c:ObjectLanguage>');
    out.push(shortcutXml(javaId, 'Java', 'Java', '0DEDDB90-46E2-45A0-886E-411709DA0DC9', '1811206C-1A4B-11D1-83D9-444553540000', created));
    out.push('</c:ObjectLanguage>');
    out.push('<c:ExtendedModelDefinitions>');
    out.push(shortcutXml(wsdlId, 'WSDL for Java', 'WSDLJava', 'C8F5F7B2-CF9D-4E98-8301-959BB6E86C8A', '186C8AC3-D3DC-11D3-881C-00508B03C75C', created));
    out.push('</c:ExtendedModelDefinitions>');

    /* 3. 类图本体：连线符号在前、类与接口符号在后（线压在框下） */
    out.push('<c:ClassDiagrams>');
    out.push(`<o:ClassDiagram Id="${diagramId}">`);
    out.push(`<a:ObjectID>${guid()}</a:ObjectID>`);
    out.push(`<a:Name>${esc(title)}</a:Name>`);
    out.push('<a:Code>ClassDiagram_1</a:Code>');
    out.push(`<a:CreationDate>${created}</a:CreationDate>`);
    out.push(`<a:Creator>${APP_NAME}</a:Creator>`);
    out.push(`<a:ModificationDate>${created}</a:ModificationDate>`);
    out.push(`<a:Modifier>${APP_NAME}</a:Modifier>`);
    out.push('<a:PaperSize>(8268, 11693)</a:PaperSize>');
    out.push('<a:PageMargins>((315,354), (433,354))</a:PageMargins>');
    out.push('<a:PageOrientation>1</a:PageOrientation>');
    out.push('<a:PaperSource>1</a:PaperSource>');
    out.push('<c:Symbols>');
    for (const link of layout.links) out.push(linkSymbolXml(link, created));
    for (const node of layout.classes) out.push(classSymbolXml(node, created));
    out.push('</c:Symbols>');
    out.push('</o:ClassDiagram>');
    out.push('</c:ClassDiagrams>');
    out.push(`<c:DefaultDiagram><o:ClassDiagram Ref="${diagramId}"/></c:DefaultDiagram>`);

    /* 4. 名单与关系：类、接口、关联、泛化、实现、依赖（空的集合整段不写） */
    section(out, 'Classes', layout.classes.filter(node => node.cls.type === 'class'), node => classXml(node, created));
    section(out, 'Interfaces', layout.classes.filter(node => node.cls.type === 'interface'), node => classXml(node, created));
    section(out, 'Associations', layout.links.filter(l => isAssociation(l.relation.kind)), link => associationXml(link, created));
    section(out, 'Generalizations', layout.links.filter(l => l.relation.kind === 'generalize'), link => generalizationXml(link, created));
    section(out, 'Realizations', layout.links.filter(l => l.relation.kind === 'implement'), link => realizationXml(link, created));
    section(out, 'Dependencies', layout.links.filter(l => l.relation.kind === 'depend'), link => dependencyXml(link, created));

    /* 5. 目标模型：两条快捷方式的落点 */
    out.push('<c:TargetModels>');
    out.push(targetXml(targetIds[0]!, 'Java', 'Java', 'file:///%_OBJLANG%/java5-j2ee14.xol',
        '0DEDDB90-46E2-45A0-886E-411709DA0DC9', '1811206C-1A4B-11D1-83D9-444553540000', '1302065259', javaId, created));
    out.push(targetXml(targetIds[1]!, 'WSDL for Java', 'WSDLJava', 'file:///%_XEM%/WSDLJ2EE.xem',
        'C8F5F7B2-CF9D-4E98-8301-959BB6E86C8A', '186C8AC3-D3DC-11D3-881C-00508B03C75C', '1096028631', wsdlId, created));
    out.push('</c:TargetModels>');

    out.push('</o:Model>');
    out.push('</c:Children>');
    out.push('</o:RootObject>');
    out.push('');
    out.push('</Model>');
    return out.join('\n');
}

/* ---------------- XML 片段 ---------------- */

/** @returns 类或接口的模型对象：属性与操作按输入序写进去 */
function classXml(node: PlacedClass, created: number): string {
    const cls = node.cls;
    const iface = cls.type === 'interface';
    const head = `<o:${iface ? 'Interface' : 'Class'} Id="${node.modelId}"><a:ObjectID>${guid()}</a:ObjectID>` +
        `<a:Name>${esc(cls.name)}</a:Name><a:Code>${esc(cls.name)}</a:Code>` +
        `<a:CreationDate>${created}</a:CreationDate><a:Creator>${APP_NAME}</a:Creator>` +
        `<a:ModificationDate>${created}</a:ModificationDate><a:Modifier>${APP_NAME}</a:Modifier>` +
        '<a:UseParentNamespace>0</a:UseParentNamespace>' +
        (iface ? '<a:Classifier.Abstract>1</a:Classifier.Abstract>' : '');
    const attrs = (cls.attributes ?? []).map(a => attributeXml(a, created)).join('');
    const ops = (cls.methods ?? []).map(m => operationXml(m, iface, created)).join('');
    return `${head}${attrs ? `<c:Attributes>${attrs}</c:Attributes>` : ''}` +
        `${ops ? `<c:Operations>${ops}</c:Operations>` : ''}</o:${iface ? 'Interface' : 'Class'}>`;
}

/** @returns 一条属性：名字、类型与可见性 */
function attributeXml(attr: NonNullable<RawClass['attributes']>[number], created: number): string {
    return `<o:Attribute Id="${guid()}"><a:ObjectID>${guid()}</a:ObjectID>` +
        `<a:Name>${esc(attr.name)}</a:Name><a:Code>${esc(attr.name)}</a:Code>` +
        `<a:CreationDate>${created}</a:CreationDate><a:Creator>${APP_NAME}</a:Creator>` +
        `<a:ModificationDate>${created}</a:ModificationDate><a:Modifier>${APP_NAME}</a:Modifier>` +
        (attr.type ? `<a:DataType>${esc(attr.type)}</a:DataType>` : '') +
        `<a:Attribute.Visibility>${attr.visibility}</a:Attribute.Visibility></o:Attribute>`;
}

/** @returns 一条操作：返回类型、可见性（接口另标 abstract）与参数表 */
function operationXml(method: NonNullable<RawClass['methods']>[number], iface: boolean, created: number): string {
    const params = (method.params ?? []).map(param => parameterXml(param, created)).join('');
    return `<o:Operation Id="${guid()}"><a:ObjectID>${guid()}</a:ObjectID>` +
        `<a:Name>${esc(method.name)}</a:Name><a:Code>${esc(method.name)}</a:Code>` +
        `<a:CreationDate>${created}</a:CreationDate><a:Creator>${APP_NAME}</a:Creator>` +
        `<a:ModificationDate>${created}</a:ModificationDate><a:Modifier>${APP_NAME}</a:Modifier>` +
        (method.returnType ? `<a:ReturnType>${esc(method.returnType)}</a:ReturnType>` : '') +
        (iface ? '<a:Operation.Abstract>1</a:Operation.Abstract>' : `<a:Operation.Visibility>${method.visibility}</a:Operation.Visibility>`) +
        `${params ? `<c:Parameters>${params}</c:Parameters>` : ''}</o:Operation>`;
}

/** @returns 一个参数：名字与类型；只写了类型时把类型当名字用（与老产物同形） */
function parameterXml(param: NonNullable<NonNullable<RawClass['methods']>[number]['params']>[number], created: number): string {
    const name = param.paramName ?? param.paramType ?? '';
    const type = param.paramName ? param.paramType ?? null : null;
    return `<o:Parameter Id="${guid()}"><a:ObjectID>${guid()}</a:ObjectID>` +
        `<a:Name>${esc(name)}</a:Name><a:Code>${esc(name)}</a:Code>` +
        `<a:CreationDate>${created}</a:CreationDate><a:Creator>${APP_NAME}</a:Creator>` +
        `<a:ModificationDate>${created}</a:ModificationDate><a:Modifier>${APP_NAME}</a:Modifier>` +
        (type ? `<a:Parameter.DataType>${esc(type)}</a:Parameter.DataType>` : '') + '</o:Parameter>';
}

/** @returns 一条关联 / 组合 / 聚合：Object1 是目的端、Object2 是来源端，RoleA 的多重性落在来源端 */
function associationXml(link: PlacedLink, created: number): string {
    const indicator = link.relation.kind === 'compose' ? '<a:RoleAIndicator>C</a:RoleAIndicator>'
        : link.relation.kind === 'aggregate' ? '<a:RoleAIndicator>A</a:RoleAIndicator>' : '';
    return `<o:Association Id="${link.modelId}"><a:ObjectID>${guid()}</a:ObjectID>` +
        `<a:Name>${esc(link.name)}</a:Name><a:Code>Association_${link.modelId.slice(1)}</a:Code>` +
        `<a:CreationDate>${created}</a:CreationDate><a:Creator>${APP_NAME}</a:Creator>` +
        `<a:ModificationDate>${created}</a:ModificationDate><a:Modifier>${APP_NAME}</a:Modifier>` +
        indicator +
        (link.relation.fromMult ? `<a:RoleAMultiplicity>${esc(link.relation.fromMult)}</a:RoleAMultiplicity>` : '') +
        (link.relation.toMult ? `<a:RoleBMultiplicity>${esc(link.relation.toMult)}</a:RoleBMultiplicity>` : '') +
        `<c:Object1><o:${modelTag(link.to)} Ref="${link.to.modelId}"/></c:Object1>` +
        `<c:Object2><o:${modelTag(link.from)} Ref="${link.from.modelId}"/></c:Object2></o:Association>`;
}

/** @returns 一条泛化：Object1 是父、Object2 是子 */
function generalizationXml(link: PlacedLink, created: number): string {
    return `<o:Generalization Id="${link.modelId}"><a:ObjectID>${guid()}</a:ObjectID>` +
        `<a:Name>${esc(link.name)}</a:Name><a:Code>Generalization_${link.modelId.slice(1)}</a:Code>` +
        `<a:CreationDate>${created}</a:CreationDate><a:Creator>${APP_NAME}</a:Creator>` +
        `<a:ModificationDate>${created}</a:ModificationDate><a:Modifier>${APP_NAME}</a:Modifier>` +
        `<c:Object1><o:${modelTag(link.to)} Ref="${link.to.modelId}"/></c:Object1>` +
        `<c:Object2><o:${modelTag(link.from)} Ref="${link.from.modelId}"/></c:Object2></o:Generalization>`;
}

/** @returns 一条实现：Object1 是接口、Object2 是实现类 */
function realizationXml(link: PlacedLink, created: number): string {
    return `<o:Realization Id="${link.modelId}"><a:ObjectID>${guid()}</a:ObjectID>` +
        `<a:Name>${esc(link.name)}</a:Name><a:Code>Realization_${link.modelId.slice(1)}</a:Code>` +
        `<a:CreationDate>${created}</a:CreationDate><a:Creator>${APP_NAME}</a:Creator>` +
        `<a:ModificationDate>${created}</a:ModificationDate><a:Modifier>${APP_NAME}</a:Modifier>` +
        `<c:Object1><o:${modelTag(link.to)} Ref="${link.to.modelId}"/></c:Object1>` +
        `<c:Object2><o:${modelTag(link.from)} Ref="${link.from.modelId}"/></c:Object2></o:Realization>`;
}

/** @returns 一条依赖：Object1 是被依赖的一方 */
function dependencyXml(link: PlacedLink, created: number): string {
    return `<o:Dependency Id="${link.modelId}"><a:ObjectID>${guid()}</a:ObjectID>` +
        `<a:Name>${esc(link.name)}</a:Name><a:Code>Dependency_${link.modelId.slice(1)}</a:Code>` +
        `<a:CreationDate>${created}</a:CreationDate><a:Creator>${APP_NAME}</a:Creator>` +
        `<a:ModificationDate>${created}</a:ModificationDate><a:Modifier>${APP_NAME}</a:Modifier>` +
        `<c:Object1><o:${modelTag(link.to)} Ref="${link.to.modelId}"/></c:Object1>` +
        `<c:Object2><o:${modelTag(link.from)} Ref="${link.from.modelId}"/></c:Object2></o:Dependency>`;
}

/** @returns 一条关系的符号：源端指 from、目的端指 to（泛化三角在目的端，组合 / 聚合菱形在源端） */
function linkSymbolXml(link: PlacedLink, created: number): string {
    const kind = link.relation.kind;
    const tag = kind === 'depend' ? 'DependencySymbol' : kind === 'generalize' || kind === 'implement'
        ? 'GeneralizationSymbol' : 'AssociationSymbol';
    const xs = link.points.map(point => point[0]), ys = link.points.map(point => point[1]);
    const left = Math.min(...xs) - LINK_PAD, right = Math.max(...xs) + LINK_PAD;
    const bottom = Math.min(...ys) - LINK_PAD, top = Math.max(...ys) + LINK_PAD;
    const arrow = kind === 'assoc' ? 8 : kind === 'compose' ? 3592 : kind === 'aggregate' ? 3336 : kind === 'depend' ? 8 : 7;
    /* 折线才写 CornerStyle（直角走法）；两点直线不写——写了 PowerDesigner 会把直线再折一道 */
    const corner = link.points.length > 2 ? '<a:CornerStyle>1</a:CornerStyle>' : '';
    const dash = kind === 'implement' ? '<a:DashStyle>3</a:DashStyle>' : '';
    const color = kind === 'depend' || kind === 'implement' ? 16744576 : 16744448;
    const font = kind === 'assoc' || kind === 'compose' || kind === 'aggregate'
        ? 'CENTER 0 新宋体,8,N\nSOURCE 0 新宋体,8,N' : 'CENTER 0 新宋体,8,N';
    return `<o:${tag} Id="${link.symbolId}"><a:CreationDate>${created}</a:CreationDate>` +
        `<a:ModificationDate>${created}</a:ModificationDate>` +
        `<a:Rect>((${left},${bottom}), (${right},${top}))</a:Rect>` +
        `<a:ListOfPoints>${link.points.map(point => `(${point[0]},${point[1]})`).join(',')}</a:ListOfPoints>${corner}` +
        `<a:ArrowStyle>${arrow}</a:ArrowStyle>${dash}<a:LineColor>${color}</a:LineColor><a:ShadowColor>12632256</a:ShadowColor>` +
        `<a:FontList>${font}</a:FontList>` +
        `<c:SourceSymbol><o:${symbolTag(link.from)} Ref="${link.from.symbolId}"/></c:SourceSymbol>` +
        `<c:DestinationSymbol><o:${symbolTag(link.to)} Ref="${link.to.symbolId}"/></c:DestinationSymbol>` +
        `<c:Object><o:${modelTagOf(kind)} Ref="${link.modelId}"/></c:Object></o:${tag}>`;
}

/** @returns 类或接口的符号：样板的渐变配色与字号表 */
function classSymbolXml(node: PlacedClass, created: number): string {
    const iface = node.cls.type === 'interface';
    const font = iface
        ? 'STRN 0 新宋体,8,N\nQDNM 0 新宋体,8,N\nCNTR 0 新宋体,8,N\nAttributes 0 新宋体,8,N\nOperations 0 新宋体,8,N\nInnerClassifiers 0 新宋体,8,N\nLABL 0 新宋体,8,N'
        : 'STRN 0 新宋体,8,N\nQDNM 0 新宋体,8,N\nCNTR 0 新宋体,8,N\nAttributes 0 新宋体,8,N\nClassPrimaryAttribute 0 新宋体,8,U\nOperations 0 新宋体,8,N\nInnerClassifiers 0 新宋体,8,N\nLABL 0 新宋体,8,N';
    return `<o:${iface ? 'InterfaceSymbol' : 'ClassSymbol'} Id="${node.symbolId}">` +
        `<a:CreationDate>${created}</a:CreationDate><a:ModificationDate>${created}</a:ModificationDate>` +
        '<a:IconMode>-1</a:IconMode>' +
        `<a:Rect>((${node.centerX - node.width / 2},${node.centerY - node.height / 2}), ` +
        `(${node.centerX + node.width / 2},${node.centerY + node.height / 2}))</a:Rect>` +
        `<a:LineColor>${iface ? 16744576 : 16744448}</a:LineColor>` +
        `<a:FillColor>${iface ? 16765136 : 16770222}</a:FillColor>` +
        '<a:ShadowColor>12632256</a:ShadowColor>' +
        `<a:FontList>${font}</a:FontList>` +
        '<a:BrushStyle>6</a:BrushStyle><a:GradientFillMode>65</a:GradientFillMode><a:GradientEndColor>16777215</a:GradientEndColor>' +
        `<c:Object><o:${iface ? 'Interface' : 'Class'} Ref="${node.modelId}"/></c:Object>` +
        `</o:${iface ? 'InterfaceSymbol' : 'ClassSymbol'}>`;
}

/* ---------------- 小映射 ---------------- */

/** @param kind 关系种类 @returns 这条关系落成的模型对象标签名 */
function modelTagOf(kind: string): string {
    return kind === 'generalize' ? 'Generalization' : kind === 'implement' ? 'Realization' : kind === 'depend' ? 'Dependency' : 'Association';
}

/** @param kind 关系种类 @returns 是不是关联那一族（普通关联 / 组合 / 聚合） */
function isAssociation(kind: string): boolean {
    return kind === 'assoc' || kind === 'compose' || kind === 'aggregate';
}

/** @param node 落好位的类 @returns 模型对象标签名 */
function modelTag(node: PlacedClass): 'Class' | 'Interface' {
    return node.cls.type === 'interface' ? 'Interface' : 'Class';
}

/** @param node 落好位的类 @returns 符号标签名 */
function symbolTag(node: PlacedClass): 'ClassSymbol' | 'InterfaceSymbol' {
    return node.cls.type === 'interface' ? 'InterfaceSymbol' : 'ClassSymbol';
}
