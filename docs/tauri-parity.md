# Tauri 全功能、视觉与正式切换门禁

创建者：zhenghq · 审计日期：2026-12-23 · 任务：T4

## 当前结论与范围

**`releaseReady=false`，mac/Windows/Linux 全部 `pending`，正式默认入口继续为 Electron。**
本清单是待验收基线，不是已迁移功能清单。接口存在、preload 导出、Rust 白名单、mock、单元测试通过或预览窗口可打开都**不算实现**。未迁移请求必须明确拒绝，禁止空成功。

只读取仓库源码，不读取任何用户数据（真实 userData、剪贴板、历史、浏览器存储、钥匙串）；不启动正式应用、不下载重型组件、不修改原有 HTML/CSS/Renderer/缓存/主题/交互、不提交/推送。预览目录限定 `app_data_dir/migration-preview`，不能自动访问或迁移 Electron 实际数据。本轮没有真机截图、平台发布物或验收附件，清单全部 `evidence: []`。

参考：[系统优先架构](native-first-architecture.md)、[可选组件](optional-components.md)。原生系统优先并不意味着只迁移系统 API；全部既有功能对等才能替换正式包。Tauri 2 不承接 Win7，Win7 保留独立 Electron 兼容线。

## 清单与自动遗漏检测

[`tauri-feature-parity.json`](tauri-feature-parity.json) 是逐 API/页面可机读基线。测试从 `src/shared/types.ts` 解析完整 `Api` 接口，与 `src/preload/index.ts` 对象精确比较，再逐成员比较操作映射。它覆盖 `invoke/send/sendSync/on/removeListener` 以及 `webUtils.getPathForFile`，展开 OCR 面板 helper 的固定通道实参，不用“IPC 字符串出现过”代替调用归属。

另外独立校验全部 preload 导出（`api`、同步语言和 Win7 外观桥）、整文件桥接操作、Electron Vite renderer 输入、磁盘全部 HTML、脚本/样式及其顺序、Renderer 的 `window.api.*` 调用、各功能域和切换门禁。新增/删除/改名 API、增加桥操作或第十个页面、遗漏窗口标签均会失败；清单过期条目也会失败。负向测试主动删 API/桥/页面/样式/功能/门禁或伪造通过状态，证明防漏确实生效。

测试仅扫描源码，不调用 IPC，也不声称验证真实宿主。公开清单快照需审计后更新，不能简单生成新条目后自动标通过。未来真机通过后必须连同证据、门禁政策与测试一并评审，不能只改一个布尔值。

## 功能审计矩阵

下表及 JSON 中每个 API/导出/页面/功能/门禁在三个平台均为 `pending`。每个 API 的 `feature` 是主要归属；跨域依赖由下表和页面验收覆盖，不能只验主归属。功能验收必须覆盖成功、失败、取消、权限拒绝/撤销/恢复以及重复打开/切窗/重启，全部使用合成内容与测试专用账号/目录。

