/*
 * 手改类图：拿成品 SVG 当原型——抽出类/接口（名字、成员、可见性、位置）与六种关系，
 * 拖动之后按同一套视觉语言（渐变框、分隔线、棒棒糖、关系线与端头）重画整张图。
 *
 * 纯逻辑放这里、组件只管接线（与 manualEditor.ts 同一套分法）。
 * 色号只此一处：直接从 constants.ts 引 CLASS_STYLE——那是个只有 import type 的常量模块，
 * 引它不会把任何外部渲染库拖进这条依赖链。
 * 走线照抄原图：抽取时把每条关系的点串记进模型（含它是哪支笔画的，见 EdgeMode），重画原样放回——
 * 预览区长什么样，手改区就长什么样；哪颗框被拖过/改过，碰它的线走法作废，才按**记下来的档**重排：
 * 正交型的交仿 ELK 那支（routing/orthogonal.ts）——沿用原图端口、垂直出框、
 * 走两道中间的通道，两框错开时是 2 拐的 Z，不会退成贴着框边的 1 拐 L；
 * 八向型的仍交活动图那支走线器。不拿几何反推：走线档是画的时候逐条写进 data-mode 的，
 * 图的整档写在根标签 data-routing 上（也冻在 .xiao 的 routing 字段里）。
 * 转义共用 svgEscape.ts：类名与成员文本都落进 <text> 体，一个 & 就能让 decode 整图拒收。
 */
import { esc } from '../svgEscape.ts';
import { CLASS_STYLE } from '../render.ts';
import { CLASS_RELATIONS, relHeadClass, relLineClass, SOLID_HEAD_CLASS } from '../diagramStyles/classRelations.ts';
import type { RelationHead, RelationTail } from '../diagramStyles/classRelations.ts';
import { routeClassEdges } from '../layout/classLayout/classRouting.ts';
import type { Plate, RouteMode } from '../routing/geometry.ts';
import { portsOfRoute, type Ports, type ElkPort } from '../routing/OrthogonalRouter.ts';
import { midpointOf } from '../layout/shared.ts';
import type { ActPoint, ActRect } from '../diagramStyles/act.ts';
import type { ClassRelationKind } from '../validation/classValidation.ts';
import { LAYERED_LAYOUT } from '../constants.ts';

/** 成员可见性：UML 三档记号 */
export type Visibility = '+' | '-' | '#';
/** 一行成员：可见性记号 + 正文（正文含类型/返回值，与产物里的 `<p>+ id : int</p>` 同一串） */
export type ClassMember = { visibility: Visibility; text: string };

/**
 * 框的几何（相对框心）：按当前类文字档现量——名字折行、行高、成员行心与分隔线都在这里定，
 * 文字与框用同一把尺子，存盘再进也不会出现框比字窄
 */
export type BoxMetrics = { half: number; height: number; nameY: number; rowH: number; rows: number[]; dividers: number[] };

/** 一个类或接口：id 认关系两端，members 按 [属性…, 方法…] 顺序（属性在前的分组由重排自己恢复） */
export type ClassNode = {
    id: string
    kind: 'class' | 'interface'
    name: string
    members: ClassMember[]
    x: number
    y: number
};

/** 一条关系的走法档：'diagonal'=八向型（中心连中心的原走线器），'manhattan'=正交型（仿 ELK）。
    画的时候逐条记在关系的 data-mode 上，抽取与重排都只认这份记录 */
export type EdgeMode = RouteMode;
/** 一张图的整档：'elk' 正交型 / 'own' 八向型（根标签 data-routing、信封 routing 同一个词） */
export type DiagramRouting = 'elk' | 'own';
/**
 * 一条关系：a=起点（菱形端/子类端），b=终点（箭头端/父类端）。route 是从原图照抄的点串
 * （抽取时记下——两端还在原位就原样放回）；mode 是画这条线的那支笔（老文件可能没有，
 * 缺省按图的整档）。框一动（拖位/改字/增删行）route 就对不上框边，由改模型的那些函数
 * 摘掉、按 mode 退回对应那支走线器现排
 */
export type ClassEdge = {
    a: string; b: string; kind: ClassRelationKind; mode?: EdgeMode | undefined; route?: ActPoint[] | undefined; virtual?: boolean | undefined;
    /* 原图正交走法的两头端口：拖框后锁住落点，只重排中间（仿 ELK 的 Z），不会换边贴框；
       改字/增删行这类框边变了的动作把它连同 route 一起作废 */
    ports?: Ports | undefined;
    /* 关系图上的字与两端重数：undefined=还没动过（回写时原样留着旧值），空串=明确清掉了 */
    label?: string | undefined; fromMult?: string | undefined; toMult?: string | undefined;
};
/** 一张可手改的类图。标题是模型顶层字段（不是节点）——双击它就只有文字，没有可见性按钮；
    routing 是这张图的走线整档：抽取时从根标签读，存盘时冻回 .xiao，新增的关系照它定默认档 */
export type ClassDiagramModel = {
    title: string; titleX: number; titleY: number; routing: DiagramRouting;
    classes: ClassNode[]; edges: ClassEdge[];
};

/** 画布的取景框：手改工作区钉死它（进工作区时抄原图的，之后只在快到边时悄悄外扩），存盘那份不传、按内容现算 */
export type CanvasView = { minX: number; minY: number; w: number; h: number };

/** 与 constants.ts 的同名常量必须一致（各留一份、注释互指——PIN_MAX_BYTES 先例） */
export const ARROW = 20;
export const EDGE_W = 1;
/** 菱形：长边 24、短边 24*136/275（尖钉在框边交点上，与卡片那份同款） */
export const DIAMOND = { long: 24, short: 24 * 136 / 275 };
export const ROW_H = 20;
export const PAD = 3;
/** 手改区这一刻的类文字档：字号与字体与预览同一份（ClassPanel 进工作区时递进来） */
export type ClassText = { size: number; font: string };
let editorText: ClassText = { size: 16, font: CLASS_STYLE.font };
/**
 * 记下手改区这次用的类文字档
 * @param text 字号与字体（冻结样式里的 cls-text 那一档）
 */
export function setEditorText(text: ClassText): void {
    editorText = text;
}
/** @returns 当前行高：与预览那支同一档（字号大过 16 时跟着长） */
const rowH = (): number => editorText.size > 16 ? Math.ceil(editorText.size * 1.35) : ROW_H;
/** @returns 名字行心相对框顶的偏移 */
const nameYBase = (): number => PAD + rowH() / 2;
/** 框的左右最小留白与名字最少占宽 */
const PAD_X = 6;
const MIN_HALF = 30;
/** 接口名字两侧各让出的一档：足够放下球半径 + 柄长（见 nodeGroup 里的棒棒糖） */
const POKE_W = 18;
/** 接口的棒棒糖：球半径与柄长——球贴在最左边、与成员行的可见性记号同列 */
const POKE_R = 4;
const POKE_STICK = 10;
/** 名字一行至多这么宽的像素：与旧版渲染器 createText 的默认折行宽同档（200px）。
    别按字数切——产物里 OrderItem / PaymentService 都是一行，按字数切会把长名字拦腰截断 */
export const WRAP_PX = 200;
/** 画布四周留白 */
export const MARGIN = 60;

/** @param n 保留两位小数 */
const r2 = (n: number): number => Math.round(n * 100) / 100;

/**
 * 从标签属性串里取一枚 data-*（值在写的时候转过义）
 * @param attrs 标签属性串 @param name 属性名
 * @returns 解过转义的值；没有这枚属性给 undefined
 */
const dataOf = (attrs: string, name: string): string | undefined => {
    const raw = new RegExp(`\\b${name}="([^"]*)"`).exec(attrs)?.[1];
    return raw === undefined ? undefined
        : raw.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
};

