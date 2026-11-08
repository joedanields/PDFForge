//! Android (and later iOS) shell (D-047). The PDF tools run in the WebView with pdf-lib and
//! pdf.js (`src/mobile`); Rust only provides the system file picker and access to the files the
//! user picks or saves (Android content URIs) through the dialog and fs plugins.

pub fn run_mobile() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .run(tauri::generate_context!())
        .expect("error while running PDFForge");
}