| 功能域 | 必须保持的行为与验证范围 |
| --- | --- |
| `windows` 窗口/生命周期 | 九窗、托盘/菜单/自动启动、关闭/隐藏/最小化/最大化、透明/置顶、Dock/全屏空间、焦点交还、多屏 DPI、退出释放、便携路径。 |
| `selection` 划词/手动/历史 | 原生辅助功能/全局输入/复制降级，自动/按钮/热键模式，权限、剪贴板恢复、语言菜单、手动输入/粘贴/右键、流式/并发取消/过期隔离、固定/缩放/失焦、历史搜索收藏删除重译。 |
| `ocr` 截图 OCR | 屏录权限、框选/窗口吸附、多屏负坐标/缩放、ready/snapshot/session 隔离、识别/翻译/标注撤销、剪贴板图、复制/保存/导出、置顶 OCR 结果面板和流式取消。系统缺语言包明确失败，不静默下模型。 |
| `screenshot-pin` 贴图/提示 | 多 pin 图像初始化、拖拽/滚轮/右键/关闭、ID 隔离、透明边界、跨屏/缩放、动作成功失败 toast/测量/定时隐藏、资源释放。 |
| `document` 文档 | 合成 PDF/DOCX/EPUB/TXT/图片；选择/拖放审批、大小/格式头/路径拒绝、批量解析/OCR/翻译、模式切换、任务代际/取消/分目标重试重译；双栏/图片覆盖、目录/搜索/定位/编辑、多标签/历史/缓存/滚动缩放；授权源文件/资产，PDF 水印/部分导出/取消/打开目录，大任务响应。 |
| `web-reader` 网页 | 地址/前进后退刷新、原生视图边界/层级/遮挡/焦点、重定向和危险 URL、远端桥隔离；文本/图片提取翻译、原文/译文/双语、动态更新、进度/取消/缓存、PDF 导出。 |
| `subtitle` 字幕 | 系统音频/麦克风与权限，Deepgram/Whisper/DashScope/OpenAI Realtime/Gemini Live 按既有配置；开始/暂停/恢复/停止/断线重连、增量/最终句/翻译顺序、显示模式/外观、拖拽/置顶/命中/穿透和释放。 |
| `pronunciation` 发音 | 词典与 AI IPA、变体、已登记音频下载/取消、过期结果隔离、焦点保护；系统朗读/Edge 合成和播放/取消/分块，音频字节及错误语义不能由空结果代替。 |
| `translation-channels` 通道 | 当前 dingtalk/microsoft/ai/bili-index/deeplx-self/deeplx-public/google/mymemory 全八类翻译通道及多 AI 实例、auto 降级/首选顺序、模型列表/可用性检测、语言映射、流式/非流式、重试/超时/限流/取消/缓存和错误脱敏；跨划词/手动/OCR/文档/网页/字幕保持同一语义，Google 小闭环不代表全通道。 |
| `proxy-credentials` 代理/凭据 | system/direct/custom、认证/绕过/故障、HTTP/WebSocket 与全部网络消费者；AI/钉钉/字幕各提供方/DeepLX 配置及清除，凭据仅在安全存储，Renderer/事件/日志/导出不能暴露密钥。Electron safeStorage 密文不能假定跨宿主兼容，须经审批的迁移或重录方案。 |
| `shortcuts` 热键 | 全部可配置动作录制/持久化/注册注销、冲突/失败状态/引导、切窗与重启无重复监听；各平台全局权限、Wayland/X11 限制真实验证，不静默丢快捷键。 |
| `updates` 更新 | 检查/状态事件/发布页、下载进度/取消/续传/摘要、安装重启、失败恢复/回滚，macOS/Windows 安装版/便携/Linux 分别实装；隔离测试源，不能改坏 Electron 稳定更新源。 |
| `downloads` 下载/重型扩展 | 启动和状态查询零隐式下载，明确确认运行时和模型；pdf-font/paddle-runtime/paddle-models 的进度/取消/重试/磁盘不足/权限/离线/重启复用，固定清单/OS/CPU/摘要/签名/许可/staging 原子安装、符号链接/损坏/注入拒绝，未发布禁安装。 |
| `themes-cache` 主题/缓存 | 五主题×system/light/dark、系统深浅变化、首帧/跨窗主题语言同步；设置页签/诊断折叠、文档视图/多标签/历史/缩放/滚动/任务代际、翻译缓存保持。切窗/刷新/重启及存储禁用按原有生命周期验证。 |
| `diagnostics` 诊断 | 日志初始读取/事件/解除/导出、划词摘要和导出、失败与权限反馈；只用合成数据，错误/路径/凭据脱敏；正式导出确认及发送者边界不省略。 |

## 九个页面入口与窗口映射

沿用九个 HTML 及原脚本/样式，不另外造简化界面。JSON 逐页记录 scripts/styles 的**顺序**和验收项。Tauri 注入适配器先完成 `window.api` 与事件初始化，再执行既有页面模块；语言/主题经典 bootstrap 必须在首个样式计算前生效，不能闪回英文/默认色。

