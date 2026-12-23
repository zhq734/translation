## Context

现有 Electron 主进程包含窗口、截屏、全局钩子、网络代理/流式翻译、凭据、文档、网页和实时字幕；九页 HTML/CSS 与纯 TS 可复用。旧 Paddle Node/N-API 扩展不能直接装进 Rust 宿主。用户要求功能及界面不变，因此这是渐进迁移而非替换空壳。

## Goals / Non-Goals

**Goals:** 独立 Tauri 2 构建；保留完整界面/API；系统优先；重型功能按需；逐平台可证明的等价与无损回滚。

**Non-Goals:** 不删除功能来达到30MB；不捆绑整套Node后端宣称瘦身；不直接推送预览包；不在没有证据时承诺系统WebView像素一致。

## Decisions

1. 并行原生宿主、前端兼容桥、隔离数据、验收矩阵四个agent，明确文件所有权并独立验收。最终集成和全量检查由主agent执行。
2. 使用独立 Vite 构建复用既有九页，别名现有preload的Electron依赖为固定受控桥，不改原 HTML/CSS；比新建界面更能保证一致。异步监听建立后才执行页面模块。必要的页面脚本适配必须同时回归 Electron，不能把源码复用当作视觉等价证据。
3. Rust命令仅legacy_invoke/send，内部固定频道、窗口权限与输入校验；未知能力明确拒绝，不能空实现伪成功。正式完成前矩阵保持未批准。
4. preview独立identifier/数据目录，不覆盖旧用户数据；正式导入需兼容schema、原子备份/复制、旧凭据解密重存，不默认双写。
5. 开发入口与正式入口并存；系统OCR/语音/剪贴板/捕获等逐项原生接替，重型扩展必须独立协议/许可/签名/固定摘要校验，不能默认重用旧N-API ABI。

## Risks / Trade-offs

- [WebView字体/布局差异] → 同设备同DPI、各主题与尺寸截图对比及交互回归，未通过不得正式替换。
- [新旧数据路径与凭据加密不兼容] → 隔离预览、显式导入、源数据只读备份、旧包可回滚。
- [大量平台集成尚待移植] → 全API/页面矩阵pending；保留原正式包而非屏蔽功能。
- [扩展许可/签名/网络尚未闭环] → 不放开发布门禁；系统能力兜底不能宣称扩展可用。
- [Windows/Linux系统依赖] → WebView2/WebKitGTK前置及额外下载单独计量；Win7旧线不默认迁移。

## Migration Plan

先验证真实可交互小闭环与包体，再迁移全部翻译通道/流式代理/凭据/历史；接着系统集成、字幕与文档/网页/扩展；最后执行三平台功能/视觉/数据/签名/更新/离线矩阵。所有必要条目有证据后才启用正式切换。之前回滚只需继续原Electron入口，独立preview数据不会覆盖原数据。

## Open Questions

系统WebView现有透明窗口、多屏DPI和字体渲染实测；不同平台OCR及截图能力；重型OCR原生/独立进程协议；文档Canvas替代与导出等价；正式凭据迁移与旧版本更新兼容。

## 状态

并行迁移基础已集成，尚未完成全功能/样式等价验证，不可替换正式包。机器可读矩阵参见 `tauri-feature-parity.json`。OpenSpec本地变更：`migrate-tauri-native-first`（目录被既有全局ignore，本文为可跟踪副本）。

### 2026-12-23 集成记录

四个实现 agent 分别负责原生宿主、原界面兼容桥、隔离数据、验收矩阵；另设独立验收 agent。桥和矩阵验收通过。宿主首轮的设置初始化、复制错误传播问题已由主 agent 集成修复，并经原独立验收者复验通过；这不代表真实桌面闭环已验收。数据分片仍因缺少 Windows 编译及实机证据而阻塞，未将 dispatcher 的 blocked 改写成 done。

已实现：

- 独立 Tauri 2 预览入口、标识和数据目录，不覆盖原 Electron 设置或历史，不自动导入凭据。
- 原九页独立构建、完整 preload API 兼容层、受限频道/窗口权限、监听取消竞态处理；未迁移能力明确报错。
- 原生托盘、固定 Alt+M、剪贴板及 Google 手动翻译接线；设置初始化使用真实预览状态，不伪报 OCR、其他快捷键或更新可用。
- 复制改为宿主应答后再提示成功，7 处页面调用等待结果；Electron 保留旧单向处理器兼容。涉及 popup、selection、ocr-result、settings 页面脚本及 preload，不改 HTML/CSS。
- 独立数据根下的原子设置补丁、坏数据拒绝、未知字段保留及只读历史；Windows 覆盖替换代码已补，尚未通过 Windows 验收。
- 覆盖全部 API、九页、平台及视觉的切换门禁，`releaseReady=false`。

