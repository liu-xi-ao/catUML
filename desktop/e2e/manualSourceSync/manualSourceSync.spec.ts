/*
 * 手改存盘回写源的 E2E：用例图与类图各画一张，进手改区把右侧每个元素按钮都点一遍
 * （点一下按钮、在画布上点一下，落一颗元素），再从一颗元素内部拖到另一颗里画一条线；
 * 拖动已有的元素只挪位置、不删除；再点元素右上角的叉，用例图删掉一颗用例、类图删掉两颗类。
 * 保存、退出手改区后，右侧源栏的 JSON 应当只剩改完后的元素与连线（位置不在源里，
 * 挪过的元素照旧在名单上）。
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
import { drawDiagram, USECASE_SHOWCASE } from '../helpers.ts';

/** 类图样例：三颗类、一条关系；手改时删掉 Item 与 Payable，只留 Order 与后加的两颗 */
const CLASS_SHOWCASE = {
    kind: 'class',
    title: '订单',
    classes: [
        { name: 'Order', attributes: [{ visibility: 'public', name: 'id', type: 'String' }] },
        { name: 'Item', attributes: [{ visibility: 'public', name: 'price', type: 'int' }] },
        { name: 'Payable', type: 'interface' },
    ],
    relations: [{ from: 'Order', to: 'Item', kind: 'assoc' }],
};

/** 工具列上两个与元素无关的状态：拖动/选择、画线 */
const SELECT_TOOL = '拖动/选择（右键也回到这里）';
const LINE_TOOL = '画线：从一个元素里拖到另一个元素里';
/** 类图的线型按种类分档：这里画类指向接口的实现线 */
const CLASS_IMPLEMENT = '实现';

/** @param page 应用页面 @returns 查看器头上的「✏️ 手改」 */
function manualButton(page: Page): Locator {
    return page.locator('button', { hasText: '手改' }).first();
}

/** @param page 应用页面 @param label 按钮的 aria-label @returns 手改区右侧那一列里的工具按钮 */
function railButton(page: Page, label: string): Locator {
    return page.locator(`.manual-rail button[aria-label="${label}"]`);
}

/**
 * @param page 应用页面
 * @returns 无；点开手改区，等到重画的那张 SVG 出来
 */
async function enterManual(page: Page): Promise<void> {
    await manualButton(page).click();
    await expect(page.locator('.manual-panel .manual-canvas svg')).toBeVisible();
}

/** @param page 应用页面 @param label 节点上的字 @returns 那颗节点组（用例图画法的参与者/用例） */
function useCaseNode(page: Page, label: string): Locator {
    return page.locator('.manual-canvas g[data-node]').filter({ hasText: label }).first();
}

/** @param page 应用页面 @param name 类名 @returns 那颗类/接口的节点组（类图画法） */
function classNode(page: Page, name: string): Locator {
    return page.locator('.manual-canvas g[data-class]').filter({ hasText: name }).first();
}

/**
 * 在画布可见范围里的某个相对位置点一下
 * @param page 应用页面 @param fx 横向比例 @param fy 纵向比例
 * @returns 无
 */
async function tapCanvas(page: Page, fx: number, fy: number): Promise<void> {
    const box = await page.locator('.manual-canvas').boundingBox();
    if (!box) throw new Error('手改画布不在画面上');
    await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
}

/**
 * 画线状态下从一颗元素内部拖到另一颗内部
 * @param page 应用页面 @param from 起点元素 @param to 终点元素
 * @returns 无；松手后等一拍让模型落定
 */
async function dragBetween(page: Page, from: Locator, to: Locator): Promise<void> {
    const start = await from.boundingBox();
    const end = await to.boundingBox();
    if (!start || !end) throw new Error('要连线的元素不在画面上');
    await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
    await page.mouse.down();
    await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 10 });
    await page.mouse.up();
    await page.waitForTimeout(120);
}

/**
 * 从节点中心按住拖一段屏幕距离：只挪位置，不删元素
 * @param page 应用页面 @param locator 要拖的节点 @param dx 横向位移 @param dy 纵向位移
 * @returns 无；等一拍让 60ms 节流的那次重画落定
 */
async function moveNode(page: Page, locator: Locator, dx: number, dy: number): Promise<void> {
    const box = await locator.boundingBox();
    if (!box) throw new Error('要移动的元素不在画面上');
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(150);
}

/** @param locator 节点组 @returns 它 translate 里的坐标（重画后按两位小数落） */
async function translateOf(locator: Locator): Promise<{ x: number; y: number }> {
    const found = /translate\(([-\d.]+),\s*([-\d.]+)\)/.exec(await locator.getAttribute('transform') ?? '');
    if (!found) throw new Error('节点上没有 translate');
    return { x: Number(found[1]), y: Number(found[2]) };
}

