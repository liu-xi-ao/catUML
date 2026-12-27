/*
 * 用户自定义样式的公共入口：角色表按图种从 diagramStyles/ 那六份配置里取，
 * 样式页的右栏控件、styleApply 的落笔、缺省值的回填，全都照这一张表生成。
 *
 * 六份配置各管各的（用例/类/顺序/活动/流程图/ER），这儿只做查表与落笔工具，不掺任何图种自己的色号。
 */

import { styleConfigOf } from './index.ts';
import { ROBUSTNESS_FILL, ROBUSTNESS_STROKE } from './sequence.ts';
import { SEQUENCE_OBJECTS } from '../constants.ts';
import type { RoleDef, StyleFacet, StyleValues } from './shared.ts';

export type { GradMode, PropDef, RoleDef, StyleFacet, StyleValues } from './shared.ts';

/** 字体档：名字 → CSS 字体串（选单与缺省共用） */
export const FONT_CHOICES: [string, string][] = [
    ['宋体', 'SimSun,"宋体",serif'],
    ['黑体', 'SimHei,"黑体",sans-serif'],
    ['楷体', 'KaiTi,"楷体",serif'],
    ['微软雅黑', '"Microsoft YaHei",sans-serif'],
    ['行楷', 'STXingkai,"华文行楷",cursive'],
];

/** 线型档：名字 → stroke-dasharray（solid 不写 dasharray） */
export const DASH_CHOICES: [string, string][] = [
    ['实线', 'solid'],
    ['虚线', 'dashed'],
    ['点线', 'dotted'],
];

/** 线性方向档：[值, 名字, linearGradient 四坐标（x1 y1 x2 y2，objectBoundingBox 的 0~1）]。
 *  「无」不是方向、不进这张表——选单把它摆在组外，defs 生成遇不到它 */
export const GRAD_DIRS: [string, string, string][] = [
    ['e', '向右 →', '0 0 1 0'],
    ['w', '向左 ←', '1 0 0 0'],
    ['s', '向下 ↓', '0 0 0 1'],
    ['n', '向上 ↑', '0 1 0 0'],
    ['se', '右下 ↘', '0 0 1 1'],
    ['sw', '左下 ↙', '1 0 0 1'],
    ['ne', '右上 ↗', '0 1 1 0'],
    ['nw', '左上 ↖', '1 1 0 0'],
];

/** 辐射档：[值, 名字]。圆是 radialGradient（起色在心、终色到半径圈）；X 没有原生画法，
 *  styleApply 用 pattern 垫终色再压两道对角渐变带，凑出从中心沿对角线的光芒。
 *  两档的边界软硬都由「渐变半径」那件控：越大过渡摊得越长、边界越糊 */
export const GRAD_RAYS: [string, string][] = [
    ['radial', '中心圆辐射 ◎'],
    ['xray', '中心X形辐射 ✕'],
];

/** 阴影方向的取值与单位向量（CSS 口径：y 轴向下，方向=阴影甩出去的那头） */
export const SHADOW_DIRS: [string, string, number, number][] = [
    ['e', '右', 1, 0], ['se', '右下', 0.707, 0.707], ['s', '下', 0, 1], ['sw', '左下', -0.707, 0.707],
    ['w', '左', -1, 0], ['nw', '左上', -0.707, -0.707], ['n', '上', 0, -1], ['ne', '右上', 0.707, -0.707],
];

/** 一个角色的渐变 id（落笔的 url 引用与 defs 注入同一支口径；styleApply 收尾会给整份 defs 换成
 *  本图独有的 id，免得同一份文档里两张图撞）
 *  @param role 角色 @returns 如 xiao-grad-cls-box */
export const gradId = (role: string): string => `xiao-grad-${role}`;

/** 填充那几件（两起色/方式/角度/半径/终色）里改过任一件没有：改过填充就得落笔——原生渐变的角色选回「无」也盖得回去 */
export const fillTouched = (values: StyleValues, role: string): boolean =>
    ['fill', 'fillDark', 'fillDir', 'fillDeg', 'fillRadius', 'fill2'].some(k => values[role]?.[k] !== undefined);

