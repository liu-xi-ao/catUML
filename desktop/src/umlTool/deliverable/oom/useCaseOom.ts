/*
 * 用例图 → PowerDesigner .oom（XML）。把 .xiao 里那份用例图抄进 PowerDesigner 16 的
 * 面向对象模型：参与者落成 Actor、用例落成 UseCase，普通关联落成 UseCaseAssociation，
 * include / extend 落成带刻板的 Dependency，泛化落成 Generalization。
 *
 * 内容保住是底线：两份名单、每一条关系与标题都写进去。坐标优先照 .xiao 里那张成品 SVG
 * 的节点位置映射——参与者与用例在图上怎么摆，OOM 里就怎么摆，连线跟着原图走；没带 SVG
 * 或认不出节点时退回老办法：参与者沿左侧一列排开，用例在右侧摆成一到两列。
 *
 * 样板参考本机 PowerDesigner 16.5 亲手建的用例图：ObjectLanguage / WSDL 扩展这条快捷
 * 方式与对应 TargetModels 得在；用例图在 OOM 里是 UseCaseDiagram，关联的 Object1 是
 * 用例、Object2 是参与者；泛化的 Object1 是父、Object2 是子（箭头落在目的端）。
 */

import { extractDiagram } from '../../editor/usecaseEditor.ts';
import type { UseCaseKind, UseCaseSchema } from '../../validation/useCaseValidation.ts';
import { useCasePartsOf } from '../../layout/usecaseLayout/model.ts';
import { APP_NAME } from '../../../brand.ts';
import { borderPoint, esc, guid, idFactory, LINK_PAD, now, scaleOf, section, shortcutXml, targetXml } from './oomShared.ts';

/* ---------------- 版面常量（PowerDesigner 的坐标单位，y 向上为正） ---------------- */

/** 参与者与用例的原生尺寸（照样板量的） */
const ACTOR_W = 4800;
const ACTOR_H = 3600;
const UC_W = 7200;
const UC_H = 5400;
/** 两列参与者/用例之间的中心距与左右留白 */
const ACTOR_PITCH = 5600;
const UC_PITCH = 7600;
const COL_GAP = 5200;
/** 用例超过这个数就分两列摆 */
const UC_SINGLE_COLUMN_MAX = 10;
/** 没有 SVG 可映射时的兜底比例：按渲染里用例椭圆直径约 190px 估的 */
const SVG_FALLBACK_SCALE = 38;

/* ---------------- 版面计算 ---------------- */

/** 落好位的参与者或用例 */
type PlacedNode = {
    id: string;
    label: string;
    kind: 'actor' | 'usecase';
    centerX: number;
    centerY: number;
    width: number;
    height: number;
    modelId: string;
    symbolId: string;
};
/** 一条关系的落点：两端符号与这条直线 */
type PlacedLink = {
    relation: { from: string; to: string; kind: UseCaseKind };
    from: PlacedNode;
    to: PlacedNode;
    points: [[number, number], [number, number]];
    modelId: string;
    symbolId: string;
};
/** 一趟版面算下来的全部位置 */
type Layout = { actors: PlacedNode[]; useCases: PlacedNode[]; links: PlacedLink[] };

/**
 * 先按入参名单发好节点：id、标签、种类与原生尺寸，坐标留给下面两种摆法填
 * @param spec 消毒后的入参
 * @returns 参与者与用例，中心都暂在原点
 */
function nodesOf(spec: UseCaseSchema): { actors: PlacedNode[]; useCases: PlacedNode[] } {
    const parts = useCasePartsOf(spec);
    return {
        actors: parts.actors.map((node, i) => ({
            id: `A${i + 1}`, label: node.label, kind: 'actor', centerX: 0, centerY: 0,
            width: ACTOR_W, height: ACTOR_H, modelId: '', symbolId: '',
        })),
        useCases: parts.useCases.map((node, i) => ({
            id: `U${i + 1}`, label: node.label, kind: 'usecase', centerX: 0, centerY: 0,
            width: UC_W, height: UC_H, modelId: '', symbolId: '',
        })),
    };
}

/**
 * 铺开整张用例图：位置优先照成品 SVG，认不出再退回网格，最后连直线
 * @param spec 消毒后的入参 @param svg .xiao 里的成品 SVG（没有就传空串）
 * @returns 参与者、用例与关系线
 */
