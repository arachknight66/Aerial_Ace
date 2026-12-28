import * as THREE from 'three';
import { shared } from './atmosphere.js';

// The colour of the sky, from first principles. Air molecules scatter light as
// 1/wavelength^4 (Rayleigh), haze droplets scatter it forward (Mie), and ozone
// absorbs a little orange. Integrating those along each line of sight gives blue
// noons and red horizons from one set of constants. Nothing here is painted.

const RAYLEIGH = [5.802e-6, 13.558e-6, 33.1e-6], HR = 8000;
const MIE = 7e-6, MIE_LOSS = 7.8e-6, HM = 1200, G = 0.78;
const OZONE = [0.65e-6, 1.881e-6, 0.085e-6];
const RG = 6360e3, RT = 6460e3, SUN = 5.4; // SUN: irradiance above the air, in display units
const N = 48;

const reach = (r, mu, R) => { const d = r * r * (mu * mu - 1) + R * R; return d < 0 ? -1 : -r * mu + Math.sqrt(d); };
const hitsGround = (r, mu) => mu < 0 && r * r * (mu * mu - 1) + RG * RG >= 0;

function opticalDepth(r, mu, steps = 24) {
  const L = reach(r, mu, RT), out = [0, 0, 0];
  for (let i = 0; i < steps; i++) { // square spacing: most of the air is near the start
    const a = (i / steps) ** 2, b = ((i + 1) / steps) ** 2, t = (a + b) / 2 * L, dt = (b - a) * L;
    const h = Math.sqrt(r * r + t * t + 2 * r * mu * t) - RG;
    const air = Math.exp(-h / HR), haze = Math.exp(-h / HM), ozone = Math.max(0, 1 - Math.abs(h - 25000) / 15000);
    for (let c = 0; c < 3; c++) out[c] += (RAYLEIGH[c] * air + MIE_LOSS * haze + OZONE[c] * ozone) * dt;
  }
  return out;
}

/** Sunlight surviving to height h with the sun at sine-elevation mu. */
export function transmittance(h, mu) {
  if (hitsGround(RG + h, mu)) return [0, 0, 0];
  return opticalDepth(RG + h, mu).map((x) => Math.exp(-x));
}

let table; // transmittance over (height, sun angle); the atmosphere never changes, so once is enough
const TH = 24, TM = 96;
function lookup(h, mu, out) {
  if (!table) {
    table = new Float32Array(TH * TM * 3);
    for (let i = 0; i < TH; i++) for (let j = 0; j < TM; j++) table.set(transmittance((i / (TH - 1)) ** 2 * 1e5, -0.2 + 1.2 * (j / (TM - 1)) ** 2), (i * TM + j) * 3);
  }
  const a = Math.min(TH - 1.001, Math.sqrt(Math.max(0, h) / 1e5) * (TH - 1)), b = Math.min(TM - 1.001, Math.sqrt(Math.max(0, (mu + 0.2) / 1.2)) * (TM - 1));
  const i = a | 0, j = b | 0, u = a - i, v = b - j, q = (i * TM + j) * 3, w = q + TM * 3;
  for (let c = 0; c < 3; c++) out[c] = (table[q + c] * (1 - v) + table[q + 3 + c] * v) * (1 - u) + (table[w + c] * (1 - v) + table[w + 3 + c] * v) * u;
}

const T = [0, 0, 0], M = [0, 0, 0];
/**
 * Radiance arriving along one direction. `el` is elevation, `az` the angle from the
 * sun. Returns [r, g, b, haze]; haze is kept apart so its sharp glow can be shaped per pixel.
 */
export function scatter(el, az, sunEl, h0 = 400, steps = 22) {
  const r0 = RG + h0, mu = Math.sin(el), muS = Math.sin(sunEl);
  const nu = Math.cos(el) * Math.cos(sunEl) * Math.cos(az) + mu * muS;
  const L = reach(r0, mu, RT), rayleigh = 3 / (16 * Math.PI) * (1 + nu * nu), out = [0, 0, 0, 0], tau = [0, 0, 0];
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) ** 2, b = ((i + 1) / steps) ** 2, t = (a + b) / 2 * L, dt = (b - a) * L;
    const r = Math.sqrt(r0 * r0 + t * t + 2 * r0 * mu * t), h = r - RG, up = (r0 * muS + t * nu) / r;
    const air = Math.exp(-h / HR), haze = Math.exp(-h / HM), ozone = Math.max(0, 1 - Math.abs(h - 25000) / 15000);
    lookup(h, up, T); lookup(h, Math.min(1, Math.max(up, 0) + 0.18), M);
    const glow = Math.min(1, Math.max(0, (up + 0.12) / 0.3)); // light that has already bounced once or more
    for (let c = 0; c < 3; c++) {
      const loss = (RAYLEIGH[c] * air + MIE_LOSS * haze + OZONE[c] * ozone) * dt, here = Math.exp(-tau[c] - loss / 2) * dt * SUN;
      out[c] += here * (RAYLEIGH[c] * air * (T[c] * rayleigh + M[c] * glow * 0.045) + MIE * haze * M[c] * glow * 0.035);
      if (c === 1) out[3] += here * MIE * haze * T[1];
      tau[c] += loss;
    }
  }
  return out;
}

const lut = new Float32Array(N * N * 4), half = new Uint16Array(N * N * 4);
const texture = new THREE.DataTexture(half, N, N, THREE.RGBAFormat, THREE.HalfFloatType);
texture.minFilter = texture.magFilter = THREE.LinearFilter;
shared.uSkyLut.value = texture;
const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const n = new THREE.Vector3();

