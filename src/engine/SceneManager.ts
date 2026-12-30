import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { HoloPostShader } from "../shaders/holoPost.glsl";
import type { HologramModule, HoloTheme, PickResult } from "./types";
import { THEME_PALETTES } from "./types";
import type { SignalBus } from "./SignalBus";
import type { ModuleRegistry } from "./ModuleRegistry";

export interface SceneManagerEvents {
  onModuleChanged?: (mod: HologramModule) => void;
  onPick?: (item: PickResult | null) => void;
  onTelemetry?: (data: {
    fps: number;
    explodePct: number;
    scale: number;
  }) => void;
}

export class SceneManager {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly composer: EffectComposer;
  readonly bloomPass: UnrealBloomPass;
  readonly postPass: ShaderPass;

  readonly hologramRoot = new THREE.Group();
  private readonly pedestalGroup = new THREE.Group();
  private readonly starField: THREE.Points;
  private pedestalMats: THREE.LineBasicMaterial[] = [];
  private pedestalRingMat: THREE.MeshBasicMaterial;
  private ambientLight: THREE.AmbientLight;
  private keyLight: THREE.DirectionalLight;
  private rimLight: THREE.DirectionalLight;

  private activeModule: HologramModule | null = null;
  private switching = false;
  private autoRotatePaused = false;
  private transitionSweep = -1;

  // Smooth theme interpolation
  private targetPrimary = new THREE.Color(THEME_PALETTES.cyan.primary);
  private targetSecondary = new THREE.Color(THEME_PALETTES.cyan.secondary);
  private targetVoid = new THREE.Color(THEME_PALETTES.cyan.void);
  private currentPrimary = new THREE.Color(THEME_PALETTES.cyan.primary);
  private currentSecondary = new THREE.Color(THEME_PALETTES.cyan.secondary);
  private currentVoid = new THREE.Color(THEME_PALETTES.cyan.void);
  private theme: HoloTheme = "cyan";

  // Animation loop state
  private rafId: number | null = null;
  private lastTime = 0;
  private elapsed = 0;
  private fpsAccum = 0;
  private fpsFrames = 0;
  private lastTelemetryTime = 0;
  private disposed = false;

  // Pointer interaction state
  private isDragging = false;
  private pointerDownPos = { x: 0, y: 0 };
  private lastPointerPos = { x: 0, y: 0 };
  private pointerMovedDist = 0;
  private container: HTMLElement;
  private signalBus: SignalBus;
  private registry: ModuleRegistry;
  private events: SceneManagerEvents;

  constructor(
    container: HTMLElement,
    signalBus: SignalBus,
    registry: ModuleRegistry,
    events: SceneManagerEvents = {}
  ) {
    this.container = container;
    this.signalBus = signalBus;
    this.registry = registry;
    this.events = events;

    const width = Math.max(container.clientWidth, 1);
    const height = Math.max(container.clientHeight, 1);

    const initialDpr = Math.min(window.devicePixelRatio || 1, 1.25);
    this.renderer = new THREE.WebGLRenderer({
      antialias: false, // offscreen EffectComposer does not benefit from backbuffer MSAA
      alpha: false,
      powerPreference: "high-performance",
    });
    this.renderer.setPixelRatio(initialDpr);
    this.renderer.setSize(width, height);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = this.currentVoid.clone();
    this.scene.fog = new THREE.FogExp2(this.currentVoid.getHex(), 0.028);

    this.camera = new THREE.PerspectiveCamera(44, width / height, 0.1, 120);
    this.camera.position.set(0, 0.85, 6.9);
    this.camera.lookAt(0, 0, 0);

    // Subtle dramatic lighting for PBR .glb models & metallic cores
    this.ambientLight = new THREE.AmbientLight(0x88b8d0, 0.45);
    this.scene.add(this.ambientLight);

    this.keyLight = new THREE.DirectionalLight(0xffffff, 1.35);
    this.keyLight.position.set(5, 6, 7);
    this.scene.add(this.keyLight);

    this.rimLight = new THREE.DirectionalLight(0x00f0c8, 1.15);
    this.rimLight.position.set(-6, -2, -5);
    this.scene.add(this.rimLight);

    // Post-processing pipeline: RenderPass -> restrained UnrealBloomPass -> HoloPostShader
    this.composer = new EffectComposer(this.renderer);
    this.composer.setPixelRatio(initialDpr);
    this.composer.addPass(new RenderPass(this.scene, this.camera));

    // Half-resolution Bloom cuts fill-rate by 75% with virtually identical glow
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(
        Math.max(1, Math.floor(width / 2)),
        Math.max(1, Math.floor(height / 2))
      ),
      0.42, // restrained strength
      0.55, // smooth radius
      0.72 // crisp threshold (no muddy haze)
    );
    this.composer.addPass(this.bloomPass);

