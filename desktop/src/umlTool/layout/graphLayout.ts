/*
 * 节点—连线的力导向布局：输入端是各节点的盒与连线，输出端是左上角坐标。
 * 这一支原来从旧版渲染产物里抠坐标，现在形状与标签都由自家渲染器先量好，
 * 这里只做布局——用例图的力导向档与 ER 图的骨架共用这一份。
 *
 * 几道工序：elk 按好几档算法/种子算摆法 → 按病灶（压框/交叉/相叠）与版心挑一档 →
 * 用例图折枝、ER 属性上环 → 连通块打包收紧 → 给出整份坐标。
 */

/* 类型走包根（types 指向 lib/main），运行时走 bundled 那个假 worker 的整包——两个入口不是同一条路 */
import type { ELK } from 'elkjs';
import { ER_HALO, STRESS_LAYOUT } from '../constants.ts';

/** 一个点 */
type P = { x: number; y: number };

/** 一个矩形（左上角 + 宽高） */
export type Rect = { x: number; y: number; w: number; h: number };

/** 一处摆法：节点名 → 它占的矩形 */
export type Placement = Map<string, Rect>;

/** 交给布局的节点盒：名字与尺寸；actor 是用例图的参与者，attr 是 ER 图的属性 */
export type NodeBox = { name: string; w: number; h: number; actor?: boolean; attr?: boolean };

/** 一根边：两头名字，外加「线上要放下标签所需的长度」——不带标签的边是 0 */
export type Edge = { from: string; to: string; min: number };

/** @param a 线段起点 @param b 线段终点 @param box 矩形
 *  @returns 线段是否穿过矩形**内部**（端点贴边不算）：Liang-Barsky 裁出来的区间还有长度才算 */
function pierces(a: P, b: P, box: Rect): boolean {
    let t0 = 0, t1 = 1;
    const dx = b.x - a.x, dy = b.y - a.y;
    for (const [p, q] of [[-dx, a.x - box.x], [dx, box.x + box.w - a.x], [-dy, a.y - box.y], [dy, box.y + box.h - a.y]] as const) {
        if (p === 0) { if (q < 0) return false; continue; }
        const t = q / p;
        if (p < 0) { if (t > t1) return false; if (t > t0) t0 = t; }
        else { if (t < t0) return false; if (t < t1) t1 = t; }
    }
    return t1 - t0 > 1e-6;
}

/** @param a1 线段一 @param a2 线段一 @param b1 线段二 @param b2 线段二
 *  @returns 是否真正相交：共端点的两条线（同一节点的两根连线）与搭在端点上的都不算 */
function crosses(a1: P, a2: P, b1: P, b2: P): boolean {
    const side = (p: P, q: P, r: P) => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));
    const s1 = side(a1, a2, b1), s2 = side(a1, a2, b2), s3 = side(b1, b2, a1), s4 = side(b1, b2, a2);
    return s1 !== 0 && s2 !== 0 && s3 !== 0 && s4 !== 0 && s1 !== s2 && s3 !== s4;
}

/** @param a 矩形一 @param b 矩形二 @returns 是否真叠在一起（差半像素不算） */
function overlaps(a: Rect, b: Rect): boolean {
    return Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 0.5
        && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 0.5;
}

/**
 * 一处摆法有多糟：三项加权的病灶数——线穿过别的框（最难看，×100）、两根线真交叉（×4）、框相叠（×1）
 * @param placed 一处摆法
 * @param edges 全部边
 * @returns 病灶分；0 就是干净
 */
function faults(placed: Placement, edges: readonly { from: string; to: string }[]): number {
    const centerOf = (name: string): P | null => {
        const box = placed.get(name);
        return box ? { x: box.x + box.w / 2, y: box.y + box.h / 2 } : null;
    };
    let press = 0;
    for (const e of edges) {
        const a = centerOf(e.from), b = centerOf(e.to);
        if (!a || !b) continue;
        for (const [name, box] of placed)
            if (name !== e.from && name !== e.to && pierces(a, b, box)) press++;
    }

    let cross = 0;
    for (let i = 0; i < edges.length; i++)
        for (let j = i + 1; j < edges.length; j++) {
            const e = edges[i]!, f = edges[j]!;
            const [a1, a2, b1, b2] = [centerOf(e.from), centerOf(e.to), centerOf(f.from), centerOf(f.to)];
            if (a1 && a2 && b1 && b2 && crosses(a1, a2, b1, b2)) cross++;
        }

    const boxes = [...placed.values()];
    let stack = 0;
    for (let i = 0; i < boxes.length; i++)
        for (let j = i + 1; j < boxes.length; j++)
            if (overlaps(boxes[i]!, boxes[j]!)) stack++;
    return press * 100 + cross * 4 + stack;
}

/** elk 实例的懒加载：1.6MB 的独立 chunk（首图多付一次加载；CSP 同源放行） */
let elkPromise: Promise<ELK> | null = null;

/** @returns 初始化完毕的 elk（浏览器里是内联假 worker，跑主线程）；类图那支（classElkLayout）也共用这一份 */
export function loadElk(): Promise<ELK> {
    elkPromise ??= import('elkjs/lib/elk.bundled.js').then(mod => new mod.default());
    return elkPromise;
}

/**
 * 一档布局密度：期望边长 = 最宽节点的盒 × spread；halo 是「属性上环」档（只 ER 用）——
 * 属性不进 stress，骨架排完贴主人环上补位；labelMin 管「带标线要不要按标签宽保底长度」
 * （用例图要，ER 的端标只一个字符、不要）
 */
export type LayoutDensity = { spread: number; halo?: boolean; labelMin: boolean };

/** 用例图那档：spread 沿用 STRESS_LAYOUT.spread，带标线保底 */
export const USECASE_DENSITY: LayoutDensity = { spread: STRESS_LAYOUT.spread, labelMin: true };

/** ER 那档：骨架小、属性不上力导向，带标线不设保底（期望边长比用例图紧一档） */
export const ER_DENSITY: LayoutDensity = { spread: 1.0, halo: true, labelMin: false };

