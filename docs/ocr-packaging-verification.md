# OCR 三平台打包验证记录

> 创建者：zhenghq  
> 日期：2026-08-22

## 当前资源分发（2026-12-23）

基础包默认系统 OCR，不再携带 Paddle/ONNX/Sharp/OpenCV；模型 `paddle-models` 和运行时 `paddle-runtime` 分离。旧 `auto` 模式不授权下载；必须由用户主动选择扩展。当前仅有 macOS ARM64 未审核候选，正式包不可安装，不能将该开发包当成 Paddle 全功能发布包。

旧包模型路径 `app.asar.unpacked/node_modules/@gutenye/ocr-models/assets` 仍作兼容读取；它不表示新基础包继续携带模型。

详情见 [可选组件与安装包瘦身](optional-components.md) 和 [系统优先与轻量架构迁移](native-first-architecture.md)。后者记录完整许可、签名、公证、依赖闭包与各目标平台的发布前置条件。下文历史验证不能替代新候选验收。

## 平台构建边界

macOS CI 保留原生 x64/ARM64 分开构建（Canvas、输入钩子等仍有架构要求）；Windows/Linux 准备脚本暂保留其已有构建期输入，但 afterPack 禁止 Paddle 运行库回流基础包。跨平台候选不能仅靠修改清单平台字段生成，必须在目标平台准备并真实识别。

## Linux uiohook glibc 兼容性

全局划词依赖 `uiohook-napi` 的预编译原生模块。npm 上 `uiohook-napi@1.5.5`（当前最新版）自带的 `prebuilds/linux-x64`、`linux-arm64` 与 `linux-loong64` 产物在 Ubuntu 22.04 / GCC 11 环境下编译，引用了 `GLIBC_2.34` 符号（如 `pthread_create`、`__pthread_register_cancel`）。这会使 AppImage 在 Ubuntu 20.04、Debian 10 等仍使用 glibc 2.28 的发行版上无法加载原生模块，也是 AppImageHub 报告 `references glibc 2.34` 的唯一来源。

升级依赖无法解决该问题（1.5.5 已是 npm 最新版），因此在 `node:18-buster`（Debian 10 / glibc 2.28）容器内重新编译了 Linux x64 与 arm64 产物，并随仓库分发：

- `build/uiohook-prebuilds/linux-x64/node.napi.node`（最高 glibc 2.7）
- `build/uiohook-prebuilds/linux-arm64/node.napi.armv8.node`（最高 glibc 2.17）

`npm run dist:linux` 会在打包前执行 `scripts/prepare-linux-uiohook-runtime.mjs`，脚本会：

- 校验随仓库分发的两个产物存在且引用的最高 glibc 版本不超过 2.28；
- 用它们覆盖 `node_modules/uiohook-napi/prebuilds/linux-{x64,arm64}`；
- 使用 prebuildify 标准文件名（x64 为 `node.napi.node`，arm64 为 `node.napi.armv8.node`），确保 `@electron/rebuild` 能识别并复用预编译产物，而不是触发 node-gyp 源码编译；
- 删除不会用于 AppImage、却会引入 `GLIBC_2.34` 符号的 `linux-loong64` 目录；
- 复核替换后的产物 glibc 版本，任一环节失败即以非零退出码终止打包。

脚本不依赖 `objdump`，直接扫描 ELF 字节中的 `GLIBC_*` 版本常量，因此可在 macOS/Windows 构建机上执行。后续若升级 `uiohook-napi`，需重新生成 `build/uiohook-prebuilds` 下的产物并复核 glibc 上限。

## Linux AppImage 自包含与命名

AppImageHub 会检查安装包是否自包含、文件名是否规范，以及是否引用了过高版本的 glibc。当前 Linux 配置同时处理以下问题：

