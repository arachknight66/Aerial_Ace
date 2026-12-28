import { Vector3 } from 'three';
import { heightAt } from './terrain.js';

// A jet skimming the sea. Ground effect makes the last few metres springy, a wing
// that dips in is dragged and pushed back up, and only a real dive breaks the jet.

export const WINGTIP = [8.06, -0.12, 5.4]; // the player's, in body axes
const CUSHION = 5, tip = new Vector3();

export const overWater = (x, z) => heightAt(x, z) < -0.5;

/** How deep each wingtip is under the mean surface, in metres (negative above it), or null over land. */
export function dips(ac, wing = WINGTIP) {
  return [-1, 1].map((side) => {
    tip.set(side * wing[0], wing[1], wing[2]).applyQuaternion(ac.quat).add(ac.pos);
    return { side, pos: tip.clone(), depth: overWater(tip.x, tip.z) ? -tip.y : null };
  });
}

/** Water forces for one step. Leaves ac.wet, the deeper wingtip's depth. Returns true if the jet hit the sea too hard. */
export function skim(ac, dt) {
  ac.wet = 0;
  if (ac.pos.y > 12 || !overWater(ac.pos.x, ac.pos.z)) return false;
  const near = Math.min(1, Math.max(0, 1 - (ac.pos.y - 1.5) / CUSHION));
  if (ac.pos.y < 1 || (ac.pos.y < 3 && ac.vel.y < -28)) return true;
  if (near > 0) ac.vel.y += (60 * near * near - Math.min(0, ac.vel.y) * 6 * near) * dt;
  for (const { side, depth } of dips(ac)) {
    if (depth === null || depth <= 0) continue;
    const d = Math.min(depth, 4);
    ac.wet = Math.max(ac.wet, d);
    ac.vel.multiplyScalar(1 - 0.02 * d * dt);
    ac.rates.z += side * d * 5 * dt; // the right wing in the water rolls the jet left
  }
  return false;
}
