/*
 * 图库的状态层（顶替从前的 transport / reducer / feed 三件）：扫 uml-index 索引目录、
 * 选中看图、手改、＋新图、自更新的读数。数据面只有文件系统——Claude Code 画一张图，
 * MCP 服务器就往工作区 UML/ 里写一个 .xiao、往索引目录塞一条 json，这里轮询发现它；
 * 用户在「＋新图」里手动画的图不另建 UML/，直接落在用户选的目录里；索引按路径记账，
 * 双击 .xiao 也只在原路径入册，不复制文件。
 *
 * 界面自己不持有任何图数据：跟从前一样 subscribe 这一份 store（useSyncExternalStore），
 * 换个组件看是同一份事实。
 */

import { extractClassDiagram } from './umlTool/editor/classEditor.ts';
import type { CanvasView, ClassDiagramModel } from './umlTool/editor/classEditor.ts';
import { extractActivityDiagram } from './umlTool/editor/activityEditor.ts';
import type { EditModel } from './umlTool/editor/activityEditor.ts';
import { extractDiagram } from './umlTool/editor/usecaseEditor.ts';
import type { ManualDiagram } from './umlTool/editor/usecaseEditor.ts';
import { extractSequenceModel } from './umlTool/editor/sequenceEditor.ts';
import type { SequenceModel } from './umlTool/editor/sequenceEditor.ts';
import { renderDiagram } from './umlTool/render.ts';
import { frozenStyle, loadStyle, readRouting, readUcLayout } from './umlTool/styleStore.ts';
import type { StyleValues } from './umlTool/diagramStyles/styleDefs.ts';
import { fitFragmentContents } from './umlTool/layout/sequenceLayout/sequenceSvg.ts';
import { XiaoFile, type XiaoEnvelope } from './umlTool/xiaoFile.ts';
import { findEntry, listIndexEntries, pathKey, removeEntry, writeEntry, type DiagramEntry } from './umlTool/xiaoIndex.ts';
import { issuesOf } from './umlTool/diagramIssues.ts';
export type { DiagramEntry } from './umlTool/xiaoIndex.ts';
import { appDataPath, readBridge, shellInvoke, tauri } from './tauri.ts';
import { validation, type CheckedDiagram, type DiagramSpec } from './umlTool/validation/validation.ts';

/* ---------------- 数据形状 ---------------- */

/** 手改工作区：三张图各带各的模型（与从前 reducer 那份同构）。
 *  样式也一起带进来：重画只认这张图冻着的那份，不读全局；styleKind 是 .xiao 里的图种——
 *  用例图与 ER 共用一个编辑器，织样式时得按它挑规则 */
export type ManualState = (
    | { kind: 'usecase'; model: ManualDiagram; origin?: CanvasView | undefined }
    | { kind: 'class'; model: ClassDiagramModel; origin?: CanvasView | undefined }
    | { kind: 'activity' | 'flow'; model: EditModel }
    | { kind: 'sequence'; model: SequenceModel; origin?: CanvasView | undefined }
) & { file: XiaoFile; style: StyleValues; styleKind: string; input: unknown; checked: ReturnType<typeof validation> };

/** 那句浮话：成事的绿色贴纸，或没成事的红字 */
export type FlashState = { text: string; tone: 'ok' | 'error' };

/** 反向跳转的来文：VS Code 里点依据块头上的「在图里看」时写进桥文件的那一条 */
export type FocusRequest = { path: string; line: number; nonce: number; ts?: number; diagram?: string };

/** Rust 递上来的那份更新快照（updater.rs 的 status_json 原样） */
export type UpdateWire = {
    phase: 'idle' | 'checking' | 'available' | 'downloading' | 'ready' | 'uptodate' | 'error';
    current: string;
    currentNotes: string | null;
    version: string | null;
    notes: string | null;
    /** 重要版本：启动即自动下载，弹窗不给「稍后」 */
    mandatory: boolean;
    pct: number;
    message: string | null;
};

