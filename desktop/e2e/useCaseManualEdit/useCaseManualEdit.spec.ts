/*
 * 用例图手改的 E2E：一条画带 include / extend 的图，进手改区拖节点、撤回、存盘，
 * 再退出来重新进——标记、线型、拖动后的位置都得原样还在；
 * 一条用空白用例图拖用例，验标题相对视口的位置不跟着动。
 *
 * 图落在本次专用的临时目录里；测完（成功失败都算）把图、索引条目与目录一并删掉。
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Locator } from '@playwright/test';
import { test, expect } from '../fixtures.ts';
import type { Page } from '../fixtures.ts';
import { cleanupArtifacts, trackArtifact } from '../app-state.ts';
import { drawDiagram, expectAccepted, openComposer, USECASE_SHOWCASE } from '../helpers.ts';

/** 一条虚线连线要看住的样式 */
type EdgeLook = { cls: string; dash: string; width: string };

/** @returns 查看器头上的「✏️ 手改」 */
function manualButton(page: Page): Locator {
    return page.locator('button', { hasText: '手改' }).first();
}

/**
 * @param page 应用页面
 * @returns 无；点开手改区，等到重画的那张 SVG 出来
 */
async function enterManual(page: Page): Promise<void> {
    await manualButton(page).click();
    await expect(page.locator('.manual-panel .manual-canvas svg')).toBeVisible();
}

/**
 * 照弹窗里「用例图」那颗按钮的空白画布画一张：一颗用例，没有参与者与连线
 * @param page 应用页面 @param root 本次专用的临时目录
 * @returns 无；弹窗收起、查看器里的 SVG 露面即算画好
 */
async function drawBlankUseCase(page: Page, root: string): Promise<void> {
    await openComposer(page);
    await page.getByRole('button', { name: '用例图', exact: true }).click();
    await expect(page.locator('textarea.dialog-area')).toHaveValue(/"useCases": \[\s*\{\s*"id": "u1",\s*"label": "用例1"\s*\}\s*\]/);
    await page.locator('input[placeholder="order-model"]').fill('空白用例图');
    await page.locator('.model-row input').fill(root);
    await expectAccepted(page, '用例图');
    await page.getByRole('button', { name: '画', exact: true }).click();
    await expect(page.locator('.dialog-paged')).toBeHidden();
    await expect(page.locator('.viewer-canvas svg')).toBeVisible();
}

/**
 * 标题相对视口（.manual-canvas 的可见框）的位置：滚动、缩放、画布外扩都算进去
 * @param page 应用页面
 * @returns 位置（两位小数）；拖动元素前后照这一份比
 */
function frameOf(page: Page): Promise<{ x: number; y: number }> {
    return page.evaluate(() => {
        const canvas = document.querySelector('.manual-canvas') as HTMLElement | null;
        const title = document.querySelector('.manual-canvas g.xiao-title') as SVGGraphicsElement | null;
        if (!canvas || !title) throw new Error('画布或标题不在');
        const c = canvas.getBoundingClientRect(), t = title.getBoundingClientRect();
        const r2 = (n: number): number => Math.round(n * 100) / 100;
        return { x: r2(t.left - c.left), y: r2(t.top - c.top) };
    });
}

/** @param page 应用页面 @param label 节点上的字 @returns 那颗节点组（标题/参与者/用例都按字认） */
function node(page: Page, label: string): Locator {
    return page.locator('.manual-canvas g[data-node]').filter({ hasText: label }).first();
}

/**
 * @param locator 节点组
 * @returns 它 translate 里的坐标（重画后按两位小数落）
 */
async function translateOf(locator: Locator): Promise<{ x: number; y: number }> {
    const found = /translate\(([-\d.]+),\s*([-\d.]+)\)/.exec(await locator.getAttribute('transform') ?? '');
    if (!found) throw new Error('节点上没有 translate');
    return { x: Number(found[1]), y: Number(found[2]) };
}

/**
 * 从节点中心按住，拖一段屏幕距离
 * @param page 应用页面 @param locator 要拖的节点 @param dx 横向位移 @param dy 纵向位移
 * @returns 无；多等一会儿让 60ms 节流的那次重画落定
 */
async function dragNode(page: Page, locator: Locator, dx: number, dy: number): Promise<void> {
    const box = await locator.boundingBox();
    if (!box) throw new Error('节点不在画面上');
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(150);
}

