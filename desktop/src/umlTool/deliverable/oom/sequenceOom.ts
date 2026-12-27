/*
 * 顺序图 → PowerDesigner .oom（XML）。把 .xiao 里那份顺序图抄进 PowerDesigner 16 的
 * 面向对象模型：参与者落成 Actor / UMLObject（BCE 三种带上刻板印象与图标），消息按发生
 * 顺序落成 Message（同步 = Procedure Call、异步 = Asynchronous、返回 = Return），交互片段
 * 落成 InteractionFragment（alt / par / critical 多段，其余单段）。
 *
 * 内容保住是底线：源里的每一条参与者、消息、片段与条件都写进去；坐标由这里现算，
 * 排版只求读得顺、不追求与 .xiao 的 SVG 逐像素一致。
 *
 * 样板参考本机 PowerDesigner 16.5 亲手建的顺序图：DisplayPreferences 与 ModelOptions
 * 都可以不写（PowerDesigner 打开时补默认值），ObjectLanguage / WSDL 扩展 / TargetModels
 * 三条快捷方式却得在，缺了会弹「未指定代码」之类的错。
 */

import { sequenceStepsOf } from '../../validation/sequenceValidation.ts';
import type { SeqFragmentKind, SeqMessageKind, SeqSchema, SeqStep } from '../../validation/sequenceValidation.ts';
import { APP_NAME } from '../../../brand.ts';
import { esc, guid, idFactory, now, shortcutXml, targetXml } from './oomShared.ts';

/* ---------------- 版面常量（PowerDesigner 的坐标单位，y 向上为正） ---------------- */

/** 参与者标题框的默认宽高（PowerDesigner 原生 4800 × 3600） */
const HEADER_W = 4800;
const HEADER_H = 3600;
/** 相邻两条生命线的最小中心距 */
const CENTER_GAP = 6000;
/** 消息行的行距 */
const ROW_GAP = 1600;
/** 片段顶部的关键字/条件带（留够一行条件字的上下空，别让第一条消息贴上） */
const FRAG_HEAD = 2600;
/** 每段顶部的条件行（第一段也占这一行，只是它并进片段关键字带里） */
const FRAG_SEP = 1900;
/** 片段底边的留白 */
const FRAG_TAIL = 700;
/** 片段之后与下一段内容之间的空 */
const FRAG_GAP = 900;
/** 生命线在最后一条内容之下再伸一截 */
const LIFELINE_PAD = 2200;
/** 第一条消息离参与者标题框的距离 */
const FIRST_ROW = -5200;
/** 自调用消息折返的高度（箭头落点比消息行低这么多） */
const SELF_DROP = 600;
/** 激活条的宽度（比生命线宽出一圈） */
const ACTIVATION_W = 900;

/* ---------------- BCE 三件的图标（Robustness Analysis 扩展内置的图片 GUID） ---------------- */

const ROBUSTNESS_PICTURE: Partial<Record<NonNullable<SeqSchema['participants']>[number]['kind'], string>> = {
    boundary: 'F484BE66-5979-4526-B648-DE124B8F20FC',
    control: '2EAD1D30-079F-43E8-BAE6-3418F8CF89B0',
    entity: 'ECCCABA7-4934-4F10-BDB9-883F5122D1CA',
};

/** 三种消息在 PowerDesigner 里的线型：同步实线实心箭头、异步实线开放箭头、返回虚线开放箭头 */
const MESSAGE_STYLE: Record<SeqMessageKind, { flow: string; arrow: string; dashed: boolean }> = {
    sync: { flow: 'C', arrow: '1', dashed: false },
    async: { flow: 'A', arrow: '27', dashed: false },
    return: { flow: 'R', arrow: '8', dashed: true },
};

/* ---------------- 版面计算 ---------------- */

type PlacedMessage = { step: Extract<SeqStep, { step: 'message' }>; from: number; to: number; y: number };
/** 片段里的一段：top/bottom 是这一段的槽位（第一段从片段顶算，后一段从前一段底算） */
type PlacedSection = { label: string | null; top: number; bottom: number };
type PlacedFragment = {
    kind: SeqFragmentKind;
    sections: PlacedSection[];
    top: number;
    bottom: number;
    x1: number;
    x2: number;
    attached: number[];
};

