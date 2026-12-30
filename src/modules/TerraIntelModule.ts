import * as THREE from "three";
import type {
  AuroraTelemetry,
  EarthLayerFlags,
  FlightEvent,
  HologramModule,
  HoloTheme,
  IssTelemetry,
  ModuleUpdateContext,
  PickResult,
  QuakeEvent,
  SatelliteOrbit,
  WeatherStormEvent,
} from "../engine/types";
import { DEFAULT_EARTH_LAYERS, THEME_PALETTES } from "../engine/types";
import {
  createAtmosphereHaloMaterial,
  createEarthCloudsMaterial,
  createTerminatorEarthMaterial,
} from "../shaders/terminatorEarth.glsl";
import {
  createAuroraCurtainMaterial,
  createCycloneVortexMaterial,
} from "../shaders/earthLayers.glsl";
import {
  computeSolarTerminator,
  latLonToSphereVec,
} from "../intel/solarTerminator";
import { propagateSatellite } from "../intel/earthLayersFeed";

export interface HubBeacon {
  id: string;
  tag: string;
  title: string;
  shortName: string;
  lat: number;
  lon: number;
  utcOffset: number;
  role: string;
  status: string;
}

export const HUB_BEACONS: HubBeacon[] = [
  { id: "hub-tyo", tag: "NODE-01", title: "TOKYO-3 // JP", shortName: "TYO", lat: 35.68, lon: 139.69, utcOffset: 9, role: "亚太光缆中继 / 轨道测控", status: "NOMINAL" },
  { id: "hub-sha", tag: "NODE-02", title: "SHANGHAI // CN", shortName: "SHA", lat: 31.23, lon: 121.47, utcOffset: 8, role: "深空天线阵列 / 量子骨干", status: "ACTIVE" },
  { id: "hub-sin", tag: "NODE-03", title: "SINGAPORE // SG", shortName: "SIN", lat: 1.35, lon: 103.82, utcOffset: 8, role: "赤道遥测网关", status: "NOMINAL" },
  { id: "hub-lon", tag: "NODE-04", title: "LONDON // UK", shortName: "LON", lat: 51.51, lon: -0.13, utcOffset: 0, role: "北大西洋态势节点", status: "NOMINAL" },
  { id: "hub-nyc", tag: "NODE-05", title: "NEW YORK // US", shortName: "NYC", lat: 40.71, lon: -74.0, utcOffset: -5, role: "北美金融/电信枢纽", status: "ACTIVE" },
  { id: "hub-sfo", tag: "NODE-06", title: "SAN FRANCISCO // US", shortName: "SFO", lat: 37.77, lon: -122.42, utcOffset: -8, role: "环太平洋地震监测站", status: "WATCH" },
  { id: "hub-dxb", tag: "NODE-07", title: "DUBAI // AE", shortName: "DXB", lat: 25.2, lon: 55.27, utcOffset: 4, role: "欧亚中继信标", status: "NOMINAL" },
  { id: "hub-syd", tag: "NODE-08", title: "SYDNEY // AU", shortName: "SYD", lat: -33.87, lon: 151.21, utcOffset: 10, role: "南半球深空跟踪站", status: "NOMINAL" },
];

// Inter-hub geodesic telemetry arcs
const HUB_LINKS: Array<[number, number]> = [
  [0, 1], // TYO <-> SHA
  [1, 2], // SHA <-> SIN
  [2, 6], // SIN <-> DXB
  [6, 3], // DXB <-> LON
  [3, 4], // LON <-> NYC
  [4, 5], // NYC <-> SFO
  [5, 0], // SFO <-> TYO
  [2, 7], // SIN <-> SYD
];

export interface EarthScreenMarker {
  id: string;
  kind: "iss" | "quake" | "hub" | "storm" | "flight" | "aurora" | "sat";
  label: string;
  sublabel: string;
  x: number; // screen px
  y: number; // screen px
  severity?: "high" | "med";
  lat: number;
  lon: number;
  pickResult: PickResult;
}

/**
 * Compute hologramRoot Euler angles (rotX, rotY) that bring (lat, lon)
 * directly to face the camera along +Z.
 */
export function latLonToFocusRotation(latDeg: number, lonDeg: number): {
  rotX: number;
  rotY: number;
} {
  const v = latLonToSphereVec(latDeg, lonDeg, 1);
  const rotY = -Math.atan2(v.x, v.z);
  const horiz = Math.max(0.001, Math.hypot(v.x, v.z));
  const rotX = Math.max(-1.05, Math.min(1.05, Math.atan2(v.y, horiz)));
  return { rotX, rotY };
}

interface QuakeVisual {
  group: THREE.Group;
  ringA: THREE.Mesh;
  ringB: THREE.Mesh;
  hitMesh: THREE.Mesh;
  phase: number;
  event: QuakeEvent;
  localPos: THREE.Vector3;
  pickResult: PickResult;
}

interface ArcRunner {
  curve: THREE.QuadraticBezierCurve3;
  dot: THREE.Mesh;
  speed: number;
  offset: number;
}

interface StormVisual {
  group: THREE.Group;
  vortexMat: THREE.ShaderMaterial;
  hitMesh: THREE.Mesh;
  storm: WeatherStormEvent;
  localPos: THREE.Vector3;
  pickResult: PickResult;
}

interface FlagshipSatVisual {
  sat: SatelliteOrbit;
  hitMesh: THREE.Mesh;
  localPos: THREE.Vector3;
  lat: number;
  lon: number;
}

interface FlightHitVisual {
  flight: FlightEvent;
  hitMesh: THREE.Mesh;
  localPos: THREE.Vector3;
}

export interface TerraExtraLayerGetters {
  getFlights: (nowMs?: number) => FlightEvent[];
  getStorms: () => WeatherStormEvent[];
  getAurora: () => AuroraTelemetry;
  getSatellites: () => SatelliteOrbit[];
}

export class TerraIntelModule implements HologramModule {
  readonly id = "terra_intel";
  readonly code = "01";
  readonly name = "TERRA-INTEL";
  readonly subtitle = "实时地球情报墙";

  private root = new THREE.Group();
  private parentRef: THREE.Group | null = null;
  private cameraRef: THREE.PerspectiveCamera;

  // 5 concentric explodable shells
  private coreShell = new THREE.Group();
  private globeShell = new THREE.Group();
  private gridShell = new THREE.Group();
  private spectrumShell = new THREE.Group();
  private orbitalShell = new THREE.Group();

  private earthMat: THREE.ShaderMaterial | null = null;
  private cloudsMat: THREE.ShaderMaterial | null = null;
  private cloudsMesh: THREE.Mesh | null = null;
  private atmoMat: THREE.ShaderMaterial | null = null;
  private coreMat: THREE.MeshBasicMaterial | null = null;
  private coreWireMat: THREE.LineBasicMaterial | null = null;
  private gridMat: THREE.LineBasicMaterial | null = null;
  private arcLineMat: THREE.LineBasicMaterial | null = null;
  private arcDotMat: THREE.MeshBasicMaterial | null = null;
  private spectrumMesh: THREE.InstancedMesh | null = null;
  private spectrumMat: THREE.MeshBasicMaterial | null = null;
  private eqRailMat: THREE.LineBasicMaterial | null = null;
  private dummy = new THREE.Object3D();

  // ISS craft + scan cone + trail arc + hit sphere
  private issGroup = new THREE.Group();
  private issHitMesh: THREE.Mesh | null = null;
  private issTrailLine: THREE.Line | null = null;
  private issMat: THREE.MeshBasicMaterial | null = null;
  private issSolarMat: THREE.MeshBasicMaterial | null = null;
  private issConeMat: THREE.MeshBasicMaterial | null = null;
  private issTrailMat: THREE.LineBasicMaterial | null = null;
  private orbRingMat: THREE.LineBasicMaterial | null = null;
  private latestIss: IssTelemetry | null = null;

