/*
 * 手改活动图：拿成品 SVG 当原型——照引擎打在 SVG 上的记号（`data-lane` / `data-node` / `data-edge`，
 * 线的两头另有 `data-from` / `data-to`）抽成可编辑模型，改完照**同一份画法**重画整张图（画法与记号共用 svg/activity/ 的 laneSvg/nodeSvg/lineSvg，
 * 见 ACTIVITY-LAYOUT.md 第 23 条）。
 *
 * 纯逻辑放这里、组件只管接线（跟 manualEditor.ts 一个分工）。跟用例图那份最大的不同：
 * 活动图的线是**折线**、两头还有「故意摆的落点」，所以模型比那份厚——每颗节点记中心、每条线记整条点串；
 * 泳道、行、走线在**抽出来那一刻就定型**，此后只跟着手势走，不再跑引擎的铺排（引擎的 laneX/rowY 早丢了）。
 *
 * 引擎那套「排候选、体检打分」不照抄：`routerOf` 按模型拼一张画布回头调 routing.ts 的原件，
 * 换线型与收拾形状都跟引擎用**同一把尺子**——两处各写一份迟早就漂。
 */

import type { ActLane, ActText } from '../layout/activityLayout/utils.ts';
import type { ActKind, ActNode, ActPoint, ActRect } from '../diagramStyles/act.ts';
import {
    ACT_TEXT, branchLabel, CSS, DEFS, escapeXml, headTriangle, LANE, LANE_TAB, laneSvg, lineSvg, markEdge,
    nodeSize, nodeSvg, PAD, ROW_PAD, round, textWidth,
} from '../layout/activityLayout/utils.ts';
import { isBoxKind } from '../diagramStyles/act.ts';
import {
    anchor, HEAD, MIN_SEG, segHitsCircle, segHitsDiamond, segHitsRect,
} from '../routing/geometry.ts';
import { ObstacleRouter } from '../routing/ObstacleRouter.ts';
import { flowNodeSvg, flowSize } from '../layout/flowchartLayout/shapes.ts';
import { FLOWCHART_CSS, FLOWCHART_DEFS } from '../diagramStyles/flowchart.ts';

/** 一颗节点：宽高由 kind+text 经 nodeSize 现算（改完字框子自己跟着变），不存；
 *  `textStyle` 是从 SVG 上读回来的活动文字档（样式页调过字号/字体时重画仍按真字号量） */
export type EditNode = { id: string; kind: ActKind; text: string; lane: string; cx: number; cy: number; textStyle?: ActText;
    /** 分叉合并条竖不竖：横竖是渲染时按连线位置定的，抽取时照那条 rect 的宽高读回来 */
    vertical?: boolean | undefined;
    /** 保留存盘时的实际宽高，兼容旧图中拉长过的横条。 */
    barSize?: { w: number; h: number } | undefined };
/** 一条泳道：x/w 是框，高整图共用（model.height）——调高是整张图一起高 */
export type EditLane = { id: string; name: string; x: number; w: number };
/**
 * 线的一端：落点 + 「是不是故意摆的」+ **这条腿是什么类型**。`offset` 抽取时现算（落点跟几何锚点
 * 差着就是），**不写回 SVG**——挪节点时偏的那一头原样跟着框走，没偏的那一头照新位置重认。
 * ⚠️ `rel` 是落点**相对自己那颗框的中心**的那一段：记的是"框在哪儿落点就跟着在哪儿"，不是记一个
 * 绝对坐标。挪框的时候照它算出这一帧该落在哪（框挪多远落点跟多远，自然累加），**让位让出来的那个
 * 落点绝不写回这里**——写回去就成了"绕一圈回来落点留在让位那一下的位置上"，用户报的
 * "拖出去再拖回来线变样"正是两样都占：类型被改判 + 让位那一下把记的落点顶掉了。
 * ⚠️ `offset` 那一份（用户手摆的落点）**只在这颗元素不动时有效**：元素真被拖走时整条线按方案重走
 * （`moveNode` 的 `reset` → `rerouteEdge`）——落点回引擎射线、拐点数重排，只保留斜线 / 曼哈顿这个方案。
 * ⚠️ `leg`（竖/横，`null` = 斜）**进了模型就一路照它走，绝不拿现下的几何反推**：框拖到半路上，
 * 斜腿会有一两帧看起来是平的（落点跟另一头齐了，或者被夹到框边上去），照几何反推就把这条线
 * **改判成曼哈顿、而且再也回不去**。位置、腿、拐点数这三样只有用户自己改线（换线型、拖连接点）时才重认
 */
export type EditPort = { at: ActPoint; rel: ActPoint; offset: boolean; leg: '竖' | '横' | null };
/** 一条线：`path` 首点是起点那头、末点是终点那头；`id` 就是引擎画它时用的号。
 *  `shift` 是那行分支文字被拖出来的一段偏移（相对引擎自己摆的落点），`null` = 没拖过、照引擎摆；
 *  ⚠️ `bends` 是**记住的拐点数**（0 = 本来是一通到底的两个点）。0 的时候那个拐点只是"线型需要时现补"
 *  的，每一帧都得照当帧的几何重补一遍，**不许留在点串里**——留下的那个拐点回不去了（用户报的
 *  "拖出去再拖回来，线变样了"）；1/2 是形状本身（引擎挑的走法、换线型挑的走法），一个一个都得留住 */
export type EditEdge = {
    id: number; from: string; to: string; label: string; path: ActPoint[]; src: EditPort; dst: EditPort;
    shift: ActPoint | null; bends: number;
};
/** 一张可手改的活动图：标题不在节点里（那颗字由 render.ts 注入，重画完仍交回给它），
 *  `titleAt` 是它被拖过之后记下的锚点（`text-anchor=middle` 那一点、y 是基线；null = 顶部居中）。
 *  `width`/`height` 是画布尺寸——照文档里那几条硬规矩**量不出来**，只能存着 */
export type EditModel = {
    title: string | null; titleAt: ActPoint | null;
    lanes: EditLane[]; width: number; height: number; nodes: EditNode[]; edges: EditEdge[];
};

/** 连接点热区的半径：离落点这么近、**又在框外**，才算抓着那个点（用户定的 6px） */
export const PORT_HALO = 6;
/** 指针离线的垂距超过这么多就不算点在线上（那一片按空白算，见 edgeUnder） */
export const LINE_SLOP = 5;
/** 拖过的那行字离引擎原位这么近，就算拖回来了：偏移归零，恢复引擎自己摆 */
export const LABEL_SNAP = 3;

/** 手改模型里这颗节点交给引擎那套量字/画图/打分用的那份形状：`order` 引擎只在铺排时看，这里恒 0 */
const asActNode = (node: EditNode): ActNode =>
    ({ id: node.id, kind: node.kind, text: node.text, lane: node.lane, order: 0 });

/** 手改模型里这条泳道交给 laneSvg 用的那份（引擎的泳道只有 id 与名） */
const asActLane = (lane: EditLane): ActLane => ({ id: lane.id, name: lane.name });

/** @param node 一颗节点 @returns 这颗按流程图那套画：独有的三种框，或框里写着字的判断框
 *  （活动图的判断框里没有字，流程图的判断框里写着判断什么——两边同叫 decision，只能这么分） */
const isFlowNode = (node: EditNode): boolean =>
    node.kind === 'terminator' || node.kind === 'process' || node.kind === 'io'
    || (node.kind === 'decision' && node.text.trim() !== '');

/** 这颗节点的画布尺寸（跟引擎量字共用同一把尺子；文字档照这颗节点上读到的那份量） */
const sizeOf = (node: EditNode): { w: number; h: number } =>
    node.barSize ?? (isFlowNode(node) ? flowSize(asActNode(node), node.textStyle)
        : nodeSize(asActNode(node), node.textStyle, node.vertical));

/** 这颗节点在画布上占的那块（引擎量「撞没撞上哪颗框」也是照它算） */
const boxOf = (node: EditNode): ActRect => {
    const box = sizeOf(node);
    return { x: node.cx - box.w / 2, y: node.cy - box.h / 2, w: box.w, h: box.h };
};

/** 按内容算整张图该多宽：几条道铺完再留白（引擎的 `cursor + PAD` 就是这个）；没画泳道就按最靠右那颗节点算 */
const spanOf = (model: EditModel): number => model.lanes.length
    ? Math.max(...model.lanes.map(lane => lane.x + lane.w)) + PAD
    : Math.max(0, ...model.nodes.map(node => node.cx + sizeOf(node).w / 2)) + PAD;

/** 整张图最矮该多高：内容底下还得留一行（底边界不能压到元素上） */
const floorOf = (nodes: EditNode[]): number =>
    Math.max(LANE_TAB + ROW_PAD, ...nodes.map(node => node.cy + sizeOf(node).h / 2)) + ROW_PAD;

/* ---------- 抽：成品 SVG → 可编辑模型（认引擎与手改层打的同一套记号） ---------- */

/** 一条泳道那颗 `<g data-lane>`：节点那颗 `<g>` 的头一个属性是 `data-node`，撞不上 */
const LANE_MARK = /<g data-lane="([^"]*)">([\s\S]*?)<\/g>/g;
/** 泳道那三件里头的第一个 `<rect>`（底框）就是道的几何 */
const LANE_RECT = /<rect x="([-\d.]+)" y="[-\d.]+" width="([-\d.]+)" height="([-\d.]+)"/;
/** 道名那颗字 */
const LANE_NAME = /<text data-lane-name="[^"]*"[^>]*>([\s\S]*?)<\/text>/;
/** 一颗节点那颗 `<g data-node>`：`data-at` 把中心直接写出来，不必反推形状的几何 */
const NODE_MARK = /<g data-node="([^"]*)" data-kind="([^"]*)" data-lane="([^"]*)" data-at="([-\d.]+),([-\d.]+)">([\s\S]*?)<\/g>/g;
/** 活动文字那几行（折行是切开的，接回去就是原来那句） */
const NODE_TEXT = /<text [^>]*>([\s\S]*?)<\/text>/g;

