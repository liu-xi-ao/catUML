/*
 * 类图自定义样式进手改区的 E2E：按 20261116-115148-321-diagram.xiao 里那套改法把样式页改一遍
 * （背景开渐变、类框/接口框换色、类名字体换楷体、泛化线与标题换色），画一张类图，再进手改区
 * 逐条看样式是否原样展示——背景尤其：手改区重画时不该被一层白底盖掉。
 *
 * 样式页每改一笔都会镜像 %LOCALAPPDATA%\catcodeai-uml\style.json——测试前先抄一份，收尾原样还回去；
 * 图落在临时目录里，测完连索引条目一起删掉。
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Locator } from '@playwright/test';
import { test, expect } from '../fixtures.ts';
import type { Page } from '../fixtures.ts';
import { cleanupArtifacts, trackArtifact } from '../app-state.ts';
import { drawDiagram } from '../helpers.ts';

/** 从那份 .xiao 里抄下来的改法 */
const STYLE = {
    bgFrom: '#ebf9f8',
    bgTo: '#2b8eda',
    clsFill: '#c3def9',
    clsStroke: '#5789b7',
    ifaceFill: '#c4c4e9',
    ifaceStroke: '#3838f0',
    textFont: 'KaiTi,"楷体",serif',
    relGen: '#5959f7',
    title: '#1c4b78',
};

/** 一张覆盖各类框的类图：类、子类、接口，泛化与实现各一条 */
const CLASS_INPUT = {
    kind: 'class',
    title: '图形编辑器系统 UML 类图',
    classes: [
        {
            name: 'Shape',
            attributes: [{ visibility: 'protected', name: 'id', type: 'String' }],
            methods: [{ visibility: 'public', name: 'draw', params: [{ paramName: 'renderer', paramType: 'Renderer' }], returnType: 'void' }],
        },
        { name: 'Circle', attributes: [{ visibility: 'private', name: 'radius', type: 'double' }] },
        {
            name: 'Drawable',
            type: 'interface',
            methods: [{ visibility: 'public', name: 'draw', params: [{ paramName: 'renderer', paramType: 'Renderer' }], returnType: 'void' }],
        },
    ],
    relations: [
        { from: 'Circle', to: 'Shape', kind: 'generalize' },
        { from: 'Shape', to: 'Drawable', kind: 'implement' },
    ],
};

/** 一张类图织完样式后的关键读数 */
type ManualProbe = {
    bgFill: string;
    bgStops: string[];
    coverRects: string[];
    clsStyle: string;
    ifaceStyle: string;
    textStyle: string;
    genStyle: string;
    titleStyle: string;
};

/** @param text 角色/属性名 @returns 整串相等的正则，免得「类框」误中「接口框」边上的字 */
function literal(text: string): RegExp {
    return new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);
}

/**
 * 从首页齿轮进设置，再进类图样式页
 * @param page 应用页面
 * @returns 无；样例图渲出来才算到站
 */
async function openClassStylePage(page: Page): Promise<void> {
    await page.locator('.titlebar-gear').click();
    await expect(page.locator('.settings-page')).toBeVisible();
    await page.locator('.style-face[title="类图样式"]').click();
    await expect(page.locator('.style-page')).toBeVisible();
    await expect(page.locator('.style-canvas svg')).toBeVisible();
}

/**
 * @param page 应用页面 @returns 无；样式页与设置页都退掉，回到主界面
 */
async function backHome(page: Page): Promise<void> {
    await page.getByRole('button', { name: '‹ 返回' }).click();
    await expect(page.locator('.settings-page')).toBeVisible();
    await page.getByRole('button', { name: '‹ 返回' }).click();
    await expect(page.locator('.shell')).toBeVisible();
}

/**
 * @param page 应用页面 @param label 角色名 @returns 这个角色那一行（已展开）
 */
async function openRole(page: Page, label: string): Promise<Locator> {
    const item = page.locator('.style-item').filter({
        has: page.locator('.style-item-name', { hasText: literal(label) }),
    }).first();
    if (!(await item.getAttribute('class') ?? '').includes('style-item-open'))
        await item.locator('.style-item-head').click();
    await expect(item).toHaveClass(/style-item-open/);
    return item;
}

/** @param item 角色行 @param label 属性名 @returns 那一属性行（认准标签后取它的父元素） */
function propRow(item: Locator, label: string): Locator {
    return item.locator('.style-label', { hasText: literal(label) }).locator('..');
}

/**
 * 用十六进制框改一色（色卡旁边那个文本框就是用户手输的地方）
 * @param item 角色行 @param label 属性名 @param hex 新色
 * @returns 无
 */
async function setHex(item: Locator, label: string, hex: string): Promise<void> {
    await propRow(item, label).locator('input.style-hex').fill(hex);
}

/**
 * @param item 角色行 @param label 属性名 @param value 选单值
 * @returns 无
 */
async function setSelect(item: Locator, label: string, value: string): Promise<void> {
    await propRow(item, label).locator('select').selectOption(value);
}

/**
 * @param page 应用页面
 * @returns 手改区里背景与各角色的渐变引用、行内声明、压背景的矩形
 */
