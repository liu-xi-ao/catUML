/*
 * 渲染管线的共用常数：按管线顺序分节（通用 → SVG 共用 → 用例 → 类图 → 顺序图 → 栅格图）。
 * 只管几何、配置与记号；**图种样式（默认配置 + 用户自定义）不在这里**——各图种各一份，见 diagramStyles/。
 */

import { CLASS_ARROW_SIZE } from './diagramStyles/class.ts';

/* ================= 一、管线通用：栅格倍数与画布上限、字体 ================= */

/** 栅格化放大倍数：2x 出图，缩在卡片里看是清晰的 */
export const RASTER_SCALE = 2;

/** 画布单边像素上限：超大图降 scale，不许 canvas 爆内存 */
export const MAX_CANVAS_EDGE = 8192;

/** 图里那行字的字体：宋体（要换只动这一处）；标题仍是黑体那一套，见 TITLE_FONT */
export const DIAGRAM_FONT = '"宋体", SimSun, serif';

/** 标题的字体：与我们后加的那个 `<g class="xiao-title">` 一致，好把它从上面那条规则里摘出来 */
export const TITLE_FONT = 'system-ui, sans-serif';

/* ================= 二、SVG 那一步 · 共用 ================= */

/** 标题在整图顶部让出的高度与基线位置：一档文字加呼吸 */
export const TITLE_BAND = { lift: 46, baseline: 16 };

/* ================= 三、SVG 那一步 · 用例图 ================= */

/**
 * 参与者火柴人的自定义图形：直臂直腿的蓝色小人
 *
 * 坐标原点在头顶正中，格子是 34 宽 64 高（y 从头顶 -35 到脚尖 28）。
 * 颜色/线宽取 diagramStyles/usecase.ts 那身。
 */
export const ACTOR_STICK_PATH = 'M 0 -13 V 8 M -17 -5 H 17 M 0 8 L -15 28 M 0 8 L 15 28 '
    + 'M 0 -13 A 11 11 0 0 1 0 -35 A 11 11 0 0 1 0 -13 Z';

/**
 * 用例图力导向档的旋钮：期望边长 = 最宽节点的盒 × spread。
 * 这套数是按真实用例图扫出来的：太小的期望边长会让框相叠，12 个种子是命中干净摆法的预算。
 * 版心四周留白见 margin（节点底下还有标签，贴着边不好看）
 */
export const STRESS_LAYOUT = {
    algorithm: 'stress',      // 力导向：用例之间本是平铺的关联，不套分层方向
    spread: 1.4,              // 期望边长 = 最宽节点的盒 × 这个倍数
    iterationLimit: 100,
    tries: 12,                // 算不干净就换种子重算，最多这么多次（小图多半第一把就干净）
    pad: 8,                   // 量盒时外扩：elk 的消重叠贴边走，不扩就会有框擦边
    margin: 24,               // 版心四周留白（节点底下还有标签，贴着边不好看）
};

/* ================= 四·五、SVG 那一步 · ER 图 ================= */

/** 属性上环：gap 是环离主人盒的空档、pad 是兄弟间隔再垫的、steps 是起始角候选档数 */
export const ER_HALO = { gap: 14, pad: 10, steps: 8 };

/**
 * 属性椭圆收小的两档：pad 是椭圆边离标签字边的空档（半径 = 标签半宽 + pad），
 * floor 是再短的标签也给到的最小半径——一颗字也得是个看得见的椭圆
 */
export const ER_ATTR = { pad: 16, floor: 30 };

/* ================= 五、SVG 那一步 · 类图 ================= */

/* 类图的色号、箭头尺寸与线宽已迁到 diagramStyles/class.ts（那份图的样式配置唯一源头） */

/** 类/接口框内重排的参数：行高 20、仓上下边距 3（分隔线画在仓界上） */
export const CLS_LAYOUT = { rowH: 20, pad: 3 };

/** 菱形的长轴（沿线）与短轴（垂直）：275:136 的比例，比旧版渲染器默认那颗 17×12 的更大更挺。
    backset 是旧版渲染器把带 start-marker 的边起点从类框边缩回的距离（实测恒 17.25，
    即它自家菱形的长度）——挂点取这个数，放大后的菱形远尖正好落回类框边，不藏进去 */
export const DIAMOND = { long: 24, short: 24 * 136 / 275, backset: 17.25 };

