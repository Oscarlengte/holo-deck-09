import { FilesetResolver, HandLandmarker } from "@mediapipe/tasks-vision";
import type { GestureFrame, Vec3 } from "../engine/types";
import { createEmptyGestureFrame } from "../engine/types";
import { HandLandmarkFilter } from "./OneEuroFilter";
import { GestureClassifier } from "./GestureClassifier";

/**
 * Generates a realistic 21-joint virtual hand skeleton driven by
 * mouse drag / explode / idle state so the PIP mirror is always alive
 * even without a webcam.
 */
export function buildVirtualHand(
  openness: number,
  pinch: boolean,
  cursorX: number,
  cursorY: number,
  timeSec: number
): Vec3[] {
  const cx = Math.max(0.2, Math.min(0.8, cursorX));
  const cy = Math.max(0.32, Math.min(0.86, cursorY));
  const spread = 0.03 + openness * 0.07;
  const curl = (1 - openness) * 0.65;
  const breath = Math.sin(timeSec * 1.8) * 0.008;

  const pts: Vec3[] = [{ x: cx, y: cy + 0.14 + breath, z: 0 }];

  const tOpen = pinch ? 0.25 : 0.45 + openness * 0.55;
  pts.push(
    { x: cx - 0.055, y: cy + 0.095, z: -0.01 },
    { x: cx - 0.095 * tOpen, y: cy + 0.04, z: -0.02 },
    { x: cx - (pinch ? 0.048 : 0.125 * tOpen), y: cy - (pinch ? 0.025 : 0.015), z: -0.025 },
    { x: cx - (pinch ? 0.018 : 0.145 * tOpen), y: cy - (pinch ? 0.078 : 0.055), z: -0.03 }
  );

  const specs = [
    { bx: -0.048, len: 0.24, ang: -0.45 * spread * 6 },
    { bx: -0.01, len: 0.27, ang: -0.1 * spread * 6 },
    { bx: 0.028, len: 0.25, ang: 0.22 * spread * 6 },
    { bx: 0.062, len: 0.2, ang: 0.55 * spread * 6 },
  ];

  specs.forEach((f, fi) => {
    const isIndexPinch = pinch && fi === 0;
    const fCurl = isIndexPinch ? 0.55 : curl;
    const mcpX = cx + f.bx;
    const mcpY = cy + (fi === 3 ? 0.018 : 0.0);
    pts.push({ x: mcpX, y: mcpY, z: 0 });
    for (let j = 1; j <= 3; j++) {
      const t = j / 3;
      const reach = f.len * t * (1 - fCurl * 0.62);
      let x = mcpX + Math.sin(f.ang) * reach * (1 + openness * 0.35);
      let y = mcpY - Math.cos(f.ang) * reach + fCurl * fCurl * t * 0.04;
      if (isIndexPinch && j === 3) {
        x = cx - 0.008;
        y = cy - 0.088;
      }
      pts.push({ x, y, z: -t * 0.02 });
    }
  });

  return pts;
}

/**
 * Off-thread MediaPipe HandTracker:
 * - Runs HandLandmarker (CPU SIMD) inside a dedicated classic IIFE Web Worker.
 * - Captures webcam at 320x240@30fps and transfers ImageBitmaps asynchronously.
 * - Never blocks requestAnimationFrame or stalls the Three.js WebGL GPU queue!
 * - Falls back gracefully to throttled (50ms) main-thread CPU detection if Worker fails.
 */
export class HandTracker {
  private worker: Worker | null = null;
  private workerReady = false;
  private workerBusy = false;
  private mainLandmarker: HandLandmarker | null = null;

  private video: HTMLVideoElement | null = null;
  private stream: MediaStream | null = null;
  private filter = new HandLandmarkFilter(2, 1.4, 0.04, 1.0);
  private classifier = new GestureClassifier();

  private lastVideoTime = -1;
  private lastSentMs = 0;
  private lastLiveFrame: GestureFrame = createEmptyGestureFrame();
  private hasFreshFrame = false;

  private running = false;
  private loading = false;
  private mirror = true;