  // 7 independently toggleable intelligence layer containers
  private layers: EarthLayerFlags = { ...DEFAULT_EARTH_LAYERS };
  private issLayerGroup = new THREE.Group();
  private hubsGroup = new THREE.Group();
  private flightsGroup = new THREE.Group();
  private weatherGroup = new THREE.Group();
  private auroraGroup = new THREE.Group();
  private satellitesGroup = new THREE.Group();

  // Flights (1 InstancedMesh draw call for up to 80 aircraft)
  private flightsMesh: THREE.InstancedMesh | null = null;
  private flightHits: FlightHitVisual[] = [];
  private latestFlights: FlightEvent[] = [];
  private readonly MAX_FLIGHTS = 80;

  // Weather / Typhoons
  private stormVisuals: StormVisual[] = [];
  private lastStormKey = "";

  // Aurora (North & South geomagnetic dipole curtains)
  private auroraNorthMat: THREE.ShaderMaterial | null = null;
  private auroraSouthMat: THREE.ShaderMaterial | null = null;
  private auroraNorthMesh: THREE.Mesh | null = null;
  private auroraSouthMesh: THREE.Mesh | null = null;
  private auroraNorthHit: THREE.Mesh | null = null;
  private auroraSouthHit: THREE.Mesh | null = null;
  private auroraNorthPos = new THREE.Vector3();
  private auroraSouthPos = new THREE.Vector3();
  private latestAurora: AuroraTelemetry = { kp: 3.6, scale: "G0 ACTIVE", updatedAt: "SIMULATION", mode: "sim" };

  // Satellite Constellation (1 InstancedMesh draw call for 180 satellites)
  private satMesh: THREE.InstancedMesh | null = null;
  private flagshipSats: FlagshipSatVisual[] = [];
  private lastSatCount = 0;

  // Quakes & beacons
  private quakeGroup = new THREE.Group();
  private quakeVisuals: QuakeVisual[] = [];
  private beaconTargets: Array<{
    hitMesh: THREE.Mesh;
    pinMat: THREE.MeshBasicMaterial;
    ringMat: THREE.MeshBasicMaterial;
    beacon: HubBeacon;
    localPos: THREE.Vector3;
  }> = [];
  private arcRunners: ArcRunner[] = [];
  private raycaster = new THREE.Raycaster();
  private basisMat = new THREE.Matrix4();
  private tmpPos = new THREE.Vector3();
  private tmpAhead = new THREE.Vector3();
  private tmpUp = new THREE.Vector3();
  private tmpFwd = new THREE.Vector3();
  private tmpRight = new THREE.Vector3();
  private tmpScale = new THREE.Vector3();

  // Theme color interpolation targets
  private primary = new THREE.Color(THEME_PALETTES.cyan.primary);
  private secondary = new THREE.Color(THEME_PALETTES.cyan.secondary);
  private hot = new THREE.Color(THEME_PALETTES.cyan.hot);
  private targetPrimary = this.primary.clone();
  private targetSecondary = this.secondary.clone();
  private targetHot = this.hot.clone();

  private getIssTelemetry: () => IssTelemetry;
  private getQuakes: () => QuakeEvent[];
  private extraGetters?: TerraExtraLayerGetters;
  private lastQuakeKey = "";
  private lastSunCheck = -100;
  private lastIssUpdate = -100;
  private lastFlightUpdate = -100;

  private readonly GLOBE_R = 1.66;
  private texturesLoaded: THREE.Texture[] = [];

  constructor(
    camera: THREE.PerspectiveCamera,
    getIssTelemetry: () => IssTelemetry,
    getQuakes: () => QuakeEvent[],
    extraGetters?: TerraExtraLayerGetters,
    initialLayers?: EarthLayerFlags
  ) {
    this.cameraRef = camera;
    this.getIssTelemetry = getIssTelemetry;
    this.getQuakes = getQuakes;
    this.extraGetters = extraGetters;
    if (initialLayers) this.layers = { ...initialLayers };
  }

  setLayers(next: EarthLayerFlags): void {
    this.layers = { ...next };
    this.applyLayerVisibility();
    if (this.layers.weather && this.extraGetters) {
      this.syncStorms(this.extraGetters.getStorms());
    }
    if (this.layers.flights && this.extraGetters) {
      this.updateFlightsVisual(Date.now());
    }
    if (this.layers.aurora && this.extraGetters) {
      this.latestAurora = this.extraGetters.getAurora();
    }
  }

  private applyLayerVisibility(): void {
    this.issLayerGroup.visible = this.layers.iss;
    this.quakeGroup.visible = this.layers.quakes;
    this.hubsGroup.visible = this.layers.hubs;
    this.flightsGroup.visible = this.layers.flights;
    this.weatherGroup.visible = this.layers.weather;
    this.auroraGroup.visible = this.layers.aurora;
    this.satellitesGroup.visible = this.layers.satellites;
  }

