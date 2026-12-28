use crate::state::SharedState;
use pos_core::error::AppError;
use std::path::{Component, Path, PathBuf};
use tauri::State;

const MAX_RAW_MEDIA_BYTES: usize = 25 * 1024 * 1024;

fn io(e: std::io::Error) -> AppError {
    AppError::Internal(format!("custom_media: {e}"))
}

fn sanitize_id(raw: &str) -> Result<String, AppError> {
    let safe: String = raw
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect();
    if safe.is_empty() {
        return Err(AppError::validation("id", "invalid_id"));
    }
    Ok(safe)
}

fn resolve_media_rel(kind: &str, id: Option<&str>) -> Result<PathBuf, AppError> {
    match kind {
        "login_logo" => Ok(PathBuf::from("branding/login-logo.jpg")),
        "staff_avatar" => {
            let raw = id.ok_or_else(|| AppError::validation("id", "missing_id"))?;
            let safe = sanitize_id(raw)?;
            Ok(PathBuf::from(format!("avatars/{safe}.jpg")))
        }
        "pos_menu_card" => {
            let raw = id.ok_or_else(|| AppError::validation("id", "missing_id"))?;
            let safe = sanitize_id(raw)?;
            Ok(PathBuf::from(format!("pos-menu/{safe}.jpg")))
        }
        _ => Err(AppError::validation("kind", "invalid_kind")),
    }
}

/// Ensures `rel` stays strictly under `root` with no traversal components.
fn safe_target_path(root: &Path, rel: &str) -> Result<PathBuf, AppError> {
    let rel_path = Path::new(rel);
    if rel_path.is_absolute() {
        return Err(AppError::validation("path", "invalid_path"));
    }
    for comp in rel_path.components() {
        match comp {
            Component::Normal(_) => {}
            _ => return Err(AppError::validation("path", "invalid_path")),
        }
    }
    let root_canon = std::fs::create_dir_all(root)
        .and_then(|_| root.canonicalize())
        .map_err(io)?;
    let full = root.join(rel_path);
    if let Some(parent) = full.parent() {
        std::fs::create_dir_all(parent).map_err(io)?;
    }
    let parent_canon = full
        .parent()
        .ok_or_else(|| AppError::Internal("media parent".into()))?
        .canonicalize()
        .map_err(io)?;
    if !parent_canon.starts_with(&root_canon) {
        return Err(AppError::validation("path", "outside_media"));
    }
    Ok(full)
}

#[tauri::command]
#[specta::specta]
pub async fn custom_media_save(
    state: State<'_, SharedState>,
    kind: String,
    id: Option<String>,
    bytes: Vec<u8>,
) -> Result<String, AppError> {
    let st = state.inner().clone();
    super::blocking(move || {
        if bytes.is_empty() {
            return Err(AppError::validation("image", "empty_image"));
        }
        if bytes.len() > MAX_RAW_MEDIA_BYTES {
            return Err(AppError::validation("image", "image_too_large"));
        }
        let rel = resolve_media_rel(&kind, id.as_deref())?;
        let rel_str = rel.to_string_lossy().replace('\\', "/");
        let root = Path::new(&st.paths.media);
        let full = safe_target_path(root, &rel_str)?;
        std::fs::write(&full, &bytes).map_err(io)?;
        Ok(rel_str)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn custom_media_remove(
    state: State<'_, SharedState>,
    rel_path: String,
) -> Result<(), AppError> {
    let st = state.inner().clone();
    super::blocking(move || {
        let root = Path::new(&st.paths.media);
        let full = safe_target_path(root, &rel_path)?;
        if full.exists() {
            std::fs::remove_file(&full).map_err(io)?;
        }
        Ok(())
    })
    .await
}
