import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type {
  HologramModule,
  HoloTheme,
  ModuleUpdateContext,
  PickResult,
} from "../engine/types";
import { THEME_PALETTES } from "../engine/types";
import { createHoloFresnelMaterial } from "../shaders/holoFresnel.glsl";

interface GlbPart {
  id: string;
  name: string;
  mesh: THREE.Mesh;
  basePos: THREE.Vector3;
  explodeVec: THREE.Vector3;
  originalMaterial: THREE.Material | THREE.Material[];
  holoMaterial: THREE.ShaderMaterial;
}

/**
 * Universal .glb / .gltf hologram exploder module.
 * Auto-centers, normalizes scale, computes outward centroid explosion vectors,
 * toggles HoloFresnelShader <-> original PBR material, and supports per-mesh pick().
 */
export class GlbExploderModule implements HologramModule {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly subtitle: string;

  private root = new THREE.Group();
  private wrapper = new THREE.Group();
  private parentRef: THREE.Group | null = null;
  private cameraRef: THREE.PerspectiveCamera;
  private bufferLoader: () => Promise<ArrayBuffer>;
  private parts: GlbPart[] = [];
  private holoMode = true;
  private highlightedId: string | null = null;
  private calloutLines: THREE.LineSegments | null = null;
  private calloutMat: THREE.LineBasicMaterial | null = null;
  private raycaster = new THREE.Raycaster();

  private primary = new THREE.Color(THEME_PALETTES.cyan.primary);
  private secondary = new THREE.Color(THEME_PALETTES.cyan.secondary);
  private hot = new THREE.Color(THEME_PALETTES.cyan.hot);
  private targetPrimary = this.primary.clone();
  private targetSecondary = this.secondary.clone();
  private targetHot = this.hot.clone();

  constructor(opts: {
    id: string;
    code: string;
    name: string;
    camera: THREE.PerspectiveCamera;
    loadBuffer: () => Promise<ArrayBuffer>;
    holoMode?: boolean;
  }) {
    this.id = opts.id;
    this.code = opts.code;
    this.name = opts.name.toUpperCase();
    this.subtitle = "外部 3D 模型拆解";
    this.cameraRef = opts.camera;
    this.bufferLoader = opts.loadBuffer;
    this.holoMode = opts.holoMode ?? true;
  }

  setHoloMode(enabled: boolean): void {
    this.holoMode = enabled;
    for (const part of this.parts) {
      part.mesh.material = enabled ? part.holoMaterial : part.originalMaterial;
    }
  }