/** 界面状态：条目表、正看着哪张、中栏在放什么 */
export type DiagramsState = {
    entries: DiagramEntry[];
    activePath: string | null;
    /** 'viewer' 看图；'manual' 手改工作区（manual 非空时才轮得到） */
    view: 'viewer' | 'manual';
    manual: ManualState | null;
    flash: FlashState | null;
    update: UpdateWire | null;
    /** 还没扫出第一条之前为 true：侧栏那句「在等 Claude Code 画第一张」靠它 */
    never: boolean;
    /** 外部双击 .xiao 的次数：外壳靠它把整页拨回主界面（设置/样式页开着时也得当场看见那份图） */
    opened: number;
    /** 反向跳转：代码里点「在图里找」时，看图区要高亮的那一条 */
    focus: FocusRequest | null;
};

const initial: DiagramsState = {
    entries: [], activePath: null, view: 'viewer', manual: null, flash: null, update: null, never: true, opened: 0, focus: null,
};

/* ---------------- store 本体（与从前 transport 同一对外形状） ---------------- */

let state: DiagramsState = initial;
const listeners = new Set<() => void>();

/** @param next 局部替换后的整份状态 @returns 无（引用换了才通知） */
function commit(next: DiagramsState): void {
    if (next === state) return;
    state = next;
    for (const notify of listeners) notify();
}

/** 首扫那一趟：双击导入要先等它落地，否则冷启动时图库还是空的，已入册的图会被当成新文件 */
let firstScan: Promise<void> = Promise.resolve();

/** 起来第一件事：扫一遍、起 2 秒轮询、接自更新的读数。main.tsx 里调一次 */
export function startDiagrams(): void {
    firstScan = rescan();
    setInterval(() => void rescan(), 2000);
    /* 反向跳转要对着已经扫出来的条目查：等首扫落地再开始看桥文件 */
    void firstScan.then(startFocusWatch);
    const shell = tauri();
    if (!shell) return;
    /* 首扫自证：装好的版本没有控制台，这一行是「fs 插件在不在、索引目录算出什么」唯一的证人 */
    void appDataPath('uml-index').then(path => {
        noteToShell(`首扫自证：fs=${shell.fs ? '在' : '不在'}，index=${path}`);
    }, err => noteToShell(`首扫自证：localDataDir 失败 ${String(err)}`));
    void shellInvoke<UpdateWire>('update_status').then(update => commit({ ...state, update }));
    void shell.event.listen('xiao:update', e => commit({ ...state, update: e.payload as UpdateWire }));
    /* 双击 .xiao 拉起：首开的路径存在壳里（setup 时页面还没 listen，emit 会丢），
       listener 挂好后拉取；应用已开着时再双击走单实例转发的同一条事件 */
    void shell.event.listen('xiao:open-file', e => {
        const path = e.payload;
        if (typeof path === 'string' && path.endsWith('.xiao')) void importXiao(path);
    });
    void shellInvoke<string | null>('opened_xiao').then(path => {
        if (path) void importXiao(path);
    }).catch(() => undefined);
}

/** 记过的话就不再记：轮询型故障（ACL、目录不在）每 2 秒重演一次，不防洪日志会被刷成海 */
const noted = new Set<string>();

/** 把界面侧的疑难落进 shell.log（webview_log 命令）：没有控制台的版本里，那是唯一能问的地方 */
function noteToShell(message: string): void {
    if (noted.has(message)) return;
    noted.add(message);
    void shellInvoke('webview_log', { message }).catch(() => undefined);
}

function subscribeReal(notify: () => void): () => void {
    listeners.add(notify);
    return () => listeners.delete(notify);
}
export const diagrams = {
    subscribe: subscribeReal,
    getSnapshot: (): DiagramsState => state,
};

/* ---------------- 扫描 ---------------- */

/** 本地保存后，较早开始的扫描不能覆盖本地变更。 */
let generation = 0;

/** @returns 无；从索引同步其他窗口的改动，清理失效路径 */
export async function rescan(): Promise<void> {
    const shell = tauri();
    if (!shell) return;
    const version = generation;
    const found: DiagramEntry[] = [], gone: DiagramEntry[] = [];
    try {
        for (const entry of await listIndexEntries({ migrate: true, report: noteToShell })) {
            if (generation !== version) return;
            try {
                (await shell.fs.exists(entry.path) ? found : gone).push(entry);
            } catch (err) { noteToShell('无法检查 ' + entry.path + '：' + reasonOf(err)); }
        }
    } catch (err) { return noteToShell('图库扫描失败：' + reasonOf(err)); }
    if (generation !== version) return;
    for (const entry of gone) await removeEntry(entry.path).catch(() => undefined);
    if (generation !== version) return;
    generation++;
    if (gone.length) flash('已移除文件不存在的图：' + gone.map(e => e.title).join('、'), 'error');
    found.sort((a, b) => b.createdAt - a.createdAt);
    const key = pathKey(state.activePath ?? '');
    const activePath = found.find(e => pathKey(e.path) === key)?.path ?? found[0]?.path ?? null;
    commit({ ...state, entries: found, activePath, never: state.never && !found.length });
    void recordIssues(found);
}

