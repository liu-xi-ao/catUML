/*
 * 用例图自定义样式的 E2E：从首页进设置、再进用例图样式页，把每个角色都改一笔
 * （能开渐变的开渐变，阴影五件也全改），然后画一张用例图，逐条看样式是否真落到图上。
 * 最后再画一张 E-R 图：它没改过样式，不该沾上用例图那套颜色与阴影。
 *
 * 样式页每改一笔都会镜像 %LOCALAPPDATA%\catcodeai-uml\style.json——测试前先抄一份，
 * 收尾原样还回去；图落在临时目录里，测完连索引条目一起删掉。
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Locator } from '@playwright/test';
import { test, expect } from '../fixtures.ts';
import type { Page } from '../fixtures.ts';
import { cleanupArtifacts, trackArtifact } from '../app-state.ts';
import { drawDiagram, USECASE_SHOWCASE } from '../helpers.ts';

/** 用例图的头部标题，用来认「这张图真的换过来了」 */
const USECASE_TITLE = '商品管理';

/** 后画的一张 E-R 图：样式没动过，拿来验证用例图的自定义没串过去 */
const ER_INPUT = {
    kind: 'er',
    title: '选课关系',
    entities: [
        { id: 'E1', label: '学生', attributes: ['学号', '姓名'] },
        { id: 'E2', label: '课程', attributes: ['课程号', '课程名'] },
    ],
    relations: [{ label: '选修', entities: ['E1', 'E2'], cardinality: 'N:M' }],
};

/** E-R 图实体框的默认渐变两色 */
const ER_DEFAULT_STOPS = ['#f4ffff', '#c8ffff'];

/** 用例图改上去的那几色：E-R 图里一个都不该出现 */
const USE_CASE_COLORS = ['#101820', '#304050', '#ffe699', '#ff9900', '#cc0000', '#722ed1', '#d9f7be', '#52c41a', '#fa8c16', '#eb2f96', '#13c2c2', '#00aa00'];

/** 一张用例图织完样式后的关键读数 */
type UseCaseProbe = {
    bgFill: string;
    bgStops: string[];
    actorFill: string;
    actorStops: string[];
    actorStyle: string;
    frameStyle: string;
    ellipseFill: string;
    ellipseStops: string[];
    ellipseStyle: string;
    textStyle: string;
    edgeStyle: string;
    edgeLabelStyle: string;
    titleStyle: string;
};

/** 一张 E-R 图织完样式后的关键读数 */
type ErProbe = {
    html: string;
    entityFill: string;
    entityStops: string[];
    entityStyle: string;
    edgeStyle: string;
    titleText: string;
    titleFill: string;
    titleSize: string;
    shadows: number;
};

/** @param text 角色/属性名 @returns 整串相等的正则，免得「连线」误中「连线标记」 */
function literal(text: string): RegExp {
    return new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);
}

/**
 * 从首页齿轮进设置，再进用例图样式页
 * @param page 应用页面
 * @returns 无；样例图渲出来才算到站
 */