/**
 * 类图 elk 分层布局的旋钮（三张图 × 14 种配置扫出来的）：layered + 方向 DOWN + 直角走线，
 * 摆点取 BRANDES_KOEPF——订单域/密集两张全程无线交叉、版心还最小；小图剩的那一处交叉
 * 开 mergeEdges 能消，但它密图反添一处，不稳就不开。POLYLINE 拐点更少（斜线直连），
 * 关系一密斜穿得乱，取直角。routing 是走线来路的开关：'elk' 用 elk 的折线、'own' 仍走
 * 自家走线器（classRouting）——同一副布局换走线器，好对比
 */
export const LAYERED_LAYOUT = {
    algorithm: 'layered',       // 分层（有向）：泛化/组合本就有上下层级，不像用例图那样平铺
    direction: 'DOWN',          // 自上而下：父类/接口落上层（配合 classElkLayout 翻边）
    edgeRouting: 'ORTHOGONAL',  // 直角折线：类图关系密，斜线交叉了看着乱
    nodePlacement: 'BRANDES_KOEPF',
    gap: DIAMOND.long + CLASS_ARROW_SIZE + 6,   // 框间距下限（横纵都按它）：组合/聚合那头一颗菱形加目标端一支三角都落在线上不压对面的框，再加 6 呼吸
    diamondMin: DIAMOND.long + 5,   // 只约束挂菱形的那一段：比菱形再长 5，菱形整颗落在拐角之内；其余段不干预
    headMin: CLASS_ARROW_SIZE + 5,  // 只约束挂三角的那一段：比三角再长 5，三角整颗落在拐角之内
    padding: 24,                // 版心四周留白（elk 的 padding 即 margin）
    routing: 'elk' as 'elk' | 'own',
};

/* ================= 六、SVG 那一步 · 顺序图：人形 → 对象框与生命线 → 消息与箭头 → 片段框 → 激活条 ================= */

/** 人形那一组的开头：只有 `actor` 参与者才画人形（其余三种对象统一画矩形或图标） */
export const MAN_GROUP_OPEN = '<g class="actor-man actor-';

/** 组里那几笔零件：自闭合与成对两种写法都要认（与 applyActorSticks 认形状时同一处境） */
export const MAN_LINE = /<line\b[^>]*?(?:\/>|><\/line>)/g;

export const MAN_HEAD = /<circle\b([^>]*?)(?:\/>|><\/circle>)/;

/** 自家火柴人占的地：头顶 -35、脚尖 +28（ACTOR_STICK_PATH 的度量），高 63 */
export const STICK_TOP = -35;

export const STICK_SPAN = 63;

/** 旧版人形的比例：头心往上 50 个字形单位是脚尖、头半径 15 个字形单位——两个比值与它怎么缩放无关 */
export const MAN_FEET_PER_R = 50 / 15;

/** 对象框：`<rect class="actor actor-top|actor-bottom" name="P2" rx="6" ry="6">`——人形那边没有 rect */
export const ACTOR_BOX = /<rect\b[^>]*\bclass="actor actor-[^"]*"[^>]*>/g;

/** 对象框收小一档：宽度两头各让出这么多，高度收到这么高（旧版渲染器给的是 150×76 那种松的） */
export const ACTOR_BOX_INSET = 4;

export const ACTOR_BOX_HEIGHT = 52;

/** 参与者的组：`<g data-et="participant" data-type="…" data-id="P3">`——健壮性图标那几种没有 rect，只能靠组认 */
export const PARTICIPANT_GROUP = /<g\b[^>]*\bdata-et="participant"[^>]*>/g;

/** 参与者那行字：`<text class="actor actor-box" …>`（人形那支是 actor-man，不在这一档） */
export const PARTICIPANT_TEXT = /<text\b[^>]*\bclass="actor actor-box"[^>]*>[\s\S]*?<\/text>/g;

/** 那行字里的行距：旧版产物用 `<tspan>` 自己的 dy 错开两行，整块挪位时得把它归零 */
export const TSPAN_DY = /(<tspan\b[^>]*?)\bdy="[^"]*"/g;

/** 对象那一块的底（换成图标时撤掉它）：自闭合与成对两种写法都要认 */
export const ACTOR_BOX_BLOCK = /<rect\b[^>]*\bclass="actor actor-[^"]*"[^>]*>(?:<\/rect>)?/g;

export const ROBUSTNESS_LABEL = /<text\b[^>]*\bclass="actor actor-box"[^>]*>\s*(?:<tspan\b[^>]*>)?&lt;&lt;(Boundary|Control|Entity)&gt;&gt;/;

