import { Vector3, Quaternion } from 'three';
import { surfaceAt } from './terrain.js';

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

/**
 * Bends a wanted direction upward when the ground ahead is too close. Enemies use
 * the default margin; the player's simple controls use a thinner one, so flying low stays possible.
 */
export function terrainPush(ac, goal, { margin = 170, perSecond = 25, ahead = [1, 2.2, 3.6], softness = 160 } = {}) {
  let push = 0;
  for (const t of ahead) {
    const clear = ac.pos.y + ac.vel.y * t - surfaceAt(ac.pos.x + ac.vel.x * t, ac.pos.z + ac.vel.z * t), need = margin + perSecond * t;
    if (clear < need) push = Math.max(push, Math.min(1.6, (need - clear) / softness));
  }
  if (push <= 0) return 0;
  const flat = Math.hypot(ac.vel.x, ac.vel.z) || 1;
  goal.normalize().multiplyScalar(Math.max(0, 1 - push));
  goal.x += (ac.vel.x / flat) * push; goal.z += (ac.vel.z / flat) * push;
  goal.y = Math.max(goal.y, 0) + push * 1.3;
  return push;
}
