/*
 * catUML 跳转扩展：桌面端点图上的元素/关系线，本扩展在编辑器里打开对应文件
 * 并**选中**证据行区间。
 *
 * 通道是桥文件 + 文件轮询：桌面端把跳转请求写进 ~/.<APP_ID>/jump.json
 * （读到就回一条 jump-ack.json，桌面端据此判断扩展在不在、要不要退回 code -g）。
 * 不走 vscode:// 协议——实测部分 VS Code 内核 fork 的协议链路是断的
 * （Code.exe 当 Node 跑、--open-url 不认、URL 后缀不剥），URI handler 收不到；
 * 桥文件这条路只要求编辑器开着，任何 VS Code 家族都成立。
 *
 * 反方向不靠右键：工作区里的 .xiao 记着每条元素的证据区间，本扩展把区间摊成
 * 「代码文件 → 图」的索引，在每个依据块头上方挂一枚「在图里看」的 CodeLens，
 * 用户看代码时直接点，不必先选中、再右键。见过的 .xiao 路径记在工作区存档里，
 * 下次启动只按这份找，不再扫全项目；文件删了，存档里也随之剔除。
 *
 * 两个坑记在这，别踩回去：
 * 1) 用 fs.watchFile 轮询，不用 fs.watch。桌面端是「写 .tmp 再 rename」的原子替换，
 *    目录监听在 Windows 上会把这拆成一串事件（rename 连发），且日志一旦落在被监听的
 *    目录里就自己喂自己，一发不可收；watchFile 盯 stat，rename 后照样报变化。
 * 2) ack 文件兼作「上一条已处理」的存档。没有它，每次 Reload Window 都会把最后
 *    一次请求重放一遍——用户重载窗口就莫名跳一次代码。
 */

const vscode = require('vscode');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { gunzipSync } = require('zlib');
const { spawn } = require('child_process');
const { APP_NAME, APP_ID } = require('./brand.js');

/** 桥目录的候选：商店版（MSIX）桌面端在用户目录，安装版在 AppData\Local。
    包里的桌面端写 AppData 会被重定向到包私有目录，包外只能读到用户目录那一份 */
const BRIDGE_DIRS = [
    path.join(os.homedir(), `.${APP_ID}`),
    path.join(os.homedir(), 'AppData', 'Local', APP_ID),
];

/**
 * 挑最近有心跳的那一份；都没有（桌面端还没跑过）就用安装版的路径，保持原行为
 * @returns 桥目录
 */
function pickBridgeDir() {
    let best = BRIDGE_DIRS[1];
    let bestTs = 0;
    for (const dir of BRIDGE_DIRS) {
        try {
            const info = JSON.parse(fs.readFileSync(path.join(dir, 'desktop.json'), 'utf8'));
            if (typeof info.ts === 'number' && info.ts >= bestTs) {
                best = dir;
                bestTs = info.ts;
            }
        } catch {
            /* 这一份没有心跳，跳过 */
        }
    }
    return best;
}

/** 桥文件、回执、在场文件（都落在这一层；要再加别的文件进子目录，别往被轮询的那一层放） */
const BRIDGE_DIR = pickBridgeDir();
const BRIDGE = path.join(BRIDGE_DIR, 'jump.json');
const ACK = path.join(BRIDGE_DIR, 'jump-ack.json');
const FOCUS = path.join(BRIDGE_DIR, 'focus.json');
const DESKTOP = path.join(BRIDGE_DIR, 'desktop.json');
const PRESENCE = path.join(BRIDGE_DIR, 'editors', `editor-${process.pid}.json`);

/** 本编辑器自称什么（VS Code / Cursor / Windsurf 各不同）：桌面端靠它挑收件人 */
const EDITOR_NAME = vscode.env.appName || 'VS Code';

/** 在场心跳的间隔。桌面端 15 秒不见新时间戳就当掉线，三倍余量 */
const HEARTBEAT_MS = 5000;

/** 上一次处理过的 nonce：内存里防同一条被连读两遍；盘上（ack）防重载窗口后重放 */
let lastNonce = 0;

