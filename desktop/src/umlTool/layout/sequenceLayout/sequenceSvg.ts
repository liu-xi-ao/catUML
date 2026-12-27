/*
 * 第二步 SVG · 顺序图支线：八道工序按序走一遍（每道开头都写着它是第几道）。
 * 一条链子：人形/图标 → 对象框与生命线 → 消息与箭头 → 片段框 → 激活条 → 规则表。
 */

import { ACTOR_BOX, ACTOR_BOX_BLOCK, ACTOR_BOX_HEIGHT, ACTOR_BOX_INSET, ACTOR_STICK_PATH, ACTOR_STICK_PLACE,
    ARROW_HEADS, CONTROL_GROUP, DIAGRAM_FONT, FRAGMENT_FRAME, FRAGMENT_LABEL, FRAGMENT_LABEL_TEXT, FRAGMENT_RECT, FRAGMENT_SPREAD,
    FRAGMENT_TITLE, FRAGMENT_TITLE_GAP, LIFELINE, LIFELINE_BOTTOM_GAP, MAN_FEET_PER_R, MAN_GROUP_OPEN, MAN_HEAD,
    MAN_LINE, MESSAGE_EVENT, MESSAGE_LINE, MESSAGE_TEXT_BLOCK, MESSAGE_WITH_LABEL,
    PARTICIPANT_GROUP, PARTICIPANT_TEXT, ROBUSTNESS_ARROW_ANGLE, ROBUSTNESS_ARROW_SCALE, ROBUSTNESS_BAR_GAP,
    ROBUSTNESS_BAR_SPAN, ROBUSTNESS_CENTER_DROP, ROBUSTNESS_GROUP, ROBUSTNESS_LABEL, ROBUSTNESS_LINE_STEP,
    ROBUSTNESS_RADIUS, ROBUSTNESS_SHAPE_CLASS, ROBUSTNESS_TEXT_GAP, SEQUENCE_OBJECTS, SELF_LABEL_GAP, SELF_LABEL_GLYPH,
    SELF_LABEL_SPAN_OFF, SELF_MESSAGE_D, STICK_SPAN, STICK_TOP, TITLE_FONT, TSPAN_DY, TSPAN_X } from '../../constants.ts';
import { ACTOR_BOX_FILL, ACTOR_BOX_STROKE, ACTOR_LIFELINE_INK, ACTIVATION_FILL, ACTIVATION_STROKE, ACTIVATION_WIDTH,
    ARROW_BASE, ARROW_HEAD_SHAPES, ARROW_HEIGHT, ARROW_MARKER_ATTRS, ARROW_V, FRAGMENT_SEAM_DASH, FRAGMENT_SEAM_STROKE,
    FRAGMENT_SEAM_WIDTH, FRAGMENT_STROKE, MESSAGE_INK, OBJECT_LIFELINE_INK, ROBUSTNESS_BOWL_INK, ROBUSTNESS_LINE_INK,
    SEQUENCE_ACTOR_INK, THIN_STROKE } from '../../diagramStyles/sequence.ts';
import { afterSvgOpen, attrNumber, attrText, groupEnd, round, setAttr, svgId, withAttr, withInlineStyle } from '../shared.ts';
import { esc } from '../../svgEscape.ts';
import { resizeFragmentFrame } from './sequencePlacement.ts';
import type { SeqFramePlacement } from './sequencePlacement.ts';
import type { SeqActivation, SeqActivationHide, SeqFrameLine, SeqFreeFrame } from '../../editor/sequenceEditor.ts';

/** 三种健壮性图标（BCE）：标签头一行写的就是这枚刻板印象——手写布局已把 `<<` `>>` 转义成实体 */
type RobustnessKind = 'Boundary' | 'Control' | 'Entity';

/** 一条消息谁发给谁、那行字几个字：算自消息那一格的字数上限要用 */
type MessageLeg = { from: string; to: string; len: number };

/**
 * 顺序图的样式，按工序排：参与者的三身行头（人形、对象框、三种健壮性图标）→ 各类线（生命线、消息）→
 * 交互片段那一身（框让宽、换色，框里那几行标题靠左）→ 生命线上的激活条 → 只能靠规则压的那几样。
 * 对象呈现档在这里分岔：对象框档不换图标——带刻板印象的参与者统一照画方框、头一行字照写；
 * BCE 图标档把三种对象统一换成图标
 * @param svg 渲染产物 SVG
 * @returns 换好的 SVG
 */
export function styleSequence(svg: string): string {
    /* 图标这一道要赶在收框那一道前头（它撤掉 rect，收框那道就够不着这一路参与者了） */
    const men = swapActorMen(svg);
    const figures = styleActorBoxes(shrinkActorBoxes(SEQUENCE_OBJECTS.bce ? swapRobustnessIcons(men) : men));
    const lines = fitFragmentContents(fitFragments(styleFragments(styleMessages(styleLifelines(figures)))));
    return withSequenceRules(drawActivations(lines));
}

/**
 * 第一道：手写布局画的那个人形换成自家火柴人（与用例图那支同一份图形）。
 *
 * 占位人形是一个 `<g class="actor-man actor-top|actor-bottom">`，里面四条 `<line>`
 * （躯干、双臂、两腿）、一颗 `<circle>`（头），**标签是同一个组里的兄弟节点**。几何全从那颗头上量：
 * 头心 `cy`、头半径 `r`，于是它占的地上沿 `cy-r`、下沿 `cy+50r/15`——两个端点正好是手写布局
 * 自己认的字形上下沿，所以不分 classic / neo 两种画法都对。自家火柴人（63 高）等比缩进这块地，
 * 既不会伸出去压生命线，也不会缩成一颗小蚂蚁。
 *
 * 只换人形：非 actor 的对象是方框或图标，照旧。标签也不用挪——neo 把标签画在这块地的
 * **下方**（labelCenterY 那一行），不像用例图那样挂在节点中心。
 * 颜色也照用例图那身来（见 manInk）：形状对了、色不对，肉眼认不出自家小人有没有生效。
 * @param svg 渲染产物 SVG
 * @returns 参与者已是自家火柴人的 SVG；没有 actor 参与者时原样返回
 */
function swapActorMen(svg: string): string {
    let open = svg.indexOf(MAN_GROUP_OPEN);
    if (open < 0) return svg;

    let cursor = 0;
    let out = '';
    while (open >= 0) {
        const end = groupEnd(svg, open);
        /* 配不上就整张不动：宁可不换，也别把这张图切坏 */
        if (end < 0) return svg;
        out += svg.slice(cursor, open) + manToStick(svg.slice(open, end));
        cursor = end;
        open = svg.indexOf(MAN_GROUP_OPEN, cursor);
    }
    return out + svg.slice(cursor);
}

/**
 * 一个人形组换成自家的火柴人：那几笔零件（四条线与那颗圆）删掉，按原地的尺寸摆上 ACTOR_STICK_PATH
 * @param group 一个人形组的原文（含首尾标签）
 * @returns 换好的组；认不出那颗头（没有 <circle> 或属性不全）时原样返回
 */
function manToStick(group: string): string {
    const head = MAN_HEAD.exec(group)?.[1] ?? '';
    const cx = attrNumber(head, 'cx'), cy = attrNumber(head, 'cy'), r = attrNumber(head, 'r');
    if (cx === null || cy === null || r === null) return group;

    /* 那块地：上沿在头上面一个半径，下沿在头心往下 50/15 个半径（手写布局自己的比例） */
    const top = cy - r;
    const scale = round((r * (1 + MAN_FEET_PER_R)) / STICK_SPAN);
    const stick = `<path class="xiao-actor-stick" transform="translate(${round(cx)} ${round(top + -STICK_TOP * scale)}) scale(${scale})" style="${manInk(scale)}" d="${ACTOR_STICK_PATH}"></path>`;

    const body = group.replace(MAN_LINE, '').replace(MAN_HEAD, '');
    const tagEnd = body.indexOf('>') + 1;
    return body.slice(0, tagEnd) + stick + body.slice(tagEnd);
}

/**
 * 火柴人那两笔颜色写成一条行内 style：与用例图那支同一身（自家蓝 + 奶白），**不沿用主题色**——
 * 占位人形也用默认墨色，照它上色的话图上分不出自家小人有没有生效。
 * 颜色必须写行内——样式表里那些选择器带 id，专一性压得过表现属性。
 * @param scale 火柴人的缩放倍数
 * @returns 可直接进 style="…" 的声明串
 */
function manInk(scale: number): string {
    /* 线宽写在缩放前的坐标系里，缩完才是与用例图那支齐平的 2px */
    return `fill:${SEQUENCE_ACTOR_INK.fill} !important;stroke:${SEQUENCE_ACTOR_INK.stroke} !important;stroke-width:${round(2 / scale)} !important`;
}

/**
 * 第一道的另一半：三种**健壮性图标**（BCE）那一身——边界类、控制类、实体类。
 *
 * 源语法里没有这三个词（`boundary B as X` 当场解析报错，它自己那几个
 * drawActorTypeBoundary/Control/Entity 在源语法里够不着），于是刻板印象写在参与者标签的头一行
 * （内核发 `participant P3 as <<Boundary>><br/>前端界面`，标签正好就是图上要写的那两行字），
 * 这里照那行字把方框换成图标——业界那套画法：边界类是圆 + 左边一枚横躺的 T（横笔连到圆的左沿、
 * 竖笔比直径短一档），实体类是圆 + 底下一道横笔，控制类是圆 + 一支骑在圆周上的开放箭头
 * （圆仍是完整一圈，箭头顺着圆走、圆周从它的口子里穿过）；圆内 `#C0FFC0`、边一律 `#0000FF`。
 * 图形底下仍是原来那两行字（头一行刻板印象、第二行名字），只把它们挪到图标下面。
 * 那颗圆跟人形的小人**齐中间**：一排参与者的中线本就一样，纵向上照 stickCenterY 量出来的那条线对齐。
 *
 * 撤掉 rect 这一件得赶在**第二道**（shrinkActorBoxes）前头：那一道照 rect 收框、又照收完的沿把生命线
 * 接上去；图标这一席位没有 rect，生命线就仍从手写布局给的那条沿起，那块地也仍是它给的那一档高。
 * @param svg 已换过火柴人的渲染产物 SVG
 * @returns 三种图标换好的 SVG；没有带刻板印象的参与者时原样返回（一个字节都不动）
 */
