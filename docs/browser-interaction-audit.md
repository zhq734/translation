# B3：真实业务脚本浏览器审计

创建者：zhenghq。执行日期：2026-12-23。

## 结论

**所测 12 个交互断言通过，但整体运行时门禁失败（退出码 1），不能称全功能通过。**

- 真实 Chrome，两个入口：设置页、翻译弹窗。执行原 `src/preload/index.ts`、`createElectronBridge`、原 locale/theme bootstrap、原 settings/popup 完整业务脚本；保留原 HTML 结构、CSS、CSP。
- 宿主是明确的内存合成夹具，不是 Rust、Electron 或系统 WebView；不读真实剪贴板/设置/历史/凭据，不请求翻译服务，不下载组件。
- 设置初始化、导航 hash、明暗/预设/语言切换、页内切换保留主题；手动翻译事件打开、输入/提交/结果渲染；复制确认前不记录成功、失败提示、成功结果及清空草稿，共 **12/12**。
- **发现缺口**：设置页 `void window.api.getRealtimeSubtitleStatus().then(...)` 收到未迁移频道拒绝后，产生未处理 rejection。`diagnostics.settings.errors` 记录 `subtitle:get-status`；整体门禁明确失败，不给未迁移能力虚构可用状态。
- 文档能力请求被拒后，真实 popup 回退为文档按钮 **disabled=true**，不是隐藏；设置页按原逻辑显示不支持。组件列表请求拒绝由原脚本捕获并显示读取失败。历史列表未在本次交互中打开，未迁移功能不计为通过。

## 复现及证据

```sh
# 默认不打开浏览器的最小测试
node scripts/run-tests.mjs tests/scripts/browserInteractionAudit.test.ts
node --check scripts/browser-interaction-audit.mjs
# 需要已连接 agent-browser-cli；当前因字幕未迁移拒绝而按预期非零退出
node scripts/browser-interaction-audit.mjs
```

产物在被忽略的 `.tmp-browser-parity/B3/`，交接需另带该目录：

- `report.json`：12 个断言、两页宿主调用/错误、17 个资源请求、范围和 `passed=false`。
- `run.log`、`run.exit`：最终完整输出及退出码 1。
- `driver.js`：本轮实际浏览器驱动。
- `final.png`：清空草稿后的真实 popup 截图，主 agent 已查看；不是翻译结果截图，也不是差分基线。
- `attempt-1.json`：最初误用不存在的 appearance 页签而中止；修正为原项目 ai/general 页签，不改产品。
- `attempt-2.json`：12 交互断言通过但最初判定遗漏运行时错误的证据。独立只读验收指出后增加门禁测试，真实红灯后修复：完整覆盖/运行时错误/坏资源/清理失败均纳入判定，再真实重跑保留最终失败。

首个测试脚本 RED 由于模块相对路径错误，不能用作功能缺失的 TDD 证据；有效门禁 RED 为新增 `auditPassed` 回归，在实现缺失时 3 通过/1 失败，GREEN 为实现后 4/4 通过。布局和交互审计最小测试合计 8/8 通过。

## 限制与安全边界

- 原第三路子 agent 超时无成果，主 agent 缩小到两页接管；不能将原 swarm 状态中的 blocked 改称已通过。
- DOM `.click()`/派发输入事件不是可信物理键鼠；没有验证系统快捷键、可访问性完整性、窗口尺寸协议或复制至系统剪贴板。复制只验证原页面 → preload → 兼容桥 → 合成宿主的应答契约。
- 夹具的窗口/IPC 响应只用于驱动 UI，不替代 Rust 权限和原生实现验证；未知及未迁移请求明确拒绝，不使用全成功 Proxy。
- iframe 固定审计空间不是 popup 正式窗口大小，最终截图不作为布局矩阵。布局矩阵另见 [browser-layout-audit.md](browser-layout-audit.md)。
- 仅绑定 127.0.0.1，HTTP 静态资源固定白名单，自有后台 tab，不抢占共享前台、不重启 daemon；关闭 tab 失败仍关闭 server 并将错误计入门禁。
- import 脚本默认不运行浏览器；无新增依赖，无修改产品行为。实际 Tauri 平台功能和跨内核视觉门禁仍未通过。

## 集成核验

- 最终 `npm test`：4409 项，4403 通过、0 失败、6 默认浏览器跳过；六项浏览器另按显式开关取得通过证据，不能把默认 skip 写成该命令已覆盖。
- `npm run typecheck` 通过；新增两份审计测试另用 `tsc --noEmit --target ES2022 --module ESNext --moduleResolution Bundler --skipLibCheck --strict` 检查通过。首次布局测试导入 `.mjs` 缺声明（TS7016），改为现有 Node `createRequire` 方式后通过，无新增声明文件或依赖。
- 两个审计脚本 `node --check`、`git diff --check` 通过；80 个 renderer/preload 资源哈希相对本轮基线无变化。
- 独立只读验收复核确认：错误门禁与关闭 tab 后仍清理 server 已收敛；验收未重跑浏览器/单测，实际执行结果由主 agent 日志提供。
- 本轮未重做原生桌面联调、Rust 构建、Windows/Linux 安装、签名与体积实测；不扩大浏览器审计结论。