/**
 * 一颗活动文字上的字号与字体：新图直书属性，老图（样式页调过字号）落在行内 style 里，两处都读。
 * 重画照它量框，手改过的图不会因为丢了字号又溢出一回
 * @param tag 那颗 `<text>` 的开标签
 * @returns 字号与字体；两处都没有就是缺省
 */
function textStyleOf(tag: string): ActText {
    const style = /style="([^"]*)"/.exec(tag)?.[1] ?? '';
    const size = Number(/font-size:\s*([\d.]+)px/.exec(style)?.[1] ?? /font-size="([\d.]+)"/.exec(tag)?.[1]);
    const font = unescapeXml((/font-family:\s*([^;!"]+)/.exec(style)?.[1] ?? /font-family='([^']*)'/.exec(tag)?.[1]
        ?? /font-family="([^"]*)"/.exec(tag)?.[1] ?? '').trim()).replaceAll("'", '"');
    return { size: Number.isFinite(size) ? size : ACT_TEXT.size, font: font || ACT_TEXT.font };
}
/** 一条线的 path：整段开标签收下，`data-from` / `data-to` 在里头找（老图没有，退回就近认） */
const LINE_MARK = /<path data-edge="(\d+)"[^>]*?d="M([^"]*?)"[^>]*>/g;
/** @param tag 一个开标签 @param name 属性名 @returns 属性值；没有为 undefined */
const attrOf = (tag: string, name: string): string | undefined =>
    new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1];
/** 一条线那行分支文字（形状里的活动文字没有 `data-edge`） */
const LABEL_MARK = /<text data-edge="(\d+)"[^>]*>([\s\S]*?)<\/text>/g;
/** 那行字被拖过之后补上的偏移（`data-shift` 紧跟在 `data-edge` 之后，见 composeActivitySvg） */
const SHIFT_AT = /\bdata-shift="([-\d.]+),([-\d.]+)"/;
/** 一条线两头各是什么腿（手改侧独有：`v` 竖 / `h` 横 / `s` 斜）。**几何正着反推得出来的那头不写**，
 *  只有"记的那一份跟现下的几何对不上"才写上去，见 composeActivitySvg */
const LEGS_AT = /\bdata-legs="([vhs]),([vhs])"/;
/** 记住的拐点数（同上，跟现下的点串对得上就不写） */
const BENDS_AT = /\bdata-bends="(\d)"/;

/** @param code 记号里的腿 @returns 模型里的腿（`s` = 斜，与「没有轴」是同一个意思） */
const legOfCode = (code: string): '竖' | '横' | null => code === 'v' ? '竖' : code === 'h' ? '横' : null;
/** @param leg 模型里的腿 @returns 记号里的腿 */
const codeOfLeg = (leg: '竖' | '横' | null): string => leg === '竖' ? 'v' : leg === '横' ? 'h' : 's';
/** 图名那颗字：render.ts 的 applyDiagramTitle 注入的那一组 */
const TITLE_MARK = /<g class="xiao-title"[^>]*><text[^>]*>([\s\S]*?)<\/text><\/g>/;
/** 图名那组的锚点（拖过之后位置就在这儿） */
const TITLE_AT = /<g class="xiao-title"[^>]*transform="translate\(([-\d.]+),\s*([-\d.]+)\)"/;
/** 画布尺寸：写在根标签上。标题那颗字会把 viewBox 往上扩一档，量 viewBox 是不准的 */
const CANVAS_MARK = /data-canvas="([-\d.]+),([-\d.]+)"/;

/** 转义表：发出去的正文都过过 escapeXml，抽回来得还原一遍（不还原，改一次字就多一层 `&amp;`） */
const ENTITY: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'" };

/** @param text 转义过的正文 @returns 还原后的正文 */
const unescapeXml = (text: string): string => text.replace(/&(?:amp|lt|gt|quot|apos);/g, one => ENTITY[one]!);

/** @param d 路径数据（`M24,100L24,200` 这样的） @returns 点串 */
const parsePath = (d: string): ActPoint[] => d.replace(/^M/, '').split('L').map(pair => {
    const [x, y] = pair.split(',');
    return { x: Number(x), y: Number(y) };
});

/**
 * 这一头的落点是不是「故意摆的」：拿引擎那把 `anchor()` 照「中心 → 挨着那个拐点」重算一次，
 * 对不上就是。**算法平移过的与用户手拖过的都落在这里**——正是用户要的那条区分，
 * 也不必往 SVG 里再记一个标记
 * @param node 这一头的节点 @param path 这条线的点串 @param at 这一头在点串里的号
 * @returns 摆过给 true
 */
export /** @param land 这一头的落点 @param node 这一头的节点 @returns 落点相对框中心的那一段（见 `EditPort.rel`） */
const relOf = (land: ActPoint, node: EditNode): ActPoint => ({ x: land.x - node.cx, y: land.y - node.cy });

const offsetOf = (node: EditNode, path: ActPoint[], at: number): boolean => {
    const near = at === 0 ? 1 : path.length - 2;
    const to = path[near], here = path[at];
    if (!to || !here) return false;
    const dx = to.x - node.cx, dy = to.y - node.cy, run = Math.hypot(dx, dy);
    if (run < 0.5) return false;
    /* 顶点账不带：模型里没记「这颗菱形的哪几个顶点被别的出边占了」，照"冲着目标"取的那个顶点走 */
    const want = anchor(asActNode(node), sizeOf(node), { x: node.cx, y: node.cy }, dx / run, dy / run);
    return Math.hypot(want.x - here.x, want.y - here.y) > 0.5;
};

/** @param box 一颗节点的框 @param at 落点 @returns 落点离框边多远：框内为 0 */
const gapOf = (box: ActRect, at: ActPoint): number =>
    Math.hypot(Math.max(box.x - at.x, 0, at.x - box.x - box.w), Math.max(box.y - at.y, 0, at.y - box.y - box.h));

/**
 * 就近认节点：引擎的线都起落在自己那颗框上，按「离框边多远」认，不能按中心——
 * 长行动框紧挨分叉条时，框边的落点离邻框中心反而更近（中心会把它认成邻框，抽出自我成环的线）
 * @param nodes 已认出的节点 @param at 落点
 * @returns 那颗节点；一颗都没有时 null
 */
const nearestNode = (nodes: EditNode[], at: ActPoint): EditNode | null => nodes.reduce<EditNode | null>(
    (best, node) => best === null || gapOf(boxOf(node), at) < gapOf(boxOf(best), at) ? node : best, null);

/**
 * 从成品 SVG 抽出可编辑模型：引擎直接画的那版（要手改的）与手改层自己重画的那版，记号是同一套，一个抽取器就够
 * @param svg SVG 原文
 * @returns 手改模型；一颗节点都认不出（老图没有记号）时返回 null
 */
export function extractActivityDiagram(svg: string): EditModel | null {
    /* 一、泳道与节点：位置全在记号上，抽出来就是定死的坐标 */
    let height = 0;
    const lanes: EditLane[] = [];
    for (const m of svg.matchAll(LANE_MARK)) {
        const geom = LANE_RECT.exec(m[2]!);
        if (!geom) continue;
        height = Math.max(height, Number(geom[3]));
        lanes.push({ id: m[1]!, name: unescapeXml(LANE_NAME.exec(m[2]!)?.[1] ?? ''), x: Number(geom[1]), w: Number(geom[2]) });
    }
    const nodes: EditNode[] = [];
    for (const m of svg.matchAll(NODE_MARK)) {
        const texts = [...m[6]!.matchAll(NODE_TEXT)];
        /* 分叉合并条的横竖与实长不在记号里，照那条实心 rect 读回来（宽大于高是横条） */
        const bar = /<rect\b[^>]*width="([\d.]+)"[^>]*height="([\d.]+)"/.exec(m[6]!);
        const barSize = m[2] === 'fork' && bar !== null ? { w: Number(bar[1]), h: Number(bar[2]) } : undefined;
        nodes.push({ id: m[1]!, kind: m[2]! as ActKind, lane: m[3]!, cx: Number(m[4]), cy: Number(m[5]),
            text: texts.map(one => unescapeXml(one[1]!)).join(''), textStyle: textStyleOf(texts[0]?.[0] ?? ''),
            vertical: barSize === undefined ? undefined : barSize.h > barSize.w, barSize });
    }
    if (nodes.length === 0) return null;

    /* 二、线：点串与那行字各取各的，两头就近认节点，`offset` 现算。
       `shift` 是**读回来的、不现算**：这行字的位置有状态（`branchLabel` 要收齐前面次序的字框才选得出边），
       反推得多跑一遍整张图、还得再量一次字，不如照记号读（见第 21 条） */
    const labels = new Map<number, { text: string; shift: ActPoint | null }>();
    for (const m of svg.matchAll(LABEL_MARK)) {
        const shift = SHIFT_AT.exec(m[0]);
        labels.set(Number(m[1]), { text: unescapeXml(m[2]!).trim(),
            shift: shift ? { x: Number(shift[1]), y: Number(shift[2]) } : null });
    }
    const edges: EditEdge[] = [];
    for (const m of svg.matchAll(LINE_MARK)) {
        const id = Number(m[1]), path = parsePath(m[2]!);
        /* 记号上写着两头就直接认（新图）；老图没这两个属性，才退回拿几何就近认 */
        const from = nodes.find(node => node.id === unescapeXml(attrOf(m[0], 'data-from') ?? ''))
            ?? nearestNode(nodes, path[0]!);
        const to = nodes.find(node => node.id === unescapeXml(attrOf(m[0], 'data-to') ?? ''))
            ?? nearestNode(nodes, path[path.length - 1]!);
        if (!from || !to) continue;
        const held = labels.get(id), legs = LEGS_AT.exec(m[0]), bends = BENDS_AT.exec(m[0]);
        edges.push({ id, from: from.id, to: to.id, label: held?.text ?? '', path, shift: held?.shift ?? null,
            bends: bends ? Number(bends[1]) : path.length - 2,
            src: { at: path[0]!, rel: relOf(path[0]!, from), offset: offsetOf(from, path, 0),
                leg: legs ? legOfCode(legs[1]!) : legOf(path, 0) },
            dst: { at: path[path.length - 1]!, rel: relOf(path[path.length - 1]!, to),
                offset: offsetOf(to, path, path.length - 1),
                leg: legs ? legOfCode(legs[2]!) : legOf(path, path.length - 1) } });
    }

    /* 三、画布尺寸：根标签上写着（`data-canvas`）。老图没有这个记号，就照泳道框那道高与内容估一个 */
    const title = TITLE_MARK.exec(svg), titleAt = TITLE_AT.exec(svg), canvas = CANVAS_MARK.exec(svg);
    const model: EditModel = { title: title ? unescapeXml(title[1]!) : null,
        titleAt: titleAt ? { x: Number(titleAt[1]), y: Number(titleAt[2]) } : null,
        lanes, nodes, edges, width: 0, height: 0 };
    model.width = canvas ? Number(canvas[1]) : spanOf(model);
    model.height = canvas ? Number(canvas[2]) : height || floorOf(nodes) + PAD;
    return model;
}