/** 证据索引：代码文件绝对路径（小写）→ 收着这段的图与区间 */
let evidence = new Map();
/** 每张 .xiao 摊出来的条目：文件绝对路径 → 条目[]；改一张只重读一张 */
const diagramItems = new Map();
/** 攒起来的变更：.xiao 路径 → 该重读还是该删 */
const pendingDiagrams = new Map();
/** 全量扫描与增量刷新各用一个定时器：写一张图不该把起手的全量扫掉 */
let scanTimer = null;
let flushTimer = null;
/** 索引换了就让编辑器重新要 CodeLens */
const lensChanged = new vscode.EventEmitter();
/** 工作区存档：记下见过的 .xiao 路径，下次启动直接按这份读 */
let memento = null;
/** 存档键 */
const XIAO_KEY = 'xiaoFiles';

/** 激活：亮个在场、补一跳冷启动遗留的请求，盯住桥文件，再按存档铺证据索引 */
function activate(context) {
    pulse();
    lastNonce = readAckNonce();
    memento = context.workspaceState;
    fs.watchFile(BRIDGE, { interval: 300 }, () => {
        try {
            jump();
        } catch (err) {
            vscode.window.showErrorMessage(`${APP_NAME} 跳转失败：${String(err)}`);
        }
    });
    const beat = setInterval(pulse, HEARTBEAT_MS);
    context.subscriptions.push({ dispose: () => { clearInterval(beat); clearTimeout(scanTimer); clearTimeout(flushTimer); fs.unwatchFile(BRIDGE); unpulse(); } });
    context.subscriptions.push(vscode.commands.registerCommand('xiaoUml.focusDiagram', focusDiagram));

    /* 图一变只重读那一张：桌面端改图、MCP 画新图都靠这条刷新镜片 */
    const watcher = vscode.workspace.createFileSystemWatcher('**/*.xiao');
    watcher.onDidCreate(uri => scheduleDiagram(uri, true));
    watcher.onDidChange(uri => scheduleDiagram(uri, true));
    watcher.onDidDelete(uri => scheduleDiagram(uri, false));
    context.subscriptions.push(watcher);
    context.subscriptions.push(vscode.workspace.onDidChangeWorkspaceFolders(scheduleEvidenceScan));
    context.subscriptions.push(vscode.languages.registerCodeLensProvider({ scheme: 'file' }, {
        provideCodeLenses,
        onDidChangeCodeLenses: lensChanged.event,
    }));
    /* 起手按存档的路径铺索引；没记录才扫一遍全项目兜底 */
    void restoreDiagrams();

    /* 刚激活时若有一条没处理过的请求（桌面端点完编辑器才开），补一跳 */
    jump();
}

/** 盖一次在场戳：桌面端据此知道「装了扩展且这个编辑器正开着」，也是挑收件人的依据 */
function pulse() {
    try {
        fs.mkdirSync(path.dirname(PRESENCE), { recursive: true });
        fs.writeFileSync(PRESENCE, JSON.stringify({ name: EDITOR_NAME, pid: process.pid, ts: Date.now() }));
    } catch { /* 盘都不让写就算了 */ }
}

/** 退场时把在场文件撤掉：编辑器关了桌面端该立刻知道，别等 15 秒 */
function unpulse() {
    try {
        fs.unlinkSync(PRESENCE);
    } catch { /* 已经被清掉了 */ }
}

/** @returns 上一条已处理的 nonce（没有就是 0——冷启动第一条照常处理） */
function readAckNonce() {
    try {
        return Number(JSON.parse(fs.readFileSync(ACK, 'utf8')).nonce) || 0;
    } catch {
        return 0;
    }
}

/**
 * 读桥跳一次：请求形如 {nonce, path, s, e, target}
 * （行号 1 起；e 缺省只定位；target 点名某家编辑器时别的编辑器让路）
 */
function jump() {
    if (!fs.existsSync(BRIDGE)) return;
    const req = JSON.parse(fs.readFileSync(BRIDGE, 'utf8'));
    const nonce = Number(req?.nonce) || 0;
    if (!nonce || nonce === lastNonce) return;
    /* 多开时桌面端会点名一个：不是我就只记账不回执，让它等我嘴里那位 */
    if (typeof req.target === 'string' && req.target !== '' && req.target !== EDITOR_NAME) return;
    lastNonce = nonce;
    const start = Number(req.s) || 1;
    const end = Number(req.e) || start;
    if (typeof req.path !== 'string' || !req.path) throw new Error('请求里没有 path');
    vscode.workspace.openTextDocument(vscode.Uri.file(req.path)).then(document => {
        return vscode.window.showTextDocument(document, { selection: rangeOf(document, start, end) }).then(() => {
            writeAck(nonce);
        });
    }).catch(err => {
        writeAck(nonce);   // 跳失败也算处理过，别让桌面端空等 ack
        vscode.window.showErrorMessage(`${APP_NAME} 打不开 ${req.path}：${String(err)}`);
    });
}

