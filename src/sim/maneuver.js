import { Matrix4, Vector3 } from 'three';
import { G } from './flight.js';
import { surfaceAt } from './terrain.js';

// Set-piece manoeuvres. Each is a short program the flight computer runs for you:
// a list of phases, each steering until its own condition is met. Nothing moves the
// jet but thrust, lift and drag. The post-stall ones (cobra, kulbit, J-turn) simply let
// the nozzles turn the nose faster than the air alone would, past the stall, and then
// the drag of a jet flying belly-first does the rest.

const TAU = Math.PI * 2;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const n = new Vector3(), t = new Vector3(), O = new Vector3(), UP = new Vector3(0, 1, 0), m4 = new Matrix4();

/** Height a half loop downward needs: twice the turn radius at about 6.5 g, and a margin. */
const diveRoom = (ac) => (2 * ac.speed ** 2) / (6.5 * G) * 0.62 + 260;

/** Hold the wings in the vertical plane the manoeuvre began in. */
const inPlane = (m, ac) => clamp(-3 * m.side.dot(ac.up) + ac.rates.z * 0.2, -1, 1);
const level = (ac) => clamp(ac.right.y * 2.2 + (ac.up.y < 0 ? Math.sign(ac.right.y || 1) * 0.8 : 0) + ac.rates.z * 0.15, -1, 1);

const pull = (angle, extra = {}) => ({ run(m, ac, c) { c.pitch = 1; c.roll = inPlane(m, ac); c.burner = extra.burner ?? 1; c.brake = extra.brake ?? 0; ac.boost = 1.25; return m.turned.x >= angle; } });
const halfRoll = () => ({ level: true, run(m, ac, c, dt) { m.half = (m.half ?? 0) + Math.abs(ac.rates.z) * dt; c.roll = m.half < Math.PI - 0.5 ? 1 : 0.35; c.pitch = 0.06; c.burner = 1; return m.half >= Math.PI - 0.12; } });
const settle = (seconds = 0.8) => ({ level: true, run(m, ac, c) { c.roll = level(ac); c.pitch = clamp(-m.path.y * 1.5 + 0.05, -0.4, 0.6); c.burner = 1; return m.clock > seconds; } });
/** Drive body rates directly with vectored thrust. Rates in rad/s: pitch up, yaw left, roll left. */
const vector = (ac, x, y = 0, z = 0) => { ac.override = [x, y, z]; ac.controls.pitch = clamp(x / 2, -1, 1); ac.controls.yaw = clamp(-y / 1.5, -1, 1); ac.controls.roll = clamp(-z / 2, -1, 1); };
/** Put the nose back on the flight path. */
const nose = () => ({ run(m, ac, c) { const a = ac.alpha > 2.4 ? ac.alpha - TAU : ac.alpha; vector(ac, clamp((0.05 - a) * 5, -2.6, 2.6), clamp(-ac.beta * 3, -1, 1), clamp(ac.right.y * -2, -1.5, 1.5) * (Math.abs(a) < 0.6 ? 1 : 0)); c.burner = 1; return Math.abs(a - 0.05) < 0.09 || m.clock > 2.5; } });