  async mount(parentGroup: unknown): Promise<void> {
    this.parentRef = parentGroup as THREE.Group;
    this.root = new THREE.Group();
    this.coreShell = new THREE.Group();
    this.globeShell = new THREE.Group();
    this.gridShell = new THREE.Group();
    this.spectrumShell = new THREE.Group();
    this.orbitalShell = new THREE.Group();
    this.issLayerGroup = new THREE.Group();
    this.hubsGroup = new THREE.Group();
    this.flightsGroup = new THREE.Group();
    this.weatherGroup = new THREE.Group();
    this.auroraGroup = new THREE.Group();
    this.satellitesGroup = new THREE.Group();
    this.quakeGroup = new THREE.Group();
    this.beaconTargets = [];
    this.quakeVisuals = [];
    this.stormVisuals = [];
    this.flightHits = [];
    this.flagshipSats = [];
    this.arcRunners = [];
    this.lastQuakeKey = "";
    this.lastStormKey = "";
    this.lastSunCheck = -100;
    this.lastIssUpdate = -100;
    this.lastFlightUpdate = -100;

    // Load 5 real high-res NASA / Three.js textures (100% offline bundled)
    const loader = new THREE.TextureLoader();
    const [dayTex, specTex, normTex, nightTex, cloudsTex] = await Promise.all([
      loader.loadAsync("./textures/earth_day.jpg"),
      loader.loadAsync("./textures/earth_specular.jpg"),
      loader.loadAsync("./textures/earth_normal.jpg"),
      loader.loadAsync("./textures/earth_lights.png"),
      loader.loadAsync("./textures/earth_clouds.png"),
    ]);
    [dayTex, specTex, normTex, nightTex, cloudsTex].forEach((t) => {
      t.wrapS = THREE.RepeatWrapping;
      t.anisotropy = 4;
    });
    dayTex.colorSpace = THREE.SRGBColorSpace;
    nightTex.colorSpace = THREE.SRGBColorSpace;
    specTex.colorSpace = THREE.NoColorSpace;
    normTex.colorSpace = THREE.NoColorSpace;
    cloudsTex.colorSpace = THREE.NoColorSpace;
    this.texturesLoaded = [dayTex, specTex, normTex, nightTex, cloudsTex];

    // Layer 1: Inner thermal core (hidden when assembled so it never bleeds through)
    this.coreMat = new THREE.MeshBasicMaterial({
      color: this.hot.clone(),
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.coreShell.add(
      new THREE.Mesh(new THREE.IcosahedronGeometry(0.54, 2), this.coreMat)
    );
    this.coreWireMat = new THREE.LineBasicMaterial({
      color: this.secondary.clone(),
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
    });
    this.coreShell.add(
      new THREE.LineSegments(
        new THREE.WireframeGeometry(new THREE.IcosahedronGeometry(0.84, 1)),
        this.coreWireMat
      )
    );
    this.coreShell.visible = false;

    // Layer 2: Solid satellite Terminator Earth + drifting clouds + atmosphere halo
    this.earthMat = createTerminatorEarthMaterial(dayTex, specTex, normTex, nightTex);
    this.globeShell.add(
      new THREE.Mesh(new THREE.SphereGeometry(this.GLOBE_R, 96, 64), this.earthMat)
    );

    this.cloudsMat = createEarthCloudsMaterial(cloudsTex);
    this.cloudsMesh = new THREE.Mesh(
      new THREE.SphereGeometry(this.GLOBE_R * 1.016, 64, 48),
      this.cloudsMat
    );
    this.globeShell.add(this.cloudsMesh);

    this.atmoMat = createAtmosphereHaloMaterial();
    this.globeShell.add(
      new THREE.Mesh(new THREE.SphereGeometry(this.GLOBE_R * 1.072, 64, 40), this.atmoMat)
    );

    // Layer 3: Subtle outer grid + geodesic inter-hub arcs + beacons + quakes
    this.gridMat = new THREE.LineBasicMaterial({
      color: this.primary.clone(),
      transparent: true,
      opacity: 0.08,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const gridR = this.GLOBE_R * 1.032;
    const gridPts: THREE.Vector3[] = [];
    for (let lat = -60; lat <= 60; lat += 30) {
      for (let lon = -180; lon < 180; lon += 6) {
        const a = latLonToSphereVec(lat, lon, gridR);
        const b = latLonToSphereVec(lat, lon + 6, gridR);
        gridPts.push(new THREE.Vector3(a.x, a.y, a.z), new THREE.Vector3(b.x, b.y, b.z));
      }
    }
    this.gridShell.add(
      new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(gridPts), this.gridMat)
    );

    // 8 Curved geodesic telemetry arcs connecting major hubs
    const arcLineMat = new THREE.LineBasicMaterial({
      color: this.secondary.clone(),
      transparent: true,
      opacity: 0.42,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const arcDotMat = new THREE.MeshBasicMaterial({
      color: this.hot.clone(),
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
    });
    this.arcLineMat = arcLineMat;
    this.arcDotMat = arcDotMat;
    HUB_LINKS.forEach(([ia, ib], idx) => {
      const a = HUB_BEACONS[ia];
      const b = HUB_BEACONS[ib];
      const va = latLonToSphereVec(a.lat, a.lon, this.GLOBE_R * 1.02);
      const vb = latLonToSphereVec(b.lat, b.lon, this.GLOBE_R * 1.02);
      const pA = new THREE.Vector3(va.x, va.y, va.z);
      const pB = new THREE.Vector3(vb.x, vb.y, vb.z);
      const dist = pA.distanceTo(pB);
      const mid = pA.clone().add(pB).multiplyScalar(0.5).normalize();
      mid.multiplyScalar(this.GLOBE_R + 0.16 + dist * 0.16);
      const curve = new THREE.QuadraticBezierCurve3(pA, mid, pB);
      const pts = curve.getPoints(36);
      this.hubsGroup.add(
        new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), arcLineMat)
      );
      const dot = new THREE.Mesh(new THREE.SphereGeometry(0.022, 8, 8), arcDotMat);
      this.hubsGroup.add(dot);
      this.arcRunners.push({
        curve,
        dot,
        speed: 0.18 + (idx % 3) * 0.06,
        offset: idx * 0.37,
      });
    });

    // 8 Tactical hub beacons with generous pick hit-spheres
    const hitMat = new THREE.MeshBasicMaterial({ visible: false });
    for (const beacon of HUB_BEACONS) {
      const p = latLonToSphereVec(beacon.lat, beacon.lon, this.GLOBE_R * 1.02);
      const pos = new THREE.Vector3(p.x, p.y, p.z);
      const normal = pos.clone().normalize();

      const pinMat = new THREE.MeshBasicMaterial({
        color: this.hot.clone(),
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
      });
      const pin = new THREE.Mesh(new THREE.OctahedronGeometry(0.044, 0), pinMat);
      const tipPos = pos.clone().addScaledVector(normal, 0.075);
      pin.position.copy(tipPos);
      pin.lookAt(pos.clone().addScaledVector(normal, 0.6));
      this.hubsGroup.add(pin);

      const stalk = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints([pos, tipPos]),
        this.arcLineMat
      );
      this.hubsGroup.add(stalk);

      const ringMat = new THREE.MeshBasicMaterial({
        color: this.primary.clone(),
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.78,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.036, 0.056, 24), ringMat);
      ring.position.copy(pos);
      ring.lookAt(pos.clone().addScaledVector(normal, 1));
      this.hubsGroup.add(ring);

      const hitMesh = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 8), hitMat);
      hitMesh.position.copy(tipPos);
      this.hubsGroup.add(hitMesh);

      this.beaconTargets.push({
        hitMesh,
        pinMat,
        ringMat,
        beacon,
        localPos: tipPos,
      });
    }

    this.gridShell.add(this.hubsGroup);
    this.gridShell.add(this.quakeGroup);
    this.gridShell.add(this.flightsGroup);
    this.gridShell.add(this.weatherGroup);

    // Extra Layer A: Aurora Curtains (inside globeShell, geomagnetic dipole axes)
    this.auroraNorthMat = createAuroraCurtainMaterial();
    this.auroraSouthMat = createAuroraCurtainMaterial();
    const auroraGeom = new THREE.CylinderGeometry(0.68, 0.56, 0.36, 96, 1, true);
    const northAxisP = latLonToSphereVec(80.7, -72.7, 1);
    const northAxis = new THREE.Vector3(northAxisP.x, northAxisP.y, northAxisP.z).normalize();
    const southAxis = northAxis.clone().negate();

    this.auroraNorthMesh = new THREE.Mesh(auroraGeom, this.auroraNorthMat);
    this.auroraNorthMesh.position.copy(northAxis).multiplyScalar(this.GLOBE_R * 1.01);
    this.auroraNorthMesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), northAxis);
    this.auroraGroup.add(this.auroraNorthMesh);

    this.auroraSouthMesh = new THREE.Mesh(auroraGeom.clone(), this.auroraSouthMat);
    this.auroraSouthMesh.position.copy(southAxis).multiplyScalar(this.GLOBE_R * 1.01);
    this.auroraSouthMesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), southAxis);
    this.auroraGroup.add(this.auroraSouthMesh);

    this.auroraNorthPos.copy(northAxis).multiplyScalar(this.GLOBE_R * 1.12);
    this.auroraSouthPos.copy(southAxis).multiplyScalar(this.GLOBE_R * 1.12);
    this.auroraNorthHit = new THREE.Mesh(new THREE.SphereGeometry(0.32, 8, 8), hitMat);
    this.auroraNorthHit.position.copy(this.auroraNorthPos);
    this.auroraSouthHit = new THREE.Mesh(new THREE.SphereGeometry(0.32, 8, 8), hitMat);
    this.auroraSouthHit.position.copy(this.auroraSouthPos);
    this.auroraGroup.add(this.auroraNorthHit, this.auroraSouthHit);
    this.globeShell.add(this.auroraGroup);

    // Extra Layer B: Flights (1 InstancedMesh draw call for up to 80 aircraft)
    const planeGeom = new THREE.ConeGeometry(0.022, 0.075, 4);
    const planeMat = new THREE.MeshBasicMaterial({
      color: 0xfde047,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
    });
    this.flightsMesh = new THREE.InstancedMesh(planeGeom, planeMat, this.MAX_FLIGHTS);
    this.flightsMesh.count = 0;
    this.flightsGroup.add(this.flightsMesh);

    // Pre-allocate 12 invisible hit-spheres for clickable flights
    for (let i = 0; i < 12; i++) {
      const hm = new THREE.Mesh(new THREE.SphereGeometry(0.09, 6, 6), hitMat);
      this.flightsGroup.add(hm);
      this.flightHits.push({
        flight: {
          id: "",
          callsign: "",
          country: "",
          lat: 0,
          lon: 0,
          altM: 10000,
          velKmh: 850,
          headingDeg: 0,
          mode: "sim",
        },
        hitMesh: hm,
        localPos: new THREE.Vector3(),
      });
    }

    // Layer 4: Sleek equatorial 128-bar 3D audio spectrum ring
    this.spectrumMat = new THREE.MeshBasicMaterial({
      color: this.primary.clone(),
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const barGeom = new THREE.BoxGeometry(0.015, 1, 0.015);
    this.spectrumMesh = new THREE.InstancedMesh(barGeom, this.spectrumMat, 128);
    this.spectrumShell.add(this.spectrumMesh);

    this.eqRailMat = new THREE.LineBasicMaterial({
      color: this.primary.clone(),
      transparent: true,
      opacity: 0.35,
      blending: THREE.AdditiveBlending,
    });
    const eqRingPts: THREE.Vector3[] = [];
    for (let i = 0; i <= 128; i++) {
      const a = (i / 128) * Math.PI * 2;
      eqRingPts.push(new THREE.Vector3(Math.cos(a) * 2.18, 0, Math.sin(a) * 2.18));
    }
    this.spectrumShell.add(
      new THREE.Line(new THREE.BufferGeometry().setFromPoints(eqRingPts), this.eqRailMat)
    );

    // Layer 5: Orbital shell (ISS + scan cone + trail arc + inclined orbital rail)
    this.issMat = new THREE.MeshBasicMaterial({
      color: this.hot.clone(),
      transparent: true,
      opacity: 1,
      blending: THREE.AdditiveBlending,
    });
    const issBody = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.032, 0.032), this.issMat);
    this.issSolarMat = new THREE.MeshBasicMaterial({
      color: this.secondary.clone(),
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
    });
    const issSolarL = new THREE.Mesh(new THREE.PlaneGeometry(0.14, 0.048), this.issSolarMat);
    issSolarL.position.set(0, 0, 0.056);
    const issSolarR = issSolarL.clone();
    issSolarR.position.set(0, 0, -0.056);

    const coneGeom = new THREE.ConeGeometry(0.22, 0.44, 18, 1, true);
    coneGeom.translate(0, -0.22, 0);
    this.issConeMat = new THREE.MeshBasicMaterial({
      color: this.primary.clone(),
      transparent: true,
      opacity: 0.22,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const scanCone = new THREE.Mesh(coneGeom, this.issConeMat);
    this.issHitMesh = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 8), hitMat);
    this.issGroup = new THREE.Group();
    this.issGroup.add(issBody, issSolarL, issSolarR, scanCone, this.issHitMesh);
    this.issLayerGroup.add(this.issGroup);

    this.issTrailMat = new THREE.LineBasicMaterial({
      color: this.secondary.clone(),
      transparent: true,
      opacity: 0.82,
      blending: THREE.AdditiveBlending,
    });
    this.issTrailLine = new THREE.Line(new THREE.BufferGeometry(), this.issTrailMat);
    this.issLayerGroup.add(this.issTrailLine);
    this.orbitalShell.add(this.issLayerGroup);

    // Extra Layer C: Satellite Constellation (1 InstancedMesh draw call for 180 sats)
    const satCount = this.extraGetters ? this.extraGetters.getSatellites().length : 180;
    const satGeom = new THREE.OctahedronGeometry(0.022, 0);
    const satMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
    });
    this.satMesh = new THREE.InstancedMesh(satGeom, satMat, satCount);
    this.lastSatCount = satCount;
    this.satellitesGroup.add(this.satMesh);

    // 3 faint orbital shell guide rings (LEO / Polar / MEO)
    const makeGuideRing = (r: number, rx: number, ry: number, colorHex: number, opacity: number) => {
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= 96; i++) {
        const a = (i / 96) * Math.PI * 2;
        pts.push(new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r));
      }
      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(pts),
        new THREE.LineBasicMaterial({
          color: colorHex,
          transparent: true,
          opacity,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      );
      line.rotation.set(rx, ry, 0);
      return line;
    };
    this.satellitesGroup.add(makeGuideRing(this.GLOBE_R * 1.2, 0.92, 0.25, 0x00f0c8, 0.14));
    this.satellitesGroup.add(makeGuideRing(this.GLOBE_R * 1.28, 1.48, 0.7, 0x38bdf8, 0.12));
    this.satellitesGroup.add(makeGuideRing(this.GLOBE_R * 1.54, 0.96, -0.5, 0xfbbf24, 0.12));

    // Pre-allocate hit-spheres for the 4 flagship satellites
    if (this.extraGetters) {
      const flagships = this.extraGetters.getSatellites().filter((s) => s.flagship);
      for (const sat of flagships) {
        const hm = new THREE.Mesh(new THREE.SphereGeometry(0.11, 6, 6), hitMat);
        this.satellitesGroup.add(hm);
        this.flagshipSats.push({
          sat,
          hitMesh: hm,
          localPos: new THREE.Vector3(),
          lat: 0,
          lon: 0,
        });
      }
    }
    this.orbitalShell.add(this.satellitesGroup);

    const orbRingPts: THREE.Vector3[] = [];
    for (let i = 0; i <= 128; i++) {
      const a = (i / 128) * Math.PI * 2;
      orbRingPts.push(new THREE.Vector3(Math.cos(a) * 2.58, 0, Math.sin(a) * 2.58));
    }
    this.orbRingMat = new THREE.LineBasicMaterial({
      color: this.secondary.clone(),
      transparent: true,
      opacity: 0.2,
      blending: THREE.AdditiveBlending,
    });
    const orbRing = new THREE.Line(new THREE.BufferGeometry().setFromPoints(orbRingPts), this.orbRingMat);
    orbRing.rotation.set(0.55, 0.2, 0.35);
    this.orbitalShell.add(orbRing);

    this.root.add(
      this.coreShell,
      this.globeShell,
      this.gridShell,
      this.spectrumShell,
      this.orbitalShell
    );

    this.parentRef.add(this.root);
    this.applyLayerVisibility();
    this.syncQuakes(this.getQuakes());
    this.updateIssVisual(this.getIssTelemetry());
    this.updateSolarDir();
    if (this.extraGetters) {
      this.syncStorms(this.extraGetters.getStorms());
      this.updateFlightsVisual(Date.now());
      this.updateSatellitesVisual(performance.now() / 1000);
      this.latestAurora = this.extraGetters.getAurora();
    }
  }

  private buildHubPickResult(beacon: HubBeacon): PickResult {
    const nowUtc = new Date();
    const localMs = nowUtc.getTime() + beacon.utcOffset * 3600 * 1000;
    const localTime = new Date(localMs).toISOString().slice(11, 19);
    const passMin = Math.max(
      4,
      Math.round((Math.abs(beacon.lat * 1.7 + nowUtc.getUTCMinutes()) % 88) + 4)
    );
    return {
      id: beacon.id,
      tag: beacon.tag,
      title: beacon.title,
      coords: `${Math.abs(beacon.lat).toFixed(2)}°${beacon.lat >= 0 ? "N" : "S"} / ${Math.abs(beacon.lon).toFixed(2)}°${beacon.lon >= 0 ? "E" : "W"}`,
      body: beacon.role,
      meta: `LOCAL ${localTime} · ISS PASS T-${passMin}M · ${beacon.status}`,
    };
  }

  private buildQuakePickResult(q: QuakeEvent): PickResult {
    const ageMin = q.timeMs > 0 ? Math.max(1, Math.round((Date.now() - q.timeMs) / 60000)) : 0;
    const ageLabel =
      ageMin > 0
        ? ageMin >= 60
          ? `${(ageMin / 60).toFixed(1)}h AGO`
          : `${ageMin}m AGO`
        : "SIMULATION";
    return {
      id: `quake-${q.id}`,
      tag: `SEISMIC M${q.mag.toFixed(1)}`,
      title: q.place,
      coords: `${Math.abs(q.lat).toFixed(2)}°${q.lat >= 0 ? "N" : "S"} / ${Math.abs(q.lon).toFixed(2)}°${q.lon >= 0 ? "E" : "W"}`,
      body: `实时监测到 ${q.mag.toFixed(1)} 级地震事件，震源深度 ${q.depthKm.toFixed(1)} km。点击地球列表或事件标签可自动聚焦至震中。`,
      meta: `DEPTH ${q.depthKm.toFixed(1)} KM · ${ageLabel}`,
    };
  }

  private buildIssPickResult(tel: IssTelemetry): PickResult {
    return {
      id: "iss-orbital",
      tag: tel.mode === "live" ? "ISS · LIVE" : "ISS · SIM",
      title: "国际空间站 (ZARYA)",
      coords: `${Math.abs(tel.lat).toFixed(2)}°${tel.lat >= 0 ? "N" : "S"} / ${Math.abs(tel.lon).toFixed(2)}°${tel.lon >= 0 ? "E" : "W"}`,
      body: "低地球轨道实时空间实验室，当前正以约 7.66 km/s 速度绕行地球并实时投影轨道尾弧与覆盖扫描锥。",
      meta: `ALT ${Math.round(tel.altKm)} KM · VEL ${Math.round(tel.velKmh)} KM/H`,
    };
  }

  private buildStormPickResult(s: WeatherStormEvent): PickResult {
    return {
      id: s.id,
      tag: s.mode === "live" ? "STORM · LIVE" : "STORM · SIM",
      title: s.name,
      coords: `${Math.abs(s.lat).toFixed(1)}°${s.lat >= 0 ? "N" : "S"} / ${Math.abs(s.lon).toFixed(1)}°${s.lon >= 0 ? "E" : "W"}`,
      body: `${s.category}，中心最大持续风速约 ${s.windKmh} km/h，${s.hemisphere === "N" ? "北半球逆时针" : "南半球顺时针"}螺旋气旋结构实时旋转。`,
      meta: `WIND ${s.windKmh} KM/H · TRACK ${s.track.length} PTS`,
    };
  }

  private buildFlightPickResult(f: FlightEvent): PickResult {
    return {
      id: f.id,
      tag: f.mode === "live" ? "FLIGHT · LIVE" : "FLIGHT · SIM",
      title: `${f.callsign}${f.route ? ` · ${f.route}` : ""}`,
      coords: `${Math.abs(f.lat).toFixed(2)}°${f.lat >= 0 ? "N" : "S"} / ${Math.abs(f.lon).toFixed(2)}°${f.lon >= 0 ? "E" : "W"}`,
      body: `实时空域追踪航班（${f.country}），当前航向 ${Math.round(f.headingDeg)}°，巡航高度 ${(f.altM / 1000).toFixed(1)} km。`,
      meta: `ALT ${Math.round(f.altM)} M · SPD ${Math.round(f.velKmh)} KM/H`,
    };
  }

  private buildAuroraPickResult(pole: "N" | "S", tel: AuroraTelemetry): PickResult {
    const lat = pole === "N" ? 72 : -72;
    const lon = pole === "N" ? -72.7 : 107.3;
    return {
      id: `aurora-${pole}`,
      tag: tel.mode === "live" ? `AURORA Kp${tel.kp.toFixed(1)}` : "AURORA · SIM",
      title: pole === "N" ? "北极光卵 (AURORA BOREALIS)" : "南极光卵 (AURORA AUSTRALIS)",
      coords: `${Math.abs(lat)}°${pole} / ${Math.abs(lon).toFixed(1)}°${lon >= 0 ? "E" : "W"}`,
      body: `NOAA 地磁 Kp 指数当前为 ${tel.kp.toFixed(1)}（${tel.scale}），绿-青-紫极光帘幕随太阳风能量实时扩张脉动。`,
      meta: `SCALE ${tel.scale} · ${tel.updatedAt}`,
    };
  }

  private buildSatPickResult(fs: FlagshipSatVisual): PickResult {
    return {
      id: fs.sat.id,
      tag: fs.sat.group.toUpperCase(),
      title: fs.sat.name,
      coords: `${Math.abs(fs.lat).toFixed(1)}°${fs.lat >= 0 ? "N" : "S"} / ${Math.abs(fs.lon).toFixed(1)}°${fs.lon >= 0 ? "E" : "W"}`,
      body: `轨道倾角 ${fs.sat.incDeg.toFixed(1)}°，标称轨道高度 ${fs.sat.altKm.toLocaleString()} km，实时参与多壳层星座轨道推演。`,
      meta: `PERIOD ${(fs.sat.periodSec / 60).toFixed(1)} MIN · ALT ${fs.sat.altKm} KM`,
    };
  }

  private syncStorms(storms: WeatherStormEvent[]): void {
    const key = storms.map((s) => `${s.id}:${s.lat.toFixed(1)},${s.lon.toFixed(1)}`).join("|");
    if (key === this.lastStormKey) return;
    this.lastStormKey = key;

    while (this.weatherGroup.children.length > 0) {
      const obj = this.weatherGroup.children[0];
      obj.traverse((child) => {
        if ((child as THREE.Mesh).geometry) (child as THREE.Mesh).geometry.dispose();
        const mat = (child as THREE.Mesh).material;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else mat?.dispose();
      });
      this.weatherGroup.remove(obj);
    }
    this.stormVisuals = [];

    const hitMat = new THREE.MeshBasicMaterial({ visible: false });
    const stormR = this.GLOBE_R * 1.045;

    for (const storm of storms.slice(0, 12)) {
      const p = latLonToSphereVec(storm.lat, storm.lon, stormR);
      const pos = new THREE.Vector3(p.x, p.y, p.z);
      const normal = pos.clone().normalize();
      const colorHex = storm.windKmh >= 178 ? "#FF6B4A" : "#38BDF8";
      const spinDir = storm.hemisphere === "N" ? 1.0 : -1.0;

      const g = new THREE.Group();
      g.position.copy(pos);
      g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal);

      const discSize = 0.28 + Math.min(0.24, storm.windKmh / 950);
      const vortexMat = createCycloneVortexMaterial(colorHex, spinDir);
      const disc = new THREE.Mesh(new THREE.PlaneGeometry(discSize, discSize), vortexMat);
      g.add(disc);

      // Calm eye center pin
      const eyeDot = new THREE.Mesh(
        new THREE.SphereGeometry(0.014, 8, 8),
        new THREE.MeshBasicMaterial({ color: 0xe0f2fe, blending: THREE.AdditiveBlending })
      );
      g.add(eyeDot);

      const hitMesh = new THREE.Mesh(new THREE.SphereGeometry(discSize * 0.42, 8, 8), hitMat);
      g.add(hitMesh);

      this.weatherGroup.add(g);

      // Storm track line along surface
      if (storm.track.length > 1) {
        const trackPts = storm.track.map((pt) => {
          const tp = latLonToSphereVec(pt.lat, pt.lon, this.GLOBE_R * 1.036);
          return new THREE.Vector3(tp.x, tp.y, tp.z);
        });
        const trackLine = new THREE.Line(
          new THREE.BufferGeometry().setFromPoints(trackPts),
          new THREE.LineBasicMaterial({
            color: colorHex,
            transparent: true,
            opacity: 0.65,
            blending: THREE.AdditiveBlending,
          })
        );
        this.weatherGroup.add(trackLine);
      }

      this.stormVisuals.push({
        group: g,
        vortexMat,
        hitMesh,
        storm,
        localPos: pos.clone(),
        pickResult: this.buildStormPickResult(storm),
      });
    }
  }

  private updateFlightsVisual(nowMs: number): void {
    if (!this.flightsMesh || !this.extraGetters) return;
    const flights = this.extraGetters.getFlights(nowMs).slice(0, this.MAX_FLIGHTS);
    this.latestFlights = flights;
    const flightR = this.GLOBE_R * 1.04;
    const stepDeg = 0.6;

    for (let i = 0; i < flights.length; i++) {
      const f = flights[i];
      const p = latLonToSphereVec(f.lat, f.lon, flightR);
      this.tmpPos.set(p.x, p.y, p.z);
      this.tmpUp.copy(this.tmpPos).normalize();

      const hRad = (f.headingDeg * Math.PI) / 180;
      const dLat = Math.cos(hRad) * stepDeg;
      const cosLat = Math.max(0.2, Math.cos((f.lat * Math.PI) / 180));
      const dLon = (Math.sin(hRad) * stepDeg) / cosLat;
      const pa = latLonToSphereVec(
        Math.max(-85, Math.min(85, f.lat + dLat)),
        f.lon + dLon,
        flightR
      );
      this.tmpAhead.set(pa.x, pa.y, pa.z);
      this.tmpFwd.subVectors(this.tmpAhead, this.tmpPos);
      this.tmpFwd.addScaledVector(this.tmpUp, -this.tmpFwd.dot(this.tmpUp));
      if (this.tmpFwd.lengthSq() < 1e-6) this.tmpFwd.set(0, 1, 0);
      this.tmpFwd.normalize();
      this.tmpRight.crossVectors(this.tmpFwd, this.tmpUp).normalize();

      this.basisMat.makeBasis(this.tmpRight, this.tmpFwd, this.tmpUp);
      this.basisMat.setPosition(this.tmpPos);
      this.flightsMesh.setMatrixAt(i, this.basisMat);

      if (i < this.flightHits.length) {
        this.flightHits[i].flight = f;
        this.flightHits[i].localPos.copy(this.tmpPos);
        this.flightHits[i].hitMesh.position.copy(this.tmpPos);
      }
    }
    this.flightsMesh.count = flights.length;
    this.flightsMesh.instanceMatrix.needsUpdate = true;
  }

  private updateSatellitesVisual(timeSec: number): void {
    if (!this.satMesh || !this.extraGetters) return;
    const sats = this.extraGetters.getSatellites();
    const count = Math.min(sats.length, this.lastSatCount);
    const cStarlink = new THREE.Color("#00F0C8");
    const cWeather = new THREE.Color("#38BDF8");
    const cNav = new THREE.Color("#FBBF24");
    const cStation = new THREE.Color("#FFF2CC");
    let flagIdx = 0;

    for (let i = 0; i < count; i++) {
      const sat = sats[i];
      const prop = propagateSatellite(sat, timeSec);
      const p = latLonToSphereVec(prop.lat, prop.lon, this.GLOBE_R * prop.radiusMul);
      this.tmpPos.set(p.x, p.y, p.z);
      const s = sat.flagship ? 1.85 : sat.group === "nav" ? 1.15 : 0.85;
      this.tmpScale.setScalar(s);
      this.dummy.position.copy(this.tmpPos);
      this.dummy.rotation.set(timeSec * 0.8 + i, timeSec * 0.6, 0);
      this.dummy.scale.copy(this.tmpScale);
      this.dummy.updateMatrix();
      this.satMesh.setMatrixAt(i, this.dummy.matrix);

      const col =
        sat.group === "station"
          ? cStation
          : sat.group === "weather"
            ? cWeather
            : sat.group === "nav"
              ? cNav
              : cStarlink;
      this.satMesh.setColorAt(i, col);

      if (sat.flagship && flagIdx < this.flagshipSats.length) {
        const fs = this.flagshipSats[flagIdx++];
        fs.sat = sat;
        fs.lat = prop.lat;
        fs.lon = prop.lon;
        fs.localPos.copy(this.tmpPos);
        fs.hitMesh.position.copy(this.tmpPos);
      }
    }
    this.satMesh.count = count;
    this.satMesh.instanceMatrix.needsUpdate = true;
    if (this.satMesh.instanceColor) this.satMesh.instanceColor.needsUpdate = true;
  }

  private updateSolarDir(): void {
    const sun = computeSolarTerminator(new Date());
    const v = new THREE.Vector3(sun.dir.x, sun.dir.y, sun.dir.z).normalize();
    if (this.earthMat) this.earthMat.uniforms.uSunDir.value.copy(v);
    if (this.cloudsMat) this.cloudsMat.uniforms.uSunDir.value.copy(v);
    if (this.atmoMat) this.atmoMat.uniforms.uSunDir.value.copy(v);
  }

  private syncQuakes(quakes: QuakeEvent[]): void {
    const key = quakes.slice(0, 18).map((q) => `${q.id}:${q.mag}`).join("|");
    if (key === this.lastQuakeKey) return;
    this.lastQuakeKey = key;

    while (this.quakeGroup.children.length > 0) {
      const obj = this.quakeGroup.children[0];
      obj.traverse((child) => {
        if ((child as THREE.Mesh).geometry) (child as THREE.Mesh).geometry.dispose();
        const mat = (child as THREE.Mesh).material;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else mat?.dispose();
      });
      this.quakeGroup.remove(obj);
    }
    this.quakeVisuals = [];

    const hitMat = new THREE.MeshBasicMaterial({ visible: false });

    quakes.slice(0, 18).forEach((q, i) => {
      const p = latLonToSphereVec(q.lat, q.lon, this.GLOBE_R * 1.022);
      const pos = new THREE.Vector3(p.x, p.y, p.z);
      const normal = pos.clone().normalize();
      const isMajor = q.mag >= 5.0;
      const color = isMajor ? 0xff3b4e : 0xffb000;

      const g = new THREE.Group();
      g.position.copy(pos);
      g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), normal);

      // Glowing epicenter core dot
      const dot = new THREE.Mesh(
        new THREE.SphereGeometry(isMajor ? 0.032 : 0.024, 10, 10),
        new THREE.MeshBasicMaterial({
          color,
          transparent: true,
          opacity: 1,
          blending: THREE.AdditiveBlending,
        })
      );
      g.add(dot);

      // Vertical seismic spike proportional to magnitude (unmistakably visible in 3D)
      const spikeH = Math.max(0.1, (q.mag - 2.0) * 0.11);
      const spike = new THREE.Mesh(
        new THREE.CylinderGeometry(0.004, isMajor ? 0.018 : 0.012, spikeH, 8),
        new THREE.MeshBasicMaterial({
          color,
          transparent: true,
          opacity: 0.9,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      );
      spike.position.y = spikeH / 2;
      g.add(spike);

      // Dual concentric expanding shockwave rings
      const makeRing = () => {
        const m = new THREE.Mesh(
          new THREE.RingGeometry(0.04, 0.068, 28),
          new THREE.MeshBasicMaterial({
            color,
            side: THREE.DoubleSide,
            transparent: true,
            opacity: 0.9,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          })
        );
        m.rotation.x = -Math.PI / 2;
        return m;
      };
      const ringA = makeRing();
      const ringB = makeRing();
      g.add(ringA, ringB);

      // Invisible generous hit-sphere for easy clicking & POINT dwell
      const hitMesh = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 8), hitMat);
      hitMesh.position.y = spikeH * 0.5;
      g.add(hitMesh);

      this.quakeGroup.add(g);
      this.quakeVisuals.push({
        group: g,
        ringA,
        ringB,
        hitMesh,
        phase: i * 0.41,
        event: q,
        localPos: pos.clone().addScaledVector(normal, spikeH),
        pickResult: this.buildQuakePickResult(q),
      });
    });
  }

  private updateIssVisual(tel: IssTelemetry): void {
    this.latestIss = tel;
    const r = this.GLOBE_R + 0.44;
    const p = latLonToSphereVec(tel.lat, tel.lon, r);
    const pos = new THREE.Vector3(p.x, p.y, p.z);
    this.issGroup.position.copy(pos);
    const up = pos.clone().normalize();
    this.issGroup.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), up);

    if (this.issTrailLine && tel.trail.length > 1) {
      const pts = tel.trail.map((pt) => {
        const v = latLonToSphereVec(pt.lat, pt.lon, r);
        return new THREE.Vector3(v.x, v.y, v.z);
      });
      this.issTrailLine.geometry.dispose();
      this.issTrailLine.geometry = new THREE.BufferGeometry().setFromPoints(pts);
    }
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

    if (this.earthMat) {
      this.earthMat.uniforms.uTime.value = time;
      this.earthMat.uniforms.uMid.value = audio.mid;
      this.earthMat.uniforms.uBass.value = audio.bass;
      this.earthMat.uniforms.uExplode.value = explode;
      this.earthMat.uniforms.uPrimaryColor.value.copy(this.primary);
      this.earthMat.uniforms.uSecondaryColor.value.copy(this.secondary);
      this.earthMat.uniforms.uHotColor.value.copy(this.hot);
    }
    if (this.cloudsMat) {
      this.cloudsMat.uniforms.uPrimaryColor.value.copy(this.primary);
      this.cloudsMat.uniforms.uExplode.value = explode;
    }
    if (this.cloudsMesh) {
      this.cloudsMesh.rotation.y += dt * 0.018;
    }
    if (this.atmoMat) {
      this.atmoMat.uniforms.uPrimaryColor.value.copy(this.primary);
      this.atmoMat.uniforms.uSecondaryColor.value.copy(this.secondary);
      this.atmoMat.uniforms.uBass.value = audio.bass;
    }

    // Core shell only reveals when exploding (zero gray bleed when assembled)
    const coreAlpha = Math.max(0, Math.min(1, (explode - 0.04) / 0.32));
    this.coreShell.visible = coreAlpha > 0.01;
    if (this.coreMat) {
      this.coreMat.color.copy(this.hot);
      this.coreMat.opacity = coreAlpha * 0.72;
    }
    if (this.coreWireMat) {
      this.coreWireMat.color.copy(this.secondary);
      this.coreWireMat.opacity = coreAlpha * 0.58;
    }

    if (this.gridMat) {
      this.gridMat.color.copy(this.primary);
      this.gridMat.opacity = 0.06 + explode * 0.22;
    }
    if (this.arcLineMat) this.arcLineMat.color.copy(this.secondary);
    if (this.arcDotMat) this.arcDotMat.color.copy(this.hot);
    if (this.spectrumMat) this.spectrumMat.color.copy(this.primary);
    if (this.eqRailMat) this.eqRailMat.color.copy(this.primary);
    if (this.issMat) this.issMat.color.copy(this.hot);
    if (this.issSolarMat) this.issSolarMat.color.copy(this.secondary);
    if (this.issConeMat) this.issConeMat.color.copy(this.primary);
    if (this.issTrailMat) this.issTrailMat.color.copy(this.secondary);
    if (this.orbRingMat) this.orbRingMat.color.copy(this.secondary);
    this.beaconTargets.forEach((b) => {
      b.pinMat.color.copy(this.hot);
      b.ringMat.color.copy(this.primary);
    });

    // Traveling energy pulses along inter-hub geodesic arcs (skip when hidden)
    if (this.layers.hubs) {
      for (const runner of this.arcRunners) {
        const t = (time * runner.speed + runner.offset) % 1;
        runner.curve.getPoint(t, runner.dot.position);
      }
    }

    // 5-layer concentric explosion separation
    const e = explode;
    this.coreShell.scale.setScalar(1 + e * 0.22 + audio.bass * 0.2 + audio.kick * 0.14);
    this.coreShell.rotation.y += dt * (0.45 + audio.bass * 1.1);
    this.coreShell.rotation.x += dt * 0.22;

    this.globeShell.scale.setScalar(1 - e * 0.16 + audio.subBass * 0.025);
    this.gridShell.scale.setScalar(1 + e * 0.34);
    this.spectrumShell.scale.setScalar(1 + e * 0.42);
    this.spectrumShell.position.y = e * -0.58;
    this.orbitalShell.scale.setScalar(1 + e * 0.56);
    this.orbitalShell.position.y = e * 0.48;

    // Equatorial 128-bar audio spectrum animation
    if (this.spectrumMesh) {
      const rBase = 2.18;
      for (let i = 0; i < 128; i++) {
        const ang = (i / 128) * Math.PI * 2;
        const specVal = audio.spectrum[i] ?? 0;
        const idleWave = 0.055 + Math.sin(time * 2.4 + i * 0.22) * 0.032;
        const h = Math.max(0.035, idleWave + specVal * 0.92);
        this.dummy.position.set(Math.cos(ang) * rBase, 0, Math.sin(ang) * rBase);
        this.dummy.rotation.set(0, -ang, 0);
        this.dummy.scale.set(1, h, 1);
        this.dummy.updateMatrix();
        this.spectrumMesh.setMatrixAt(i, this.dummy.matrix);
      }
      this.spectrumMesh.instanceMatrix.needsUpdate = true;
      this.spectrumShell.rotation.y += dt * (0.06 + audio.mid * 0.2);
    }

    // Dual concentric earthquake shockwave pulsing (skip when hidden)
    if (this.layers.quakes) {
      for (const qv of this.quakeVisuals) {
        const magBoost = 1.4 + qv.event.mag * 0.48;
        const tA = (time * 0.65 + qv.phase) % 1;
        const tB = (time * 0.65 + qv.phase + 0.5) % 1;
        qv.ringA.scale.setScalar(0.4 + tA * magBoost);
        (qv.ringA.material as THREE.MeshBasicMaterial).opacity = (1 - tA) * 0.92;
        qv.ringB.scale.setScalar(0.4 + tB * magBoost);
        (qv.ringB.material as THREE.MeshBasicMaterial).opacity = (1 - tB) * 0.68;
      }
    }

    // Optional Layer: Aurora Curtains
    if (this.layers.aurora) {
      if (this.extraGetters) this.latestAurora = this.extraGetters.getAurora();
      const kp = this.latestAurora.kp;
      const ovalScale = 0.92 + Math.min(0.26, kp * 0.025);
      if (this.auroraNorthMesh) this.auroraNorthMesh.scale.set(ovalScale, 1 + kp * 0.04, ovalScale);
      if (this.auroraSouthMesh) this.auroraSouthMesh.scale.set(ovalScale, 1 + kp * 0.04, ovalScale);
      [this.auroraNorthMat, this.auroraSouthMat].forEach((m) => {
        if (!m) return;
        m.uniforms.uTime.value = time;
        m.uniforms.uKp.value = kp;
        m.uniforms.uHigh.value = audio.high;
        m.uniforms.uExplode.value = explode;
      });
    }

    // Optional Layer: Weather / Typhoons
    if (this.layers.weather) {
      if (this.extraGetters) this.syncStorms(this.extraGetters.getStorms());
      for (const sv of this.stormVisuals) {
        sv.vortexMat.uniforms.uTime.value = time;
      }
    }

    // Optional Layer: Live Flights (smoothly updated at ~4 Hz)
    if (this.layers.flights && time - this.lastFlightUpdate > 0.25) {
      this.lastFlightUpdate = time;
      this.updateFlightsVisual(Date.now());
    }

    // Optional Layer: 180-Sat Multi-Shell Constellation
    if (this.layers.satellites) {
      this.updateSatellitesVisual(time);
    }

    if (time - this.lastSunCheck > 15) {
      this.lastSunCheck = time;
      this.updateSolarDir();
    }
    if (time - this.lastIssUpdate > 1.0) {
      this.lastIssUpdate = time;
      if (this.layers.iss) this.updateIssVisual(this.getIssTelemetry());
      if (this.layers.quakes) this.syncQuakes(this.getQuakes());
    }
  }

  /**
   * Projects front-hemisphere events (ISS, top 5 earthquakes, hub beacons)
   * into 2D screen coordinates for crisp floating callout badges.
   */
  getScreenMarkers(width: number, height: number): EarthScreenMarker[] {
    if (!this.parentRef) return [];
    this.root.updateWorldMatrix(true, true);

    const globeCenter = new THREE.Vector3();
    this.root.getWorldPosition(globeCenter);
    const camPos = this.cameraRef.position;
    const toCam = new THREE.Vector3();
    const worldPos = new THREE.Vector3();
    const normal = new THREE.Vector3();
    const proj = new THREE.Vector3();
    const out: EarthScreenMarker[] = [];

    const tryPush = (
      localPos: THREE.Vector3,
      objSpace: THREE.Object3D,
      dotMin: number,
      build: (sx: number, sy: number) => EarthScreenMarker
    ) => {
      worldPos.copy(localPos).applyMatrix4(this.root.matrixWorld);
      if (objSpace !== this.root) {
        worldPos.copy(localPos).applyMatrix4(objSpace.matrixWorld);
      }
      normal.copy(worldPos).sub(globeCenter).normalize();
      toCam.copy(camPos).sub(worldPos).normalize();
      if (normal.dot(toCam) < dotMin) return;

      proj.copy(worldPos).project(this.cameraRef);
      if (proj.z < -1 || proj.z > 1) return;
      const sx = (proj.x * 0.5 + 0.5) * width;
      const sy = (-proj.y * 0.5 + 0.5) * height;
      if (sx < 40 || sx > width - 40 || sy < 56 || sy > height - 80) return;
      out.push(build(sx, sy));
    };

    // 1. ISS live marker
    if (this.layers.iss && this.latestIss) {
      const tel = this.latestIss;
      tryPush(this.issGroup.position, this.orbitalShell, -0.05, (sx, sy) => ({
        id: "iss-orbital",
        kind: "iss",
        label: "ISS",
        sublabel: `${Math.round(tel.altKm)}km`,
        x: sx,
        y: sy,
        lat: tel.lat,
        lon: tel.lon,
        pickResult: this.buildIssPickResult(tel),
      }));
    }

    // 2. Active Storms / Typhoons (top 3)
    if (this.layers.weather) {
      for (const sv of this.stormVisuals.slice(0, 3)) {
        const shortName = sv.storm.name.replace(/\s*\(SIM\)\s*/i, "").split(" ").slice(-1)[0];
        tryPush(sv.localPos, this.gridShell, 0.12, (sx, sy) => ({
          id: sv.storm.id,
          kind: "storm",
          label: shortName.slice(0, 10),
          sublabel: `${sv.storm.windKmh}km/h`,
          severity: sv.storm.windKmh >= 178 ? "high" : "med",
          x: sx,
          y: sy,
          lat: sv.storm.lat,
          lon: sv.storm.lon,
          pickResult: sv.pickResult,
        }));
      }
    }

    // 3. Top 4 earthquakes
    if (this.layers.quakes) {
      for (const qv of this.quakeVisuals.slice(0, 4)) {
        const region = (qv.event.place.split(",").pop() ?? "").trim().replace(/\s+region$/i, "");
        tryPush(qv.localPos, this.gridShell, 0.14, (sx, sy) => ({
          id: qv.pickResult.id,
          kind: "quake",
          label: `M${qv.event.mag.toFixed(1)}`,
          sublabel: region.slice(0, 12),
          severity: qv.event.mag >= 5.0 ? "high" : "med",
          x: sx,
          y: sy,
          lat: qv.event.lat,
          lon: qv.event.lon,
          pickResult: qv.pickResult,
        }));
      }
    }

    // 4. Geomagnetic Aurora ovals
    if (this.layers.aurora) {
      tryPush(this.auroraNorthPos, this.globeShell, 0.05, (sx, sy) => ({
        id: "aurora-N",
        kind: "aurora",
        label: `AURORA-N`,
        sublabel: `Kp${this.latestAurora.kp.toFixed(1)}`,
        x: sx,
        y: sy,
        lat: 72,
        lon: -72.7,
        pickResult: this.buildAuroraPickResult("N", this.latestAurora),
      }));
      tryPush(this.auroraSouthPos, this.globeShell, 0.05, (sx, sy) => ({
        id: "aurora-S",
        kind: "aurora",
        label: `AURORA-S`,
        sublabel: `Kp${this.latestAurora.kp.toFixed(1)}`,
        x: sx,
        y: sy,
        lat: -72,
        lon: 107.3,
        pickResult: this.buildAuroraPickResult("S", this.latestAurora),
      }));
    }

    // 5. Flagship satellites (top 2)
    if (this.layers.satellites) {
      for (const fs of this.flagshipSats.slice(0, 2)) {
        tryPush(fs.localPos, this.orbitalShell, 0.1, (sx, sy) => ({
          id: fs.sat.id,
          kind: "sat",
          label: fs.sat.name.split(" ")[0],
          sublabel: `${fs.sat.altKm}km`,
          x: sx,
          y: sy,
          lat: fs.lat,
          lon: fs.lon,
          pickResult: this.buildSatPickResult(fs),
        }));
      }
    }

    // 6. Live flights (top 3)
    if (this.layers.flights) {
      for (let i = 0; i < Math.min(3, this.latestFlights.length, this.flightHits.length); i++) {
        const fh = this.flightHits[i];
        if (!fh.flight.id) continue;
        tryPush(fh.localPos, this.gridShell, 0.18, (sx, sy) => ({
          id: fh.flight.id,
          kind: "flight",
          label: fh.flight.callsign,
          sublabel: fh.flight.route ?? "",
          x: sx,
          y: sy,
          lat: fh.flight.lat,
          lon: fh.flight.lon,
          pickResult: this.buildFlightPickResult(fh.flight),
        }));
      }
    }

    // 7. Front-facing hub beacons
    if (this.layers.hubs) {
      for (const b of this.beaconTargets) {
        tryPush(b.localPos, this.gridShell, 0.25, (sx, sy) => ({
          id: b.beacon.id,
          kind: "hub",
          label: b.beacon.shortName,
          sublabel: "",
          x: sx,
          y: sy,
          lat: b.beacon.lat,
          lon: b.beacon.lon,
          pickResult: this.buildHubPickResult(b.beacon),
        }));
      }
    }

    return out;
  }

  pick(ndcX: number, ndcY: number): PickResult | null {
    this.raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.cameraRef);

    const targets: THREE.Object3D[] = [];
    if (this.layers.iss && this.issHitMesh) targets.push(this.issHitMesh);
    if (this.layers.weather) this.stormVisuals.forEach((s) => targets.push(s.hitMesh));
    if (this.layers.quakes) this.quakeVisuals.forEach((q) => targets.push(q.hitMesh));
    if (this.layers.aurora) {
      if (this.auroraNorthHit) targets.push(this.auroraNorthHit);
      if (this.auroraSouthHit) targets.push(this.auroraSouthHit);
    }
    if (this.layers.satellites) this.flagshipSats.forEach((f) => targets.push(f.hitMesh));
    if (this.layers.flights) {
      for (let i = 0; i < Math.min(this.latestFlights.length, this.flightHits.length); i++) {
        targets.push(this.flightHits[i].hitMesh);
      }
    }
    if (this.layers.hubs) this.beaconTargets.forEach((b) => targets.push(b.hitMesh));

    const hits = this.raycaster.intersectObjects(targets, false);
    if (hits.length === 0) return null;

    const hitObj = hits[0].object;
    if (this.layers.iss && hitObj === this.issHitMesh && this.latestIss) {
      return this.buildIssPickResult(this.latestIss);
    }
    const storm = this.stormVisuals.find((s) => s.hitMesh === hitObj);
    if (storm) return storm.pickResult;

    const quake = this.quakeVisuals.find((q) => q.hitMesh === hitObj);
    if (quake) return quake.pickResult;

    if (hitObj === this.auroraNorthHit) return this.buildAuroraPickResult("N", this.latestAurora);
    if (hitObj === this.auroraSouthHit) return this.buildAuroraPickResult("S", this.latestAurora);

    const fs = this.flagshipSats.find((f) => f.hitMesh === hitObj);
    if (fs) return this.buildSatPickResult(fs);

    const fh = this.flightHits.find((f) => f.hitMesh === hitObj && f.flight.id);
    if (fh) return this.buildFlightPickResult(fh.flight);

    const beacon = this.beaconTargets.find((b) => b.hitMesh === hitObj);
    if (beacon) return this.buildHubPickResult(beacon.beacon);

    return null;
  }

  unmount(): void {
    this.texturesLoaded.forEach((t) => t.dispose());
    this.texturesLoaded = [];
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
