# Tauri preview 数据隔离与正式导入待办

> 当前仅实现隔离数据契约，**没有迁移旧数据，也没有自动导入功能**。Electron 仍是正式入口。

## 根目录与职责

- 宿主必须通过 `MigrationData::new(app.path().app_data_dir()?.join("migration-preview"))` 注入独立根目录；不能传入 Electron `userData`。数据模块不查询 HOME、系统用户配置目录或 Electron 路径，不扫描其他目录，也不在构造时创建目录。
- preview 只在注入的目录内读取 `settings.json`、`translation-history.json`，仅写 `settings.json`；不创建、解密或读取任何凭据文件。
- 此次范围只有 `src-tauri/src/data.rs`、契约测试与本文。宿主命令接线和根目录选择由宿主实现者负责；前端默认值合并由适配层负责。

## 数据契约

| 接口 | 输入 | 返回及失败语义 |
| --- | --- | --- |
| `new(root: PathBuf) -> Self` | 显式 preview 根目录 | 无磁盘操作，不自动寻找旧目录 |
| `read_settings(&self) -> Result<Value, String>` | 无 | 原始 JSON 对象；缺失返回 `{}`；坏 JSON、非对象、I/O 错误明确拒绝 |
| `write_settings(&self, patch: Value) -> Result<Value, String>` | 仅接受 JSON 对象 | 每次重新读取现有对象，顶层浅合并后返回完整对象；非法补丁或坏文件不覆盖 |
| `read_history(&self) -> Result<Value, String>` | 无 | 读取 `{ schemaVersion, entries: [...] }` 中的原始 `entries` 数组，缺失返回 `[]`；坏 JSON、缺失/非数组 entries、I/O 错误明确拒绝，不修复原文件 |

### 无损边界

- 未涉及的未知字段、未来 schemaVersion 和嵌套 JSON 值保留；补丁显式提供的同名顶层字段整体替换（包括嵌套对象），不是递归合并，也不做字段删除推断。
- Rust 不执行 `normalizeSettings`，不改 schemaVersion，不把 `DEFAULT_SETTINGS` 写回磁盘。前端读取时复用 `src/shared/settingsDefaults.ts` 的 `DEFAULT_SETTINGS` / `normalizeSettings`；不能将规范化视图当成无损导入格式。
- “无损”指未修改字段的 JSON 数据语义，不保证空白、字段顺序或数值文本格式字节一致。未写入的历史文件保持原文。
- 写入在目标同目录用 `create_new` 创建唯一临时文件，Unix 权限 `0600`，完整写入并 `sync_all`，关闭文件后调用平台原子替换接口：非 Windows 使用 `rename`；Windows 显式调用 `MoveFileExW` 并设置 `MOVEFILE_REPLACE_EXISTING`，同时支持首次创建及覆盖已有设置，不启用跨卷复制回退。Windows 路径通过 UTF-16 编码并拒绝内嵌 NUL。失败返回错误并尽力清理本次临时文件，绝不先删除原设置文件。其他遗留临时文件不会复用、自动导入或删除。
- 进程内写锁覆盖读取、合并和替换，可防止同进程多窗口/多实例丢失补丁；**不提供跨进程事务**。正式允许多个 preview 进程前需增加实例限制或跨进程锁。
- 同目录替换提供文件可见性的原子性，不等同于断电恢复保证：尚未做目录 fsync、崩溃注入、跨平台文件系统矩阵验证；异常退出可能留下临时文件。
- 历史只有只读接口，不提供收藏、删除、清空或新增；宿主必须明确拒绝尚未迁移的写请求，不能空成功。此阶段只验证历史容器结构，不规范化记录或保证未来记录能被现有 UI 展示。

## Electron 旧路径清单（仅源码盘点，未读取真实数据）

以 **Electron 运行时 `app.getPath('userData')`** 为权威根目录，不能从 Tauri identifier 推断。常见位置示例：macOS `~/Library/Application Support/<应用名>`、Windows `%APPDATA%/<应用名>`、Linux `${XDG_CONFIG_HOME:-~/.config}/<应用名>`；开发版、便携版与产品名称变更可能不同，应由用户确认原应用实际路径，不遍历猜测。

| 相对旧 userData 的路径 | 源码依据及内容 | 正式导入处理 |
| --- | --- | --- |
| `settings.json` | `src/main/settings.ts`，默认值及升级规则见 `src/shared/settingsDefaults.ts` | 显式选择、对象校验、备份后导入副本，保留未知字段；不得自动触发 Electron 的保存升级 |
| `translation-history.json` | `src/main/translationHistory.ts`，`{ schemaVersion: 1, entries: [...] }`；根目录来自 `src/main/index.ts` 的 `getDirectory: () => app.getPath('userData')` | 核验版本与条目、顺序及收藏字段，未知版本先拒绝或提示；本轮仅支持 preview 副本只读 |
| `ai-credentials.json` | `src/main/index.ts`、`src/main/aiCredentials.ts`，`{ version: 1, aiApiKey: <base64 密文> }` | Electron `safeStorage` 兼容待办，不能直接当成可用 API Key |
| `credentials.json` | `src/main/index.ts`，钉钉凭据 | 单独的凭据兼容评审，不自动复制或解密 |
| `deepgram-credentials.json`、`whisper-credentials.json`、`dashscope-credentials.json`、`openai-realtime-credentials.json`、`gemini-live-credentials.json` | `src/main/index.ts` 中各凭据 store 的路径 | 分提供方核验版本及安全存储绑定，未完成时要求用户重新授权/录入 |

