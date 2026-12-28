import { Vector3, Quaternion, Euler } from 'three';
import { flyToward, terrainPush, headingOf, climbOf } from '../sim/autopilot.js';
import { overWater } from '../sim/water.js';
import { MANEUVERS, comboFor } from '../sim/maneuver.js';
import { Pad, D_PAD } from './gamepad.js';

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const fwd = new Vector3(), right = new Vector3(), up = new Vector3(), q = new Quaternion(), e = new Euler();
const LOW_FLYING = { margin: 38, perSecond: 13, ahead: [0.7, 1.5, 2.5], softness: 70, sea: { height: 5.2, settle: 1.4 } };
const GAME_KEYS = new Set(['Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Slash', 'Quote']);

const TAPS = { KeyW: 'W', ArrowUp: 'W', KeyS: 'S', ArrowDown: 'S', KeyA: 'A', ArrowLeft: 'A', KeyD: 'D', ArrowRight: 'D' };

/** Keyboard, mouse and gamepad, reduced to one set of stick commands. */
export class Input {
  constructor(canvas, settings) {
    this.canvas = canvas; this.settings = settings;
    this.keys = new Set(); this.pressed = new Set(); this.buttons = new Set();
    this.pads = new Pad(settings); this.glance = { x: 0, y: 0 }; // the right stick turns the camera, not the jet
    this.look = new Quaternion(); // where the pilot is looking; the jet chases it in mouse mode
    this.active = false; this.dx = this.dy = 0;
    this.leadX = this.leadY = 0; this.hold = null; this.byKeys = true; this.idle = 0; // simple keys, and seconds with the expert stick let go
    this.combo = { open: false, taps: '', since: 0, pad: 0 }; this.muted = new Set(); this.nudge = 0; this.queued = null;
    addEventListener('keydown', (ev) => {
      this.pads.inUse = false;
      if (!this.active || ev.ctrlKey || ev.metaKey) return;
      if (GAME_KEYS.has(ev.code)) ev.preventDefault();
      if (!ev.repeat && TAPS[ev.code]) { if (this.keys.has(this.comboKey)) { this.muted.add(ev.code); this.tap(TAPS[ev.code]); } else this.nudge = 999; }
      if (!ev.repeat) this.pressed.add(ev.code);
      this.keys.add(ev.code);
    });
    addEventListener('keyup', (ev) => { this.keys.delete(ev.code); this.muted.delete(ev.code); });
    addEventListener('blur', () => { this.keys.clear(); this.muted.clear(); this.buttons.clear(); });
    addEventListener('mousemove', (ev) => {
      if (Math.abs(ev.movementX) + Math.abs(ev.movementY) > 2) this.pads.inUse = false;
      if (!this.locked) return;
      this.dx += clamp(ev.movementX, -300, 300); this.dy += clamp(ev.movementY, -300, 300);
    });
    addEventListener('mousedown', (ev) => {
      if (!this.active) return;
      if (!this.locked && this.settings.mouse) { this.lock(); return; }
      this.buttons.add(ev.button);
      if (ev.button === 2) this.pressed.add('MouseRight');
      if (ev.button === 1) { ev.preventDefault(); this.pressed.add('KeyT'); }
    });
    addEventListener('mouseup', (ev) => this.buttons.delete(ev.button));
    addEventListener('contextmenu', (ev) => { if (this.active) ev.preventDefault(); });
  }

  get locked() { return document.pointerLockElement === this.canvas; }
  get mouseFlight() { return this.settings.mouse && this.locked; }

  lock() {
    try { this.canvas.requestPointerLock()?.catch?.(() => {}); } catch { /* keyboard still works */ }
  }

  reset(quat) { this.look.copy(quat); this.leadX = this.leadY = 0; this.hold = null; this.byKeys = true; this.rolling = false; this.pressed.clear(); this.keys.clear(); this.muted.clear(); this.buttons.clear(); this.dx = this.dy = 0; this.combo.taps = ''; this.combo.open = false; this.combo.pad = 0; this.queued = null; this.glance.x = this.glance.y = 0; this.pads.hush(); }

  // ---------------------------------------------------------------- manoeuvre combos

  /** Hold this and tap directions. Q is the rudder in Expert, so there it is Z. */
  get comboKey() { return this.simple ? 'KeyQ' : 'KeyZ'; }

  down(code) { return this.keys.has(code) && !this.muted.has(code); }

  tap(letter) {
    const c = this.combo, ids = Object.values(MANEUVERS);
    c.taps += letter; c.since = 0;
    if (!ids.some((m) => m.keys.startsWith(c.taps))) c.taps = letter;
    if (comboFor(c.taps) && !ids.some((m) => m.keys !== c.taps && m.keys.startsWith(c.taps))) this.commit();
  }

  commit() { const id = comboFor(this.combo.taps); this.combo.taps = ''; if (id) this.queued = id; }

