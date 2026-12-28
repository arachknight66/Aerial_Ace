// Game controllers. A Pad reads whichever controller was touched last, turns buttons
// into named actions through a map the player can change, and knows what to call them.

export const PAD_ACTIONS = {
  gun: 'Cannon', missile: 'Missile', flare: 'Flares', next: 'Next target', burner: 'Afterburner', brake: 'Air brake',
  order: 'Wingman orders', track: 'Watch target (hold)', view: 'Change view', back: 'Look back (hold)', left: 'Rudder left (Expert)', right: 'Rudder right (Expert)', pause: 'Pause',
};
/** Numbers are positions on the W3C "standard" gamepad, the same place on every make. */
export const PAD_DEFAULTS = { gun: 0, missile: 1, flare: 2, next: 3, left: 4, right: 5, brake: 6, burner: 7, order: 8, pause: 9, track: 10, view: 11, back: null };

const LABELS = {
  xbox: ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'View', 'Menu', 'Left stick', 'Right stick', 'D-pad up', 'D-pad down', 'D-pad left', 'D-pad right', 'Guide'],
  playstation: ['Cross', 'Circle', 'Square', 'Triangle', 'L1', 'R1', 'L2', 'R2', 'Share', 'Options', 'L3', 'R3', 'D-pad up', 'D-pad down', 'D-pad left', 'D-pad right', 'PS', 'Touchpad'],
  nintendo: ['B', 'A', 'Y', 'X', 'L', 'R', 'ZL', 'ZR', 'Minus', 'Plus', 'Left stick', 'Right stick', 'D-pad up', 'D-pad down', 'D-pad left', 'D-pad right', 'Home'],
};
const UP = 12, DOWN = 13, LEFT = 14, RIGHT = 15;
export const D_PAD = { [UP]: 'W', [DOWN]: 'S', [LEFT]: 'A', [RIGHT]: 'D' };
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

export function padMake(id = '') {
  if (/054c|playstation|dualshock|dualsense|wireless controller/i.test(id) && !/xbox/i.test(id)) return 'playstation';
  if (/057e|nintendo|switch|joy-con/i.test(id)) return 'nintendo';
  return 'xbox';
}

/**
 * Stick to command. The dead zone is a circle, so diagonals start as softly as straight
 * pushes, and what is left is stretched back to the full range with a gentle curve.
 */
export function shapeStick(x, y, dead = 0.14) {
  const r = Math.hypot(x, y); if (!(r > dead)) return [0, 0];
  const k = Math.min(1, (r - dead) / (0.97 - dead)) ** 1.4 / r;
  return [clamp(x * k, -1, 1), clamp(y * k, -1, 1)];
}

export class Pad {
  constructor(settings) {
    this.settings = settings; this.index = null; this.was = []; this.now = []; this.mute = new Set();
    this.inUse = false; // true while the controller, not the mouse or keyboard, was touched last
    this.x = this.y = this.lookX = this.lookY = 0; this.shakeUntil = 0; this.shakeSize = 0; this.repeat = 0;
  }