    this.postPass = new ShaderPass(HoloPostShader);
    this.postPass.uniforms.uResolution.value.set(width, height);
    this.composer.addPass(this.postPass);

    // Hologram root (rotated & scaled by SignalBus)
    this.scene.add(this.hologramRoot);

    // Projector pedestal below hologram
    this.pedestalRingMat = new THREE.MeshBasicMaterial({
      color: this.currentPrimary.clone(),
      transparent: true,
      opacity: 0.14,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.buildPedestal();
    this.scene.add(this.pedestalGroup);

    // Deep space starfield
    this.starField = this.buildStarField();
    this.scene.add(this.starField);

    this.bindEvents();
    this.lastTime = performance.now();
    this.tick(this.lastTime);
  }

  private buildPedestal(): void {
    this.pedestalGroup.position.set(0, -2.55, 0);

    const radii = [1.35, 1.95, 2.55, 3.2];
    radii.forEach((r, idx) => {
      const segs = 96;
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        pts.push(new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r));
      }
      const geom = new THREE.BufferGeometry().setFromPoints(pts);
      const mat = new THREE.LineBasicMaterial({
        color: this.currentPrimary.clone(),
        transparent: true,
        opacity: idx === 0 ? 0.34 : 0.14 + (3 - idx) * 0.04,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      this.pedestalMats.push(mat);
      this.pedestalGroup.add(new THREE.Line(geom, mat));
    });

    // Radial tick marks
    const tickPts: THREE.Vector3[] = [];
    for (let i = 0; i < 36; i++) {
      const a = (i / 36) * Math.PI * 2;
      const r0 = i % 3 === 0 ? 1.8 : 1.9;
      const r1 = 2.08;
      tickPts.push(
        new THREE.Vector3(Math.cos(a) * r0, 0, Math.sin(a) * r0),
        new THREE.Vector3(Math.cos(a) * r1, 0, Math.sin(a) * r1)
      );
    }
    const tickGeom = new THREE.BufferGeometry().setFromPoints(tickPts);
    const tickMat = new THREE.LineBasicMaterial({
      color: this.currentSecondary.clone(),
      transparent: true,
      opacity: 0.25,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.pedestalMats.push(tickMat);
    this.pedestalGroup.add(new THREE.LineSegments(tickGeom, tickMat));

    // Faint translucent emitter disc
    const disc = new THREE.Mesh(
      new THREE.RingGeometry(0.4, 1.35, 64),
      this.pedestalRingMat
    );
    disc.rotation.x = -Math.PI / 2;
    this.pedestalGroup.add(disc);
  }

  private buildStarField(): THREE.Points {
    const count = 1600;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const r = 16 + Math.random() * 48;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      positions[i * 3 + 1] = r * Math.cos(phi);
      positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);

      const brightness = 0.25 + Math.random() * 0.75;
      const tint = Math.random();
      colors[i * 3] = brightness * (tint > 0.7 ? 1.0 : 0.78);
      colors[i * 3 + 1] = brightness * 0.88;
      colors[i * 3 + 2] = brightness * (tint < 0.3 ? 1.0 : 0.92);
    }
    const geom = new THREE.BufferGeometry();
    geom.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geom.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    const mat = new THREE.PointsMaterial({
      size: 0.085,
      vertexColors: true,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    return new THREE.Points(geom, mat);
  }

  private bindEvents(): void {
    const dom = this.renderer.domElement;
    dom.addEventListener("pointerdown", this.onPointerDown);
    window.addEventListener("pointermove", this.onPointerMove);
    window.addEventListener("pointerup", this.onPointerUp);
    dom.addEventListener("wheel", this.onWheel, { passive: false });
    window.addEventListener("resize", this.onResize);
  }

  private onPointerDown = (e: PointerEvent): void => {
    if (e.button !== 0) return;
    this.isDragging = true;
    this.pointerDownPos = { x: e.clientX, y: e.clientY };
    this.lastPointerPos = { x: e.clientX, y: e.clientY };
    this.pointerMovedDist = 0;
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (!this.isDragging) return;
    const dx = e.clientX - this.lastPointerPos.x;
    const dy = e.clientY - this.lastPointerPos.y;
    this.lastPointerPos = { x: e.clientX, y: e.clientY };
    this.pointerMovedDist += Math.hypot(dx, dy);

    const w = Math.max(this.container.clientWidth, 1);
    const h = Math.max(this.container.clientHeight, 1);
    this.signalBus.addRotationDelta((dx / w) * 3.8, (dy / h) * 3.1);
  };

  private onPointerUp = (e: PointerEvent): void => {
    if (!this.isDragging) return;
    this.isDragging = false;
    // Treat short click as raycast pick
    if (this.pointerMovedDist < 6) {
      const rect = this.renderer.domElement.getBoundingClientRect();
      const ndcX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      const ndcY = -(((e.clientY - rect.top) / rect.height) * 2 - 1);
      this.pickAt(ndcX, ndcY);
    }
  };

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.09 : 0.92;
    this.signalBus.multiplyScale(factor);
  };

  private onResize = (): void => {
    if (this.disposed) return;
    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    this.composer.setSize(width, height);
    this.bloomPass.resolution.set(
      Math.max(1, Math.floor(width / 2)),
      Math.max(1, Math.floor(height / 2))
    );
    this.postPass.uniforms.uResolution.value.set(width, height);
  };

  previewPick(ndcX: number, ndcY: number): PickResult | null {
    if (!this.activeModule?.pick) return null;
    return this.activeModule.pick(ndcX, ndcY);
  }

  pickAt(ndcX: number, ndcY: number): PickResult | null {
    if (!this.activeModule?.pick) {
      this.events.onPick?.(null);
      return null;
    }
    const result = this.activeModule.pick(ndcX, ndcY);
    this.events.onPick?.(result);
    return result;
  }

  getGpuRenderer(): string {
    try {
      const gl = this.renderer.getContext();
      const dbg = gl.getExtension("WEBGL_debug_renderer_info");
      if (dbg) {
        return String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL));
      }
      return String(gl.getParameter(gl.RENDERER));
    } catch {
      return "Unknown GPU";
    }
  }

