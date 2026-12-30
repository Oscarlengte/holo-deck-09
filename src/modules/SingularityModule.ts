import * as THREE from "three";
import type {
  HologramModule,
  HoloTheme,
  ModuleUpdateContext,
  PickResult,
  QualityPreset,
} from "../engine/types";
import { QUALITY_PARTICLE_COUNTS, THEME_PALETTES } from "../engine/types";
import {
  createAccretionDiskMaterial,
  createAccretionPlasmaSheetMaterial,
  createLensingArchMaterial,
  createRelativisticJetMaterial,
} from "../shaders/accretionDisk.glsl";

interface GravWave {
  mesh: THREE.Mesh;
  age: number;
  active: boolean;
}

export class SingularityModule implements HologramModule {
  readonly id = "singularity";
  readonly code = "02";
  readonly name = "SINGULARITY";
  readonly subtitle = "音乐引力黑洞";

  private root = new THREE.Group();
  private parentRef: THREE.Group | null = null;
  private cameraRef: THREE.PerspectiveCamera;
  private lensingGroup = new THREE.Group();
  private rootWorldQuat = new THREE.Quaternion();
  private camWorldQuat = new THREE.Quaternion();
  private diskMat: THREE.ShaderMaterial | null = null;
  private diskPoints: THREE.Points | null = null;
  private plasmaSheetMat: THREE.ShaderMaterial | null = null;
  private plasmaSheetMesh: THREE.Mesh | null = null;

  private horizonMesh: THREE.Mesh | null = null;
  private photonRingMat: THREE.MeshBasicMaterial | null = null;
  private lensArchTopMat: THREE.ShaderMaterial | null = null;
  private lensArchBotMat: THREE.ShaderMaterial | null = null;
  private jetTopMesh: THREE.Mesh | null = null;
  private jetBotMesh: THREE.Mesh | null = null;
  private jetMat: THREE.ShaderMaterial | null = null;
  private warpStreaks: THREE.LineSegments | null = null;
  private warpMat: THREE.LineBasicMaterial | null = null;

  private gravWaves: GravWave[] = [];
  private lastKickTrigger = -10;
  private particleCount: number;

  private primary = new THREE.Color(THEME_PALETTES.cyan.primary);
  private secondary = new THREE.Color(THEME_PALETTES.cyan.secondary);
  private hot = new THREE.Color(THEME_PALETTES.cyan.hot);
  private targetPrimary = this.primary.clone();
  private targetSecondary = this.secondary.clone();
  private targetHot = this.hot.clone();

  constructor(camera: THREE.PerspectiveCamera, quality: QualityPreset = "cinematic") {
    this.cameraRef = camera;
    this.particleCount = QUALITY_PARTICLE_COUNTS[quality];
  }

  getParticleCount(): number {
    return this.particleCount;
  }

  setQuality(quality: QualityPreset): void {
    const nextCount = QUALITY_PARTICLE_COUNTS[quality];
    if (nextCount === this.particleCount) return;
    this.particleCount = nextCount;
    if (this.diskPoints) {
      this.diskPoints.geometry.dispose();
      this.diskPoints.geometry = this.buildDiskGeometry(nextCount);
    }
  }

