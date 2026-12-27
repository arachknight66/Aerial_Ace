import { G, airDensity } from './flight.js';

// What the flight computer tells the control surfaces to do, and how the hydraulics
// obey. The stick asks for a motion; the computer mixes that request with what the
// aircraft is already doing (rates, sideslip, angle of attack) and sends each surface
// its own order. Each surface is then a mass on a stiff, damped spring with a top speed.
//
// Angles are degrees. Rudder: positive turns the nose right. Everything else:
// positive is trailing edge (or leading edge, for slats) down.

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;

/** Top speed in degrees per second and natural frequency in rad/s, typical of a naval twin-tail fighter. */
const RAM = {
  rudder: [82, 34], aileron: [100, 38], stab: [60, 30], flap: [26, 16], slat: [30, 18], brake: [55, 12], tab: [70, 40], canard: [80, 34],
};
export const SURFACES = ['rudderR', 'rudderL', 'aileronR', 'aileronL', 'stabR', 'stabL', 'flapR', 'flapL', 'slatR', 'slatL', 'canardR', 'canardL', 'tabR', 'tabL', 'brake'];

/** One hydraulic ram: second order, slightly underdamped, limited in speed. */
export class Actuator {
  constructor([limit, omega], damping = 0.72) { this.limit = limit; this.omega = omega; this.damping = damping; this.at = 0; this.rate = 0; }

  step(want, dt) {
    for (let left = dt; left > 1e-6;) { // short steps keep the stiff spring stable at any frame rate
      const h = Math.min(left, 1 / 240); left -= h;
      this.rate += (this.omega * this.omega * (want - this.at) - 2 * this.damping * this.omega * this.rate) * h;
      this.rate = clamp(this.rate, -this.limit, this.limit);
      this.at += this.rate * h;
    }
    return this.at;
  }
}

/** Smooth noise made of incommensurate sines, so it never visibly repeats. */
const wander = (t, k) => (Math.sin(t * 2.1 + k * 5.3) + Math.sin(t * 3.7 + k * 2.9) * 0.6 + Math.sin(t * 6.3 + k * 7.7) * 0.35) / 1.95;

export class Surfaces {
  constructor() {
    this.t = Math.random() * 100; this.spiral = 0; this.angle = {}; this.ram = {};
    for (const name of SURFACES) { this.ram[name] = new Actuator(RAM[name.replace(/[RL]$/, '')]); this.angle[name] = 0; }
  }

  /** The orders for this instant, before the hydraulics. */
  mix(ac, dt) {
    const c = ac.controls, V = Math.max(60, ac.speed), q = 0.5 * airDensity(ac.pos.y) * V * V;
    // Air load grows with speed squared, so less travel is needed, and less is allowed.
    const reach = clamp(Math.sqrt(12000 / q), 0.6, 1);
    const slow = clamp((165 - V) / 55, 0, 1), alpha = clamp(ac.alpha / 0.45, -0.4, 1);

    // Yaw damper: oppose any yawing that the turn itself does not explain. The wash-out
    // forgets a steady yaw, so the damper does not fight a pilot who is holding pedal.
    const swing = ac.rates.y - (G * ac.right.y) / V;
    this.spiral += (swing - this.spiral) * (1 - Math.exp(-dt / 0.9));
    const damper = (swing - this.spiral) * 1.5;
    // Rolling drags the rising wing back; rudder with the roll cancels it, more so nose-high.
    const interconnect = c.roll * (0.3 + 0.5 * Math.max(0, alpha));
    const pedal = clamp(c.yaw * 0.85 + interconnect + damper + clamp(ac.beta * 2.4, -0.35, 0.35), -1, 1);
    const rudder = pedal * 32 * reach + wander(this.t, 0) * 0.7, toe = 9 * slow - 15 * c.brake; // in for take-off speeds, splayed out as an air brake

    const rolling = clamp(-ac.rates.z / ac.params.rollRate, -1, 1), roll = clamp(c.roll * 1.25 - rolling * 0.3, -1, 1);
    const pitch = clamp(c.pitch * 1.1 - ac.rates.x * 0.55, -1, 1), trim = -5 * alpha - 2.5 * slow;
    const droop = 14 * slow, crow = c.brake;
    const flap = clamp(28 * slow + 11 * Math.max(0, alpha - 0.12) + 12 * crow, 0, 34);
    const slat = clamp(30 * Math.max(0, alpha) + 10 * slow, -2, 32);
    const live = (k) => wander(this.t, k) * 0.45;
    return {
      rudderR: rudder - toe, rudderL: rudder + toe,
      aileronR: -25 * reach * roll + droop - 16 * crow + live(1), aileronL: 25 * reach * roll + droop - 16 * crow + live(2),
      stabR: (-19 * pitch - 9 * roll) * lerp(0.7, 1, reach) + trim + live(3), stabL: (-19 * pitch + 9 * roll) * lerp(0.7, 1, reach) + trim + live(4),
      flapR: flap - 11 * reach * roll, flapL: flap + 11 * reach * roll, slatR: slat - 3 * roll, slatL: slat + 3 * roll,
      canardR: 17 * pitch * reach - 14 * Math.max(0, alpha) - 5 * roll + live(5), canardL: 17 * pitch * reach - 14 * Math.max(0, alpha) + 5 * roll + live(6),
      brake: 52 * c.brake * clamp(9000 / q, 0.45, 1),
    };
  }

  step(ac, dt) {
    this.t += dt;
    const want = this.mix(ac, dt), a = this.angle;
    // Separated air hammers the tail: a fast shake on top of the hydraulics, never through them.
    const rough = clamp((Math.abs(ac.load) - 5.5) / 4, 0, 1) * 0.55 + (ac.stalled ? 1 : 0) + clamp((ac.alpha - 0.33) / 0.12, 0, 1) * 0.6 + ac.controls.brake * 0.25;
    SURFACES.forEach((name, i) => {
      if (name.startsWith('tab')) return;
      const shake = /rudder|stab|aileron/.test(name) ? Math.sin(this.t * (107 + i * 7)) * 0.9 * rough : 0;
      a[name] = this.ram[name].step(want[name], dt) + shake;
    });
    // Servo tabs lead the rudder the other way: the air on the tab helps push the surface over.
    for (const s of ['R', 'L']) a[`tab${s}`] = this.ram[`tab${s}`].step(clamp(-0.55 * this.ram[`rudder${s}`].at - 0.05 * this.ram[`rudder${s}`].rate, -18, 18), dt);
    return a;
  }
}