/**
 * 回执：桌面端读到同号 ack 就知道扩展接了单，不必退回 code -g；同时是重放存档。
 * 顺手报上家门（编辑器名 / 工作区名 / 进程号）：文件开进来了，窗口可能还压在桌面端
 * 后头，桌面端要把它顶到屏幕最上层，就得知道顶哪一扇——进程号往上捋到窗口属主，
 * 工作区名用来在同一编辑器的多扇窗里挑出装着这个文件的那扇
 */
function writeAck(nonce) {
    try {
        fs.writeFileSync(ACK, JSON.stringify({
            nonce, ts: Date.now(),
            name: EDITOR_NAME, ws: vscode.workspace.name || '', pid: process.pid,
        }));
    } catch { /* 写不进去下次顶多重跳一回 */ }
}

/* ---------------- 证据索引：依据块头上的「在图里看」 ---------------- */

/**
 * 起手：按存档里的路径铺索引，不扫全项目。三处来源——
 * ① 存档里还在盘上、还属于当前根目录的；② 桌面索引里关着 VS Code 时画的；
 * ③ 两处都没有（头一回跑）才扫一遍兜底
 */
async function restoreDiagrams() {
    const saved = Array.isArray(memento?.get(XIAO_KEY, [])) ? memento.get(XIAO_KEY, []) : [];
    for (const file of saved) {
        if (typeof file !== 'string' || !belongsToWorkspace(file) || !fs.existsSync(file)) continue;
        await readDiagram(vscode.Uri.file(file));
    }
    for (const file of indexedDiagrams()) await readDiagram(vscode.Uri.file(file));
    rememberDiagrams();
    if (diagramItems.size === 0) await scanEvidence();
    rebuildEvidence();
}

/** @returns 桌面索引里属于当前根目录、且文件还在的 .xiao */
function indexedDiagrams() {
    const dir = path.join(BRIDGE_DIR, 'uml-index');
    let names = [];
    try {
        names = fs.readdirSync(dir);
    } catch {
        return []; /* 桌面端还没建索引 */
    }
    const files = [];
    for (const name of names) {
        if (!name.endsWith('.json')) continue;
        try {
            const meta = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
            const file = meta.path ?? meta.dir;
            if (typeof file !== 'string' || !belongsToWorkspace(file) || !fs.existsSync(file)) continue;
            files.push(file);
        } catch { /* 坏条目跳过 */ }
    }
    return files;
}

/** @param file 绝对路径 @returns 比较用的键：分隔符与大小写都不挑 */
function fileKey(file) {
    return file.replace(/[\\/]+/g, '/').replace(/\/+$/, '').toLowerCase();
}

/** @param file 绝对路径 @returns 在某个当前根目录下 */
function belongsToWorkspace(file) {
    const lower = fileKey(file);
    return (vscode.workspace.workspaceFolders ?? []).some(folder => {
        const root = fileKey(folder.uri.fsPath);
        return lower === root || lower.startsWith(`${root}/`);
    });
}

/** 记下当前图表里的路径：下次启动按这份找，删掉的自然不在表里 */
function rememberDiagrams() {
    void memento?.update(XIAO_KEY, [...diagramItems.keys()]);
}

/** 攒一下再扫全量：只在工作区根目录变化时走 */
function scheduleEvidenceScan() {
    clearTimeout(scanTimer);
    scanTimer = setTimeout(() => { void scanEvidence(); }, 200);
}

/** 攒一下再处理变更：桌面端写 .xiao 可能连发几个事件 */
function scheduleDiagram(uri, alive) {
    pendingDiagrams.set(uri.fsPath, { uri, alive });
    clearTimeout(flushTimer);
    flushTimer = setTimeout(() => { void flushDiagrams(); }, 200);
}

