import * as THREE from "three";
import type {
  HologramModule,
  HoloTheme,
  ModuleUpdateContext,
  PickResult,
} from "../engine/types";
import { THEME_PALETTES } from "../engine/types";
import {
  SOLAR_BODIES,
  computePlanetEphemeris,
  type SolarBodySpec,
} from "../intel/solarEphemeris";
import {
  createSolarCoronaMaterial,
  createSolarPhotosphereMaterial,
} from "../shaders/solarSun.glsl";
import {
  createPlanetaryRingMaterial,
  createProceduralPlanetMaterial,
  createSolarEarthMaterial,
} from "../shaders/planetSurface.glsl";

export interface SolarScreenMarker {
  id: string;
  code: string;
  name: string;
  cnName: string;
  distanceAU: number;
  lonDeg: number;
  colorHex: string;
  x: number;
  y: number;
  pickResult: PickResult;
}

interface PlanetNode {
  spec: SolarBodySpec;
  pivot: THREE.Group; // moves along orbit and vertically on explode
  mesh: THREE.Mesh;
  hitMesh: THREE.Mesh;
  orbitRing: THREE.Line;
  orbitMat: THREE.LineBasicMaterial;
  shaderMat?: THREE.ShaderMaterial;
  dropLine: THREE.Line;
  dropMat: THREE.LineBasicMaterial;
  lonDeg: number;
  baseAngleRad: number;
  baseY: number;
  moons: Array<{ pivot: THREE.Group; speed: number }>;
}

interface SolarPulse {
  mesh: THREE.Mesh;
  age: number;
  active: boolean;
}

export class SolarSystemModule implements HologramModule {
  readonly id = "solar_system";
  readonly code = "04";
  readonly name = "HELIOS-SYS";
  readonly subtitle = "太阳系实时星图";

  private root = new THREE.Group();
  private parentRef: THREE.Group | null = null;
  private cameraRef: THREE.PerspectiveCamera;

  private sunMesh: THREE.Mesh | null = null;
  private sunHitMesh: THREE.Mesh | null = null;
  private sunMat: THREE.ShaderMaterial | null = null;
  private coronaMat: THREE.ShaderMaterial | null = null;
  private solarPulses: SolarPulse[] = [];
  private lastKickTrigger = -10;

  private planetNodes: PlanetNode[] = [];
  private asteroidBelt: THREE.Points | null = null;
  private asteroidMat: THREE.PointsMaterial | null = null;
  private compassMat: THREE.LineBasicMaterial | null = null;
  private earthTex: THREE.Texture | null = null;
  private earthLightsTex: THREE.Texture | null = null;
  private raycaster = new THREE.Raycaster();
  private highlightedId: string | null = null;
  private focusedBodyId: string | null = null;
  private currentFocusOffset = new THREE.Vector3();
  private targetFocusOffset = new THREE.Vector3();
  private orbitClock = 0;
  private timeScale = 1;
  private sunWorldPos = new THREE.Vector3();

  private primary = new THREE.Color(THEME_PALETTES.cyan.primary);
  private secondary = new THREE.Color(THEME_PALETTES.cyan.secondary);
  private hot = new THREE.Color(THEME_PALETTES.cyan.hot);
  private targetPrimary = this.primary.clone();
  private targetSecondary = this.secondary.clone();
  private targetHot = this.hot.clone();

  constructor(camera: THREE.PerspectiveCamera) {
    this.cameraRef = camera;
  }

