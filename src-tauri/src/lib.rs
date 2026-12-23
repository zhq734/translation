pub mod data;
pub mod native;

#[cfg(feature = "desktop")]
mod desktop {
    use crate::{data::MigrationData, native};
    use serde_json::{json, Value};
    use std::sync::{atomic::{AtomicU64, Ordering}, Mutex};
    use tauri::{menu::{Menu, MenuItem}, tray::TrayIconBuilder, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
    use tauri_plugin_clipboard_manager::ClipboardExt;
    use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

    struct HostState {
        data: Mutex<MigrationData>,
        client: reqwest::Client,
        request: AtomicU64,
    }

    /// 将平台错误转为明确错误；参数为平台错误；返回错误字符串。@author zhenghq
    fn platform_error(error: impl std::fmt::Display) -> String {
        format!("原生操作失败：{error}")
    }

    /// 校验当前页面仅来自本地应用源；参数为 URL；返回是否可信。@author zhenghq
    fn local_url(url: &tauri::Url) -> bool {
        (url.scheme() == "tauri" && url.host_str() == Some("localhost"))
            || (matches!(url.scheme(), "http" | "https") && url.host_str() == Some("tauri.localhost") && url.port().is_none())
            || (cfg!(debug_assertions) && url.scheme() == "http" && url.host_str() == Some("localhost") && url.port() == Some(1420))
    }

    /// 核验调用页面、频道和准确参数数量；参数为窗口、频道、参数及传输方式；返回校验结果。@author zhenghq
    fn validate(window: &WebviewWindow, channel: &str, args: &[Value], send: bool) -> Result<(), String> {
        if !local_url(&window.url().map_err(platform_error)?) { return Err("拒绝非本地页面调用".into()); }
        native::authorize(window.label(), channel, send)?;
        let count = match channel {
            "settings:set" | "manual-translate:submit" | "popup:copy" | "popup:resize" | "popup:resize-manual" | "popup:set-pinned" | "deeplx:docker-command" => 1,
            _ => 0,
        };
        if args.len() != count { return Err("IPC 参数数量错误".into()); }
        Ok(())
    }

    /// 打开已预加载的手动弹窗；参数为应用句柄；返回真实窗口与事件操作结果。@author zhenghq
    fn open_manual(app: &tauri::AppHandle) -> Result<(), String> {
        let popup = app.get_webview_window("popup").ok_or("翻译弹窗不存在")?;
        popup.set_always_on_top(true).map_err(platform_error)?;
        popup.show().map_err(platform_error)?;
        popup.set_focus().map_err(platform_error)?;
        popup.emit("popup:pinned", true).map_err(platform_error)?;
        popup.emit("manual-translate:open", ()).map_err(platform_error)
    }

    /// 显示固定设置窗口；参数为应用句柄；返回平台操作结果。@author zhenghq
    fn open_settings(app: &tauri::AppHandle) -> Result<(), String> {
        let settings = app.get_webview_window("settings").ok_or("设置窗口不存在")?;
        settings.show().map_err(platform_error)?;
        settings.set_focus().map_err(platform_error)
    }

    /// 隐藏窗口并通知弹窗清理界面；参数为目标窗口；返回真实操作结果。@author zhenghq
    fn hide_window(window: &WebviewWindow) -> Result<(), String> {
        window.hide().map_err(platform_error)?;
        if window.label() == "popup" { window.emit("popup:hidden", ()).map_err(platform_error)?; }
        Ok(())
    }

    /// 请求固定 HTTPS Google 端点；参数为客户端与已校验请求；返回译文和检测语言或脱敏错误。@author zhenghq
    async fn google(client: &reqwest::Client, request: &native::ManualRequest) -> Result<(String, String), String> {
        let mut response = client.get(native::GOOGLE_ENDPOINT)
            .query(&[("client", "gtx"), ("sl", request.source_lang.as_str()), ("tl", request.target()), ("dt", "t"), ("q", request.text.as_str())])
            .send().await.map_err(|_| "Google 网络请求失败".to_string())?
            .error_for_status().map_err(|_| "Google 返回 HTTP 错误".to_string())?;
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|_| "Google 响应读取失败".to_string())? {
            if bytes.len() + chunk.len() > 1_048_576 { return Err("Google 响应超出限制".into()); }
            bytes.extend_from_slice(&chunk);
        }
        let value = serde_json::from_slice(&bytes).map_err(|_| "Google 响应不是合法 JSON".to_string())?;
        native::parse_google(&value)
    }

