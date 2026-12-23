/// 构建桌面资源及固定桥权限；无参数，无返回值。@author zhenghq
fn main() {
    #[cfg(feature = "desktop")]
    tauri_build::try_build(tauri_build::Attributes::new()
        .capabilities_path_pattern("capabilities/*.json")
        .app_manifest(tauri_build::AppManifest::new().permissions_path_pattern("capabilities/*.toml")))
    .expect("Tauri 预览构建失败");
}
