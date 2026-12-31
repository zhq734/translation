# B2：九页统一真实 Chrome 布局审计

创建者：zhenghq。执行时间：2026-12-23 15:39（Asia/Shanghai）。

## 结论与可复现入口

本轮是**样式与布局检查**，不是 Tauri 迁移、业务功能、字体像素或原生能力等价验收。

- 真实 Chrome `159.0.0.0`，macOS，`devicePixelRatio=2`。
- 九页 × 五主题 × 三模式 × 中英 × 双尺寸 = **540 个真实浏览器场景**，每页 60 项；最终 **540 通过、0 失败**。
- 全部场景横向溢出量为 0，主要容器有可见交集，合计记录 6540 次可见控件测量；无门禁识别的硬裁切。
- `system` **实际为 light 分支**，共 180 个 system 场景；另有显式 light 180 项、dark 180 项。没有切换操作系统外观，也没有通过 CDP 模拟系统主题。
- 18 张真实截图：每页 `sky/dark/en-US/regular` 与 `platinum-black/light/zh-CN/compact` 各一张。
- 最终父页诊断为 `visibilityState="hidden"`、`hasFocus=false`；无记录到的 console/runtime/rejection 错误，40 次白名单 HTTP 请求均成功。

```sh
# 默认单测：不打开浏览器
node scripts/run-tests.mjs tests/scripts/browserLayoutAudit.test.ts

# 需要已连接的真实 Chrome / agent-browser-cli；非零退出表示覆盖/布局/资源/运行时门禁失败
node scripts/browser-layout-audit.mjs

# 语法检查
node --check scripts/browser-layout-audit.mjs
```

不新增依赖，不修改 package.json；复用 Node 内置模块、已安装 esbuild、agent-browser-cli 与原 HTML/CSS。

## 证据索引

证据保存在被忽略的本地目录 **`.tmp-browser-parity/B2/`**，交接时需连同目录提供，不能仅传本 Markdown。

- `measurements.json`：总计、覆盖完整性、浏览器环境、逐请求状态、错误、截图索引、540 个逐场景结果。
- `<page>.measurements.json`：每页 60 场景明细，共九份。
- `<page>__<theme>__<mode>__<locale>__<size>.png`：18 张截图，CSS 像素尺寸见下表，PNG 因 DPR=2 为双倍物理像素。
- `driver.js`：本次实际注入自有父页的 esbuild 产物及完整矩阵。
- `unit-tests.log`：最终四个最小单测全部通过。
- `run-5.log`：最终完整浏览器审计，540 项、18 张截图、无 fatalError。
- `attempt-1.json` / `run.log`：首次 CLI 数组解包失败。
- `attempt-2.json` / `run-2.log`：定位 CLI `js_return` 包装；日志保留原异常。
- `attempt-3.json` / `run-3.log`：新建 tab 短暂未连接、首次清理也失败；之后仅按已知自有 ID 成功补关，并加入既有测试同款有限重试。没有重启共享 daemon。
- `attempt-4.json` / `run-4.log`：**第一轮完整 540 项结果，保留设置页 60 项 `stylesheet-missing` 原失败**；其余 480 项通过。

首轮完整执行的样式表总数断言过严。实际五张原外链均 HTTP 200；改为逐张验证原 `link.sheet` 与记录规则数后重跑，五张均加载（设置页规则数依次 15/36/280/19/31）。这是审计断言修正，不是产品修复，原失败未删除。早期两次解包错误未成功收集全量逐场景结果，不计入有效覆盖。

## 范围与尺寸契约

入口与 `src/tauri/renderer.ts` 的 `RENDERER_PAGES` 一致，单测校验九页完整性。

| 页面 | 常规 CSS px | 紧凑 CSS px | 夹具状态 / 尺寸来源 | 最终结果 |
| --- | --- | --- | --- | --- |
| index | 520×360 | 520×320 | 划词结果；`src/main/popup.ts` 默认及最小高度 | 60/60 |
| selection | 48×48 | 36×36 | 仅翻译按钮；`src/main/selectionButton.ts` BUTTON_SIZE=36，48 是额外留白压力用例，**不是另一个原生窗口契约** | 60/60 |
| ocr-result | 560×380 | 320×160 | 原文面板；`src/main/ocrResultWindow.ts` 最小 320×160，常规为允许范围内合成尺寸 | 60/60 |
| settings | 900×820 | 640×600 | 常规页签；`src/main/index.ts` 默认/最小尺寸 | 60/60 |
| web-reader | 1180×780 | 760×520 | 工具栏和空原生内容槽；`src/main/webReaderWindow.ts` 默认/最小尺寸 | 60/60 |
| document | 1180×780 | 900×620 | 空文档上传页；`src/main/documentWorkspaceWindow.ts` 默认/最小尺寸 | 60/60 |
| toast | 420×56 | 260×56 | 可见合成成功提示；初始 260×56 来自 `src/main/index.ts`，420 为胶囊 CSS 上限压力用例，不是另一初始窗口尺寸 | 60/60 |
| pin | 640×400 | 160×100 | 合成 SVG 截图按同一宽高比缩放；原窗口按图片尺寸和缩放动态计算，不套用普通桌面最小尺寸 | 60/60 |
| subtitle | 900×220 | 360×120 | 实时双语、工具栏可见；`src/main/subtitleWindow.ts` 最小 360×120，常规在原有默认计算范围内 | 60/60 |

