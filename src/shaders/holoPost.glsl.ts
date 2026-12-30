import * as THREE from "three";

export const HoloPostShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uKick: { value: 0 },
    uExplodeImpulse: { value: 0 },
    uTransitionSweep: { value: -1 },
    uPrimaryColor: { value: new THREE.Color("#00F0C8") },
    uResolution: { value: new THREE.Vector2(1440, 900) },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uKick;
    uniform float uExplodeImpulse;
    uniform float uTransitionSweep;
    uniform vec3 uPrimaryColor;
    uniform vec2 uResolution;

    varying vec2 vUv;

    void main() {
      vec2 uv = vUv;
      vec2 centered = uv - 0.5;

      // Momentary 0.004 RGB chromatic aberration on kick or explosion
      float abStrength = clamp(uKick * 0.0032 + uExplodeImpulse * 0.0045, 0.0, 0.006);
      vec2 abOffset = centered * abStrength * 2.0;

      float r = texture2D(tDiffuse, uv + abOffset).r;
      float g = texture2D(tDiffuse, uv).g;
      float b = texture2D(tDiffuse, uv - abOffset).b;
      vec3 col = vec3(r, g, b);

      // Ultra-fine CRT scanlines (opacity 0.035)
      float scan = sin(uv.y * uResolution.y * 1.1 + uTime * 2.0) * 0.5 + 0.5;
      col *= (1.0 - 0.035 * scan);

      // Crisp fast module switch horizontal laser scanline sweep
      if (uTransitionSweep >= -0.1 && uTransitionSweep <= 1.2) {
        float d = abs(uv.x - uTransitionSweep);
        float beam = exp(-d * d * 950.0);
        col += uPrimaryColor * beam * 0.34;
      }

      // Soft 4-corner vignette
      float vig = 1.0 - smoothstep(0.45, 1.15, length(centered * vec2(1.18, 1.08)) * 1.42);
      col *= mix(0.68, 1.0, vig);

      gl_FragColor = vec4(col, 1.0);
    }
  `,
};
