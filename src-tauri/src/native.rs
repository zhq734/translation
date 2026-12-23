use serde::Deserialize;
use serde_json::Value;

pub const GOOGLE_ENDPOINT: &str = "https://translate.googleapis.com/translate_a/single";
pub const MANUAL_HOTKEY: &str = "Alt+M";

/// 校验固定频道、窗口与传输方式；参数为发送窗口、频道、是否 send；返回权限结果。@author zhenghq
pub fn authorize(label: &str, channel: &str, send: bool) -> Result<(), String> {
    let allowed = match (channel, send) {
        ("popup:copy", false) => matches!(label, "popup" | "settings"),
        ("settings:get" | "settings:set" | "window:is-maximized", false) => matches!(label, "popup" | "settings"),
        ("translation-history:list" | "app:get-portable-info" | "shortcuts:get-registration" | "ocr:get-status" | "deeplx:docker-command" | "updater:get-status", false) => label == "settings",
        ("clipboard:read-text" | "manual-translate:submit", false) => label == "popup",
        ("window:minimize" | "window:toggle-maximize" | "window:close" | "manual-translate:open-request", true) => matches!(label, "popup" | "settings"),
        ("popup:copy" | "popup:hide" | "popup:resize" | "popup:resize-manual" | "popup:set-pinned" | "settings:open", true) => label == "popup",
        _ => false,
    };
    if allowed { Ok(()) } else { Err("预览不支持此频道、窗口或调用方式".into()) }
}

/// 提供设置首屏必需的真实预览状态；参数为固定频道及原参数，返回只读状态或明确错误。@author zhenghq
pub fn settings_status(channel: &str, args: &[Value]) -> Result<Value, String> {
    use serde_json::json;
    let count = usize::from(channel == "deeplx:docker-command");
    if args.len() != count { return Err("IPC 参数数量错误".into()); }
    match channel {
        "app:get-portable-info" => Ok(json!({"enabled": false, "dataDirectory": null})),
        "shortcuts:get-registration" => Ok(Value::Array([
            "manualTranslationHotkey", "hotkey", "ocrHotkey", "ocrQuickHotkey",
            "webReaderHotkey", "documentTranslationHotkey", "realtimeSubtitleHotkey",
        ].into_iter().map(|id| {
            if id == "manualTranslationHotkey" {
                json!({"id": id, "accelerator": MANUAL_HOTKEY, "status": "registered"})
            } else {
                json!({"id": id, "accelerator": "", "status": "failed", "message": "Tauri Preview 尚未迁移此快捷键；仅支持固定 Alt+M 手动翻译"})
            }
        }).collect())),
        "ocr:get-status" => Ok(json!({
            "systemAvailable": false, "paddleAvailable": false, "tesseractAvailable": false,
            "modelName": "未接入", "modelVersion": "未安装", "license": "不适用",
            "distribution": "unavailable", "message": "Tauri Preview 尚未迁移 OCR，当前没有可用识别引擎"
        })),
        "deeplx:docker-command" => {
            if !args[0].as_u64().is_some_and(|port| (1..=65535).contains(&port)) {
                return Err("端口必须为 1 到 65535 的整数".into());
            }
            Ok(json!("# Tauri Preview 尚未接入 DeepLX；不提供部署命令，也不会执行 Docker。"))
        }
        "updater:get-status" => Ok(json!({
            "phase": "disabled", "currentVersion": env!("CARGO_PKG_VERSION"), "installMode": "disabled",
            "message": "Tauri Preview 尚未迁移更新功能，未执行版本检测", "releaseUrl": ""
        })),
        _ => Err("未迁移的设置状态请求".into()),
    }
}

/// 校验待翻译文本；参数为 JSON 值与 UTF-16 长度上限；返回规范化文本或错误。@author zhenghq
pub fn text(value: &Value, limit: usize) -> Result<String, String> {
    let raw = value.as_str().ok_or("文本必须为字符串")?;
    if raw.encode_utf16().count() > limit || raw.chars().any(|c| c.is_control() && !matches!(c, '\n' | '\r' | '\t')) {
        return Err("文本超出长度限制或包含控制字符".into());
    }
    let result = raw.trim();
    if result.is_empty() { return Err("请输入待翻译文本".into()); }
    Ok(result.into())
}

/// 校验弹窗尺寸；参数为 JSON 对象；返回有限正数逻辑像素尺寸或错误。@author zhenghq
pub fn size(value: &Value) -> Result<(f64, f64), String> {
    let obj = value.as_object().ok_or("尺寸必须为对象")?;
    if obj.len() != 2 { return Err("尺寸仅允许 width 和 height".into()); }
    let width = obj.get("width").and_then(Value::as_f64).ok_or("非法宽度")?;
    let height = obj.get("height").and_then(Value::as_f64).ok_or("非法高度")?;
    if !width.is_finite() || !height.is_finite() || width <= 0.0 || height <= 0.0 || width > 4096.0 || height > 4096.0 {
        return Err("尺寸必须在 0 到 4096 逻辑像素之间".into());
    }
    Ok((width, height))
}