  private buildDiskGeometry(count: number): THREE.BufferGeometry {
    const positions = new Float32Array(count * 3);
    const orbitParams = new Float32Array(count * 4);
    const explodeDir = new Float32Array(count * 3);
    const sizeSeed = new Float32Array(count * 3);

    for (let i = 0; i < count; i++) {
      // Skew particle density toward bright inner accretion edge
      const u = Math.random();
      const r = 1.08 + Math.pow(u, 1.48) * 4.7;
      const angle = Math.random() * Math.PI * 2;
      const thickness = 0.045 + Math.pow((r - 1.06) / 4.7, 1.4) * 0.36;
      const yOff = (Math.random() - 0.5) * 2 * thickness;
      const speedMul = 0.85 + Math.random() * 0.32;

      positions[i * 3] = Math.cos(angle) * r;
      positions[i * 3 + 1] = yOff;
      positions[i * 3 + 2] = Math.sin(angle) * r;

      orbitParams[i * 4] = r;
      orbitParams[i * 4 + 1] = angle;
      orbitParams[i * 4 + 2] = yOff;
      orbitParams[i * 4 + 3] = speedMul;

      // Pre-baked spherical supernova direction
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      explodeDir[i * 3] = Math.sin(phi) * Math.cos(theta);
      explodeDir[i * 3 + 1] = Math.cos(phi);
      explodeDir[i * 3 + 2] = Math.sin(phi) * Math.sin(theta);

      // x=size, y=seed, z=heatBias (0=inner hot, 1=outer cool)
      sizeSeed[i * 3] = 0.72 + Math.pow(Math.random(), 2.1) * 2.25;
      sizeSeed[i * 3 + 1] = Math.random();
      sizeSeed[i * 3 + 2] = Math.min(1, Math.max(0, (r - 1.08) / 4.0));
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geom.setAttribute("aOrbitParams", new THREE.BufferAttribute(orbitParams, 4));
    geom.setAttribute("aExplodeDir", new THREE.BufferAttribute(explodeDir, 3));
    geom.setAttribute("aSizeSeed", new THREE.BufferAttribute(sizeSeed, 3));
    return geom;
  }

  mount(parentGroup: unknown): void {
    this.parentRef = parentGroup as THREE.Group;
    this.root = new THREE.Group();
    this.lensingGroup = new THREE.Group();
    this.gravWaves = [];

    // 1. Pure black event horizon core
    this.horizonMesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.86, 48, 36),
      new THREE.MeshBasicMaterial({ color: 0x000000 })
    );
    this.root.add(this.horizonMesh);

    // 2. Camera-aligned Gargantua lensing assembly (photon ring + vertical arches always face viewer!)
    this.photonRingMat = new THREE.MeshBasicMaterial({
      color: this.hot.clone(),
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const photonRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.905, 0.024, 16, 128),
      this.photonRingMat
    );
    this.lensingGroup.add(photonRing);

    // 3. Soft Gargantua-style vertical gravitational lensing arches
    this.lensArchTopMat = createLensingArchMaterial();
    const topArch = new THREE.Mesh(
      new THREE.TorusGeometry(1.08, 0.13, 16, 96, Math.PI),
      this.lensArchTopMat
    );
    topArch.rotation.z = 0;
    this.lensingGroup.add(topArch);

    this.lensArchBotMat = createLensingArchMaterial();
    const botArch = new THREE.Mesh(
      new THREE.TorusGeometry(1.04, 0.095, 16, 96, Math.PI),
      this.lensArchBotMat
    );
    botArch.rotation.z = Math.PI;
    this.lensingGroup.add(botArch);
    this.root.add(this.lensingGroup);

    // 4. GPU Accretion Disk (35k / 75k / 120k particles) + 1-draw-call volumetric plasma sheet
    this.plasmaSheetMat = createAccretionPlasmaSheetMaterial();
    this.plasmaSheetMesh = new THREE.Mesh(
      new THREE.RingGeometry(0.95, 4.65, 96, 1),
      this.plasmaSheetMat
    );
    this.plasmaSheetMesh.rotation.x = -Math.PI / 2 + 0.22;
    this.root.add(this.plasmaSheetMesh);

    this.diskMat = createAccretionDiskMaterial();
    const diskGeom = this.buildDiskGeometry(this.particleCount);
    this.diskPoints = new THREE.Points(diskGeom, this.diskMat);
    this.diskPoints.rotation.x = 0.22;
    this.root.add(this.diskPoints);

    // 5. Volumetric bipolar relativistic jets (base & tip fade smoothly to zero)
    this.jetMat = createRelativisticJetMaterial();
    const jetGeom = new THREE.CylinderGeometry(0.42, 0.12, 3.6, 28, 12, true);
    jetGeom.translate(0, 1.8, 0);
    this.jetTopMesh = new THREE.Mesh(jetGeom, this.jetMat);
    this.jetTopMesh.position.y = 0.62;
    this.root.add(this.jetTopMesh);

    const jetBotGeom = new THREE.CylinderGeometry(0.42, 0.12, 3.6, 28, 12, true);
    jetBotGeom.translate(0, 1.8, 0);
    this.jetBotMesh = new THREE.Mesh(jetBotGeom, this.jetMat);
    this.jetBotMesh.rotation.x = Math.PI;
    this.jetBotMesh.position.y = -0.62;
    this.root.add(this.jetBotMesh);