    /// 按原事件协议完成手动翻译；参数为窗口和未信任请求；返回完成或错误，不虚构历史记录。@author zhenghq
    async fn translate(window: &WebviewWindow, value: &Value) -> Result<Value, String> {
        let state = window.state::<HostState>();
        let id = state.request.fetch_add(1, Ordering::SeqCst) + 1;
        let mut payload = json!({"ok": false, "origin": "manual", "requestId": id,
            "sourcePreference": value.get("sourceLang"), "targetPreference": value.get("targetLang")});
        let request = match native::manual_request(value) {
            Ok(request) => request,
            Err(error) => {
                payload["error"] = json!(error);
                window.emit("translate:result", payload).map_err(platform_error)?;
                return Err(error);
            }
        };
        payload["original"] = json!(request.text);
        payload["sourceLang"] = json!(request.source_lang);
        payload["targetLang"] = json!(request.target());
        payload["loading"] = json!(true);
        window.emit("translate:result", &payload).map_err(platform_error)?;
        let result = google(&state.client, &request).await;
        if state.request.load(Ordering::SeqCst) != id { return Err("请求已被较新的手动翻译替代".into()); }
        payload["loading"] = json!(false);
        match result {
            Ok((translation, detected)) => {
                payload["ok"] = json!(true);
                payload["translation"] = json!(translation);
                payload["detectedLang"] = json!(detected);
                payload["channel"] = json!("Google · Tauri Preview");
                payload["channelId"] = json!("tauri-preview-google");
                window.emit("translate:result", payload).map_err(platform_error)?;
                Ok(Value::Null)
            }
            Err(error) => {
                payload["error"] = json!(error);
                window.emit("translate:result", payload).map_err(platform_error)?;
                Err(error)
            }
        }
    }

    /// 接收固定 invoke 频道；参数为真实调用窗口、频道和 JSON 参数；返回结果或明确错误。@author zhenghq
    #[tauri::command]
    pub async fn legacy_invoke(window: WebviewWindow, channel: String, args: Vec<Value>) -> Result<Value, String> {
        validate(&window, &channel, &args, false)?;
        match channel.as_str() {
            "popup:copy" => {
                native::text(&args[0], 100_000)?;
                window.clipboard().write_text(args[0].as_str().ok_or("剪贴板文本必须为字符串")?).map_err(platform_error)?;
                Ok(Value::Null)
            }
            "settings:get" => window.state::<HostState>().data.lock().map_err(|_| "设置存储锁异常")?.read_settings(),
            "app:get-portable-info" | "shortcuts:get-registration" | "ocr:get-status" | "deeplx:docker-command" | "updater:get-status" => native::settings_status(&channel, &args),
            "settings:set" => {
                let patch = args[0].as_object().ok_or("设置补丁必须为对象")?;
                if window.label() == "popup" {
                    if patch.keys().any(|key| !matches!(key.as_str(), "sourceLang" | "targetLang" | "preferredTranslationProvider")) {
                        return Err("弹窗仅允许修改翻译语言和通道偏好".into());
                    }
                    if patch.get("preferredTranslationProvider").is_some_and(|value| value != "auto") {
                        return Err("预览仅支持固定 Google 通道，请选择自动通道".into());
                    }
                }
                if serde_json::to_vec(patch).map_err(platform_error)?.len() > 65_536 { return Err("设置补丁超出限制".into()); }
                // shortcut: 预览快捷键固定为 Alt+M，迁移完整快捷键管理后才允许设置修改。
                if patch.keys().any(|key| key.to_ascii_lowercase().contains("hotkey")) { return Err("预览快捷键固定为 Alt+M，暂不支持修改".into()); }
                let settings = window.state::<HostState>().data.lock().map_err(|_| "设置存储锁异常")?.write_settings(args[0].clone())?;
                window.app_handle().emit("settings:changed", &settings).map_err(platform_error)?;
                Ok(settings)
            }
            "translation-history:list" => window.state::<HostState>().data.lock().map_err(|_| "历史存储锁异常")?.read_history(),
            "clipboard:read-text" => {
                let value = window.clipboard().read_text().map_err(platform_error)?;
                if value.encode_utf16().count() > 100_000 { return Err("剪贴板文本超出限制".into()); }
                Ok(json!(value))
            }
            "window:is-maximized" => Ok(json!(window.is_maximized().map_err(platform_error)?)),
            "manual-translate:submit" => translate(&window, &args[0]).await,
            _ => Err("未迁移的 invoke 请求".into()),
        }
    }

