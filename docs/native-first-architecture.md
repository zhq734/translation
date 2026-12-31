# 系统能力优先与轻量架构迁移

> 创建者：zhenghq · 2026-12-23 · 状态：系统优先和 Paddle 外置代码已接入，正式发布未就绪；Electron 替换尚未实施。

## 1. MSnip 做法及适用边界

调研固定提交 [`7906a44b77a415381076cf4bb99c0c084573b665`](https://github.com/xy-tuoren/MSnip/tree/7906a44b77a415381076cf4bb99c0c084573b665)，避免对浮动分支作结论：

- [`Package.swift`](https://github.com/xy-tuoren/MSnip/blob/7906a44b77a415381076cf4bb99c0c084573b665/Package.swift)：Swift 5.9、macOS 14+，无第三方 Swift package 依赖，界面是 AppKit；链接 Vision、ScreenCaptureKit、WebKit 等系统框架。**不是 Electron，也不是 Tauri**。
- [`VisionTextExtractor.swift`](https://github.com/xy-tuoren/MSnip/blob/7906a44b77a415381076cf4bb99c0c084573b665/Sources/MSnip/OCR/VisionTextExtractor.swift)：系统 `VNRecognizeTextRequest`，不随包带通用 OCR 推理库和模型。
- [`scripts/bundle.sh`](https://github.com/xy-tuoren/MSnip/blob/7906a44b77a415381076cf4bb99c0c084573b665/scripts/bundle.sh)：单架构、`-Osize`、strip，ARM64 可执行文件设约 3.6 MB 门禁。README 中约 3 MB 是作者的解包应用说明，不是我们实测的安装包大小。
- [`LICENSE`](https://github.com/xy-tuoren/MSnip/blob/7906a44b77a415381076cf4bb99c0c084573b665/LICENSE)：PolyForm Noncommercial 1.0.0。只参考公开的架构选择，不复制其源码到本项目，也不把它当成 MIT 依赖。

它小的关键是“只面向 macOS，复用系统”，不是换壳即可获得相同体积；我们的跨平台、文档处理、字幕和全局划词不能假定与它功能等价。

## 2. 本轮行为契约

- 新用户默认 `ocrEnginePreference=system`、`ocrTesseractEnabled=false`；已有明确偏好保留，不清理用户设置/缓存/历史。
- macOS 用现有 Vision helper，Windows 用现有 Windows.Media.Ocr；系统语言包缺失时明确失败，不自动拉 Paddle。Linux 没有可依赖的统一系统 OCR，必须由用户选择扩展；Win7 沿用既有 Tesseract 兼容通道例外。
- 显式选择 Paddle 才允许确认下载运行时、再确认模型。原 `auto` 模式保留质量降级算法，但只能使用已安装扩展，不授权下载。Tesseract 自动降级也只能使用已存在的语言文件。
- 主进程截图 OCR 与文档 utility worker 共用同一授权链；查询状态不执行下载的 Paddle 代码。
- 启动不联网下载组件；PDF 专用字体仍在导出缺失时询问。预览字体保留，暂不改其它功能的字体行为。

## 3. Paddle 整套可选组件

`paddle-runtime` 包括 `@gutenye` 运行代码、OpenCV.js、ONNX Runtime CPU、Sharp/libvips 及固定依赖闭包；`paddle-models` 单独承载模型/字典。基础安装包排除以上大运行库，Canvas 属于文档依赖，不能随 Paddle 删除。

- `scripts/prepare-paddle-runtime.mjs <空目录>` 从已安装构建输入准备对应 OS/架构候选，不在用户设备执行 npm install。
- `src/shared/paddle-runtimes.json` 是随应用审核的清单；不接受 Pages 下发可执行代码定义。逐文件精确大小/SHA-256、固定依赖根、平台/架构与最低 N-API 校验，staging 原子安装。
- 缓存路径含版本和 OS/架构；拒绝符号链接、注入文件、额外目录及损坏文件。不开启任意插件，不执行安装脚本。重试目前整套重下，无断点续传。
- macOS Developer ID 宿主要求原生文件与宿主相同 Team，保持 library validation；GitHub Actions 当前可生成的 ad-hoc 宿主则要求每个原生文件通过 `codesign --verify --strict` 完整性校验，不通过关闭校验绕过保护。
- 当前仅公开 macOS ARM64 运行时，198 文件、66,578,426 字节（63.49 MiB），模型另 14.87 MiB；正式安装包可按需下载。清单仍保留 `releaseReady=false` 以表示许可/发布审查未结案，`published=true` 表示可验证下载，不代表许可清关。

### 正式启用前的阻塞条件

1. 补齐 js-clipper、ONNX、libvips 及第三方完整许可/源代码对应与适用的 LGPL 义务。候选 `NOTICES.txt` 会列 `RELEASE BLOCKED`；保留 libvips README 的第三方归属表不等于已解决全部许可问题。
2. 在每个目标 OS/CPU 上独立构建、验证依赖闭包和真实 OCR；不得拿一套 ARM64 清单冒充其它平台。Windows DLL 依赖、Linux glibc 基线分别验收。
3. Developer ID 发布仍须在最终签名后生成摘要/版本，并验证同 Team 加载、hardened runtime 及公证交付；ad-hoc 渠道不提供这些签名保证。
4. 审核后更新内置固定清单、发布不可变 Release 资产，并让 `components:verify-published` 回验全部已批准运行时；再发布应用。
5. 验收首次确认/取消/重试、冷启动离线、重启复用、GUI 进度与便携路径。未通过前，保留系统 OCR；已依赖 Paddle 的用户不应升级到此开发包。

开发重现（不替代正式签名验收）：

```sh
npm run components:paddle:prepare -- /tmp/translation-paddle-candidate
node scripts/smoke-paddle-runtime.mjs /tmp/translation-paddle-candidate/runtime node_modules/@gutenye/ocr-models/assets
npm test
npm run typecheck
npm run build
npm run document:smoke
npm run components:check
```

## 4. 替换 Electron 的选择

| 方案 | 初始体积来源 | 复用程度 | 主要代价 |
| --- | --- | --- | --- |
| 保持 Electron，继续外置模块 | 仍含 Chromium/Node | 最高 | 无法靠资源拆分消除框架体积 |
| **Tauri 2 + 系统 WebView（建议方向，未落地）** | macOS WKWebView、Windows WebView2、Linux WebKitGTK | 可复用 HTML/CSS、纯 TS 算法；不能直接复用 Node 原生依赖 | Rust/系统桥接、系统 WebView 依赖、各平台渲染差异 |
| macOS Swift/AppKit，仿 MSnip 的平台路线 | 主要是自己的原生程序 | 业务契约可复用，界面大量重写 | 最小 mac 包潜力最高，但需另维护 Windows/Linux 实现 |

不建议为了体积直接放弃 Windows/Linux，也不把整个旧 Node 后端塞成常驻 sidecar 后宣称完成瘦身。Tauri 2 不作为 Win7 通道替代；Win7 如继续支持，应保留独立旧版兼容线并明确维护范围。

### 迁移顺序与验收（不是本轮已交付能力）

1. **小闭环 PoC**：系统托盘、快捷键、一个可交互翻译弹窗、系统 OCR；从现有渲染器的 preload 接口抽取最小命令桥。验证多屏/缩放/焦点、辅助功能/屏录权限、离线启动与安装体积，再决定正式迁移。不新建只有空白窗口的壳来冒充应用。
2. **翻译核心和数据**：迁移网络代理/流式翻译、凭据安全存储、设置和历史。沿用应用数据路径和已有 schema 语义，先备份、可回滚、不双写损坏数据。命令桥保留固定允许列表和发送者/窗口权限边界，禁止任意 shell/文件/URL 调用。
3. **系统集成**：逐平台替换 Electron 的窗口、截图、剪贴板、自动启动、全局输入钩子、字幕音频与自动更新。现有 Swift helper 可评估复用；`uiohook-napi`/`koffi` 不能直接导入 WebView。
4. **文档与可选运行时**：审计 `pdfjs-dist`/Canvas/PDF 导出依赖，能用前端纯 JS 或系统 API 的迁移；重型 OCR 用独立可选进程或原生库重新设计协议，不假定当前 Node N-API 运行时在 Rust 宿主可用。保留文档结构/导出和大任务取消能力。
5. **并行发布后切换**：macOS/Windows/Linux 分别通过功能矩阵、权限、更新和回滚验证后再取代主包；旧包在此之前保留，不向已有用户推送功能缩水版本。

Windows 缺少 WebView2、Linux 缺少 WebKitGTK 时，依赖安装会产生额外下载或前置要求，必须公开基础包、额外下载、离线完整体积三种口径；“30 MB”是待实测目标，不是承诺。macOS 使用系统 WebView 不需要额外带 Chromium，最贴近本次“系统自带优先”的要求。

## 5. 本轮本机测量

2026-12-23，macOS ARM64、Electron 33.4.11，本地 ad-hoc 签名且未公证：

| 阶段 | DMG 字节 | MiB |
| --- | ---: | ---: |
| 上轮仅外置纯资源 | 193,595,642 | 184.63 |
| 本轮外置 Paddle 整套运行时（开发包） | 161,739,396 | 154.25 |

本轮观测减少 30.38 MiB（16.46%）；上轮包不是完全同源码受控构建，不能全部归因为单一文件改动。签名前应用逻辑文件总计从 531,085,875 降到 425,931,725 字节。afterPack 已对真实 asar 验证不带 Paddle/ONNX/Sharp，文档 Canvas 仍保留。最终打包使用上述同名 `native-first-final` 目录；完整验证记录见 `docs/optional-components.md`。

仍大是因为 Electron 框架本身，以及尚未外置的 Tesseract WASM、文档 PDF/Canvas 等；最终要接近几十 MB，需要完成上述架构迁移，不能只靠继续压缩。
