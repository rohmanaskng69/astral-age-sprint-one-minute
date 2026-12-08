// build-video.mjs — Astral Age Sprint: One Minute of Star Magic (REBUILD)
// ---------------------------------------------------------------------------
// Written fresh in this session by the rebuild builder. Original work:
// a deterministic procedural renderer (seeded PRNG, pure function of
// frame index) that draws a 48 s vertical 80s New Age space-magic fantasy
// pilot — nebula skies, a hooded traveller, a glowing sigil, a chrome
// ring, a floating crystal, a star gate and a synthwave sun — plus a
// synthesized additive-synth soundtrack, then encodes both with ffmpeg
// into video.mp4 (720x1280, 24 fps, H.264 + AAC).
//
// Run:  node build-video.mjs        (writes video.mp4 next to this file)
// Requires ffmpeg on the builder's machine only. No network, no external
// assets, no wall clock: same seed -> same pixels -> same video.

import { spawn } from "node:child_process";
import { writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT_MP4 = join(HERE, "video.mp4");

// --- frozen spec ------------------------------------------------------------
const DURATION = 48;          // seconds (brief: 30-90)
const FPS = 24;               // frames per second
const FRAMES = DURATION * FPS; // 1152, exact
const RW = 360, RH = 640;     // render resolution (upscaled by ffmpeg)
const OW = 720, OH = 1280;    // output resolution
const SAMPLE_RATE = 44100;
const SEED = 0x51A7A1;        // fixed seed: every run draws the same sky

// --- tiny utils --------------------------------------------------------------
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rng = mulberry32(SEED);
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;
const sstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const TAU = Math.PI * 2;

// --- 5x7 bitmap font (glyphs drawn from the letter shapes; rows are 5-bit) ---
// Only the letters the titles need.
const FONT = {
  A: [0x0e, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11],
  C: [0x0e, 0x11, 0x10, 0x10, 0x10, 0x11, 0x0e],
  E: [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x1f],
  F: [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x10],
  G: [0x0e, 0x11, 0x10, 0x17, 0x11, 0x11, 0x0f],
  I: [0x0e, 0x04, 0x04, 0x04, 0x04, 0x04, 0x0e],
  L: [0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x1f],
  M: [0x11, 0x1b, 0x15, 0x15, 0x11, 0x11, 0x11],
  N: [0x11, 0x19, 0x15, 0x13, 0x11, 0x11, 0x11],
  O: [0x0e, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  R: [0x1e, 0x11, 0x11, 0x1e, 0x14, 0x12, 0x11],
  S: [0x0f, 0x10, 0x10, 0x0e, 0x01, 0x01, 0x1e],
  T: [0x1f, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04],
  U: [0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  " ": [0, 0, 0, 0, 0, 0, 0],
};

// --- framebuffer -------------------------------------------------------------
function newFb() { return new Uint8ClampedArray(RW * RH * 3); }
function setPx(fb, x, y, r, g, b) {
  if (x < 0 || y < 0 || x >= RW || y >= RH) return;
  const i = (y * RW + x) * 3;
  fb[i] = r; fb[i + 1] = g; fb[i + 2] = b;
}
function addPx(fb, x, y, r, g, b) {
  if (x < 0 || y < 0 || x >= RW || y >= RH) return;
  const i = (y * RW + x) * 3;
  fb[i] += r; fb[i + 1] += g; fb[i + 2] += b; // Uint8ClampedArray saturates
}
function addBlock(fb, x, y, s, r, g, b) {
  for (let dy = 0; dy < s; dy++)
    for (let dx = 0; dx < s; dx++) addPx(fb, x + dx, y + dy, r, g, b);
}
// Bresenham line, additive, with a 1px cross for a slightly thicker stroke.
function drawLine(fb, x0, y0, x1, y1, r, g, b) {
  x0 |= 0; y0 |= 0; x1 |= 0; y1 |= 0;
  const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  for (;;) {
    addPx(fb, x0, y0, r, g, b);
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) { err += dy; x0 += sx; }
    if (e2 <= dx) { err += dx; y0 += sy; }
  }
}
function drawGlowLine(fb, x0, y0, x1, y1, r, g, b) {
  // core bright line + a dim halo line offset by one pixel each way
  drawLine(fb, x0 - 1, y0, x1 - 1, y1, r * 0.25, g * 0.25, b * 0.25);
  drawLine(fb, x0 + 1, y0, x1 + 1, y1, r * 0.25, g * 0.25, b * 0.25);
  drawLine(fb, x0, y0 - 1, x1, y1 - 1, r * 0.25, g * 0.25, b * 0.25);
  drawLine(fb, x0, y0 + 1, x1, y1 + 1, r * 0.25, g * 0.25, b * 0.25);
  drawLine(fb, x0, y0, x1, y1, r, g, b);
}
// Ellipse arc, angle range in radians, brightness scaled by angle for a
// chrome sheen (bright on one side, dim on the other).
function drawEllipseArc(fb, cx, cy, rx, ry, a0, a1, r, g, b, sheen) {
  const steps = Math.max(8, Math.floor((a1 - a0) * Math.max(rx, ry) / 3));
  for (let s = 0; s <= steps; s++) {
    const a = a0 + ((a1 - a0) * s) / steps;
    const bright = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(a * 1.0 + sheen));
    addPx(fb, Math.round(cx + Math.cos(a) * rx), Math.round(cy + Math.sin(a) * ry),
      r * bright, g * bright, b * bright);
  }
}
function drawCircle(fb, cx, cy, rad, r, g, b) {
  drawEllipseArc(fb, cx, cy, rad, rad, 0, TAU, r, g, b, 0);
}
// Scanline polygon fill (even-odd), solid colour.
function fillPolygon(fb, pts, r, g, b) {
  let minY = RH, maxY = 0;
  for (const [, y] of pts) { minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
  minY = Math.max(0, Math.floor(minY)); maxY = Math.min(RH - 1, Math.ceil(maxY));
  for (let y = minY; y <= maxY; y++) {
    const xs = [];
    for (let i = 0; i < pts.length; i++) {
      const [x0, y0] = pts[i], [x1, y1] = pts[(i + 1) % pts.length];
      if ((y0 <= y && y1 > y) || (y1 <= y && y0 > y)) {
        xs.push(x0 + ((y - y0) * (x1 - x0)) / (y1 - y0));
      }
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const xA = Math.max(0, Math.ceil(xs[k])), xB = Math.min(RW - 1, Math.floor(xs[k + 1]));
      for (let x = xA; x <= xB; x++) setPx(fb, x, y, r, g, b);
    }
  }
}
function drawText(fb, text, cx, y, scale, r, g, b) {
  const adv = 6 * scale; // glyph width 5 + 1 gap, times scale
  const totalW = text.length * adv - scale;
  let x = Math.round(cx - totalW / 2);
  for (const ch of text) {
    const glyph = FONT[ch] || FONT[" "];
    for (let row = 0; row < 7; row++) {
      for (let col = 0; col < 5; col++) {
        if (glyph[row] & (1 << (4 - col))) {
          addBlock(fb, x + col * scale, y + row * scale, scale, r, g, b);
        }
      }
    }
    x += adv;
  }
}

// --- precomputed sky ---------------------------------------------------------
// Nebula: three colour variants (indigo / violet-magenta / teal) built from
// seeded radial blobs over a vertical gradient. Crossfaded by act.
const NEBULA_BLOBS = 16;
const blobDefs = [];
for (let i = 0; i < NEBULA_BLOBS; i++) {
  blobDefs.push({
    x: rng() * RW, y: rng() * RH, rad: 90 + rng() * 170,
    warm: rng(), // 0 = cool blue, 1 = warm pink
  });
}
function buildNebula(palette) {
  // palette: [topRGB, bottomRGB, blobCoolRGB, blobWarmRGB]
  const fb = new Float32Array(RW * RH * 3);
  for (let y = 0; y < RH; y++) {
    const gy = y / RH;
    const tr = lerp(palette[0][0], palette[1][0], gy);
    const tg = lerp(palette[0][1], palette[1][1], gy);
    const tb = lerp(palette[0][2], palette[1][2], gy);
    for (let x = 0; x < RW; x++) {
      const i = (y * RW + x) * 3;
      fb[i] = tr; fb[i + 1] = tg; fb[i + 2] = tb;
    }
  }
  for (const bl of blobDefs) {
    const cr = lerp(palette[2][0], palette[3][0], bl.warm);
    const cg = lerp(palette[2][1], palette[3][1], bl.warm);
    const cb = lerp(palette[2][2], palette[3][2], bl.warm);
    const r2 = bl.rad * bl.rad;
    const x0 = Math.max(0, Math.floor(bl.x - bl.rad)), x1 = Math.min(RW - 1, Math.ceil(bl.x + bl.rad));
    const y0 = Math.max(0, Math.floor(bl.y - bl.rad)), y1 = Math.min(RH - 1, Math.ceil(bl.y + bl.rad));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const d2 = (x - bl.x) * (x - bl.x) + (y - bl.y) * (y - bl.y);
        if (d2 >= r2) continue;
        const f = 1 - d2 / r2; // soft falloff
        const w = f * f * 0.55;
        const i = (y * RW + x) * 3;
        fb[i] += cr * w; fb[i + 1] += cg * w; fb[i + 2] += cb * w;
      }
    }
  }
  // clamp into a byte buffer
  const out = new Uint8ClampedArray(RW * RH * 3);
  for (let i = 0; i < out.length; i++) out[i] = clamp(fb[i], 0, 255);
  return out;
}
const NEB_INDIGO = buildNebula([[10, 8, 42], [26, 10, 58], [38, 60, 170], [150, 60, 130]]);
const NEB_VIOLET = buildNebula([[24, 8, 52], [58, 14, 66], [110, 50, 190], [220, 70, 150]]);
const NEB_TEAL = buildNebula([[6, 22, 48], [10, 44, 66], [30, 130, 170], [90, 200, 190]]);

