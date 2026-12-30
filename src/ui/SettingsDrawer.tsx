import React from "react";
import { SlidersHorizontal, X } from "lucide-react";
import { useHoloStore } from "../store/useHoloStore";
import type { AudioSourceType, QualityPreset } from "../engine/types";

interface SettingsDrawerProps {
  hidden: boolean;
  onAudioSourceChange: (src: AudioSourceType) => void;
  onQualityChange: (q: QualityPreset) => void;
  onVolumeChange: (master: number, sfx: number, sensitivity: number) => void;
  onMirrorChange: (mirror: boolean) => void;
  onHoloModeChange: (holo: boolean) => void;
}

const QUALITY_OPTIONS: Array<{ id: QualityPreset; label: string; desc: string }> = [
  { id: "balanced", label: "均衡 35K", desc: "核显流畅" },
  { id: "cinematic", label: "电影 75K", desc: "推荐默认" },
  { id: "ultra", label: "极致 120K", desc: "独显满血" },
];

export const SettingsDrawer: React.FC<SettingsDrawerProps> = ({
  hidden,
  onAudioSourceChange,
  onQualityChange,
  onVolumeChange,
  onMirrorChange,
  onHoloModeChange,
}) => {
  const {
    settingsOpen,
    setSettingsOpen,
    settings,
    updateSettings,
    audioSource,
    wasapiActive,
    wasapiDevice,
    gpuRenderer,
  } = useHoloStore();

  const visible = settingsOpen && !hidden;

  const setVol = (patch: Partial<typeof settings>) => {
    const next = { ...settings, ...patch };
    updateSettings(patch);
    onVolumeChange(next.masterVolume, next.sfxVolume, next.audioSensitivity);
  };

  return (
    <div
      className={`fixed top-16 right-4 bottom-24 z-30 w-[300px] overflow-y-auto holo-panel-strong corner-bracket holo-scroll rounded-lg p-4 transition-all duration-300 ${
        visible
          ? "translate-x-0 opacity-100"
          : "pointer-events-none translate-x-6 opacity-0"
      }`}
    >
      <div className="mb-3 flex items-center justify-between border-b border-white/10 pb-2.5">
        <div className="flex items-center gap-2 font-mono-hud text-xs tracking-widest" style={{ color: "var(--hc-primary)" }}>
          <SlidersHorizontal className="h-3.5 w-3.5" />
          SYSTEM CALIBRATION
        </div>
        <button
          onClick={() => setSettingsOpen(false)}
          className="cursor-pointer rounded p-1 opacity-70 hover:opacity-100"
          aria-label="Close settings"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Active GPU Renderer Telemetry */}
      {gpuRenderer && (
        <section className="mb-3 rounded border border-white/10 bg-white/[0.03] px-2.5 py-1.5">
          <div className="font-mono-hud text-[9px] tracking-widest opacity-60">ACTIVE GPU</div>
          <div
            className="truncate font-mono-hud text-[10px]"
            style={{ color: gpuRenderer.toLowerCase().includes("nvidia") || gpuRenderer.toLowerCase().includes("rtx") ? "var(--hc-primary)" : "var(--hc-hot)" }}
            title={gpuRenderer}
          >
            {gpuRenderer}
          </div>
        </section>
      )}

      {/* Audio Source */}
      <section className="mb-4">
        <div className="mb-1.5 font-mono-hud text-[10px] tracking-widest" style={{ color: "var(--hc-text-dim)" }}>
          AUDIO SOURCE
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {(
            [
              { id: "wasapi", label: "WASAPI 内录" },
              { id: "synth", label: "124 BPM 电音" },
              { id: "mic", label: "麦克风输入" },
              { id: "idle", label: "静音待机" },
            ] as Array<{ id: AudioSourceType; label: string }>
          ).map((item) => (
            <button
              key={item.id}
              onClick={() => onAudioSourceChange(item.id)}
              className={`cursor-pointer rounded px-2.5 py-1.5 text-[11px] font-medium ${
                audioSource === item.id ? "holo-chip-active" : "holo-chip"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
        {wasapiActive && (
          <div className="mt-1.5 truncate font-mono-hud text-[9px]" style={{ color: "var(--hc-primary)" }}>
            ● {wasapiDevice || "System Loopback Active"}
          </div>
        )}
      </section>

      {/* Audio Sliders */}
      <section className="mb-4 space-y-3">
        <div>
          <div className="mb-1 flex justify-between font-mono-hud text-[10px]">
            <span style={{ color: "var(--hc-text-dim)" }}>主音量 MASTER</span>
            <span>{Math.round(settings.masterVolume * 100)}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={settings.masterVolume}
            onChange={(e) => setVol({ masterVolume: Number(e.target.value) })}
            className="holo-slider"
          />
        </div>
        <div>
          <div className="mb-1 flex justify-between font-mono-hud text-[10px]">
            <span style={{ color: "var(--hc-text-dim)" }}>交互音效 SFX (12)</span>
            <span>{Math.round(settings.sfxVolume * 100)}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={settings.sfxVolume}
            onChange={(e) => setVol({ sfxVolume: Number(e.target.value) })}
            className="holo-slider"
          />
        </div>
        <div>
          <div className="mb-1 flex justify-between font-mono-hud text-[10px]">
            <span style={{ color: "var(--hc-text-dim)" }}>音频响应灵敏度</span>
            <span>{settings.audioSensitivity.toFixed(2)}×</span>
          </div>
          <input
            type="range"
            min={0.3}
            max={2.4}
            step={0.05}
            value={settings.audioSensitivity}
            onChange={(e) => setVol({ audioSensitivity: Number(e.target.value) })}
            className="holo-slider"
          />
        </div>
      </section>

      {/* Particle Quality */}
      <section className="mb-4">
        <div className="mb-1.5 font-mono-hud text-[10px] tracking-widest" style={{ color: "var(--hc-text-dim)" }}>
          BLACK HOLE PARTICLES
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          {QUALITY_OPTIONS.map((q) => (
            <button
              key={q.id}
              onClick={() => {
                updateSettings({ quality: q.id });
                onQualityChange(q.id);
              }}
              className={`cursor-pointer rounded px-1.5 py-1.5 text-center ${
                settings.quality === q.id ? "holo-chip-active" : "holo-chip"
              }`}
            >
              <div className="font-mono-hud text-[10px] font-semibold">{q.label}</div>
              <div className="text-[9px] opacity-70">{q.desc}</div>
            </button>
          ))}
        </div>
      </section>

      {/* Gesture & GLB Options */}
      <section className="mb-4 space-y-2.5">
        <div>
          <div className="mb-1 flex justify-between font-mono-hud text-[10px]">
            <span style={{ color: "var(--hc-text-dim)" }}>手势灵敏度</span>
            <span>{settings.gestureSensitivity.toFixed(2)}×</span>
          </div>
          <input
            type="range"
            min={0.5}
            max={2.0}
            step={0.05}
            value={settings.gestureSensitivity}
            onChange={(e) => updateSettings({ gestureSensitivity: Number(e.target.value) })}
            className="holo-slider"
          />
        </div>
        <label className="flex cursor-pointer items-center justify-between text-[11px]">
          <span style={{ color: "var(--hc-text-dim)" }}>摄像头水平镜像</span>
          <input
            type="checkbox"
            checked={settings.mirrorCamera}
            onChange={(e) => {
              updateSettings({ mirrorCamera: e.target.checked });
              onMirrorChange(e.target.checked);
            }}
            className="accent-[var(--hc-primary)]"
          />
        </label>
        <label className="flex cursor-pointer items-center justify-between text-[11px]">
          <span style={{ color: "var(--hc-text-dim)" }}>GLB 全息线框材质</span>
          <input
            type="checkbox"
            checked={settings.glbHoloMode}
            onChange={(e) => {
              updateSettings({ glbHoloMode: e.target.checked });
              onHoloModeChange(e.target.checked);
            }}
            className="accent-[var(--hc-primary)]"
          />
        </label>
      </section>

      {/* 6-Gesture & Shortcut Cheat Sheet */}
      <section className="border-t border-white/10 pt-3">
        <div className="mb-2 font-mono-hud text-[10px] tracking-widest" style={{ color: "var(--hc-primary)" }}>
          GESTURES & SHORTCUTS
        </div>
        <div className="space-y-1 text-[10px] leading-relaxed" style={{ color: "var(--hc-text-dim)" }}>
          <div>🤏 单手捏合 → 旋转 (带惯性滑行 + 电弧)</div>
          <div>🤲 双手拉扯 → 无级缩放 0.45×~2.4×</div>
          <div>🖐️ 五指张开 → 爆炸拆解 / 超新星炸裂</div>
          <div>✊ 单手握拳 → 磁吸重组锁死</div>
          <div>👋 凌空横挥 → 扫描切换全息模块</div>
          <div>☝️ 单指指向 → 悬停 0.6s 检视参数</div>
          <div className="mt-1.5 font-mono-hud text-[9px] opacity-80">
            SPACE 拆解/重组 · Q/E 切场景 · X 换配色 · H 纯净模式
          </div>
        </div>
      </section>
    </div>
  );
};