主题：`sakura`、`emerald`、`sky`、`navy`、`platinum-black`。模式：`light`、`dark`、`system`。语言：`zh-CN`、`en-US`。每页按这些维度逐一展开，没有用源码匹配替代布局测量。

## 原页面与确定性夹具

1. 只剥离各 HTML 的所有外部业务脚本、locale/theme bootstrap 脚本；**保留原 CSP、DOM、样式链接及顺序、隐藏属性**。没有注入放宽 CSP、伪造宿主 API、通用成功 Proxy，也没有调用产品业务入口。
2. esbuild 仅打包既有 `createTranslator`、`translateDocument`、`resolveThemeMode`。由父页对同源 iframe 根节点应用主题/模式/语言并调用原静态翻译器；不读写真实宿主设置或原应用存储，不验证 bootstrap 首帧时序。
3. 原有空 select 填入合成选项；已有静态选项保持。选项文本故意较长（“英语 → 简体中文” / “English → Simplified Chinese”），只用于可见控件压力，不是完整语言/提供方业务列表。
4. 弹窗填充确定性原文/译文，OCR 只填原文和状态。没有自动展开历史、菜单、手动输入、翻译列等隐藏状态。
5. Toast 只对原节点设置 `.visible` 并填提示；字幕只设置原状态属性和双语文本，不打开隐藏历史/错误节点。
6. Pin 使用内嵌合成 SVG（640×400），不读取用户截图。Web reader 的原生网页区域保持空，文档保持原上传空态，设置只审计默认常规页签。
7. 等待 CSS 加载、字体就绪、图片 decode；结束当前 CSS 动画以获得确定性静态状态，没有覆盖产品 CSS 或强制所有隐藏节点可见。

## 测量与门禁含义

每场景保存 ID、请求主题/模式/语言/尺寸、实际明暗及系统分支、主题文本 token、原外链样式加载状态及规则数、夹具状态和保留的隐藏节点数。

- **横向溢出**：`max(documentElement.scrollWidth, body.scrollWidth) - viewport.width > 1px` 失败。
- **主容器可见**：原选择器必须存在、实际 CSS 可见、有正面积并与视口相交；不要求长表单所有内容在首屏全露出。
- **常见控件裁切**：枚举实际可见 button/input/select/textarea/role=button，记录盒模型、视口越界、祖先硬裁切、可滚动祖先、按钮文本溢出和 CSS ellipsis。硬裁切、不可滚动越界、非省略按钮文本溢出失败；有正常滚动祖先的首屏外内容不直接误报。
- **样式与语言**：原每张 CSS 均须加载，根主题/实际明暗/语言须与场景相符。
- **执行完整性**：必须收集全部 540 个唯一场景；任一布局失败、fatalError、捕获的运行时异常或 HTTP 失败导致非零退出。

最小负向单测拒绝：未知主题、模式、页面，缺失语言/整个输入、空列表、重复主题、缺页、无效 HTML；另验证隐藏菜单/CSP/原样式仍保留，以及独立进程 import 静默退出（PATH 不含浏览器程序）。RED 阶段因入口尚未实现而构建失败，GREEN 阶段四项通过。

## 观察、局限与交接风险

- 代表性截图人工抽查了紧凑设置页、紧凑字幕、常规暗色弹窗及紧凑 Toast。其余截图已保存，未逐张作人工视觉评审。
- 窄语言 select 可见文字被原生控件截短；紧凑字幕双语区域出现滚动条，首屏可能仅显示原文。这些是当前合成压力文本下的**观察项**，不是已证实产品缺陷或等价通过；由主任务结合真实语言列表、真实字幕状态判断，不在 B2 修改产品样式。
- `checkVisibility`/矩形检测不证明文字字形无裁切、无兄弟节点遮挡、对比度合格、原生 select 下拉完整或键盘可达；没有做字体像素对比。可滚动内容只识别滚动能力，未逐一滚动和点击验证。
- 错误监听安装于 iframe load 后；此前资源失败由 HTTP 请求和逐样式检查补充，未声称捕获加载前一切 console。原业务脚本已剥离，所以无业务异常不代表产品运行无异常。
- 仅本机实际 `system=light`；未验证系统切到 dark 时的事件、首帧闪烁、跨窗口主题同步、多显示器缩放、Win7 特例。
- 未测试原生焦点/置顶/穿透/拖动/剪贴板/屏幕采集、OCR 引擎、音频、真实文档/网页渲染、业务 IPC/Rust/WebView 或跨宿主缓存迁移。截图背景由 Chrome 合成，不能判定原生透明窗口合成等价。
- 页面尺寸仅调整自有后台 tab 中 iframe 的 style；不设置设备全局指标、不 resize/focus 顶层窗口、不枚举其他标签。CDP 仅在自有 tab 截图；`finally` 关闭自有 tab 与仅监听 127.0.0.1 的随机端口服务。
- 未运行全仓测试/构建、mvn verify；本仓此任务使用 Node 测试，统一回归留主任务执行。未 commit/push；产品文件无 B2 修改。