/** @returns 每条虚线连线的 class、虚线节奏与粗细；存盘前后照这一份比 */
function dashedEdges(page: Page): Promise<EdgeLook[]> {
    return page.locator('.manual-canvas line.edge-pattern-dashed').evaluateAll(lines => lines.map(line => ({
        cls: line.getAttribute('class') ?? '',
        dash: line.getAttribute('stroke-dasharray') ?? '',
        width: line.getAttribute('stroke-width') ?? '',
    })));
}

/** @returns 贴线标签上的字（«include» / «extend»） */
function edgeLabels(page: Page): Promise<string[]> {
    return page.locator('.manual-canvas g.edgeLabel text').allTextContents();
}

/**
 * @param page 应用页面 @returns 无；断言两条 include、一条 extend 的标记与虚线都在
 */
async function expectMarks(page: Page): Promise<void> {
    const labels = await edgeLabels(page);
    expect(labels.filter(text => text.includes('include'))).toHaveLength(2);
    expect(labels.filter(text => text.includes('extend'))).toHaveLength(1);
    const edges = await dashedEdges(page);
    expect(edges).toHaveLength(3);
    expect(edges.every(edge => edge.dash !== '')).toBe(true);
}

/**
 * 量每块画布里 include/extend 标签的字形框，跟参与者、用例实际画出来的形状求交
 * （标签的字带旋转、节点组的方框四角是空的，拿组的方框比会误报）
 * @param page 应用页面
 * @param scope 画布容器（查看器或手改区）
 * @param nodeSelector 节点组的选择器
 * @returns 压上了的记录（标签字 + 节点字）；空数组就是各在其位
 */
function labelNodeHits(page: Page, scope: string, nodeSelector: string): Promise<string[]> {
    return page.evaluate(([scopeSel, nodeSel]) => {
        const canvas = document.querySelector(scopeSel);
        if (!canvas) return [`${scopeSel} 不在`];
        type Shape = (x: number, y: number) => boolean;

        /* 一个元素画出来的范围：椭圆按椭圆算，其余按屏幕方框 */
        const shapeOf = (el: Element): Shape => {
            const rect = el.getBoundingClientRect();
            if (el.tagName === 'ellipse') {
                const cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2;
                const rx = rect.width / 2 || 1, ry = rect.height / 2 || 1;
                return (x, y) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;
            }
            return (x, y) => x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
        };
        const partsOf = (el: Element): Element[] => el.tagName === 'g'
            ? Array.from(el.querySelectorAll('ellipse, path, rect, polygon, text'))
            : [el];

        /* 节点按 data-node 归并：参与者那块白遮挡椭圆跟火柴人是同一颗；标题不算节点 */
        const nodes = new Map<string, { text: string; shapes: Shape[] }>();
        for (const el of canvas.querySelectorAll(nodeSel)) {
            if ((el.getAttribute('class') ?? '').includes('xiao-title')) continue;
            const id = el.getAttribute('data-node') ?? el.getAttribute('id') ?? '';
            const node = nodes.get(id) ?? { text: '', shapes: [] };
            if (el.tagName === 'g') node.text = (el.textContent ?? '').trim();
            node.shapes.push(...partsOf(el).map(shapeOf));
            nodes.set(id, node);
        }

        /* 标签的字带 rotate：取本地 bbox 四角经 CTM 落到屏幕，得到一块斜着的字形框 */
        const quadOf = (text: SVGGraphicsElement): number[][] => {
            const box = text.getBBox(), matrix = text.getScreenCTM();
            if (!matrix) return [];
            return [[box.x, box.y], [box.x + box.width, box.y],
                [box.x + box.width, box.y + box.height], [box.x, box.y + box.height]]
                .map(([x, y]) => [matrix.a * x + matrix.c * y + matrix.e, matrix.b * x + matrix.d * y + matrix.f]);
        };

        /* 字形框里横竖各取几格采样点，落进哪个节点的形状就算压上 */
        const hits: string[] = [];
        for (const mark of canvas.querySelectorAll('g.edgeLabel')) {
            const text = mark.querySelector('text') as SVGGraphicsElement | null;
            const quad = text ? quadOf(text) : [];
            if (quad.length !== 4) continue;
            const [[tlx, tly], [trx, try_], [brx, bry], [blx, bly]] = quad as [number, number][];
            for (const node of nodes.values()) {
                let hit = false;
                for (let i = 0; !hit && i <= 16; i++) {
                    const u = i / 16;
                    const topX = tlx + (trx - tlx) * u, topY = tly + (try_ - tly) * u;
                    const bottomX = blx + (brx - blx) * u, bottomY = bly + (bry - bly) * u;
                    for (let j = 0; j <= 4; j++) {
                        const v = j / 4;
                        const x = topX + (bottomX - topX) * v, y = topY + (bottomY - topY) * v;
                        if (node.shapes.some(inside => inside(x, y))) { hit = true; break; }
                    }
                }
                if (hit) hits.push(`「${(mark.textContent ?? '').trim()}」压住了「${node.text}」`);
            }
        }
        return hits;
    }, [scope, nodeSelector] as const);
}