  async mount(parentGroup: unknown): Promise<void> {
    this.parentRef = parentGroup as THREE.Group;
    this.root = new THREE.Group();
    this.wrapper = new THREE.Group();
    this.parts = [];
    this.highlightedId = null;

    const arrayBuffer = await this.bufferLoader();
    const loader = new GLTFLoader();

    const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
      loader.parse(arrayBuffer, "", (g) => resolve(g), (err) => reject(err));
    });

    const loaded = gltf.scene;
    loaded.updateMatrixWorld(true);

    // Compute overall bounding box to normalize scale & center
    const totalBox = new THREE.Box3().setFromObject(loaded);
    const totalSize = new THREE.Vector3();
    const totalCenter = new THREE.Vector3();
    totalBox.getSize(totalSize);
    totalBox.getCenter(totalCenter);
    const maxDim = Math.max(totalSize.x, totalSize.y, totalSize.z, 0.001);
    const normScale = 3.2 / maxDim;

    const meshes: THREE.Mesh[] = [];
    loaded.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        meshes.push(obj as THREE.Mesh);
      }
    });

    // Reparent flattened world-baked meshes under wrapper for clean explosion
    meshes.forEach((srcMesh, idx) => {
      const worldMat = srcMesh.matrixWorld.clone();
      const geom = srcMesh.geometry.clone();
      geom.applyMatrix4(worldMat);
      if (!geom.getAttribute("normal")) {
        geom.computeVertexNormals();
      }
      geom.computeBoundingBox();
      const partCenter = new THREE.Vector3();
      if (geom.boundingBox) {
        geom.boundingBox.getCenter(partCenter);
      }

      // Translate vertices so mesh origin sits at its own centroid
      geom.translate(-partCenter.x, -partCenter.y, -partCenter.z);

      const relPos = partCenter.clone().sub(totalCenter).multiplyScalar(normScale);
      const dir = relPos.clone();
      if (dir.lengthSq() < 0.002) {
        // Deterministic spiral fallback for centered meshes
        const ang = idx * 2.39996;
        dir.set(Math.cos(ang), (idx % 3) - 1, Math.sin(ang));
      }
      dir.normalize();

      const holoMat = createHoloFresnelMaterial({
        opacity: 0.94,
        baseAlpha: 0.2,
        power: 2.0,
        doubleSided: true,
      });

      const clonedMesh = new THREE.Mesh(
        geom,
        this.holoMode ? holoMat : srcMesh.material
      );
      clonedMesh.scale.setScalar(normScale);
      clonedMesh.position.copy(relPos);

      const partName = srcMesh.name || `SUB_MESH_${String(idx + 1).padStart(2, "0")}`;
      this.wrapper.add(clonedMesh);
      this.parts.push({
        id: `${this.id}-part-${idx}`,
        name: partName,
        mesh: clonedMesh,
        basePos: relPos.clone(),
        explodeVec: dir.multiplyScalar(1.35 + (idx % 3) * 0.28),
        originalMaterial: srcMesh.material,
        holoMaterial: holoMat,
      });
    });

    // Dynamic callout lines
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
    this.wrapper.add(this.calloutLines);

    this.root.add(this.wrapper);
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

    const lineAttr = this.calloutLines?.geometry.getAttribute("position") as
      | THREE.BufferAttribute
      | undefined;

    for (let i = 0; i < this.parts.length; i++) {
      const part = this.parts[i];
      part.mesh.position.copy(part.basePos).addScaledVector(part.explodeVec, explode);
      part.holoMaterial.uniforms.uTime.value = time;
      part.holoMaterial.uniforms.uExplode.value = explode;
      part.holoMaterial.uniforms.uBass.value = audio.bass;
      part.holoMaterial.uniforms.uHighlight.value =
        part.id === this.highlightedId ? 1 : 0;
      part.holoMaterial.uniforms.uPrimaryColor.value.copy(this.primary);
      part.holoMaterial.uniforms.uSecondaryColor.value.copy(this.secondary);
      part.holoMaterial.uniforms.uHotColor.value.copy(this.hot);

      if (lineAttr) {
        lineAttr.setXYZ(i * 2, part.basePos.x, part.basePos.y, part.basePos.z);
        lineAttr.setXYZ(
          i * 2 + 1,
          part.mesh.position.x,
          part.mesh.position.y,
          part.mesh.position.z
        );
      }
    }

    if (lineAttr && this.calloutMat) {
      lineAttr.needsUpdate = true;
      this.calloutMat.color.copy(this.primary);
      this.calloutMat.opacity = Math.min(0.45, explode * 0.6);
    }
  }

  pick(ndcX: number, ndcY: number): PickResult | null {
    this.raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.cameraRef);
    const hits = this.raycaster.intersectObjects(
      this.parts.map((p) => p.mesh),
      false
    );
    if (hits.length === 0) {
      this.highlightedId = null;
      return null;
    }
    const found = this.parts.find((p) => p.mesh === hits[0].object);
    if (!found) return null;
    this.highlightedId = found.id;
    return {
      id: found.id,
      tag: `GLB-${this.code}`,
      title: found.name,
      coords: `MESH ${this.parts.indexOf(found) + 1}/${this.parts.length}`,
      body: `已自动解析子网格质心并绑定法向爆炸轨迹；支持全息透视与原贴图 PBR 双模式切换。`,
      meta: `MODE: ${this.holoMode ? "HOLO-FRESNEL" : "ORIGINAL PBR"} · MODEL: ${this.name}`,
    };
  }

  unmount(): void {
    for (const part of this.parts) {
      part.mesh.geometry.dispose();
      part.holoMaterial.dispose();
      if (Array.isArray(part.originalMaterial)) {
        part.originalMaterial.forEach((m) => m.dispose());
      } else {
        part.originalMaterial?.dispose();
      }
    }
    this.calloutLines?.geometry.dispose();
    this.calloutMat?.dispose();
    this.parts = [];
    if (this.parentRef) {
      this.parentRef.remove(this.root);
    }
  }
}
