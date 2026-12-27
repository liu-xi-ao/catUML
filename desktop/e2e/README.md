# E2E

跑真软件：`globalSetup` 拉起 `desktop/src-tauri/target/release/xiao-desktop.exe`，用例经 CDP 连进去点。

```bash
cd desktop
pnpm tauri:build   # 构建前端与 release exe，资源与 exe 并排
pnpm test:e2e
```

## 跑之前

- exe 比 `src`、`dist`、`src-tauri/src` 等源码旧时，setup 直接失败并提示重新 `pnpm tauri:build`，不拿上一版冒充这一版。
- 应用已经开着的话先关掉：单实例会拦住第二份。

## 收尾与兜底

- 样式 `style.json` 与规则开关 `validation.json` 落在用户自己的文件里：起应用前各抄一份到 `test-results/`，收尾先关应用再原样写回去。应用或 teardown 崩了导致没还原，下次 setup 会先还回去再重新抄一份。
- 用例画图留下的临时目录登记在 `test-results/e2e-artifacts.json`，收尾统一删掉；应用专用的 WebView2 用户目录在系统临时目录里，收尾整目录删掉。
