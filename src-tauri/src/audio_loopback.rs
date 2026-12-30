use serde::Serialize;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};
use tauri::{AppHandle, Emitter, State};

#[derive(Debug, Clone, Serialize)]
pub struct WasapiStatus {
    pub running: bool,
    pub device: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct WasapiAudioFrame {
    pub sub_bass: f32,
    pub bass: f32,
    pub mid: f32,
    pub high: f32,
    pub kick: f32,
    pub spectrum: Vec<f32>,
    pub device: String,
}

pub struct WasapiState {
    stop_flag: Arc<AtomicBool>,
    running: Arc<AtomicBool>,
    device_name: Arc<Mutex<String>>,
    worker: Mutex<Option<std::thread::JoinHandle<()>>>,
}

impl Default for WasapiState {
    fn default() -> Self {
        Self {
            stop_flag: Arc::new(AtomicBool::new(false)),
            running: Arc::new(AtomicBool::new(false)),
            device_name: Arc::new(Mutex::new("System Default Output".to_string())),
            worker: Mutex::new(None),
        }
    }
}

#[cfg(windows)]
mod win_loopback {
    use super::*;
    use rustfft::{num_complex::Complex, FftPlanner};
    use std::f32::consts::PI;
    use std::time::{Duration, Instant};
    use windows::Win32::Media::Audio::{
        eConsole, eRender, IAudioCaptureClient, IAudioClient, IMMDeviceEnumerator,
        MMDeviceEnumerator, AUDCLNT_BUFFERFLAGS_SILENT, AUDCLNT_SHAREMODE_SHARED,
        AUDCLNT_STREAMFLAGS_LOOPBACK, WAVEFORMATEX, WAVEFORMATEXTENSIBLE,
    };
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_ALL,
        COINIT_MULTITHREADED,
    };

    const FFT_SIZE: usize = 1024;
    const WAVE_FORMAT_IEEE_FLOAT: u16 = 3;
    const WAVE_FORMAT_PCM: u16 = 1;
    const WAVE_FORMAT_EXTENSIBLE: u16 = 0xFFFE;

    pub fn run_capture_loop(
        app: AppHandle,
        stop_flag: Arc<AtomicBool>,
        running: Arc<AtomicBool>,
        device_name: Arc<Mutex<String>>,
    ) {
        unsafe {
            let hr = CoInitializeEx(None, COINIT_MULTITHREADED);
            let com_inited = hr.is_ok();

            while !stop_flag.load(Ordering::Relaxed) {
                let result = capture_inner(&app, &stop_flag, &running, &device_name);
                running.store(false, Ordering::SeqCst);
                if stop_flag.load(Ordering::Relaxed) {
                    break;
                }
                if let Err(err) = result {
                    eprintln!("[WASAPI] stream interrupted, retrying in 500ms: {err}");
                }
                // Wait 500ms before attempting to re-acquire the new default audio device
                for _ in 0..10 {
                    if stop_flag.load(Ordering::Relaxed) {
                        break;
                    }
                    std::thread::sleep(Duration::from_millis(50));
                }
            }
            running.store(false, Ordering::SeqCst);

            if com_inited {
                CoUninitialize();
            }
        }
    }

