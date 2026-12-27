/*
 * worker 读取样式桥文件，串行调用桌面端共用的 SVG 管道。
 * 串行闸复刻自 node 版 renderPipeline：样式档与顺序图对象档是页面全局态，并发会互踩。
 * 用户样式走 style.json 桥文件（桌面端每次改样式都镜像一份；worker 是另一个进程，
 * 读桥是它拿样式的正路，不赌两个 WebView2 窗口共享 localStorage）。
 */

import { renderDiagram, rasterSize } from '../umlTool/render.ts';
import { SEQUENCE_OBJECTS } from '../umlTool/constants.ts';
import type { StyleValues } from '../umlTool/diagramStyles/styleDefs.ts';
import { readBridge } from '../tauri.ts';
import type { DiagramSpec } from '../umlTool/validation/validation.ts';

/** 样式桥文件的形状：六种图各一份改值表 + 顺序图对象呈现档 + 用例图布局档（styleStore.mirrorToFile 写的那份） */
type StyleBundle = Record<string, StyleValues | string> & { seqObjMode?: string; ucLayout?: string };

/** 串行闸的尾巴：失败不断链（下一张照常画） */
let chain: Promise<unknown> = Promise.resolve();

/**
 * @param input 已校验的图源
 * @param frozen 图里冻着的那套样式（editUml 重渲用）；不传才读桥文件当前值
 * @param frozenRouting 图里冻着的类图走线档（editUml 重渲用）；不传才读桥文件当前值
 * @returns SVG、回执像素尺寸和实际使用的样式与走线档
 */
export async function renderInWorker(input: DiagramSpec, frozen?: StyleValues, frozenRouting?: 'elk' | 'own') {
    const run = chain.then(async () => {
        const bundle = await styleBundle();
        SEQUENCE_OBJECTS.bce = bundle?.seqObjMode === 'bce';
        const current = bundle?.[input.kind];
        const style = frozen ?? (typeof current === 'object' && current ? current : {});
        const routing: 'elk' | 'own' = frozenRouting ?? (bundle?.routing === 'own' ? 'own' : 'elk');
        const ucLayout = bundle?.ucLayout === 'bands' ? 'bands' : 'stress';

        const { svg, width, height } = await renderDiagram(input, { style, routing, ucLayout });
        // 回执用导出像素尺寸，不实际生成位图。
        const size = rasterSize(width, height);
        return { svg, width: size.width, height: size.height, style, routing };
    });
    chain = run.catch(() => undefined);
    return run;
}

/** 每张图渲染前现读一遍桥文件：桌面端改完样式，下一张立刻生效（与 node 版同一时序） */
async function styleBundle(): Promise<StyleBundle | undefined> {
    const text = await readBridge('style.json');
    if (!text) return undefined;
    try {
        return JSON.parse(text);
    } catch {
        return undefined;   /* 没配过样式或桥还没写出来：按默认画 */
    }
}
