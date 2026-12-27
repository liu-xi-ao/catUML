/**
 * 打商店用的 MSIX：布局 → 清单 → MakeAppx → 签名。
 *
 * 前置：先构建商店版壳（更新器不启动）：
 *   pnpm tauri build --features store --no-bundle
 * 再打 MSIX：
 *   node scripts/build-msix.mjs --identity src-tauri/msix/identity.json --cert <pfx> [--cert-password <口令>]
 *
 * identity.json 里的三个标识值必须与 Partner Center「应用标识」逐字一致，
 * 差一个字符商店就会以「发布者不匹配」拒收。
 */

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import sharp from 'sharp';

const here = dirname(fileURLToPath(import.meta.url));
const desktop = resolve(here, '..');
const tauriDir = join(desktop, 'src-tauri');
const targetDir = join(tauriDir, 'target');
const layout = join(targetDir, 'msix', 'layout');
const outDir = join(targetDir, 'msix');

/**
 * 解析命令行参数，缺省值都落在仓库内
 * @param argv 去掉 node 与脚本名之后的参数
 * @returns 全部选项
 */
function parseArgs(argv) {
    const args = { identity: join(tauriDir, 'msix', 'identity.json'), cert: null, certPassword: '', noSign: false, out: null };
    for (let i = 0; i < argv.length; i++) {
        const key = argv[i];
        if (key === '--identity') args.identity = resolve(argv[++i]);
        else if (key === '--cert') args.cert = resolve(argv[++i]);
        else if (key === '--cert-password') args.certPassword = argv[++i];
        else if (key === '--no-sign') args.noSign = true;
        else if (key === '--out') args.out = resolve(argv[++i]);
        else if (key === '--help' || key === '-h') {
            console.log('用法：node scripts/build-msix.mjs [--identity 文件] [--cert pfx] [--cert-password 口令] [--no-sign] [--out 文件]');
            process.exit(0);
        } else fail(`不认识的参数：${key}`);
    }
    return args;
}

/**
 * 读标识文件并补齐默认值。版本号取 tauri.conf.json，MSIX 要求四段
 * @param file identity.json 路径
 * @returns 已经校验过的标识
 */
function loadIdentity(file) {
    if (!existsSync(file)) {
        fail(`找不到标识文件：${file}\n复制 src-tauri/msix/identity.example.json，按 Partner Center 的值填好再跑`);
    }
    const raw = JSON.parse(readFileSync(file, 'utf8'));
    for (const key of ['name', 'publisher', 'displayName', 'publisherDisplayName']) {
        if (!raw[key]) fail(`标识文件缺 ${key}：${file}`);
    }
    const config = JSON.parse(readFileSync(join(tauriDir, 'tauri.conf.json'), 'utf8'));
    const version = normalizeVersion(raw.version ?? config.version);
    if (!/^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$/.test(version)) fail(`版本号不合规：${version}`);
    return { ...raw, version };
}

/**
 * 把 0.3.32 补成 MSIX 要求的 0.3.32.0；已经是四段就原样用
 * @param version 配置里的版本号
 * @returns 四段版本号
 */
function normalizeVersion(version) {
    const parts = String(version).split('.');
    while (parts.length < 4) parts.push('0');
    return parts.join('.');
}

/**
 * 找到 Windows SDK 里的工具，优先 x64、取最高版本
 * @param tool makeappx.exe 或 signtool.exe
 * @returns 可执行文件绝对路径
 */
function resolveSdkTool(tool) {
    const roots = ['C:/Program Files (x86)/Windows Kits/10/bin', 'C:/Program Files/Windows Kits/10/bin'];
    const versions = roots
        .flatMap((root) => (existsSync(root) ? readdirSync(root) : []))
        .filter((name) => /^\d+\.\d+\.\d+\.\d+$/.test(name))
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
        .reverse();
    for (const version of versions) {
        for (const root of roots) {
            const candidate = join(root, version, 'x64', tool);
            if (existsSync(candidate)) return candidate;
        }
    }
    fail(`没找到 ${tool}，装一个 Windows 10/11 SDK`);
}

/**
 * 清空并搭好 MSIX 布局：壳、资源、图标都按安装后的样子摊进去
 * @param identity 标识（清单用）
 * @returns 无
 */
async function prepareLayout(identity) {
    const exe = join(targetDir, 'release', 'xiao-desktop.exe');
    if (!existsSync(exe)) fail(`没有商店版壳：${exe}\n先跑 pnpm tauri build --features store --no-bundle`);

    removeTree(layout);
    mkdirSync(join(layout, 'Assets'), { recursive: true });

    copyFileSync(exe, join(layout, 'xiao-desktop.exe'));
    copyTree(join(tauriDir, 'resources', 'editor'), join(layout, 'editor'));
    copyTree(join(tauriDir, 'resources', 'icon-handler'), join(layout, 'icon-handler'));
    copyFileSync(join(tauriDir, 'icons', 'xiao-file.ico'), join(layout, 'xiao-file.ico'));

    await writeAssets();
    writeFileSync(join(layout, 'AppxManifest.xml'), manifestXml(identity), 'utf8');
}

/**
 * 从 icon.png 生成商店要求的四张图，缺一张清单就不合法
 * @returns 无
 */