/** 一趟版面算下来的全部位置：消息行、片段框与装完之后的游标 */
type Layout = { messages: PlacedMessage[]; fragments: PlacedFragment[]; cursor: number };

/**
 * 按发生顺序摊开：消息占一行，片段先让出关键字带，再把每一段依次往下排
 * @param steps 这一层的内容 @param startY 这一层的起点 @param layout 攒位置用
 * @param indexOf 参与者 id → 下标 @param centers 各条生命线的横坐标
 * @returns 这一层排完之后的游标（下一条内容该落的 y）
 */
function layoutSteps(steps: SeqStep[], startY: number, layout: Layout,
    indexOf: Map<string, number>, centers: number[]): number {
    let y = startY;
    for (const step of steps) {
        if (step.step === 'message') {
            layout.messages.push({ step, from: indexOf.get(step.from)!, to: indexOf.get(step.to)!, y });
            y -= ROW_GAP;
            continue;
        }
        const placed: PlacedFragment = { kind: step.fragment, sections: [], top: y, bottom: y, x1: 0, x2: 0, attached: [] };
        layout.fragments.push(placed);
        let slotTop = y;
        y -= FRAG_HEAD;
        step.sections.forEach((section, i) => {
            if (i > 0) y -= FRAG_SEP;
            const regionTop = y;
            y = layoutSteps(section.steps, y, layout, indexOf, centers);
            const bottom = Math.min(y - FRAG_TAIL, regionTop - 1400);
            placed.sections.push({ label: section.label, top: slotTop, bottom });
            slotTop = bottom;
            y = bottom;
        });
        placed.bottom = y;
        const used = participantsIn(step, indexOf);
        const touched = used.size > 0 ? [...used] : centers.map((_, i) => i);
        const xs = touched.map(i => centers[i]!);
        placed.x1 = Math.min(...xs) - 1300;
        placed.x2 = Math.max(...xs) + 1300;
        placed.attached = centers.map((_, i) => i).filter(i => centers[i]! >= placed.x1 && centers[i]! <= placed.x2);
        y -= FRAG_GAP;
    }
    return y;
}

/**
 * 片段里用到的参与者下标（消息的源与目的），片段套片段也一并收
 * @param step 一个片段步 @param indexOf 参与者 id → 下标
 * @returns 下标集合；空片段给空集（调用方回落到全体）
 */
function participantsIn(step: Extract<SeqStep, { step: 'fragment' }>, indexOf: Map<string, number>): Set<number> {
    const used = new Set<number>();
    const walk = (steps: SeqStep[]): void => {
        for (const item of steps) {
            if (item.step === 'message') {
                used.add(indexOf.get(item.from)!);
                used.add(indexOf.get(item.to)!);
                continue;
            }
            for (const section of item.sections) walk(section.steps);
        }
    };
    for (const section of step.sections) walk(section.steps);
    return used;
}

/**
 * 对象生命线上该画哪几段激活条：非返回消息落到谁身上就开一条，返回消息从谁身上
 * 发出就合上；已经开着的条不再叠一根，收尾时仍开着的拉到生命线末端——与看图那屏
 * activationSpans 的判法一致，只是这里 y 向上，先发生的在上
 * @param messages 按发生顺序排好的消息 @param participant 参与者下标
 * @param lifelineBottom 生命线末端 @returns 激活段（top 高、bottom 低）
 */
function activationSpans(messages: PlacedMessage[], participant: number, lifelineBottom: number): { top: number; bottom: number }[] {
    const spans: { top: number; bottom: number }[] = [];
    let open: number | null = null;
    for (const m of messages) {
        if (m.step.kind === 'return') {
            if (m.from !== participant || open === null) continue;
            spans.push({ top: open, bottom: m.y });
            open = null;
            continue;
        }
        if (m.to === participant) open ??= m.from === m.to ? m.y - SELF_DROP : m.y;
    }
    if (open !== null) spans.push({ top: open, bottom: lifelineBottom });
    return spans.filter(span => span.top - span.bottom >= 1);
}

/* ---------------- XML 拼装 ---------------- */

/** 对象生命线上的一根激活条：top 高、bottom 低（PowerDesigner 的 y 向上为正） */
type ActivationBar = { id: string; top: number; bottom: number };