// Starfield: 240 seeded stars + 8 hero stars with cross sparkle.
const STARS = [];
for (let i = 0; i < 240; i++) {
  STARS.push({
    x: rng() * RW, y: rng() * RH * 0.92, size: rng() < 0.12 ? 2 : 1,
    phase: rng() * TAU, speed: 0.6 + rng() * 2.2,
    warm: rng() < 0.25, // a few pink stars
  });
}
const HERO_STARS = [];
for (let i = 0; i < 8; i++) {
  HERO_STARS.push({ x: 30 + rng() * (RW - 60), y: 30 + rng() * (RH * 0.6), phase: rng() * TAU });
}

// Vignette + scanline factors, precomputed once.
const VIG = new Float32Array(RW * RH);
for (let y = 0; y < RH; y++) {
  for (let x = 0; x < RW; x++) {
    const nx = (x / RW - 0.5) * 2, ny = (y / RH - 0.5) * 2;
    const d2 = nx * nx + ny * ny;
    VIG[y * RW + x] = clamp(1 - 0.38 * d2 * d2, 0.45, 1);
  }
}
const ROW_F = new Float32Array(RH);
for (let y = 0; y < RH; y++) ROW_F[y] = y % 2 === 0 ? 1 : 0.94;

// --- the hooded traveller ----------------------------------------------------
// Half-width profile of the silhouette, as (halfWidth, y) fractions of the
// figure height: hood peak -> hood slope -> face -> neck -> shoulder ->
// robe -> flared hem. Mirrored to make the full figure.
const PROFILE = [
  [0.015, 0.00], [0.10, 0.045], [0.155, 0.11], [0.135, 0.17],
  [0.105, 0.215], [0.09, 0.26], [0.20, 0.315], [0.235, 0.42],
  [0.25, 0.58], [0.30, 0.78], [0.335, 1.00],
];
function travellerPoly(cx, topY, h) {
  const pts = [];
  for (const [w, fy] of PROFILE) pts.push([cx + w * h, topY + fy * h]);
  for (let i = PROFILE.length - 1; i >= 0; i--) {
    pts.push([cx - PROFILE[i][0] * h, topY + PROFILE[i][1] * h]);
  }
  return pts;
}
function drawTraveller(fb, t, act3Glow) {
  const cx = RW / 2, h = 250, topY = 300;
  const sway = Math.sin(t * 0.5) * 2;
  // faint violet rim: same silhouette, slightly larger, drawn first
  const rim = travellerPoly(cx + sway, topY, h * 1.035);
  fillPolygon(fb, rim, 96, 70, 150);
  const body = travellerPoly(cx + sway, topY, h);
  fillPolygon(fb, body, 12, 10, 26);
  // face shadow slit: a dim warm glow where the face hides
  addBlock(fb, Math.round(cx + sway) - 2, Math.round(topY + h * 0.10), 4, 70, 55, 95);
  // staff in the right hand, orb on top (acts 2-3)
  const staffX = cx + sway + h * 0.27;
  const orbY = topY + h * 0.06 - (t >= 10 ? Math.min(26, (t - 10) * 3) : 0); // staff lifts
  const staffTop = t >= 10 ? orbY : topY + h * 0.30;
  if (t >= 10) {
    drawLine(fb, Math.round(staffX), Math.round(topY + h * 0.62),
      Math.round(staffX + 6), Math.round(staffTop), 150, 120, 90);
    const orbR = 7 + (t >= 14 ? 3 * Math.sin(t * 2) : 0);
    const glow = act3Glow ? 1 : sstep(10, 14, t);
    for (let r = orbR + 10; r > 0; r--) {
      const f = (1 - r / (orbR + 10)) * 90 * glow;
      drawCircle(fb, Math.round(staffX + 6), Math.round(orbY), r, f * 0.9, f * 0.8, f);
    }
    drawCircle(fb, Math.round(staffX + 6), Math.round(orbY), Math.max(3, orbR),
      255 * glow, 240 * glow, 200 * glow);
  }
}