| 构建入口 / 窗口标签 | 真实 HTML | 关键交互与状态检查 |
| --- | --- | --- |
| index / popup | `src/renderer/index.html` | 划词/手动/历史、发音、菜单与键盘、固定/自然和手动尺寸、焦点和输入、历史筛选/滚动。 |
| settings / settings | `src/renderer/settings.html` | 全部页签/表单/热键/通道/更新/组件/诊断，活动页签/折叠持久化，草稿和切窗焦点按原行为。 |
| selection / selection | `src/renderer/selection.html` | 截图工具条/标注/撤销/流式/取消，清理旧 session，跨屏坐标和工具条溢出。 |
| ocr-result / ocr-result | `src/renderer/ocr-result.html` | 独立面板 init/ready、原文编辑/翻译/置顶/缩放/关闭，尺寸/位置/内容和监听生命周期。 |
| document / document | `src/renderer/document.html` | 完整文档工作台，标签/搜索/双栏/编辑/导出，视图/缩放/滚动/缓存恢复。 |
| web-reader / web-reader | `src/renderer/web-reader.html` | 原生网页区域及工具栏、导航历史/翻译模式、切窗保持/层级/焦点/滚动。 |
| subtitle / subtitle | `src/renderer/subtitle.html` | 字幕长句/外观/透明/穿透/拖动、多屏、暂停和切窗不重置会话。 |
| pin / pin | `src/renderer/pin.html` | 原图像素、透明边界、多 pin、位置/缩放切窗保留、右键/关闭。 |
| toast / toast | `src/renderer/toast.html` | 短/长/错误提示、测量/定位/连发/定时隐藏，不残留也不阻断操作。 |

### 状态缓存与数据边界

- 源码缓存键包括 `selection-translator.theme`、`selection-translator.locale`、`selection-translator.settings.active-tab`、`selection-translator.settings.diagnostics-collapsed`、`selection-translator.document-viewer-state`、`selection-translator.document-view-mode`、`selection-translator.document-file-history` 和 sessionStorage 的 `selection-translator.document-generation`。列表来自源码，不访问实际值。
- Tauri 协议/来源与 Electron 不同，localStorage/sessionStorage **不会自动共享**；设置/主题/语言、文档缓存路径和历史必须独立验证导入映射。迁移当前阶段不改原缓存，不清空、不双写、不静默覆盖。
- 切换窗口返回应保留仍存活页面的表单/筛选/结果/滚动；关闭重开/重启仅按原有持久化语义恢复。不能承诺现有所有临时任务跨重启恢复，也不能添加清缓存“修复”差异。toast 是短生命周期提示，不要求重启恢复；OCR 必须以新 session 清旧状态，避免误复用截图。
- 正式导入需用户明确授权，先备份并校验旧 schema、副本/未知字段/损坏 JSON/原子写/重复导入/写失败；凭据兼容或重录、降级回滚和 WebView 存储原点迁移未验收前阻断正式切换。只在合成目录和隔离安装验证，绝不借审计读取真实数据。

## 真实视觉对比策略（尚未执行）

本轮只定义策略，没有真实视觉对比结果，`visualComparison.status=pending`。静态 DOM/类型/颜色 token 测试不能替代截图。