test('用例图手改：存盘后标记与线型不丢、撤回退回原位、拖动位置原样还在', async ({ appPage }) => {
    const root = mkdtempSync(join(tmpdir(), 'xiao-e2e-usecase-'));
    trackArtifact(root);
    try {
        /* 第一段：画图 → 进手改，标记与线型先验一遍；查看器与手改区各查一次标签压没压节点
           （只判排版算法算出来的位置；后面用户自己拖动撞到一起的不在此列） */
        await drawDiagram(appPage, { root, name: '手改校验', input: USECASE_SHOWCASE, kind: '用例图' });
        expect(await labelNodeHits(appPage, '.viewer-canvas', 'g.node')).toEqual([]);

        await enterManual(appPage);
        await expectMarks(appPage);
        expect(await labelNodeHits(appPage, '.manual-canvas', '[data-node]')).toEqual([]);
        const edgesBefore = await dashedEdges(appPage);

        /* 第二段：挪一个用例、再挪一个参与者；撤回一下只该退掉参与者那一步 */
        const useCase = node(appPage, '查询商品');
        const actor = node(appPage, '学生');
        const useCaseHome = await translateOf(useCase);
        const actorHome = await translateOf(actor);

        await dragNode(appPage, useCase, 90, 50);
        const useCaseMoved = await translateOf(useCase);
        expect(useCaseMoved).not.toEqual(useCaseHome);

        await dragNode(appPage, actor, 60, 40);
        expect(await translateOf(actor)).not.toEqual(actorHome);

        await appPage.getByRole('button', { name: '撤回', exact: true }).click();
        await expect.poll(() => translateOf(actor)).toEqual(actorHome);
        expect(await translateOf(useCase)).toEqual(useCaseMoved);

        /* 第三段：存盘 → 退出去再进来，读的是盘上那份，标记、线型与位置都得照旧 */
        const saveButton = appPage.getByRole('button', { name: '保存', exact: true });
        await saveButton.click();
        await expect(saveButton).toBeDisabled();

        await appPage.getByRole('button', { name: '‹ 返回' }).click();
        await expect(manualButton(appPage)).toBeVisible();
        await enterManual(appPage);

        await expectMarks(appPage);
        expect(await dashedEdges(appPage)).toEqual(edgesBefore);
        expect(await translateOf(node(appPage, '查询商品'))).toEqual(useCaseMoved);
        expect(await translateOf(node(appPage, '学生'))).toEqual(actorHome);

        /* 收尾：退出手改区——应用只拉这一次，别把后面的用例留在工作区里 */
        await appPage.getByRole('button', { name: '‹ 返回' }).click();
        await expect(appPage.locator('.viewer-canvas svg')).toBeVisible();
    } finally {
        cleanupArtifacts();
    }
});

test('用例图手改：拖动用例不改变标题相对视口的位置（空白用例图）', async ({ appPage }) => {
    const root = mkdtempSync(join(tmpdir(), 'xiao-e2e-usecase-view-'));
    trackArtifact(root);
    try {
        /* 空白用例图只有一颗用例与图名：拖它，画布与视图窗口都不该跟着内容走 */
        await drawBlankUseCase(appPage, root);
        await enterManual(appPage);
        /* 进工作区那一下要先适配、再居中（两帧之内）：等它落定再记基准 */
        await appPage.waitForTimeout(200);
        const before = await frameOf(appPage);

        const useCase = node(appPage, '用例1');
        const home = await translateOf(useCase);
        await dragNode(appPage, useCase, 90, 50);
        expect(await translateOf(useCase)).not.toEqual(home);

        /* 用例确实挪了，标题相对视口的位置不该动（留 1px 容差：像素尺寸取整那一档） */
        const after = await frameOf(appPage);
        expect(Math.abs(after.x - before.x)).toBeLessThanOrEqual(1);
        expect(Math.abs(after.y - before.y)).toBeLessThanOrEqual(1);

        /* 收尾：拖过就有没保存的改动，返回时会问一句——这次改动不要了 */
        await appPage.getByRole('button', { name: '‹ 返回' }).click();
        await appPage.getByRole('button', { name: '不保存', exact: true }).click();
        await expect(appPage.locator('.viewer-canvas svg')).toBeVisible();
    } finally {
        cleanupArtifacts();
    }
});