const barrel = (dir) => [{ run(m, ac, c) { c.roll = dir * 0.42; c.pitch = 0.42; c.yaw = dir * 0.25; c.burner = 1; return m.turned.z * -dir >= TAU - 0.35; } }, settle(0.5)];
const breakTurn = (dir) => [
  { flare: true, run(m, ac, c) { const bank = Math.atan2(-ac.right.y, ac.up.y) * dir; c.roll = dir * clamp((1.35 - bank) * 2, -1, 1); c.pitch = 0.25; c.burner = 1; return bank > 1.15 || m.clock > 1; } },
  { run(m, ac, c) { const bank = Math.atan2(-ac.right.y, ac.up.y) * dir; c.roll = dir * clamp((1.36 + ac.vel.y * dir * 0 - bank) * 2.4, -1, 1); c.pitch = 1; c.yaw = dir * 0.4; c.burner = ac.speed < 230 ? 1 : 0; ac.boost = 1.2; return m.swung >= 2.0 || m.clock > 7; } },
  { flare: true, ...settle(0.7) },
];
const jTurn = (dir) => [
  { run(m, ac, c) { const climb = Math.asin(clamp(ac.forward.y, -1, 1)); vector(ac, clamp(Math.min(1.35 - ac.alpha, 1.3 - climb) * 4, -1.6, 1.9), 0, clamp(-inPlane(m, ac), -1, 1)); c.burner = 0; c.throttle = 0; c.brake = 1; return (m.clock > 0.8 && ac.speed < 110) || m.clock > 3; } },
  { run(m, ac, c) { // swing the nose round the vertical while the jet is nearly standing still
    t.set(0, -dir * 1.9, 0).applyQuaternion(m.inverse(ac)); const climb = Math.asin(clamp(ac.forward.y, -1, 1));
    vector(ac, t.x + clamp((0.12 - climb) * 1.6, -1, 1), t.y, t.z + clamp(-ac.right.y * 2, -1.2, 1.2) * (Math.abs(climb) < 1 ? 1 : 0)); c.burner = 1; ac.push = 1.5;
    n.copy(ac.forward).setY(0).normalize(); return n.dot(m.heading) < -0.97 || m.clock > 3.4; } },
  { level: true, run(m, ac, c) { // hold the nose on the way out, a little low, until the wings bite again
    const climb = Math.asin(clamp(ac.forward.y, -1, 1)), astray = Math.asin(clamp(n.crossVectors(ac.forward, m.heading).y, -1, 1));
    t.set(0, clamp(-astray * 2, -1.2, 1.2), 0).applyQuaternion(m.inverse(ac));
    vector(ac, t.x + clamp((-0.3 - climb) * 2, -1, 1), t.y, t.z + clamp(-ac.right.y * 2.5, -1.5, 1.5)); c.burner = 1; ac.push = 3.4; return (ac.speed > 95 && Math.abs(ac.alpha) < 0.4 && Math.abs(ac.beta) < 0.3) || m.clock > 7; } },
];

export const MANEUVERS = {
  loop: { name: 'Loop', keys: 'SS', tip: 'All the way round, back where you were', phases: () => [pull(TAU - 0.25), settle()], need: (ac) => (ac.speed < 170 ? 'Too slow for a loop: needs 610 km/h' : null) },
  immelmann: { name: 'Immelmann', keys: 'SW', tip: 'Half loop up, roll upright: reverse and gain height', phases: () => [pull(Math.PI - 0.12), halfRoll(), settle()], need: (ac) => (ac.speed < 160 ? 'Too slow for an Immelmann: needs 580 km/h' : null) },
  splitS: { name: 'Split S', keys: 'WS', tip: 'Roll over, half loop down: reverse and gain speed', phases: () => [halfRoll(), { run(m, ac) { m.turned.x = 0; m.side.negate(); return true; } }, pull(Math.PI - 0.15, { burner: 0, brake: 1 }), settle()], need: (ac, high) => (high < diveRoom(ac) ? `Too low for a split S: needs ${Math.ceil(diveRoom(ac) / 100) * 100} m` : null) },
  barrelLeft: { name: 'Barrel roll', keys: 'AA', tip: 'Corkscrew left: spoils a gun solution', phases: () => barrel(-1) },
  barrelRight: { name: 'Barrel roll', keys: 'DD', tip: 'Corkscrew right', phases: () => barrel(1) },
  breakLeft: { name: 'Flare break', keys: 'AS', tip: 'Hardest turn left, dropping flares', phases: () => breakTurn(-1) },
  breakRight: { name: 'Flare break', keys: 'DS', tip: 'Hardest turn right, dropping flares', phases: () => breakTurn(1) },
  cobra: { name: 'Cobra', keys: 'WW', tip: 'Stand on the tail: whoever is behind flies past', post: true,
    phases: () => [{ run(m, ac, c) { vector(ac, 2.5, 0, -inPlane(m, ac)); c.burner = 1; return ac.alpha > 1.75 || m.clock > 1.4; } }, { run(m, ac, c) { vector(ac, clamp((1.85 - ac.alpha) * 3, -1, 1), 0, -inPlane(m, ac)); c.burner = 1; return m.clock > 0.45; } }, nose(), settle(0.4)] },
  kulbit: { name: 'Kulbit', keys: 'SSW', tip: 'A somersault on the spot', post: true,
    phases: () => [{ run(m, ac, c) { vector(ac, 3.5, 0, clamp(-inPlane(m, ac), -1, 1)); c.burner = 1; return m.turned.x > TAU - 0.5 || m.clock > 3; } }, nose(), settle(0.5)] },
  jTurnLeft: { name: 'J-turn', keys: 'SA', tip: 'Stop in the air and swing round left', post: true, phases: () => jTurn(-1), need: (ac, high) => (high < 700 ? 'Too low for a J-turn: needs 700 m' : null) },
  jTurnRight: { name: 'J-turn', keys: 'SD', tip: 'Stop in the air and swing round right', post: true, phases: () => jTurn(1), need: (ac, high) => (high < 700 ? 'Too low for a J-turn: needs 700 m' : null) },
};