    unsafe fn capture_inner(
        app: &AppHandle,
        stop_flag: &AtomicBool,
        running: &AtomicBool,
        device_name: &Mutex<String>,
    ) -> Result<(), String> {
        let enumerator: IMMDeviceEnumerator =
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
                .map_err(|e| format!("IMMDeviceEnumerator failed: {e}"))?;

        let device = enumerator
            .GetDefaultAudioEndpoint(eRender, eConsole)
            .map_err(|e| format!("GetDefaultAudioEndpoint failed: {e}"))?;

        if let Ok(id) = device.GetId() {
            let _ = id.to_string();
            CoTaskMemFree(Some(id.0 as _));
        }

        if let Ok(mut guard) = device_name.lock() {
            *guard = "WASAPI Default Output".to_string();
        }

        let audio_client: IAudioClient = device
            .Activate(CLSCTX_ALL, None)
            .map_err(|e| format!("IAudioClient Activate failed: {e}"))?;

        let mix_fmt_ptr: *mut WAVEFORMATEX = audio_client
            .GetMixFormat()
            .map_err(|e| format!("GetMixFormat failed: {e}"))?;

        let mix_fmt = &*mix_fmt_ptr;
        let sample_rate = mix_fmt.nSamplesPerSec as f32;
        let channels = mix_fmt.nChannels as usize;
        let bits = mix_fmt.wBitsPerSample;
        let tag = mix_fmt.wFormatTag;
        let block_align = mix_fmt.nBlockAlign as usize;

        let mut is_float = tag == WAVE_FORMAT_IEEE_FLOAT;
        if tag == WAVE_FORMAT_EXTENSIBLE && mix_fmt.cbSize >= 22 {
            let ext = &*(mix_fmt_ptr as *const WAVEFORMATEXTENSIBLE);
            // KSDATAFORMAT_SUBTYPE_IEEE_FLOAT = {00000003-0000-0010-8000-00aa00389b71}
            let sub = ext.SubFormat;
            if sub.data1 == 3 {
                is_float = true;
            }
        }

        let hns_requested: i64 = 500_000; // 50ms buffer
        audio_client
            .Initialize(
                AUDCLNT_SHAREMODE_SHARED,
                AUDCLNT_STREAMFLAGS_LOOPBACK,
                hns_requested,
                0,
                mix_fmt_ptr,
                None,
            )
            .map_err(|e| {
                CoTaskMemFree(Some(mix_fmt_ptr as _));
                format!("IAudioClient Initialize failed: {e}")
            })?;

        let capture_client: IAudioCaptureClient = audio_client
            .GetService()
            .map_err(|e| {
                CoTaskMemFree(Some(mix_fmt_ptr as _));
                format!("GetService IAudioCaptureClient failed: {e}")
            })?;

        audio_client.Start().map_err(|e| {
            CoTaskMemFree(Some(mix_fmt_ptr as _));
            format!("IAudioClient Start failed: {e}")
        })?;

        running.store(true, Ordering::SeqCst);

        // Precompute Hann window + FFT planner
        let hann: Vec<f32> = (0..FFT_SIZE)
            .map(|i| 0.5 * (1.0 - (2.0 * PI * i as f32 / (FFT_SIZE - 1) as f32).cos()))
            .collect();
        let mut planner = FftPlanner::<f32>::new();
        let fft = planner.plan_fft_forward(FFT_SIZE);

        let mut ring = vec![0.0f32; FFT_SIZE];
        let mut ring_pos: usize = 0;
        let mut fft_buf = vec![Complex { re: 0.0f32, im: 0.0f32 }; FFT_SIZE];
        let mut prev_spec = vec![0.0f32; 128];

        let mut avg_bass = 0.05f32;
        let mut kick_impulse = 0.0f32;
        let mut last_kick = Instant::now() - Duration::from_secs(2);
        let mut last_emit = Instant::now();

        let dev_label = device_name
            .lock()
            .map(|g| g.clone())
            .unwrap_or_else(|_| "WASAPI Loopback".to_string());

        while !stop_flag.load(Ordering::Relaxed) {
            let mut packet_len = match capture_client.GetNextPacketSize() {
                Ok(n) => n,
                Err(e) => {
                    let _ = audio_client.Stop();
                    CoTaskMemFree(Some(mix_fmt_ptr as _));
                    return Err(format!("Device invalidated or capture error: {e}"));
                }
            };
            while packet_len > 0 {
                let mut data_ptr: *mut u8 = std::ptr::null_mut();
                let mut num_frames: u32 = 0;
                let mut flags: u32 = 0;

                if capture_client
                    .GetBuffer(&mut data_ptr, &mut num_frames, &mut flags, None, None)
                    .is_ok()
                {
                    let frames = num_frames as usize;
                    if (flags & (AUDCLNT_BUFFERFLAGS_SILENT.0 as u32)) != 0 || data_ptr.is_null() {
                        for _ in 0..frames {
                            ring[ring_pos] = 0.0;
                            ring_pos = (ring_pos + 1) % FFT_SIZE;
                        }
                    } else if channels > 0 && block_align > 0 {
                        let byte_len = frames * block_align;
                        let bytes = std::slice::from_raw_parts(data_ptr, byte_len);
                        for f in 0..frames {
                            let frame_off = f * block_align;
                            let mut mono = 0.0f32;
                            if is_float && bits == 32 {
                                for c in 0..channels {
                                    let s_off = frame_off + c * 4;
                                    if s_off + 4 <= bytes.len() {
                                        let v = f32::from_le_bytes([
                                            bytes[s_off],
                                            bytes[s_off + 1],
                                            bytes[s_off + 2],
                                            bytes[s_off + 3],
                                        ]);
                                        mono += v;
                                    }
                                }
                                mono /= channels as f32;
                            } else if (tag == WAVE_FORMAT_PCM || !is_float) && bits == 16 {
                                for c in 0..channels {
                                    let s_off = frame_off + c * 2;
                                    if s_off + 2 <= bytes.len() {
                                        let v = i16::from_le_bytes([bytes[s_off], bytes[s_off + 1]]);
                                        mono += v as f32 / 32768.0;
                                    }
                                }
                                mono /= channels as f32;
                            }
                            ring[ring_pos] = mono;
                            ring_pos = (ring_pos + 1) % FFT_SIZE;
                        }
                    }
                    let _ = capture_client.ReleaseBuffer(num_frames);
                }

                packet_len = match capture_client.GetNextPacketSize() {
                    Ok(n) => n,
                    Err(e) => {
                        let _ = audio_client.Stop();
                        CoTaskMemFree(Some(mix_fmt_ptr as _));
                        return Err(format!("Device invalidated mid-packet: {e}"));
                    }
                };
            }

            // Emit 60Hz FFT frames (~16ms interval)
            if last_emit.elapsed() >= Duration::from_millis(16) {
                last_emit = Instant::now();

                for i in 0..FFT_SIZE {
                    let s = ring[(ring_pos + i) % FFT_SIZE];
                    fft_buf[i] = Complex {
                        re: s * hann[i],
                        im: 0.0,
                    };
                }
                fft.process(&mut fft_buf);

                let half = FFT_SIZE / 2;
                let bin_hz = sample_rate / FFT_SIZE as f32;
                let mag_norm = |idx: usize| -> f32 {
                    let c = fft_buf[idx];
                    let m = (c.re * c.re + c.im * c.im).sqrt() / (FFT_SIZE as f32 * 0.16);
                    // Gentle perceptual compression
                    (m.max(0.0).sqrt()).min(1.0)
                };

                let band_avg = |lo_hz: f32, hi_hz: f32| -> f32 {
                    let i0 = (lo_hz / bin_hz).floor().max(1.0) as usize;
                    let i1 = (hi_hz / bin_hz).ceil().min((half - 1) as f32) as usize;
                    if i1 < i0 {
                        return 0.0;
                    }
                    let mut sum = 0.0f32;
                    for i in i0..=i1 {
                        sum += mag_norm(i);
                    }
                    (sum / (i1 - i0 + 1) as f32).min(1.0)
                };

                let sub_bass = band_avg(20.0, 85.0);
                let bass = band_avg(85.0, 220.0);
                let mid = band_avg(220.0, 2000.0);
                let high = band_avg(2000.0, 16000.0);

                // Sliding average kick detection (220ms cooldown)
                let bass_energy = sub_bass * 0.65 + bass * 0.35;
                let threshold = (avg_bass * 1.38 + 0.08).max(0.24);
                if bass_energy > threshold && last_kick.elapsed() >= Duration::from_millis(220) {
                    last_kick = Instant::now();
                    kick_impulse = (0.72 + (bass_energy - threshold) * 1.8).min(1.0);
                } else {
                    kick_impulse *= 0.86;
                }
                avg_bass = avg_bass * 0.92 + bass_energy * 0.08;

                // 128-bin smoothed spectrum
                let max_bin = (14000.0 / bin_hz).min((half - 1) as f32) as usize;
                for i in 0..128 {
                    let t = i as f32 / 127.0;
                    let b_idx = ((t.powf(1.8) * max_bin as f32) as usize).min(half - 1);
                    let val = mag_norm(b_idx);
                    prev_spec[i] = prev_spec[i] * 0.45 + val * 0.55;
                }

                let frame = WasapiAudioFrame {
                    sub_bass,
                    bass,
                    mid,
                    high,
                    kick: kick_impulse,
                    spectrum: prev_spec.clone(),
                    device: dev_label.clone(),
                };
                let _ = app.emit("wasapi-audio-frame", frame);
            }

            std::thread::sleep(Duration::from_millis(4));
        }

        let _ = audio_client.Stop();
        CoTaskMemFree(Some(mix_fmt_ptr as _));
        Ok(())
    }
}

