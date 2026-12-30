// src/engine/types.ts

export type HoloTheme = "cyan" | "gold" | "crimson";

export type GestureType =
  | "STANDBY"
  | "PINCH"
  | "TWO_HAND_ZOOM"
  | "PALM"
  | "FIST"
  | "SWIPE_LEFT"
  | "SWIPE_RIGHT"
  | "POINT";

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** 1. 经 One-Euro 滤波后的每帧手势状态 */
export interface GestureFrame {
  handsVisible: number; // 0 | 1 | 2
  activeGesture: GestureType;
  confidence: number; // 0..1
  /** 左/右手 21 个归一化关节点（供 PIP 手镜与捏合电弧绘制） */
  landmarks: Vec3[][];
  pinchActive: boolean;
  /** 归一化旋转增量 (来自捏合拖拽或鼠标拖拽) */
  rotateDelta: { dx: number; dy: number };
  /** 双手间距缩放倍率增量 */
  scaleFactorDelta: number;
  /** 连续张开度 0(握拳)..1(完全展开)，用于平滑驱动爆炸拆解 */
  openness: number;
  /** 单指指向时的屏幕归一化光标 0..1 */
  pointerNDC: { x: number; y: number } | null;
  timestampMs: number;
}

export type AudioSourceType = "idle" | "wasapi" | "local" | "synth" | "mic";

/** 2. 三源合一实时音频特征 */
export interface AudioFeatures {
  source: AudioSourceType;
  subBass: number; // 0..1 (20~85Hz)
  bass: number; // 0..1 (85~220Hz)
  mid: number; // 0..1 (220~2000Hz)
  high: number; // 0..1 (2000~16000Hz)
  kick: number; // 瞬时底鼓冲量 0..1
  spectrum: Float32Array; // 128 频段归一化数组
}

export interface PickResult {
  id: string;
  tag: string;
  title: string;
  coords: string;
  body: string;
  meta: string;
}

export interface ModuleUpdateContext {
  dt: number;
  time: number;
  explode: number; // 弹簧平滑后的拆解值 0..1
  scale: number;
  theme: HoloTheme;
  audio: AudioFeatures;
  gesture: GestureFrame;
}

/** 3. 统一全息模块插件接口（内置场景与外部 .glb 拆解共用） */
export interface HologramModule {
  id: string; // 如 "terra_intel" / "singularity" / "glb_custom"
  code: string; // 如 "01"
  name: string;
  subtitle: string;
  mount: (parentGroup: unknown) => Promise<void> | void;
  unmount: () => void;
  update: (ctx: ModuleUpdateContext) => void;
  /** 供单指射线或鼠标点击检视信标/零件 */
  pick?: (ndcX: number, ndcY: number) => PickResult | null;
  setTheme: (theme: HoloTheme) => void;
  onExplodeTriggered?: () => void;
  onLockTriggered?: () => void;
}

export type QualityPreset = "balanced" | "cinematic" | "ultra";

export type EarthLayerKey =
  | "iss"
  | "quakes"
  | "hubs"
  | "flights"
  | "weather"
  | "aurora"
  | "satellites";

export type EarthLayerFlags = Record<EarthLayerKey, boolean>;

export const DEFAULT_EARTH_LAYERS: EarthLayerFlags = {
  iss: true,
  quakes: true,
  hubs: true,
  flights: false,
  weather: false,
  aurora: false,
  satellites: false,
};

export interface HoloSettings {
  masterVolume: number; // 0..1
  sfxVolume: number; // 0..1
  audioSensitivity: number; // 0.3..2.5
  quality: QualityPreset;
  gestureSensitivity: number; // 0.5..2.0
  mirrorCamera: boolean;
  glbHoloMode: boolean;
  earthLayers: EarthLayerFlags;
}

export interface IssTelemetry {
  mode: "live" | "sim";
  lat: number;
  lon: number;
  altKm: number;
  velKmh: number;
  timestamp: number;
  trail: Array<{ lat: number; lon: number; altKm: number }>;
}

export interface QuakeEvent {
  id: string;
  place: string;
  lat: number;
  lon: number;
  mag: number;
  depthKm: number;
  timeMs: number;
}

export interface FlightEvent {
  id: string;
  callsign: string;
  country: string;
  lat: number;
  lon: number;
  altM: number;
  velKmh: number;
  headingDeg: number;
  route?: string;
  mode: "live" | "sim";
}

export interface WeatherStormEvent {
  id: string;
  name: string;
  category: string;
  windKmh: number;
  lat: number;
  lon: number;
  hemisphere: "N" | "S";
  track: Array<{ lat: number; lon: number }>;
  mode: "live" | "sim";
}

export interface AuroraTelemetry {
  kp: number;
  scale: string;
  updatedAt: string;
  mode: "live" | "sim";
}

export interface SatelliteOrbit {
  id: string;
  name: string;
  group: "starlink" | "weather" | "nav" | "station";
  incDeg: number;
  raanDeg: number;
  phaseDeg: number;
  periodSec: number;
  altKm: number;
  flagship?: boolean;
}

export interface ExternalModelEntry {
  filename: string;
  displayName: string;
  sizeBytes: number;
}

export interface ThemePalette {
  id: HoloTheme;
  label: string;
  primary: string;
  secondary: string;
  hot: string;
  void: string;
}

export const THEME_PALETTES: Record<HoloTheme, ThemePalette> = {
  cyan: {
    id: "cyan",
    label: "GHOST CYAN",
    primary: "#00F0C8",
    secondary: "#38BDF8",
    hot: "#FFF2CC",
    void: "#03060A",
  },
  gold: {
    id: "gold",
    label: "STARK AMBER",
    primary: "#FFB000",
    secondary: "#FF6B2B",
    hot: "#FFF6D6",
    void: "#060402",
  },
  crimson: {
    id: "crimson",
    label: "EVA CRIMSON",
    primary: "#FF2A55",
    secondary: "#FF8C42",
    hot: "#FFE5EA",
    void: "#080305",
  },
};

export const THEME_ORDER: HoloTheme[] = ["cyan", "gold", "crimson"];

export const QUALITY_PARTICLE_COUNTS: Record<QualityPreset, number> = {
  balanced: 35000,
  cinematic: 75000,
  ultra: 120000,
};

export function createEmptyGestureFrame(timestampMs = 0): GestureFrame {
  return {
    handsVisible: 0,
    activeGesture: "STANDBY",
    confidence: 0,
    landmarks: [],
    pinchActive: false,
    rotateDelta: { dx: 0, dy: 0 },
    scaleFactorDelta: 1,
    openness: 0,
    pointerNDC: null,
    timestampMs,
  };
}

export function createEmptyAudioFeatures(
  source: AudioSourceType = "idle"
): AudioFeatures {
  return {
    source,
    subBass: 0,
    bass: 0,
    mid: 0,
    high: 0,
    kick: 0,
    spectrum: new Float32Array(128),
  };
}
