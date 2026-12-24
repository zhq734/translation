# 可选组件与安装包瘦身

> 创建者：zhenghq · 更新：2026-12-23

## 当前行为

- 基础应用启动不下载资源。设置 → OCR → 可选组件可查看状态、安装、取消和重试。
- 新用户默认系统 OCR，Tesseract 默认关闭。仅显式选择 Paddle 才授权准备整套运行时及模型；旧 `auto` 降级只读取已安装缓存，不下载。Linux 无统一系统 OCR，需用户主动选扩展；Win7 保留原兼容通道。
- Paddle macOS ARM64 运行时已公开，正式安装包可按需下载；其他平台尚未发布。第三方许可审查仍未完成，见 [系统优先与架构迁移](native-first-architecture.md)。
- PDF 导出缺少字体时确认并下载。渲染器预览字体及 OFL 许可继续随包分发，避免预览依赖网络；不再额外携带 PDF 专用字体副本。
- 缓存安装后可离线使用，但在线翻译通道本身仍需要联网。用户取消或网络故障只影响依赖此资源的操作，不影响基础翻译；相关操作可能需要重试。
- 兼容旧版随包资源与开发环境资源；因此开发环境可能显示“可离线使用”，无需下载。

| 固定组件 ID | 内容 | 精确字节数（含许可） | MiB | 许可 |
| --- | --- | ---: | ---: | --- |
| `paddle-models` | PP-OCRv4 检测模型、识别模型、字典、MIT 文本 | 15,595,171 | 14.87 | MIT |
| `pdf-font` | Noto Sans SC 静态 TTF、OFL 文本 | 10,544,945 | 10.06 | OFL-1.1 |

大文件存放在 GitHub Releases，Pages 只提供 `components/catalog-v1.json`。客户端**仅使用内置固定清单**，不自动信任 Pages 返回的地址或摘要；更新组件版本需发布新应用。纯数据清单不支持远程代码；另有随应用内置审核的 `paddle-runtimes.json` 固定平台运行时清单，不接受官网下发新代码定义、不执行 npm 安装或任意插件。

## 缓存与失败恢复

目录为 `app.getPath('userData')/components/<id>-<version>`；便携版沿用启动时重定向后的 userData，不回退到系统 AppData。

1. 完整文件集合、固定 ID、许可、版本、官方 HTTPS 地址、大小上限均受校验，渲染器不能提供 URL 或本地路径。
2. 同组件确认/下载请求合并。确认前不联网，下载使用现有代理会话及更新进度器。
3. 检查磁盘余量（资源总大小 + 16 MiB），写入同盘随机 `.staging-*` 目录。
4. 逐文件流式校验精确大小和 SHA-256，同步文件后原子重命名为版本目录。文件直接下载，**没有解压步骤**。
5. 每次发现已安装缓存时校验所有文件，拒绝符号链接、长度或摘要不符的缓存。保留其它版本目录，不自动加载不匹配的版本。
6. 取消/失败清理本次 staging，旧版本不受影响。纯数据单组件不超过约 15 MiB，Paddle ARM64 候选约 63.49 MiB，**当前不做断点续传**，重试重新下载。崩溃/强制终止遗留的 `.staging-*` 不会被加载，可在应用完全退出后人工清理。

旧版本保留用于回滚，不等于任意旧版本自动兼容。需要离线部署时，可在可联网环境中使用同版本应用的设置入口预装资源，再随便携 userData 分发；不要修改清单摘要绕过校验。

## 发布顺序（必须先资源、后应用）

以下步骤会创建远程资源，需要由维护者执行；本次开发未执行上传。

1. 提交代码前运行：
   ```sh
   npm test
   npm run typecheck
   npm run build
   npm run document:smoke
   npm run components:check
   ```
2. 更新资源时运行 `npm run components:prepare`，同时检查内置清单和 `site/components/catalog-v1.json` 的差异。版本由文件集合摘要派生，不手工改版本/摘要；新文件必须保留许可。
3. 推送后，在对应分支手动运行 `.github/workflows/components.yml`（“发布不可变可选组件”）。它准备 6 个文件，创建非 latest 的 `components-v1` Release，仅上传缺失文件，**不覆盖同名资产**，再从公开地址流式回验全部长度和摘要。若同名资产错误，停止发布并生成新资源版本，不使用 `--clobber`。
4. 部署 Pages（现有 `.github/workflows/pages.yml`），检查官网 `/translation/components/catalog-v1.json` 可访问。
5. 运行 `npm run components:verify-published`。正式打包 CI 同样强制此检查；资源未发布、404 或内容不匹配时，CI 会拒绝生成应用包，防止交付功能无法初始化的安装包。
6. 最后运行多平台打包工作流，检查 `size-*` artifacts、构建摘要与各平台功能，再发布应用。