function swapRobustnessIcons(svg: string): string {
    const center = stickCenterY(svg);
    let out = '', cursor = 0;
    for (const m of svg.matchAll(PARTICIPANT_GROUP)) {
        const to = groupEnd(svg, m.index);
        if (to < 0) continue;
        const group = svg.slice(m.index, to);
        const icon = robustnessToIcon(group, center);
        /* 不是健壮性那几种（actor）原样留着 */
        if (icon === group) continue;
        out += svg.slice(cursor, m.index) + icon;
        cursor = to;
    }
    return out + svg.slice(cursor);
}

/**
 * 自家火柴人立在哪个高度上：本体在那支笔自己的坐标系里从 STICK_TOP 占到脚尖，中心就是两头的中点，
 * 乘上缩放、再加上 `translate` 落下的那个头顶点。图标那颗圆照这条线对齐。
 * @param svg 已换过火柴人的 SVG
 * @returns 人形本体的中心纵坐标；图里一个人形都没有时为 null（调用方退回常数）
 */
function stickCenterY(svg: string): number | null {
    const place = ACTOR_STICK_PLACE.exec(svg);
    if (!place) return null;
    return Number(place[2]) + (STICK_TOP + STICK_SPAN / 2) * Number(place[3]);
}

/**
 * 一个参与者组换成图标那一身：认标签头一行是哪一种、照方框的左右量出中线，
 * 撤掉方框、把图标摆进组里，原来那两行字挪到图标底下（圆心一挪，字也跟着往下让）。
 * @param group 一个参与者组的原文（含首尾标签）@param center 圆心该落在哪一行（null 时照方框上沿推）
 * @returns 换好的组；认不出刻板印象或方框几何时原样返回
 */
function robustnessToIcon(group: string, center: number | null): string {
    const kind = ROBUSTNESS_LABEL.exec(group)?.[1] as RobustnessKind | undefined;
    const box = group.match(ACTOR_BOX_BLOCK)?.[0] ?? '';
    const x = attrNumber(box, 'x'), width = attrNumber(box, 'width'), top = attrNumber(box, 'y');
    const cy = center ?? (top === null ? null : top + ROBUSTNESS_CENTER_DROP);
    if (!kind || x === null || width === null || cy === null) return group;

    const glyph = robustnessGlyph(kind, x + width / 2, cy);
    const body = placeIconLabels(group.replace(ACTOR_BOX_BLOCK, ''), cy + ROBUSTNESS_RADIUS + ROBUSTNESS_TEXT_GAP);
    const at = body.indexOf('>') + 1;
    return setAttr(body.slice(0, at), 'data-robustness', kind) + glyph + body.slice(at);
}

/**
 * 图标底下那几行字各就各位：第一行落在圆下沿再空一档处、往下每行再让一档行距
 * （`<tspan>` 自己的 dy 归零——不归零会在新落点上再加一次旧记号那个 ±8）
 * @param group 已撤掉方框的组 @param firstLine 第一行字的落点
 * @returns 摆好那几行字的组
 */
function placeIconLabels(group: string, firstLine: number): string {
    let line = 0;
    return group.replace(PARTICIPANT_TEXT, tag =>
        placeIconLine(tag, firstLine + ROBUSTNESS_LINE_STEP * line++));
}

/**
 * 那行字挪到给定的纵坐标（横向不动：旧记号就是照中线居中摆的，图标也摆在中线上）
 * @param tag 一行字的 `<text>…</text>` @param y 新落点
 * @returns 挪好的那行字；认不出 y 时原样返回
 */
function placeIconLine(tag: string, y: number): string {
    if (attrNumber(tag, 'y') === null) return tag;
    return withAttr(tag, 'y', y).replace(TSPAN_DY, '$1dy="0"');
}

/**
 * 一个健壮性图标那几笔：那颗圆（圆内 `#C0FFC0`）加各是各的边——边界类一枚横躺的 T、
 * 实体类底下一道横笔、控制类一支骑在圆周上的开口箭头。
 * 颜色一律行内 `!important`（样式表里的 `#id .actor{…}` 压得过表现属性，老坑）。
 * @param kind 哪一种 @param cx 圆心 x（就是这一路参与者的中线）@param cy 圆心 y
 * @returns 那几笔的 markup
 */
function robustnessGlyph(kind: RobustnessKind, cx: number, cy: number): string {
    const bowl = robustnessBowl(cx, cy);
    if (kind === 'Boundary') return bowl + robustnessBar(cx, cy);
    if (kind === 'Control') return bowl + robustnessRidingArrow(cx, cy);

    /* 实体类：底下一道横笔，正切在圆的下沿上 */
    const r = ROBUSTNESS_RADIUS;
    return bowl + `<path class="${ROBUSTNESS_SHAPE_CLASS}" style="${ROBUSTNESS_LINE_INK}" ` +
        `d="M ${round(cx - r)} ${round(cy + r)} H ${round(cx + r)}"></path>`;
}

/**
 * 图标底下那颗圆：圆内 `#C0FFC0`、边 `#0000FF`——三种图标共用这一颗（控制类那支箭头就骑在它的圆周上）
 * @param cx 圆心 x @param cy 圆心 y
 * @returns 那颗圆的 markup
 */
function robustnessBowl(cx: number, cy: number): string {
    return `<circle class="${ROBUSTNESS_SHAPE_CLASS}" cx="${round(cx)}" cy="${round(cy)}" ` +
        `r="${ROBUSTNESS_RADIUS}" style="${ROBUSTNESS_BOWL_INK}"></circle>`;
}

/**
 * 边界类左边那枚横躺的 T：一道竖笔，横笔从它中间连到圆的左沿（竖笔**比直径短一档**，才像个挂在圆边上的 T）
 * @param cx 圆心 x @param cy 圆心 y
 * @returns 那两笔（合成一条 path 的两段）
 */
function robustnessBar(cx: number, cy: number): string {
    const bar = cx - ROBUSTNESS_RADIUS - ROBUSTNESS_BAR_GAP;
    const half = round(ROBUSTNESS_RADIUS * ROBUSTNESS_BAR_SPAN);
    return `<path class="${ROBUSTNESS_SHAPE_CLASS}" style="${ROBUSTNESS_LINE_INK}" ` +
        `d="M ${round(bar)} ${round(cy - half)} V ${round(cy + half)} M ${round(bar)} ${round(cy)} ` +
        `H ${round(cx - ROBUSTNESS_RADIUS)}"></path>`;
}

/**
 * 控制类那支开口箭头骑在圆上的样子：圆仍是**完整的一圈**（圆周上不留口子），那支开放箭头的**中点落在圆周上**、
 * 平分线就是圆周在那一点的切线（箭头顺着圆走，不斜着切过圆），尖朝逆时针那头指。
 * 于是尖探到圆外一小截、里侧那条腰探进圆内一小截——**圆周那条线正好从箭头的口子里穿过去**，圆不缺那一块。
 * @param cx 圆心 x @param cy 圆心 y
 * @returns 那支箭头的 markup（底下的圆由 robustnessBowl 铺）
 */
function robustnessRidingArrow(cx: number, cy: number): string {
    const [ax, ay] = onCircle(cx, cy, ROBUSTNESS_RADIUS, ROBUSTNESS_ARROW_ANGLE);
    /* 切向那一头：ARROW_V 的尖在本地 +x 上，把 +x 转到逆时针那头（SVG 的 rotate 正角是顺时针，故取负）；
       再退回半步，让箭头的**中点**（本地 ARROW_HEIGHT/2 处）落在圆周上 */
    const angle = -(ROBUSTNESS_ARROW_ANGLE + 90);
    return `<path class="${ROBUSTNESS_SHAPE_CLASS}" style="${ROBUSTNESS_LINE_INK}" ` +
        `transform="translate(${round(ax)} ${round(ay)}) rotate(${round(angle)}) scale(${ROBUSTNESS_ARROW_SCALE}) ` +
        `translate(${-ARROW_HEIGHT / 2} ${-ARROW_BASE / 2})" d="${ARROW_V}"></path>`;
}

/**
 * 圆上某个角度上的那一点
 * @param cx 圆心 x @param cy 圆心 y @param r 半径 @param deg 角度（度，从圆心水平向右起算、逆时针为正）
 * @returns `[x, y]`
 */
function onCircle(cx: number, cy: number, r: number, deg: number): [number, number] {
    const a = (deg * Math.PI) / 180;
    return [cx + r * Math.cos(a), cy - r * Math.sin(a)];
}

/**
 * 第二道：对象框收小一档的几何——围着框自己的中心收（宽度两头各让 ACTOR_BOX_INSET、高度收到
 * ACTOR_BOX_HEIGHT），所以框里那行字（手写布局画在框心上）不用动、也不会跟着变细。
 * 框底下接着生命线，线那一头得跟着挪到新的边沿：上排的框看下沿（y1），图底那排看上沿（y2）。
 * 生命线的下端也在这道拉回真底：手写布局把它写死成 2e3，图一高过 2000 线就半空断掉。
 * @param svg 已过 swapActorMen 的 SVG
 * @returns 框收小、生命线接好、下端到底的 SVG
 */
function shrinkActorBoxes(svg: string): string {
    /* name → 这张框接着生命线的那一头（属性名 + 新的坐标）；人形没有框，不在册 */
    const anchors = new Map<string, [string, number]>();
    const resized = svg.replace(ACTOR_BOX, tag => {
        const x = attrNumber(tag, 'x'), y = attrNumber(tag, 'y');
        const w = attrNumber(tag, 'width'), h = attrNumber(tag, 'height');
        if (x === null || y === null || w === null || h === null) return tag;

        /* 比目标还矮的框不动它；收完记下新的上下沿，供生命线对回来 */
        const height = Math.min(h, ACTOR_BOX_HEIGHT);
        const top = round(y + (h - height) / 2);
        anchors.set(attrText(tag, 'name'),
            attrText(tag, 'class').includes('actor-bottom') ? ['y2', top] : ['y1', round(top + height)]);
        return withAttr(withAttr(withAttr(withAttr(tag, 'x', x + ACTOR_BOX_INSET),
            'y', top), 'width', w - 2 * ACTOR_BOX_INSET), 'height', height);
    });

    const floor = diagramBottom(resized);
    return resized.replace(LIFELINE, tag => {
        const anchor = anchors.get(attrText(tag, 'name'));
        const tethered = anchor ? withAttr(tag, ...anchor) : tag;
        /* 短图原值（2000）本就在底外，不动它——没断过的图一个字节不差 */
        const y2 = attrNumber(tethered, 'y2');
        return y2 === null || y2 >= floor ? tethered : withAttr(tethered, 'y2', floor);
    });
}