/** 一个参与者在 XML 里要用到的全部 id 与版面尺寸 */
type ParticipantNode = {
    spec: NonNullable<SeqSchema['participants']>[number];
    objectId: string;
    symbolId: string;
    lifelineId: string;
    center: number;
    width: number;
    code: string;
    activations: ActivationBar[];
};

/**
 * 结构化顺序图 → 整份 .oom 文本
 * @param spec 已消毒的结构化入参 @param fallbackTitle 源里没标题时用的名字
 * @returns 可直接落盘的 XML
 */
export function sequenceSpecToOom(spec: SeqSchema, fallbackTitle: string): string {
    const participants = spec.participants ?? [];
    const title = (spec.title ?? '').trim() || fallbackTitle.trim() || 'SequenceDiagram';
    const id = idFactory();
    const rootId = id(), modelId = id(), javaId = id(), wsdlId = id(), robustId = id(), diagramId = id();
    const created = now();

    /* 参与者先落位：标题框宽、中心距、生命线横坐标 */
    const nodes: ParticipantNode[] = participants.map(p => {
        const width = Math.max(HEADER_W, Math.min(9000, p.label.length * 340 + 1600));
        return { spec: p, objectId: '', symbolId: '', lifelineId: '', center: 0, width, code: '', activations: [] };
    });
    nodes.forEach((node, i) => {
        node.center = i === 0 ? 0 : nodes[i - 1]!.center + Math.max(CENTER_GAP, (nodes[i - 1]!.width + node.width) / 2 + 1200);
    });
    const leftMost = Math.min(...nodes.map(n => n.center - n.width / 2));
    for (const node of nodes) {
        node.center -= leftMost;
        node.objectId = id();
        node.symbolId = id();
        node.lifelineId = id();
    }
    nodes.forEach((node, i) => { node.code = `${node.spec.kind === 'actor' ? 'Actor' : 'Object'}_${i + 1}`; });
    const centers = nodes.map(n => n.center);
    const indexOf = new Map(nodes.map((n, i) => [n.spec.id, i]));

    /* 消息与片段按顺序落位 */
    const layout: Layout = { messages: [], fragments: [], cursor: FIRST_ROW };
    layout.cursor = layoutSteps(sequenceStepsOf(spec.steps), FIRST_ROW, layout, indexOf, centers);
    const lifelineBottom = layout.cursor - LIFELINE_PAD;

    /* 消息与片段的模型 id / 符号 id 在拼 XML 前一次发完，引用才有着落 */
    const messageIds = layout.messages.map(() => id());
    const messageSymbolIds = layout.messages.map(() => id());
    const fragmentIds = layout.fragments.map(() => id());
    const fragmentRegionIds = layout.fragments.map(f => f.sections.map(() => (f.sections.length > 1 ? id() : '')));
    const fragmentSymbolIds = layout.fragments.map(() => id());
    /* 对象生命线的激活条：按消息顺序开合，id 一起发下来（演员不画） */
    nodes.forEach((node, i) => {
        if (node.spec.kind === 'actor') return;
        node.activations = activationSpans(layout.messages, i, lifelineBottom).map(span => ({ id: id(), ...span }));
    });
    const targetIds = [id(), id(), id()];
    const interactionSymbolId = id();

    /* 整张图的兜边范围：标题框、片段框与消息文字都算进去，长标签别露到背景框外 */
    const xs = [...nodes.flatMap(n => [n.center - n.width / 2, n.center + n.width / 2]),
        ...layout.fragments.flatMap(f => [f.x1, f.x2]),
        ...layout.messages.flatMap(m => {
            if (m.from === m.to) return [centers[m.from]! - 300, centers[m.from]! + 1700];
            const mid = (centers[m.from]! + centers[m.to]!) / 2;
            const half = Math.max(Math.abs(centers[m.to]! - centers[m.from]!) + 1600, m.step.text.length * 320) / 2;
            return [mid - half, mid + half];
        })];
    const x1 = Math.min(...xs) - 2000;
    const x2 = Math.max(...xs) + 2000;
    const y2 = HEADER_H + 1800;
    const y1 = lifelineBottom - 1200;

    const out: string[] = [];
    out.push('<?xml version="1.0" encoding="UTF-8"?>');
    /* 处理指令的 Name 是模型代号（PowerDesigner 拿它当文件名校验），只能是 ASCII；中文标题进 a:Name */
    out.push(`<?PowerDesigner AppLocale="UTF16" ID="{${guid()}}" Label="" LastModificationDate="${created}" Name="ObjectOrientedModel_1" ` +
        `Objects="${objectCount(spec, layout)}" Symbols="${symbolCount(nodes, layout)}" Target="Java" TargetLink="Reference" ` +
        'Type="{18112060-1A4B-11D1-83D9-444553540000}" signature="CLD_OBJECT_MODEL" version="16.5.0.3982"?>');
    out.push('<!-- do not edit this file -->');
    out.push('');
    out.push('<Model xmlns:a="attribute" xmlns:c="collection" xmlns:o="object">');
    out.push('');

    /* 模型头与三条快捷方式 */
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
    out.push(shortcutXml(robustId, 'Robustness Analysis', 'Robustness Analysis', 'F9BA3E8F-0AED-4821-9FEE-DE94DB5CAFE5', '186C8AC3-D3DC-11D3-881C-00508B03C75C', created));
    out.push('</c:ExtendedModelDefinitions>');
    out.push(`<c:DefaultDiagram><o:SequenceDiagram Ref="${diagramId}"/></c:DefaultDiagram>`);
    out.push('<c:SequenceDiagrams>');

    /* 顺序图本体与全部符号 */
    out.push(`<o:SequenceDiagram Id="${diagramId}">`);
    out.push(`<a:ObjectID>${guid()}</a:ObjectID>`);
    out.push(`<a:Name>${esc(title)}</a:Name>`);
    out.push('<a:Code>SequenceDiagram_1</a:Code>');
    out.push(`<a:CreationDate>${created}</a:CreationDate>`);
    out.push(`<a:Creator>${APP_NAME}</a:Creator>`);
    out.push(`<a:ModificationDate>${created}</a:ModificationDate>`);
    out.push(`<a:Modifier>${APP_NAME}</a:Modifier>`);
    out.push('<a:PaperSize>(8268, 11693)</a:PaperSize>');
    out.push('<a:PageMargins>((315,354), (433,354))</a:PageMargins>');
    out.push('<a:PageOrientation>1</a:PageOrientation>');
    out.push('<a:PaperSource>1</a:PaperSource>');
    out.push('<c:Symbols>');
    out.push(interactionXml(interactionSymbolId, diagramId, x1, y1, x2, y2));
    layout.messages.forEach((m, i) => out.push(messageSymbolXml(messageSymbolIds[i]!, messageIds[i]!, m, nodes, centers)));
    for (const node of nodes) out.push(participantSymbolXml(node, lifelineBottom, created));
    layout.fragments.forEach((f, i) => out.push(fragmentSymbolXml(fragmentSymbolIds[i]!, fragmentIds[i]!, f, nodes, created)));
    out.push('</c:Symbols>');
    out.push('</o:SequenceDiagram>');
    out.push('</c:SequenceDiagrams>');

    /* 片段模型：先父后子（版面里已是这个次序），多段片段的每一段各成一枚 Region */
    out.push('<c:InteractionFragments>');
    layout.fragments.forEach((f, i) => out.push(fragmentXml(fragmentIds[i]!, fragmentRegionIds[i]!, f, created)));
    out.push('</c:InteractionFragments>');

    /* 演员、对象、消息 */
    out.push('<c:Actors>');
    for (const node of nodes.filter(n => n.spec.kind === 'actor')) out.push(actorXml(node.objectId, node.spec.label, node.code, created));
    out.push('</c:Actors>');
    out.push('<c:Model.Objects>');
    for (const node of nodes.filter(n => n.spec.kind !== 'actor')) out.push(objectXml(node.objectId, node.spec, node.code, created));
    out.push('</c:Model.Objects>');
    out.push('<c:Messages>');
    layout.messages.forEach((m, i) => out.push(messageXml(messageIds[i]!, m, nodes, i + 1, created)));
    out.push('</c:Messages>');

    /* 目标模型：三条快捷方式的落点，缺了 PowerDesigner 打开时会抱怨 */
    out.push('<c:TargetModels>');
    out.push(targetXml(targetIds[0]!, 'Java', 'Java', 'file:///%_OBJLANG%/java5-j2ee14.xol',
        '0DEDDB90-46E2-45A0-886E-411709DA0DC9', '1811206C-1A4B-11D1-83D9-444553540000', '1302065259', javaId, created));
    out.push(targetXml(targetIds[1]!, 'WSDL for Java', 'WSDLJava', 'file:///%_XEM%/WSDLJ2EE.xem',
        'C8F5F7B2-CF9D-4E98-8301-959BB6E86C8A', '186C8AC3-D3DC-11D3-881C-00508B03C75C', '1096028631', wsdlId, created));
    out.push(targetXml(targetIds[2]!, 'Robustness Analysis', 'Robustness Analysis', 'file:///%_XEM%/Robustness.xem',
        'F9BA3E8F-0AED-4821-9FEE-DE94DB5CAFE5', '186C8AC3-D3DC-11D3-881C-00508B03C75C', '1103895544', robustId, created));
    out.push('</c:TargetModels>');

    out.push('</o:Model>');
    out.push('</c:Children>');
    out.push('</o:RootObject>');
    out.push('');
    out.push('</Model>');
    return out.join('\n');
}

