//! Add-on components for the Lite installer (roadmap Phase 4, docs/05 "Lite installer", D-046).
//!
//! The full installer bundles LibreOffice and Tesseract under `<resources>/vendor`. The Lite
//! installer leaves them out; the user adds them later from Settings → Components, either from
//! a component file (works offline) or as a one-time download (uses the internet, confirmed
//! first, and only when the build names a download address). Either way the pack must match a
//! SHA-256 pinned in `components.json`, which the build writes next to the app. Packs are unpacked
//! into `%LOCALAPPDATA%\PDFForge\components\<name>`, where the engine looks for them
//! (`engine/utils/vendor.py`); a bundled copy always wins.

use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager};

pub const NAMES: [&str; 2] = ["libreoffice", "tesseract"];
pub const PROGRESS_EVENT: &str = "components://progress";
const STAMP: &str = ".pdfforge-vendor";
const MAX_UNPACKED_BYTES: u64 = 2 * 1024 * 1024 * 1024;

#[derive(Debug, Clone, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    /// Where packs can be downloaded (`<baseUrl>/<file>`); empty = file install only.
    #[serde(default)]
    pub base_url: String,
    #[serde(default)]
    pub components: Vec<PackInfo>,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PackInfo {
    pub name: String,
    pub version: String,
    pub file: String,
    pub sha256: String,
    pub bytes: u64,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ComponentStatus {
    pub name: String,
    /// "bundled" (full installer), "installed" (added later) or "missing".
    pub state: &'static str,
    pub version: Option<String>,
    /// Pack size, when this build knows the pack.
    pub download_bytes: Option<u64>,
    /// A download address is configured for this build.
    pub downloadable: bool,
    /// The pack file name to look for when installing from a file.
    pub pack_file: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Progress {
    name: String,
    received: u64,
    total: Option<u64>,
}

// ── locations ────────────────────────────────────────────────────────────────────────────────

fn bundled_root(app: &AppHandle) -> PathBuf {
    if let Some(dir) = std::env::var_os("PDFFORGE_VENDOR_DIR") {
        return PathBuf::from(dir);
    }
    if cfg!(debug_assertions) {
        return PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../vendor");
    }
    app.path()
        .resource_dir()
        .map(|d| d.join("vendor"))
        .unwrap_or_default()
}

pub fn added_root() -> PathBuf {
    if let Some(dir) = std::env::var_os("PDFFORGE_COMPONENTS_DIR") {
        return PathBuf::from(dir);
    }
    std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir)
        .join("PDFForge")
        .join("components")
}

fn manifest(app: &AppHandle) -> Manifest {
    let path = if cfg!(debug_assertions) {
        // scripts/pack-components.ps1 writes it here; the Lite build bundles it.
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../dist/components/components.json")
    } else {
        app.path()
            .resource_dir()
            .map(|d| d.join("components.json"))
            .unwrap_or_default()
    };
    let mut manifest: Manifest = fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default();
    if let Some(url) = std::env::var_os("PDFFORGE_COMPONENTS_URL") {
        manifest.base_url = url.to_string_lossy().into_owned();
    }
    manifest
}

// ── status ───────────────────────────────────────────────────────────────────────────────────

fn stamp_version(dir: &Path) -> Option<String> {
    let text = fs::read_to_string(dir.join(STAMP)).ok()?;
    text.split_whitespace().next().map(str::to_string)
}

/// Same rule as the engine: a bundled folder wins, then an added one with its stamp.
pub fn status_of(name: &str, bundled: &Path, added: &Path, manifest: &Manifest) -> ComponentStatus {
    let pack = manifest.components.iter().find(|p| p.name == name);
    let downloadable = pack.is_some() && !manifest.base_url.trim().is_empty();
    let (state, version) = if bundled.join(name).is_dir() {
        ("bundled", stamp_version(&bundled.join(name)))
    } else if added.join(name).join(STAMP).is_file() {
        ("installed", stamp_version(&added.join(name)))
    } else {
        ("missing", None)
    };
    ComponentStatus {
        name: name.to_string(),
        state,
        version,
        download_bytes: pack.map(|p| p.bytes),
        downloadable,
        pack_file: pack.map(|p| p.file.clone()),
    }
}

// ── installing a pack ────────────────────────────────────────────────────────────────────────

pub fn sha256_file(path: &Path) -> Result<String, String> {
    let mut file = fs::File::open(path).map_err(|e| e.to_string())?;
    let mut hasher = Sha256::new();
    let mut buffer = vec![0u8; 1 << 20];
    loop {
        let n = file.read(&mut buffer).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        hasher.update(&buffer[..n]);
    }
    Ok(format!("{:x}", hasher.finalize()))
}

/// Verify `file` against the pinned packs and unpack it into `added/<name>`.
pub fn install_pack(file: &Path, added: &Path, manifest: &Manifest) -> Result<PackInfo, String> {
    let digest = sha256_file(file)?;
    let pack = manifest
        .components
        .iter()
        .find(|p| p.sha256.eq_ignore_ascii_case(&digest))
        .cloned()
        .ok_or_else(|| {
            "This file is not a PDFForge component for this version. Use the component file \
             published with this release."
                .to_string()
        })?;
    if !NAMES.contains(&pack.name.as_str()) {
        return Err("Unknown component".into());
    }
    fs::create_dir_all(added).map_err(|e| e.to_string())?;
    let staging = added.join(format!(
        ".{}.partial-{}",
        pack.name,
        uuid::Uuid::new_v4().simple()
    ));
    let result = unpack(file, &pack.name, &staging).and_then(|()| {
        if !staging.join(STAMP).is_file() {
            return Err("The component file is incomplete.".to_string());
        }
        let target = added.join(&pack.name);
        if target.exists() {
            fs::remove_dir_all(&target).map_err(|e| e.to_string())?;
        }
        fs::rename(&staging, &target).map_err(|e| e.to_string())
    });
    if result.is_err() {
        let _ = fs::remove_dir_all(&staging);
    }
    result.map(|()| pack)
}

/// Extract the entries under `<name>/` (and only those) into `dest`, refusing unsafe paths.
fn unpack(file: &Path, name: &str, dest: &Path) -> Result<(), String> {
    let reader = fs::File::open(file).map_err(|e| e.to_string())?;
    let mut archive =
        zip::ZipArchive::new(reader).map_err(|_| "The component file is damaged.".to_string())?;
    let prefix = Path::new(name);
    let mut total: u64 = 0;
    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|_| "The component file is damaged.".to_string())?;
        let Some(path) = entry.enclosed_name() else {
            return Err("The component file contains an unsafe path.".into());
        };
        let Ok(relative) = path.strip_prefix(prefix) else {
            continue;
        };
        if relative.as_os_str().is_empty() {
            continue;
        }
        let out = dest.join(relative);
        if entry.is_dir() {
            fs::create_dir_all(&out).map_err(|e| e.to_string())?;
            continue;
        }
        total += entry.size();
        if total > MAX_UNPACKED_BYTES {
            return Err("The component file is too large.".into());
        }
        if let Some(parent) = out.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let mut target = fs::File::create(&out).map_err(|e| e.to_string())?;
        std::io::copy(&mut entry, &mut target).map_err(|_| "The component file is damaged.".to_string())?;
    }
    Ok(())
}

