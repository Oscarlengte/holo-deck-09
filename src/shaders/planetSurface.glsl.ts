import * as THREE from "three";
import type { PlanetShaderType } from "../intel/solarEphemeris";

const PLANET_TYPE_CODE: Record<PlanetShaderType | "moon", number> = {
  sun: 0,
  mercury: 0,
  venus: 1,
  earth: 2,
  mars: 3,
  jupiter: 4,
  saturn: 5,
  uranus: 6,
  neptune: 7,
  moon: 8,
};

/**
 * Procedural GLSL planet surface shader lit dynamically by the Sun at local origin (0,0,0).
 * All matrix transforms happen in the vertex shader (never references modelMatrix in fragment!).
 */
export function createProceduralPlanetMaterial(
  type: PlanetShaderType | "moon",
  baseColorHex: string
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uType: { value: PLANET_TYPE_CODE[type] },
      uBaseColor: { value: new THREE.Color(baseColorHex) },
      uPrimaryColor: { value: new THREE.Color("#00F0C8") },
      uHotColor: { value: new THREE.Color("#FFF2CC") },
      uTime: { value: 0 },
      uHighlight: { value: 0 },
      uSunWorldPos: { value: new THREE.Vector3(0, 0, 0) },
    },
    vertexShader: /* glsl */ `
      uniform vec3 uSunWorldPos;
      varying vec3 vLocalPos;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      varying vec3 vLightDir;

      void main() {
        vLocalPos = normalize(position);
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        vLightDir = normalize(uSunWorldPos - worldPos.xyz);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uType;
      uniform vec3 uBaseColor;
      uniform vec3 uPrimaryColor;
      uniform vec3 uHotColor;
      uniform float uTime;
      uniform float uHighlight;

      varying vec3 vLocalPos;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      varying vec3 vLightDir;

      float hash(vec3 p) {
        p = fract(p * 0.3183099 + 0.1);
        p *= 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }

      float noise(vec3 x) {
        vec3 i = floor(x);
        vec3 f = fract(x);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(mix(hash(i + vec3(0,0,0)), hash(i + vec3(1,0,0)), f.x),
              mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
          mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x),
              mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y),
          f.z
        );
      }

      void main() {
        vec3 p = vLocalPos;
        float n1 = noise(p * 4.2);
        float n2 = noise(p * 9.5 + n1 * 1.4);
        vec3 col = uBaseColor;

        if (uType < 0.5) {
          // Mercury: cratered slate gray
          col = mix(vec3(0.32, 0.30, 0.28), vec3(0.76, 0.72, 0.67), smoothstep(0.2, 0.85, n1 * 0.6 + n2 * 0.4));
        } else if (uType < 1.5) {
          // Venus: swirling golden-cream sulfuric clouds
          float swirl = sin(p.y * 9.0 + n1 * 4.2 + uTime * 0.12) * 0.5 + 0.5;
          col = mix(vec3(0.72, 0.48, 0.22), vec3(0.96, 0.85, 0.62), swirl * 0.65 + n2 * 0.35);
        } else if (uType < 3.5) {
          // Mars: rusty canyons + white polar ice caps
          float cap = smoothstep(0.86, 0.96, abs(p.y));
          col = mix(vec3(0.52, 0.18, 0.10), vec3(0.90, 0.46, 0.28), n1 * 0.65 + n2 * 0.35);
          col = mix(col, vec3(0.95, 0.95, 0.97), cap);
        } else if (uType < 4.5) {
          // Jupiter: turbulent bands + Great Red Spot
          float bands = sin(p.y * 18.0 + n1 * 2.2) * 0.5 + 0.5;
          float fine = sin(p.y * 42.0 + n2 * 1.5) * 0.5 + 0.5;
          col = mix(vec3(0.62, 0.39, 0.25), vec3(0.92, 0.83, 0.68), bands * 0.72 + fine * 0.28);
          float spotDist = length(vec2((p.x - 0.35) * 0.9, (p.y + 0.32) * 2.1));
          float spot = smoothstep(0.24, 0.08, spotDist) * step(0.0, p.z);
          col = mix(col, vec3(0.85, 0.28, 0.16), spot * 0.88);
        } else if (uType < 5.5) {
          // Saturn: silky pale-gold bands
          float bands = sin(p.y * 16.0 + n1 * 1.1) * 0.5 + 0.5;
          col = mix(vec3(0.74, 0.61, 0.39), vec3(0.96, 0.88, 0.66), bands * 0.78 + n2 * 0.22);
        } else if (uType < 6.5) {
          // Uranus: serene cyan ice giant
          float bands = sin(p.y * 8.0 + n1 * 0.6) * 0.5 + 0.5;
          col = mix(vec3(0.32, 0.74, 0.82), vec3(0.68, 0.94, 0.96), bands * 0.65 + n2 * 0.25);
        } else if (uType < 7.5) {
          // Neptune: deep azure with bright methane streaks
          float bands = sin(p.y * 14.0 + n1 * 2.6 + uTime * 0.15) * 0.5 + 0.5;
          col = mix(vec3(0.10, 0.26, 0.72), vec3(0.34, 0.62, 0.98), smoothstep(0.25, 0.85, bands));
        } else {
          // Moon: pale cratered regolith
          col = mix(vec3(0.38, 0.38, 0.40), vec3(0.82, 0.82, 0.84), n1 * 0.6 + n2 * 0.4);
        }

        // Dynamic solar illumination from Sun at (0,0,0)
        vec3 N = normalize(vWorldNormal);
        vec3 L = normalize(vLightDir);
        vec3 V = normalize(cameraPosition - vWorldPos);
        float diff = max(dot(N, L), 0.0);
        float fresnel = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 2.8);

        // Keep dark side slightly readable in holographic command console style
        vec3 lit = col * (0.28 + 0.92 * diff);
        lit += mix(uBaseColor, uPrimaryColor, 0.42) * fresnel * (0.45 + uHighlight * 1.1);
        lit += uHotColor * fresnel * uHighlight * 0.6;

        gl_FragColor = vec4(lit, 1.0);
      }
    `,
  });
}