/** 泳道底的两档画法：统一（各道同色）｜交替（隔道深一档，引擎原生就这幅）。档位记在 lane-body 表里，跟着样式一起落盘 */
export type LaneMode = 'uniform' | 'alternating';

/** @param values 活动图那份改值表 @returns 泳道底此刻的档位；没记过就是交替 */
export const laneModeOf = (values: StyleValues): LaneMode =>
    values['lane-body']?.mode === 'uniform' ? 'uniform' : 'alternating';

/**
 * 一个角色此刻的渐变：有填充、几件里改过、方式不在「无」才算数。没改过时算纯色——
 * 引擎原生那笔（多半正是渐变）原样生效，图与缺省一个像素不差
 * @param kind 图种 @param values 改值表 @param role 角色 @param facet 面孔
 * @param fillKey 起色读哪件（泳道底交替档的深道读 fillDark，其余都读 fill）
 * @returns 渐变（起色/终色/方式值）；纯色为 null
 */
export function gradOf(kind: string, values: StyleValues, role: string, facet?: StyleFacet, fillKey: 'fill' | 'fillDark' = 'fill'): { from: string; to: string; dir: string } | null {
    if (!rolesOf(kind).some(r => r.role === role && r.props.some(p => p.key === 'fill'))) return null;
    if (!fillTouched(values, role)) return null;
    const dir = valueOf(kind, values, role, 'fillDir', facet);
    if (typeof dir !== 'string' || dir === 'none') return null;
    const from = valueOf(kind, values, role, fillKey, facet);
    const to = valueOf(kind, values, role, 'fill2', facet);
    if (typeof from !== 'string' || typeof to !== 'string') return null;
    return { from, to, dir };
}

/**
 * 一条属性值 → 行内 style 里的一条声明
 * @param key 属性键 @param value 值
 * @returns 如 `stroke:#FF0000 !important`；不产出声明的（如 solid）为 null
 */
export function cssOf(key: string, value: string | number): string | null {
    switch (key) {
        case 'fill': return `fill:${value} !important`;
        case 'stroke': return `stroke:${value} !important`;
        case 'strokeWidth': return `stroke-width:${value} !important`;
        case 'fontSize': return `font-size:${value}px !important`;
        case 'color': return `fill:${value} !important`;
        case 'opacity': return `opacity:${value} !important`;
        case 'radius': return `rx:${value} !important`;
        /* 字体串自带双引号（SimSun,"宋体"）——style 属性本身是双引号包的，照抄会把属性
           拦腰截断、后面的声明全被吞（活动图样例「全透明」的真凶）。一律换单引号 */
        case 'fontFamily': return `font-family:${String(value).replaceAll('"', "'")} !important`;
        /* 渐变那几件不产独立声明：方式定了时 fill 整条换成 url 引用（styleApply 特判），角度与半径由 defs 生成直取 */
        case 'fill2': case 'fillDir': case 'fillDeg': case 'fillRadius': return null;
        /* 阴影五件同理：五件合成一条 drop-shadow（shadowDecl 特判） */
        case 'shadowColor': case 'shadowDir': case 'shadowGap': case 'shadowBlur': case 'shadowOpacity': return null;
        /* 线型的点线要读线宽（点径随粗细长），合成两条声明，也由 dashDecl 特判 */
        case 'dash': return null;
        default: return null;
    }
}

/**
 * 线型那件：虚线是短划，点线是一串小圆点——点径跟着线宽走，线越粗点越大
 * @param value 线型档 @param width 这一角色此刻的线宽
 * @returns 行内声明；实线为 null（原有 dasharray 由 styleApply 收尾时拆掉）
 */