pub fn remove(added: &Path, name: &str) -> Result<(), String> {
    if !NAMES.contains(&name) {
        return Err("Unknown component".into());
    }
    let dir = added.join(name);
    if dir.exists() {
        fs::remove_dir_all(dir).map_err(|e| e.to_string())?;
    }
    Ok(())
}

// ── commands ─────────────────────────────────────────────────────────────────────────────────

fn statuses(app: &AppHandle) -> Vec<ComponentStatus> {
    let manifest = manifest(app);
    let (bundled, added) = (bundled_root(app), added_root());
    NAMES
        .iter()
        .map(|name| status_of(name, &bundled, &added, &manifest))
        .collect()
}

#[tauri::command]
pub fn components_status(app: AppHandle) -> Vec<ComponentStatus> {
    statuses(&app)
}

#[tauri::command]
pub async fn install_component_file(app: AppHandle, path: String) -> Result<Vec<ComponentStatus>, String> {
    let manifest = manifest(&app);
    tauri::async_runtime::spawn_blocking(move || install_pack(Path::new(&path), &added_root(), &manifest))
        .await
        .map_err(|e| e.to_string())??;
    Ok(statuses(&app))
}

#[tauri::command]
pub fn remove_component(app: AppHandle, name: String) -> Result<Vec<ComponentStatus>, String> {
    remove(&added_root(), &name)?;
    Ok(statuses(&app))
}