/**
 * 第三道：对象框（系统、服务那些方框）换成细蓝边、方角、左上白到右下淡蓝的渐变底。
 * 圆角是旧记号写在 rect 上的 `rx`/`ry` 两个属性，抹掉即是方角；底色与描边得写成行内 !important——
 * 样式表里另有一条 `#id .actor{stroke:#9370DB;fill:#ECECFF;stroke-width:1}`（老坑）。
 * 渐变 defs 挂在根 svg 的 id 下，与 withScriptFont 那条规则一个道理：这张图可能被内联进页面，id 得专一。
 * @param svg 已过 swapActorMen 的 SVG
 * @returns 对象框换过样式、根上挂好渐变 defs 的 SVG；认不出根 svg 的 id 时原样返回
 */
function styleActorBoxes(svg: string): string {
    const id = svgId(svg);
    if (!id) return svg;
    /* 圆角是 rect 上的 rx/ry 两个属性，抹掉即是方角 */
    const squared = svg.replace(ACTOR_BOX, tag => withInlineStyle(tag.replace(/\s(?:rx|ry)="[^"]*"/g, ''),
        rectInk(id, 'actor-fill', ACTOR_BOX_STROKE)));
    return withDiagonalFill(squared, id, 'actor-fill', ACTOR_BOX_FILL);
}

/**
 * 一块矩形那两笔写成一条行内 style：底色交给注入的那份渐变，描边各是各的色、一样细
 * @param id 根 svg 的 id——渐变 defs 就挂在它的名字下 @param fill 渐变的名字 @param stroke 描边的色
 * @returns 可直接进 style="…" 的声明串
 */
function rectInk(id: string, fill: string, stroke: string): string {
    return `fill:url(#${id}-${fill}) !important;stroke:${stroke} !important;` +
        `stroke-width:${THIN_STROKE} !important`;
}

/**
 * 往根上挂一份左上方 → 右下方的线性渐变（对象框与激活条各一份）
 * @param svg 整张 SVG @param id 根 svg 的 id @param name 渐变的名字（拼成 `<id>-<name>`）@param fill 两头的色
 * @returns 挂好 defs 的 SVG
 */
function withDiagonalFill(svg: string, id: string, name: string, fill: { from: string; to: string }): string {
    /* 默认的 objectBoundingBox 下，(0,0) 就是这块的左上角、(1,1) 是右下角，所以渐变跟着每一块自己走 */
    return afterSvgOpen(svg, `<defs><linearGradient id="${id}-${name}" x1="0" y1="0" x2="1" y2="1">` +
        `<stop offset="0" stop-color="${fill.from}"/><stop offset="1" stop-color="${fill.to}"/></linearGradient></defs>`);
}

/**
 * 第四道：两类生命线各换一条线型——参与者（人）浅蓝粗虚线，对象（方框）深蓝细密虚线。
 * 谁是谁按生命线上的 `name` 认：那个名字与参与者框/人形组的同名，人形组刚在上面点过。
 * 线型必须写成行内 !important：样式表里也有一条 `#id .actor-line{stroke:…}`（老坑）。
 * @param svg 已过 swapActorMen 的 SVG
 * @returns 生命线换过线型的 SVG
 */
function styleLifelines(svg: string): string {
    /* 哪些名字是人：人形组的 name 就是它的参与者 id（组的样子与 MAN_GROUP_OPEN 同一个） */
    const men = new Set([...svg.matchAll(/<g class="actor-man actor-[^"]*"[^>]*>/g)].map(g => attrText(g[0], 'name')));
    return svg.replace(LIFELINE, tag => withInlineStyle(
        tag, men.has(attrText(tag, 'name')) ? ACTOR_LIFELINE_INK : OBJECT_LIFELINE_INK));
}

/**
 * 第五道：统一消息线与箭头的颜色、线宽，再将自调用文字放到折线右侧。
 * 线能写行内（样式表里是 `#id .messageLine0{stroke:#333;stroke-width:1.5}`，行内压得过它）；
 * 箭头在 `<marker>` 里、够不着自己的行内，颜色留给 withSequenceRules 那两条规则（箭头自身的描边不动它）。
 * @param svg 已过 styleLifelines 的 SVG
 * @returns 消息样式与标签就位后的 SVG
 */
function styleMessages(svg: string): string {
    const lines = svg.replace(MESSAGE_LINE, tag => withInlineStyle(tag,
        `stroke:${MESSAGE_INK} !important;stroke-width:${THIN_STROKE} !important`));

    /* 自己画的那两支头：底边摆在锚点这一侧、尖朝外，refX 定它落在锚点的哪一头（实心那支退开一档）；
       开口那支只有两条腰，跟上自己那身描边（不封底，规则表那身填色会把开口糊死） */
    const heads = lines.replace(ARROW_HEADS, (_m, marker: string, kind: string, pathHead: string, pathTail: string) => {
        const shape = ARROW_HEAD_SHAPES[kind]!;
        const head = pathHead + shape.d + pathTail;
        const posed = ARROW_MARKER_ATTRS.reduce((tag, [name, value]) => setAttr(tag, name, value), marker);
        return setAttr(posed, 'refX', shape.refX) + (shape.paint ? setAttr(head, 'style', shape.paint) : head);
    });

    return placeSelfMessageLabels(heads);
}

/**
 * 第五道之二（接在挪字之后）：自调用那行字从生命线头顶挪到折线**竖着那一段的右边**——
 * 哪行字归哪条线照旧记号排出的一前一后认（见 MESSAGE_WITH_LABEL），
 * 所以得往前带一格走：那行字先扣着不落笔，看见它后头那条线再决定摆哪儿。
 * 一行写不下就按这一格的字数切开换行（见 splitSelfLabel、stripSpan），切完上下围着折线中线摊开。
 * 字挪到右边会比原来往右去一截，而画布是按「字居中摆在生命线头顶」量的，不够就往右让宽。
 * @param svg 已过上面挪字那一步的 SVG
 * @returns 自调用那行字贴到竖段右边（换好行、画布不够就右扩）的 SVG；没有自调用时原样返回
 */
function placeSelfMessageLabels(svg: string): string {
    const order = lifelineOrder(svg), legs = messageLegs(svg), right = diagramRight(svg);
    let out = '', cursor = 0, label = '', over = 0;
    for (const m of svg.matchAll(MESSAGE_WITH_LABEL)) {
        out += svg.slice(cursor, m.index);
        cursor = m.index + m[0].length;
        if (m[0].startsWith('<text')) { label = m[0]; continue; }

        const fold = SELF_MESSAGE_D.exec(attrText(m[0], 'd'));
        if (fold) {
            const rows = splitSelfLabel(labelText(label), stripSpan(legs, order, attrText(m[0], 'data-from')));
            const placed = besideSelfLine(label, fold, rows);
            over = Math.max(over, (attrNumber(placed, 'x') ?? 0) + rowsWidth(rows) - right);
            out += placed;
        } else {
            out += label;
        }
        out += m[0];
        label = '';
    }

    const done = out + label + svg.slice(cursor);
    return over > 0 ? widenRight(done, over) : done;
}

/**
 * 那行字摆到竖段右边：横坐标贴竖段让出一档空档、纵坐标取折线的中线，一行一个 `<tspan>`、
 * **整块围着中线上下摊开**（第一行往上抬半行，往后每行下一行）；旧记号那行字自带的 `dy="1em"`
 * 一并抹平，tspan 自己那份 dy 才是它真正落的地方。
 * @param tag 那行字（这条消息没写字时是空串）
 * @param fold 折线的 `d` 匹配：出发 x、上头 y、竖段 x、下头 y
 * @param rows 切好的一行一行
 * @returns 摆好的那行字
 */
function besideSelfLine(tag: string, fold: RegExpExecArray, rows: string[]): string {
    if (!tag) return tag;

    const x = round(Number(fold[3]) + SELF_LABEL_GAP);
    const lift = (rows.length - 1) / 2;
    const attrs: [string, string | number][] = [
        ['x', x], ['y', round((Number(fold[2]) + Number(fold[4])) / 2)],
        ['text-anchor', 'start'], ['dy', 0],
    ];
    const open = attrs.reduce((text, [name, value]) => setAttr(text, name, value), tag.slice(0, tag.indexOf('>') + 1));
    return open + rows.map((row, i) =>
        `<tspan x="${x}" dy="${i === 0 ? -lift : 1}em">${row}</tspan>`).join('') + '</text>';
}

/**
 * 那行字一行写几个字：照这一格——自消息那条生命线跟邻家那条之间——**最长的那条消息**少两个字
 * （末位参与者右边没有邻家，改看左边那一格；一格一条消息都没有、或算出来窄得不成行，就整行写)
 * @param legs 图上各条消息的粗账 @param order 参与者从左到右 @param self 自消息所在的那条生命线
 * @returns 一行的字数；0 表示不换行
 */
function stripSpan(legs: MessageLeg[], order: string[], self: string): number {
    const at = order.indexOf(self);
    const next = order[at + 1] ?? order[at - 1];
    if (!next) return 0;

    const span = legs.filter(leg => (leg.from === self && leg.to === next) || (leg.from === next && leg.to === self))
        .reduce((max, leg) => Math.max(max, leg.len), 0) - SELF_LABEL_SPAN_OFF;
    return span > 1 ? span : 0;
}

/**
 * 那行字按每行这么多字切开（从头一格一格取，剩下的接到下一行）
 * @param text 那行字的正文 @param span 一行的字数；0 表示不切
 * @returns 一行一行
 */
function splitSelfLabel(text: string, span: number): string[] {
    const chars = [...text];
    if (span < 1 || chars.length <= span) return [text];

    const rows: string[] = [];
    for (let at = 0; at < chars.length; at += span) rows.push(chars.slice(at, at + span).join(''));
    return rows;
}

/**
 * 参与者从左到右的次序：一条生命线一个，读它自己的 x
 * @param svg 已过 styleMessages 挪字那一步的 SVG
 * @returns 参与者 id，从左到右
 */
function lifelineOrder(svg: string): string[] {
    const lifelines = [...svg.matchAll(LIFELINE)]
        .map(m => ({ x: attrNumber(m[0], 'x1') ?? 0, name: attrText(m[0], 'name') }));
    return lifelines.sort((a, b) => a.x - b.x).map(line => line.name);
}

/**
 * 图上每条消息的粗账：谁发给谁、几个字（自消息不收——它两头是同一条生命线，哪一格都进不去）
 * @param svg 已过 styleMessages 挪字那一步的 SVG
 * @returns 一条条消息的粗账
 */
function messageLegs(svg: string): MessageLeg[] {
    const legs: MessageLeg[] = [];
    let label = '';
    for (const m of svg.matchAll(MESSAGE_WITH_LABEL)) {
        if (m[0].startsWith('<text')) { label = m[0]; continue; }

        const from = attrText(m[0], 'data-from'), to = attrText(m[0], 'data-to');
        if (from && to && from !== to) legs.push({ from, to, len: [...labelText(label)].length });
        label = '';
    }
    return legs;
}

/** 那行字的正文（标签剥掉；自消息的正文里不会有多行，`<br/>` 一并当作没有） */
function labelText(tag: string): string {
    return tag.replace(/<[^>]+>/g, '');
}

/**
 * 那些行里最宽的一行大概多宽：只用来给右边腾画布，宁肯估宽一点
 * @param rows 一行一行 @returns 估出来的宽度
 */
function rowsWidth(rows: string[]): number {
    return rows.reduce((w, row) => Math.max(w, [...row].reduce((sum, ch) =>
        sum + (ch.charCodeAt(0) > 0x2E80 ? SELF_LABEL_GLYPH : SELF_LABEL_GLYPH / 2), 0)), 0);
}

/** 整张图的右沿：viewBox 的 x 加宽 */
function diagramRight(svg: string): number {
    const vb = /viewBox="([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+)"/.exec(svg);
    return vb ? Number(vb[1]) + Number(vb[3]) : 0;
}

/** 整张图的逻辑底收一档留白：生命线的下端拉到这儿（与 diagramRight 同一个手法，一横一纵） */
function diagramBottom(svg: string): number {
    const vb = /viewBox="([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+)"/.exec(svg);
    return vb ? round(Number(vb[2]) + Number(vb[4]) - LIFELINE_BOTTOM_GAP) : 2000;
}

/**
 * 画布往右让出一截（跟 applyDiagramTitle 往头顶让宽是同一个手法）
 * @param svg 要加宽的 SVG @param over 还差多少（往外抻出界的那一截）
 * @returns 右沿补够的 SVG
 */
function widenRight(svg: string, over: number): string {
    const vb = /viewBox="([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+)"/.exec(svg);
    return vb ? svg.replace(/viewBox="[^"]*"/,
        `viewBox="${vb[1]} ${vb[2]} ${round(Number(vb[3]) + over)} ${vb[4]}"`) : svg;
}

/**
 * 第六道：交互片段（alt / loop / …）那一身——四条边与 `rect` 片段的框换成淡灰紫的实线
 * （缺省是主题那身紫、还带 2,2 的虚线），分段的分隔线另给一身：纯黑、单占一档线宽、
 * 虚线的小线段拉长些（它跟框一样都是 `<line class="loopLine">`，靠旧记号写在自己身上的
 * stroke-dasharray 认出来）。框左上角那枚角标只换边框的色、并把它身上那层投影抹掉（底与字号不动）。
 * 框的线宽仍是缺省定的 2px（`#id .loopLine{stroke-width:2px}`）；得写行内 !important——
 * 样式表里另有一整套 `#id .loopLine{…}`（老坑）。
 * @param svg 已过 styleMessages 的 SVG
 * @returns 片段框、分隔线与角标换过色的 SVG
 */
function styleFragments(svg: string): string {
    const frame = `stroke:${FRAGMENT_STROKE} !important;stroke-dasharray:none !important`;
    const seam = `stroke:${FRAGMENT_SEAM_STROKE} !important;stroke-width:${FRAGMENT_SEAM_WIDTH} !important;` +
        `stroke-dasharray:${FRAGMENT_SEAM_DASH} !important`;
    return svg.replace(FRAGMENT_FRAME, tag =>
        withInlineStyle(tag, tag.includes('stroke-dasharray') ? seam : frame))
        .replace(FRAGMENT_LABEL, tag =>
            /* 角标那块白底也不写死：补上 xiao-hollow 让 applyStyle 换成画布底色（产物常只靠主题 CSS 上色） */
            withInlineStyle(withClass(tag, 'xiao-hollow'), `stroke:${FRAGMENT_STROKE} !important;filter:none !important`));
}

/** 开标签的 class 名单里添一枚（有 class 并进名单、没有新开一份）：给角标这类标空心记号用 */
function withClass(tag: string, name: string): string {
    return /\bclass="[^"]*"/.test(tag)
        ? tag.replace(/\bclass="([^"]*)"/, (_m, cls: string) => `class="${cls} ${name}"`)
        : tag.replace(/\s*\/?>$/, close => ` class="${name}"${close}`);
}

