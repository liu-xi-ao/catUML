import { expect } from './fixtures.ts';
import type { Page } from './fixtures.ts';

/** 一条应当被拦下的入参：规则号、念出来的人话、要贴的源、报错里该出现的片段 */
export type BadCase = { rule: string; name: string; input: unknown; fragment: string };

/** 演示用的用例图：两条 include、一条 extend，手改与样式两处共用这一份 */
export const USECASE_SHOWCASE = {
    kind: 'usecase',
    title: '商品管理',
    actors: ['学生'],
    useCases: ['查询商品', '下单', '登录系统'],
    relations: [
        { from: '学生', to: '查询商品', kind: 'assoc' },
        { from: '查询商品', to: '登录系统', kind: 'include' },
        { from: '下单', to: '登录系统', kind: 'include' },
        { from: '下单', to: '查询商品', kind: 'extend' },
    ],
};

/**
 * 点开左栏右上角的猫脸（新建UML图）；上一轮还开着就直接接着用
 * @param page 应用页面
 * @returns 无
 */
export async function openComposer(page: Page): Promise<void> {
    const dialog = page.locator('.dialog-paged');
    if (!(await dialog.isVisible())) await page.getByRole('button', { name: '新建UML图' }).click();
    await expect(dialog).toBeVisible();
}

/**
 * 像用户粘贴一段 JSON 那样填进源框
 * @param page 应用页面 @param input 要贴的入参
 * @returns 无
 */
export async function pasteSource(page: Page, input: unknown): Promise<void> {
    await openComposer(page);
    await page.locator('textarea.dialog-area').fill(JSON.stringify(input, null, 2));
}

/**
 * 经新建图弹窗把一段入参真正画出来，落在指定目录
 * @param page 应用页面 @param opts 落盘目录、图名、入参与静态检查里的图种名
 * @returns 无；弹窗收起、查看器里的 SVG 露面即算画好
 */
export async function drawDiagram(page: Page, opts: { root: string; name: string; input: unknown; kind: string }): Promise<void> {
    await openComposer(page);
    await page.locator('input[placeholder="order-model"]').fill(opts.name);
    await page.locator('.model-row input').fill(opts.root);
    await page.locator('textarea.dialog-area').fill(JSON.stringify(opts.input, null, 2));
    await expectAccepted(page, opts.kind);
    await page.getByRole('button', { name: '画', exact: true }).click();
    await expect(page.locator('.dialog-paged')).toBeHidden();
    await expect(page.locator('.viewer-canvas svg')).toBeVisible();
}

/**
 * @param page 应用页面 @param kind 图种
 * @returns 无；等到静态检查放行——绿条通过，或黄条只提醒（孤立元素等提醒按设计不拦图）
 */
export async function expectAccepted(page: Page, kind: string): Promise<void> {
    await expect(page.locator(`.check-line.check-ok:has-text("静态检查通过：${kind}"), .check-line.check-warn`)).toBeVisible();
}

/** @param page 应用页面 @param fragment 报错里该有的片段 @returns 无；等到红条出现并含这句话 */
export async function expectRejected(page: Page, fragment: string): Promise<void> {
    await expect(page.locator('.check-line.check-bad')).toContainText(fragment);
}

/** @param page 应用页面 @param fragment 提醒里该有的片段 @returns 无；等到黄条出现并含这句话 */
export async function expectWarning(page: Page, fragment: string): Promise<void> {
    await expect(page.locator('.check-line.check-warn')).toContainText(fragment);
}