回滚：发布/安装旧应用版本；不要覆盖旧 Release 组件。缓存按版本隔离，旧版本目录仍在时可复用。仅删除组件缓存不会删除设置、翻译记录或文档，但下次相关操作需要联网重装。

## 验证证据与边界

2026-12-23 本地 macOS ARM64，Electron 33.4.11：

| 产物 | 字节 | MiB |
| --- | ---: | ---: |
| 既有旧 DMG（2026-11-04） | 331,259,842 | 315.91 |
| 仅平台裁剪阶段 DMG | 220,480,778 | 210.27 |
| 纯资源按需阶段 DMG | 193,595,642 | 184.63 |
| 纯资源阶段应用签名前逻辑文件总计 | 531,085,875 | 506.48 |

旧 DMG 非同一源码受控构建，约 41.6% 降幅是观察对比；同次实施两阶段 DMG 相差约 25.64 MiB。报告中的 app 大小为普通文件逻辑字节数，不跟随符号链接，不等同 Finder 磁盘占用。

- 真实 asar 检查：仅保留哈希预览 TTF 和 OFL；无 OTF、原始 PDF TTF、PP-OCRv4/PP-OCRv6 模型或异平台/架构原生库。
- 本地 DMG 使用 ad-hoc 签名且关闭公证，仅用于体积/内容验证，不替代正式 Developer ID 签名与公证。
- 全量测试：4361 项，4355 通过、6 跳过、0 失败。覆盖零网络启动、确认、并发、取消重试、空间不足、摘要/长度错误、旧版本保留、symlink、指定 userData、worker 消息路由和远端发布校验（注入网络）。
- `npm run document:smoke`：Electron 中真实 Canvas 绘制、2 页 PDF 解析和导出回读通过；中文和 OCR 文本可检索。此冒烟读取开发字体，不等于已验证公网首次下载。
- Windows/Linux 的两种架构执行打包过滤器测试，尚未进行本次真实构建/安装验收；便携路径通过自动化注入验证，尚未实机首次下载。
- 未执行远程资源上传、Pages 部署、真实公网下载及设置页交互验收；发布前必须补齐。可在新 userData 中断网启动，再联网首次 OCR/PDF、取消、重试、退出重启后离线复用进行验收。

## 本轮整套 Paddle 外置（开发候选）

2026-12-23 的本地开发包 `dist-slim/native-first-final/SelectionTranslator-0.1.0-mac-arm64.dmg` 实测 161,739,396 字节（154.25 MiB），较上轮减少 30.38 MiB（16.46%），两次不是完全同源码受控构建。签名前应用 425,931,725 字节，asar 141,871,749 字节。最终复验数据如有变化见下文。真实 asar 通过无 Paddle/ONNX/Sharp 内容门禁；文档 Canvas 仍保留。

运行时 198 文件、66,578,426 字节，`releaseReady=false`、`published=true`，仅 macOS ARM64；独立目录真实 OCR 识别出 3 行。正式包允许下载公开资源，加载时 ad-hoc 宿主验证原生签名完整性，Developer ID 宿主要求同团队签名。第三方许可审查未完成，不能视为完成许可清关的正式发行。

## 为什么还不是 30 MB

Electron 本身仍占主要空间；Paddle 已从基础包排除，但其它文档/兼容依赖仍在。系统 WebView/Tauri 与原生 Swift 路线比较、MSnip 固定源码证据、许可限制、迁移阶段和正式启用条件见 [系统能力优先与轻量架构迁移](native-first-architecture.md)。Electron 替换尚未实施，不承诺迁移前可达 30 MB。

## 最终本地回归（本轮）

- `npm test`：4370 项，4364 通过、0 失败、6 跳过。
- `npm run typecheck`、`npm run build`、`npm run components:check`、`git diff --check` 通过。
- `npm run document:smoke`：Electron 33.4.11 / ABI 130 下完成真实 PDF 解析、扫描页栅格化、导出与文本回读。
- `scripts/smoke-paddle-runtime.mjs`：独立运行时目录分别通过 Node 22 和 Electron 33 的 `ELECTRON_RUN_AS_NODE=1` 测试，各识别 3 行；这不代表 hardened runtime / GUI / 公证已通过。
- 最终 DMG：`dist-slim/native-first-final/SelectionTranslator-0.1.0-mac-arm64.dmg`，161,739,396 字节。构建中真实 afterPack 内容门禁通过；ad-hoc 签名，未公证，仅开发验收。
- 未执行远程上传、Pages 部署或真实公网下载回验；运行时未批准发布，正式上线前必须补齐 `native-first-architecture.md` 的阻塞项。