function layoutUseCases(spec: UseCaseSchema, svg: string): Layout {
    const parts = useCasePartsOf(spec);
    const { actors, useCases } = nodesOf(spec);

    /* 1. 位置：照原图映射；认不出节点就按老网格排 */
    if (!mapFromSvg(svg, [...actors, ...useCases])) placeOnGrid(actors, useCases);

    /* 2. 关系：源里的节点 id 换成图上的 A/U 号，两心连线各自收到边框上 */
    const renderIdOf = new Map<string, string>();
    parts.actors.forEach((node, i) => renderIdOf.set(node.id, `A${i + 1}`));
    parts.useCases.forEach((node, i) => renderIdOf.set(node.id, `U${i + 1}`));
    const byId = new Map([...actors, ...useCases].map(node => [node.id, node]));
    const links: PlacedLink[] = parts.relations.flatMap(relation => {
        const from = byId.get(renderIdOf.get(relation.from) ?? relation.from);
        const to = byId.get(renderIdOf.get(relation.to) ?? relation.to);
        return from && to ? [{ relation, from, to, points: borderPoints(from, to), modelId: '', symbolId: '' }] : [];
    });
    return { actors, useCases, links };
}

/**
 * 网格兜底：参与者沿左列往下排、整体竖向居中，用例在右侧一到两列
 * @param actors 参与者 @param useCases 用例
 * @returns 无（就地填中心坐标）
 */
function placeOnGrid(actors: PlacedNode[], useCases: PlacedNode[]): void {
    actors.forEach((node, i) => {
        node.centerX = ACTOR_W / 2;
        node.centerY = rowCenter(i, actors.length, ACTOR_PITCH);
    });
    const columns = useCases.length <= UC_SINGLE_COLUMN_MAX ? 1 : 2;
    const rows = Math.ceil(useCases.length / columns);
    const firstX = (actors.length > 0 ? ACTOR_W : 0) + COL_GAP + UC_W / 2;
    useCases.forEach((node, i) => {
        node.centerX = firstX + Math.floor(i / rows) * (UC_W + COL_GAP);
        node.centerY = rowCenter(i % rows, rows, UC_PITCH);
    });
}

/**
 * 把成品 SVG 里各节点的中心搬进 OOM 坐标：y 轴翻向（SVG 往下、OOM 往上），
 * 整张图摆在原点右侧、竖向以 0 为中心（与网格兜底同一档）；先按 A1/U1 认，认不出再按标签认
 * @param svg 成品 SVG 原文 @param nodes 待落位的参与者与用例
 * @returns 全部节点都认出来为 true；没有 SVG 或缺节点为 false（调用方退回网格）
 */
function mapFromSvg(svg: string, nodes: PlacedNode[]): boolean {
    const diagram = svg ? extractDiagram(svg) : null;
    if (!diagram) return false;
    const drawn = diagram.nodes.filter(node => node.kind === 'actor' || node.kind === 'usecase');
    const byId = new Map(drawn.map(node => [node.id, node] as const));
    const byLabel = new Map(drawn.map(node => [node.label, node] as const));

    const centerOf = new Map<string, [number, number]>();
    const used = new Set<string>();
    for (const node of nodes) {
        const match = byId.get(node.id) ?? byLabel.get(node.label);
        if (!match || match.kind !== node.kind || used.has(match.id)) return false;
        used.add(match.id);
        centerOf.set(node.id, [match.x, match.y]);
    }

    const points = [...centerOf.values()];
    const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
    const minX = Math.min(...xs), midY = (Math.min(...ys) + Math.max(...ys)) / 2;
    const left = Math.max(...nodes.map(node => node.width / 2));
    const scale = scaleOf(nodes.map(node => {
        const [x, y] = centerOf.get(node.id)!;
        return { x, y, width: node.width, height: node.height };
    }), SVG_FALLBACK_SCALE);
    for (const node of nodes) {
        const [x, y] = centerOf.get(node.id)!;
        node.centerX = Math.round((x - minX) * scale + left);
        node.centerY = Math.round((midY - y) * scale);
    }
    return true;
}

/** @param index 行号 @param count 总行数 @param pitch 行距 @returns 让这一列整体以 0 为中线排开 */
function rowCenter(index: number, count: number, pitch: number): number {
    return Math.round(((count - 1) / 2 - index) * pitch);
}