1. **同机成对基线**：同一提交的 Electron 与 Tauri，固定 OS/CPU、WebView 版本、系统字体/字体缩放、区域/语言/时区、GPU、显示器、DPI 和窗口 CSS 内容矩形。使用固定合成文本、图片、文档和受控响应；统一时间、光标/选区/动画，等待字体/图片及布局完成。加载/流式态在固定事件屏障抓取，不用任意延时碰运气。
2. **覆盖笛卡尔积**：三平台各目标 CPU/最低支持系统；九页；sakura/emerald/sky/navy/platinum-black 五主题；light/dark/system 三模式，system 分别切浅深；zh-CN/en-US；800×600、1280×800、1440×900、1920×1080 内容视口，100%/125%/150%/200% DPI。小弹窗按原最小/自然尺寸及用户拖拽尺寸额外验收，不为了截图强制拉成大窗。macOS 非整数 DPI 用系统支持的显示缩放/外接屏，若不适用须逐项记录并审批，不能伪造比例。
3. **状态与过程**：empty/loading/success/error/long-content/restored/permission-denied，菜单/tooltip/键盘焦点/选择/滚动/缩放、系统主题动态切换和跨窗口返回。各页不适用状态必须记理由并审核，不得静默跳过。用长中英文/数字/表格检验换行、溢出、滚动及对齐。
4. **像素判据**：以同尺寸 RGBA 原图逐像素比较，最大通道差 `>8/255` 记作变化像素，变化比例必须 `<=0.001`（**0.1%**）。该阈值是首筛；未经批准的几何偏差必须为 **0 CSS px**，内容、换行、图标、颜色 token、焦点可见性、图像清晰度不得回归。不可用抗锯齿阈值掩盖少量但重要的按钮/文字差异。
5. **不能全局豁免**：对透明窗保存原 RGBA 及固定明/暗背景合成图，检查原生边缘/阴影；完整窗口图和内容区图同时保留。仅允许逐例记录的时间戳/光标等动态区域 mask，不可遮蔽工具栏/正文/主题区域。字体抗锯齿/原生阴影确有系统差异时，保存原因、精确区域、像素统计、边界/基线测量及人工叠图审核；超阈值仍是失败，须审批该例的限定豁免，不能全局调大阈值。pin 原图不得以字体差异豁免。
6. **交互不靠截图推断**：Tab/Shift+Tab/Enter/Escape、屏幕阅读器名称、拖拽/点击穿透/多屏移动/失焦/滚动和滚动恢复、外部应用焦点回交等都在真实宿主手动或 E2E 验收。保持原 flex/grid 自适应、`min-height: 0` 与主题 token，不硬编码颜色修补单一平台。
7. **产物**：每例保存 Electron 原图、Tauri 原图、diff、50% 叠图、DOM 边界/计算样式、环境 JSON、操作步骤/预期/实际及审阅者。附件须带 OS/架构/窗口/主题/模式/语言/尺寸/DPI/状态/提交/日期；只使用合成内容。矩阵可引用这些附件后再经评审更新状态，本轮无附件。

### 系统 WebView 风险

- **WKWebView（macOS）**：字体 fallback/字重/行高、CSS 特性、透明/阴影、合成与系统窗口坐标可能不同于 Chromium；音频自动播放、焦点/拖拽、全屏空间/辅助功能和屏录须真机测。
- **WebView2（Windows）**：运行时版本/更新节奏、系统缩放/多屏、透明窗口、字体、键盘/IME、PDF 与音频行为不一定等同打包 Chromium。缺少 WebView2 的干净机需显式提示/安装确认，并测离线失败路径。
- **WebKitGTK（Linux）**：发行版/版本/字体、X11/Wayland、装饰/透明/缩放、媒体编解码、权限与全局快捷键存在系统差异；缺少依赖不能静默失败或承诺一份包全覆盖。
- 复用 HTML/CSS 只减少改动，不证明像素或交互一致。远程网页原生嵌入、PDF/Canvas、拖放文件路径 `webUtils.getPathForFile`、系统 TTS/音频、全局输入钩子和 Node 原生依赖都不是仅换 `invoke` 就能迁移；取不到可信文件路径应明确拒绝，不伪造路径。

## 正式切换判据（必须全部满足）

所有门禁当前均 `pending`，不允许通过一页可运行就给已有用户推送功能缩水包。以下条件是 **AND** 关系，不按完成百分比发布：

