import { chromium, expect, test as base } from '@playwright/test';
import type { Page } from '@playwright/test';
import { readAppState } from './app-state.ts';

/**
 * 用例拿到的就是真软件的页面：globalSetup 已经把构建产物拉起来并开好 CDP 端口，
 * 这里只连过去。关连接不会关应用，应用由 globalTeardown 统一收。
 */
export const test = base.extend<{ appPage: Page }>({
    appPage: async ({}, use) => {
        const state = readAppState();
        if (!state) throw new Error('没找到 E2E 运行状态：globalSetup 没跑或已清理。');
        const browser = await chromium.connectOverCDP(`http://127.0.0.1:${state.port}`);
        const context = browser.contexts()[0];
        if (!context) throw new Error('连上了应用，但没有可用的页面');
        const page = context.pages()[0] ?? await context.waitForEvent('page');
        await page.waitForSelector('.app');
        await use(page);
        await browser.close().catch(() => { /* 断开即可 */ });
    },
});

export { expect };
export type { Page };
