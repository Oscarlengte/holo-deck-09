mod audio_loopback;
mod commands;

use audio_loopback::WasapiState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(WasapiState::default())
        .invoke_handler(tauri::generate_handler![
            audio_loopback::start_wasapi_loopback,
            audio_loopback::stop_wasapi_loopback,
            audio_loopback::get_wasapi_status,
            commands::list_extension_models,
            commands::read_extension_model,
            commands::load_user_settings,
            commands::save_user_settings,
        ])
        .run(tauri::generate_context!())
        .expect("error while running HOLO-DECK 09");
}
