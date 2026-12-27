/*
 * 用例图入参校验的 E2E：在构建好的应用里点「＋ 新图」，把 JSON 贴进源框，
 * 看框底下那条静态检查怎么回。规则编号见 useCaseValidation.ts。
 *
 * 前三条是常见图（用户真会贴的样子），后面全是刁钻边界：
 * 每贴一段都应出现对应的那句报错，改对了那行就转绿。
 */
import { test } from '../fixtures.ts';
import { expectAccepted, expectRejected, expectWarning, pasteSource } from '../helpers.ts';
import type { BadCase } from '../helpers.ts';

/** 最小合法用例图入参；各用例只改要验的那一处 */
function uc(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return { kind: 'usecase', title: '商品管理', actors: ['学生'], useCases: ['查询商品'], relations: [], ...overrides };
}

test('常见：演员、用例、四种关系齐活', async ({ appPage }) => {
    await pasteSource(appPage, {
        kind: 'usecase',
        title: '  商品  管理 ',
        actors: [' 用户 ', '学生'],
        useCases: ['查询商品', '下单', '付款'],
        relations: [
            { from: '学生', to: '用户', kind: 'generalize' },
            { from: '用户', to: '查询商品', kind: 'assoc' },
            { from: '学生', to: '下单', kind: 'assoc' },
            { from: '查询商品', to: '下单', kind: 'include' },
            { from: '付款', to: '下单', kind: 'include' },
            { from: '下单', to: '查询商品', kind: 'extend' },
        ],
    });
    await expectAccepted(appPage, '用例图');
});

test('常见：最小一张图', async ({ appPage }) => {
    await pasteSource(appPage, uc());
    await expectAccepted(appPage, '用例图');
});

test('用户把空用例表补上后转绿', async ({ appPage }) => {
    await pasteSource(appPage, uc({ useCases: [] }));
    await expectRejected(appPage, 'at least one use case');
    await pasteSource(appPage, uc());
    await expectAccepted(appPage, '用例图');
});

const USE_CASE_BAD: BadCase[] = [
    { rule: '01', name: 'actors 不是数组', input: uc({ actors: '学生' }), fragment: 'actors must be an array of strings' },
    { rule: '02', name: 'useCases 是 null', input: uc({ useCases: null }), fragment: 'useCases must be an array of strings' },
    { rule: '03', name: '一条用例都没有', input: uc({ useCases: [] }), fragment: 'at least one use case' },
    { rule: '04', name: '标签是空白', input: uc({ actors: ['  '] }), fragment: 'a label is empty' },
    { rule: '05', name: '标签 11 个汉字过宽', input: uc({ useCases: ['一二三四五六七八九十一'] }), fragment: 'is 33 letters wide' },
    { rule: '05', name: '标签 31 个字母过宽', input: uc({ useCases: ['a'.repeat(31)] }), fragment: 'is 31 letters wide' },
    { rule: '06', name: '标签含括号', input: uc({ useCases: ['查询(商品)'] }), fragment: 'contains one of' },
    { rule: '07', name: '演员与用例重名', input: uc({ actors: ['查询商品'], useCases: ['查询商品'] }), fragment: 'duplicate label "查询商品"' },
    { rule: '08', name: 'relations 不是数组', input: uc({ relations: '学生-查询商品' }), fragment: 'relations must be an array' },
    { rule: '09', name: '关系项不是对象', input: uc({ relations: ['学生'] }), fragment: 'relations items must be objects' },
    { rule: '10', name: '关系指向不存在的标签', input: uc({ relations: [{ from: '老师', to: '查询商品', kind: 'assoc' }] }), fragment: 'unknown label "老师"' },
    { rule: '11', name: 'kind 不在四种里', input: uc({ relations: [{ from: '学生', to: '查询商品', kind: 'depend' }] }), fragment: "got 'depend'" },
    { rule: '12', name: 'assoc 连了两个用例', input: uc({ useCases: ['查询商品', '登录系统'], relations: [{ from: '查询商品', to: '登录系统', kind: 'assoc' }] }), fragment: 'connects two use cases' },
    { rule: '13', name: 'include 一端是演员', input: uc({ useCases: ['查询商品', '登录系统'], relations: [{ from: '学生', to: '查询商品', kind: 'include' }] }), fragment: 'include joins two use cases' },
    { rule: '14', name: '演员之间用 assoc', input: uc({ actors: ['学生', '教师'], relations: [{ from: '学生', to: '教师', kind: 'assoc' }] }), fragment: 'actors may only generalize each other' },
    { rule: '15', name: '泛化混连演员与用例', input: uc({ relations: [{ from: '学生', to: '查询商品', kind: 'generalize' }] }), fragment: 'mixes an actor with a use case' },
    { rule: '16', name: '泛化成环', input: uc({ actors: ['甲', '乙'], relations: [{ from: '甲', to: '乙', kind: 'generalize' }, { from: '乙', to: '甲', kind: 'generalize' }] }), fragment: 'contains a cycle through' },
    {
        rule: '17', name: '具体演员重复抽象演员的 assoc',
        input: uc({
            actors: ['用户', '学生'], useCases: ['查询商品', '下单'],
            relations: [
                { from: '学生', to: '用户', kind: 'generalize' },
                { from: '用户', to: '查询商品', kind: 'assoc' },
                { from: '学生', to: '查询商品', kind: 'assoc' },
            ],
        }),
        fragment: 'repeats an inherited line',
    },
    { rule: '18', name: '标题超过 40 字', input: uc({ title: 'x'.repeat(41) }), fragment: 'title is over 40 chars' },
    { rule: '19', name: '标题含括号', input: uc({ title: '商品(管理)' }), fragment: 'title contains one of' },
];

for (const item of USE_CASE_BAD) {
    test(`${item.rule} ${item.name}`, async ({ appPage }) => {
        await pasteSource(appPage, item.input);
        await expectRejected(appPage, item.fragment);
    });
}

test('21 只被一个用例 include 时只提醒不拦', async ({ appPage }) => {
    await pasteSource(appPage, uc({
        useCases: ['查询商品', '下单', '付款'],
        relations: [{ from: '查询商品', to: '下单', kind: 'include' }],
    }));
    await expectWarning(appPage, 'included by only one use case');
});
