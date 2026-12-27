/*
 * 铺排：给每颗节点定次序（规则见 ACTIVITY-LAYOUT.md 第 2、3 条）。
 *
 * 这一段只管"谁在第几行、本道第几列"，一个坐标都不算——落行之后交给 render 摆坐标。
 */

import type { ActCol, ActGraph, ActSpot } from './utils.ts';
import type { ActNode } from '../../diagramStyles/act.ts';
import { FAN_MIN } from '../../routing/geometry.ts';

/** @param graph 解析出来的图 @returns 铺排的起点：活动图认起始圆，流程图没有起始圆就认第一颗声明的框 */
function rootOf(graph: ActGraph): ActNode {
    return graph.nodes.find(node => node.kind === 'initial') ?? graph.nodes[0]!;
}

/** 节点 id → 它的出边目标们（自环不算） */
function successorsOf(graph: ActGraph): Map<string, ActNode[]> {
    const byId = new Map(graph.nodes.map(node => [node.id, node]));
    const out = new Map(graph.nodes.map(node => [node.id, [] as ActNode[]]));
    for (const link of graph.links) {
        const head = byId.get(link.from), tail = byId.get(link.to);
        if (head && tail && head !== tail) out.get(head.id)!.push(tail);
    }
    return out;
}

/** 节点 id → 它的入边来处们（自环不算前驱） */
function incomingOf(graph: ActGraph): Map<string, ActNode[]> {
    const byId = new Map(graph.nodes.map(node => [node.id, node]));
    const into = new Map(graph.nodes.map(node => [node.id, [] as ActNode[]]));
    for (const link of graph.links) {
        const head = byId.get(link.from);
        if (head && head !== byId.get(link.to)) into.get(link.to)!.push(head);
    }
    return into;
}

/**
 * 认出回边：深度遍历里指回栈上祖先的那些边
 * @param graph 解析出来的图
 * @returns 回边的 `源->目标` 串集合；只为认出来，方向照旧画
 */
function backEdgesOf(graph: ActGraph): Set<string> {
    const out = successorsOf(graph);
    const onStack = new Set<string>();
    const done = new Set<string>();
    const back = new Set<string>();

    const walk = (node: ActNode): void => {
        onStack.add(node.id);
        for (const target of out.get(node.id)!) {
            if (onStack.has(target.id)) back.add(`${node.id}->${target.id}`);
            else if (!done.has(target.id)) walk(target);
        }
        onStack.delete(node.id);
        done.add(node.id);
    };

    walk(rootOf(graph));
    return back;
}

/**
 * 深度遍历铺排，给每颗节点定一个位置：第几行、泳道里的第几列
 *
 * 列是为「菱形出边 ≥3 条就扇形展开」立的：三条分支一左一右一下并排坐在菱形正下方一行，
 * 此后每条分支各走各列，汇合点再回到中列。列只在**本道内部**起作用（用户定的）。
 * @param graph 解析出来的图
 * @returns 每颗节点的位置；外加展开过扇形的那些菱形（它们的出边要曼哈顿化）
 *   与那些菱形的**分支头**（它们自己的出边也跟着曼哈顿化）
 */