/** 全量扫一遍工作区：找出所有 .xiao，读进各自的条目，再重铺索引 */
async function scanEvidence() {
    let uris = [];
    try {
        uris = await vscode.workspace.findFiles('**/*.xiao', '**/node_modules/**');
    } catch {
        return; /* 工作区还没开：别把已有索引当成「一张图都没有」清掉 */
    }
    const alive = new Set(uris.map(uri => fileKey(uri.fsPath)));
    for (const key of [...diagramItems.keys()]) if (!alive.has(fileKey(key))) replaceDiagram(key, []);
    for (const uri of uris) await readDiagram(uri);
    rememberDiagrams();
    rebuildEvidence();
}

/** 处理攒下的变更：改过的重读，删掉的移除，然后重铺索引并改存档 */
async function flushDiagrams() {
    for (const { uri, alive } of pendingDiagrams.values()) {
        if (alive) await readDiagram(uri);
        else replaceDiagram(uri.fsPath, []);
    }
    pendingDiagrams.clear();
    rememberDiagrams();
    rebuildEvidence();
}

/**
 * 读一张 .xiao，把 traces 摊成「代码文件 + 区间」的条目存进图表
 * @param uri .xiao 的地址
 */
async function readDiagram(uri) {
    let envelope;
    try {
        envelope = JSON.parse(gunzipSync(Buffer.from(await vscode.workspace.fs.readFile(uri))).toString('utf8'));
    } catch {
        replaceDiagram(uri.fsPath, []); /* 坏文件、不是 gzip：别留着旧条目 */
        return;
    }
    const traces = Array.isArray(envelope?.traces) ? envelope.traces : [];
    const workspace = typeof envelope?.meta?.workspace === 'string' ? envelope.meta.workspace : '';
    if (!workspace) { replaceDiagram(uri.fsPath, []); return; }
    const diagram = {
        diagramPath: uri.fsPath,
        title: typeof envelope.meta.title === 'string' && envelope.meta.title ? envelope.meta.title
            : (typeof envelope.meta.name === 'string' && envelope.meta.name ? envelope.meta.name : path.basename(uri.fsPath, '.xiao')),
    };
    const items = [];
    for (const trace of traces) {
        if (typeof trace?.path !== 'string' || !trace.path) continue;
        const start = Number(trace.start);
        if (!Number.isInteger(start) || start < 1) continue;
        const end = Number.isInteger(Number(trace.end)) ? Number(trace.end) : start;
        const file = (path.isAbsolute(trace.path) ? trace.path : path.resolve(workspace, trace.path)).toLowerCase();
        /* 同一张图、同一个文件、同一个起点只留一枚：节点与关系常指同一段 */
        if (items.some(item => item.file === file && item.start === start)) continue;
        items.push({ ...diagram, start, end, file, subject: typeof trace.subject === 'string' ? trace.subject : '' });
    }
    replaceDiagram(uri.fsPath, items);
}

/**
 * 换掉一张：同一个文件按大小写、斜杠不挑只留一条；空表就是移除
 * @param file .xiao 绝对路径 @param items 这张图摊出来的条目
 */
function replaceDiagram(file, items) {
    const key = fileKey(file);
    for (const known of [...diagramItems.keys()]) if (fileKey(known) === key) diagramItems.delete(known);
    if (items.length > 0) diagramItems.set(file, items);
}

/** 把图表里的条目按代码文件归拢，换掉索引并让镜片刷新 */
function rebuildEvidence() {
    const next = new Map();
    for (const items of diagramItems.values()) {
        for (const item of items) {
            const list = next.get(item.file) ?? [];
            list.push(item);
            next.set(item.file, list);
        }
    }
    for (const list of next.values()) list.sort((a, b) => a.start - b.start);
    evidence = next;
    lensChanged.fire();
}

/**
 * 依据块头上方给一枚「在图里看」：文档要是这张图证据里的代码文件
 * @param document 正在打开的代码文件
 * @returns 每个起点一枚镜片
 */
