/*
 * 一条命令发一版。用法（在 desktop/ 下，cwd 无关——脚本自己按 import.meta.url 定位仓库根）：
 *
 *   pnpm release 0.1.1
 *
 * 干的事，按顺序：查密钥卫生 → 改四处版本号 → 清掉上一版打包产物 → 构建并签名 →
 * 写 latest.json 并据此重新打包官网 → 传 Gitee 与 GitHub 发行版 → 覆盖部署官网 →
 * 把各自的 latest.json 写进两个发行仓 → 推源码到两个仓库。
 * 任何一步不满足要求都当场中止，不带着半个状态往下走。
 *
 * 环境变量（缺一个就停在第一步）：
 *   GITEE_TOKEN                     Gitee 私人令牌，勾 projects 权限即可
 *   GITHUB_TOKEN                    GitHub 私人令牌，对 liu-xi-ao/catUML 有 repo 权限
 *   TAURI_SIGNING_PRIVATE_KEY       私钥文件路径（也可以直接放私钥内容）
 *   TAURI_SIGNING_PRIVATE_KEY_PASSWORD  私钥口令；没有密码就不设
 *   XIAO_ALLOW_DIRTY=1              允许带着未提交的改动发版（默认要求干净树）
 *   SITE_HOST                       部署官网的 SSH 目标，例如 user@example.com
 *   SITE_REMOTE                     官网 web 根，默认 /www/wwwroot/catcodeai.com
 *   SITE_SSH_KEY                    登录私钥路径；不设就用 ssh 默认找的那把（需已配好免密）
 *   SOURCE_REPO                     源码仓名；设置后发版前会核对 origin 是否指向它
 *
 * 开关：--mandatory        重要版本：清单标 mandatory，客户端启动即自动下载，没有「稍后」
 *       --publish-current 允许版本号与当前相同（只给第一次发版用）
 *       --skip-build       拿上一次构建的产物接着走（构建失败后重跑）
 *       --skip-upload      不碰 Gitee、GitHub 与服务器，只走完本地这一段（演练用，见文末）
 *
 * 更新包与清单是两件事，别混：发行版上的 .exe 是给人手动下载的，
 * latest.json 是给**已经装好的应用**读的。两家各有一份清单，里面的下载地址各指各的仓库。
 */

import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/* ---- 仓库与远端 ---- */

const here = dirname(fileURLToPath(import.meta.url));
const desktop = resolve(here, '..');
const root = resolve(desktop, '..');
const tauriDir = join(desktop, 'src-tauri');
const confPath = join(tauriDir, 'tauri.conf.json');
const changelogPath = join(root, 'CHANGELOG.md');
const manifestPath = join(root, 'latest.json');
/** 官网源码不放进开源仓：优先用 SITE_DIR，其次仓库内 site/，最后取仓库旁边的 site/ */
const siteDir = process.env.SITE_DIR || (existsSync(join(root, 'site')) ? join(root, 'site') : resolve(root, '..', 'site'));
const siteDist = join(siteDir, 'dist');

/** 两家公开发行仓，各放一份安装包与自己的 latest.json；源地址与 updater.rs 保持一致 */
const GITEE = {
    owner: 'lxa-LXA',
    repo: 'cat-uml',
    branch: 'master',
    api: 'https://gitee.com/api/v5/repos/lxa-LXA/cat-uml',
    downloadBase: 'https://gitee.com/lxa-LXA/cat-uml/releases/download',
    rawManifest: 'https://gitee.com/lxa-LXA/cat-uml/raw/master/latest.json',
};
const GITHUB = {
    owner: 'liu-xi-ao',
    repo: 'catUML',
    branch: 'main',
    remote: 'https://github.com/liu-xi-ao/catUML.git',
    api: 'https://api.github.com/repos/liu-xi-ao/catUML',
    uploads: 'https://uploads.github.com/repos/liu-xi-ao/catUML/releases',
    downloadBase: 'https://github.com/liu-xi-ao/catUML/releases/download',
    rawManifest: 'https://raw.githubusercontent.com/liu-xi-ao/catUML/main/latest.json',
};
/** 源码仓名（可选）：设置后发版前核对 origin，避免推错仓 */
const SOURCE_REPO = process.env.SOURCE_REPO || '';

/** 带更新器的产物：Windows x64 的 NSIS 安装包。清单里认的就是这个键 */
const PLATFORM = 'windows-x86_64';

/** 官网部署目标与 web 根：均由环境变量提供，不把个人服务器写进仓库 */
const SITE_HOST = process.env.SITE_HOST || '';
const SITE_REMOTE = process.env.SITE_REMOTE || '/www/wwwroot/catcodeai.com';
/** 登录私钥；不设就让 ssh / scp 用默认那把 */
const SITE_SSH_KEY = process.env.SITE_SSH_KEY || '';
/** BatchMode：免密没配好时当场失败，而不是停在密码提示上等一个人来敲 */
const SSH_OPTS = [...(SITE_SSH_KEY ? ['-i', SITE_SSH_KEY] : []), '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15'];