/**
 * 第六道的另一半：片段框的版式——四条边往两头让宽一档（`alt`/`loop` 那枚角标跟着框的左沿走），
 * 框里那几行标题再从框心归到框内左边。片段组是平铺的（不套组），所以照组一段段切开、各算各的；
 * `rect` 那种片段不在组里（根下一颗 rect，没有角标也没有标题），单独捞出来一起让宽。
 * @param svg 已过 styleFragments 的 SVG
 * @returns 框让宽、标题靠左的 SVG；一个片段都没有时原样返回
 */
function fitFragments(svg: string): string {
    let out = '', cursor = 0;
    for (const m of svg.matchAll(CONTROL_GROUP)) {
        const to = groupEnd(svg, m.index);
        if (to < 0) continue;
        out += svg.slice(cursor, m.index) + fitGroup(svg.slice(m.index, to));
        cursor = to;
    }
    return (out + svg.slice(cursor)).replace(FRAGMENT_RECT, widenRect).replace(FRAGMENT_TITLE, unwrapTitle);
}

/**
 * 片段框兜住内容：框里那些消息的两头（自消息连竖段右边那行字）要是露在框外，
 * 把框往露出去的那一头补到留出一档呼吸——只往外长，不往里收
 * @param svg 已过 fitFragments 的 SVG @returns 框兜住内容的 SVG；没有要补的时原样返回
 */
export function fitFragmentContents(svg: string): string {
    /* 这两条只认前缀：这一手正常跑在织样式之前，但也容得下已经织过样式的存盘 SVG */
    const messages = [...svg.matchAll(/<(?:line|path)\b[^>]*\bclass="messageLine[01](?: [^"]*)?"[^>]*>/g)].map(match => ({
        from: attrText(match[0], 'from'),
        to: attrText(match[0], 'to'),
        ends: messagePoints(match[0]),
    }));
    const labels = [...svg.matchAll(/<text\b[^>]*\bclass="messageText(?: [^"]*)?"[^>]*>[\s\S]*?<\/text>/g)].map(match => match[0]);
    const boxes: { x1: number; y1: number; x2: number; y2: number }[] = [];

    let cursor = 0, out = '';
    for (const match of svg.matchAll(CONTROL_GROUP)) {
        const end = groupEnd(svg, match.index);
        if (end < 0) continue;
        const group = svg.slice(match.index, end);
        /* 组上带 transform 的（手改区整框挪过、存进 SVG 的那种）：坐标是局部的，这一手不碰它 */
        if (/\btransform="/.test(match[0])) {
            out += svg.slice(cursor, match.index) + group;
            cursor = end;
            continue;
        }
        const box = fragmentBoxOf(group);
        const content = box ? contentBoxOf(box, messages, labels) : null;
        if (!box || !content) {
            out += svg.slice(cursor, match.index) + group;
            cursor = end;
            continue;
        }
        /* 只往外长：框已经够大就不动它 */
        const nextBox = {
            x1: Math.min(box.x1, content.x1), y1: Math.min(box.y1, content.y1),
            x2: Math.max(box.x2, content.x2), y2: Math.max(box.y2, content.y2),
        };
        const resized = nextBox.x1 === box.x1 && nextBox.y1 === box.y1 && nextBox.x2 === box.x2 && nextBox.y2 === box.y2
            ? group : resizeFragmentFrame(group, {
                left: round(nextBox.x1 - box.x1), top: round(nextBox.y1 - box.y1),
                right: round(nextBox.x2 - box.x2), bottom: round(nextBox.y2 - box.y2),
            });
        boxes.push(nextBox);
        out += svg.slice(cursor, match.index) + resized;
        cursor = end;
    }
    const done = out + svg.slice(cursor);
    return fitBackground(boxes.length > 0 ? includeBoxesInView(done, boxes) : done);
}

/**
 * 存盘那张图里垫底那块白：取景框被撑大后跟着铺满，边上别留一条透明
 * @param svg 整张 SVG @returns 底块铺满取景框的 SVG；没有底块、或没有 viewBox 时原样退回
 */
