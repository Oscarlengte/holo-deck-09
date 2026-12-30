use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExternalModelEntry {
    pub filename: String,
    #[serde(rename = "displayName")]
    pub display_name: String,
    #[serde(rename = "sizeBytes")]
    pub size_bytes: u64,
}

fn candidate_model_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            dirs.push(parent.join("extensions").join("models"));
            if let Some(gp) = parent.parent() {
                dirs.push(gp.join("extensions").join("models"));
                if let Some(ggp) = gp.parent() {
                    dirs.push(ggp.join("extensions").join("models"));
                }
            }
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        dirs.push(cwd.join("extensions").join("models"));
        if let Some(p) = cwd.parent() {
            dirs.push(p.join("extensions").join("models"));
        }
    }
    dirs
}

fn find_models_dir() -> Option<PathBuf> {
    candidate_model_dirs()
        .into_iter()
        .find(|d| d.exists() && d.is_dir())
}

#[tauri::command]
pub fn list_extension_models() -> Vec<ExternalModelEntry> {
    let Some(dir) = find_models_dir() else {
        return Vec::new();
    };
    let Ok(entries) = fs::read_dir(dir) else {
        return Vec::new();
    };

    let mut out = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let ext = path
            .extension()
            .and_then(|s| s.to_str())
            .map(|s| s.to_ascii_lowercase())
            .unwrap_or_default();
        if ext != "glb" && ext != "gltf" {
            continue;
        }
        let Some(filename) = path.file_name().and_then(|s| s.to_str()).map(String::from) else {
            continue;
        };
        let display_name = path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or(&filename)
            .to_string();
        let size_bytes = entry.metadata().map(|m| m.len()).unwrap_or(0);
        out.push(ExternalModelEntry {
            filename,
            display_name,
            size_bytes,
        });
    }
    out.sort_by(|a, b| a.filename.cmp(&b.filename));
    out
}

#[tauri::command]
pub fn read_extension_model(filename: String) -> Result<Vec<u8>, String> {
    // Reject any path traversal attempt
    let path_obj = Path::new(&filename);
    if path_obj.components().count() != 1
        || filename.contains('/')
        || filename.contains('\\')
        || filename.contains("..")
    {
        return Err("Invalid model filename".to_string());
    }
    let dir = find_models_dir().ok_or_else(|| "extensions/models directory not found".to_string())?;
    let full = dir.join(&filename);
    fs::read(&full).map_err(|e| format!("Failed to read model: {e}"))
}

#[tauri::command]
pub fn load_user_settings(app: AppHandle) -> Result<String, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let path = dir.join("settings.json");
    if !path.exists() {
        return Ok("{}".to_string());
    }
    fs::read_to_string(path).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn save_user_settings(app: AppHandle, json: String) -> Result<(), String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join("settings.json");
    fs::write(path, json).map_err(|e| e.to_string())
}