const args = process.argv.slice(2);
const flags = new Set(args.filter(a => a.startsWith('--')));
const version = args.find(a => !a.startsWith('--'));
const publishCurrent = flags.has('--publish-current');
const skipBuild = flags.has('--skip-build');
const skipUpload = flags.has('--skip-upload');
const mandatory = flags.has('--mandatory');

/* ---- 小工具 ---- */

/**
 * 中止。带着半截状态往下走比直接停下糟得多——版本号改了却没提交、发行版发了却没传包，
 * 都得靠人猜停在哪一步
 * @param why 为什么停
 * @returns 永远不返回（进程当场退出）
 */
function bail(why) {
    console.error(`\n✗ ${why}`);
    process.exit(1);
}

/**
 * 递归删除文件或目录。**不要换回 fs.rmSync**：在含中文的路径下它会返回成功但一个都不删
 * （本仓库就在 `前端进阶` 下面，实测 Windows + Node 24 必现）。unlink / rmdir 没有这个问题
 * @param target 要删的文件或目录
 * @returns 无；删不掉就抛
 */
function removeTree(target) {
    if (!existsSync(target)) return;
    if (!lstatSync(target).isDirectory()) {
        unlinkSync(target);
        return;
    }
    for (const name of readdirSync(target)) removeTree(join(target, name));
    rmdirSync(target);
}

/**
 * 跑一条命令，输出原样透到终端（构建那几分钟得让人看见进展）
 * @param cmd 可执行文件
 * @param argv 参数
 * @param cwd 在哪儿跑
 * @param env 环境变量；不给就继承
 * @returns 无；非零退出码当场中止
 */
function run(cmd, argv, { cwd = root, env } = {}) {
    const r = spawnSync(cmd, argv, { cwd, stdio: 'inherit', env: env ?? process.env });
    if (r.status !== 0) bail(`${cmd} ${argv.join(' ')} 退出码 ${r.status}`);
}

/**
 * 跑一条 git，要它的输出
 * @param argv 参数
 * @returns stdout（已去尾空白）；不看退出码——问「有没有」的那几条本来就靠它失败
 */
function gitText(argv) {
    const r = spawnSync('git', argv, { cwd: root, encoding: 'utf8' });
    return { ok: r.status === 0, out: (r.stdout ?? '').trim() };
}

/** git 命令，成败当场论处 */
function git(argv) {
    run('git', argv);
}

/**
 * 改一处版本号。**只认恰好一处**：正则写松了会把依赖的版本号一起改掉，
 * 那种错在构建时才发作，而那时已经改了两个文件了
 * @param at 哪个文件
 * @param re 匹配那一处的正则
 * @param to 换成什么（接收 match 的函数或字符串）
 * @returns 无
 */
function rewrite(at, re, to) {
    const text = readFileSync(at, 'utf8');
    const hits = [...text.matchAll(new RegExp(re, 'gm'))].length;
    if (hits !== 1) bail(`${at} 里版本号该有 1 处，实际匹配到 ${hits} 处——正则与文件的形状对不上了`);
    writeFileSync(at, text.replace(new RegExp(re, 'gm'), to));
}

/**
 * 从 CHANGELOG 里切出某一版的正文。**与 updater.rs 的 section() 是同一套规矩**：
 * 认 `## [x.y.z]` 打头的行，到下一个二级标题为止
 * @param want 要哪一版
 * @returns 那一段 markdown；没有这一版就是 null
 */
function changelogSection(want) {
    const lines = readFileSync(changelogPath, 'utf8').split('\n').map(l => l.replace(/\r$/, ''));
    const head = `## [${want}]`;
    const body = [];
    let inside = false;
    for (const line of lines) {
        if (line.startsWith('## ')) {
            if (inside) break;
            inside = line.startsWith(head);
            continue;
        }
        if (inside) body.push(line);
    }
    return body.join('\n').trim() || null;
}

/* ---- 1. 先看清手里有什么 ---- */

if (!version) bail('用法：pnpm release <版本号>，例如 pnpm release 0.1.1');
if (!/^\d+\.\d+\.\d+$/.test(version)) bail(`版本号 ${version} 不是三段式（形如 0.1.1）`);

const current = JSON.parse(readFileSync(join(desktop, 'package.json'), 'utf8')).version;
const cmp = compareVersion(version, current);
if (publishCurrent) {
    if (cmp !== 0) bail(`--publish-current 只在版本号与当前一致时用（现 ${current}，给的是 ${version}）`);
} else if (cmp <= 0) {
    bail(`新版本号 ${version} 不比当前的 ${current} 大。要重发当前这一版就加 --publish-current`);
}

/* 更新说明先取：没有就停下。忘写更新说明正是这个脚本要防的事——
   发出去的版本说明是空的，用户那边看到的更新提示就是一句没头没尾的话 */
