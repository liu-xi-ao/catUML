/*
 * 新模板用 data-paint-role 声明角色，data-paint 决定部位允许的装饰。
 * 手改及旧模板依次补认未声明角色的标签。两条路径共用 xiao-st-* 点选标识和资源命名空间。
 */

import type { StyleFacet, StyleValues } from '../diagramStyles/styleDefs.ts';
import { rolesOf, valueOf, defOf, cssOf, dashDecl, gradOf, gradId, fillTouched, laneModeOf, shadowDecl, GRAD_DIRS } from '../diagramStyles/styleDefs.ts';
import { CLASS_RELATION_KINDS, CLASS_RELATIONS, SOLID_HEAD_CLASS, relHeadClass, relLineClass, type ClassRelationKind } from '../diagramStyles/classRelations.ts';

/** 一条认领规则：开标签的正则 + 它算哪种角色（only 限这一匹配只落哪几个属性——同角色两副面孔时用；
 *  icon 标记这条认的是图标那副面孔：缺省色按图标档取，方框那副不跟图标档变；
 *  fillKey 标这条认领的填充读哪件——泳道底深道那条读 fillDark，统一档自动折回 fill；
 *  noShadow 标记这条不跟角色的阴影：类图分隔线只是条线，不该长出框的影子） */
type Rule = { role: string; re: RegExp; only?: string[]; icon?: boolean; fillKey?: 'fill' | 'fillDark'; noShadow?: boolean };

/** 标题的记号：applyDiagramTitle 写的那对 g>text。样式必须打到 text 上——
    字号与颜色是它身上的表现属性，从 g 继承的行内样式压不过它。
    认 class 用前瞻：手改重画那份 data-node 排在 class 前头，不能押属性顺序 */
const TITLE_RULE: Rule = { role: 'title', re: /<g\b(?=[^>]*\bclass="xiao-title")[^>]*><text\b[^>]*>/g };

/**
 * 类图一种关系的两条认领：线（色/宽/线型）一条、端头（只有色与宽，虚线不上端头）一条。
 * 记号是渲染器亲手写的类名 xiao-rel-<种类>-line/head——实现与依赖同为 #A5A5FF 也分得开
 * @param kind 关系种类 @returns 这一种关系的两条规则
 */
const relationRules = (kind: ClassRelationKind): Rule[] => {
    const role = CLASS_RELATIONS[kind].role;
    return [
        { role, re: new RegExp(`<path\\b[^>]*class="[^"]*\\b${relLineClass(kind)}\\b[^"]*"[^>]*>`, 'g') },
        { role, re: new RegExp(`<path\\b[^>]*class="[^"]*\\b${relHeadClass(kind)}\\b[^"]*"[^>]*>`, 'g'),
            only: ['stroke', 'strokeWidth'] },
    ];
};

/** 类图：框按渐变 id 分家、关系线按渲染器写下的类名分家 */
const CLASS_RULES: Rule[] = [
    { role: 'iface-box', re: /<rect\b[^>]*xiao-iface-grad[^>]*>/g },
    { role: 'cls-box', re: /<rect\b[^>]*xiao-cls-grad[^>]*>/g },
    /* 框内分隔线跟边框同色：只落线色，边框改过分隔线一起变；不跟阴影 */
    { role: 'iface-box', re: /<line\b[^>]*class="[^"]*\bxiao-iface-divider\b[^"]*"[^>]*>/g, only: ['stroke'], noShadow: true },
    { role: 'cls-box', re: /<line\b[^>]*class="[^"]*\bxiao-cls-divider\b[^"]*"[^>]*>/g, only: ['stroke'], noShadow: true },
    /* 接口的棒棒糖（球 + 柄）也归框：颜色跟边框走，悬停时与边框、分隔线一起加粗；不跟填充与阴影 */
    { role: 'iface-box', re: /<(?:circle|line)\b[^>]*class="[^"]*\bxiao-iface-poke\b[^"]*"[^>]*>/g, only: ['stroke'], noShadow: true },
    { role: 'cls-text', re: /<g class="(?:label-group|members-group) text"[^>]*>/g },
    ...CLASS_RELATION_KINDS.flatMap(kind => relationRules(kind)),
    TITLE_RULE,
];

/** 用例图：火柴人走 usecase-actor-stick 类名、椭圆走渐变 id、连线走 edge-thickness 族类名 */
const USECASE_RULES: Rule[] = [
    /* 边框型那圈系统边界框（力导向档的子图底垫被删了，那档认不到它） */
    { role: 'uc-frame', re: /<rect\b[^>]*class="[^"]*xiao-uc-frame[^"]*"[^>]*>/g },
    { role: 'actor', re: /<path\b[^>]*class="[^"]*usecase-actor-stick[^"]*"[^>]*>/g },
    { role: 'uc-ellipse', re: /<ellipse\b[^>]*xiao-uc-gradient[^>]*>/g },
    { role: 'uc-text', re: /<g class="label"[^>]*>/g },
    /* 手改重画的连线是 line（管线是 path），同认：认的是类名不是标签名 */
    { role: 'edge', re: /<(?:path|line)\b[^>]*class="[^"]*edge-thickness[^"]*"[^>]*>/g },
    { role: 'edge-label', re: /<g class="edgeLabel"[^>]*>/g },
    TITLE_RULE,
];

