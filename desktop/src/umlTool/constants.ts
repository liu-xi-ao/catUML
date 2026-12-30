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

/* ================= 六、顺序图的跨层配置 ================= */

/** 旧版人形的比例：头心往上 50 个字形单位是脚尖、头半径 15 个字形单位——两个比值与它怎么缩放无关 */
export const MAN_FEET_PER_R = 50 / 15;

/** 布局和导入旧 SVG 时使用同一对象框高度。 */
export const SEQUENCE_BOX_HEIGHT = 52;

/** 顺序图「对象」的呈现档（全局二选一）：false = 全为矩形（头一行 `<<Control>>` 那行字照写）；
 *  true = BCE 图标档（照刻板印象换图标）。对象只有 boundary / control / entity 三种，
 *  两种档位下统一呈现。样式页切档即改这里，桥文件把档位递到 MCP 无头渲染那一头 */
export const SEQUENCE_OBJECTS = { bce: false };

/** 手改区里生命线比最底下的消息/激活条再多伸出来的一截：线不能正好停在最后一条消息上 */
export const LIFELINE_TAIL = 16;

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