    /// 接收固定 send 频道并返回真实结果；参数为真实调用窗口、频道和 JSON 参数；返回空值或错误。@author zhenghq
    #[tauri::command]
    pub fn legacy_send(window: WebviewWindow, channel: String, args: Vec<Value>) -> Result<Value, String> {
        validate(&window, &channel, &args, true)?;
        match channel.as_str() {
            "popup:copy" => {
                native::text(&args[0], 100_000)?;
                window.clipboard().write_text(args[0].as_str().ok_or("剪贴板文本必须为字符串")?).map_err(platform_error)?;
            }
            "popup:hide" | "window:close" => hide_window(&window)?,
            "window:minimize" => window.minimize().map_err(platform_error)?,
            "window:toggle-maximize" => {
                if window.is_maximized().map_err(platform_error)? { window.unmaximize() } else { window.maximize() }.map_err(platform_error)?;
            }
            "popup:set-pinned" => {
                let pinned = args[0].as_bool().ok_or("固定状态必须为布尔值")?;
                window.set_always_on_top(pinned).map_err(platform_error)?;
                window.emit("popup:pinned", pinned).map_err(platform_error)?;
            }
            "popup:resize" | "popup:resize-manual" => {
                let (width, height) = native::size(&args[0])?;
                let monitor = window.current_monitor().map_err(platform_error)?.ok_or("无法获取当前显示器")?;
                let available = monitor.work_area().size.to_logical::<f64>(monitor.scale_factor());
                window.set_size(tauri::LogicalSize::new(width.min(available.width), height.min(available.height))).map_err(platform_error)?;
                if channel == "popup:resize-manual" { window.emit("popup:size-locked", ()).map_err(platform_error)?; }
            }
            "settings:open" => open_settings(window.app_handle())?,
            "manual-translate:open-request" => open_manual(window.app_handle())?,
            _ => return Err("未迁移的 send 请求".into()),
        }
        Ok(Value::Null)
    }

    /// 创建固定页面且限制导航；参数为应用、固定窗口 label、静态页面和可见性；返回窗口或错误。@author zhenghq
    fn create_window(app: &tauri::App, label: &str, page: &str, visible: bool) -> tauri::Result<WebviewWindow> {
        let window = WebviewWindowBuilder::new(app, label, WebviewUrl::App(page.into()))
            .title("划词翻译 Preview")
            .inner_size(if label == "popup" { 620.0 } else { 1080.0 }, 720.0)
            .min_inner_size(300.0, 200.0)
            .visible(visible)
            .decorations(label != "popup")
            .on_navigation(local_url)
            .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
            .build()?;
        let target = window.clone();
        window.on_window_event(move |event| match event {
            tauri::WindowEvent::CloseRequested { api, .. } => {
                api.prevent_close();
                if let Err(error) = hide_window(&target) { eprintln!("关闭预览窗口失败：{error}"); }
            }
            tauri::WindowEvent::Resized(_) => {
                match target.is_maximized().and_then(|value| target.emit("window:maximized-changed", value)) {
                    Ok(()) => (),
                    Err(error) => eprintln!("同步窗口状态失败：{error}"),
                }
            }
            _ => (),
        });
        Ok(window)
    }