/** 活动图：引擎亲手写的 data-kind / data-edge / 渐变 id / 定色，全是最硬的记号 */
const ACTIVITY_RULES: Rule[] = [
    { role: 'lane-tab', re: /<rect\b[^>]*fill="#DCEAF2"[^>]*>/g },
    { role: 'lane-body', re: /<rect\b[^>]*data-lane-body="light"[^>]*>/g, only: ['fill', 'fill2', 'fillDir', 'fillDeg', 'fillRadius', 'stroke', 'strokeWidth'] },
    { role: 'lane-body', re: /<rect\b[^>]*data-lane-body="dark"[^>]*>/g, fillKey: 'fillDark' },
    { role: 'lane-text', re: /<text\b[^>]*data-lane-name="[^"]*"[^>]*>/g },
    { role: 'act-box', re: /<rect\b[^>]*xiao-act-box[^>]*>/g },
    { role: 'decision', re: /<polygon\b[^>]*xiao-act-dec[^>]*>/g },
    { role: 'fork', re: /<rect\b[^>]*xiao-fork-bar[^>]*>/g },
    { role: 'initial', re: /<circle\b[^>]*xiao-act-init[^>]*>/g },
    { role: 'final', re: /<circle\b[^>]*fill:#ffffff;stroke:#1F8AC0[^>]*>/g, only: ['stroke', 'strokeWidth'] },
    { role: 'final', re: /<circle\b[^>]*fill:#1F8AC0;stroke:none[^>]*>/g, only: ['fill'] },
    { role: 'flow', re: /<path\b[^>]*data-edge="[^"]*"[^>]*fill="none"[^>]*>/g },
    { role: 'arrow', re: /<path\b[^>]*fill="#0080FF"[^>]*>/g },
    { role: 'branch-text', re: /<text\b[^>]*data-edge="[^"]*"[^>]*>/g },
    /* 活动文字押 `data-act-text`（字号可调，不能再押 font-size="15"）；老图那颗字没有新记号，照原字号补认一次 */
    { role: 'act-text', re: /<text\b[^>]*data-act-text[^>]*>/g },
    { role: 'act-text', re: /<text\b[^>]*font-size="15"[^>]*>/g },
    TITLE_RULE,
];

/** 顺序图：手写布局沿用的类名 + 换装时写下的行内定色（对象框 #0080FF、激活条 #000080，都在行内 style 里）。
 *  BCE 图标也归「对象」——框档改的是方框、图标档改的是图标，切档后点选与改样都跟着档位那副走。
 *  缺省色按面孔分家：图标那两条规则标 icon（缺省 #C0FFC0/#0000FF），方框那条不标——
 *  矩形那副面孔只会画成方框、按框那身取色，切到图标档也不该被染绿。
 *  图标拆两笔认领：那颗圆吃填充；T/横笔/骑箭头是纯线条，**fill 永远不落上去**——
 *  ARROW_V 是开口路径，一染就实心，控制类那支箭头就得是空心的 */
const SEQUENCE_RULES: Rule[] = [
    { role: 'man', re: /<path\b[^>]*class="[^"]*xiao-actor-stick[^"]*"[^>]*>/g },
    { role: 'objbox', re: /<rect\b[^>]*stroke:#0080FF[^>]*>/g },
    { role: 'objbox', re: /<circle\b[^>]*class="[^"]*xiao-robustness[^"]*"[^>]*>/g, only: ['fill', 'stroke', 'strokeWidth'], icon: true },
    { role: 'objbox', re: /<path\b[^>]*class="[^"]*xiao-robustness[^"]*"[^>]*>/g, only: ['stroke', 'strokeWidth'], icon: true },
    /* 除标题外所有字共认一档：人形与对象的名字、消息文字、片段标题 */
    { role: 'text', re: /<text\b[^>]*class="(?:actor actor-(?:box|man)|messageText|loopText|sectionTitle)"[^>]*>/g },
    { role: 'lifeline-p', re: /<line\b[^>]*class="actor-line[^"]*"[^>]*stroke:#0080FF[^>]*>/g },
    { role: 'lifeline-o', re: /<line\b[^>]*class="actor-line[^"]*"[^>]*stroke:#0000FF[^>]*>/g },
    { role: 'msg', re: /<(?:line|path)\b[^>]*class="messageLine[01]"[^>]*>/g },
    { role: 'frag', re: /<line\b[^>]*class="loopLine[^"]*"[^>]*>|<rect\b[^>]*class="rect"[^>]*>/g },
    { role: 'act-bar', re: /<rect\b[^>]*stroke:#000080[^>]*>/g },
    TITLE_RULE,
];

/** ER 图：换装三档各押 ER 自己的渐变 id——实体 rect 与属性 ellipse 同穿 ER 那枚线性渐变（按标签形状分家），
 *  菱形穿 ER 那枚径向渐变；连线与文字走用例图同款记号（同一支 elk 力导向出的 markup）。
 *  关系名有两副 markup：原生 erDiagram 是 `edgeLabel > label[data-id=id_entity-…]`，
 *  结构化那张（flowchart 那支）是 `edgeLabel > label[data-id=L_端_关系_序]`——三笔都排在文字前头
 *  先认领（1/N/M 那颗 label 组若落到文字档，端标属性就只剩外壳跟它走）；剩下的 label 组
 *  （带 `name`/`attribute-*` 后缀的、以及 flowchart 节点那颗裸 label）才归文字 */
const ER_RULES: Rule[] = [
    { role: 'ent-rect', re: /<rect\b[^>]*xiao-er-gradient[^>]*>/g },
    { role: 'attr-ellipse', re: /<ellipse\b[^>]*xiao-er-gradient[^>]*>/g },
    { role: 'rel-diamond', re: /<polygon\b[^>]*xiao-er-dec[^>]*>/g },
    { role: 'edge', re: /<(?:path|line)\b[^>]*class="[^"]*edge-thickness[^"]*"[^>]*>/g },
    { role: 'edge-label', re: /<g class="edgeLabel"[^>]*>/g },
    { role: 'edge-label', re: /<g class="label" data-id="(?:id_entity|L_)[^"]*"[^>]*>/g },
    { role: 'er-text', re: /<g class="label(?: [^"]*)?"[^>]*>/g },
    TITLE_RULE,
];

/** 流程图：开始/终点照活动图那两颗认，三种框各押自家那支渐变 id（引擎亲手写的），
 *  线/箭头/文字走活动图同款记号——流程图与活动图共用一支走线器与一套画笔，只有框的形状与配色换了皮 */
const FLOWCHART_RULES: Rule[] = [
    { role: 'initial', re: /<circle\b[^>]*xiao-flow-init[^>]*>/g },
    { role: 'final', re: /<circle\b[^>]*fill:#ffffff;stroke:#1F8AC0[^>]*>/g, only: ['stroke', 'strokeWidth'] },
    { role: 'final', re: /<circle\b[^>]*fill:#1F8AC0;stroke:none[^>]*>/g, only: ['fill'] },
    { role: 'process', re: /<rect\b[^>]*xiao-flow-process[^>]*>/g },
    { role: 'io', re: /<polygon\b[^>]*xiao-flow-io[^>]*>/g },
    { role: 'decision', re: /<polygon\b[^>]*xiao-flow-dec[^>]*>/g },
    { role: 'flow', re: /<path\b[^>]*data-edge="[^"]*"[^>]*fill="none"[^>]*>/g },
    { role: 'arrow', re: /<path\b[^>]*fill="#0080FF"[^>]*>/g },
    { role: 'branch-text', re: /<text\b[^>]*data-edge="[^"]*"[^>]*>/g },
    { role: 'flow-text', re: /<text\b[^>]*data-flow-text[^>]*>/g },
    TITLE_RULE,
];

const RULES: Record<string, Rule[]> = {
    class: CLASS_RULES,
    usecase: USECASE_RULES,
    activity: ACTIVITY_RULES,
    flow: FLOWCHART_RULES,
    sequence: SEQUENCE_RULES,
    er: ER_RULES,
};

/** 本会话标记 + 张数：每织一张图换一个实例号，见 namespaceDefs */
const styleSession = Math.random().toString(36).slice(2, 6);
let styleInstance = 0;

/** 只为有覆盖值的部位启用变量，避免空变量覆盖图元自身的缺省值。 */
const paintProperties = ['fill', 'stroke', 'stroke-width', 'stroke-dasharray', 'filter'];
const paintCss = paintProperties.map(key =>
    `[data-paint][data-override~="${key}"]{${key}:var(--xiao-${key}) !important}`).join('');

/**
 * 把一份样式织进渲染产物：认领打标 + 行内覆写 + 背景垫底 + 文字档的后代规则，最后给 defs 换本图专用的 id。
 * 什么都没改也会打标（点选认角色靠 class）并垫上默认白底
 * @param svg 渲染管线的产物 @param kind 图种 @param values 改值表
 * @returns 织好样式的 SVG
 */
export function applyStyle(svg: string, kind: string, values: StyleValues): string {
    let out = insertHead(svg, kind, values);
    // 新模板直接声明角色，手改与旧图才需要按原生色号、类名等补认。
    out = out.replace(/<[a-zA-Z]+\b[^>]*\bdata-paint-role="([a-z-]+)"[^>]*>/g, (tag: string, role: string) => {
        if (tag.includes('xiao-st-')) return tag;
        const parts = /\bdata-paint="([a-z ]+)"/.exec(tag)?.[1]?.split(' ');
        if (!parts) return stamp(tag, kind, values, { role });
        const only = parts.map(key => key === 'width' ? 'strokeWidth' : key);
        return stamp(tag, kind, values, { role, only, noShadow: !parts.includes('shadow') });
    });
    for (const rule of RULES[kind] ?? []) {
        out = out.replace(rule.re, (tag: string) => tag.includes('xiao-st-') ? tag : stamp(tag, kind, values, rule));
    }
    /* 文字档的第二条保险：行内 important 打在祖先 g 上只是**继承**，后代元素身上任何
       直书声明（产物里 foreignObject 内层或主题 CSS 上的）都压得过继承值——WebView2 里
       实测字体因此失效。给每个改过文字档的角色补一条后代规则（!important 的规则表压得过
       行内非重要声明），类图成员这类 HTML 文本才真跟着换。
       规则要带根 svg 的 id：管线自己写的 `#xiao-dg-2 text{font-family:… !important}`
       是 (1,0,1)，裸类名选择器 (1,1,0) 以下的统统压不过——ER 端标字体就是这样没生效的 */
    const textRules = descendantRules(kind, values, svgScope(out));
    if (out.includes('data-override=')) textRules.push(paintCss);
    if (textRules.length > 0) {
        const at = out.indexOf('</svg>');
        if (at >= 0) out = out.slice(0, at) + `<style>${textRules.join('')}</style>` + out.slice(at);
    }
    return namespaceDefs(sequenceArrowInk(paintHollow(out, kind, values), kind, values), `${styleSession}${++styleInstance}`);
}

/**
 * 给渐变/图案/滤镜/标记这几类 def 的 id 接上本图实例号，引用处一起换。同一份文档里会并排挂着两张织过样式的图
 * （设置页开着时主界面只是 display:none、没卸载），渐变/图案 id 定死就会撞——Chromium 按文档序
 * 取第一颗，那颗在 display:none 的树里画不出来，后一张图的填充整片透明。
 * 渲染器自己写的那几支（uc-grad、xiao-act-*…）也一并换：它们同样定死。
 * 会话标记是随机的：老 .xiao 里冻着上次会话的 id，光靠计数器跨会话还是会撞
 * @param svg 织完样式的图 @param ns 本图实例号
 * @returns id 全换成本图私有的 SVG
 */
function namespaceDefs(svg: string, ns: string): string {
    /* 只认颜料服务器这几类 def 的 id：节点自己的 id 是手改区的记号，动不得 */
    const ids = new Set([...svg.matchAll(/<(?:linearGradient|radialGradient|pattern|filter|marker|clipPath|mask)\b[^>]*\bid="([^"]+)"/g)]
        .map(m => m[1]));
    let out = svg;
    for (const id of ids) {
        const esc = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        out = out
            .replace(new RegExp(`\\bid="${esc}"`, 'g'), `id="${id}-${ns}"`)
            .replace(new RegExp(`url\\(\\s*['"]?#${esc}['"]?\\s*\\)`, 'g'), `url(#${id}-${ns})`)
            .replace(new RegExp(`href="#${esc}"`, 'g'), `href="#${id}-${ns}"`);
    }
    return out;
}

/** 空心那几笔的记号：渲图层涂白「装透明」的形状都带上它（火柴人底下的遮挡椭圆、空心三角、
 *  聚合菱形、终止牛眼外圈、顺序图片段角标）——applyStyle 在认领打标之后按它换画布底色 */
const HOLLOW_TAG = /<[a-z]+\b[^>]*\bclass="[^"]*xiao-hollow[^"]*"[^>]*>/g;
/** 白描边那几笔的记号：贴线文字的光晕（«include» 标签、活动图分支字），底下压着线、也该透出底色 */
const HALO_TAG = /<[a-z]+\b[^>]*\bclass="[^"]*xiao-halo[^"]*"[^>]*>/g;

/**
 * 空心与白描边换成画布底色：它们涂白是为了盖住底下穿过的线、装作透明——底色一换深就露馅成白斑。
 * 排在认领打标之后：final 那条规则押的就是 `fill:#ffffff` 的原文，先打标再换色两不误。
 * 底色开了渐变时空心笔引**整幅坐标**那支（-space）：objectBoundingBox 的渐变随元素自己的
 * 身框取色，小火柴人脚下会缩成一团自己的小渐变、椭圆底整个暴露出来——userSpaceOnUse
 * 那支按 viewBox 四至摆坐标，小形状在大渐变场的同一位置取色，与大底垫逐像素一致
 * @param svg 织完角色的 SVG @param kind 图种 @param values 改值表
 * @returns 换好底色的 SVG
 */
function paintHollow(svg: string, kind: string, values: StyleValues): string {
    const fill = gradOf(kind, values, 'bg') && viewBoxOf(svg)
        ? `url(#${gradId('bg')}-space)` : bgFill(kind, values);
    return svg
        .replace(HOLLOW_TAG, tag => swapPaint(tag, fill, 'fill'))
        .replace(HALO_TAG, tag => swapPaint(tag, fill, 'stroke'));
}

/** 根标签上的 viewBox 四至：底垫铺四至、整幅坐标渐变摆坐标都靠它；没有 viewBox 为 null */
function viewBoxOf(svg: string): { x: number; y: number; w: number; h: number } | null {
    const head = svg.slice(0, svg.indexOf('>', svg.indexOf('<svg')) + 1);
    const vb = /viewBox="\s*([-\d.eE]+)[ ,]+([-\d.eE]+)[ ,]+([-\d.eE]+)[ ,]+([-\d.eE]+)/.exec(head);
    return vb ? { x: Number(vb[1]), y: Number(vb[2]), w: Number(vb[3]), h: Number(vb[4]) } : null;
}

/**
 * 开标签里换一支颜料：只往行内 style **追加**、不动原有 token——原值是认领规则的契约记号
 * （final 那条押的就是 fill:#ffffff），织过一遍的图再织一遍还得认得出；行内同位后写者胜、
 * 再带 !important，新值压得过旧值、表现属性与主题 CSS
 * @param tag 原开标签 @param value 颜色或渐变 url @param name fill 或 stroke
 * @returns 换好颜料的开标签
 */
function swapPaint(tag: string, value: string, name: 'fill' | 'stroke'): string {
    if (/\bstyle="[^"]*"/.test(tag))
        return tag.replace(/\bstyle="([^"]*)"/, (_m, css: string) => `style="${css};${name}:${value} !important"`);
    return tag.replace(/\s*\/?>$/, close => ` style="${name}:${value} !important"${close}`);
}

/** 顺序图的两支消息箭头：实心三角与开口箭头，都住在 `<marker>` 里，认领规则够不着 */
const SEQUENCE_HEADS = /<marker\b[^>]*\bid="[^"]*-(arrowhead|filled-head)[^"]*"[^>]*>[\s\S]*?<\/marker>/g;

/**
 * 顺序图的消息箭头跟线同色：三角在 `<marker>` 里，认领规则扫不到、改消息线颜色时它会留在原地。
 * 照消息线那一档的描边色给两支头补行内色——实心那支连填带描，开口那支只描不填。
 * @param svg 织过样式的 SVG @param kind 图种 @param values 改值表
 * @returns 箭头跟着消息线变色的 SVG；不是顺序图时原样退回
 */
function sequenceArrowInk(svg: string, kind: string, values: StyleValues): string {
    if (kind !== 'sequence') return svg;
    const ink = valueOf('sequence', values, 'msg', 'stroke');
    if (ink === null) return svg;
    return svg.replace(SEQUENCE_HEADS, (block: string, head: string) =>
        block.replace(/<path\b[^>]*>/, tag => head === 'arrowhead'
            ? swapPaint(swapPaint(tag, String(ink), 'fill'), String(ink), 'stroke')
            : swapPaint(tag, String(ink), 'stroke')));
}

/**
 * 画布底色那支颜料（渐变开了给 url 引用）：底垫与空心那几笔共用一支
 * @param kind 图种 @param values 改值表
 * @returns 渐变 url 或纯色
 */
function bgFill(kind: string, values: StyleValues): string {
    const bg = valueOf(kind, values, 'bg', 'fill');
    return gradOf(kind, values, 'bg') ? `url(#${gradId('bg')})` : (typeof bg === 'string' ? bg : '#FFFFFF');
}

/**
 * 根 svg 的 id 写成选择器前缀（`#xiao-dg-2 `），没有 id 就空串
 * @param svg 织过头的图（根标签仍在开头）
 * @returns 选择器前缀
 */
function svgScope(svg: string): string {
    const root = svg.slice(0, svg.indexOf('>', svg.indexOf('<svg')) + 1);
    const id = /\bid="([^"]+)"/.exec(root)?.[1];
    return id ? `#${id} ` : '';
}

/**
 * 改过文字档的角色 → 后代规则清单（fontFamily/color/fontSize 三样跟着角色走）
 * @param kind 图种 @param values 改值表 @param scope 根 svg 的 id 前缀
 * @returns CSS 规则串
 */
function descendantRules(kind: string, values: StyleValues, scope: string): string[] {
    const out: string[] = [];
    for (const role of rolesOf(kind)) {
        const props = role.props.filter(p => ['fontFamily', 'color', 'fontSize'].includes(p.key));
        if (props.length === 0) continue;
        const decls: string[] = [];
        for (const prop of props) {
            const value = valueOf(kind, values, role.role, prop.key);
            if (value === null || value === prop.def) continue;
            const css = cssOf(prop.key, value);
            if (css) decls.push(css);
        }
        if (decls.length === 0) continue;
        const body = decls.join(';').replaceAll('!important', '');
        out.push(`${scope}.xiao-st-${role.role} foreignObject,${scope}.xiao-st-${role.role} foreignObject *{${body} !important}`
            + `${scope}.xiao-st-${role.role} text{${body} !important}`);
    }
    return out;
}

/**
 * 全图的渐变 defs：开了渐变的角色各出至少一支（画法见 gradMarkup），一支渐变全体同角色共用。
 * bg 另出一支**整幅坐标**副本（-space，按 viewBox 摆坐标）：空心那几笔专用——OBB 那支随元素
 * 身框取色，小形状会缩出自己的小渐变
 * @param kind 图种 @param values 改值表 @param vb 画布四至（没有 viewBox 时不出 space 副本）
 * @returns defs 串；一支渐变都没开为空串
 */
function gradientDefs(kind: string, values: StyleValues, vb: { x: number; y: number; w: number; h: number } | null): string {
    const parts: string[] = [];
    for (const role of rolesOf(kind)) {
        /* 泳道底在交替档出两支：浅道深道各取自己的起色（id 各归各）；统一档与其它角色只出一支 */
        const keys: ('fill' | 'fillDark')[] = role.role === 'lane-body' && laneModeOf(values) === 'alternating'
            ? ['fill', 'fillDark'] : ['fill'];
        const deg = Number(valueOf(kind, values, role.role, 'fillDeg') ?? 90);
        const radius = Number(valueOf(kind, values, role.role, 'fillRadius') ?? 0.5);
        for (const key of keys) {
            const grad = gradOf(kind, values, role.role, undefined, key);
            if (grad) parts.push(gradMarkup(`${gradId(role.role)}${key === 'fillDark' ? '-dark' : ''}`, grad, deg, radius));
        }
    }
    const bg = gradOf(kind, values, 'bg');
    if (bg && vb) {
        const space = bgSpaceMarkup(`${gradId('bg')}-space`, bg,
            Number(valueOf(kind, values, 'bg', 'fillDeg') ?? 90),
            Number(valueOf(kind, values, 'bg', 'fillRadius') ?? 0.5), vb);
        if (space) parts.push(space);
    }
    return parts.length > 0 ? `<defs>${parts.join('')}</defs>` : '';
}

/**
 * bg 那支**整幅坐标**副本：坐标仍按 0~1 写，交给 gradientTransform 平移到画布左上角、
 * 拉伸到画布宽高——这正是 objectBoundingBox 的映射本身，所以与大底垫上那支 OBB 渐变
 * 逐像素等价；差别只在引用者：小空心笔采到的是大渐变场在自己位置的那一色，不再缩成小渐变。
 * X 辐射的 pattern 没法这么包：瓦片改成整幅 userSpace 一块，瓦片内容仍按 0~1（objectBoundingBox）
 * @param id 这支的 id @param grad 起色/终色/方式 @param deg 自定义角度值
 * @param radius 渐变半径 @param vb 画布四至
 * @returns 这一支的 defs 串；认不出的方向为空串
 */
function bgSpaceMarkup(id: string, grad: { from: string; to: string; dir: string }, deg: number, radius: number,
    vb: { x: number; y: number; w: number; h: number }): string {
    /* OBB 的映射 = 把 0~1 的坐标经 translate(左上角) scale(宽,高) 送进用户坐标 */
    const t = `gradientUnits="userSpaceOnUse" gradientTransform="translate(${round(vb.x)} ${round(vb.y)}) scale(${round(vb.w)} ${round(vb.h)})"`;
    if (grad.dir === 'radial')
        return `<radialGradient id="${id}" ${t} cx="0.5" cy="0.5" r="${Number(radius.toFixed(2))}">${stopsOf(grad)}</radialGradient>`;
    if (grad.dir === 'xray')
        return `<pattern id="${id}" patternUnits="userSpaceOnUse" x="${round(vb.x)}" y="${round(vb.y)}" width="${round(vb.w)}" height="${round(vb.h)}" patternContentUnits="objectBoundingBox">`
            + `<rect width="1" height="1" fill="${grad.to}"/>`
            + `<rect x="-0.5" y="-0.5" width="2" height="2" fill="url(#${id}-ray)" transform="rotate(-45 0.5 0.5)"/>`
            + `<rect x="-0.5" y="-0.5" width="2" height="2" fill="url(#${id}-ray)" transform="rotate(45 0.5 0.5)"/>`
            + `</pattern>${rayMarkup(`${id}-ray`, grad, radius)}`;
    const xy = linearXY(grad, deg);
    return xy ? `<linearGradient id="${id}" ${t} x1="${xy[0]}" y1="${xy[1]}" x2="${xy[2]}" y2="${xy[3]}">${stopsOf(grad)}</linearGradient>` : '';
}

/** 一支渐变的两颗色标（起色在 0、终色在 1） */
function stopsOf(grad: { from: string; to: string }): string {
    return `<stop offset="0" stop-color="${grad.from}"/><stop offset="1" stop-color="${grad.to}"/>`;
}

/** 线性两头的坐标（0~1、过盒心）：八个预设查表、自定义角度按方向向量；查不到为 null */
function linearXY(grad: { dir: string }, deg: number): [number, number, number, number] | null {
    if (grad.dir === 'deg') {
        /* CSS 口径（0° 向上、顺时针增长）的方向向量——与八预设同一套口径 */
        const dx = Math.sin(deg * Math.PI / 180), dy = -Math.cos(deg * Math.PI / 180);
        return [Number((0.5 - dx / 2).toFixed(4)), Number((0.5 - dy / 2).toFixed(4)),
            Number((0.5 + dx / 2).toFixed(4)), Number((0.5 + dy / 2).toFixed(4))];
    }
    const xy = GRAD_DIRS.find(d => d[0] === grad.dir)?.[2];
    return xy ? xy.split(' ').map(Number) as [number, number, number, number] : null;
}

/**
 * 一支渐变的 defs 串：线性是 linearGradient 按方向摆坐标；圆辐射是 radialGradient（起色在心、
 * 终色到半径圈）；X 辐射没有原生画法——pattern 里终色垫底，再压两道沿对角拉长、向外渐隐到透明的
 * 径向渐变，光芒从中心斜着散开且看不出硬边。objectBoundingBox 计量，各元素随自己的身框渐变
 * @param id 这支渐变的 id（落笔的 url 引用同一支口径） @param grad 起色/终色/方式
 * @param deg 自定义角度值 @param radius 渐变半径（越大过渡摊得越长、边界越糊；只对两式辐射生效）
 * @returns 这一支的 defs 串
 */
function gradMarkup(id: string, grad: { from: string; to: string; dir: string }, deg: number, radius: number): string {
    if (grad.dir === 'radial')
        return `<radialGradient id="${id}" cx="0.5" cy="0.5" r="${Number(radius.toFixed(2))}">${stopsOf(grad)}</radialGradient>`;
    if (grad.dir === 'xray')
        /* 瓦片与瓦片内容必须同一套计量：只写 patternUnits 时内容回落 userSpaceOnUse，
           下面按 0~1 写的底片与两道带子会被当成 1 用户单位的小点，整块瓦片空白 */
        return `<pattern id="${id}" patternUnits="objectBoundingBox" patternContentUnits="objectBoundingBox" width="1" height="1">`
            + `<rect width="1" height="1" fill="${grad.to}"/>`
            + `<rect x="-0.5" y="-0.5" width="2" height="2" fill="url(#${id}-ray)" transform="rotate(-45 0.5 0.5)"/>`
            + `<rect x="-0.5" y="-0.5" width="2" height="2" fill="url(#${id}-ray)" transform="rotate(45 0.5 0.5)"/>`
            + `</pattern>${rayMarkup(`${id}-ray`, grad, radius)}`;
    const xy = linearXY(grad, deg);
    if (!xy) return '';
    return `<linearGradient id="${id}" x1="${xy[0]}" y1="${xy[1]}" x2="${xy[2]}" y2="${xy[3]}">${stopsOf(grad)}</linearGradient>`;
}

/** X 辐射那道光芒的径向渐变（整幅副本与 OBB 那副共用一个画法） @param id 渐变 id @param radius 半径档 */
function rayMarkup(id: string, grad: { from: string }, radius: number): string {
    /* 半长随半径档伸缩（1.56 = 0.78×2：半径缺省 0.5 时一比一复刻原先的 0.78，半厚不跟半径走） */
    return `<radialGradient id="${id}" cx="0.5" cy="0.5" r="0.5" gradientTransform="translate(0.5 0.5) scale(${Number((radius * 1.56).toFixed(2))} 0.2) translate(-0.5 -0.5)">`
        + `<stop offset="0" stop-color="${grad.from}"/>`
        + `<stop offset="0.5" stop-color="${grad.from}" stop-opacity="0.35"/>`
        + `<stop offset="1" stop-color="${grad.from}" stop-opacity="0"/></radialGradient>`;
}

/** 两位小数：space 副本往 defs 里写的坐标不带一长串尾数 */
function round(n: number): number {
    return Math.round(n * 100) / 100;
}

/**
 * 头两件插在根标签之后：渐变 defs 与画布底色 rect。手型/悬停微亮不再内嵌——可点与否是展示侧的事
 * （预览区认 .jumpable、样式页整片可点，各自的 CSS 自己给）
 * @param svg 原图 @param kind 图种（底色与渐变取该图的 bg 缺省或改值）
 * @returns 插好头的图；认不出根标签原样返回
 */
function insertHead(svg: string, kind: string, values: StyleValues): string {
    const at = svg.indexOf('>', svg.indexOf('<svg'));
    if (at < 0) return svg;
    /* 底色要铺满整个画布。viewBox 不从 (0,0) 起的图（力导向出的 ER/用例、带标题带的顺序图都住负区），
       rect 钉 (0,0) 再配百分比只会盖住视口大小的一块、整体斜出一条——照 viewBox 写死四至才刚好围住 */
    const vb = viewBoxOf(svg);
    const box = vb ? `x="${vb.x}" y="${vb.y}" width="${vb.w}" height="${vb.h}"` : 'x="0" y="0" width="100%" height="100%"';
    return svg.slice(0, at + 1)
        + gradientDefs(kind, values, vb)
        + `<rect class="xiao-st-bg" ${box} fill="${bgFill(kind, values)}"/>`
        + svg.slice(at + 1);
}

/** only 名单放行：渐变那几件跟着本条的起色键走（起色被限掉的角色它们自然也进不来） */
function wantsProp(rule: Omit<Rule, 're'>, key: string): boolean {
    if (!rule.only) return true;
    return rule.only.includes(key)
        || (rule.only.includes(rule.fillKey ?? 'fill') && ['fill2', 'fillDir', 'fillDeg', 'fillRadius'].includes(key));
}

/**
 * 给一个开标签打上角色类名与行内覆写
 * @param tag 原开标签 @param kind 图种 @param values 改值表 @param rule 认领它的规则
 * @returns 改写后的开标签
 */
function stamp(tag: string, kind: string, values: StyleValues, rule: Omit<Rule, 're'>): string {
    /* 这副面孔的缺省：图标规则按图标档算色，方框规则永远是框那身 */
    const facet: StyleFacet = rule.icon ? 'icon' : 'box';
    /* 泳道底那两条的填充来源：深道交替档读 fillDark、穿 -dark 那支渐变；统一档折回 fill、与浅道同一副 */
    const darkSlot = rule.fillKey === 'fillDark' && laneModeOf(values) === 'alternating';
    const fillKey: 'fill' | 'fillDark' = darkSlot ? 'fillDark' : 'fill';
    const grad = gradOf(kind, values, rule.role, facet, fillKey);
    /* 统一档本身就是一处改画法：颜色一笔没动也要把隔道那档刷成同一副（缺省全白） */
    const touched = fillTouched(values, rule.role)
        || (rule.role === 'lane-body' && laneModeOf(values) === 'uniform');
    /* 「边框有无」那件（分叉合并条独有，1 有 0 无，原生是 0）：开着就把线色线宽一起落笔——
       两件都等于缺省时也得画得出来；关着就得盖掉，线色是另一件、改过之后照样能画出一条边 */
    const border = values[rule.role]?.border;
    const borderOn = border !== undefined && Number(border) === 1;
    const borderOff = border !== undefined && Number(border) === 0;
    const decls: string[] = [];
    let solidDash = false;
    for (const prop of rolesOf(kind).find(r => r.role === rule.role)?.props ?? []) {
        if (!wantsProp(rule, prop.key)) continue;
        if (borderOff && (prop.key === 'stroke' || prop.key === 'strokeWidth')) continue;
        /* 不归本条的那件起色直接让过（深道那条在交替档不碰 fill，统一档不碰 fillDark） */
        if ((prop.key === 'fill' || prop.key === 'fillDark') && prop.key !== fillKey) continue;
        /* 填充落笔：渐变开了整条换 url 引用；几件里改过任一件也落纯色——起色没改、或选回「无」，
           都得盖掉引擎原生那笔渐变，「没改不落笔」绕不过这两条 */
        if ((prop.key === 'fill' || prop.key === 'fillDark') && (grad || touched)) {
            decls.push(grad ? `fill:url(#${gradId(rule.role)}${darkSlot ? '-dark' : ''}) !important`
                : `fill:${valueOf(kind, values, rule.role, fillKey, facet)} !important`);
            continue;
        }
        const value = valueOf(kind, values, rule.role, prop.key, facet);
        if (value === null || value === prop.def) continue;   /* 没改的属性不落笔：图与缺省一个像素不差 */
        if (prop.key === 'dash' && value === 'solid') { solidDash = true; continue; }
        /* 点线的点径跟着这一角色此刻的线宽长，得把线宽一并取来 */
        const css = prop.key === 'dash'
            ? dashDecl(String(value), Number(valueOf(kind, values, rule.role, 'strokeWidth', facet) ?? 1))
            : cssOf(prop.key, value);
        if (css) decls.push(css);
    }
    if (borderOn) {
        if (!decls.some(d => d.startsWith('stroke:'))) decls.push(`stroke:${valueOf(kind, values, rule.role, 'stroke', facet)} !important`);
        if (!decls.some(d => d.startsWith('stroke-width:'))) decls.push(`stroke-width:${valueOf(kind, values, rule.role, 'strokeWidth', facet)} !important`);
    }
    /* 关边框：把线色压回条子的填充色（`stroke:none` 会连悬停要用的那支笔一起缴了，
       样式页抬线宽就粗不起来），线宽仍是原生的 0——图上照样一条边也没有 */
    if (borderOff) decls.push('stroke:currentColor !important');
    /* 条子的线宽不带「重要级」：样式页那条悬停加粗是样式表里的 !important，压不过内联的 !important。
       降成普通声明照样盖得住原生的 stroke-width="0"，开边框时悬停也能粗起来
       其余角色不跟着降——原生线宽本就写在内联里，降级等于改了它们的画法 */
    if (rule.role === 'fork')
        for (const [i, d] of decls.entries()) if (d.startsWith('stroke-width:')) decls[i] = d.replace(' !important', '');
    /* 阴影五件合成一条 drop-shadow：不走上面的逐件循环（cssOf 对那五件返回 null），
       在 only 名单之外——图标档/方框档那几条受限的认领也照样有影子 */
    const shadow = rule.noShadow ? null : shadowDecl(kind, values, rule.role);
    if (shadow) decls.push(shadow);
    /* 组合的实心菱形：填充不是描边，线色一改得单独补一条（没改过就一个像素不动） */
    const strokeNow = valueOf(kind, values, rule.role, 'stroke', facet);
    if (tag.includes(SOLID_HEAD_CLASS) && strokeNow !== null && strokeNow !== defOf(kind, rule.role, 'stroke'))
        decls.push(`fill:${strokeNow} !important`);
    /* 实线档要拆掉原有虚线记号（不写声明压不掉它）；文字色补一条 color：类图成员是 HTML 文本，
       认 color 不认 fill（url 引用搬不成 color，跳过那一条） */
    let out = solidDash
        ? tag.replace(/ stroke-dasharray="[^"]*"/, '').replace(/stroke-dasharray:[^;""]*;?/g, '')
        : tag;
    const fillDecl = decls.find(d => d.startsWith('fill:') && !d.startsWith('fill:url('));
    if (fillDecl) decls.push(fillDecl.replace('fill:', 'color:'));
    /* 多标签的匹配（标题那对 g>text）只把 class 与 style 落到**最后一颗**标签上：
       class 落 g、style 落 text 的半吊子分家会让点选与改样式各认各的记号 */
    const cut = out.lastIndexOf('<');
    const head = out.slice(0, cut), last = out.slice(cut);
    const stamped = last.includes('class="')
        ? last.replace(/class="([^"]*)"/, (_m, cls: string) => `class="${cls} xiao-st-${rule.role}"`)
        : last.replace(/\s*\/?>$/, close => ` class="xiao-st-${rule.role}"${close}`);
    out = head + stamped;
    if (decls.length === 0) return out;
    if (tag.includes('data-paint-role=') && tag.includes('data-paint=')) {
        const keys: string[] = [];
        for (const [i, decl] of decls.entries()) {
            const key = decl.slice(0, decl.indexOf(':'));
            if (!paintProperties.includes(key)) continue;
            keys.push(key);
            decls[i] = `--xiao-${decl}`;
        }
        if (keys.length) out = out.replace(/\s*\/?>$/, close => ` data-override="${keys.join(' ')}"${close}`);
    }
    const cut2 = out.lastIndexOf('<');
    const head2 = out.slice(0, cut2), last2 = out.slice(cut2);
    const styled = last2.includes('style="')
        ? last2.replace(/style="([^"]*)"/, (_m, css: string) => `style="${css};${decls.join(';')}"`)
        : last2.replace(/\s*\/?>$/, close => ` style="${decls.join(';')}"${close}`);
    return head2 + styled;
}

/**
 * 从一次点击的目标里认出角色（样式页点样例图选元素用）
 * @param element 点击命中的 DOM 元素
 * @returns 角色名；点的不是可认领元素为 null
 */
export function roleOfElement(element: Element | null): string | null {
    const hit = element?.closest('[class*="xiao-st-"]');
    const found = hit?.getAttribute('class')?.match(/xiao-st-([a-z-]+)/);
    return found?.[1] ?? null;
}