const notes = changelogSection(version);
if (!notes) bail(`CHANGELOG.md 里没有 ## [${version}] 那一段。先写更新说明，再发版`);

/* 品牌生成物必须与 app.brand.json 一致：不一致时构建出来的包会用上一个名字，
   而版本号已经改了，事后很难看出是漏跑 brand:sync */
run(process.execPath, [join(root, 'desktop', 'scripts', 'sync-brand.mjs'), '--check'], { cwd: root });

if (!process.env.GITEE_TOKEN && !skipUpload) bail('没设 GITEE_TOKEN（Gitee → 设置 → 私人令牌，勾 projects）');
if (!process.env.GITHUB_TOKEN && !skipUpload) bail('没设 GITHUB_TOKEN（GitHub → Settings → Developer settings → Personal access tokens，勾 repo）');

/* 私钥卫生。三条一起看：**在仓库外**最要紧——进了仓库就有可能被提交出去，
   而这个仓库曾经把真 key 提交进历史过（见 .gitignore 那条注释） */
const keyValue = process.env.TAURI_SIGNING_PRIVATE_KEY;
if (!keyValue && !skipBuild) bail(
    '没设 TAURI_SIGNING_PRIVATE_KEY。它要么是私钥文件路径，要么是私钥内容本身；\n' +
    '  私钥在 %USERPROFILE%\\.tauri\\catcodeai-uml.key，别拷进仓库'
);
if (keyValue && existsSync(keyValue)) {
    const real = realpathSync(keyValue);
    if (real.startsWith(root + sep)) {
        /* 在仓库里：那就必须有 .gitignore 兜着，而且没被 git 跟踪。缺一条都别发 */
        if (!gitText(['check-ignore', '-q', real]).ok) bail(`私钥在仓库里，且 .gitignore 没兜住它：${real}\n  在 .gitignore 里加上 *.key`);
        if (gitText(['ls-files', '--error-unmatch', real]).ok) bail(`私钥已经被 git 跟踪了：${real}\n  先 git rm --cached 再把它挪出仓库`);
    }
}

if (!skipBuild && !existsSync(join(desktop, 'node_modules', '@tauri-apps', 'cli', 'tauri.js')))
    bail('desktop/node_modules 里没有 @tauri-apps/cli，先在 desktop/ 下跑 pnpm install');

/* 官网要随这一版换。先探一次 SSH：免密没配好时，构建几分钟后才在最后一步失败最费事 */
if (!skipUpload) {
    if (!SITE_HOST) bail('没设 SITE_HOST（官网部署的 SSH 目标，例如 user@example.com）');
    const probe = spawnSync('ssh', [...SSH_OPTS, SITE_HOST, 'true'], { encoding: 'utf8' });
    if (probe.status !== 0) bail(
        `SSH 进不去 ${SITE_HOST}：${(probe.stderr ?? '').trim() || `退出码 ${probe.status}`}\n` +
        `  发版机要能用密钥免密登录，且 ${SITE_REMOTE} 要可写`
    );
}

/* 设置了 SOURCE_REPO 就核对 origin，避免把源码推错仓 */
if (!skipUpload && SOURCE_REPO) {
    const origin = gitText(['remote', 'get-url', 'origin']).out;
    /* Gitee 的 URL 一律小写，比对不能区分大小写 */
    const originRepo = origin.replace(/\/+$/, '').replace(/\.git$/i, '').split(/[\/:]/).pop();
    if (originRepo.toLowerCase() !== SOURCE_REPO.toLowerCase())
        bail(`origin 指向 ${origin}（识别的仓库是 ${originRepo || '空'}），不是 ${SOURCE_REPO}`);
}

/* 配置里那几处：开着签名、有公钥、端点就是这份清单。缺一条，构建出来的包要么没签名、
   要么根本不看这一份 latest.json，而两种症状都要等到用户那边才发现 */
const conf = JSON.parse(readFileSync(confPath, 'utf8'));
const updaterConf = conf.plugins?.updater;
if (conf.bundle?.createUpdaterArtifacts !== true) bail('tauri.conf.json 里 bundle.createUpdaterArtifacts 不是 true——构建不会出 .sig');
if (!updaterConf?.pubkey) bail('tauri.conf.json 里没有 plugins.updater.pubkey');
const endpoints = updaterConf.endpoints ?? [];
if (!endpoints.includes(GITEE.rawManifest) || !endpoints.includes(GITHUB.rawManifest))
    bail(`tauri.conf.json 的 endpoints 必须同时包含 ${GITEE.rawManifest} 与 ${GITHUB.rawManifest}`);
/* 本地联调那个逃生口绝不能在发版时开着：它放行 http 端点，等于允许别人拿明文换掉你的更新包 */
if (updaterConf.dangerousInsecureTransportProtocol) bail('tauri.conf.json 里开着 dangerousInsecureTransportProtocol（本地联调用的），发版前删掉');