function fitBackground(svg: string): string {
    const found = /viewBox="([-\d.]+) ([-\d.]+) ([\d.]+) ([\d.]+)"/.exec(svg);
    if (!found) return svg;
    return svg.replace(/<rect\b[^>]*\bclass="xiao-st-bg"[^>]*>/g, tag => tag
        .replace(/\bx="[^"]*"/, `x="${found[1]}"`)
        .replace(/\by="[^"]*"/, `y="${found[2]}"`)
        .replace(/\bwidth="[^"]*"/, `width="${found[3]}"`)
        .replace(/\bheight="[^"]*"/, `height="${found[4]}"`));
}

/** @param group 片段组 @returns 四条框线与各段分界线的外接框；认不出给 null */
function fragmentBoxOf(group: string): { x1: number; y1: number; x2: number; y2: number } | null {
    let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
    for (const line of group.matchAll(/<line\b[^>]*\bclass="loopLine[^"]*"[^>]*>/g)) {
        for (const name of ['x1', 'x2']) {
            const x = attrNumber(line[0], name);
            if (x !== null) { left = Math.min(left, x); right = Math.max(right, x); }
        }
        for (const name of ['y1', 'y2']) {
            const y = attrNumber(line[0], name);
            if (y !== null) { top = Math.min(top, y); bottom = Math.max(bottom, y); }
        }
    }
    return Number.isFinite(left) && Number.isFinite(top) ? { x1: left, y1: top, x2: right, y2: bottom } : null;
}

/**
 * @param box 片段框 @param messages 图上各条消息 @param labels 与消息同序的那行字
 * @returns 兜住框里消息两头（自消息带上文字）并留出一档呼吸的框；一条消息都没有给 null
 */
function contentBoxOf(box: { x1: number; y1: number; x2: number; y2: number },
    messages: readonly { from: string; to: string; ends: { x1: number; y1: number; x2: number; y2: number } | null }[],
    labels: readonly string[]): { x1: number; y1: number; x2: number; y2: number } | null {
    let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
    let any = false;
    /** @param x 横坐标 @param y 纵坐标 @returns 无；把这一点并进外接框 */
    const grow = (x: number, y: number): void => {
        left = Math.min(left, x); right = Math.max(right, x);
        top = Math.min(top, y); bottom = Math.max(bottom, y);
    };

    messages.forEach((message, index) => {
        if (!message.ends) return;
        /* 消息的起点落在框的纵向上就算框里的（横线、自消息都同一个口径） */
        if (message.ends.y1 < box.y1 - 1 || message.ends.y1 > box.y2 + 1) return;
        any = true;
        grow(message.ends.x1, message.ends.y1);
        grow(message.ends.x2, message.ends.y2);
        if (message.from === message.to) growSelfLabel(labels[index], grow);
    });
    if (!any) return null;
    return {
        x1: round(left - FRAME_PAD), y1: round(top - FRAME_PAD),
        x2: round(right + FRAME_PAD), y2: round(bottom + FRAME_PAD),
    };
}

/**
 * 摘掉旧版产物给片段标题套的一对方括号（`adjustLoopHeightForWrap` 统一下笔 `[标题]`）：
 * 只认正文首尾那一对——用户自己写的括号留在字中间，不动
 * @param tag 整块 `<text class="loopText|sectionTitle">…</text>`
 * @returns 摘好括号的整块；正文首尾不是成对括号时原样返回
 */
function unwrapTitle(tag: string): string {
    const open = tag.indexOf('>') + 1, inner = tag.slice(open);
    /* 只在正文里认括号：属性值里出现方括号不算 */
    const parts = inner.split(/(<[^>]*>)/);
    const first = parts.findIndex(p => !p.startsWith('<') && p !== '');
    const last = parts.length - 1 - [...parts].reverse().findIndex(p => !p.startsWith('<') && p !== '');
    if (first < 0 || last < first) return tag;
    if (!parts[first]!.startsWith('[') || !parts[last]!.endsWith(']')) return tag;
    parts[first] = parts[first]!.slice(1);
    parts[last] = parts[last]!.slice(0, -1);
    return tag.slice(0, open) + parts.join('');
}

/**
 * 一个片段组的版式，两步：先照角标摸到框的左沿、把框让宽，再照让宽后的角标把标题摆到左边
 * @param group 整个片段组（一个 `<g data-et="control-structure">…</g>`）
 * @returns 让好宽、摆好标题的组；认不出角标时原样返回
 */
function fitGroup(group: string): string {
    const xs = labelXs(group.match(FRAGMENT_LABEL)?.[0] ?? '');
    if (xs.length === 0) return group;

    const spread = group.replace(FRAGMENT_FRAME, tag => spreadLine(tag, Math.min(...xs)))
        .replace(FRAGMENT_LABEL, shiftLabel)
        .replace(FRAGMENT_LABEL_TEXT, tag => shiftLabelText(tag, -FRAGMENT_SPREAD));
    return placeGroupTitles(spread);
}

/**
 * 一条框线往两头让宽：竖线两个 x 同值、一起往外挪，横向那三条连端点一起伸
 * @param tag `<line class="loopLine">` @param left 这个片段的框左沿（端点跟它齐的那头是左沿，另一头是右沿）
 * @returns 让宽后的标签；`rect` 那种没有 x1/x2 的标签原样返回
 */
function spreadLine(tag: string, left: number): string {
    return ['x1', 'x2'].reduce((out, name) => {
        const x = attrNumber(out, name);
        return x === null ? out : withAttr(out, name, x > left ? x + FRAGMENT_SPREAD : x - FRAGMENT_SPREAD);
    }, tag);
}

/**
 * 角标跟着框一起往左挪（框左沿挪多少它就挪多少，字仍居中在它里面）
 * @param tag `<polygon class="labelBox" points="…">`
 * @returns 挪好的标签；points 认不出时原样返回
 */
function shiftLabel(tag: string): string {
    const points = attrText(tag, 'points');
    if (!points) return tag;

    return withAttr(tag, 'points', points.split(/\s+/).map(pair =>
        `${Number(pair.split(',')[0]) - FRAGMENT_SPREAD},${pair.split(',')[1]}`).join(' '));
}

/**
 * 角标里那行字跟着角标一起挪：它是按角标的中心居中的，角标动多少它就得动多少
 * @param tag 整块 `<text class="labelText">…</text>` @param dx 角标挪了多少
 * @returns 字跟着挪好的整块
 */
function shiftLabelText(tag: string, dx: number): string {
    const at = tag.indexOf('>') + 1;
    const x = attrNumber(tag.slice(0, at), 'x');
    return x === null ? tag : withAttr(tag.slice(0, at), 'x', x + dx) + tag.slice(at);
}

/**
 * `rect` 那种片段的底色块往两头让宽（它不是框线，是块底：左边往左、宽加上两档）
 * @param tag `<rect class="rect">`
 * @returns 让宽后的标签；认不出几何时原样返回
 */
function widenRect(tag: string): string {
    const x = attrNumber(tag, 'x'), width = attrNumber(tag, 'width');
    if (x === null || width === null) return tag;

    return withAttr(withAttr(tag, 'x', x - FRAGMENT_SPREAD), 'width', width + FRAGMENT_SPREAD * 2);
}

/**
 * 角标那枚多边形上各点的横坐标
 * @param label `<polygon class="labelBox" points="…">` 原文（认不出时给空串）
 * @returns 各点的 x；points 是 x,y 成对列的，只取每对的头一个
 */
function labelXs(label: string): number[] {
    return (attrText(label, 'points').match(/-?[\d.]+,-?[\d.]+/g) ?? []).map(pair => Number(pair.split(',')[0]));
}

/**
 * 一个片段组里那几行标题各自的落点：左边是什么就贴着谁——角标的右沿、或框自己的左沿
 * @param group 已让宽的片段组
 * @returns 挪好标题的组；认不出角标（`rect` 那种片段没有角标）时原样返回
 */
function placeGroupTitles(group: string): string {
    const xs = labelXs(group.match(FRAGMENT_LABEL)?.[0] ?? '');
    if (xs.length === 0) return group;

    const frameLeft = Math.min(...xs), tagRight = Math.max(...xs);
    return group.replace(FRAGMENT_TITLE, tag => moveTitleTo(tag,
        (/class="loopText"/.test(tag) ? tagRight : frameLeft) + FRAGMENT_TITLE_GAP));
}

/**
 * 一行标题挪到 x 起笔：居中标改成左起
 * @param tag 整块 `<text …>…</text>` @param x 落点的横坐标（首个字的左沿）
 * @returns 定好落点的整块；里面的 `<tspan>` 也一并改（它自己带的 x 会把字拽回框心）
 */
function moveTitleTo(tag: string, x: number): string {
    const at = tag.indexOf('>') + 1;
    const head = withInlineStyle(tag.slice(0, at), 'text-anchor:start !important');

    return withAttr(setAttr(head, 'text-anchor', 'start'), 'x', x) + tag.slice(at).replace(TSPAN_X, `$1x="${x}"`);
}

/**
 * 第七道：对象（方框那种参与者）的生命线上补一条条**激活条**——一条非返回消息的箭头落到它身上，
 * 条就从那儿起；到它自己发出的一条返回消息（虚线那档）的箭尾为止，箭尾一到就收口，
 * 下一条消息的箭头再开一条。跑到最后也没等到返回的，条一直拉到生命线下沿（图外），看着像还开着。
 * 只画对象的生命线，参与者（人）那几条不画。
 * 这一层夹在**箭头与片段框/文字之间**：条要压住箭头（箭头落在条上被条盖住，看着就像停在条那条边上），
 * 而片段框与那行字又要压住条——文档序里框与字夹在消息前后两头，于是把这一层整片摘出来、
 * 条插在消息之后，摘出来的原样贴到最后。
 * @param svg 已过 styleMessages 的 SVG
 * @returns 多了一层 `<g class="xiao-activations">` 的 SVG；没有可画的条时原样返回（一个字节都不动）
 */
function drawActivations(svg: string): string {
    const id = svgId(svg);
    if (!id) return svg;

    /* 哪些生命线是对象的：方框那几种照 rect 的 name 认，三种健壮性图标没有 rect，照我们打在组上的记号认 */
    const boxes = new Set([
        ...(svg.match(ACTOR_BOX) ?? []).map(tag => attrText(tag, 'name')),
        ...(svg.match(ROBUSTNESS_GROUP) ?? []).map(tag => attrText(tag, 'data-id')),
    ]);
    const ink = rectInk(id, 'activation-fill', ACTIVATION_STROKE);
    const bars = (svg.match(LIFELINE) ?? []).flatMap(tag => {
        const x = attrNumber(tag, 'x1'), bottom = attrNumber(tag, 'y2');
        if (!boxes.has(attrText(tag, 'name')) || x === null || bottom === null) return [];
        return activationSpans(svg, attrText(tag, 'name'), bottom).map(([top, down]) =>
            `<rect x="${round(x - ACTIVATION_WIDTH / 2)}" y="${round(top)}" width="${ACTIVATION_WIDTH}" ` +
            `height="${round(down - top)}" style="${ink}"></rect>`);
    });
    if (bars.length === 0) return svg;

    const group = `<g class="xiao-activations">${bars.join('')}</g>`;
    return withDiagonalFill(insertAboveMessages(svg, group), id, 'activation-fill', ACTIVATION_FILL);
}

/**
 * 把一段图形夹到「消息之上、片段框与消息文字之下」：片段那一组按配对的 `</g>` 量长度，
 * 一段段先摘出来；消息那行字整块摘出来；新来的一段接在剩余部分的末尾，摘出来的再贴回去
 * @param svg 整张 SVG @param block 要插进去的那一段（通常是一个 `<g>`）
 * @returns 插好的 SVG；连 `</svg>` 都认不出时原样退回
 */
export function insertAboveMessages(svg: string, block: string): string {
    const above: string[] = [];
    let cursor = 0, rest = '';
    for (const m of svg.matchAll(CONTROL_GROUP)) {
        const to = groupEnd(svg, m.index);
        if (to < 0) continue;
        rest += svg.slice(cursor, m.index);
        above.push(svg.slice(m.index, to));
        cursor = to;
    }
    rest = (rest + svg.slice(cursor)).replace(MESSAGE_TEXT_BLOCK, tag => { above.push(tag); return ''; });

    const at = rest.lastIndexOf('</svg>');
    return at < 0 ? svg : rest.slice(0, at) + block + above.join('') + rest.slice(at);
}

/**
 * 手改区自己加的激活条：模型记着「贴谁、上下沿、向右错开多少」，这里照生命线现量 x，
 * 画在自动那层同样的位置（压住消息、被片段框与文字压住）；随后的
 * placeSequenceParticipants 再按人的位移把它们横移过去
 * @param svg 已织样式的顺序图 @param activations 手工激活条（id 即手改区认的号）
 * @returns 多了一组 `<g class="xiao-manual-activations">` 的 SVG；没有手工条时原样退回
 */
export function drawManualActivations(svg: string, activations: readonly SeqActivation[]): string {
    if (activations.length === 0) return svg;

    const lineX = new Map<string, number>();
    for (const tag of svg.match(LIFELINE) ?? []) {
        const name = unesc(attrText(tag, 'name')), x = attrNumber(tag, 'x1');
        if (name && x !== null) lineX.set(name, x);
    }
    const id = svgId(svg);
    const ink = `fill:${id ? `url(#${id}-activation-fill)` : ACTIVATION_FILL.to} !important;` +
        `stroke:${ACTIVATION_STROKE} !important;stroke-width:${THIN_STROKE} !important`;
    const bars = activations.flatMap(one => {
        const x = lineX.get(one.participant);
        return x === undefined ? [] : [
            `<rect data-et="activation" data-id="${esc(one.id)}" data-seq-owner="${one.participant}" ` +
            `x="${round(x - ACTIVATION_WIDTH / 2 + (one.offset ?? 0))}" y="${round(one.y)}" ` +
            `width="${ACTIVATION_WIDTH}" height="${round(one.h)}" style="${ink}"></rect>`,
        ];
    });
    if (bars.length === 0) return svg;

    const drawn = insertAboveMessages(svg, `<g class="xiao-manual-activations">${bars.join('')}</g>`);
    return id && !svg.includes(`id="${id}-activation-fill"`)
        ? withDiagonalFill(drawn, id, 'activation-fill', ACTIVATION_FILL) : drawn;
}

/** 手画交互框左上角那枚角标的尺寸：与手写布局给片段角标的那颗同档（高度也供自动量框留白） */
const FREE_LABEL_WIDTH = 50;
const FREE_LABEL_HEIGHT = 28;
const FREE_LABEL_CUT = 7;

/** 手画框框住成员之外留的呼吸：左右与下沿一档，上沿再给左上角那枚卡片让出高度。
 *  自动量框、画布上画框、拖完框往外补，这三处共用 */
export const FRAME_PAD = 14, FRAME_PAD_TOP = FREE_LABEL_HEIGHT + 10;

/**
 * 手画的交互框：照存下的两个角画四边与左上角那枚角标，不碰任何步骤或参与者——
 * 它只是图上一层装饰，其他元素该在哪还在哪
 * @param svg 已排好的顺序图 @param frames 手画框（画布用户单位）
 * @returns 多了一层 `<g class="xiao-free-frames">` 的 SVG；没有手画框时原样退回
 */
export function drawFreeFrames(svg: string, frames: readonly SeqFreeFrame[]): string {
    if (frames.length === 0) return svg;
    const ink = `stroke:${FRAGMENT_STROKE} !important;stroke-dasharray:none !important`;
    const card = `fill:#FFFFFF !important;stroke:${FRAGMENT_STROKE} !important;filter:none !important`;
    const bars = frames.map(one => {
        const left = Math.min(one.x1, one.x2), right = Math.max(one.x1, one.x2);
        const top = Math.min(one.y1, one.y2), bottom = Math.max(one.y1, one.y2);
        const w = FREE_LABEL_WIDTH, h = FREE_LABEL_HEIGHT, cut = FREE_LABEL_CUT;
        /** @param x1 左端 @param y1 上端 @param x2 右端 @param y2 下端 @returns 一条框线 */
        const line = (x1: number, y1: number, x2: number, y2: number): string =>
            `<line class="loopLine" x1="${round(x1)}" y1="${round(y1)}" x2="${round(x2)}" y2="${round(y2)}" ` +
            `style="${ink}"></line>`;
        /* 一条线都没碰的框：手改区里照画，源 JSON 不记——给它打一枚记号，重开时好跟 JSON 成员错开对号 */
        const empty = !(one.lines && one.lines.length > 0);
        return `<g data-et="free-frame" data-id="${esc(one.id)}"${empty ? ' data-seq-free-empty="1"' : ''}>`
            + line(left, top, right, top) + line(right, top, right, bottom)
            + line(left, bottom, right, bottom) + line(left, top, left, bottom)
            + `<polygon class="labelBox xiao-hollow" points="${round(left)},${round(top)} ${round(left + w)},${round(top)} ` +
            `${round(left + w)},${round(top + h - cut)} ${round(left + w - cut * 1.2)},${round(top + h)} ` +
            `${round(left)},${round(top + h)}" style="${card}"></polygon>`
            + `<text class="labelText" x="${round(left + w / 2)}" y="${round(top + h / 2)}" ` +
            `text-anchor="middle" dominant-baseline="middle" alignment-baseline="middle">opt</text>`
            + `<text class="loopText" x="${round(left + w + FRAGMENT_TITLE_GAP)}" y="${round(top + h / 2)}" ` +
            `text-anchor="start" dominant-baseline="middle" alignment-baseline="middle">${esc(one.title)}</text>`
            + `</g>`;
    }).join('');
    return insertAboveMessages(svg, `<g class="xiao-free-frames">${bars}</g>`);
}

/**
 * 手画框的语义（源 JSON 里那份）：标题 + 框住了哪些消息线。图上没有它们的坐标，
 * 重画时照成员线自己的起点现量一只框
 */
export type SeqFramePlan = { title: string; lines: SeqFrameLine[] };

/**
 * 认领记录埋进成品 SVG：源 JSON 不记它们，重开手改区照这一组空标记读回来
 * @param svg 排好、补过手工激活条的 SVG @param hidden 认领记录
 * @returns 末尾多了一组 `<g class="xiao-seq-claims">` 的 SVG；没有认领时原样退回
 */
export function markActivationClaims(svg: string, hidden: readonly SeqActivationHide[]): string {
    if (hidden.length === 0) return svg;
    const marks = hidden.map(one =>
        `<g data-seq-claim="${one.participant}|${round(one.y)}|${one.at ?? ''}"></g>`).join('');
    const at = svg.lastIndexOf('</svg>');
    return at < 0 ? svg : svg.slice(0, at) + `<g class="xiao-seq-claims">${marks}</g>` + svg.slice(at);
}

/** 消息上下拖过的位移：按消息先后序号记，源 JSON 不记 */
export type SeqMessageShift = { index: number; dy: number };

/**
 * 消息的纵向位移埋进成品 SVG：源 JSON 不记，重开手改区照这里读回来
 * @param svg 排好的 SVG @param shifts 按消息先后序号的位移
 * @returns 末尾多了一组 `<g class="xiao-seq-msg-shifts">` 的 SVG；没有位移时原样退回
 */
export function markMessageShifts(svg: string, shifts: readonly SeqMessageShift[]): string {
    if (shifts.length === 0) return svg;
    const marks = shifts.map(one => `<g data-seq-msg-shift="${one.index}|${round(one.dy)}"></g>`).join('');
    const at = svg.lastIndexOf('</svg>');
    return at < 0 ? svg : svg.slice(0, at) + `<g class="xiao-seq-msg-shifts">${marks}</g>` + svg.slice(at);
}

/** 参与者拖过的位移：头牌组上的 translate，源 JSON 不记 */
export type SeqParticipantMove = { id: string; x?: number; y?: number };

/** 存盘那张 SVG 里埋着的手改痕迹：源 JSON 不记这几样，重开手改区照这里量回来 */
export type SeqSvgMarks = {
    activations: SeqActivation[];
    hiddenActivations: SeqActivationHide[];
    frames: SeqFreeFrame[];
    participantMoves: SeqParticipantMove[];
    fragmentPlacements: ({ id: string } & SeqFramePlacement)[];
    messageShifts: SeqMessageShift[];
};

/**
 * 从存盘那张 SVG 里把墨迹读回来
 * @param svg 存盘那张图 @returns 手工激活条、认领记录、手画框的坐标与标题、参与者位移、片段框偏移与平移、消息位移
 */
export function svgMarksOf(svg: string): SeqSvgMarks {
    return {
        activations: activationsInSvg(svg),
        hiddenActivations: claimsInSvg(svg),
        frames: framesInSvg(svg),
        participantMoves: participantMovesInSvg(svg),
        fragmentPlacements: fragmentPlacementsInSvg(svg),
        messageShifts: messageShiftsInSvg(svg),
    };
}

/** @param svg 存盘那张 @returns 各消息的上下位移；没拖过的没有条目 */
function messageShiftsInSvg(svg: string): SeqMessageShift[] {
    return [...svg.matchAll(/<g\b[^>]*\bdata-seq-msg-shift="([^"]*)"[^>]*>/g)].flatMap(match => {
        const [index, dy] = attrText(match[0], 'data-seq-msg-shift').split('|').map(Number);
        return index !== undefined && Number.isInteger(index) && dy !== undefined && Number.isFinite(dy)
            ? [{ index, dy }] : [];
    });
}