/// Download the pack from the build's address, verify it, install it. The only network use
/// besides the updater and Web Page to PDF; the UI confirms first (D-046).
#[tauri::command]
pub async fn download_component(app: AppHandle, name: String) -> Result<Vec<ComponentStatus>, String> {
    let manifest = manifest(&app);
    let base = manifest.base_url.trim().trim_end_matches('/').to_string();
    if base.is_empty() {
        return Err("Downloads are not set up for this build. Use a component file instead.".into());
    }
    let pack = manifest
        .components
        .iter()
        .find(|p| p.name == name)
        .cloned()
        .ok_or_else(|| "Unknown component".to_string())?;
    let added = added_root();
    fs::create_dir_all(&added).map_err(|e| e.to_string())?;
    let download = added.join(format!(".{}.download", pack.file));
    let result = fetch(&app, &format!("{base}/{}", pack.file), &download, &pack).await;
    let installed = match result {
        Ok(()) => {
            let (file, root) = (download.clone(), added.clone());
            tauri::async_runtime::spawn_blocking(move || install_pack(&file, &root, &manifest))
                .await
                .map_err(|e| e.to_string())
                .and_then(|r| r)
        }
        Err(err) => Err(err),
    };
    let _ = fs::remove_file(&download);
    installed?;
    Ok(statuses(&app))
}

