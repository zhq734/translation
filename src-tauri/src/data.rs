use serde_json::{json, Value};
use std::{
    fs::{self, OpenOptions},
    io::{ErrorKind, Write},
    path::PathBuf,
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex,
    },
};

static NEXT_TEMPORARY_FILE: AtomicU64 = AtomicU64::new(0);
// shortcut: 锁仅覆盖当前进程，允许多个 preview 进程同时写入前需增加跨进程锁。
static SETTINGS_WRITE_LOCK: Mutex<()> = Mutex::new(());

/// 原子替换同目录文件；参数为临时路径和目标路径，返回替换结果，失败不删除目标。@author zhenghq
#[cfg(not(windows))]
fn atomic_replace(from: &std::path::Path, to: &std::path::Path) -> std::io::Result<()> {
    fs::rename(from, to)
}

/// Windows 同卷原子覆盖；参数为临时路径和目标路径，返回系统调用结果，禁止先删目标。@author zhenghq
#[cfg(windows)]
fn atomic_replace(from: &std::path::Path, to: &std::path::Path) -> std::io::Result<()> {
    use std::os::windows::ffi::OsStrExt;

    #[link(name = "kernel32")]
    extern "system" {
        /// 调用系统移动接口；参数为 UTF-16 源/目标和标志，返回非零表示成功。@author zhenghq
        fn MoveFileExW(from: *const u16, to: *const u16, flags: u32) -> i32;
    }
    const MOVEFILE_REPLACE_EXISTING: u32 = 1;

    let from: Vec<u16> = from.as_os_str().encode_wide().collect();
    let to: Vec<u16> = to.as_os_str().encode_wide().collect();
    if from.contains(&0) || to.contains(&0) {
        return Err(std::io::Error::new(
            ErrorKind::InvalidInput,
            "路径包含空字符",
        ));
    }
    let from: Vec<u16> = from.into_iter().chain(Some(0)).collect();
    let to: Vec<u16> = to.into_iter().chain(Some(0)).collect();
    // 两个缓冲区均以 NUL 结尾且在系统调用完成前保持存活；不允许跨卷复制回退。
    if unsafe { MoveFileExW(from.as_ptr(), to.as_ptr(), MOVEFILE_REPLACE_EXISTING) } == 0 {
        Err(std::io::Error::last_os_error())
    } else {
        Ok(())
    }
}

/// 只使用调用方显式传入的 preview 根目录，不探测 Electron 数据。@author zhenghq
pub struct MigrationData {
    root: PathBuf,
}

impl MigrationData {
    /// 创建隔离存储；参数 root 为 preview 根目录，返回未执行磁盘操作的实例。@author zhenghq
    pub fn new(root: PathBuf) -> Self {
        Self { root }
    }

    /// 读取设置对象；无参数，返回原始对象或明确错误。@author zhenghq
    pub fn read_settings(&self) -> Result<Value, String> {
        let value = self
            .read_json("settings.json")?
            .unwrap_or_else(|| json!({}));
        if !value.is_object() {
            return Err("settings.json 顶层必须是对象，原文件未修改".into());
        }
        Ok(value)
    }

    /// 合并设置补丁；参数 patch 为对象，返回持久化对象或明确错误。@author zhenghq
    pub fn write_settings(&self, patch: Value) -> Result<Value, String> {
        let patch = patch.as_object().ok_or("设置补丁必须是对象")?;
        let _guard = SETTINGS_WRITE_LOCK
            .lock()
            .map_err(|_| "设置写入锁异常，拒绝写入")?;
        let mut candidate = self.read_settings()?;
        candidate.as_object_mut().unwrap().extend(patch.clone());
        let bytes = serde_json::to_vec_pretty(&candidate)
            .map_err(|error| format!("设置序列化失败: {error}"))?;
        fs::create_dir_all(&self.root)
            .map_err(|error| format!("创建 preview 目录失败: {error}"))?;

        let (temporary_path, mut file) = loop {
            let path = self.root.join(format!(
                ".settings-{}-{}.tmp",
                std::process::id(),
                NEXT_TEMPORARY_FILE.fetch_add(1, Ordering::Relaxed)
            ));
            let mut options = OpenOptions::new();
            options.write(true).create_new(true);
            #[cfg(unix)]
            {
                use std::os::unix::fs::OpenOptionsExt;
                options.mode(0o600);
            }
            match options.open(&path) {
                Ok(file) => break (path, file),
                Err(error) if error.kind() == ErrorKind::AlreadyExists => continue,
                Err(error) => return Err(format!("创建设置临时文件失败: {error}")),
            }
        };
        let result = file.write_all(&bytes).and_then(|_| file.sync_all());
        drop(file);
        let result =
            result.and_then(|_| atomic_replace(&temporary_path, &self.root.join("settings.json")));
        if let Err(error) = result {
            let _ = fs::remove_file(&temporary_path);
            return Err(format!("原子保存设置失败，未替换原文件: {error}"));
        }
        Ok(candidate)
    }

