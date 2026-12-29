import { Vector3, Quaternion } from 'three';
import { surfaceAt } from './terrain.js';
import { overWater } from './water.js';
import { G } from './flight.js';

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const d = new Vector3(), inv = new Quaternion();

/**
 * Bank-to-turn steering: put the target direction in the lift plane, then pull.
 * Shared by enemy pilots and by the player's mouse-aim mode, so both sides are
 * bound by exactly the same aerodynamics.
 */
export function steerToward(ac, direction, { aggression = 1, level = 1 } = {}) {
  d.copy(direction).normalize().applyQuaternion(inv.copy(ac.quat).invert());
  const off = Math.acos(clamp(-d.z, -1, 1));
  let rollError = Math.atan2(d.x, d.y);

  // For small nose-down corrections, push instead of rolling inverted.
  if (off < 0.3 && Math.abs(rollError) > Math.PI / 2) rollError -= Math.sign(rollError) * Math.PI;

  const lateral = off > 0.3 ? off * Math.cos(rollError) : Math.atan2(d.y, -d.z);
  const aligned = clamp(Math.cos(rollError) * 1.5 - 0.2, 0, 1);
  let pitch = clamp(lateral * 4.2, -0.8, 1);
  if (pitch > 0 && off > 0.12) pitch *= Math.max(0.15, aligned);

  const wingsLevel = clamp(ac.right.y * 1.4 + (ac.up.y < 0 ? Math.sign(ac.right.y || 1) * 0.6 : 0), -1, 1);
  const bankIn = clamp(rollError * 1.5, -1, 1);
  const t = clamp((off - 0.02) / 0.1, 0, 1);
  const roll = wingsLevel * level * (1 - t) + bankIn * t + ac.rates.z * 0.12;

  ac.controls.pitch = clamp(pitch, -1, 1) * aggression;
  ac.controls.roll = clamp(roll, -1, 1) * (0.5 + 0.5 * aggression);
  ac.controls.yaw = clamp(Math.atan2(d.x, Math.max(0.05, -d.z)) * 5, -1, 1) * (1 - t * 0.6);
  return off;
}

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
export const headingOf = (v) => Math.atan2(v.x, -v.z), climbOf = (v) => Math.asin(clamp(v.y / (v.length() || 1), -1, 1));

/**
 * The player's autopilot. steerToward() rolls the lift vector onto the target, which is
 * right for a dogfighter but leaves the bank undefined once the error is small. This one
 * works the other way round, like an airliner's: the heading and climb errors ask for an
 * acceleration, gravity is added to it, and the bank is whatever puts the lift along that
 * sum. No error therefore means wings level at 1 g, the one attractor of the system.
 * `path` (0 to 1) says how far to steer the flight path rather than the nose.
 */
export function flyToward(ac, direction, { path = 0 } = {}) {
  if (Math.abs(ac.forward.y) > 0.975) return steerToward(ac, direction); // heading has no meaning straight up
  const c = ac.controls, V = Math.max(60, ac.speed), nose = climbOf(ac.forward);
  const wantClimb = climbOf(direction), climb = nose + (climbOf(ac.vel) - nose) * path;
  const bank = Math.atan2(-ac.right.y, ac.up.y);
  let turn = wrap(headingOf(direction) - headingOf(ac.forward));
  if (Math.abs(turn) > 2.7 && Math.abs(bank) > 0.3) turn = Math.abs(turn) * Math.sign(bank); // target behind: keep turning the way we already are

  // The rudder takes the last degree, so the wings do not rock for it.
  const fine = 0.012, coarse = turn - fine * Math.tanh(turn / fine);
  const most = ac.params.gMax * ac.boost * G;
  const lift = clamp(V * 1.5 * (wantClimb - climb), -3.2 * G, most) + G * Math.cos(climb);
  let side = clamp(V * 0.95 * coarse * Math.cos(climb), -most, most);
  // Pushing the nose down while banked for a small turn cancels out: no lift, no turn, and the jet hangs on its side.
  side *= clamp(lift / G + Math.abs(side) / (2.5 * G), 0, 1); // so level the wings and drop the nose first, unless the turn is a hard one
  const wantBank = Math.atan2(side, Math.max(lift, 0.8 * G - 0.3 * Math.max(0, Math.abs(side) - G)));

  const swing = wrap(wantBank - bank);
  let load = (side * Math.sin(bank) + lift * Math.cos(bank)) / G;
  if (Math.abs(swing) > 0.7) load = Math.max(load, 0); // not lined up yet: roll first, pull after
  const free = ac.up.y, most1 = ac.params.gMax * ac.boost;
  c.pitch = clamp(load >= free ? (load - free) / (most1 - free) : (load - free) / (free - ac.params.gMin), -1, 1);
  c.roll = clamp((swing * 3.1) / ac.params.rollRate, -1, 1);
  c.yaw = clamp(turn * 6 * Math.cos(bank), -1, 1) * clamp(1.4 - Math.abs(bank), 0, 1);
  return ac.forward.angleTo(direction);
}

/**
 * Bends a wanted direction upward when the ground ahead is too close. Enemies use
 * the default margin; the player's simple controls use a thinner one, so flying low stays possible.
 * `sea` replaces the margin over open water by a height to settle at, low enough to dip a wing in a turn.
 */
export function terrainPush(ac, goal, { margin = 170, perSecond = 25, ahead = [1, 2.2, 3.6], softness = 160, sea = null } = {}) {
  let push = 0, wet = Boolean(sea);
  for (const t of ahead) {
    const x = ac.pos.x + ac.vel.x * t, z = ac.pos.z + ac.vel.z * t, over = sea && overWater(x, z);
    if (over) continue; else wet = false;
    const clear = ac.pos.y + ac.vel.y * t - surfaceAt(x, z), need = margin + perSecond * t;
    if (clear < need) push = Math.max(push, Math.min(1.6, (need - clear) / softness));
  }
  if (wet) { // nothing but sea ahead: come down as steeply as you like, but flare like exp(-t / settle) onto the skimming height
    const steepest = -(ac.pos.y - sea.height) / (ac.speed * sea.settle), run = Math.hypot(goal.x, goal.z);
    if (goal.y < steepest * run) goal.y = steepest * run;
    return 0;
  }
  if (push <= 0) return 0;
  const flat = Math.hypot(ac.vel.x, ac.vel.z) || 1;
  goal.normalize().multiplyScalar(Math.max(0, 1 - push));
  goal.x += (ac.vel.x / flat) * push; goal.z += (ac.vel.z / flat) * push;
  goal.y = Math.max(goal.y, 0) + push * 1.3;
  return push;
}