const counted = new Set<string>();

/** @param entries 扫描到的条目 @returns 无；仅补图库计数，不为扫描改写用户文档 */
async function recordIssues(entries: DiagramEntry[]): Promise<void> {
    for (const entry of entries) {
        if (entry.issues || counted.has(entry.path)) continue;
        counted.add(entry.path);
        try {
            const { content } = await XiaoFile.open(entry.path);
            const issues = content.meta.issues ?? issuesOf(validation(content.input));
            const current = await findEntry(entry.path);
            if (current && !current.issues) await writeEntry({ ...current, issues });
        } catch (err) { noteToShell('补算问题数失败：' + reasonOf(err)); }
    }
}

/* ---------------- 反向跳转：编辑器 → 图 ---------------- */

/** @returns 桥文件里的那一条；没有、读不了、字段不全都为 null */
async function readFocusRequest(): Promise<FocusRequest | null> {
    const text = await readBridge('focus.json');
    if (!text) return null;
    try {
        const raw = JSON.parse(text) as Partial<FocusRequest>;
        if (typeof raw.path !== 'string' || !Number.isInteger(raw.line) || (raw.line ?? 0) < 1) return null;
        /* 陈年请求不追：桌面端隔天打开时，别把用户昨天点的那一行再翻出来 */
        const ts = typeof raw.ts === 'number' ? raw.ts : 0;
        if (ts > 0 && Date.now() - ts > 5 * 60 * 1000) return null;
        return {
            path: raw.path,
            line: raw.line!,
            nonce: typeof raw.nonce === 'number' ? raw.nonce : 0,
            ...(ts > 0 ? { ts } : {}),
            ...(typeof raw.diagram === 'string' && raw.diagram ? { diagram: raw.diagram } : {}),
        };
    } catch {
        return null;
    }
}

let focusWatching = false;
let lastFocusNonce = -1;

/** 起来后每秒看一次桥文件：同一个 nonce 只处理一次，重复写不会反复抢焦点 */
function startFocusWatch(): void {
    if (focusWatching) return;
    focusWatching = true;
    const tick = async (): Promise<void> => {
        const request = await readFocusRequest();
        if (!request || request.nonce === lastFocusNonce) return;
        lastFocusNonce = request.nonce;
        await focusDiagram(request);
    };
    void tick();
    setInterval(() => void tick(), 1000);
}

/**
 * 代码 → 图：挑一张收了这一行的图打开，把要高亮的那条位置交给查看器。
 * 按钮点名了图就优先它；否则优先 evidence 区间覆盖点击行的那条；
 * 区间都不覆盖时退一步看同一个文件
 * @param request 桥文件里的代码路径、行号与可选的图路径
 */
async function focusDiagram(request: FocusRequest): Promise<void> {
    const shell = tauri();
    if (!shell) return;
    const found: { entry: DiagramEntry; relative: string; span: number; wanted: boolean }[] = [];
    for (const entry of state.entries) {
        const relative = relativePath(entry.workspace, request.path);
        if (!relative) continue;
        const file = await XiaoFile.open(entry.path).catch(() => null);
        if (!file) continue;
        const envelope = file.content;
        const traces = envelope.traces ?? [];
        const covering = traces.find(trace => tracePathMatches(trace.path, relative)
            && request.line >= trace.start && request.line <= trace.end);
        const wanted = !!request.diagram && pathKey(request.diagram) === pathKey(entry.path);
        if (covering) { found.push({ entry, relative: covering.path, span: covering.end - covering.start, wanted }); continue; }
        /* 老图没有指纹：源 JSON 里提过这个文件就把图打开，能不能高亮交给查看器现算 */
        if (traces.length === 0 && JSON.stringify(envelope.input).toLowerCase().includes(relative.toLowerCase()))
            found.push({ entry, relative, span: Number.MAX_SAFE_INTEGER, wanted });
    }
    /* 按钮点名的那张优先；其次区间最窄的最具体；同样窄就选新画的图 */
    found.sort((a, b) => Number(b.wanted) - Number(a.wanted) || a.span - b.span || b.entry.createdAt - a.entry.createdAt);
    const best = found[0];
    if (!best) return flash('这段代码在现有图里没有对应的元素', 'error');
    commit({
        ...state,
        activePath: best.entry.path,
        view: 'viewer',
        manual: null,
        focus: { path: best.relative, line: request.line, nonce: request.nonce },
    });
}