`ai-credentials.json` 中的 base64 只是密文编码，不是安全存储的替代品。`safeStorage` 的可用性和解密能力取决于原 Electron 平台及系统账户安全存储上下文；不得假定 Rust/Tauri 可以直接读取，亦不得降级明文或输出密钥日志。本轮未做任何密文解密或兼容性实验。

## 正式导入待办（未实现）

- [ ] 用户显式授权并选择源目录，仅复制到隔离目标；冻结写入或检测源变化，确保设置/历史备份一致，绝不原地升级旧文件。
- [ ] 导入前记录版本与备份校验信息，校验对象、历史结构、未知版本、错误 JSON、权限及磁盘空间；失败时保留原始文件并展示可恢复错误。
- [ ] 对照前端规范化规则验证全部设置及未知字段往返，定义冲突策略与重复导入行为；测试使用脱敏夹具，不使用真实 userData。
- [ ] 定义系统安全存储方案及显式凭据重授权路径；如需旧宿主参与交接，另行审计受控通道，不能导出明文文件、记录日志或直接复用 base64 密文。
- [ ] 为历史正式写入补齐排序、去重、收藏、删除及并发策略；完成全量 API/视觉/功能与各操作系统验证，方可考虑切换正式入口。
- [ ] 在 Windows 实机执行已添加的连续覆盖及文件被占用回归测试；继续核验不同文件系统、权限不足、磁盘满、崩溃及断电恢复；确定跨进程锁/单实例策略及备份恢复流程。Windows 原子覆盖实现已补齐，不能将当前 macOS 绿灯当作 Windows 实机验证。

## 回滚

1. 退出 preview，继续使用保留的 Electron 正式入口。旧 userData 在本阶段不被访问或修改，无需反向导入。
2. preview 的设置仅存在其 `app_data_dir/migration-preview`，不会同步回 Electron；回滚后看不到这些修改是预期行为。需要保留时先备份该独立目录，不要覆盖旧目录。
3. 不自动删除 preview、旧设置、历史或凭据。正式导入上线后也必须保留只读旧备份与可回退版本，不能承诺跨版本回写兼容。
4. 坏 JSON 时停止写入，保留原文件，人工确认备份后再恢复；不要把“默认值仍能展示”误认为损坏已修复。

## 测试与 TDD 证据

执行 `npm test -- tests/tauri/tauriDataContract.test.ts`。测试创建系统临时 Cargo 工程，只依赖 `serde_json`，直接将本仓库 `data.rs` 作为库执行 Rust 单测；编译产物和夹具均在临时目录，结束清理，不启动 Tauri/Electron。需要 Rust/Cargo 和可用的 crates 缓存或 crates.io 网络；不要求下载完整 Tauri GUI 依赖。

- RED：先写 9 个 Rust 行为测试及契约入口，接口为未实现占位，真实输出 `test result: FAILED. 0 passed; 9 failed`。首次离线依赖解析失败不是行为红灯，更新依赖索引后重新执行得到上述断言红灯。
- GREEN：实现对象校验、原始值合并、同目录临时写入与 rename、只读历史后，同一命令通过。
- 补充回归：旧 inode 硬链接不被截断、进程内不同实例并发补丁不丢字段；共 11 个 Rust 单测。覆盖缺失文件不创建目录、邻接假旧数据不读取、未知字段往返、非法对象、损坏文件、I/O 错误及遗留临时文件不被修改。

### 第 2 轮：Windows 显式覆盖修复

- 先新增 Windows 替换策略源码契约检查，旧实现因缺少显式 Windows 原子覆盖分支产生红灯（1 项失败）；macOS 不能复现 Windows 系统调用行为，此红灯不是 Windows 行为实测。
- `write_settings` 统一经过内部 `atomic_replace`，Windows 分支无新增依赖，使用 `kernel32` 的 `MoveFileExW(MOVEFILE_REPLACE_EXISTING)`，保留原来的同步落盘、失败清理及错误传播流程。
- 新增含中文目录的首次写入及第 2/3/4 次覆盖行为测试，断言读回完整补丁结果、未知字段保留且无残留临时文件；该测试不限定平台，可直接在 Windows 执行。
- 新增 `#[cfg(windows)]` 测试：使用不共享删除权限的打开句柄占用目标，断言覆盖失败时原文保留且临时文件被清理，释放句柄后可再次覆盖。
- 当前 macOS 执行 `npm test -- tests/tauri/tauriDataContract.test.ts`：2 个 TypeScript 测试及 12 个 Rust 测试通过；Windows 专用第 13 个 Rust 测试尚未运行。没有 Windows 运行时及目标工具链，未声称通过 Windows 编译或实机验证。

未测试真实用户数据、正式导入、凭据可移植性、桌面完整宿主和 Windows/Linux 实机；这些仍为切换门禁，不作为“数据已迁移”的证据。
