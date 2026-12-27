import { Vector3 } from 'three';
import { G } from './flight.js';

export const MUZZLE = 1050;
const r = new Vector3(), v = new Vector3();

/**
 * Where must the gun point? In the shooter's inertial frame the target moves at
 * v = vt - vs, so solve |r + v t| = u t for the smallest positive t (Galilean
 * relativity does the work), then raise the aim by the gravity drop.
 * Returns the time of flight, or null if there is no solution.
 */
export function leadPoint(shooter, target, out, muzzle = MUZZLE) {
  r.subVectors(target.pos, shooter.pos);
  v.subVectors(target.vel, shooter.vel);
  const a = v.lengthSq() - muzzle * muzzle, b = 2 * r.dot(v), c = r.lengthSq();
  const disc = b * b - 4 * a * c;
  if (disc < 0 || Math.abs(a) < 1e-6) return null;
  const root = Math.sqrt(disc);
  const t0 = (-b - root) / (2 * a), t1 = (-b + root) / (2 * a);
  const t = Math.min(t0 > 0 ? t0 : Infinity, t1 > 0 ? t1 : Infinity);
  if (!Number.isFinite(t)) return null;
  out.copy(shooter.pos).add(r).addScaledVector(v, t);
  out.y += 0.5 * G * t * t;
  return t;
}

/** Closest approach of two points over a step, given relative start and motion. */
export function closestApproach(rel, relMotion) {
  const m2 = relMotion.lengthSq();
  const t = m2 > 0 ? Math.min(1, Math.max(0, -rel.dot(relMotion) / m2)) : 0;
  return { t, dist: Math.sqrt(Math.max(0, rel.lengthSq() + 2 * t * rel.dot(relMotion) + t * t * m2)) };
}

const los = new Vector3(), vr = new Vector3(), omega = new Vector3();
/**
 * Proportional navigation: accelerate in proportion to the rotation rate of the
 * line of sight. If that rate is zero, you are already on a collision course.
 */
export function proportionalNavigation(pos, vel, targetPos, targetVel, N, out) {
  los.subVectors(targetPos, pos);
  vr.subVectors(targetVel, vel);
  omega.crossVectors(los, vr).divideScalar(Math.max(1, los.lengthSq()));
  return out.crossVectors(vr, omega).multiplyScalar(N);
}
