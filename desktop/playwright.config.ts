import { defineConfig } from '@playwright/test';

/**
 * E2E 只跑真实界面：globalSetup 拉起构建产物（xiao-desktop.exe）并开好 CDP 端口，
 * 各用例经 fixtures.ts 连它。不启动 Playwright 自带浏览器，也不需要下载浏览器。
 */
export default defineConfig({
    testDir: './e2e',
    timeout: 10_000,
    expect: { timeout: 5_000 },
    fullyParallel: false,
    workers: 1,
    reporter: [['list']],
    globalSetup: './e2e/global-setup.ts',
    globalTeardown: './e2e/global-teardown.ts',
});