  /** Finish a combo that could still grow (loop, kulbit) once the hand pauses or lets go, and notice the pilot taking over. */
  tricks(player, dt) {
    const c = this.combo, held = this.keys.has(this.comboKey);
    c.since += dt; if (c.pad > 0) c.pad -= dt;
    if (c.taps && ((c.open && !held) || (comboFor(c.taps) && c.since > 0.32))) this.commit();
    if (c.since > 1.2 && !held) c.taps = '';
    c.open = held;
    const out = { trick: this.queued }; this.queued = null;
    if (player.trick) {
      if (player.trick.time < 0.35) this.nudge = 0; else this.nudge += Math.abs(this.dx) + Math.abs(this.dy);
      if (this.nudge > 160 && !out.trick) out.stopTrick = true;
      player.trick.view(this.look); this.dx = this.dy = 0;
    } else this.nudge = 0;
    return out;
  }

  take(...codes) { return codes.map((c) => this.pressed.delete(c)).some(Boolean); }

  /** This frame's controller state in the game's own words, or null with none in hand. */
  pad() {
    const p = this.pads.poll(); if (!p.connected) { this.glance.x = this.glance.y = 0; return null; }
    const out = { x: p.x, y: p.y, yaw: (p.down('right') ? 1 : 0) - (p.down('left') ? 1 : 0) };
    for (const k of ['burner', 'brake', 'gun', 'track', 'back']) out[k] = p.down(k);
    for (const k of ['missile', 'flare', 'next', 'view', 'pause', 'order']) out[k] = p.hit(k);
    const taken = new Set(Object.values(p.map)); // a directional button given to an action no longer calls manoeuvres
    for (const b in D_PAD) if (!taken.has(Number(b)) && p.pressed(b)) { this.tap(D_PAD[b]); this.combo.pad = 1; }
    if (this.trickOn && Math.hypot(out.x, out.y) > 0.5) this.nudge = 999;
    this.glance.x = p.lookX; this.glance.y = p.lookY;
    return out;
  }

  get simple() { return this.settings.scheme !== 'expert'; }

  /** Writes the player's stick and returns this frame's discrete actions. */
  update(player, dt) {
    this.trickOn = Boolean(player.trick);
    const trick = this.tricks(player, dt), kept = this.trickOn && !trick.stopTrick ? this.look.clone() : null, cmd = this.simple ? this.updateSimple(player, dt) : this.updateExpert(player, dt);
    if (kept) { this.look.copy(kept); this.leadX = this.leadY = 0; this.hold = null; this.byKeys = !this.mouseFlight; } // the camera stays with the manoeuvre
    return Object.assign(cmd, trick);
  }

  /**
   * Simple controls: say where to go and the jet works out how. Mouse, arrow keys, A/D
   * and the left stick all move one aim point; banking, levelling, targeting and
   * staying out of the ground are automatic.
   */
  updateSimple(player, dt) {
    const k = (...codes) => codes.some((c) => this.down(c)), pad = this.pad(), c = player.controls, inv = this.settings.invert ? -1 : 1;
    const x = clamp((k('KeyD', 'ArrowRight') ? 1 : 0) - (k('KeyA', 'ArrowLeft') ? 1 : 0) + (pad?.x ?? 0), -1, 1);
    const y = clamp((k('ArrowUp') ? 1 : 0) - (k('ArrowDown') ? 1 : 0) - (pad?.y ?? 0) * 1, -1, 1) * inv;
    fwd.set(0, 0, -1).applyQuaternion(this.look);
    let yaw = -headingOf(fwd), climb = climbOf(fwd);
    // Keys lead the jet by an angle that grows while held and melts away on release, so a
    // tap is a small correction, a hold is a hard turn, and letting go rolls out right there.
    const ease = (a, b) => a + (b - a) * (1 - Math.exp(-dt * (Math.abs(b) > Math.abs(a) ? 2.6 : 7)));
    this.leadX = ease(this.leadX, x * 0.95); this.leadY = ease(this.leadY, y * 0.6);
    if (x || y) this.byKeys = true;
    if (x || Math.abs(this.leadX) > 0.02) { yaw = -headingOf(player.forward) - this.leadX; this.rolling = true; } else this.leadX = 0;
    if (this.rolling && !this.leadX) { // keep the heading there is once the wings are level, not the one from halfway through the roll
      yaw = -headingOf(player.forward); if (Math.abs(player.right.y) < 0.1 && player.up.y > 0) this.rolling = false;
    }
    if (y || Math.abs(this.leadY) > 0.02) { climb = climbOf(player.vel) + this.leadY; this.hold = null; }
    else if (this.byKeys) { // hands off: ease back to level, then keep that height
      this.leadY = 0;
      climb = this.hold === null ? climb * Math.exp(-dt * 0.8) : clamp((this.hold - player.pos.y) / (player.speed * 2.5), -0.12, 0.12);
      if (this.hold === null && Math.abs(climb) < 0.03 && Math.abs(climbOf(player.vel)) < 0.03) this.hold = player.pos.y;
    }
    if (this.mouseFlight && (this.dx || this.dy)) {
      this.byKeys = false; this.hold = null; this.rolling = false;
      const s = 0.0016 * this.settings.sensitivity;
      yaw -= (this.dx * s) / Math.max(0.35, Math.cos(climb)); climb -= this.dy * s * inv;
    }
    this.dx = this.dy = 0;
    this.look.setFromEuler(e.set(clamp(climb, -1.2, 1.2), yaw, 0, 'YXZ'));
    fwd.set(0, 0, -1).applyQuaternion(this.look);
    this.saving = terrainPush(player, fwd, LOW_FLYING) > 0.25;
    if (this.saving) this.hold = null;
    flyToward(player, fwd, { path: this.byKeys || (player.pos.y < 60 && overWater(player.pos.x, player.pos.z)) ? 1 : 0 });
    c.burner = k('KeyW', 'ShiftLeft', 'ShiftRight') || pad?.burner ? 1 : 0;
    c.brake = k('KeyS', 'KeyX') || pad?.brake ? 1 : 0;
    return {
      auto: true, gun: k('KeyF') || (this.buttons.has(0) && this.locked) || pad?.gun,
      missile: this.take('MouseRight', 'KeyE') || pad?.missile, flare: this.take('Space', 'KeyR') || pad?.flare,
      nextTarget: this.take('KeyT', 'Tab') || pad?.next, view: this.take('KeyV') || pad?.view,
      track: k('KeyC') || pad?.track, back: k('KeyB') || pad?.back, order: this.take('KeyG') || pad?.order, pause: this.take('KeyP', 'Escape') || pad?.pause,
    };
  }