  private virtualX = 0.5;
  private virtualY = 0.55;
  private virtualPinch = false;

  setMirror(mirror: boolean): void {
    this.mirror = mirror;
  }

  setVirtualCursor(x: number, y: number, pinch: boolean): void {
    this.virtualX = x;
    this.virtualY = y;
    this.virtualPinch = pinch;
  }

  isActive(): boolean {
    return this.running && this.video !== null;
  }

  isOffThread(): boolean {
    return this.worker !== null && this.workerReady;
  }

  getVideoElement(): HTMLVideoElement | null {
    return this.video;
  }

  private async initWorker(): Promise<boolean> {
    if (this.worker && this.workerReady) return true;
    const wasmBaseUrl = new URL("./models/mediapipe", window.location.href).href;

    return new Promise((resolve) => {
      try {
        const w = new Worker(new URL("./handWorker.ts", import.meta.url));
        const timeout = window.setTimeout(() => {
          w.terminate();
          resolve(false);
        }, 12000);

        w.onmessage = (ev: MessageEvent) => {
          const msg = ev.data;
          if (!msg || typeof msg !== "object") return;
          if (msg.type === "ready") {
            clearTimeout(timeout);
            this.worker = w;
            this.workerReady = true;
            this.workerBusy = false;
            resolve(true);
          } else if (msg.type === "error") {
            clearTimeout(timeout);
            w.terminate();
            resolve(false);
          } else if (msg.type === "result") {
            this.workerBusy = false;
            if (!this.running) return;
            const rawHands: Vec3[][] = (msg.landmarks || []).map((lmList: Vec3[]) =>
              lmList.map((lm: Vec3) => ({
                x: this.mirror ? 1 - lm.x : lm.x,
                y: lm.y,
                z: lm.z,
              }))
            );
            const smoothed = this.filter.filterHands(rawHands, msg.timestampMs);
            this.lastLiveFrame = this.classifier.classify(smoothed, msg.timestampMs);
            this.hasFreshFrame = true;
          }
        };

        w.onerror = () => {
          clearTimeout(timeout);
          this.workerBusy = false;
          resolve(false);
        };

        w.postMessage({ type: "init", wasmBaseUrl });
      } catch {
        resolve(false);
      }
    });
  }

