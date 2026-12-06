use serde::{Deserialize, Serialize};
use serde_json::Value;
use specta::Type;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};
use tauri_specta::Event;

/// Event emitted to the frontend whenever add-ons are discovered, updated, or modified.
#[derive(Debug, Clone, Serialize, Deserialize, Type, Event)]
#[serde(rename_all = "camelCase")]
pub struct AddonsChanged {
    pub addons_dir: String,
    pub total_count: usize,
    pub new_count: usize,
    pub updated: bool,
    pub message: String,
}

/// Manifest / metadata file (`addon.json`) expected inside an add-on subfolder.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct AddonManifest {
    pub id: String,
    pub name: String,
    #[serde(default = "default_version")]
    pub version: String,
    #[serde(default)]
    pub description: String,
    #[serde(default = "default_enabled_by_manifest")]
    pub default_enabled: bool,
    #[serde(default = "default_settings_value")]
    pub default_settings: Value,
}

fn default_version() -> String {
    "1.0.0".to_string()
}

fn default_enabled_by_manifest() -> bool {
    false
}

fn default_settings_value() -> Value {
    Value::Object(serde_json::Map::new())
}

/// Runtime info & state returned to the UI for each add-on.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct AddonInfo {
    pub id: String,
    pub name: String,
    pub version: String,
    pub description: String,
    pub folder_path: String,
    pub enabled: bool,
    pub is_new: bool,
    pub settings: Value,
}

/// Result returned when scanning/refreshing or modifying add-ons.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct AddonsScanResult {
    pub addons_dir: String,
    pub addons: Vec<AddonInfo>,
    pub new_count: usize,
    pub updated: bool,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct PersistedAddonEntry {
    enabled: bool,
    settings: Value,
    seen: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct PersistedAddonsState {
    entries: HashMap<String, PersistedAddonEntry>,
}

/// Ensures the add-ons directory exists in a writable location (`app_data_dir/addons`)
/// so runtime creation, discovery, and state updates never hit Program Files ACL issues.
pub fn ensure_addons_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let base_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("failed to resolve app data directory: {e}"))?;
    let addons_dir = base_dir.join("addons");
    if !addons_dir.exists() {
        fs::create_dir_all(&addons_dir)
            .map_err(|e| format!("failed to create add-ons directory: {e}"))?;
    }
    Ok(addons_dir)
}

fn state_file_path(app: &AppHandle) -> Result<PathBuf, String> {
    let base_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("failed to resolve app data directory: {e}"))?;
    if !base_dir.exists() {
        fs::create_dir_all(&base_dir)
            .map_err(|e| format!("failed to create app data directory: {e}"))?;
    }
    Ok(base_dir.join("addons-state.json"))
}

fn load_state(app: &AppHandle) -> PersistedAddonsState {
    let Ok(path) = state_file_path(app) else {
        return PersistedAddonsState::default();
    };
    let Ok(content) = fs::read_to_string(&path) else {
        return PersistedAddonsState::default();
    };
    serde_json::from_str(&content).unwrap_or_default()
}

fn save_state(app: &AppHandle, state: &PersistedAddonsState) -> Result<(), String> {
    let path = state_file_path(app)?;
    let json = serde_json::to_string_pretty(state)
        .map_err(|e| format!("failed to serialize add-ons state: {e}"))?;
    fs::write(&path, json).map_err(|e| format!("failed to write add-ons state: {e}"))?;
    Ok(())
}

fn read_manifest_from_folder(folder: &Path) -> Option<AddonManifest> {
    let manifest_path = folder.join("addon.json");
    if !manifest_path.is_file() {
        return None;
    }
    let raw = fs::read_to_string(&manifest_path).ok()?;
    let mut manifest: AddonManifest = serde_json::from_str(&raw).ok()?;
    if manifest.id.trim().is_empty() {
        manifest.id = folder.file_name()?.to_string_lossy().to_string();
    }
    if manifest.name.trim().is_empty() {
        manifest.name = manifest.id.clone();
    }
    if manifest.default_settings.is_null() {
        manifest.default_settings = default_settings_value();
    }
    Some(manifest)
}