async fn fetch(app: &AppHandle, url: &str, dest: &Path, pack: &PackInfo) -> Result<(), String> {
    use futures_util::StreamExt;

    if rustls::crypto::CryptoProvider::get_default().is_none() {
        let _ = rustls::crypto::ring::default_provider().install_default();
    }
    let client = reqwest::Client::builder()
        .user_agent(concat!("PDFForge/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|e| e.to_string())?;
    let response = client
        .get(url)
        .send()
        .await
        .map_err(|e| format!("The download could not start: {e}"))?;
    if !response.status().is_success() {
        return Err(format!("The download server answered {}", response.status()));
    }
    let total = response.content_length().or(Some(pack.bytes));
    let mut out = fs::File::create(dest).map_err(|e| e.to_string())?;
    let mut stream = response.bytes_stream();
    let (mut received, mut reported) = (0u64, 0u64);
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| format!("The download was interrupted: {e}"))?;
        received += chunk.len() as u64;
        if received > pack.bytes + 1024 {
            return Err("The download is larger than expected.".into());
        }
        out.write_all(&chunk).map_err(|e| e.to_string())?;
        if received - reported >= 1 << 20 {
            reported = received;
            let _ = app.emit(
                PROGRESS_EVENT,
                Progress {
                    name: pack.name.clone(),
                    received,
                    total,
                },
            );
        }
    }
    out.flush().map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_pack(path: &Path, entries: &[(&str, &[u8])]) -> String {
        let file = fs::File::create(path).unwrap();
        let mut zip = zip::ZipWriter::new(file);
        let options =
            zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        for (name, data) in entries {
            zip.start_file(*name, options).unwrap();
            zip.write_all(data).unwrap();
        }
        zip.finish().unwrap();
        sha256_file(path).unwrap()
    }

    fn manifest_for(name: &str, file: &Path, sha: &str) -> Manifest {
        Manifest {
            base_url: String::new(),
            components: vec![PackInfo {
                name: name.into(),
                version: "5.4.0".into(),
                file: file.file_name().unwrap().to_string_lossy().into_owned(),
                sha256: sha.into(),
                bytes: fs::metadata(file).unwrap().len(),
            }],
        }
    }

    #[test]
    fn installs_a_pinned_pack_and_reports_it() {
        let tmp = tempfile::tempdir().unwrap();
        let pack = tmp.path().join("PDFForge-tesseract-5.4.0.zip");
        let sha = make_pack(
            &pack,
            &[
                ("tesseract/.pdfforge-vendor", b"5.4.0 abc trim4"),
                ("tesseract/tesseract.exe", b"MZ"),
                ("tesseract/tessdata/eng.traineddata", b"model"),
                ("other/ignored.txt", b"x"),
            ],
        );
        let manifest = manifest_for("tesseract", &pack, &sha.to_uppercase());
        let (bundled, added) = (tmp.path().join("vendor"), tmp.path().join("added"));
        assert_eq!(
            status_of("tesseract", &bundled, &added, &manifest).state,
            "missing"
        );

        install_pack(&pack, &added, &manifest).unwrap();
        assert!(added.join("tesseract/tessdata/eng.traineddata").is_file());
        assert!(!added.join("other").exists() && !added.join("tesseract/other").exists());
        let status = status_of("tesseract", &bundled, &added, &manifest);
        assert_eq!(status.state, "installed");
        assert_eq!(status.version.as_deref(), Some("5.4.0"));
        assert!(!status.downloadable, "no base URL, no download");

        fs::create_dir_all(bundled.join("tesseract")).unwrap();
        assert_eq!(
            status_of("tesseract", &bundled, &added, &manifest).state,
            "bundled"
        );

        remove(&added, "tesseract").unwrap();
        assert!(!added.join("tesseract").exists());
        assert!(remove(&added, "../x").is_err());
    }

    #[test]
    fn refuses_unpinned_or_broken_packs() {
        let tmp = tempfile::tempdir().unwrap();
        let added = tmp.path().join("added");
        let good = tmp.path().join("good.zip");
        let sha = make_pack(&good, &[("tesseract/.pdfforge-vendor", b"5.4.0")]);
        let manifest = manifest_for("tesseract", &good, &sha);

        let other = tmp.path().join("other.zip");
        make_pack(&other, &[("tesseract/.pdfforge-vendor", b"evil")]);
        assert!(install_pack(&other, &added, &manifest)
            .unwrap_err()
            .contains("not a PDFForge"));

        let no_stamp = tmp.path().join("nostamp.zip");
        let sha2 = make_pack(&no_stamp, &[("tesseract/tesseract.exe", b"MZ")]);
        let incomplete = manifest_for("tesseract", &no_stamp, &sha2);
        assert!(install_pack(&no_stamp, &added, &incomplete).is_err());
        assert!(!added.join("tesseract").exists());
        let leftovers: Vec<_> = fs::read_dir(&added).unwrap().collect();
        assert!(leftovers.is_empty(), "staging folders are cleaned up");

        let evil = tmp.path().join("evil.zip");
        let sha3 = make_pack(&evil, &[("tesseract/../../escape.txt", b"x")]);
        let unsafe_manifest = manifest_for("tesseract", &evil, &sha3);
        assert!(install_pack(&evil, &added, &unsafe_manifest).is_err());
        assert!(!tmp.path().join("escape.txt").exists());
    }

    #[test]
    fn download_needs_a_base_url_and_a_known_pack() {
        let manifest = Manifest {
            base_url: "https://example.com/r".into(),
            components: vec![PackInfo {
                name: "libreoffice".into(),
                version: "26.2.6".into(),
                file: "PDFForge-libreoffice-26.2.6.zip".into(),
                sha256: "00".into(),
                bytes: 180_000_000,
            }],
        };
        let tmp = tempfile::tempdir().unwrap();
        let s = status_of("libreoffice", tmp.path(), tmp.path(), &manifest);
        assert!(s.downloadable);
        assert_eq!(s.download_bytes, Some(180_000_000));
        assert!(!status_of("tesseract", tmp.path(), tmp.path(), &manifest).downloadable);
    }
}