/**
 * 属性上环（ER 的 halo 档收尾）：骨架排完，每颗属性贴着自己的主人摆在**随主人身形的
 * 椭圆环**上——环半径两个底线取大：主从不叠（主半边 + 属性半边 + 空档）、兄弟不叠
 * （竖向间隔 ≥ 属性高）；起始角在 steps 档候选里挑离骨架邻居方向最远的，属性不站到
 * 关系线的走廊上
 * @param nodes 全部节点（骨架盒在 placed 里，属性盒只取尺寸）
 * @param edges 全部边
 * @param placed elk 排好的骨架摆法
 * @returns 补上属性位置的整份摆法
 */
function ringAttrs(nodes: readonly NodeBox[], edges: readonly Edge[], placed: Placement): Placement {
    const out = new Map(placed);
    const centerOf = (name: string): P | null => {
        const box = out.get(name);
        return box ? { x: box.x + box.w / 2, y: box.y + box.h / 2 } : null;
    };
    /* 第一步：每颗属性认主人（它的边全无标，另一端就是），主人名下按声明顺序上环 */
    const ringOf = new Map<string, string[]>();
    for (const n of nodes) {
        if (!n.attr) continue;
        const mine = edges.find(e => e.from === n.name || e.to === n.name);
        if (!mine) continue;
        const master = mine.from === n.name ? mine.to : mine.from;
        if (out.has(master)) ringOf.set(master, [...(ringOf.get(master) ?? []), n.name]);
    }
    /* 第二步：逐主人摆环 */
    for (const [master, ring] of ringOf) {
        const m = out.get(master)!;
        const mc = { x: m.x + m.w / 2, y: m.y + m.h / 2 };
        const boxOfAttr = (name: string) => nodes.find(n => n.name === name)!;
        const widest = Math.max(...ring.map(name => boxOfAttr(name).w));
        const tallest = Math.max(...ring.map(name => boxOfAttr(name).h));
        const step = 2 * Math.PI / ring.length;
        const ringR = {
            x: m.w / 2 + widest / 2 + ER_HALO.gap,
            y: Math.max(m.h / 2 + tallest / 2 + ER_HALO.gap, ring.length > 1 ? (tallest + ER_HALO.pad) / (2 * Math.sin(Math.PI / ring.length)) : 0),
        };
        /* 骨架邻居占着哪些方向：属性让开这些角度 */
        const occupied = edges
            .filter(e => e.min > 0 && (e.from === master || e.to === master))
            .map(e => centerOf(e.from === master ? e.to : e.from))
            .filter((c): c is P => !!c)
            .map(c => Math.atan2(c.y - mc.y, c.x - mc.x));
        let best = 0, bestClear = -1;
        for (let s = 0; s < ER_HALO.steps; s++) {
            const start = s * 2 * Math.PI / ER_HALO.steps;
            let clear = Infinity;
            for (let k = 0; k < ring.length; k++) {
                const ang = start + k * step;
                for (const occ of occupied) {
                    let d = Math.abs(ang - occ) % (2 * Math.PI);
                    if (d > Math.PI) d = 2 * Math.PI - d;
                    clear = Math.min(clear, d);
                }
            }
            if (clear > bestClear) { bestClear = clear; best = start; }
        }
        /* 第三步：这一环落位——椭圆环先给个底，落在「主从两盒任一轴都还没分离」的区间里
           时（对角方向椭圆会切进主人的角）沿射线推出去，推到任一轴分开为止 */
        for (const [i, name] of ring.entries()) {
            const n = boxOfAttr(name);
            const ang = best + i * step;
            let dx = ringR.x * Math.cos(ang), dy = ringR.y * Math.sin(ang);
            const limX = (m.w + n.w) / 2 + ER_HALO.gap, limY = (m.h + n.h) / 2 + ER_HALO.gap;
            if (Math.abs(dx) < limX && Math.abs(dy) < limY) {
                const t = Math.min(Math.abs(dx) > 1e-6 ? limX / Math.abs(dx) : Infinity, Math.abs(dy) > 1e-6 ? limY / Math.abs(dy) : Infinity);
                dx *= t; dy *= t;
            }
            out.set(name, { x: mc.x + dx - n.w / 2, y: mc.y + dy - n.h / 2, w: n.w, h: n.h });
        }
    }
    return out;
}

/** 候选算法：stress 之外再试的两种——layered 擅长把链铺成层，force 的全局斥力会把长链卷成一团 */
const ALT_LAYOUTS = ['layered', 'force'] as const;

/** 每种候选算法的种子数（stress 那 12 把的老预算不变） */
const ALT_TRIES = 3;

/** 收线工序的步长档：朝邻居重心拉，大步先试、走不动再退小步 */
const TIGHTEN_STEPS = [0.5, 0.25, 0.12, 0.06];

/** 收线工序最多扫几轮（一轮里每颗节点都试一次） */
const TIGHTEN_PASSES = 40;

/** 交给 elk 的算法 */
type LayoutAlgorithm = 'stress' | (typeof ALT_LAYOUTS)[number];

/**
 * 交 elk 排一次：stress 只要「每根边拉多长」，用例之间本是平铺的关联，正好；链太长时
 * 另两档候选把版心折回来——layered 按层铺、层距兜住标签，force 靠斥力把长链卷起来。
 * halo 档（ER）只把骨架（带标线的端点）交给 elk，属性随后在 ringAttrs 里环上贴主人
 * @param nodes 这一片节点与其盒
 * @param edges 这一片边
 * @param seed 本次的随机种子（同一个种子摆法固定，换种子就换一副摆法）
 * @param density 这一档的密度
 * @param algorithm 用哪种算法（缺省 stress）
 * @returns 节点名 → 左上角坐标与盒
 */