/* ---------------- XML 片段 ---------------- */

/** @returns 整个交互框（整张图的底板） */
function interactionXml(id: string, diagramId: string, x1: number, y1: number, x2: number, y2: number): string {
    return `<o:InteractionSymbol Id="${id}"><a:Rect>((${x1},${y1}), (${x2},${y2}))</a:Rect>` +
        '<a:BaseSymbol.Flags>4</a:BaseSymbol.Flags><a:LineColor>15257808</a:LineColor><a:FillColor>16777215</a:FillColor>' +
        '<a:ShadowColor>12632256</a:ShadowColor><a:FontList>DISPNAME 0 新宋体,8,N</a:FontList><a:BrushStyle>4</a:BrushStyle>' +
        `<c:Object><o:SequenceDiagram Ref="${diagramId}"/></c:Object></o:InteractionSymbol>`;
}

/** @param kind 参与者种类 @returns 标题框与生命线共用的线色：BCE 三件亮蓝，演员浅蓝 */
function lineColorOf(kind: NonNullable<SeqSchema['participants']>[number]['kind']): string {
    return ROBUSTNESS_PICTURE[kind] ? '16711680' : '16744448';
}

/**
 * 对象生命线上的一根激活条（PowerDesigner 原生配色，压在生命线上）
 * @param node 这条生命线所属的参与者 @param bar 激活段的上下沿 @param created 建图时间
 * @returns 激活条符号 XML
 */
