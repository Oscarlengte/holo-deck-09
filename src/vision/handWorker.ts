/// <reference lib="webworker" />
import { FilesetResolver, HandLandmarker } from "@mediapipe/tasks-vision";

/**
 * Dedicated classic IIFE Web Worker running MediaPipe HandLandmarker (CPU SIMD)
 * completely off the main UI/WebGL thread. Eliminates the ~20 FPS camera stall
 * caused by synchronous detectForVideo() and GPU context contention.
 */
let landmarker: HandLandmarker | null = null;

self.onmessage = async (event: MessageEvent) => {
  const msg = event.data;
  if (!msg || typeof msg !== "object") return;

  if (msg.type === "init") {
    try {
      const wasmBaseUrl: string = msg.wasmBaseUrl;
      const vision = await FilesetResolver.forVisionTasks(wasmBaseUrl);
      landmarker = await HandLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: `${wasmBaseUrl}/hand_landmarker.task`,
          delegate: "CPU",
        },
        runningMode: "VIDEO",
        numHands: 2,
        minHandDetectionConfidence: 0.55,
        minHandPresenceConfidence: 0.55,
        minTrackingConfidence: 0.5,
      });
      self.postMessage({ type: "ready" });
    } catch (err) {
      self.postMessage({
        type: "error",
        message: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }

  if (msg.type === "frame") {
    const bitmap: ImageBitmap | undefined = msg.bitmap;
    const timestampMs: number = msg.timestampMs;
    if (!bitmap) return;
    if (!landmarker) {
      bitmap.close();
      self.postMessage({ type: "result", landmarks: [], timestampMs });
      return;
    }
    try {
      const res = landmarker.detectForVideo(bitmap, timestampMs);
      self.postMessage({
        type: "result",
        landmarks: res.landmarks || [],
        timestampMs,
      });
    } catch {
      self.postMessage({ type: "result", landmarks: [], timestampMs });
    } finally {
      bitmap.close();
    }
    return;
  }

  if (msg.type === "close") {
    if (landmarker) {
      landmarker.close();
      landmarker = null;
    }
  }
};