async function place(nodes: readonly NodeBox[],
    edges: readonly Edge[], seed: number, density: LayoutDensity,
    algorithm: LayoutAlgorithm = 'stress'): Promise<Placement> {
    const elk = await loadElk();
    const skeleton = density.halo ? nodes.filter(n => !n.attr) : nodes;
    const widest = Math.max(...skeleton.map(n => n.w));
    const want = Math.round(widest * density.spread);
    const sizeOf = new Map(nodes.map(n => [n.name, n]));
    /** @param edge 一根边 @returns 中心距的保守下限：标签要占的长度 + 两头的半径（方向未知，按最长半径算） */
    const needOf = (edge: Edge): number => {
        const a = sizeOf.get(edge.from), b = sizeOf.get(edge.to);
        if (!a || !b) return edge.min;
        return Math.round(edge.min + Math.max(a.w, a.h) / 2 + Math.max(b.w, b.h) / 2);
    };
    const labelNeed = density.labelMin ? Math.max(0, ...edges.filter(e => e.min > 0).map(needOf)) : 0;
    const layoutOptions: Record<string, string> = { 'elk.algorithm': algorithm, 'elk.randomSeed': String(seed) };
    if (algorithm === 'stress') {
        layoutOptions['elk.stress.desiredEdgeLength'] = String(want);
        layoutOptions['elk.stress.iterationLimit'] = String(STRESS_LAYOUT.iterationLimit);
    } else if (algorithm === 'layered') {
        /* 层距兜住最长的带标线，边上贴的 include/extend 才放得下；同层间距够两个盒让开 */
        layoutOptions['elk.direction'] = 'DOWN';
        layoutOptions['elk.layered.spacing.nodeNodeBetweenLayers'] = String(Math.max(want, labelNeed));
        layoutOptions['elk.spacing.nodeNode'] = String(Math.round(want * 0.4));
        layoutOptions['elk.layered.nodePlacement.strategy'] = 'BRANDES_KOEPF';
    } else {
        layoutOptions['elk.spacing.nodeNode'] = String(Math.round(want * 0.5));
    }
    const laid = await elk.layout({
        id: 'catcodeai-uml',   // elk 图 id，内部标识，不参与品牌改名
        layoutOptions,
        children: skeleton.map(n => ({ id: n.name, width: n.w, height: n.h })),
        /* 单根边那个设定**压过**父节点这个全局值（elk 的话是「precedence higher」），不是取大：
           把带标签的边一律写成它的底线，等于把 243 的目标压回 112，全图跟着挤作一团、框都叠上。
           所以只在底线的确高过全局目标时才写它——这时它才真的在抬，别的时候一律不碰。
           这条只有 stress 认，另两档留给选摆法那一步按实际边长把关 */
        edges: (density.halo ? edges.filter(e => e.min > 0) : edges).map((e, i) => ({
            id: `e${i}`, sources: [e.from], targets: [e.to],
            ...(algorithm === 'stress' && density.labelMin && needOf(e) > want
                ? { layoutOptions: { 'elk.stress.desiredEdgeLength': String(needOf(e)) } }
                : {}),
        })),
    });
    const placed = new Map((laid.children ?? []).map(c => [c.id, { x: c.x ?? 0, y: c.y ?? 0, w: c.width ?? 0, h: c.height ?? 0 }]));
    return density.halo ? ringAttrs(nodes, edges, placed) : placed;
}

/** 折枝的候选：整枝绕着泛化父转 ±90°（每 5° 一档，转身不跨到父的另一侧），
    再沿泛化线收到原长的几成——1 是不收；版心差不到半成时挑泛化线短的那档 */
const ARM_FOLD = { span: 90, step: 5, shrink: [1, 0.85, 0.7, 0.55], near: 1.05 };

/** @param placed 一处摆法 @returns 所有盒并集的面积：版心紧不紧就拿它比 */
function extentOf(placed: Placement): number {
    const boxes = [...placed.values()];
    const w = Math.max(...boxes.map(b => b.x + b.w)) - Math.min(...boxes.map(b => b.x));
    const h = Math.max(...boxes.map(b => b.y + b.h)) - Math.min(...boxes.map(b => b.y));
    return w * h;
}

/**
 * 折枝：力导向给每根边都定同一个目标长度，只在**边缘参与者**身上搭着一串用例的「枝」就被
 * 甩到图外（典型：用户←管理员→解锁账号，解锁账号吊在管理员三百像素开外，版心白撑大半屏）。
 * 枝 = 边缘参与者加「只管它一个」的用例们，整枝绕着泛化父转、沿泛化线收，摆进旁边空处：
 * 转角限在 ±90° 内（参与者不翻到父的另一侧），泛化线不短于标签要的那截；病灶不涨，
 * 版心差不多紧的几档里挑泛化线最短的，一档都不如原样就不动
 * @param nodes 全部节点（参与者带 actor 记号）
 * @param placed 选定的摆法
 * @param edges 全部边
 * @returns 折过枝的摆法（其余节点不动）
 */
