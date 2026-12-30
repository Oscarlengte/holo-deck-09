import * as THREE from "three";

/**
 * Animated geomagnetic auroral curtain shader (emerald green lower edge
 * shifting to cyan-violet upper rays, responding smoothly to Kp & high audio).
 */
export function createAuroraCurtainMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uKp: { value: 3.6 },
      uHigh: { value: 0 },
      uExplode: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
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
      uniform float uKp;
      uniform float uHigh;
      uniform float uExplode;

      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;

      void main() {
        float ang = vUv.x * 6.2831853;
        float h = vUv.y;

        // Vertical shimmering ray curtains
        float rayA = 0.5 + 0.5 * sin(ang * 24.0 + uTime * 1.6 + sin(ang * 7.0 - uTime * 0.7) * 2.2);
        float rayB = 0.5 + 0.5 * sin(ang * 43.0 - uTime * 2.4 + h * 3.1);
        float fold = 0.65 + 0.35 * sin(ang * 5.0 + uTime * 0.45);
        float shimmer = pow(rayA * 0.62 + rayB * 0.38, 1.4) * fold;

        // Soft bottom ignition and graceful vertical fade into space
        float verticalEnv = smoothstep(0.0, 0.16, h) * pow(1.0 - h, 1.55);

        // Edge Fresnel softener so silhouette never looks like a hard cylinder
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        float edgeSoft = 0.38 + 0.62 * (1.0 - abs(dot(N, V)));

        // Emerald lower curtain -> electric cyan -> violet upper glow
        vec3 green = vec3(0.08, 1.0, 0.62);
        vec3 cyan = vec3(0.18, 0.88, 1.0);
        vec3 violet = vec3(0.68, 0.28, 1.0);
        vec3 col = mix(green, cyan, smoothstep(0.15, 0.55, h));
        col = mix(col, violet, smoothstep(0.45, 0.92, h));

        float kpBoost = 0.58 + clamp(uKp / 9.0, 0.0, 1.0) * 0.95;
        float intensity = verticalEnv * shimmer * edgeSoft * kpBoost * (0.95 + uHigh * 0.38);
        intensity *= (1.0 - clamp(uExplode, 0.0, 1.0) * 0.4);

        gl_FragColor = vec4(col * intensity * 1.35, clamp(intensity, 0.0, 0.85));
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

/**
 * Logarithmic spiral tropical cyclone vortex shader with calm dark eye,
 * glowing eyewall, and hemisphere-accurate rotation (+1 CCW North / -1 CW South).
 */
export function createCycloneVortexMaterial(
  colorHex = "#38BDF8",
  spinDir = 1.0
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uSpinDir: { value: spinDir },
      uColor: { value: new THREE.Color(colorHex) },
      uHotColor: { value: new THREE.Color("#E0F2FE") },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uSpinDir;
      uniform vec3 uColor;
      uniform vec3 uHotColor;

      varying vec2 vUv;

      void main() {
        vec2 p = vUv - vec2(0.5);
        float r = length(p) * 2.0;
        if (r > 1.0) discard;

        float ang = atan(p.y, p.x);

        // Calm eye inside, glowing eyewall ring around r = 0.22
        float eyeMask = smoothstep(0.08, 0.22, r);
        float outerFade = pow(1.0 - smoothstep(0.32, 1.0, r), 1.65);
        float eyewall = exp(-pow((r - 0.22) * 8.0, 2.0));

        // 3-arm logarithmic spiral rainbands
        float logSpiral = ang * 3.0 - uSpinDir * log(max(r, 0.04)) * 7.2 - uSpinDir * uTime * 2.1;
        float bands = pow(0.5 + 0.5 * sin(logSpiral), 1.85);
        float innerFeathers = 0.72 + 0.28 * sin(ang * 6.0 + r * 18.0 - uSpinDir * uTime * 3.2);

        float alpha = (eyeMask * outerFade * bands * innerFeathers * 0.85 + eyewall * 0.95);
        vec3 col = mix(uColor, uHotColor, eyewall * 0.82 + bands * 0.28);

        gl_FragColor = vec4(col * alpha * 1.15, clamp(alpha, 0.0, 0.92));
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}