function probeManual(page: Page): Promise<ManualProbe | null> {
    return page.evaluate(() => {
        const svg = document.querySelector('.manual-panel .manual-canvas svg');
        if (!svg) return null;
        const styleOf = (sel: string): string => svg.querySelector(sel)?.getAttribute('style') ?? '';
        const bg = svg.querySelector('.xiao-st-bg');
        const id = /url\(#([^)]+)\)/.exec(bg?.getAttribute('fill') ?? '')?.[1] ?? '';
        const def = id ? document.getElementById(id) : null;
        /* 背景之上不该再有整块矩形：白底压上来，改过的底色就看不见了 */
        const cover = [...svg.children]
            .filter(one => one.tagName.toLowerCase() === 'rect' && !one.classList.contains('xiao-st-bg'))
            .map(one => one.getAttribute('fill') ?? '');
        return {
            bgFill: bg?.getAttribute('fill') ?? '',
            bgStops: def ? Array.from(def.querySelectorAll('stop')).map(stop => (stop.getAttribute('stop-color') ?? '').toLowerCase()) : [],
            coverRects: cover,
            clsStyle: styleOf('.xiao-st-cls-box'),
            ifaceStyle: styleOf('.xiao-st-iface-box'),
            textStyle: styleOf('.xiao-st-cls-text'),
            genStyle: styleOf('.xiao-st-rel-gen'),
            titleStyle: styleOf('.xiao-st-title'),
        };
    });
}

test('类图自定义样式进手改区：背景与各角色原样展示', async ({ appPage }) => {
    const root = mkdtempSync(join(tmpdir(), 'xiao-e2e-style-in-manual-'));
    trackArtifact(root);
    try {
        /* 样式桥文件由 globalSetup 抄、globalTeardown 还，这条用例不用自己抄 */

        /* 前一条用例可能把「＋ 新图」弹窗留着：先收掉，免得盖住设置页的齿轮 */
        const composer = appPage.locator('.dialog-paged');
        if (await composer.isVisible()) await appPage.getByRole('button', { name: '取消', exact: true }).click();
        await expect(composer).toBeHidden();

        /* 第一段：设置 → 类图样式页，按那份 .xiao 的改法改一遍（类框、接口框都不开渐变） */
        await openClassStylePage(appPage);
        const bg = await openRole(appPage, '画布背景');
        await setHex(bg, '底色', STYLE.bgFrom);
        await setSelect(bg, '渐变方式', 'se');
        await setHex(bg, '渐变终色', STYLE.bgTo);

        const cls = await openRole(appPage, '类框');
        await setHex(cls, '填充', STYLE.clsFill);
        await setSelect(cls, '渐变方式', 'none');
        await setHex(cls, '边框', STYLE.clsStroke);

        const iface = await openRole(appPage, '接口框');
        await setHex(iface, '填充', STYLE.ifaceFill);
        await setSelect(iface, '渐变方式', 'none');
        await setHex(iface, '边框', STYLE.ifaceStroke);

        const text = await openRole(appPage, '类名与成员');
        await setSelect(text, '字体', STYLE.textFont);

        const gen = await openRole(appPage, '泛化线（实线空心三角）');
        await setHex(gen, '线色', STYLE.relGen);

        const title = await openRole(appPage, '标题');
        await setHex(title, '颜色', STYLE.title);

        /* 第二段：退回首页，画一张类图 */
        await backHome(appPage);
        await drawDiagram(appPage, { root, name: '手改样式校验', input: CLASS_INPUT, kind: '类图' });
        await expect(appPage.locator('.viewer-canvas svg')).toContainText('图形编辑器系统');

        /* 第三段：进手改区，逐条看样式原样落上 */
        await appPage.getByRole('button', { name: /手改/ }).first().click();
        await expect(appPage.locator('.manual-panel .manual-canvas svg')).toBeVisible();

        const seen = await probeManual(appPage);
        expect(seen).not.toBeNull();
        if (!seen) return;
        /* 背景：引用本图专属渐变，两色正是刚改的；画布上不许再压一层白底 */
        expect(seen.bgFill).not.toBe('');
        expect(seen.bgStops).toEqual([STYLE.bgFrom, STYLE.bgTo]);
        expect(seen.coverRects).toEqual([]);
        /* 类框与接口框：填充与边框都按改的来 */
        expect(seen.clsStyle).toContain(`fill:${STYLE.clsFill} !important`);
        expect(seen.clsStyle).toContain(`stroke:${STYLE.clsStroke} !important`);
        expect(seen.ifaceStyle).toContain(`fill:${STYLE.ifaceFill} !important`);
        expect(seen.ifaceStyle).toContain(`stroke:${STYLE.ifaceStroke} !important`);
        /* 类名与成员：字体换成楷体；泛化线与标题：线色、字色都按改的来 */
        expect(seen.textStyle).toContain("font-family:KaiTi,'楷体',serif !important");
        expect(seen.genStyle).toContain(`stroke:${STYLE.relGen} !important`);
        expect(seen.titleStyle).toContain(`fill:${STYLE.title} !important`);

        /* 收尾：退出手改区——应用只拉这一次，别把后面的用例留在工作区里 */
        await appPage.getByRole('button', { name: '‹ 返回' }).click();
        await expect(appPage.locator('.viewer-canvas svg')).toBeVisible();
    } finally {
        cleanupArtifacts();
    }
});