/* 工作树要干净、分支要对。版本号一改就会混进别的改动里，
   到时候提交了什么、该提交什么都没法一眼看清。
   --skip-build 例外：那条路本来就是「上一次构建到一半崩了，接着走」，树里正躺着改好的版本号 */
if (process.env.XIAO_ALLOW_DIRTY !== '1' && !skipBuild && gitText(['status', '--porcelain']).out)
    bail('工作树不干净。先提交或用 XIAO_ALLOW_DIRTY=1 跳过这道检查（发版会把改动一起提交进去）');
const branch = gitText(['rev-parse', '--abbrev-ref', 'HEAD']).out;
if (branch !== 'master') bail(`当前在 ${branch} 分支上，发版只认 master`);

/* ---- 2. 改版本号（四处，各改各的形状） ---- */

if (publishCurrent) {
    console.log(`▸ 首发：版本号保持 ${version} 不动`);
} else {
    rewrite(join(desktop, 'package.json'), `"version": "\\d+\\.\\d+\\.\\d+"`, `"version": "${version}"`);
    rewrite(confPath, `"version": "\\d+\\.\\d+\\.\\d+"`, `"version": "${version}"`);
    rewrite(join(tauriDir, 'Cargo.toml'), `^version = "\\d+\\.\\d+\\.\\d+"$`, `version = "${version}"`);
    /* Cargo.lock 里 xiao-desktop 自己那一条。cargo 构建时也会顺手改，但那是在构建之后，
       而版本号与 CHANGELOG 要在同一个提交里落地。
       换行要被捕获：这个文件在工作树里是 CRLF（core.autocrlf=true 检出时转的），
       直接写死 \n 会一个也匹配不上，替换时也得原样还回去 */
    rewrite(
        join(tauriDir, 'Cargo.lock'),
        `name = "xiao-desktop"(\\r?\\n)version = "\\d+\\.\\d+\\.\\d+"`,
        (_m, nl) => `name = "xiao-desktop"${nl}version = "${version}"`,
    );
    console.log(`▸ 版本号 ${current} → ${version}`);
}

/* ---- 3. 构建并签名 ---- */

if (skipBuild) {
    console.log('▸ --skip-build：拿上一次的产物接着走');
} else {
    /* 上一版留下的 .sig / NSIS 安装包会和这一版挤在同一个目录，后面的数量检查会当场中止。
       只清打包产物（target/release/bundle/）：编译缓存与下载好的 NSIS 工具链一个不碰，
       改过版本号的那几个 crate 由 cargo 自己判重编，其余依赖照旧复用 */
    console.log('▸ 清理上一次的打包产物（src-tauri/target/release/bundle/）…');
    try {
        removeTree(join(tauriDir, 'target', 'release', 'bundle'));
    } catch (error) {
        bail(`清理打包产物失败：${error instanceof Error ? error.message : error}\n  先关掉正在占用它的进程（安装器 / 杀毒软件）再发版`);
    }

    console.log('▸ 构建（前端 + 内核运行时 + Rust）…');
    run(process.execPath, [join(desktop, 'node_modules', '@tauri-apps', 'cli', 'tauri.js'), 'build'], {
        cwd: desktop,
        env: {
            ...process.env,
            /* CI=true：私钥没设密码时 CLI 会去问 stdin，在脚本里就是永远等下去。
               带了它，口令缺省按空串处理（有口令照旧从 TAURI_SIGNING_PRIVATE_KEY_PASSWORD 透传） */
            CI: 'true',
            TAURI_SIGNING_PRIVATE_KEY: keyValue,
        },
    });
}

/* ---- 3.5 发版前的 E2E：在本次源码上真点一遍 ---- */
console.log('▸ 发布前 E2E（用例图 / 活动图入参校验）…');
run(process.execPath, [
    join(desktop, 'node_modules', '@tauri-apps', 'cli', 'tauri.js'),
    'build', '--no-bundle',
], { cwd: desktop });
run(process.execPath, [join(desktop, 'node_modules', '@playwright', 'test', 'cli.js'), 'test'], {
    cwd: desktop,
    env: { ...process.env, CI: 'true' },
});

/* 靠 .sig 找产物：Tauri 把签名放在产物旁边，名字是「产物全名 + .sig」。
   找产物本来就该这么找——NSIS 出的是 .exe 还是 .nsis.zip 不归我们管，
   跟着签名走就永远对得上。**找不到 .sig 必须停**：签名被静默关掉时发出去，
   所有客户端都会以「签名不对」拒掉这一版 */
const nsisDir = join(tauriDir, 'target', 'release', 'bundle', 'nsis');

/* --skip-build 复用产物时不会清 bundle：先把别的版本的包与 .sig 摘掉，只留这一版。
   正常构建前已经清过 bundle，这里再兜一道，防止旧名字的产物混进来 */
if (existsSync(nsisDir)) {
    for (const file of readdirSync(nsisDir)) {
        if (file.includes(`_${version}_`)) continue;
        try {
            removeTree(join(nsisDir, file));
        } catch (error) {
            bail(`清不掉旧产物 ${join(nsisDir, file)}：${error instanceof Error ? error.message : error}\n  先关掉正在占用它的进程（安装器 / 杀毒软件）再发版`);
        }
    }
}