  get map() { return { ...PAD_DEFAULTS, ...this.settings.pad }; }
  get connected() { return Boolean(this.device); }
  get name() { return this.device ? this.device.id.replace(/\s*\((?:standard gamepad|vendor|.*vendor:).*$/i, '').trim() || 'Controller' : null; }

  /** What is printed on the button for an action, on the controller in hand. */
  label(action) { const b = this.map[action]; return b == null ? 'not set' : this.buttonName(b); }
  buttonName(b) { return (this.device?.mapping === 'standard' && LABELS[padMake(this.device.id)][b]) || `Button ${b + 1}`; }

  /** Read the hardware. Call once a frame, before asking anything else. */
  poll() {
    const all = [...(navigator.getGamepads?.() ?? [])].filter((p) => p?.connected);
    const awake = (p) => p.buttons.some((b) => b.pressed || b.value > 0.5) || (p.mapping === 'standard' ? [0, 1, 2, 3] : [0, 1]).some((i) => Math.abs(p.axes[i] ?? 0) > 0.5);
    const pad = all.find((p) => p.index !== this.index && awake(p) && !(this.device && awake(all.find((q) => q.index === this.index) ?? p))) ?? all.find((p) => p.index === this.index) ?? all.find((p) => p.mapping === 'standard') ?? all[0];
    if (pad?.index !== this.index) { this.now = []; this.mute.clear(); }
    this.device = pad ?? null; this.index = pad?.index ?? null; this.was = this.now;
    if (!pad) { this.now = []; this.x = this.y = this.lookX = this.lookY = 0; this.inUse = false; return this; }
    const now = pad.buttons.map((b) => b.pressed || b.value > 0.4);
    if (pad.mapping !== 'standard' && pad.axes.length > 9) this.hat(pad.axes[9], now);
    for (const b of this.mute) if (!now[b]) this.mute.delete(b);
    this.now = now;
    [this.x, this.y] = shapeStick(pad.axes[0] ?? 0, pad.axes[1] ?? 0);
    [this.lookX, this.lookY] = pad.mapping === 'standard' ? shapeStick(pad.axes[2] ?? 0, pad.axes[3] ?? 0, 0.18) : [0, 0];
    if (awake(pad)) this.inUse = true;
    return this;
  }

  /** Older controllers report the directional pad as one axis: eight steps clockwise from up, and beyond 1 at rest. */
  hat(v, now) {
    if (!(v >= -1.01 && v <= 1.01)) return;
    const k = Math.round((v + 1) * 3.5); // 0 up, 1 up-right, 2 right ... 7 up-left
    now[UP] = now[UP] || k === 0 || k === 1 || k === 7; now[RIGHT] = now[RIGHT] || (k >= 1 && k <= 3); now[DOWN] = now[DOWN] || (k >= 3 && k <= 5); now[LEFT] = now[LEFT] || (k >= 5 && k <= 7);
  }

  /** Forget what is held now until it is let go: the press that chose "Take off" must not also fire the cannon. */
  hush() { this.now.forEach((on, b) => { if (on) this.mute.add(b); }); }

  held(b) { return Boolean(b != null && this.now[b] && !this.mute.has(b)); }
  pressed(b) { return this.held(b) && !this.was[b]; }
  down(action) { return this.held(this.map[action]); }
  hit(action) { return this.pressed(this.map[action]); }

  /** Directions for menus, from the directional pad or the stick, repeating while held. */
  direction(dt) {
    const dir = this.held(UP) || this.y < -0.55 ? 'up' : this.held(DOWN) || this.y > 0.55 ? 'down' : this.held(LEFT) || this.x < -0.55 ? 'left' : this.held(RIGHT) || this.x > 0.55 ? 'right' : null;
    if (dir !== this.lastDir) { this.lastDir = dir; this.repeat = 0.42; return dir; }
    this.repeat -= dt; if (!dir || this.repeat > 0) return null;
    this.repeat = 0.11; return dir;
  }

  /** Vibration. `strong` is the slow heavy motor, `weak` the fast light one. A small bump never cuts a big one short. */
  rumble(strong, weak, ms) {
    const motor = this.device?.vibrationActuator, now = performance.now(), size = strong + weak;
    if (!motor?.playEffect || this.settings.rumble === false || !this.inUse || (now < this.shakeUntil && size < this.shakeSize)) return;
    this.shakeUntil = now + ms; this.shakeSize = size;
    motor.playEffect('dual-rumble', { startDelay: 0, duration: ms, strongMagnitude: clamp(strong, 0, 1), weakMagnitude: clamp(weak, 0, 1) })?.catch?.(() => {});
  }

  /** What the game's events feel like. */
  feel(type, e, world) {
    const p = world.player;
    if (type === 'gun' && e.entity === p) this.rumble(0.12, 0.35, 70);
    else if (type === 'hit' && e.entity === p) this.rumble(Math.min(1, 0.35 + e.amount / 40), 0.6, 160 + Math.min(300, e.amount * 6));
    else if (type === 'launch' && e.from === p) this.rumble(0.45, 0.5, 220);
    else if (type === 'explosion') { const near = e.size * 140 / (e.pos.distanceTo(p.pos) + 60); if (near > 0.25) this.rumble(near, near * 0.6, 380); }
    else if (type === 'skim') this.rumble(0.2, 0.5, 200);
    else if (type === 'alarm') this.rumble(0.7, 0.7, 500);
    else if (type === 'playerDown') this.rumble(1, 1, 900);
  }
}

/** Moves the highlight through a menu by where things are on the screen, and presses them. */
export function moveFocus(root, dir) {
  const items = [...root.querySelectorAll('button:not(:disabled), input')].filter((n) => n.offsetParent !== null), at = document.activeElement;
  if (!items.length) return;
  if (!items.includes(at)) { (root.querySelector('.main') ?? items[0]).focus(); return; }
  if (at.type === 'range' && (dir === 'left' || dir === 'right')) { if (dir === 'left') at.stepDown(2); else at.stepUp(2); at.dispatchEvent(new Event('input', { bubbles: true })); return; }
  const a = at.getBoundingClientRect(), upright = dir === 'up' || dir === 'down', sign = dir === 'up' || dir === 'left' ? -1 : 1;
  let best = null, least = Infinity;
  for (const n of items) {
    if (n === at) continue;
    const b = n.getBoundingClientRect(), dx = (b.left + b.right - a.left - a.right) / 2, dy = (b.top + b.bottom - a.top - a.bottom) / 2;
    const along = (upright ? dy : dx) * sign, gap = upright ? Math.max(0, b.left - a.right, a.left - b.right) : Math.max(0, b.top - a.bottom, a.top - b.bottom);
    if (along < 4) continue;
    const cost = along + gap * (upright ? 2 : 6) + (upright ? Math.abs(b.left - a.left) * 0.05 : 0);
    if (cost < least) { least = cost; best = n; }
  }
  best?.focus();
}