/** @param value 要落进属性值的字 @returns 引号也转掉的那份（关系标签允许到这一步） */
const attrText = (value: string): string => esc(value).replace(/"/g, '&quot;');

/** 折成一行的纯文本：换行、标签、多余空白都抹平——名字与成员在模型里都只有一行 */
function oneLine(s: string): string {
    return s.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

/** 渲染管线直接出的那种类/接口节点组（旧版渲染产物） */
const NODE_LEGACY = /<g class="node default"[^>]*id="[^"]*classId-([^"\s]+)-\d+"[^>]*transform="translate\(([-\d.]+),\s*([\d.-]+)\)"/g;
/** 本模块重画过的那种节点组（composeClassDiagram 的发法）：带 data-class，没有旧版产物那套 class 与 id */
const NODE_COMPOSED = /<g data-class="([^"]*)"[^>]*data-kind="(class|interface)"[^>]*transform="translate\(([-\d.]+),\s*([-\d.]+)\)"/g;
/** 这张 SVG 是不是本模块重画过的——两种格式整套抽取规则都不同，先认格式再抽 */
const COMPOSED = /<g data-class="/;

/** 成员组的名字：属性一个组、方法一个组，两组各有各的组 y（只认 members 会把方法行按错的组 y 折算） */
const MEMBER_GROUPS = ['members-group', 'methods-group'];

/**
 * 从一串文字量宽（宋体 16px，与图上实际字体同一档）。
 * canvas 在无 DOM 的环境里拿不到——量不了就退回按字宽估：中文全角、西文半角
 * @param text 要量的文字
 * @returns 像素宽
 */
function textWidth(text: string): number {
    /* 量宽与预览同一把尺子：字号与缺省 16 取大（预览那支就是这么量的），字本身仍按样式字号画 */
    const size = Math.max(editorText.size, 16);
    const ctx = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
    if (ctx) {
        ctx.font = `${size}px ${editorText.font}`;
        return ctx.measureText(text).width;
    }
    let w = 0;
    for (const ch of text) w += ch.charCodeAt(0) > 0x2e80 ? size : size * 0.55;
    return w;
}

/**
 * 名字折行：按空白切开后逐词塞行，一行量过 WRAP_PX 就换行（一顿齐的英文名正好落在折行点上）。
 * 无空白的长串（中文名）按整串量——量得下就不折，与旧版产物的折法一致
 * @param name 类名
 * @returns 行数组（空名字回一行空串）
 */
export function wrapName(name: string): string[] {
    const text = oneLine(name);
    if (!text) return [''];
    if (textWidth(text) <= WRAP_PX) return [text];
    const lines: string[] = [];
    for (const word of text.split(' ')) {
        const last = lines.at(-1);
        if (last !== undefined && textWidth(`${last} ${word}`) <= WRAP_PX) lines[lines.length - 1] = `${last} ${word}`;
        else lines.push(word);
    }
    return lines.length ? lines : [text];
}

/** 成员行的排版串：可见性记号 + 空格 + 正文（正文空时只剩记号） */
export function memberLine(m: ClassMember): string {
    return m.text ? `${m.visibility} ${m.text}` : m.visibility;
}

/**
 * 自算框几何：整块垂直居中，块序 [名字, 属性, 方法]（空的块不占位、也不画它的分隔线）
 * @param c 一个类/接口
 * @returns 半宽、整高、名字行心、每行成员的行心（与 c.members 同序）、分隔线的 y（末块之后不画）
 */
export function classBox(c: ClassNode): BoxMetrics {
    const nameLines = wrapName(c.name);
    /* 显示序：属性在前、方法在后（组内保持原序）；名字自成一块，空块不占位也不画它的分隔线 */
    const attrs = c.members.map((_, i) => i).filter(i => !c.members[i]!.text.includes('('));
    const methods = c.members.map((_, i) => i).filter(i => c.members[i]!.text.includes('('));
    const blocks: (number[] | string[])[] = [nameLines, attrs, methods].filter(b => b.length > 0);
    const row = rowH();
    const height = blocks.reduce((sum, b) => sum + b.length * row + PAD * 2, 0);

    /* 行心按块往下推，落回 members 的下标上（名字那些行不进这张表） */
    const rows: number[] = new Array(c.members.length).fill(0);
    const dividers: number[] = [];
    let y = -height / 2;
    for (const block of blocks) {
        for (const item of block) {
            if (typeof item === 'number') rows[item] = y + PAD + row / 2;
            y += row;
        }
        y += PAD * 2;
        if (y < height / 2 - 0.1) dividers.push(y - PAD);
    }
    /* 名字那一行落在首块里（块内行心 = 框顶 + 边距 + 半行高），折行时整块跟着中线 */
    return { half: boxHalf(c), height, nameY: -height / 2 + nameYBase(), rowH: row, rows, dividers };
}
/**
 * 框的半宽：名字（接口另加棒棒糖那截）与所有成员行的最宽者，加边距后折半，再兜个下限
 * @param c 一个类/接口
 * @returns 框的半宽
 */
function boxHalf(c: ClassNode): number {
    const ink = Math.max(...wrapName(c.name).map(l => textWidth(l) + (c.kind === 'interface' ? POKE_W * 2 : 0)));
    const rows = Math.max(0, ...c.members.map(m => textWidth(memberLine(m))));
    return Math.max(ink, rows, MIN_HALF) / 2 + PAD_X;
}

/**
 * 一个类实际用哪份框几何：原型带来的实测优先（像素级复现原图），改过名字/成员的行退回自算
 * @param c 一个类/接口
 * @returns 框的半宽、整高、名字行心、每行行心、分隔线的 y
 */
export function boxOf(c: ClassNode): BoxMetrics {
    return classBox(c);
}

/**
 * 近两行的文字里找那个可见性记号：`+ id : int` → '+'，正文 `id : int`
 * @param raw 产物的行文本
 * @returns 记号的可见性档与正文；没有记号（构造型行之类）回 null
 */
function splitMember(raw: string): ClassMember | null {
    const m = /^\s*([+\-#])\s*(.*)$/.exec(oneLine(raw));
    if (!m) return null;
    return { visibility: m[1] as Visibility, text: m[2]! };
}

/**
 * 从一个节点组的文字窗口里读成员：属性组与方法组各扫一遍
 * @param window 节点组那一截（到下一个节点组为止）
 * @returns 成员（属性在前、方法在后）
 */
function readMembers(window: string): ClassMember[] {
    const out: ClassMember[] = [];
    for (const gname of MEMBER_GROUPS) {
        /* 组开标签上的类名不写收尾引号：过一遍样式层会追加一截（`… text xiao-st-cls-text`），
           锚到引号上就一个组也认不出来——属性组整片丢，名字行也跟着掉 */
        const at = window.indexOf(`<g class="${gname} text`);
        if (at < 0) continue;
        /* 组边界用字符串扫描：从组开标签往后找下一个「非 label 的 <g 」（下一组/分隔线/节点） */
        let end = window.length, idx = at + 20;
        while ((idx = window.indexOf('<g ', idx)) >= 0) {
            if (!window.startsWith('<g class="label', idx)) { end = idx; break; }
            idx += 3;
        }
        /* 行开标签一律带 transform（重排没动过的那版也带），所以按整标签匹配、不按裸的
           `<g class="label"` 切——节点组的收尾那串 `</g></g>` 里也藏着这段字，切下去会多出一片 */
        for (const row of window.slice(at, end).matchAll(/<g class="label"[^>]*transform="translate\([-\d.]+,\s*[-\d.]+\)"/g)) {
            const member = splitMember(/<p>([\s\S]*?)<\/p>/.exec(window.slice(at + (row.index ?? 0)))?.[1] ?? '');
            if (member) out.push(member);
        }
    }
    return out;
}

/** 重排过的类框：一整块 foreignObject 里三仓 div，行上带 data-xiao-row */
const RESTACKED = /data-xiao-comp="/;
/** 重排后的行：类名/构造型/属性/方法 + 行文 */
const RESTACKED_ROW = /<div\b[^>]*\bdata-xiao-row="(name|stereotype|attr|method)"[^>]*>([\s\S]*?)<\/div>/g;

/**
 * 从重排过的类框里读名字与成员：名字取 data-xiao-row="name"（构造型那行跳过），
 * 成员按文档序（属性在前、方法在后）
 * @param window 节点组原文
 * @returns 名字与成员；没有名字行时 null（退回老版解析）
 */
function readRestacked(window: string): { name: string; members: ClassMember[] } | null {
    if (!RESTACKED.test(window)) return null;
    const rows = [...window.matchAll(RESTACKED_ROW)].map(m => ({ kind: m[1]!, text: oneLine(m[2]!) }));
    const nameRow = rows.find(r => r.kind === 'name');
    if (!nameRow) return null;
    const members = rows.filter(r => r.kind === 'attr' || r.kind === 'method')
        .flatMap(r => {
            const member = splitMember(r.text);
            return member ? [member] : [];
        });
    return { name: nameRow.text, members };
}

/** 关系线的走法：`M x,y L x,y …`（产出里坐标都是两位小数内的数字） */
const ROUTE_POINT = /[ML]([-\d.]+),([-\d.]+)/g;
/** 一条关系用的是哪支笔：画的时候逐条写在 data-mode 上 */
const EDGE_MODE = /data-mode="(diagonal|manhattan)"/;
/** 整张图用的是哪支笔：画的时候写在根标签 data-routing 上 */
const ROOT_ROUTING = /<svg\b[^>]*\bdata-routing="(elk|own)"/;

/**
 * 这张图的走线整档：只认根标签那一枚记录；没有就退回信封里冻着的那一份，再没有才按当前全局开关补
 * （下次存盘就冻上）。不拿线的几何去数——斜线也会被走线器排成折线，数出来不靠谱
 * @param svg 整份原文 @param frozen 信封里记着的那一档
 * @returns 整档
 */
function routingOf(svg: string, frozen?: DiagramRouting): DiagramRouting {
    return (ROOT_ROUTING.exec(svg)?.[1] as DiagramRouting | undefined) ?? frozen ?? LAYERED_LAYOUT.routing;
}

/**
 * 一条线画的路径 → 经过的点表（ActPoint 形状直接进模型，作 ClassEdge.route 存着）
 * @param d path 的 d 属性
 * @returns 点表（少于两点就是画不成线的，认关系时跳过）
 */
function routePoints(d: string): ActPoint[] {
    return [...d.matchAll(ROUTE_POINT)].map(m => ({ x: Number(m[1]), y: Number(m[2]) }));
}

/**
 * 离一个点最近的类框（比的是框心）：旧版产物把线画在框边上、又不带节点 id，
 * 只能就近认中心。端头形状那几条短 path 两端会落到同一个框上（a===b），随后剔掉
 * @param classes 已认出的类框
 * @param at 线上的一个点
 * @returns 那个类的 id；一个框都没有时 null
 */
function nearestClass(classes: ClassNode[], at: ActPoint): string | null {
    let best: string | null = null, bestD = Infinity;
    for (const c of classes) {
        const d = Math.hypot(c.x - at.x, c.y - at.y);
        if (d < bestD) { bestD = d; best = c.id; }
    }
    return best;
}

/**
 * 起点上那颗闭合菱形是什么：填色的是组合、白底的是聚合；没有菱形（V 形箭头端）回 null
 * @param svg 整份原文（菱形端头是另一条独立 path，得回头查）
 * @param at 线的起点——菱形的尖就贴在这儿
 * @returns 组合 / 聚合 / 没有
 */
function diamondKind(svg: string, at: ActPoint): 'compose' | 'aggregate' | null {
    for (const m of svg.matchAll(/<path d="M([-\d.]+),([-\d.]+)L[^"]*Z" fill="([^"]*)"/g))
        if (Math.abs(+m[1]! - at.x) < 0.5 && Math.abs(+m[2]! - at.y) < 0.5)
            return /^#(?:fff|ffffff)$/i.test(m[3]!) ? 'aggregate' : 'compose';
    return null;
}

/**
 * 线与端头反推关系种类（老图没有 data-kind 时的退路）：颜色定家族、虚线分实现与依赖、
 * 起点的菱形分组合与聚合。新图一律走 data-kind，用不到这份判断
 * @param stroke 线的颜色
 * @param dash 有没有 dasharray
 * @param svg 整份原文
 * @param from 线的起点
 * @returns 六种关系之一
 */
function relationKind(stroke: string, dash: boolean, svg: string, from: ActPoint): ClassRelationKind {
    const c = stroke.toLowerCase();
    if (c === CLASS_RELATIONS.compose.color.toLowerCase()) return diamondKind(svg, from) ?? 'compose';
    if (c === CLASS_RELATIONS.generalize.color.toLowerCase()) return 'generalize';
    /* 老图（实现线改色之前）是黑虚线；新图一律带 data-kind，走不到这条退路 */
    if (dash && c === '#333333') return 'implement';
    return dash ? 'depend' : 'assoc';
}

/**
 * 抽渲染管线直接出的那版：类框与六种关系（框几何一律按当前文字档重算，见 classBox）
 * @param svg 旧版渲染产物 SVG 原文 @param frozen 信封里记着的走线档（老图没写到根标签时兜底）
 * @returns 手改模型（一个类框都认不出就是空表）
 */
function legacyModel(svg: string, frozen?: DiagramRouting): ClassDiagramModel {
    const classes: ClassNode[] = [];
    for (const m of svg.matchAll(NODE_LEGACY)) {
        const at = m.index! + m[0]!.length;
        /* 到下一个节点组的开标签为止（末一个节点到串尾）——不按字数封顶，长节点组也吃得下 */
        const rest = svg.slice(at);
        const cut = rest.search(/<g class="node /);
        const window = cut < 0 ? rest : rest.slice(0, cut);
        /* 框就是节点组里第一颗带 fill 的 rect：底色被样式层换过（自家渐变 `xiao-grad-*`、纯色、
           会话后缀）都不影响认它——押渐变 id 的话换一次填充手改区就整片瞎 */
        const box = /<rect x="([-\d.]+)" y="([-\d.]+)" width="([\d.]+)" height="([\d.]+)" style="fill:/.exec(window);
        if (!box) continue;
        /* 重排过的那版：三仓 div；老版退回旧版产物的 label-group/成员组解析 */
        const restacked = readRestacked(window);
        const members = restacked?.members ?? readMembers(window);
        /* 老版名字：从 label-group 起第一个 <p>（成员行的 <p> 排在这之后，惰性匹配先撞上的就是名字） */
        const nameAt = window.indexOf('<g class="label-group text');
        const nameWin = nameAt < 0 ? '' : window.slice(nameAt);
        classes.push({
            /* 接口：原始渐变 id 或样式层打的那颗认领类名（填充被换掉时只剩后者） */
            id: m[1]!, kind: /xiao-iface-grad|xiao-st-iface-box/.test(window) ? 'interface' : 'class',
            name: restacked?.name ?? oneLine(/<p>([\s\S]*?)<\/p>/.exec(nameWin)?.[1] ?? m[1]!),
            members, x: Number(m[2]), y: Number(m[3]),
        });
    }

    /* 关系：线画在框边上又不带 id，两端就近认框心；端头形状也是 path，靠 a===b 与 Z 收尾剔掉。
       走法随抽随记（route）：两框没动过就原样放回，手改区与预览区同一条线 */
    const edges: ClassEdge[] = [];
    for (const m of svg.matchAll(/<path d="(M[^"]*)" fill="none"([^>]*)\/>/g)) {
        const route = routePoints(m[1]!);
        if (route.length < 2 || m[1]!.endsWith('Z')) continue;
        const a = nearestClass(classes, route[0]!), b = nearestClass(classes, route.at(-1)!);
        if (!a || !b || a === b) continue;
        const attrs = m[2]!, dash = attrs.includes('stroke-dasharray');
        const kind = /data-kind="([a-z]+)"/.exec(attrs)?.[1] as ClassRelationKind | undefined;
        edges.push({ a, b, kind: kind ?? relationKind(/stroke="([^"]*)"/.exec(attrs)?.[1] ?? '', dash, svg, route[0]!), route,
            mode: EDGE_MODE.exec(attrs)?.[1] as EdgeMode | undefined,
            virtual: /data-virtual="true"/.test(attrs),
            label: dataOf(attrs, 'data-label'), fromMult: dataOf(attrs, 'data-from-mult'), toMult: dataOf(attrs, 'data-to-mult') });
    }
    /* 标题：管线注入的那颗 xiao-title（画在整图顶部居中），抽成模型顶层字段 */
    const title = /<g class="xiao-title"[^>]*transform="translate\(([-\d.]+),\s*([-\d.]+)\)"[^>]*><text[^>]*>([\s\S]*?)<\/text><\/g>/.exec(svg);
    return {
        title: title ? oneLine(title[3]!) : '', titleX: Number(title?.[1] ?? 0), titleY: Number(title?.[2] ?? 0),
        routing: routingOf(svg, frozen),
        classes, edges,
    };
}

/**
 * 抽本模块重画过的那版：**换过原图之后，文件夹里那张 .svg 就是这个样子**，
 * 再点一次「手改」必须认得出自己写的东西。框几何按当前文字档重算——样式层会改字号字体，
 * 照抄旧框宽就会把字挤出框外；名字与成员从同一套 HTML 行里读（老存盘退回 <text> 与成员组）
 * @param svg composeClassDiagram 产出的 SVG 原文 @param frozen 信封里记着的走线档（老图没写到根标签时兜底）
 * @returns 手改模型（与 composeClassDiagram 互逆）
 */
function composedModel(svg: string, frozen?: DiagramRouting): ClassDiagramModel {
    const classes: ClassNode[] = [];
    for (const m of svg.matchAll(NODE_COMPOSED)) {
        const at = m.index! + m[0]!.length;
        /* 跟着旧版产物一起不封顶：到下一个节点组的开标签为止（末一个到串尾） */
        const rest = svg.slice(at);
        const cut = rest.search(/<g data-class="/);
        const window = cut < 0 ? rest : rest.slice(0, cut);
        const restacked = readRestacked(window);
        const name = dataOf(m[0], 'data-name')
            ?? restacked?.name
            ?? oneLine(/<text[^>]*class="xiao-name"[^>]*>([\s\S]*?)<\/text>/.exec(window)?.[1] ?? m[1]!);
        /* 新存盘从 HTML 行里读；老存盘的成员组是 <g class="members-group text …">，逐行 <text> */
        const members: ClassMember[] = restacked?.members ?? [];
        if (members.length === 0) {
            for (const row of window.matchAll(/<g class="[^"]*\bmembers-group\b[^"]*"[^>]*data-row="\d+"[^>]*transform="translate\(([-\d.]+),\s*([-\d.]+)\)"/g)) {
                const member = splitMember(/<text[^>]*>([\s\S]*?)<\/text>/.exec(window.slice(row.index!))?.[1] ?? '');
                if (member) members.push(member);
            }
        }
        classes.push({ id: m[1]!, kind: m[2] as 'class' | 'interface', name, members, x: Number(m[3]), y: Number(m[4]) });
    }
    const edges: ClassEdge[] = [];
    for (const m of svg.matchAll(/<path d="(M[^"]*)" fill="none" data-kind="([a-z]+)"[^>]*data-from="([^"]*)" data-to="([^"]*)"(?: data-virtual="true")?(?: data-mode="([a-z]+)")?/g))
        edges.push({ a: m[3]!, b: m[4]!, kind: m[2] as ClassRelationKind, mode: m[5] as EdgeMode | undefined, route: routePoints(m[1]!),
            virtual: /data-virtual="true"/.test(m[0]),
            label: dataOf(m[0], 'data-label'), fromMult: dataOf(m[0], 'data-from-mult'), toMult: dataOf(m[0], 'data-to-mult') });
    const title = /<g class="xiao-title"[^>]*transform="translate\(([-\d.]+),\s*([-\d.]+)\)"[^>]*><text[^>]*>([\s\S]*?)<\/text><\/g>/.exec(svg);
    return {
        title: title ? oneLine(title[3]!) : '', titleX: Number(title?.[1] ?? 0), titleY: Number(title?.[2] ?? 0),
        routing: routingOf(svg, frozen),
        classes, edges,
    };
}

/**
 * 从成品 SVG 抽出可编辑模型
 * @param svg 渲染管线出的，或本模块重画过的 SVG 原文
 * @param frozen 信封里记着的走线档（老图没写到根标签时兜底；不传按当前全局开关）
 * @returns 手改模型；认不出类图或一个类框都没有时 null（无法编辑）
 */
export function extractClassDiagram(svg: string, frozen?: DiagramRouting): ClassDiagramModel | null {
    /* 两张身份判据合起来：类图身上必有 class="classDiagram"，自家重画的带 data-diagram="class"。
       不能拿 data-look="neo" 认——那是旧版渲染器给每个节点组都盖的章，流程图/用例图也有 */
    if (!/class="classDiagram"/.test(svg) && !svg.includes('data-diagram="class"')) return null;
    const model = COMPOSED.test(svg) ? composedModel(svg, frozen) : legacyModel(svg, frozen);
    return model.classes.length > 0 ? model : null;
}

/**
 * 收拾一串点：掉连续重合的、掉共线的中间点。照抄原图的 elk 折线也从这儿过一道，弯数不限、原样放行
 * 容差压到亚像素（0.05px）：走线器自己那趟已按 1.5px 收过一遍（routing 的 tidy），这儿只做末道清理
 * @param points 一条关系的点串
 * @returns 收干净的点串；不足两点就是这条边画不成
 */
function tidy(points: ActPoint[]): ActPoint[] {
    const out: ActPoint[] = [];
    for (const p of points)
        if (!out.length || Math.hypot(p.x - out[out.length - 1]!.x, p.y - out[out.length - 1]!.y) > 1e-6) out.push(p);
    return out.filter((p, i) => {
        if (i === 0 || i === out.length - 1) return true;
        const a = out[i - 1]!, c = out[i + 1]!;
        const run = Math.hypot(c.x - a.x, c.y - a.y);
        return run < 1e-6 || Math.abs((p.x - a.x) * (c.y - a.y) - (p.y - a.y) * (c.x - a.x)) / run > 0.05;
    });
}

/** 同一份模型的重排结果：画、点线命中、换线钮都来问它。模型是不可变的，换一份就跟着换一张缓存 */
const ROUTES_OF = new WeakMap<ClassDiagramModel, (ActPoint[] | null)[]>();

/**
 * 每条关系画成什么点串（带缓存）：**画与命中共用这一份**
 * @param d 模型
 * @returns 与 d.edges 同序的点串；认不出两头、自连、两心重合的给 null
 */
function routesOf(d: ClassDiagramModel): (ActPoint[] | null)[] {
    const cached = ROUTES_OF.get(d);
    if (cached) return cached;
    const routes = layoutRoutesOf(d);
    ROUTES_OF.set(d, routes);
    return routes;
}

/**
 * 排每条关系：带着原图走法（route）的原样放回——手改区重画出来就是预览区那条线；
 * 走法作废了的（拖过框/改过字，route 已被清）才按**这条线记下的档**重排：
 * 八向型交原走线器按中心连中心排，正交型交仿 ELK 那支（有原图端口就锁住端口、2 拐的 Z）
 * @param d 模型
 * @returns 与 d.edges 同序的点串；认不出两头、自连、两心重合的给 null
 */
function layoutRoutesOf(d: ClassDiagramModel): (ActPoint[] | null)[] {
    const plates: Plate[] = d.classes.map(c => {
        const box = boxOf(c);
        return { id: c.id, box: { x: c.x - box.half, y: c.y - box.height / 2, w: box.half * 2, h: box.height } };
    });
    const edges = d.edges.map(e => ({
        from: e.a, to: e.b, mode: e.mode ?? defaultModeOf(d), route: e.route, ports: e.ports,
    }));
    return routeClassEdges(plates, edges).map(raw => {
        if (!raw) return null;
        const points = tidy(raw);
        return points.length >= 2 ? points : null;
    });
}

/**
 * 从这一端的落点**沿这条线离开框**的方向：端头形状顺它画（菱形往外长、三角尖贴框边、身体在框外）。
 * 从前这个方向取的是框边法线——斜线落到边上时法线跟线不一路，形状就歪着挂在框边
 * @param at 这一端的落点 @param from 紧挨着它的那个点
 * @returns 单位向量
 */
function away(at: ActPoint, from: ActPoint): [number, number] {
    const run = Math.hypot(from.x - at.x, from.y - at.y) || 1;
    return [(from.x - at.x) / run, (from.y - at.y) / run];
}

/** 指针离到这么近就算够着一条关系线：与 activityEditor 的 LINE_SLOP 同档，各留一份、注释互指 */
export const LINE_SLOP = 5;

/**
 * 指针底下是哪条关系线：够得着的里头取最近的那条。**按几何找、不按元素找**——
 * 图上那道线只有 1px 宽，照元素命中得正正打在那条细线上，5px 的余量全白留
 * @param d 模型 @param at 指针在画布上的位置
 * @returns 那条关系的号（d.edges 的下标）；一条都够不着给 null
 */
export function edgeAt(d: ClassDiagramModel, at: ActPoint): number | null {
    let best: number | null = null, bestGap = LINE_SLOP;
    routesOf(d).forEach((points, i) => {
        if (!points) return;
        for (let k = 1; k < points.length; k++) {
            const a = points[k - 1]!, b = points[k]!;
            const dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy;
            if (len2 < 1e-6) continue;
            const t = Math.max(0, Math.min(1, ((at.x - a.x) * dx + (at.y - a.y) * dy) / len2));
            const gap = Math.hypot(a.x + dx * t - at.x, a.y + dy * t - at.y);
            if (gap < bestGap) { bestGap = gap; best = i; }
        }
    });
    return best;
}

/**
 * 一条关系线的**弧长中点**：线上那颗「换线型」的钮就摆在这儿
 * @param d 模型 @param index 哪条关系
 * @returns 中点；这条线画不成时给 null
 */
export function edgeMid(d: ClassDiagramModel, index: number): ActPoint | null {
    const points = routesOf(d)[index];
    if (!points) return null;
    const legs = points.slice(1).map((p, i) => ({ from: points[i]!, to: p, len: Math.hypot(p.x - points[i]!.x, p.y - points[i]!.y) }));
    let half = legs.reduce((sum, leg) => sum + leg.len, 0) / 2;
    for (const leg of legs) {
        if (half > leg.len) { half -= leg.len; continue; }
        const t = leg.len < 1e-6 ? 0 : half / leg.len;
        return { x: leg.from.x + (leg.to.x - leg.from.x) * t, y: leg.from.y + (leg.to.y - leg.from.y) * t };
    }
    return null;
}

/**
 * 在线端上画端头：形状与颜色都取样式表（见 diagramStyles/classRelations.ts）
 * @param dir 出射方向（沿这条线离开框的方向） @param at 线端
 * @param kind 关系种类（决定线色与类名） @param what 端头画法
 * @returns 那颗形状的 path
 */
function headAt(dir: [number, number], at: ActPoint, kind: ClassRelationKind,
    what: RelationHead | RelationTail): string {
    const [ux, uy] = dir, px = -uy, py = ux;
    const color = CLASS_RELATIONS[kind].color;
    const cls = relHeadClass(kind);
    const at2 = (len: number, half: number): string =>
        `${r2(at.x + ux * len + px * half)},${r2(at.y + uy * len + py * half)}`;
    const tri = `M${r2(at.x)},${r2(at.y)}L${at2(ARROW, ARROW / 2)}L${at2(ARROW, -ARROW / 2)}Z`;
    const [rx, ry] = [DIAMOND.long / 2, DIAMOND.short / 2];
    const diamond = `M${r2(at.x)},${r2(at.y)}L${at2(rx, ry)}L${at2(DIAMOND.long, 0)}L${at2(rx, -ry)}Z`;
    /* 空心三角与空心菱形：内部白底（xiao-hollow 跟画布底色走），描边就是线色 */
    if (what === 'hollow-triangle')
        return `<path class="${cls} xiao-hollow" d="${tri}" fill="#FFFFFF" stroke="${color}" stroke-width="${EDGE_W}"/>`;
    if (what === 'hollow-diamond')
        return `<path class="${cls} xiao-hollow" d="${diamond}" fill="#FFFFFF" stroke="${color}" stroke-width="${EDGE_W}"/>`;
    /* 开放 V 形：两条腰、不封底（依赖与关联用它） */
    if (what === 'open-arrow')
        return `<path class="${cls}" d="M${at2(ARROW, ARROW / 2)}L${r2(at.x)},${r2(at.y)}L${at2(ARROW, -ARROW / 2)}" fill="none" stroke="${color}" stroke-width="${EDGE_W}"/>`;
    /* 实心菱形（组合）：填充与描边都是一套线色，改色时两边一起走 */
    return `<path class="${cls} ${SOLID_HEAD_CLASS}" d="${diamond}" fill="${color}" stroke="${color}" stroke-width="${EDGE_W}"/>`;
}

/**
 * 一个节点组：命中垫片、成员行的可见性热区与正文热区、框、分隔线、名字、棒棒糖（接口）、成员文字；
 * 选中的那颗（picked）才画右上角的删类叉；其余设置都进双击打开的设置弹窗，画在组尾不搅首颗 rect
 * @param c 一个类/接口 @param picked 这颗类是否被单击选中（选中才有叉与加号）
 * @returns 组开标签到闭合标签的整段；坐标一律相对组心，外层 translate 交给调用方
 */
function nodeGroup(c: ClassNode, picked = false, tips = false): string {
    const box = boxOf(c);
    const members = c.members;
    const grad = c.kind === 'interface' ? CLASS_STYLE.iface.grad : CLASS_STYLE.cls.grad;
    const border = c.kind === 'interface' ? CLASS_STYLE.iface.border : CLASS_STYLE.cls.border;
    const dividerClass = c.kind === 'interface' ? 'xiao-iface-divider' : 'xiao-cls-divider';
    const parts: string[] = [];

    parts.push(`<g data-class="${c.id}" data-kind="${c.kind}" data-name="${attrText(c.name)}" style="cursor:grab" transform="translate(${r2(c.x)},${r2(c.y)})">` +
        /* 浏览器原生提示：只给手改区画（存盘那份不带，查看器里双击不进设置） */
        (tips ? `<title>双击进入设置</title>` : ''));
    /* 垫片打头：整个框都能按住拖，而不是只有字形那一小块 */
    parts.push(`<rect class="xiao-hit" x="${r2(-box.half)}" y="${r2(-box.height / 2)}" width="${r2(box.half * 2)}" height="${r2(box.height)}" fill="none" pointer-events="all"/>`);
    parts.push(`<rect x="${r2(-box.half)}" y="${r2(-box.height / 2)}" width="${r2(box.half * 2)}" height="${r2(box.height)}" style="fill:url(#${grad.id});stroke:${border};stroke-width:${CLASS_STYLE.border}"/>`);
    /* 分隔线跟边框同色：边框色改过，样式层按这两个类名把线色一并换掉 */
    for (const y of box.dividers)
        parts.push(`<line class="${dividerClass}" x1="${r2(-box.half)}" y1="${r2(y)}" x2="${r2(box.half)}" y2="${r2(y)}" style="stroke:${border};stroke-width:${CLASS_STYLE.thin}"/>`);

    /* 名字与成员走预览那套 HTML 仓：三块 flex div，行上带 data-xiao-row 与 data-y。
       框宽框高仍由 classBox 按同一份文字档量——文字与框用同一把尺子，字不会再挤出框外。
       指针一律穿过；拖动由底下那张垫片接，双击进设置由面板按类/线认 */
    const row = rowH();
    const nameLines = wrapName(c.name);
    const attrs = members.map((_, i) => i).filter(i => !members[i]!.text.includes('('));
    const methods = members.map((_, i) => i).filter(i => members[i]!.text.includes('('));
    const nameRows = nameLines.map((line, i) => {
        const y = box.nameY + (i - (nameLines.length - 1) / 2) * row;
        return `<div data-xiao-row="name" data-y="${r2(y)}" style="height:${row}px;line-height:${row}px;white-space:nowrap;">${esc(line)}</div>`;
    }).join('');
    const memberRows = (idx: number[], kind: 'attr' | 'method'): string => idx.map(i => {
        const y = box.rows[i];
        return y === undefined ? ''
            : `<div data-xiao-row="${kind}" data-y="${r2(y)}" style="display:flex;align-items:center;height:${row}px;white-space:pre;">${esc(memberLine(members[i]!))}</div>`;
    }).join('');
    const block = (kind: 'name' | 'attr' | 'method', rows: string): string =>
        `<div data-xiao-comp="${kind}" style="flex:none;box-sizing:border-box;padding:${PAD}px ${PAD_X}px;text-align:${kind === 'name' ? 'center' : 'left'};">${rows}</div>`;
    const fontCss = editorText.font.replaceAll('"', "'");
    parts.push(`<g class="label-group text">`);
    /* 接口的棒棒糖：构造型行不画，这颗圆加一截柄代言。球的左缘落在成员行的起笔列 */
    if (c.kind === 'interface') {
        const pokeX = -box.half + PAD_X + POKE_R;
        parts.push(`<circle class="xiao-iface-poke" cx="${r2(pokeX)}" cy="${r2(box.nameY)}" r="${POKE_R}" style="fill:none;stroke:${border};stroke-width:1"/>` +
            `<line class="xiao-iface-poke" x1="${r2(pokeX + POKE_R)}" y1="${r2(box.nameY)}" x2="${r2(pokeX + POKE_R + POKE_STICK)}" y2="${r2(box.nameY)}" style="stroke:${border};stroke-width:1"/>`);
    }
    parts.push(`<foreignObject x="${r2(-box.half)}" y="${r2(-box.height / 2)}" width="${r2(box.half * 2)}" height="${r2(box.height)}" pointer-events="none">` +
        `<div xmlns="http://www.w3.org/1999/xhtml" style="display:flex;flex-direction:column;justify-content:center;box-sizing:border-box;width:100%;height:100%;pointer-events:none;font-family:${fontCss};font-size:${editorText.size}px;line-height:${row}px;color:#333333;">` +
        block('name', nameRows) +
        (attrs.length ? block('attr', memberRows(attrs, 'attr')) : '') +
        (methods.length ? block('method', memberRows(methods, 'method')) : '') +
        `</div></foreignObject></g>`);

    /* 右上角的删类叉：单击选中（面板记 armed）才画，点它删类与连带的关系线；画在框角外一点。
       其余设置一律进双击打开的模态框，画布上只留这一颗删除钮 */
    if (picked)
        parts.push(`<g data-del="" style="cursor:pointer" transform="translate(${r2(box.half + 9)},${r2(-box.height / 2 - 9)})">` +
            `<circle r="8" fill="#fff" stroke="#d64545" stroke-width="1"/>` +
            `<line x1="-3.5" y1="-3.5" x2="3.5" y2="3.5" stroke="#d64545" stroke-width="1.5"/>` +
            `<line x1="-3.5" y1="3.5" x2="3.5" y2="-3.5" stroke="#d64545" stroke-width="1.5"/></g>`);

    parts.push('</g>');
    return parts.join('');
}

/**
 * 图名那一行占的地：17px 粗体、titleX 是行心、titleY 是基线。
 * 量宽那把尺子是 16px 常规，粗体大一号，往两边多让一成
 * @param d 手改模型 @returns 四至
 */
function titleBounds(d: ClassDiagramModel): { minX: number; minY: number; maxX: number; maxY: number } {
    const half = textWidth(d.title) * 0.6;
    return { minX: d.titleX - half, minY: d.titleY - 17, maxX: d.titleX + half, maxY: d.titleY + 5 };
}

/**
 * 内容的包围盒（类框那一圈，加上图名那行——它也能拖）：默认取景与
 * 「框快蹭到画布边了没有」都按它算
 * @param d 手改模型
 * @returns 四至；什么都没有时退回 0 点
 */
export function classBounds(d: ClassDiagramModel): { minX: number; minY: number; maxX: number; maxY: number } {
    const boxes = new Map(d.classes.map(c => [c.id, boxOf(c)]));
    const lefts = d.classes.map(c => c.x - boxes.get(c.id)!.half), rights = d.classes.map(c => c.x + boxes.get(c.id)!.half);
    const tops = d.classes.map(c => c.y - boxes.get(c.id)!.height / 2), bottoms = d.classes.map(c => c.y + boxes.get(c.id)!.height / 2);
    if (d.title) {
        const t = titleBounds(d);
        lefts.push(t.minX); rights.push(t.maxX); tops.push(t.minY); bottoms.push(t.maxY);
    }
    return {
        minX: Math.min(...(lefts.length ? lefts : [0])), minY: Math.min(...(tops.length ? tops : [0])),
        maxX: Math.max(...(rights.length ? rights : [0])), maxY: Math.max(...(bottoms.length ? bottoms : [0])),
    };
}

/**
 * 把模型重画成整张 SVG：与渲染管线同一套视觉——渐变框、发丝边、分隔线、宋体、
 * 六种关系的线与端头、顶部标题、接口的棒棒糖
 * @param d 手改模型 @param armed 单击选中的那颗类（亮删类叉；画布交互态，存盘那份别带它）
 * @param view 钉死的取景框（手改工作区用：拖动不改取景，画上的东西纹丝不动）；不传按内容包围盒算（存盘那份）
 * @param tips 带不带浏览器原生提示「双击进入设置」（只给手改区画；存盘、查看器不要）
 * @returns 可直接当图用的 SVG 原文
 */
export function composeClassDiagram(d: ClassDiagramModel, armed?: string, view?: CanvasView, tips = false): string {
    /* 视图：给了就用给的；没给按内容包围盒四周留 MARGIN*2 */
    const bounds = classBounds(d);
    const minX = view?.minX ?? bounds.minX - MARGIN * 2;
    const minY = view?.minY ?? bounds.minY - MARGIN * 2;
    const maxX = view ? view.minX + view.w : bounds.maxX + MARGIN * 2;
    const maxY = view ? view.minY + view.h : bounds.maxY + MARGIN * 2;

    const parts: string[] = [];
    parts.push(`<svg xmlns="http://www.w3.org/2000/svg" data-diagram="class" data-routing="${d.routing}" viewBox="${r2(minX)} ${r2(minY)} ${r2(maxX - minX)} ${r2(maxY - minY)}">`);
    /* 根 style 里不许出现 '>'：外层的标题注入与视图改写都靠 indexOf('>') 找 <svg> 标签的收尾，
       块里出现子选择器会把注入点推进到块中间（所以下面一律逗号后不换行、不写 > 选择器） */
    parts.push(`<style type="text/css">text{font-family:${editorText.font};font-size:${editorText.size}px;fill:#333;}</style>`);
    parts.push(`<defs>` +
        `<linearGradient id="${CLASS_STYLE.cls.grad.id}" x1="0" y1="0" x2="1" y2="1">` +
        `<stop offset="0" stop-color="${CLASS_STYLE.cls.grad.from}"/><stop offset="1" stop-color="${CLASS_STYLE.cls.grad.to}"/></linearGradient>` +
        `<linearGradient id="${CLASS_STYLE.iface.grad.id}" x1="0" y1="0" x2="1" y2="1">` +
        `<stop offset="0" stop-color="${CLASS_STYLE.iface.grad.from}"/><stop offset="1" stop-color="${CLASS_STYLE.iface.grad.to}"/></linearGradient>` +
        `</defs>`);

    /* 关系线先画（后画的类框盖住扎进框内的线段），端头画在最后（最上层，不被框盖）。
       点串由 routesOf 一处给：画与命中同源——带着原图走法的照抄，没有的照这条线记下的档现排 */
    const routes = routesOf(d);
    const heads: string[] = [];
    const labels: string[] = [];
    for (const [i, e] of d.edges.entries()) {
        const points = routes[i];
        if (!points) continue;   // 认不出两头、两心重合这类退化边：线与端头都不画（与老版同一条）
        const style = CLASS_RELATIONS[e.kind];
        const dash = style.dash ? ' stroke-dasharray="2 2"' : '';
        /* 走法逐条记下来（这条线是哪支笔画的）：手改区再打开时就照它重排，不再拿几何反推 */
        const mode = ` data-mode="${e.mode ?? defaultModeOf(d)}"`;
        const virtual = e.kind === 'generalize' && e.virtual ? ' data-virtual="true"' : '';
        const label = e.label === undefined ? '' : ` data-label="${attrText(e.label)}"`;
        const fromMult = e.fromMult === undefined ? '' : ` data-from-mult="${attrText(e.fromMult)}"`;
        const toMult = e.toMult === undefined ? '' : ` data-to-mult="${attrText(e.toMult)}"`;
        const ink = `M${points.map(p => `${r2(p.x)},${r2(p.y)}`).join('L')}`;
        parts.push(`<path d="${ink}" fill="none" data-kind="${e.kind}" ` +
            `class="${relLineClass(e.kind)}" data-from="${e.a}" data-to="${e.b}"${virtual}${mode}${label}${fromMult}${toMult} stroke="${style.color}" stroke-width="${EDGE_W}"${dash}/>`);
        /* 关系线只有 1px 宽，原生提示得挂一条 12px 的透明命中带上，指针靠近线就能浮出来（只给手改区画） */
        if (tips)
            parts.push(`<path class="xiao-rel-tip" d="${ink}" fill="none" stroke="transparent" stroke-width="12" pointer-events="stroke">` +
                `<title>双击进入设置</title></path>`);
        /* 线上的字与两端重数：白描边垫在字下、线不穿字；重数贴着自己的那一头，往框外让一截 */
        const first = points[0]!, second = points[1]!, last = points[points.length - 1]!, prev = points[points.length - 2]!;
        if (e.label !== undefined && e.label !== '') {
            const mid = midpointOf(points);
            labels.push(`<text class="xiao-rel-label" x="${r2(mid.x)}" y="${r2(mid.y - 6)}" text-anchor="middle" font-size="12" `
                + `fill="#333333" paint-order="stroke" stroke="#FFFFFF" stroke-width="3" stroke-linejoin="round">${esc(e.label)}</text>`);
        }
        const multText = (value: string | undefined, at: ActPoint, out: [number, number]): void => {
            if (value === undefined || value === '') return;
            labels.push(`<text class="xiao-rel-mult" x="${r2(at.x + out[0] * 12)}" y="${r2(at.y + out[1] * 12)}" text-anchor="middle" font-size="12" `
                + `fill="#333333" paint-order="stroke" stroke="#FFFFFF" stroke-width="3" stroke-linejoin="round">${esc(value)}</text>`);
        };
        multText(e.fromMult, first, away(first, second));
        multText(e.toMult, last, away(last, prev));
        /* 虚拟继承：<<virtual>> 立在线的弧长中点，白描边垫在字下、线不穿字 */
        if (virtual) {
            const mid = midpointOf(points);
            labels.push(`<text class="xiao-rel-virtual" x="${r2(mid.x)}" y="${r2(mid.y + 4)}" text-anchor="middle" font-size="12" `
                + `fill="#333333" paint-order="stroke" stroke="#FFFFFF" stroke-width="3" stroke-linejoin="round">&lt;&lt;virtual&gt;&gt;</text>`);
        }
        /* 起点：菱形尖钉在线端（手改区的线本就从框边起笔，不存在卡片那套旧版渲染器缩回 17.25 的挂点，
           再回让就悬空外飘）；终点：箭头一律在 b 端。方向都顺**这条线**量，请见 away */
        if (style.tail) heads.push(headAt(away(first, second), first, e.kind, style.tail));
        heads.push(headAt(away(last, prev), last, e.kind, style.head));
    }

    for (const c of d.classes) parts.push(nodeGroup(c, armed === c.id, tips));
    /* 标题画在类框之后、端头之前：与用例图那套同一个层次。
       data-title 得带值（写 `data-title=""`）：重画出来的这份 SVG 要交给 <img> 解码成
       PNG，那条路走的是严格 XML 解析，裸属性名会被判「mandates value for attribute」而整张解不出来 */
    if (d.title)
        parts.push(`<g class="xiao-title" data-title="" style="cursor:grab" transform="translate(${r2(d.titleX)},${r2(d.titleY)})">` +
            `<text text-anchor="middle" font-size="17" font-weight="bold" fill="#333">${esc(d.title)}</text></g>`);
    parts.push(heads.join(''), labels.join(''), '</svg>');
    return parts.join('');
}

/**
 * 拖动一个类：碰它的线摘掉原图走法，但两头端口锁住——跟着这颗框平移它那一头，
 * 另一头钉在原处；中间交仿 ELK 那支重排。八向走法（原图有斜段）没有端口，仍交原来那支
 * @param d 模型 @param id 哪个类 @param x 新中心 x @param y 新中心 y
 * @returns 新模型（原对象不动）；id 对不上原样返回
 */
export function moveClass(d: ClassDiagramModel, id: string, x: number, y: number): ClassDiagramModel {
    const old = d.classes.find(c => c.id === id);
    if (!old) return d;
    return {
        ...d,
        classes: d.classes.map(c => c.id === id ? { ...c, x, y } : c),
        edges: movedEdges(d, id, x - old.x, y - old.y),
    };
}

/**
 * 拖图名：锚点（text-anchor=middle 的那一点、y 是基线）记进模型，字本身不动。
 * 图名不是类，碰不到关系线，改的只有这两个字段
 * @param d 模型 @param x 新锚点 x @param y 新基线 y
 * @returns 新模型（原对象不动）
 */
export function moveTitle(d: ClassDiagramModel, x: number, y: number): ClassDiagramModel {
    return d.titleX === x && d.titleY === y ? d : { ...d, titleX: x, titleY: y };
}

/**
 * 拖完一颗类之后的关系表：碰它的线摘掉走法；原图是正交走法的把两头端口收下来，
 * 被拖那一头跟着平移（另一头不动），重画时照端口排仿 ELK 的折线
 * @param d 模型 @param id 拖的是哪颗类 @param dx 横向位移 @param dy 纵向位移
 * @returns 改好的关系表；没碰它的原样保留
 */
function movedEdges(d: ClassDiagramModel, id: string, dx: number, dy: number): ClassEdge[] {
    const boxById = new Map(d.classes.map(c => {
        const box = boxOf(c);
        return [c.id, { x: c.x - box.half, y: c.y - box.height / 2, w: box.half * 2, h: box.height }];
    }));
    return d.edges.map(e => {
        if (e.a !== id && e.b !== id) return e;
        const boxA = boxById.get(e.a), boxB = boxById.get(e.b);
        const ports = e.ports ?? (e.route && boxA && boxB ? portsOfRoute(boxA, boxB, e.route) : null);
        if (!ports) return { ...e, route: undefined, ports: undefined };
        const shift = (port: ElkPort): ElkPort => ({ at: { x: port.at.x + dx, y: port.at.y + dy }, side: port.side });
        return {
            ...e, route: undefined,
            ports: { from: e.a === id ? shift(ports.from) : ports.from, to: e.b === id ? shift(ports.to) : ports.to },
        };
    });
}

/** @param c 一颗类 @returns 它在画布上的矩形 */
function rectOf(c: ClassNode): ActRect {
    const box = boxOf(c);
    return { x: c.x - box.half, y: c.y - box.height / 2, w: box.half * 2, h: box.height };
}

/**
 * 框换了尺寸之后，把落在这颗框上的端口按它在旧边上的相对位置挪到新边
 * @param port 旧端口 @param before 旧框 @param after 新框
 * @returns 新端口（边不变）
 */
function reprojectPort(port: ElkPort, before: ActRect, after: ActRect): ElkPort {
    const upright = port.side === 'top' || port.side === 'bottom';
    const ratio = upright
        ? (before.w > 0 ? (port.at.x - before.x) / before.w : 0.5)
        : (before.h > 0 ? (port.at.y - before.y) / before.h : 0.5);
    const k = Math.max(0, Math.min(1, ratio));
    if (upright)
        return { side: port.side, at: { x: after.x + after.w * k, y: port.side === 'top' ? after.y : after.y + after.h } };
    return { side: port.side, at: { x: port.side === 'left' ? after.x : after.x + after.w, y: after.y + after.h * k } };
}

/**
 * 一颗类的框换了尺寸（改名/增删成员/换种类）之后：碰它的线摘掉旧走法、端口重新落到新框边上，
 * 其余照旧——重画仍走仿 ELK 那支，不会因为端口被清掉就退回自家走线器排成 0 拐
 * @param d 旧模型 @param id 哪颗类 @param after 改完的那颗类（新几何）
 * @returns 改好的关系表
 */
function regeometryEdges(d: ClassDiagramModel, id: string, after: ClassNode): ClassEdge[] {
    const before = d.classes.find(c => c.id === id);
    if (!before) return d.edges;
    const oldBox = rectOf(before), newBox = rectOf(after);
    const boxes = new Map(d.classes.map(c => [c.id, rectOf(c)]));
    return d.edges.map(e => {
        if (e.a !== id && e.b !== id) return e;
        const boxA = boxes.get(e.a), boxB = boxes.get(e.b);
        const ports = e.ports ?? (e.route && boxA && boxB ? portsOfRoute(boxA, boxB, e.route) : null);
        if (!ports) return { ...e, route: undefined, ports: undefined };
        return {
            ...e, route: undefined,
            ports: {
                from: e.a === id ? reprojectPort(ports.from, oldBox, newBox) : ports.from,
                to: e.b === id ? reprojectPort(ports.to, oldBox, newBox) : ports.to,
            },
        };
    });
}

/**
 * 一条关系自己没记档时用哪支笔：照这张图的整档（'elk' → 正交型，'own' → 八向型）。
 * 图档是抽取时从根标签读进来的（老文件没有就按当前全局开关补），绝不拿线的几何去数
 * @param d 模型
 * @returns 八向型或正交型
 */
function defaultModeOf(d: ClassDiagramModel): EdgeMode {
    return d.routing === 'elk' ? 'manhattan' : 'diagonal';
}

/**
 * 类名闸：折成一行、非空、不超长、不含禁用字符
 * @param name 用户打的类名
 * @returns 归一后的名字；不合格给 null
 */
export function cleanClassName(name: string): string | null {
    const text = oneLine(name);
    return text && text.length <= NAME_MAX && !NAME_FORBIDDEN.test(text) ? text : null;
}

/** 设置弹窗里攒的一颗类：名字、种类与成员（成员正文不含可见性记号） */
export type ClassDraft = { name: string; kind: 'class' | 'interface'; members: ClassMember[] };

/**
 * 一颗类在设置弹窗里的初值（成员拷一份，改草稿不动模型）
 * @param c 一颗类
 * @returns 名字、种类与成员
 */
export function classDraftOf(c: ClassNode): ClassDraft {
    return { name: c.name, kind: c.kind, members: c.members.map(m => ({ ...m })) };
}

/**
 * 把设置弹窗里攒的那份一次落到模型上：名字、种类、成员一起换；碰到的关系线走法作废
 * @param d 模型 @param id 哪颗类 @param draft 弹窗草稿
 * @returns 新模型；名字或某条成员不合规时给问题
 */
export function applyClassDraft(d: ClassDiagramModel, id: string, draft: ClassDraft):
    { model: ClassDiagramModel } | { problem: string } {
    const node = d.classes.find(c => c.id === id);
    if (!node) return { problem: '找不到这个类' };
    const name = cleanClassName(draft.name);
    if (!name) return { problem: '类名不合规：不能为空，也不能含空白与 {}()"<>|:;,#\\ 这些字符' };

    const members: ClassMember[] = [];
    for (const [i, m] of draft.members.entries()) {
        const text = normalizeMember(m.text);
        if (m.text.trim() && !text) return { problem: `第 ${i + 1} 条成员不合规` };
        if (text) members.push({ visibility: m.visibility, text });
    }

    const same = name === node.name && draft.kind === node.kind
        && members.length === node.members.length
        && members.every((m, i) => m.visibility === node.members[i]!.visibility && m.text === node.members[i]!.text);
    if (same) return { model: d };
    const after: ClassNode = { ...node, name, kind: draft.kind, members };
    return {
        model: {
            ...d,
            classes: d.classes.map(c => c.id === id ? after : c),
            edges: regeometryEdges(d, id, after),
        },
    };
}

/**
 * 改一个类的名字：过命名闸（不合格就原样返回，工作区里那一下白改比画出一张废图强）
 * @param d 模型 @param id 哪个类 @param name 新名字
 * @returns 新模型（原对象不动）
 */
export function renameClass(d: ClassDiagramModel, id: string, name: string): ClassDiagramModel {
    const text = oneLine(name);
    if (!text || text.length > NAME_MAX || NAME_FORBIDDEN.test(text)) return d;
    const node = d.classes.find(c => c.id === id);
    if (!node) return d;
    /* 几何跟着文字变：端口按新旧框的相对位置挪，重画仍走仿 ELK 那支 */
    const after: ClassNode = { ...node, name: text };
    return { ...d, classes: d.classes.map(c => c.id === id ? after : c), edges: regeometryEdges(d, id, after) };
}

/**
 * 删一个成员行：手改区把输入框清空提交就是删这一行，框高随行数缩
 * @param d 模型 @param id 哪颗类 @param row 第几行（members 的下标）
 * @returns 新模型（原对象不动）；行号越界原样返回
 */
export function removeMember(d: ClassDiagramModel, id: string, row: number): ClassDiagramModel {
    const node = d.classes.find(c => c.id === id);
    if (!node || node.members[row] === undefined) return d;
    const after: ClassNode = { ...node, members: node.members.filter((_, i) => i !== row) };
    return { ...d, classes: d.classes.map(c => c.id === id ? after : c), edges: regeometryEdges(d, id, after) };
}

/**
 * 往成员表尾加一行（设置弹窗里加属性/方法走的是弹窗自己的草稿，这里留给模型层调用）
 * @param d 模型 @param id 哪颗类 @param method true=方法（带括号排进方法区）false=属性
 * @returns 新模型（原对象不动）；新行落在 members 尾上
 */
export function addMember(d: ClassDiagramModel, id: string, method: boolean): ClassDiagramModel {
    const node = d.classes.find(c => c.id === id);
    if (!node) return d;
    const fresh: ClassMember = { visibility: '+', text: method ? 'new()' : 'new' };
    const after: ClassNode = { ...node, members: [...node.members, fresh] };
    return { ...d, classes: d.classes.map(c => c.id === id ? after : c), edges: regeometryEdges(d, id, after) };
}

/**
 * 换这颗节点的种类：类 ↔ 接口（框的配色、棒棒糖跟着换）
 * @param d 模型 @param id 哪颗类 @param kind 新的种类
 * @returns 新模型（原对象不动）；没这颗或种类没变就原样奉还
 */
export function setClassKind(d: ClassDiagramModel, id: string, kind: ClassNode['kind']): ClassDiagramModel {
    const hit = d.classes.find(c => c.id === id);
    if (!hit || hit.kind === kind) return d;
    /* 换种后框宽可能变（接口给棒棒糖让位）：端口按新旧框的相对位置挪，重画仍走仿 ELK 那支 */
    const after: ClassNode = { ...hit, kind };
    return { ...d, classes: d.classes.map(c => c.id === id ? after : c), edges: regeometryEdges(d, id, after) };
}

/** @param taken 已用的名字 @param base 想要的 @returns 没被占就用 base，占了就在后面缀 2、3… */
function freshName(taken: string[], base: string): string {
    const used = new Set(taken);
    if (!used.has(base)) return base;
    let i = 2;
    while (used.has(`${base}${i}`)) i++;
    return `${base}${i}`;
}

/**
 * 往画布上加一颗类/接口：名字与 id 都挑一个没被占的
 * @param d 模型 @param x 框心 x @param y 框心 y @param kind 类或接口
 * @returns 新模型（原对象不动）
 */
export function addClass(d: ClassDiagramModel, x: number, y: number, kind: ClassNode['kind'] = 'class'): ClassDiagramModel {
    /* id 避开已有的 id 与类名：源里先认 id 再认名字，撞上名字会把别人的关系抢过来 */
    const id = freshName([...d.classes.map(c => c.id), ...d.classes.map(c => c.name)],
        kind === 'interface' ? 'iface' : 'cls');
    const name = freshName(d.classes.map(c => c.name), kind === 'interface' ? 'NewInterface' : 'NewClass');
    return { ...d, classes: [...d.classes, { id, kind, name, members: [], x, y }] };
}

/**
 * 两颗类之间加一条关系
 * @param d 模型 @param a 起点（菱形端/子类端） @param b 终点（箭头端/父类端）
 * @param kind 关系种类（默认关联）
 * @returns 新模型；两头不对、同一颗、或同向已经有一条就原样返回
 */
export function addRelation(d: ClassDiagramModel, a: string, b: string, kind: ClassRelationKind = 'assoc'): ClassDiagramModel {
    if (a === b || !d.classes.some(c => c.id === a) || !d.classes.some(c => c.id === b)) return d;
    if (d.edges.some(e => e.a === a && e.b === b && e.kind === kind)) return d;
    return { ...d, edges: [...d.edges, { a, b, kind }] };
}

/**
 * 删一条关系线
 * @param d 模型 @param index 哪条关系（d.edges 的下标）
 * @returns 新模型（原对象不动）；号越界就原样奉还
 */
export function removeEdge(d: ClassDiagramModel, index: number): ClassDiagramModel {
    if (!d.edges[index]) return d;
    return { ...d, edges: d.edges.filter((_, i) => i !== index) };
}

/**
 * 换这条关系的种类
 * @param d 模型 @param index 哪条关系 @param kind 新的关系种类
 * @returns 新模型（原对象不动）；号越界或种类没变就原样奉还
 */
export function setRelationKind(d: ClassDiagramModel, index: number, kind: ClassRelationKind): ClassDiagramModel {
    if (!d.edges[index] || d.edges[index]!.kind === kind) return d;
    return { ...d, edges: d.edges.map((e, i) => i === index ? { ...e, kind } : e) };
}

/**
 * 换这条继承的虚实：标成虚拟继承（线上立 «virtual»）
 * @param d 模型 @param index 哪条关系 @param virtual 是否虚拟继承
 * @returns 新模型（原对象不动）；号越界就原样奉还
 */
export function setRelationVirtual(d: ClassDiagramModel, index: number, virtual: boolean): ClassDiagramModel {
    if (!d.edges[index]) return d;
    return { ...d, edges: d.edges.map((e, i) => i === index ? { ...e, virtual: virtual || undefined } : e) };
}

/**
 * 换关系上的字（JSON 里的 label）
 * @param d 模型 @param index 哪条关系 @param label 新字；空串=清掉
 * @returns 新模型（原对象不动）
 */
export function setRelationLabel(d: ClassDiagramModel, index: number, label: string): ClassDiagramModel {
    if (!d.edges[index]) return d;
    return { ...d, edges: d.edges.map((one, i) => i === index ? { ...one, label: label.trim() } : one) };
}

/**
 * 换关系某一端的重数（JSON 里的 fromMult / toMult）
 * @param d 模型 @param index 哪条关系 @param side 起点端（from）还是终点端（to） @param value 新重数；空串=清掉
 * @returns 新模型（原对象不动）
 */
export function setRelationMult(d: ClassDiagramModel, index: number, side: 'from' | 'to', value: string): ClassDiagramModel {
    if (!d.edges[index]) return d;
    const key = side === 'from' ? 'fromMult' : 'toMult';
    return { ...d, edges: d.edges.map((one, i) => i === index ? { ...one, [key]: value.trim() } : one) };
}

/**
 * 删一颗类：连同两端碰它的关系线一起清（线不许悬空）
 * @param d 模型 @param id 哪颗类
 * @returns 新模型（原对象不动）
 */
export function removeClass(d: ClassDiagramModel, id: string): ClassDiagramModel {
    return { ...d, classes: d.classes.filter(c => c.id !== id), edges: d.edges.filter(e => e.a !== id && e.b !== id) };
}

/**
 * 换这条关系的笔法：八向型 ↔ 正交型。原图那条线与它锁住的端口一并作废——
 * 换了笔就得让新笔重排，留着旧线等于换了个样
 * @param d 模型 @param index 哪条关系（d.edges 的下标）
 * @returns 新模型（原对象不动）；号越界就原样奉还
 */
export function toggleEdge(d: ClassDiagramModel, index: number): ClassDiagramModel {
    const one = d.edges[index];
    if (!one) return d;
    const flipped: ClassEdge = {
        ...one, mode: (one.mode ?? defaultModeOf(d)) === 'manhattan' ? 'diagonal' : 'manhattan',
        route: undefined, ports: undefined,
    };
    return { ...d, edges: d.edges.map((e, i) => i === index ? flipped : e) };
}

/** 设置弹窗里攒的一条关系：种类、线上字、两端重数、虚实与走法档 */
export type EdgeDraft = {
    kind: ClassRelationKind;
    label: string;
    fromMult: string;
    toMult: string;
    virtual: boolean;
    route: EdgeMode;
};

/**
 * 这条关系眼下的笔法：记下来的是哪支就哪支；老文件没记过就按图的整档
 * @param d 模型 @param e 一条关系
 * @returns 八向型或正交型
 */
export function routeModeOf(d: ClassDiagramModel, e: ClassEdge): EdgeMode {
    return e.mode ?? defaultModeOf(d);
}

/**
 * 一条关系在设置弹窗里的初值
 * @param d 模型（判走法档要看图的来路） @param e 一条关系
 * @returns 种类、线上字、两端重数、虚实与走法档
 */
export function edgeDraftOf(d: ClassDiagramModel, e: ClassEdge): EdgeDraft {
    return {
        kind: e.kind, label: e.label ?? '', fromMult: e.fromMult ?? '', toMult: e.toMult ?? '',
        virtual: e.virtual === true, route: routeModeOf(d, e),
    };
}

/**
 * 把设置弹窗里攒的那份一次落到一条关系上；没碰过的字与重数保持 undefined（回写源时原样留着）。
 * 走法没动过就仍按原图重放；选成八向型要中心连中心，原图那条线与它锁住的端口一并作废
 * @param d 模型 @param index 哪条关系 @param draft 弹窗草稿
 * @returns 新模型；号越界时给问题
 */
export function applyEdgeDraft(d: ClassDiagramModel, index: number, draft: EdgeDraft):
    { model: ClassDiagramModel } | { problem: string } {
    const one = d.edges[index];
    if (!one) return { problem: '找不到这条关系' };
    const keep = (value: string, before: string | undefined): string | undefined =>
        value.trim() === '' && before === undefined ? undefined : value.trim();
    const virtual = draft.kind === 'generalize' && draft.virtual ? true : undefined;
    const label = keep(draft.label, one.label), fromMult = keep(draft.fromMult, one.fromMult), toMult = keep(draft.toMult, one.toMult);
    /* 走法照选的记：跟眼下这支笔一样就当没动（原图那条线留着），换了笔才让原线作废重排 */
    const before = routeModeOf(d, one);
    const mode: EdgeMode = draft.route;
    const same = draft.kind === one.kind && virtual === one.virtual && label === one.label
        && fromMult === one.fromMult && toMult === one.toMult && mode === before;
    if (same) return { model: d };
    return {
        model: {
            ...d,
            edges: d.edges.map((e, i) => i === index ? {
                ...e, kind: draft.kind, virtual, label, fromMult, toMult, mode,
                ...(mode === before ? {} : { route: undefined, ports: undefined }),
            } : e),
        },
    };
}

/**
 * 改图名：标题不在 classes 里（它是模型顶层的 title 字段），所以不能借 renameClass 那条路
 * @param d 模型 @param title 新图名；空串（或只剩空白）当作没改
 * @returns 新模型（原对象不动）
 */
export function renameTitle(d: ClassDiagramModel, title: string): ClassDiagramModel {
    const text = oneLine(title);
    if (!text) return d;
    return { ...d, title: text };
}

/**
 * 成员正文归一化：折成一行、摘掉用户自己打的记号；属性行的 `名字 : 类型` 冒号两旁各折出一格，
 * 方法行（带括号）照用户打的排法原样收。这份文本只进 SVG 渲染，不回写 .mmd
 * @param text 用户打的正文（记号本身由按钮管，这儿只管记号后面那截）
 * @returns 归一后的正文；空、超长、带禁用字符时 null
 */
export function normalizeMember(text: string): string | null {
    const line = oneLine(text);
    if (!line || line.length > MEMBER_MAX) return null;
    /* 记号是按钮管的，用户手打的这一个摘掉 */
    const clean = line.replace(/^[+\-#]\s*/, '');
    /* 方法行自带括号（参数表就在里面，冒号也跟着进来）：只拦真正会坏事的，排法照用户打的 */
    if (/[()]/.test(clean)) return MEMBER_CLEAN_BAD.test(clean) ? null : clean;
    /* 属性行走「名字 : 类型」：冒号两旁各折出一格，至多一个冒号 */
    const spaced = clean.replace(/^([^:()\s][^:()]*?)\s*:\s*([^:]+)$/, '$1 : $2');
    return spaced && !MEMBER_CLEAN_BAD.test(spaced) && spaced.split(':').length <= 2 ? spaced : null;
}

/**
 * 改一行成员的文字
 * @param d 模型 @param id 哪个类 @param row 第几行（c.members 的下标）
 * @param text 新正文（可见性记号由 setVisibility 管，这儿只管记号后面那截）
 * @returns 新模型（原对象不动）；归一不过就原样返回
 */
export function renameMember(d: ClassDiagramModel, id: string, row: number, text: string): ClassDiagramModel {
    const clean = normalizeMember(text);
    if (!clean) return d;
    const node = d.classes.find(c => c.id === id);
    if (!node) return d;
    const after: ClassNode = { ...node, members: node.members.map((m, i) => i === row ? { ...m, text: clean } : m) };
    return { ...d, classes: d.classes.map(c => c.id === id ? after : c), edges: regeometryEdges(d, id, after) };
}

/**
 * 换一行成员的可见性（输入框左边那颗按钮：公有 / 私有 / 保护）
 * @param d 模型 @param id 哪个类 @param row 第几行 @param visibility 新的档
 * @returns 新模型（原对象不动）
 */
export function setVisibility(d: ClassDiagramModel, id: string, row: number, visibility: Visibility): ClassDiagramModel {
    return { ...d, classes: d.classes.map(c => c.id === id ? {
        ...c,
        members: c.members.map((m, i) => i === row ? { ...m, visibility } : m),
    } : c) };
}

/** 与 classDsl.ts 的 NAME_FORBIDDEN / MEMBER_FORBIDDEN 同一套闸（跨树只引得来类型，值各留一份、注释互指） */
const NAME_FORBIDDEN = /[\s{}()"<>|:;,#\\]|[\u0000-\u001f]/;
/* 手改区的录入比结构化入参松一档：成员文本只进 SVG 渲染、不回写 .mmd，括号是方法行的参数表得放行；
   余下与 classDsl.ts 的 MEMBER_FORBIDDEN 同——{} 与不可见字符仍禁 */
const MEMBER_CLEAN_BAD = /[{}]|[\u0000-\u001f]/;
/** 名字与成员的长度上限：同 classDsl.ts（名字 64、成员 80） */
const NAME_MAX = 64;
const MEMBER_MAX = 80;