/**
 * 读片段组上埋的框偏移与平移；老文件只有 translate 时兜底读平移
 * @param svg 存盘那张 @returns 动过的片段的偏移与平移
 */
function fragmentPlacementsInSvg(svg: string): ({ id: string } & SeqFramePlacement)[] {
    return [...svg.matchAll(/<g\b[^>]*\bdata-et="control-structure"[^>]*\bdata-id="[^"]*"[^>]*>/g)].flatMap(match => {
        const tag = match[0];
        const id = attrText(tag, 'data-id');
        if (!id) return [];

        let frame: SeqFramePlacement['frame'];
        const frameText = attrText(tag, 'data-seq-frag-frame');
        if (frameText) {
            const parts = frameText.split('|');
            const nums = parts.map(part => part === '' ? undefined : Number(part));
            const [left, top, right, bottom] = nums;
            frame = {
                ...(left !== undefined && Number.isFinite(left) ? { left } : {}),
                ...(top !== undefined && Number.isFinite(top) ? { top } : {}),
                ...(right !== undefined && Number.isFinite(right) ? { right } : {}),
                ...(bottom !== undefined && Number.isFinite(bottom) ? { bottom } : {}),
            };
            if (Object.keys(frame).length === 0) frame = undefined;
        }

        let move: SeqFramePlacement['move'];
        const moveText = attrText(tag, 'data-seq-frag-move');
        if (moveText) {
            const [x, y] = moveText.split('|').map(Number);
            if (Number.isFinite(x) && Number.isFinite(y)) move = { x: x!, y: y! };
        } else {
            const found = /translate\(\s*(-?[\d.]+)[ ,]+(-?[\d.]+)\s*\)/.exec(attrText(tag, 'transform'));
            if (found) move = { x: Number(found[1]), y: Number(found[2]) };
        }

        return frame || move ? [{ id, ...(frame ? { frame } : {}), ...(move ? { move } : {}) }] : [];
    });
}