  async mount(parentGroup: unknown): Promise<void> {
    this.parentRef = parentGroup as THREE.Group;
    this.root = new THREE.Group();
    this.planetNodes = [];
    this.solarPulses = [];
    this.highlightedId = null;

    // Load offline NASA Earth day & night textures for miniature backlit Earth
    const loader = new THREE.TextureLoader();
    try {
      const [day, lights] = await Promise.all([
        loader.loadAsync("./textures/earth_day.jpg"),
        loader.loadAsync("./textures/earth_lights.png"),
      ]);
      day.colorSpace = THREE.SRGBColorSpace;
      lights.colorSpace = THREE.SRGBColorSpace;
      this.earthTex = day;
      this.earthLightsTex = lights;
    } catch {
      this.earthTex = null;
      this.earthLightsTex = null;
    }

    const hitMat = new THREE.MeshBasicMaterial({ visible: false });

    // 1. Sun (photosphere + corona halo + hit sphere)
    const sunSpec = SOLAR_BODIES[0];
    this.sunMat = createSolarPhotosphereMaterial();
    this.sunMesh = new THREE.Mesh(
      new THREE.SphereGeometry(sunSpec.displayRadius, 48, 36),
      this.sunMat
    );
    this.root.add(this.sunMesh);

    this.coronaMat = createSolarCoronaMaterial();
    this.root.add(
      new THREE.Mesh(
        new THREE.SphereGeometry(sunSpec.displayRadius * 1.95, 36, 28),
        this.coronaMat
      )
    );

    this.sunHitMesh = new THREE.Mesh(new THREE.SphereGeometry(0.5, 10, 10), hitMat);
    this.root.add(this.sunHitMesh);

    // Kick-triggered solar flare shockwave rings
    for (let i = 0; i < 3; i++) {
      const m = new THREE.MeshBasicMaterial({
        color: 0xffd078,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const r = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.47, 64), m);
      r.rotation.x = -Math.PI / 2;
      this.root.add(r);
      this.solarPulses.push({ mesh: r, age: 10, active: false });
    }

    // 2. Ecliptic outer compass ring
    this.compassMat = new THREE.LineBasicMaterial({
      color: this.primary.clone(),
      transparent: true,
      opacity: 0.22,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const compPts: THREE.Vector3[] = [];
    for (let i = 0; i <= 128; i++) {
      const a = (i / 128) * Math.PI * 2;
      compPts.push(new THREE.Vector3(Math.cos(a) * 3.85, 0, Math.sin(a) * 3.85));
    }
    this.root.add(
      new THREE.Line(new THREE.BufferGeometry().setFromPoints(compPts), this.compassMat)
    );
    const tickPts: THREE.Vector3[] = [];
    for (let i = 0; i < 36; i++) {
      const a = (i / 36) * Math.PI * 2;
      const r0 = i % 3 === 0 ? 3.72 : 3.79;
      tickPts.push(
        new THREE.Vector3(Math.cos(a) * r0, 0, Math.sin(a) * r0),
        new THREE.Vector3(Math.cos(a) * 3.85, 0, Math.sin(a) * 3.85)
      );
    }
    this.root.add(
      new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(tickPts), this.compassMat)
    );

    // 3. Real UTC J2000 Ephemeris for all 8 planets
    const ephemList = computePlanetEphemeris(new Date());
    const ephemMap = new Map(ephemList.map((e) => [e.id, e]));

    for (const spec of SOLAR_BODIES.slice(1)) {
      const ephem = ephemMap.get(spec.id)!;
      const orbitR = spec.displayOrbitR;
      const baseAngleRad = Math.atan2(ephem.dir.z, ephem.dir.x);
      const baseY = ephem.dir.y * orbitR * 0.45;

      // Orbit ring (inclined slightly according to real orbital inclination)
      const oPts: THREE.Vector3[] = [];
      for (let i = 0; i <= 96; i++) {
        const a = (i / 96) * Math.PI * 2;
        oPts.push(new THREE.Vector3(Math.cos(a) * orbitR, 0, Math.sin(a) * orbitR));
      }
      const orbitMat = new THREE.LineBasicMaterial({
        color: new THREE.Color(spec.colorHex),
        transparent: true,
        opacity: 0.28,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const orbitRing = new THREE.Line(new THREE.BufferGeometry().setFromPoints(oPts), orbitMat);
      orbitRing.rotation.x = THREE.MathUtils.degToRad(spec.inclinationDeg * 0.35);
      this.root.add(orbitRing);

      // Planet pivot
      const pivot = new THREE.Group();
      pivot.position.set(
        Math.cos(baseAngleRad) * orbitR,
        baseY,
        Math.sin(baseAngleRad) * orbitR
      );

      let mesh: THREE.Mesh;
      let shaderMat: THREE.ShaderMaterial | undefined;
      if (spec.type === "earth" && this.earthTex && this.earthLightsTex) {
        shaderMat = createSolarEarthMaterial(this.earthTex, this.earthLightsTex);
        mesh = new THREE.Mesh(
          new THREE.SphereGeometry(spec.displayRadius, 36, 28),
          shaderMat
        );
      } else {
        shaderMat = createProceduralPlanetMaterial(spec.type, spec.colorHex);
        mesh = new THREE.Mesh(
          new THREE.SphereGeometry(spec.displayRadius, 32, 24),
          shaderMat
        );
      }
      mesh.rotation.z = THREE.MathUtils.degToRad(spec.axialTiltDeg);
      if (spec.id === "saturn") {
        // Dramatic cinema ring angle so Cassini gap opens cleanly from front hero view
        mesh.rotation.set(0.32, 0, 0.26);
      }
      pivot.add(mesh);

      // Planetary rings for Saturn & Uranus
      if (spec.id === "saturn") {
        const innerR = spec.displayRadius * 1.32;
        const outerR = spec.displayRadius * 2.38;
        const ring = new THREE.Mesh(
          new THREE.RingGeometry(innerR, outerR, 72),
          createPlanetaryRingMaterial(innerR, outerR, "#E8CF96", true)
        );
        ring.rotation.x = Math.PI / 2;
        mesh.add(ring);
      } else if (spec.id === "uranus") {
        const innerR = spec.displayRadius * 1.35;
        const outerR = spec.displayRadius * 1.88;
        const ring = new THREE.Mesh(
          new THREE.RingGeometry(innerR, outerR, 56),
          createPlanetaryRingMaterial(innerR, outerR, "#7CE0E8", false)
        );
        ring.rotation.x = Math.PI / 2;
        mesh.add(ring);
      }

      // Moons (Earth's Moon & Jupiter's 4 Galilean moons)
      const moons: Array<{ pivot: THREE.Group; speed: number }> = [];
      if (spec.id === "earth") {
        const mp = new THREE.Group();
        const moonMesh = new THREE.Mesh(
          new THREE.SphereGeometry(0.024, 12, 12),
          createProceduralPlanetMaterial("moon", "#C8CCD2")
        );
        moonMesh.position.x = spec.displayRadius + 0.09;
        mp.add(moonMesh);
        pivot.add(mp);
        moons.push({ pivot: mp, speed: 1.8 });
      } else if (spec.id === "jupiter") {
        for (let m = 0; m < 4; m++) {
          const mp = new THREE.Group();
          mp.rotation.y = m * 1.57;
          const moonMesh = new THREE.Mesh(
            new THREE.SphereGeometry(0.018 + (m === 2 ? 0.006 : 0), 10, 10),
            createProceduralPlanetMaterial("moon", m === 0 ? "#E4C56A" : "#C8C8CE")
          );
          moonMesh.position.x = spec.displayRadius + 0.085 + m * 0.048;
          mp.add(moonMesh);
          pivot.add(mp);
          moons.push({ pivot: mp, speed: 1.5 - m * 0.25 });
        }
      }

      // Generous invisible hit sphere for easy clicking / POINT hover
      const hitMesh = new THREE.Mesh(
        new THREE.SphereGeometry(Math.max(0.16, spec.displayRadius * 1.5), 10, 10),
        hitMat
      );
      pivot.add(hitMesh);

      // Vertical drop-line connecting elevated planet to ecliptic plane (visible on explode)
      const dropMat = new THREE.LineBasicMaterial({
        color: new THREE.Color(spec.colorHex),
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
      });
      const dropLine = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(0, 0, 0),
          new THREE.Vector3(0, -1, 0),
        ]),
        dropMat
      );
      this.root.add(dropLine);

      this.root.add(pivot);
      this.planetNodes.push({
        spec,
        pivot,
        mesh,
        hitMesh,
        orbitRing,
        orbitMat,
        shaderMat,
        dropLine,
        dropMat,
        lonDeg: ephem.lonDeg,
        baseAngleRad,
        baseY,
        moons,
      });
    }

    // 4. Asteroid Belt (between Mars & Jupiter) + subtle outer Kuiper sparkle ring
    const beltCount = 2400;
    const pos = new Float32Array(beltCount * 3);
    const cols = new Float32Array(beltCount * 3);
    const tmpCol = new THREE.Color();
    for (let i = 0; i < beltCount; i++) {
      const isKuiper = i >= 1900;
      const r = isKuiper
        ? 3.72 + Math.random() * 0.55
        : 1.94 + Math.random() * 0.22;
      const ang = Math.random() * Math.PI * 2;
      const y = (Math.random() - 0.5) * (isKuiper ? 0.22 : 0.08);
      pos[i * 3] = Math.cos(ang) * r;
      pos[i * 3 + 1] = y;
      pos[i * 3 + 2] = Math.sin(ang) * r;
      tmpCol.set(isKuiper ? "#88C8FF" : "#C9B9A6").multiplyScalar(0.55 + Math.random() * 0.45);
      cols[i * 3] = tmpCol.r;
      cols[i * 3 + 1] = tmpCol.g;
      cols[i * 3 + 2] = tmpCol.b;
    }
    const beltGeom = new THREE.BufferGeometry();
    beltGeom.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    beltGeom.setAttribute("color", new THREE.BufferAttribute(cols, 3));
    this.asteroidMat = new THREE.PointsMaterial({
      size: 0.022,
      vertexColors: true,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.asteroidBelt = new THREE.Points(beltGeom, this.asteroidMat);
    this.root.add(this.asteroidBelt);

    this.parentRef.add(this.root);
  }

  private buildPickResult(spec: SolarBodySpec, lonDeg?: number): PickResult {
    const lonStr =
      spec.id === "sun"
        ? "HELIO ORIGIN 0.00 AU"
        : `${spec.distanceAU.toFixed(2)} AU · λ ${(lonDeg ?? 0).toFixed(1)}°`;
    const meta =
      spec.id === "sun"
        ? `DIAM ${spec.diameterKm.toLocaleString()} KM · SURFACE ${spec.tempC}`
        : `PERIOD ${spec.periodDays.toFixed(1)} D · MOONS ${spec.moons} · ${spec.tempC}`;
    return {
      id: `solar-${spec.id}`,
      tag: `SOL-${spec.code}`,
      title: `${spec.cnName} · ${spec.name}`,
      coords: lonStr,
      body: spec.summary,
      meta,
    };
  }

  setFocusedBody(bodyId: string | null): void {
    this.focusedBodyId = bodyId;
    this.highlightedId = bodyId ? `solar-${bodyId}` : null;
  }

  getFocusedBodyId(): string | null {
    return this.focusedBodyId;
  }

  setTimeScale(scale: number): void {
    this.timeScale = Math.max(0, Math.min(100, scale));
  }

  /** Computes (rotX, rotY) to smoothly bring any planet or the Sun to front-center view. */
  getBodyFocusRotation(bodyId: string): { rotX: number; rotY: number } | null {
    if (bodyId === "sun") {
      return { rotX: 0.34, rotY: 0 };
    }
    const node = this.planetNodes.find((n) => n.spec.id === bodyId);
    if (!node) return null;
    const p = node.pivot.position;
    const rotY = -Math.atan2(p.x, p.z);
    return { rotX: 0.28, rotY };
  }

  getPlanetLongitudes(): Record<string, number> {
    const map: Record<string, number> = {};
    for (const n of this.planetNodes) {
      map[n.spec.id] = n.lonDeg;
    }
    return map;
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

    this.orbitClock += dt * this.timeScale;
    this.sunMesh?.getWorldPosition(this.sunWorldPos);

    if (this.sunMat) {
      this.sunMat.uniforms.uTime.value = time;
      this.sunMat.uniforms.uSubBass.value = audio.subBass;
      this.sunMat.uniforms.uKick.value = audio.kick;
      this.sunMat.uniforms.uPrimaryColor.value.copy(this.primary);
      this.sunMat.uniforms.uHotColor.value.copy(this.hot);
    }
    if (this.coronaMat) {
      this.coronaMat.uniforms.uPrimaryColor.value.copy(this.primary);
      this.coronaMat.uniforms.uHotColor.value.copy(this.hot);
      this.coronaMat.uniforms.uSubBass.value = audio.subBass;
      this.coronaMat.uniforms.uKick.value = audio.kick;
    }
    if (this.sunMesh) {
      this.sunMesh.rotation.y += dt * 0.14;
      const s = 1 + audio.subBass * 0.1 + audio.kick * 0.08;
      this.sunMesh.scale.setScalar(s);
    }
    if (this.compassMat) {
      this.compassMat.color.copy(this.primary);
      this.compassMat.opacity = 0.18 + audio.mid * 0.18;
    }

    // Kick-triggered solar shockwave pulses
    if (audio.kick > 0.62 && time - this.lastKickTrigger > 0.45) {
      this.lastKickTrigger = time;
      const free = this.solarPulses.find((p) => !p.active);
      if (free) {
        free.active = true;
        free.age = 0;
      }
    }
    for (const pulse of this.solarPulses) {
      if (!pulse.active) continue;
      pulse.age += dt;
      const t = pulse.age / 1.45;
      if (t >= 1) {
        pulse.active = false;
        (pulse.mesh.material as THREE.MeshBasicMaterial).opacity = 0;
      } else {
        pulse.mesh.scale.setScalar(1 + t * 8.2);
        const m = pulse.mesh.material as THREE.MeshBasicMaterial;
        m.color.copy(this.hot);
        m.opacity = (1 - t) * 0.55;
      }
    }

    // Asteroid belt gentle rotation + radial expansion on explode
    if (this.asteroidBelt) {
      this.asteroidBelt.rotation.y += dt * (0.045 * Math.max(0.15, Math.min(4, this.timeScale)) + audio.bass * 0.06);
      const bScale = 1 + explode * 0.25 + audio.subBass * 0.03;
      this.asteroidBelt.scale.set(bScale, 1 + explode * 0.5, bScale);
      if (this.asteroidMat) {
        this.asteroidMat.opacity = 0.6 + audio.high * 0.32;
      }
    }

    // Planets: real ephemeris anchor + accumulated time-warp orbital progression + terraced explode helix
    for (const node of this.planetNodes) {
      const keplerSpeed = 0.095 / Math.sqrt(Math.max(node.spec.distanceAU, 0.25));
      const ang = node.baseAngleRad + this.orbitClock * keplerSpeed;
      const r = node.spec.displayOrbitR;
      const targetY = node.baseY + explode * node.spec.explodeY;

      node.pivot.position.set(Math.cos(ang) * r, targetY, Math.sin(ang) * r);
      node.mesh.rotation.y += dt * (node.spec.id === "venus" ? -0.15 : 0.45);
      node.mesh.scale.setScalar(1 + explode * 0.45);

      node.orbitRing.position.y = explode * node.spec.explodeY;
      node.orbitMat.opacity = 0.22 + explode * 0.22 + audio.mid * 0.1;

      if (node.shaderMat) {
        if (node.shaderMat.uniforms.uTime) {
          node.shaderMat.uniforms.uTime.value = time;
        }
        node.shaderMat.uniforms.uSunWorldPos.value.copy(this.sunWorldPos);
        node.shaderMat.uniforms.uPrimaryColor.value.copy(this.primary);
        node.shaderMat.uniforms.uHotColor.value.copy(this.hot);
        node.shaderMat.uniforms.uHighlight.value =
          this.highlightedId === `solar-${node.spec.id}` ? 1 : 0;
      }

      // Drop-line connecting elevated planet to ecliptic plane
      const attr = node.dropLine.geometry.getAttribute("position") as THREE.BufferAttribute;
      attr.setXYZ(0, node.pivot.position.x, node.pivot.position.y, node.pivot.position.z);
      attr.setXYZ(1, node.pivot.position.x, 0, node.pivot.position.z);
      attr.needsUpdate = true;
      node.dropMat.opacity = Math.min(0.45, explode * 0.55);

      // Update moons
      for (const m of node.moons) {
        m.pivot.rotation.y += dt * m.speed * Math.max(0.2, Math.min(5, this.timeScale));
      }
    }

    // Smooth hero-planet dead-center swoop-in offset
    if (this.focusedBodyId && this.focusedBodyId !== "sun") {
      const targetNode = this.planetNodes.find((n) => n.spec.id === this.focusedBodyId);
      if (targetNode) {
        this.targetFocusOffset.copy(targetNode.pivot.position).multiplyScalar(-1.0);
      } else {
        this.targetFocusOffset.set(0, 0, 0);
      }
    } else {
      this.targetFocusOffset.set(0, 0, 0);
    }
    const focusLerp = 1 - Math.exp(-5.0 * dt);
    this.currentFocusOffset.lerp(this.targetFocusOffset, focusLerp);
    this.root.position.copy(this.currentFocusOffset);
  }

  getScreenMarkers(width: number, height: number): SolarScreenMarker[] {
    if (!this.parentRef) return [];
    this.root.updateWorldMatrix(true, true);

    const worldPos = new THREE.Vector3();
    const proj = new THREE.Vector3();
    const out: SolarScreenMarker[] = [];

    const pushBody = (obj: THREE.Object3D, spec: SolarBodySpec, lonDeg: number) => {
      obj.getWorldPosition(worldPos);
      proj.copy(worldPos).project(this.cameraRef);
      if (proj.z < -1 || proj.z > 1) return;
      const sx = (proj.x * 0.5 + 0.5) * width;
      const sy = (-proj.y * 0.5 + 0.5) * height;
      if (sx < 292 || sx > width - 30) return;
      if (sy < 58 || sy > height - 84) return;
      if (sx > width - 230 && sy > height - 245) return;

      out.push({
        id: `solar-${spec.id}`,
        code: spec.code,
        name: spec.name,
        cnName: spec.cnName,
        distanceAU: spec.distanceAU,
        lonDeg,
        colorHex: spec.colorHex,
        x: sx,
        y: sy,
        pickResult: this.buildPickResult(spec, lonDeg),
      });
    };

    if (this.sunMesh) pushBody(this.sunMesh, SOLAR_BODIES[0], 0);
    for (const n of this.planetNodes) {
      pushBody(n.pivot, n.spec, n.lonDeg);
    }
    return out;
  }

  pick(ndcX: number, ndcY: number): PickResult | null {
    this.raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.cameraRef);
    const hitsTargets: THREE.Object3D[] = [];
    if (this.sunHitMesh) hitsTargets.push(this.sunHitMesh);
    this.planetNodes.forEach((n) => hitsTargets.push(n.hitMesh));

    const hits = this.raycaster.intersectObjects(hitsTargets, false);
    if (hits.length === 0) {
      this.highlightedId = null;
      return null;
    }

    const hitObj = hits[0].object;
    if (hitObj === this.sunHitMesh) {
      this.highlightedId = "solar-sun";
      return this.buildPickResult(SOLAR_BODIES[0], 0);
    }
    const found = this.planetNodes.find((n) => n.hitMesh === hitObj);
    if (!found) return null;
    this.highlightedId = `solar-${found.spec.id}`;
    return this.buildPickResult(found.spec, found.lonDeg);
  }

  unmount(): void {
    this.earthTex?.dispose();
    this.earthTex = null;
    this.earthLightsTex?.dispose();
    this.earthLightsTex = null;
    this.focusedBodyId = null;
    this.currentFocusOffset.set(0, 0, 0);
    this.root.position.set(0, 0, 0);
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