const sigs = existsSync(nsisDir) ? readdirSync(nsisDir).filter(f => f.endsWith('.sig')) : [];
if (sigs.length === 0) bail(`没在 ${nsisDir} 里找到 .sig。构建时签名没跑成（看上面 CLI 的告警）`);
if (sigs.length > 1) bail(`${nsisDir} 里有 ${sigs.length} 个 .sig（${sigs.join(' ')}）。这一版该只出一个 NSIS 安装包，多出来的是产物没清干净：删掉 target/release/bundle/nsis 重发`);

const sigName = sigs[0];
const artifactName = sigName.slice(0, -'.sig'.length);
const artifactPath = join(nsisDir, artifactName);
if (!existsSync(artifactPath)) bail(`只有签名没有产物：${artifactPath} 不在`);
const signature = readFileSync(join(nsisDir, sigName), 'utf8').trim();
console.log(`▸ 产物 ${artifactName}（${(readFileSync(artifactPath).length / 1048576).toFixed(1)} MB），签名已就位`);

/* ---- 4. 两份清单：每家发行仓的下载地址各指各的 ---- */

const releaseUrl = `${GITEE.downloadBase}/v${version}/${encodeURIComponent(artifactName)}`;
const githubUrl = `${GITHUB.downloadBase}/v${version}/${encodeURIComponent(artifactName)}`;

/**
 * @param url 这份清单的安装包下载地址
 * @returns 清单全文
 */
function manifestTextOf(url) {
    /* mandatory 只在这次带 --mandatory 时写：普通版本不带这个键，客户端也就照旧等用户点 */
    return `${JSON.stringify({
        version,
        notes,
        ...(mandatory ? { mandatory: true } : {}),
        pub_date: new Date().toISOString(),
        platforms: { [PLATFORM]: { signature, url } },
    }, null, 2)}\n`;
}

const giteeManifest = manifestTextOf(releaseUrl);
const githubManifest = manifestTextOf(githubUrl);
/* 本机这份给官网打包用，指向 Gitee */
writeFileSync(manifestPath, giteeManifest);
console.log(`▸ 写好两份 latest.json（Gitee / GitHub）${mandatory ? '；重要版本，客户端启动即自动下载' : ''}`);

/* ---- 4.5 官网：按刚写好的清单重新打包 ----
   打包会重写 site/styles.css（构建产物之一），所以排在提交之前；部署要等附件传完，
   不然用户点下载链接会碰到还没上传的包 */
packSite();

/* ---- 5. 提交、打标签（本地先落定；推源码仓排在附件传完以后） ---- */

git(['add', 'desktop/package.json', 'desktop/src-tauri/tauri.conf.json', 'desktop/src-tauri/Cargo.toml', 'desktop/src-tauri/Cargo.lock', 'CHANGELOG.md', 'latest.json', 'desktop/scripts/release.mjs', 'app.brand.json', 'desktop/scripts/sync-brand.mjs', 'desktop/src/brand.ts', 'desktop/src-tauri/src/brand.rs', 'vscode-extension/brand.js', 'vscode-extension/package.json', 'desktop/index.html', 'desktop/mcp-worker.html']);
if (gitText(['diff', '--cached', '--quiet']).ok) {
    console.log('▸ 没有要提交的改动（重跑）');
} else {
    git(['commit', '-m', `发布 v${version}`, '-m', notes]);
}

const tag = `v${version}`;
if (!gitText(['rev-parse', '--verify', '--quiet', `refs/tags/${tag}`]).ok) git(['tag', tag]);

if (skipUpload) {
    /* 本地这一段照样落定（提交 + 打标签），推与传都留给下一次：
       补上传时重跑同一条命令，那时没有要提交的、标签也在，正好接着往下走 */
    console.log('▸ --skip-upload：只落在本地，分支、标签、发行版与官网都不动');
    console.log(`\n  latest.json 现在指着 ${releaseUrl}，而那一版发行版还没建——`);
    console.log('  已经装好的客户端会去拉它，拉到 404。补上传后再跑一次同一条命令即可');
    process.exit(0);
}

/* ---- 6. 发行版与附件：Gitee 与 GitHub 各传一份 ---- */

const giteeRelease = await ensureGiteeRelease();
const giteeAttachment = await uploadGitee(giteeRelease);
const githubRelease = await ensureGithubRelease();
await uploadGithub(githubRelease);
console.log(`▸ Gitee 发行版 https://gitee.com/${GITEE.owner}/${GITEE.repo}/releases/tag/${tag}`);
console.log(`▸ GitHub 发行版 https://github.com/${GITHUB.owner}/${GITHUB.repo}/releases/tag/${tag}`);

/* 清单里的地址是拼出来的，附件真实地址由 Gitee 给。两边对不上就说明拼错了——
   那种错客户端只表现为「下载失败」，不看这一行根本猜不到 */
