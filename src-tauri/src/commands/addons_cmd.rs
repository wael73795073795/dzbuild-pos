use crate::addons_manager::{self, AddonsScanResult};
use pos_core::error::AppError;
use serde_json::Value;
use tauri::AppHandle;

fn map_err(msg: String) -> AppError {
    AppError::Io(msg)
}

#[tauri::command]
#[specta::specta]
pub async fn addons_scan(app: AppHandle) -> Result<AddonsScanResult, AppError> {
    crate::commands::blocking(move || addons_manager::scan_and_refresh(&app, true).map_err(map_err))
        .await
}

#[tauri::command]
#[specta::specta]
pub async fn addons_set_enabled(
    app: AppHandle,
    addon_id: String,
    enabled: bool,
) -> Result<AddonsScanResult, AppError> {
    crate::commands::blocking(move || {
        addons_manager::set_addon_enabled(&app, &addon_id, enabled).map_err(map_err)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn addons_update_settings(
    app: AppHandle,
    addon_id: String,
    settings: Value,
) -> Result<AddonsScanResult, AppError> {
    crate::commands::blocking(move || {
        addons_manager::update_addon_settings(&app, &addon_id, settings).map_err(map_err)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn addons_open_dir(app: AppHandle) -> Result<String, AppError> {
    let dir =
        crate::commands::blocking(move || addons_manager::ensure_addons_dir(&app).map_err(map_err))
            .await?;
    let path_str = dir.to_string_lossy().to_string();
    crate::commands::app::app_open_folder(path_str.clone()).await?;
    Ok(path_str)
}