    // 6. Gravitational wave pulse rings (triggered by audio kick)
    for (let i = 0; i < 4; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: this.primary.clone(),
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.95, 1.02, 72), mat);
      ring.rotation.x = -Math.PI / 2 + 0.24;
      this.root.add(ring);
      this.gravWaves.push({ mesh: ring, age: 10, active: false });
    }

    // 7. Warp-speed ambient starlight streaks
    const streakCount = 120;
    const streakPos = new Float32Array(streakCount * 6);
    for (let i = 0; i < streakCount; i++) {
      const ang = Math.random() * Math.PI * 2;
      const r = 3.2 + Math.random() * 4.5;
      const z = (Math.random() - 0.5) * 14;
      const len = 0.25 + Math.random() * 0.45;
      streakPos[i * 6] = Math.cos(ang) * r;
      streakPos[i * 6 + 1] = Math.sin(ang) * r;
      streakPos[i * 6 + 2] = z;
      streakPos[i * 6 + 3] = Math.cos(ang) * r;
      streakPos[i * 6 + 4] = Math.sin(ang) * r;
      streakPos[i * 6 + 5] = z + len;
    }
    const streakGeom = new THREE.BufferGeometry();
    streakGeom.setAttribute("position", new THREE.BufferAttribute(streakPos, 3));
    this.warpMat = new THREE.LineBasicMaterial({
      color: this.primary.clone(),
      transparent: true,
      opacity: 0.24,
      blending: THREE.AdditiveBlending,
    });
    this.warpStreaks = new THREE.LineSegments(streakGeom, this.warpMat);
    this.root.add(this.warpStreaks);

    this.parentRef.add(this.root);
  }

  setTheme(theme: HoloTheme): void {
    const p = THEME_PALETTES[theme];
    this.targetPrimary.set(p.primary);
    this.targetSecondary.set(p.secondary);
    this.targetHot.set(p.hot);
  }

  update(ctx: ModuleUpdateContext): void {
    const { dt, time, explode, audio } = ctx;
    const cLerp = Math.min(1, dt * 5.2);
    this.primary.lerp(this.targetPrimary, cLerp);
    this.secondary.lerp(this.targetSecondary, cLerp);
    this.hot.lerp(this.targetHot, cLerp);

    if (this.diskMat) {
      this.diskMat.uniforms.uTime.value = time;
      this.diskMat.uniforms.uSubBass.value = audio.subBass;
      this.diskMat.uniforms.uBass.value = audio.bass;
      this.diskMat.uniforms.uMid.value = audio.mid;
      this.diskMat.uniforms.uHigh.value = audio.high;
      this.diskMat.uniforms.uKick.value = audio.kick;
      this.diskMat.uniforms.uExplode.value = explode;
      this.diskMat.uniforms.uPrimaryColor.value.copy(this.primary);
      this.diskMat.uniforms.uSecondaryColor.value.copy(this.secondary);
      this.diskMat.uniforms.uHotColor.value.copy(this.hot);
    }

    if (this.plasmaSheetMat) {
      this.plasmaSheetMat.uniforms.uTime.value = time;
      this.plasmaSheetMat.uniforms.uSubBass.value = audio.subBass;
      this.plasmaSheetMat.uniforms.uBass.value = audio.bass;
      this.plasmaSheetMat.uniforms.uKick.value = audio.kick;
      this.plasmaSheetMat.uniforms.uExplode.value = explode;
      this.plasmaSheetMat.uniforms.uPrimaryColor.value.copy(this.primary);
      this.plasmaSheetMat.uniforms.uSecondaryColor.value.copy(this.secondary);
      this.plasmaSheetMat.uniforms.uHotColor.value.copy(this.hot);
    }
    if (this.plasmaSheetMesh) {
      const pScale = 1 + audio.subBass * 0.08 + audio.kick * 0.06;
      this.plasmaSheetMesh.scale.setScalar(pScale);
    }

    // Keep Gargantua photon ring & lensing arches facing camera regardless of 3D orbit angle
    this.root.getWorldQuaternion(this.rootWorldQuat);
    this.cameraRef.getWorldQuaternion(this.camWorldQuat);
    this.lensingGroup.quaternion.copy(this.rootWorldQuat).invert().multiply(this.camWorldQuat);

    // Event horizon & photon ring breathing with sub-bass
    const hScale = (1 + audio.subBass * 0.14 + audio.kick * 0.08) * (1 - explode * 0.35);
    if (this.horizonMesh) this.horizonMesh.scale.setScalar(Math.max(0.2, hScale));
    if (this.photonRingMat) {
      this.photonRingMat.color.copy(this.hot);
      this.photonRingMat.opacity = 0.8 + audio.kick * 0.2;
    }
    if (this.lensArchTopMat) {
      this.lensArchTopMat.uniforms.uPrimaryColor.value.copy(this.primary);
      this.lensArchTopMat.uniforms.uSecondaryColor.value.copy(this.secondary);
      this.lensArchTopMat.uniforms.uHotColor.value.copy(this.hot);
      this.lensArchTopMat.uniforms.uBass.value = audio.bass;
      this.lensArchTopMat.uniforms.uExplode.value = explode;
    }
    if (this.lensArchBotMat) {
      this.lensArchBotMat.uniforms.uPrimaryColor.value.copy(this.primary);
      this.lensArchBotMat.uniforms.uSecondaryColor.value.copy(this.secondary);
      this.lensArchBotMat.uniforms.uHotColor.value.copy(this.hot);
      this.lensArchBotMat.uniforms.uBass.value = audio.bass;
      this.lensArchBotMat.uniforms.uExplode.value = explode;
    }

    // Volumetric relativistic bipolar jets surge with bass
    const jetLen = 0.62 + audio.bass * 1.15 + audio.kick * 0.65 + explode * 0.65;
    const jetWid = 0.72 + audio.subBass * 0.35;
    if (this.jetTopMesh) this.jetTopMesh.scale.set(jetWid, jetLen, jetWid);
    if (this.jetBotMesh) this.jetBotMesh.scale.set(jetWid, jetLen, jetWid);
    if (this.jetMat) {
      this.jetMat.uniforms.uTime.value = time;
      this.jetMat.uniforms.uBass.value = audio.bass;
      this.jetMat.uniforms.uKick.value = audio.kick;
      this.jetMat.uniforms.uExplode.value = explode;
      this.jetMat.uniforms.uPrimaryColor.value.copy(this.primary);
      this.jetMat.uniforms.uSecondaryColor.value.copy(this.secondary);
      this.jetMat.uniforms.uHotColor.value.copy(this.hot);
    }

    // Kick-triggered gravitational wave ring pool
    if (audio.kick > 0.62 && time - this.lastKickTrigger > 0.32) {
      this.lastKickTrigger = time;
      const free = this.gravWaves.find((w) => !w.active);
      if (free) {
        free.active = true;
        free.age = 0;
      }
    }
    for (const gw of this.gravWaves) {
      if (!gw.active) continue;
      gw.age += dt;
      const t = gw.age / 1.15;
      if (t >= 1) {
        gw.active = false;
        (gw.mesh.material as THREE.MeshBasicMaterial).opacity = 0;
      } else {
        gw.mesh.scale.setScalar(1.0 + t * 4.8);
        const m = gw.mesh.material as THREE.MeshBasicMaterial;
        m.color.copy(this.primary);
        m.opacity = (1 - t) * 0.72;
      }
    }

    // Warp streaks drift toward camera
    if (this.warpStreaks) {
      const attr = this.warpStreaks.geometry.getAttribute("position") as THREE.BufferAttribute;
      const speed = (1.6 + audio.bass * 6.0 + explode * 8.0) * dt;
      for (let i = 0; i < attr.count; i += 2) {
        let z0 = attr.getZ(i) + speed;
        const len = attr.getZ(i + 1) - attr.getZ(i);
        if (z0 > 7) z0 = -7;
        attr.setZ(i, z0);
        attr.setZ(i + 1, z0 + len);
      }
      attr.needsUpdate = true;
      if (this.warpMat) {
        this.warpMat.color.copy(this.primary);
        this.warpMat.opacity = 0.16 + audio.high * 0.32 + explode * 0.22;
      }
    }
  }

  pick(): PickResult | null {
    return {
      id: "singularity-core",
      tag: "SINGULARITY",
      title: "KERR-09 吸积奇点",
      coords: "R_s 0.92m · M 4.3×10⁶ M☉",
      body: `GPU 顶点着色器驱动 ${this.particleCount.toLocaleString()} 粒子开普勒吸积盘，支持低音视界脉动、引力波冲击环与超新星炸裂重组。`,
      meta: "STATE: STABLE EVENT HORIZON · OPEN PALM = SUPERNOVA",
    };
  }

  unmount(): void {
    this.root.traverse((obj) => {
      if ((obj as THREE.Mesh).geometry) (obj as THREE.Mesh).geometry.dispose();
      const mat = (obj as THREE.Mesh).material;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else mat?.dispose();
    });
    if (this.parentRef) {
      this.parentRef.remove(this.root);
    }
  }
}