// --- sigil, crystal, chrome ring, star gate, sun -----------------------------
function drawSigil(fb, cx, cy, rad, t, alpha) {
  const col = (m) => [200 * m * alpha, 170 * m * alpha, 255 * m * alpha];
  drawGlowLine(fb, cx - rad, cy, cx + rad, cy, ...col(0.5));
  drawGlowLine(fb, cx, cy - rad, cx, cy + rad, ...col(0.5));
  drawCircle(fb, cx, cy, rad, ...col(0.9));
  drawCircle(fb, cx, cy, rad * 0.72, ...col(0.7));
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * TAU + t * 0.15;
    const x0 = cx + Math.cos(a) * rad * 0.72, y0 = cy + Math.sin(a) * rad * 0.72;
    const x1 = cx + Math.cos(a) * rad * 0.88, y1 = cy + Math.sin(a) * rad * 0.88;
    drawLine(fb, Math.round(x0), Math.round(y0), Math.round(x1), Math.round(y1), ...col(0.9));
  }
  // 8-point star: two squares, one rotated 45 deg
  const s = rad * 0.5;
  const sq = (rot) => {
    const pts = [];
    for (let k = 0; k < 4; k++) {
      const a = rot + (k / 4) * TAU + Math.PI / 4;
      pts.push([cx + Math.cos(a) * s, cy + Math.sin(a) * s]);
    }
    return pts;
  };
  for (const rot of [0, Math.PI / 4]) {
    const p = sq(rot);
    for (let k = 0; k < 4; k++) {
      drawLine(fb, Math.round(p[k][0]), Math.round(p[k][1]),
        Math.round(p[(k + 1) % 4][0]), Math.round(p[(k + 1) % 4][1]), ...col(1));
    }
  }
  addBlock(fb, Math.round(cx) - 2, Math.round(cy) - 2, 4, 255 * alpha, 240 * alpha, 210 * alpha);
}
function drawCrystal(fb, t, alpha) {
  const cx = 108 + Math.sin(t * 0.4) * 6;
  const cy = 300 + Math.sin(t * 0.9) * 9 - 40;
  const s = 34;
  const pts = [
    [cx, cy - s], [cx + s * 0.55, cy - s * 0.1], [cx + s * 0.4, cy + s * 0.8],
    [cx - s * 0.4, cy + s * 0.8], [cx - s * 0.55, cy - s * 0.1],
  ];
  // glow halo
  for (let r = s + 18; r > s; r -= 4) {
    drawEllipseArc(fb, cx, cy, r * 0.6, r, 0, TAU, 30 * alpha, 90 * alpha, 110 * alpha, 0);
  }
  fillPolygon(fb, pts, Math.round(40 * alpha + 20), Math.round(120 * alpha + 30), Math.round(160 * alpha + 40));
  drawLine(fb, Math.round(cx), Math.round(cy - s), Math.round(cx), Math.round(cy + s * 0.8), 200 * alpha, 250 * alpha, 255 * alpha);
  drawLine(fb, Math.round(cx - s * 0.55), Math.round(cy - s * 0.1), Math.round(cx + s * 0.55), Math.round(cy - s * 0.1), 160 * alpha, 220 * alpha, 255 * alpha);
  drawLine(fb, Math.round(cx), Math.round(cy - s), Math.round(cx + s * 0.55), Math.round(cy - s * 0.1), 120 * alpha, 200 * alpha, 240 * alpha);
  drawLine(fb, Math.round(cx), Math.round(cy - s), Math.round(cx - s * 0.55), Math.round(cy - s * 0.1), 120 * alpha, 200 * alpha, 240 * alpha);
}
function drawChromeRing(fb, t, alpha) {
  const cx = RW / 2, cy = 300;
  const rx = 128, ry = 46;
  const sheen = t * 1.6; // rotating highlight
  drawEllipseArc(fb, cx, cy, rx, ry, 0, TAU, 190 * alpha, 200 * alpha, 215 * alpha, sheen);
  drawEllipseArc(fb, cx, cy + 1, rx, ry, 0, TAU, 150 * alpha, 160 * alpha, 175 * alpha, sheen);
  drawEllipseArc(fb, cx, cy, rx - 7, ry - 6, 0, TAU, 120 * alpha, 130 * alpha, 150 * alpha, sheen + 1.2);
  drawEllipseArc(fb, cx, cy + 1, rx - 7, ry - 6, 0, TAU, 90 * alpha, 100 * alpha, 120 * alpha, sheen + 1.2);
  // bright travelling arc
  const a0 = sheen % TAU;
  drawEllipseArc(fb, cx, cy, rx - 3, ry - 3, a0, a0 + 1.1, 255 * alpha, 250 * alpha, 255 * alpha, 0);
}
function drawGate(fb, t, alpha) {
  const cx = RW / 2, cy = 300;
  const flare = sstep(32, 38, t);
  for (let k = 0; k < 3; k++) {
    const rad = 60 + k * 34 + flare * 26 + Math.sin(t * 1.3 + k) * 3;
    drawCircle(fb, cx, cy, rad, 150 * alpha, 120 * alpha, 255 * alpha);
    drawCircle(fb, cx, cy, rad * 0.94, 90 * alpha, 70 * alpha, 200 * alpha);
  }
  // radial light spokes
  for (let k = 0; k < 16; k++) {
    const a = (k / 16) * TAU + t * 0.1;
    const r0 = 30 + flare * 20, r1 = 150 + flare * 30;
    drawLine(fb, Math.round(cx + Math.cos(a) * r0), Math.round(cy + Math.sin(a) * r0),
      Math.round(cx + Math.cos(a) * r1), Math.round(cy + Math.sin(a) * r1),
      60 * alpha, 50 * alpha, 120 * alpha);
  }
  // bright core
  const core = 26 + flare * 22;
  for (let r = core; r > 0; r--) {
    const f = (1 - r / core) * 200 * alpha;
    drawCircle(fb, cx, cy, r, f, f * 0.9, f);
  }
}
function drawSun(fb, t) {
  const cy = lerp(560, 462, sstep(36, 44, t));
  const cx = RW / 2, rad = 108;
  for (let y = Math.floor(cy - rad); y <= Math.ceil(cy + rad); y++) {
    if (y < 0 || y >= RH) continue;
    const dy = (y - cy) / rad;
    if (Math.abs(dy) > 1) continue;
    const half = Math.sqrt(1 - dy * dy) * rad;
    // stripe gaps in the lower half
    if (dy > 0.05) {
      const band = Math.floor((y - cy) / 11);
      if (band % 2 === 1 && (y - cy) % 11 < 6) continue;
    }
    const warm = clamp(0.5 - dy * 0.5, 0, 1); // 1 at top (gold) -> 0 at bottom (pink)
    const r = 255, g = 70 + 120 * warm, b = 150 - 90 * warm;
    for (let x = Math.floor(cx - half); x <= Math.ceil(cx + half); x++) {
      setPx(fb, x, y, r, g, b); // replace, not add: stays a coloured sun
    }
  }
}

