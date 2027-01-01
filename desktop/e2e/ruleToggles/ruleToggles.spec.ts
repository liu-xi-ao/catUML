/*
 * 规则校验开关的 E2E：在设置页逐条关掉规则，再回「＋ 新图」贴同一段坏入参，
 * 看静态检查是不是按预期停止拦截；其中几例顺带贴别的图种的坏入参，
 * 验各图种的开关互不影响（流程图的开关不能顺手放过活动图）。
 *
 * 每条用例只关自己那一行代码，收尾统一「全部恢复默认」。当前设置页只有四组可关规则：
 * 类图 6 条、用例图 8 条、活动图 9 条、流程图 3 条；顺序图与 ER 图没有可关规则，
 * 不摆上设置页。活动图的起点无入边、全图可达、泳道归属是固定规则，关不掉。
 */
import { test } from '../fixtures.ts';
import type { Page } from '../fixtures.ts';
import { expectAccepted, expectRejected, pasteSource } from '../helpers.ts';

/** 一例：关掉哪一行、坏在哪、关掉后该放行成哪张图；other 是顺带验的别的图种 */
type ToggleCase = {
    group: string;
    rule: string;
    name: string;
    bad: unknown;
    fragment: string;
    accepted: string;
    other?: { bad: unknown; fragment: string };
};

/** 最小合法用例图；各例只改要验的那一处 */
function uc(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return { kind: 'usecase', title: '商品管理', actors: ['学生'], useCases: ['查询商品'], relations: [], ...overrides };
}

/** 最小合法类图 */
function cls(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        kind: 'class',
        title: '商品模型',
        classes: [{ name: '商品', attributes: [{ visibility: 'public', name: '价格', type: 'number' }] }],
        relations: [],
        ...overrides,
    };
}

/** 最小合法活动图：起点 → 活动 */
function act(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        kind: 'activity',
        title: '订单流程',
        nodes: [{ id: 'start', kind: 'initial' }, { id: 'act', kind: 'action', text: '受理订单' }],
        edges: [{ from: 'start', to: 'act' }],
        ...overrides,
    };
}

/** 判断图：起点 → 判断 → 两条带字分支 → 终点 */
function branch(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return act({
        nodes: [
            { id: 'start', kind: 'initial' },
            { id: 'dec', kind: 'decision' },
            { id: 'yes', kind: 'action', text: '通过处理' },
            { id: 'no', kind: 'action', text: '退回处理' },
            { id: 'end', kind: 'final' },
        ],
        edges: [
            { from: 'start', to: 'dec' },
            { from: 'dec', to: 'yes', label: '通过' },
            { from: 'dec', to: 'no', label: '退回' },
            { from: 'yes', to: 'end' },
            { from: 'no', to: 'end' },
        ],
        ...overrides,
    });
}

/** 最小合法流程图：起点 → 处理 → 终点 */
function flow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        kind: 'flow',
        title: '处理流程',
        nodes: [
            { id: 'start', kind: 'terminator', text: '开始' },
            { id: 'proc', kind: 'process', text: '处理订单' },
            { id: 'end', kind: 'terminator', text: '结束' },
        ],
        edges: [{ from: 'start', to: 'proc' }, { from: 'proc', to: 'end' }],
        ...overrides,
    };
}

const TOGGLE_CASES: ToggleCase[] = [
    /* ---------- 用例图：2 条 ---------- */
    {
        group: '用例图', rule: '关系两端种类必须匹配', name: 'assoc 连了两个用例',
        bad: uc({ useCases: ['查询商品', '登录系统'], relations: [{ from: '查询商品', to: '登录系统', kind: 'assoc' }] }),
        fragment: 'connects two use cases', accepted: '用例图',
    },
    {
        group: '用例图', rule: '参与者只连 include/extend 两端用例中的一个', name: '同一演员连了 include 的两端',
        /* 身份核验 被两个用例 include，关掉本条后不会再冒出「只被一个用例使用」的提醒 */
        bad: uc({
            actors: ['学生'],
            useCases: ['参加考试', '身份核验', '补考'],
            relations: [
                { from: '学生', to: '参加考试', kind: 'assoc' },
                { from: '学生', to: '身份核验', kind: 'assoc' },
                { from: '参加考试', to: '身份核验', kind: 'include' },
                { from: '补考', to: '身份核验', kind: 'include' },
            ],
        }),
        fragment: 'participate in only one of the two ends', accepted: '用例图',
    },

    /* ---------- 类图：3 条 ---------- */
    {
        group: '类图', rule: '一对类只留一种关系', name: '同一对类正反各一条关系',
        bad: cls({
            classes: [{ name: '学生' }, { name: '课程' }],
            relations: [{ from: '学生', to: '课程', kind: 'assoc' }, { from: '课程', to: '学生', kind: 'assoc' }],
        }),
        fragment: 'already have a relation', accepted: '类图',
    },
    {
        group: '类图', rule: '继承只存在于类与类、接口与接口之间', name: '泛化指向接口',
        bad: cls({ classes: [{ name: '商品' }, { name: '可支付', type: 'interface' }], relations: [{ from: '商品', to: '可支付', kind: 'generalize' }] }),
        fragment: 'generalize only joins two classes or two interfaces', accepted: '类图',
    },
    {
        group: '类图', rule: '多重继承的父类之间不许有同名属性或方法', name: '两个父类各有一个 id 属性',
        bad: cls({
            classes: [
                { name: '父甲', attributes: [{ visibility: 'public', name: 'id', type: 'int' }] },
                { name: '父乙', attributes: [{ visibility: 'public', name: 'id', type: 'int' }] },
                { name: '子' },
            ],
            relations: [{ from: '子', to: '父甲', kind: 'generalize' }, { from: '子', to: '父乙', kind: 'generalize' }],
        }),
        fragment: 'mark the generalizations', accepted: '类图',
    },

    /* ---------- 活动图：1 条 ---------- */
    {
        group: '活动图', rule: '判断的每条出边必须带标签', name: '判断分支漏写标签',
        bad: branch({
            edges: [
                { from: 'start', to: 'dec' },
                { from: 'dec', to: 'yes' },
                { from: 'dec', to: 'no', label: '退回' },
                { from: 'yes', to: 'end' },
                { from: 'no', to: 'end' },
            ],
        }),
        fragment: 'edge from decision "dec" needs a label', accepted: '活动图',
    },

    /* ---------- 流程图：2 条 ---------- */
    {
        group: '流程图', rule: '不许自环', name: '处理框自环',
        bad: flow({ edges: [{ from: 'start', to: 'proc' }, { from: 'proc', to: 'proc' }, { from: 'proc', to: 'end' }] }),
        fragment: 'to itself is not supported', accepted: '流程图',
        /* 活动图的自环永远生效：流程图的开关不许把它顺手放过 */
        other: { bad: act({ edges: [{ from: 'start', to: 'act' }, { from: 'act', to: 'act' }] }), fragment: 'to itself is not supported' },
    },
    {
        group: '流程图', rule: '不许重复边', name: '重复的连线',
        bad: flow({ edges: [{ from: 'start', to: 'proc' }, { from: 'start', to: 'proc' }, { from: 'proc', to: 'end' }] }),
        fragment: 'duplicate edge from "start" to "proc"', accepted: '流程图',
    },

    /* 顺序图、ER 图已没有可关规则；六种图的文字长度与单独禁用字符开关，
       以及流程图的节点数、节点 id 长度、框内文字长度开关都已从校验器和设置页移除，原用例不再适用 */
];