/* ---------- 画：可编辑模型 → 整份 SVG（与引擎同一套视觉、同一套记号） ---------- */

/**
 * 一条线那颗 `<path>` 补上两头的腿是什么（`data-legs`）：**只有"记的那一份跟现下的几何对不上"才写**。
 * 正着对得上的不写——引擎那张与手改那张才是同一份形状，`compose(extract(引擎SVG))` 也就逐字符不变；
 * 对不上的那些正是"这一帧几何走了样"的位置，写下来它才留得住（存盘重开照旧照它走）
 * @param svg 已画好的一颗 `<path data-edge>` @param edge 这条线
 * @returns 补过记号的同一件
 */
const legSvg = (svg: string, edge: EditEdge): string => {
    const kept = `${codeOfLeg(edge.src.leg)},${codeOfLeg(edge.dst.leg)}`;
    const actual = `${codeOfLeg(legOf(edge.path, 0))},${codeOfLeg(legOf(edge.path, edge.path.length - 1))}`;
    const legs = kept === actual ? '' : ` data-legs="${kept}"`;
    const bends = edge.bends === edge.path.length - 2 ? '' : ` data-bends="${edge.bends}"`;
    return legs + bends ? svg.replace(/(<path data-edge="\d+" d="[^"]*")/, `$1${legs}${bends}`) : svg;
};

/**
 * 一张图的内容包围盒：几条道、各节点、各条线的点串各占的那块，四周留 PAD。
 * **存盘按它裁剪**；屏幕上的取景框起点也照它撑开（之后只增不减）。
 * 判「画布该不该跟着长大」时把线摘掉（edges=false）：换走法/改标注只换线，画布不该跟着动
 * @param model 手改模型 @param edges 关系线的点串算不算进来
 * @returns 包围盒
 */
export function contentView(model: EditModel, edges = true): ActRect {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const put = (x: number, y: number): void => {
        x0 = Math.min(x0, x); y0 = Math.min(y0, y);
        x1 = Math.max(x1, x); y1 = Math.max(y1, y);
    };
    for (const lane of model.lanes) { put(lane.x, 0); put(lane.x + lane.w, model.height); }
    for (const node of model.nodes) { const box = boxOf(node); put(box.x, box.y); put(box.x + box.w, box.y + box.h); }
    if (edges) for (const edge of model.edges) {
        for (const point of edge.path) put(point.x, point.y);
        /* 分支文字被拖出去的那一段也算进来（引擎摆的那点就在起点附近，PAD 兜得住） */
        if (edge.shift) put(edge.path[0]!.x + edge.shift.x, edge.path[0]!.y + edge.shift.y);
    }
    /* 被拖过的图名：照 17 号粗体量一下那行字的盒（没 dragging 就照顶部居中，不进来） */
    if (model.title && model.titleAt) {
        const wide = textWidth(model.title, 'bold 17px sans-serif');
        put(model.titleAt.x - wide / 2, model.titleAt.y - 24);
        put(model.titleAt.x + wide / 2, model.titleAt.y + 8);
    }
    if (!Number.isFinite(x0)) { x0 = 0; y0 = 0; x1 = model.width; y1 = model.height; }
    return { x: x0 - PAD, y: y0 - PAD, w: x1 - x0 + PAD * 2, h: y1 - y0 + PAD * 2 };
}

/**
 * 把模型重画成整张 SVG：与引擎同一套视觉——泳道（底框、头带、道名）、线、形状、箭头、分支文字，上层的压下层。
 * **不画标题**：那颗字仍交给 render.ts 的 applyDiagramTitle（它自己会把 viewBox 往上扩一档）
 * @param model 手改模型
 * @param view 取景框（屏幕上钉住的那扇窗：内容拖到框外也不改它）；不给按内容包围盒算（存盘那份）
 * @returns 可直接当图用的 SVG（根标签带图种记号与三样记号）
 */
export function composeActivitySvg(model: EditModel, view?: ActRect): string {
    /* 图上有一颗流程图独有的框，整张就按流程图那身皮画（渐变、样式表与根标签记号一起换） */
    const flow = model.nodes.some(isFlowNode);
    const size = new Map(model.nodes.map(node => [node.id, sizeOf(node)]));
    const rectOf = (node: EditNode): ActRect => {
        const box = size.get(node.id)!;
        return { x: node.cx - box.w / 2, y: node.cy - box.h / 2, w: box.w, h: box.h };
    };
    const frame: ActRect = { x: 0, y: 0, w: model.width, h: model.height };

    /* 1. 线、箭头、分支文字：分支文字要躲的是「所有框 + 已摆下的别的文字」，照引擎那份次序逐条线摆。
       箭头**不贴记号**（引擎也不贴）：它是末段那根腿的附庸、不是模型里的一件，
       抽回来重画时照样由末段现算——贴了号反而让箭尖变成一处可点的"线" */
    const lines: string[] = [], heads: string[] = [], labels: string[] = [], placed: ActRect[] = [];
    for (const edge of model.edges) {
        lines.push(legSvg(lineSvg(edge.path, edge.id, edge.from, edge.to), edge));
        const stop = edge.path[edge.path.length - 1]!, prev = edge.path[edge.path.length - 2]!;
        const run = Math.hypot(stop.x - prev.x, stop.y - prev.y) || 1;
        heads.push(headTriangle(stop, (stop.x - prev.x) / run, (stop.y - prev.y) / run));
        if (!edge.label) continue;
        const spot = branchLabel(edge.path, edge.label, [...model.nodes.map(rectOf), ...placed], frame, edge.shift ?? undefined);
        const marked = markEdge(spot.svg, edge.id);
        /* 拖过的那行字把偏移也记在记号上（**紧跟 `data-edge`**：抽取那边照 `<text data-edge="…"` 认） */
        labels.push(edge.shift ? marked.replace(/(<text data-edge="\d+")/,
            `$1 data-shift="${round(edge.shift.x)},${round(edge.shift.y)}"`) : marked);
        placed.push(spot.box);
    }

    /* 2. 泳道与形状：盖上扎进框里的那一截线头。道名与形状那几件跟引擎共用 laneSvg/nodeSvg——两处各写一份迟早漂 */
    const lanes = model.lanes.map((lane, i) => laneSvg(asActLane(lane), lane.x, lane.w, model.height, i % 2 !== 0));
    const shapes = model.nodes.map(node => (isFlowNode(node) ? flowNodeSvg : nodeSvg)(
        asActNode(node), { x: node.cx, y: node.cy }, size.get(node.id)!, node.textStyle));

    /* 3. 拼：几条线的**终点**合用一个落点时，落点上叠着的是同一支三角，画一遍就够（原文一样就是同一支） */
    const tips = [...new Set(heads)].join('');
    const shot = view ?? contentView(model);
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${round(shot.x)} ${round(shot.y)} ${round(shot.w)} ${round(shot.h)}" `
        + `data-diagram="${flow ? 'flowchart' : 'activity'}" data-canvas="${round(model.width)},${round(model.height)}">`
        + `${flow ? FLOWCHART_DEFS : DEFS}${flow ? FLOWCHART_CSS : CSS}`
        + `${lanes.join('')}${lines.join('')}${shapes.join('')}${tips}${labels.join('')}</svg>`;
}

/**
 * 屏幕上那份 SVG 额外要加的东西：泳道左 / 右边界与图底那几条热区，**落盘那张不带它们**（手动编辑的把手不是图）。
 * 画在最上层、命中又排在节点之前，光标反馈交给 CSS（`.act-wide` / `.act-tall`），不必每动一下鼠标改一次
 * @param model 手改模型
 * @returns 两条热区的 `<rect>` 串，调用方拼在 `</svg>` 前
 */
export function laneHandles(model: EditModel): string {
    /* 最左那条道的左边缘也算一条：它左边没有别的道，不单独长热区就没处拖宽 */
    const edge = model.lanes[0];
    const left = edge
        ? `<rect data-left="${escapeXml(edge.id)}" x="${round(edge.x - 3)}" y="0" width="6" `
            + `height="${round(model.height)}" fill="none" pointer-events="all" class="act-wide"/>`
        : '';
    const wide = model.lanes.map(lane => `<rect data-wide="${escapeXml(lane.id)}" x="${round(lane.x + lane.w - 3)}" `
        + `y="0" width="6" height="${round(model.height)}" fill="none" pointer-events="all" class="act-wide"/>`).join('');
    const tall = `<rect data-tall="1" x="0" y="${round(model.height - 3)}" width="${round(model.width)}" `
        + `height="6" fill="none" pointer-events="all" class="act-tall"/>`;
    return `<g class="act-handles">${left}${wide}${tall}</g>`;
}

/** 悬停提示那一句：浏览器原生 tooltip（SVG 的 `<title>` 子元素），不另造浮层 */
const HINT = '<title>双击可修改文字</title>';
/** 道名、分支文字、图名：提示直接挂在字面自己身上 */
const HINT_SPOTS = [
    /<text\b[^>]*\bdata-lane-name="[^"]*"[^>]*>/g,
    /<text\b[^>]*\bdata-edge="\d+"[^>]*>/g,
    /<g\b(?=[^>]*\bclass="xiao-title\b)[^>]*>/g,
];

/**
 * 屏幕上那份 SVG 给每处字面挂上「双击可修改文字」：悬停出浏览器原生提示。
 * 节点按**框里真有字**认（起始圆、分叉条这类空形状不挂），提示挂在整颗节点上
 * @param svg 织好样式的 SVG
 * @returns 挂过提示的 SVG；**落盘那张不挂**——查看器里双击并不改字
 */
export function editableTextHints(svg: string): string {
    const nodes = svg.replace(/(<g data-node="[^"]*"[^>]*>)([\s\S]*?)<\/g>/g,
        (_whole, open: string, inner: string) => open + (/data-(?:act|flow)-text="1"/.test(inner) ? HINT : '') + inner + '</g>');
    return HINT_SPOTS.reduce((out, spot) => out.replace(spot, tag => `${tag}${HINT}`), nodes);
}

/* ---------- 手势：进来一份模型、出去一份新模型；原对象一律不动 ---------- */

/**
 * 只重接这一头（用户拍板）：落点挪到 `to`，**紧挨着的那个拐点在垂直的那个轴上对齐**（腿还是横平竖直的），
 * 中间的拐点原样。⚠️ 照哪一条轴对齐**听 `leg` 的，不拿现下的几何反推**：竖腿对齐 y、横腿对齐 x，
 * **斜腿一个轴都不对齐**（照搬对齐式会把斜线掰成横平竖直——用户拍板"斜线也不要自动变成曼哈顿线"）。
 * 两个点的线没有中间可言，直接挪端点
 * @param path 点串 @param at 这一头在点串里的号 @param to 新的落点 @param leg 这一头记的腿是什么
 * @returns 新的点串（原串不动）
 */
export const reattach = (path: ActPoint[], at: number, to: ActPoint, leg: '竖' | '横' | null): ActPoint[] => {
    const out = path.map(point => ({ x: point.x, y: point.y }));
    out[at] = { x: to.x, y: to.y };
    if (out.length <= 2) return out;
    const near = at === 0 ? 1 : out.length - 2;
    if (leg === '竖') out[near]!.x = to.x;
    else if (leg === '横') out[near]!.y = to.y;
    return out;
};

/** 这条腿朝哪边走：竖腿（两句差在横坐标上）与横腿各认各的，斜腿两头都不是 */
const axisOf = (land: ActPoint, near: ActPoint): '竖' | '横' | null =>
    Math.abs(land.x - near.x) < 1 ? '竖' : Math.abs(land.y - near.y) < 1 ? '横' : null;

/**
 * 照几何现认这一头是什么腿：抽引擎那张图时唯一的来源（老记号里没有 `data-legs`）；
 * 模型里已经记着的那些头一律照记的走，别来这里重认
 * @param path 点串 @param at 这一头在点串里的号
 * @returns 竖/横，斜与量不出来都是 null
 */
const legOf = (path: ActPoint[], at: number): '竖' | '横' | null => {
    const near = path[at === 0 ? 1 : path.length - 2];
    return near ? axisOf(path[at]!, near) : null;
};

/**
 * 引擎原来的画法：中心 → 拐点那支射线打在框的哪一面，落点就在哪儿（菱形收在顶点、圆收在圆周上）
 * @param node 这一头的节点（已在新位置） @param near 挨着落点的那个拐点
 * @returns 落点
 */
const rayAt = (node: EditNode, near: ActPoint): ActPoint => {
    const run = Math.hypot(near.x - node.cx, near.y - node.cy);
    return anchor(asActNode(node), sizeOf(node), { x: node.cx, y: node.cy },
        (near.x - node.cx) / run, (near.y - node.cy) / run);
};

/**
 * 记在框边上的那个坐标落到这一面上：竖腿记的是横坐标、横腿记的是纵坐标，指向两条边里的哪条看 `toward` 在哪边
 * @param node 这一头的节点（已在新位置） @param toward 挑边的那一头（记的面照拐点挑、换的面照线的另一头挑）
 * @param axis 这条腿朝哪边走 @param along 沿着这一面的那个坐标
 * @returns 落点
 */
const onFace = (node: EditNode, toward: ActPoint, axis: '竖' | '横', along: number): ActPoint => {
    const box = sizeOf(node), hw = box.w / 2, hh = box.h / 2;
    /* 那一面上可以滑：矩形滑到记下来的那个坐标上，菱形只认四个顶点、圆只有极点，都收成一点 */
    const slide = (fixed: number, low: number, high: number): number =>
        isBoxKind(node.kind) ? Math.max(low, Math.min(high, fixed)) : (low + high) / 2;
    return axis === '竖'
        ? { x: slide(along, node.cx - hw, node.cx + hw), y: node.cy + (toward.y < node.cy ? -hh : hh) }
        : { x: node.cx + (toward.x < node.cx ? -hw : hw), y: slide(along, node.cy - hh, node.cy + hh) };
};

/**
 * 这一头可以落在哪儿，按该用的顺序排（用第一个不扎人的）。**照 `port.leg` 记的那一份分档**
 * （不拿现下的几何反推，见 `EditPort`）：
 * **斜腿**不许被掰成横平竖直，"换另一对面"那一条对斜线一律不用（它把落点摆在另一头那个坐标上，
 * 等于硬掰）：记过落点的整颗点跟着框平移、位置严格留住，没记过落点的照引擎那支射线重新瞄
 * （跨道斜线就是那么画的），瞄出来的落点扎人了也退回整颗平移；
 * **直腿**没记过落点的还是原来那个走向（横的还横、竖的还竖），记过落点的只留住沿着那一面的那个
 * 坐标（竖腿留住横坐标、横腿留住纵坐标），落在这对边的哪一条看拐点离哪条近；记的那一面搁不下就
 * **换另一对面**（顺着进来那一段直着走，不拐那个小弯），都不行才退回引擎的画法
 * @param edge 这条线 @param at 这一头在点串里的号 @param port 这一头记的落点与标记
 * @param node 这一头的节点（已在新位置） @param drop 丢掉用户手摆过的那份落点、只留引擎射线
 * @returns 一串落点
 */
const seatsOf = (edge: EditEdge, at: number, port: EditPort, node: EditNode, drop = false): ActPoint[] => {
    const far = edge.path[at === 0 ? edge.path.length - 1 : 0]!;
    /* 一直通到底的那条线（记的是 0 拐）中间那些点是**落点让不开时现补的拐点**，不算这一头的邻居：
       照它取坐标，框挪下去再挪回来，落点就跟着自己上帧补的那个拐点一级一级往下滑，回不到原处 */
    const near = edge.bends === 0 && edge.path.length > 2 ? far : edge.path[at === 0 ? 1 : edge.path.length - 2];
    /* 挨着落点那个拐点：中心连中心的那支射线就冲它去（没有它——只剩一个点——就落中心） */
    if (!near || Math.hypot(near.x - node.cx, near.y - node.cy) < 0.5) return [{ x: node.cx, y: node.cy }];

    const ray = rayAt(node, near);
    /* 元素一挪，用户手摆过的落点作废：只剩引擎原来那一手（冲挨着的拐点打射线） */
    if (drop) return [ray];
    /* 这条腿是什么类型：**照这一头记的那一份**（竖腿记的是横坐标、横腿记的是纵坐标），
       不拿现下的几何反推——几何在拖动途中会有一两帧变样，照它反推就把线的类型改判了 */
    const axis = port.leg;
    const other = axis === '竖' ? '横' : '竖';
    /* 换到另一对面去落：顺着进来那一段直着走，不拐那个小弯 */
    const straight = onFace(node, far, other, other === '竖' ? near.x : near.y);
    const held = { x: node.cx + port.rel.x, y: node.cy + port.rel.y };
    /* 斜腿：换面那一条要不得——它把落点摆在另一头那个坐标上，等于把斜线硬掰成横平竖直；
       没记过落点的照引擎那支射线重新瞄，扎人了退回整颗平移（斜线只许平移，不许被掰平） */
    if (!axis) return port.offset ? [held, ray] : [ray, held];
    /* 直腿：竖腿留住横坐标、横腿留住纵坐标，"记的那一份"照框的新位置摆出来（`rel` 记的就是这一段）；
       挨着的拐点说不定已被前几帧顶歪过，照那个坐标摆等于把自己上帧让位的结果当成了原样 */
    const kept = onFace(node, near, axis, axis === '竖' ? held.x : held.y);
    if (port.offset) return [kept, straight, ray];
    /* 没记过落点的直腿：先试记的那一份（框拖出去再拖回来，落点跟拐点都回得到原处），
       搁不下才退回现下那个拐点的坐标（还是原来那个走向，曼哈顿线不许挪成斜的），再不行换面、重新瞄 */
    return [kept, onFace(node, near, axis, axis === '竖' ? near.x : near.y), straight, ray];
};

/**
 * 重接之后这个落点要得不：**落点这一头那条腿**得过引擎那把尺子——不短于 `MIN_SEG`、道上不压别的框
 * （挨着的拐点在垂直轴上对齐之后才是它真长什么样），整条线还得拿挪过去的这颗框量一遍：框挪进了
 * 自己线的道上，是唯一的大忌
 * @param spot 落点 @param path 现下的点串 @param at 这一头在点串里的号 @param leg 这一头记的腿是什么
 * @param nodes 全图各节点 @param node 刚挪过去的那颗
 * @returns 要不得给 true
 */
const bites = (spot: ActPoint, path: ActPoint[], at: number, nodes: EditNode[], node: EditNode, leg: '竖' | '横' | null, bends: number): boolean => {
    const next = reline(path, at, spot, leg, bends);
    const near = next[at === 0 ? 1 : next.length - 2];
    /* 短腿：落点跟挨着的那个拐点几乎重合——零长的一段，画出来是线上一处毛刺，图也判它不合规 */
    if (near && Math.hypot(spot.x - near.x, spot.y - near.y) < MIN_SEG) return true;
    if (near && nodes.some(one => cutsNode(spot, near, one))) return true;
    return next.some((point, i) => i > 0 && cutsNode(next[i - 1]!, point, node));
};

/**
 * 这一段是不是从这颗节点身上扎过去了：照引擎量「穿框」那把尺子（活动走矩形、菱形走四条棱、圆走圆），
 * 四周先缩进去 1px——落点正贴在自己框边上的那一下不算穿
 * @param from 这一段的一头 @param to 另一头 @param node 这颗节点
 * @returns 扎进去了给 true
 */
const cutsNode = (from: ActPoint, to: ActPoint, node: EditNode): boolean => {
    const box = boxOf(node), hub = { x: node.cx, y: node.cy };
    if (node.kind === 'decision') return segHitsDiamond(from, to, hub, box.w / 2, box.h / 2, 1);
    if (isBoxKind(node.kind)) return segHitsRect(from, to, box, 1);
    return segHitsCircle(from, to, hub, box.w / 2 - 1);
};

/**
 * 拐点跟挨着的两个点串成了一条直线（或者干脆跟挨着的那个点重合）就成了多余的一节：去掉它
 * （落点一挪，整条线常常正好落在同一行/列上）
 * @param path 点串
 * @returns 点串
 */
const unkink = (path: ActPoint[]): ActPoint[] => path.filter((point, at) => {
    if (at === 0 || at === path.length - 1) return true;
    const before = path[at - 1]!, after = path[at + 1]!;
    return !(Math.abs(before.x - point.x) < 1 && Math.abs(point.x - after.x) < 1)
        && !(Math.abs(before.y - point.y) < 1 && Math.abs(point.y - after.y) < 1);
});

/**
 * 一条线只有两个点（没有拐点可对齐），落点跟另一头又对不上——照这条腿原来的走向补一个拐点
 * （竖腿补在落点正对的 y 上）：**横平竖直的线挪完还得横平竖直**，宁可多一个拐也不拉成斜的
 * @param path 点串 @param at 这一头在点串里的号 @param leg 这一头记的腿是什么（斜的就不补）
 * @returns 补过拐点的点串（不用补就原样）
 */
const elbowBack = (path: ActPoint[], at: number, leg: '竖' | '横' | null): ActPoint[] => {
    const land = path[at]!, far = path[at === 0 ? 1 : 0];
    if (path.length > 2 || !leg || !far) return path;
    if (Math.abs(land.x - far.x) < 1 || Math.abs(land.y - far.y) < 1) return path;
    const out = path.map(point => ({ x: point.x, y: point.y }));
    /* 两个点：补在里头那就是正中间——这一头在前在后都是同一个位置，两头的点一个都不许挪 */
    out.splice(1, 0, leg === '竖' ? { x: land.x, y: far.y } : { x: far.x, y: land.y });
    return out;
};

/**
 * 这一头落到 `spot` 上之后这条线长什么样：挨着的那个拐点在垂直轴上对齐、多余的拐点收掉、
 * 两个点的线把缺的拐点补上——量扎不扎人（`bites`）与真接上去（`rehang`）都得照这一份量、这一份接
 * @param path 现下的点串 @param at 这一头在点串里的号 @param spot 新的落点 @param leg 这一头记的腿是什么
 * @param bends 这条线记住的拐点数（0 = 中间那个拐点是现补的，先收掉再重补一遍）
 * @returns 新的点串
 */
const reline = (path: ActPoint[], at: number, spot: ActPoint, leg: '竖' | '横' | null, bends: number): ActPoint[] => {
    /* 记住是"一通到底的两个点"的线，中间那个拐点是线型现补的：**先收掉**，再照当帧的几何重补一遍——
       留着不动的那个拐点，框拖回原处也回不来（两头顶齐了本该又是一通到底） */
    const cut = bends === 0 && path.length > 2;
    const base = cut ? [path[0]!, path[path.length - 1]!] : path;
    /* 收掉之后只剩两头，这一头的号跟着短点串重数——照原来的号接，就接在点串屁股后头变成了"新拐点" */
    const slot = cut && at !== 0 ? 1 : at;
    return unkink(elbowBack(reattach(base, slot, spot, leg), slot, leg));
};

/**
 * 一条线的这一头挂在这颗节点上么：挂着就照它的新位置把这一头重接一遍，另一头原样。
 * 落点挑在 `seatsOf`（第一个不扎人的），多余的拐点由 `unkink` 收掉——**两个点的线不给它补拐点**，
 * 本来就是一通到底的画法，一挪照旧是通到底（照引擎的画法斜过去）
 * @param edge 这条线 @param node 新位置上的那颗节点 @param nodes 全图各节点（含挪过之后的那一颗）
 * @param reset 这一下是真挪（过了拖动阈值）：用户手摆过的落点作废，回到引擎射线
 * @returns 新的一条线（不挂就原样）
 */
const rehang = (edge: EditEdge, node: EditNode, nodes: EditNode[], reset = false): EditEdge => {
    const at = edge.from === node.id ? 0 : edge.to === node.id ? edge.path.length - 1 : -1;
    if (at < 0) return edge;
    const port = at === 0 ? edge.src : edge.dst;

    /* 用户手改过落点（`offset` 真）的那一头：元素一挪就作废，回到引擎原来的画法（射线）；
       这一条腿是斜还是横竖、整条线记的拐点数照旧——线型选择不许被挪框带走 */
    const drop = reset && port.offset;
    const seats = seatsOf(edge, at, port, node, drop);
    /* 挑第一个不扎人的；都扎人（框跟线叠成一团了）就照最该用的那一个落 */
    const spot = seats.find(one => !bites(one, edge.path, at, nodes, node, port.leg, edge.bends)) ?? seats[0]!;
    const path = reline(edge.path, at, spot, port.leg, edge.bends);
    /* 作废过的那一头把引擎这一手记成新的默认（`offset` 假），往后照默认落点跟着框走；
       没作废的**原样带下去**（位置、腿、拐点数都只由用户自己改）：让位让出来的那个落点不许覆盖记的——
       记的一被覆盖，框绕着走一圈回来落点就留在让位那一下的位置上了，"拖出去再拖回来线变样"就是这么来的 */
    const next = drop ? { at: spot, rel: relOf(spot, node), offset: false, leg: port.leg } : port;
    return at === 0 ? { ...edge, path, src: next } : { ...edge, path, dst: next };
};

/**
 * 照一条新的点串重认两头的落点、`offset` **与线型**（腿 + 拐点数）：换线型是用户自己改线，收拾形状时落点
 * 会被挪正过、腿也可能从斜的改判成横平竖直，这几个标记都得跟着新点串重新认一遍
 * @param model 模型 @param edge 这条线 @param path 新的点串
 * @returns 两头的落点与线型
 */
const portsOf = (model: EditModel, edge: EditEdge, path: ActPoint[]): { src: EditPort; dst: EditPort; bends: number } => {
    const from = model.nodes.find(node => node.id === edge.from), to = model.nodes.find(node => node.id === edge.to);
    const tail = path[path.length - 1]!;
    return {
        bends: path.length - 2,
        src: { at: path[0]!, rel: from ? relOf(path[0]!, from) : { x: 0, y: 0 },
            offset: from ? offsetOf(from, path, 0) : false, leg: legOf(path, 0) },
        dst: { at: tail, rel: to ? relOf(tail, to) : { x: 0, y: 0 },
            offset: to ? offsetOf(to, path, path.length - 1) : false, leg: legOf(path, path.length - 1) },
    };
};

/**
 * 换掉一条线的点串（与两头的落点）：没给两头就照新点串重认一遍
 * @param model 模型 @param id 哪条线 @param path 新的点串 @param ports 两头的落点（不给就现认）
 * @returns 新模型
 */
const replaceEdge = (model: EditModel, id: number, path: ActPoint[], ports?: { src: EditPort; dst: EditPort }): EditModel => ({
    ...model,
    edges: model.edges.map(edge => edge.id === id ? { ...edge, path, ...(ports ?? portsOf(model, edge, path)) } : edge),
});

/** @param path 点串 @returns 每一段都横平竖直给 true（曼哈顿走法的判据） */
const isOrthogonal = (path: ActPoint[]): boolean =>
    path.every((point, i) => i === 0
        || Math.abs(point.x - path[i - 1]!.x) < 0.5 || Math.abs(point.y - path[i - 1]!.y) < 0.5);

/**
 * 一条线按方案重走一遍：**拐点数不保留，只保留方案**——斜线方案（0 拐）拉成两点的直弦，
 * 曼哈顿方案交给引擎重排（1~2 拐）。**动过的元素那一头**回默认锚点（朝另一头打射线，
 * 另一头也动过就朝它的中心），**没动的元素那一头**保留用户手摆的落点，只把腿的走向重认
 * @param model 模型（节点已在新位置） @param edge 这条线（一头的落点已经重接过）
 * @param moved 动过的节点 id @param router 当前画布的走线器
 * @returns 新的一条线
 */
const rerouteEdge = (model: EditModel, edge: EditEdge, moved: Set<string>,
    router: ObstacleRouter): EditEdge => {
    const from = model.nodes.find(one => one.id === edge.from), to = model.nodes.find(one => one.id === edge.to);
    if (!from || !to) return edge;
    const tail = edge.path[edge.path.length - 1]!;
    const fromMoved = moved.has(from.id), toMoved = moved.has(to.id);
    const start = fromMoved ? rayAt(from, toMoved ? { x: to.cx, y: to.cy } : tail) : edge.path[0]!;
    const end = toMoved ? rayAt(to, fromMoved ? { x: from.cx, y: from.cy } : edge.path[0]!) : tail;
    /* 方案按（重接之后）记的那些认，不拿现下几何反推：拖到半路正好对齐也还是斜线方案 */
    const slant = edge.bends === 0 && (edge.src.leg === null || edge.dst.leg === null);
    /* 曼哈顿一条合规走法都排不出来时 `pickManhattan` 会退回直弦——那一弦是斜的，
       方案就变了；宁可留重接好的那条（还是横平竖直，只是腿短） */
    const picked = slant ? [start, end] : pickManhattan(router, edge.id, start, end);
    if (!picked) return edge;
    if (!slant && !isOrthogonal(picked)) return { ...edge, bends: edge.path.length - 2 };
    const head = picked[0]!, last = picked[picked.length - 1]!;
    /* 斜线方案的两头一律记成斜的（哪怕这一帧正好跟另一颗对齐）——否则会被误认成曼哈顿 */
    const src: EditPort = fromMoved
        ? { at: head, rel: relOf(head, from), offset: false, leg: slant ? null : legOf(picked, 0) }
        : { ...edge.src, at: head, leg: slant ? null : legOf(picked, 0) };
    const dst: EditPort = toMoved
        ? { at: last, rel: relOf(last, to), offset: false, leg: slant ? null : legOf(picked, picked.length - 1) }
        : { ...edge.dst, at: last, leg: slant ? null : legOf(picked, picked.length - 1) };
    return { ...edge, path: picked, src, dst, bends: picked.length - 2 };
};

/**
 * 拖一颗节点：它挪到新中心，挂在它身上那几条线**只重接这一头**（用户拍板）；
 * 横着拖过道界就改记到新泳道（节点上的 `lane` 本来就是按中心归道的）
 * @param model 模型 @param id 哪颗 @param cx 新中心 x @param cy 新中心 y
 * @param reset 真拖（过了拖动阈值）：用户手摆过的落点作废，整条线按方案重走
 * @returns 新模型
 */
export function moveNode(model: EditModel, id: string, cx: number, cy: number, reset = false): EditModel {
    const was = model.nodes.find(node => node.id === id);
    if (!was) return model;
    const node = { ...was, cx, cy, lane: laneAt(model.lanes, cx) };
    const nodes = model.nodes.map(one => one.id === id ? node : one);
    const placed = { ...model, nodes };
    /* 没过阈值：照旧只重接这一头 */
    if (!reset) return { ...placed, edges: model.edges.map(edge => rehang(edge, node, nodes)) };

    /* 真拖走：先把手摆的落点作废、重接这一头，再按方案把挂在它身上的线整条重走（拐点数不保留） */
    const rehung = model.edges.map(edge => rehang(edge, node, nodes, true));
    const provisional = { ...placed, edges: rehung };
    const router = routerOf(provisional);
    const moved = new Set([node.id]);
    return {
        ...provisional,
        edges: rehung.map(edge => edge.from === node.id || edge.to === node.id
            ? rerouteEdge(provisional, edge, moved, router)
            : edge),
    };
}

/** @param model 模型 @param id 哪颗节点 @param text 新文字（空的当作没改） @returns 新模型 */
export function renameNode(model: EditModel, id: string, text: string): EditModel {
    const body = text.trim();
    return body ? { ...model, nodes: model.nodes.map(node => node.id === id ? { ...node, text: body } : node) } : model;
}

/** @param model 模型 @param id 哪条泳道 @param name 新道名（空的当作没改） @returns 新模型 */
export function renameLane(model: EditModel, id: string, name: string): EditModel {
    const body = name.trim();
    return body ? { ...model, lanes: model.lanes.map(lane => lane.id === id ? { ...lane, name: body } : lane) } : model;
}

/** @param model 模型 @param id 哪条线 @param label 新的分支文字（允许清空——不是每条线都挂着字）
 *  @returns 新模型；**清空时连 `shift` 一起清掉**（没有字就没有偏移，否则存盘重开读不回它） */
export function renameEdge(model: EditModel, id: number, label: string): EditModel {
    const body = label.trim();
    return { ...model,
        edges: model.edges.map(edge => edge.id === id ? { ...edge, label: body, shift: body ? edge.shift : null } : edge) };
}

/**
 * 把一条线反过来：起点与终点对调，点串倒着走，两头的腿跟着换
 * @param model 模型 @param id 哪条线
 * @returns 新模型（线上那行字与偏移原样留着）
 */
export function reverseEdge(model: EditModel, id: number): EditModel {
    const edge = model.edges.find(one => one.id === id);
    if (!edge) return model;
    return { ...model, edges: model.edges.map(one => one.id === id
        ? { ...one, from: one.to, to: one.from, path: [...one.path].reverse(), src: one.dst, dst: one.src } : one) };
}

/** @param model 模型 @param text 新的图名（空的当作没改） @returns 新模型；那颗字仍交给 applyDiagramTitle 画 */
export function renameTitle(model: EditModel, text: string): EditModel {
    const body = text.trim();
    return body ? { ...model, title: body } : model;
}

/**
 * 拖图名：锚点位置记进模型（存盘后还在），文字本身不动
 * @param model 模型 @param x 新锚点 x（text-anchor=middle 的那一点） @param y 新基线 y
 * @returns 新模型
 */
export function moveTitle(model: EditModel, x: number, y: number): EditModel {
    return { ...model, titleAt: { x: round(x), y: round(y) } };
}

/**
 * 把指针投影到这颗节点的框边上：活动框取最近的那条边、**菱形沿那四条棱滑**（用户定的：
 * 手拖的时候不局限在四个顶点，引擎自己画仍然只落顶点，见第 2 条）、圆取圆周上正对着的那一点
 * @param node 这颗节点 @param at 指针位置
 * @returns 框边上的落点
 */
export function portOn(node: EditNode, at: ActPoint): ActPoint {
    const box = sizeOf(node), hw = box.w / 2, hh = box.h / 2;
    const dx = at.x - node.cx, dy = at.y - node.cy;
    /* 菱形：从中心朝指针射出去，扎在哪条棱（`|x|/hw + |y|/hh = 1`）上就是哪儿 */
    if (node.kind === 'decision') {
        if (Math.hypot(dx, dy) < 0.5) return { x: node.cx + hw, y: node.cy };   // 指针正压在中心上：方向无从谈起，退回右顶点
        const reach = 1 / Math.max(Math.abs(dx) / hw + Math.abs(dy) / hh, 1e-9);
        return { x: node.cx + dx * reach, y: node.cy + dy * reach };
    }
    if (!isBoxKind(node.kind)) {
        const run = Math.hypot(dx, dy) || 1;
        return { x: node.cx + dx / run * hw, y: node.cy + dy / run * hh };
    }
    /* 活动框：先夹到框里（就是最近点）；指针本来就在框内，就往最近的那条边推出去 */
    const x = Math.max(-hw, Math.min(hw, dx)), y = Math.max(-hh, Math.min(hh, dy));
    if (x !== dx || y !== dy) return { x: node.cx + x, y: node.cy + y };
    const gaps = [dx + hw, hw - dx, dy + hh, hh - dy];
    const near = gaps.indexOf(Math.min(...gaps));
    if (near === 0) return { x: node.cx - hw, y: at.y };
    if (near === 1) return { x: node.cx + hw, y: at.y };
    return near === 2 ? { x: at.x, y: node.cy - hh } : { x: at.x, y: node.cy + hh };
}

/** 贴边的容差：指针正好压在形状的边界上也算「框外」——热区本来就长在那条边界上 */
const EDGE_SLACK = 0.75;

/**
 * 指针在不在形状**外**：连接点热区要的是框外那一圈，贴着边拖才改得了落点。
 * 量的是**形状本身**、不是外接框——菱形的棱是斜的，棱中段明明落在框里头，
 * 拿框量的话那一段落点拖过去就再也抓不着了（第 2 条那一档放开之后必然碰上）
 * @param node 这颗节点 @param at 指针位置
 * @returns 在形状外给 true
 */
export const outsideOf = (node: EditNode, at: ActPoint): boolean => {
    const box = sizeOf(node), hw = box.w / 2, hh = box.h / 2;
    const dx = Math.abs(at.x - node.cx), dy = Math.abs(at.y - node.cy);
    if (node.kind === 'decision') return dx / (hw + EDGE_SLACK) + dy / (hh + EDGE_SLACK) > 1;
    if (isBoxKind(node.kind)) return dx > hw + EDGE_SLACK || dy > hh + EDGE_SLACK;
    return Math.hypot(dx, dy) > hw + EDGE_SLACK;
};

/**
 * 指针在不在这一头那块**箭尖三角**里：尖钉在落点上、朝腿的那一头（离框而去）张开。
 * 三角有 HEAD.len 长，只认落点那 6px 的半圆的话，箭头的大半截是白画的（用户定的热区）
 * @param edge 这条线 @param end 哪一头 @param at 指针位置
 * @returns 在三角里给 true
 */
const inHeadOf = (edge: EditEdge, end: 'src' | 'dst', at: ActPoint): boolean => {
    const tip = edge.path[end === 'src' ? 0 : edge.path.length - 1]!;
    const near = edge.path[end === 'src' ? 1 : edge.path.length - 2];
    const run = near ? Math.hypot(near.x - tip.x, near.y - tip.y) : 0;
    if (run < 0.5) return false;
    const along = ((at.x - tip.x) * (near!.x - tip.x) + (at.y - tip.y) * (near!.y - tip.y)) / run;
    const side = ((at.x - tip.x) * (near!.y - tip.y) - (at.y - tip.y) * (near!.x - tip.x)) / run;
    return along >= 0 && along <= HEAD.len && Math.abs(side) <= HEAD.half * (along / HEAD.len);
};

/**
 * 指针抓着哪个连接点：离某个落点 ≤ PORT_HALO、**或**落在那块箭尖三角里，且**都在框外**才算
 * （用户定的那条热区）。**两头一样**——终点那头画着那支三角，起点那头的热区照同一块来
 * @param model 模型 @param at 指针位置
 * @returns 抓着的那条线与哪一头；没抓着给 null
 */
export function portUnder(model: EditModel, at: ActPoint): { id: number; end: 'src' | 'dst' } | null {
    let best: { id: number; end: 'src' | 'dst' } | null = null, bestGap = Infinity;
    for (const edge of model.edges) for (const end of ['src', 'dst'] as const) {
        const tip = edge.path[end === 'src' ? 0 : edge.path.length - 1]!;
        const gap = Math.hypot(tip.x - at.x, tip.y - at.y);
        if (gap > PORT_HALO && !inHeadOf(edge, end, at)) continue;
        const node = model.nodes.find(one => one.id === (end === 'src' ? edge.from : edge.to));
        if (!node || !outsideOf(node, at) || gap >= bestGap) continue;
        bestGap = gap;
        best = { id: edge.id, end };
    }
    return best;
}

/**
 * 指针底下是哪条线：够得着的里头取最近的那条。**按几何找、不按元素找**——引擎画的线只有 1px 宽，
 * 照元素命中得正正打在那道细线上，5px 的余量全白留（用户定的：点在不是连接点的线上就出那两颗按钮）
 * @param model 模型 @param at 指针位置
 * @returns 那条线的号；一条都够不着给 null
 */
export function edgeUnder(model: EditModel, at: ActPoint): number | null {
    let best: number | null = null, bestGap = LINE_SLOP;
    for (const edge of model.edges) {
        const arc = arcOn(edge.path, at);
        if (!arc || arc.gap > bestGap) continue;
        bestGap = arc.gap;
        best = edge.id;
    }
    return best;
}

/**
 * 拖连接点：落点就贴在框边上（`portOn`），拖完记 `offset`——用户手拖过的从此算「故意摆的」，
 * 往后挪框时原样跟着走（用户定的）
 * @param model 模型 @param id 哪条线 @param end 哪一头 @param at 指针在画布上的位置
 * @returns 新模型
 */
export function dragPort(model: EditModel, id: number, end: 'src' | 'dst', at: ActPoint): EditModel {
    const edge = model.edges.find(one => one.id === id);
    const node = edge && model.nodes.find(one => one.id === (end === 'src' ? edge.from : edge.to));
    if (!edge || !node) return model;
    const spot = portOn(node, at), mark = edge.path.length - 1, head = end === 'src' ? 0 : mark;
    /* 拖完这一头是什么腿得重认一次：用户亲手把落点摆到了新位置，线型该跟着落点走 */
    const path = reattach(edge.path, head, spot, end === 'src' ? edge.src.leg : edge.dst.leg);
    return replaceEdge(model, id, path,
        { src: end === 'src' ? { at: spot, rel: relOf(spot, node), offset: true, leg: legOf(path, 0) } : edge.src,
            dst: end === 'dst' ? { at: spot, rel: relOf(spot, node), offset: true, leg: legOf(path, path.length - 1) } : edge.dst });
}

/**
 * 拖那条线上的分支文字：记下它相对引擎落点的一段偏移，往后挪节点、换线型那行字都跟着自己这条线走。
 * **收的是绝对值**（按下那一刻的偏移 + 位移，与 `moveNode` 同形）——内部绝不读旧 `shift` 再叠加，
 * 读了就会每拍累加、字越拖越超前；拖回引擎原位 `LABEL_SNAP` 之内就当没拖过（偏移归零）
 * @param model 模型 @param id 哪条线 @param x 新偏移 x @param y 新偏移 y
 * @returns 新模型
 */
export function moveLabel(model: EditModel, id: number, x: number, y: number): EditModel {
    const shift = Math.hypot(x, y) <= LABEL_SNAP ? null : { x: round(x), y: round(y) };
    return { ...model, edges: model.edges.map(edge => edge.id === id ? { ...edge, shift } : edge) };
}

/* ---------- 换线型：拿引擎那把尺子挑 ---------- */

/** 从已画好的边恢复一次手改所需的避障快照。 */
function routerOf(model: EditModel): ObstacleRouter {
    const nodes = model.nodes.map(node => ({ ...node, box: boxOf(node), center: { x: node.cx, y: node.cy } }));
    return ObstacleRouter.fromExisting(nodes, model.edges);
}

/** 走线器选路径，手改层保留用户拖过的端口并对齐相邻拐点。 */
function pickManhattan(router: ObstacleRouter, id: number, start: ActPoint, end: ActPoint): ActPoint[] | null {
    const path = router.manhattan(id, start, end);
    if (!path) return null;
    return reattach(reattach(path, 0, start, legOf(path, 0)), path.length - 1, end, legOf(path, path.length - 1));
}

/**
 * 删掉一条线（线上那颗删除钮）：只把它从账上划掉，两头的节点一根汗毛不动
 * @param model 模型 @param id 哪条线
 * @returns 新模型
 */
export function dropEdge(model: EditModel, id: number): EditModel {
    return { ...model, edges: model.edges.filter(edge => edge.id !== id) };
}

/**
 * 删掉一颗节点（它右上角那颗删除钮）：**挂在它身上的线一起划掉**（用户定的：活动和它的连接线一起删），
 * 其余的线连号带点串原样留着
 * @param model 模型 @param id 哪颗
 * @returns 新模型
 */
export function dropNode(model: EditModel, id: string): EditModel {
    return { ...model,
        nodes: model.nodes.filter(node => node.id !== id),
        edges: model.edges.filter(edge => edge.from !== id && edge.to !== id) };
}

/**
 * 删掉一条泳道：道里的节点与挂在它们身上的线一起划掉，右边那几条整条左移补上空档（道里的节点跟着走）
 * @param model 模型 @param id 哪条道
 * @returns 新模型；号对不上就原样
 */
export function dropLane(model: EditModel, id: string): EditModel {
    const at = model.lanes.findIndex(lane => lane.id === id);
    if (at < 0) return model;
    const gone = model.lanes[at]!;
    const right = new Set(model.lanes.slice(at + 1).map(lane => lane.id));
    const stay = model.nodes.filter(node => node.lane !== id);
    const kept = new Set(stay.map(node => node.id));
    const base: EditModel = {
        ...model,
        lanes: model.lanes.filter(lane => lane.id !== id).map(lane => right.has(lane.id) ? { ...lane, x: lane.x - gone.w } : lane),
        nodes: stay,
        edges: model.edges.filter(edge => kept.has(edge.from) && kept.has(edge.to)),
    };
    const moved = stay.reduce((next, node) =>
        right.has(node.lane) ? moveNode(next, node.id, node.cx - gone.w, node.cy) : next, base);
    return { ...moved, width: Math.max(moved.width - gone.w, spanOf(moved)) };
}

/* ---------- 加：元素与连线 ---------- */

/** @param ids 已用的节点 id @returns 第一个没被占的 `n<序号>` */
const freshNodeId = (ids: string[]): string => {
    const used = new Set(ids);
    let i = 1;
    while (used.has(`n${i}`)) i++;
    return `n${i}`;
};

/** @param lanes 泳道 @param x 画布横坐标 @returns 这条横坐标落在那条泳道里；都不含就取最近的一条；没有泳道给空串 */
const laneAt = (lanes: EditLane[], x: number): string => {
    if (lanes.length === 0) return '';
    const inside = lanes.find(lane => x >= lane.x && x <= lane.x + lane.w);
    if (inside) return inside.id;
    return lanes.reduce((best, lane) =>
        Math.abs(lane.x + lane.w / 2 - x) < Math.abs(best.x + best.w / 2 - x) ? lane : best).id;
};

/**
 * 往画布上加一颗节点：位置夹进画布，图放不下就往右/往下长一截，落在哪条泳道就记哪条
 * @param model 模型 @param kind 形状 @param cx 点击处的中心 x @param cy 点击处的中心 y
 * @param text 默认文字（活动框/流程框带字，起止圆与分叉条不给）
 * @returns 新模型
 */
export function addNode(model: EditModel, kind: ActKind, cx: number, cy: number, text = ''): EditModel {
    const draft: EditNode = { id: freshNodeId(model.nodes.map(node => node.id)), kind, text, lane: laneAt(model.lanes, cx), cx, cy };
    const size = sizeOf(draft);
    const x = Math.max(size.w / 2 + 12, cx), y = Math.max(size.h / 2 + LANE_TAB + 8, cy);
    return {
        ...model,
        nodes: [...model.nodes, { ...draft, cx: x, cy: y }],
        width: Math.max(model.width, x + size.w / 2 + PAD),
        height: Math.max(model.height, y + size.h / 2 + ROW_PAD),
    };
}

/**
 * 两颗节点之间加一条线：两头的落点照「中心→对方中心」打在框边上，
 * 走法先借引擎那把尺子挑一条横平竖直的，挑不出来就退回直弦
 * @param model 模型 @param fromId 起点 @param toId 终点
 * @returns 新模型；两头不对、同一颗、或同向已经有一条就原样返回
 */
export function addEdge(model: EditModel, fromId: string, toId: string): EditModel {
    const from = model.nodes.find(node => node.id === fromId), to = model.nodes.find(node => node.id === toId);
    if (!from || !to || fromId === toId) return model;
    if (model.edges.some(edge => edge.from === fromId && edge.to === toId)) return model;
    const id = model.edges.reduce((max, edge) => Math.max(max, edge.id), 0) + 1;
    const start = portOn(from, { x: to.cx, y: to.cy }), end = portOn(to, { x: from.cx, y: from.cy });
    const draft: EditEdge = {
        id, from: fromId, to: toId, label: '', path: [start, end], shift: null, bends: 0,
        src: { at: start, rel: relOf(start, from), offset: false, leg: null },
        dst: { at: end, rel: relOf(end, to), offset: false, leg: null },
    };
    /* 先把这条线塞进一张临时画布：走线器要跟全图的线、框、落点一起量，挑出来的走法才不扎人 */
    const provisional = { ...model, edges: [...model.edges, draft] };
    const path = pickManhattan(routerOf(provisional), id, start, end) ?? [start, end];
    return { ...model, edges: [...model.edges, { ...draft, path, ...portsOf(provisional, draft, path) }] };
}

/**
 * 换线型：斜线 ↔ 曼哈顿。曼哈顿 → 斜线只有一根直弦（两个点），没得挑；
 * 斜线 → 曼哈顿走 `pickManhattan`——挑出来的那条跟引擎自己会画的一样规整
 * @param model 模型 @param id 哪条线
 * @returns 新模型
 */
export function toggleEdge(model: EditModel, id: number): EditModel {
    const edge = model.edges.find(one => one.id === id);
    if (!edge) return model;
    const start = edge.path[0]!, end = edge.path[edge.path.length - 1]!;
    if (!slantOf(edge.path)) return replaceEdge(model, id, [{ x: start.x, y: start.y }, { x: end.x, y: end.y }]);
    const path = pickManhattan(routerOf(model), id, start, end);
    return path ? replaceEdge(model, id, path) : model;
}

/* ---------- 泳道：加、调宽、调高、换位 ---------- */

/**
 * 加一条泳道：排在最后一条右边；原本不归任何道的节点（无泳道图、或道已被删光）一并收进新道
 * @param model 模型
 * @returns 新模型；画布宽度跟着长到新道右缘
 */
export function addLane(model: EditModel): EditModel {
    const used = new Set(model.lanes.map(lane => lane.id));
    let n = model.lanes.length + 1;
    while (used.has(`lane${n}`)) n++;
    const id = `lane${n}`;
    const names = new Set(model.lanes.map(lane => lane.name));
    let label = `泳道${n}`;
    while (names.has(label)) label += '·';
    const last = model.lanes[model.lanes.length - 1];
    const x = last ? last.x + last.w : 0;
    const w = Math.max(LANE.minW, last ? Math.min(last.w, 220) : Math.min(220, Math.max(LANE.minW, spanOf(model) - PAD)));
    const known = new Set(model.lanes.map(lane => lane.id));
    return {
        ...model,
        lanes: [...model.lanes, { id, name: label, x, w }],
        nodes: model.nodes.map(node => known.has(node.lane) ? node : { ...node, lane: id }),
        width: Math.max(model.width, x + w + PAD),
    };
}

/**
 * 拖泳道右边界加宽：本道宽 +Δ，**右边那几条一起右移 Δ**，道内元素保持自己在道里的位置（用户拍板）。
 * 道内的节点因此不动、右边那几条里的节点跟着 +Δ——挪节点仍走 moveNode，挂在它身上那几条线才跟着重接
 * @param model 模型 @param id 哪条道 @param delta 加宽多少（负数是收窄）
 * @returns 新模型
 */
export function resizeLane(model: EditModel, id: string, delta: number): EditModel {
    const at = model.lanes.findIndex(lane => lane.id === id);
    if (at < 0) return model;
    const wide = Math.max(LANE.minW, model.lanes[at]!.w + delta);
    const moved = wide - model.lanes[at]!.w;
    if (!moved) return model;
    const lanes = model.lanes.map((lane, i) => i === at ? { ...lane, w: wide } : i > at ? { ...lane, x: lane.x + moved } : lane);
    const shifted = new Set(model.lanes.slice(at + 1).map(lane => lane.id));
    const grown = { ...model, lanes, width: model.width + moved };
    /* 画布跟着长，但收窄时不许收到道外面去 */
    return model.nodes.reduce((next, node) =>
        shifted.has(node.lane) ? moveNode(next, node.id, node.cx + moved, node.cy) : next,
    { ...grown, width: Math.max(grown.width, spanOf(grown)) });
}

/**
 * 拖泳道**左边界**调宽：**右边界钉住**，左沿向左让出 Δ（负数是收窄），其余道与节点一个不动。
 * 最左那条道左边没有别的道，宽度就靠这一手调；左沿可以越到负坐标去，取景框与存盘裁剪都照内容算
 * @param model 模型 @param id 哪条道 @param delta 加宽多少（负数是收窄）
 * @returns 新模型
 */
export function resizeLaneLeft(model: EditModel, id: string, delta: number): EditModel {
    const at = model.lanes.findIndex(lane => lane.id === id);
    if (at < 0) return model;
    const wide = Math.max(LANE.minW, model.lanes[at]!.w + delta);
    const moved = wide - model.lanes[at]!.w;
    if (!moved) return model;
    return { ...model, lanes: model.lanes.map((lane, i) =>
        i === at ? { ...lane, x: lane.x - moved, w: wide } : lane) };
}

/**
 * 拖底边界调高：几条泳道一起长（用户定的「高度要一起变」），元素原地不动
 * @param model 模型 @param delta 加高多少（负数是压矮，压不到内容上）
 * @returns 新模型
 */
export function resizeHeight(model: EditModel, delta: number): EditModel {
    return { ...model, height: Math.max(floorOf(model.nodes), round(model.height + delta)) };
}

/** @param model 模型 @param id 被拖的道 @param left 它眼下的左沿 @returns 重排后的道序：宽度照旧，从第一条道的左沿起挨着排 */
const laneOrder = (model: EditModel, id: string, left: number): EditLane[] => {
    const dragged = model.lanes.find(one => one.id === id);
    if (!dragged) return model.lanes;
    const others = model.lanes.filter(one => one.id !== id);
    const center = left + dragged.w / 2;
    const at = others.filter(one => one.x + one.w / 2 < center).length;
    const order = [...others.slice(0, at), dragged, ...others.slice(at)];
    let x = model.lanes[0]?.x ?? 0;
    return order.map(one => { const placed = { ...one, x }; x += one.w; return placed; });
};

/**
 * @param model 模型 @param id 被拖的道 @param left 它眼下的左沿
 * @returns 落定后它的左沿——屏幕上那根长竖虚线画在这儿
 */
export function laneDropX(model: EditModel, id: string, left: number): number {
    return laneOrder(model, id, left).find(one => one.id === id)?.x ?? left;
}

/**
 * 一组节点整组平移：位置与它们身上的线一起走，**归属的道不动**
 * （拖道预览时道正叠在别人身上，照 x 反认会认错道）
 * @param model 模型 @param dxOf 每条道里的节点该挪多少
 * @returns 新模型
 */
const shiftNodes = (model: EditModel, dxOf: Map<string, number>): EditModel =>
    model.nodes.reduce((out, node) => {
        const dx = dxOf.get(node.lane);
        if (!dx) return out;
        const moved = { ...node, cx: node.cx + dx };
        const nodes = out.nodes.map(one => one.id === node.id ? moved : one);
        return { ...out, nodes, edges: out.edges.map(edge => rehang(edge, moved, nodes)) };
    }, model);

/**
 * 拖泳道时的预览：道与道里的节点一起平移，节点在道里的相对位置不变
 * @param model 模型 @param id 哪条道 @param dx 横向位移
 * @returns 新模型；线照节点重接
 */
export function slideLane(model: EditModel, id: string, dx: number): EditModel {
    if (!dx || !model.lanes.some(one => one.id === id)) return model;
    const lanes = model.lanes.map(one => one.id === id ? { ...one, x: one.x + dx } : one);
    return shiftNodes({ ...model, lanes }, new Map([[id, dx]]));
}

/**
 * 松手落定：各道按新次序挨着排，道里的节点跟着自己的道走（相对位置不变）；
 * 随后**整张图重新走线**——每条线按方案重排，动过的元素那头回默认锚点，没动的那头留住用户手摆的落点
 * @param model 模型（按下前那份） @param id 哪条道 @param dx 拖了多少
 * @returns 新模型；次序没变给原样
 */
export function reorderLane(model: EditModel, id: string, dx: number): EditModel {
    const lane = model.lanes.find(one => one.id === id);
    if (!lane) return model;
    const placed = laneOrder(model, id, lane.x + dx);
    if (placed.every((one, i) => one.id === model.lanes[i]!.id)) return model;
    const dxOf = new Map(placed.map(one => [one.id, one.x - model.lanes.find(was => was.id === one.id)!.x]));
    const shifted = shiftNodes({ ...model, lanes: placed }, dxOf);
    const moved = new Set(model.nodes.filter(node => (dxOf.get(node.lane) ?? 0) !== 0).map(node => node.id));
    if (moved.size === 0) return shifted;
    const router = routerOf(shifted);
    return {
        ...shifted,
        edges: shifted.edges.map(edge => rerouteEdge(shifted, edge, moved, router)),
    };
}

/* ---------- 几何小工具：线上那两颗按钮、判定线型 ---------- */

/** 这是一根纯粹的斜线么：两个点，又不横也不竖（跟 routing 的 skew 同一条判据） */
export const slantOf = (path: ActPoint[]): boolean => path.length === 2
    && Math.abs(path[0]!.x - path[1]!.x) > 1 && Math.abs(path[0]!.y - path[1]!.y) > 1;

/**
 * 指针落在一条线的哪个位置：投影到折线上的**弧长**、离线多远、整条多长
 * （线上那两颗按钮要「投影在中段、离线又够近」才出，见 EDGE_SKIP）
 * @param path 点串 @param at 指针位置
 * @returns 弧长、垂距、总长；点串不成线时给 null
 */
export function arcOn(path: ActPoint[], at: ActPoint): { arc: number; gap: number; total: number } | null {
    let run = 0, bestArc = 0, bestGap = Infinity;
    for (let i = 1; i < path.length; i++) {
        const a = path[i - 1]!, b = path[i]!;
        const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy);
        if (len < 0.01) continue;
        const t = Math.max(0, Math.min(1, ((at.x - a.x) * dx + (at.y - a.y) * dy) / (len * len)));
        const gap = Math.hypot(a.x + dx * t - at.x, a.y + dy * t - at.y);
        if (gap < bestGap) { bestGap = gap; bestArc = run + len * t; }
        run += len;
    }
    return Number.isFinite(bestGap) ? { arc: bestArc, gap: bestGap, total: run } : null;
}

/**
 * 一条线的**弧长中点**与那一点的切向：线上那两颗按钮就摆在这儿，沿切向两侧分开摆
 * @param path 点串
 * @returns 中点与单位切向；点串不成线时给 null
 */
export function midOf(path: ActPoint[]): { at: ActPoint; ux: number; uy: number } | null {
    const legs: { from: ActPoint; to: ActPoint; len: number }[] = [];
    let total = 0;
    for (let i = 1; i < path.length; i++) {
        const len = Math.hypot(path[i]!.x - path[i - 1]!.x, path[i]!.y - path[i - 1]!.y);
        if (len < 0.01) continue;
        legs.push({ from: path[i - 1]!, to: path[i]!, len });
        total += len;
    }
    let half = total / 2;
    for (const leg of legs) {
        if (half > leg.len) { half -= leg.len; continue; }
        const t = half / leg.len;
        return {
            at: { x: leg.from.x + (leg.to.x - leg.from.x) * t, y: leg.from.y + (leg.to.y - leg.from.y) * t },
            ux: (leg.to.x - leg.from.x) / leg.len, uy: (leg.to.y - leg.from.y) / leg.len,
        };
    }
    return null;
}