// --- frame render --------------------------------------------------------------
function nebulaFor(t) {
  // returns [bufferA, bufferB, mix] for the act's crossfade
  if (t < 10) return [NEB_INDIGO, NEB_INDIGO, 0];
  if (t < 16) return [NEB_INDIGO, NEB_VIOLET, (t - 10) / 6];
  if (t < 24) return [NEB_VIOLET, NEB_VIOLET, 0];
  if (t < 32) return [NEB_VIOLET, NEB_TEAL, (t - 24) / 8];
  return [NEB_TEAL, NEB_TEAL, 0];
}
function renderFrame(t, fb) {
  const [na, nb, mix] = nebulaFor(t);
  const n = RW * RH * 3;
  if (mix === 0) {
    fb.set(na);
  } else {
    for (let i = 0; i < n; i++) fb[i] = na[i] + (nb[i] - na[i]) * mix;
  }
  // stars
  for (const s of STARS) {
    const tw = 0.55 + 0.45 * Math.sin(TAU * s.speed * t + s.phase);
    const b = 150 * tw;
    if (s.warm) addPx(fb, Math.round(s.x), Math.round(s.y), b, b * 0.55, b * 0.75);
    else addPx(fb, Math.round(s.x), Math.round(s.y), b * 0.9, b * 0.95, b);
    if (s.size === 2) {
      addPx(fb, Math.round(s.x) + 1, Math.round(s.y), b * 0.5, b * 0.5, b * 0.5);
      addPx(fb, Math.round(s.x), Math.round(s.y) + 1, b * 0.5, b * 0.5, b * 0.5);
    }
  }
  for (const h of HERO_STARS) {
    const tw = 0.6 + 0.4 * Math.sin(TAU * 0.9 * t + h.phase);
    const b = 200 * tw;
    const x = Math.round(h.x), y = Math.round(h.y);
    addPx(fb, x, y, b, b, b);
    addPx(fb, x - 2, y, b * 0.4, b * 0.4, b * 0.4);
    addPx(fb, x + 2, y, b * 0.4, b * 0.4, b * 0.4);
    addPx(fb, x, y - 2, b * 0.4, b * 0.4, b * 0.4);
    addPx(fb, x, y + 2, b * 0.4, b * 0.4, b * 0.4);
  }
  // act 3 backdrop: sun, then the gate in front of it
  if (t >= 33) drawSun(fb, t);
  if (t >= 32) drawGate(fb, t, sstep(32, 34, t));
  // act 2 set pieces
  if (t >= 20 && t < 31) drawChromeRing(fb, t, sstep(20, 22, t) * (1 - sstep(29.5, 31, t)));
  if (t >= 16 && t < 30) drawCrystal(fb, t, sstep(16, 18, t) * (1 - sstep(28, 30, t)));
  if (t >= 14 && t < 33) {
    const orbX = RW / 2 + 250 * 0.27 + 6, orbY = 300 + 250 * 0.06 - Math.min(26, Math.max(0, t - 10) * 3);
    drawSigil(fb, Math.round(orbX), Math.round(orbY), 26 + sstep(14, 20, t) * 44, t,
      sstep(14, 17, t) * (1 - sstep(31, 33, t)));
  }
  // the traveller: present from the first shot to the last
  const travAlpha = sstep(0.6, 2.2, t);
  if (travAlpha > 0) drawTraveller(fb, t, t >= 32);
  // titles
  const titleA = sstep(2.5, 3.5, t) * (1 - sstep(8.5, 10, t));
  if (titleA > 0.02) {
    drawText(fb, "ASTRAL AGE", RW / 2, 84, 4, 235 * titleA, 220 * titleA, 255 * titleA);
    drawText(fb, "ONE MINUTE OF STAR MAGIC", RW / 2, 128, 2, 190 * titleA, 170 * titleA, 230 * titleA);
  }
  const endA = sstep(42, 43.5, t);
  if (endA > 0.02) {
    drawText(fb, "ASTRAL AGE", RW / 2, 46, 4, 240 * endA, 225 * endA, 255 * endA);
    drawText(fb, "ONE MINUTE OF STAR MAGIC", RW / 2, 90, 2, 200 * endA, 180 * endA, 235 * endA);
  }
  // fade in from black, fade out at the very end
  const fade = sstep(0, 1.8, t) * (1 - sstep(47, 48, t));
  if (fade < 1) {
    for (let i = 0; i < n; i++) fb[i] *= fade;
  }
  // vignette + scanlines
  for (let y = 0; y < RH; y++) {
    const rf = ROW_F[y];
    for (let x = 0; x < RW; x++) {
      const i = (y * RW + x) * 3;
      const f = VIG[y * RW + x] * rf;
      fb[i] *= f; fb[i + 1] *= f; fb[i + 2] *= f;
    }
  }
}

