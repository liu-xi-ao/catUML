/*
 * 手改用例图：拿成品 SVG 当原型——从中抽出节点与连线成为可编辑模型，
 * 拖动节点后按同一套视觉语言（火柴人/渐变椭圆/中心连线/贴线标签）重画整张图。
 *
 * 纯逻辑放这里、组件只管接线——仓里的约定是不给 React 组件写测试，逻辑抽出来才测得到。
 * 样式各引各的图种配置：用例那几个节点穿 diagramStyles/usecase.ts 那身、ER 节点穿 er.ts 那身，不互借；
 * 火柴人路径这类几何仍与 constants.ts 各留一份、注释互指；
 * 转义只此一份（svgEscape.ts）——类图那份手改也拼 SVG，两处各留一份迟早漂。
 */
import { esc } from '../svgEscape.ts';
import { ellipseHeadAt, USECASE_ACTOR_GEN, USECASE_ACTOR_MASK, USECASE_ACTOR_STYLE, USECASE_ELLIPSE_RATIO, USECASE_FRAME, USECASE_GRADIENT, USECASE_GRADIENT_EL, USECASE_LABEL, USECASE_STROKE } from '../diagramStyles/usecase.ts';
import { ER_GRADIENT, ER_GRADIENT_EL, ER_REL_BORDER, ER_REL_GRADIENT, ER_REL_GRADIENT_DEF, ER_STROKE } from '../diagramStyles/er.ts';
/* 取景框（画布上的窗口四至）：与类图手改同一份定义 */
export type { CanvasView } from './classEditor.ts';
import type { CanvasView } from './classEditor.ts';

/** 单个节点：id 是节点在产物里的名字（如 ucView），x/y 是画布中心。title 是特例：图名那颗字，只有文字没有形状。
 *  ER 图也走这一套：entity 实体矩形、relation 关系菱形（属性椭圆与用例同档，就归 usecase 那档） */
export type ManualNode = { id: string; label: string; kind: 'actor' | 'usecase' | 'entity' | 'relation' | 'title'; x: number; y: number };
/**
 * 一条连线：a=起点（泛化时是子）、b=终点（泛化时是父）。
 * kind 三态：assoc 关联（实线无箭头）、dashed 依赖（«include»/«extend»，虚线实心箭头）、
 * generalize 泛化（实线空心三角，箭头指父）
 */
export type ManualEdge = { a: string; b: string; label: string; kind: 'assoc' | 'dashed' | 'generalize' };
/** 一张可手改的图。标题就是 nodes 里 kind='title' 的那颗（id 固定，见 TITLE_ID），可拖可双击改。
 *  bands = 这张图出自「边框型」：重画沿用它那套紧凑椭圆并补回外框，尺寸口径不跟着力导向走 */
export type ManualDiagram = { nodes: ManualNode[]; edges: ManualEdge[]; bands?: boolean };

/** 标题那颗字的节点 id：抽取时按它发、改图名时按它找（模型里只此一颗，id 不必另存） */
export const TITLE_ID = '__title__';

/** 与 constants.ts 的同名常量必须一致（import type 引不来值，各留一份、注释互指——PIN_MAX_BYTES 先例） */
export const STICK_PATH = 'M 0 -13 V 8 M -17 -5 H 17 M 0 8 L -15 28 M 0 8 L 15 28 '
    + 'M 0 -13 A 11 11 0 0 1 0 -35 A 11 11 0 0 1 0 -13 Z';
/** 样式全从两份图种配置里取：用例那几个节点穿用例图那身，ER 节点穿 ER 那身，互不借用 */
export const MASK = USECASE_ACTOR_MASK;
export const LABEL_DROP = USECASE_LABEL.drop;
export const GRAD = USECASE_GRADIENT;
export const UC_STROKE = USECASE_STROKE;
export const UC_RATIO = USECASE_ELLIPSE_RATIO;
const relGrad = ER_REL_GRADIENT;
const REL_BORDER = ER_REL_BORDER;
/**
 * 椭圆宽的尺子：真量最长一行的字宽（15px 宋体），rx = 字宽/2 + 边距、下限兜底。
 * 边距与下限照**渲染管线**校准（旧版渲染器量它自己的字再加内边距）——同一批真图上
 * 6 字标签 rx≈93、8 字≈97，这两档把 93/38 定下来；估宽的旧法（一字 9px）差出 40%，椭圆明显瘦
 */
const UC_RX_PAD = 38, UC_RX_FLOOR = 93;
/** 用例与连线标签的字体族：与渲染管线同一族宋体（那儿是 withUsecaseRules 的规则表管的），
   量宽与画字必须共守同一份，量出来的宽才等于画出来的宽 */
export const UC_FONT = 'SimSun,"宋体",serif';

/** 量字的画布：只建一次，之后换字体串重复用（与活动图引擎 textWidth 同一套） */
let measure: CanvasRenderingContext2D | null | undefined;

/**
 * 一行字真画出来有多宽（15px 宋体）
 * @param text 那一行字
 * @returns 宽度（像素）；量不出来就按一字 15px 粗估
 */
function textWidth(text: string): number {
    if (measure === undefined) measure = document.createElement('canvas').getContext('2d');
    if (!measure) return text.length * 15;
    measure.font = `15px ${UC_FONT}`;
    return measure.measureText(text).width;
}
/** 标签贴线的提升与字形下垂，同 constants.ts */
export const LABEL_LIFT = 6;
export const LABEL_DROOP = 16;
/** 箭头三角的底边长与半宽：与 constants.ts 的 GEN_HEAD 各留一份、必须一致（PIN_MAX_BYTES 先例） */
export const HEAD = { back: 14, half: 7 };
/** 画布四周留白 */
export const MARGIN = 60;