/**
 * 两个符号的中心连线，两端各自收到自己边框上
 * @param a 甲 @param b 乙
 * @returns 甲端与乙端的落点
 */
function borderPoints(a: PlacedNode, b: PlacedNode): [[number, number], [number, number]] {
    return [borderPoint(a, [b.centerX, b.centerY]), borderPoint(b, [a.centerX, a.centerY])];
}

/* ---------------- XML 拼装 ---------------- */

/**
 * 结构化用例图 → 整份 .oom 文本
 * @param spec 已消毒的结构化入参 @param fallbackTitle 源里没标题时用的名字
 * @param svg .xiao 里的成品 SVG（有就照图摆位）
 * @returns 可直接落盘的 XML
 */
export function useCaseSpecToOom(spec: UseCaseSchema, fallbackTitle: string, svg = ''): string {
    const title = (spec.title ?? '').trim() || fallbackTitle.trim() || 'UseCaseDiagram';
    const layout = layoutUseCases(spec, svg);
    const id = idFactory();
    const rootId = id(), modelId = id(), javaId = id(), wsdlId = id(), diagramId = id();
    const created = now();

    /* 1. 先发模型与符号 id：关系线要引用两端符号 */
    for (const node of [...layout.actors, ...layout.useCases]) {
        node.modelId = id();
        node.symbolId = id();
    }
    for (const link of layout.links) {
        link.modelId = id();
        link.symbolId = id();
    }
    const targetIds = [id(), id()];

    const out: string[] = [];
    out.push('<?xml version="1.0" encoding="UTF-8"?>');
    out.push(`<?PowerDesigner AppLocale="UTF16" ID="{${guid()}}" Label="" LastModificationDate="${created}" Name="ObjectOrientedModel_1" ` +
        `Objects="${13 + layout.actors.length + layout.useCases.length + layout.links.length}" ` +
        `Symbols="${layout.actors.length + layout.useCases.length + layout.links.length}" ` +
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
    out.push(`<c:DefaultDiagram><o:UseCaseDiagram Ref="${diagramId}"/></c:DefaultDiagram>`);

    /* 3. 用例图本体：连线符号在前、参与者与用例符号在后（线压在节点下） */
    out.push('<c:UseCaseDiagrams>');
    out.push(`<o:UseCaseDiagram Id="${diagramId}">`);
    out.push(`<a:ObjectID>${guid()}</a:ObjectID>`);
    out.push(`<a:Name>${esc(title)}</a:Name>`);
    out.push('<a:Code>UseCaseDiagram_1</a:Code>');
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
    for (const node of layout.actors) out.push(actorSymbolXml(node, created));
    for (const node of layout.useCases) out.push(useCaseSymbolXml(node, created));
    out.push('</c:Symbols>');
    out.push('</o:UseCaseDiagram>');
    out.push('</c:UseCaseDiagrams>');

    /* 4. 关系与名单：泛化、参与者、用例、关联、依赖（空的集合整段不写） */
    section(out, 'Generalizations', layout.links.filter(l => l.relation.kind === 'generalize'), link => generalizationXml(link, created));
    section(out, 'Actors', layout.actors, node => partyXml(node, 'Actor', created));
    out.push('<c:UseCases>');
    for (const node of layout.useCases) out.push(partyXml(node, 'UseCase', created));
    out.push('</c:UseCases>');
    section(out, 'UseCaseAssociations', layout.links.filter(l => l.relation.kind === 'assoc'), link => associationXml(link, created));
    section(out, 'Dependencies', layout.links.filter(l => l.relation.kind === 'include' || l.relation.kind === 'extend'),
        link => dependencyXml(link, created));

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

/** @returns 参与者或用例的模型对象：Name 与 Code 都写图上那句正文 */
function partyXml(node: PlacedNode, tag: 'Actor' | 'UseCase', created: number): string {
    return `<o:${tag} Id="${node.modelId}"><a:ObjectID>${guid()}</a:ObjectID>` +
        `<a:Name>${esc(node.label)}</a:Name><a:Code>${esc(node.label)}</a:Code>` +
        `<a:CreationDate>${created}</a:CreationDate><a:Creator>${APP_NAME}</a:Creator>` +
        `<a:ModificationDate>${created}</a:ModificationDate><a:Modifier>${APP_NAME}</a:Modifier></o:${tag}>`;
}

/** @returns 一条普通关联：Object1 是用例、Object2 是参与者 */
function associationXml(link: PlacedLink, created: number): string {
    const nth = link.symbolId.slice(1);
    return `<o:UseCaseAssociation Id="${link.modelId}"><a:ObjectID>${guid()}</a:ObjectID>` +
        `<a:Name>Association_${nth}</a:Name><a:Code>Association_${nth}</a:Code>` +
        `<a:CreationDate>${created}</a:CreationDate><a:Creator>${APP_NAME}</a:Creator>` +
        `<a:ModificationDate>${created}</a:ModificationDate><a:Modifier>${APP_NAME}</a:Modifier>` +
        `<c:Object1><o:${modelTag(link.to)} Ref="${link.to.modelId}"/></c:Object1>` +
        `<c:Object2><o:${modelTag(link.from)} Ref="${link.from.modelId}"/></c:Object2></o:UseCaseAssociation>`;
}

/** @returns 一条 include / extend 依赖：刻板写进 Stereotype，Object1 是被依赖的一方 */
function dependencyXml(link: PlacedLink, created: number): string {
    const nth = link.symbolId.slice(1);
    return `<o:Dependency Id="${link.modelId}"><a:ObjectID>${guid()}</a:ObjectID>` +
        `<a:Name>Dependency_${nth}</a:Name><a:Code>Dependency_${nth}</a:Code>` +
        `<a:CreationDate>${created}</a:CreationDate><a:Creator>${APP_NAME}</a:Creator>` +
        `<a:ModificationDate>${created}</a:ModificationDate><a:Modifier>${APP_NAME}</a:Modifier>` +
        `<a:Stereotype>${link.relation.kind}</a:Stereotype>` +
        `<c:Object1><o:${modelTag(link.to)} Ref="${link.to.modelId}"/></c:Object1>` +
        `<c:Object2><o:${modelTag(link.from)} Ref="${link.from.modelId}"/></c:Object2></o:Dependency>`;
}

/** @returns 一条泛化：Object1 是父、Object2 是子（与样板的存法一致，箭头才落在父身上） */
function generalizationXml(link: PlacedLink, created: number): string {
    const nth = link.symbolId.slice(1);
    return `<o:Generalization Id="${link.modelId}"><a:ObjectID>${guid()}</a:ObjectID>` +
        `<a:Name>Generalization_${nth}</a:Name><a:Code>Generalization_${nth}</a:Code>` +
        `<a:CreationDate>${created}</a:CreationDate><a:Creator>${APP_NAME}</a:Creator>` +
        `<a:ModificationDate>${created}</a:ModificationDate><a:Modifier>${APP_NAME}</a:Modifier>` +
        `<c:Object1><o:${modelTag(link.to)} Ref="${link.to.modelId}"/></c:Object1>` +
        `<c:Object2><o:${modelTag(link.from)} Ref="${link.from.modelId}"/></c:Object2></o:Generalization>`;
}

/** @returns 一条关系的符号：两端点直线 + 指到两端符号；泛化从子画到父（箭头落在父身上） */
function linkSymbolXml(link: PlacedLink, created: number): string {
    const kind = link.relation.kind;
    const tag = kind === 'assoc' ? 'UseCaseAssociationSymbol' : kind === 'generalize' ? 'GeneralizationSymbol' : 'DependencySymbol';
    /* 两端指法一律：源是关系的 from、目标是 to，泛化的箭头就落在父（to）身上 */
    const source = link.from;
    const destination = link.to;
    const [fromPoint, toPoint] = link.points;
    const left = Math.min(fromPoint[0], toPoint[0]) - LINK_PAD, right = Math.max(fromPoint[0], toPoint[0]) + LINK_PAD;
    const bottom = Math.min(fromPoint[1], toPoint[1]) - LINK_PAD, top = Math.max(fromPoint[1], toPoint[1]) + LINK_PAD;
    const arrow = kind === 'assoc' ? 8 : kind === 'generalize' ? 7 : 1;
    const color = kind === 'generalize' ? 16744576 : 16744448;
    /* 一律不写 CornerStyle：写了 1 就是折线样式，PowerDesigner 会把两点直线再折一道，
       继承线因此完全跑偏（用户在 .oom 里手画一条对照出来的：手画的没有这枚元素） */
    return `<o:${tag} Id="${link.symbolId}"><a:CreationDate>${created}</a:CreationDate>` +
        `<a:ModificationDate>${created}</a:ModificationDate>` +
        `<a:Rect>((${left},${bottom}), (${right},${top}))</a:Rect>` +
        `<a:ListOfPoints>(${fromPoint[0]},${fromPoint[1]}),(${toPoint[0]},${toPoint[1]})</a:ListOfPoints>` +
        `<a:ArrowStyle>${arrow}</a:ArrowStyle><a:LineColor>${color}</a:LineColor><a:ShadowColor>12632256</a:ShadowColor>` +
        '<a:FontList>CENTER 0 新宋体,8,N</a:FontList>' +
        `<c:SourceSymbol><o:${symbolTag(source)} Ref="${source.symbolId}"/></c:SourceSymbol>` +
        `<c:DestinationSymbol><o:${symbolTag(destination)} Ref="${destination.symbolId}"/></c:DestinationSymbol>` +
        `<c:Object><o:${modelTagOf(link)} Ref="${link.modelId}"/></c:Object></o:${tag}>`;
}

/** @returns 参与者符号：小人 + 样板的渐变配色 */
function actorSymbolXml(node: PlacedNode, created: number): string {
    return `<o:ActorSymbol Id="${node.symbolId}"><a:CreationDate>${created}</a:CreationDate>` +
        `<a:ModificationDate>${created}</a:ModificationDate><a:IconMode>-1</a:IconMode>${rectXml(node)}` +
        '<a:LineColor>16744448</a:LineColor><a:LineWidth>1</a:LineWidth><a:FillColor>12648447</a:FillColor>' +
        '<a:ShadowColor>12632256</a:ShadowColor><a:FontList>STRN 0 新宋体,8,N\nDISPNAME 0 新宋体,8,N</a:FontList>' +
        '<a:BrushStyle>6</a:BrushStyle><a:GradientFillMode>65</a:GradientFillMode><a:GradientEndColor>16777215</a:GradientEndColor>' +
        '<a:KeepAspect>1</a:KeepAspect><a:KeepCenter>1</a:KeepCenter>' +
        `<c:Object><o:Actor Ref="${node.modelId}"/></c:Object></o:ActorSymbol>`;
}

/** @returns 用例符号：椭圆 + 样板的渐变配色 */
function useCaseSymbolXml(node: PlacedNode, created: number): string {
    return `<o:UseCaseSymbol Id="${node.symbolId}"><a:CreationDate>${created}</a:CreationDate>` +
        `<a:ModificationDate>${created}</a:ModificationDate>${rectXml(node)}` +
        '<a:LineColor>16744448</a:LineColor><a:LineWidth>1</a:LineWidth><a:FillColor>16777152</a:FillColor>' +
        '<a:ShadowColor>12632256</a:ShadowColor><a:FontList>STRN 0 新宋体,8,N\nDISPNAME 0 新宋体,8,N\nLABL 0 新宋体,8,N</a:FontList>' +
        '<a:BrushStyle>6</a:BrushStyle><a:GradientFillMode>65</a:GradientFillMode><a:GradientEndColor>16777215</a:GradientEndColor>' +
        `<c:Object><o:UseCase Ref="${node.modelId}"/></c:Object></o:UseCaseSymbol>`;
}

/** @param node 落好位的符号 @returns 外框 */
function rectXml(node: PlacedNode): string {
    return `<a:Rect>((${node.centerX - node.width / 2},${node.centerY - node.height / 2}), ` +
        `(${node.centerX + node.width / 2},${node.centerY + node.height / 2}))</a:Rect>`;
}

/* ---------------- 小映射 ---------------- */

/** @param node 落好位的节点 @returns 模型对象标签名 */
function modelTag(node: PlacedNode): 'Actor' | 'UseCase' {
    return node.kind === 'actor' ? 'Actor' : 'UseCase';
}

/** @param node 落好位的节点 @returns 符号标签名 */
function symbolTag(node: PlacedNode): 'ActorSymbol' | 'UseCaseSymbol' {
    return node.kind === 'actor' ? 'ActorSymbol' : 'UseCaseSymbol';
}

/** @param link 一条关系 @returns 它落成的模型对象标签名 */
function modelTagOf(link: PlacedLink): string {
    const kind = link.relation.kind;
    return kind === 'assoc' ? 'UseCaseAssociation' : kind === 'generalize' ? 'Generalization' : 'Dependency';
}

/* ---------------- 入口 ---------------- */