async function writeAssets() {
    const source = join(tauriDir, 'icons', 'icon.png');
    const square = (size) => sharp(source).resize(size, size, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } });
    await square(50).png().toFile(join(layout, 'Assets', 'StoreLogo.png'));
    await square(44).png().toFile(join(layout, 'Assets', 'Square44x44Logo.png'));
    await square(150).png().toFile(join(layout, 'Assets', 'Square150x150Logo.png'));

    const wide = await sharp({ create: { width: 310, height: 150, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
        .png()
        .toBuffer();
    const face = await square(150).png().toBuffer();
    await sharp(wide)
        .composite([{ input: face, left: 80, top: 0 }])
        .png()
        .toFile(join(layout, 'Assets', 'Wide310x150Logo.png'));
}

/**
 * 生成清单：全信任桌面应用 + .xiao 文件关联
 * @param identity 标识
 * @returns 清单 XML
 */
function manifestXml(identity) {
    const esc = (text) => String(text)
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;');
    return `<?xml version="1.0" encoding="utf-8"?>
<Package
  xmlns="http://schemas.microsoft.com/appx/manifest/foundation/windows10"
  xmlns:uap="http://schemas.microsoft.com/appx/manifest/uap/windows10"
  xmlns:rescap="http://schemas.microsoft.com/appx/manifest/foundation/windows10/restrictedcapabilities"
  IgnorableNamespaces="uap rescap">

  <Identity Name="${esc(identity.name)}" Publisher="${esc(identity.publisher)}" Version="${identity.version}" ProcessorArchitecture="x64" />

  <Properties>
    <DisplayName>${esc(identity.displayName)}</DisplayName>
    <PublisherDisplayName>${esc(identity.publisherDisplayName)}</PublisherDisplayName>
    <Logo>Assets\\StoreLogo.png</Logo>
  </Properties>

  <Dependencies>
    <TargetDeviceFamily Name="Windows.Desktop" MinVersion="10.0.17763.0" MaxVersionTested="10.0.22621.0" />
  </Dependencies>

  <Resources>
    <Resource Language="zh-CN" />
    <Resource Language="en-US" />
  </Resources>

  <Applications>
    <Application Id="App" Executable="xiao-desktop.exe" EntryPoint="Windows.FullTrustApplication">
      <uap:VisualElements
        DisplayName="${esc(identity.displayName)}"
        Description="UML 绘图工具"
        BackgroundColor="transparent"
        Square150x150Logo="Assets\\Square150x150Logo.png"
        Square44x44Logo="Assets\\Square44x44Logo.png">
        <uap:DefaultTile Wide310x150Logo="Assets\\Wide310x150Logo.png" />
      </uap:VisualElements>
      <Extensions>
        <uap:Extension Category="windows.fileTypeAssociation">
          <uap:FileTypeAssociation Name="xiao">
            <uap:SupportedFileTypes>
              <uap:FileType>.xiao</uap:FileType>
            </uap:SupportedFileTypes>
          </uap:FileTypeAssociation>
        </uap:Extension>
      </Extensions>
    </Application>
  </Applications>

  <Capabilities>
    <rescap:Capability Name="runFullTrust" />
  </Capabilities>
</Package>
`;
}

/**
 * MakeAppx 打包；失败时把它的原始输出整段抛出来，别只留一句「打包失败」
 * @param out 产物路径
 * @returns 无
 */
function packMsix(out) {
    const makeappx = resolveSdkTool('makeappx.exe');
    mkdirSync(dirname(out), { recursive: true });
    execFileSync(makeappx, ['pack', '/d', layout, '/p', out, '/o'], { stdio: 'inherit' });
}

/**
 * 用给定的 pfx 签名。商店上传要求清单里的 Publisher 与证书主题一致
 * @param file MSIX 路径
 * @param cert pfx 路径
 * @param password pfx 口令
 * @returns 无
 */
function signMsix(file, cert, password) {
    const signtool = resolveSdkTool('signtool.exe');
    const args = ['sign', '/fd', 'SHA256', '/f', cert];
    if (password) args.push('/p', password);
    args.push(file);
    execFileSync(signtool, args, { stdio: 'inherit' });
}

/**
 * 删一棵树。仓库路径带中文，Node 24 的 rmSync/cpSync 在这类路径上会静默失败或抛 errno 0，
 * 所以自己走 unlink/rmdir（与 scripts/prepare-runtime.mjs 的处理一致）
 * @param at 要删的目录
 * @returns 无
 */
function removeTree(at) {
    if (!existsSync(at)) return;
    if (!statSync(at).isDirectory()) { unlinkSync(at); return; }
    for (const name of readdirSync(at)) removeTree(join(at, name));
    rmdirSync(at);
}

/**
 * 递归复制目录，理由同上：不用 cpSync
 * @param from 源目录
 * @param to 目标目录
 * @returns 无
 */
function copyTree(from, to) {
    mkdirSync(to, { recursive: true });
    for (const name of readdirSync(from)) {
        const src = join(from, name);
        const dest = join(to, name);
        if (statSync(src).isDirectory()) copyTree(src, dest);
        else copyFileSync(src, dest);
    }
}

/**
 * 报错并退出：打包链上下文的错误都不该继续往下走
 * @param message 给用户看的原因
 * @returns 不返回
 */
function fail(message) {
    console.error(`\n✗ ${message}\n`);
    process.exit(1);
}

const args = parseArgs(process.argv.slice(2));
const identity = loadIdentity(args.identity);
const out = args.out ?? join(outDir, `${identity.name}_${identity.version}_x64.msix`);

await prepareLayout(identity);
packMsix(out);
if (!args.noSign) {
    if (!args.cert) fail('没给签名证书。商店上传虽然会重签，但包里必须带一份匹配 Publisher 的签名；' + '\n用 --cert <pfx> 指定，或先 --no-sign 只为检查布局');
    signMsix(out, args.cert, args.certPassword);
}
console.log(`\n✓ ${out}`);