/**
 * Dedicated backlit/sunlit miniature Earth shader for HELIOS-SYS.
 * Shows vivid blue oceans/continents on the sunlit hemisphere, glowing night
 * city lights on the dark side, and crisp Rayleigh limb glow.
 */
export function createSolarEarthMaterial(
  dayMap: THREE.Texture,
  nightMap: THREE.Texture
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uDayMap: { value: dayMap },
      uNightMap: { value: nightMap },
      uPrimaryColor: { value: new THREE.Color("#00F0C8") },
      uHotColor: { value: new THREE.Color("#FFF2CC") },
      uHighlight: { value: 0 },
      uSunWorldPos: { value: new THREE.Vector3(0, 0, 0) },
    },
    vertexShader: /* glsl */ `
      uniform vec3 uSunWorldPos;
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      varying vec3 vLightDir;
      void main() {
        vUv = uv;
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        vLightDir = normalize(uSunWorldPos - worldPos.xyz);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uDayMap;
      uniform sampler2D uNightMap;
      uniform vec3 uPrimaryColor;
      uniform vec3 uHotColor;
      uniform float uHighlight;
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      varying vec3 vLightDir;

      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 L = normalize(vLightDir);
        vec3 V = normalize(cameraPosition - vWorldPos);
        float ndl = dot(N, L);
        float day = smoothstep(-0.18, 0.25, ndl);
        float fresnel = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 2.5);

        vec3 dayTex = texture2D(uDayMap, vUv).rgb * 1.15;
        vec3 nightLights = texture2D(uNightMap, vUv).rgb * vec3(1.0, 0.76, 0.42) * 1.6;
        vec3 nightBase = dayTex * 0.2 + vec3(0.02, 0.06, 0.14);

        vec3 col = mix(nightBase + nightLights, dayTex * (0.65 + 0.55 * max(ndl, 0.0)), day);
        col += vec3(0.24, 0.74, 1.0) * fresnel * (0.72 + uHighlight * 0.9);
        col += uHotColor * fresnel * uHighlight * 0.55;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

/**
 * Multi-band translucent planetary ring shader with authentic Cassini division gap.
 */
export function createPlanetaryRingMaterial(
  innerR: number,
  outerR: number,
  tintHex: string,
  hasCassini: boolean
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uInnerR: { value: innerR },
      uOuterR: { value: outerR },
      uTint: { value: new THREE.Color(tintHex) },
      uCassini: { value: hasCassini ? 1.0 : 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vLocalXY;
      void main() {
        vLocalXY = position.xy;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uInnerR;
      uniform float uOuterR;
      uniform vec3 uTint;
      uniform float uCassini;
      varying vec2 vLocalXY;

      void main() {
        float r = length(vLocalXY);
        float t = clamp((r - uInnerR) / max(uOuterR - uInnerR, 0.001), 0.0, 1.0);

        // Soft inner/outer edge fade
        float edge = smoothstep(0.0, 0.1, t) * (1.0 - smoothstep(0.88, 1.0, t));
        float bands = 0.55 + 0.45 * sin(t * 58.0) * sin(t * 17.0);
        // Cassini division gap around t = 0.62..0.70
        float gap = uCassini > 0.5 ? (1.0 - smoothstep(0.61, 0.635, t) * (1.0 - smoothstep(0.685, 0.71, t)) * 0.88) : 1.0;

        vec3 col = mix(uTint * 0.75, uTint * 1.25, bands);
        float alpha = edge * (0.28 + bands * 0.55) * gap * (uCassini > 0.5 ? 0.88 : 0.48);
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}