if (giteeAttachment?.browser_download_url && giteeAttachment.browser_download_url !== releaseUrl)
    console.log(`  ⚠ Gitee 给的下载地址与清单里的不一致：\n    清单 ${releaseUrl}\n    实际 ${giteeAttachment.browser_download_url}`);

/* ---- 6.6 官网：把 4.5 打包好的那份覆盖到 web 根 ----
   排在这里是因为按钮指的那一版得已经能下载；再早一步，用户点下去就是 404 */
deploySite();

/* ---- 7. 推源码到两个仓库：清单必须排在推源码之后，
   否则 GitHub 上那份会被源码里的 Gitee 清单覆盖 ---- */

/* 标签与分支分开发：`push --tags` 会把本地所有旧标签一起推上去。
   GitHub 默认分支是 main，Gitee 是 master */
git(['push', 'origin', 'master']);
git(['push', '--force', 'origin', tag]);
git(['push', GITHUB.remote, 'master:main']);
git(['push', '--force', GITHUB.remote, tag]);
console.log(`▸ 已推送源码 master 与 ${tag} 到 Gitee 与 GitHub`);

/* ---- 8. 各自的清单写进各自的发行仓：**必须排在附件与推源码之后** ---- */

await publishGiteeManifest(giteeManifest);
await publishGithubManifest(githubManifest);
await verifyManifest(GITEE.rawManifest, version, 'Gitee');
await verifyManifest(GITHUB.rawManifest, version, 'GitHub');

console.log(`\n✓ v${version} 发完了。`);
console.log(`  官网已部署到 ${SITE_HOST}:${SITE_REMOTE}，下载按钮指向这一版`);
console.log(mandatory
    ? '  下一步：在装着旧版的那台机器上开一次应用，重要版本会自己开始下载并安装'
    : '  下一步：在装着旧版的那台机器上开一次应用，启动时会弹出更新框，点「立即更新」后下载安装');

/* ---- 下面是这一段用到的几件 ---- */

/**
 * 按这一版的清单重新打包官网。下载按钮的地址由 pack.mjs 从 latest.json 填进页面，
 * 所以这里不用传地址——清单先写好，页面才可能指对
 * @returns 无；打包失败当场中止
 */
function packSite() {
    console.log('▸ 按 latest.json 重新打包官网（site/）…');
    /* 走 cmd.exe：npm 在 Windows 上是 .cmd，Node 不给它直接 spawn（EINVAL），得由 cmd 解释 */
    run('cmd.exe', ['/d', '/s', '/c', 'npm run pack'], { cwd: siteDir });
}

/**
 * 把打包好的 site/dist 覆盖到 web 根，再确认线上页面指向这一版
 * @returns 无；部署或核对对不上当场中止
 */
function deploySite() {
    /* .gz 是 pack.mjs 为手动搬运用打的整包；服务器上是解开的文件，不需要它 */
    const entries = readdirSync(siteDist).filter(name => !name.endsWith('.gz'));
    const packed = spawnSync('tar', ['-czf', '-', '-C', 'dist', ...entries], { cwd: siteDir, maxBuffer: 256 * 1048576 });
    if (packed.status !== 0) bail(`打包 site/dist 失败：${(packed.stderr ?? '').toString().trim() || packed.error?.message}`);

    console.log(`▸ 部署官网到 ${SITE_HOST}:${SITE_REMOTE}…`);
    /* 覆盖解包，不删目录里已有的东西；解完把属主还给 www——root 解出来的是 root，
       而面板里改文件、备份与 nginx 缓存都按 www 来 */
    const deployed = spawnSync('ssh', [...SSH_OPTS, SITE_HOST,
        `tar -xzf - -C '${SITE_REMOTE}' && chown -R www:www '${SITE_REMOTE}'`,
    ], { input: packed.stdout, encoding: 'utf8' });
    if (deployed.status !== 0) bail(`官网部署失败：${(deployed.stderr ?? '').trim() || `退出码 ${deployed.status}`}`);

    /* 线上页面必须指到这一版：还指着上一版时，用户点「下载应用」拿到的就是旧包 */
    const check = spawnSync('ssh', [...SSH_OPTS, SITE_HOST, `grep -cF '${releaseUrl}' '${SITE_REMOTE}/index.html'`], { encoding: 'utf8' });
    const hits = Number((check.stdout ?? '').trim());
    if (check.status !== 0 || !hits) bail(`线上 index.html 里找不到 ${releaseUrl}\n  部署没落上，或者 latest.json 不是这一版`);
    console.log(`▸ 官网已更新（${hits} 处下载链接指向这一版）`);
}

/**
 * 建 Gitee 发行版；已经建过（重跑）就把那一份取回来接着传附件
 * @returns 发行版对象（要它的 id）
 */
