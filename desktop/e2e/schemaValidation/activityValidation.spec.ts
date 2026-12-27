/*
 * 活动图入参校验的 E2E：在构建好的应用里点「＋ 新图」，把 JSON 贴进源框，
 * 看框底下那条静态检查怎么回。规则编号与 activityValidation.md 一一对应。
 *
 * 前三条是常见图（用户真会贴的样子），后面全是刁钻边界：
 * 每贴一段都应出现对应的那句报错，编号 36 的提醒只走工具入口，界面上够不着。
 */
import { test } from '../fixtures.ts';
import { expectAccepted, expectRejected, pasteSource } from '../helpers.ts';
import type { BadCase } from '../helpers.ts';

/** 最小合法活动图入参：起点 → 活动；终点由算法补 */
function flow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        kind: 'activity',
        title: '订单流程',
        nodes: [
            { id: 'start', kind: 'initial' },
            { id: 'act', kind: 'action', text: '受理订单' },
        ],
        edges: [{ from: 'start', to: 'act' }],
        ...overrides,
    };
}

/** 声明一条泳道的合法版本 */
function laned(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return flow({
        lanes: [{ id: 'l1', name: '甲组' }],
        nodes: [
            { id: 'start', kind: 'initial' },
            { id: 'act', kind: 'action', text: '受理订单', lane: 'l1' },
        ],
        ...overrides,
    });
}

/** 判断图：起点 → 判断 → 两条带字分支 */
function branch(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        kind: 'activity',
        nodes: [
            { id: 'start', kind: 'initial' },
            { id: 'dec', kind: 'decision' },
            { id: 'yes', kind: 'action', text: '通过处理' },
            { id: 'no', kind: 'action', text: '退回处理' },
        ],
        edges: [
            { from: 'start', to: 'dec' },
            { from: 'dec', to: 'yes', label: '通过' },
            { from: 'dec', to: 'no', label: '退回' },
        ],
        ...overrides,
    };
}

test('常见：泳道、判断、分叉、证据、标题齐活', async ({ appPage }) => {
    await pasteSource(appPage, {
        kind: 'activity',
        title: '  订单流程 ',
        lanes: [{ id: 'l1', name: '甲组' }, { id: 'l2', name: '乙组' }],
        nodes: [
            { id: 'start', kind: 'initial' },
            { id: 'recv', kind: 'action', text: '受理订单', lane: 'l1', evidence: 'src/order.ts:10-20' },
            { id: 'check', kind: 'decision', lane: 'l1' },
            { id: 'reject', kind: 'action', text: '退回修改', lane: 'l2' },
            { id: 'split', kind: 'fork', lane: 'l2' },
            { id: 'notify', kind: 'action', text: '通知客户', lane: 'l1' },
            { id: 'archive', kind: 'action', text: '归档', lane: 'l2' },
            { id: 'end', kind: 'final', lane: 'l2' },
        ],
        edges: [
            { from: 'start', to: 'recv' },
            { from: 'recv', to: 'check', evidence: 'src/order.ts:20-32' },
            { from: 'check', to: 'reject', label: '不合规' },
            { from: 'check', to: 'split', label: '合规' },
            { from: 'reject', to: 'recv' },
            { from: 'split', to: 'notify' },
            { from: 'split', to: 'archive' },
            { from: 'notify', to: 'end' },
            { from: 'archive', to: 'end' },
        ],
    });
    await expectAccepted(appPage, '活动图');
});

test('常见：不声明泳道的最小图', async ({ appPage }) => {
    await pasteSource(appPage, flow({
        nodes: [
            { id: 'start', kind: 'initial' },
            { id: 'act', kind: 'action', text: '受理订单' },
            { id: 'end', kind: 'final' },
        ],
        edges: [{ from: 'start', to: 'act' }, { from: 'act', to: 'end' }],
    }));
    await expectAccepted(appPage, '活动图');
});