export function dashDecl(value: string, width: number): string | null {
    if (value === 'dashed') return 'stroke-dasharray:2 2 !important';
    if (value !== 'dotted') return null;
    /* 零长划 + 圆头 = 直径正好等于线宽的圆点；间隔按线宽放大，粗线不会糊成一条 */
    const gap = Math.round(Math.max(2.5, width * 2.4) * 100) / 100;
    return `stroke-dasharray:0 ${gap} !important;stroke-linecap:round !important`;
}

/** @param kind 图种 @returns 该图种全部角色定义（没登记过的图种为空表） */
export function rolesOf(kind: string): RoleDef[] {
    return styleConfigOf(kind)?.roles ?? [];
}

/**
 * 一条属性此刻的缺省值。「对象」那两色按档取：对象框档是框那身（白底蓝边），
 * BCE 图标档是图标那身（圆内 #C0FFC0、边 #0000FF）——样例图什么色，面板就写什么色，
 * 「没改的属性不落笔」的判定（styleApply）跟着同一个缺省走，两档都不会误染。
 * facet 是落笔时的那副面孔：认领到方框的规则传 'box'，方框永远是框那身、不跟着图标档变绿；
 * 不传（样式页面板、样例图）就照 SEQUENCE_OBJECTS 的当前档走
 * @param kind 图种 @param role 角色 @param key 属性键 @param facet 面孔
 * @returns 缺省值；角色或属性不存在为 null
 */
export function defOf(kind: string, role: string, key: string, facet?: StyleFacet): string | number | null {
    const def = rolesOf(kind).find(r => r.role === role)?.props.find(p => p.key === key)?.def;
    if (def === undefined) return null;
    if (kind === 'sequence' && role === 'objbox' && SEQUENCE_OBJECTS.bce && facet !== 'box') {
        if (key === 'fill' || key === 'fill2') return ROBUSTNESS_FILL;
        if (key === 'fillDir') return 'none';   /* 图标那身是纯色，渐变方式的缺省跟着换档 */
        if (key === 'stroke') return ROBUSTNESS_STROKE;
    }
    return def;
}

/**
 * 某角色某属性此刻的值：改过的取改值，没改的取缺省（按档，见 defOf）
 * @param kind 图种 @param values 那份改值表 @param role 角色 @param key 属性 @param facet 面孔
 * @returns 值；角色或属性不存在为 null
 */
export function valueOf(kind: string, values: StyleValues, role: string, key: string, facet?: StyleFacet): string | number | null {
    if (!rolesOf(kind).some(r => r.role === role && r.props.some(p => p.key === key))) return null;
    return values[role]?.[key] ?? defOf(kind, role, key, facet);
}

/**
 * 类图文字档此刻的字号与字体：渲染器拿它把每个类框量到真实大小（框宽跟着字号走）
 * @param values 改值表
 * @returns 字号（px）与 CSS 字体串
 */
export function classTextOf(values: StyleValues): { size: number; font: string } {
    return {
        size: Number(valueOf('class', values, 'cls-text', 'fontSize') ?? 15),
        font: String(valueOf('class', values, 'cls-text', 'fontFamily') ?? 'SimSun,"宋体",serif'),
    };
}

/**
 * 用例图文字档此刻的字号与字体：渲染器拿它把标签框与用例椭圆量到真实大小（字调大了也不被裁）
 * @param values 改值表
 * @returns 字号（px）与 CSS 字体串
 */
export function ucTextOf(values: StyleValues): { size: number; font: string } {
    return {
        size: Number(valueOf('usecase', values, 'uc-text', 'fontSize') ?? 15),
        font: String(valueOf('usecase', values, 'uc-text', 'fontFamily') ?? 'SimSun,"宋体",serif'),
    };
}

/**
 * 用例图连线标记（«include»/«extend»）此刻的字号与字体：边框型引擎按它量标签宽、
 * 给带字连线留出最短长度（标记调大了，两列/两行之间自动让得更宽）
 * 「没改不落笔」：字号没填过时引擎画的仍是原生 15，量的时候得取同一档（角色表的 13 只是面板缺省）
 * @param values 改值表
 * @returns 字号（px）与 CSS 字体串
 */
