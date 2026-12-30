/**
 * Pure Node asset generator for HOLO-DECK 09:
 * - public/textures/earth_land.png (2048x1024 RGBA from Natural Earth GeoJSON)
 * - public/textures/earth_night.png (2048x1024 RGBA city night lights masked to land)
 * - src-tauri/icons/{32x32,128x128,128x128@2x,icon}.png + icon.ico
 * - extensions/models/sentinel-drone.glb (11-mesh futuristic tactical drone)
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

// ---------- Minimal pure-Node PNG encoder ----------
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  const crcInput = Buffer.concat([typeBuf, data]);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePNG(width, height, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter None
    Buffer.from(rgba.buffer, rgba.byteOffset + y * stride, stride).copy(
      raw,
      y * (stride + 1) + 1
    );
  }
  const compressed = zlib.deflateSync(raw, { level: 6 });
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", compressed),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---------- Windows ICO encoder wrapping PNG frames ----------
function encodeICO(pngEntries) {
  // pngEntries: [{ size, png: Buffer }]
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // icon type
  header.writeUInt16LE(pngEntries.length, 4);

  const dir = Buffer.alloc(16 * pngEntries.length);
  let offset = 6 + dir.length;
  for (let i = 0; i < pngEntries.length; i++) {
    const { size, png } = pngEntries[i];
    const base = i * 16;
    dir[base] = size >= 256 ? 0 : size;
    dir[base + 1] = size >= 256 ? 0 : size;
    dir[base + 2] = 0;
    dir[base + 3] = 0;
    dir.writeUInt16LE(1, base + 4); // planes
    dir.writeUInt16LE(32, base + 6); // bpp
    dir.writeUInt32LE(png.length, base + 8);
    dir.writeUInt32LE(offset, base + 12);
    offset += png.length;
  }
  return Buffer.concat([header, dir, ...pngEntries.map((e) => e.png)]);
}

// ---------- Deterministic hash noise ----------
function hash2D(x, y) {
  let n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function smoothNoise(x, y) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2D(ix, iy);
  const b = hash2D(ix + 1, iy);
  const c = hash2D(ix, iy + 1);
  const d = hash2D(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm(x, y) {
  let val = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < 4; i++) {
    val += smoothNoise(x * freq, y * freq) * amp;
    freq *= 2.02;
    amp *= 0.5;
  }
  return val;
}

// ---------- 1. Earth Land & Night-Light Textures ----------
function rasterizeRing(mask, width, height, ring, val) {
  const pts = ring.map(([lon, lat]) => [
    ((lon + 180) / 360) * width,
    ((90 - lat) / 180) * height,
  ]);
  if (pts.length < 3) return;

  let minY = height;
  let maxY = 0;
  for (const [, y] of pts) {
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const yStart = Math.max(0, Math.floor(minY));
  const yEnd = Math.min(height - 1, Math.ceil(maxY));

  const intersections = [];
  for (let y = yStart; y <= yEnd; y++) {
    const sy = y + 0.5;
    intersections.length = 0;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [x1, y1] = pts[i];
      const [x2, y2] = pts[j];
      if ((y1 <= sy && y2 > sy) || (y2 <= sy && y1 > sy)) {
        const t = (sy - y1) / (y2 - y1);
        intersections.push(x1 + t * (x2 - x1));
      }
    }
    intersections.sort((a, b) => a - b);
    for (let k = 0; k + 1 < intersections.length; k += 2) {
      const xStart = Math.max(0, Math.floor(intersections[k]));
      const xEnd = Math.min(width - 1, Math.ceil(intersections[k + 1]));
      const rowOff = y * width;
      for (let x = xStart; x <= xEnd; x++) {
        mask[rowOff + x] = val;
      }
    }
  }
}

function generateEarthTextures() {
  const geoPath = path.join(ROOT, "scripts", "ne_110m_land.geojson");
  const geo = JSON.parse(fs.readFileSync(geoPath, "utf8"));
  const W = 2048;
  const H = 1024;
  const landMask = new Uint8Array(W * H);

  for (const feature of geo.features) {
    const geom = feature.geometry;
    if (!geom) continue;
    if (geom.type === "Polygon") {
      geom.coordinates.forEach((ring, idx) =>
        rasterizeRing(landMask, W, H, ring, idx === 0 ? 1 : 0)
      );
    } else if (geom.type === "MultiPolygon") {
      for (const poly of geom.coordinates) {
        poly.forEach((ring, idx) =>
          rasterizeRing(landMask, W, H, ring, idx === 0 ? 1 : 0)
        );
      }
    }
  }

  // Compute land RGBA (R=land, G=coast edge, B=topo noise)
  const landRGBA = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const idx = y * W + x;
      const isLand = landMask[idx];
      let edge = 0;
      if (isLand) {
        for (let dy = -2; dy <= 2 && !edge; dy++) {
          const ny = Math.max(0, Math.min(H - 1, y + dy));
          for (let dx = -2; dx <= 2; dx++) {
            const nx = (x + dx + W) % W;
            if (!landMask[ny * W + nx]) {
              edge = Math.abs(dx) <= 1 && Math.abs(dy) <= 1 ? 255 : 145;
              break;
            }
          }
        }
      }
      const topo = isLand
        ? Math.min(255, Math.floor(fbm(x * 0.018, y * 0.018) * 255))
        : 0;
      const o = idx * 4;
      landRGBA[o] = isLand ? 255 : 0;
      landRGBA[o + 1] = edge;
      landRGBA[o + 2] = topo;
      landRGBA[o + 3] = 255;
    }
  }

  // Major world metro clusters [lon, lat, intensity, radiusDeg]
  const cities = [
    // East Asia
    [121.47, 31.23, 1.0, 5.2], [116.4, 39.9, 1.0, 5.0], [113.26, 23.13, 1.0, 4.8],
    [114.17, 22.32, 0.95, 3.0], [120.15, 30.28, 0.85, 3.2], [118.8, 32.06, 0.85, 3.6],
    [104.07, 30.67, 0.8, 3.8], [106.55, 29.56, 0.78, 3.5], [114.3, 30.59, 0.82, 3.5],
    [108.94, 34.34, 0.72, 3.0], [123.43, 41.8, 0.7, 3.2], [126.64, 45.75, 0.65, 2.8],
    [117.2, 39.13, 0.88, 3.2], [120.38, 36.07, 0.78, 3.2], [113.62, 34.75, 0.76, 3.2],
    [121.56, 25.03, 0.9, 2.4], [139.69, 35.69, 1.0, 4.2], [135.5, 34.69, 0.92, 3.2],
    [136.91, 35.18, 0.8, 2.6], [130.4, 33.59, 0.7, 2.4], [141.35, 43.06, 0.6, 2.0],
    [126.98, 37.57, 0.98, 3.2], [129.04, 35.18, 0.75, 2.2],
    // SE Asia & South Asia
    [103.82, 1.35, 0.92, 2.2], [100.5, 13.75, 0.85, 3.0], [106.85, -6.21, 0.9, 3.5],
    [120.98, 14.6, 0.86, 2.8], [106.63, 10.82, 0.82, 2.8], [105.85, 21.03, 0.78, 2.6],
    [101.69, 3.14, 0.8, 2.4], [77.21, 28.61, 1.0, 5.2], [72.88, 19.08, 0.96, 4.0],
    [88.36, 22.57, 0.9, 4.0], [77.59, 12.97, 0.88, 3.4], [80.27, 13.08, 0.82, 3.2],
    [78.49, 17.39, 0.82, 3.2], [74.36, 31.52, 0.86, 3.6], [67.0, 24.86, 0.82, 3.2],
    [90.41, 23.81, 0.88, 3.5], [72.57, 23.02, 0.8, 3.2], [80.95, 26.85, 0.84, 3.8],
    // Middle East & Africa
    [55.27, 25.2, 0.95, 2.8], [46.68, 24.71, 0.85, 3.2], [51.39, 35.69, 0.88, 3.6],
    [44.36, 33.31, 0.8, 3.2], [34.78, 32.09, 0.86, 2.4], [39.19, 21.49, 0.75, 2.8],
    [28.98, 41.01, 0.94, 3.4], [32.86, 39.93, 0.78, 2.8], [31.24, 30.04, 0.96, 3.6],
    [3.38, 6.52, 0.78, 2.8], [28.05, -26.2, 0.85, 3.2], [18.42, -33.92, 0.72, 2.4],
    [36.82, -1.29, 0.65, 2.4], [38.76, 9.03, 0.58, 2.2], [-7.59, 33.57, 0.72, 2.8],
    [3.06, 36.75, 0.72, 2.8], [10.18, 36.81, 0.7, 2.4], [13.23, -8.84, 0.52, 2.0],
    // Europe
    [-0.13, 51.51, 1.0, 4.2], [2.35, 48.86, 1.0, 4.4], [4.9, 52.37, 0.95, 3.4],
    [6.96, 50.94, 0.94, 3.8], [13.4, 52.52, 0.92, 3.8], [11.58, 48.14, 0.86, 3.2],
    [9.19, 45.46, 0.95, 3.8], [12.5, 41.9, 0.9, 3.4], [-3.7, 40.42, 0.9, 3.4],
    [2.17, 41.39, 0.86, 3.0], [-9.14, 38.72, 0.78, 2.6], [16.37, 48.21, 0.84, 3.0],
    [14.44, 50.08, 0.82, 2.8], [21.01, 52.23, 0.86, 3.6], [19.04, 47.5, 0.8, 2.8],
    [26.1, 44.43, 0.76, 2.8], [23.73, 37.98, 0.76, 2.6], [30.52, 50.45, 0.82, 3.4],
    [37.62, 55.76, 1.0, 5.0], [30.34, 59.93, 0.88, 3.2], [18.07, 59.33, 0.78, 2.8],
    [10.75, 59.91, 0.7, 2.4], [12.57, 55.68, 0.82, 2.6], [-6.26, 53.35, 0.76, 2.4],
    [60.6, 56.84, 0.68, 3.0], [82.93, 55.01, 0.62, 2.6],
    // North America
    [-74.0, 40.71, 1.0, 5.4], [-71.06, 42.36, 0.92, 3.6], [-77.04, 38.91, 0.95, 4.0],
    [-87.63, 41.88, 0.98, 4.8], [-83.05, 42.33, 0.88, 3.6], [-79.38, 43.65, 0.9, 3.8],
    [-73.57, 45.5, 0.82, 3.2], [-80.19, 25.76, 0.9, 3.2], [-84.39, 33.75, 0.9, 4.2],
    [-95.37, 29.76, 0.94, 4.2], [-96.8, 32.78, 0.94, 4.4], [-97.74, 30.27, 0.8, 3.2],
    [-104.99, 39.74, 0.82, 3.6], [-112.07, 33.45, 0.86, 3.4], [-118.24, 34.05, 1.0, 4.6],
    [-117.16, 32.72, 0.86, 2.8], [-122.42, 37.77, 0.94, 3.6], [-122.33, 47.61, 0.86, 3.2],
    [-123.12, 49.28, 0.76, 2.8], [-114.07, 51.04, 0.68, 2.8], [-99.13, 19.43, 0.96, 4.0],
    [-103.35, 20.66, 0.76, 3.0], [-100.32, 25.69, 0.78, 3.0], [-82.37, 23.11, 0.68, 2.4],
    // South America
    [-46.63, -23.55, 0.98, 4.2], [-43.17, -22.91, 0.9, 3.2], [-47.88, -15.79, 0.7, 3.0],
    [-38.52, -12.97, 0.7, 2.8], [-34.88, -8.05, 0.72, 2.6], [-58.38, -34.6, 0.94, 4.0],
    [-70.67, -33.45, 0.84, 3.0], [-77.04, -12.05, 0.78, 2.8], [-74.07, 4.71, 0.76, 3.0],
    [-66.9, 10.48, 0.74, 2.6], [-78.47, -0.18, 0.6, 2.4],
    // Oceania
    [151.21, -33.87, 0.92, 3.2], [144.96, -37.81, 0.86, 2.8], [153.03, -27.47, 0.78, 2.6],
    [115.86, -31.95, 0.72, 2.4], [174.76, -36.85, 0.72, 2.4],
  ];

  const nightRGBA = new Uint8Array(W * H * 4);
  for (const [lon, lat, intensity, radDeg] of cities) {
    const cx = ((lon + 180) / 360) * W;
    const cy = ((90 - lat) / 180) * H;
    const radPx = Math.max(4, (radDeg / 360) * W);
    const x0 = Math.floor(cx - radPx);
    const x1 = Math.ceil(cx + radPx);
    const y0 = Math.max(0, Math.floor(cy - radPx));
    const y1 = Math.min(H - 1, Math.ceil(cy + radPx));

    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const wx = ((x % W) + W) % W;
        const idx = y * W + wx;
        if (!landMask[idx]) continue;
        const dx = x - cx;
        const dy = y - cy;
        const d = Math.sqrt(dx * dx + dy * dy) / radPx;
        if (d >= 1) continue;
        const glow = Math.pow(1 - d, 2.1) * intensity;
        const spark = hash2D(wx * 1.13, y * 1.71) > 0.72 ? 1.55 : 0.78;
        const micro = 0.55 + 0.45 * smoothNoise(wx * 0.25, y * 0.25);
        const v = Math.min(1, glow * spark * micro);
        const o = idx * 4;
        // Warm sodium-vapor / amber city glow
        nightRGBA[o] = Math.min(255, nightRGBA[o] + Math.floor(v * 255));
        nightRGBA[o + 1] = Math.min(255, nightRGBA[o + 1] + Math.floor(v * 195));
        nightRGBA[o + 2] = Math.min(255, nightRGBA[o + 2] + Math.floor(v * 110));
        nightRGBA[o + 3] = 255;
      }
    }
  }
  // Ensure alpha 255 across entire texture
  for (let i = 3; i < nightRGBA.length; i += 4) {
    nightRGBA[i] = 255;
  }

  fs.writeFileSync(
    path.join(ROOT, "public", "textures", "earth_land.png"),
    encodePNG(W, H, landRGBA)
  );
  fs.writeFileSync(
    path.join(ROOT, "public", "textures", "earth_night.png"),
    encodePNG(W, H, nightRGBA)
  );
  console.log("Generated earth_land.png & earth_night.png (2048x1024)");
}

// ---------- 2. App Icons (Concentric Holo Reticle) ----------
function renderIconRGBA(size) {
  const rgba = new Uint8Array(size * size * 4);
  const cx = (size - 1) / 2;
  const cy = (size - 1) / 2;
  const half = size / 2;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x - cx) / half;
      const dy = (y - cy) / half;
      const r = Math.sqrt(dx * dx + dy * dy);
      const ang = Math.atan2(dy, dx);

      // Rounded square dark background mask
      const ax = Math.abs(dx);
      const ay = Math.abs(dy);
      const cornerR = 0.28;
      const qx = Math.max(ax - (0.94 - cornerR), 0);
      const qy = Math.max(ay - (0.94 - cornerR), 0);
      const boxDist = Math.sqrt(qx * qx + qy * qy) - cornerR;

      const o = (y * size + x) * 4;
      if (boxDist > 0.02) {
        rgba[o] = rgba[o + 1] = rgba[o + 2] = rgba[o + 3] = 0;
        continue;
      }

      // Base void gradient
      let cr = 3 + (1 - Math.min(1, r)) * 10;
      let cg = 8 + (1 - Math.min(1, r)) * 32;
      let cb = 14 + (1 - Math.min(1, r)) * 38;

      // Subtle border glow
      if (boxDist > -0.05) {
        cr += 0;
        cg += 140;
        cb += 130;
      }

      // Outer segmented reticle ring
      const seg = Math.cos(ang * 4) > -0.35;
      if (seg && Math.abs(r - 0.68) < 0.045) {
        const w = 1 - Math.abs(r - 0.68) / 0.045;
        cr += 0 * w;
        cg += 240 * w;
        cb += 200 * w;
      }

      // Inner tilted orbital ring
      const er = Math.sqrt((dx * 0.95 + dy * 0.31) ** 2 + ((-dx * 0.31 + dy * 0.95) * 1.95) ** 2);
      if (Math.abs(er - 0.54) < 0.035) {
        const w = 1 - Math.abs(er - 0.54) / 0.035;
        cr += 56 * w;
        cg += 189 * w;
        cb += 248 * w;
      }

      // Core hexagon/diamond glow
      const coreGlow = Math.exp(-r * r * 14);
      cr += 230 * coreGlow;
      cg += 255 * coreGlow;
      cb += 235 * coreGlow;

      // Sharp ring around core
      if (Math.abs(r - 0.3) < 0.025) {
        const w = 1 - Math.abs(r - 0.3) / 0.025;
        cg += 220 * w;
        cb += 195 * w;
      }

      rgba[o] = Math.min(255, Math.floor(cr));
      rgba[o + 1] = Math.min(255, Math.floor(cg));
      rgba[o + 2] = Math.min(255, Math.floor(cb));
      rgba[o + 3] = boxDist > 0 ? Math.floor((1 - boxDist / 0.02) * 255) : 255;
    }
  }
  return rgba;
}

function generateIcons() {
  const iconDir = path.join(ROOT, "src-tauri", "icons");
  const sizes = [
    { size: 32, name: "32x32.png" },
    { size: 128, name: "128x128.png" },
    { size: 256, name: "128x128@2x.png" },
    { size: 512, name: "icon.png" },
  ];
  const icoEntries = [];
  for (const { size, name } of sizes) {
    const png = encodePNG(size, size, renderIconRGBA(size));
    fs.writeFileSync(path.join(iconDir, name), png);
    if (size <= 256) {
      icoEntries.push({ size, png });
    }
  }
  // Add 16x16 & 48x48 to ICO for sharp taskbar rendering
  icoEntries.unshift({ size: 16, png: encodePNG(16, 16, renderIconRGBA(16)) });
  icoEntries.splice(2, 0, { size: 48, png: encodePNG(48, 48, renderIconRGBA(48)) });
  fs.writeFileSync(path.join(iconDir, "icon.ico"), encodeICO(icoEntries));
  console.log("Generated Tauri icons & icon.ico");
}

// ---------- 3. Procedural Multi-Mesh Sentinel Drone GLB ----------
function buildBoxGeometry(sx, sy, sz, tx = 0, ty = 0, tz = 0) {
  const hx = sx / 2;
  const hy = sy / 2;
  const hz = sz / 2;
  const faces = [
    { n: [0, 0, 1], v: [[-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz]] },
    { n: [0, 0, -1], v: [[hx, -hy, -hz], [-hx, -hy, -hz], [-hx, hy, -hz], [hx, hy, -hz]] },
    { n: [1, 0, 0], v: [[hx, -hy, hz], [hx, -hy, -hz], [hx, hy, -hz], [hx, hy, hz]] },
    { n: [-1, 0, 0], v: [[-hx, -hy, -hz], [-hx, -hy, hz], [-hx, hy, hz], [-hx, hy, -hz]] },
    { n: [0, 1, 0], v: [[-hx, hy, hz], [hx, hy, hz], [hx, hy, -hz], [-hx, hy, -hz]] },
    { n: [0, -1, 0], v: [[-hx, -hy, -hz], [hx, -hy, -hz], [hx, -hy, hz], [-hx, -hy, hz]] },
  ];
  const pos = [];
  const norm = [];
  const idx = [];
  let base = 0;
  for (const f of faces) {
    for (const v of f.v) {
      pos.push(v[0] + tx, v[1] + ty, v[2] + tz);
      norm.push(f.n[0], f.n[1], f.n[2]);
    }
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    base += 4;
  }
  return { pos, norm, idx };
}

function buildCylinderGeometry(rTop, rBot, height, segs, tx = 0, ty = 0, tz = 0) {
  const hy = height / 2;
  const pos = [];
  const norm = [];
  const idx = [];
  let base = 0;

  // Side wall
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2;
    const a1 = ((i + 1) / segs) * Math.PI * 2;
    const c0 = Math.cos(a0), s0 = Math.sin(a0);
    const c1 = Math.cos(a1), s1 = Math.sin(a1);
    pos.push(
      rBot * c0 + tx, -hy + ty, rBot * s0 + tz,
      rBot * c1 + tx, -hy + ty, rBot * s1 + tz,
      rTop * c1 + tx, hy + ty, rTop * s1 + tz,
      rTop * c0 + tx, hy + ty, rTop * s0 + tz
    );
    norm.push(c0, 0, s0, c1, 0, s1, c1, 0, s1, c0, 0, s0);
    idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
    base += 4;
  }
  // Top cap
  const topCenter = base;
  pos.push(tx, hy + ty, tz);
  norm.push(0, 1, 0);
  base++;
  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    pos.push(rTop * Math.cos(a) + tx, hy + ty, rTop * Math.sin(a) + tz);
    norm.push(0, 1, 0);
  }
  for (let i = 0; i < segs; i++) {
    idx.push(topCenter, topCenter + 1 + ((i + 1) % segs), topCenter + 1 + i);
  }
  base += segs;
  // Bottom cap
  const botCenter = base;
  pos.push(tx, -hy + ty, tz);
  norm.push(0, -1, 0);
  base++;
  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    pos.push(rBot * Math.cos(a) + tx, -hy + ty, rBot * Math.sin(a) + tz);
    norm.push(0, -1, 0);
  }
  for (let i = 0; i < segs; i++) {
    idx.push(botCenter, botCenter + 1 + i, botCenter + 1 + ((i + 1) % segs));
  }
  return { pos, norm, idx };
}

function generateSentinelDroneGLB() {
  const parts = [
    { name: "ChassisCore", color: [0.09, 0.16, 0.22, 1], geom: buildBoxGeometry(1.1, 0.42, 1.7, 0, 0, 0) },
    { name: "TopArmorPlate", color: [0.16, 0.28, 0.36, 1], geom: buildBoxGeometry(0.95, 0.18, 1.4, 0, 0.34, -0.05) },
    { name: "BottomKeel", color: [0.12, 0.2, 0.26, 1], geom: buildBoxGeometry(0.7, 0.2, 1.15, 0, -0.34, 0.05) },
    { name: "SensorPod", color: [0.0, 0.85, 0.72, 1], geom: buildCylinderGeometry(0.24, 0.28, 0.26, 16, 0, -0.06, 0.96) },
    { name: "ThrusterRing_L", color: [0.22, 0.72, 0.95, 1], geom: buildCylinderGeometry(0.32, 0.28, 0.42, 16, -0.82, 0.0, -0.45) },
    { name: "ThrusterRing_R", color: [0.22, 0.72, 0.95, 1], geom: buildCylinderGeometry(0.32, 0.28, 0.42, 16, 0.82, 0.0, -0.45) },
    { name: "WingBlade_FL", color: [0.18, 0.32, 0.42, 1], geom: buildBoxGeometry(1.15, 0.09, 0.38, -1.05, 0.08, 0.48) },
    { name: "WingBlade_FR", color: [0.18, 0.32, 0.42, 1], geom: buildBoxGeometry(1.15, 0.09, 0.38, 1.05, 0.08, 0.48) },
    { name: "WingBlade_RL", color: [0.14, 0.25, 0.34, 1], geom: buildBoxGeometry(0.92, 0.08, 0.32, -0.95, 0.14, -0.78) },
    { name: "WingBlade_RR", color: [0.14, 0.25, 0.34, 1], geom: buildBoxGeometry(0.92, 0.08, 0.32, 0.95, 0.14, -0.78) },
    { name: "AntennaArray", color: [0.95, 0.72, 0.2, 1], geom: buildCylinderGeometry(0.03, 0.06, 0.75, 8, 0, 0.72, -0.48) },
  ];

  const chunks = [];
  const bufferViews = [];
  const accessors = [];
  const materials = [];
  const meshes = [];
  const nodes = [];
  let byteOffset = 0;

  const pushBuf = (buf, target) => {
    const pad = (4 - (buf.length % 4)) % 4;
    const padded = pad ? Buffer.concat([buf, Buffer.alloc(pad)]) : buf;
    const bvIdx = bufferViews.length;
    bufferViews.push({ buffer: 0, byteOffset, byteLength: buf.length, target });
    chunks.push(padded);
    byteOffset += padded.length;
    return bvIdx;
  };

  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    const posArr = new Float32Array(p.geom.pos);
    const normArr = new Float32Array(p.geom.norm);
    const idxArr = new Uint16Array(p.geom.idx);

    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let k = 0; k < posArr.length; k += 3) {
      for (let a = 0; a < 3; a++) {
        if (posArr[k + a] < min[a]) min[a] = posArr[k + a];
        if (posArr[k + a] > max[a]) max[a] = posArr[k + a];
      }
    }

    const posBV = pushBuf(Buffer.from(posArr.buffer), 34962);
    const normBV = pushBuf(Buffer.from(normArr.buffer), 34962);
    const idxBV = pushBuf(Buffer.from(idxArr.buffer), 34963);

    const posAcc = accessors.length;
    accessors.push({ bufferView: posBV, componentType: 5126, count: posArr.length / 3, type: "VEC3", min, max });
    const normAcc = accessors.length;
    accessors.push({ bufferView: normBV, componentType: 5126, count: normArr.length / 3, type: "VEC3" });
    const idxAcc = accessors.length;
    accessors.push({ bufferView: idxBV, componentType: 5123, count: idxArr.length, type: "SCALAR" });

    const matIdx = materials.length;
    materials.push({
      name: `${p.name}_Mat`,
      pbrMetallicRoughness: {
        baseColorFactor: p.color,
        metallicFactor: 0.72,
        roughnessFactor: 0.28,
      },
      emissiveFactor: p.name === "SensorPod" ? [0, 0.45, 0.38] : [0, 0, 0],
    });

    const meshIdx = meshes.length;
    meshes.push({
      name: p.name,
      primitives: [{ attributes: { POSITION: posAcc, NORMAL: normAcc }, indices: idxAcc, material: matIdx }],
    });

    nodes.push({ name: p.name, mesh: meshIdx });
  }

  const binBuf = Buffer.concat(chunks);
  const gltf = {
    asset: { version: "2.0", generator: "HOLO-DECK-09 Asset Pipeline" },
    scene: 0,
    scenes: [{ name: "SentinelDrone", nodes: nodes.map((_, i) => i) }],
    nodes,
    meshes,
    materials,
    accessors,
    bufferViews,
    buffers: [{ byteLength: binBuf.length }],
  };

  let jsonBuf = Buffer.from(JSON.stringify(gltf), "utf8");
  const jsonPad = (4 - (jsonBuf.length % 4)) % 4;
  if (jsonPad) jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(jsonPad, 0x20)]);

  const totalLen = 12 + 8 + jsonBuf.length + 8 + binBuf.length;
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0); // "glTF"
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(totalLen, 8);

  const jsonHdr = Buffer.alloc(8);
  jsonHdr.writeUInt32LE(jsonBuf.length, 0);
  jsonHdr.writeUInt32LE(0x4e4f534a, 4); // "JSON"

  const binHdr = Buffer.alloc(8);
  binHdr.writeUInt32LE(binBuf.length, 0);
  binHdr.writeUInt32LE(0x004e4942, 4); // "BIN\0"

  const outPath = path.join(ROOT, "extensions", "models", "sentinel-drone.glb");
  fs.writeFileSync(outPath, Buffer.concat([header, jsonHdr, jsonBuf, binHdr, binBuf]));
  console.log(`Generated sentinel-drone.glb (${totalLen} bytes, ${parts.length} meshes)`);
}

generateEarthTextures();
generateIcons();
generateSentinelDroneGLB();
