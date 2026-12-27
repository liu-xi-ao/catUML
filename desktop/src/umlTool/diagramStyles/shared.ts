/*
 * 六种图样式配置的公共骨架：类型、属性模具、默认配置与用户当前自定义的叠法。
 *
 * 五项约定（六份配置都照这个来）：
 * ① 每张图一份配置（usecase / class / sequence / activity / flowchart / er 各一文件），默认值各写各的——
 *    哪怕两个图种都有椭圆、缺省色一模一样，也各写一份，不许互相引用；
 * ② 配置分两层：defaults 是这套图本来就画的那身（样例、MCP、手贴 JSON 共用同一份），
 *    custom 是用户此刻改过的值（由持久层按图种存取，只记改过的）；
 * ③ 渲染只把 custom 交给 applyStyle：没改的属性仍用渲染器原生那笔，图与从前一个像素不差；
 * ④ 页面要显示「此刻值」时用 effective()，默认配置叠上 custom；
 * ⑤ 渐变/图案的 id 也随图种各起各的，从源头就不给两张图撞 id 的机会。
 */

/** 渐变方式的取值：八向线性 + 自定义角度 + 圆/X 两式辐射 + 无（纯色） */
export type GradMode = 'none' | 'e' | 'w' | 's' | 'n' | 'se' | 'sw' | 'ne' | 'nw' | 'deg' | 'radial' | 'xray';

/** 一条属性的定义：什么类型、缺省值、取值范围（数字用） */
export type PropDef =
    | { key: 'fill' | 'stroke' | 'color'; label: string; type: 'color'; def: string }
    | { key: 'fill2'; label: string; type: 'color'; def: string }
    | { key: 'fillDark'; label: string; type: 'color'; def: string }
    | { key: 'fillDir'; label: string; type: 'gradDir'; def: GradMode }
    | { key: 'fillDeg'; label: string; type: 'number'; def: number; min: number; max: number; step: number; unit: '°' }
    | { key: 'fillRadius'; label: string; type: 'number'; def: number; min: number; max: number; step: number; unit: '' }
    | { key: 'strokeWidth'; label: string; type: 'number'; def: number; min: number; max: number; step: number; unit: 'px' }
    | { key: 'fontSize'; label: string; type: 'number'; def: number; min: number; max: number; step: number; unit: 'px' }
    | { key: 'opacity'; label: string; type: 'number'; def: number; min: number; max: number; step: number; unit: '' }
    | { key: 'radius'; label: string; type: 'number'; def: number; min: number; max: number; step: number; unit: 'px' }
    /* 条子的长与厚：这两件不落 CSS，跟着渲染管线走（见 styleDefs 的 actForkOf） */
    | { key: 'len' | 'thick'; label: string; type: 'number'; def: number; min: number; max: number; step: number; unit: 'px' }
    /* 有无开关：1 有、0 无（眼下只给分叉合并条的边框用） */
    | { key: 'border'; label: string; type: 'bool'; def: number }
    | { key: 'fontFamily'; label: string; type: 'font'; def: string }
    | { key: 'dash'; label: string; type: 'dash'; def: 'solid' | 'dashed' | 'dotted' }
    | { key: 'shadowColor'; label: string; type: 'color'; def: string }
    | { key: 'shadowDir'; label: string; type: 'shadowDir'; def: string }
    | { key: 'shadowGap'; label: string; type: 'number'; def: number; min: number; max: number; step: number; unit: 'px' }
    | { key: 'shadowBlur'; label: string; type: 'number'; def: number; min: number; max: number; step: number; unit: 'px' }
    | { key: 'shadowOpacity'; label: string; type: 'number'; def: number; min: number; max: number; step: number; unit: '' };

/** 一种角色：点选时叫什么、开哪些属性；noShadow 的角色不摊阴影五件（光影对圈框线没意义） */
export type RoleDef = { role: string; label: string; props: PropDef[]; noShadow?: boolean };

/** 一份样式的值：角色 → 属性 → 值（只存改过的；读不到就用定义表缺省） */
export type StyleValues = Record<string, Record<string, string | number>>;

/** 「对象」那席的两种面孔：方框（矩形呈现）与图标（结构化顺序图的 BCE 图标） */
export type StyleFacet = 'box' | 'icon';

/** 阴影缺省那五件：每份配置各写一份，不跨图种借 */
export type ShadowDefaults = {
    color: string;
    dir: string;
    gap: number;
    blur: number;
    opacity: number;
};

/** @param s 这套图的阴影缺省 @returns 每个角色都会摊上的阴影五件（bg 与 noShadow 的角色由装配时跳过） */
export function shadowProps(s: ShadowDefaults): PropDef[] {
    return [
        { key: 'shadowColor', label: '阴影颜色', type: 'color', def: s.color },
        { key: 'shadowDir', label: '阴影方向', type: 'shadowDir', def: s.dir },
        { key: 'shadowGap', label: '偏移距离', type: 'number', def: s.gap, min: 0, max: 20, step: 1, unit: 'px' },
        { key: 'shadowBlur', label: '模糊半径', type: 'number', def: s.blur, min: 0, max: 40, step: 1, unit: 'px' },
        { key: 'shadowOpacity', label: '不透明度', type: 'number', def: s.opacity, min: 0, max: 1, step: 0.05, unit: '' },
    ];
}