/** Which manoeuvre a run of taps spells, if any. */
export const comboFor = (keys) => Object.keys(MANEUVERS).find((id) => MANEUVERS[id].keys === keys) ?? null;

export class Maneuver {
  /** Returns the reason it cannot be flown now, or null. */
  static refuse(id, ac) {
    const d = MANEUVERS[id], high = ac.pos.y - surfaceAt(ac.pos.x, ac.pos.z);
    if (d.post && ac.speed < 75) return `Too slow for a ${d.name.toLowerCase()}`;
    if (d.post && high < 180) return `Too low for a ${d.name.toLowerCase()}`;
    return d.need?.(ac, high) ?? null;
  }

  constructor(id, ac) {
    this.id = id; this.name = MANEUVERS[id].name; this.ac = ac; this.phases = MANEUVERS[id].phases(); this.i = 0; this.clock = 0; this.time = 0;
    this.turned = new Vector3(); this.swung = 0; // body rotation so far; heading change so far
    this.path = new Vector3(0, 0, -1); this.heading = ac.forward.clone().setY(0).normalize(); this.last = this.heading.clone();
    this.side = new Vector3().crossVectors(this.heading, n.set(0, 1, 0)).normalize(); // the wing line, level
    if (ac.up.y < 0) this.side.negate();
    this.flares = false;
  }

  get phase() { return this.phases[this.i]; }
  inverse(ac) { return (this.q ??= ac.quat.clone()).copy(ac.quat).invert(); }

  /** Sets the aircraft's controls for this instant. Returns false when it is over. */
  step(dt) {
    const { ac } = this, c = ac.controls;
    this.clock += dt; this.time += dt; this.turned.addScaledVector(ac.rates, dt); this.path.copy(ac.vel).normalize();
    t.copy(ac.vel).setY(0); if (t.lengthSq() > 100) { t.normalize(); this.swung += Math.acos(clamp(t.dot(this.last), -1, 1)); this.last.copy(t); }
    ac.override = null; ac.boost = 1; ac.push = 1; c.yaw = 0; c.brake = 0; c.burner = 0; c.throttle = 1;
    this.flares = this.phase.flare && this.clock <= dt * 1.5;
    if (this.phase.run(this, ac, c, dt)) { this.i++; this.clock = 0; }
    if (this.i < this.phases.length && this.time < 40) return true;
    this.stop(); return false;
  }

  /** Where a chase camera should look: along the flight path, right way up for the manoeuvre. */
  view(out) {
    const { ac } = this, over = !MANEUVERS[this.id].post && /loop|immelmann|splitS/.test(this.id);
    if (this.id.startsWith('jTurn') && this.i) t.copy(ac.forward); else t.copy(ac.vel);
    if (!over) t.y = clamp(t.y / (t.length() || 1), -0.5, 0.5) * t.length();
    return out.setFromRotationMatrix(m4.lookAt(O, t, over ? ac.up : UP));
  }

  stop() { const { ac } = this; ac.override = null; ac.boost = 1; ac.push = 1; }
}
