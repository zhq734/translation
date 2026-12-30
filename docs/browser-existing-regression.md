# 既有真实浏览器回归结果（B1）

执行日期：2026-12-23。五条命令逐文件串行执行，保留 npm test 完整输出和各自退出码于 `.tmp-browser-parity/B1/`；没有并行占用浏览器焦点。无测试断言或产品代码修改。

## 结果

| 文件 | 浏览器 case | 结果 | TAP 文件总计（通过/失败/跳过） | 证据 |
|---|---:|---|---:|---|
| `quietStudioFocus.test.ts` | 1 | 失败 | 3（2/1/0） | `01-quietStudioFocus.log`, `.exit` |
| `quietStudioOverlays.test.ts` | 1 | 通过 | 7（7/0/0） | `02-quietStudioOverlays.log`, `.exit` |
| `quietStudioPopup.test.ts` | 2 | 通过 | 12（12/0/0） | `03-quietStudioPopup.log`, `.exit` |
| `settingsBrandEgg.test.ts` | 1 | 阻断（Chromium 进程中止） | 16（15/1/0） | `04-settingsBrandEgg.log`, `.exit` |
| `webReaderToolbar.test.ts` | 1 | 失败 | 2（1/1/0） | `05-webReaderToolbar.log`, `.exit` |

合计六项 browser case：3 通过（Overlays 1 项、Popup 2 项）、2 项断言失败（Focus、Web Reader）、1 项进程阻断（Settings Brand Egg，SIGABRT）；总计 0 跳过。五条命令依次退出码为 **1、0、0、1、1**，与各自 `.exit` 证据一致。因此不能报告“六项全绿”。

## 失败/阻断复现

- **焦点**：执行 `QUIET_STUDIO_BROWSER=1 npm test -- tests/renderer/src/contexts/core/infrastructure/quietStudioFocus.test.ts`。真实前台 Chrome 窗口第一批 `index/sakura/light/360px` 通过后，进入 `index/emerald/light/360px` 时 `document.hasFocus()` 与 iframe focus 为 false，`:focus` 丢失并出现非目标 `3px none` outline；该批记录 44 个失败样本，case 在批次断言失败。完整测量与样本见 `01-quietStudioFocus.log`。这不是 SKIP。
- **Settings Brand Egg**：执行 `SETTINGS_BRAND_BROWSER=1 npm test -- tests/renderer/src/contexts/settings/presentation/settingsBrandEgg.test.ts`。第 16 项通过 `spawnSync` 启动隔离 Electron/Chromium 后返回 `signal=SIGABRT`（status 为 null），断言于 `result.status === 0` 失败；前 15 项通过。日志没有 Chromium 内部崩溃栈/布局样本，故目前只可归类为进程启动/运行阻断，不能推断产品视觉失败。完整 stderr/stdout 保留于 `04-settingsBrandEgg.log`。
- **Web Reader**：执行 `WEB_READER_BROWSER=1 npm test -- tests/renderer/src/webReaderToolbar.test.ts`。28 个组合（2 语言 × 2 明暗模式 × 7 尺寸）完成测量；失败集中于全部控件的 focus assertion，首个样本为 `zh-CN/light/1440×900`，元素 `web-source-lang`，浏览器 focus/outline 不符合断言。所有样本与失败元素/原因在 `05-webReaderToolbar.log` 的结构化 JSON 及 TAP diff 中。布局尺寸与主题结果仍保留；原断言失败未规避。

可单独重现的完整命令（与执行顺序相同）：

```sh
QUIET_STUDIO_BROWSER=1 npm test -- tests/renderer/src/contexts/core/infrastructure/quietStudioFocus.test.ts
QUIET_STUDIO_BROWSER=1 npm test -- tests/renderer/src/contexts/selection/presentation/quietStudioOverlays.test.ts
QUIET_STUDIO_BROWSER=1 npm test -- tests/renderer/src/contexts/translation/presentation/quietStudioPopup.test.ts
SETTINGS_BRAND_BROWSER=1 npm test -- tests/renderer/src/contexts/settings/presentation/settingsBrandEgg.test.ts
WEB_READER_BROWSER=1 npm test -- tests/renderer/src/webReaderToolbar.test.ts
```