本机检查结果（macOS，Rust 1.96；不是跨平台或远端 CI 结论）：

| 检查 | 结果 |
| --- | --- |
| `npm test` | 4,401 项，4,395 通过、6 跳过、0 失败；跳过项为需额外浏览器环境的真实页面测试，不算视觉验收通过 |
| `npm run typecheck` | 通过 |
| `npm run tauri:check` / `npm run tauri:test` | 通过；默认桌面特性下 20 项 Rust 测试通过 |
| `cargo test --locked --no-default-features --manifest-path src-tauri/Cargo.toml` | 独立验收者执行，19 项通过；无 GTK/WebKit/Tauri 桌面依赖 |
| `cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings` | 通过 |
| `npm run tauri:build:renderer` | 九页构建成功；仍有 PDF.js eval / 大 chunk 警告 |
| `npm run build` | 原 Electron 构建通过；不代表已重新打安装包 |
| 源资源核对 | 相对迁移前本机 81 项哈希基线，仅上述 5 个 TS/preload 文件变化；HTML/CSS 无变化。这不等于相对 Git HEAD 无变化，也不证明 WebView 像素一致 |

CI 的 verify 步骤已显式配置 Rust 1.90.0；原设置初始化契约测试保留 `--locked --no-default-features`，去掉对预热离线缓存的要求，启动/超时/非零退出均明确失败。新增门禁先红后绿，独立验收通过；尚未在远端干净 CI 或实际 Rust 1.90 上运行。现在执行 `npm test` 需要 Cargo，首次运行需要获取纯 Rust 测试依赖。

### 任务快照与下一阶段

- [ ] 1.1 原生宿主：实现和定向复验已通过，真实 WebView 窗口/托盘/快捷键/剪贴板/联网翻译闭环未验收。
- [x] 1.2 原九页兼容桥和独立构建。
- [ ] 1.3 隔离数据：Windows 原子覆盖仍待平台验收。
- [x] 1.4 全 API/页面及正式切换门禁。
- [x] 1.5 主 agent 集成检查，记录必要源码差异及未验收项。
- [ ] 2.1–2.8 全翻译通道/AI/代理/凭据/历史收藏；划词/截图/系统 OCR/语音；文档/网页/字幕；原生按需组件；正式数据导入；九页真实视觉；三平台安装/签名/更新/离线/体积；最终切换。

共 13 项任务，完成 3 项。下一阶段先补真实桌面最小闭环和 Windows 数据证据，再按功能域继续迁移。当前 popup 的文档能力检查和历史调用等仍有未迁移行为；九页产物存在不等于九页可完整使用。未发布预览、未切换正式包、未实测最终 Tauri 安装包；25–40 MiB 仍只是早期估计，不是达标结论。

### 2026-12-23 浏览器统一验收补充

- 多 agent 原 B1/B2 已完成独立验收，B3 超时后由主 agent 缩小为 settings/popup 真实脚本审计接管；原调度 blocked 状态保留，不冒充全任务通过。
- 九页 × 五主题 × 三模式 × 双语言 × 双尺寸 **540/540 布局场景通过**，18 截图；system 实际仅 light、业务脚本剥离，不能替代 WebView 对照。[范围与证据](browser-layout-audit.md)。
- 原六项浏览器 case 已分别取得通过记录，0 跳过：设置动效、工具栏沙盒外串行复查通过；焦点修正测试副本遗漏的祖先 fieldset 禁用后，真实 30 批/1700 字段/260 键盘控件通过；产品 CSS 未变。[原失败和复查](browser-existing-regression.md)。
- 两页真实 preload/桥/业务脚本的 12 交互断言通过，但字幕状态拒绝产生未处理 rejection，**运行时门禁失败，exit 1**；已添加错误不能被通过数掩盖的红绿测试。[业务审计](browser-interaction-audit.md)。
- 本轮开始时的 80 个 renderer/preload 资源 SHA-256 均未变化。仅新增审计脚本、单测、文档并修正一处测试夹具；未改产品界面/功能，不触碰真实用户数据。正式入口保持 Electron，`releaseReady=false`，跨 OS/WebView/真实重型功能、签名包体仍待验。