/** 节点标签里的换行折叠成空格（手改模型里标签是一行） */
function oneLine(s: string): string {
    return s.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
}

/**
 * 虚线连线的 class：旧版产物的虚线发的是 **dotted** 不是 dashed，实测那一串是
 * `edge-thickness-normal edge-pattern-dotted edge-thickness-normal edge-pattern-solid flowchart-link`
 * ——**同一个 class 里还留着 edge-pattern-solid**，所以只认 dotted/dashed 在不在，
 * 不能拿 solid 在不在反推（认错一次，手改图里所有 «include» 都变实线）
 */
const DOTTED = /edge-pattern-(dotted|dashed)/;

/** 渲染管线直接出的那种节点组（旧版渲染产物）：class="node" + id="…flowchart-<节点名>-<序号>" */
const NODE_LEGACY = /<g class="node([^"]*)"[^>]*id="[^"]*flowchart-([^"]+?)-\d+"[^>]*transform="translate\(([-\d.]+),\s*([-\d.]+)\)"[^>]*>/g;
/** 本模块重画过的那种节点组（composeDiagram 的发法）：带 data-node，没有旧版产物那套 class 与 id */
const NODE_COMPOSED = /<g data-node="([^"]*)"[^>]*transform="translate\(([-\d.]+),\s*([-\d.]+)\)"[^>]*>/g;
/** 这张 SVG 是不是本模块重画过的——两种格式整套抽取规则都不同，先认格式再抽 */
const COMPOSED = /<g data-node="/;
/** 管线注入的那颗图名组（applyDiagramTitle 的发法，没有 data-node）——两支抽取都认它 */
const TITLE_GROUP = /<g class="xiao-title" transform="translate\(([-\d.]+),\s*([-\d.]+)\)"><text[^>]*>([\s\S]*?)<\/text><\/g>/;
/** 贴线标签组：唯一带 rotate 的那种组（节点标签不转）；组上可能还挂着 class="edgeLabel" */
const EDGE_LABEL_GROUP = /<g\b[^>]*\btransform="translate\(([-\d.]+),\s*([-\d.]+)\) rotate\([-.\d]+\)"[^>]*><text[^>]*>([\s\S]*?)<\/text><\/g>/g;

/**
 * 就近认节点：旧版产物的连线端点画在形状边界上，认中心最近的那个。
 * 标题不参与——连线不该吸到图名那颗字上
 * @param nodes 已认出的节点
 * @param x 落点 x
 * @param y 落点 y
 * @returns 最近那个节点的 id
 */
function nearestNode(nodes: ManualNode[], x: number, y: number): string {
    let best = nodes[0]!, bestD = Infinity;
    for (const n of nodes) {
        if (n.kind === 'title') continue;
        const d = Math.hypot(n.x - x, n.y - y);
        if (d < bestD) { bestD = d; best = n; }
    }
    return best.id;
}

/**
 * 标签归边：离哪条边的中点最近就归谁
 * @param edges 已认出的连线
 * @param nodes 节点表（拿两端算中点）
 * @param x 标签落点 x
 * @param y 标签落点 y
 * @returns 那条边；一条边都没有时 null
 */
function nearestEdge(edges: ManualEdge[], nodes: ManualNode[], x: number, y: number): ManualEdge | null {
    let best: ManualEdge | null = null, bestD = Infinity;
    for (const e of edges) {
        const na = nodes.find(n => n.id === e.a), nb = nodes.find(n => n.id === e.b);
        if (!na || !nb) continue;
        const d = Math.hypot((na.x + nb.x) / 2 - x, (na.y + nb.y) / 2 - y);
        if (d < bestD) { bestD = d; best = e; }
    }
    return best;
}

/**
 * 抽渲染管线直接出的那版：节点（名/标签/种类/中心）与连线（两端/标签/虚实）
 * @param svg 旧版渲染产物 SVG 原文
 * @returns 手改模型（一个节点都认不出就是空节点表）
 */