async function ensureGiteeRelease() {
    const existing = await giteeFetch(`/releases/tags/${tag}`, { method: 'GET' }, { silent404: true });
    if (existing?.id) {
        console.log(`▸ Gitee 上 v${version} 的发行版已经在了，接着走`);
        return existing;
    }

    const created = await giteeFetch('/releases', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
            tag_name: tag,
            name: `v${version}`,
            body: notes,
            target_commitish: GITEE.branch,
            prerelease: 'false',
        }),
    });
    if (!created) bail(`建 Gitee 发行版 ${tag} 失败（看上面 Gitee 的回包）`);
    return created;
}

/**
 * 把安装包作为附件传到 Gitee 发行版
 * @param release 挂到哪个发行版；重跑时拿它查已有附件
 * @returns Gitee 回的那份附件信息；拿不到就算了（只是少一行核对）
 */
async function uploadGitee(release) {
    const existed = release.assets?.find(a => a.name === artifactName);
    if (existed) {
        console.log(`▸ ${artifactName} 已经在 Gitee 发行版上，跳过重复上传`);
        return existed;
    }

    const form = new FormData();
    form.append('file', new Blob([readFileSync(artifactPath)]), basename(artifactPath));
    console.log(`▸ 上传 ${artifactName} 到 Gitee…`);
    return giteeFetch(`/releases/${release.id}/attach_files`, { method: 'POST', body: form });
}

/**
 * 建 GitHub 发行版；已经建过（重跑）就把那一份取回来接着传附件
 * @returns 发行版对象（要它的 id）
 */
async function ensureGithubRelease() {
    const existing = await githubFetch(`/releases/tags/${tag}`, { method: 'GET' }, { silent404: true });
    if (existing?.id) {
        console.log(`▸ GitHub 上 v${version} 的发行版已经在了，接着走`);
        return existing;
    }

    const created = await githubFetch('/releases', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            tag_name: tag,
            name: `v${version}`,
            body: notes,
            target_commitish: GITHUB.branch,
            draft: false,
            prerelease: false,
        }),
    });
    if (!created) bail(`建 GitHub 发行版 ${tag} 失败（看上面 GitHub 的回包）`);
    return created;
}

/**
 * 把安装包作为附件传到 GitHub 发行版
 * @param release 挂到哪个发行版；重跑时拿它查已有附件
 * @returns 无；传不上去当场中止
 */
async function uploadGithub(release) {
    const existed = release.assets?.find(a => a.name === artifactName);
    if (existed) {
        console.log(`▸ 删除 GitHub 发行版上的旧 ${artifactName}，换成本次构建…`);
        const removed = await fetch(`${GITHUB.api}/releases/assets/${existed.id}`, {
            method: 'DELETE',
            headers: {
                Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
                Accept: 'application/vnd.github+json',
                'X-GitHub-Api-Version': '2022-11-28',
                'User-Agent': 'catUML-release',
            },
        });
        if (!removed.ok) bail(`删除 GitHub 旧附件失败 HTTP ${removed.status}：${(await removed.text()).slice(0, 600)}`);
    }

    console.log(`▸ 上传 ${artifactName} 到 GitHub…`);
    const res = await fetch(`${GITHUB.uploads}/${release.id}/assets?name=${encodeURIComponent(artifactName)}`, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
            Accept: 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28',
            'User-Agent': 'catUML-release',
            'Content-Type': 'application/octet-stream',
        },
        body: readFileSync(artifactPath),
    });
    if (!res.ok) bail(`上传 GitHub 附件失败 HTTP ${res.status}：${(await res.text()).slice(0, 600)}`);
}

/**
 * 把 Gitee 版清单写进发行仓。**必须排在上传之后**：清单先落地的话，
 * 已经装好的客户端会去拉一个还不存在的安装包
 * @param text 清单全文
 * @returns 无；写不进去当场中止
 */
async function publishGiteeManifest(text) {
    const path = '/contents/latest.json';
    /* Gitee 把「新建」与「更新」分成两个方法：新建 POST，更新 PUT 且必须带旧 sha。
       目录不存在时 Gitee 回的是空数组而不是 404，所以不能只看 null */
    const current = await giteeFetch(`${path}?ref=${GITEE.branch}`, { method: 'GET' }, { silent404: true });
    const existing = Array.isArray(current) ? null : current;
    const saved = await giteeFetch(path, {
        method: existing?.sha ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            content: Buffer.from(text, 'utf8').toString('base64'),
            message: `发布 v${version}`,
            branch: GITEE.branch,
            ...(existing?.sha ? { sha: existing.sha } : {}),
        }),
    });
    if (!saved) bail(`Gitee 发行仓的 latest.json 没写进去。${GITEE.owner}/${GITEE.repo} 要存在，且默认分支叫 ${GITEE.branch}`);
    console.log(`▸ Gitee 清单已写进发行仓 ${GITEE.owner}/${GITEE.repo}`);
}

/**
 * 把 GitHub 版清单写进发行仓
 * @param text 清单全文
 * @returns 无；写不进去当场中止
 */
