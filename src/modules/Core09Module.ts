import * as THREE from "three";
import type {
  HologramModule,
  HoloTheme,
  ModuleUpdateContext,
  PickResult,
} from "../engine/types";
import { THEME_PALETTES } from "../engine/types";
import { createHoloFresnelMaterial } from "../shaders/holoFresnel.glsl";

interface ReactorPart {
  id: string;
  tag: string;
  title: string;
  spec: string;
  meta: string;
  mesh: THREE.Object3D;
  basePos: THREE.Vector3;
  explodeVec: THREE.Vector3;
  mat: THREE.ShaderMaterial;
}

/**
 * Built-in precision reactor core composed of 45+ independent sub-meshes:
 * crystal core, containment cage, dual counter-rotating gyro rings,
 * 8 radial magnetic flux coils, 12 Fibonacci-sphere hexagonal armor plates,
 * 12 micro-capacitor pylons, and calibration rings + dynamic callout lines.
 */
export class Core09Module implements HologramModule {
  readonly id = "core_09";
  readonly code = "03";
  readonly name = "CORE-09";
  readonly subtitle = "能量反应堆拆解";

  private root = new THREE.Group();
  private parentRef: THREE.Group | null = null;
  private cameraRef: THREE.PerspectiveCamera;
  private parts: ReactorPart[] = [];
  private calloutLines: THREE.LineSegments | null = null;
  private calloutMat: THREE.LineBasicMaterial | null = null;
  private gyroOuter = new THREE.Group();
  private gyroInner = new THREE.Group();
  private coreCrystal: THREE.Mesh | null = null;
  private coreGlowMat: THREE.ShaderMaterial | null = null;
  private coreWire: THREE.LineSegments | null = null;
  private coreWireMat: THREE.LineBasicMaterial | null = null;
  private highlightedId: string | null = null;
  private raycaster = new THREE.Raycaster();

  private primary = new THREE.Color(THEME_PALETTES.cyan.primary);
  private secondary = new THREE.Color(THEME_PALETTES.cyan.secondary);
  private hot = new THREE.Color(THEME_PALETTES.cyan.hot);
  private targetPrimary = this.primary.clone();
  private targetSecondary = this.secondary.clone();
  private targetHot = this.hot.clone();

  // 4 pooled shared materials (90% fewer WebGL program/uniform switches)
  private sharedMaterials: THREE.ShaderMaterial[] = [];
  private highlightMat: THREE.ShaderMaterial | null = null;

  constructor(camera: THREE.PerspectiveCamera) {
    this.cameraRef = camera;
  }

  private addPart(
    parent: THREE.Group,
    mesh: THREE.Mesh,
    info: Omit<ReactorPart, "mesh" | "basePos" | "explodeVec" | "mat">,
    explodeDir: THREE.Vector3,
    explodeDist: number,
    mat: THREE.ShaderMaterial
  ): void {
    parent.add(mesh);
    this.parts.push({
      ...info,
      mesh,
      basePos: mesh.position.clone(),
      explodeVec: explodeDir.clone().normalize().multiplyScalar(explodeDist),
      mat,
    });
  }