/// 解析固定 Google 响应；参数为响应 JSON；返回译文和检测语言或错误。@author zhenghq
pub fn parse_google(value: &Value) -> Result<(String, String), String> {
    let segments = value.get(0).and_then(Value::as_array).ok_or("Google 响应格式错误")?;
    let mut translation = String::new();
    for segment in segments {
        translation.push_str(segment.get(0).and_then(Value::as_str).ok_or("Google 译文格式错误")?);
        if translation.len() > 512_000 { return Err("Google 译文超出限制".into()); }
    }
    if translation.trim().is_empty() { return Err("Google 返回空译文".into()); }
    let detected = value.get(2).and_then(Value::as_str).ok_or("Google 缺少检测语言")?;
    if detected.len() > 32 { return Err("Google 语言字段超出限制".into()); }
    Ok((translation, detected.into()))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ManualRequest {
    pub text: String,
    pub source_lang: String,
    pub target_lang: String,
}

/// 校验手动翻译结构与语言枚举；参数为 JSON 请求；返回规范化请求或错误。@author zhenghq
pub fn manual_request(value: &Value) -> Result<ManualRequest, String> {
    let mut request: ManualRequest = serde_json::from_value(value.clone()).map_err(|_| "手动翻译请求格式错误")?;
    text(&Value::String(request.text.clone()), 5000)?;
    request.source_lang = language(&request.source_lang)?;
    request.target_lang = language(&request.target_lang)?;
    Ok(request)
}

/// 将内置语言代码映射为 Google 语言；参数为用户语言偏好；返回固定枚举值或错误。@author zhenghq
fn language(value: &str) -> Result<String, String> {
    let lower = value.to_ascii_lowercase();
    match lower.as_str() {
        "zh" | "zh-cn" => Ok("zh-CN".into()),
        "auto" | "en" | "ja" | "ko" | "fr" | "de" | "es" | "pt" | "it" | "nl" | "pl" | "ru" | "tr" | "id" | "uk" | "ar" | "sv" | "da" | "cs" | "el" | "fi" | "hu" | "ro" | "sk" | "bg" | "lt" | "lv" | "et" | "sl" => Ok(lower),
        _ => Err("不支持的语言代码".into()),
    }
}

impl ManualRequest {
    /// 解析自动中英互译目标；无参数，返回固定目标语言。@author zhenghq
    pub fn target(&self) -> &str {
        if self.target_lang != "auto" { return &self.target_lang; }
        if self.text.chars().any(|c| ('\u{3400}'..='\u{9fff}').contains(&c)) { "en" } else { "zh-CN" }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// 验证设置启动必需频道只向设置窗口开放且不允许 send；无参数、无返回值。@author zhenghq
    #[test]
    fn settings_initialization_permissions() {
        for channel in ["app:get-portable-info", "shortcuts:get-registration", "ocr:get-status", "deeplx:docker-command", "updater:get-status"] {
            assert!(authorize("settings", channel, false).is_ok(), "{channel}");
            for label in ["popup", "document", "unknown"] {
                assert!(authorize(label, channel, false).is_err(), "{label}/{channel}");
            }
            assert!(authorize("settings", channel, true).is_err(), "{channel}");
        }
        for channel in ["ocr:recognize", "updater:check", "deeplx:configure", "shell:open"] {
            assert!(authorize("settings", channel, false).is_err(), "{channel}");
        }
    }

    /// 验证首屏状态不伪装可用且严格校验负载；无参数、无返回值。@author zhenghq
    #[test]
    fn settings_initialization_statuses() {
        let portable = settings_status("app:get-portable-info", &[]).unwrap();
        assert_eq!(portable, json!({"enabled": false, "dataDirectory": null}));
        let shortcuts = settings_status("shortcuts:get-registration", &[]).unwrap();
        let shortcuts = shortcuts.as_array().unwrap();
        assert_eq!(shortcuts.len(), 7);
        assert_eq!(shortcuts[0], json!({"id": "manualTranslationHotkey", "accelerator": MANUAL_HOTKEY, "status": "registered"}));
        assert!(shortcuts[1..].iter().all(|state| state["status"] == "failed" && state["message"].as_str().unwrap().contains("尚未迁移")));
        let ocr = settings_status("ocr:get-status", &[]).unwrap();
        for field in ["systemAvailable", "paddleAvailable", "tesseractAvailable"] { assert_eq!(ocr[field], false); }
        assert_eq!(ocr["distribution"], "unavailable");
        let updater = settings_status("updater:get-status", &[]).unwrap();
        assert_eq!(updater["phase"], "disabled");
        assert_eq!(updater["installMode"], "disabled");
        assert_eq!(updater["currentVersion"], env!("CARGO_PKG_VERSION"));
        assert!(settings_status("deeplx:docker-command", &[json!(1189)]).unwrap().as_str().unwrap().starts_with("# Tauri Preview 尚未接入"));
        for value in [json!(0), json!(-1), json!(65536), json!(1189.5), json!("1189; sh"), json!({}), json!(null)] {
            assert!(settings_status("deeplx:docker-command", &[value]).is_err());
        }
        for channel in ["app:get-portable-info", "shortcuts:get-registration", "ocr:get-status", "updater:get-status"] {
            assert!(settings_status(channel, &[json!(null)]).is_err());
        }
        assert!(settings_status("deeplx:docker-command", &[]).is_err());
        assert!(settings_status("deeplx:docker-command", &[json!(1189), json!(null)]).is_err());
        assert!(settings_status("updater:check", &[]).is_err());
        // 向原设置页 VM 回归提供真实 Rust 响应，避免维护第二份状态桩。@author zhenghq
        let mut responses = serde_json::Map::new();
        for channel in ["app:get-portable-info", "shortcuts:get-registration", "ocr:get-status", "deeplx:docker-command", "updater:get-status"] {
            authorize("settings", channel, false).unwrap();
            let args = if channel == "deeplx:docker-command" { vec![json!(1189)] } else { vec![] };
            responses.insert(channel.into(), settings_status(channel, &args).unwrap());
        }
        println!("SETTINGS_INIT_CONTRACT={}", Value::Object(responses));
    }

    /// 验证未知窗口、频道和错误传输均被拒绝；无参数，无返回值。@author zhenghq
    #[test]
    fn permission_boundary() {
        assert!(authorize("popup", "manual-translate:submit", false).is_ok());
        assert!(authorize("settings", "settings:set", false).is_ok());
        assert!(authorize("popup", "settings:set", false).is_ok());
        for (label, channel, send) in [
            ("settings", "manual-translate:submit", false),
            ("document", "clipboard:read-text", false),
            ("document", "settings:set", false),
            ("popup", "shell:open", false),
            ("popup", "manual-translate:submit", true),
            ("popup", "popup:hide", false),
        ] {
            assert!(authorize(label, channel, send).is_err(), "{label}/{channel}/{send}");
        }
    }

    /// 验证文本类型、空白、UTF-16 上限与控制字符；无参数，无返回值。@author zhenghq
    #[test]
    fn text_boundary() {
        assert_eq!(text(&json!(" hello\nworld "), 5000).unwrap(), "hello\nworld");
        for value in [json!(null), json!(42), json!("  "), json!("a\u{0000}b"), json!("😀".repeat(2501))] {
            assert!(text(&value, 5000).is_err());
        }
        assert!(text(&json!("a".repeat(5000)), 5000).is_ok());
    }

    /// 验证尺寸边界及禁止额外负载；无参数，无返回值。@author zhenghq
    #[test]
    fn size_boundary() {
        assert_eq!(size(&json!({"width": 620, "height": 480})).unwrap(), (620.0, 480.0));
        for value in [json!(null), json!({"width":0,"height":100}), json!({"width":100,"height":-1}), json!({"width":100000,"height":100}), json!({"width":"600","height":100}), json!({"width":600,"height":100,"url":"file:///etc/passwd"})] {
            assert!(size(&value).is_err());
        }
    }

    /// 验证 Google 分段文本与畸形响应；无参数，无返回值。@author zhenghq
    #[test]
    fn google_response_boundary() {
        assert_eq!(parse_google(&json!([[["你", "you"], ["好", "good"]], null, "en"])).unwrap(), ("你好".into(), "en".into()));
        for value in [json!(null), json!([]), json!([[],null,"en"]), json!([[[null,"x"]],null,"en"])] {
            assert!(parse_google(&value).is_err());
        }
    }

    /// 验证手动请求结构、语言、空白原文回显和自动互译；无参数，无返回值。@author zhenghq
    #[test]
    fn manual_request_boundary() {
        let request = manual_request(&json!({"text":" hello ","sourceLang":"EN","targetLang":"auto"})).unwrap();
        assert_eq!(request.text, " hello ");
        assert_eq!(request.source_lang, "en");
        assert_eq!(request.target(), "zh-CN");
        assert_eq!(manual_request(&json!({"text":"你好","sourceLang":"auto","targetLang":"auto"})).unwrap().target(), "en");
        assert_eq!(manual_request(&json!({"text":"你好","sourceLang":"auto","targetLang":"JA"})).unwrap().target(), "ja");
        for value in [
            json!({"text":"hello","sourceLang":"auto","targetLang":"https://evil.test"}),
            json!({"text":"hello","sourceLang":"","targetLang":"EN"}),
            json!({"text":"hello","sourceLang":"auto","targetLang":"EN","url":"https://evil.test"}),
            json!({"text":"hello","sourceLang":"auto"}),
            json!({"text":100,"sourceLang":"auto","targetLang":"EN"}),
            json!({"text":" ","sourceLang":"auto","targetLang":"EN"}),
        ] { assert!(manual_request(&value).is_err()); }
    }
}