  /** Expert controls: the stick is yours, including the mistakes. */
  updateExpert(player, dt) {
    const k = (c) => this.down(c), pad = this.pad(), c = player.controls;
    const inv = this.settings.invert ? -1 : 1;
    let pitch = ((k('KeyS') || k('ArrowDown') ? 1 : 0) - (k('KeyW') || k('ArrowUp') ? 1 : 0)) * inv + (pad ? pad.y * inv : 0);
    let roll = (k('KeyD') || k('ArrowRight') ? 1 : 0) - (k('KeyA') || k('ArrowLeft') ? 1 : 0) + (pad ? pad.x : 0);
    const yaw = (k('KeyE') ? 1 : 0) - (k('KeyQ') ? 1 : 0) + (pad ? pad.yaw : 0);
    pitch = clamp(pitch, -1, 1); roll = clamp(roll, -1, 1);
    const manual = pitch !== 0 || roll !== 0;

    if (this.mouseFlight) {
      const s = 0.0016 * this.settings.sensitivity;
      this.look.multiply(q.setFromEuler(e.set(-this.dy * s * inv, -this.dx * s, 0, 'YXZ')));
      // Ease the horizon level, except when looking nearly straight up or down.
      right.set(1, 0, 0).applyQuaternion(this.look); up.set(0, 1, 0).applyQuaternion(this.look); fwd.set(0, 0, -1).applyQuaternion(this.look);
      const steep = 1 - fwd.y ** 4;
      const tilt = right.y + (up.y < 0 ? Math.sign(right.y || 1) * 0.5 : 0);
      this.look.multiply(q.setFromAxisAngle(up.set(0, 0, 1), clamp(-tilt * 1.6 * steep * dt, -0.05, 0.05))).normalize();
      if (manual) this.look.slerp(player.quat, 1 - Math.exp(-dt * 6));
      flyToward(player, fwd.set(0, 0, -1).applyQuaternion(this.look));
      if (manual) { c.pitch = pitch; c.roll = roll; }
      if (yaw) c.yaw = yaw;
    } else {
      this.look.slerp(player.quat, 1 - Math.exp(-dt * 8));
      const ease = (a, b, r) => a + (b - a) * (1 - Math.exp(-dt * r));
      c.pitch = ease(c.pitch, pitch, 9); c.yaw = ease(c.yaw, yaw, 9);
      // Let go for half a second and the jet rolls upright by itself, then holds its path.
      this.idle = roll || pitch ? 0 : this.idle + dt;
      const bank = Math.atan2(-player.right.y, player.up.y), help = clamp((this.idle - 0.5) * 2, 0, 1);
      const settle = Math.abs(player.forward.y) < 0.9 ? clamp(-bank * 0.8, -0.35, 0.35) * help : 0;
      c.roll = ease(c.roll, roll + settle, 12);
    }
    this.dx = this.dy = 0;
    c.burner = k('ShiftLeft') || k('ShiftRight') || pad?.burner ? 1 : 0;
    c.brake = k('KeyX') || pad?.brake ? 1 : 0;

    return {
      gun: k('Space') || this.buttons.has(0) && this.locked || pad?.gun,
      missile: this.take('KeyF', 'MouseRight') || pad?.missile,
      flare: this.take('KeyR') || pad?.flare,
      nextTarget: this.take('KeyT', 'Tab') || pad?.next,
      view: this.take('KeyV') || pad?.view,
      track: k('KeyC') || pad?.track, back: k('KeyB') || pad?.back, order: this.take('KeyG') || pad?.order,
      mouseToggle: this.take('KeyM'), pause: this.take('KeyP', 'Escape') || pad?.pause,
    };
  }
}