1. **全功能**：全部 API/事件/本地桥、九页及上表功能逐目标 OS/CPU 真机闭环；有成功/失败/取消/权限/并发/恢复证据，未实现拒绝且无空成功。类型检查/清单测试仅是前置。
2. **视觉/交互**：执行上述真实成对截图、差分和人工交互审核，几何/内容/主题/缓存无未批准回归；系统 WebView 差异逐项解释，不把“看起来差不多”当切换标准。
3. **数据/回滚**：显式授权导入、备份、schema/未知字段/损坏文件、设置/历史/收藏/缓存/存储原点/凭据兼容，旧版回滚与失败恢复验证完成，默认不触碰真实用户目录。
4. **桥接安全**：固定命令白名单、窗口/发送者权限、受控路径和 HTTPS URL、参数边界、远端隔离、监听注册/取消竞态与保密测试通过；不存在任意 shell/任意文件/任意 URL 入口。
5. **签名交付**：macOS 最终 Developer ID、hardened runtime、原生 helper/扩展同 Team、**公证**及干净机 Gatekeeper；Windows 签名安装/卸载/升级/便携；Linux 依赖/权限/升级。开发 ad-hoc 或移除 quarantine 不是正式签名。校验和与许可审查完成。
6. **重型按需安装**：Paddle 运行时/模型、PDF 字体及其它已有资源的首次确认/取消/重试/离线/损坏/重启复用与真实 OCR/文档导出完成。固定远端发布清单、逐文件大小/摘要/OS/CPU/签名/许可、原子安装全部通过。现有 Node/N-API Paddle 不能直接用于 Rust 宿主，须完成经审计的受控进程或原生协议；不能携完整常驻 Node 后端冒充瘦身，也不能仅翻 `releaseReady` 发布候选。
7. **WebView/安装依赖**：最低系统/架构和系统 WebView 版本明确，WebView2/WebKitGTK 缺失的干净机及离线安装实测；分别公开基础包、额外依赖下载、按需资源和离线完整体积，几十 MB 是待实测目标，不是承诺。
8. **性能与运营**：同环境测冷启动/空闲内存/峰值/响应、长文档/网页/字幕与取消释放、签名后实际体积、更新源隔离及回滚演练；无功能退化后再走独立发布评审。评审前保留 Electron 默认入口、稳定更新与旧包，不自动切换现有用户。

## TDD 与复现

命令：`npm test -- tests/tauri/tauriParity.test.ts`。使用项目 Node 测试运行器，不适用 Maven；不安装额外依赖。

- **RED（真实执行）**：先仅添加测试，在 JSON/说明尚不存在时运行同命令，退出码 1；3 个测试均失败，原因 `缺少全功能迁移清单 docs/tauri-feature-parity.json`。这是新增要求缺失，不是语法错误。
- **GREEN（真实执行）**：补齐清单与说明后执行同命令，退出码 0，3 项测试通过/0 失败。覆盖 180 个 API、3 个 preload 导出、216 项去重桥接操作、九页、15 个功能域和 8 类门禁；实际结果以终端 TAP 为准，仅代表清单覆盖和门禁政策通过，不代表 Tauri 功能、视觉或正式发布通过。
- **关联回归（真实执行）**：`npm test -- tests/tauri/tauriParity.test.ts tests/renderer/src/contexts/core/infrastructure/multiColorTheme.test.ts tests/renderer/src/contexts/core/infrastructure/localeFirstPaint.test.ts tests/renderer/src/contexts/core/infrastructure/flatRendererContract.test.ts tests/renderer/src/contexts/documentWorkspace/presentation/documentViewer.test.ts`，退出码 0，45 项通过/0 失败。新增测试另经 `./node_modules/.bin/tsc --noEmit --target ES2022 --module ESNext --moduleResolution Bundler --skipLibCheck --strict tests/tauri/tauriParity.test.ts` 独立严格类型检查通过；没有用构建工具的转译代替类型检查。
- **范围限制**：本任务只写这两个文档和 `tests/tauri/tauriParity.test.ts`；没有更改宿主、预览适配器、正式入口、缓存或 CSS。没有执行全仓测试、跨平台安装、签名、公证、真实视觉与用户数据迁移；这些仍是正式切换阻塞项，而不是本任务清单产物的缺失。

## 浏览器证据补充（2026-12-23）

新增浏览器证据不更改上文正式门禁：

- [九页布局矩阵](browser-layout-audit.md)：540 场景通过，真实 Chrome 截图18张；仅 HTML/CSS + 布局夹具，非业务与跨内核差分。
- [既有浏览器测试与复查](browser-existing-regression.md)：六项 case 分别有通过记录，原失败保留；焦点夹具只修正 FIELDSET disabled 继承，无产品样式更改。
- [真实业务脚本审计](browser-interaction-audit.md)：settings/popup 12 交互通过，但未迁移字幕状态出现未处理拒绝，整体失败；固定内存宿主不是原生实现。

机器清单中的目标平台、视觉等价与正式发布仍 pending，`releaseReady=false`；本轮不将 Chrome 结果填作系统 WebView 真机证据，也不勾完原生/跨平台 OpenSpec 任务。
