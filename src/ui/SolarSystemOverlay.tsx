import React, { useEffect, useState } from "react";
import type {
  SolarScreenMarker,
  SolarSystemModule,
} from "../modules/SolarSystemModule";
import type { PickResult } from "../engine/types";

interface SolarSystemOverlayProps {
  solarRef: React.MutableRefObject<SolarSystemModule | null>;
  active: boolean;
  onSelectBody: (bodyId: string, item: PickResult) => void;
}

/**
 * 3D-projected floating clickable labels over the Sun and 8 planets.
 */
export const SolarSystemOverlay: React.FC<SolarSystemOverlayProps> = ({
  solarRef,
  active,
  onSelectBody,
}) => {
  const [markers, setMarkers] = useState<SolarScreenMarker[]>([]);

  useEffect(() => {
    if (!active) {
      setMarkers([]);
      return;
    }
    const timer = window.setInterval(() => {
      const mod = solarRef.current;
      if (!mod) return;
      const raw = mod.getScreenMarkers(window.innerWidth, window.innerHeight);
      const kept: SolarScreenMarker[] = [];
      for (const m of raw) {
        const overlaps = kept.some(
          (k) => Math.abs(k.x - m.x) < 74 && Math.abs(k.y - m.y) < 22
        );
        if (!overlaps) kept.push(m);
      }
      setMarkers(kept);
    }, 75);
    return () => clearInterval(timer);
  }, [solarRef, active]);

  if (!active || markers.length === 0) return null;

  return (
    <div className="pointer-events-none fixed inset-0 z-10 overflow-hidden">
      {markers.map((m) => {
        const isSun = m.code === "SOL";
        return (
          <button
            key={m.id}
            onClick={() => onSelectBody(m.id.replace("solar-", ""), m.pickResult)}
            style={{
              transform: `translate3d(${m.x}px, ${m.y}px, 0) translate(-50%, -155%)`,
              borderColor: isSun ? "#FFD078" : "rgba(255,255,255,0.22)",
              color: m.colorHex,
            }}
            className="pointer-events-auto absolute top-0 left-0 flex cursor-pointer items-center gap-1 rounded border bg-[#050c14]/85 px-1.5 py-0.5 font-mono-hud text-[9px] transition-transform hover:scale-110"
            title={`${m.cnName} · ${m.name}`}
          >
            <span
              className="h-1.5 w-1.5 rounded-full"
              style={{ background: m.colorHex }}
            />
            <span className="font-semibold">{m.cnName}</span>
            {!isSun && (
              <span className="text-[8px] text-white/60">
                {m.distanceAU.toFixed(1)}AU
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
};