/** @param workspace 工作区绝对路径 @param file 代码文件绝对路径 @returns 工作区相对路径（统一正斜杠）；不在工作区里为 null */
function relativePath(workspace: string, file: string): string | null {
    if (!workspace) return null;
    const root = workspace.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
    const full = file.replace(/\\/g, '/');
    const lower = full.toLowerCase();
    if (!lower.startsWith(`${root}/`)) return null;
    return full.slice(root.length + 1);
}

/** @param a 一条证据里的路径 @param b 另一条路径 @returns 是不是同一个文件（大小写与斜杠都不挑） */
function tracePathMatches(a: string, b: string): boolean {
    return a.replace(/\\/g, '/').toLowerCase() === b.replace(/\\/g, '/').toLowerCase();
}

/* ---------------- 看图 / 手改 ---------------- */

/**
 * 选中一张：侧栏点一下
 * @param path 文件绝对路径
 */
export function selectDiagram(path: string): void {
    commit({ ...state, activePath: path, view: 'viewer', manual: null, focus: null });
}

/**
 * 信封里的图；空着就重画（重画的档位与样式都跟这张图走，不读别的图）
 * @param envelope 那份图的信封 @param entry 那份图的条目 @param input 已校验的图源
 * @returns SVG 原文；源拼不出图时为 null
 */
export async function svgOf(envelope: XiaoEnvelope, entry: DiagramEntry, input: DiagramSpec | null): Promise<string | null> {
    if (envelope.svg.trim()) {
        /* 老图里交互片段的框是按旧算法画的：显示前顺手补到兜住内容（只改内存，不动盘；下次保存/重画才落进去） */
        return entry.kind === 'sequence'
            ? fitFragmentContents(envelope.svg) : envelope.svg;
    }
    if (!input) return null;
    try {
        const { svg } = await renderDiagram(input, {
            style: frozenStyle(envelope, input.kind),
            routing: envelope.routing ?? readRouting(),
            ucLayout: readUcLayout(),
        });
        return svg;
    } catch {
        return null;
    }
}

/**
 * 打开手改工作区：读那份 .xiao 里的 svg（丢了就照源重画）、嗅图种、抽模型。
 * 抽不出模型的图与读不了文件的条目都以浮话收场，不开工作区
 * @param path 图文件绝对路径
 */
export async function openManual(path: string): Promise<void> {
    const entry = state.entries.find(e => e.path === path);
    if (!entry) return flash('找不到那条图（可能刚被清掉）', 'error');
    const file = await XiaoFile.open(path).catch(() => null);
    if (!file) return flash('读不到那份 .xiao（文件坏了或不在了）', 'error');
    const envelope = file.content;
    /* 位置那类效果只活在 svg 里：它丢了就按源重画，手改照样开得起来 */
    const checked = validation(envelope.input);
    const svg = await svgOf(envelope, entry, checked.spec);
    if (!svg) return flash('读不到那份 .xiao 的图，照源也画不回来', 'error');
    /* 手改区重画用这张图自己冻着的那套样式；老文件没记过就按当前全局补一份 */
    const base = { file, style: frozenStyle(envelope, entry.kind), styleKind: entry.kind, input: envelope.input, checked };
    /* 手改区取景框：抄原图那份 viewBox，首眼与预览同一副取景（类图、用例/ER 共用） */
    const vb = /viewBox="([-\d.]+) ([-\d.]+) ([\d.]+) ([\d.]+)"/.exec(svg);
    const origin = vb ? { minX: +vb[1], minY: +vb[2], w: +vb[3], h: +vb[4] } : undefined;
    /* 图种只看源 JSON 第一层的 kind：没有或认不出就不开手改（老文件不认） */
    let kind = null
    if (typeof envelope.input === 'object' && envelope.input != null && 'kind' in envelope.input)
        kind = envelope.input.kind
    if (!kind) return flash('源的第一层没有 kind，重画与手改不认这份老文件', 'error');

    if (kind === 'sequence') {
        const model = checked.spec?.kind === 'sequence' && extractSequenceModel(checked.spec, envelope.input, svg);
        if (model) return openManualOf({ ...base, kind: 'sequence', model, origin });
        return flash('抽不出这张顺序图的结构', 'error');
    }
    if (kind === 'activity' || kind === 'flow') {
        const model = extractActivityDiagram(svg);
        if (model) return openManualOf({ ...base, kind, model });
        return flash('抽不出这张图的结构', 'error');
    }
    if (kind === 'class') {
        const model = extractClassDiagram(svg, envelope.routing);
        if (model) return openManualOf({ ...base, kind: 'class', model, origin });
        return flash('抽不出这张类图的结构', 'error');
    }
    /* 用例图与 ER 图共用一套节点抽取；面板再看 styleKind 分家 */
    const model = extractDiagram(svg);
    if (model) return openManualOf({ ...base, kind: 'usecase', model, origin });
    flash('抽不出这张图的结构（换了图种或文件坏了）', 'error');
}

