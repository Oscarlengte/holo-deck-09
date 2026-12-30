import * as THREE from "three";

export function createTerminatorEarthMaterial(
  dayMap: THREE.Texture,
  specularMap: THREE.Texture,
  normalMap: THREE.Texture,
  nightMap: THREE.Texture
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(1, 0.22, 0.45).normalize() },
      uDayMap: { value: dayMap },
      uSpecularMap: { value: specularMap },
      uNormalMap: { value: normalMap },
      uNightMap: { value: nightMap },
      uPrimaryColor: { value: new THREE.Color("#00F0C8") },
      uSecondaryColor: { value: new THREE.Color("#38BDF8") },
      uHotColor: { value: new THREE.Color("#FFF2CC") },
      uMid: { value: 0 },
      uBass: { value: 0 },
      uExplode: { value: 0 },
    },
    vertexShader: /* glsl */ `
      uniform vec3 uSunDir;
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      varying vec3 vLocalNormal;
      varying vec3 vWorldSunDir;

      void main() {
        vUv = uv;
        vLocalNormal = normalize(normal);
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        vWorldSunDir = normalize(mat3(modelMatrix) * normalize(uSunDir));
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform sampler2D uDayMap;
      uniform sampler2D uSpecularMap;
      uniform sampler2D uNormalMap;
      uniform sampler2D uNightMap;
      uniform vec3 uPrimaryColor;
      uniform vec3 uSecondaryColor;
      uniform vec3 uHotColor;
      uniform float uMid;
      uniform float uBass;
      uniform float uExplode;

      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      varying vec3 vLocalNormal;
      varying vec3 vWorldSunDir;

      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 sunDir = normalize(uSunDir);
        float ndotv = clamp(dot(N, V), 0.0, 1.0);
        float fresnel = pow(1.0 - ndotv, 2.8);

        // Real NASA textures (tightened mask transition eliminates ocean JPEG blocks)
        vec3 dayTex = texture2D(uDayMap, vUv).rgb;
        float specMask = texture2D(uSpecularMap, vUv).r; // ~1 = ocean, ~0 = land
        float isOcean = smoothstep(0.36, 0.64, specMask);
        float isLand = 1.0 - isOcean;

        // Sharp 1px glowing coastline via 4-tap finite-difference gradient on ocean/land mask
        vec2 texel = vec2(1.0 / 1600.0, 1.0 / 800.0);
        float sL = texture2D(uSpecularMap, vUv - vec2(texel.x, 0.0)).r;
        float sR = texture2D(uSpecularMap, vUv + vec2(texel.x, 0.0)).r;
        float sD = texture2D(uSpecularMap, vUv - vec2(0.0, texel.y)).r;
        float sU = texture2D(uSpecularMap, vUv + vec2(0.0, texel.y)).r;
        float coast = clamp(length(vec2(sR - sL, sU - sD)) * 2.8, 0.0, 1.0);

        // Real mountain relief from normal map (subtle tangent perturbation)
        vec3 nSample = texture2D(uNormalMap, vUv).xyz * 2.0 - 1.0;
        float relief = clamp(0.65 + 0.55 * dot(normalize(vec3(nSample.x * 1.6, nSample.y * 1.6, 1.0)), vec3(0.45, 0.35, 0.82)), 0.35, 1.3);

        // Real NASA Black Marble night lights (enhanced contrast for urban networks)
        vec3 nightLightsRaw = texture2D(uNightMap, vUv).rgb;
        float lightLuma = dot(nightLightsRaw, vec3(0.299, 0.587, 0.114));
        vec3 cityGlow = nightLightsRaw * mix(vec3(1.0, 0.74, 0.36), uHotColor, 0.3) * (1.45 + lightLuma * 1.55);

        // Real UTC solar terminator
        float sunDot = dot(normalize(vLocalNormal), sunDir);
        float dayFactor = smoothstep(-0.14, 0.24, sunDot);
        float twilight = exp(-pow(sunDot * 5.8, 2.0));

        // Ultra-delicate hairline lat/lon grid ONLY faintly over oceans (no basketball cage)
        float latLine = smoothstep(0.992, 1.0, abs(cos(vUv.y * 3.14159265 * 12.0)));
        float lonLine = smoothstep(0.994, 1.0, abs(cos(vUv.x * 3.14159265 * 24.0)));
        float oceanGrid = max(latLine, lonLine) * isOcean * (0.14 + uMid * 0.16);

        // Gentle sweeping radar telemetry wave
        float scan = smoothstep(0.985, 1.0, sin(vUv.y * 28.0 - uTime * (1.1 + uMid * 1.6)));

        // Day side: tactical satellite color with soft highlight rolloff (tames Antarctica bloom)
        vec3 softDay = min(dayTex, vec3(0.72));
        float lum = dot(softDay, vec3(0.299, 0.587, 0.114));
        vec3 gradedLand = mix(softDay * 0.62, uPrimaryColor * (0.24 + lum * 0.72), 0.38) * relief;
        vec3 oceanDay = mix(vec3(0.015, 0.042, 0.072), uSecondaryColor * 0.22, 0.32);

        // Sun specular glint on ocean (world-space sun direction passed from vertex shader)
        vec3 localSunWorld = normalize(vWorldSunDir);
        vec3 H = normalize(localSunWorld + V);
        float specGlint = pow(max(dot(N, H), 0.0), 42.0) * isOcean * dayFactor * 0.42;

        vec3 dayCol = mix(gradedLand, oceanDay, isOcean) + mix(vec3(0.85, 0.96, 1.0), uHotColor, 0.3) * specGlint;

        // Night side: silk-smooth dark ocean + crisp land + vivid real city lights
        vec3 oceanNight = vec3(0.004, 0.01, 0.018);
        vec3 landNight = vec3(0.012, 0.024, 0.036) + uPrimaryColor * 0.028 * lum * isLand;
        vec3 nightCol = mix(landNight, oceanNight, isOcean) + cityGlow * (1.0 - dayFactor * 0.78);

        // Blend day & night smoothly across terminator
        vec3 col = mix(nightCol, dayCol, dayFactor);

        // Crisp glowing coastline highlight
        col += mix(uPrimaryColor, uHotColor, 0.18) * coast * (0.62 + 0.38 * (1.0 - dayFactor));

        // Atmospheric twilight sunset glow along terminator line
        col += mix(uSecondaryColor, vec3(1.0, 0.56, 0.26), 0.52) * twilight * (0.24 + isLand * 0.14);

        // Subtle ocean hairline grid + radar scan sweep
        col += uPrimaryColor * (oceanGrid + scan * (0.045 + uMid * 0.11));

        // Sun-weighted Rayleigh atmospheric limb scattering
        float limbLight = 0.55 + 0.45 * clamp(dot(N, localSunWorld) * 0.5 + 0.5, 0.0, 1.0);
        vec3 atmoColor = mix(uSecondaryColor, uPrimaryColor, 0.45);
        col += atmoColor * fresnel * limbLight * (0.95 + uBass * 0.35 + uExplode * 0.3);

        // Solid opaque when assembled so inner molten core NEVER bleeds through
        float alpha = mix(0.99, 0.56, smoothstep(0.05, 0.65, uExplode));
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: true,
  });
}

export function createEarthCloudsMaterial(cloudsMap: THREE.Texture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uCloudsMap: { value: cloudsMap },
      uSunDir: { value: new THREE.Vector3(1, 0.22, 0.45).normalize() },
      uPrimaryColor: { value: new THREE.Color("#00F0C8") },
      uExplode: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vLocalNormal;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        vLocalNormal = normalize(normal);
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uCloudsMap;
      uniform vec3 uSunDir;
      uniform vec3 uPrimaryColor;
      uniform float uExplode;
      varying vec2 vUv;
      varying vec3 vLocalNormal;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;

      void main() {
        vec4 cTex = texture2D(uCloudsMap, vUv);
        float c = cTex.a > 0.01 ? cTex.a * (0.4 + 0.6 * cTex.r) : cTex.r;
        float sunDot = dot(normalize(vLocalNormal), normalize(uSunDir));
        float day = smoothstep(-0.22, 0.32, sunDot);
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        float rim = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 2.6);

        vec3 dayCloud = mix(vec3(0.88, 0.95, 1.0), uPrimaryColor, 0.14);
        vec3 nightCloud = uPrimaryColor * 0.12;
        vec3 col = mix(nightCloud, dayCloud, day) + uPrimaryColor * rim * 0.16;
        float alpha = smoothstep(0.06, 0.88, c) * mix(0.1, 0.32, day) * (1.0 - uExplode * 0.45);
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
  });
}

export function createAtmosphereHaloMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uPrimaryColor: { value: new THREE.Color("#00F0C8") },
      uSecondaryColor: { value: new THREE.Color("#38BDF8") },
      uSunDir: { value: new THREE.Vector3(1, 0.22, 0.45).normalize() },
      uBass: { value: 0 },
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
      uniform vec3 uSecondaryColor;
      uniform vec3 uSunDir;
      uniform float uBass;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;

      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 L = normalize(mat3(1.0) * uSunDir);
        float rim = pow(clamp(0.7 - dot(N, V), 0.0, 1.0), 3.4);
        float sunBias = 0.52 + 0.48 * clamp(dot(N, L) * 0.5 + 0.5, 0.0, 1.0);
        vec3 col = mix(uSecondaryColor, uPrimaryColor, 0.4) * rim * sunBias * (0.95 + uBass * 0.45);
        gl_FragColor = vec4(col, rim * 0.58);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.BackSide,
  });
}
