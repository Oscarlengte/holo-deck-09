import React, { useState } from "react";
import { Crosshair, Globe2, Layers, Radio, Sparkles, X } from "lucide-react";
import { useHoloStore } from "../store/useHoloStore";
import { HUB_BEACONS } from "../modules/TerraIntelModule";
import { SOLAR_BODIES, computePlanetEphemeris } from "../intel/solarEphemeris";
import type {
  EarthLayerKey,
  FlightEvent,
  PickResult,
  QuakeEvent,
  WeatherStormEvent,
} from "../engine/types";

interface InspectorCardProps {
  hidden: boolean;
  quakes: QuakeEvent[];
  storms: WeatherStormEvent[];
  flights: FlightEvent[];
  onToggleLayer: (key: EarthLayerKey) => void;
  onSetAllLayers: (preset: "all" | "minimal") => void;
  onFocusEvent: (lat: number, lon: number, item: PickResult) => void;
  onFocusSolarBody: (bodyId: string, item: PickResult) => void;
  onClearFocus: () => void;
  onSolarTimeScale: (scale: number) => void;
}

type EventTab = "all" | "nature" | "space" | "hubs";

const LAYER_META: Array<{ key: EarthLayerKey; label: string; color: string }> = [
  { key: "iss", label: "ISS", color: "#FFF2CC" },
  { key: "quakes", label: "地震", color: "#FF4D5E" },
  { key: "hubs", label: "枢纽", color: "#00F0C8" },
  { key: "flights", label: "航班", color: "#FDE047" },
  { key: "weather", label: "气象台风", color: "#38BDF8" },
  { key: "aurora", label: "极光", color: "#34D399" },
  { key: "satellites", label: "卫星群", color: "#C084FC" },
];