/** 换过图标那些组自己那枚记号：再要认它们（看哪几条生命线是对象）比回头读一遍标签稳 */
/** 顺序图「对象」的呈现档（全局二选一）：false = 全为矩形（头一行 `<<Control>>` 那行字照写）；
 *  true = BCE 图标档（照刻板印象换图标）。对象只有 boundary / control / entity 三种，
 *  两种档位下统一呈现。样式页切档即改这里，桥文件把档位递到 MCP 无头渲染那一头 */
export const SEQUENCE_OBJECTS = { bce: false };

export const ROBUSTNESS_GROUP = /<g\b[^>]*\bdata-robustness="[^"]*"[^>]*>/g;

/** 那几笔的形状（图标上不写别的 class，拿它认自家画的图标） */
export const ROBUSTNESS_SHAPE_CLASS = 'xiao-robustness';

/** 圆的半径、圆心照哪一行对齐（跟自家火柴人的中心平齐；图里没有人形时退回「方框上沿往下这个高度」）；
    图形底下那两行字离圆下沿的空档与行距 */
export const ROBUSTNESS_RADIUS = 24;

export const ROBUSTNESS_CENTER_DROP = 42;

export const ROBUSTNESS_TEXT_GAP = 14;

export const ROBUSTNESS_LINE_STEP = 16;

/** 自家火柴人立在哪一行：那支笔的 `transform` 就是 `translate(中线, 头顶点) scale(s)` */
export const ACTOR_STICK_PLACE =
    /<path\b[^>]*\bclass="xiao-actor-stick"[^>]*\btransform="translate\(([-\d.]+) ([-\d.]+)\) scale\(([\d.]+)\)"/;

/** 边界类左边那枚横躺的 T：竖笔离圆的空档、竖笔两头各伸出圆半径的这个比例（比直径短一档，才像个挂在圆边上的 T） */
export const ROBUSTNESS_BAR_GAP = 5;

export const ROBUSTNESS_BAR_SPAN = 0.8;

/** 控制类那支骑在圆周上的开口箭头：停在圆周的这个角度上（0° 在正右、往上是逆时针），箭头朝逆时针那头指；
    它多大 = ARROW_V 那支的缩放比（那支的长是 ARROW_HEIGHT、宽是 ARROW_BASE，照圆的大小一眼量得出合不合适） */
export const ROBUSTNESS_ARROW_ANGLE = 45;

export const ROBUSTNESS_ARROW_SCALE = 0.8;

/** 生命线：每个参与者/对象各一条，`<line class="actor-line …" name="A1" …>`——名字就是它的 id */
export const LIFELINE = /<line\b[^>]*\bclass="actor-line[^"]*"[^>]*>/g;

/** 生命线离图底的留白：旧版渲染器把生命线下端写死成 2e3，图一高过 2000 线就半空断掉——
 *  下端拉到 viewBox 底收这一档（短图原值更大则不动，产物一个字节不差） */
export const LIFELINE_BOTTOM_GAP = 10;

/** 手改区里生命线比最底下的消息/激活条再多伸出来的一截：线不能正好停在最后一条消息上 */
export const LIFELINE_TAIL = 16;

/** 消息的线：一条条 `<line class="messageLine0|1">`，自调用那圈弧是 `<path class="messageLine0">` */
export const MESSAGE_LINE = /<(?:line|path)\b[^>]*\bclass="messageLine[01]"[^>]*>/g;

/** 消息那一支的记号：`<line|path class="messageLine0|1" … data-from="P2" data-to="P3">`，1 那档是虚线（返回消息） */
export const MESSAGE_EVENT = /<(?:line|path)\b[^>]*\bclass="messageLine[01]"[^>]*>/g;

/** 自调用折线：`M x y1 H x2 V y2 H x`，两头在同一条生命线上。 */
export const SELF_MESSAGE_D = /^M ([-\d.]+) ([-\d.]+) H ([-\d.]+) V ([-\d.]+) H /;

/** 自调用那行字离竖段让出的空档（摆在竖段右边、上下取折线的中线） */
export const SELF_LABEL_GAP = 6;

/** 那行字一行几个字：照这一格里最长的那条消息少这么多个字（用户定的口径），多了就换行 */
export const SELF_LABEL_SPAN_OFF = 2;

/** 估那行字占多宽时一个汉字算多宽（字号 16 的宋体，西文按一半）：放宽一点，右边顺便留出边距 */
export const SELF_LABEL_GLYPH = 17;