function activationXml(node: ParticipantNode, bar: ActivationBar, created: number): string {
    const half = ACTIVATION_W / 2;
    return `<o:ActivationSymbol Id="${bar.id}"><a:CreationDate>${created}</a:CreationDate>` +
        `<a:ModificationDate>${created}</a:ModificationDate>` +
        `<a:Rect>((${node.center - half},${bar.bottom}), (${node.center + half},${bar.top}))</a:Rect>` +
        '<a:AutoAdjustToText>0</a:AutoAdjustToText><a:LineColor>8388608</a:LineColor><a:FillColor>16765136</a:FillColor>' +
        '<a:ShadowColor>12632256</a:ShadowColor><a:BrushStyle>6</a:BrushStyle><a:GradientFillMode>65</a:GradientFillMode>' +
        '<a:GradientEndColor>16777215</a:GradientEndColor><a:ManuallyResized>1</a:ManuallyResized></o:ActivationSymbol>';
}

/**
 * 一个参与者标题框、它的生命线与激活条
 * @param node 参与者 @param lifelineBottom 生命线末端 @param created 建图时间
 * @returns 符号 XML（激活条挂在生命线后面，一起进 SlaveSubSymbols）
 */
function participantSymbolXml(node: ParticipantNode, lifelineBottom: number, created: number): string {
    const left = node.center - node.width / 2, right = node.center + node.width / 2;
    const picture = ROBUSTNESS_PICTURE[node.spec.kind];
    /* 演员生命线带 LineWidth，对象生命线不带——PowerDesigner 原生两种样式在这一点上分开 */
    const lifeline = `<o:LifelineSymbol Id="${node.lifelineId}"><a:Rect>((${node.center - 400},${lifelineBottom}), (${node.center + 400},0))</a:Rect>` +
        `<a:ListOfPoints>((${node.center},0),(${node.center},${lifelineBottom}))</a:ListOfPoints>` +
        `<a:ArrowStyle>0</a:ArrowStyle><a:LineColor>${lineColorOf(node.spec.kind)}</a:LineColor><a:DashStyle>3</a:DashStyle>` +
        (node.spec.kind === 'actor' ? '<a:LineWidth>1</a:LineWidth>' : '') +
        '<a:ShadowColor>8421504</a:ShadowColor></o:LifelineSymbol>';
    const slaves = lifeline + node.activations.map(bar => activationXml(node, bar, created)).join('');
    if (node.spec.kind === 'actor') {
        return `<o:ActorSequenceSymbol Id="${node.symbolId}"><a:IconMode>-1</a:IconMode>` +
            `<a:Rect>((${left},0), (${right},${HEADER_H}))</a:Rect><a:LineColor>16744448</a:LineColor>` +
            '<a:LineWidth>1</a:LineWidth><a:FillColor>12648447</a:FillColor><a:ShadowColor>12632256</a:ShadowColor>' +
            '<a:FontList>STRN 0 新宋体,8,N\nDISPNAME 0 新宋体,8,N</a:FontList><a:BrushStyle>6</a:BrushStyle>' +
            '<a:GradientFillMode>65</a:GradientFillMode><a:GradientEndColor>16777215</a:GradientEndColor>' +
            `<a:KeepCenter>1</a:KeepCenter><c:SlaveSubSymbols>${slaves}</c:SlaveSubSymbols>` +
            `<c:Object><o:Actor Ref="${node.objectId}"/></c:Object></o:ActorSequenceSymbol>`;
    }
    const pictureXml = picture
        ? '<a:CustomPictureType>1</a:CustomPictureType><a:CustomTextMode>1</a:CustomTextMode>' +
          `<a:CustomPictureID>${picture}</a:CustomPictureID><a:KeepAspect>1</a:KeepAspect>`
        : '';
    return `<o:UMLObjectSequenceSymbol Id="${node.symbolId}"><a:IconMode>-1</a:IconMode>` +
        `<a:Rect>((${left},0), (${right},${HEADER_H}))</a:Rect>${pictureXml}` +
        `<a:LineColor>${lineColorOf(node.spec.kind)}</a:LineColor>` +
        `<a:FillColor>${picture ? '12648384' : '16775660'}</a:FillColor><a:ShadowColor>12632256</a:ShadowColor>` +
        '<a:FontList>OBJSTRN 0 新宋体,8,N\nDISPNAME 0 新宋体,8,U</a:FontList><a:BrushStyle>6</a:BrushStyle>' +
        '<a:GradientFillMode>65</a:GradientFillMode><a:GradientEndColor>16777215</a:GradientEndColor>' +
        `<c:SlaveSubSymbols>${slaves}</c:SlaveSubSymbols>` +
        `<c:Object><o:UMLObject Ref="${node.objectId}"/></c:Object></o:UMLObjectSequenceSymbol>`;
}