// --- soundtrack ----------------------------------------------------------------
// Deterministic additive synth: Dm9 -> Bbmaj7 -> Fmaj7 -> Cadd9 pads (12 s
// each), a low drone, a pentatonic shimmer arpeggio, and whooshes at the
// act turns. Sine LUT + phase accumulation; stereo with a slight detune.
const SIN_LUT = new Float32Array(65536);
for (let i = 0; i < 65536; i++) SIN_LUT[i] = Math.sin((i / 65536) * TAU);
const LUT_MASK = 65535;
function sinLut(phase) { return SIN_LUT[Math.floor(phase * 65536 / TAU) & LUT_MASK]; }

const CHORDS = [
  [146.83, 174.61, 220.0, 261.63, 329.63], // Dm9
  [116.54, 146.83, 174.61, 220.0, 261.63], // Bbmaj7 (Bb2 D3 F3 A3 C4)
  [87.31, 110.0, 130.81, 164.81, 196.0],   // Fmaj7 (F2 A2 C3 E3 G3)
  [130.81, 164.81, 196.0, 220.0, 293.66],  // Cadd9 (C3 E3 G3 A3 D4)
];
const ARP_NOTES = [587.33, 698.46, 880.0, 1046.5, 880.0, 698.46]; // D5 F5 A5 C6
function synthAudio() {
  const total = DURATION * SAMPLE_RATE;
  const pcm = new Int16Array(total * 2);
  const noise = new Float32Array(total);
  const nrng = mulberry32(SEED ^ 0x9e3779b9);
  for (let i = 0; i < total; i++) noise[i] = nrng() * 2 - 1;
  // one-pole lowpass state for the whoosh noise
  let lp = 0;
  for (let s = 0; s < total; s++) {
    const t = s / SAMPLE_RATE;
    const chordIdx = Math.min(3, Math.floor(t / 12));
    const chord = CHORDS[chordIdx];
    const localT = t - chordIdx * 12;
    const env = sstep(0, 2.5, localT) * (1 - sstep(10.5, 12, localT));
    let left = 0, right = 0;
    for (const f of chord) {
      const p = TAU * f * t;
      const v = sinLut(p) + 0.4 * sinLut(p * 2) + 0.15 * sinLut(p * 3.01);
      left += v * 0.055 * env;
      right += (sinLut(p * 1.003) + 0.4 * sinLut(p * 2.006)) * 0.055 * env;
    }
    // drone: root an octave down, slow breathing
    const drone = sinLut(TAU * (chord[0] / 2) * t) * 0.09 * (0.7 + 0.3 * Math.sin(TAU * 0.05 * t));
    left += drone; right += drone;
    // shimmer arpeggio: one note every 0.5 s, exponential decay
    const step = Math.floor(t * 2);
    const stepT = t - step * 0.5;
    const note = ARP_NOTES[step % ARP_NOTES.length];
    const aenv = Math.exp(-stepT * 4) * (stepT < 0.5 ? 1 : 0);
    left += sinLut(TAU * note * t) * 0.06 * aenv;
    right += sinLut(TAU * note * 1.002 * t) * 0.06 * aenv;
    // whooshes at the act turns (t = 10 and 32), 1.5 s each
    let whoosh = 0;
    for (const wt of [10, 32]) {
      const dt = t - wt;
      if (dt >= 0 && dt < 1.5) {
        const wenv = Math.sin((dt / 1.5) * Math.PI);
        lp += 0.08 * (noise[s] - lp);
        whoosh += lp * 0.5 * wenv;
      }
    }
    left += whoosh; right += whoosh * 0.9;
    // master fade in/out + soft clip
    const master = sstep(0, 1, t) * (1 - sstep(DURATION - 1, DURATION, t));
    left = Math.tanh(left * 1.4) * 0.85 * master;
    right = Math.tanh(right * 1.4) * 0.85 * master;
    pcm[s * 2] = clamp(Math.round(left * 32767), -32768, 32767);
    pcm[s * 2 + 1] = clamp(Math.round(right * 32767), -32768, 32767);
  }
  return pcm;
}
function writeWav(path, pcm) {
  const dataBytes = pcm.length * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + dataBytes, 4); buf.write("WAVE", 8);
  buf.write("fmt ", 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(2, 22); buf.writeUInt32LE(SAMPLE_RATE, 24);
  buf.writeUInt32LE(SAMPLE_RATE * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34);
  buf.write("data", 36); buf.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < pcm.length; i++) buf.writeInt16LE(pcm[i], 44 + i * 2);
  writeFileSync(path, buf);
}