export const InspectorCard: React.FC<InspectorCardProps> = ({
  hidden,
  quakes,
  storms,
  flights,
  onToggleLayer,
  onSetAllLayers,
  onFocusEvent,
  onFocusSolarBody,
  onClearFocus,
  onSolarTimeScale,
}) => {
  const {
    activeModuleId,
    intelStatus,
    pickedItem,
    setPickedItem,
    inspectorOpen,
    telemetry,
    settings,
  } = useHoloStore();

  const layers = settings.earthLayers;
  const [tab, setTab] = useState<EventTab>("all");
  const [timeScale, setTimeScale] = useState<number>(1);
  const isSolar = activeModuleId === "solar_system";
  const solarEphem = React.useMemo(() => {
    const map = new Map<string, number>();
    computePlanetEphemeris(new Date()).forEach((e) => map.set(e.id, e.lonDeg));
    return map;
  }, [isSolar]);
  const utcDateStr = new Date().toISOString().slice(0, 10);

  const visible = !hidden && inspectorOpen;

  const focusIss = () => {
    onFocusEvent(intelStatus.issLat, intelStatus.issLon, {
      id: "iss-orbital",
      tag: intelStatus.issMode === "live" ? "ISS · LIVE" : "ISS · SIM",
      title: "国际空间站 (ZARYA)",
      coords: `${Math.abs(intelStatus.issLat).toFixed(2)}°${intelStatus.issLat >= 0 ? "N" : "S"} / ${Math.abs(intelStatus.issLon).toFixed(2)}°${intelStatus.issLon >= 0 ? "E" : "W"}`,
      body: "低地球轨道实时空间实验室，当前正以约 7.66 km/s 速度绕行地球并实时投影轨道尾弧与覆盖扫描锥。",
      meta: `ALT ${Math.round(intelStatus.issAlt)} KM · VEL ${Math.round(intelStatus.issVel)} KM/H`,
    });
  };

  const focusQuake = (q: QuakeEvent) => {
    const ageMin = q.timeMs > 0 ? Math.max(1, Math.round((Date.now() - q.timeMs) / 60000)) : 0;
    const ageLabel =
      ageMin > 0
        ? ageMin >= 60
          ? `${(ageMin / 60).toFixed(1)}h AGO`
          : `${ageMin}m AGO`
        : "SIMULATION";
    onFocusEvent(q.lat, q.lon, {
      id: `quake-${q.id}`,
      tag: `SEISMIC M${q.mag.toFixed(1)}`,
      title: q.place,
      coords: `${Math.abs(q.lat).toFixed(2)}°${q.lat >= 0 ? "N" : "S"} / ${Math.abs(q.lon).toFixed(2)}°${q.lon >= 0 ? "E" : "W"}`,
      body: `实时监测到 ${q.mag.toFixed(1)} 级地震事件，震源深度 ${q.depthKm.toFixed(1)} km。`,
      meta: `DEPTH ${q.depthKm.toFixed(1)} KM · ${ageLabel}`,
    });
  };

  const focusHub = (b: (typeof HUB_BEACONS)[number]) => {
    const nowUtc = new Date();
    const localMs = nowUtc.getTime() + b.utcOffset * 3600 * 1000;
    const localTime = new Date(localMs).toISOString().slice(11, 19);
    const passMin = Math.max(
      4,
      Math.round((Math.abs(b.lat * 1.7 + nowUtc.getUTCMinutes()) % 88) + 4)
    );
    onFocusEvent(b.lat, b.lon, {
      id: b.id,
      tag: b.tag,
      title: b.title,
      coords: `${Math.abs(b.lat).toFixed(2)}°${b.lat >= 0 ? "N" : "S"} / ${Math.abs(b.lon).toFixed(2)}°${b.lon >= 0 ? "E" : "W"}`,
      body: b.role,
      meta: `LOCAL ${localTime} · ISS PASS T-${passMin}M · ${b.status}`,
    });
  };

  return (
    <div
      className={`fixed top-16 left-4 bottom-24 z-20 flex w-[264px] flex-col gap-2.5 overflow-hidden transition-all duration-300 ${
        visible
          ? "translate-x-0 opacity-100"
          : "pointer-events-none -translate-x-5 opacity-0"
      }`}
    >
      {/* Compact Telemetry Card */}
      <div className="holo-panel corner-bracket shrink-0 rounded-lg p-3">
        <div className="mb-2 flex items-center justify-between text-[10px] font-mono-hud tracking-widest">
          <span className="flex items-center gap-1.5" style={{ color: "var(--hc-primary)" }}>
            {activeModuleId === "terra_intel" || isSolar ? (
              <Globe2 className="h-3.5 w-3.5" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
            {activeModuleId === "terra_intel"
              ? "ORBITAL TELEMETRY"
              : isSolar
                ? "SOLAR EPHEMERIS"
                : activeModuleId === "singularity"
                  ? "SINGULARITY CORE"
                  : "ASSEMBLY INSPECTOR"}
          </span>
          <span
            className="rounded px-1.5 py-0.5 text-[9px]"
            style={{
              background: "var(--hc-glow)",
              color:
                activeModuleId === "terra_intel" && intelStatus.issMode === "live"
                  ? "var(--hc-primary)"
                  : "var(--hc-hot)",
            }}
          >
            {activeModuleId === "terra_intel"
              ? intelStatus.issMode === "live"
                ? "LIVE API"
                : "SIM ORBIT"
              : isSolar
                ? "J2000 UTC"
                : telemetry.explodePct > 40
                  ? "EXPLODED"
                  : "LOCKED"}
          </span>
        </div>

        {activeModuleId === "terra_intel" ? (
          <div className="space-y-1.5 font-mono-hud text-[11px]">
            <div className="flex justify-between">
              <span style={{ color: "var(--hc-text-dim)" }}>ISS LAT / LON</span>
              <span>
                {intelStatus.issLat.toFixed(1)}° / {intelStatus.issLon.toFixed(1)}°
              </span>
            </div>
            <div className="flex justify-between">
              <span style={{ color: "var(--hc-text-dim)" }}>ALT / VEL</span>
              <span>
                {Math.round(intelStatus.issAlt)}km · {Math.round(intelStatus.issVel)}km/h
              </span>
            </div>
            <div className="flex justify-between">
              <span style={{ color: "var(--hc-text-dim)" }}>
                SEISMIC ({intelStatus.quakeMode.toUpperCase()})
              </span>
              <span style={{ color: "var(--hc-hot)" }}>
                {intelStatus.quakeCount} EVENTS
              </span>
            </div>
          </div>
        ) : isSolar ? (
          <div className="space-y-1.5 font-mono-hud text-[11px]">
            <div className="flex justify-between">
              <span style={{ color: "var(--hc-text-dim)" }}>EPOCH DATE</span>
              <span style={{ color: "var(--hc-primary)" }}>{utcDateStr}</span>
            </div>
            <div className="flex justify-between">
              <span style={{ color: "var(--hc-text-dim)" }}>BODIES</span>
              <span>8 PLANETS + BELT</span>
            </div>
            <div className="flex justify-between">
              <span style={{ color: "var(--hc-text-dim)" }}>EXPLODE RATIO</span>
              <span style={{ color: "var(--hc-hot)" }}>{telemetry.explodePct}%</span>
            </div>
            {pickedItem && (
              <button
                onClick={() => {
                  setPickedItem(null);
                  onClearFocus();
                }}
                className="holo-chip w-full cursor-pointer rounded py-1 text-center font-mono-hud text-[9px] tracking-wider"
              >
                ↺ 返回全景
              </button>
            )}
            <div className="flex items-center justify-between gap-1 border-t border-white/10 pt-1.5">
              <span className="text-[9px]" style={{ color: "var(--hc-text-dim)" }}>
                TIME WARP
              </span>
              <div className="flex gap-1">
                {[
                  { label: "PAUSE", val: 0 },
                  { label: "1×", val: 1 },
                  { label: "10×", val: 10 },
                  { label: "50×", val: 50 },
                ].map((opt) => (
                  <button
                    key={opt.label}
                    onClick={() => {
                      setTimeScale(opt.val);
                      onSolarTimeScale(opt.val);
                    }}
                    className={`cursor-pointer rounded px-1.5 py-0.5 text-[8px] ${
                      timeScale === opt.val ? "holo-chip-active" : "holo-chip"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-1.5 font-mono-hud text-[11px]">
            <div className="flex justify-between">
              <span style={{ color: "var(--hc-text-dim)" }}>EXPLODE RATIO</span>
              <span style={{ color: "var(--hc-hot)" }}>{telemetry.explodePct}%</span>
            </div>
            <div className="flex justify-between">
              <span style={{ color: "var(--hc-text-dim)" }}>SCALE FACTOR</span>
              <span>{telemetry.scale.toFixed(2)}×</span>
            </div>
            {activeModuleId === "singularity" && (
              <div className="flex justify-between">
                <span style={{ color: "var(--hc-text-dim)" }}>GPU PARTICLES</span>
                <span style={{ color: "var(--hc-primary)" }}>
                  {telemetry.particleCount.toLocaleString()}
                </span>
              </div>
            )}
            <div
              className="border-t border-white/10 pt-1.5 text-[10px] leading-relaxed"
              style={{ color: "var(--hc-text-dim)" }}
            >
              点击零件或单指悬停 0.5s 锁定检视；拖入任意 .glb 模型即可隔空拆解。
            </div>
          </div>
        )}
      </div>

      {/* Picked Event / Part Detail Card */}
      {pickedItem && (
        <div className="holo-panel-strong corner-bracket shrink-0 rounded-lg p-3">
          <div className="mb-1 flex items-center justify-between">
            <span
              className="rounded px-1.5 py-0.5 font-mono-hud text-[9px] tracking-widest"
              style={{ background: "var(--hc-glow)", color: "var(--hc-primary)" }}
            >
              {pickedItem.tag}
            </span>
            <button
              onClick={() => {
                setPickedItem(null);
                onClearFocus();
              }}
              className="cursor-pointer rounded p-0.5 opacity-60 hover:opacity-100"
              aria-label="Close inspector card"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="text-[12px] font-semibold tracking-wide">{pickedItem.title}</div>
          <div
            className="mt-0.5 font-mono-hud text-[10px]"
            style={{ color: "var(--hc-secondary)" }}
          >
            {pickedItem.coords}
          </div>
          <p className="mt-1.5 text-[10px] leading-relaxed" style={{ color: "var(--hc-text)" }}>
            {pickedItem.body}
          </p>
          <div
            className="mt-1.5 border-t border-white/10 pt-1 font-mono-hud text-[9px] tracking-wider"
            style={{ color: "var(--hc-hot)" }}
          >
            {pickedItem.meta}
          </div>
        </div>
      )}

      {/* Freely Toggleable Earth Intelligence Layers */}
      {activeModuleId === "terra_intel" && (
        <div className="holo-panel corner-bracket shrink-0 rounded-lg p-2.5">
          <div className="mb-1.5 flex items-center justify-between">
            <span
              className="flex items-center gap-1 font-mono-hud text-[9px] tracking-widest"
              style={{ color: "var(--hc-primary)" }}
            >
              <Layers className="h-3 w-3" />
              INTEL LAYERS
            </span>
            <div className="flex gap-1">
              <button
                onClick={() => onSetAllLayers("all")}
                className="holo-chip cursor-pointer rounded px-1.5 py-0.5 text-[8px]"
              >
                全开
              </button>
              <button
                onClick={() => onSetAllLayers("minimal")}
                className="holo-chip cursor-pointer rounded px-1.5 py-0.5 text-[8px]"
              >
                精简
              </button>
            </div>
          </div>
          <div className="flex flex-wrap gap-1">
            {LAYER_META.map((item) => {
              const active = layers[item.key];
              const badge =
                !active
                  ? ""
                  : item.key === "quakes"
                    ? `${intelStatus.quakeCount}`
                    : item.key === "flights"
                      ? `${intelStatus.flightCount || flights.length}`
                      : item.key === "weather"
                        ? `${intelStatus.stormCount || storms.length}`
                        : item.key === "aurora"
                          ? `Kp${intelStatus.auroraKp.toFixed(1)}`
                          : item.key === "satellites"
                            ? `${intelStatus.satCount}`
                            : "";
              return (
                <button
                  key={item.key}
                  onClick={() => onToggleLayer(item.key)}
                  data-layer-key={item.key}
                  data-active={active ? "true" : "false"}
                  className={`flex cursor-pointer items-center gap-1 rounded border px-1.5 py-0.5 text-[9px] transition ${
                    active
                      ? "bg-white/10 text-white"
                      : "border-white/10 bg-white/[0.02] text-white/45 hover:text-white/75"
                  }`}
                  style={
                    active
                      ? {
                          borderColor: item.color,
                          boxShadow: `0 0 8px ${item.color}33`,
                        }
                      : undefined
                  }
                >
                  <span
                    className="h-1.5 w-1.5 rounded-full"
                    style={{
                      background: active ? item.color : "rgba(255,255,255,0.22)",
                    }}
                  />
                  <span>{item.label}</span>
                  {badge && (
                    <span className="font-mono-hud text-[8px] opacity-75">{badge}</span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Interactive Live Global Events Feed (click any item to fly globe there!) */}
      {activeModuleId === "terra_intel" && (
        <div className="holo-panel corner-bracket flex min-h-0 flex-1 flex-col rounded-lg p-2.5">
          <div className="mb-2 flex items-center justify-between">
            <span
              className="flex items-center gap-1 font-mono-hud text-[10px] tracking-widest"
              style={{ color: "var(--hc-primary)" }}
            >
              <Radio className="h-3 w-3" />
              GLOBAL EVENTS
            </span>
            <div className="flex gap-1">
              {(
                [
                  { id: "all", label: "ALL" },
                  { id: "nature", label: "自然" },
                  { id: "space", label: "空天" },
                  { id: "hubs", label: "枢纽" },
                ] as Array<{ id: EventTab; label: string }>
              ).map((t) => (
                <button
                  key={t.id}
                  onClick={() => setTab(t.id)}
                  className={`cursor-pointer rounded px-1.5 py-0.5 font-mono-hud text-[8px] ${
                    tab === t.id ? "holo-chip-active" : "holo-chip"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          <div className="holo-scroll flex-1 space-y-1 overflow-y-auto pr-1">
            {layers.iss && (tab === "all" || tab === "space") && (
              <button
                onClick={focusIss}
                className="flex w-full cursor-pointer items-center justify-between rounded border border-white/10 bg-white/5 px-2 py-1.5 text-left transition hover:border-[var(--hc-primary)] hover:bg-white/10"
              >
                <div className="min-w-0">
                  <div className="font-mono-hud text-[10px] font-semibold" style={{ color: "var(--hc-hot)" }}>
                    ISS · 国际空间站
                  </div>
                  <div className="truncate font-mono-hud text-[9px] opacity-65">
                    {intelStatus.issLat.toFixed(1)}°, {intelStatus.issLon.toFixed(1)}° · {Math.round(intelStatus.issAlt)}km
                  </div>
                </div>
                <Crosshair className="h-3 w-3 shrink-0 opacity-60" />
              </button>
            )}

            {layers.aurora && (tab === "all" || tab === "space") && (
              <button
                onClick={() =>
                  onFocusEvent(72, -72.7, {
                    id: "aurora-N",
                    tag: `AURORA Kp${intelStatus.auroraKp.toFixed(1)}`,
                    title: "北极光卵 (AURORA BOREALIS)",
                    coords: "72.0°N / 72.7°W",
                    body: `NOAA 地磁 Kp 指数当前为 ${intelStatus.auroraKp.toFixed(1)}（${intelStatus.auroraScale}），绿-青-紫极光帘幕实时脉动。`,
                    meta: `SCALE ${intelStatus.auroraScale} · ${intelStatus.auroraMode.toUpperCase()}`,
                  })
                }
                className="flex w-full cursor-pointer items-center justify-between rounded border border-emerald-400/20 bg-emerald-400/[0.06] px-2 py-1.5 text-left transition hover:border-emerald-300"
              >
                <div className="min-w-0">
                  <div className="font-mono-hud text-[10px] font-semibold text-emerald-300">
                    AURORA · Kp {intelStatus.auroraKp.toFixed(1)}
                  </div>
                  <div className="truncate font-mono-hud text-[8px] opacity-65">
                    {intelStatus.auroraScale} · {intelStatus.auroraMode.toUpperCase()}
                  </div>
                </div>
                <Crosshair className="h-3 w-3 shrink-0 text-emerald-300/60" />
              </button>
            )}

            {layers.satellites && (tab === "all" || tab === "space") && (
              <button
                onClick={() =>
                  onFocusEvent(25, 110, {
                    id: "sat-constellation",
                    tag: `SATS · ${intelStatus.satMode.toUpperCase()}`,
                    title: `多壳层卫星星座 (${intelStatus.satCount})`,
                    coords: "LEO 550km · POLAR 820km · MEO 20200km",
                    body: "包含天宫空间站、哈勃望远镜、Starlink 低轨星链、极轨气象卫星与 GPS/北斗中轨导航卫星。",
                    meta: `${intelStatus.satCount} ACTIVE BODIES`,
                  })
                }
                className="flex w-full cursor-pointer items-center justify-between rounded border border-purple-400/20 bg-purple-400/[0.05] px-2 py-1.5 text-left transition hover:border-purple-300"
              >
                <div className="min-w-0">
                  <div className="font-mono-hud text-[10px] font-semibold text-purple-300">
                    卫星群 · {intelStatus.satCount} 颗在轨
                  </div>
                  <div className="truncate font-mono-hud text-[8px] opacity-65">
                    TIANGONG / HUBBLE / STARLINK / BEIDOU
                  </div>
                </div>
                <Crosshair className="h-3 w-3 shrink-0 text-purple-300/60" />
              </button>
            )}

            {layers.weather &&
              (tab === "all" || tab === "nature") &&
              storms.slice(0, 6).map((s) => (
                <button
                  key={s.id}
                  onClick={() =>
                    onFocusEvent(s.lat, s.lon, {
                      id: s.id,
                      tag: s.mode === "live" ? "STORM · LIVE" : "STORM · SIM",
                      title: s.name,
                      coords: `${Math.abs(s.lat).toFixed(1)}°${s.lat >= 0 ? "N" : "S"} / ${Math.abs(s.lon).toFixed(1)}°${s.lon >= 0 ? "E" : "W"}`,
                      body: `${s.category}，中心最大风速约 ${s.windKmh} km/h。`,
                      meta: `WIND ${s.windKmh} KM/H · TRACK ${s.track.length} PTS`,
                    })
                  }
                  className="flex w-full cursor-pointer items-center gap-2 rounded border border-sky-400/15 bg-sky-400/[0.04] px-2 py-1.5 text-left transition hover:border-sky-300"
                >
                  <span className="shrink-0 rounded bg-sky-500/25 px-1 py-0.5 font-mono-hud text-[8px] font-bold text-sky-200">
                    {s.windKmh}k
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[10px]">{s.name}</div>
                    <div className="font-mono-hud text-[8px] opacity-55">
                      {s.lat.toFixed(1)}°, {s.lon.toFixed(1)}° · {s.category}
                    </div>
                  </div>
                </button>
              ))}

            {layers.quakes &&
              (tab === "all" || tab === "nature") &&
              quakes.slice(0, 8).map((q) => {
                const isMajor = q.mag >= 5.0;
                return (
                  <button
                    key={q.id}
                    onClick={() => focusQuake(q)}
                    className="flex w-full cursor-pointer items-center gap-2 rounded border border-white/5 bg-white/[0.025] px-2 py-1.5 text-left transition hover:border-[var(--hc-primary)] hover:bg-white/10"
                  >
                    <span
                      className="shrink-0 rounded px-1 py-0.5 font-mono-hud text-[9px] font-bold"
                      style={{
                        color: isMajor ? "#FFE5EA" : "#FFF6D6",
                        background: isMajor ? "rgba(255,59,78,0.38)" : "rgba(255,176,0,0.28)",
                      }}
                    >
                      M{q.mag.toFixed(1)}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[10px]">{q.place}</div>
                      <div className="font-mono-hud text-[8px] opacity-55">
                        {q.lat.toFixed(1)}°, {q.lon.toFixed(1)}° · {q.depthKm.toFixed(0)}km
                      </div>
                    </div>
                  </button>
                );
              })}

            {layers.flights &&
              (tab === "all" || tab === "space") &&
              flights.slice(0, 6).map((f) => (
                <button
                  key={f.id}
                  onClick={() =>
                    onFocusEvent(f.lat, f.lon, {
                      id: f.id,
                      tag: f.mode === "live" ? "FLIGHT · LIVE" : "FLIGHT · SIM",
                      title: `${f.callsign}${f.route ? ` · ${f.route}` : ""}`,
                      coords: `${Math.abs(f.lat).toFixed(2)}°${f.lat >= 0 ? "N" : "S"} / ${Math.abs(f.lon).toFixed(2)}°${f.lon >= 0 ? "E" : "W"}`,
                      body: `实时空域追踪航班（${f.country}），航向 ${Math.round(f.headingDeg)}°。`,
                      meta: `ALT ${Math.round(f.altM)} M · SPD ${Math.round(f.velKmh)} KM/H`,
                    })
                  }
                  className="flex w-full cursor-pointer items-center justify-between rounded border border-yellow-300/15 bg-yellow-300/[0.04] px-2 py-1 text-left transition hover:border-yellow-200"
                >
                  <div className="min-w-0">
                    <span className="font-mono-hud text-[9px] text-yellow-200">{f.callsign}</span>
                    <span className="ml-1.5 text-[9px] opacity-70">{f.route || f.country}</span>
                  </div>
                  <span className="font-mono-hud text-[8px] opacity-55">{Math.round(f.velKmh)}km/h</span>
                </button>
              ))}

            {layers.hubs &&
              (tab === "all" || tab === "hubs") &&
              HUB_BEACONS.map((b) => (
                <button
                  key={b.id}
                  onClick={() => focusHub(b)}
                  className="flex w-full cursor-pointer items-center justify-between rounded border border-white/5 bg-white/[0.02] px-2 py-1 text-left transition hover:border-[var(--hc-primary)] hover:bg-white/10"
                >
                  <div className="min-w-0">
                    <span className="font-mono-hud text-[9px]" style={{ color: "var(--hc-primary)" }}>
                      {b.shortName}
                    </span>
                    <span className="ml-1.5 text-[10px] opacity-80">{b.title.split("//")[0].trim()}</span>
                  </div>
                  <span className="font-mono-hud text-[8px] opacity-50">{b.status}</span>
                </button>
              ))}

            {!Object.values(layers).some(Boolean) && (
              <div className="py-4 text-center text-[10px] opacity-55">
                已关闭全部图层，请在上方 INTEL LAYERS 勾选显示项
              </div>
            )}
          </div>
        </div>
      )}

      {/* Interactive Solar System Ephemeris Roster */}
      {isSolar && (
        <div className="holo-panel corner-bracket flex min-h-0 flex-1 flex-col rounded-lg p-2.5">
          <div className="mb-2 flex items-center justify-between">
            <span
              className="flex items-center gap-1 font-mono-hud text-[10px] tracking-widest"
              style={{ color: "var(--hc-primary)" }}
            >
              <Globe2 className="h-3 w-3" />
              SOLAR BODIES
            </span>
            <span className="font-mono-hud text-[8px] opacity-60">CLICK TO FOCUS</span>
          </div>
          <div className="holo-scroll flex-1 space-y-1 overflow-y-auto pr-1">
            {SOLAR_BODIES.map((body) => {
              const lon = solarEphem.get(body.id) ?? 0;
              const isSun = body.id === "sun";
              const pickItem: PickResult = {
                id: `solar-${body.id}`,
                tag: `SOL-${body.code}`,
                title: `${body.cnName} · ${body.name}`,
                coords: isSun
                  ? "HELIO ORIGIN 0.00 AU"
                  : `${body.distanceAU.toFixed(2)} AU · λ ${lon.toFixed(1)}°`,
                body: body.summary,
                meta: isSun
                  ? `DIAM ${body.diameterKm.toLocaleString()} KM · SURFACE ${body.tempC}`
                  : `PERIOD ${body.periodDays.toFixed(1)} D · MOONS ${body.moons} · ${body.tempC}`,
              };
              return (
                <button
                  key={body.id}
                  onClick={() => onFocusSolarBody(body.id, pickItem)}
                  className="flex w-full cursor-pointer items-center justify-between rounded border border-white/5 bg-white/[0.025] px-2 py-1.5 text-left transition hover:border-[var(--hc-primary)] hover:bg-white/10"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{
                        background: body.colorHex,
                        boxShadow: `0 0 8px ${body.colorHex}`,
                      }}
                    />
                    <div className="min-w-0">
                      <div className="truncate text-[10px] font-medium">
                        {body.cnName}{" "}
                        <span className="font-mono-hud text-[9px] opacity-55">
                          {body.name}
                        </span>
                      </div>
                      <div className="font-mono-hud text-[8px] opacity-55">
                        {isSun
                          ? `${body.tempC} · G2V STAR`
                          : `${body.distanceAU.toFixed(2)} AU · λ ${lon.toFixed(1)}°`}
                      </div>
                    </div>
                  </div>
                  <Crosshair className="h-3 w-3 shrink-0 opacity-45" />
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