/**
 * 点一下用例图的元素亮出右上角的叉，再点叉把它删掉
 * @param page 应用页面 @param node 那颗元素
 * @returns 无；删到那颗元素不在画布上为止
 */
async function deleteUseCaseNode(page: Page, node: Locator): Promise<void> {
    await node.click();
    const cross = page.locator('.manual-canvas [data-del]');
    await expect(cross).toBeVisible();
    await cross.click();
    await expect(node).toHaveCount(0);
}

/**
 * 点一下类亮出右上角的叉，再点叉把它删掉
 * @param page 应用页面 @param name 类名
 * @returns 无；删到那颗类不在画布上为止
 */
async function deleteClass(page: Page, name: string): Promise<void> {
    const cls = classNode(page, name);
    await cls.click();
    const cross = cls.locator('[data-del]');
    await expect(cross).toBeVisible();
    await cross.click();
    await expect(page.locator('.manual-canvas g[data-class]').filter({ hasText: name })).toHaveCount(0);
}

/**
 * @param page 应用页面
 * @returns 无；保存（等按钮转灰）后返回查看器
 */
async function saveAndLeave(page: Page): Promise<void> {
    const save = page.getByRole('button', { name: '保存', exact: true });
    await save.click();
    await expect(save).toBeDisabled();
    await page.getByRole('button', { name: '‹ 返回' }).click();
    await expect(page.locator('.viewer-canvas svg')).toBeVisible();
}

/**
 * 失败时也别把手改区留在那儿，免得挡住后面的用例
 * @param page 应用页面
 * @returns 无；不在手改区就什么也不做
 */
async function leaveManualIfOpen(page: Page): Promise<void> {
    try {
        if (!(await page.locator('.manual-panel').isVisible())) return;
        await page.getByRole('button', { name: '‹ 返回' }).click();
        const discard = page.getByRole('button', { name: '不保存', exact: true });
        if (await discard.isVisible().catch(() => false)) await discard.click();
        await expect(page.locator('.manual-panel')).toBeHidden();
    } catch { /* 页面已经关了就算了 */ }
}

/**
 * 打开右侧源栏，读出那份 JSON
 * @param page 应用页面
 * @returns 源栏里的输入 JSON
 */
async function sourceJson(page: Page): Promise<Record<string, unknown>> {
    const pre = page.locator('.viewer-source-text');
    if (!(await pre.isVisible())) await page.locator('button', { hasText: '📄 源' }).first().click();
    await expect(pre).toBeVisible();
    let parsed: Record<string, unknown> | null = null;
    await expect.poll(async () => {
        try {
            parsed = JSON.parse(await pre.innerText()) as Record<string, unknown>;
            return true;
        } catch {
            return false;
        }
    }).toBe(true);
    return parsed!;
}

test('用例图手改：元素按钮都能加、线能连，存盘后源 JSON 是新名单', async ({ appPage }) => {
    const root = mkdtempSync(join(tmpdir(), 'xiao-e2e-sync-use-'));
    trackArtifact(root);
    try {
        await drawDiagram(appPage, { root, name: '源回写用例', input: USECASE_SHOWCASE, kind: '用例图' });
        await enterManual(appPage);

        /* 一、右侧两颗元素按钮各加一颗：点按钮，再在画布上点一下
           （落点选在已有节点之间的空处，别盖住后面要拖的那颗「下单」） */
        await railButton(appPage, '加参与者').click();
        await tapCanvas(appPage, 0.44, 0.53);
        await expect(useCaseNode(appPage, '参与者')).toBeVisible();

        await railButton(appPage, '加用例').click();
        await tapCanvas(appPage, 0.70, 0.59);
        await expect(useCaseNode(appPage, '用例1')).toBeVisible();

        /* 二、画线：从参与者里拖到用例里 */
        await railButton(appPage, LINE_TOOL).click();
        await dragBetween(appPage, useCaseNode(appPage, '参与者'), useCaseNode(appPage, '用例1'));

        /* 三、切回拖动，挪一颗已有的用例：只移位置，不删 */
        await railButton(appPage, SELECT_TOOL).click();
        const movedUseCase = useCaseNode(appPage, '下单');
        const useCaseHome = await translateOf(movedUseCase);
        await moveNode(appPage, movedUseCase, -70, 45);
        await expect.poll(() => translateOf(movedUseCase)).not.toEqual(useCaseHome);

        /* 四、点元素亮叉再点叉：删掉已有的「登录系统」，连着它的两条 include 一起走 */
        await deleteUseCaseNode(appPage, useCaseNode(appPage, '登录系统'));

        /* 五、保存退出，源栏里的 JSON 换成改后的名单 */
        await saveAndLeave(appPage);
        const source = await sourceJson(appPage) as {
            title?: string; actors?: (string | { id: string; label: string })[]; useCases?: (string | { id: string; label: string })[];
            relations?: { from: string; to: string; kind: string }[];
        };
        /* 老源里的字符串节点与手改新增的 id 节点混用：断言前统一折成标签/id 两张表 */
        type Node = string | { id: string; label: string };
        const nodes: Node[] = [...(source.actors ?? []), ...(source.useCases ?? [])];
        const labelOfNode = (node: Node): string => (typeof node === 'string' ? node : node.label);
        const idOfNode = (node: Node): string | undefined => (typeof node === 'string' ? undefined : node.id);
        const labelOf = new Map(nodes.filter((node): node is { id: string; label: string } => typeof node !== 'string')
            .map(node => [node.id, node.label]));
        const relations = (source.relations ?? []).map(one => ({
            from: labelOf.get(one.from) ?? one.from, to: labelOf.get(one.to) ?? one.to, kind: one.kind,
        }));
        expect(source.title).toBe('商品管理');
        expect(nodes.map(labelOfNode)).toEqual(expect.arrayContaining(['学生', '参与者', '查询商品', '下单', '用例1']));
        expect(nodes.map(labelOfNode)).not.toContain('登录系统');
        expect(relations).toEqual(expect.arrayContaining([{ from: '参与者', to: '用例1', kind: 'assoc' }]));
        expect(relations.some(one => one.from === '登录系统' || one.to === '登录系统')).toBe(false);
        const ids = nodes.map(idOfNode).filter((id): id is string => id !== undefined);
        expect(new Set(ids).size).toBe(ids.length);
    } finally {
        await leaveManualIfOpen(appPage);
        cleanupArtifacts();
    }
});