test('常见：一分二的分叉条', async ({ appPage }) => {
    await pasteSource(appPage, flow({
        nodes: [
            { id: 'start', kind: 'initial' },
            { id: 'split', kind: 'fork' },
            { id: 'a', kind: 'action', text: '甲处理' },
            { id: 'b', kind: 'action', text: '乙处理' },
            { id: 'end', kind: 'final' },
        ],
        edges: [
            { from: 'start', to: 'split' },
            { from: 'split', to: 'a' },
            { from: 'split', to: 'b' },
            { from: 'a', to: 'end' },
            { from: 'b', to: 'end' },
        ],
    }));
    await expectAccepted(appPage, '活动图');
});

test('08 显式声明 final 并接上流转合法', async ({ appPage }) => {
    await pasteSource(appPage, flow({
        nodes: [
            { id: 'start', kind: 'initial' },
            { id: 'act', kind: 'action', text: '受理订单' },
            { id: 'end', kind: 'final' },
        ],
        edges: [{ from: 'start', to: 'act' }, { from: 'act', to: 'end' }],
    }));
    await expectAccepted(appPage, '活动图');
});

const ACTIVITY_BAD: BadCase[] = [
    { rule: '01', name: 'lanes 不是数组', input: flow({ lanes: 'l1' }), fragment: 'Expected Array but received' },
    { rule: '02', name: '泳道项不是对象', input: flow({ lanes: ['l1'] }), fragment: 'Expected Object but received' },
    { rule: '03', name: '泳道名是空白', input: flow({ lanes: [{ id: 'l1', name: '  ' }] }), fragment: 'a lane name is empty' },
    { rule: '03', name: '泳道名带标点', input: flow({ lanes: [{ id: 'l1', name: '甲/乙组' }] }), fragment: 'must not contain punctuation' },
    {
        rule: '04', name: '泳道 id 重复',
        input: laned({
            lanes: [{ id: 'l1', name: '甲组' }, { id: 'l1', name: '乙组' }],
        }),
        fragment: 'duplicate lane id "l1"',
    },
    { rule: '05', name: 'nodes 不是数组', input: flow({ nodes: 'act' }), fragment: 'Expected Array but received' },
    { rule: '06', name: '节点项不是对象', input: flow({ nodes: ['act'] }), fragment: 'Expected Object but received' },
    { rule: '07', name: '节点 id 是空白', input: flow({ nodes: [{ id: '', kind: 'initial' }] }), fragment: 'a node id is empty' },
    { rule: '08', name: 'kind 写错', input: flow({ nodes: [{ id: 'start', kind: 'activity' }] }), fragment: 'Expected' },
    { rule: '09', name: 'action 没有文字', input: flow({ nodes: [{ id: 'start', kind: 'initial' }, { id: 'act', kind: 'action' }] }), fragment: 'node "act" needs a non-empty text' },
    { rule: '10', name: '活动文字带斜杠', input: flow({ nodes: [{ id: 'start', kind: 'initial' }, { id: 'act', kind: 'action', text: '受理/订单' }] }), fragment: 'must not contain punctuation' },
    { rule: '10', name: '中文活动文字夹空格', input: flow({ nodes: [{ id: 'start', kind: 'initial' }, { id: 'act', kind: 'action', text: '受理 订单' }] }), fragment: 'contains a space' },
    { rule: '11', name: '活动文字超过 12 个字', input: flow({ nodes: [{ id: 'start', kind: 'initial' }, { id: 'act', kind: 'action', text: '校验订单状态并生成发货单据' }] }), fragment: 'keep action names to 12 Chinese characters' },
    { rule: '12', name: '起点硬带文字', input: flow({ nodes: [{ id: 'start', kind: 'initial', text: '开始' }, { id: 'act', kind: 'action', text: '受理订单' }] }), fragment: 'node "start" must not carry text' },
    { rule: '13', name: '没声明泳道却报门牌', input: flow({ nodes: [{ id: 'start', kind: 'initial' }, { id: 'act', kind: 'action', text: '受理订单', lane: '甲组' }] }), fragment: 'declares no lanes' },
    { rule: '13', name: '声明了泳道却漏写 lane', input: laned({ nodes: [{ id: 'start', kind: 'initial' }, { id: 'act', kind: 'action', text: '受理订单' }] }), fragment: 'has no lane' },
    { rule: '14', name: '节点 evidence 少了行号', input: flow({ nodes: [{ id: 'start', kind: 'initial' }, { id: 'act', kind: 'action', text: '受理订单', evidence: 'src/order.ts:10' }] }), fragment: 'is malformed' },
    { rule: '14', name: '节点 evidence 写成绝对路径', input: flow({ nodes: [{ id: 'start', kind: 'initial' }, { id: 'act', kind: 'action', text: '受理订单', evidence: 'C:/src/order.ts:10-20' }] }), fragment: 'must be relative to the workspace' },
    { rule: '15', name: '没有起点', input: flow({ nodes: [{ id: 'act', kind: 'action', text: '受理订单' }], edges: [] }), fragment: 'needs exactly one initial node' },
    { rule: '15', name: '两个起点', input: flow({ nodes: [{ id: 'start', kind: 'initial' }, { id: 'start2', kind: 'initial' }, { id: 'act', kind: 'action', text: '受理订单' }] }), fragment: 'needs exactly one initial node' },
    {
        rule: '16', name: '每个节点都有出边，流程走不到头',
        input: flow({
            nodes: [
                { id: 'start', kind: 'initial' },
                { id: 'a', kind: 'action', text: '甲处理' },
                { id: 'b', kind: 'action', text: '乙处理' },
            ],
            edges: [{ from: 'start', to: 'a' }, { from: 'a', to: 'b' }, { from: 'b', to: 'a' }],
        }),
        fragment: 'the flow never ends',
    },
    { rule: '17', name: 'edges 不是数组', input: flow({ edges: 'start-act' }), fragment: 'Expected Array but received' },
    { rule: '18', name: '边项不是对象', input: flow({ edges: ['start-act'] }), fragment: 'Expected Object but received' },
    { rule: '19', name: '边指向不存在的节点', input: flow({ edges: [{ from: 'ghost', to: 'act' }] }), fragment: 'unknown node id "ghost"' },
    { rule: '20', name: '自环', input: flow({ edges: [{ from: 'start', to: 'act' }, { from: 'act', to: 'act' }] }), fragment: 'to itself is not supported' },
    { rule: '21', name: '重复边', input: flow({ edges: [{ from: 'start', to: 'act' }, { from: 'start', to: 'act' }] }), fragment: 'duplicate edge from "start" to "act"' },
    { rule: '22', name: '边 evidence 没写行号', input: flow({ edges: [{ from: 'start', to: 'act', evidence: 'src/order.ts' }] }), fragment: 'is malformed' },
    { rule: '23', name: '判断的一条出边没写 label', input: branch({ edges: [{ from: 'start', to: 'dec' }, { from: 'dec', to: 'yes' }, { from: 'dec', to: 'no', label: '退回' }] }), fragment: 'edge from decision "dec" needs a label' },
    { rule: '24', name: '边 label 超过 40 字', input: flow({ edges: [{ from: 'start', to: 'act', label: 'x'.repeat(41) }] }), fragment: 'is over 40 chars' },
    {
        rule: '25', name: '判断分支 label 超过 8 个字',
        input: branch({ edges: [{ from: 'start', to: 'dec' }, { from: 'dec', to: 'yes', label: '合规且库存很充足了' }, { from: 'dec', to: 'no', label: '退回' }] }),
        fragment: 'keep branch labels to 8 Chinese characters',
    },
    { rule: '26', name: '边 label 带标点', input: flow({ edges: [{ from: 'start', to: 'act', label: '退回/修改' }] }), fragment: 'must not contain punctuation' },
    {
        rule: '27', name: '起点被指回来',
        input: flow({
            nodes: [
                { id: 'start', kind: 'initial' },
                { id: 'act', kind: 'action', text: '受理订单' },
                { id: 'done', kind: 'action', text: '完成处理' },
            ],
            edges: [{ from: 'start', to: 'act' }, { from: 'act', to: 'start' }, { from: 'act', to: 'done' }],
        }),
        fragment: 'must not be entered',
    },
    {
        rule: '32', name: '孤立节点没有入边',
        input: flow({ nodes: [{ id: 'start', kind: 'initial' }, { id: 'act', kind: 'action', text: '受理订单' }, { id: 'isolated', kind: 'action', text: '孤立步骤' }] }),
        fragment: 'node "isolated" has no incoming edge',
    },
    {
        rule: '28', name: '判断没有入边',
        input: flow({
            nodes: [
                { id: 'start', kind: 'initial' },
                { id: 'done', kind: 'action', text: '完成处理' },
                { id: 'dec', kind: 'decision' },
                { id: 'a', kind: 'action', text: '甲处理' },
                { id: 'b', kind: 'action', text: '乙处理' },
            ],
            edges: [{ from: 'start', to: 'done' }, { from: 'dec', to: 'a', label: '甲' }, { from: 'dec', to: 'b', label: '乙' }],
        }),
        fragment: 'decision "dec" has 0 incoming edges',
    },
    {
        rule: '33', name: '有两个节点从起点到不了',
        input: flow({
            nodes: [
                { id: 'start', kind: 'initial' },
                { id: 'act', kind: 'action', text: '受理订单' },
                { id: 'x', kind: 'action', text: '环一' },
                { id: 'y', kind: 'action', text: '环二' },
            ],
            edges: [{ from: 'start', to: 'act' }, { from: 'x', to: 'y' }, { from: 'y', to: 'x' }],
        }),
        fragment: 'nodes unreachable from initial "start": x, y',
    },
    {
        rule: '34', name: '同一判断两条分支重名',
        input: branch({ edges: [{ from: 'start', to: 'dec' }, { from: 'dec', to: 'yes', label: '通过' }, { from: 'dec', to: 'no', label: '通过' }] }),
        fragment: 'two outgoing edges labeled "通过"',
    },
    {
        rule: '28', name: '判断只有一条出边',
        input: flow({
            nodes: [
                { id: 'start', kind: 'initial' },
                { id: 'dec', kind: 'decision' },
                { id: 'done', kind: 'action', text: '完成处理' },
            ],
            edges: [{ from: 'start', to: 'dec' }, { from: 'dec', to: 'done', label: '通过' }],
        }),
        fragment: 'at least two outgoing edges',
    },
    {
        rule: '29', name: '分叉条长成两进两出',
        input: flow({
            nodes: [
                { id: 'start', kind: 'initial' },
                { id: 'a', kind: 'action', text: '甲处理' },
                { id: 'b', kind: 'action', text: '乙处理' },
                { id: 'c', kind: 'action', text: '丙处理' },
                { id: 'd', kind: 'action', text: '丁处理' },
                { id: 'j', kind: 'fork' },
            ],
            edges: [
                { from: 'start', to: 'a' },
                { from: 'start', to: 'b' },
                { from: 'a', to: 'j' },
                { from: 'b', to: 'j' },
                { from: 'j', to: 'c' },
                { from: 'j', to: 'd' },
            ],
        }),
        fragment: 'a fork bar is either a split',
    },
    /* 35 标题长度与字符规则已从当前校验器移除，原三条标题用例不再适用 */
];

for (const item of ACTIVITY_BAD) {
    test(`${item.rule} ${item.name}`, async ({ appPage }) => {
        await pasteSource(appPage, item.input);
        await expectRejected(appPage, item.fragment);
    });
}