  private async initMainFallback(): Promise<boolean> {
    if (this.mainLandmarker) return true;
    try {
      const vision = await FilesetResolver.forVisionTasks("./models/mediapipe");
      this.mainLandmarker = await HandLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: "./models/mediapipe/hand_landmarker.task",
          delegate: "CPU",
        },
        runningMode: "VIDEO",
        numHands: 2,
        minHandDetectionConfidence: 0.55,
        minHandPresenceConfidence: 0.55,
        minTrackingConfidence: 0.5,
      });
      return true;
    } catch {
      return false;
    }
  }

  async start(): Promise<"active" | "virtual"> {
    if (this.running) return "active";
    if (this.loading) return "virtual";
    this.loading = true;

    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error("Camera API unavailable");
      }

      // Initialize off-thread worker in parallel with opening the webcam
      const [stream, workerOk] = await Promise.all([
        navigator.mediaDevices.getUserMedia({
          video: {
            width: { ideal: 320 },
            height: { ideal: 240 },
            frameRate: { ideal: 30, max: 30 },
            facingMode: "user",
          },
          audio: false,
        }),
        this.initWorker(),
      ]);

      if (!workerOk) {
        const fbOk = await this.initMainFallback();
        if (!fbOk) {
          stream.getTracks().forEach((t) => t.stop());
          throw new Error("MediaPipe init failed");
        }
      }

      this.stream = stream;
      const video = document.createElement("video");
      video.srcObject = this.stream;
      video.playsInline = true;
      video.muted = true;
      await video.play();

      this.video = video;
      this.lastVideoTime = -1;
      this.lastSentMs = 0;
      this.workerBusy = false;
      this.hasFreshFrame = false;
      this.lastLiveFrame = createEmptyGestureFrame();
      this.filter.reset();
      this.classifier.reset();
      this.running = true;
      return "active";
    } catch {
      this.stop();
      return "virtual";
    } finally {
      this.loading = false;
    }
  }

  stop(): void {
    this.running = false;
    this.workerBusy = false;
    this.hasFreshFrame = false;
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    if (this.video) {
      this.video.srcObject = null;
      this.video = null;
    }
    this.lastVideoTime = -1;
    this.lastLiveFrame = createEmptyGestureFrame();
    this.filter.reset();
    this.classifier.reset();
  }

  /**
   * Non-blocking update polled at 60–240Hz by the render loop.
   * Sends ImageBitmap to the background worker at most every 33ms (30Hz).
   */
  update(nowMs: number, currentExplode: number): GestureFrame {
    if (!this.running || !this.video) {
      const vHand = buildVirtualHand(
        currentExplode,
        this.virtualPinch,
        this.virtualX,
        this.virtualY,
        nowMs / 1000
      );
      return {
        ...createEmptyGestureFrame(nowMs),
        handsVisible: 0,
        activeGesture: this.virtualPinch
          ? "PINCH"
          : currentExplode > 0.55
            ? "PALM"
            : "STANDBY",
        pinchActive: this.virtualPinch,
        landmarks: [vHand],
        openness: currentExplode,
      };
    }

    // Off-thread Worker path (ZERO main-thread/GPU stall!)
    if (this.worker && this.workerReady) {
      if (
        !this.workerBusy &&
        this.video.readyState >= 2 &&
        this.video.currentTime !== this.lastVideoTime &&
        nowMs - this.lastSentMs >= 33
      ) {
        this.workerBusy = true;
        this.lastSentMs = nowMs;
        this.lastVideoTime = this.video.currentTime;
        const ts = nowMs;
        createImageBitmap(this.video)
          .then((bitmap) => {
            if (!this.running || !this.worker) {
              bitmap.close();
              this.workerBusy = false;
              return;
            }
            this.worker.postMessage({ type: "frame", bitmap, timestampMs: ts }, [bitmap]);
          })
          .catch(() => {
            this.workerBusy = false;
          });
      }
    } else if (
      this.mainLandmarker &&
      this.video.readyState >= 2 &&
      this.video.currentTime !== this.lastVideoTime &&
      nowMs - this.lastSentMs >= 50
    ) {
      // Throttled main-thread CPU fallback (only if Worker failed)
      this.lastSentMs = nowMs;
      this.lastVideoTime = this.video.currentTime;
      const res = this.mainLandmarker.detectForVideo(this.video, nowMs);
      const rawHands: Vec3[][] = (res.landmarks || []).map((lmList) =>
        lmList.map((lm) => ({
          x: this.mirror ? 1 - lm.x : lm.x,
          y: lm.y,
          z: lm.z,
        }))
      );
      const smoothed = this.filter.filterHands(rawHands, nowMs);
      this.lastLiveFrame = this.classifier.classify(smoothed, nowMs);
      this.hasFreshFrame = true;
    }

    if (this.hasFreshFrame) {
      this.hasFreshFrame = false;
      return this.lastLiveFrame;
    }

    // Hold last live pose between worker updates (clears one-shot swipe & deltas)
    const clearedSwipe =
      this.lastLiveFrame.activeGesture === "SWIPE_LEFT" ||
      this.lastLiveFrame.activeGesture === "SWIPE_RIGHT";
    return {
      ...this.lastLiveFrame,
      activeGesture: clearedSwipe ? "STANDBY" : this.lastLiveFrame.activeGesture,
      rotateDelta: { dx: 0, dy: 0 },
      scaleFactorDelta: 1,
      timestampMs: nowMs,
    };
  }

  dispose(): void {
    this.stop();
    if (this.worker) {
      try {
        this.worker.postMessage({ type: "close" });
      } catch {
        // ignore
      }
      this.worker.terminate();
      this.worker = null;
      this.workerReady = false;
    }
    if (this.mainLandmarker) {
      this.mainLandmarker.close();
      this.mainLandmarker = null;
    }
  }
}