## 覆盖与夹具局限

- 字幕 case 实测 768 组主题、兼容/穿透、尺寸及内容组合，失败 0；断言明确仅验证渲染，不验证操作系统点击穿透或 Win7 内核。History case 在 520×320 与 360×320 测试合成历史数据；Popup case 使用合成词条，覆盖六组尺寸、语言与明暗组合。脚本被剥离，夹具手动填入或同步部分原本由 renderer 脚本生成的内容/状态，因此这些是实际浏览器布局与可达性回归，不是完整业务集成验证。
- Web Reader 直接提供真实 HTML/CSS、注入测试 i18n 与语言选项，移除业务脚本；不覆盖 Electron IPC、翻译、取消和 PDF 导出实际业务，只检查工具栏布局、主题和浏览器控件。
- 焦点 case 使用独立 localhost 服务和真实 Chrome 前台窗口/真实 Tab 输入；其失焦失败原样保留。为获得 CSS/焦点样本会在测试副本显式揭示隐藏字段，并添加一个仅供共享链接规则用的测试链接；不执行 renderer 业务脚本。
- Brand Egg case 使用隔离隐藏 Electron BrowserWindow 和 Chromium 媒体模拟；测试页重用真实徽标脚本/CSS，但重写 `document.hasFocus()` 供隐藏窗驱动悬停，因此不是桌面前台焦点验证。此次进程 SIGABRT，相关动态效果 case 未完成。
- 所有网页夹具仅绑定 `127.0.0.1`，不读真实业务数据；各既有 `finally` 关闭本测试 tab/window 与本地 server。没有重启/停止共享 browser daemon。

## 主 agent 串行复查（同日）

保留上述原始 B1 失败，不覆盖历史证据。复查证据位于 `.tmp-browser-parity/recheck/`：

| 项目 | 原命令/修正 | 最终结果 | 日志 |
| --- | --- | --- | --- |
| Settings Brand Egg | 原命令沙盒外运行；已确认 harness 使用临时 `userData` | 16/16，通过，0 跳过 | `brand.log`、`brand.exit=0` |
| Web Reader | 原命令沙盒外串行运行，无断言修改 | 2/2，通过，0 跳过；28 组合完成 | `reader.log`、`reader.exit=0` |
| Focus 原样复查 | 原命令沙盒外串行运行 | 2 通过、1 失败，0 跳过 | `focus.log`、`focus.exit=1` |
| Focus 夹具修正后 | 保留原样式及真实 `:focus` 断言；仅解锁测试副本中字段祖先 `fieldset` | 3/3，通过，0 跳过 | `focus-fieldset.log`、`focus-fieldset.exit=0` |

焦点复查不再是整窗失焦：设置页失败样本中 `documentFocused=true`，但 AI 字段 `active=false`。原 HTML 的 `<fieldset class="ai-fields" disabled>` 将禁用状态继承给子字段；夹具原本只设置 `element.disabled=false`，不足以解除祖先禁用。先按原测试复现红灯，再于既有 `reveal` 中对 `FIELDSET` 取消 disabled，重跑绿灯；没有修改产品 HTML/CSS，没有模拟 `document.hasFocus()`、降低样式标准或跳过字段。最终覆盖六页 × 五主题 **30 批、1700 次字段、260 次键盘控件检查**。

结合原 B1 已通过的 Overlays 和 Popup：六项浏览器 case 均已有通过证据，0 项跳过；不是在一次命令中重跑全部六项，前三项使用本轮同源码原通过记录。Brand Egg 启动阻断可归入此次沙盒运行环境；原焦点/Web Reader 的首轮失焦仍保留为环境敏感性证据，不反推首轮已经通过。

以上仍不构成 Electron/Tauri 跨内核或原生业务等价。真实业务脚本审计另见 [browser-interaction-audit.md](browser-interaction-audit.md)。
