import React, { useCallback, useEffect, useRef, useState } from "react";
import { Upload } from "lucide-react";
import { SceneManager } from "./engine/SceneManager";
import { ModuleRegistry } from "./engine/ModuleRegistry";
import { SignalBus } from "./engine/SignalBus";
import { HandTracker } from "./vision/HandTracker";
import { AudioEngine } from "./audio/AudioEngine";
import { IssTracker } from "./intel/issTracker";
import { QuakeFeed } from "./intel/quakeFeed";
import { EarthLayersFeed } from "./intel/earthLayersFeed";
import {
  TerraIntelModule,
  latLonToFocusRotation,
} from "./modules/TerraIntelModule";
import { SingularityModule } from "./modules/SingularityModule";
import { Core09Module } from "./modules/Core09Module";
import { SolarSystemModule } from "./modules/SolarSystemModule";
import { GlbExploderModule } from "./modules/GlbExploderModule";
import { HudChrome } from "./ui/HudChrome";
import { HandPipOverlay } from "./ui/HandPipOverlay";
import { InspectorCard } from "./ui/InspectorCard";
import { SettingsDrawer } from "./ui/SettingsDrawer";
import { PointerReticleOverlay } from "./ui/PointerReticleOverlay";
import { EarthEventsOverlay } from "./ui/EarthEventsOverlay";
import { SolarSystemOverlay } from "./ui/SolarSystemOverlay";
import { useHoloStore } from "./store/useHoloStore";
import {
  DEFAULT_EARTH_LAYERS,
  THEME_ORDER,
  createEmptyAudioFeatures,
  createEmptyGestureFrame,
} from "./engine/types";
import type {
  AudioFeatures,
  AudioSourceType,
  EarthLayerFlags,
  EarthLayerKey,
  ExternalModelEntry,
  FlightEvent,
  GestureFrame,
  HoloTheme,
  PickResult,
  QualityPreset,
  QuakeEvent,
  WeatherStormEvent,
} from "./engine/types";