    /// 初始化独立存储、原生窗口、托盘和固定快捷键；无参数，启动失败直接退出。@author zhenghq
    pub fn run() {
        tauri::Builder::default()
            .plugin(tauri_plugin_clipboard_manager::init())
            .plugin(tauri_plugin_global_shortcut::Builder::new().with_handler(|app, _, event| {
                if event.state() == ShortcutState::Pressed {
                    if let Err(error) = open_manual(app) { eprintln!("快捷键打开翻译失败：{error}"); }
                }
            }).build())
            .invoke_handler(tauri::generate_handler![legacy_invoke, legacy_send])
            .setup(|app| {
                app.manage(HostState {
                    data: Mutex::new(MigrationData::new(app.path().app_data_dir()?.join("migration-preview"))),
                    client: reqwest::Client::builder()
                        .https_only(true)
                        .redirect(reqwest::redirect::Policy::none())
                        .timeout(std::time::Duration::from_secs(25))
                        .build()?,
                    request: AtomicU64::new(0),
                });
                // 先完成真实注册，再允许设置页读取 registered 状态。@author zhenghq
                app.global_shortcut().register(native::MANUAL_HOTKEY)?;
                create_window(app, "popup", "index.html", false)?;
                create_window(app, "settings", "settings.html", true)?;
                let manual = MenuItem::with_id(app, "manual", "手动翻译 (Alt+M)", true, None::<&str>)?;
                let settings = MenuItem::with_id(app, "settings", "设置 · Preview", true, None::<&str>)?;
                let quit = MenuItem::with_id(app, "quit", "退出 Preview", true, None::<&str>)?;
                let menu = Menu::with_items(app, &[&manual, &settings, &quit])?;
                // 使用内存图标，不依赖额外资源或外部进程。
                let icon = tauri::image::Image::new_owned([32, 110, 190, 255].repeat(256), 16, 16);
                TrayIconBuilder::new().icon(icon).tooltip("划词翻译 Preview").menu(&menu)
                    .on_menu_event(|app, event| {
                        let result = match event.id.as_ref() {
                            "manual" => open_manual(app),
                            "settings" => open_settings(app),
                            "quit" => { app.exit(0); Ok(()) }
                            _ => Err("未知托盘操作".into()),
                        };
                        if let Err(error) = result { eprintln!("托盘操作失败：{error}"); }
                    }).build(app)?;
                Ok(())
            })
            .run(tauri::generate_context!())
            .expect("Tauri 预览宿主启动失败");
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        /// 验证仅本地应用源可信且开发源只限固定端口；无参数，无返回值。@author zhenghq
        #[test]
        fn navigation_boundary() {
            for value in ["tauri://localhost/index.html", "http://tauri.localhost/index.html"] {
                assert!(local_url(&tauri::Url::parse(value).unwrap()));
            }
            assert_eq!(local_url(&tauri::Url::parse("http://localhost:1420/index.html").unwrap()), cfg!(debug_assertions));
            for value in ["https://example.com", "file:///etc/passwd", "http://localhost:1421", "http://localhost.evil:1420", "tauri://evil/index.html", "https://tauri.localhost:444/index.html"] {
                assert!(!local_url(&tauri::Url::parse(value).unwrap()), "{value}");
            }
        }
    }
}

#[cfg(feature = "desktop")]
pub use desktop::run;
