import React, { useEffect, useState } from "react";
import type { EarthScreenMarker, TerraIntelModule } from "../modules/TerraIntelModule";
import type { PickResult } from "../engine/types";

interface EarthEventsOverlayProps {
  terraRef: React.MutableRefObject<TerraIntelModule | null>;
  active: boolean;
  onSelectMarker: (lat: number, lon: number, item: PickResult) => void;
}

/**
 * 3D-projected floating clickable event tags over the front hemisphere of the Earth
 * (ISS craft, top USGS earthquakes, and tactical hub nodes).
 */
export const EarthEventsOverlay: React.FC<EarthEventsOverlayProps> = ({
  terraRef,
  active,
  onSelectMarker,
}) => {
  const [markers, setMarkers] = useState<EarthScreenMarker[]>([]);

  useEffect(() => {
    if (!active) {
      setMarkers([]);
      return;
    }
    const timer = window.setInterval(() => {
      const mod = terraRef.current;
      if (!mod) return;
      const raw = mod.getScreenMarkers(window.innerWidth, window.innerHeight);
      const w = window.innerWidth;
      const h = window.innerHeight;
      // Filter out markers behind left Inspector / right PIP & de-overlap nearby labels
      // Cap to max 10 badges so even with all 7 layers ON the globe stays crisp & readable
      const kept: EarthScreenMarker[] = [];
      for (const m of raw) {
        if (kept.length >= 10) break;
        if (m.x < 292) continue; // clear left panel
        if (m.x > w - 230 && m.y > h - 245) continue; // clear bottom-right PIP
        const overlaps = kept.some(
          (k) => Math.abs(k.x - m.x) < 82 && Math.abs(k.y - m.y) < 24
        );
        if (!overlaps) kept.push(m);
      }
      setMarkers(kept);
    }, 80); // ~12.5 Hz smooth low-overhead updates
    return () => clearInterval(timer);
  }, [terraRef, active]);

  if (!active || markers.length === 0) return null;

  return (
    <div className="pointer-events-none fixed inset-0 z-10 overflow-hidden">
      {markers.map((m) => {
        const isIss = m.kind === "iss";
        const isQuake = m.kind === "quake";
        const isStorm = m.kind === "storm";
        const isFlight = m.kind === "flight";
        const isAurora = m.kind === "aurora";
        const isSat = m.kind === "sat";
        const color = isIss
          ? "var(--hc-hot)"
          : isQuake
            ? m.severity === "high"
              ? "#FF4D5E"
              : "#FFB000"
            : isStorm
              ? m.severity === "high"
                ? "#FF6B4A"
                : "#38BDF8"
              : isFlight
                ? "#FDE047"
                : isAurora
                  ? "#34D399"
                  : isSat
                    ? "#C084FC"
                    : "var(--hc-primary)";

        return (
          <button
            key={m.id}
            onClick={() => onSelectMarker(m.lat, m.lon, m.pickResult)}
            style={{
              transform: `translate3d(${m.x}px, ${m.y}px, 0) translate(-50%, -135%)`,
              borderColor:
                isQuake || isIss || isStorm || isAurora || isFlight || isSat
                  ? color
                  : "rgba(255,255,255,0.22)",
              color,
            }}
            className={`pointer-events-auto absolute top-0 left-0 flex cursor-pointer items-center gap-1 rounded border px-1.5 py-0.5 font-mono-hud transition-transform hover:scale-110 ${
              isIss
                ? "bg-[#050c14]/90 text-[10px] font-bold shadow-[0_0_12px_rgba(255,242,204,0.45)]"
                : isQuake || isStorm || isAurora
                  ? "bg-[#050c14]/85 text-[9px] font-semibold"
                  : "bg-[#050c14]/75 text-[8px] opacity-90 hover:opacity-100"
            }`}
            title={m.pickResult.title}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${isQuake || isIss || isStorm ? "animate-pulse" : ""}`}
              style={{ background: color }}
            />
            <span>{m.label}</span>
            {m.sublabel && (
              <span className="max-w-[74px] truncate text-white/70">{m.sublabel}</span>
            )}
          </button>
        );
      })}
    </div>
  );
};