- 文件名规则为 `SelectionTranslator-${version}-${arch}.${ext}`，不再包含 `-linux`，例如 `SelectionTranslator-1.2.0-x86_64.AppImage`。AppImageHub 会提示 `should not contain 'Linux', since all AppImages are for Linux`，因此 artifactName 中不得再出现 `linux` 字样。
- `build.toolsets.appimage = 1.0.3` 使用较新的 AppImage runtime 工具集，运行时自带解包能力，不依赖宿主机旧的 AppImage runtime，也不要求系统预装 `libfuse2`；因此该安装包属于自包含分发，不再被判定为 `not self-contained: uses the C library of the system` 或 `uses an old AppImage runtime that needs ... libfuse2`。
- uiohook 的 x64 与 arm64 预编译产物已替换为 glibc 上限 2.28 以内的版本，AppImage 不再引用 glibc 2.34；打包前由 `scripts/prepare-linux-uiohook-runtime.mjs` 强制校验，任一产物超过 2.28 或缺失都会终止打包。

以上三项均有自动化断言：`tests/scripts/linuxPackaging.test.ts` 校验 artifactName、静态 runtime 工具集、uiohook 准备脚本与 glibc 上限；`tests/scripts/githubActionsPackaging.test.ts` 校验发布工作流确实执行 `dist:linux`。

## AppImageHub 人工验收

在原生 x64/arm64 Linux 环境（建议同时覆盖 Ubuntu 20.04/Debian 10 这类 glibc 2.28 发行版）执行以下步骤：

1. 运行 `npm run dist:linux`，确认 `dist/` 下产出的文件名形如 `SelectionTranslator-<version>-x86_64.AppImage`，且不含 `linux` 字样。
2. 在不安装 `libfuse2` 的干净系统上直接执行 `./SelectionTranslator-<version>-x86_64.AppImage`，确认可以启动并完成一次划词翻译与一次截图 OCR。
3. 用 `LANG=C LC_ALL=C ./SelectionTranslator-<version>-x86_64.AppImage` 启动，确认首次启动的托盘菜单、设置页、系统对话框与更新提示均为英文，而不是中文或其他语言；这对应 AppImageHub 在 C locale 下截图评测的要求。
4. 在设置页把界面语言从「简体中文」切换到「English」，再切回「简体中文」，确认设置页、翻译弹窗、截图工具、Toast、网页阅读器、托盘菜单与窗口标题即时同步，且无需重启。
5. 切换语言前后确认已打开的翻译结果、筛选条件、截图标注与滚动位置保持不变，新打开的窗口继承当前界面语言。

> macOS 构建机无法直接运行 Linux AppImage，上述第 2–5 步必须在原生 Linux 或带 Xvfb 的 Linux 容器中完成；本地仅以 `npm test`、`npm run typecheck`、`npm run build` 作为门禁证据。

## 平台验证清单

| 平台 | 模型路径 | 运行时 | 权限说明 |
|------|----------|--------|----------|
| macOS | `<userData>/components/paddle-models-<version>` | 默认系统 Vision helper；Paddle 需独立审核的可选运行时 | 截图 OCR 需要 Screen Recording（屏幕录制）权限；划词仍需要 Accessibility（辅助功能）权限 |
| Windows | `<userData>/components/paddle-models-<version>` | Paddle 需独立审核的可选运行时 | Windows.Media.Ocr 需要系统语言包支持；截图采集不需要额外 TCC 权限 |
| Linux | `<userData>/components/paddle-models-<version>` | Paddle 需独立审核的可选运行时 | 无统一系统 OCR，用户需主动选扩展；Wayland/X11 截图能力取决于 Electron desktopCapturer 支持 |

## 验证命令

本次变更的本地门禁：

- `npm run typecheck`
- `npm test`
- `npm run build`

发布前仍需在原生 macOS、Windows 与 Linux 构建机执行对应打包脚本：

- `npm run dist:mac`
- `npm run dist:win`
- `npm run dist:linux`

GitHub Actions 已在三平台原生运行器上执行 `npm test`、`npm run typecheck` 和平台打包脚本；本地测试覆盖打包配置、资产路径、解包规则和权限说明。
