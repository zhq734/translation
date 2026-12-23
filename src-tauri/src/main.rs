#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

/// 启动独立预览宿主；无参数，无返回值，启动失败非零退出。@author zhenghq
fn main() {
    selection_translator_preview::run();
}
