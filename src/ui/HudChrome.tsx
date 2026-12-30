import React, { useEffect, useRef } from "react";
import {
  Box,
  Camera,
  CameraOff,
  Expand,
  EyeOff,
  Layers,
  Maximize2,
  Minimize2,
  Music,
  Play,
  Pause,
  RotateCcw,
  SlidersHorizontal,
  Upload,
  X,
} from "lucide-react";
import { useHoloStore } from "../store/useHoloStore";
import { THEME_ORDER, THEME_PALETTES } from "../engine/types";
import type { AudioFeatures, AudioSourceType, HoloTheme } from "../engine/types";

interface HudChromeProps {
  audioRef: React.MutableRefObject<AudioFeatures>;
  onSwitchModule: (id: string) => void;
  onSelectTheme: (theme: HoloTheme) => void;
  onToggleCamera: () => void;
  onToggleExplode: () => void;
  onResetView: () => void;
  onTogglePlayback: () => void;
  onAudioSourceChange: (src: AudioSourceType) => void;
  onOpenFilePicker: () => void;
  onToggleGlbHolo: () => void;
}

export const HudChrome: React.FC<HudChromeProps> = ({
  audioRef,
  onSwitchModule,
  onSelectTheme,
  onToggleCamera,
  onToggleExplode,
  onResetView,
  onTogglePlayback,
  onAudioSourceChange,
  onOpenFilePicker,
  onToggleGlbHolo,
}) => {
  const {
    theme,
    activeModuleId,
    modules,
    cleanMode,
    toggleCleanMode,
    settingsOpen,
    setSettingsOpen,
    cameraEnabled,
    audioSource,
    trackName,
    isPlaying,
    telemetry,
    settings,
    toast,
  } = useHoloStore();

  const specCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

  useEffect(() => {
    let rafId = 0;
    let lastDrawMs = 0;
    const drawSpec = (now: number) => {
      rafId = requestAnimationFrame(drawSpec);
      if (now - lastDrawMs < 33) return;
      lastDrawMs = now;
      const canvas = specCanvasRef.current;
      if (!canvas || cleanMode) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      const p = THEME_PALETTES[theme];
      const spec = audioRef.current.spectrum;
      const bars = 28;
      const bw = w / bars - 1.5;

      for (let i = 0; i < bars; i++) {
        const idx = Math.floor((i / bars) * 96);
        const val = Math.max(0.06, spec[idx] ?? 0);
        const bh = val * (h - 2);
        ctx.fillStyle = val > 0.72 ? p.hot : p.primary;
        ctx.globalAlpha = 0.45 + val * 0.55;
        ctx.fillRect(i * (bw + 1.5), h - bh, bw, bh);
      }
    };
    rafId = requestAnimationFrame(drawSpec);
    return () => cancelAnimationFrame(rafId);
  }, [audioRef, theme, cleanMode]);

  const handleWindowAction = async (action: "min" | "max" | "full" | "close") => {
    if (!isTauri) {
      if (action === "max" || action === "full") {
        if (document.fullscreenElement) await document.exitFullscreen();
        else await document.documentElement.requestFullscreen();
      }
      return;
    }
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    const win = getCurrentWindow();
    if (action === "min") await win.minimize();
    else if (action === "max") await win.toggleMaximize();
    else if (action === "full") {
      const isFull = await win.isFullscreen();
      await win.setFullscreen(!isFull);
    } else if (action === "close") await win.close();
  };

  const isGlbActive = activeModuleId.startsWith("glb_");

  return (
    <>
      {/* Top Bar (Frameless Drag Region) */}
      <header
        data-tauri-drag-region
        className={`fixed top-0 right-0 left-0 z-30 flex h-12 items-center justify-between px-4 transition-all duration-300 ${
          cleanMode
            ? "pointer-events-none -translate-y-full opacity-0"
            : "translate-y-0 opacity-100"
        }`}
      >
        {/* Left: Brand + FPS */}
        <div
          data-tauri-drag-region
          className="flex items-center gap-3 rounded-lg holo-panel px-3 py-1.5"
        >
          <span
            className="font-mono-hud text-xs font-bold tracking-[0.22em]"
            style={{ color: "var(--hc-primary)" }}
          >
            HOLO-DECK 09
          </span>
          <span className="h-3 w-px bg-white/15" />
          <span
            className="font-mono-hud text-[10px]"
            style={{ color: "var(--hc-text-dim)" }}
          >
            {telemetry.fps} FPS
          </span>
        </div>

        {/* Center: Module Switcher Pills */}
        <nav className="flex max-w-[54vw] items-center gap-1.5 overflow-x-auto rounded-lg holo-panel px-2 py-1">
          {modules.map((m) => (
            <button
              key={m.id}
              onClick={() => onSwitchModule(m.id)}
              className={`flex shrink-0 cursor-pointer items-center gap-1.5 rounded px-2.5 py-1 font-mono-hud text-[10px] tracking-wider ${
                activeModuleId === m.id ? "holo-chip-active" : "holo-chip"
              }`}
              title={m.subtitle}
            >
              <span className="opacity-65">{m.code}</span>
              <span>{m.name}</span>
              {m.isExternal && <Box className="h-3 w-3 opacity-80" />}
            </button>
          ))}
        </nav>

        {/* Right: Themes + Pure Mode + Settings + Window Controls */}
        <div className="flex items-center gap-2 rounded-lg holo-panel px-2.5 py-1">
          <div className="flex items-center gap-1.5 pr-1">
            {THEME_ORDER.map((id) => (
              <button
                key={id}
                onClick={() => onSelectTheme(id)}
                title={`${THEME_PALETTES[id].label} (X)`}
                className={`h-3.5 w-3.5 cursor-pointer rounded-full border transition-transform ${
                  theme === id ? "scale-125 border-white" : "border-white/30 opacity-70 hover:opacity-100"
                }`}
                style={{
                  background: THEME_PALETTES[id].primary,
                  boxShadow: theme === id ? `0 0 10px ${THEME_PALETTES[id].primary}` : "none",
                }}
              />
            ))}
          </div>
          <span className="h-3 w-px bg-white/15" />
          <button
            onClick={toggleCleanMode}
            title="纯净录屏/壁纸模式 (H)"
            className="cursor-pointer rounded p-1 text-white/75 hover:bg-white/10 hover:text-white"
          >
            <EyeOff className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={() => setSettingsOpen(!settingsOpen)}
            title="系统校准与音频设置"
            className={`cursor-pointer rounded p-1 hover:bg-white/10 ${
              settingsOpen ? "text-[var(--hc-primary)]" : "text-white/75 hover:text-white"
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
          </button>
          <span className="h-3 w-px bg-white/15" />
          <button
            onClick={() => handleWindowAction("min")}
            className="cursor-pointer rounded p-1 text-white/70 hover:bg-white/10 hover:text-white"
            aria-label="Minimize"
          >
            <Minimize2 className="h-3 w-3" />
          </button>
          <button
            onClick={() => handleWindowAction("full")}
            className="cursor-pointer rounded p-1 text-white/70 hover:bg-white/10 hover:text-white"
            aria-label="Fullscreen"
            title="全屏模式"
          >
            <Expand className="h-3 w-3" />
          </button>
          <button
            onClick={() => handleWindowAction("max")}
            className="cursor-pointer rounded p-1 text-white/70 hover:bg-white/10 hover:text-white"
            aria-label="Maximize"
            title="最大化 / 还原"
          >
            <Maximize2 className="h-3 w-3" />
          </button>
          {isTauri && (
            <button
              onClick={() => handleWindowAction("close")}
              className="cursor-pointer rounded p-1 text-white/70 hover:bg-red-500/70 hover:text-white"
              aria-label="Close"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </header>

      {/* Bottom Compact Control Dock */}
      <footer
        className={`fixed bottom-4 left-1/2 z-30 flex -translate-x-1/2 items-center gap-2 rounded-xl holo-panel corner-bracket px-3 py-2 transition-all duration-300 ${
          cleanMode
            ? "pointer-events-none translate-y-16 opacity-0"
            : "translate-y-0 opacity-100"
        }`}
      >
        {/* Audio controls */}
        <button
          onClick={onTogglePlayback}
          className={`flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-mono-hud text-[10px] tracking-wider ${
            isPlaying ? "holo-chip-active" : "holo-chip"
          }`}
          title="播放/暂停电音或本地音频"
        >
          {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
          <span className="max-w-[116px] truncate">
            {audioSource === "wasapi"
              ? "WASAPI LIVE"
              : trackName || "PLAY BEAT"}
          </span>
        </button>

        <button
          onClick={() => onAudioSourceChange(audioSource === "wasapi" ? "synth" : "wasapi")}
          className={`cursor-pointer rounded-lg px-2 py-1.5 font-mono-hud text-[10px] ${
            audioSource === "wasapi" ? "holo-chip-active" : "holo-chip"
          }`}
          title="切换系统内录 / 内置 124 BPM 电音"
        >
          <Music className="h-3.5 w-3.5" />
        </button>

        <canvas
          ref={specCanvasRef}
          width={92}
          height={24}
          className="hidden sm:block"
        />

        <span className="h-5 w-px bg-white/15" />

        {/* Gesture / Camera Toggle */}
        <button
          onClick={onToggleCamera}
          className={`flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-mono-hud text-[10px] tracking-wider ${
            cameraEnabled ? "holo-chip-active" : "holo-chip"
          }`}
          title="开启/关闭离线 MediaPipe 摄像头手势追踪"
        >
          {cameraEnabled ? <Camera className="h-3.5 w-3.5" /> : <CameraOff className="h-3.5 w-3.5" />}
          <span>{cameraEnabled ? "CAM ON" : "GESTURE"}</span>
        </button>

        {/* Explode / Reassemble */}
        <button
          onClick={onToggleExplode}
          className={`flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-mono-hud text-[10px] tracking-wider ${
            telemetry.explodePct > 40 ? "holo-chip-active" : "holo-chip"
          }`}
          title="拆解 / 磁吸重组 (Space)"
        >
          <Expand className="h-3.5 w-3.5" />
          <span>{telemetry.explodePct > 40 ? "LOCK" : "EXPLODE"}</span>
        </button>

        {/* GLB Holo / PBR toggle */}
        {isGlbActive && (
          <button
            onClick={onToggleGlbHolo}
            className={`flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1.5 font-mono-hud text-[10px] ${
              settings.glbHoloMode ? "holo-chip-active" : "holo-chip"
            }`}
            title="切换全息线框 / 原贴图 PBR 材质"
          >
            <Layers className="h-3.5 w-3.5" />
            <span>{settings.glbHoloMode ? "HOLO" : "PBR"}</span>
          </button>
        )}

        {/* File Import (.glb / .mp3) */}
        <button
          onClick={onOpenFilePicker}
          className="holo-chip flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1.5 font-mono-hud text-[10px]"
          title="导入本地 .glb/.gltf 模型或音频文件（也支持直接拖入窗口）"
        >
          <Upload className="h-3.5 w-3.5" />
          <span>IMPORT</span>
        </button>

        <button
          onClick={onResetView}
          className="holo-chip cursor-pointer rounded-lg p-1.5"
          title="重置视角"
        >
          <RotateCcw className="h-3.5 w-3.5" />
        </button>
      </footer>

      {/* Toast Notification */}
      {toast && !cleanMode && (
        <div
          key={toast.id}
          className="pointer-events-none fixed top-16 left-1/2 z-40 -translate-x-1/2 rounded-full holo-panel-strong px-4 py-1.5 font-mono-hud text-[11px] tracking-widest"
          style={{ color: "var(--hc-hot)" }}
        >
          {toast.message}
        </div>
      )}

      {/* Subtle hint when in Pure Recording Mode */}
      {cleanMode && (
        <button
          onClick={toggleCleanMode}
          className="fixed right-4 bottom-4 z-40 cursor-pointer rounded-full bg-black/40 px-3 py-1 font-mono-hud text-[10px] tracking-widest text-white/30 backdrop-blur transition hover:text-white/90"
        >
          PRESS H TO RESTORE HUD
        </button>
      )}
    </>
  );
};