async function publishGithubManifest(text) {
    const path = '/contents/latest.json';
    const current = await githubFetch(`${path}?ref=${GITHUB.branch}`, { method: 'GET' }, { silent404: true });
    const saved = await githubFetch(path, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            content: Buffer.from(text, 'utf8').toString('base64'),
            message: `发布 v${version}`,
            branch: GITHUB.branch,
            ...(current?.sha ? { sha: current.sha } : {}),
        }),
    });
    if (!saved) bail(`GitHub 发行仓的 latest.json 没写进去。${GITHUB.owner}/${GITHUB.repo} 要存在，且默认分支叫 ${GITHUB.branch}`);
    console.log(`▸ GitHub 清单已写进发行仓 ${GITHUB.owner}/${GITHUB.repo}`);
}

/**
 * 用**匿名**视角把清单读一遍。更新器不带任何凭据，这里读不到，
 * 用户那边就是「检查更新失败」——发完当场发现，比事后猜强
 * @param url 清单 raw 地址
 * @param want 刚发出去的版本号
 * @param label 哪一家，出错时好定位
 * @returns 无；匿名读不到当场中止
 */
async function verifyManifest(url, want, label) {
    const deadline = Date.now() + 120_000;
    let note = '还没取到';
    while (true) {
        /* redirect: manual 是为了分清两层：gitee.com 回 302 = 源站已经认得这个文件，
           真正取字节的 raw.giteeusercontent.com 对新文件要几十秒才铺开；GitHub raw 直接 200 */
        try {
            const res = await fetch(`${url}?t=${Date.now()}`, { redirect: 'manual' });
            const target = res.headers.get('location');
            const redirected = res.status >= 300 && res.status < 400 && Boolean(target);
            const body = redirected
                ? await fetch(target).then(r => (r.ok ? r.json() : null)).catch(() => null)
                : res.ok ? await res.json().catch(() => null) : null;

            if (body?.version === want) {
                console.log(`▸ ${label} 清单匿名可读已确认：${url}`);
                return;
            }
            note = body?.version ? `读到的是 v${body.version}`
                : redirected ? '重定向后内容还没铺开'
                : `HTTP ${res.status}`;
        } catch (error) {
            note = `网络请求失败：${error instanceof Error ? error.message : String(error)}`;
        }
        if (Date.now() >= deadline) break;
        await new Promise(r => setTimeout(r, 5000));
    }
    bail(`${label} 更新清单匿名读不到（${note}）：${url}\n  发行仓必须是公开仓，默认分支叫 ${label === 'Gitee' ? GITEE.branch : GITHUB.branch}\n  清单已经写进去了；等 raw 铺开后重跑同一条命令（--publish-current --skip-build）`);
}

/**
 * 打一次 Gitee API
 * @param path 拼在 API 根后面的路径
 * @param init fetch 的那一份
 * @param silent404 404 是否当成「还没有这个文件」静默返回，不往终端打错话
 * @returns 解析出来的 JSON；出错或对方没回内容就是 null（缘由已打在终端上）
 */
async function giteeFetch(path, init, { silent404 = false } = {}) {
    const res = await fetch(`${GITEE.api}${path}`, {
        ...init,
        headers: { Authorization: `token ${process.env.GITEE_TOKEN}`, ...(init.headers ?? {}) },
    });
    const text = await res.text();
    if (!res.ok) {
        if (silent404 && res.status === 404) return null;
        console.error(`✗ Gitee ${path} HTTP ${res.status}：${text.slice(0, 600)}`);
        return null;
    }
    return text ? JSON.parse(text) : null;
}

/**
 * 打一次 GitHub API
 * @param path 拼在 API 根后面的路径
 * @param init fetch 的那一份
 * @param silent404 404 是否当成「还没有这个文件」静默返回，不往终端打错话
 * @returns 解析出来的 JSON；出错或对方没回内容就是 null（缘由已打在终端上）
 */
async function githubFetch(path, init, { silent404 = false } = {}) {
    const res = await fetch(`${GITHUB.api}${path}`, {
        ...init,
        headers: {
            Accept: 'application/vnd.github+json',
            Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
            'X-GitHub-Api-Version': '2022-11-28',
            'User-Agent': 'catUML-release',
            ...(init.headers ?? {}),
        },
    });
    const text = await res.text();
    if (!res.ok) {
        if (silent404 && res.status === 404) return null;
        console.error(`✗ GitHub ${path} HTTP ${res.status}：${text.slice(0, 600)}`);
        return null;
    }
    return text ? JSON.parse(text) : null;
}

/**
 * 按点逐段比两个版本号
 * @param a 左边
 * @param b 右边
 * @returns a>b 是 1，相等 0，a<b 是 -1
 */
function compareVersion(a, b) {
    const pa = a.split('.').map(Number);
    const pb = b.split('.').map(Number);
    for (let i = 0; i < 3; i++) {
        if (pa[i] !== pb[i]) return pa[i] > pb[i] ? 1 : -1;
    }
    return 0;
}
