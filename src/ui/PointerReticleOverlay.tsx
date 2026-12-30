import React, { useEffect, useRef } from "react";
import type { GestureFrame, HoloTheme } from "../engine/types";
import { THEME_PALETTES } from "../engine/types";
import type { SignalBus } from "../engine/SignalBus";

interface PointerReticleOverlayProps {
  gestureRef: React.MutableRefObject<GestureFrame>;
  signalBusRef: React.MutableRefObject<SignalBus | null>;
  theme: HoloTheme;
  hidden: boolean;
}

/**
 * Full-screen holographic aiming crosshair shown during single-finger POINT gesture.
 * Displays live target name, circular 0.5s dwell lock arc, and clear guidance.
 */
export const PointerReticleOverlay: React.FC<PointerReticleOverlayProps> = ({
  gestureRef,
  signalBusRef,
  theme,
  hidden,
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const ringRef = useRef<SVGCircleElement | null>(null);
  const labelRef = useRef<HTMLDivElement | null>(null);
  const subRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const circumference = 2 * Math.PI * 22;
    let rafId = 0;

    const tick = () => {
      rafId = requestAnimationFrame(tick);
      const root = rootRef.current;
      if (!root) return;

      const g = gestureRef.current;
      const bus = signalBusRef.current;
      const active = !hidden && g.activeGesture === "POINT" && g.pointerNDC !== null;

      if (!active || !g.pointerNDC) {
        root.style.opacity = "0";
        return;
      }

      const x = g.pointerNDC.x * window.innerWidth;
      const y = g.pointerNDC.y * window.innerHeight;
      root.style.opacity = "1";
      root.style.transform = `translate3d(${x}px, ${y}px, 0)`;

      const progress = bus?.hoverProgress ?? 0;
      const target = bus?.hoverTarget ?? null;

      if (ringRef.current) {
        ringRef.current.style.strokeDasharray = `${circumference}`;
        ringRef.current.style.strokeDashoffset = `${circumference * (1 - progress)}`;
      }
      if (labelRef.current && subRef.current) {
        if (target) {
          labelRef.current.textContent =
            progress >= 1 ? `LOCKED · ${target.title}` : target.title;
          subRef.current.textContent = `${target.tag} · ${Math.round(progress * 100)}%`;
        } else {
          labelRef.current.textContent = "TARGET SCAN";
          subRef.current.textContent = "移至地球事件或零件悬停 0.5s 锁定";
        }
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [gestureRef, signalBusRef, hidden]);

  const palette = THEME_PALETTES[theme];

  return (
    <div
      ref={rootRef}
      className="pointer-events-none fixed top-0 left-0 z-40 opacity-0 transition-opacity duration-150"
      style={{ willChange: "transform, opacity" }}
    >
      <div className="relative -translate-x-1/2 -translate-y-1/2">
        {/* Reticle SVG with dwell progress ring */}
        <svg width="56" height="56" viewBox="0 0 56 56" className="drop-shadow-lg">
          {/* Crosshair ticks */}
          <line x1="28" y1="2" x2="28" y2="11" stroke={palette.primary} strokeWidth="1.5" strokeOpacity="0.8" />
          <line x1="28" y1="45" x2="28" y2="54" stroke={palette.primary} strokeWidth="1.5" strokeOpacity="0.8" />
          <line x1="2" y1="28" x2="11" y2="28" stroke={palette.primary} strokeWidth="1.5" strokeOpacity="0.8" />
          <line x1="45" y1="28" x2="54" y2="28" stroke={palette.primary} strokeWidth="1.5" strokeOpacity="0.8" />

          {/* Outer subtle track */}
          <circle
            cx="28"
            cy="28"
            r="22"
            fill="none"
            stroke={palette.primary}
            strokeWidth="1"
            strokeOpacity="0.32"
            strokeDasharray="4 4"
          />

          {/* Dwell lock progress arc */}
          <circle
            ref={ringRef}
            cx="28"
            cy="28"
            r="22"
            fill="none"
            stroke={palette.hot}
            strokeWidth="2.4"
            strokeLinecap="round"
            transform="rotate(-90 28 28)"
          />

          {/* Center aiming dot */}
          <circle cx="28" cy="28" r="2.8" fill={palette.hot} />
        </svg>

        {/* Live hovered target label */}
        <div
          className="absolute top-1/2 left-full ml-2 -translate-y-1/2 whitespace-nowrap rounded px-2 py-1 holo-panel-strong"
          style={{ borderColor: palette.primary }}
        >
          <div
            ref={labelRef}
            className="font-mono-hud text-[10px] font-semibold tracking-wider"
            style={{ color: palette.hot }}
          >
            TARGET SCAN
          </div>
          <div
            ref={subRef}
            className="font-mono-hud text-[9px]"
            style={{ color: palette.primary }}
          >
            移至地球事件或零件悬停 0.5s 锁定
          </div>
        </div>
      </div>
    </div>
  );
};
