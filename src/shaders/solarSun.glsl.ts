import * as THREE from "three";

export function createSolarPhotosphereMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uSubBass: { value: 0 },
      uKick: { value: 0 },
      uPrimaryColor: { value: new THREE.Color("#00F0C8") },
      uHotColor: { value: new THREE.Color("#FFF2CC") },
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormalPos;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main() {
        vNormalPos = normalize(position);
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uSubBass;
      uniform float uKick;
      uniform vec3 uPrimaryColor;
      uniform vec3 uHotColor;

      varying vec3 vNormalPos;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;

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

      float fbm(vec3 p) {
        float v = 0.0;
        float a = 0.52;
        for (int i = 0; i < 4; i++) {
          v += a * noise(p);
          p *= 2.06;
          a *= 0.48;
        }
        return v;
      }

      void main() {
        vec3 p = vNormalPos * 3.4;
        float n1 = fbm(p + vec3(uTime * 0.18, uTime * 0.11, -uTime * 0.14));
        float n2 = fbm(p * 1.9 - vec3(uTime * 0.24, -uTime * 0.16, uTime * 0.12) + n1 * 1.4);
        float plasma = clamp(n1 * 0.45 + n2 * 0.72, 0.0, 1.0);

        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        float fresnel = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 2.1);

        // Dark sunspots -> orange plasma -> incandescent white-gold core
        vec3 spot = vec3(0.55, 0.16, 0.02);
        vec3 midCol = vec3(1.0, 0.52, 0.08);
        vec3 hotCol = mix(vec3(1.0, 0.94, 0.74), uHotColor, 0.5);

        vec3 col = mix(spot, midCol, smoothstep(0.22, 0.58, plasma));
        col = mix(col, hotCol, smoothstep(0.56, 0.88, plasma));
        col += mix(vec3(1.0, 0.68, 0.2), uPrimaryColor, 0.14) * fresnel * (0.9 + uSubBass * 0.6 + uKick * 0.55);
        col *= (1.0 + uKick * 0.28 + uSubBass * 0.2);

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

export function createSolarCoronaMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uPrimaryColor: { value: new THREE.Color("#00F0C8") },
      uHotColor: { value: new THREE.Color("#FFF2CC") },
      uSubBass: { value: 0 },
      uKick: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uPrimaryColor;
      uniform vec3 uHotColor;
      uniform float uSubBass;
      uniform float uKick;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;

      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        float d = clamp(dot(N, V), 0.0, 1.0);
        // Smooth radial falloff toward zero at the outer sphere boundary (no hard halo ring)
        float core = pow(max(0.0, -dot(N, V)), 3.6);
        float glow = core * (0.95 + uSubBass * 0.55 + uKick * 0.45);
        vec3 col = mix(vec3(1.0, 0.46, 0.06), uHotColor, core * 0.65);
        col = mix(col, uPrimaryColor, 0.08);
        gl_FragColor = vec4(col * glow, clamp(glow, 0.0, 0.9));
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.BackSide,
  });
}