/** 一条消息连它那行字：旧版产物把字摆在线的**前头**、一对一按顺序挨着（12.0.0 实测）。
    于是照「上一条字归下一条线」往前带一格走，就能认出哪行字是哪条消息的 */
export const MESSAGE_WITH_LABEL = /<text\b[^>]*\bclass="messageText"[^>]*>[\s\S]*?<\/text>|<(?:line|path)\b[^>]*\bclass="messageLine[01]"[^>]*>/g;

/** 交互片段的框：四条边与分段的分隔线都是 `<line class="loopLine">`，`rect` 那种片段的框是 `<rect class="rect">` */
export const FRAGMENT_FRAME = /<line\b[^>]*\bclass="loopLine[^"]*"[^>]*>|<rect\b[^>]*\bclass="rect"[^>]*>/g;

/** 框左上角那枚角标：`<polygon class="labelBox" points="…">`（`alt`/`loop` 这些字就写在它里面） */
export const FRAGMENT_LABEL = /<polygon\b[^>]*\bclass="labelBox[^"]*"[^>]*>/g;

/** 角标里那几个字：`<text class="labelText">opt</text>`——它不跟角标一起动就会歪在半路 */
export const FRAGMENT_LABEL_TEXT = /<text\b[^>]*\bclass="labelText(?: [^"]*)?"[^>]*>[\s\S]*?<\/text>/g;

/** 片段框往两头各让宽一档：旧版产物把框摆在最外那两条生命线外侧 10，而激活条半宽 8——框边就贴着条了，
    让完这一档，框线到条边留出 10 的空档（往里套的几层跟着一起让，层层之间那 10 的间距不变） */
export const FRAGMENT_SPREAD = 8;

/** `rect` 那种片段的底色块：它不在片段组里（就挂在根下一颗 rect），跟框一起让宽 */
export const FRAGMENT_RECT = /<rect\b[^>]*\bclass="rect"[^>]*>/g;

/** 片段框里那几行标题：首段那行是 `loopText`，后面 else/and/option 那几行是 `sectionTitle`
    （产物里一律摆在框里居中，我们挪到框内左边） */
export const FRAGMENT_TITLE = /<text\b[^>]*\bclass="(?:loopText|sectionTitle)"[^>]*>[\s\S]*?<\/text>/g;

/** 标题里的 `<tspan>` 自己带的 x：整块挪了位、它还按旧坐标摆字，得一起改 */
export const TSPAN_X = /(<tspan\b[^>]*?)\bx="[^"]*"/g;

/** 标题离它左边那件东西（角标，或框的左沿）让出的空档 */
export const FRAGMENT_TITLE_GAP = 8;

/** 该压在激活条上面的那两层（drawActivations 整片搬走、贴到条后面去）：
    一、每个交互片段的组——框线、角标、条件那几行字都在组里，认产物里的 `data-et` 记号；
    二、消息那行字整块（连内容与闭合标签一起，`messageText` 是类名里唯一稳的那个） */
export const CONTROL_GROUP = /<g\b[^>]*\bdata-et="control-structure"[^>]*>/g;

export const MESSAGE_TEXT_BLOCK = /<text\b[^>]*\bclass="messageText"[^>]*>[\s\S]*?<\/text>/g;

/** 消息那两支箭头躲在 `<marker>` 里：`-arrowhead` 是同步那颗实心三角，`-filled-head` 是返回与异步那颗开口的头 */
export const ARROW_HEADS = /(<marker\b[^>]*\bid="[^"]*-(arrowhead|filled-head)"[^>]*>)(\s*<path\b[^>]*\bd=")[^"]*("[^>]*>)/g;

/* ================= 七、栅格那一步（PNG / WebP） ================= */

/** 栅格格式：png 是管线默认（落盘、上行内核、缓存都用它），webp 只在用户导出时用 */
export type RasterFormat = 'png' | 'webp';

/**
 * 画布能交的两种栅格：MIME、dataUrl 前缀（base64 那份照它切掉）与 WebP 的编码档。
 * PNG 无损、不收 quality；WebP 走有损，0.92 是线条图照 2x 出图仍锐利、体积又明显小于 PNG 的那档
 */
export const RASTER_FORMATS: Record<RasterFormat, { mime: string; prefix: string; quality?: number }> = {
    png: { mime: 'image/png', prefix: 'data:image/png;base64,' },
    webp: { mime: 'image/webp', prefix: 'data:image/webp;base64,', quality: 0.92 },
};