    /// 只读历史；无参数，返回 entries 数组或明确错误。@author zhenghq
    pub fn read_history(&self) -> Result<Value, String> {
        let Some(value) = self.read_json("translation-history.json")? else {
            return Ok(json!([]));
        };
        value
            .as_object()
            .and_then(|object| object.get("entries"))
            .filter(|entries| entries.is_array())
            .cloned()
            .ok_or_else(|| {
                "translation-history.json 必须是包含 entries 数组的对象，原文件未修改".into()
            })
    }

    /// 读取根目录内固定 JSON；参数 name 为内部文件名，返回内容、缺失状态或明确错误。@author zhenghq
    fn read_json(&self, name: &str) -> Result<Option<Value>, String> {
        match fs::read(self.root.join(name)) {
            Ok(bytes) => serde_json::from_slice(&bytes)
                .map(Some)
                .map_err(|error| format!("{name} JSON 损坏，原文件未修改: {error}")),
            Err(error) if error.kind() == ErrorKind::NotFound => Ok(None),
            Err(error) => Err(format!("读取 {name} 失败，原文件未修改: {error}")),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        fs,
        sync::atomic::{AtomicU64, Ordering},
    };

    static NEXT_DIRECTORY: AtomicU64 = AtomicU64::new(0);

    struct Fixture(PathBuf);

    impl Fixture {
        /// 创建唯一临时目录；无参数，返回测试夹具，绝不访问用户配置。@author zhenghq
        fn new() -> Self {
            loop {
                let path = std::env::temp_dir().join(format!(
                    "tauri-data-unit-{}-{}",
                    std::process::id(),
                    NEXT_DIRECTORY.fetch_add(1, Ordering::Relaxed)
                ));
                match fs::create_dir(&path) {
                    Ok(()) => return Self(path),
                    Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
                    Err(error) => panic!("临时目录创建失败: {error}"),
                }
            }
        }

        /// 返回临时 preview 存储；无参数，返回独立实例。@author zhenghq
        fn store(&self) -> MigrationData {
            MigrationData::new(self.0.join("migration-preview"))
        }

        /// 在临时 preview 内写夹具；参数 name/content 为文件名和原文，无返回值。@author zhenghq
        fn seed(&self, name: &str, content: &str) {
            let root = self.0.join("migration-preview");
            fs::create_dir_all(&root).unwrap();
            fs::write(root.join(name), content).unwrap();
        }
    }

    impl Drop for Fixture {
        /// 清理夹具拥有的临时目录；无参数、无返回值。@author zhenghq
        fn drop(&mut self) {
            fs::remove_dir_all(&self.0).unwrap();
        }
    }

    /// 验证构造和空读取不创建文件也不扫描旧目录；无参数、无返回值。@author zhenghq
    #[test]
    fn missing_files_are_empty_without_creating_preview_or_reading_siblings() {
        let fixture = Fixture::new();
        fs::write(fixture.0.join("settings.json"), "not preview data").unwrap();
        fs::write(
            fixture.0.join("translation-history.json"),
            "not preview history",
        )
        .unwrap();
        let store = fixture.store();
        assert_eq!(store.read_settings().unwrap(), json!({}));
        assert_eq!(store.read_history().unwrap(), json!([]));
        assert!(!store.root.exists());
        assert_eq!(
            fs::read_to_string(fixture.0.join("settings.json")).unwrap(),
            "not preview data"
        );
    }

    /// 验证顶层补丁保留未知字段与嵌套对象；无参数、无返回值。@author zhenghq
    #[test]
    fn settings_patch_preserves_unknown_fields_and_round_trips() {
        let fixture = Fixture::new();
        fixture.seed(
            "settings.json",
            r#"{"future":{"nested":[1,null,"中文"]},"theme":"dark","schemaVersion":999}"#,
        );
        let store = fixture.store();
        let result = store
            .write_settings(json!({"theme":"light","extra":true}))
            .unwrap();
        assert_eq!(
            result,
            json!({"future":{"nested":[1,null,"中文"]},"theme":"light","schemaVersion":999,"extra":true})
        );
        assert_eq!(store.read_settings().unwrap(), result);
        assert_eq!(store.write_settings(json!({})).unwrap(), result);
        assert_eq!(fs::read_dir(&store.root).unwrap().count(), 1);
    }

    /// 验证首次写入只创建显式根目录；无参数、无返回值。@author zhenghq
    #[test]
    fn first_write_creates_only_preview_settings() {
        let fixture = Fixture::new();
        let store = fixture.store();
        assert_eq!(
            store.write_settings(json!({"language":"zh-CN"})).unwrap(),
            json!({"language":"zh-CN"})
        );
        assert_eq!(fs::read_dir(&store.root).unwrap().count(), 1);
        assert!(!fixture.0.join("settings.json").exists());
    }

    /// 验证含中文路径首次及连续覆盖保存均成功且保留旧字段；无参数、无返回值。@author zhenghq
    #[test]
    fn repeated_writes_replace_existing_settings_in_unicode_directory() {
        let fixture = Fixture::new();
        let store = MigrationData::new(fixture.0.join("中文 preview"));
        store
            .write_settings(json!({"future":{"保留":true},"revision":1}))
            .unwrap();
        for revision in 2..=4 {
            let expected = json!({"future":{"保留":true},"revision":revision});
            assert_eq!(
                store.write_settings(json!({"revision":revision})).unwrap(),
                expected
            );
            assert_eq!(store.read_settings().unwrap(), expected);
            assert_eq!(fs::read_dir(&store.root).unwrap().count(), 1);
        }
    }

    /// 验证 Windows 目标被独占时失败不删旧文件并清理临时文件；无参数、无返回值。@author zhenghq
    #[cfg(windows)]
    #[test]
    fn locked_windows_destination_preserves_settings_and_cleans_temporary_file() {
        use std::os::windows::fs::OpenOptionsExt;
        let fixture = Fixture::new();
        let store = fixture.store();
        store.write_settings(json!({"revision":1})).unwrap();
        let path = store.root.join("settings.json");
        let before = fs::read(&path).unwrap();
        let locked = OpenOptions::new()
            .read(true)
            .share_mode(1)
            .open(&path)
            .unwrap();
        assert!(store.write_settings(json!({"revision":2})).is_err());
        assert_eq!(fs::read(&path).unwrap(), before);
        assert_eq!(fs::read_dir(&store.root).unwrap().count(), 1);
        drop(locked);
        assert_eq!(
            store.write_settings(json!({"revision":3})).unwrap(),
            json!({"revision":3})
        );
    }

    /// 验证非法 patch 不创建或覆盖文件；无参数、无返回值。@author zhenghq
    #[test]
    fn non_object_patches_are_rejected_without_writes() {
        let fixture = Fixture::new();
        let store = fixture.store();
        for invalid in [
            json!(null),
            json!([]),
            json!(false),
            json!(42),
            json!("text"),
        ] {
            assert!(store.write_settings(invalid.clone()).is_err());
            assert!(!store.root.exists());
            fixture.seed("settings.json", "{\"untouched\":true}");
            assert!(store.write_settings(invalid).is_err());
            assert_eq!(
                fs::read_to_string(store.root.join("settings.json")).unwrap(),
                "{\"untouched\":true}"
            );
            fs::remove_dir_all(&store.root).unwrap();
        }
    }

    /// 验证损坏 JSON 和非对象均不回退覆盖；无参数、无返回值。@author zhenghq
    #[test]
    fn damaged_or_non_object_settings_are_never_overwritten() {
        let fixture = Fixture::new();
        let store = fixture.store();
        for raw in ["{broken", "", "null", "[]", "42", "\"text\""] {
            fixture.seed("settings.json", raw);
            assert!(store.read_settings().is_err());
            assert!(store.write_settings(json!({"theme":"light"})).is_err());
            assert_eq!(
                fs::read_to_string(store.root.join("settings.json")).unwrap(),
                raw
            );
            assert_eq!(fs::read_dir(&store.root).unwrap().count(), 1);
        }
    }

    /// 验证读取错误不能伪装成缺失数据；无参数、无返回值。@author zhenghq
    #[test]
    fn io_errors_are_not_treated_as_missing_files() {
        let fixture = Fixture::new();
        let store = fixture.store();
        fs::create_dir_all(store.root.join("settings.json")).unwrap();
        fs::create_dir_all(store.root.join("translation-history.json")).unwrap();
        assert!(store.read_settings().is_err());
        assert!(store.write_settings(json!({})).is_err());
        assert!(store.read_history().is_err());
    }

    /// 验证历史仅返回 entries 且不规范化或改写原文；无参数、无返回值。@author zhenghq
    #[test]
    fn history_is_read_only_and_preserves_unknown_entry_fields() {
        let fixture = Fixture::new();
        let raw = "{ \"schemaVersion\": 1, \"entries\": [{\"id\":\"a\",\"future\":true}], \"future\": {} }\n";
        fixture.seed("translation-history.json", raw);
        let store = fixture.store();
        assert_eq!(
            store.read_history().unwrap(),
            json!([{"id":"a","future":true}])
        );
        store.write_settings(json!({"theme":"dark"})).unwrap();
        assert_eq!(
            fs::read_to_string(store.root.join("translation-history.json")).unwrap(),
            raw
        );
    }

    /// 验证坏历史或非法结构明确报错且原文不变；无参数、无返回值。@author zhenghq
    #[test]
    fn invalid_history_is_rejected_without_repairing_it() {
        let fixture = Fixture::new();
        let store = fixture.store();
        for raw in ["{broken", "null", "[]", "{}", "{\"entries\":{}}"] {
            fixture.seed("translation-history.json", raw);
            assert!(store.read_history().is_err());
            assert_eq!(
                fs::read_to_string(store.root.join("translation-history.json")).unwrap(),
                raw
            );
        }
    }

    /// 验证遗留临时文件不会被复用或删除；无参数、无返回值。@author zhenghq
    #[test]
    fn unrelated_stale_temporary_file_is_not_touched() {
        let fixture = Fixture::new();
        fixture.seed("settings.json.tmp", "previous interrupted write");
        let store = fixture.store();
        store.write_settings(json!({"theme":"dark"})).unwrap();
        assert_eq!(
            fs::read_to_string(store.root.join("settings.json.tmp")).unwrap(),
            "previous interrupted write"
        );
        assert_eq!(fs::read_dir(&store.root).unwrap().count(), 2);
    }

    /// 验证原子替换没有截断旧文件底层数据；无参数、无返回值。@author zhenghq
    #[test]
    fn atomic_replace_leaves_previous_inode_intact() {
        let fixture = Fixture::new();
        fixture.seed("settings.json", "{\"old\":true}");
        let store = fixture.store();
        let snapshot = fixture.0.join("settings-snapshot.json");
        fs::hard_link(store.root.join("settings.json"), &snapshot).unwrap();
        store.write_settings(json!({"next":true})).unwrap();
        assert_eq!(fs::read_to_string(snapshot).unwrap(), "{\"old\":true}");
        assert_eq!(
            store.read_settings().unwrap(),
            json!({"old":true,"next":true})
        );
        assert_eq!(fs::read_dir(&store.root).unwrap().count(), 1);
    }

    /// 验证进程内多个实例并发补丁不丢字段；无参数、无返回值。@author zhenghq
    #[test]
    fn concurrent_patches_from_separate_instances_keep_all_fields() {
        let fixture = Fixture::new();
        let threads: Vec<_> = (0..8)
            .map(|index| {
                let store = fixture.store();
                std::thread::spawn(move || {
                    store
                        .write_settings(json!({format!("field{index}"): index}))
                        .unwrap();
                })
            })
            .collect();
        for thread in threads {
            thread.join().unwrap();
        }
        let result = fixture.store().read_settings().unwrap();
        assert_eq!(result.as_object().unwrap().len(), 8);
        for index in 0..8 {
            assert_eq!(result[format!("field{index}")], json!(index));
        }
    }
}