  setAutoRotatePaused(paused: boolean): void {
    this.autoRotatePaused = paused;
  }

  setPixelRatioCap(cap: number): void {
    const dpr = Math.min(window.devicePixelRatio || 1, cap);
    this.renderer.setPixelRatio(dpr);
    this.composer.setPixelRatio(dpr);
    this.onResize();
  }

  setTheme(theme: HoloTheme): void {
    this.theme = theme;
    this.signalBus.theme = theme;
    const p = THEME_PALETTES[theme];
    this.targetPrimary.set(p.primary);
    this.targetSecondary.set(p.secondary);
    this.targetVoid.set(p.void);
    this.activeModule?.setTheme(theme);
  }

  async switchModule(id: string): Promise<boolean> {
    if (this.switching) return false;
    const next = this.registry.getById(id);
    if (!next) return false;
    if (this.activeModule?.id === id) return true;

    const prevModule = this.activeModule;
    this.switching = true;
    this.transitionSweep = -0.05;

    try {
      if (prevModule) {
        prevModule.unmount();
        while (this.hologramRoot.children.length > 0) {
          this.hologramRoot.remove(this.hologramRoot.children[0]);
        }
      }
      this.activeModule = next;
      // Reset explode & smoothly fly to each module's signature hero framing angle
      this.signalBus.setTargetExplode(0, false);
      this.signalBus.targetScale = 1.0;
      const heroAngles: Record<string, [number, number]> = {
        terra_intel: [0.28, -1.95],
        singularity: [0.14, 0.0],
        core_09: [0.24, 0.35],
        solar_system: [0.44, -0.25],
      };
      const [hx, hy] = heroAngles[next.id] ?? [0.22, 0.35];
      this.signalBus.focusTargetRotation(hx, hy);
      await next.mount(this.hologramRoot);
      next.setTheme(this.theme);
      this.events.onModuleChanged?.(next);
      return true;
    } catch (err) {
      // Roll back cleanly so the viewport never stays blank
      while (this.hologramRoot.children.length > 0) {
        this.hologramRoot.remove(this.hologramRoot.children[0]);
      }
      this.activeModule = null;
      const fallback = prevModule ?? this.registry.getById("core_09");
      if (fallback && fallback !== next) {
        try {
          await fallback.mount(this.hologramRoot);
          fallback.setTheme(this.theme);
          this.activeModule = fallback;
          this.events.onModuleChanged?.(fallback);
        } catch {
          // ignore secondary rollback failure
        }
      }
      throw err;
    } finally {
      this.switching = false;
    }
  }

  getActiveModule(): HologramModule | null {
    return this.activeModule;
  }