/**
 * 打开设置页并展开「规则校验」；已经在这一页就直接用
 * @param page 应用页面
 * @returns 无；规则清单露面即算打开
 */
async function openRules(page: Page): Promise<void> {
    if (!(await page.locator('.settings-page').isVisible()))
        await page.getByTitle('设置：node 路径、规则与提示词').click();
    await page.locator('.settings-page').waitFor({ state: 'visible' });
    /* 左栏切到「规则校验」：提示词那栏也有 .rule-list，只看当前露出的那块 */
    await page.locator('.settings-nav-item', { hasText: '规则校验' }).click();
    await page.locator('.settings-pane:not([hidden]) .rule-list').waitFor({ state: 'visible' });
}

/**
 * 到设置页只动一条规则：展开图种、勾上或取消那一行
 * @param page 应用页面 @param group 图种名 @param rule 规则那一行的文字 @param on 开为 true
 * @returns 无；返回主界面
 */
async function setRule(page: Page, group: string, rule: string, on: boolean): Promise<void> {
    await openRules(page);
    const pane = page.locator('.settings-pane:not([hidden])');
    await pane.locator('.rule-group-head', { hasText: group }).click();
    await pane.locator('.rule-row', { hasText: rule }).locator('input[type="checkbox"]').setChecked(on);
    await page.locator('.settings-head').getByRole('button', { name: '‹ 返回' }).click();
    await page.locator('.settings-page').waitFor({ state: 'hidden' });
}

/**
 * 把设置页上的规则全部恢复默认；本来就没关过就什么都不做
 * @param page 应用页面
 * @returns 无；弹窗、设置页都收干净
 */
async function restoreAllRules(page: Page): Promise<void> {
    if (await page.locator('.dialog-paged').isVisible())
        await page.getByRole('button', { name: '取消' }).click();
    const stored = await page.evaluate(() => localStorage.getItem('xiao:validation-rules'));
    if (!stored || stored === '{}') return;

    await openRules(page);
    await page.locator('.settings-pane:not([hidden])').getByRole('button', { name: '全部恢复默认' }).click();
    await page.locator('.settings-head').getByRole('button', { name: '‹ 返回' }).click();
    await page.locator('.settings-page').waitFor({ state: 'hidden' });
}

/**
 * 收起「＋ 新图」弹窗：下一条入参要从干净的一页重新开始
 * @param page 应用页面
 * @returns 无
 */
async function closeComposer(page: Page): Promise<void> {
    await page.getByRole('button', { name: '取消' }).click();
    await page.locator('.dialog-paged').waitFor({ state: 'hidden' });
}

test.beforeEach(async ({ appPage }) => { await restoreAllRules(appPage); });
test.afterEach(async ({ appPage }) => { await restoreAllRules(appPage); });

for (const item of TOGGLE_CASES) {
    test(`${item.group}：关掉「${item.rule}」后${item.name}被放行`, async ({ appPage }) => {
        /* 1. 规则开着：同一段入参先被拦下，证明这一例确实踩的是这条规则 */
        await pasteSource(appPage, item.bad);
        await expectRejected(appPage, item.fragment);
        await closeComposer(appPage);

        /* 2. 只关这一条，回来再贴同一段：应放行成对应图种 */
        await setRule(appPage, item.group, item.rule, false);
        await pasteSource(appPage, item.bad);
        await expectAccepted(appPage, item.accepted);

        /* 3. 有的例子顺手换一种图的坏入参：别的图种的规则不受这条开关影响 */
        if (item.other) {
            await pasteSource(appPage, item.other.bad);
            await expectRejected(appPage, item.other.fragment);
        }
    });
}