test('类图手改：元素按钮都能加、线能连、删类生效，存盘后源 JSON 是新名单', async ({ appPage }) => {
    const root = mkdtempSync(join(tmpdir(), 'xiao-e2e-sync-class-'));
    trackArtifact(root);
    try {
        await drawDiagram(appPage, { root, name: '源回写类图', input: CLASS_SHOWCASE, kind: '类图' });
        await enterManual(appPage);

        /* 一、右侧元素按钮点一下、再在画布上点一下，落一颗类；第二颗落好后，
           双击进设置把种类改成接口（类与接口共用同一颗按钮） */
        await railButton(appPage, '加类/接口：先落一个类，双击进设置可改成接口').click();
        await tapCanvas(appPage, 0.12, 0.2);
        await expect(classNode(appPage, 'NewClass')).toBeVisible();
        await tapCanvas(appPage, 0.88, 0.8);
        await expect(classNode(appPage, 'NewClass2')).toBeVisible();

        await railButton(appPage, SELECT_TOOL).click();
        await classNode(appPage, 'NewClass2').dblclick();
        const settings = appPage.locator('.cls-settings');
        await expect(settings).toBeVisible();
        await settings.locator('#cls-settings-kind').selectOption('interface');
        await settings.getByRole('button', { name: '确定', exact: true }).click();
        await expect(settings).toBeHidden();

        /* 二、画线：从新加的类里拖到新加的接口里 */
        await railButton(appPage, CLASS_IMPLEMENT).click();
        await dragBetween(appPage, classNode(appPage, 'NewClass'), classNode(appPage, 'NewClass2'));

        /* 三、切回拖动，挪一颗已有的类：只移位置，不删 */
        await railButton(appPage, SELECT_TOOL).click();
        const movedClass = classNode(appPage, 'Order');
        const classHome = await translateOf(movedClass);
        await moveNode(appPage, movedClass, -50, 40);
        await expect.poll(() => translateOf(movedClass)).not.toEqual(classHome);

        /* 四、点类亮叉再点叉：删掉已有的 Item 与 Payable */
        await deleteClass(appPage, 'Item');
        await deleteClass(appPage, 'Payable');

        /* 五、保存退出，源栏里的 JSON 只剩三颗类与一条新关系 */
        await saveAndLeave(appPage);
        const source = await sourceJson(appPage) as {
            classes?: { id: string; name: string; type?: string }[];
            relations?: { from: string; to: string; kind: string }[];
        };
        /* 源里类带 id、关系按 id 连：断言前先把 id 换回类名 */
        const nameOf = new Map((source.classes ?? []).map(one => [one.id, one.name]));
        const names = (source.classes ?? []).map(one => one.name);
        expect(names).toHaveLength(3);
        expect(names).toEqual(expect.arrayContaining(['Order', 'NewClass', 'NewClass2']));
        expect(source.classes?.find(one => one.name === 'NewClass2')?.type).toBe('interface');
        expect((source.relations ?? []).map(one => ({
            from: nameOf.get(one.from) ?? one.from, to: nameOf.get(one.to) ?? one.to, kind: one.kind,
        }))).toEqual([{ from: 'NewClass', to: 'NewClass2', kind: 'implement' }]);
        expect(new Set((source.classes ?? []).map(one => one.id)).size).toBe(3);
    } finally {
        await leaveManualIfOpen(appPage);
        cleanupArtifacts();
    }
});