async function openUseCaseStylePage(page: Page): Promise<void> {
    await page.locator('.titlebar-gear').click();
    await expect(page.locator('.settings-page')).toBeVisible();
    await page.locator('.style-face[title="用例图样式"]').click();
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
 * @param item 角色行 @param label 属性名 @param value 新数值
 * @returns 无
 */
async function setNumber(item: Locator, label: string, value: number): Promise<void> {
    await propRow(item, label).locator('input.style-num').fill(String(value));
}

/**
 * @param item 角色行 @param label 属性名 @param value 选单值
 * @returns 无
 */
async function setSelect(item: Locator, label: string, value: string): Promise<void> {
    await propRow(item, label).locator('select').selectOption(value);
}

/**
 * 开一档渐变：起色 → 方式 → 终色，再按方式补角度或半径
 * @param item 角色行 @param fillLabel 起色那一项的标签（背景叫「底色」，其余叫「填充」）
 * @param mode 渐变方式 @param from 起色 @param to 终色
 * @param extra 自定义角度或辐射半径
 * @returns 无
 */
async function setGradient(item: Locator, fillLabel: string, mode: string, from: string, to: string,
    extra: { deg?: number; radius?: number } = {}): Promise<void> {
    await setHex(item, fillLabel, from);
    await setSelect(item, '渐变方式', mode);
    await setHex(item, '渐变终色', to);
    if (extra.deg !== undefined) await setNumber(item, '角度', extra.deg);
    if (extra.radius !== undefined) await setNumber(item, '渐变半径', extra.radius);
}

/**
 * 把阴影五件都改一笔：方向开成右下，颜色/距离/模糊/不透明度都换掉
 * @param item 角色行 @param color 阴影颜色
 * @returns 无
 */
async function setShadow(item: Locator, color: string): Promise<void> {
    await setHex(item, '阴影颜色', color);
    await setSelect(item, '阴影方向', 'se');
    await setNumber(item, '偏移距离', 4);
    await setNumber(item, '模糊半径', 10);
    await setNumber(item, '不透明度', 0.5);
}

/**
 * @param item 角色行 @param color 文字色 @param size 字号 @param font 字体值
 * @returns 无
 */
async function setText(item: Locator, color: string, size: number, font: string): Promise<void> {
    await setHex(item, '颜色', color);
    await setNumber(item, '字号', size);
    await setSelect(item, '字体', font);
}

/**
 * @param page 应用页面
 * @returns 用例图里各角色的渐变引用、行内声明与贴线标签
 */
function probeUseCase(page: Page): Promise<UseCaseProbe | null> {
    return page.evaluate(() => {
        const svg = document.querySelector('.viewer-canvas svg');
        if (!svg) return null;
        const one = (sel: string): Element | null => svg.querySelector(sel);
        const styleOf = (el: Element | null): string => el?.getAttribute('style') ?? '';
        const fillId = (el: Element | null): string => {
            if (!el) return '';
            const text = `${el.getAttribute('style') ?? ''} ${el.getAttribute('fill') ?? ''}`;
            /* 行内先有原生那支 url、后面才追加改过的 !important 那支：取最后一支 */
            const found = [...text.matchAll(/url\(#([^)]+)\)/g)];
            return found.length > 0 ? found[found.length - 1]![1]! : '';
        };
        const stopsOf = (el: Element | null): string[] => {
            const id = fillId(el);
            const def = id ? document.getElementById(id) : null;
            return def ? Array.from(def.querySelectorAll('stop')).map(stop => (stop.getAttribute('stop-color') ?? '').toLowerCase()) : [];
        };
        const bg = one('.xiao-st-bg');
        const actor = one('.xiao-st-actor');
        const ellipse = one('.xiao-st-uc-ellipse');
        return {
            bgFill: fillId(bg), bgStops: stopsOf(bg),
            actorFill: fillId(actor), actorStops: stopsOf(actor), actorStyle: styleOf(actor),
            frameStyle: styleOf(one('.xiao-st-uc-frame')),
            ellipseFill: fillId(ellipse), ellipseStops: stopsOf(ellipse), ellipseStyle: styleOf(ellipse),
            textStyle: styleOf(one('.xiao-st-uc-text')),
            edgeStyle: styleOf(one('.xiao-st-edge')),
            edgeLabelStyle: styleOf(one('.xiao-st-edge-label')),
            titleStyle: styleOf(one('.xiao-st-title')),
        };
    });
}

/**
 * @param page 应用页面
 * @returns E-R 图里实体框的渐变、行内声明、标题与阴影数量
 */
function probeEr(page: Page): Promise<ErProbe | null> {
    return page.evaluate(() => {
        const svg = document.querySelector('.viewer-canvas svg');
        if (!svg) return null;
        const one = (sel: string): Element | null => svg.querySelector(sel);
        const entity = one('.xiao-st-ent-rect');
        const fillText = `${entity?.getAttribute('style') ?? ''} ${entity?.getAttribute('fill') ?? ''}`;
        const found = [...fillText.matchAll(/url\(#([^)]+)\)/g)];
        const id = found.length > 0 ? found[found.length - 1]![1]! : '';
        const def = id ? document.getElementById(id) : null;
        const title = one('.xiao-st-title');
        return {
            html: svg.innerHTML,
            entityFill: id,
            entityStops: def ? Array.from(def.querySelectorAll('stop')).map(stop => (stop.getAttribute('stop-color') ?? '').toLowerCase()) : [],
            entityStyle: entity?.getAttribute('style') ?? '',
            edgeStyle: one('.xiao-st-edge')?.getAttribute('style') ?? '',
            titleText: title?.textContent ?? '',
            titleFill: title?.getAttribute('fill') ?? '',
            titleSize: title?.getAttribute('font-size') ?? '',
            shadows: svg.querySelectorAll('[style*="drop-shadow"]').length,
        };
    });
}

test('用例图样式自定义：渐变、阴影与各角色都生效，E-R 图不串味', async ({ appPage }) => {
    const root = mkdtempSync(join(tmpdir(), 'xiao-e2e-style-'));
    trackArtifact(root);
    try {
        /* 样式桥文件由 globalSetup 抄、globalTeardown 还，这条用例不用自己抄 */
        /* 第一段：首页 → 设置 → 用例图样式页；切成边框型，系统边界框这一行才出得来 */
        await openUseCaseStylePage(appPage);
        await appPage.locator('.style-routing .seg-btn', { hasText: '边框型' }).click();
        await expect(appPage.locator('.style-item-name', { hasText: literal('系统边界框') })).toBeVisible();

        /* 第二段：八个角色挨个改。能开渐变的三处（背景/火柴人/用例椭圆）都开渐变，
           有阴影的六处（背景与边界框没有）五件全改 */
        const bg = await openRole(appPage, '画布背景');
        await setGradient(bg, '底色', 'deg', '#101820', '#304050', { deg: 135 });

        const actor = await openRole(appPage, '演员火柴人');
        await setGradient(actor, '填充', 'radial', '#ffe699', '#ff9900', { radius: 0.9 });
        await setHex(actor, '描边', '#cc0000');
        await setNumber(actor, '描边粗细', 4);
        await setShadow(actor, '#ff0000');

        const frame = await openRole(appPage, '系统边界框');
        await setHex(frame, '线色', '#00aa00');
        await setNumber(frame, '线宽', 3);
        await setSelect(frame, '线型', 'dashed');
        await setNumber(frame, '圆角', 20);

        const ellipse = await openRole(appPage, '用例椭圆');
        await setGradient(ellipse, '填充', 'se', '#d9f7be', '#52c41a');
        await setHex(ellipse, '描边', '#722ed1');
        await setNumber(ellipse, '描边粗细', 3);
        await setShadow(ellipse, '#0000ff');

        const text = await openRole(appPage, '文字（演员与用例）');
        await setText(text, '#0000ff', 20, 'SimHei,"黑体",sans-serif');
        await setShadow(text, '#ff00ff');

        const edge = await openRole(appPage, '连线');
        await setHex(edge, '线色', '#fa8c16');
        await setNumber(edge, '线宽', 4);
        await setSelect(edge, '线型', 'dashed');
        await setShadow(edge, '#00ff00');

        const edgeLabel = await openRole(appPage, '连线标记');
        await setText(edgeLabel, '#eb2f96', 18, 'KaiTi,"楷体",serif');
        await setShadow(edgeLabel, '#00ffff');

        const title = await openRole(appPage, '标题');
        await setText(title, '#13c2c2', 26, 'SimHei,"黑体",sans-serif');
        await setShadow(title, '#ff7f00');

        /* 第三段：退出样式页，画一张用例图，逐条验样式真的落到了图上 */
        await backHome(appPage);
        await drawDiagram(appPage, { root, name: '样式校验', input: USECASE_SHOWCASE, kind: '用例图' });
        await expect(appPage.locator('.viewer-canvas svg')).toContainText(USECASE_TITLE);

        const uc = await probeUseCase(appPage);
        expect(uc).not.toBeNull();
        if (!uc) return;
        /* 三处渐变：引用的是本图专属 defs，两色正是刚改的 */
        expect(uc.bgFill).not.toBe('');
        expect(uc.bgStops).toEqual(['#101820', '#304050']);
        expect(uc.actorFill).not.toBe('');
        expect(uc.actorStops).toEqual(['#ffe699', '#ff9900']);
        expect(uc.ellipseFill).not.toBe('');
        expect(uc.ellipseStops).toEqual(['#d9f7be', '#52c41a']);
        /* 演员、椭圆、边界框：描边/粗细/线型/圆角都按改的来 */
        expect(uc.actorStyle).toContain('stroke:#cc0000 !important');
        expect(uc.actorStyle).toContain('stroke-width:4 !important');
        expect(uc.frameStyle).toContain('stroke:#00aa00 !important');
        expect(uc.frameStyle).toContain('stroke-width:3 !important');
        expect(uc.frameStyle).toContain('stroke-dasharray:2 2 !important');
        expect(uc.frameStyle).toContain('rx:20 !important');
        expect(uc.ellipseStyle).toContain('stroke:#722ed1 !important');
        expect(uc.ellipseStyle).toContain('stroke-width:3 !important');
        /* 文字与连线：字色/字号/字体、线色/线宽/线型 */
        expect(uc.textStyle).toContain('fill:#0000ff !important');
        expect(uc.textStyle).toContain('font-size:20px !important');
        expect(uc.textStyle).toContain("font-family:SimHei,'黑体',sans-serif !important");
        expect(uc.edgeStyle).toContain('stroke:#fa8c16 !important');
        expect(uc.edgeStyle).toContain('stroke-width:4 !important');
        expect(uc.edgeStyle).toContain('stroke-dasharray:2 2 !important');
        expect(uc.edgeLabelStyle).toContain('fill:#eb2f96 !important');
        expect(uc.edgeLabelStyle).toContain('font-size:18px !important');
        expect(uc.edgeLabelStyle).toContain("font-family:KaiTi,'楷体',serif !important");
        expect(uc.titleStyle).toContain('fill:#13c2c2 !important');
        expect(uc.titleStyle).toContain('font-size:26px !important');
        /* 六处阴影：颜色各不同，统统是右下 4px、糊 10px、半透明 */
        for (const rgba of ['255,0,0', '0,0,255', '255,0,255', '0,255,0', '0,255,255', '255,127,0']) {
            const heard = [uc.actorStyle, uc.ellipseStyle, uc.textStyle, uc.edgeStyle, uc.edgeLabelStyle, uc.titleStyle]
                .some(style => style.includes('drop-shadow(2.8px 2.8px 10px rgba(') && style.includes(`rgba(${rgba},0.5)`));
            expect(heard).toBe(true);
        }

        /* 第四段：再画一张 E-R 图，它没改过样式，不该沾上用例图那套颜色与阴影 */
        await drawDiagram(appPage, { root, name: 'ER 校验', input: ER_INPUT, kind: 'ER 图' });
        await expect(appPage.locator('.viewer-canvas svg')).toContainText('选课关系');

        const er = await probeEr(appPage);
        expect(er).not.toBeNull();
        if (!er) return;
        expect(er.entityFill).not.toBe('');
        expect(er.entityStops).toEqual(ER_DEFAULT_STOPS);
        expect(er.entityStyle).not.toContain('drop-shadow');
        expect(er.edgeStyle).not.toContain('drop-shadow');
        expect(er.shadows).toBe(0);
        expect(er.titleText).toContain('选课关系');
        expect(er.titleFill).toBe('#333');
        expect(er.titleSize).toBe('17');
        for (const color of USE_CASE_COLORS) expect(er.html.toLowerCase()).not.toContain(color);
    } finally {
        cleanupArtifacts();
    }
});
