import { Vector3 } from 'three';
import { steerToward } from '../src/sim/autopilot.js';
import { leadPoint } from '../src/sim/ballistics.js';
import { surfaceAt, valleyCenter } from '../src/sim/terrain.js';

/** A competent, not superhuman, stand-in player used to prove the game can be finished. */
export class Bot {
  constructor() { this.shot = 0; this.goal = new Vector3(); this.aim = new Vector3(); }

  fly(world, dt) {
    const p = world.player, g = this.goal, c = p.controls;
    this.shot -= dt;
    const input = {};
    const foe = world.livingEnemies.sort((a, b) => a.pos.distanceTo(p.pos) - b.pos.distanceTo(p.pos))[0];
    const threat = world.incomingFor(p, 1500);
    c.burner = p.speed < 260 ? 1 : 0; c.brake = 0;

    if (threat) {
      if (world.rng() < dt * 1.5) input.flare = true;
      const los = threat.pos.clone().sub(p.pos).normalize();
      g.copy(p.forward).addScaledVector(los, -p.forward.dot(los)).normalize();
      c.burner = 1;
    } else if (foe && foe.pos.distanceTo(p.pos) < 7000) {
      p.target = foe;
      const range = foe.pos.distanceTo(p.pos);
      if (range < 1300 && leadPoint(p, foe, this.aim) !== null) g.copy(this.aim).sub(p.pos);
      else g.copy(foe.pos).sub(p.pos);
      g.normalize();
      const off = g.angleTo(p.forward);
      input.gun = range < 1000 && off < 0.03;
      if (p.lock >= 1 && this.shot <= 0 && range > 500) { input.missile = true; this.shot = 3.5; }
    } else {
      const s = world.progress + 1600, x = valleyCenter(s);
      g.set(x, Math.max(700, surfaceAt(x, -s) + 500), -s).sub(p.pos).normalize();
    }

    let push = 0;
    for (const t of [1, 2, 3.5, 5]) {
      const clear = p.pos.y + p.vel.y * t - surfaceAt(p.pos.x + p.vel.x * t, p.pos.z + p.vel.z * t);
      push = Math.max(push, Math.min(1.5, (200 - clear) / 150));
    }
    if (push > 0) { g.multiplyScalar(Math.max(0, 1 - push)); g.x += p.forward.x * push * 0.6; g.z += p.forward.z * push * 0.6; g.y = Math.max(0, g.y) + push; }
    steerToward(p, g);
    return input;
  }
}
