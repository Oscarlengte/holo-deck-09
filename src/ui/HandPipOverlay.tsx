import React, { useEffect, useRef } from "react";
import type { GestureFrame, HoloTheme } from "../engine/types";
import { THEME_PALETTES } from "../engine/types";
import { useHoloStore } from "../store/useHoloStore";

// Standard MediaPipe 21-joint hand bone connections
const HAND_CONNECTIONS: Array<[number, number]> = [
  [0, 1], [1, 2], [2, 3], [3, 4], // Thumb
  [0, 5], [5, 6], [6, 7], [7, 8], // Index
  [0, 9], [9, 10], [10, 11], [11, 12], // Middle
  [0, 13], [13, 14], [14, 15], [15, 16], // Ring
  [0, 17], [17, 18], [18, 19], [19, 20], // Pinky
  [5, 9], [9, 13], [13, 17], // Palm arch
];

const GESTURE_LABELS: Record<string, string> = {
  STANDBY: "STANDBY",
  PINCH: "PINCH · GRAB",
  TWO_HAND_ZOOM: "DUAL · ZOOM",
  PALM: "PALM · EXPLODE",
  FIST: "FIST · LOCK",
  SWIPE_LEFT: "SWIPE ←",
  SWIPE_RIGHT: "SWIPE →",
  POINT: "POINT · SCAN",
};

interface HandPipOverlayProps {
  gestureRef: React.MutableRefObject<GestureFrame>;
  theme: HoloTheme;
  cameraStatus: "off" | "loading" | "active" | "virtual";
  hidden: boolean;
}