/** @param svg 存盘那张 @returns 各参与者头牌组上的位移；没拖过的没有条目 */
function participantMovesInSvg(svg: string): SeqParticipantMove[] {
    return [...svg.matchAll(/<g\b[^>]*\bdata-et="participant"[^>]*>/g)].flatMap(match => {
        const id = unesc(attrText(match[0], 'data-id'));
        const found = /translate\(\s*(-?[\d.]+)[ ,]+(-?[\d.]+)\s*\)/.exec(attrText(match[0], 'transform'));
        if (!id || !found) return [];
        const x = Number(found[1]), y = Number(found[2]);
        return x === 0 && y === 0 ? []
            : [{ id, ...(x !== 0 ? { x } : {}), ...(y !== 0 ? { y } : {}) }];
    });
}

/** @param svg 存盘那张 @returns 手工激活条：id、贴谁、上下沿、相对生命线的错开量，按图上的先后排好 */
function activationsInSvg(svg: string): SeqActivation[] {
    const lineX = new Map<string, number>();
    for (const tag of svg.match(LIFELINE) ?? []) {
        const name = unesc(attrText(tag, 'name')), x = attrNumber(tag, 'x1');
        if (name && x !== null) lineX.set(name, x);
    }
    return [...svg.matchAll(/<rect\b[^>]*\b(?:data-et="activation"|data-seq-act="\d+")[^>]*>/g)]
        .flatMap((match, index) => {
            const tag = match[0];
            /* 老文件只有 data-seq-act 的序号，读回来补一个对应的 id */
            const id = unesc(attrText(tag, 'data-id'))
                || `a${Number(attrText(tag, 'data-seq-act') || index) + 1}`;
            const owner = unesc(attrText(tag, 'data-seq-owner'));
            const x = attrNumber(tag, 'x'), y = attrNumber(tag, 'y');
            const width = attrNumber(tag, 'width'), height = attrNumber(tag, 'height');
            const at = lineX.get(owner);
            if (!owner || x === null || y === null || width === null || height === null || at === undefined) return [];
            const offset = round(x + width / 2 - at);
            return [{ id, participant: owner, y, h: Math.max(1, height), ...(offset !== 0 ? { offset } : {}) }];
        });
}

/** @param svg 存盘那张 @returns 认领记录（读空标记；at 是开条那条消息的 id） */
function claimsInSvg(svg: string): SeqActivationHide[] {
    return [...svg.matchAll(/<g\b[^>]*\bdata-seq-claim="([^"]*)"[^>]*>/g)].flatMap(match => {
        const [participant = '', y = '', at = ''] = match[1]!.split('|');
        const top = Number(y);
        return participant && Number.isFinite(top)
            ? [{ participant: unesc(participant), y: top, ...(at ? { at: unesc(at) } : {}) }]
            : [];
    });
}

/** @param svg 存盘那张 @returns 手画框的 id、坐标与标题，按图上的先后排好 */
function framesInSvg(svg: string): SeqFreeFrame[] {
    return [...svg.matchAll(/<g\b[^>]*\b(?:data-et="free-frame"|data-seq-free="\d+")[^>]*>([\s\S]*?)<\/g>/g)]
        .flatMap((match, index) => {
            const open = match[0].slice(0, match[0].indexOf('>') + 1);
            const body = match[1]!;
            let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
            for (const line of body.matchAll(/<line\b[^>]*>/g)) {
                for (const name of ['x1', 'x2']) {
                    const x = attrNumber(line[0], name);
                    if (x !== null) { left = Math.min(left, x); right = Math.max(right, x); }
                }
                for (const name of ['y1', 'y2']) {
                    const y = attrNumber(line[0], name);
                    if (y !== null) { top = Math.min(top, y); bottom = Math.max(bottom, y); }
                }
            }
            if (!Number.isFinite(left) || !Number.isFinite(top)) return [];
            const title = /<text\b[^>]*\bclass="loopText[^"]*"[^>]*>([\s\S]*?)<\/text>/.exec(body)?.[1] ?? '';
            const empty = /\bdata-seq-free-empty="1"/.test(open);
            return [{
                id: attrText(open, 'data-id')
                    || `fr${Number(attrText(open, 'data-seq-free') || index) + 1}`,
                x1: left, y1: top, x2: right, y2: bottom, title: unesc(title) || '条件',
                ...(empty ? { empty: true } : {}),
            }];
        });
}