/** @param color 文字色 @param size 字号 @param family 字体 @param min 最小字号 @param max 最大字号
 *  @returns 一组文字属性（每份配置各写一份值） */
export function textProps(color: string, size: number, family: string, min = 8, max = 40): PropDef[] {
    return [
        { key: 'color', label: '颜色', type: 'color', def: color },
        { key: 'fontSize', label: '字号', type: 'number', def: size, min, max, step: 1, unit: 'px' },
        { key: 'fontFamily', label: '字体', type: 'font', def: family },
    ];
}

/** @param def 线色 @param width 线宽 @returns 关系/连线共用的一组（各自的缺省自己给） */
export function lineProps(def: string, width = 1): PropDef[] {
    return [
        { key: 'stroke', label: '线色', type: 'color', def },
        { key: 'strokeWidth', label: '线宽', type: 'number', def: width, min: 0.2, max: 6, step: 0.1, unit: 'px' },
        { key: 'dash', label: '线型', type: 'dash', def: 'solid' },
    ];
}

/**
 * 填充那五件：起色 + 渐变方式 + 角度 + 半径 + 终色。缺省照该图种引擎现下的画法抄——
 * 原生渐变的角色连方式带终色一起写上，面板摆的就是样例图真实的那笔
 * @param def 起色 @param label 标签 @param dir 渐变方式 @param to 终色（缺省同起色）
 * @returns 填充那五件
 */
export function gradFill(def: string, label = '填充', dir: GradMode = 'none', to = def): PropDef[] {
    return [
        { key: 'fill', label, type: 'color', def },
        { key: 'fillDir', label: '渐变方式', type: 'gradDir', def: dir },
        { key: 'fillDeg', label: '角度', type: 'number', def: 90, min: 0, max: 360, step: 1, unit: '°' },
        { key: 'fillRadius', label: '渐变半径', type: 'number', def: 0.5, min: 0.05, max: 1.5, step: 0.05, unit: '' },
        { key: 'fill2', label: '渐变终色', type: 'color', def: to },
    ];
}

/** 一枚渐变的两色与 id：每份图种各起各的 id，互不借用 */
export type GradientSpec = { id: string; from: string; to: string };

/** @param g 两色与 id @returns 左上 → 右下的线性渐变 markup */
export function linearGradientDef(g: GradientSpec): string {
    return `<linearGradient id="${g.id}" x1="0" y1="0" x2="1" y2="1">`
        + `<stop offset="0" stop-color="${g.from}"/><stop offset="1" stop-color="${g.to}"/></linearGradient>`;
}

/** @param g 两色与 id @returns 圆心 → 外缘的径向渐变 markup */
export function radialGradientDef(g: GradientSpec): string {
    return `<radialGradient id="${g.id}" cx="50%" cy="50%" r="50%">`
        + `<stop offset="0" stop-color="${g.from}"/><stop offset="1" stop-color="${g.to}"/></radialGradient>`;
}

/** 一份图种自己的样式配置：默认配置 + 用户当前自定义 */
export type DiagramStyleConfig = {
    kind: string;
    /** 默认配置：这个图种本来画的那身色号/字体/线宽（渲染器直接引的那几样） */
    native: Readonly<Record<string, unknown>>;
    /** 用户可调的角色表；每条属性的 def 就是这张图的默认值 */
    roles: RoleDef[];
    /** 默认配置摊平：角色 → 属性 → 缺省 */
    defaults: StyleValues;
    /**
     * 用户当前自定义样式叠在默认配置上（只合这一张图自己的两份）
     * @param custom 用户改过的值（来自 styleStore 按图种存取的那份）
     * @returns 此刻的完整样式
     */
    effective(custom: StyleValues): StyleValues;
};

/**
 * 装配一份图种配置：角色表摊出默认值，阴影五件统一摊进每个角色（画布背景与 noShadow 的角色除外）
 * @param input 图种、角色表、原生颜料、阴影缺省
 * @returns 这份图的样式配置
 */
export function defineDiagramStyle(input: {
    kind: string;
    roles: RoleDef[];
    native: Readonly<Record<string, unknown>>;
    shadow: ShadowDefaults;
}): DiagramStyleConfig {
    const shadows = shadowProps(input.shadow);
    const roles = input.roles.map(role => role.role === 'bg' || role.noShadow
        ? role
        : { ...role, props: [...role.props, ...shadows] });
    const defaults: StyleValues = {};
    for (const role of roles) {
        const values: Record<string, string | number> = {};
        for (const prop of role.props) values[prop.key] = prop.def;
        defaults[role.role] = values;
    }
    return {
        kind: input.kind,
        native: input.native,
        roles,
        defaults,
        effective(custom) {
            const out: StyleValues = {};
            for (const role of new Set([...Object.keys(defaults), ...Object.keys(custom)]))
                out[role] = { ...defaults[role], ...custom[role] };
            return out;
        },
    };
}