/** @param manual 备好的工作区状态 @returns 无（中栏换到手改工作区） */
function openManualOf(manual: ManualState): void {
    commit({ ...state, view: 'manual', manual });
}

/**
 * 手改那三个面板的「‹ 返回」：收起工作区。没保存的改动到此作废——
 * 再点手改从盘上那份重抽，撤回历史也一并清掉
 */
export function backFromManual(): void {
    commit({ ...state, view: 'viewer', manual: null });
}

/**
 * 手改存盘（各手改面板共用的收尾）：信封里的 svg 换新，改过的字、元素与连线一起写回源 JSON。
 * 存的还是原条目、人留在工作区——按「返回」才出去。只写 svg，不出 PNG，
 * 用户要图走查看器的「导出」
 * @param fields 手改结果；允许规范问题，但源必须能构图
 * @returns 存成了给 true；读不到、写不进给 false（浮话已说）
 */
export async function saveManualDiagram(fields: {
    svg: string; model: ManualState['model']; checked: ReturnType<typeof validation>;
}): Promise<boolean> {
    const shell = tauri();
    const { manual } = state;
    if (!shell || !manual) { flash('不在手改工作区', 'error'); return false; }
    const { file } = manual;
    const entry = state.entries.find(e => pathKey(e.path) === pathKey(file.path));
    if (!entry) { flash('找不到原条目', 'error'); return false; }
    const { checked } = fields;
    if (!checked.spec) { flash('图源结构错误，无法保存，请先修复', 'error'); return false; }

    try {
        await file.updateSource(checked, entry.workspace);
        file.updateRender({ svg: fields.svg, style: manual.style,
            ...(manual.kind === 'class' ? { routing: manual.model.routing } : {}) });
        const fresh = await file.save();
        generation++;
        const entries = state.entries.map(e => e.path === entry.path ? fresh : e);
        const next = { ...manual, model: fields.model, input: checked.input, checked } as ManualState;
        commit({ ...state, entries, manual: state.manual === manual ? next : state.manual });
    } catch (err) {
        flash('存不了：' + reasonOf(err), 'error');
        return false;
    }
    const stale = file.path.replace(/\.xiao$/i, '.png');
    flash(await shell.fs.exists(stale).catch(() => false) ? '已保存（旁边的 PNG 还是旧的，要新图请导出）' : '已保存', 'ok');
    return true;
}

/* ---------------- ＋新图（桌面自己画，图直接落在用户选的目录；UML/ 只有 MCP 调用才建） ---------------- */

/**
 * ＋新图的落盘：渲一张、写成一份 .xiao + 索引条目、选上它。
 * 渲染与写盘两段的错都收成一句人话交回去——弹窗要把它连同源一起亮给用户复制
 * @param root 图的落点目录（对话框里选的，必须是已存在的目录）
 * @param rawName 用户指定的图名 @param checked 可构图的输入检查结果
 * @returns 成功/失败；失败带原因
 */
