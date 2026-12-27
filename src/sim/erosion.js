// Hydraulic erosion. Rain falls on the raw heightfield as droplets that roll
// downhill, pick up soil while they run fast, and drop it where they slow down.
// Ravines, spurs and debris fans come out of that rule; nobody draws them.

const X0 = -9600, S0 = 3000, CELL = 32, W = 600, H = 1580;
const DROPS = 300000, LIFE = 46, INERTIA = 0.06, CAPACITY = 5, ERODE = 0.32, DEPOSIT = 0.28, EVAPORATE = 0.022, MIN_SLOPE = 0.012;

let delta = null, flow = null;
const done = new Map(); // finished maps, 7 MB each, so going back to one is instant
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);

/** `raw(x, z)` is the terrain before rain; `hold(x, z)` is 0 where rock must not move. */
export function erode(id, raw, hold) {
  if (done.has(id)) { [delta, flow] = done.get(id); return; }
  const n = W * H, h = new Float32Array(n), wet = new Float32Array(n), base = new Float32Array(n);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) base[j * W + i] = h[j * W + i] = raw(X0 + i * CELL, -(S0 + j * CELL)) / CELL; // in cell units, so slopes are true
  let seed = 90210;
  const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);

  for (let k = 0; k < DROPS; k++) {
    let x = 1 + rnd() * (W - 3), y = 1 + rnd() * (H - 3), dx = 0, dy = 0, speed = 1, water = 1, soil = 0;
    if (h[(y | 0) * W + (x | 0)] < 2) continue; // rain on the flats does no work
    for (let t = 0; t < LIFE; t++) {
      const i = x | 0, j = y | 0, u = x - i, v = y - j, c = j * W + i;
      const a = h[c], b = h[c + 1], d = h[c + W], e = h[c + W + 1];
      const gx = (b - a) * (1 - v) + (e - d) * v, gy = (d - a) * (1 - u) + (e - b) * u;
      const here = a * (1 - u) * (1 - v) + b * u * (1 - v) + d * (1 - u) * v + e * u * v;
      dx = dx * INERTIA - gx * (1 - INERTIA); dy = dy * INERTIA - gy * (1 - INERTIA);
      const len = Math.hypot(dx, dy);
      if (len < 1e-6) break;
      dx /= len; dy /= len;
      const nx = x + dx, ny = y + dy;
      if (nx < 1 || ny < 1 || nx >= W - 2 || ny >= H - 2) break;
      const p = nx | 0, q = ny | 0, f = nx - p, g = ny - q, m = q * W + p;
      const next = h[m] * (1 - f) * (1 - g) + h[m + 1] * f * (1 - g) + h[m + W] * (1 - f) * g + h[m + W + 1] * f * g;
      const drop = here - next;
      const room = Math.max(drop, MIN_SLOPE) * speed * water * CAPACITY;
      let change; // positive lays soil down here, negative digs
      if (drop < 0) change = Math.min(soil, -drop);
      else if (soil > room) change = (soil - room) * DEPOSIT;
      else change = -Math.min((room - soil) * ERODE, drop) * 0.5;
      soil -= change;
      h[c] += change * (1 - u) * (1 - v); h[c + 1] += change * u * (1 - v); h[c + W] += change * (1 - u) * v; h[c + W + 1] += change * u * v;
      wet[c] += water;
      speed = Math.sqrt(Math.max(0.01, speed * speed * 0.9 + drop * 4)); water *= 1 - EVAPORATE;
      x = nx; y = ny;
    }
  }

  const d = new Float32Array(n); flow = new Float32Array(n);
  for (let j = 1; j < H - 1; j++) for (let i = 1; i < W - 1; i++) {
    const c = j * W + i, edge = clamp01(Math.min(i, j, W - 1 - i, H - 1 - j) / 24);
    // One smoothing tap removes single-cell pits a 32 m grid cannot represent.
    const s = (4 * (h[c] - base[c]) + (h[c - 1] - base[c - 1]) + (h[c + 1] - base[c + 1]) + (h[c - W] - base[c - W]) + (h[c + W] - base[c + W])) / 8;
    d[c] = Math.max(-90, Math.min(45, s * CELL)) * edge * hold(X0 + i * CELL, -(S0 + j * CELL));
    flow[c] = 1 - Math.exp(-wet[c] / 14);
  }
  delta = d; done.set(id, [d, flow]);
}

/** Quadratic B-spline lookup: smooth slopes, so no grid shows in the lighting. */
function sample(field, x, z) {
  if (!field) return 0;
  const gx = (x - X0) / CELL, gy = (-z - S0) / CELL, i = Math.round(gx), j = Math.round(gy);
  if (i < 1 || j < 1 || i > W - 2 || j > H - 2) return 0;
  const u = gx - i, v = gy - j, c = j * W + i;
  const a0 = 0.5 * (0.5 - u) ** 2, a1 = 0.75 - u * u, a2 = 0.5 * (0.5 + u) ** 2;
  const row = (r) => field[r - 1] * a0 + field[r] * a1 + field[r + 1] * a2;
  return row(c - W) * 0.5 * (0.5 - v) ** 2 + row(c) * (0.75 - v * v) + row(c + W) * 0.5 * (0.5 + v) ** 2;
}

export const erosionAt = (x, z) => sample(delta, x, z);
/** 0 on dry ground, near 1 in a stream bed. */
export const flowAt = (x, z) => sample(flow, x, z);