function legacyModel(svg: string): ManualDiagram {
    const nodes: ManualNode[] = [];
    /* 只匹配节点组的开标签，标签文本在其后那一段里找——不吞闭合标签，
       否则惰性匹配会一路吃到整串 </g></g>、把后面的节点组整个吃掉。
       id 里那截节点名不能限 ASCII：`学生((学生))` 这种中文 id 是常态（实测 `xiao-dg-2-flowchart-学生-0`），
       限了就会把参与者整个丢掉，于是碰参与者的每条边都就近错接到用例上（出现 UC2 -> UC2 这种自环） */
    for (const m of svg.matchAll(NODE_LEGACY)) {
        const at = m.index! + m[0]!.length;
        /* 那一段到下一个节点组的开标签为止，不按字符数封顶：参与者换成火柴人之后
           （遮挡椭圆 + 火柴人那条长 d）nodeLabel 被顶到 665 字开外（实测），
           老版封 600 字够不着，标签就退成了产物里的节点名——工作区里参与者写着 S */
        const rest = svg.slice(at);
        const cut = rest.search(/<g class="node /);
        const window = cut < 0 ? rest : rest.slice(0, cut);
        const label = oneLine(/<span class="nodeLabel"[^>]*>([\s\S]*?)<\/span>/.exec(window)?.[1] ?? /<p>([\s\S]*?)<\/p>/.exec(window)?.[1] ?? m[2]!);
        /* 组类名认角色：ER 的三档挂在组上（xiao-er-e/r；属性那档椭圆与用例同画法，归 usecase） */
        const g = m[1]!;
        nodes.push({ id: m[2]!, label, kind: g.includes('usecase-actor-stick') ? 'actor' : g.includes('xiao-er-e') ? 'entity' : g.includes('xiao-er-r') ? 'relation' : 'usecase', x: Number(m[3]), y: Number(m[4]) });
    }
    const edges: ManualEdge[] = [];
    /* 属性顺序不保证（实测 d 在 class 前）：先抓整个 path 标签，再各取各的 */
    for (const m of svg.matchAll(/<path\b([^>]*)>/g)) {
        const attrs = m[1]!;
        if (!/class="[^"]*edge-thickness/.test(attrs)) continue;
        const pts = /^M([-\d.]+),([-\d.]+)L([-\d.]+),([-\d.]+)$/.exec(/\bd="([^"]+)"/.exec(attrs)?.[1] ?? '');
        if (!pts) continue;
        edges.push({
            a: nearestNode(nodes, Number(pts[1]), Number(pts[2])), b: nearestNode(nodes, Number(pts[3]), Number(pts[4])),
            label: '',
            /* 三态先认虚线再认箭头：dotted 的 class 串里也混着 solid，marker-end 才是实线箭头（泛化）的记号 */
            kind: DOTTED.test(attrs) ? 'dashed' : /\bmarker-end="url\(#/.test(attrs) ? 'generalize' : 'assoc',
        });
    }
    /* 边标签：edgeLabel 组的 translate 离哪条边的中点最近就归谁。
       transform 里 layoutEdgeLabels 会追加 rotate(θ)，类名还会被 applyStyle 盖一枚 xiao-st-——
       两处都得容得下，押 class="edgeLabel" 全等时标签一个都认不出（实测踩坑：工作区里 «include» 全部消失）。
       窗口放到 1000 字：带样式的标签串已到 390 字上下，400 的封顶贴着边 */
    for (const m of svg.matchAll(/<g class="edgeLabel(?: [^"]*)?"[^>]*transform="translate\(([-\d.]+),\s*([-\d.]+)\)(?: rotate\([-.\d]+\))?"[\s\S]{0,1000}?<\/g><\/g>/g)) {
        const text = oneLine(m[0].match(/<text[\s\S]*?<\/text>/)?.[0] ?? '');
        if (!text) continue;
        const best = nearestEdge(edges, nodes, Number(m[1]), Number(m[2]));
        if (best) best.label = text;
    }
    /* 标题：管线注入的那颗 xiao-title 组（画在整图顶部居中），抽成一颗可拖可改的节点 */
    const title = TITLE_GROUP.exec(svg);
    if (title) nodes.push({ id: TITLE_ID, label: oneLine(title[3]!), kind: 'title', x: Number(title[1]), y: Number(title[2]) });
    return { nodes, edges };
}

/**
 * 抽本模块重画过的那版：**换过原图之后，文件夹里那张 .svg 就是这个样子**，
 * 再点一次「手改」必须认得出自己写的东西——认不出就是工作区开不了，
 * 表现出来只是「按钮点了没反应」
 * @param svg composeDiagram 产出的 SVG 原文
 * @returns 手改模型（与 composeDiagram 互逆）
 */