export async function addLocalDiagram(root: string, rawName: string, checked: CheckedDiagram): Promise<{ ok: true } | { ok: false; problem: string }> {
    const shell = tauri();
    if (!shell) return { ok: false, problem: '纯浏览器开发环境写不了盘' };
    /* 落点得现成：手动画图不替用户建目录（UML/ 那一层归 MCP 调用） */
    if (!await shell.fs.exists(root)) return { ok: false, problem: `目录不存在：${root}（先建好目录，或换一个已存在的）` };
    const { spec } = checked;
    const { kind } = spec;

    // 1. 用当前设置画图。
    const style = loadStyle(kind);
    const routing = readRouting();
    let svg: string;
    try {
        ({ svg } = await renderDiagram(spec, { style, routing, ucLayout: readUcLayout() }));
    } catch (err) {
        return { ok: false, problem: `渲染失败：${reasonOf(err)}` };
    }

    // 2. 保存 SVG 和本次使用的样式、走线档。
    try {
        const file = await XiaoFile.create({ root, workspace: root, name: rawName, checked, rendered: { svg, style, routing } });
        showEntry(await file.save());
    } catch (err) {
        return { ok: false, problem: `存图失败：${reasonOf(err)}` };
    }
    return { ok: true };
}

/** @param path 文件路径 @returns 父目录，盘符根保留分隔符 */
function dirOf(path: string): string {
    const cut = Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/'));
    return path.slice(0, cut === 2 && path[1] === ':' ? 3 : cut);
}

/** @param entry 新建或导入的文档 @param opened 是否来自外部打开 @returns 无 */
function showEntry(entry: DiagramEntry, opened = false): void {
    generation++;
    const key = pathKey(entry.path);
    const entries = [entry, ...state.entries.filter(e => pathKey(e.path) !== key)];
    entries.sort((a, b) => b.createdAt - a.createdAt);
    commit({ ...state, entries, activePath: entry.path, never: false, view: 'viewer', manual: null,
        focus: null, opened: state.opened + Number(opened) });
}

/** @param path 双击打开的图路径 @returns 无；只登记实际路径，不改写原文档 */
export async function importXiao(path: string): Promise<void> {
    const shell = tauri();
    if (!shell) return;
    await firstScan;
    try {
        const file = await XiaoFile.open(path);
        const key = pathKey(file.path);
        const known = state.entries.find(e => pathKey(e.path) === key);
        const { meta } = file.content;
        const workspace = known?.workspace || (meta.workspace && await shell.fs.exists(meta.workspace)
            ? meta.workspace : dirOf(file.path));
        const entry = await writeEntry({ ...meta, path: file.path, workspace, createdAt: known?.createdAt ?? Date.now(),
            revisedAt: Date.now() });
        showEntry(entry, true);
        if (!known) flash('已把「' + entry.title + '」加入图库', 'ok');
    } catch (err) { flash('打不开这份 .xiao：' + reasonOf(err), 'error'); }
}

/** @param path 已确认删除的图路径 @returns 无 */
export async function removeDiagram(path: string): Promise<void> {
    if (!state.entries.some(e => e.path === path)) return;
    try {
        const file = await XiaoFile.open(path);
        await file.remove();
        generation++;
        await rescan();
    } catch (err) { flash('删除失败：' + reasonOf(err), 'error'); }
}

/**
 * 在资源管理器里亮出这张图所在的文件夹：左栏条目悬停那枚钮与看图区顶栏共用（白名单在 Rust 那边）
 * @param entry 那张图
 */
export async function openDiagramFolder(entry: DiagramEntry): Promise<void> {
    try {
        await shellInvoke<null>('open_dir', { path: dirOf(entry.path) });
    } catch (err) {
        flash(`打不开文件夹：${reasonOf(err)}`, 'error');
    }
}

/** @param text 那句话 @param tone 成事还是没成事 @returns 无（红话多停一会儿，够读完） */
export function flash(text: string, tone: FlashState['tone']): void {
    commit({ ...state, flash: { text, tone } });
    setTimeout(() => { if (state.flash?.text === text) commit({ ...state, flash: null }); }, tone === 'error' ? 7000 : 3000);
}

/** @param said 要摘的那句 @returns 无（已经换了一句就不动——别把新的也收走） */
export function clearFlash(said: FlashState): void {
    if (state.flash === said) commit({ ...state, flash: null });
}

/** @param err 抓到的任意东西 @returns 能贴给对话模型看的错误原文 */
function reasonOf(err: unknown): string {
    return err instanceof Error ? err.message : String(err);
}
