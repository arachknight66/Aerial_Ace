import { Vector3, Quaternion } from 'three';

// Six-degree-of-freedom kinematics with real aerodynamic forces. Moments are
// replaced by a fly-by-wire rate controller, which is how a modern relaxed-
// stability fighter actually feels: the stick commands load factor, not elevator.
//
// Body axes: +X right wing, +Y canopy, -Z nose. SI units throughout.

export const G = 9.81;
const DEG = Math.PI / 180;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

export const airDensity = (h) => 1.225 * Math.exp(-Math.max(0, h) / 9000);
export const speedOfSound = (h) => 340.3 - 0.0041 * clamp(h, 0, 11000);

export const FIGHTER = {
  mass: 12000, area: 38,
  liftSlope: 3.6, stallAlpha: 26 * DEG,
  cd0: 0.026, inducedK: 0.115, brakeDrag: 0.07,
  thrustDry: 80e3, thrustBurner: 142e3,
  gMax: 9, gMin: -3.5,
  rollRate: 230 * DEG, yawRate: 20 * DEG,
};

/** Lift coefficient: linear, then a separated-flow branch past the stall. */
export function liftCoefficient(alpha, p = FIGHTER) {
  const a = Math.abs(alpha);
  if (a <= p.stallAlpha) return p.liftSlope * alpha;
  const peak = p.liftSlope * p.stallAlpha;
  const separated = 1.0 * Math.sin(2 * a);
  const t = clamp((a - p.stallAlpha) / (12 * DEG), 0, 1);
  return Math.sign(alpha) * (peak + (separated - peak) * t);
}

export function dragCoefficient(cl, alpha, mach, brake, p = FIGHTER) {
  const m = clamp((mach - 0.86) / 0.24, 0, 1);
  const waveRise = 1 + 1.7 * m * m * (3 - 2 * m);
  const separated = Math.abs(alpha) > p.stallAlpha ? 1.4 * Math.sin(alpha) ** 2 : 0;
  return p.cd0 * waveRise + p.inducedK * cl * cl + separated + brake * p.brakeDrag;
}

const X = new Vector3(1, 0, 0), Y = new Vector3(0, 1, 0), NZ = new Vector3(0, 0, -1);
const bodyVel = new Vector3(), inv = new Quaternion(), force = new Vector3();
const vhat = new Vector3(), liftDir = new Vector3(), dq = new Quaternion(), axis = new Vector3();

export class Aircraft {
  constructor({ pos, quat, speed = 250, params = FIGHTER }) {
    this.params = params;
    this.pos = pos.clone();
    this.quat = quat ? quat.clone() : new Quaternion();
    this.vel = NZ.clone().applyQuaternion(this.quat).multiplyScalar(speed);
    this.rates = new Vector3(); // body angular velocity, rad/s
    this.controls = { pitch: 0, roll: 0, yaw: 0, burner: 0, brake: 0, throttle: 0.7 };
    this.spool = 0.7; // engine state, lags the throttle; above 1 means afterburner
    this.alpha = 0.03; this.beta = 0; this.load = 1; this.mach = 0.75; this.stalled = false;
    this.right = X.clone(); this.up = Y.clone(); this.forward = NZ.clone();
    this.override = null; this.boost = 1; this.push = 1; // set by maneuver.js: direct body rates, extra g, extra thrust
    this.updateAxes();
  }

  updateAxes() {
    this.right.copy(X).applyQuaternion(this.quat);
    this.up.copy(Y).applyQuaternion(this.quat);
    this.forward.copy(NZ).applyQuaternion(this.quat);
  }

  get speed() { return this.vel.length(); }

  /** Energy height h + v^2/2g: the currency every dogfight is fought in. */
  get specificEnergy() { return this.pos.y + this.vel.lengthSq() / (2 * G); }

  step(dt) {
    const p = this.params, c = this.controls;
    const V = Math.max(1, this.vel.length());
    const rho = airDensity(this.pos.y);
    const qS = 0.5 * rho * V * V * p.area;
    const weight = p.mass * G;

    bodyVel.copy(this.vel).applyQuaternion(inv.copy(this.quat).invert());
    this.alpha = Math.atan2(-bodyVel.y, -bodyVel.z);
    this.beta = Math.asin(clamp(bodyVel.x / V, -1, 1));
    this.mach = V / speedOfSound(this.pos.y);

    // --- forces
    const most = (Math.max(p.gMax * this.boost, 9.5) * p.mass * G) / qS; // structure: slats and vents spill anything above this
    const cl = clamp(liftCoefficient(this.alpha, p), -most, most);
    const cd = dragCoefficient(cl, this.alpha, this.mach, c.brake, p);
    const want = c.brake > 0.5 ? 0.12 : c.burner > 0.5 ? 1.6 : clamp(c.throttle, 0, 1);
    this.spool += (want - this.spool) * (1 - Math.exp(-dt / 0.55));
    const dry = Math.min(1, this.spool) * p.thrustDry;
    const wet = clamp((this.spool - 1) / 0.6, 0, 1) * (p.thrustBurner - p.thrustDry);
    const thrust = this.push * (dry + wet) * Math.pow(rho / 1.225, 0.7);

    vhat.copy(this.vel).divideScalar(V);
    liftDir.crossVectors(this.right, vhat);
    if (liftDir.lengthSq() > 1e-6) liftDir.normalize(); else liftDir.copy(this.up);
    force.set(0, -weight, 0)
      .addScaledVector(liftDir, cl * qS)
      .addScaledVector(vhat, -Math.min(cd * qS, 9 * weight)) // past the stall, vents and slats keep the structure under 9 g
      .addScaledVector(this.right, -1.3 * this.beta * qS)
      .addScaledVector(this.forward, thrust);
    this.load = (cl * qS) / weight;
    this.stalled = Math.abs(this.alpha) > p.stallAlpha * 0.97 && this.load < 1.2;

    this.vel.addScaledVector(force, dt / p.mass); // semi-implicit Euler: symplectic,
    this.pos.addScaledVector(this.vel, dt);       // so ballistic arcs keep their energy

    // --- fly-by-wire
    const authority = clamp(qS / (0.5 * 1.225 * 115 * 115 * p.area), 0.06, 1);
    const gUp = this.up.y;
    const loadCmd = c.pitch >= 0 ? gUp + c.pitch * (p.gMax * this.boost - gUp) : gUp - c.pitch * (p.gMin - gUp);
    const alphaCmd = clamp((loadCmd * weight) / (qS * p.liftSlope), -13 * DEG, p.stallAlpha * 0.95);
    // Rate that holds alpha constant while the velocity vector curves, plus a correction.
    const steady = ((this.load - gUp) * G) / V;
    const pitchCmd = clamp(steady + 5.5 * (alphaCmd - this.alpha), -1.6, 1.6);
    const rollCmd = -c.roll * p.rollRate * authority;
    const yawCmd = -c.yaw * p.yawRate * authority - 2.2 * this.beta * authority + (G * this.right.y) / V;

    const lag = (tau) => 1 - Math.exp(-dt / tau), [x, y, z] = this.override ?? [pitchCmd, yawCmd, rollCmd];
    this.rates.x += (x - this.rates.x) * lag(0.12);
    this.rates.y += (y - this.rates.y) * lag(0.2);
    this.rates.z += (z - this.rates.z) * lag(0.13);

    const w = this.rates.length();
    if (w > 1e-7) {
      this.quat.multiply(dq.setFromAxisAngle(axis.copy(this.rates).divideScalar(w), w * dt)).normalize();
    }
    this.updateAxes();
  }
}