// --- encode --------------------------------------------------------------------
function runFfmpeg(wavPath) {
  return new Promise((resolve, reject) => {
    const args = [
      "-y", "-nostdin",
      "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", `${RW}x${RH}`, "-r", String(FPS),
      "-i", "pipe:0",
      "-i", wavPath,
      "-vf", `scale=${OW}:${OH}:flags=lanczos`,
      "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "20", "-preset", "medium",
      "-profile:v", "high", "-level", "4.0", "-r", String(FPS), "-g", "48",
      "-c:a", "aac", "-b:a", "128k", "-ar", "44100", "-ac", "2",
      "-shortest", "-movflags", "+faststart",
      "-metadata", "creation_time=",
      OUT_MP4,
    ];
    const proc = spawn("ffmpeg", args, { stdio: ["pipe", "ignore", "pipe"] });
    let stderr = "";
    proc.stderr.on("data", (d) => { stderr += d; });
    proc.on("error", reject);
    proc.on("close", (code) => {
      if (code !== 0) reject(new Error(`ffmpeg exited ${code}: ${stderr.slice(-2000)}`));
      else resolve();
    });
    const fb = newFb();
    let i = 0;
    const writeNext = () => {
      while (i < FRAMES) {
        renderFrame(i / FPS, fb);
        const ok = proc.stdin.write(Buffer.from(fb)); // copy: fb is reused next frame
        i++;
        if (!ok) { proc.stdin.once("drain", writeNext); return; }
      }
      proc.stdin.end();
    };
    writeNext();
  });
}

async function main() {
  console.log(`rendering ${FRAMES} frames (${DURATION}s @ ${FPS}fps, ${RW}x${RH}) ...`);
  const t0 = Date.now();
  const wavPath = join(tmpdir(), `astral-age-${SEED}.wav`);
  writeWav(wavPath, synthAudio());
  console.log(`audio written in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  await runFfmpeg(wavPath);
  console.log(`video written in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  console.log(OUT_MP4);
}

main().catch((e) => { console.error(e); process.exit(1); });