/** @returns 一条消息的线：源与目的各指向参与者的标题符号 */
function messageSymbolXml(id: string, messageId: string, m: PlacedMessage, nodes: ParticipantNode[], centers: number[]): string {
    const x1 = centers[m.from]!, x2 = centers[m.to]!;
    const style = MESSAGE_STYLE[m.step.kind];
    const dash = style.dashed ? '<a:DashStyle>2</a:DashStyle>' : '';
    const textWidth = Math.max(Math.abs(x2 - x1) + 1600, m.step.text.length * 320);
    const mid = (x1 + x2) / 2, half = textWidth / 2;
    const left = Math.min(x1, x2) - 200, right = Math.max(x1, x2) + 200;
    const rectLeft = Math.min(left, mid - half), rectRight = Math.max(right, mid + half);
    const self = m.from === m.to;
    const points = self
        ? `((${x1},${m.y}),(${x1 + 1200},${m.y}),(${x1 + 1200},${m.y - SELF_DROP}),(${x1},${m.y - SELF_DROP}))`
        : `((${x1},${m.y}),(${x2},${m.y}))`;
    const tag = (i: number): string => nodes[i]!.spec.kind === 'actor' ? 'ActorSequenceSymbol' : 'UMLObjectSequenceSymbol';
    return `<o:MessageSymbol Id="${id}"><a:Rect>((${self ? x1 - 300 : rectLeft},${m.y - 900}), (${self ? x1 + 1700 : rectRight},${m.y + 900}))</a:Rect>` +
        `<a:ListOfPoints>${points}</a:ListOfPoints><a:ArrowStyle>${style.arrow}</a:ArrowStyle>` +
        '<a:LineColor>12615808</a:LineColor>' + dash + '<a:ShadowColor>12632256</a:ShadowColor>' +
        '<a:FontList>CENTER 0 新宋体,8,N\nSOURCE 0 新宋体,8,N\nDESTINATION 0 新宋体,8,N</a:FontList>' +
        `<c:SourceSymbol><o:${tag(m.from)} Ref="${nodes[m.from]!.symbolId}"/></c:SourceSymbol>` +
        `<c:DestinationSymbol><o:${tag(m.to)} Ref="${nodes[m.to]!.symbolId}"/></c:DestinationSymbol>` +
        `<c:Object><o:Message Ref="${messageId}"/></c:Object></o:MessageSymbol>`;
}