#[tauri::command]
pub fn start_wasapi_loopback(
    app: AppHandle,
    state: State<'_, WasapiState>,
) -> WasapiStatus {
    if state.running.load(Ordering::SeqCst) {
        let dev = state
            .device_name
            .lock()
            .map(|g| g.clone())
            .unwrap_or_else(|_| "System Default Output".to_string());
        return WasapiStatus {
            running: true,
            device: dev,
        };
    }

    #[cfg(windows)]
    {
        // Cleanly join any previously finished worker handle before spawning a new thread
        if let Ok(mut w) = state.worker.lock() {
            if let Some(prev) = w.take() {
                let _ = prev.join();
            }
        }

        state.stop_flag.store(false, Ordering::SeqCst);
        let stop_flag = state.stop_flag.clone();
        let running = state.running.clone();
        let dev_name = state.device_name.clone();
        let app_clone = app.clone();

        let handle = std::thread::spawn(move || {
            win_loopback::run_capture_loop(app_clone, stop_flag, running, dev_name);
        });

        if let Ok(mut w) = state.worker.lock() {
            *w = Some(handle);
        }

        // Wait briefly for COM initialization status
        std::thread::sleep(std::time::Duration::from_millis(120));
        let is_running = state.running.load(Ordering::SeqCst);
        let dev = state
            .device_name
            .lock()
            .map(|g| g.clone())
            .unwrap_or_else(|_| "WASAPI Loopback".to_string());
        WasapiStatus {
            running: is_running,
            device: dev,
        }
    }

    #[cfg(not(windows))]
    {
        let _ = app;
        WasapiStatus {
            running: false,
            device: "Unsupported OS".to_string(),
        }
    }
}

#[tauri::command]
pub fn stop_wasapi_loopback(state: State<'_, WasapiState>) {
    state.stop_flag.store(true, Ordering::SeqCst);
    if let Ok(mut w) = state.worker.lock() {
        if let Some(handle) = w.take() {
            let _ = handle.join();
        }
    }
    state.running.store(false, Ordering::SeqCst);
}

#[tauri::command]
pub fn get_wasapi_status(state: State<'_, WasapiState>) -> WasapiStatus {
    let dev = state
        .device_name
        .lock()
        .map(|g| g.clone())
        .unwrap_or_else(|_| "System Default Output".to_string());
    WasapiStatus {
        running: state.running.load(Ordering::SeqCst),
        device: dev,
    }
}
