import * as THREE from "three";

export interface HoloFresnelOptions {
  primaryColor?: THREE.Color;
  secondaryColor?: THREE.Color;
  hotColor?: THREE.Color;
  power?: number;
  scanFreq?: number;
  speed?: number;
  opacity?: number;
  baseAlpha?: number;
  doubleSided?: boolean;
}

export function createHoloFresnelMaterial(
  opts: HoloFresnelOptions = {}
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uPrimaryColor: { value: opts.primaryColor?.clone() ?? new THREE.Color("#00F0C8") },
      uSecondaryColor: { value: opts.secondaryColor?.clone() ?? new THREE.Color("#38BDF8") },
      uHotColor: { value: opts.hotColor?.clone() ?? new THREE.Color("#FFF2CC") },
      uPower: { value: opts.power ?? 2.4 },
      uScanFreq: { value: opts.scanFreq ?? 22.0 },
      uSpeed: { value: opts.speed ?? 3.6 },
      uOpacity: { value: opts.opacity ?? 0.92 },
      uBaseAlpha: { value: opts.baseAlpha ?? 0.14 },
      uExplode: { value: 0 },
      uHighlight: { value: 0 },
      uBass: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec2 vUv;
      uniform float uTime;
      uniform float uExplode;

      void main() {
        vUv = uv;
        vec3 pos = position;
        float jitter = sin(uTime * 38.0 + pos.y * 24.0) * 0.0025 * uExplode;
        pos.x += jitter;
        vec4 worldPos = modelMatrix * vec4(pos, 1.0);
        vWorldPos = worldPos.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uPrimaryColor;
      uniform vec3 uSecondaryColor;
      uniform vec3 uHotColor;
      uniform float uPower;
      uniform float uScanFreq;
      uniform float uSpeed;
      uniform float uOpacity;
      uniform float uBaseAlpha;
      uniform float uExplode;
      uniform float uHighlight;
      uniform float uBass;

      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec2 vUv;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
      }

      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        float ndotv = abs(dot(N, V));
        float fresnel = pow(1.0 - clamp(ndotv, 0.0, 1.0), uPower);

        // Flowing world-Y scanlines
        float scan = sin(vWorldPos.y * uScanFreq - uTime * uSpeed) * 0.5 + 0.5;
        float sharpScan = smoothstep(0.76, 1.0, scan);

        // Broad energy sweep band
        float sweep = smoothstep(0.92, 1.0, sin(vWorldPos.y * 2.2 - uTime * 1.4));

        // Subtle holographic noise flicker
        float flicker = 0.94 + 0.06 * hash(vec2(floor(vWorldPos.y * 40.0), floor(uTime * 12.0)));

        // Base color blend
        vec3 bodyColor = mix(uSecondaryColor * 0.45, uPrimaryColor, fresnel * 0.85 + sharpScan * 0.28);
        vec3 rimHot = mix(uPrimaryColor, uHotColor, clamp(uExplode * 0.65 + uHighlight * 0.85 + uBass * 0.22, 0.0, 1.0));

        vec3 color = bodyColor * (0.55 + sharpScan * 0.55 + sweep * 0.65);
        color += rimHot * fresnel * (1.25 + uExplode * 0.9 + uHighlight * 1.1 + uBass * 0.35);
        color *= flicker;

        float alpha = clamp(uBaseAlpha + fresnel * 0.85 + sharpScan * 0.16 + sweep * 0.22 + uHighlight * 0.25, 0.0, 1.0) * uOpacity;
        gl_FragColor = vec4(color, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: opts.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
  });
}