/** @returns 一个交互片段的框；AttachedLifelines 按参与者顺序列全 */
function fragmentSymbolXml(id: string, fragmentId: string, f: PlacedFragment, nodes: ParticipantNode[], created: number): string {
    const positions = f.sections.map((_, i) => i === 0 ? '(2500,300)' : '(300,300)').join(',');
    const lifelines = f.attached.map(i =>
        `<o:${nodes[i]!.spec.kind === 'actor' ? 'ActorSequenceSymbol' : 'UMLObjectSequenceSymbol'} Ref="${nodes[i]!.symbolId}"/>`).join('');
    const fill = f.kind === 'rect' ? rectFill(f.sections[0]?.label ?? null) ?? '16777215' : '16777215';
    return `<o:InteractionFragmentSymbol Id="${id}"><a:CreationDate>${created}</a:CreationDate><a:ModificationDate>${created}</a:ModificationDate>` +
        `<a:RegionConditionPositionList>(${positions})</a:RegionConditionPositionList>` +
        `<a:Rect>((${f.x1},${f.bottom}), (${f.x2},${f.top}))</a:Rect><a:AutoAdjustToText>0</a:AutoAdjustToText>` +
        '<a:LineColor>15257808</a:LineColor><a:LineWidth>1</a:LineWidth>' +
        `<a:FillColor>${fill}</a:FillColor>` +
        '<a:ShadowColor>12632256</a:ShadowColor><a:FontList>KWRD 0 新宋体,8,N</a:FontList><a:BrushStyle>4</a:BrushStyle>' +
        '<a:GradientFillMode>65</a:GradientFillMode><a:GradientEndColor>15257808</a:GradientEndColor><a:ManuallyResized>1</a:ManuallyResized>' +
        `<c:AttachedLifelines>${lifelines}</c:AttachedLifelines>` +
        `<c:Object><o:InteractionFragment Ref="${fragmentId}"/></c:Object></o:InteractionFragmentSymbol>`;
}

/**
 * rect 片段的填充色写成 `rgb(r, g, b)` / `rgba(r, g, b, a)`，PowerDesigner 收 BGR 整数
 * @param label 那一段的 label @returns 十进制颜色；认不出就 null（回落到白）
 */
function rectFill(label: string | null): string | null {
    const m = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(label ?? '');
    if (!m) return null;
    return String(Number(m[1]) | (Number(m[2]) << 8) | (Number(m[3]) << 16));
}

/** @returns 片段模型；多段的每一段落成一枚 Region（FragmentType 用 opt，条件进 Condition/Stereotype） */
function fragmentXml(id: string, regionIds: string[], f: PlacedFragment, created: number): string {
    const head = `<o:InteractionFragment Id="${id}"><a:ObjectID>${guid()}</a:ObjectID><a:CreationDate>${created}</a:CreationDate>` +
        `<a:Creator>${APP_NAME}</a:Creator>` + `<a:ModificationDate>${created}</a:ModificationDate><a:Modifier>${APP_NAME}</a:Modifier>`;
    /* rect 的 label 是填充色，不是条件，别写成字 */
    const conditionOf = (label: string | null): string =>
        f.kind !== 'rect' && label ? `<a:InteractionFragment.Condition>${esc(label)}</a:InteractionFragment.Condition>` : '';
    if (f.sections.length === 1) {
        const section = f.sections[0]!;
        return `${head}<a:Size>${Math.max(1, Math.round(f.top - f.bottom))}</a:Size><a:FragmentType>${f.kind}</a:FragmentType>` +
            `${conditionOf(section.label)}</o:InteractionFragment>`;
    }
    const regions = f.sections.map((section, i) => {
        const label = section.label ? `<a:Stereotype>${esc(section.label)}</a:Stereotype>` : '';
        return `<o:InteractionFragment Id="${regionIds[i]}"><a:ObjectID>${guid()}</a:ObjectID><a:CreationDate>${created}</a:CreationDate>` +
            `<a:Creator>${APP_NAME}</a:Creator>` + `<a:ModificationDate>${created}</a:ModificationDate><a:Modifier>${APP_NAME}</a:Modifier>` +
            `${label}<a:Size>${Math.max(1, Math.round(section.top - section.bottom))}</a:Size>` +
            `<a:FragmentType>opt</a:FragmentType>${conditionOf(section.label)}</o:InteractionFragment>`;
    }).join('');
    return `${head}<a:Size>1000</a:Size><a:FragmentType>${f.kind}</a:FragmentType><c:Regions>${regions}</c:Regions></o:InteractionFragment>`;
}