function foldArms(nodes: readonly NodeBox[], placed: Placement, edges: readonly Edge[]): Placement {
    const neighbors = new Map<string, string[]>();
    for (const e of edges) {
        neighbors.set(e.from, [...(neighbors.get(e.from) ?? []), e.to]);
        neighbors.set(e.to, [...(neighbors.get(e.to) ?? []), e.from]);
    }
    const actorOf = new Set(nodes.filter(n => n.actor).map(n => n.name));
    const base = faults(placed, edges);
    let out = new Map(placed);

    /* 第一步：认枝——参与者牵的用例都只连它一个，朝外就剩一根泛化线，那头还是参与者 */
    for (const name of actorOf) {
        const links = neighbors.get(name) ?? [];
        const sole = links.filter(n => !actorOf.has(n) && (neighbors.get(n) ?? []).every(m => m === name));
        const outside = links.filter(n => !sole.includes(n));
        if (sole.length === 0 || outside.length !== 1 || !actorOf.has(outside[0]!)) continue;
        const hingeBox = placed.get(outside[0]!), anchor = placed.get(name);
        const edge = edges.find(e => (e.from === name || e.to === name) && (e.from === outside[0] || e.to === outside[0]));
        if (!hingeBox || !anchor || !edge) continue;
        const hinge = { x: hingeBox.x + hingeBox.w / 2, y: hingeBox.y + hingeBox.h / 2 };
        const from = { x: anchor.x + anchor.w / 2, y: anchor.y + anchor.h / 2 };
        const dist = Math.hypot(from.x - hinge.x, from.y - hinge.y);
        if (dist === 0) continue;

        /* 第二步：每个转角配几档收拢，整枝刚性平移（枝内边长一根不变），病灶不涨的档都留下 */
        const cands: { area: number; hinge: number; placed: Placement }[] = [];
        for (let deg = -ARM_FOLD.span; deg <= ARM_FOLD.span; deg += ARM_FOLD.step) {
            const rad = deg * Math.PI / 180, cs = Math.cos(rad), sn = Math.sin(rad);
            /** 枝上的点绕泛化父转 deg 度 */
            const turn = (p: P): P => {
                const dx = p.x - hinge.x, dy = p.y - hinge.y;
                return { x: hinge.x + dx * cs - dy * sn, y: hinge.y + dx * sn + dy * cs };
            };
            const turned = turn(from);
            for (const k of ARM_FOLD.shrink) {
                const want = Math.max(dist * k, edge.min), keep = want / dist;
                /* 收拢 = 整枝沿泛化线退一段：演员退到泛化线的 want，用例跟着退同一个位移 */
                const dx = (turned.x - hinge.x) * (keep - 1), dy = (turned.y - hinge.y) * (keep - 1);
                const moved = new Map(out);
                for (const id of [name, ...sole]) {
                    const b = placed.get(id)!;
                    const q = turn({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
                    moved.set(id, { ...b, x: q.x + dx - b.w / 2, y: q.y + dy - b.h / 2 });
                }
                if (faults(moved, edges) > base) continue;
                cands.push({ area: extentOf(moved), hinge: want, placed: moved });
            }
        }
        if (cands.length === 0) continue;

        /* 第三步：版心差不到半成的档里挑泛化线最短的——枝贴得越近越像长在父身上；
           连原样都不如（版心没收窄）就不动这一枝 */
        const tight = Math.min(...cands.map(c => c.area));
        const pick = cands
            .filter(c => c.area <= tight * ARM_FOLD.near)
            .reduce((a, b) => (b.hinge < a.hinge || (b.hinge === a.hinge && b.area < a.area) ? b : a));
        if (pick.area < extentOf(out)) out = pick.placed;
    }
    return out;
}

/** 连通块打包的三个旋钮：块间净空、空白栅格的边长、评分里长宽比的目标 */
const PACK = { gap: 60, cell: 16, aspect: 1.5 };

/** 四连通的四个方向（空白分量扫描用，别每格现造数组） */
const NEAR = [[-1, 0], [1, 0], [0, -1], [0, 1]] as const;

/** 一个连通块：节点盒与连线端点已平移到块自身原点，打包从此只动整体位移 */
type Block = {
    id: number;
    names: string[];
    boxes: Rect[];
    links: { a: P; b: P }[];
    bbox: Rect;
    area: number;
    origin: P;
};

/**
 * 第一步：切连通块——并查集扫一遍边，没边的孤立节点各自成块；块内节点盒归零到左上角，
 * 记下外接盒与面积
 * @param placed 力导向排好的摆法
 * @param edges 全部边
 * @returns 连通块（外接面积从大到小，同面积节点多的在前）
 */
function blocksOf(placed: Placement, edges: readonly Edge[]): Block[] {
    const index = new Map([...placed.keys()].map((name, i) => [name, i] as const));
    const root = new Uint32Array(index.size);
    for (let i = 0; i < root.length; i++) root[i] = i;
    /** @param i 节点序号 @returns 集合的根（顺手把路径压平） */
    const find = (i: number): number => {
        while (root[i] !== i) {
            root[i] = root[root[i]!]!;
            i = root[i]!;
        }
        return i;
    };
    for (const e of edges) {
        const a = index.get(e.from), b = index.get(e.to);
        if (a !== undefined && b !== undefined) root[find(a)] = find(b);
    }

    const groups = new Map<number, string[]>();
    for (const [name, i] of index) {
        const key = find(i);
        groups.set(key, [...(groups.get(key) ?? []), name]);
    }

    const blocks: Block[] = [];
    for (const [id, names] of groups) {
        const boxes = names.map(name => placed.get(name)!);
        const x0 = Math.min(...boxes.map(b => b.x)), y0 = Math.min(...boxes.map(b => b.y));
        const x1 = Math.max(...boxes.map(b => b.x + b.w)), y1 = Math.max(...boxes.map(b => b.y + b.h));
        const bbox = { x: 0, y: 0, w: x1 - x0, h: y1 - y0 };
        /* 连线端点按块自身原点量：块内线一根不动，后面只查「别块的盒有没有压在线上」 */
        const centers = new Map(names.map((name, i) => [name, {
            x: boxes[i]!.x + boxes[i]!.w / 2 - x0,
            y: boxes[i]!.y + boxes[i]!.h / 2 - y0,
        }]));
        const links = edges
            .filter(e => centers.has(e.from) && centers.has(e.to))
            .map(e => ({ a: centers.get(e.from)!, b: centers.get(e.to)! }));
        blocks.push({
            id,
            names,
            boxes: boxes.map(b => ({ ...b, x: b.x - x0, y: b.y - y0 })),
            links,
            bbox,
            area: bbox.w * bbox.h,
            origin: { x: x0, y: y0 },
        });
    }
    return blocks.sort((a, b) => b.area - a.area || b.names.length - a.names.length);
}

/** @param block 连通块 @param at 块原点要落的点 @returns 整块平移到 at 的副本 */
function shiftBlock(block: Block, at: P): Block {
    /** @param p 块内一点 @returns 平移后的点 */
    const move = (p: P): P => ({ x: p.x + at.x, y: p.y + at.y });
    return {
        ...block,
        boxes: block.boxes.map(b => ({ ...b, x: b.x + at.x, y: b.y + at.y })),
        links: block.links.map(l => ({ a: move(l.a), b: move(l.b) })),
        bbox: { ...block.bbox, x: block.bbox.x + at.x, y: block.bbox.y + at.y },
    };
}

/** @param blocks 已放块 @returns 所有节点盒的并集外接矩形 */
function unionOf(blocks: readonly Block[]): Rect {
    const boxes = blocks.flatMap(b => b.boxes);
    const x0 = Math.min(...boxes.map(b => b.x)), y0 = Math.min(...boxes.map(b => b.y));
    const x1 = Math.max(...boxes.map(b => b.x + b.w)), y1 = Math.max(...boxes.map(b => b.y + b.h));
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/**
 * 第二步：这个落点干不干净——盒与盒在某一轴上让出 gap 才算分开，连线也不许穿过别块的脸。
 * 用精确盒不用凸包：星形块的空当正好能让别的块咬进去
 * @param block 待放块（局部坐标） @param at 块原点落点 @param settled 已放块
 * @returns 一格不碰、一线不压为 true
 */
function freeAt(block: Block, at: P, settled: readonly Block[]): boolean {
    const moved = block.boxes.map(b => ({ ...b, x: b.x + at.x, y: b.y + at.y }));
    for (const box of moved)
        for (const other of settled)
            for (const q of other.boxes)
                if (!(box.x + box.w + PACK.gap <= q.x || q.x + q.w + PACK.gap <= box.x
                    || box.y + box.h + PACK.gap <= q.y || q.y + q.h + PACK.gap <= box.y)) return false;

    /* 两头的线都查：新块的线压到已放块上、已放块的线压到新块上，都算不干净 */
    for (const link of block.links) {
        const a = { x: link.a.x + at.x, y: link.a.y + at.y }, b = { x: link.b.x + at.x, y: link.b.y + at.y };
        for (const other of settled)
            for (const q of other.boxes)
                if (pierces(a, b, q)) return false;
    }
    for (const other of settled)
        for (const link of other.links)
            for (const box of moved)
                if (pierces(link.a, link.b, box)) return false;
    return true;
}

/**
 * 第三步：这一步落下去要多大版心——面积为主，其次周长，最后是离目标长宽比多远
 * @param settled 已放块 @param block 待放块 @param at 块原点落点
 * @returns 按字典序比较的三元组
 */
function unionScore(settled: readonly Block[], block: Block, at: P): [number, number, number] {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const cover = (r: Rect): void => {
        x0 = Math.min(x0, r.x); y0 = Math.min(y0, r.y);
        x1 = Math.max(x1, r.x + r.w); y1 = Math.max(y1, r.y + r.h);
    };
    for (const other of settled) for (const r of other.boxes) cover(r);
    for (const r of block.boxes) cover({ ...r, x: r.x + at.x, y: r.y + at.y });
    const w = x1 - x0, h = y1 - y0;
    return [w * h, w + h, Math.abs(Math.max(w, h) / Math.max(1, Math.min(w, h)) - PACK.aspect)];
}

/** @param a 三元组 @param b 三元组 @returns a 是否按字典序更小 */
function less(a: readonly number[], b: readonly number[]): boolean {
    for (let i = 0; i < a.length; i++)
        if (a[i] !== b[i]) return a[i]! < b[i]!;
    return false;
}

/**
 * 第四步：量每一处空白——已放块的精确盒按 cell 栅格化，空格做四连通分量，
 * 每个分量给面积与外接矩形。块与块之间的缝、块内部凹槽露出的空处都算
 * @param boxes 已放块的全部节点盒（绝对坐标）
 * @param cell 栅格边长
 * @returns 每处空白的矩形与面积（面积从大到小）
 */
function measureGaps(boxes: readonly Rect[], cell: number): { rect: Rect; area: number }[] {
    if (boxes.length === 0) return [];
    const x0 = Math.min(...boxes.map(b => b.x)), y0 = Math.min(...boxes.map(b => b.y));
    const x1 = Math.max(...boxes.map(b => b.x + b.w)), y1 = Math.max(...boxes.map(b => b.y + b.h));
    const cols = Math.max(1, Math.ceil((x1 - x0) / cell)), rows = Math.max(1, Math.ceil((y1 - y0) / cell));
    const used = new Uint8Array(cols * rows);
    for (const b of boxes) {
        const c0 = Math.max(0, Math.floor((b.x - x0) / cell));
        const c1 = Math.min(cols - 1, Math.floor((b.x + b.w - x0) / cell));
        const r0 = Math.max(0, Math.floor((b.y - y0) / cell));
        const r1 = Math.min(rows - 1, Math.floor((b.y + b.h - y0) / cell));
        for (let r = r0; r <= r1; r++) used.fill(1, r * cols + c0, r * cols + c1 + 1);
    }

    const seen = new Uint8Array(cols * rows);
    const gaps: { rect: Rect; area: number }[] = [];
    for (let start = 0; start < used.length; start++) {
        if (used[start] !== 0 || seen[start] !== 0) continue;
        const stack = [start];
        seen[start] = 1;
        let count = 0, c0 = cols, c1 = -1, r0 = rows, r1 = -1;
        while (stack.length > 0) {
            const at = stack.pop()!;
            const r = Math.floor(at / cols), c = at % cols;
            count++;
            c0 = Math.min(c0, c); c1 = Math.max(c1, c);
            r0 = Math.min(r0, r); r1 = Math.max(r1, r);
            for (const [dr, dc] of NEAR) {
                const nr = r + dr, nc = c + dc;
                if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
                const next = nr * cols + nc;
                if (used[next] !== 0 || seen[next] !== 0) continue;
                seen[next] = 1;
                stack.push(next);
            }
        }
        gaps.push({
            rect: { x: x0 + c0 * cell, y: y0 + r0 * cell, w: (c1 - c0 + 1) * cell, h: (r1 - r0 + 1) * cell },
            area: count * cell * cell,
        });
    }
    return gaps.sort((a, b) => b.area - a.area);
}

/**
 * 第五步：候选落点——贴着每个已放块的四边（各配一档居中）、贴着每颗已放节点的四边
 * （星形块的空当只有这一层探得到）、贴并集四边、每个容得下的空白左下角
 * @param block 待放块 @param settled 已放块
 * @returns 逐个候选（惰性：空白那一拨按需才量）
 */
function* seatsFor(block: Block, settled: readonly Block[]): Generator<P> {
    const w = block.bbox.w, h = block.bbox.h;
    for (const other of settled) {
        const b = other.bbox;
        yield { x: b.x + b.w + PACK.gap, y: b.y };
        yield { x: b.x - w - PACK.gap, y: b.y };
        yield { x: b.x, y: b.y + b.h + PACK.gap };
        yield { x: b.x, y: b.y - h - PACK.gap };
        yield { x: b.x + b.w + PACK.gap, y: b.y + (b.h - h) / 2 };
        yield { x: b.x - w - PACK.gap, y: b.y + (b.h - h) / 2 };
        yield { x: b.x + (b.w - w) / 2, y: b.y + b.h + PACK.gap };
        yield { x: b.x + (b.w - w) / 2, y: b.y - h - PACK.gap };
    }

    for (const other of settled)
        for (const q of other.boxes) {
            yield { x: q.x - w - PACK.gap, y: q.y };
            yield { x: q.x + q.w + PACK.gap, y: q.y };
            yield { x: q.x, y: q.y - h - PACK.gap };
            yield { x: q.x, y: q.y + q.h + PACK.gap };
            yield { x: q.x + (q.w - w) / 2, y: q.y + q.h + PACK.gap };
            yield { x: q.x + (q.w - w) / 2, y: q.y - h - PACK.gap };
            yield { x: q.x + q.w + PACK.gap, y: q.y + (q.h - h) / 2 };
            yield { x: q.x - w - PACK.gap, y: q.y + (q.h - h) / 2 };
        }

    const u = unionOf(settled);
    yield { x: u.x + u.w + PACK.gap, y: u.y };
    yield { x: u.x - w - PACK.gap, y: u.y };
    yield { x: u.x, y: u.y + u.h + PACK.gap };
    yield { x: u.x, y: u.y - h - PACK.gap };

    for (const gap of measureGaps(settled.flatMap(b => b.boxes), PACK.cell)) {
        if (gap.rect.w < w || gap.rect.h < h) continue;
        yield { x: gap.rect.x, y: gap.rect.y };
    }
}

/**
 * 第六步：给一块挑落点——候选里挑并集最小的；一个都不干净就退到并集右侧（那里必然空）
 * @param block 待放块 @param settled 已放块
 * @returns 块原点的落点
 */
function bestSeat(block: Block, settled: readonly Block[]): P {
    if (settled.length === 0) return { x: 0, y: 0 };
    let best: P | null = null, bestScore: [number, number, number] | null = null;
    for (const at of seatsFor(block, settled)) {
        if (!freeAt(block, at, settled)) continue;
        const score = unionScore(settled, block, at);
        if (bestScore === null || less(score, bestScore)) { best = at; bestScore = score; }
    }
    if (best !== null) return best;
    const u = unionOf(settled);
    return { x: u.x + u.w + PACK.gap, y: u.y };
}

/**
 * 第七步：连通块打包——按外接面积从大到小一块块落位，只平移整块。连通块之间本就没有边，
 * 块内相对位置一根不动，打包不改任何一条连线的长度；落完写回节点坐标，版心由 viewBoxOf 收紧
 * @param placed 已折过枝的摆法 @param edges 全部边
 * @returns 块整体挪过位的摆法（只有一块时原样返回）
 */
function packBlocks(placed: Placement, edges: readonly Edge[]): Placement {
    const blocks = blocksOf(placed, edges);
    if (blocks.length < 2) return placed;

    const settled: Block[] = [];
    const seats = new Map<number, P>();
    for (const block of blocks) {
        const at = bestSeat(block, settled);
        seats.set(block.id, at);
        settled.push(shiftBlock(block, at));
    }

    const out = new Map(placed);
    for (const block of blocks) {
        const at = seats.get(block.id)!;
        const dx = at.x - block.origin.x, dy = at.y - block.origin.y;
        for (const name of block.names) {
            const box = placed.get(name)!;
            out.set(name, { ...box, x: box.x + dx, y: box.y + dy });
        }
    }
    return out;
}

/** @param placed 选定的摆法 @returns 版心：所有盒的并集四周各留 STRESS_LAYOUT.margin */
export function viewBoxOf(placed: Placement): Rect {
    const boxes = [...placed.values()];
    const x0 = Math.min(...boxes.map(b => b.x)), y0 = Math.min(...boxes.map(b => b.y));
    const x1 = Math.max(...boxes.map(b => b.x + b.w)), y1 = Math.max(...boxes.map(b => b.y + b.h));
    const m = STRESS_LAYOUT.margin;
    return { x: x0 - m, y: y0 - m, w: x1 - x0 + 2 * m, h: y1 - y0 + 2 * m };
}

/**
 * 带标线的可见段至少要多长：中心距里先扣掉两端盒沿连线方向的半径，剩下的才是看得见的那段。
 * 只拿中心距跟标签宽比不够——边看着够长，标签两头仍会缩进两端的椭圆里
 * @param a 一端盒 @param b 另一端盒 @param room 标签在可见线上要占的长度（含两侧空档）
 * @returns 中心距下限
 */
function centerRoom(a: Rect, b: Rect, room: number): number {
    const dx = b.x + b.w / 2 - (a.x + a.w / 2), dy = b.y + b.h / 2 - (a.y + a.h / 2);
    const len = Math.hypot(dx, dy);
    if (len === 0) return room;
    const ux = dx / len, uy = dy / len;
    /** @param box 盒 @returns 盒的内切椭圆沿连线方向的半径 */
    const radial = (box: Rect): number => 1 / Math.sqrt((ux / (box.w / 2)) ** 2 + (uy / (box.h / 2)) ** 2);
    return room + radial(a) + radial(b);
}

/** @param a 一端盒 @param b 另一端盒 @param edge 这根边 @param minLen 所有连线的最短中心距 @returns 这根边的中心距下限 */
function lowerOf(a: Rect, b: Rect, edge: Edge, minLen: number): number {
    return edge.min > 0 ? Math.max(minLen, centerRoom(a, b, edge.min)) : minLen;
}

/**
 * 短于最短长度的连线处数：用例图所有连接线都要够到布局定下的最短中心距（最宽盒 × 密度），
 * 带标线还要把标签的可见段留出来
 * @param placed 一处摆法 @param edges 这一片的边 @param minLen 最短中心距
 * @returns 短边处数
 */
function shortOf(placed: Placement, edges: readonly Edge[], minLen: number): number {
    return edges.filter(edge => {
        const a = placed.get(edge.from), b = placed.get(edge.to);
        if (!a || !b) return false;
        const dx = a.x + a.w / 2 - (b.x + b.w / 2), dy = a.y + a.h / 2 - (b.y + b.h / 2);
        return Math.hypot(dx, dy) < lowerOf(a, b, edge, minLen);
    }).length;
}

/**
 * 约束收线：每颗节点朝邻居重心拉，边越短越好；压框、压线、交叉、短于最短长度一条都不许新增。
 * 只一颗一颗地动，整轮走不动就停——起点必须是干净摆法，有病灶的原样退回
 * @param placed 选中的摆法（就地收） @param edges 这一片的边 @param minLen 所有连线的最短中心距
 * @returns 无
 */
function tighten(placed: Placement, edges: readonly Edge[], minLen: number): void {
    const names = [...placed.keys()];
    if (names.length < 3 || edges.length < 2) return;
    if (faults(placed, edges) > 0 || shortOf(placed, edges, minLen) > 0) return;

    const incident = new Map(names.map(name => [name, [] as number[]]));
    edges.forEach((edge, i) => { incident.get(edge.from)?.push(i); incident.get(edge.to)?.push(i); });
    /** @param name 节点名 @returns 当前盒的中心（挪过之后现算） */
    const centerOf = (name: string): P => {
        const box = placed.get(name)!;
        return { x: box.x + box.w / 2, y: box.y + box.h / 2 };
    };
    /** @param edge 一根边 @returns 两端中心距 */
    const lengthOf = (edge: Edge): number => {
        const a = centerOf(edge.from), b = centerOf(edge.to);
        return Math.hypot(a.x - b.x, a.y - b.y);
    };
    const lengths = edges.map(lengthOf);
    let total = lengths.reduce((s, len) => s + len, 0);

    /** @param name 节点名 @param box 挪到的盒 @returns 这一挪会不会新添病灶 */
    const cleanAt = (name: string, box: Rect): boolean => {
        for (const [other, peer] of placed) if (other !== name && overlaps(box, peer)) return false;
        /* 动过的边：不许短于下限、不许穿别人的盒、不许与没动的边交叉 */
        for (const i of incident.get(name)!) {
            const edge = edges[i]!;
            const fromBox = edge.from === name ? box : placed.get(edge.from)!;
            const toBox = edge.to === name ? box : placed.get(edge.to)!;
            const a = { x: fromBox.x + fromBox.w / 2, y: fromBox.y + fromBox.h / 2 };
            const b = { x: toBox.x + toBox.w / 2, y: toBox.y + toBox.h / 2 };
            if (Math.hypot(a.x - b.x, a.y - b.y) < lowerOf(fromBox, toBox, edge, minLen)) return false;
            for (const [other, peer] of placed)
                if (other !== edge.from && other !== edge.to && pierces(a, b, peer)) return false;
            for (let j = 0; j < edges.length; j++) {
                const peer = edges[j]!;
                if (j === i || peer.from === name || peer.to === name) continue;
                if (crosses(a, b, centerOf(peer.from), centerOf(peer.to))) return false;
            }
        }
        /* 没动的边：不许穿过这颗刚挪过来的盒 */
        for (let i = 0; i < edges.length; i++) {
            if (incident.get(name)!.includes(i)) continue;
            const edge = edges[i]!;
            if (pierces(centerOf(edge.from), centerOf(edge.to), box)) return false;
        }
        return true;
    };

    for (let pass = 0; pass < TIGHTEN_PASSES; pass++) {
        let moved = false;
        for (const name of names) {
            const box = placed.get(name)!;
            const near = new Set<string>();
            for (const i of incident.get(name)!) {
                const edge = edges[i]!;
                near.add(edge.from === name ? edge.to : edge.from);
            }
            if (near.size === 0) continue;
            const target = [...near].reduce((s, other) => {
                const at = centerOf(other);
                return { x: s.x + at.x / near.size, y: s.y + at.y / near.size };
            }, { x: 0, y: 0 });
            const from = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
            const old = { x: box.x, y: box.y };
            for (const step of TIGHTEN_STEPS) {
                box.x = from.x + (target.x - from.x) * step - box.w / 2;
                box.y = from.y + (target.y - from.y) * step - box.h / 2;
                const next = incident.get(name)!.reduce((s, i) => s + lengthOf(edges[i]!) - lengths[i]!, total);
                if (next < total - 0.5 && cleanAt(name, box)) {
                    for (const i of incident.get(name)!) lengths[i] = lengthOf(edges[i]!);
                    total = next;
                    moved = true;
                    break;
                }
                box.x = old.x;
                box.y = old.y;
            }
        }
        if (!moved) break;
    }
}

/**
 * 这一片摆得多好：先比病灶（压框、压线、相叠、短于最短长度），再比长宽比，最后比面积
 * @param placed 一处摆法 @param edges 这一片的边 @param minLen 最短中心距 @param checkLen 要不要查最短长度
 * @returns 排序键（字典序小的更优）
 */
function rankOf(placed: Placement, edges: readonly Edge[], minLen: number, checkLen: boolean): number[] {
    const view = viewBoxOf(placed);
    const aspect = Math.max(view.w, view.h) / Math.max(1, Math.min(view.w, view.h));
    return [faults(placed, edges) + (checkLen ? shortOf(placed, edges, minLen) * 100 : 0), aspect, view.w * view.h];
}

/**
 * 按边把节点分成连通分量：候选算法一片一片地比——长链那片折成方的，密的那片继续用 stress
 * @param nodes 全部节点 @param edges 全部边
 * @returns 每片的节点与边（孤立节点各自成一片）
 */
function componentsOf(nodes: readonly NodeBox[], edges: readonly Edge[]): { nodes: NodeBox[]; edges: Edge[] }[] {
    const adj = new Map(nodes.map(node => [node.name, [] as string[]]));
    for (const edge of edges) { adj.get(edge.from)?.push(edge.to); adj.get(edge.to)?.push(edge.from); }
    const seen = new Set<string>(), parts: { nodes: NodeBox[]; edges: Edge[] }[] = [];
    for (const node of nodes) {
        if (seen.has(node.name)) continue;
        const names = new Set<string>([node.name]);
        seen.add(node.name);
        const wave = [node.name];
        for (let head = 0; head < wave.length; head++)
            for (const next of adj.get(wave[head]!) ?? [])
                if (!seen.has(next)) { seen.add(next); names.add(next); wave.push(next); }
        parts.push({
            nodes: nodes.filter(n => names.has(n.name)),
            edges: edges.filter(edge => names.has(edge.from) && names.has(edge.to)),
        });
    }
    return parts;
}

/**
 * 一片图挑摆法：stress 换种子算（见零即收），再补试 layered/force 各三把；
 * 按病灶、长宽比、面积逐项比
 * @param nodes 这一片节点 @param edges 这一片边 @param density 密度档
 * @returns 这一片选中的摆法
 */
async function bestForPart(nodes: readonly NodeBox[], edges: readonly Edge[], density: LayoutDensity): Promise<Placement> {
    const minLen = Math.round(Math.max(...nodes.map(n => n.w)) * density.spread);
    let best: { placed: Placement; rank: number[] } | null = null;
    /** @param placed 一处摆法 @returns 无；按排序键收下更优的 */
    const consider = (placed: Placement): void => {
        const rank = rankOf(placed, edges, minLen, density.labelMin);
        if (!best || less(rank, best.rank)) best = { placed, rank };
    };
    for (let seed = 1; seed <= STRESS_LAYOUT.tries; seed++) {
        const placed = await place(nodes, edges, seed, density);
        consider(placed);
        if (rankOf(placed, edges, minLen, density.labelMin)[0] === 0) break;
    }
    /* 链为主的分量 stress 只能排成一条线：补试两档候选；只一颗、两颗的分量不值得多算 */
    if (nodes.length >= 3)
        for (const algorithm of ALT_LAYOUTS)
            for (let seed = 1; seed <= ALT_TRIES; seed++) consider(await place(nodes, edges, seed, density, algorithm));
    /* 选定的摆法再收一道线：边能多短就多短，但所有线都不许短于最短长度，病灶一条不许添 */
    tighten(best!.placed, edges, minLen);
    return best!.placed;
}

/**
 * 用例图的整份摆法：按连通分量一片片挑算法，再横向摆开交给折枝与打包
 * @param nodes 全部节点 @param edges 全部边 @param density 密度档
 * @returns 合并后的摆法（分量间暂时左右排开，互不压住）
 */
async function byComponents(nodes: readonly NodeBox[], edges: readonly Edge[], density: LayoutDensity): Promise<Placement> {
    const merged: Placement = new Map();
    let cursor = 0;
    for (const part of componentsOf(nodes, edges)) {
        const placed = await bestForPart(part.nodes, part.edges, density);
        const view = viewBoxOf(placed);
        for (const [name, box] of placed) merged.set(name, { ...box, x: box.x + cursor - view.x });
        cursor += view.w + STRESS_LAYOUT.margin * 2;
    }
    return merged;
}

/**
 * ER 那档的整图摆法：骨架小，stress 换种子算，再补试 layered/force 各三把——
 * 一条 学生-选修-课程-讲授-教师 的链在 stress 下容易拉成一根竖线，另两档能把版心折方；
 * 逐把比病灶、长宽比与面积
 * @param nodes 全部节点 @param edges 全部边 @param density 密度档
 * @returns 选中的摆法
 */
async function bySeeds(nodes: readonly NodeBox[], edges: readonly Edge[], density: LayoutDensity): Promise<Placement> {
    let best: { placed: Placement; rank: number[] } | null = null;
    /** @param placed 一处摆法 @returns 无；按排序键收下更优的 */
    const consider = (placed: Placement): void => {
        const rank = rankOf(placed, edges, 0, false);
        if (!best || less(rank, best.rank)) best = { placed, rank };
    };
    for (let seed = 1; seed <= STRESS_LAYOUT.tries; seed++) consider(await place(nodes, edges, seed, density));
    if (nodes.filter(n => !n.attr).length >= 3)
        for (const algorithm of ALT_LAYOUTS)
            for (let seed = 1; seed <= ALT_TRIES; seed++) consider(await place(nodes, edges, seed, density, algorithm));
    return best!.placed;
}

/**
 * 整图摆法：用例图按连通分量逐片挑算法、折枝；ER 图整图 stress、属性上环；最后打包连通块。
 * @param nodes 全部节点（用例图的参与者带 actor，ER 的属性带 attr）
 * @param edges 全部边
 * @param density 密度档
 * @returns 节点名 → 左上角坐标与盒
 */
export async function layoutGraph(nodes: readonly NodeBox[], edges: readonly Edge[], density: LayoutDensity): Promise<Placement> {
    if (nodes.length === 0) return new Map();
    const placed = density.halo ? await bySeeds(nodes, edges, density) : await byComponents(nodes, edges, density);
    /* 选中的摆法再折一折枝：只动用例图，ER 的 halo 档骨架本就密、属性已环上贴好主人 */
    const folded = density.halo ? placed : foldArms(nodes, placed, edges);
    /* 折完再打包连通块：块整体平移，块内一根线不动；只有一块时原样返回 */
    return packBlocks(folded, edges);
}