export const App: React.FC = () => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dragDepthRef = useRef(0);
  const settingsLoadedRef = useRef(false);
  const [dragOver, setDragOver] = useState(false);
  const [quakeList, setQuakeList] = useState<QuakeEvent[]>([]);
  const [stormList, setStormList] = useState<WeatherStormEvent[]>([]);
  const [flightList, setFlightList] = useState<FlightEvent[]>([]);

  // High-frequency refs shared with canvas overlays (no React re-render per frame)
  const gestureRef = useRef<GestureFrame>(createEmptyGestureFrame());
  const audioRef = useRef<AudioFeatures>(createEmptyAudioFeatures());

  // Core engine singletons
  const sceneMgrRef = useRef<SceneManager | null>(null);
  const registryRef = useRef<ModuleRegistry | null>(null);
  const signalBusRef = useRef<SignalBus | null>(null);
  const handTrackerRef = useRef<HandTracker | null>(null);
  const audioEngineRef = useRef<AudioEngine | null>(null);
  const terraRef = useRef<TerraIntelModule | null>(null);
  const singularityRef = useRef<SingularityModule | null>(null);
  const solarRef = useRef<SolarSystemModule | null>(null);
  const issTrackerRef = useRef<IssTracker | null>(null);
  const quakeFeedRef = useRef<QuakeFeed | null>(null);
  const earthLayersFeedRef = useRef<EarthLayersFeed | null>(null);

  const {
    theme,
    activeModuleId,
    cleanMode,
    cameraStatus,
    setTheme,
    setActiveModuleId,
    setModules,
    toggleCleanMode,
    setCameraEnabled,
    setCameraStatus,
    setAudioState,
    setGpuRenderer,
    setPickedItem,
    setExternalModels,
    setIntelStatus,
    setTelemetry,
    showToast,
  } = useHoloStore();

  const syncModuleList = useCallback(() => {
    const reg = registryRef.current;
    if (!reg) return;
    setModules(
      reg.getAll().map((m) => ({
        id: m.id,
        code: m.code,
        name: m.name,
        subtitle: m.subtitle,
        isExternal: m.id.startsWith("glb_"),
      }))
    );
  }, [setModules]);

  const switchModule = useCallback(
    async (id: string, fromSwipe?: "left" | "right") => {
      const mgr = sceneMgrRef.current;
      if (!mgr) return;
      if (fromSwipe) audioEngineRef.current?.sfx.swipe(fromSwipe);
      try {
        const ok = await mgr.switchModule(id);
        if (ok) {
          setActiveModuleId(id);
          const mod = registryRef.current?.getById(id);
          if (mod) showToast(`${mod.code} · ${mod.name}`);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : "模块加载失败";
        showToast(`加载失败 · ${msg}`);
      }
    },
    [setActiveModuleId, showToast]
  );

  const cycleModule = useCallback(
    (dir: "prev" | "next") => {
      const reg = registryRef.current;
      const current = useHoloStore.getState().activeModuleId;
      const next = reg?.getAdjacent(current, dir);
      if (next) switchModule(next.id, dir === "next" ? "left" : "right");
    },
    [switchModule]
  );

  const applyTheme = useCallback(
    (nextTheme: HoloTheme) => {
      setTheme(nextTheme);
      document.documentElement.setAttribute("data-theme", nextTheme);
      sceneMgrRef.current?.setTheme(nextTheme);
      audioEngineRef.current?.sfx.themeSwitch();
    },
    [setTheme]
  );

  const cycleTheme = useCallback(() => {
    const cur = useHoloStore.getState().theme;
    const idx = THEME_ORDER.indexOf(cur);
    applyTheme(THEME_ORDER[(idx + 1) % THEME_ORDER.length]);
  }, [applyTheme]);

  const importGlbFile = useCallback(
    async (name: string, loadBuffer: () => Promise<ArrayBuffer>) => {
      const mgr = sceneMgrRef.current;
      const reg = registryRef.current;
      if (!mgr || !reg) return;
      const cleanName = name.replace(/\.(glb|gltf)$/i, "");
      const id = `glb_${cleanName.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`;
      const existingCount = reg.getAll().filter((m) => m.id.startsWith("glb_")).length;
      const code = String(5 + existingCount).padStart(2, "0");

      const mod = new GlbExploderModule({
        id,
        code,
        name: cleanName,
        camera: mgr.camera,
        loadBuffer,
        holoMode: useHoloStore.getState().settings.glbHoloMode,
      });
      reg.register(mod, true);
      syncModuleList();
      try {
        audioEngineRef.current?.sfx.modelConstruct();
        const ok = await mgr.switchModule(id);
        if (ok) {
          setActiveModuleId(id);
          showToast(`已装载模型 · ${cleanName.toUpperCase()}`);
        }
      } catch (err) {
        reg.unregister(id);
        syncModuleList();
        const msg = err instanceof Error ? err.message : "无法解析 GLB/GLTF";
        showToast(`模型加载失败 · ${msg}`);
      }
    },
    [syncModuleList, setActiveModuleId, showToast]
  );

  const handleFiles = useCallback(
    async (files: FileList | File[]) => {
      const list = Array.from(files);
      for (const file of list) {
        const lower = file.name.toLowerCase();
        if (lower.endsWith(".glb") || lower.endsWith(".gltf")) {
          await importGlbFile(file.name, () => file.arrayBuffer());
        } else if (/\.(mp3|wav|flac|ogg|m4a)$/.test(lower)) {
          try {
            await audioEngineRef.current?.loadLocalFile(file);
            showToast(`音频已加载 · ${file.name}`);
          } catch {
            showToast("音频解码失败");
          }
        }
      }
    },
    [importGlbFile, showToast]
  );

  // Main Engine Lifecycle
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const signalBus = new SignalBus();
    const registry = new ModuleRegistry();
    const handTracker = new HandTracker();
    const audioEngine = new AudioEngine();
    const issTracker = new IssTracker();
    const quakeFeed = new QuakeFeed();
    const earthLayersFeed = new EarthLayersFeed();

    signalBusRef.current = signalBus;
    registryRef.current = registry;
    handTrackerRef.current = handTracker;
    audioEngineRef.current = audioEngine;
    issTrackerRef.current = issTracker;
    quakeFeedRef.current = quakeFeed;
    earthLayersFeedRef.current = earthLayersFeed;

    audioEngine.setStatusListener((info) => {
      setAudioState({
        audioSource: info.source,
        wasapiActive: info.wasapiActive,
        wasapiDevice: info.wasapiDevice,
        trackName: info.trackName,
        isPlaying: info.isPlaying,
      });
    });

    const sceneMgr = new SceneManager(container, signalBus, registry, {
      onPick: (item) => {
        setPickedItem(item);
        if (item) {
          audioEngine.sfx.beaconLock();
        } else {
          solarRef.current?.setFocusedBody(null);
          if (useHoloStore.getState().activeModuleId === "solar_system" && signalBusRef.current) {
            signalBusRef.current.targetScale = 1.0;
          }
        }
      },
      onTelemetry: (t) => {
        const curG = gestureRef.current;
        setTelemetry({
          fps: t.fps,
          activeGesture: curG.activeGesture,
          handsVisible: curG.handsVisible,
          explodePct: t.explodePct,
          scale: t.scale,
          particleCount: singularityRef.current?.getParticleCount() ?? 0,
          pinchActive: curG.pinchActive,
        });
      },
    });
    sceneMgrRef.current = sceneMgr;
    setGpuRenderer(sceneMgr.getGpuRenderer());

    // Bind gesture/audio callbacks to 12 spatial micro-SFX
    signalBus.setCallbacks({
      onExplodeTriggered: () => audioEngine.sfx.explode(),
      onLockTriggered: () => audioEngine.sfx.lock(),
      onSwipe: (dir) => {
        cycleModule(dir === "left" ? "next" : "prev");
      },
      onPinchStart: (panX) => audioEngine.sfx.pinchGrab(panX),
      onSpinVelocity: (spd) => audioEngine.sfx.spinWhoosh(spd),
      previewPick: (ndcX, ndcY) => sceneMgr.previewPick(ndcX, ndcY),
      onPointTargetLocked: (item) => {
        setPickedItem(item);
        audioEngine.sfx.beaconLock();
        showToast(`已锁定 · ${item.title}`);
      },
    });

    // Register flagship built-in hologram modules
    const terra = new TerraIntelModule(
      sceneMgr.camera,
      () => issTracker.getTelemetry(),
      () => quakeFeed.getEvents(),
      {
        getFlights: (nowMs) => earthLayersFeed.getFlights(nowMs),
        getStorms: () => earthLayersFeed.getStorms(),
        getAurora: () => earthLayersFeed.getAurora(),
        getSatellites: () => earthLayersFeed.getSatellites(),
      },
      useHoloStore.getState().settings.earthLayers
    );
    terraRef.current = terra;
    const singularity = new SingularityModule(
      sceneMgr.camera,
      useHoloStore.getState().settings.quality
    );
    singularityRef.current = singularity;
    const core09 = new Core09Module(sceneMgr.camera);
    const solarSys = new SolarSystemModule(sceneMgr.camera);
    solarRef.current = solarSys;

    registry.register(terra);
    registry.register(singularity);
    registry.register(core09);
    registry.register(solarSys);
    syncModuleList();

    // Start real-world intel feeds (silent offline fallback)
    issTracker.start((tel) => {
      setIntelStatus({
        issMode: tel.mode,
        issLat: tel.lat,
        issLon: tel.lon,
        issAlt: tel.altKm,
        issVel: tel.velKmh,
      });
    });
    quakeFeed.start((events, mode) => {
      setQuakeList(events);
      const top = events[0];
      setIntelStatus({
        quakeMode: mode,
        quakeCount: events.length,
        topQuake: top ? `M${top.mag.toFixed(1)} · ${top.place}` : "",
      });
    });

    earthLayersFeed.setOnUpdate((snap) => {
      setStormList(snap.storms);
      setFlightList(snap.flights);
      setIntelStatus({
        flightMode: snap.flightMode,
        flightCount: snap.flights.length,
        weatherMode: snap.weatherMode,
        stormCount: snap.storms.length,
        auroraMode: snap.aurora.mode,
        auroraKp: snap.aurora.kp,
        auroraScale: snap.aurora.scale,
        satMode: snap.satMode,
        satCount: snap.satellites.length,
      });
    });
    earthLayersFeed.setEnabledLayers(useHoloStore.getState().settings.earthLayers);

    // Load persisted user settings (Tauri file -> localStorage fallback)
    const applySavedConfig = (raw: string) => {
      try {
        const parsed = JSON.parse(raw) as {
          theme?: HoloTheme;
          settings?: Partial<typeof useHoloStore extends { getState: () => infer S } ? S extends { settings: infer ST } ? ST : never : never>;
        };
        if (parsed.theme && THEME_ORDER.includes(parsed.theme)) {
          setTheme(parsed.theme);
          document.documentElement.setAttribute("data-theme", parsed.theme);
          sceneMgr.setTheme(parsed.theme);
        }
        if (parsed.settings) {
          const mergedLayers: EarthLayerFlags = {
            ...DEFAULT_EARTH_LAYERS,
            ...(parsed.settings.earthLayers ?? {}),
          };
          useHoloStore.getState().updateSettings({
            ...parsed.settings,
            earthLayers: mergedLayers,
          });
          const merged = useHoloStore.getState().settings;
          audioEngine.setMasterVolume(merged.masterVolume);
          audioEngine.sfx.setVolume(merged.sfxVolume);
          audioEngine.setSensitivity(merged.audioSensitivity);
          handTracker.setMirror(merged.mirrorCamera);
          singularity.setQuality(merged.quality);
          terra.setLayers(mergedLayers);
          earthLayersFeed.setEnabledLayers(mergedLayers);
          const cap = merged.quality === "balanced" ? 1.0 : merged.quality === "cinematic" ? 1.25 : 1.75;
          sceneMgr.setPixelRatioCap(cap);
        }
      } catch {
        // ignore corrupted config
      } finally {
        settingsLoadedRef.current = true;
      }
    };

    if ("__TAURI_INTERNALS__" in window) {
      import("@tauri-apps/api/core")
        .then(async ({ invoke }) => {
          const json = await invoke<string>("load_user_settings");
          applySavedConfig(json);
        })
        .catch(() => {
          const local = window.localStorage.getItem("holo_deck_09_settings");
          applySavedConfig(local ?? "{}");
        });
    } else {
      const local = window.localStorage.getItem("holo_deck_09_settings");
      applySavedConfig(local ?? "{}");
    }

    // Mount default module
    sceneMgr.switchModule("terra_intel").catch(() => {});

    // Keep ISS telemetry smoothly ticking every 1s even in offline simulation mode
    const issTickId = window.setInterval(() => {
      const tel = issTracker.getTelemetry();
      setIntelStatus({
        issMode: tel.mode,
        issLat: tel.lat,
        issLon: tel.lon,
        issAlt: tel.altKm,
        issVel: tel.velKmh,
      });
    }, 1000);

    // Auto-start WASAPI Loopback when running inside Tauri Windows .exe
    audioEngine.initWasapiIfAvailable().then((ok) => {
      if (ok) showToast("WASAPI 系统音频内录已连接");
    });

    // Discover external *.glb / *.gltf in extensions/models/ (Tauri mode)
    if ("__TAURI_INTERNALS__" in window) {
      import("@tauri-apps/api/core")
        .then(async ({ invoke }) => {
          const list = await invoke<ExternalModelEntry[]>("list_extension_models");
          setExternalModels(list);
          list.forEach((entry, idx) => {
            const id = `glb_${entry.filename.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`;
            const mod = new GlbExploderModule({
              id,
              code: String(5 + idx).padStart(2, "0"),
              name: entry.displayName,
              camera: sceneMgr.camera,
              holoMode: useHoloStore.getState().settings.glbHoloMode,
              loadBuffer: async () => {
                const bytes = await invoke<number[]>("read_extension_model", {
                  filename: entry.filename,
                });
                return new Uint8Array(bytes).buffer;
              },
            });
            registry.register(mod, true);
          });
          if (list.length > 0) syncModuleList();
        })
        .catch(() => {});
    }

    // Track mouse position for virtual 21-joint hand mirror (scoped to canvas)
    let mouseDown = false;
    let lastCursorX = 0.5;
    let lastCursorY = 0.55;
    const onWinPointerMove = (e: PointerEvent) => {
      lastCursorX = e.clientX / Math.max(window.innerWidth, 1);
      lastCursorY = e.clientY / Math.max(window.innerHeight, 1);
      handTracker.setVirtualCursor(lastCursorX, lastCursorY, mouseDown);
    };
    const onWinPointerDown = (e: PointerEvent) => {
      audioEngine.ensureContext();
      if (container.contains(e.target as Node)) {
        mouseDown = true;
        handTracker.setVirtualCursor(lastCursorX, lastCursorY, true);
      }
    };
    const onWinPointerUp = () => {
      mouseDown = false;
      handTracker.setVirtualCursor(lastCursorX, lastCursorY, false);
    };
    window.addEventListener("pointermove", onWinPointerMove);
    window.addEventListener("pointerdown", onWinPointerDown);
    window.addEventListener("pointerup", onWinPointerUp);

    // 60fps vision + audio signal pump
    let prevHandsVisible = 0;
    let pumpId = 0;
    const pump = (nowMs: number) => {
      pumpId = requestAnimationFrame(pump);
      const settings = useHoloStore.getState().settings;

      const gFrame = handTracker.update(nowMs, signalBus.explode);
      gestureRef.current = gFrame;
      if (gFrame.handsVisible > 0 && prevHandsVisible === 0) {
        audioEngine.sfx.handLock();
      }
      prevHandsVisible = gFrame.handsVisible;
      signalBus.ingestGesture(gFrame, settings.gestureSensitivity);

      const aFeat = audioEngine.sample(nowMs);
      audioRef.current = aFeat;
      signalBus.ingestAudio(aFeat);
    };
    pumpId = requestAnimationFrame(pump);

    return () => {
      cancelAnimationFrame(pumpId);
      clearInterval(issTickId);
      window.removeEventListener("pointermove", onWinPointerMove);
      window.removeEventListener("pointerdown", onWinPointerDown);
      window.removeEventListener("pointerup", onWinPointerUp);
      issTracker.stop();
      quakeFeed.stop();
      earthLayersFeed.stop();
      handTracker.dispose();
      audioEngine.dispose();
      sceneMgr.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keyboard shortcuts: Space, Q/E, X, H, 1-4
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return;
      }
      const key = e.key.toLowerCase();
      if (e.code === "Space") {
        e.preventDefault();
        audioEngineRef.current?.ensureContext();
        signalBusRef.current?.toggleExplode();
      } else if (key === "q") {
        cycleModule("prev");
      } else if (key === "e") {
        cycleModule("next");
      } else if (key === "x") {
        cycleTheme();
      } else if (key === "h") {
        audioEngineRef.current?.sfx.cleanModeToggle();
        toggleCleanMode();
      } else if (["1", "2", "3", "4", "5", "6"].includes(key)) {
        const idx = Number(key) - 1;
        const mod = registryRef.current?.getAll()[idx];
        if (mod) switchModule(mod.id);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [cycleModule, cycleTheme, toggleCleanMode, switchModule]);

  const handleToggleCamera = async () => {
    const tracker = handTrackerRef.current;
    if (!tracker) return;
    if (tracker.isActive()) {
      tracker.stop();
      setCameraEnabled(false);
      setCameraStatus("virtual");
      showToast("已切换至虚拟 21 关节手模");
      return;
    }
    setCameraStatus("loading");
    const status = await tracker.start();
    if (status === "active") {
      setCameraEnabled(true);
      setCameraStatus("active");
      showToast(
        tracker.isOffThread()
          ? "后台线程 MediaPipe 手势已启动 (零卡顿)"
          : "离线 MediaPipe 手势追踪已启动"
      );
    } else {
      setCameraEnabled(false);
      setCameraStatus("virtual");
      showToast("未检测到可用摄像头，已回退虚拟手模");
    }
  };

  const handleAudioSourceChange = async (src: AudioSourceType) => {
    audioEngineRef.current?.ensureContext();
    await audioEngineRef.current?.switchSource(src);
    if (src === "wasapi") {
      showToast(
        "__TAURI_INTERNALS__" in window
          ? "已启用 WASAPI 系统内录"
          : "浏览器模式无 WASAPI，已切至内置电音"
      );
    } else if (src === "synth") {
      showToast("124 BPM 赛博电音引擎已点火");
    }
  };

  const handleVolumeChange = (master: number, sfx: number, sensitivity: number) => {
    audioEngineRef.current?.setMasterVolume(master);
    audioEngineRef.current?.sfx.setVolume(sfx);
    audioEngineRef.current?.setSensitivity(sensitivity);
  };

  const handleQualityChange = (q: QualityPreset) => {
    singularityRef.current?.setQuality(q);
    const cap = q === "balanced" ? 1.0 : q === "cinematic" ? 1.25 : 1.75;
    sceneMgrRef.current?.setPixelRatioCap(cap);
    showToast(`粒子档位切换 · ${q.toUpperCase()}`);
  };

  // Persist user settings & theme with debounce
  const settingsState = useHoloStore((s) => s.settings);
  useEffect(() => {
    if (!settingsLoadedRef.current) return;
    const timer = window.setTimeout(() => {
      const payload = JSON.stringify({ theme, settings: settingsState });
      window.localStorage.setItem("holo_deck_09_settings", payload);
      if ("__TAURI_INTERNALS__" in window) {
        import("@tauri-apps/api/core")
          .then(({ invoke }) => invoke("save_user_settings", { json: payload }))
          .catch(() => {});
      }
    }, 350);
    return () => clearTimeout(timer);
  }, [theme, settingsState]);

  const handleToggleLayer = useCallback(
    (key: EarthLayerKey) => {
      const store = useHoloStore.getState();
      store.toggleEarthLayer(key);
      const next = useHoloStore.getState().settings.earthLayers;
      terraRef.current?.setLayers(next);
      earthLayersFeedRef.current?.setEnabledLayers(next);
      audioEngineRef.current?.sfx.hoverTick();
    },
    []
  );

  const handleSetAllLayers = useCallback(
    (preset: "all" | "minimal") => {
      const next: EarthLayerFlags =
        preset === "all"
          ? {
              iss: true,
              quakes: true,
              hubs: true,
              flights: true,
              weather: true,
              aurora: true,
              satellites: true,
            }
          : {
              iss: true,
              quakes: true,
              hubs: false,
              flights: false,
              weather: false,
              aurora: false,
              satellites: false,
            };
      useHoloStore.getState().setEarthLayers(next);
      terraRef.current?.setLayers(next);
      earthLayersFeedRef.current?.setEnabledLayers(next);
      audioEngineRef.current?.sfx.hoverTick();
      showToast(preset === "all" ? "已开启全部 7 项情报图层" : "已切换为精简图层 (ISS + 地震)");
    },
    [showToast]
  );

  const handleFocusEarthEvent = useCallback(
    (lat: number, lon: number, item: PickResult) => {
      const rot = latLonToFocusRotation(lat, lon);
      signalBusRef.current?.focusTargetRotation(rot.rotX, rot.rotY);
      setPickedItem(item);
      audioEngineRef.current?.sfx.beaconLock();
    },
    [setPickedItem]
  );

  const handleFocusSolarBody = useCallback(
    (bodyId: string, item: PickResult) => {
      solarRef.current?.setFocusedBody(bodyId);
      const rot = solarRef.current?.getBodyFocusRotation(bodyId);
      if (rot) {
        signalBusRef.current?.focusTargetRotation(rot.rotX, rot.rotY);
      }
      if (bodyId === "sun") {
        signalBusRef.current && (signalBusRef.current.targetScale = 1.0);
      } else {
        const isInner = ["mercury", "venus", "earth", "mars"].includes(bodyId);
        signalBusRef.current && (signalBusRef.current.targetScale = isInner ? 2.95 : 2.45);
      }
      setPickedItem(item);
      audioEngineRef.current?.sfx.beaconLock();
    },
    [setPickedItem]
  );

  const handleClearFocus = useCallback(() => {
    solarRef.current?.setFocusedBody(null);
    if (useHoloStore.getState().activeModuleId === "solar_system" && signalBusRef.current) {
      signalBusRef.current.targetScale = 1.0;
    }
  }, []);

  const handleSolarTimeScale = useCallback((scale: number) => {
    solarRef.current?.setTimeScale(scale);
  }, []);

  // Smart auto-rotate pause whenever an event/planet/part detail card is open
  const pickedItemState = useHoloStore((s) => s.pickedItem);
  useEffect(() => {
    sceneMgrRef.current?.setAutoRotatePaused(pickedItemState !== null);
  }, [pickedItemState]);

  const handleHoloModeChange = (holo: boolean) => {
    useHoloStore.getState().updateSettings({ glbHoloMode: holo });
    registryRef.current?.getAll().forEach((m) => {
      if (m instanceof GlbExploderModule) m.setHoloMode(holo);
    });
  };

  return (
    <div
      className="relative h-screen w-screen overflow-hidden"
      style={{ background: "var(--hc-void)" }}
      onDragEnter={(e) => {
        e.preventDefault();
        dragDepthRef.current++;
        setDragOver(true);
      }}
      onDragOver={(e) => {
        e.preventDefault();
      }}
      onDragLeave={(e) => {
        e.preventDefault();
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
        if (dragDepthRef.current === 0) setDragOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        dragDepthRef.current = 0;
        setDragOver(false);
        if (e.dataTransfer.files.length > 0) {
          handleFiles(e.dataTransfer.files);
        }
      }}
    >
      {/* Fullscreen Three.js Canvas */}
      <div ref={containerRef} className="absolute inset-0 h-full w-full" />

      {/* Hidden file picker for IMPORT button */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".glb,.gltf,.mp3,.wav,.flac,.ogg,.m4a"
        className="hidden"
        onChange={(e) => {
          if (e.target.files) handleFiles(e.target.files);
          e.target.value = "";
        }}
      />

      {/* Minimal Floating Glass HUD */}
      <HudChrome
        audioRef={audioRef}
        onSwitchModule={(id) => switchModule(id)}
        onSelectTheme={applyTheme}
        onToggleCamera={handleToggleCamera}
        onToggleExplode={() => {
          audioEngineRef.current?.ensureContext();
          signalBusRef.current?.toggleExplode();
        }}
        onResetView={() => signalBusRef.current?.resetView()}
        onTogglePlayback={() => audioEngineRef.current?.togglePlayback()}
        onAudioSourceChange={handleAudioSourceChange}
        onOpenFilePicker={() => fileInputRef.current?.click()}
        onToggleGlbHolo={() =>
          handleHoloModeChange(!useHoloStore.getState().settings.glbHoloMode)
        }
      />

      {/* 3D-Projected Floating Earth Event Labels (ISS, Quakes, Hubs) */}
      <EarthEventsOverlay
        terraRef={terraRef}
        active={activeModuleId === "terra_intel" && !cleanMode}
        onSelectMarker={handleFocusEarthEvent}
      />

      {/* 3D-Projected Floating Solar System Labels */}
      <SolarSystemOverlay
        solarRef={solarRef}
        active={activeModuleId === "solar_system" && !cleanMode}
        onSelectBody={handleFocusSolarBody}
      />

      {/* Left Collapsible Telemetry, Events & Inspector */}
      <InspectorCard
        hidden={cleanMode}
        quakes={quakeList}
        storms={stormList}
        flights={flightList}
        onToggleLayer={handleToggleLayer}
        onSetAllLayers={handleSetAllLayers}
        onFocusEvent={handleFocusEarthEvent}
        onFocusSolarBody={handleFocusSolarBody}
        onClearFocus={handleClearFocus}
        onSolarTimeScale={handleSolarTimeScale}
      />

      {/* Single-Finger POINT Holographic Aiming Reticle */}
      <PointerReticleOverlay
        gestureRef={gestureRef}
        signalBusRef={signalBusRef}
        theme={theme}
        hidden={cleanMode}
      />

      {/* Right Settings Calibration Drawer */}
      <SettingsDrawer
        hidden={cleanMode}
        onAudioSourceChange={handleAudioSourceChange}
        onQualityChange={handleQualityChange}
        onVolumeChange={handleVolumeChange}
        onMirrorChange={(m) => handTrackerRef.current?.setMirror(m)}
        onHoloModeChange={handleHoloModeChange}
      />

      {/* Bottom-Right 21-Joint Holographic Hand Mirror PIP */}
      <HandPipOverlay
        gestureRef={gestureRef}
        theme={theme}
        cameraStatus={cameraStatus}
        hidden={cleanMode}
      />

      {/* Drag & Drop Overlay */}
      {dragOver && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-sm">
          <div className="holo-panel-strong corner-bracket flex flex-col items-center gap-3 rounded-2xl px-12 py-8">
            <Upload className="h-10 w-10" style={{ color: "var(--hc-primary)" }} />
            <div className="font-mono-hud text-sm tracking-widest" style={{ color: "var(--hc-hot)" }}>
              DROP .GLB / .GLTF OR AUDIO FILE
            </div>
            <div className="text-xs" style={{ color: "var(--hc-text-dim)" }}>
              松手立即全息建模拆解或驱动音乐引力黑洞
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default App;
