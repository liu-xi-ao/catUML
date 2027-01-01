/*
 * 规则校验开关的 E2E：在设置页逐条关掉规则，再回「＋ 新图」贴同一段坏入参，
 * 看静态检查是不是按预期停止拦截；其中几例顺带贴别的图种的坏入参，
 * 验各图种的开关互不影响（用例图的开关不能顺手放过活动图）。
 *
 * 每条用例只关自己那一行代码，收尾统一「全部恢复默认」。ER 图只有 3 条可关规则，
 * 用例图与类图各挑 6 条（类图另有「类和接口之间只能是实现关系」不在其中），顺序/流程图各挑 5 条，
 * 活动图 4 条（起点无入边、全图可达、泳道归属是固定规则，关不掉）。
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

/** 最小合法顺序图 */
function seq(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        kind: 'sequence',
        title: '下单流程',
        participants: [{ id: 'A1', kind: 'actor', label: '学生' }, { id: 'P1', kind: 'boundary', label: '系统' }],
        steps: [{ from: '学生', to: '系统', kind: 'sync', text: '查询商品' }],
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

/** 最小合法 ER 图 */
function er(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        kind: 'er',
        title: '订单模型',
        entities: [{ id: 'E1', label: '学生', attributes: ['学号'] }, { id: 'E2', label: '课程', attributes: ['课程号'] }],
        relations: [{ label: '选修', entities: ['E1', 'E2'], cardinality: 'N:M' }],
        ...overrides,
    };
}

/** 一条过宽的活动正文：13 个汉字，越 12 字的上限；带终点，只踩宽度这一条 */
const WIDE_ACTION = {
    nodes: [{ id: 'start', kind: 'initial' }, { id: 'act', kind: 'action', text: '校验订单状态并生成发货单据' }, { id: 'end', kind: 'final' }],
    edges: [{ from: 'start', to: 'act' }, { from: 'act', to: 'end' }],
};
/** 一条带标点的活动正文；带终点，只踩字符这一条 */
const PUNCT_ACTION = {
    nodes: [{ id: 'start', kind: 'initial' }, { id: 'act', kind: 'action', text: '受理/订单' }, { id: 'end', kind: 'final' }],
    edges: [{ from: 'start', to: 'act' }, { from: 'act', to: 'end' }],
};
/** 65 个字母：恰好越过参与者标签 64 字的上限 */
const LONG_LABEL = 'a'.repeat(65);