  mount(parentGroup: unknown): void {
    this.parentRef = parentGroup as THREE.Group;
    this.root = new THREE.Group();
    this.parts = [];
    this.highlightedId = null;

    // Create 4 shared pooled materials (armor / coil / ring / active highlight)
    const armorMat = createHoloFresnelMaterial({ opacity: 0.94, baseAlpha: 0.18, power: 1.9, doubleSided: true });
    const coilMat = createHoloFresnelMaterial({ opacity: 0.92, baseAlpha: 0.24, power: 2.1 });
    const ringMat = createHoloFresnelMaterial({ opacity: 0.85, baseAlpha: 0.14, power: 2.4 });
    const highlightMat = createHoloFresnelMaterial({ opacity: 1.0, baseAlpha: 0.34, power: 1.5, doubleSided: true });
    highlightMat.uniforms.uHighlight.value = 1;
    this.sharedMaterials = [armorMat, coilMat, ringMat, highlightMat];
    this.highlightMat = highlightMat;

    // 1. Central multi-layered faceted Arc-Reactor crystal core (no flat white square)
    this.coreGlowMat = createHoloFresnelMaterial({
      opacity: 0.96,
      baseAlpha: 0.35,
      power: 1.55,
      scanFreq: 32,
      speed: 5.2,
    });
    this.coreCrystal = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.48, 0),
      this.coreGlowMat
    );
    this.root.add(this.coreCrystal);

    this.coreWireMat = new THREE.LineBasicMaterial({
      color: this.hot.clone(),
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
    });
    this.coreWire = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.OctahedronGeometry(0.51, 0)),
      this.coreWireMat
    );
    this.root.add(this.coreWire);

    const innerSpark = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.22, 1),
      new THREE.MeshBasicMaterial({
        color: this.hot.clone(),
        wireframe: true,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
      })
    );
    this.coreCrystal.add(innerSpark);

    // 2. Inner containment cage (shared ringMat)
    const cage = new THREE.Mesh(new THREE.IcosahedronGeometry(0.76, 1), ringMat);
    this.addPart(
      this.root,
      cage,
      {
        id: "core-cage",
        tag: "CORE-00",
        title: "量子约束内笼",
        spec: "双层二十面体磁场屏蔽笼，压制奇点核心热涨落。",
        meta: "FLUX 14.2 T · TEMP 3.8×10⁷ K",
      },
      new THREE.Vector3(0, 1, 0),
      0.0,
      ringMat
    );

    // 3. Dual counter-rotating gyro rings
    this.gyroOuter = new THREE.Group();
    this.gyroInner = new THREE.Group();
    this.root.add(this.gyroOuter, this.gyroInner);

    const gyroOMesh = new THREE.Mesh(new THREE.TorusGeometry(1.42, 0.065, 16, 72), ringMat);
    this.addPart(
      this.gyroOuter,
      gyroOMesh,
      {
        id: "gyro-outer",
        tag: "GYRO-A",
        title: "外轴惯性陀螺环",
        spec: "钛合金超导飞轮环，维持反应堆零重力姿态锁定。",
        meta: "RPM 4,200 · MASS 1.8 t",
      },
      new THREE.Vector3(0, 0, 1),
      0.55,
      ringMat
    );

    const gyroIMesh = new THREE.Mesh(new THREE.TorusGeometry(1.16, 0.052, 16, 64), ringMat);
    gyroIMesh.rotation.x = Math.PI / 2;
    this.addPart(
      this.gyroInner,
      gyroIMesh,
      {
        id: "gyro-inner",
        tag: "GYRO-B",
        title: "内轴反向陀螺环",
        spec: "逆向配平环组，抵消磁通线圈高频震荡扭矩。",
        meta: "RPM -5,650 · SYNC LOCKED",
      },
      new THREE.Vector3(0, 0, -1),
      0.55,
      ringMat
    );

    // 4. 8 radial magnetic flux coils
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const dir = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
      const coil = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 0.42, 12), coilMat);
      coil.position.copy(dir.clone().multiplyScalar(1.02));
      coil.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      this.addPart(
        this.root,
        coil,
        {
          id: `coil-${i + 1}`,
          tag: `COIL-0${i + 1}`,
          title: `径向磁通线圈 #${i + 1}`,
          spec: "超导脉冲激励单元，将核心动能转化为稳定谐振场。",
          meta: "LOAD 89% · OUTPUT 12.4 MW",
        },
        dir,
        1.15,
        coilMat
      );
    }

    // 5. 12 Fibonacci-sphere hexagonal armor plates
    const golden = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < 12; i++) {
      const y = 1 - (i / 11) * 2;
      const radiusAtY = Math.sqrt(Math.max(0, 1 - y * y));
      const theta = golden * i;
      const dir = new THREE.Vector3(
        Math.cos(theta) * radiusAtY,
        y,
        Math.sin(theta) * radiusAtY
      ).normalize();

      const plate = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.42, 0.08, 6), armorMat);
      plate.position.copy(dir.clone().multiplyScalar(1.78));
      plate.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      this.addPart(
        this.root,
        plate,
        {
          id: `armor-${i + 1}`,
          tag: `ARMOR-${String(i + 1).padStart(2, "0")}`,
          title: `斐波那契六边装甲 #${i + 1}`,
          spec: "复合全息偏转护甲板，负责散射高能辐射与外部冲击。",
          meta: "INTEGRITY 100% · GRADE MK-IX",
        },
        dir,
        1.55,
        armorMat
      );
    }

    // 6. 12 micro-capacitor pylons
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2 + 0.13;
      const dir = new THREE.Vector3(Math.cos(a), i % 2 === 0 ? 0.55 : -0.55, Math.sin(a)).normalize();
      const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.34, 0.11), coilMat);
      pylon.position.copy(dir.clone().multiplyScalar(1.52));
      pylon.lookAt(dir.clone().multiplyScalar(3));
      this.addPart(
        this.root,
        pylon,
        {
          id: `pylon-${i + 1}`,
          tag: `CAP-${String(i + 1).padStart(2, "0")}`,
          title: `微电容稳定塔 #${i + 1}`,
          spec: "快速储能缓冲组件，响应音乐瞬态与手势能量释放。",
          meta: "CHARGE 96% · 440 kV",
        },
        dir,
        1.25,
        coilMat
      );
    }

    // 7. Calibration刻度 rings (top & bottom + outer)
    for (let rIdx = 0; rIdx < 10; rIdx++) {
      const frac = (rIdx / 9) * 2 - 1;
      const ringY = frac * 0.95;
      const ringR = 1.92 - Math.abs(frac) * 0.55;
      const calRing = new THREE.Mesh(new THREE.TorusGeometry(ringR, 0.012, 8, 64), ringMat);
      calRing.rotation.x = Math.PI / 2;
      calRing.position.y = ringY;
      this.addPart(
        this.root,
        calRing,
        {
          id: `cal-${rIdx + 1}`,
          tag: `CAL-${String(rIdx + 1).padStart(2, "0")}`,
          title: `校准刻度环 #${rIdx + 1}`,
          spec: "激光干涉校准基准环，维持亚毫米级拆解定位精度。",
          meta: "ALIGN ±0.02 mm · NOMINAL",
        },
        new THREE.Vector3(0, frac >= 0 ? 1 : -1, 0),
        0.5 + Math.abs(frac) * 1.1,
        ringMat
      );
    }

    // Dynamic engineering leader callout lines (visible when exploding)
    const linePos = new Float32Array(this.parts.length * 6);
    const lineGeom = new THREE.BufferGeometry();
    lineGeom.setAttribute("position", new THREE.BufferAttribute(linePos, 3));
    this.calloutMat = new THREE.LineBasicMaterial({
      color: this.primary.clone(),
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
    });
    this.calloutLines = new THREE.LineSegments(lineGeom, this.calloutMat);
    this.root.add(this.calloutLines);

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

    if (this.coreCrystal) {
      this.coreCrystal.rotation.y += dt * (1.2 + audio.bass * 2.4);
      this.coreCrystal.rotation.x += dt * 0.7;
      const cs = 1 + audio.bass * 0.28 + audio.kick * 0.22;
      this.coreCrystal.scale.setScalar(cs);
      if (this.coreWire) {
        this.coreWire.rotation.copy(this.coreCrystal.rotation);
        this.coreWire.scale.setScalar(cs);
      }
    }
    if (this.coreGlowMat) {
      this.coreGlowMat.uniforms.uTime.value = time;
      this.coreGlowMat.uniforms.uBass.value = audio.bass;
      this.coreGlowMat.uniforms.uExplode.value = explode;
      this.coreGlowMat.uniforms.uPrimaryColor.value.copy(this.primary);
      this.coreGlowMat.uniforms.uSecondaryColor.value.copy(this.secondary);
      this.coreGlowMat.uniforms.uHotColor.value.copy(this.hot);
    }
    if (this.coreWireMat) this.coreWireMat.color.copy(this.hot);

    // Counter-rotating gyro rings + gentle radial clearance during explosion
    this.gyroOuter.rotation.y += dt * (0.42 + audio.mid * 0.9);
    this.gyroOuter.rotation.z += dt * 0.18;
    this.gyroOuter.scale.setScalar(1 + explode * 0.24);
    this.gyroInner.rotation.x -= dt * (0.58 + audio.bass * 1.1);
    this.gyroInner.rotation.y -= dt * 0.24;
    this.gyroInner.scale.setScalar(1 + explode * 0.18);

    // Explode each independent part along its normal vector
    const lineAttr = this.calloutLines?.geometry.getAttribute("position") as
      | THREE.BufferAttribute
      | undefined;

    // Update only the 4 shared pooled materials (once per frame instead of 45x)
    for (const sm of this.sharedMaterials) {
      sm.uniforms.uTime.value = time;
      sm.uniforms.uExplode.value = explode;
      sm.uniforms.uBass.value = audio.bass;
      sm.uniforms.uPrimaryColor.value.copy(this.primary);
      sm.uniforms.uSecondaryColor.value.copy(this.secondary);
      sm.uniforms.uHotColor.value.copy(this.hot);
    }

    for (let i = 0; i < this.parts.length; i++) {
      const part = this.parts[i];
      part.mesh.position.copy(part.basePos).addScaledVector(part.explodeVec, explode);
      if (this.highlightMat) {
        (part.mesh as THREE.Mesh).material =
          part.id === this.highlightedId ? this.highlightMat : part.mat;
      }

      if (lineAttr) {
        lineAttr.setXYZ(i * 2, part.basePos.x, part.basePos.y, part.basePos.z);
        lineAttr.setXYZ(i * 2 + 1, part.mesh.position.x, part.mesh.position.y, part.mesh.position.z);
      }
    }

    if (lineAttr && this.calloutMat) {
      lineAttr.needsUpdate = true;
      this.calloutMat.color.copy(this.primary);
      this.calloutMat.opacity = Math.min(0.42, explode * 0.55);
    }
  }

  pick(ndcX: number, ndcY: number): PickResult | null {
    this.raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.cameraRef);
    const meshes = this.parts.map((p) => p.mesh);
    const hits = this.raycaster.intersectObjects(meshes, false);
    if (hits.length === 0) {
      this.highlightedId = null;
      return null;
    }
    const found = this.parts.find((p) => p.mesh === hits[0].object);
    if (!found) return null;
    this.highlightedId = found.id;
    return {
      id: found.id,
      tag: found.tag,
      title: found.title,
      coords: `PART ${this.parts.indexOf(found) + 1}/${this.parts.length}`,
      body: found.spec,
      meta: found.meta,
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