/// Scans the add-ons folder, detects new/removed add-ons, updates state,
/// and emits `AddonsChanged` when new add-ons are found or state is updated.
pub fn scan_and_refresh(app: &AppHandle, emit_event: bool) -> Result<AddonsScanResult, String> {
    let addons_dir = ensure_addons_dir(app)?;
    let mut state = load_state(app);

    let mut discovered: Vec<(AddonManifest, PathBuf)> = Vec::new();
    let entries = fs::read_dir(&addons_dir)
        .map_err(|e| format!("failed to read add-ons directory: {e}"))?;

    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            if let Some(manifest) = read_manifest_from_folder(&path) {
                discovered.push((manifest, path));
            }
        }
    }

    discovered.sort_by(|a, b| a.0.name.to_lowercase().cmp(&b.0.name.to_lowercase()));

    let mut new_count = 0usize;
    let mut updated = false;
    let mut addons: Vec<AddonInfo> = Vec::with_capacity(discovered.len());

    let current_ids: HashSet<String> = discovered.iter().map(|(m, _)| m.id.clone()).collect();
    let prev_len = state.entries.len();
    state.entries.retain(|id, _| current_ids.contains(id));
    if state.entries.len() != prev_len {
        updated = true;
    }

    for (manifest, folder_path) in discovered {
        let is_new = match state.entries.get(&manifest.id) {
            Some(existing) => !existing.seen,
            None => true,
        };

        if is_new {
            new_count += 1;
            updated = true;
            let settings = if manifest.default_settings.is_object() {
                manifest.default_settings.clone()
            } else {
                default_settings_value()
            };
            state.entries.insert(
                manifest.id.clone(),
                PersistedAddonEntry {
                    enabled: manifest.default_enabled,
                    settings,
                    seen: true,
                },
            );
        }

        let entry = state.entries.get(&manifest.id).cloned().unwrap_or_default();
        addons.push(AddonInfo {
            id: manifest.id,
            name: manifest.name,
            version: manifest.version,
            description: manifest.description,
            folder_path: folder_path.to_string_lossy().to_string(),
            enabled: entry.enabled,
            is_new,
            settings: entry.settings,
        });
    }

    if updated {
        save_state(app, &state)?;
    }

    let message = if new_count > 0 {
        format!("تم العثور على {} إضافة جديدة وتم تحديث الإضافات", new_count)
    } else if updated {
        "تم تحديث الإضافات".to_string()
    } else {
        "الإضافات محدثة".to_string()
    };

    let result = AddonsScanResult {
        addons_dir: addons_dir.to_string_lossy().to_string(),
        addons,
        new_count,
        updated,
        message: message.clone(),
    };

    if emit_event && (new_count > 0 || updated) {
        let _ = AddonsChanged {
            addons_dir: result.addons_dir.clone(),
            total_count: result.addons.len(),
            new_count,
            updated,
            message,
        }
        .emit(app);
    }

    Ok(result)
}

pub fn set_addon_enabled(
    app: &AppHandle,
    addon_id: &str,
    enabled: bool,
) -> Result<AddonsScanResult, String> {
    let _ = ensure_addons_dir(app)?;
    let mut state = load_state(app);
    let entry = state.entries.entry(addon_id.to_string()).or_default();
    entry.enabled = enabled;
    entry.seen = true;
    save_state(app, &state)?;
    scan_and_refresh(app, true)
}

pub fn update_addon_settings(
    app: &AppHandle,
    addon_id: &str,
    settings: Value,
) -> Result<AddonsScanResult, String> {
    let _ = ensure_addons_dir(app)?;
    let mut state = load_state(app);
    let entry = state.entries.entry(addon_id.to_string()).or_default();
    entry.settings = settings;
    entry.seen = true;
    save_state(app, &state)?;
    scan_and_refresh(app, true)
}