const Y = (v) => [0.282095, 0.488603 * v.y, 0.488603 * v.z, 0.488603 * v.x, 1.092548 * v.x * v.y, 1.092548 * v.y * v.z, 0.315392 * (3 * v.z * v.z - 1), 1.092548 * v.x * v.z, 0.546274 * (v.x * v.x - v.y * v.y)];
const COSINE = [1, 2 / 3, 2 / 3, 2 / 3, 0.25, 0.25, 0.25, 0.25, 0.25]; // clamped-cosine lobe / pi

/**
 * Solves the sky for one sun position and hands every shader the results: a lookup
 * table, the direct sunlight, and the whole sky's light as spherical harmonics.
 * Returns the exposure an adapted eye would settle on.
 */
export function solveSky(sunDir, albedo = [0.13, 0.12, 0.085], dim = 1) {
  const tint = dim < 1 ? [dim * 0.62, dim * 0.84, dim * 1.2] : [1, 1, 1]; // rods see blue best, which is why moonlight looks blue
  const sunEl = Math.asin(sunDir.y);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) lut.set(scatter((j / (N - 1)) ** 2 * Math.PI / 2 + 0.002, i / (N - 1) * Math.PI, sunEl), (j * N + i) * 4);
  for (let i = 0; i < lut.length; i++) lut[i] *= i % 4 < 3 ? tint[i % 4] : dim * 0.5;
  for (let i = 0; i < lut.length; i++) half[i] = THREE.DataUtils.toHalfFloat(lut[i]);
  texture.needsUpdate = true;

  const direct = transmittance(400, sunDir.y).map((x, k) => x * tint[k]), peak = Math.max(...direct, 1e-4);
  shared.uSunLight.value.setRGB(...direct).multiplyScalar(SUN / Math.PI);
  shared.uSunColor.value.setRGB(...direct).multiplyScalar(dim < 1 ? 0.3 / peak : 1 / Math.max(0.55, peak)); shared.uStars.value = dim < 1 ? 1 : 0;
  shared.uMieTint.value.setRGB(...direct).multiplyScalar(1 / Math.max(1e-3, direct[1]));
  const at = (i, j) => lut.subarray((j * N + i) * 4, (j * N + i) * 4 + 3);
  shared.uZenith.value.setRGB(...at(24, N - 1));
  shared.uHorizon.value.setRGB(0, 0, 0);
  for (let i = 0; i < N; i++) { const c = at(i, 9); shared.uHorizon.value.r += c[0] / N; shared.uHorizon.value.g += c[1] / N; shared.uHorizon.value.b += c[2] / N; }

  // Project the sky, and the ground it lights, onto nine spherical harmonics.
  const sh = shared.uSH.value; sh.forEach((v) => v.set(0, 0, 0));
  const sunAz = Math.atan2(sunDir.z, sunDir.x), down = [0, 0, 0], A = 24, E = 12;
  const add = (dir, c, dw) => Y(dir).forEach((y, k) => { const w = y * dw * COSINE[k]; sh[k].x += c[0] * w; sh[k].y += c[1] * w; sh[k].z += c[2] * w; });
  for (let pass = 0; pass < 2; pass++) for (let j = 0; j < E; j++) for (let i = 0; i < A; i++) {
    const el = (j + 0.5) / E * Math.PI / 2, az = (i + 0.5) / A * 2 * Math.PI, dw = Math.cos(el) * (Math.PI / 2 / E) * (2 * Math.PI / A);
    if (pass === 0) {
      const c = scatterAt(el, az > Math.PI ? 2 * Math.PI - az : az, sunEl);
      n.set(Math.cos(el) * Math.cos(sunAz + az), Math.sin(el), Math.cos(el) * Math.sin(sunAz + az)); add(n, c, dw);
      for (let k = 0; k < 3; k++) down[k] += c[k] * Math.sin(el) * dw / Math.PI;
    } else {
      n.set(Math.cos(el) * Math.cos(az), -Math.sin(el), Math.cos(el) * Math.sin(az));
      add(n, albedo.map((q, k) => q * (down[k] + direct[k] * SUN / Math.PI * sunDir.y)), dw);
    }
  }
  shared.uFill.value.setRGB(sh[0].x, sh[0].y, sh[0].z).multiplyScalar(0.282095);
  shared.uBounce.value.setRGB(...albedo.map((q, k) => q * (down[k] + direct[k] * SUN / Math.PI * sunDir.y)));

  const grey = 0.18 * (lum(down) + lum(direct) * SUN / Math.PI * (0.25 + sunDir.y * 0.75));
  return Math.min(1.75, 0.8 * (0.2 / grey) ** 0.5);
}

function scatterAt(el, az, sunEl) { // from the finished table, with the haze lobe folded back in
  const j = Math.round(Math.sqrt(Math.max(0, el - 0.002) / (Math.PI / 2)) * (N - 1)), i = Math.round(az / Math.PI * (N - 1)), k = (j * N + i) * 4;
  const nu = Math.cos(el) * Math.cos(sunEl) * Math.cos(az) + Math.sin(el) * Math.sin(sunEl), phase = (1 - G * G) / (4 * Math.PI * (1 + G * G - 2 * G * nu) ** 1.5), m = shared.uMieTint.value;
  return [lut[k] + lut[k + 3] * phase * m.r, lut[k + 1] + lut[k + 3] * phase * m.g, lut[k + 2] + lut[k + 3] * phase * m.b];
}