const TOGGLE_CASES: ToggleCase[] = [
    /* ---------- 用例图：6 条 ---------- */
    {
        group: '用例图', rule: '标签宽度上限（10 汉字或 30 字母）', name: '用例标签 11 个汉字过宽',
        bad: uc({ useCases: ['一二三四五六七八九十一'] }), fragment: 'is 33 letters wide', accepted: '用例图',
        other: { bad: act(WIDE_ACTION), fragment: 'keep action names to 12 Chinese characters' },
    },
    {
        group: '用例图', rule: '标签禁用字符', name: '用例标签带括号',
        bad: uc({ useCases: ['查询(商品)'] }), fragment: 'contains one of', accepted: '用例图',
        other: { bad: act(PUNCT_ACTION), fragment: 'must not contain punctuation' },
    },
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

    /* ---------- 类图：6 条 ---------- */
    {
        group: '类图', rule: '类名长度上限（10 汉字或 20 字母）', name: '类名 65 个字母过长',
        bad: cls({ classes: [{ name: 'a'.repeat(65), attributes: [{ visibility: 'public', name: '价格', type: 'number' }] }] }),
        fragment: 'keep it to 10 Chinese characters or 20 letters', accepted: '类图',
        other: { bad: uc({ useCases: ['a'.repeat(31)] }), fragment: 'is 31 letters wide' },
    },
    {
        group: '类图', rule: '类名禁用字符', name: '类名夹空格',
        bad: cls({ classes: [{ name: '商品 管理', attributes: [{ visibility: 'public', name: '价格', type: 'number' }] }] }),
        fragment: 'contains a forbidden character', accepted: '类图',
        other: {
            bad: seq({
                participants: [{ id: 'A1', kind: 'actor', label: '学生' }, { id: 'P1', kind: 'boundary', label: '系统，甲' }],
                steps: [{ from: '学生', to: '系统，甲', kind: 'sync', text: '查询商品' }],
            }),
            fragment: 'contains a forbidden character',
        },
    },
    {
        group: '类图', rule: '成员名、类型与参数长度上限（10 汉字或 20 字母）', name: '属性名 81 个字母过长',
        bad: cls({ classes: [{ name: '商品', attributes: [{ visibility: 'public', name: 'a'.repeat(81), type: 'number' }] }] }),
        fragment: 'keep it to 10 Chinese characters or 20 letters', accepted: '类图',
    },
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

    /* ---------- 顺序图：5 条 ---------- */
    {
        group: '顺序图', rule: '参与者标签长度上限（64 字）', name: '参与者标签 65 个字母过长',
        bad: seq({
            participants: [{ id: 'A1', kind: 'actor', label: '学生' }, { id: 'P1', kind: 'boundary', label: LONG_LABEL }],
            steps: [{ from: '学生', to: LONG_LABEL, kind: 'sync', text: '查询商品' }],
        }),
        fragment: 'is over 64 chars', accepted: '顺序图',
    },
    {
        group: '顺序图', rule: '参与者标签禁用字符', name: '参与者标签带中文逗号',
        bad: seq({
            participants: [{ id: 'A1', kind: 'actor', label: '学生' }, { id: 'P1', kind: 'boundary', label: '系统，甲' }],
            steps: [{ from: '学生', to: '系统，甲', kind: 'sync', text: '查询商品' }],
        }),
        fragment: 'contains a forbidden character', accepted: '顺序图',
    },
    {
        group: '顺序图', rule: '消息正文长度上限（120 字）', name: '消息正文 121 个字母过长',
        bad: seq({ steps: [{ from: '学生', to: '系统', kind: 'sync', text: 'a'.repeat(121) }] }),
        fragment: 'is over 120 chars', accepted: '顺序图',
    },
    {
        group: '顺序图', rule: '消息正文禁用字符', name: '消息正文带中文逗号',
        bad: seq({ steps: [{ from: '学生', to: '系统', kind: 'sync', text: '查询，商品' }] }),
        fragment: 'contains a forbidden character', accepted: '顺序图',
        other: { bad: act(PUNCT_ACTION), fragment: 'must not contain punctuation' },
    },

    /* ---------- 活动图：5 条 ---------- */
    {
        group: '活动图', rule: '活动文字宽度上限（12 汉字或 24 字母）', name: '活动文字 13 个汉字过宽',
        bad: act(WIDE_ACTION), fragment: 'keep action names to 12 Chinese characters', accepted: '活动图',
    },
    {
        group: '活动图', rule: '活动文字不许标点；中文不写空格', name: '活动文字带斜杠',
        bad: act(PUNCT_ACTION), fragment: 'must not contain punctuation', accepted: '活动图',
        other: { bad: uc({ useCases: ['查询(商品)'] }), fragment: 'contains one of' },
    },
    {
        group: '活动图', rule: '泳道名不许标点；中文不写空格', name: '泳道名带斜杠',
        bad: act({
            lanes: [{ id: 'l1', name: '甲/乙组' }],
            nodes: [
                { id: 'start', kind: 'initial' },
                { id: 'act', kind: 'action', text: '受理订单', lane: 'l1' },
                { id: 'end', kind: 'final' },
            ],
            edges: [{ from: 'start', to: 'act' }, { from: 'act', to: 'end' }],
        }),
        fragment: 'must not contain punctuation', accepted: '活动图',
    },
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
    /* ---------- 流程图：5 条 ---------- */
    {
        group: '流程图', rule: '节点数上限（200）', name: '201 个节点',
        bad: flow({ nodes: Array.from({ length: 201 }, (_, i) => ({ id: `n${i}`, kind: 'process', text: '步骤' })), edges: [] }),
        fragment: 'too many nodes (max 200)', accepted: '流程图',
    },
    {
        group: '流程图', rule: '节点 id 长度上限（40 字）', name: '节点 id 41 个字母过长',
        bad: flow({
            nodes: [
                { id: 'start', kind: 'terminator', text: '开始' },
                { id: 'a'.repeat(41), kind: 'process', text: '处理订单' },
                { id: 'end', kind: 'terminator', text: '结束' },
            ],
            edges: [{ from: 'start', to: 'a'.repeat(41) }, { from: 'a'.repeat(41), to: 'end' }],
        }),
        fragment: 'is over 40 chars', accepted: '流程图',
    },
    {
        group: '流程图', rule: '框内文字长度上限（120 字）', name: '框内文字 121 个字母过长',
        bad: flow({
            nodes: [
                { id: 'start', kind: 'terminator', text: '开始' },
                { id: 'proc', kind: 'process', text: 'a'.repeat(121) },
                { id: 'end', kind: 'terminator', text: '结束' },
            ],
        }),
        fragment: 'is over 120 chars', accepted: '流程图',
    },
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

    /* ---------- ER 图：只有 3 条可关 ---------- */
    {
        group: 'ER 图', rule: '标签长度上限（80 字）', name: '实体标签 81 个字母过长',
        bad: er({ entities: [{ id: 'E1', label: 'a'.repeat(81) }, { id: 'E2', label: '课程' }], relations: [] }),
        fragment: 'is over 80 chars', accepted: 'ER 图',
    },
    {
        group: 'ER 图', rule: '标签禁用字符', name: '实体标签带括号',
        bad: er({ entities: [{ id: 'E1', label: '学生(甲)' }, { id: 'E2', label: '课程' }], relations: [] }),
        fragment: 'contains one of', accepted: 'ER 图',
    },
    /* 标题规则已从当前校验器与设置页移除，原 ER / 用例 / 顺序图标题开关用例不再适用 */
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
    if (!(await page.locator('.rule-list').isVisible()))
        await page.locator('.settings-nav-item', { hasText: '规则校验' }).click();
    await page.locator('.rule-list').waitFor({ state: 'visible' });
}

/**
 * 到设置页只动一条规则：展开图种、勾上或取消那一行
 * @param page 应用页面 @param group 图种名 @param rule 规则那一行的文字 @param on 开为 true
 * @returns 无；返回主界面
 */
async function setRule(page: Page, group: string, rule: string, on: boolean): Promise<void> {
    await openRules(page);
    await page.locator('.rule-list .rule-group-head', { hasText: group }).click();
    await page.locator('.rule-list .rule-row', { hasText: rule }).locator('input[type="checkbox"]').setChecked(on);
    await page.locator('.settings-head').getByRole('button', { name: '‹ 返回' }).click();
    await page.locator('.settings-page').waitFor({ state: 'hidden' });
}

/**
 * 把六种图的规则全部恢复默认；本来就没关过就什么都不做
 * @param page 应用页面
 * @returns 无；弹窗、设置页都收干净
 */
async function restoreAllRules(page: Page): Promise<void> {
    if (await page.locator('.dialog-paged').isVisible())
        await page.getByRole('button', { name: '取消' }).click();
    const stored = await page.evaluate(() => localStorage.getItem('xiao:validation-rules'));
    if (!stored || stored === '{}') return;

    await openRules(page);
    await page.getByRole('button', { name: '全部恢复默认' }).click();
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
