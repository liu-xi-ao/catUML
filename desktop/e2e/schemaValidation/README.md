# 入参校验 E2E

在构建好的应用里点「＋ 新图」，把 JSON 贴进源框，看框底下那条静态检查怎么回。
规则编号与 `activityValidation.md`、`useCaseValidation.ts` 一一对应。

## 执行的操作

- `activityValidation.spec.ts`：活动图 38 条——4 条合法画法，34 条刁钻边界。
- `useCaseValidation.spec.ts`：用例图 20 条——3 条常见画法，16 条边界，1 条只提醒不拦。

## 预期结果

- 合法入参：出现绿条「静态检查通过：…」，点「画」能落盘。
- 违规入参：出现红条，文案里带着对应的报错片段。
- 第 21 条（用例只被一个用例 include）：出现黄条提醒，仍允许画。
- 改对之后同一行立刻转绿。