export function ucEdgeTextOf(values: StyleValues): { size: number; font: string } {
    return {
        size: Number(values['edge-label']?.fontSize ?? 15),
        font: String(values['edge-label']?.fontFamily ?? 'SimSun,"宋体",serif'),
    };
}

/**
 * 活动图活动文字档此刻的字号与字体：引擎拿它把活动框量到真实大小（框宽与行高跟着字号长，字放大也不溢出）
 * @param values 改值表
 * @returns 字号（px）与 CSS 字体串
 */
export function actTextOf(values: StyleValues): { size: number; font: string } {
    return {
        size: Number(valueOf('activity', values, 'act-text', 'fontSize') ?? 15),
        font: String(valueOf('activity', values, 'act-text', 'fontFamily') ?? 'SimSun,"宋体",serif'),
    };
}

/**
 * 活动图分叉合并条的固定长厚，参与行高与道宽计算
 * @param values 改值表
 * @returns 长（px）与厚（px）
 */
export function actForkOf(values: StyleValues): { len: number; thick: number } {
    return {
        len: Number(valueOf('activity', values, 'fork', 'len') ?? 54),
        thick: Number(valueOf('activity', values, 'fork', 'thick') ?? 6),
    };
}

/**
 * 流程图框内文字档此刻的字号与字体：引擎拿它把四种框量到真实大小（字放大框跟着长）
 * @param values 改值表
 * @returns 字号（px）与 CSS 字体串
 */
export function flowTextOf(values: StyleValues): { size: number; font: string } {
    return {
        size: Number(valueOf('flow', values, 'flow-text', 'fontSize') ?? 15),
        font: String(valueOf('flow', values, 'flow-text', 'fontFamily') ?? 'SimSun,"宋体",serif'),
    };
}

/**
 * ER 图文字档此刻的字号与字体：引擎拿它把实体框、属性椭圆与关系菱形量到真实大小
 * @param values 改值表
 * @returns 字号（px）与 CSS 字体串
 */
export function erTextOf(values: StyleValues): { size: number; font: string } {
    return {
        size: Number(valueOf('er', values, 'er-text', 'fontSize') ?? 15),
        font: String(valueOf('er', values, 'er-text', 'fontFamily') ?? 'SimSun,"宋体",serif'),
    };
}

/**
 * 一个角色此刻的阴影声明（box-shadow 的极坐标版）：五件里改过任一件才落笔——只换方向也算开。
 * 方向查表出单位向量 × 距离得 dx/dy（CSS 口径 y 向下）；颜色配不透明度拼 rgba
 * @param kind 图种 @param values 改值表 @param role 角色
 * @returns `filter:drop-shadow(…)!important`；五件全是缺省或色号认不出为 null
 */
export function shadowDecl(kind: string, values: StyleValues, role: string): string | null {
    const color = valueOf(kind, values, role, 'shadowColor');
    const dir = String(valueOf(kind, values, role, 'shadowDir') ?? 'none');
    const gap = Number(valueOf(kind, values, role, 'shadowGap') ?? 3);
    const blur = Number(valueOf(kind, values, role, 'shadowBlur') ?? 6);
    const alpha = Number(valueOf(kind, values, role, 'shadowOpacity') ?? 0.35);
    /* 缺省五件（五份配置的 shadow 都写这一组）：全没动不落笔，图与从前一个像素不差 */
    if (color === '#333333' && dir === 'none' && gap === 3 && blur === 6 && alpha === 0.35) return null;
    const hex = typeof color === 'string' ? /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color) : null;
    if (!hex) return null;
    const vec = SHADOW_DIRS.find(d => d[0] === dir);
    const dx = Number(((vec?.[2] ?? 0) * gap).toFixed(1)), dy = Number(((vec?.[3] ?? 0) * gap).toFixed(1));
    return `filter:drop-shadow(${dx}px ${dy}px ${blur}px rgba(${parseInt(hex[1]!, 16)},${parseInt(hex[2]!, 16)},${parseInt(hex[3]!, 16)},${alpha})) !important`;
}