/** @param text 从一个 `<text>` 体里取的原文 @returns 三个 XML 实体还原成人话 */
function unesc(text: string): string {
    return text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

/**
 * @param tag 一条消息线（`<line>`；自调用是 `<path>`，拉直前后两种 `d` 都认）
 * @returns 两头的画布坐标；认不出给 null
 */
function messagePoints(tag: string): { x1: number; y1: number; x2: number; y2: number } | null {
    if (tag.startsWith('<line')) {
        const x1 = attrNumber(tag, 'x1'), y1 = attrNumber(tag, 'y1');
        const x2 = attrNumber(tag, 'x2'), y2 = attrNumber(tag, 'y2');
        return [x1, y1, x2, y2].every(one => one !== null)
            ? { x1: x1!, y1: y1!, x2: x2!, y2: y2! } : null;
    }
    const d = attrText(tag, 'd');
    const folded = /^M\s*([-\d.]+)[ ,\s]+([-\d.]+)\s*H\s*[-\d.]+\s*V\s*([-\d.]+)/.exec(d);
    if (folded) return { x1: Number(folded[1]), y1: Number(folded[2]), x2: Number(folded[1]), y2: Number(folded[3]) };
    const nums = (d.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
    return nums.length < 4 ? null
        : { x1: nums[0]!, y1: nums[1]!, x2: nums[nums.length - 2]!, y2: nums[nums.length - 1]! };
}

/**
 * 自消息那行字也圈进来：它摆在竖段右边，光按箭头端点量框会把它漏在外头
 * @param tag 那行字的 `<text>` 原文 @param grow 记边框的那个函数 @returns 无
 */
function growSelfLabel(tag: string | undefined, grow: (x: number, y: number) => void): void {
    if (!tag) return;
    const x = attrNumber(tag, 'x'), y = attrNumber(tag, 'y');
    if (x === null || y === null) return;
    const rows = [...tag.matchAll(/<tspan\b[^>]*>([\s\S]*?)<\/tspan>/g)].map(match => labelText(match[1]!));
    const width = rowsWidth(rows.length > 0 ? rows : [labelText(tag)]);
    const half = Math.max(1, rows.length) * 9;
    grow(x, y - half);
    grow(x + width, y + half);
}

/**
 * 只有语义、没有坐标时（JSON 被复制出去重画过、智能体改了源）照成员清单现量一只框：
 * 只取成员线自己的**两头**（不碰画布上的别的线），自消息连右边那行字一起圈
 * @param svg 已排好的顺序图 @param frames 框的标题与成员（from/to 是参与者 id）
 * @returns 量得出的框；一条线都对不上就不画
 */
export function fitFreeFrames(svg: string, frames: readonly SeqFramePlan[]): SeqFreeFrame[] {
    const labels = [...svg.matchAll(MESSAGE_TEXT_BLOCK)].map(match => match[0]);
    const lines = [...svg.matchAll(MESSAGE_EVENT)].map((match, index) => ({
        from: unesc(attrText(match[0], 'from')),
        to: unesc(attrText(match[0], 'to')),
        text: labelText(labels[index] ?? ''),
        ends: messagePoints(match[0]),
    }));

    return frames.flatMap((entry, index) => {
        const used = new Set<number>();
        const kept: SeqFrameLine[] = [];
        let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
        /** @param x 横坐标 @param y 纵坐标 @returns 无；把这一点并进外接框 */
        const grow = (x: number, y: number): void => {
            left = Math.min(left, x); right = Math.max(right, x);
            top = Math.min(top, y); bottom = Math.max(bottom, y);
        };

        let cursor = 0;
        for (const one of entry.lines) {
            /** @param line 图上一条消息 @param index 它在消息里的序号 @returns 这条是不是这一笔 */
            const sameLine = (line: typeof lines[number], index: number): boolean =>
                !used.has(index) && line.ends !== null && line.from === one.from && line.to === one.to;
            /* 成员清单是按消息先后写的：从上一笔之后接着找，同一对参与者之间的来回/自消息才不会
               从整张图的第一条开始乱配（那会把框一下撑到整张图上） */
            let at = one.text ? lines.findIndex((line, index) =>
                index >= cursor && sameLine(line, index) && line.text === one.text) : -1;
            if (at < 0) at = lines.findIndex((line, index) => index >= cursor && sameLine(line, index));
            /* 手写的清单可能没按先后排：后头都找不着了，再退回到整张图里找一条没用过的 */
            if (at < 0) at = lines.findIndex(sameLine);
            if (at < 0) continue;
            used.add(at);
            cursor = at + 1;
            const line = lines[at]!;
            grow(line.ends!.x1, line.ends!.y1);
            grow(line.ends!.x2, line.ends!.y2);
            if (line.from === line.to) growSelfLabel(labels[at], grow);
            kept.push({ from: one.from, to: one.to, ...(line.text ? { text: line.text } : {}) });
        }
        if (kept.length === 0) return [];
        return [{
            id: `fr${index + 1}`,
            x1: round(left - FRAME_PAD), y1: round(top - FRAME_PAD_TOP),
            x2: round(right + FRAME_PAD), y2: round(bottom + FRAME_PAD),
            title: entry.title, lines: kept,
        }];
    });
}

/**
 * 自动量出来/撑开的框可能贴着图边：把取景框撑到包住它们，框线才不会被裁掉
 * @param svg 整张 SVG @param boxes 要包住的框 @returns 取景框够大的 SVG
 */
function includeBoxesInView(svg: string, boxes: readonly { x1: number; y1: number; x2: number; y2: number }[]): string {
    const found = /viewBox="([-\d.]+) ([-\d.]+) ([\d.]+) ([\d.]+)"/.exec(svg);
    if (!found || boxes.length === 0) return svg;
    const x = Number(found[1]), y = Number(found[2]), w = Number(found[3]), h = Number(found[4]);
    const left = Math.min(x, ...boxes.map(one => Math.min(one.x1, one.x2)));
    const top = Math.min(y, ...boxes.map(one => Math.min(one.y1, one.y2)));
    const right = Math.max(x + w, ...boxes.map(one => Math.max(one.x1, one.x2)));
    const bottom = Math.max(y + h, ...boxes.map(one => Math.max(one.y1, one.y2)));
    return left === x && top === y && right === x + w && bottom === y + h ? svg
        : svg.replace(/viewBox="[^"]*"/,
            `viewBox="${round(left)} ${round(top)} ${round(right - left)} ${round(bottom - top)}"`);
}

/**
 * 源 JSON 里带着手画框的语义时（重画、智能体 editUml），照它现量并画出来——
 * 坐标不存在，框的位置与大小全由成员清单里那几条线决定
 * @param svg 已排好的顺序图 @param frames 框的标题与成员
 * @returns 画上框的 SVG；一条都量不出时原样退回
 */
export function drawSequenceFrames(svg: string, frames: readonly SeqFramePlan[]): string {
    const placed = fitFreeFrames(svg, frames);
    return placed.length > 0 ? includeBoxesInView(drawFreeFrames(svg, placed), placed) : svg;
}

/**
 * 已认领成手工条的自动激活条：先照 (谁, 原上沿) 这组坐标认，认不出再照「开条的那条消息」认——
 * 消息被上下拖过之后坐标全变了，但开条的还是同一条。从自动那层摘掉
 * @param svg 刚排完的顺序图 @param hidden 认领记录（生命线的 data-id 与参与者 id 同一套）
 * @returns 摘掉那几条的 SVG；没有要摘的、或认不出自动那层时原样退回
 */
export function hideAutoActivations(svg: string, hidden: readonly SeqActivationHide[]): string {
    if (hidden.length === 0) return svg;
    const open = svg.indexOf('<g class="xiao-activations">');
    const end = open < 0 ? -1 : groupEnd(svg, open);
    if (end < 0) return svg;

    const lineX = new Map<string, number>();
    for (const tag of svg.match(LIFELINE) ?? []) {
        const name = unesc(attrText(tag, 'name')), x = attrNumber(tag, 'x1');
        if (name && x !== null) lineX.set(name, x);
    }
    /** @param tag 自动层里的一颗条 @returns 它贴谁、上沿在哪；认不出给 null */
    const barOf = (tag: string): { owner: string; y: number } | null => {
        const x = attrNumber(tag, 'x'), y = attrNumber(tag, 'y'), width = attrNumber(tag, 'width');
        if (x === null || y === null || width === null) return null;
        const owner = [...lineX].find(([, at]) => Math.abs(at - (x + width / 2)) < 0.5)?.[0];
        return owner === undefined ? null : { owner, y };
    };
    const columns = [...svg.slice(open, end).matchAll(/<rect\b[^>]*>/g)]
        .flatMap(match => { const bar = barOf(match[0]); return bar ? [bar] : []; });
    /** @param line 一条消息线 @returns 箭头落在谁身上、落在哪一行 */
    const headOf = (line: string): { owner: string; y: number; back: boolean } | null => {
        const ends = messageEnds(line);
        return ends ? { owner: unesc(attrText(line, 'to')), y: ends[1], back: line.includes('messageLine1') } : null;
    };
    const heads = new Map<string, { owner: string; y: number; back: boolean }>();
    for (const match of svg.matchAll(MESSAGE_EVENT)) {
        const id = unesc(attrText(match[0], 'data-id')), head = headOf(match[0]);
        if (id && head) heads.set(id, head);
    }

    /* 同一条生命线上可能认领过好几条：各自先试原坐标，坐标上已经没有条了就找开条那条消息的箭头 */
    const topsOf = new Map<string, number[]>();
    for (const one of hidden) {
        const asDrawn = columns.some(bar => bar.owner === one.participant && Math.abs(bar.y - one.y) < 0.5);
        const opener = one.at === undefined ? null : heads.get(one.at) ?? null;
        const top = asDrawn || !opener || opener.back || opener.owner !== one.participant ? one.y : opener.y;
        topsOf.set(one.participant, [...(topsOf.get(one.participant) ?? []), top]);
    }
    /* 整颗 `<rect ...></rect>` 一起摘：只摘开标签会剩下一截 `</rect>` 把 SVG 弄坏 */
    const body = svg.slice(open, end).replace(/<rect\b[^>]*>(?:<\/rect>)?/g, tag => {
        const bar = barOf(tag);
        const tops = bar === null ? undefined : topsOf.get(bar.owner);
        return bar !== null && tops?.some(top => Math.abs(top - bar.y) < 0.5) ? '' : tag;
    });
    return svg.slice(0, open) + body + svg.slice(end);
}

/**
 * 一条生命线上那几段激活：把图上的消息按先后扫一遍、只管落在它身上的那些（箭头落到它身上就开、
 * 它发出的返回消息的箭尾一到就收口；已经开着时再来一条箭头也只当同一段）
 * @param svg 整张 SVG @param name 这条生命线的名字（与消息的 data-from/data-to 同名）
 * @param bottom 生命线的下沿——开着就没再收口的那一段拉到这儿
 * @returns 一段段 [上沿, 下沿]；不足一个单位的那种不画
 */
function activationSpans(svg: string, name: string, bottom: number): [number, number][] {
    const events: { y: number; open: boolean }[] = [];
    for (const tag of svg.match(MESSAGE_EVENT) ?? []) {
        /* 手改区画出来的消息带着 data-quiet：不参与自动激活条的开合 */
        if (tag.includes('data-quiet')) continue;
        const ends = messageEnds(tag);
        /* 实线那档是请求（箭头落在谁身上谁被激活）；虚线那档是返回（箭尾在谁身上谁收口） */
        const back = tag.includes('messageLine1');
        if (!ends || (back ? attrText(tag, 'from') : attrText(tag, 'to')) !== name) continue;
        events.push({ y: back ? ends[0] : ends[1], open: !back });
    }

    const spans: [number, number][] = [];
    let open: number | null = null;
    for (const e of events.sort((a, b) => a.y - b.y)) {
        if (e.open) open = open ?? e.y;
        else if (open !== null) { spans.push([open, e.y]); open = null; }
    }
    if (open !== null) spans.push([open, bottom]);
    return spans.filter(([top, down]) => down - top >= 1);
}

/**
 * 一条消息画在图上那两个端点的纵坐标
 * @param tag 消息那条 `<line>`、或自调用那条 `<path>`
 * @returns `[箭尾 y, 箭头 y]`（消息总是从箭尾画到箭头）；认不出几何时返回 null
 */
function messageEnds(tag: string): [number, number] | null {
    if (tag.startsWith('<line')) {
        const y1 = attrNumber(tag, 'y1'), y2 = attrNumber(tag, 'y2');
        return y1 === null || y2 === null ? null : [y1, y2];
    }

    /* 自调用：拉直之后的折线看起点与 `V` 后头那个；还是原来那圈弧时看 `d` 里第一对数与最后一对数 */
    const folded = SELF_MESSAGE_D.exec(attrText(tag, 'd'));
    if (folded) return [Number(folded[2]), Number(folded[4])];
    const nums = (attrText(tag, 'd').match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
    return nums.length < 4 ? null : [nums[1], nums[nums.length - 1]];
}

/**
 * 第八道（最后）：两样行内够不着、只能靠带 id 的规则去压的东西——
 * 图里那行字的字体（手写布局把它发在 `#id{font-family:…}` 规则与各 text 的行内样式上，作者 !important
 * 压得过行内普通声明），以及消息箭头（含自调用的那圈弧）在 `<marker>` 里那颗 path。
 * 选择器都必须带 id：这张 SVG 也可能被内联进页面，裸的 `text{}` 会漏到整个应用上。
 * @param svg 已过前七道的 SVG
 * @returns 挂好规则表的 SVG；认不出根 svg 的 id 时原样返回
 */
function withSequenceRules(svg: string): string {
    const id = svgId(svg);
    if (!id) return svg;
    const rule = `<style>#${id} text{font-family:${DIAGRAM_FONT} !important}` +
        `#${id} .xiao-title text{font-family:${TITLE_FONT} !important}` +
        `#${id} [id$="-arrowhead"] path, #${id} [id$="-filled-head"] path` +
        `{fill:${MESSAGE_INK} !important;stroke:${MESSAGE_INK} !important}</style>`;
    return afterSvgOpen(svg, rule);
}