  private tick = (now: number): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.tick);

    const dt = Math.min((now - this.lastTime) / 1000, 0.05);
    this.lastTime = now;
    this.elapsed += dt;

    // Step physics bus (pause idle spin while user inspects a selected item)
    const autoRotate =
      !this.isDragging &&
      !this.autoRotatePaused &&
      this.activeModule?.id !== "singularity";
    this.signalBus.step(dt, autoRotate);

    // Apply transform to hologram root
    this.hologramRoot.rotation.set(this.signalBus.rotX, this.signalBus.rotY, 0);
    const s = this.signalBus.scale;
    this.hologramRoot.scale.set(s, s, s);

    // Camera micro-shake on kick or explosion
    const shake = this.signalBus.cameraShake;
    if (shake > 0.005) {
      this.camera.position.x = Math.sin(this.elapsed * 58) * shake * 0.14;
      this.camera.position.y = 0.85 + Math.cos(this.elapsed * 64) * shake * 0.12;
      this.camera.position.z = 6.9 - shake * 0.16;
    } else {
      this.camera.position.x = THREE.MathUtils.lerp(this.camera.position.x, 0, dt * 8);
      this.camera.position.y = THREE.MathUtils.lerp(this.camera.position.y, 0.85, dt * 8);
      this.camera.position.z = THREE.MathUtils.lerp(this.camera.position.z, 6.9, dt * 8);
    }
    this.camera.lookAt(0, 0, 0);

    // Smooth theme color interpolation
    const colorLerp = Math.min(1, dt * 5.2);
    this.currentPrimary.lerp(this.targetPrimary, colorLerp);
    this.currentSecondary.lerp(this.targetSecondary, colorLerp);
    this.currentVoid.lerp(this.targetVoid, colorLerp);
    (this.scene.background as THREE.Color).copy(this.currentVoid);
    if (this.scene.fog instanceof THREE.FogExp2) {
      this.scene.fog.color.copy(this.currentVoid);
    }
    this.rimLight.color.copy(this.currentPrimary);
    this.pedestalMats.forEach((m, i) => {
      m.color.copy(i === this.pedestalMats.length - 1 ? this.currentSecondary : this.currentPrimary);
    });
    this.pedestalRingMat.color.copy(this.currentPrimary);
    this.pedestalRingMat.opacity = 0.1 + this.signalBus.audio.bass * 0.14;
    this.pedestalGroup.rotation.y += dt * (0.1 + this.signalBus.audio.mid * 0.35);

    // Slow starfield drift
    this.starField.rotation.y += dt * 0.012;

    // Module update
    this.activeModule?.update({
      dt,
      time: this.elapsed,
      explode: this.signalBus.explode,
      scale: this.signalBus.scale,
      theme: this.theme,
      audio: this.signalBus.audio,
      gesture: this.signalBus.gesture,
    });

    // Update post-processing uniforms
    this.postPass.uniforms.uTime.value = this.elapsed;
    this.postPass.uniforms.uKick.value = this.signalBus.audio.kick;
    this.postPass.uniforms.uExplodeImpulse.value = this.signalBus.explodeImpulse;
    this.postPass.uniforms.uPrimaryColor.value.copy(this.currentPrimary);
    if (this.transitionSweep >= -0.1) {
      this.transitionSweep += dt * 4.4;
      if (this.transitionSweep > 1.25) this.transitionSweep = -1;
    }
    this.postPass.uniforms.uTransitionSweep.value = this.transitionSweep;

    // Subtle bloom pulse on kick
    this.bloomPass.strength = 0.4 + this.signalBus.audio.kick * 0.14 + this.signalBus.explodeImpulse * 0.12;

    this.composer.render();

    // Accurate wall-clock FPS telemetry (~2.5 Hz rolling window, unaffected by dt clamp)
    this.fpsFrames++;
    const wallElapsedMs = now - this.lastTelemetryTime;
    if (wallElapsedMs >= 400) {
      const fps = wallElapsedMs > 0 ? Math.round((this.fpsFrames * 1000) / wallElapsedMs) : 60;
      this.fpsFrames = 0;
      this.lastTelemetryTime = now;
      this.events.onTelemetry?.({
        fps: Math.min(240, Math.max(1, fps)),
        explodePct: Math.round(this.signalBus.explode * 100),
        scale: Number(this.signalBus.scale.toFixed(2)),
      });
    }
  };

  dispose(): void {
    this.disposed = true;
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    const dom = this.renderer.domElement;
    dom.removeEventListener("pointerdown", this.onPointerDown);
    window.removeEventListener("pointermove", this.onPointerMove);
    window.removeEventListener("pointerup", this.onPointerUp);
    dom.removeEventListener("wheel", this.onWheel);
    window.removeEventListener("resize", this.onResize);
    this.activeModule?.unmount();
    this.renderer.dispose();
    if (dom.parentElement === this.container) {
      this.container.removeChild(dom);
    }
  }
}
