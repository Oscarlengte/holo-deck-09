import * as THREE from "three";

export function createAccretionDiskMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uSubBass: { value: 0 },
      uBass: { value: 0 },
      uMid: { value: 0 },
      uHigh: { value: 0 },
      uKick: { value: 0 },
      uExplode: { value: 0 },
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
      uPrimaryColor: { value: new THREE.Color("#00F0C8") },
      uSecondaryColor: { value: new THREE.Color("#38BDF8") },
      uHotColor: { value: new THREE.Color("#FFF2CC") },
    },
    vertexShader: /* glsl */ `
      // x = radius, y = baseAngle, z = verticalOffset, w = speedFactor
      attribute vec4 aOrbitParams;
      // normalized spherical supernova explosion direction
      attribute vec3 aExplodeDir;
      // x = baseSize, y = randomSeed, z = heatBias (0=inner hot, 1=outer cool)
      attribute vec3 aSizeSeed;

      uniform float uTime;
      uniform float uSubBass;
      uniform float uBass;
      uniform float uMid;
      uniform float uHigh;
      uniform float uKick;
      uniform float uExplode;
      uniform float uPixelRatio;

      varying float vHeat;
      varying float vAlpha;
      varying float vTwinkle;

      void main() {
        float r0 = aOrbitParams.x;
        float baseAngle = aOrbitParams.y;
        float yOff = aOrbitParams.z;
        float speedMul = aOrbitParams.w;

        // Keplerian differential angular velocity: omega ~ r^(-0.75)
        float omega = 1.65 * pow(max(r0, 0.55), -0.75) * speedMul;
        float boost = 1.0 + uBass * 1.15 + uKick * 0.9;
        float angle = baseAngle + uTime * omega * (0.65 + 0.35 * boost);

        // Bass breathing radial expansion
        float breath = 1.0 + uSubBass * 0.16 + uKick * 0.14 * exp(-r0 * 0.25);
        float r = r0 * breath;

        // Subtle spiral density wave
        float wave = sin(r * 3.1 - angle * 2.0 + uTime * 2.2) * 0.06;
        float swirlY = yOff * (1.0 + uBass * 0.8 + sin(angle * 3.0 + uTime) * 0.25) + wave;

        // Collapse vortex twist when returning from supernova
        float e = clamp(uExplode, 0.0, 1.0);
        float eEase = e * e * (3.0 - 2.0 * e);
        float vortexAngle = angle + eEase * (2.6 * aSizeSeed.y - 1.3);

        vec3 diskPos = vec3(
          cos(vortexAngle) * r,
          swirlY,
          sin(vortexAngle) * r
        );

        // Supernova outward spherical shell explosion
        float blastDist = 2.8 + aSizeSeed.y * 6.8 + uKick * 0.85;
        vec3 blastPos = aExplodeDir * blastDist + vec3(
          sin(uTime * 0.7 + aSizeSeed.y * 12.0) * 0.35,
          cos(uTime * 0.6 + aSizeSeed.y * 9.0) * 0.35,
          sin(uTime * 0.5 + aSizeSeed.y * 15.0) * 0.35
        );

        vec3 finalPos = mix(diskPos, blastPos, eEase);
        vec4 mvPosition = modelViewMatrix * vec4(finalPos, 1.0);
        gl_Position = projectionMatrix * mvPosition;

        // Point size with distance attenuation
        float twinkle = 0.78 + 0.48 * sin(uTime * (4.0 + aSizeSeed.y * 9.0) + baseAngle * 7.0) * (0.4 + uHigh * 1.4);
        float pSize = aSizeSeed.x * (1.0 + uKick * 0.5 + uHigh * 0.38 + eEase * 0.65) * twinkle;
        gl_PointSize = clamp(pSize * uPixelRatio * (14.5 / max(-mvPosition.z, 1.0)), 1.1, 13.5);

        vHeat = clamp(aSizeSeed.z - uKick * 0.16 - uBass * 0.1 + eEase * 0.15, 0.0, 1.0);
        // Density-compensated inner alpha prevents white blowout at 75K–120K while brightening supernova scatter
        vAlpha = mix(0.46, 0.34, smoothstep(1.0, 5.4, r0)) * (0.9 + 0.25 * uHigh + 0.52 * eEase);
        vTwinkle = twinkle;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uPrimaryColor;
      uniform vec3 uSecondaryColor;
      uniform vec3 uHotColor;
      uniform float uKick;
      uniform float uHigh;

      varying float vHeat;
      varying float vAlpha;
      varying float vTwinkle;

      void main() {
        vec2 c = gl_PointCoord - vec2(0.5);
        float d = length(c);
        if (d > 0.5) discard;

        float soft = pow(1.0 - d * 2.0, 2.05);
        // Inner incandescent hot -> mid secondary -> outer theme primary
        vec3 col;
        if (vHeat < 0.38) {
          col = mix(uHotColor * 1.18, uSecondaryColor * 1.05, vHeat / 0.38);
        } else {
          col = mix(uSecondaryColor * 1.05, uPrimaryColor, (vHeat - 0.38) / 0.62);
        }
        col *= (0.92 + uKick * 0.4 + uHigh * 0.32 * (vTwinkle - 0.7));

        gl_FragColor = vec4(col, soft * vAlpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}

/**
 * Soft volumetric relativistic jet shader — fades smoothly to 0 at both base
 * and tip, with Fresnel edge softening and upward-streaming plasma streaks.
 */
export function createRelativisticJetMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uBass: { value: 0 },
      uKick: { value: 0 },
      uExplode: { value: 0 },
      uPrimaryColor: { value: new THREE.Color("#00F0C8") },
      uSecondaryColor: { value: new THREE.Color("#38BDF8") },
      uHotColor: { value: new THREE.Color("#FFF2CC") },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uBass;
      uniform float uKick;
      uniform float uExplode;
      uniform vec3 uPrimaryColor;
      uniform vec3 uSecondaryColor;
      uniform vec3 uHotColor;
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;

      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        // Edge fade so cone silhouette vanishes softly into space
        float centerGlow = pow(abs(dot(N, V)), 1.65);
        // Smooth fade at both base (0) and tip (1) — eliminates hard cutoffs
        float verticalFade = smoothstep(0.0, 0.22, vUv.y) * smoothstep(1.0, 0.14, vUv.y);
        float streak = 0.65 + 0.35 * sin(vUv.y * 22.0 - uTime * 8.5 + vUv.x * 12.56);
        float energy = centerGlow * verticalFade * streak * (0.48 + uBass * 0.45 + uKick * 0.32 + uExplode * 0.25);

        vec3 col = mix(uPrimaryColor, uSecondaryColor, vUv.y * 0.7);
        col = mix(col, uHotColor, centerGlow * (1.0 - vUv.y) * 0.62);
        gl_FragColor = vec4(col * energy * 1.45, clamp(energy, 0.0, 0.85));
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

/**
 * Soft bent-starlight shader for Gargantua gravitational lensing arches.
 */
export function createLensingArchMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uPrimaryColor: { value: new THREE.Color("#00F0C8") },
      uSecondaryColor: { value: new THREE.Color("#38BDF8") },
      uHotColor: { value: new THREE.Color("#FFF2CC") },
      uBass: { value: 0 },
      uExplode: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uPrimaryColor;
      uniform vec3 uSecondaryColor;
      uniform vec3 uHotColor;
      uniform float uBass;
      uniform float uExplode;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      varying vec2 vUv;

      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        float core = pow(abs(dot(N, V)), 1.85);
        // Taper gracefully near horizon intersection ends
        float arcFade = smoothstep(0.0, 0.25, vUv.x) * smoothstep(1.0, 0.75, vUv.x);
        float intensity = core * arcFade * (0.72 + uBass * 0.45) * (1.0 - uExplode * 0.78);
        vec3 col = mix(mix(uPrimaryColor, uSecondaryColor, 0.5), uHotColor, core * 0.65);
        gl_FragColor = vec4(col * intensity * 1.35, clamp(intensity, 0.0, 0.9));
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

/**
 * Single-draw-call swirling volumetric plasma accretion sheet.
 * Adds dense continuous Gargantua-style radiance beneath the GPU particle disk
 * without adding particle overdraw cost.
 */
export function createAccretionPlasmaSheetMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uSubBass: { value: 0 },
      uBass: { value: 0 },
      uKick: { value: 0 },
      uExplode: { value: 0 },
      uPrimaryColor: { value: new THREE.Color("#00F0C8") },
      uSecondaryColor: { value: new THREE.Color("#38BDF8") },
      uHotColor: { value: new THREE.Color("#FFF2CC") },
    },
    vertexShader: /* glsl */ `
      varying vec3 vLocalPos;
      void main() {
        vLocalPos = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uSubBass;
      uniform float uBass;
      uniform float uKick;
      uniform float uExplode;
      uniform vec3 uPrimaryColor;
      uniform vec3 uSecondaryColor;
      uniform vec3 uHotColor;

      varying vec3 vLocalPos;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
          mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      void main() {
        float r = length(vLocalPos.xy);
        float ang = atan(vLocalPos.y, vLocalPos.x);

        // Smooth radial envelope: zero before horizon, bright inner rim, sweeping tail
        float innerFade = smoothstep(0.95, 1.24, r);
        float outerFade = 1.0 - smoothstep(1.9, 4.65, r);
        float bandEnv = innerFade * outerFade;
        if (bandEnv <= 0.002) discard;

        // Keplerian differential swirl velocity
        float omega = 1.45 * pow(max(r, 0.55), -0.75);
        float swirl = ang - uTime * omega * (0.65 + uBass * 0.4) - r * 2.15;

        // Concentric plasma lanes & spiral filaments
        float n1 = noise(vec2(r * 3.8 - uTime * 0.55, sin(swirl) * 1.4 + cos(swirl) * 1.4));
        float n2 = noise(vec2(r * 7.6 + uTime * 0.35, sin(swirl * 2.0) * 1.8));
        float rings = 0.58 + 0.42 * sin(r * 13.5 - uTime * 2.8 + n1 * 3.4);
        float spiral = 0.52 + 0.48 * sin(swirl * 3.0 + r * 4.2);

        float filament = mix(rings, n1 * 0.65 + n2 * 0.35, 0.45) * spiral;

        // Hot inner edge boost + subtle relativistic Doppler asymmetry
        float innerHeat = exp(-(r - 0.98) * 1.45);
        float doppler = 0.84 + 0.24 * cos(ang + 0.45);

        float intensity = bandEnv * (0.24 + filament * 0.54 + innerHeat * 0.48) * doppler;
        intensity *= (0.72 + uSubBass * 0.28 + uKick * 0.36);
        intensity *= (1.0 - clamp(uExplode, 0.0, 1.0) * 0.85);

        float heat = clamp((r - 1.02) / 3.1, 0.0, 1.0);
        vec3 col = mix(uHotColor * 1.12, uSecondaryColor, smoothstep(0.0, 0.42, heat));
        col = mix(col, uPrimaryColor, smoothstep(0.35, 0.92, heat));

        gl_FragColor = vec4(col * intensity * 0.46, clamp(intensity * 0.48, 0.0, 0.56));
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}
