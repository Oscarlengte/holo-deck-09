#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

// Hint Windows hybrid-graphics laptops (NVIDIA Optimus / AMD PowerXpress)
// to run HOLO-DECK 09 on the discrete high-performance GPU (e.g. RTX 5060).
#[cfg(windows)]
#[no_mangle]
pub static NvOptimusEnablement: u32 = 1;

#[cfg(windows)]
#[no_mangle]
pub static AmdPowerXpressRequestHighPerformance: u32 = 1;

fn main() {
    holo_deck_09_lib::run()
}