function provideCodeLenses(document) {
    const items = evidence.get(document.uri.fsPath.toLowerCase());
    if (!items || items.length === 0) return [];
    return items
        .filter(item => item.start <= document.lineCount)
        .map(item => {
            const line = item.start - 1;
            return new vscode.CodeLens(new vscode.Range(line, 0, line, 0), {
                title: `$(link-external) 在图里看 · ${item.title}`,
                tooltip: item.subject ? `「${item.subject}」证据 ${item.start}-${item.end}` : `证据 ${item.start}-${item.end}`,
                command: 'xiaoUml.focusDiagram',
                arguments: [document.uri.fsPath, item.start, item.diagramPath],
            });
        });
}

/* ---------------- 反向跳转：编辑器 → 图 ---------------- */

/**
 * 「在图里看」：CodeLens 递来文件与行号就按那条写 focus.json；命令面板没带位置时
 * 退回当前编辑器的光标。桌面端轮询到就打开那张图并高亮对应元素；
 * 随后按 desktop.json 里的 exe 拉一下桌面端——已开着时会把原窗口顶到前台
 * @param file 代码文件绝对路径（CodeLens 传） @param line 1 起行号（CodeLens 传）
 * @param diagram 要点开的图路径（CodeLens 传；空则由桌面端挑最贴的）
 */
function focusDiagram(file, line, diagram) {
    /* 没带位置（命令面板）才去读当前编辑器 */
    if (typeof file !== 'string' || !file) {
        const editor = vscode.window.activeTextEditor;
        if (!editor) return vscode.window.showWarningMessage(`${APP_NAME}：先在编辑器里打开一个代码文件，再点「在图里看」`);
        if (editor.document.uri.scheme !== 'file') return vscode.window.showWarningMessage(`${APP_NAME}：只能从磁盘上的文件跳到图里`);
        file = editor.document.uri.fsPath;
        line = editor.selection.start.line + 1;
    }
    try {
        writeFocus(file, Number(line) || 1, typeof diagram === 'string' ? diagram : '');
    } catch (err) {
        return vscode.window.showErrorMessage(`${APP_NAME} 写不了焦点文件：${String(err)}`);
    }
    if (!ensureDesktop())
        vscode.window.showWarningMessage(`${APP_NAME}：桌面端没在运行，也没找到可启动的程序。先打开一次 ${APP_NAME} 桌面端。`);
}

/**
 * 原子写焦点请求（先写 .tmp 再 rename，桌面端不会读到半条 JSON）
 * @param file 文件绝对路径 @param line 1 起行号 @param diagram 要点开的图路径（可空）
 */
function writeFocus(file, line, diagram) {
    fs.mkdirSync(BRIDGE_DIR, { recursive: true });
    const now = Date.now();
    const body = JSON.stringify({ path: file, line, nonce: now, ts: now, ...(diagram ? { diagram } : {}) });
    const tmp = `${FOCUS}.tmp`;
    fs.writeFileSync(tmp, body);
    try {
        fs.renameSync(tmp, FOCUS);
    } catch {
        /* 目标被占住时 rename 可能失败：退一步直接覆盖，至少请求能到 */
        fs.writeFileSync(FOCUS, body);
        try { fs.unlinkSync(tmp); } catch { /* 临时文件留就留了 */ }
    }
}

/** @returns desktop.json 里记的 exe；没记或文件不在为 null */
function desktopExe() {
    try {
        const info = JSON.parse(fs.readFileSync(DESKTOP, 'utf8'));
        return typeof info.exe === 'string' && fs.existsSync(info.exe) ? info.exe : null;
    } catch {
        return null;
    }
}

/**
 * 拉起桌面端：单实例由壳自己处理——应用已开着时这一下会把原窗口顶到前台、
 * 不另开窗；没开着才真是启动。所以桌面端在不在跑不影响这一下，
 * 「顶窗」本身就是点「在图里看」要的效果
 * @returns 拉起来了与否（exe 不在盘上为 false）
 */
function ensureDesktop() {
    const exe = desktopExe();
    if (!exe) return false;
    try {
        spawn(exe, [], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
        return true;
    } catch {
        return false;
    }
}

/** 起止行折成选区：止行不越过文件末行 */
function rangeOf(document, start, end) {
    const last = document.lineCount;
    const s = Math.min(Math.max(1, start), last) - 1;
    const e = Math.min(Math.max(1, end), last) - 1;
    return new vscode.Range(s, 0, e, document.lineAt(e).text.length);
}

function deactivate() {}

module.exports = { activate, deactivate };
