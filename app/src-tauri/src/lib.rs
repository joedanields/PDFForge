//! PDFForge shell. Desktop (Windows): the full app around the Python engine. Mobile (Android,
//! later iOS): a thin shell; the PDF tools run in the WebView (`src/mobile`, D-047).

#[cfg(desktop)]
mod desktop;
#[cfg(mobile)]
mod mobile;

#[cfg(desktop)]
pub use desktop::*;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(desktop)]
    desktop::run_desktop();
    #[cfg(mobile)]
    mobile::run_mobile();
}