function composedModel(svg: string): ManualDiagram {
    /* 根上那枚记号是 composeDiagram 给边框型写的：再抽取仍按紧凑椭圆与外框走 */
    const bands = /data-diagram="usecase-bands"/.test(svg);
    const nodes: ManualNode[] = [];
    for (const m of svg.matchAll(NODE_COMPOSED)) {
        const at = m.index! + m[0]!.length;
        /* 跟着旧版产物一起不封顶：到下一个节点组的开标签为止（末一个节点到串尾） */
        const rest = svg.slice(at);
        const cut = rest.search(/<g data-node="/);
        const window = cut < 0 ? rest : rest.slice(0, cut);
        /* 参与者认组内那根火柴人（遮挡椭圆已挪到组外，不再在窗口里）、用例那组只有渐变椭圆。
           用例标签是逐行 tspan，oneLine 抹掉标签并把几行接回一行——与 wrapLabel 正好互逆 */
        nodes.push({
            id: m[1]!, label: oneLine(/<text[^>]*>([\s\S]*?)<\/text>/.exec(window)?.[1] ?? m[1]!),
            /* xiao-title 写在开标签上（窗口从开标签之后起算），形状那身在组内——两边都看。
               ER 的实体/菱形认自己那枚 class 戳（composeDiagram 发形状时盖上的） */
            kind: m[0]!.includes('xiao-title') ? 'title' : window.includes('usecase-actor-stick') ? 'actor'
                : window.includes('xiao-er-e') ? 'entity' : window.includes('xiao-er-r') ? 'relation' : 'usecase',
            x: Number(m[2]), y: Number(m[3]),
        });
    }
    const edges: ManualEdge[] = [];
    /* 边是 line，两端就是节点中心（不像旧版产物画在形状边界上），就近认节点照样成立。
       画布上的透明命中带也带两端，跳过它——不然每条线都会被抽成两条 */
    for (const m of svg.matchAll(/<line\b([^>]*)>/g)) {
        if (m[1]!.includes('data-hit')) continue;
        const pts = /x1="([-\d.]+)" y1="([-\d.]+)" x2="([-\d.]+)" y2="([-\d.]+)"/.exec(m[1]!);
        if (!pts) continue;
        edges.push({
            a: nearestNode(nodes, Number(pts[1]), Number(pts[2])), b: nearestNode(nodes, Number(pts[3]), Number(pts[4])),
            label: '',
            /* 自家发出去的线：kind 记在属性上（虚实看 edge-pattern 类名或 dasharray——applyStyle
               的实线档会把 dasharray 拆掉，类名才是压不掉的记号；data-kind 标泛化），箭头三角是独立 path */
            kind: /edge-pattern-(dotted|dashed)/.test(m[1]!) || m[1]!.includes('stroke-dasharray') ? 'dashed'
                : m[1]!.includes('data-kind="generalize"') ? 'generalize' : 'assoc',
        });
    }
    /* 贴线标签是唯一带 rotate 的那种组（节点标签不转）。不拿 class 全等去认：
       applyStyle 会在它身上再盖一枚 xiao-st- 类名 */
    for (const m of svg.matchAll(EDGE_LABEL_GROUP)) {
        const best = nearestEdge(edges, nodes, Number(m[1]), Number(m[2]));
        if (best) best.label = oneLine(m[3]!);
    }
    /* 管线注入的图名组没有 data-node（边框型那支的标题就是这么来的）：单独认一颗 */
    const injected = TITLE_GROUP.exec(svg);
    if (injected && !nodes.some(n => n.kind === 'title'))
        nodes.push({ id: TITLE_ID, label: oneLine(injected[3]!), kind: 'title', x: Number(injected[1]), y: Number(injected[2]) });
    /* 老存盘文件兼容：标题还是一颗裸的 17 号加粗字（不在 data-node 组里）。
       现在这颗字自己进组了（NODE_COMPOSED 循环认得），这儿只兜旧格式 */
    const legacy = /<text x="([-\d.]+)" y="([-\d.]+)" text-anchor="middle" font-size="17"[^>]*>([\s\S]*?)<\/text>/.exec(svg);
    if (legacy && !nodes.some(n => n.kind === 'title'))
        nodes.push({ id: TITLE_ID, label: oneLine(legacy[3]!), kind: 'title', x: Number(legacy[1]), y: Number(legacy[2]) });
    return { nodes, edges, bands };
}

/**
 * 从成品 SVG 抽出可编辑模型
 * @param svg 渲染管线出的，或本模块重画过的 SVG 原文
 * @returns 手改模型；一个节点都认不出时返回 null（无法编辑）
 */
export function extractDiagram(svg: string): ManualDiagram | null {
    const model = COMPOSED.test(svg) ? composedModel(svg) : legacyModel(svg);
    return model.nodes.length > 0 ? model : null;
}

/**
 * 把标签折成行：按**真实字宽**一行 120px 切（旧版标签的 max-width 就是这档，
 * 两边折出来的行一样，椭圆的胖瘦才对得上；一个字再宽也至少给一行）
 * @param label 原标签
 * @returns 行数组（空标签回一行空串）
 */
export function wrapLabel(label: string): string[] {
    const text = oneLine(label);
    if (!text) return [''];
    const lines: string[] = [];
    for (let i = 0; i < text.length;) {
        let cut = i + 1;
        while (cut < text.length && textWidth(text.slice(i, cut + 1)) <= 120) cut++;
        lines.push(text.slice(i, cut));
        i = cut;
    }
    return lines;
}

/** @param label 用例标签 @returns 椭圆半径：宽跟最长一行**真量**的字宽（见 UC_RX_PAD）、高按行数放行距（下限 UC_RATIO） */
export function ucRadii(label: string): { rx: number; ry: number } {
    const lines = wrapLabel(label);
    const rx = Math.max(UC_RX_FLOOR, Math.ceil(textWidth(lines.reduce((a, b) => b.length > a.length ? b : a)) / 2 + UC_RX_PAD));
    const byRows = lines.length * 21 + 26;
    return { rx, ry: Math.round(Math.max(rx * UC_RATIO, byRows)) };
}

/** 边框型的椭圆尺寸：与 usecaseBands.useCaseBox 同一口径（字数粗估、下限 46），
 *  两处必须一起改——进手改时尺寸不换尺子，椭圆才不会突然撑大 */
const BAND_RX = { perChar: 15 / 2, pad: 22, floor: 46 };

/** 边框型的外框：与 usecaseBands.FRAME 同一口径（用例区外接盒各让一档；线色/粗细/圆角取 USECASE_FRAME） */
const BAND_FRAME = { pad: 26 };

/** @param label 用例标签 @returns 边框型那套紧凑椭圆半径 */
function bandRadii(label: string): { rx: number; ry: number } {
    const rx = Math.max(BAND_RX.floor, label.length * BAND_RX.perChar + BAND_RX.pad);
    return { rx, ry: rx * UC_RATIO };
}

/** @param node 节点 @param bands 是不是边框型来源 @returns 用例椭圆的半宽半高（力导向 / 边框型两套尺子） */
function ucRadiiOf(node: ManualNode, bands = false): { rx: number; ry: number } {
    return bands ? bandRadii(node.label) : ucRadii(node.label);
}

/** @param label 实体标签 @returns 矩形宽高：宽跟最长一行真量字宽加边距（下限对齐渲染管线那颗 152 宽） */
export function entitySize(label: string): { w: number; h: number } {
    const lines = wrapLabel(label);
    const widest = lines.reduce((a, b) => textWidth(b) > textWidth(a) ? b : a);
    return { w: Math.max(96, Math.ceil(textWidth(widest)) + 36), h: Math.max(40, lines.length * 21 + 14) };
}

/** @param label 关系标签 @returns 菱形半宽半高：宽跟字走（下限保住「菱」的样子），高按行数，扁不到宽的六成 */
export function relationRadii(label: string): { rx: number; ry: number } {
    const lines = wrapLabel(label);
    const widest = lines.reduce((a, b) => textWidth(b) > textWidth(a) ? b : a);
    const rx = Math.max(56, Math.ceil(textWidth(widest) / 2) + 22);
    return { rx, ry: Math.round(Math.max(rx * 0.62, Math.ceil((lines.length * 21) / 2) + 14)) };
}

/** @param node 手改模型里的一颗节点 @param bands 是不是边框型来源（用例椭圆换它那套尺子）
 *  @returns 它那副形状的半宽半高（面板摆改字框用这一个口径） */
export function manualSize(node: ManualNode, bands = false): { hw: number; hh: number } {
    if (node.kind === 'entity') { const s = entitySize(node.label); return { hw: s.w / 2, hh: s.h / 2 }; }
    if (node.kind === 'relation') { const r = relationRadii(node.label); return { hw: r.rx, hh: r.ry }; }
    if (node.kind === 'actor') return { hw: MASK.rx, hh: MASK.ry };
    const r = ucRadiiOf(node, bands);
    return { hw: r.rx, hh: r.ry };
}

/**
 * 一颗节点画出来占的半宽半高：取景框外扩时量边用
 * （标题只有一颗字，按 17 号粗体一字 17px 估半宽——不必真量，只用来提前一档外扩）
 * @param node 节点 @param bands 是不是边框型来源
 * @returns 半宽半高
 */
export function nodeExtent(node: ManualNode, bands = false): { hw: number; hh: number } {
    if (node.kind !== 'title') return manualSize(node, bands);
    return { hw: Math.max(30, node.label.length * 8.5), hh: 10 };
}

/** @param n 保留两位小数 */
const r2 = (n: number): number => Math.round(n * 100) / 100;

/**
 * 箭头该贴在哪：a→b 的中心连线与 b 椭圆边界的交点，与该处的朝向
 * @param from 起点（子） @param to 终点（父，取它的遮挡椭圆或渐变椭圆）
 * @param bands 是不是边框型来源（父椭圆的尺子跟着换）
 * @returns 交点坐标与角度（度）；两点重合返回 null
 */
function headAt(from: ManualNode, to: ManualNode, bands = false): { x: number; y: number; deg: number } | null {
    return ellipseHeadAt(from, to, to.kind === 'actor' ? USECASE_ACTOR_GEN : ucRadiiOf(to, bands));
}

/**
 * 把模型重画成整张 SVG：与渲染管线同一套视觉——边先画（中心连中心）、
 * 参与者垫白遮挡椭圆 + 火柴人 + 脚下标签、用例渐变椭圆、标签贴线（斜率旋转 + 法线提升）
 * @param d 手改模型
 * @param view 取景框（手改工作区钉死的那扇窗：拖动不改它，画上的东西纹丝不动）；不传按内容包围盒算（存盘那份）
 * @param armed 单击选中的那颗节点（亮删叉；画布交互态，存盘那份别带）
 * @returns 可直接当图用的 SVG 原文
 */
export function composeDiagram(d: ManualDiagram, view?: CanvasView, armed?: string): string {
    /* 视图：给了就用给的；没给按内容包围盒四周留白 */
    const xs = d.nodes.map(n => n.x), ys = d.nodes.map(n => n.y);
    const minX = view?.minX ?? Math.min(...xs) - MARGIN * 2;
    const minY = view?.minY ?? Math.min(...ys) - MARGIN;
    const maxX = view ? view.minX + view.w : Math.max(...xs) + MARGIN * 2;
    const maxY = view ? view.minY + view.h : Math.max(...ys) + MARGIN * 2;

    const parts: string[] = [];
    /* 边框型来源的图把根上那枚记号一并写回：存盘后再抽取仍认得出，尺寸与外框都不丢 */
    parts.push(`<svg xmlns="http://www.w3.org/2000/svg"${d.bands ? ' data-diagram="usecase-bands"' : ''} `
        + `viewBox="${r2(minX)} ${r2(minY)} ${r2(maxX - minX)} ${r2(maxY - minY)}">`);
    /* defs 只发这张图真用得上的那几支：用例图不夹带 ER 的渐变，ER 图也不夹带用例的 */
    const needsUc = d.nodes.some(n => n.kind === 'actor' || n.kind === 'usecase');
    const needsEr = d.nodes.some(n => n.kind === 'entity');
    const needsRel = d.nodes.some(n => n.kind === 'relation');
    const defs = `${needsUc ? USECASE_GRADIENT_EL : ''}${needsEr ? ER_GRADIENT_EL : ''}${needsRel ? ER_REL_GRADIENT_DEF : ''}`;
    if (defs) parts.push(`<defs>${defs}</defs>`);

    /* 边框型的外框：圈住用例区（用例椭圆的外接盒各让一档），拖动/改字后随时重算，
       画在边与形之下，与自动布局的边框型一致 */
    const frameUc = d.bands ? d.nodes.filter(n => n.kind === 'usecase') : [];
    if (frameUc.length > 0) {
        const boxes = frameUc.map(n => ({ ...ucRadiiOf(n, true), x: n.x, y: n.y }));
        const fx0 = Math.min(...boxes.map(b => b.x - b.rx)) - BAND_FRAME.pad;
        const fx1 = Math.max(...boxes.map(b => b.x + b.rx)) + BAND_FRAME.pad;
        const fy0 = Math.min(...boxes.map(b => b.y - b.ry)) - BAND_FRAME.pad;
        const fy1 = Math.max(...boxes.map(b => b.y + b.ry)) + BAND_FRAME.pad;
        parts.push(`<rect class="xiao-uc-frame" x="${r2(fx0)}" y="${r2(fy0)}" width="${r2(fx1 - fx0)}" `
            + `height="${r2(fy1 - fy0)}" rx="${USECASE_FRAME.radius}" fill="none" stroke="${USECASE_FRAME.stroke}" stroke-width="${USECASE_FRAME.width}"/>`);
    }

    /* 边：中心连中心，先画（后画的节点盖住扎进形内的线段）。kind 记在属性上供再抽取；
       箭头不挂 marker——那会画在中心、被目标图形整个埋掉，节点画完后按 headAt 单独补 */
    for (const [index, e] of d.edges.entries()) {
        const na = d.nodes.find(n => n.id === e.a), nb = d.nodes.find(n => n.id === e.b);
        if (!na || !nb) continue;
        /* 虚线的节奏照抄旧版产物的 `.edge-pattern-dotted{stroke-dasharray:2}`（单值=等长间隔），
           手改图与管线直接出的图才是同一套线型 */
        const kindAttr = e.kind === 'dashed' ? ' stroke-dasharray="2 2"' : e.kind === 'generalize' ? ' data-kind="generalize"' : '';
        /* class 既给 applyStyle 认领（管线的连线也带同一个类名），也留一枚压不掉的虚实记号：
           实线档会拆掉 dasharray，类名还在；线本身仍是 line，抽取照旧 */
        const pattern = `edge-pattern-${e.kind === 'dashed' ? 'dashed' : 'solid'}`;
        parts.push(`<line x1="${r2(na.x)}" y1="${r2(na.y)}" x2="${r2(nb.x)}" y2="${r2(nb.y)}" class="edge-thickness ${pattern}" data-edge="${index}" stroke="#333" stroke-width="1.4"${kindAttr}/>`);
        /* 画布上再垫一条 12px 的透明命中带：1.4px 的线太难点中；存盘那份不带（view 只在上画布时给） */
        if (view) parts.push(`<line x1="${r2(na.x)}" y1="${r2(na.y)}" x2="${r2(nb.x)}" y2="${r2(nb.y)}" data-hit="1" data-edge="${index}" stroke="transparent" stroke-width="12" pointer-events="stroke"/>`);
        if (e.label) {
            const mx = (na.x + nb.x) / 2, my = (na.y + nb.y) / 2;
            let deg = Math.atan2(nb.y - na.y, nb.x - na.x) * 180 / Math.PI;
            if (deg > 90) deg -= 180;
            if (deg <= -90) deg += 180;
            const rad = deg * Math.PI / 180;
            const lift = LABEL_LIFT + LABEL_DROOP;
            const ax = mx + Math.sin(rad) * lift, ay = my - Math.cos(rad) * lift;
            parts.push(`<g class="edgeLabel" transform="translate(${r2(ax)},${r2(ay)}) rotate(${r2(deg)})">` +
                `<text y="${LABEL_DROOP}" text-anchor="middle" font-size="15" font-family='${UC_FONT}' fill="#333">${esc(e.label)}</text></g>`);
        }
    }

    /* 节点：标题 = 一颗加粗字（无形状，可拖可改）；参与者 = 白遮挡椭圆 + 火柴人 + 脚下标签；
       用例（与 ER 属性）= 渐变椭圆；ER 实体 = 渐变矩形；ER 关系 = 活动菱形那身的菱形。
       ER 那两档各盖一枚 class 戳——再抽取就认它（与渲染管线 xiao-er-* 同名不是巧合，是一套词） */
    for (const n of d.nodes) {
        if (n.kind === 'title') {
            parts.push(`<g data-node="${n.id}" class="xiao-title" style="cursor:grab" transform="translate(${r2(n.x)},${r2(n.y)})">` +
                `<text text-anchor="middle" font-size="17" font-weight="bold" fill="#333">${esc(n.label)}</text></g>`);
            continue;
        }
        if (n.kind === 'actor') {
            /* 遮挡椭圆不进组、用画布绝对坐标摆在组前（仍在火柴人底下，照样盖住穿人的线）：
               底色开了渐变时它引的是整幅坐标那支（userSpaceOnUse），渐变场跟着引用者的
               用户空间走——组上的 translate 会把场一起搬走，脚下只剩起点那一色，椭圆底
               就露成一块纯色。带上 data-node，从椭圆上照样拖得动这颗人 */
            parts.push(`<ellipse data-node="${n.id}" class="xiao-actor-mask xiao-hollow" cx="${r2(n.x)}" cy="${r2(n.y)}" ` +
                `rx="${MASK.rx}" ry="${MASK.ry}" style="fill:#ffffff !important;stroke:none !important"></ellipse>`);
            parts.push(`<g data-node="${n.id}" style="cursor:grab" transform="translate(${r2(n.x)},${r2(n.y)})">` +
                `<path class="usecase-actor-stick" d="${STICK_PATH}" ${USECASE_ACTOR_STYLE}></path>` +
                `<g class="label"><text y="${LABEL_DROP}" text-anchor="middle" font-size="15" font-family='${UC_FONT}' fill="#333">${esc(n.label)}</text></g></g>`);
            continue;
        }
        const lines = wrapLabel(n.label);
        /* 逐行 tspan 居中：首行 y 把整块文字垂直居中到形心（三种形共用这一套） */
        const startY = -((lines.length - 1) * 21) / 2 + 5;
        const text = lines.map((l, i) => `<tspan x="0" y="${r2(startY + i * 21)}">${esc(l)}</tspan>`).join('');
        if (n.kind === 'entity') {
            const { w, h } = entitySize(n.label);
            parts.push(`<g data-node="${n.id}" style="cursor:grab" transform="translate(${r2(n.x)},${r2(n.y)})">` +
                `<rect class="xiao-er-e" x="${r2(-w / 2)}" y="${r2(-h / 2)}" width="${r2(w)}" height="${r2(h)}" style="fill:url(#${ER_GRADIENT.id});stroke:${ER_STROKE}"></rect>` +
                `<g class="label"><text text-anchor="middle" font-size="15" font-family='${UC_FONT}' fill="#333">${text}</text></g></g>`);
            continue;
        }
        if (n.kind === 'relation') {
            const { rx, ry } = relationRadii(n.label);
            parts.push(`<g data-node="${n.id}" style="cursor:grab" transform="translate(${r2(n.x)},${r2(n.y)})">` +
                `<polygon class="xiao-er-r" points="0,${r2(-ry)} ${r2(rx)},0 0,${r2(ry)} ${r2(-rx)},0" style="fill:url(#${relGrad.id});stroke:${REL_BORDER.color};stroke-width:${REL_BORDER.width}"></polygon>` +
                `<g class="label"><text text-anchor="middle" font-size="15" font-family='${UC_FONT}' fill="#333">${text}</text></g></g>`);
            continue;
        }
        const { rx, ry } = ucRadiiOf(n, d.bands);
        parts.push(`<g data-node="${n.id}" style="cursor:grab" transform="translate(${r2(n.x)},${r2(n.y)})">` +
            `<ellipse rx="${r2(rx)}" ry="${r2(ry)}" style="fill:url(#${GRAD.id});stroke:${UC_STROKE}"></ellipse>` +
            `<g class="label"><text text-anchor="middle" font-size="15" font-family='${UC_FONT}' fill="#333">${text}</text></g></g>`);
    }
    /* 箭头画在节点之后（最上层）：dashed 是实心小三角（«include»/«extend» 那头的箭头），
       generalize 是空心三角、尖贴着父的边——与管线 applyGeneralizationHeads 同一套几何 */
    for (const e of d.edges) {
        if (e.kind === 'assoc') continue;
        const na = d.nodes.find(n => n.id === e.a), nb = d.nodes.find(n => n.id === e.b);
        if (!na || !nb) continue;
        const head = headAt(na, nb, d.bands);
        if (!head) continue;
        /* 空心三角跟画布底色走（xiao-hollow 是 applyStyle 的记号），实心那支（«include»）不标。
           三角直接算成画布绝对坐标，不套 translate/rotate 组——空心那笔引整幅坐标渐变，
           组上的变换会把渐变场一起搬走（同遮挡椭圆那条） */
        const rad = head.deg * Math.PI / 180, cos = Math.cos(rad), sin = Math.sin(rad);
        const at = (bx: number, by: number): string =>
            `${r2(head.x + bx * cos - by * sin)},${r2(head.y + bx * sin + by * cos)}`;
        const fill = e.kind === 'generalize' ? 'class="xiao-hollow" fill="#fff" stroke="#333" stroke-width="1.4"' : 'fill="#333"';
        parts.push(`<path d="M ${r2(head.x)},${r2(head.y)} L ${at(-HEAD.back, -HEAD.half)} L ${at(-HEAD.back, HEAD.half)} z" ${fill}/>`);
    }

    /* 右上角的删叉：单击选中（面板记 armed）才画，点它删掉这颗元素与连在它身上的线；
       摆在外接盒角外一点，最上层，不套进节点组（免得改了节点的包围盒） */
    const victim = armed ? d.nodes.find(n => n.id === armed && n.kind !== 'title') : undefined;
    if (victim) {
        const { hw, hh } = manualSize(victim, d.bands);
        parts.push(`<g data-del="${victim.id}" style="cursor:pointer" transform="translate(${r2(victim.x + hw + 9)},${r2(victim.y - hh - 9)})">` +
            `<circle r="8" fill="#fff" stroke="#d64545" stroke-width="1"/>` +
            `<line x1="-3.5" y1="-3.5" x2="3.5" y2="3.5" stroke="#d64545" stroke-width="1.5"/>` +
            `<line x1="-3.5" y1="3.5" x2="3.5" y2="-3.5" stroke="#d64545" stroke-width="1.5"/></g>`);
    }
    parts.push('</svg>');
    return parts.join('');
}

/**
 * 拖动一个节点
 * @param d 模型 @param id 哪个节点 @param x 新中心 x @param y 新中心 y
 * @returns 新模型（原对象不动）
 */
export function moveNode(d: ManualDiagram, id: string, x: number, y: number): ManualDiagram {
    return { ...d, nodes: d.nodes.map(n => n.id === id ? { ...n, x, y } : n) };
}

/**
 * 改一个节点的文字（双击就地改）
 * @param d 模型 @param id 哪个节点 @param label 新文字；空串（或只剩空白）当作没改
 * @returns 新模型（原对象不动）
 */
export function renameNode(d: ManualDiagram, id: string, label: string): ManualDiagram {
    const text = oneLine(label);
    if (!text) return d;
    return { ...d, nodes: d.nodes.map(n => n.id === id ? { ...n, label: text } : n) };
}

/**
 * 改图名（双击标题那颗字，与改节点同一条路——标题就是 id 固定 __title__ 的节点）
 * @param d 模型 @param label 新图名；空串（或只剩空白）当作没改
 * @returns 新模型（原对象不动）
 */
export function renameTitle(d: ManualDiagram, label: string): ManualDiagram {
    return renameNode(d, TITLE_ID, label);
}

/**
 * 换一颗节点的形状：用例图里参与者↔用例，ER 图里实体↔关系↔属性椭圆
 * @param d 模型 @param id 哪颗节点 @param kind 新的形状（标题不给换）
 * @returns 新模型（原对象不动）；找不着或形状没变就原样奉还
 */
export function setNodeKind(d: ManualDiagram, id: string, kind: ManualNode['kind']): ManualDiagram {
    const hit = d.nodes.find(n => n.id === id);
    if (!hit || hit.kind === kind || hit.kind === 'title' || kind === 'title') return d;
    return { ...d, nodes: d.nodes.map(n => n.id === id ? { ...n, kind } : n) };
}

/**
 * 换一条线的线型（关联 / 虚线 / 泛化）
 * @param d 模型 @param index 第几条 @param kind 新线型
 * @returns 新模型；下标越界或线型没变就原样奉还
 */
export function setEdgeKind(d: ManualDiagram, index: number, kind: ManualEdge['kind']): ManualDiagram {
    const edge = d.edges[index];
    if (!edge || edge.kind === kind) return d;
    /* 换成虚线时没字就补一句 «include»：虚线不带标记等于什么也没说 */
    const label = kind === 'dashed' && !edge.label ? '«include»' : edge.label;
    return { ...d, edges: d.edges.map((one, i) => i === index ? { ...one, kind, label } : one) };
}

/**
 * 换一条线上的字（用例的 «include»/«extend»、ER 两端的 1/N/* 都走这里）
 * @param d 模型 @param index 第几条 @param label 新字；空串摘掉
 * @returns 新模型；下标越界就原样奉还
 */
export function setEdgeLabel(d: ManualDiagram, index: number, label: string): ManualDiagram {
    if (!d.edges[index]) return d;
    return { ...d, edges: d.edges.map((one, i) => i === index ? { ...one, label: oneLine(label) } : one) };
}

/**
 * 掉个头：起点终点互换（箭头方向与贴线文字跟着走）
 * @param d 模型 @param index 第几条
 * @returns 新模型；下标越界就原样奉还
 */
export function reverseEdge(d: ManualDiagram, index: number): ManualDiagram {
    if (!d.edges[index]) return d;
    return { ...d, edges: d.edges.map((one, i) => i === index ? { ...one, a: one.b, b: one.a } : one) };
}

/** 能往图上加的形状（标题不给加：它本来就在图顶上） */
export type ManualNodeKind = 'actor' | 'usecase' | 'entity' | 'relation';

/** 新节点没给文字时按种类取的默认名 */
const NODE_LABEL: Record<ManualNodeKind, string> = { actor: '参与者', usecase: '用例', entity: '实体', relation: '关系' };

/**
 * 新节点的默认名：用例按序号递增（用例1、用例2…），别的照种类取
 * @param d 模型 @param kind 形状
 * @returns 图上还没用过的名字
 */
function defaultLabelOf(d: ManualDiagram, kind: ManualNodeKind): string {
    const base = NODE_LABEL[kind];
    if (kind !== 'usecase') return base;

    const taken = new Set(d.nodes.filter(n => n.kind !== 'title').map(n => n.label));
    let n = 1;
    while (taken.has(`${base}${n}`)) n++;
    return `${base}${n}`;
}

/**
 * 删一颗节点：连在它身上的线一并消失（标题那颗是图名，不给删）
 * @param d 模型 @param id 哪颗节点
 * @returns 新模型（原对象不动）；id 对不上或是标题就原样返回
 */
export function removeNode(d: ManualDiagram, id: string): ManualDiagram {
    if (id === TITLE_ID || !d.nodes.some(n => n.id === id)) return d;
    return { ...d, nodes: d.nodes.filter(n => n.id !== id), edges: d.edges.filter(e => e.a !== id && e.b !== id) };
}

/**
 * 往画布上加一颗节点
 * @param d 模型 @param kind 形状 @param x 形心 x @param y 形心 y @param label 默认文字（不给就按种类取，用例带序号）
 * @returns 新模型（原对象不动）
 */
export function addNode(d: ManualDiagram, kind: ManualNodeKind, x: number, y: number, label?: string): ManualDiagram {
    /* id 避开已有的 id 与标签：源里先认 id 再认标签，撞上标签会把别人的关系抢过来 */
    const used = new Set([...d.nodes.map(n => n.id), ...d.nodes.map(n => n.label)]);
    let i = 1;
    while (used.has(`n${i}`)) i++;
    return { ...d, nodes: [...d.nodes, { id: `n${i}`, kind, label: label ?? defaultLabelOf(d, kind), x, y }] };
}

/**
 * 两颗节点之间加一条线
 * @param d 模型 @param a 起点 @param b 终点 @param kind 线型（默认关联）
 * @param label 线上的字（«include»/«extend» 用，默认没有）
 * @returns 新模型；两头不对、同一颗、或同向同线型已经有一条就原样返回
 */
export function addEdge(d: ManualDiagram, a: string, b: string, kind: ManualEdge['kind'] = 'assoc', label = ''): ManualDiagram {
    if (a === b || !d.nodes.some(n => n.id === a) || !d.nodes.some(n => n.id === b)) return d;
    if (d.edges.some(e => e.a === a && e.b === b && e.kind === kind)) return d;
    return { ...d, edges: [...d.edges, { a, b, label, kind }] };
}

/**
 * 删一条连线
 * @param d 模型 @param index 第几条（edges 的下标）
 * @returns 新模型；下标越界就原样返回
 */
export function removeEdge(d: ManualDiagram, index: number): ManualDiagram {
    if (!d.edges[index]) return d;
    return { ...d, edges: d.edges.filter((_, i) => i !== index) };
}

/**
 * 给虚线连线换标记：include 还是 extend（只换线上的字，线型与箭头不动）
 * @param d 模型 @param index 第几条（edges 的下标） @param mark 选中的标记
 * @returns 新模型；下标越界或本来就是这句就原样返回
 */
export function setEdgeMark(d: ManualDiagram, index: number, mark: 'include' | 'extend'): ManualDiagram {
    const edge = d.edges[index];
    const label = mark === 'extend' ? '«extend»' : '«include»';
    if (!edge || edge.label === label) return d;
    return { ...d, edges: d.edges.map((one, i) => i === index ? { ...one, label } : one) };
}