/** @returns 演员定义 */
function actorXml(id: string, name: string, code: string, created: number): string {
    return `<o:Actor Id="${id}"><a:ObjectID>${guid()}</a:ObjectID><a:Name>${esc(name)}</a:Name><a:Code>${code}</a:Code>` +
        `<a:CreationDate>${created}</a:CreationDate><a:Creator>${APP_NAME}</a:Creator>` +
        `<a:ModificationDate>${created}</a:ModificationDate><a:Modifier>${APP_NAME}</a:Modifier></o:Actor>`;
}

/** @returns 对象定义（BCE 三种都带刻板印象） */
function objectXml(id: string, p: NonNullable<SeqSchema['participants']>[number], code: string, created: number): string {
    const stereotype = `<a:Stereotype>${p.kind.charAt(0).toUpperCase()}${p.kind.slice(1)}</a:Stereotype>`;
    return `<o:UMLObject Id="${id}"><a:ObjectID>${guid()}</a:ObjectID><a:Name>${esc(p.label)}</a:Name>` +
        `<a:Code>${code}</a:Code><a:CreationDate>${created}</a:CreationDate><a:Creator>${APP_NAME}</a:Creator>` +
        `<a:ModificationDate>${created}</a:ModificationDate><a:Modifier>${APP_NAME}</a:Modifier>${stereotype}</o:UMLObject>`;
}

/** @returns 消息定义：Object1 = 接收者、Object2 = 发送者，ControlFlow 定同步/异步/返回 */
function messageXml(id: string, m: PlacedMessage, nodes: ParticipantNode[], nth: number, created: number): string {
    const from = nodes[m.from]!, to = nodes[m.to]!;
    const fromTag = from.spec.kind === 'actor' ? 'Actor' : 'UMLObject';
    const toTag = to.spec.kind === 'actor' ? 'Actor' : 'UMLObject';
    return `<o:Message Id="${id}"><a:ObjectID>${guid()}</a:ObjectID><a:Name>${esc(m.step.text)}</a:Name>` +
        `<a:Code>Message_${nth}</a:Code><a:CreationDate>${created}</a:CreationDate><a:Creator>${APP_NAME}</a:Creator>` +
        `<a:ModificationDate>${created}</a:ModificationDate><a:Modifier>${APP_NAME}</a:Modifier>` +
        `<a:ControlFlow>${MESSAGE_STYLE[m.step.kind].flow}</a:ControlFlow>` +
        `<c:Object1><o:${toTag} Ref="${to.objectId}"/></c:Object1>` +
        `<c:Object2><o:${fromTag} Ref="${from.objectId}"/></c:Object2></o:Message>`;
}

/** @returns 模型声明的对象数（给处理指令用，PowerDesigner 自己会再算一遍） */
function objectCount(spec: SeqSchema, layout: Layout): number {
    return 6 + (spec.participants ?? []).length + layout.messages.length + layout.fragments.length * 2 + 6;
}

/** @returns 模型声明的符号数（同上） */
function symbolCount(nodes: ParticipantNode[], layout: Layout): number {
    return 1 + layout.messages.length + nodes.length * 2 + layout.fragments.length +
        nodes.reduce((n, node) => n + node.activations.length, 0);
}

/* ---------------- 入口 ---------------- */