export const HandPipOverlay: React.FC<HandPipOverlayProps> = ({
  gestureRef,
  theme,
  cameraStatus,
  hidden,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const meterRef = useRef<HTMLDivElement | null>(null);
  const activeGesture = useHoloStore((s) => s.telemetry.activeGesture);

  useEffect(() => {
    let rafId = 0;
    let lastDrawMs = 0;
    const draw = (now: number) => {
      rafId = requestAnimationFrame(draw);
      // Throttle 2D skeleton redraw to 30Hz (zero main-thread drag on 60–240Hz WebGL)
      if (now - lastDrawMs < 33) return;
      lastDrawMs = now;
      const canvas = canvasRef.current;
      if (!canvas || hidden) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const w = canvas.width;
      const h = canvas.height;
      const palette = THEME_PALETTES[theme];
      const frame = gestureRef.current;

      if (meterRef.current) {
        const pct = Math.round(Math.max(0, Math.min(1, frame.openness)) * 100);
        meterRef.current.style.width = `${pct}%`;
        meterRef.current.style.background =
          frame.activeGesture === "PALM" ? palette.hot : palette.primary;
      }

      ctx.clearRect(0, 0, w, h);

      // Faint subtle radial vignette inside PIP
      const grad = ctx.createRadialGradient(w / 2, h / 2, 10, w / 2, h / 2, w * 0.7);
      grad.addColorStop(0, "rgba(0,0,0,0.08)");
      grad.addColorStop(1, "rgba(0,0,0,0.42)");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      const hands = frame.landmarks;
      hands.forEach((lm) => {
        if (lm.length < 21) return;

        // Fast double-stroke neon skeleton bones (~10x faster than shadowBlur)
        ctx.save();
        ctx.beginPath();
        for (const [a, b] of HAND_CONNECTIONS) {
          ctx.moveTo(lm[a].x * w, lm[a].y * h);
          ctx.lineTo(lm[b].x * w, lm[b].y * h);
        }
        ctx.strokeStyle = palette.primary;
        ctx.lineCap = "round";
        ctx.lineWidth = 4.6;
        ctx.globalAlpha = cameraStatus === "active" ? 0.22 : 0.14;
        ctx.stroke();

        ctx.lineWidth = 1.65;
        ctx.globalAlpha = cameraStatus === "active" ? 0.94 : 0.72;
        ctx.stroke();

        // Draw 21 joint nodes (with reactive halo rings on active gestures)
        const isActivePose =
          frame.activeGesture === "PALM" ||
          frame.activeGesture === "FIST" ||
          frame.activeGesture === "POINT" ||
          frame.pinchActive;
        lm.forEach((pt, idx) => {
          const isTip = idx === 4 || idx === 8 || idx === 12 || idx === 16 || idx === 20;
          if (isTip && isActivePose) {
            ctx.beginPath();
            ctx.arc(pt.x * w, pt.y * h, 5.2, 0, Math.PI * 2);
            ctx.strokeStyle = palette.hot;
            ctx.lineWidth = 0.9;
            ctx.globalAlpha = 0.55;
            ctx.stroke();
            ctx.globalAlpha = cameraStatus === "active" ? 0.92 : 0.68;
          }
          ctx.beginPath();
          ctx.arc(pt.x * w, pt.y * h, isTip ? 2.9 : 1.7, 0, Math.PI * 2);
          ctx.fillStyle = isTip ? palette.hot : palette.secondary;
          ctx.fill();
        });

        // Crackling electric arc between thumb tip #4 and index tip #8 on PINCH
        if (frame.pinchActive) {
          const x1 = lm[4].x * w;
          const y1 = lm[4].y * h;
          const x2 = lm[8].x * w;
          const y2 = lm[8].y * h;
          const dx = x2 - x1;
          const dy = y2 - y1;
          const len = Math.max(Math.hypot(dx, dy), 4);
          const nx = -dy / len;
          const ny = dx / len;

          // Draw dual jagged arcs without expensive shadowBlur
          for (let pass = 0; pass < 2; pass++) {
            ctx.beginPath();
            ctx.moveTo(x1, y1);
            const segs = 7;
            for (let s = 1; s < segs; s++) {
              const t = s / segs;
              const jitter = (Math.random() - 0.5) * (pass === 0 ? 11 : 7);
              ctx.lineTo(x1 + dx * t + nx * jitter, y1 + dy * t + ny * jitter);
            }
            ctx.lineTo(x2, y2);
            ctx.strokeStyle = pass === 0 ? palette.hot : "#FFFFFF";
            ctx.lineWidth = pass === 0 ? 4.4 : 1.8;
            ctx.globalAlpha = pass === 0 ? 0.35 : 0.98;
            ctx.stroke();
          }

          // Contact flare at midpoint
          const mx = (x1 + x2) / 2;
          const my = (y1 + y2) / 2;
          const flare = ctx.createRadialGradient(mx, my, 0, mx, my, 12);
          flare.addColorStop(0, "rgba(255,255,255,0.95)");
          flare.addColorStop(1, "rgba(255,255,255,0)");
          ctx.fillStyle = flare;
          ctx.beginPath();
          ctx.arc(mx, my, 12, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      });
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [gestureRef, theme, cameraStatus, hidden]);

  return (
    <div
      className={`pointer-events-none fixed right-4 bottom-20 z-20 w-[204px] overflow-hidden rounded-lg holo-panel holo-grid-bg corner-bracket transition-all duration-300 ${
        hidden ? "translate-y-4 opacity-0" : "translate-y-0 opacity-100"
      }`}
    >
      <div className="flex items-center justify-between border-b border-white/10 px-2.5 py-1 text-[10px] font-mono-hud tracking-widest">
        <span style={{ color: "var(--hc-primary)" }}>
          {cameraStatus === "active"
            ? "● CAM LIVE"
            : cameraStatus === "loading"
              ? "◌ INIT..."
              : "◇ VIRTUAL HAND"}
        </span>
        <span style={{ color: "var(--hc-text-dim)" }}>21-JOINT</span>
      </div>
      <div className="relative h-[132px] w-full">
        <canvas ref={canvasRef} width={204} height={132} className="h-full w-full" />
        <div
          className="absolute right-2 bottom-2 font-mono-hud text-[9px] tracking-wider"
          style={{ color: "var(--hc-hot)", opacity: 0.85 }}
        >
          {GESTURE_LABELS[activeGesture] ?? "STANDBY"}
        </div>
        {/* Live 3px openness meter bar */}
        <div className="absolute right-0 bottom-0 left-0 h-[3px] bg-white/10">
          <div
            ref={meterRef}
            className="h-full transition-[width] duration-75"
            style={{ width: "0%", background: "var(--hc-primary)" }}
          />
        </div>
      </div>
    </div>
  );
};