export function assignSpots(graph: ActGraph): { spot: Map<string, ActSpot>; fanned: Set<string>; branches: Set<string> } {
    const into = incomingOf(graph);
    /* 终止节点没有出边，是流程的收尾、不是哪条道里的活：模型给它声明的道**一律不作数**，
       改跟前驱那条道走、落在前驱正下方——否则「拒绝业务」连的那颗会横跨四条道摆到最左边。
       前驱分在几条道上的取头一条入边那条；一声明前驱都没有（孤岛）才退回声明的那条 */
    for (const node of graph.nodes) {
        if (node.kind !== 'final') continue;
        const from = new Set(into.get(node.id)!.map(prev => prev.lane));
        if (from.size > 0) node.lane = [...from][0]!;
    }
    const out = successorsOf(graph);
    /* 回边不参与"等前驱"也不参与抬行：它是条回头路，不该把上游已经落好的行往下压 */
    const back = backEdgesOf(graph);
    const prereq = new Map<string, ActNode[]>();
    for (const [id, prevs] of into) prereq.set(id, prevs.filter(prev => !back.has(`${prev.id}->${id}`)));
    const spot = new Map<string, ActSpot>();
    /** 泳道 id → 它从左到右是第几条：认"两条道之间隔着谁"用得着 */
    const laneIndex = new Map(graph.lanes.map((lane, i) => [lane.id, i]));
    /** `${泳道}#${列}` → 本列的下一个空行 */
    const next = new Map<string, number>();
    /** `${泳道}#${列}#${行}` 已占：一列一行只放得下一颗（扇形那三颗正是这么并排坐下的） */
    const busy = new Set<string>();
    /** `${泳道}#${行}` 留给跨道那根横线的走廊：这一行这几条道谁都别再落进来（见 hold） */
    const reserved = new Set<string>();
    /** 展开过扇形的菱形：它们的出边一律画成曼哈顿折线 */
    const fanned = new Set<string>();
    /** 这些菱形的分支头：它们自己的出边也跟着走曼哈顿折线（用户后来补的） */
    const branches = new Set<string>();
    /** 会打横的分叉合并条：它们的出边一律朝下，跨道那支也不许跟条子坐同一行（用户定的） */
    const flatBars = new Set<string>();
    const byId = new Map(graph.nodes.map(node => [node.id, node]));
    /** 汇合点：两条以上来路（回边不算）汇到一处，得摆回中列 */
    const merged = (node: ActNode): boolean => prereq.get(node.id)!.length >= 2;
    /** 本列的下一个空行 */
    const nextRow = (node: ActNode, col: ActCol): number => next.get(`${node.lane}#${col}`) ?? 0;

    /** 这条分叉合并条会不会打横：邻居多数不跟它坐同一行（与 render.ts 的 tallBar 同一把尺子）。
        还没落位的邻居照它将来的落点算：本道的必在下面，跨道的会跟条子同排（汇合点除外） */
    const flatBar = (fork: ActNode): boolean => {
        const at = spot.get(fork.id)!.row;
        let across = 0, along = 0;
        for (const link of graph.links) {
            const otherId = link.from === fork.id ? link.to : link.to === fork.id ? link.from : null;
            if (otherId === null || otherId === fork.id) continue;
            const other = byId.get(otherId)!;
            const seat = spot.get(otherId);
            const below = other.lane === fork.lane || (other.kind === 'fork' && merged(other));
            const row = seat ? seat.row : below ? at + 1 : at;
            if (row === at) across++; else along++;
        }
        return across <= along;
    };

    /** 这一行的这条道上放得下么：三列都空着、也没被别处的走廊留着才算 */
    const freeAt = (lane: string, row: number): boolean => !reserved.has(`${lane}#${row}`)
        && !busy.has(`${lane}#-1#${row}`) && !busy.has(`${lane}#0#${row}`) && !busy.has(`${lane}#1#${row}`);

    /** 这一行上两条道**之间**那几条道挡着人么——跨道那根横线要整条走过去 */
    const crossed = (from: string, to: string, row: number): boolean => {
        const a = laneIndex.get(from)!, b = laneIndex.get(to)!;
        for (let i = Math.min(a, b) + 1; i < Math.max(a, b); i++)
            if (!freeAt(graph.lanes[i]!.id, row)) return true;
        return false;
    };

    /** 把这一行中间那几条道占下当走廊：这条横线落定了，往后谁也别再落到这一行上把它截断 */
    const hold = (from: string, to: string, row: number): void => {
        const a = laneIndex.get(from)!, b = laneIndex.get(to)!;
        for (let i = Math.min(a, b) + 1; i < Math.max(a, b); i++) reserved.add(`${graph.lanes[i]!.id}#${row}`);
    };

    /**
     * 跨道那根横线被中间的道挡住了：**两头一起往下让**，让到这一行从这头到那头都空着（用户定的）
     * @param prev 前驱：已经落位，跟着一起挪
     * @param node 要落的这一颗
     * @param col 这一颗落哪一列
     * @param at 前驱现在坐的行
     * @returns 两头一起改坐的行
     */
    const bothDown = (prev: ActNode, node: ActNode, col: ActCol, at: number): number => {
        const home = spot.get(prev.id)!, seat = `${prev.lane}#${home.col}#${home.row}`;
        /* 先把自己腾出来：搜的时候它自己不算挡路 */
        busy.delete(seat);
        let row = at + 1;
        for (; crossed(prev.lane, node.lane, row) || !freeAt(prev.lane, row)
            || !freeAt(node.lane, row) || busy.has(`${node.lane}#${col}#${row}`); row++);
        spot.set(prev.id, { row, col: home.col });
        busy.add(`${prev.lane}#${home.col}#${row}`);
        /* 前驱挪低了，它那一列的下一空行也得跟着进，后面的同列节点才不撞上来 */
        const key = `${prev.lane}#${home.col}`;
        next.set(key, Math.max(next.get(key) ?? 0, row + 1));
        hold(prev.lane, node.lane, row);
        return row;
    };

    /** 一颗节点冲着一个前驱要来的行号：同泳道严格更低；跨泳道优先坐前驱那一行（这就是"优先水平"） */
    const demandOf = (node: ActNode, prev: ActNode, col: ActCol): number => {
        const free = nextRow(node, col);
        const at = spot.get(prev.id)!.row;
        if (prev.lane === node.lane) return Math.max(free, at + 1);
        /* 汇合点：几条并发分支从上面收下来，它落在**它们下面**——别为了横着连把某一条分支拽下来
           （那会把并排的几支拆错行，长条也就横不起来了） */
        if (node.kind === 'fork' && merged(node)) return Math.max(free, at + 1);
        /* 扇形那颗菱形自己坐在左右两颗中间，挪不得：照老规矩把这一颗单独让开 */
        if (fanned.has(prev.id) || branches.has(prev.id)) return busy.has(`${node.lane}#${col}#${at}`) ? free : at;
        /* 分叉汇合条的并发分支：竖条能坐同一行就坐同一行（条子要横跨这几支），
           **不许把条子本身往下挪**——它一挪，先画好的那支就掉在上头了（走线撞框交给走线器绕）；
           横条则一律朝下，跨道那支也至少落到条子下面一行（用户定的） */
        if (prev.kind === 'fork')
            return flatBars.has(prev.id) ? Math.max(free, at + 1) : busy.has(`${node.lane}#${col}#${at}`) ? free : at;
        /* 中间那几条道在这一行上挡着人：把**两头一起**往下让（用户定的） */
        if (crossed(prev.lane, node.lane, at)) return bothDown(prev, node, col, at);
        /* 那一行被占了才让开往下落——**只看那一格**，不看本列已经排到多低：
           本道下游的行空着也照样坐上去，否则一条先画完的长分支会把这一行占掉、跨道边被顶到底下成斜线
           （"优先水平"就废了） */
        if (busy.has(`${node.lane}#${col}#${at}`)) return free;
        hold(prev.lane, node.lane, at);
        return at;
    };

    /** 汇合点取所有前驱里要求最大的那一行；一个前驱都没落位才退回本列的下一空行 */
    const demandRow = (node: ActNode, col: ActCol): number => {
        let at: number | null = null;
        for (const prev of prereq.get(node.id)!) if (spot.has(prev.id)) at = Math.max(at ?? 0, demandOf(node, prev, col));
        return at ?? nextRow(node, col);
    };

    const put = (node: ActNode, at: number, col: ActCol): void => {
        /* 这一行被别处那条跨道横线留着当走廊：往下让一格再落——让下去只会离前驱更远，不破前面的规矩 */
        while (reserved.has(`${node.lane}#${at}`) || busy.has(`${node.lane}#${col}#${at}`)) at++;
        spot.set(node.id, { row: at, col });
        busy.add(`${node.lane}#${col}#${at}`);
        /* 本列的下一空行只进不退：跨道落到前驱那一行时可能比本列已排到的还靠上，
           退回去会让后面同列的节点撞上已占的行 */
        const key = `${node.lane}#${col}`;
        next.set(key, Math.max(next.get(key) ?? 0, at + 1));
    };

    /** 前驱全都落过位了才轮得到它——汇合点必须等两条分支都画完 */
    const ready = (node: ActNode): boolean => prereq.get(node.id)!.every(prev => spot.has(prev.id));

    /** 分支长度：从分支头走到下一个菱形 / 分叉合并 / 汇合点 / 尽头，数几颗 */
    const branchLen = (head: ActNode): number => {
        const seen = new Set<string>();
        let node: ActNode | null = head, count = 0;
        while (node && !spot.has(node.id) && !seen.has(node.id)) {
            seen.add(node.id);
            count++;
            if (node.kind === 'decision' || node.kind === 'fork') break;
            node = out.get(node.id)!.find(target => !spot.has(target.id)) ?? null;
        }
        return count;
    };

    /** 这条链上还没落位的第一颗 */
    const ahead = (node: ActNode): ActNode | null => out.get(node.id)!.find(target => !spot.has(target.id)) ?? null;

    const queue: ActNode[] = [];
    /**
     * 顺着链往下落：碰到菱形只落不展开（挂进待办），碰到汇合点停
     * @param head 从哪里接着往下落
     * @param col 这一段落用哪一列
     * @param fromLane `col` 是哪条道上的列：链一起步就跨道的话，列要回到中列
     * @returns 无
     */
    const dropChain = (head: ActNode | null, col: ActCol, fromLane?: string): void => {
        const seen = new Set<string>();
        let node = head, at = col, lane = fromLane ?? head?.lane;
        while (node && !spot.has(node.id) && !seen.has(node.id)) {
            /* 汇合点：还有前驱没落位，退出去，交给后到的那条分支来落 */
            if (!ready(node)) return;
            seen.add(node.id);
            /* 列是**本道内部**的事：一跨道就回中列。跨道那条线本来就走水平直连，
               跟着上一道的外列走会让下游整条道无端变宽、节点全偏到一边去 */
            if (node.lane !== lane) at = 0;
            lane = node.lane;
            /* 汇合点回中列：左右两列的分支汇到一处，那颗节点是几条分支共同的下游，得摆回道中间 */
            if (merged(node)) at = 0;
            put(node, demandRow(node, at), at);
            /* 菱形与分叉合并都是分支点：只落不展开，留给队列按"短分支先画"逐条铺下去 */
            if (node.kind === 'decision' || node.kind === 'fork') { queue.push(node); return; }
            node = ahead(node);
        }
    };

    /**
     * 分叉汇合条的并发分支：两条以上就**紧挨着铺在条下同一行**（左、中、右按声明次序），各走各列往下——
     * 这几支是同时跑着的，不该像一条链那样在道里一颗接一颗地排下去；
     * 第 4 条起回到左列，各自叠在前一颗的正下方
     * @param fork 分叉汇合条
     * @param heads 它的本道出边目标（都还没落位）
     * @returns 无
     */
    const forkOut = (fork: ActNode, heads: ActNode[]): void => {
        const cols: ActCol[] = [-1, 0, 1];
        const beside = spot.get(fork.id)!.row;
        const row = Math.max(beside + 1, ...cols.map(col => next.get(`${fork.lane}#${col}`) ?? 0));
        heads.forEach((head, i) => {
            const col = cols[i % cols.length]!;
            put(head, Math.max(row, nextRow(head, col)), col);
        });
        for (const head of heads) dropChain(ahead(head), spot.get(head.id)!.col, head.lane);
    };

    /**
     * 扇形展开：同一道里三条以上分支**一左一右一下**（用户定的）——**左一颗右一颗跟菱形坐同一行**，
     * 第三条落菱形正下方那一行，再多的左右交替、各自叠在前一颗的**正下方**；铺完各分支各回各列往下走
     * @param decision 要展开的菱形
     * @param heads 它的出边目标（都还没落位、都在本道）
     * @returns 无
     */
    const fanOut = (decision: ActNode, heads: ActNode[]): void => {
        const cols: ActCol[] = [-1, 0, 1];
        const beside = spot.get(decision.id)!.row;
        /* 中列那一行（菱形正下方）：取三列下一空行里最大的那个，才不跟本道已有的内容撞上 */
        const row = Math.max(...cols.map(col => next.get(`${decision.lane}#${col}`) ?? 0));
        heads.forEach((head, i) => {
            /* 一左、一右、一下：左右两颗**夹着菱形**坐同一行（那条边就是一根横线，从菱形左右顶点直出去），
               第三条落菱形正下方，第 4 条起左右交替、各自叠在前一颗的正下方 */
            const col: ActCol = i === 0 ? -1 : i === 1 ? 1 : i === 2 ? 0 : i % 2 === 0 ? -1 : 1;
            if (i > 1) return put(head, Math.max(row, nextRow(head, col)), col);
            /* 菱形自己那一行、本列这一格已经被别的内容占了（上一颗菱形铺下来的）才退到本列下一空行 */
            put(head, busy.has(`${decision.lane}#${col}#${beside}`) ? nextRow(head, col) : beside, col);
        });
        fanned.add(decision.id);
        for (const head of heads) {
            branches.add(head.id);
            dropChain(ahead(head), spot.get(head.id)!.col, head.lane);
        }
    };

    dropChain(rootOf(graph), 0);
    /* 发现序 FIFO：一个菱形的分支全画完，才轮到队列里下一个菱形 */
    while (queue.length > 0) {
        const decision = queue.shift()!;
        const heads = out.get(decision.id)!.filter(target => !spot.has(target.id));
        /* 菱形：扇形展开只在本道里做，菱形自己也得站在中列上；分叉汇合条：**并发的几支并排铺下去** */
        const home = spot.get(decision.id)!.col === 0 ? heads.filter(head => head.lane === decision.lane) : [];
        const spread = decision.kind === 'fork' && home.length >= 2;
        /* 先认下这条条子横不横，再铺它下面的分支：要打横的话，跨道那几支在 demandOf 里就被顶到下一行 */
        if (decision.kind === 'fork' && flatBar(decision)) flatBars.add(decision.id);
        if (decision.kind === 'decision' && home.length >= FAN_MIN) fanOut(decision, home);
        else if (spread) forkOut(decision, home);

        /* 其余（跨道的、或凑不满一扇的）：**短分支先画**，长的甩到下面去；平局按声明次序（用户定的） */
        const rest = spread || fanned.has(decision.id) ? heads.filter(head => head.lane !== decision.lane) : heads;
        rest.sort((a, b) => branchLen(a) - branchLen(b) || a.order - b.order);
        for (const head of rest) dropChain(head, 0);
    }
    /* 兜底：还没落位的（孤岛、成环处）按声明次序挤在本道最下面，一颗不落 */
    for (const node of graph.nodes) if (!spot.has(node.id)) put(node, demandRow(node, 0), 0);

    /* 收尾：竖条正下方还压着它的分支（「校验资料」那种）时，条子挪到本道的左列——
       两者分了列，那颗分支才掺得进条子的位置平均（见 render 的居中），条子也不必骑在它头上（用户定的）。
       铺排已经走完，这一挪只管坐标：行不动，列换到 −1，本道因此多出一列宽 */
    for (const node of graph.nodes) {
        if (node.kind !== 'fork' || flatBars.has(node.id)) continue;
        const home = spot.get(node.id)!;
        const linked = (other: ActNode): boolean => graph.links.some(link =>
            (link.from === node.id && link.to === other.id) || (link.to === node.id && link.from === other.id));
        const under = graph.nodes.some(other => other !== node && other.lane === node.lane && linked(other)
            && spot.get(other.id)!.col === home.col && spot.get(other.id)!.row === home.row + 1);
        if (!under || busy.has(`${node.lane}#-1#${home.row}`)) continue;
        spot.set(node.id, { row: home.row, col: -1 });
        busy.add(`${node.lane}#-1#${home.row}`);
    }
    return { spot, fanned, branches };
}
