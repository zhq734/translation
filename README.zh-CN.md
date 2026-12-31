# 划词翻译 · Selection Translator

> 一款支持 macOS、Windows 与 Linux 的全局划词翻译工具。选中文字，使用快捷键或选区旁的“译”按钮，即可在当前内容附近查看译文。

[![Platform](https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux-111111)](https://www.electronjs.org/)
[![Electron](https://img.shields.io/badge/Electron-33-47848F?logo=electron&logoColor=white)](https://www.electronjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![License](https://img.shields.io/badge/license-MIT-green.svg)](./package.json)

**版本：`0.1.0`** · **界面语言：简体中文 / English（可跟随系统）**

[English](./README.md) · **简体中文**

---

## 目录

- [产品简介](#产品简介)
- [核心能力](#核心能力)
- [界面截图](#界面截图)
- [推广视频](#推广视频)
- [工作流程](#工作流程)
- [下载安装](#下载安装)
- [开发环境](#开发环境)
- [运行项目](#运行项目)
- [首次授权：辅助功能](#首次授权辅助功能)
- [快速使用](#快速使用)
- [手动翻译](#手动翻译)
- [截图 OCR 翻译](#截图-ocr-翻译)
- [实时字幕](#实时字幕)
- [网页全文翻译](#网页全文翻译)
- [文档翻译工作台](#文档翻译工作台)
- [外观与界面语言](#外观与界面语言)
- [设置说明](#设置说明)
- [翻译通道与降级策略](#翻译通道与降级策略)
- [配置自建 DeepLX](#配置自建-deeplx)
- [配置 AI 翻译](#配置-ai-翻译)
- [配置钉钉企业翻译](#配置钉钉企业翻译)
- [配置微软翻译](#配置微软翻译)
- [隐私与安全](#隐私与安全)
- [日志与诊断](#日志与诊断)
- [项目结构](#项目结构)
- [开发、测试与打包](#开发测试与打包)
- [常见问题](#常见问题)
- [已知限制](#已知限制)
- [参与贡献](#参与贡献)
- [友情链接](#友情链接)
- [许可证](#许可证)

## 产品简介

划词翻译是一款面向 macOS、Windows 与 Linux 的桌面效率工具，常驻系统菜单栏或托盘，不需要复制、切换浏览器或打开独立翻译网页。它通过系统级选区监听和受控的复制取词流程，获取当前应用中的选中文字，并在选区附近显示轻量翻译弹窗。

适合以下场景：

- 阅读英文网页、技术文档、论文和 PDF；
- 在 IDE、终端、Office、即时通讯工具中快速理解单词或短句；
- 需要在不离开当前工作流的情况下反复查看译文；
- 希望开箱使用 Bilibili Index-Translate，或接入微软翻译、自建 DeepLX、企业内部钉钉翻译服务的个人和团队。

## 核心能力

- **全局划词翻译**：支持浏览器、Office、PDF、聊天软件等支持系统复制的应用。
- **三种触发模式**：
  - **自动翻译**：完成划词后直接打开弹窗并开始翻译；
  - **选区按钮**：完成划词后显示“译”按钮，点击后才翻译；
  - **仅快捷键**：划词不自动响应，仅通过全局快捷键触发。
- **轻量悬浮弹窗**：显示原文、译文、语言方向和实际使用的翻译通道。
- **可切换的语音朗读**：点击弹窗中的扬声器图标即可朗读当前有效译文，再次点击可停止，且不会自动播放。默认使用免费、离线优先的系统内置语音，不需要 API Key；也可以在设置中主动启用免费的 Edge 在线神经网络语音，改善部分系统中文音色偏机械的问题。Edge 模式使用固定自然音色、无需 Azure 凭证，失败时会自动回退系统语音。
- **弹窗固定**：点击图钉后，弹窗不会因点击外部或自动隐藏计时而关闭。
- **自动隐藏**：可选择不自动隐藏，或在 3、5、8、15 秒后关闭。
- **语言自动适配**：目标语言为“自动中英互译”时，中文默认翻译为英文，其他文本默认翻译为中文；也支持手动指定源语言和目标语言。
- **多语言支持**：内置中文、英语、日语、韩语、法语、德语、西班牙语、葡萄牙语、意大利语、荷兰语、波兰语、俄语、土耳其语、印尼语、乌克兰语、阿拉伯语、瑞典语、丹麦语、捷克语、希腊语、芬兰语、匈牙利语、罗马尼亚语、斯洛伐克语、保加利亚语、立陶宛语、拉脱维亚语、爱沙尼亚语和斯洛文尼亚语。
- **AI 翻译通道**：可接入本地或云端大模型，支持 Ollama、OpenAI 兼容和 Claude Code（Anthropic）兼容三种 HTTP 协议，API Key 使用 `safeStorage` 加密存储；支持在线检测和自动拉取模型列表。
- **多通道自动降级**：AI 翻译、Bilibili Index-Translate、钉钉翻译、微软翻译、自建 DeepLX、公共 DeepLX、Google 和 MyMemory 按优先级尝试；当前通道失败或熔断时自动切换后续通道。也可在弹窗中固定首选翻译 API。
- **Bilibili Index-Translate**：默认内置 Bilibili 开源 Index-Translate 在线模型，无需 API Key；可选择 2B、9B、35B 三档模型，并在设置页检测在线可用性。
- **翻译缓存与熔断**：相同文本和语言设置会优先读取缓存；失败通道进入冷却期，避免连续请求拖慢后续划词。
- **剪贴板保护**：取词前保存剪贴板，取词完成后尽量恢复原文本或图片；如果用户在取词期间主动复制，则不覆盖用户的新内容。
- **手动输入翻译**：可在弹窗中切换到手动模式，粘贴或输入长文本后直接翻译，不依赖选区取词。
- **快捷 OCR 翻译**：按 `Alt+S` 后左键框选，松开鼠标即自动识别并翻译，适合快速读取图片、视频字幕或无法复制的界面文字。
- **截图 OCR 与编辑**：按 `Alt+O` 打开完整截图工作台，可调整选区、预览 OCR 结果、标注、复制或保存截图，再手动提交翻译；也支持剪贴板图片 OCR 翻译。
- **实时字幕**：按 `Alt+L`（默认）打开悬浮字幕窗，实时识别系统声音或麦克风语音，以原文/译文/双语模式同步显示；支持 Deepgram、Whisper 兼容服务、通用 WebSocket、阿里云百炼 DashScope 和自定义 OpenAI Realtime 等 ASR 渠道。设置页已预留 Google Gemini Live 配置与安全存储，但当前音频 sidecar 尚未实现其连接，因此该渠道暂不可用。
- **截图标注工具**：截图工具栏提供矩形、椭圆、箭头、画笔、文字、马赛克、高亮、高斯模糊和聚光灯标注，支持颜色、粗细、字号、模糊强度、撤销/重做和清空，并可复制到剪贴板或保存到磁盘。
- **本地 OCR 引擎**：优先使用系统 OCR（macOS Vision / Windows OCR），并内置 PaddleOCR ONNX 模型与 Tesseract 兜底；可指定引擎偏好、识别语言、最大重试缩放和是否启用 Tesseract。
- **网络代理**：支持跟随系统代理、直连、自定义 HTTP/HTTPS/SOCKS4/SOCKS5 代理和绕过规则。
- **钉钉企业翻译**：可接入企业内部应用，支持 CorpId、ClientId、ClientSecret 配置、在线检测和显式清除凭证。
- **微软翻译**：通过 Bing 网页翻译链路提供免配置能力，无需 Azure 账号、订阅密钥或 Region，并支持在线检测。
- **网页全文翻译**：使用 Electron 内置阅读器显式提取当前网页，把译文写回原文字位置，支持语言切换、原文恢复、译文/原文/对照三种显示模式，并可对页面图片执行 OCR 后翻译。
- **自建 DeepLX**：支持填写自建服务地址，并提供在线检测和 Docker 部署命令生成。
- **多主题外观**：提供樱花粉、祖母绿、天空蓝、藏青、铂金黑 5 套配色，并可选择跟随系统、始终浅色或始终深色。
- **界面语言**：应用界面支持简体中文与 English，可跟随系统或手动切换，切换后立即应用到所有窗口和托盘菜单。
- **日志查看器**：内置日志页签，支持按级别过滤、关键字搜索、暂停、清空和导出日志文件，便于排查问题。
- **开机自启动与 Dock 控制**：可设置登录时自动启动并常驻托盘；macOS 可单独控制是否显示 Dock 图标。
- **菜单栏/托盘常驻**：可快速打开手动翻译、网页翻译、截图 OCR、剪贴板图片 OCR，切换源语言/目标语言、修复 macOS 划词服务、打开设置或退出应用。
- **单实例与窗口互斥**：应用只运行一个实例，重复启动会聚焦已有窗口；弹窗、设置页和阅读器之间的前台切换经过专门处理，避免窗口互相抢占。

## 界面截图

以下截图展示选区翻译流程、翻译结果弹窗、标签页式设置界面、微软翻译通道设置、菜单栏/托盘控制菜单和实时字幕悬浮窗。

### 选区翻译

<p align="center">
  <img src="./docs/images/截图1.png" alt="选区翻译流程" width="100%">
</p>

### 翻译结果

<p align="center">
  <img src="./docs/images/截图2.png" alt="翻译结果弹窗" width="100%">
</p>

### 常规设置

<p align="center">
  <img src="./docs/images/截图3.png" alt="常规设置标签页" width="480">
</p>

### 微软翻译设置

<p align="center">
  <img src="./docs/images/截图4.png" alt="微软翻译设置标签页" width="480">
</p>

### 菜单栏/托盘菜单

<p align="center">
  <img src="./docs/images/截图5.png" alt="菜单栏和托盘控制菜单" width="360">
</p>

### 实时字幕

<p align="center">
  <img src="./docs/images/截图6.png" alt="实时字幕悬浮窗显示中英双语字幕" width="100%">
</p>

## 推广视频

以下视频快速演示了划词翻译流程和主要功能，可直接在 README 中播放。

https://github.com/user-attachments/assets/c1fb77ad-1397-44ae-9641-c7e9f6cd53a8

## 工作流程

```mermaid
flowchart LR
    A[在任意应用选中文字] --> B{触发方式}
    B -->|自动翻译| C[捕获选区]
    B -->|点击“译”按钮| C
    B -->|全局快捷键| C
    C --> D[保护并读取剪贴板]
    D --> E[解析源语言和目标语言]
    O[截图 OCR / 剪贴板图片 OCR] --> P[本地 OCR 识别]
    P --> E
    E --> F{翻译通道优先级}
    F --> G[AI 翻译]
    G -->|失败/未启用| H[钉钉翻译]
    H -->|失败/未启用| I[微软翻译]
    I -->|失败/未启用| J[自建 DeepLX]
    J -->|失败| K[公共 DeepLX]
    K -->|失败| L[Google]
    L -->|失败| M[MyMemory]
    G --> N[悬浮弹窗显示译文]
    H --> N
    I --> N
    J --> N
    K --> N
    L --> N
    M --> N
```

## 下载安装

### 方式一：一键安装（推荐）

安装脚本会自动识别操作系统与 CPU 架构，从 GitHub Releases 下载对应安装包，下载 `SHA256SUMS` 并验证 SHA-256，然后安装应用并生成默认本地配置。脚本只写入当前用户目录，不要求管理员权限。

**Linux / macOS：**

```bash
curl -fsSL \
  https://raw.githubusercontent.com/zhq734/translation/master/scripts/install.sh \
  | sh
```

**Windows PowerShell：**

```powershell
irm https://raw.githubusercontent.com/zhq734/translation/master/scripts/install.ps1 | iex
```

> Windows Terminal 只是终端窗口，请确认当前标签页使用的是 **Windows PowerShell** 或 **PowerShell 7**。不要把上面的命令直接粘贴到 CMD、Git Bash 或 WSL；`irm` 和 `iex` 是 PowerShell 命令别名。

如果当前打开的是 CMD，也可以直接运行下面的命令启动 PowerShell 安装：

```cmd
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "Invoke-RestMethod 'https://raw.githubusercontent.com/zhq734/translation/master/scripts/install.ps1' | Invoke-Expression"
```

如需固定版本，可设置 `SELECTION_TRANSLATOR_VERSION`（支持带或不带 `v` 前缀）。为兼容既有一键安装命令，也接受 `GROKBUILD_VERSION`。如项目迁移到其他 GitHub 仓库，可设置 `SELECTION_TRANSLATOR_REPOSITORY=owner/repository`：

```bash
curl -fsSL https://raw.githubusercontent.com/zhq734/translation/master/scripts/install.sh \
  | SELECTION_TRANSLATOR_VERSION=v0.2.0 sh
```

```powershell
$env:SELECTION_TRANSLATOR_VERSION = 'v0.2.0'
irm https://raw.githubusercontent.com/zhq734/translation/master/scripts/install.ps1 | iex
```

兼容命名也可以直接固定版本：

```bash
curl -fsSL https://raw.githubusercontent.com/zhq734/translation/master/scripts/install.sh \
  | GROKBUILD_VERSION=v0.2.0 sh
```

```powershell
$env:GROKBUILD_VERSION = 'v0.2.0'
irm https://raw.githubusercontent.com/zhq734/translation/master/scripts/install.ps1 | iex
```

Linux 会安装 AppImage 到 `~/.local/bin/selection-translator` 并创建桌面入口；macOS 默认安装到 `~/Applications`；Windows 会静默运行 NSIS 安装程序并创建开始菜单/桌面快捷方式。macOS 首次启动仍需在“系统设置 → 隐私与安全性 → 辅助功能”中授权。应用内自动升级仅支持固定路径 `/Applications/划词翻译.app`，通过一键脚本安装到 `~/Applications` 时需要先手动移动到该路径。

### 方式二：下载 GitHub Release

如果需要手动安装，可在 GitHub 的 [Releases](../../releases) 页面下载对应系统的文件：

- **macOS**：下载 `SelectionTranslator-<版本>-mac-<架构>.zip` 或 `.dmg`，安装到 `/Applications/划词翻译.app`；从 DMG、下载目录或其他位置运行时只能手动升级；
- **Linux**：x64 下载 `SelectionTranslator-<版本>-x86_64.AppImage`，ARM64 下载 `SelectionTranslator-<版本>-arm64.AppImage`，添加执行权限后运行；
- **Windows 10/11**：下载 `SelectionTranslator-<版本>-Setup-<架构>.exe`，运行安装向导。
- **Windows 10/11 便携版（x64/arm64）**：下载 `SelectionTranslator-<版本>-Portable-<架构>.zip`，完整解压到可写目录后运行 `划词翻译.exe`，无需安装；详见下方便携说明。
- **Windows 7 SP1 x64**：下载专用包 `SelectionTranslator-<版本>-Setup-win7-x64.exe`，运行安装向导。

所有安装包应与同一 Release 中的 `SHA256SUMS` 一起发布。现代 Windows 支持 `x64` 与 `arm64`；Windows 7 仅支持 64 位，不提供 32 位安装包。Win7 包使用 Electron 22 兼容运行时，OCR 固定使用 Tesseract.js WebAssembly 引擎，不包含 PaddleOCR、系统 OCR 或其他 OCR 原生运行时；安装包已内置简体中文、繁体中文和英文语言模型，默认中英繁识别可离线完成，其他语言首次使用才可能需要联网下载模型。设置 `TESSERACT_LANG_PATH` 可覆盖内置模型来源，支持本地绝对目录或 HTTP(S) 镜像。应用内更新通过轻量 GitHub Release API 检查版本，不加载 `electron-updater`，也不会自动下载或安装；发现新版后会打开 Release 页面，由用户手动下载新版 `Setup-win7-x64.exe` 覆盖安装。Electron 22 已停止安全更新，建议仅在无法升级系统时使用。详见[开发、测试与打包](#开发测试与打包)。

> Windows 7 需为 SP1 x64，并安装 SHA-2 代码签名支持更新、Universal C Runtime 与所需 Visual C++ 运行库。由于旧系统与 Electron 22 均已停止维护，Win7 兼容包无法获得现代 Windows 包同等的安全更新保障。

### Windows ZIP 便携版（Windows 10/11）

Intel/AMD 64 位电脑选择 `Portable-x64.zip`，Windows ARM 电脑选择 `Portable-arm64.zip`。先对照同一可信 Release 的 `SHA256SUMS` 校验 ZIP（`Get-FileHash .\SelectionTranslator-<版本>-Portable-x64.zip -Algorithm SHA256`），再完整解压到本地可写目录，运行与 `portable.json` 同级的 `划词翻译.exe`。不要在压缩包内直接运行、只复制 EXE、删除标识或放在 Program Files 等受保护目录。这是文件夹便携包，不是单 EXE；不支持 Windows 7 或 32 位 Windows。一键 PowerShell 安装脚本仍安装 NSIS 版，不会选择便携 ZIP。

- **数据与搬迁**：应用管理的数据位于 EXE 同级的 `data/user-data`、`data/session`、`data/logs`、`data/temp`、`data/crash-dumps`。先彻底退出程序（包括托盘进程），再备份或搬迁整个解压目录；设置、历史随 `data` 保留，不自动导入安装版 AppData。标识损坏或目录不可写时提示错误并退出，不回退 AppData。
- **跨机器/跨用户密钥**：API Key、Secret 继续由 Electron `safeStorage` 绑定 Windows 用户/机器加密。复制 `data` 不保证另一台电脑或另一 Windows 用户可解密；失败后需重新填写密钥，不提供明文降级。数据备份也应妥善保管。
- **自启动与共存**：便携模式禁用开机自启动，不创建或删除安装版登录项；两种发行数据隔离，但同时运行仍可能出现全局快捷键冲突。
- **仅手动升级**：在 **设置 → 关于** 检查到更高版本且存在当前架构 Portable ZIP 后，只打开可信 GitHub Release 页面，不下载或运行 NSIS、不自动覆盖当前目录。退出后先备份完整旧目录，将校验过的新版解压到**新目录**，首次启动前复制旧 `data`。保留**旧程序和升级前的旧 data 副本**用于回退，不承诺新版数据兼容旧程序。便携版当前仅比较递增 SemVer，不提示同版本重新构建。
- **边界**：外部原始文档、导出文件、用户选择的下载位置及外部自定义模型路径不会自动搬迁；移动后需自行恢复文件或重新选择路径。Windows 最近文件记录、DNS/网络缓存、Defender/SmartScreen、系统崩溃报告等痕迹不由应用控制；便携不等于绝对无痕或安全沙箱。未签名包可能有系统警告，应核验来源，不要全局关闭安全防护。

完整构建、搬迁回退和 Windows x64/arm64 冒烟清单见 [Windows 便携版验收说明](docs/windows-portable.md)。自动化 ZIP 夹具测试不代表已完成 Windows 实机启动验证。

### 应用内检查与升级

以下下载和安装行为适用于安装发行版；Windows 便携版只按上述流程打开匹配 ZIP 的发布页并手动升级。

- 正式安装包启动约 5 秒后会静默检查 GitHub Release，但不会未经确认自动下载安装；
- 可在 **设置 → 关于** 查看当前版本、手动检查更新和观察下载进度；macOS 固定安装在 `/Applications/划词翻译.app` 时，下载与校验完成后会自动退出、替换并重新启动；
- Windows NSIS 安装包支持应用内下载与重启安装；Linux 仅在从 AppImage 运行时支持自动替换，其他 Linux 安装方式会打开 GitHub Release；
- Windows 7 专用包通过 GitHub Release API 检查版本，不加载 `electron-updater`，不会自动下载或安装更新；发现新版后请在 **设置 → 关于** 打开 Release 页面，手动下载新版 `Setup-win7-x64.exe` 覆盖安装；
- macOS 自动升级仅适用于固定路径 `/Applications/划词翻译.app`。点击升级后，应用会下载当前架构的 DMG，校验 sha512、DMG 内 Bundle ID、版本和代码签名；全部通过后自动退出、备份旧应用、替换新应用、清除 quarantine 并重新启动，无需打开 DMG 或拖拽；
- 从 DMG、下载目录或其他路径运行 macOS 应用时，自动覆盖会降级为手动安装，避免替换错误目标；缺少 sha512 或 `SHA256SUMS` 摘要不一致时不会自动覆盖；
- 更新检查与更新包下载都走应用统一的代理会话，与翻译请求使用同一套代理配置；
- 更新包下载会先探测下载源是否支持 Range：支持时按最多 4 个分片并发下载，不支持或探测失败则自动回退单连接下载；
- 下载中断后重试会从已完成字节继续，仅在版本、更新包长度或校验值变化时重新完整下载；
- 检查更新时还会读取同一 Release 的 `SHA256SUMS`，并与 GitHub Release 资产摘要比较；即使版本号没有变化，只要校验值缺失或不一致，也会提示升级；
- macOS 自动更新必须同时取得并匹配 sha512；缺少摘要或 `SHA256SUMS` 标记为不一致时，自动覆盖会被拒绝。手动下载模式在打开 DMG 前也会校验可用的 sha512，校验失败会删除文件并提示；
- 无法从更新清单解析出对应 DMG 时会打开 GitHub Release 作为兜底。源码开发模式不会访问更新服务，检查或下载发生异常时设置页也会保留“打开发布页”入口。

#### 同版本重新构建检测

此安装发行版能力不适用于 Windows 便携版；便携版当前仅检测更高 SemVer 版本。

流水线每次正式打包都会生成 `build-info.json` 构建元数据，字段固定为 `schemaVersion`、`version`、`buildId`、`sourceCommit`、`workflowRunId` 和 `workflowRunAttempt`。`buildId` 由 GitHub Actions 的运行 ID 与运行尝试组成（形如 `github-run-<run_id>-attempt-<attempt>`），因此同一提交被重新运行或重试时也会得到不同的构建标识。同一份元数据会同时写入三平台安装包的资源目录和 GitHub Release 资产。

- 检查更新时除比较 SemVer 之外，还会下载 Release 中的 `build-info.json`，用 GitHub API 返回的资产 SHA-256 摘要校验内容，并与 Release 版本交叉校验；
- 版本号相同但构建标识不同时，设置页显示“发现同版本的新构建”，并展示当前与最新构建的脱敏短标识；
- 同版本新构建不会进入 `electron-updater` 的自动下载或安装流程：macOS 在能解析到当前架构 DMG 时沿用受 sha512/`SHA256SUMS` 校验的手动下载，Windows、Linux 及其他情况只提供“打开 GitHub Release 手动更新”入口；
- 本地或远程构建元数据缺失、损坏、摘要不一致或 schemaVersion 不支持时，一律回退到既有 SemVer 行为，不会误报更新，也不会把正常检查转成错误状态；
- 迁移限制：只有安装了包含本能力的版本后，后续同版本重新发布才能被识别。首个兼容版本必须以递增 SemVer 发布，旧版本用户需要通过版本升级或手动安装完成一次过渡。

发布运维要点：正式流水线在打包前执行 `node scripts/generate-build-info.mjs`（依赖 `GITHUB_REF_NAME`、`GITHUB_SHA`、`GITHUB_RUN_ID`、`GITHUB_RUN_ATTEMPT`，缺失即失败）；Release 阶段重新生成同一份元数据、用 `--check` 确认属于本次工作流运行，并与安装包、`SHA256SUMS` 一起使用 `--clobber` 覆盖上传。本地 `npm run build` 使用 `--allow-local-fallback` 生成 `local-development` 占位标识，不依赖任何 GitHub 环境变量，也不可用于正式发布。

> 已经发布的 `V1.0.3` 不包含自动更新代码和 `latest*.yml` / `.blockmap` 元数据，因此该版本用户需要先手动安装一次包含本功能的新版本。之后发布新版本时，必须把安装包、更新元数据、差分文件和 `SHA256SUMS` 上传到同一个 Release。建议后续标签统一使用小写形式，例如 `v1.0.4`。

### 方式三：从源码运行

```bash
# 克隆项目
git clone https://github.com/zhq734/translation.git
cd translation

# 安装依赖
npm install

# 启动 Electron 开发模式
npm run dev
```

> Fork 或迁移仓库后，请同步修改一键安装命令中的 Raw URL，或通过 `SELECTION_TRANSLATOR_REPOSITORY=owner/repository` 覆盖安装脚本的 Release 来源。

## 开发环境

| 项目 | 要求 |
| --- | --- |
| 操作系统 | macOS、Windows 10/11、Windows 7 SP1 x64 或 Linux；发布跨平台安装包建议使用对应平台构建机 |
| Node.js | `>= 18`，建议使用 Node.js 20 或更高版本 |
| 包管理器 | npm |
| 桌面框架 | Electron 33 |
| 构建工具 | electron-vite、Vite、electron-builder |
| 编程语言 | TypeScript 5.x |
| 原生依赖 | `uiohook-napi`，用于全局鼠标和键盘事件监听 |

如果 `uiohook-napi` 在本机需要重新编译，请确保本机已安装适用于 Node/Electron 原生模块的编译工具链。

## 运行项目

```bash
# 开发模式：启动 Electron + Vite
npm run dev

# 预览已构建的渲染产物
npm run preview

# TypeScript 类型检查
npm run typecheck

# 执行单元测试
npm test
```

启动成功后，应用不会显示传统主窗口，而是常驻系统菜单栏或托盘。点击“译”图标即可打开语言切换和设置菜单。

## 首次授权：辅助功能

划词取词依赖 macOS 的"辅助功能"权限。应用会优先通过辅助功能接口（`AXSelectedText`）直读当前前台应用的选中文字，直读不可用或为空时才回退到受控的 `Command+C` 模拟复制，因此首次使用前必须授权。常驻原生 helper（`macos-ax-reader`）通过辅助功能 API 执行读取，不启动 AppleScript 或 System Events，因此**仅需辅助功能权限**，不再触发 Automation 授权弹窗。

1. 打开 **系统设置 → 隐私与安全性 → 辅助功能**；
2. 在列表中添加并勾选“划词翻译”；
3. 如果使用开发模式，请添加并勾选 `Electron`；
4. 完全退出并重新启动应用；
5. 再次选中文字进行测试。

如果没有权限：

- 自动翻译模式启动时会主动提示并尝试打开系统设置页面；
- 手动触发失败时，翻译弹窗会显示授权提示；
- 未授权时无法稳定读取其他应用中的选中文字。

## 划词取词原理

应用在三个平台上都采用“原生直读优先”的取词管线，只有直读无法满足时才触碰剪贴板：

- **macOS**：通过辅助功能读取前台应用的 `AXSelectedText`；若应用不暴露选区文本（如密码框、未启用辅助功能的应用），则回退到受控 `Command+C` 并读取剪贴板。
- **Windows**：通过 UI Automation（`TextPattern.GetText`）读取焦点控件的选区；若应用不支持 `TextPattern`（如部分传统 Win32 控件、PDF 阅读器），则回退到受控 `Ctrl+C` 并读取剪贴板。
  常驻 `windows-uia-reader` helper 通过 stdio 行分隔 JSON 通信。当 `TextPattern` 不可用时，helper 先向焦点控件发送 `WM_COPY` 消息（500ms 超时），再回退到全局 `Ctrl+C` 快捷键，因此按钮触发取词时不会干扰用户的按键状态。预编译的 `windows-uia-reader.exe` 随安装包分发，其 SHA-256 校验值见 `helpers/windows-uia-reader/README.md`，可据此验证文件完整性。
- **Linux**：从不注入复制按键。Wayland 会话优先调用 `wl-paste --primary` 读取 Wayland 主选区（需安装 wl-clipboard），读取失败或为空时回退 X11 主选区；X11 会话直接读取 X11 主选区。

当直读与复制兜底都失败时，应用会按失败原因（空选区 / 取词超时 / 应用不支持 / 权限缺失）给出对应提示，不再统一提示“未检测到选中文字”。

平台支持说明：macOS 直读为主要验证平台；Windows 的 UI Automation 覆盖率取决于目标应用是否暴露 `TextPattern` 选区，发布前建议在真实 Windows 机器上对 Chrome/Edge/Office/传统 Win32 应用逐项验证，不支持的应用仍可通过复制兜底取词。

## 快速使用

### 方式一：选区按钮（默认）

1. 在任意支持复制文本的应用中选中文字；
2. 等待选区右上角出现“译”按钮；
3. 点击“译”按钮；
4. 在悬浮弹窗中查看翻译结果。

### 方式二：自动翻译

在设置中将“触发方式”改为“划词后自动打开并翻译”。之后完成选词即可直接打开翻译弹窗。

### 方式三：全局快捷键

默认快捷键为 `Alt+T`。在 macOS 上，`Alt` 对应键盘上的 `Option（⌥）`，因此默认操作是：

```text
选中文字 → 按 Option + T（⌥T）
```

快捷键可在设置中修改。不要将 `Command+C`、`Control+C` 等系统复制快捷键设置为翻译快捷键，应用会拒绝注册这些组合，避免干扰正常复制。

### 弹窗操作

- **手动翻译**：点击文档图标，在划词翻译和手动输入翻译之间切换；
- **朗读译文**：点击扬声器图标使用设置中选择的语音引擎朗读当前译文，再次点击停止；译文不会自动播放，Edge 在线语音失败时会自动回退系统语音；
- **图钉**：固定或取消固定弹窗；
- **复制**：将当前译文写入系统剪贴板；
- **语言选择器**：临时修改源语言和目标语言并重新翻译；
- **齿轮**：打开设置窗口；
- **关闭**：点击“×”或按 `Esc` 关闭弹窗。

## 手动翻译

除了划词取词，也可以完全绕开选区，直接把文本交给应用翻译。入口有两个：

- 点击翻译弹窗左上角的文档图标，在“划词翻译”和“手动翻译”之间切换；
- 从菜单栏/托盘选择“手动翻译…”，直接打开手动翻译视图。

手动翻译视图的行为：

- 在输入框中粘贴或输入文本，点击翻译或使用快捷键提交，结果在下方展示；
- 当前处于手动翻译时，直接选词并使用划词快捷键（或点击选区旁的“译”按钮）会自动切回划词视图，无需先手动退出；
- 输入框内按 `Enter` 即可直接提交翻译；按 `Shift+Enter`（或其它组合键）仍保留换行，方便输入多行原文；
- 支持输入长度提示和字数计数，超过单次上限（5000 字符）时会在提交前拦截；
- 支持复制译文、清空输入和重新翻译；
- 语言选择器与划词翻译共用，切换语言后会按新语言对重新翻译；
- 原文发生修改后，已展示的旧译文会标记为“已过期”，提示需要重新翻译，避免误用陈旧结果。

## 外部输入框三击空格翻译

在可识别的外部输入框中连续按三次空格，可翻译全文，完成后才覆盖原文。输入区域旁的胶囊用于切换目标语言和翻译模型。

达到三次后会等待最后一次连续空格停顿约 700ms 再触发；连续按四次或更多空格仍只触发一次。等待期间输入其它按键或点击鼠标会取消本次触发。翻译开始后继续编辑（包括再输入空格）仍会阻止旧译文覆盖，不会忽略用户修改。

macOS 微信未暴露可编辑控件时，会尝试受限兼容模式：只要三击前光标已经在输入框内即可，不需要框选区域。程序会在覆盖前重新复制并核对原文，确认未变化才写入；继续输入、切换应用、外部点击或监听中断会使本次会话失效。此模式不截图，也不读取聊天数据库。

语言/模型胶囊优先锚定可识别的输入控件左上方；微信完全不提供控件边界时，不再用文字点击点定位，而是降级显示在微信窗口外左下方，底部空间不足则放在窗口外上方。此降级不代表已识别输入区，仍无法保证输入区左上角对齐；窗口占满屏幕、上下均无空间时，浮层会限制在屏幕可用区内，可能与窗口边缘重叠。

原生菜单关闭后，回填前会检查微信是否仍是活动应用，必要时恢复源应用并重新确认同一窗口；不会只凭窗口前后顺序直接粘贴。若会话复核失败，日志会附上固定分类（如 `context-unavailable`、`window-changed`、`activity-changed`），不记录原文和窗口标题。

需要 macOS「辅助功能」权限和可用的全局键盘监听。剪贴板含文件或无法安全恢复的私有格式时会停止兼容读写，请先复制普通文本后重试。微信模式无法像 AX 控件那样证明焦点属于输入框，请先在可丢弃的草稿中测试。本模式不自动用于 QQ、钉钉或浏览器，其他应用仍沿用原有识别流程。

## 截图 OCR 翻译

对于无法复制的文本（图片、PDF 扫描件、视频字幕、游戏界面等），可以先用 OCR 识别，再翻译识别结果。应用提供两种截图 OCR 入口：

- **快捷 OCR 翻译（默认 `Alt+S`）**：按快捷键后左键框选，松开鼠标即自动识别并翻译。框选界面只保留截图背景与选区边框，不显示截图工具栏、标注、缩放手柄或 OCR 侧栏。它适合“框完就走”的高频场景，也支持从菜单栏/托盘选择“快捷 OCR 翻译…”触发。
- **截图 OCR 与编辑（默认 `Alt+O`）**：打开完整截图工作台，松开鼠标不会自动提交。可以先调整选区、查看 OCR 结果、添加标注，再手动点击翻译、复制或保存。也可以从菜单栏/托盘的“截图 OCR 翻译…”进入。

两个快捷键均可在 **设置 → OCR** 中修改或清空。

### 截图识别流程

1. 按下 `Alt+O` 或点击托盘中的“截图 OCR 翻译…”，屏幕会进入框选模式；
2. 拖拽绘制选区，可拖动整体或使用八个控制点调整大小；
3. 点击“识别文字”执行 OCR，识别结果在选区旁的侧栏中展示，可手动调整侧栏尺寸；
4. 点击“翻译”把识别结果送入当前翻译通道并显示译文；
5. 按 `Esc` 或点击取消退出框选模式。

快捷 OCR 的流程更短：按下 `Alt+S`，左键拖出有效选区并松开，应用会在屏幕快照就绪后自动完成 OCR 与翻译。快捷模式与完整截图工作台分开，只保留选框，不提供移动、缩放、标注或截图工具栏操作；如果快照尚未就绪，提交会等到快照加载完成后再继续。

### 剪贴板图片 OCR

从菜单栏/托盘选择“剪贴板图片 OCR 翻译…”，应用会直接读取剪贴板中的图片并执行 OCR + 翻译，弹窗中展示识别与翻译结果。剪贴板中没有图片时会提示“剪贴板中没有图片”。

### 截图标注与导出

截图工具栏除识别和翻译外，还提供一组标注工具，方便在截图里直接圈注重点后再复制或保存：

| 工具 | 说明 |
| --- | --- |
| 矩形 / 椭圆 | 拖拽绘制空心矩形或椭圆 |
| 箭头 | 从起点拖拽到终点绘制指示箭头 |
| 画笔 | 按住拖拽自由绘制线条，可调整粗细 |
| 文字 | 点击后输入文字，支持字号和加粗，输入后可拖动位置 |
| 马赛克 | 涂抹遮挡敏感信息，可调整笔刷大小和马赛克强度（低/中/高） |
| 高亮 | 拖拽覆盖重点区域，使用半透明正片叠底保留底层文字可读性 |
| 高斯模糊 | 拖拽模糊敏感区域，可调整模糊强度，适合隐藏账号、隐私信息 |
| 聚光灯 | 拖拽保留重点区域亮度，同时压暗选区其余部分 |
| 撤销 / 重做 | 逐步回退或恢复标注操作 |
| 清空标注 | 一次性移除所有标注 |

标注样式会按当前工具显示对应控件，支持多套颜色、线宽、字号与模糊强度调整。完成后可点击“复制图片”写入系统剪贴板，或点击“保存到磁盘”导出 PNG。

### OCR 引擎设置

**设置 → OCR** 页签提供以下选项：

| 设置项 | 说明 | 默认值 |
| --- | --- | --- |
| 引擎偏好 | 自动选择、仅系统 OCR、仅 PaddleOCR、仅 Tesseract | 自动选择 |
| 截图快捷键 | 触发截图 OCR 的全局快捷键 | `Alt+O` |
| 识别语言 | OCR 识别语言，可选自动 | 自动 |
| 最大重试缩放 | 低质量回退时允许的最大放大倍数（首轮始终 1×） | 1.0× |
| Tesseract | 是否启用 Tesseract 兜底识别 | 开启 |

OCR 引擎按“系统 OCR → PaddleOCR → Tesseract”的顺序在自动模式下回退。系统 OCR 在 macOS 使用 Vision、在 Windows 使用系统 OCR；PaddleOCR 使用随包分发的 PP-OCRv6 ONNX 模型；Tesseract 作为最后的本地兜底。Windows 7 兼容包固定使用 Tesseract.js WebAssembly，并内置简体中文、繁体中文和英文模型；其他语言首次使用可能联网下载。可通过 `TESSERACT_LANG_PATH` 指定本地绝对目录或 HTTP(S) 模型镜像，该设置优先于内置模型。截图和剪贴板图片只在你显式触发时才被识别，本地 OCR 引擎不会上传图片；只有识别出的文字才会按当前通道发送给翻译服务。

## 实时字幕

实时字幕为任意视频或会议提供悬浮双语字幕：应用实时采集系统声音或麦克风音频，先由 ASR 渠道识别为文字，再通过现有文字翻译通道翻译，字幕窗叠加在视频画面上方同步显示。

- **入口与快捷键**：默认按 `Alt+L` 开启/停止实时字幕，也可在 **设置 → 实时字幕** 中点击“开始字幕”；快捷键可在设置中修改或清空。
- **音频来源**：可选择系统声音、麦克风或两者混合。系统声音需要屏幕录制权限；选择麦克风或混合来源时还需要麦克风权限。
- **ASR 渠道**：支持 Deepgram、Whisper/OpenAI 兼容转写服务、通用 WebSocket ASR、阿里云百炼 DashScope ASR、自定义 DashScope ASR 和自定义 OpenAI Realtime ASR；API Key 通过系统安全存储加密，渠道能力与约定详见 `docs/realtime-subtitle-providers.md`。设置页中的 Google Gemini Live 配置目前只是预留，音频 sidecar 尚未实现该连接，暂不作为可用渠道。
- **显示模式**：支持仅原文、仅译文和中英双语三种模式；长句会按停顿、标点和语义自动拆分为多条字幕，译文按原文顺序上屏，翻译失败时保留原文。
- **窗口行为**：字幕窗可拖动定位，默认开启点击穿透，不遮挡视频操作；字号、文字颜色和“无新字幕自动隐藏”时长均可在设置中调整。
- **平台要求**：macOS 14.2+（ScreenCaptureKit 音频 Tap）、Windows 10+（WASAPI loopback）、
  Linux（PulseAudio/PipeWire 默认输出 monitor 采集）。

## 网页全文翻译

内置网页阅读器使用隔离的 Electron `WebContentsView` 加载 HTTP/HTTPS 页面。可从菜单栏/托盘的“打开网页翻译…”或翻译弹窗入口打开，然后按以下步骤使用：

1. 输入网页地址；主文档根节点出现后即可开始翻译，无需等待页面全部加载完成；
2. 选择源语言（默认自动检测）和目标语言，显式点击“翻译此页”，读取当前页面并启动有界的初始加载翻译窗口；
3. 译文原位替换匹配的原文文本节点，不创建侧栏，也不重建页面结构；
4. 页面仍在加载时，可在顶部状态栏查看已发现、排队中、已完成、失败、取消、缓存命中和部分翻译进度；
5. 在“译文 / 原文 / 对照”之间切换时无需刷新页面，切回译文会复用当前翻译结果；对照模式按段落把译文追加在原文下方，原文保持原有不透明度，不重建页面结构；
6. 切换源语言或目标语言时会取消旧任务、恢复原文，并基于同一页面快照重新翻译；
7. 初始窗口内新渲染的安全文本会在 300 毫秒防抖后分批进入翻译队列；页面停止加载后等待 1,500 毫秒静默期，整个窗口最长运行 30 秒。窗口结束后，后续 SPA 或懒加载内容只会触发补译提示，不会被自动提取或上传。

设置页的“网页全文翻译”分组包含：

| 设置项 | 作用 | 默认值 |
| --- | --- | --- |
| 启用网页翻译 | 启用或关闭弹窗、托盘中的网页翻译入口 | 开启 |
| 翻译范围 | 仅翻译正文，或翻译全部已提取的可见文本 | 仅正文 |
| 最大翻译块数 | 达到块数后停止加入新任务 | 1,000 |
| 最大总字数 | 达到总字数后停止加入新任务 | 500,000 |
| 并发请求数 | 同时向翻译通道发起的请求数量，1~8，调高可加快长网页翻译 | 3 |
| 默认显示 | 译文、原文或对照 | 译文 |
| 图片文字识别 | 对页面图片执行 OCR，并把识别出的文字翻译后展示 | 开启 |
| 单页最大图片数 | 单页最多处理多少张候选图片，超出部分计入跳过 | 30 |
| 最小图片边长 | 过滤图标、头像、跟踪像素等微小图片的边长阈值（像素） | 64 |
| 图片译文展示 | 在图片下方显示说明块，或在图片区域内叠加半透明译文 | 图片下方 |

长段落会优先按句子边界拆分，必要时再按安全字符边界切分；翻译通道不会静默截断原文并伪装成功。网页超过块数/字数上限或个别文本单元失败时，顶部状态栏会明确提示“仅翻译了部分网页内容”。已完成的网页翻译会通过有界内存 LRU 缓存复用：页面缓存最多保存 30 个页面、每页最多 3 个语言方向；通用翻译结果缓存最多保存 50,000 条或约 50 MB。上述缓存只存在于内存中，不会写入磁盘。取消、导航、重新翻译、切换语言或关闭阅读器都会让旧任务失效，迟到的通道结果不会覆盖当前页面。原位写回只修改匹配的文本节点值，保留 DOM 结构、链接、按钮、事件、滚动位置和首尾空白；锚点失配时跳过写回并提示页面内容已更新。对照模式通过受控注入节点呈现译文，提取脚本与增量收集器会跳过这些节点，不会把译文当作新原文再次翻译；只有块内全部文本单元都有成功译文时才渲染该段对照译文，失败或锚点失配的块保持原文并单独提示补译。按钮、导航、表单语义提示与短碎片在对照模式下保持原文、不注入译文，以避免撑开布局；这些文本仍照常翻译并缓存，切换到“译文”模式即可立即看到译文。开放 Shadow DOM 内的文本块不支持对照渲染，会按设计跳过并单独统计，不计入失败。

开启“图片文字识别”后，点击“翻译此页”会在提取文本的同时收集可见图片候选（`img`、`picture`、`canvas` 以及带 `background-image` 且尺寸达标的元素），过滤隐藏图片、装饰图和小于“最小图片边长”的图片，最多处理“单页最大图片数”张。取图优先使用阅读器独立 Session 按页面 Cookie 请求图片地址；当请求失败、跨域受限或来源为 `canvas`、`data:`、`blob:` 内联资源时，回退为图片区域的页面截图。取图受单图最大字节（8 MB）与最大像素（1,600 万）保护，超限图片按跳过处理，不会中断文本翻译。

图片字节只在本机交给现有 OCR 引擎处理，复用 OCR 语言、引擎偏好、自适应预处理与质量门禁；识别为空、判定为噪声或质量不达标时不会进入翻译，也不注入译文。图片译文默认在图片下方以说明块展示，选择“叠加在图片上”后在图片区域内以半透明层展示；覆盖节点使用主题变量，不改写图片字节，也不移除或替换原图元素。图片 OCR 与译文结果按页面指纹、图片指纹和语言方向进入与文本隔离的页面缓存，同页同语言方向再次翻译时直接复用，不重复取图与 OCR；失败或取消的结果不写入缓存。状态栏会独立显示图片已处理/候选数、跳过数和失败数，图片失败只按“部分翻译”提示，不影响文本翻译完成。

网页翻译的翻译请求默认按 3 路并发执行，可在设置页“并发请求数”中调整为 1~8。页面写回与网络请求解耦：某个文本单元翻译完成后立即进入原位写回队列，慢速的 DOM 写回不会占用网络并发槽位，因此后续段落仍会持续发起翻译请求。调高并发会同时增加翻译服务商的瞬时压力，可能触发限流或熔断，建议在自建或高配额通道下使用较高数值。

隐私与提取边界：

- 应用不会读取 Chrome、Edge、Safari、Firefox 等系统浏览器中已经打开的标签页；
- 仅打开内置阅读器不会采集网页文本，只有用户显式点击“翻译此页”后才开始读取；
- 只读取当前主文档中已经渲染且可见的 DOM，不跨 iframe，不穿透 Shadow DOM，不读取 CSS 伪元素，也不会主动滚动触发懒加载；
- 提取脚本只读；独立的受控写回脚本只修改锚点匹配的文本节点值，不改变 DOM 结构，也不主动发起网络请求；
- 只有进入翻译范围的文本才会发送到用户当前启用的翻译服务。翻译敏感网页前，请自行评估对应服务的隐私和数据保留条款。

## 文档翻译工作台

可从翻译弹窗、菜单栏/托盘菜单或设置页打开文档翻译工作台。工作台一次导入一个本地文件，依次完成解析、OCR、翻译、左右对照展示与 PDF 导出；批量翻译和 `PPTX`/`XLSX` 不在当前版本范围内。

支持的输入格式：

- **文档**：PDF、DOCX、EPUB、HTML、Markdown、TXT、JSON、CSV、SRT、VTT；
- **图片**：PNG、JPG/JPEG、WebP、GIF、BMP，先在本机执行 OCR，再翻译识别出的文字。

### OCR 行为

- 文档存在可用原生文本层时优先使用原生文本；扫描版 PDF 页面会先栅格化，再交给本地 OCR 引擎。DOCX、EPUB 和 PDF 中的内嵌图片也会进入同一 OCR 队列，并始终绑定到原始区域。
- 图片字节、页面截图和公式裁剪图只在本机处理。只有进入翻译范围的文本（包括 OCR 识别出的文本）可能发送到用户当前配置的翻译服务。
- 解析和 OCR 在 worker 中运行，避免阻塞主窗口。工作台会展示 OCR 进度、跳过区域和低置信度告警，不会静默丢弃内容。

### 公式与版式

- 公式作为不可翻译区块处理，默认原样保留。
- 文档能够提供可用的 LaTeX 或 MathML 时，工作台会保留该表示；否则保留原始公式图片或区域。不承诺把任意公式全自动转换为可编辑公式。
- 在源格式提供相应信息时，工作台会重建页面与区块顺序、表格、图片、分栏和样式。复杂矢量、艺术字、跨页表格和竖排文本可能产生版式告警；保真度为尽力还原，而非像素级一致。

### 隐私边界

- 只有用户显式选择或拖放文件后，应用才读取该文件；工作台不监听文件夹，也不在后台扫描磁盘。
- HTML 和 EPUB 中的脚本、iframe、事件属性、远程资源与危险 URL 会在渲染前移除，内嵌资源仅限文档包内内容。
- 文档历史与可复用缓存保存在本地，可按单条记录删除，也可在工作台清空全部缓存。
- 日志只记录稳定错误分类和错误名称，不记录文件名、路径、文档正文或 OCR 文本。

### 导出模式

- **保留版式译文 PDF**：尽可能保留页面尺寸、区块位置、字体、表格、图片和公式。译文溢出时优先受控缩字与重排，无法解决的溢出会给出告警。
- **左右双语 PDF**：左侧原文、右侧译文。流式文档按对齐区块重新分页；固定版式 PDF 使用原页或缩略图作为原文侧。
- 若仍有翻译失败区块，导出对话框会显示未完成数量，并提供“重试未完成块”或“导出部分结果”。部分导出必须显式确认，保留全部页面，失败、未完成或疑似未翻译区块保留原文；文件名、导出摘要和文档内标记都会注明部分结果。
- 导出通过临时文件原子写入。取消或失败会删除临时文件；导出完成后可定位到系统文件管理器中的输出文件。

### 平台能力

- 现代 macOS、Windows 与 Linux 构建支持文档翻译；不支持的平台会禁用文档入口并显示明确原因。
- Windows 7 不支持文档翻译，会显示本地化提示 `document.error.windows7Unsupported`；现有划词、截图 OCR 与网页翻译能力仍按各自的平台支持情况可用。

## 外观与界面语言

### 主题配色与明暗模式

**设置 → 常规 → 外观** 提供两维外观控制：

- **主题模式**：跟随系统、始终浅色、始终深色；
- **主题配色**：樱花粉、祖母绿、天空蓝、藏青色、铂金黑。

主题会立即应用到弹窗、设置页、截图工具和网页阅读器，界面样式统一通过语义化 CSS 变量引用，不硬编码颜色值。

### 界面语言

界面语言支持**跟随系统**、**简体中文**和**English**，切换后立即应用到所有已打开的窗口和托盘菜单。选择“跟随系统”时，应用按系统语言自动解析，无法识别时回退英文。

### 开机自启动与 Dock

- **登录时自启动**：开启后应用在登录时启动并常驻托盘，开发模式不会写入系统登录项；
- **显示 Dock 图标**：仅 macOS，控制是否在 Dock 中显示图标，点击 Dock 图标会打开设置页。

## 设置说明

设置窗口支持修改后自动保存并立即生效。

| 设置项 | 说明 | 默认值 |
| --- | --- | --- |
| 界面语言 | 跟随系统、简体中文或 English | 跟随系统 |
| 主题模式 | 跟随系统、始终浅色或始终深色 | 跟随系统 |
| 主题配色 | 樱花粉、祖母绿、天空蓝、藏青、铂金黑 | 天空蓝 |
| 目标语言 | 选择固定目标语言，或使用自动中英互译 | 自动中英互译 |
| 源语言 | 选择固定源语言，或自动检测 | 自动检测 |
| 触发方式 | 自动翻译、选区按钮、仅快捷键 | 选区按钮 |
| 双击选词按钮 | 控制双击选词后是否显示“译”按钮，不影响鼠标拖拽划词 | 开启 |
| 全局快捷键 | Electron accelerator 格式，例如 `Alt+T`、`Cmd+Shift+Y` | `Alt+T` |
| 结果自动隐藏 | 选择 0、3、5、8 或 15 秒 | 不自动隐藏 |
| 语音引擎 | 系统内置语音，或免费的 Edge 在线神经网络语音 | 系统内置语音 |
| 登录时自启动 | 登录后自动启动并常驻托盘 | 关闭 |
| 显示 Dock 图标 | 仅 macOS，是否在 Dock 中显示图标 | 关闭 |
| 代理模式 | 系统代理、直连、自定义代理 | 跟随系统代理 |
| 自建 DeepLX | DeepLX `/translate` 服务地址，留空表示关闭 | 未配置 |
| AI 翻译 | 本地或云端大模型翻译通道 | 关闭 |
| 钉钉翻译 | 企业内部应用翻译通道 | 关闭 |
| 微软翻译 | 免密钥的 Bing 网页翻译通道 | 开启 |
| OCR 引擎偏好 | 自动、仅系统 OCR、仅 PaddleOCR、仅 Tesseract | 自动 |
| 快捷 OCR 翻译快捷键 | 框选松开后自动识别并翻译 | `Alt+S` |
| 截图快捷键 | 打开可编辑的截图 OCR 工作台 | `Alt+O` |
| OCR 识别语言 | OCR 识别语言，可选自动 | 自动 |
| OCR 最大重试缩放 | 低质量回退时允许的最大放大倍数 | 1.0× |
| 网页全文翻译 | 内置阅读器与全文翻译入口 | 开启 |
| 网页翻译范围 | 仅正文或全部已提取的可见文本 | 仅正文 |
| 网页翻译上限 | 最大翻译块数和总字数 | 1,000 块 / 500,000 字符 |
| 网页默认显示 | 译文、原文或对照 | 译文 |
| 网页图片 OCR | 对页面图片执行 OCR 并翻译其中的文字 | 开启 |
| 单页最大图片数 | 单页最多处理多少张候选图片 | 30 |
| 最小图片边长 | 过滤微小图片的边长阈值（像素） | 64 |

### 语音引擎

- **系统内置语音（默认）**：使用操作系统提供的 Web Speech 音色，不会因为朗读产生新的应用侧网络请求，也不需要账号、API Key 或额外费用。应用会为每种语言固定选择稳定的首选音色；中文按 `Xiaoxiao → Meijia → Tingting` 的顺序匹配，英文会避开已知容易失真或音量异常的实验音色。实际音质和可用语言取决于操作系统已安装的语音。
- **Edge 在线神经网络语音**：用户主动启用后，通过微软 Edge 朗读服务生成临时音频，无需 Azure 账号、订阅密钥或 Region。中文固定使用 `zh-CN-XiaoxiaoNeural`，英文固定使用 `en-US-JennyNeural`，并为日语、韩语、法语、德语和西班牙语提供固定音色；播放使用略慢的舒缓语速。
- Edge 模式需要联网，会把当前朗读的译文发送给微软在线服务；请求会复用当前翻译网络会话的代理解析结果。HTTP/HTTPS 代理可以直接使用，当前不支持通过 SOCKS 代理建立 Edge WebSocket，遇到不支持的代理、超时、空音频、网络错误或播放失败时会自动回退系统语音。
- Edge 朗读使用非官方免费接口，服务端点、令牌或请求规则可能变化，不能视为具有稳定性承诺的正式 API。应用不会记录朗读原文，不会把生成音频写入持久化缓存；播放结束或停止后会释放临时音频。

### 配置文件位置

公开设置保存在 Electron 的 `userData` 目录中。根据运行方式，目录名通常为：

```text
# 开发模式
~/Library/Application Support/selection-translator/settings.json

# 打包应用（以 productName 为目录名）
~/Library/Application Support/划词翻译/settings.json
```

钉钉 `ClientSecret` 会单独存放在同一个 `userData` 目录下：

```text
~/Library/Application Support/<userData>/credentials.json
```

微软翻译不需要 Azure 密钥或 Region，因此不会创建微软订阅凭证文件。

AI 翻译的 API Key 同样单独存放，不会写入公开设置：

```text
~/Library/Application Support/<userData>/ai-credentials.json
```

此外，划词取词诊断元数据会写入 `userData/capture-diagnostics.json`，按两天滚动清理。

运行日志由 Electron 写入系统日志目录（`app.getPath('logs')`，即 macOS 上的 `~/Library/Logs/<应用名>/`），按天滚动为 `main-YYYY-MM-DD.log`。

不同版本的设置会通过 `schemaVersion` 自动迁移。修改设置文件前请先退出应用，并建议备份原文件。

## 翻译通道与降级策略

翻译请求默认按以下顺序执行：

| 优先级 | 通道 | 启用条件 | 说明 |
| ---: | --- | --- | --- |
| 1 | AI 翻译 | 已启用、协议/Base URL/模型配置完整，需要时已配置 API Key | 支持 Ollama、OpenAI 兼容、Claude Code（Anthropic）兼容协议；失败后自动降级 |
| 2 | Bilibili Index-Translate | 默认启用 | 使用 `index-mt-9b` 均衡模型，也可切换 2B 或 35B；无需 API Key，请求使用浏览器 User-Agent 且不发送 Origin |
| 3 | 钉钉翻译 | 已启用、配置完整、语言对受支持 | 企业内部应用通道；失败后自动降级 |
| 4 | 微软翻译 | 已启用、语言对受支持 | 从 Bing 翻译页面获取临时参数，无需 Azure 密钥或 Region |
| 5 | 自建 DeepLX | 设置了服务地址 | 推荐，适合长期个人使用或内网部署 |
| 6 | 公共 DeepLX | 始终作为默认兜底通道 | 免费公共服务，可能限流或不可用 |
| 7 | Google | 网络可访问 Google 翻译接口 | 使用非官方接口，部分网络需要代理 |
| 8 | MyMemory | 前面通道均失败 | 免费兜底，字符额度和质量受服务限制 |

运行时还会：

- 缓存相同文本、源语言和目标语言组合的结果；
- 在弹窗状态栏显示实际使用的翻译通道；
- 支持在弹窗中把某个翻译 API 设为首选；设为非自动时，该通道会优先执行，但仍保留后续降级；
- 对失败通道执行临时熔断，冷却结束后自动恢复尝试；
- 单次输入最长处理 5000 个字符；微软通道会拆分为每段最多 1000 个字符，Google 和 MyMemory 通道会按各自限制进一步截断请求；
- 钉钉未启用、配置不完整、语言对不支持，或微软翻译未启用、语言对不支持时，不会产生对应网络请求。

Bilibili Index-Translate 接入的是在线体验接口，不提供面向开发者的长期稳定性保证，可能随服务调整而失效。公共翻译服务的可用性、限流、配额和服务条款也可能随时变化。微软通道依赖非官方 Bing 网页接口，接口不可用时会自动降级。若需要更稳定的个人使用体验，建议部署自建 DeepLX。

## 配置自建 DeepLX

自建 DeepLX 是推荐的稳定方案。完整部署说明请查看：[docs/deeplx-selfhost.md](docs/deeplx-selfhost.md)。

快速流程：

1. 准备 DeepL 免费账号；
2. 按 DeepLX 官方说明获取 `dl_session`；
3. 使用 Docker 启动本地 DeepLX；
4. 在应用设置的“自建 DeepLX”中填入服务地址；
5. 点击“检测是否在线”。

示例部署命令：

```bash
docker run -d \
  --name deeplx \
  --restart unless-stopped \
  -p 1189:1188 \
  -e TOKEN=你的dl_session值 \
  ghcr.io/owo-network/deeplx:latest
```

然后在设置中填写：

```text
http://127.0.0.1:1189/translate
```

> `dl_session` 是敏感凭证，请不要提交到 Git、截图或公开聊天。DeepLX 依赖第三方网页服务，可能因上游改版而暂时失效；请以 DeepLX 官方项目说明为准。

## 配置 AI 翻译

AI 翻译可以用本地或云端大模型完成划词翻译，支持三种 HTTP 协议：

- **Ollama**：本地推理服务，默认 Base URL 为 `http://127.0.0.1:11434`，不需要 API Key；
- **OpenAI 兼容**：任何实现 OpenAI Chat Completions API 的端点，例如 vLLM、LM Studio 或云端网关，使用 Bearer Token 鉴权；
- **Claude Code（Anthropic）兼容**：任何实现 Anthropic Messages API 的端点，使用 `x-api-key` 头和 `anthropic-version: 2023-06-01`。

配置步骤：

1. 打开 **划词翻译 → 设置…**，切换到 **AI 翻译** 页签；
2. 启用通道并选择协议；
3. 填写 Base URL（Ollama 默认为 `http://127.0.0.1:11434`）；
4. 按协议要求填写 API Key（Ollama 可留空）；
5. 填写或选择模型名，可点击 **刷新模型列表** 自动拉取可用模型，也可手动输入；
6. 点击 **保存 AI 配置**；
7. 点击 **检测配置** 验证翻译链路。

安全行为：

- API Key 只从设置页提交给 Electron 主进程；
- 使用 Electron `safeStorage` 加密后单独写入 `ai-credentials.json`；
- `settings.json`、渲染进程设置快照和日志不会保存或显示明文 API Key；
- API Key 输入框留空并保存其他字段时，会保留旧凭证；
- 如需删除凭证，必须点击 **清除 API Key**；
- 配置不完整、模型错误、限流或网络失败时，会自动降级到其他翻译通道。

## 配置钉钉企业翻译

钉钉翻译适用于已创建企业内部应用并开通 AI 文本翻译权限的账号。

1. 在钉钉开放平台创建企业内部应用；
2. 为应用开通 **AI 文本翻译** 权限；
3. 在应用设置中准备 `CorpId`、`ClientId` 和 `ClientSecret`；
4. 打开“划词翻译 → 设置…”；
5. 在“钉钉翻译”区域启用通道并填写公开配置；
6. 点击“保存钉钉配置”；
7. 点击“检测配置”，确认 Token 获取和文本翻译链路可用。

安全行为：

- `ClientSecret` 只通过设置页提交给 Electron 主进程；
- 使用 Electron `safeStorage` 加密后单独写入 `credentials.json`；
- 普通 `settings.json`、渲染进程设置快照和日志不会保存或显示明文 Secret；
- ClientSecret 输入框留空并保存其他字段时，会保留旧凭证；
- 如需删除凭证，必须点击“清除 Secret”；
- 配置不完整、语言不支持、权限不足、限流或网络失败时，会自动降级到其他翻译通道。

## 配置微软翻译

微软翻译通道使用 Bing 网页翻译链路，无需 Azure 账号、订阅密钥或 Region。

1. 打开“划词翻译 → 设置…”；
2. 进入“微软翻译”页签；
3. 打开“启用通道”；
4. 点击“检测可用性”，确认当前网络可以访问 Bing 翻译。

运行行为：

- 应用会先加载 Bing 翻译页面并提取短期防滥用参数；
- 随后通过应用当前配置的网络会话请求 Bing 网页翻译接口；
- 临时参数仅缓存在内存中，到期后自动刷新，不会写入凭证文件；
- 网页会话失效时会清理参数并自动重试一次；
- 启用状态变化后会清理微软相关翻译缓存、临时鉴权状态和熔断状态；
- 鉴权、限流、参数、服务或网络错误会经过脱敏，并自动降级到后续通道。

> 该能力使用的是非官方网页接口，并非微软承诺稳定的公开开发者 API。Bing 页面结构或反滥用策略调整都可能导致接口随时失效。建议保留后续兜底通道；需要服务稳定性承诺的正式业务，应改用 Azure Translator 或其他官方 API。

## 隐私与安全

请在使用前了解以下数据流：

1. 应用优先通过平台原生接口直读选区且不触碰剪贴板：macOS 经辅助功能读取 `AXSelectedText`，Windows 经 UI Automation 读取 `TextPattern`，Linux 在 Wayland 会话经 `wl-paste` 读取主选区（未安装 wl-clipboard 时回退 X11 主选区）、X11 会话直接读取主选区；仅当直读不可用或为空时才回退到受控的 `Command+C`/`Ctrl+C` 复制；
2. 选中文字会根据当前通道发送给对应的翻译服务；
3. 如果配置了自建 DeepLX 或本地 AI 模型（如 Ollama），可将请求发送到你的本机、局域网或自有服务器；
4. 如果前序通道不可用，应用会按配置优先级继续请求 AI、微软翻译、自建/公共 DeepLX、Google 或 MyMemory；
5. 截图与剪贴板图片的 OCR 在本机完成，图片字节不会上传；只有识别出的文字才会按当前通道发送给翻译服务；
6. 翻译结果会在本地弹窗中显示，并可由用户主动复制；
7. 语音引擎保持默认的“系统内置语音”时，朗读不会产生新的应用侧网络请求；只有用户主动选择 Edge 在线语音并点击朗读后，当前译文才会发送给微软在线朗读服务生成临时音频。

因此，不建议直接翻译密码、API Key、客户隐私、未公开源代码或其他敏感内容。使用第三方翻译服务时，请自行评估其隐私政策、数据保留、配额和服务条款。

网页全文翻译还遵循额外的显式授权边界：应用无法读取系统浏览器标签页；内置阅读器仅处于打开状态时不会提取内容；只有用户点击"翻译此页"后，应用才读取当前主文档的可见 DOM 与可见图片。阅读器使用独立的持久化 Session，与翻译 API Session 的 Cookie 和缓存隔离；动态页面变化只在本地提示重新翻译，不会自动提取或上传新增文本；进入翻译范围的网页文本，以及图片 OCR 识别出的文字，仍会发送到设置中启用的翻译服务；图片字节本身只在本机处理，不会作为图片上传。

本项目不提供云端账户系统。钉钉凭证仅在对应通道启用并完成配置后使用，Secret 只会持久化到独立的 `safeStorage` 加密文件中，不会以明文写入公开设置。微软翻译只在公开设置中保存启用状态，临时 Bing 网页参数仅保留在内存中，不属于用户凭证。Edge 在线语音同样不需要用户凭证，应用只保存语音引擎选项，不记录朗读原文，也不持久化生成的音频。

AI 翻译的 API Key 使用 `safeStorage` 加密后写入独立的 `ai-credentials.json`，不会以明文写入公开设置或日志。

## 日志与诊断

### 日志查看器

**设置 → 日志** 页签提供应用运行日志的查看与导出：

- 日志来自主进程和渲染进程，运行期间实时推送，进入页面时加载历史记录；
- 支持按 Info、Warning、Error 级别过滤；
- 支持关键字搜索日志内容；
- 支持暂停/恢复实时刷新、清空当前视图和导出日志文件；
- 单条日志最长 2048 字符，超出部分截断；内存中保留最近 2000 条，落盘日志按天滚动为 `main-YYYY-MM-DD.log`。

### 内存诊断

- 应用以 **600 MiB** 为 Electron 进程工作集的软预算。持续超出时会尝试回收空闲截图窗口，仍超出则记录 `[memory]` 和各进程工作集；不会打断正在截图或保存的任务。
- 排查异常时请记录常驻内存（RSS / 工作集），不要用 `VSZ`（虚拟地址空间）当作实际内存。多个进程的 RSS 相加可能重复计算共享页。`npm run dev` 还会启动 Node/Vite、esbuild 等构建进程，不计入应用的软预算；其中 electron-vite 的 V8 旧生代堆限制为 256 MiB，不等于开发进程树的内存上限。

### 划词诊断

应用会在本地记录每次取词的诊断元数据，用于排查"偶现取不到词"问题。诊断记录仅包含：时间戳、入口（按钮/快捷键/自动）、平台、命中级别（原生直读/复制轮询/稳定期命中/失败）、失败原因、耗时和前台应用标识。macOS 窗口感知取词还会记录以下脱敏字段：

- `windowLocate`：窗口定位结果，仅取 `exact`（精确命中）、`app-fallback`（退化为应用级）或 `failed`（定位失败）；
- `windowCount`：目标应用普通窗口数量，仅用于判断多窗口场景；窗口枚举失败时省略该字段（日志显示 `unknown`），不要与成功枚举得到的 `0` 混淆；
- `windowMatched`：是否按窗口编号或边界精确匹配到源窗口。

诊断导出严格按白名单重建记录，只允许上述字段。**绝不导出窗口标题明文、聊天对象名称、选中文字、剪贴板内容、文件路径或文本长度。** 窗口标题指纹只在本地用于匹配，不会写入诊断记录或导出文件。数据保存在本地 `userData/capture-diagnostics.json`，按两天滚动清理，不会发送到任何远端服务器。可在设置页"日志"区域查看摘要，并导出为 JSON 文件用于反馈。

### 修复 macOS 划词服务

macOS 上如果划词超时，通常是系统 `hiservices-xpcservice` 卡住。应用检测到一次明确的取词超时后会自动重启该 XPC 服务并重建划词监听，无需手动重启系统；也可以随时从菜单栏/托盘选择"修复 macOS 划词服务…"手动触发。

## 项目结构

```text
.
├── README.md                         # 默认英文文档
├── README.zh-CN.md                   # 简体中文文档
├── src/
│   ├── main/                         # Electron 主进程
│   │   ├── index.ts                  # 应用入口、托盘、IPC、快捷键与流程编排
│   │   ├── capture.ts                # 剪贴板取词、权限检测与剪贴板恢复
│   │   ├── translate.ts              # 翻译通道、缓存、熔断与降级策略
│   │   ├── network.ts                # 独立翻译网络会话与代理
│   │   ├── autoTrigger.ts            # 全局鼠标/键盘监听
│   │   ├── selectionButton.ts        # 选区旁“译”按钮
│   │   ├── popup.ts                  # 翻译悬浮窗
│   │   ├── settings.ts               # 设置持久化与规范化
│   │   ├── aiConfig.ts               # AI 配置编排与在线检测
│   │   ├── aiCredentials.ts          # safeStorage 加密的 AI API Key
│   │   ├── aiModelDiscovery.ts       # AI 模型列表发现
│   │   ├── aiProtocol.ts             # Ollama / OpenAI / Anthropic 协议适配
│   │   ├── aiTranslationClient.ts    # 统一 AI 翻译客户端
│   │   ├── dingtalkConfig.ts         # 钉钉公开配置编排
│   │   ├── dingtalkCredentials.ts    # safeStorage 加密凭证存储
│   │   ├── dingtalkTokenManager.ts   # 钉钉 OAuth Token 管理
│   │   ├── dingtalkTranslation.ts    # 钉钉文本翻译适配器
│   │   ├── ocrDispatcher.ts          # OCR 引擎选择、回退与质量门禁
│   │   ├── systemOcr.ts              # macOS Vision / Windows 系统 OCR
│   │   ├── paddleOcr.ts              # PaddleOCR ONNX 引擎
│   │   ├── tesseractOcr.ts           # Tesseract 兜底引擎
│   │   ├── screenCapture.ts          # 跨平台屏幕截图
│   │   ├── ocrTranslate.ts           # OCR 结果翻译编排
│   │   ├── logging.ts                # 结构化日志、落盘与实时推送
│   │   ├── updater.ts                # 应用内更新检查与下载
│   │   ├── microsoftErrors.ts        # 微软错误分类与脱敏
│   │   ├── microsoftLanguage.ts      # 微软语言代码适配
│   │   └── microsoftTranslation.ts   # 免密钥 Bing 网页翻译适配器
│   ├── preload/                      # contextBridge 安全 IPC 桥接
│   ├── renderer/                     # 翻译弹窗、选区按钮、截图工具与设置页面
│   └── shared/                       # 类型、语言、主题、i18n 与交互规则
├── tests/                            # Node.js 内置测试 + TypeScript 测试
├── docs/                             # 部署和运维文档
├── scripts/run-tests.mjs             # 测试打包与执行脚本
├── scripts/install.sh                 # Linux/macOS 一键安装脚本
├── scripts/install.ps1                # Windows PowerShell 一键安装脚本
├── scripts/generate-checksums.mjs     # 发布安装包 SHA-256 清单生成脚本
├── electron.vite.config.ts           # Electron/Vite 多入口构建配置
├── package.json                      # npm 脚本、依赖与 electron-builder 配置
└── tsconfig.json                     # TypeScript 配置
```

## 开发、测试与打包

### 常用命令

```bash
# 安装依赖
npm install

# 开发模式
npm run dev

# 类型检查
npm run typecheck

# 单元测试
npm test

# 构建到 out/
npm run build

# 构建 macOS x64/arm64 .app + .dmg + .zip
npm run dist:mac

# 构建 macOS x64/arm64 DMG
npm run dist:dmg

# 构建 Linux x64/arm64 AppImage
npm run dist:linux

# 构建 Windows x64/arm64 NSIS 安装程序
npm run dist:win

# 构建 Windows 10/11 x64/arm64 便携 ZIP（需在 Windows 运行）
npm run dist:win:portable

# 构建 Windows 7 SP1 x64 专用 NSIS 安装程序（Electron 22，Tesseract.js WASM OCR，仅手动更新）
npm run dist:win:win7

# 为 dist/ 中的安装包生成 SHA256SUMS
npm run release:checksums
```

### 构建产物

- `npm run build`：生成 Electron 主进程、preload 和 renderer 产物到 `out/`；
- `npm run dist:mac`：生成 macOS x64/arm64 的 `dmg` 和 `zip` 产物；
- `npm run dist:linux`：生成 Linux x64/arm64 的 AppImage，其中 x64 产物文件名使用 `x86_64`；打包前会准备并校验两个架构的 `sharp`/`libvips` OCR 运行时；
- `npm run dist:win`：生成 Windows x64/arm64 NSIS 安装程序 `SelectionTranslator-<版本>-Setup-<架构>.exe`；打包前会准备并校验两个架构的 `sharp` OCR 运行时；
- `npm run dist:win:portable`：复用现代 Windows 构建和 OCR/UIA 准备，生成 `dist-portable/SelectionTranslator-<版本>-Portable-x64.zip` 与 `SelectionTranslator-<版本>-Portable-arm64.zip`；构建后读取两份 ZIP，校验 EXE 同级标识及必要原生资源。独立配置禁用发布，不含 NSIS 目标；
- `npm run dist:win:win7`：生成 Windows 7 SP1 x64 专用包 `dist-win7/SelectionTranslator-<版本>-Setup-win7-x64.exe`，固定 Electron `22.3.27`，保留 Tesseract.js WebAssembly OCR 运行时，排除 PaddleOCR、系统 OCR、Sharp、ONNX 等 OCR 原生依赖，不生成 `app-update.yml`、`latest*.yml` 或 `.blockmap`，并在打包前编译、校验 `windows-uia-reader.exe`；
- 现代安装发行版会生成 `latest*.yml` 更新清单；macOS/Windows NSIS 另外生成独立 `.blockmap`，Linux AppImage 将差分块信息嵌入文件本身；Windows 便携版和 Windows 7 按设计不生成这两类文件，便携版也禁止包含 `resources/app-update.yml`；
- Windows 安装向导支持选择安装目录，并创建桌面和开始菜单快捷方式；
- `npm run release:checksums`：为 `.AppImage`、`.dmg`、`.zip` 和 `.exe` 生成 `SHA256SUMS`；
- 常规包输出到 `dist/`，Windows 便携版输出到 `dist-portable/`，Win7 输出到 `dist-win7/`；本地便携摘要使用 `npm run release:checksums -- --directory dist-portable`；
- 各平台打包命令显式使用 `--publish never`，只生成本地安装包，避免标签构建时由 electron-builder 隐式发布；
- 发布时必须把所有安装包与 `SHA256SUMS` 上传到同一个 GitHub Release，一键安装脚本才能完成下载与校验；
- 建议在各目标平台完成安装验证；跨平台打包时需要联网下载目标平台 Electron、NSIS 或 AppImage 工具链。

### GitHub Actions 多平台打包

仓库内置 `.github/workflows/package.yml`，可在 GitHub 的 **Actions → 多平台打包 → Run workflow** 中手动执行。手动执行时可以填写版本号，例如 `V1.0.3`；留空则使用 `package.json` 中的版本。

工作流会先运行单元测试和类型检查，然后分别在 macOS、Windows 与 Linux 原生运行器上构建现代 x64/arm64 安装包，并在 Windows 运行器额外构建 Win7 x64 兼容包，最后把各平台产物上传到本次 Actions 运行记录中。macOS 会按架构拆分到 `macos-15-intel`（x64）和 `macos-15`（arm64）运行器，避免 PaddleOCR 依赖的 `sharp` native binding 被交叉打成错误架构。推送以 `v` 或 `V` 开头的版本标签时，还会自动完成以下发布步骤：

1. 使用标签中的版本号同步安装包版本；
2. 汇总三个平台的安装包及独立 Windows 矩阵任务上传的两份便携 ZIP（`packages-windows-portable`）；该任务只上传 ZIP，不上传安装版更新元数据；
3. 对汇总后的全部安装包与两份 Windows Portable ZIP 生成 `SHA256SUMS`；
4. 新 Release 先以草稿状态创建，上传所有安装包、`latest*.yml`、`.blockmap` 与校验和后再正式发布，避免客户端读取到不完整的更新资产。

两个 macOS 架构任务会先分别生成 `latest-mac-x64.yml` 和 `latest-mac-arm64.yml`，发布阶段再合并为 electron-updater 使用的 `latest-mac.yml`。

macOS 流水线支持签名发布和未签名发布两种模式：

- 五个 Apple 发布 Secret 全部配置时，CI 按架构使用 `npm run dist:mac:x64:ci` 或 `npm run dist:mac:arm64:ci` 强制完成 Developer ID 签名、Apple 公证，以及 `codesign`、`stapler`、`spctl` 验证；签名证书必须是 `Developer ID Application`，且必须属于固定团队 `TeamIdentifier=499QMYBXLR`；
- 通过 `workflow_dispatch` 手动触发或推送版本标签时，如果没有配置任何 Apple 发布 Secret，CI 按架构使用 `npm run dist:mac:x64:unsigned` 或 `npm run dist:mac:arm64:unsigned`，生成 x64/arm64 的未签名 DMG 与 ZIP；版本标签构建会把这些产物上传到 GitHub Release；
- 只配置了部分 Secret 时，CI 会列出缺少的名称并停止，避免把错误配置误判为已签名发布；
- 任意自定义名称（例如 `LOCAL`）不会被工作流读取，必须使用下表中的准确名称。

如需正式发布，请在仓库 **Settings → Secrets and variables → Actions** 中配置以下 Repository secrets：

| Secret | 内容 |
| --- | --- |
| `MACOS_CERTIFICATE_BASE64` | 包含私钥的 `Developer ID Application` `.p12` 证书 Base64 单行文本 |
| `MACOS_CERTIFICATE_PASSWORD` | 导出 `.p12` 时设置的密码 |
| `APPLE_API_KEY_P8` | App Store Connect API Key 的 `.p8` 完整文本（包含首尾标记） |
| `APPLE_API_KEY_ID` | App Store Connect API Key 的 Key ID |
| `APPLE_API_ISSUER` | App Store Connect API Key 的 Issuer ID |

可使用以下命令把 `.p12` 转为单行 Base64，再将输出完整写入 `MACOS_CERTIFICATE_BASE64`：

```bash
base64 < DeveloperIDApplication.p12 | tr -d '\n'
```

未签名模式会显式关闭证书自动发现与公证，并使用不依赖 Apple 证书的 ad-hoc 签名重新封装应用，避免 Apple Silicon 包残留无效签名。该模式不需要开发者证书或 Apple 账号，产物可以进入 GitHub Release，但可能被 Gatekeeper 阻止。未签名包仍可手动安装；应用内自动替换前必须通过代码签名校验，因此未签名或签名不匹配的更新会降级为手动安装。只有更新清单无法提供可直接下载的 DMG 时，才会打开 GitHub Release 作为兜底。

如果历史版本使用 `Apple Development` 签名、其他签名或未签名，macOS 原生更新器都可能因为签名要求不同而拒绝覆盖。此时直接从 GitHub Release 下载 DMG 并手动覆盖旧版本即可。自动替换要求当前应用与更新包都通过代码签名校验，并且更新包 Bundle ID、版本和目标固定路径均匹配。

#### 安装未签名的 macOS 安装包

仅当安装包来自本仓库可信的 GitHub Actions 或 Release，并且你确认文件来源无误时，才使用下面的处理方式：

1. 将“划词翻译”手动安装到 `/Applications/划词翻译.app`；如果从 DMG 或其他路径运行，应用会自动降级为手动升级；
2. 在 **设置 → 关于** 点击“下载并打开 DMG”，等待更新包保存到“下载”文件夹并打开安装界面；如果自动解析失败，可使用“打开发布页”手动下载；
3. 把“划词翻译”拖入“应用程序”并覆盖旧版本；
4. 回到设置页，点击“解除 macOS 隔离属性”，确认后再启动应用。也可以在终端手动执行下面的固定命令。

```bash
xattr -dr com.apple.quarantine "/Applications/划词翻译.app"
open "/Applications/划词翻译.app"
```

该命令必须在下载并覆盖应用后执行，无法在 GitHub Actions 打包阶段预先永久移除隔离属性。设置页只有在 DMG 下载成功并打开后才显示“解除 macOS 隔离属性”；用户完成拖拽覆盖并主动点击该按钮后，应用会再次确认，然后只对固定路径 `/Applications/划词翻译.app` 执行该命令。应用不会调用 `sudo`，失败时会显示可手动执行的命令。固定安装路径、有效 sha512 和代码签名校验都满足时，新版会自动清除 quarantine 并重新启动，无需手动操作。

建议统一使用小写版本标签，例如发布 `v1.0.4`：

```bash
git tag v1.0.4
git push origin v1.0.4
```

### 测试说明

项目使用 Node.js 内置测试运行器，`scripts/run-tests.mjs` 会先用 esbuild 将 TypeScript 测试临时打包，再执行测试。测试覆盖：

- 划词手势、双击选词和选区锚点；
- 三种触发模式和快捷键保护；
- 剪贴板文本/图片保护与恢复；
- 自动中英互译和手动语言偏好；
- 代理配置构建与设置迁移；
- 钉钉语言适配、OAuth Token、错误分类和通道降级；
- 钉钉 ClientSecret 加密存储、清除和脱敏；
- 微软语言适配、Bing 页面临时参数解析、分块请求、会话刷新、错误分类、缓存重置和通道降级；
- 微软免配置迁移，以及设置页钉钉与微软配置 UI 契约；
- AI 协议适配（Ollama / OpenAI / Anthropic）、模型发现、API Key 加密存储与错误脱敏；
- OCR 引擎选择与回退、图像预处理、识别质量评分与文本清洗；
- 截图标注工具（矩形/椭圆/箭头/画笔/文字/马赛克）的几何与导出负载校验；
- 主题配色与明暗模式解析、界面语言解析与系统语言检测；
- 日志格式化、环形缓冲与导出。

提交代码前建议至少执行：

```bash
npm test && npm run typecheck && npm run build
```

## 常见问题

### 1. 划词后没有按钮或没有译文

- 确认已授予“辅助功能”权限；
- 确认设置中的触发方式不是“仅使用快捷键”；
- 如果是快捷键模式，请按已配置的快捷键；
- 完全退出旧进程后重新启动应用；
- 某些应用使用自绘控件或不支持系统复制，无法通过当前取词机制读取文本。

### 2. `npm install` 失败

- 确认 Node.js 版本不低于 18；
- 删除不完整的依赖后重新执行 `npm install`；
- 如果是原生模块编译错误，请安装 Xcode Command Line Tools，并确认当前 Node/Electron 架构匹配；
- 如果 npm 缓存权限异常，可临时使用项目内缓存：

  ```bash
  npm install --cache ./.npm-cache
  ```

### 3. 翻译失败或出现 `429`

公共 DeepLX 可能被限流，Google 可能受网络环境影响。应用会自动尝试后续通道；如果仍不稳定，建议使用[自建 DeepLX](#配置自建-deeplx)，并确认本地服务在线。

### 4. 自建 DeepLX 检测失败

- 确认 Docker 容器正在运行；
- 确认端口没有被其他程序占用；
- 确认地址包含正确的 `/translate` 路径；
- 代理模式为“系统代理”或“自定义代理”时，确认绕过规则保留 `localhost`、`127.0.0.1` 和 `<local>`；
- 在终端中用 `curl` 直接请求端点，排除应用之外的网络问题。

### 5. macOS 提示“应用已损坏，无法打开”

先确认本次 GitHub Actions 的 macOS 构建模式：五个 Secrets 完整时会生成签名公证包；五个 Secrets 全部缺失时会生成未签名安装包。未签名安装包首次打开时，可在确认来源可信后执行：

```bash
xattr -dr com.apple.quarantine "/Applications/划词翻译.app"
open "/Applications/划词翻译.app"
```

此前生成的未签名产物不会自动变成已签名包。未签名包仍可发布和手动安装；自动替换前必须通过代码签名校验，如果希望减少 Gatekeeper 提示并启用自动升级，再配置全部五个 Secrets 后重新构建。

如果需要排查已解压的应用，可运行：

```bash
codesign --verify --deep --strict --verbose=2 "/Applications/划词翻译.app"
xcrun stapler validate "/Applications/划词翻译.app"
spctl --assess --type execute --verbose=4 "/Applications/划词翻译.app"
```

未配置 Apple 发布凭据时生成的 GitHub Actions 和本地开发包仍可能被 Gatekeeper 阻止，也不属于经过 Apple 验证的发行包；确认来源可信后可以按上面的步骤手动安装。

如果应用内更新提示 `Code signature ... did not pass validation` 或“代码未能满足指定的代码要求”，说明当前应用与更新包的签名要求不一致。此时自动替换会被拒绝，请在设置页点击升级，应用会把对应架构的 DMG 下载到“下载”文件夹并打开；把“划词翻译”拖入“应用程序”覆盖旧版本后，回到设置页点击“解除 macOS 隔离属性”。该操作只解除 Gatekeeper 下载隔离属性，不会修复代码签名不匹配；如果无法解析 DMG，使用“打开发布页”手动下载即可。

### 6. 钉钉 Secret 保存失败

Electron `safeStorage` 不可用时，应用会拒绝写入明文凭证。请确认系统钥匙串/安全存储可用，并重新启动应用后再尝试；不要手动把 Secret 写入 `settings.json`。

### 7. Bilibili Index-Translate 检测失败

- 此通道无需 API Key；请先确认当前网络和代理能够访问 `index-translate.bilibili.com`；
- 应用已固定使用浏览器 User-Agent，并明确不发送 `Origin` 和 `Authorization`，以规避 Bilibili WAF 对浏览器扩展来源的拦截；
- 如果返回 HTTP 412，通常是网络中间层、代理或浏览器扩展重新注入了 `Origin`，请检查这些环节；
- 该接口属于 Bilibili 在线体验服务，可能限流、调整或停止提供；失败时运行时会自动降级到后续通道。

### 8. 微软翻译检测失败

- 此通道不需要 Azure 订阅密钥或 Region，请不要为它创建或粘贴密钥；
- 确认当前网络和代理能够访问 `www.bing.com`；
- 如果 Bing 拒绝临时网页会话或触发限流，请稍后重试；
- 建议保留 DeepLX、Google 或 MyMemory，使运行时可以自动降级；
- 如果 Bing 调整页面结构或反滥用策略，该非官方接入可能需要升级应用后才能恢复。

## 已知限制

- macOS 是当前主要运行验证平台；Linux AppImage 与 Windows NSIS 安装包已纳入发行流程，但全局划词、权限和快捷键仍应在真实目标设备上完成发布前验证；
- 应用内界面目前支持简体中文与 English；项目文档分别提供英文 `README.md` 与简体中文 `README.zh-CN.md`；
- 取词依赖系统复制能力，不保证兼容所有自绘文本控件、远程桌面或受限应用；
- 截图 OCR 需要本机具备可用的 OCR 引擎，系统 OCR 的可用语言取决于操作系统；Windows 7 使用 Tesseract.js WebAssembly，并内置简体中文、繁体中文和英文模型，其他语言首次识别可能联网下载，识别质量受截图分辨率、字体和背景复杂度影响；
- 翻译请求依赖网络和第三方服务，AI 通道、Bilibili Index-Translate、钉钉、微软翻译、自建/公共 DeepLX、Google 和 MyMemory 均可能受上游变更影响；其中 Bilibili Index-Translate 使用在线体验接口，微软通道使用非官方 Bing 网页接口，均可能在没有通知的情况下变化或停止工作；
- 单次输入最长处理 5000 个字符，部分兜底通道有更短的请求限制；
- GitHub Actions 在缺少全部 Apple 发布凭据时会生成未签名 macOS 测试包；该产物以及尚未签名的 Windows 安装包仍可能显示系统安全警告，正式 macOS 发布仍要求签名和公证；
- 项目暂未提供账号体系和云端同步；自动更新依赖 GitHub Release 元数据，macOS 非固定 `/Applications/划词翻译.app` 安装、未签名或签名不匹配构建，以及非 AppImage Linux 构建会降级为手动安装。
- Windows 7 兼容包仅支持 SP1 x64，不支持 32 位 Win7；OCR 固定使用 Tesseract.js WebAssembly，并内置简体中文、繁体中文和英文模型，只有其他语言首次识别可能联网下载；应用内检查更新使用轻量 GitHub Release API，不加载 `electron-updater`，只支持手动下载安装包覆盖更新。Electron 22 已停止安全更新，长期使用仍建议升级到 Windows 10/11。

## 后续方向

以下方向会根据实际需求逐步评估：

- 增加更多语言的应用内界面与文档；
- 接入更多可配置的翻译服务，并完善通道状态管理；
- 持续扩展 OCR 引擎覆盖与识别质量，改善低分辨率与复杂排版场景；
- 使用 macOS Accessibility API 增强对不支持复制控件的取词能力；
- 完善签名、公证、增量更新验证和发行监控；
- 完善 Windows/Linux 真机兼容性、代码签名和自动化发布。

## 参与贡献

欢迎提交 Issue、改进建议和 Pull Request。

建议的贡献流程：

1. Fork 项目并创建独立分支；
2. 先为新行为补充测试，再实现功能；
3. 保持 TypeScript 严格类型检查通过；
4. 不提交真实的钉钉凭证、DeepLX Token、个人配置或构建缓存；
5. 提交前执行：

   ```bash
   npm test && npm run typecheck && npm run build
   ```

6. 在 Pull Request 中说明变更内容、测试结果和可能的兼容性影响。

项目代码注释约定使用简体中文，并在新增或修改的注释中将创建者标记为 `zhenghq`。

## 友情链接

- [LINUX DO](https://linux.do/) —— 本项目在该社区分享

## 许可证

本项目使用 [MIT License](./package.json)。第三方翻译服务、DeepLX、钉钉开放平台及其接口分别受各自的服务条款和许可证约束，使用前请自行确认合规性。

---

## 维护说明

`README.md` 与 `README.zh-CN.md` 中的命令、目录和功能说明应与 `package.json`、`src/`、`tests/` 和 `docs/` 保持同步。新增翻译通道、修改权限模型、变更打包架构或调整凭证存储方式时，请在同一次变更中同步更新两个语言文件。
