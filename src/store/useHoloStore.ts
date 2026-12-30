import { create } from "zustand";
import type {
  AudioSourceType,
  EarthLayerFlags,
  EarthLayerKey,
  ExternalModelEntry,
  GestureType,
  HoloSettings,
  HoloTheme,
  PickResult,
} from "../engine/types";
import { DEFAULT_EARTH_LAYERS } from "../engine/types";

export interface IntelStatus {
  issMode: "live" | "sim";
  quakeMode: "live" | "sim";
  issLat: number;
  issLon: number;
  issAlt: number;
  issVel: number;
  quakeCount: number;
  topQuake: string;
  flightMode: "live" | "sim";
  flightCount: number;
  weatherMode: "live" | "sim";
  stormCount: number;
  auroraMode: "live" | "sim";
  auroraKp: number;
  auroraScale: string;
  satMode: "live" | "sim";
  satCount: number;
}

export interface TelemetrySnapshot {
  fps: number;
  activeGesture: GestureType;
  handsVisible: number;
  explodePct: number;
  scale: number;
  particleCount: number;
  pinchActive: boolean;
}

export interface ModuleListItem {
  id: string;
  code: string;
  name: string;
  subtitle: string;
  isExternal?: boolean;
}

interface HoloStoreState {
  theme: HoloTheme;
  activeModuleId: string;
  modules: ModuleListItem[];
  cleanMode: boolean;
  settingsOpen: boolean;
  inspectorOpen: boolean;

  cameraEnabled: boolean;
  cameraStatus: "off" | "loading" | "active" | "virtual";

  audioSource: AudioSourceType;
  wasapiActive: boolean;
  wasapiDevice: string;
  trackName: string;
  isPlaying: boolean;

  settings: HoloSettings;
  gpuRenderer: string;
  pickedItem: PickResult | null;
  externalModels: ExternalModelEntry[];
  intelStatus: IntelStatus;
  telemetry: TelemetrySnapshot;
  toast: { message: string; id: number } | null;

  setTheme: (theme: HoloTheme) => void;
  setActiveModuleId: (id: string) => void;
  setModules: (modules: ModuleListItem[]) => void;
  setCleanMode: (clean: boolean) => void;
  toggleCleanMode: () => void;
  setSettingsOpen: (open: boolean) => void;
  setInspectorOpen: (open: boolean) => void;
  setCameraEnabled: (enabled: boolean) => void;
  setCameraStatus: (status: "off" | "loading" | "active" | "virtual") => void;
  setAudioState: (patch: {
    audioSource?: AudioSourceType;
    wasapiActive?: boolean;
    wasapiDevice?: string;
    trackName?: string;
    isPlaying?: boolean;
  }) => void;
  setGpuRenderer: (gpuRenderer: string) => void;
  updateSettings: (patch: Partial<HoloSettings>) => void;
  toggleEarthLayer: (key: EarthLayerKey) => void;
  setEarthLayers: (layers: EarthLayerFlags) => void;
  setPickedItem: (item: PickResult | null) => void;
  setExternalModels: (models: ExternalModelEntry[]) => void;
  setIntelStatus: (patch: Partial<IntelStatus>) => void;
  setTelemetry: (snapshot: TelemetrySnapshot) => void;
  showToast: (message: string) => void;
}

let toastCounter = 0;

export const DEFAULT_SETTINGS: HoloSettings = {
  masterVolume: 0.78,
  sfxVolume: 0.65,
  audioSensitivity: 1.15,
  quality: "cinematic",
  gestureSensitivity: 1.0,
  mirrorCamera: true,
  glbHoloMode: true,
  earthLayers: { ...DEFAULT_EARTH_LAYERS },
};

export const useHoloStore = create<HoloStoreState>((set, get) => ({
  theme: "cyan",
  activeModuleId: "terra_intel",
  modules: [
    {
      id: "terra_intel",
      code: "01",
      name: "TERRA-INTEL",
      subtitle: "实时地球情报墙",
    },
    {
      id: "singularity",
      code: "02",
      name: "SINGULARITY",
      subtitle: "音乐引力黑洞",
    },
    {
      id: "core_09",
      code: "03",
      name: "CORE-09",
      subtitle: "能量反应堆拆解",
    },
  ],
  cleanMode: false,
  settingsOpen: false,
  inspectorOpen: true,

  cameraEnabled: false,
  cameraStatus: "virtual",

  audioSource: "idle",
  wasapiActive: false,
  wasapiDevice: "",
  trackName: "",
  isPlaying: false,

  settings: { ...DEFAULT_SETTINGS },
  gpuRenderer: "",
  pickedItem: null,
  externalModels: [],
  intelStatus: {
    issMode: "sim",
    quakeMode: "sim",
    issLat: 0,
    issLon: 0,
    issAlt: 408,
    issVel: 27600,
    quakeCount: 0,
    topQuake: "",
    flightMode: "sim",
    flightCount: 0,
    weatherMode: "sim",
    stormCount: 0,
    auroraMode: "sim",
    auroraKp: 3.6,
    auroraScale: "G0 ACTIVE",
    satMode: "sim",
    satCount: 180,
  },
  telemetry: {
    fps: 60,
    activeGesture: "STANDBY",
    handsVisible: 0,
    explodePct: 0,
    scale: 1,
    particleCount: 0,
    pinchActive: false,
  },
  toast: null,

  setTheme: (theme) => set({ theme }),
  setActiveModuleId: (activeModuleId) => set({ activeModuleId, pickedItem: null }),
  setModules: (modules) => set({ modules }),
  setCleanMode: (cleanMode) => set({ cleanMode }),
  toggleCleanMode: () => set((s) => ({ cleanMode: !s.cleanMode })),
  setSettingsOpen: (settingsOpen) => set({ settingsOpen }),
  setInspectorOpen: (inspectorOpen) => set({ inspectorOpen }),
  setCameraEnabled: (cameraEnabled) => set({ cameraEnabled }),
  setCameraStatus: (cameraStatus) => set({ cameraStatus }),
  setAudioState: (patch) => set((s) => ({ ...s, ...patch })),
  setGpuRenderer: (gpuRenderer) => set({ gpuRenderer }),
  updateSettings: (patch) =>
    set((s) => ({ settings: { ...s.settings, ...patch } })),
  toggleEarthLayer: (key) =>
    set((s) => ({
      settings: {
        ...s.settings,
        earthLayers: {
          ...s.settings.earthLayers,
          [key]: !s.settings.earthLayers[key],
        },
      },
    })),
  setEarthLayers: (layers) =>
    set((s) => ({
      settings: {
        ...s.settings,
        earthLayers: { ...layers },
      },
    })),
  setPickedItem: (pickedItem) => set({ pickedItem }),
  setExternalModels: (externalModels) => set({ externalModels }),
  setIntelStatus: (patch) =>
    set((s) => ({ intelStatus: { ...s.intelStatus, ...patch } })),
  setTelemetry: (telemetry) => set({ telemetry }),
  showToast: (message) => {
    const id = ++toastCounter;
    set({ toast: { message, id } });
    window.setTimeout(() => {
      if (get().toast?.id === id) {
        set({ toast: null });
      }
    }, 2400);
  },
}));
