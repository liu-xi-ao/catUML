# deliver 工具 E2E

不走界面：直接把完整版以 `--mcp` 拉起来，按 Claude Code 的开场顺序发
`initialize` → `notifications/initialized` → `tools/call`，验画图只落 `.xiao`，
成品文件由 `deliver` 按绝对路径 + 格式数组另出。

## 执行的操作

1. 调 `renderClassDiagram`：`UML/` 里只应有 `.xiao`，不再有同名成品文件。
2. 对那份 `.xiao` 调 `deliver`，`formats` 给 `["png","svg","webp"]`：三件同名产物应齐全，且内容分别是 PNG / SVG / WebP。
3. 画一张用例图，再调 `deliver`，`formats` 给 `["oom"]`：只应有 `.oom`，内容是以 `<?xml` 开头的 PowerDesigner 模型。

## 收尾

- 每条用例跑完立刻删掉自己的临时工作目录，连同图库索引条目；真删不掉时由 `globalTeardown` 兜底。
