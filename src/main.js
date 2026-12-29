import { Quaternion, Vector3 } from 'three';
import { World } from './sim/world.js';
import { MISSIONS, mapName } from './sim/mission.js';
import { MANEUVERS } from './sim/maneuver.js';
import { MAPS } from './sim/maps.js';
import { DIFFICULTY } from './sim/config.js';
import { overWater } from './sim/water.js';
import { heightAt, surfaceAt, valleyCenter, CORRIDOR_END } from './sim/terrain.js';
import { steerToward } from './sim/autopilot.js';
import { Stage } from './view/stage.js';
import { Input } from './ui/input.js';
import { PAD_ACTIONS, PAD_DEFAULTS, moveFocus } from './ui/gamepad.js';
import { Sound } from './ui/audio.js';
import { Hud } from './ui/hud.js';

// ------------------------------------------------------------------ saved settings

const KEY = 'aerial-ace';
const saved = (() => { try { return JSON.parse(localStorage.getItem(KEY)) ?? {}; } catch { return {}; } })();
const settings = { difficulty: 'pilot', scheme: 'simple', mouse: true, invert: false, sensitivity: 1, volume: 0.7, quality: 'high', blur: true, flare: 'soft', open: 0, resume: null, sky: 'coast', best: 0, bestWave: 0, pad: {}, rumble: true, ...saved, edition: 2 };
if (Object.keys(saved).length && !(saved.edition >= 2)) { // Unobserved became the fifth mission: whoever was past it keeps their place
  if (settings.open >= 4) settings.open++;
  if (settings.resume?.mission >= 4) settings.resume = { ...settings.resume, mission: settings.resume.mission + 1 };
}
if (settings.reached && !settings.resume) settings.resume = { mission: 0, sector: settings.reached }; // saves from before the campaign
delete settings.reached;
if (!MISSIONS[settings.open]) settings.open = 0;
if (!MISSIONS[settings.resume?.mission]?.sectors[settings.resume.sector]) settings.resume = null;
if (!MAPS[settings.sky]) settings.sky = 'coast';
if (!DIFFICULTY[settings.difficulty]) settings.difficulty = 'pilot';
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* private window: play on */ } };

// ------------------------------------------------------------------ tiny DOM helper

const desktop = navigator.userAgent.includes('Electron');
const ui = document.getElementById('ui');
function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) n.setAttribute(k, v === true ? '' : v);
  }
  n.append(...kids.flat().filter((x) => x != null && x !== false));
  return n;
}
const act = (label, onclick, main) => el('button', { class: main ? 'act main' : 'act', onclick }, label);
function show(...nodes) { ui.replaceChildren(...nodes); ui.querySelector('.main')?.focus({ preventScroll: true }); }

/** The route as an altitude section: the real ridgeline either side of the valley. Needs the mission's map to be the one loaded. */
function routeStrip(mission, current = -1, done = -1) {
  const from = mission.sectors[0].start, to = mission.sectors.at(-1).last ? CORRIDOR_END : mission.exit ?? CORRIDOR_END, span = to - from;
  const W = 1100, H = 130, n = 220, pts = [];
  for (let i = 0; i <= n; i++) {
    const s = from + (i / n) * span;
    let top = 0;
    for (const off of [-2600, -1700, 1700, 2600]) top = Math.max(top, heightAt(valleyCenter(s) + off, -s));
    pts.push([(i / n) * W, H - 26 - (Math.min(1900, top) / 1900) * 98]);
  }
  const path = (upTo) => { const p = pts.filter(([x]) => x <= upTo + 0.1); return `M0 ${H - 26}L${p.map((q) => q.map((v) => v.toFixed(1)).join(' ')).join('L')}L${p[p.length - 1][0]} ${H - 26}Z`; };
  const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', `Terrain along the ${Math.round(span / 1000)} kilometre route`);
  const add = (tag, attrs, text) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (text) e.textContent = text; svg.append(e); };
  if (done > from) add('path', { d: path(((Math.min(to, done) - from) / span) * W), class: 'done' });
  add('path', { d: path(W), class: 'land' });
  mission.sectors.forEach((s, i) => {
    const x = ((s.start - from) / span) * W;
    add('line', { x1: x, x2: x, y1: H - 26, y2: H - 18, stroke: '#ffc46b', 'stroke-width': 2 });
    add('text', { x: x + 1, y: H - 3, class: i === current ? 'now' : '' }, s.name);
  });
  return el('div', { class: 'route' }, svg);
}

// ------------------------------------------------------------------ game state

const canvas = document.getElementById('view');
let stage;
try { stage = new Stage(canvas, settings.quality); } catch (err) {
  show(el('div', { class: 'screen full' }, el('div', {}, el('h2', {}, 'This browser cannot draw 3D'), el('p', { class: 'lede' }, 'Aerial Ace needs WebGL 2. Turn on hardware acceleration in your browser settings, or open this file in a current Firefox, Chrome or Edge.'))));
  throw err;
}
const GLARE = { off: 0, soft: 0.5, full: 1 };
stage.motionBlur = settings.blur; stage.glare = GLARE[settings.flare] ?? 0.5;
const hud = new Hud(document.getElementById('hud'));
const input = new Input(canvas, settings);
const sound = new Sound(settings), pads = input.pads;
addEventListener('pointerdown', () => sound.ctx?.resume()); addEventListener('keydown', () => sound.ctx?.resume()); // browsers keep sound off until a click or key, and a controller counts as neither
const alerts = { missile: false, missileRange: 0, pullUp: false, tracking: false };
let lastBlow = null, checkpoint = { mission: 0, sector: 0, score: 0, kills: 0 };
let world, state = 'loading', view = 'chase', endTimer = 0;
const menuLook = new Quaternion();

function begin(options, asDemo = false) {
  world = new World(options);
  stage.attach(world);
  hud.reset();
  input.reset(world.player.quat);
  world.on((type, e) => {
    if (state !== 'playing') return;
    sound.event(type, e, world); hud.event(type, e, world); pads.feel(type, e, world);
    if (type === 'playerDown') lastBlow = e.by;
    if (type === 'sector') { settings.resume = { mission: world.missionIndex, sector: e.index }; save(); checkpoint = { mission: world.missionIndex, sector: e.index, score: world.score, kills: world.kills }; }
  });
  world.player.invulnerable = asDemo;
}

/** Puts up the loading screen, lets it paint, then builds the world behind it: shaping a new map takes a second or two. */
async function load(title, sub, options, asDemo) {
  state = 'loading'; input.active = false;
  const bar = el('i');
  show(el('div', { class: 'screen full' }, el('div', {}, el('h2', {}, title), sub && el('p', { class: 'lede' }, sub), el('div', { class: 'bar' }, bar)), el('span')));
  await new Promise((done) => setTimeout(done, 40));
  if (options) begin(options, asDemo);
  await stage.env.preload(world.player.pos, (f) => { bar.style.width = `${f * 100}%`; });
}

async function play(options) {
  sound.start(); sound.quiet(true);
  if (settings.mouse && !pads.inUse) input.lock(); // must happen inside the click
  const endless = options.mode === 'endless', mission = MISSIONS[options.mission ?? 0], sector = options.sector ?? 0;
  checkpoint = { mission: options.mission ?? 0, sector, score: options.score ?? 0, kills: options.kills ?? 0 };
  if (!endless) { settings.resume = { mission: checkpoint.mission, sector }; save(); }
  if (stage.struggling >= 3 && settings.quality !== 'low') { // even at half resolution the last sortie was slow: step down
    settings.quality = settings.quality === 'high' ? 'medium' : 'low'; save(); stage.setQuality(settings.quality); stage.sharpness = 1; stage.resize();
  }
  stage.struggling = 0;
  await load(endless ? mapName(options.map ?? settings.sky) : mission.sectors[sector].name, endless ? 'Open Skies' : mission.title, { difficulty: settings.difficulty, ...options });
  show(); state = 'playing'; input.active = true; endTimer = 0; sound.quiet(false);
  if (!endless) hud.announce(mission.sectors[sector].name, mission.sectors[sector].brief);
}

function pause() {
  if (state !== 'playing') return;
  state = 'paused'; input.active = false; sound.quiet(true);
  document.exitPointerLock?.();
  show(el('div', { class: 'screen full' },
    el('div', {}, el('h2', {}, 'Paused'), controls()),
    el('div', { class: 'menu' }, act('Resume', resume, true), act('Restart from checkpoint', retry), act('Manoeuvres', () => tricks(pauseAgain)), act('Settings', () => options(pauseAgain)), act('Quit to menu', menu))));
}
const pauseAgain = () => { state = 'playing'; pause(); };

function resume() {
  show(); state = 'playing'; input.active = true; input.keys.clear(); input.buttons.clear(); input.pressed.clear(); sound.quiet(false);
  pads.hush();
  if (settings.mouse && !pads.inUse) input.lock();
}

const retry = () => play(world.mode === 'endless' ? { mode: 'endless', map: settings.sky } : { ...checkpoint });

function stats() {
  const acc = world.shots ? `${Math.round((world.hits / world.shots) * 100)}%` : 'none fired';
  const row = (k, v) => [el('dt', {}, k), el('dd', {}, v)];
  return el('dl', { class: 'stats' }, row('Score', String(world.score)), row('Fighters shot down', String(world.kills)), world.wing.kills > 0 ? row('Shot down by Ash', String(world.wing.kills)) : '', row('Gun accuracy', acc),
    world.mode === 'endless' ? row('Wave', String(world.wave)) : row('Distance', `${Math.max(0, world.progress / 1000).toFixed(1)} km`));
}

function finish(won) {
  state = 'over'; input.active = false; sound.quiet(true);
  document.exitPointerLock?.();
  const endless = world.mode === 'endless', key = endless ? 'bestWave' : 'best', value = endless ? world.wave : world.score;
  const record = value > settings[key];
  if (record) settings[key] = value;
  const index = world.missionIndex, mission = world.mission, next = MISSIONS[index + 1];
  if (won) { settings.open = Math.max(settings.open, Math.min(MISSIONS.length - 1, index + 1)); settings.resume = next ? { mission: index + 1, sector: 0 } : null; if (!next) settings.done = true; }
  save();
  const why = { terrain: 'You flew into the ground.', collision: 'You collided with an enemy jet.', strayed: 'You left the mission area and were lost.', ward: 'Heron Two went down with Dr Sand aboard.', seen: 'One alarm too many. They know somebody was here, and by morning the model will have changed.' }[lastBlow] ?? 'You were shot down.';
  if (endless || !won) {
    show(el('div', { class: 'screen full' },
      el('div', {}, el('h2', {}, endless ? `Down on wave ${world.wave}` : `${lastBlow === 'ward' ? 'Lost' : lastBlow === 'seen' ? 'Seen' : 'Down'} in ${world.sectors[world.sector].name}`), el('p', { class: 'lede' }, why), stats(), record && el('p', { class: 'lede' }, 'That is a new best.')),
      !endless && routeStrip(mission, world.sector, world.progress),
      el('div', { class: 'menu' }, act(endless ? 'Try again' : 'Retry from checkpoint', retry, true), act('Quit to menu', menu))));
    return;
  }
  show(el('div', { class: 'screen full' },
    el('div', { class: 'cols' }, el('div', { class: 'story' }, el('h2', {}, mission.won), mission.outro.map((p) => el('p', { class: 'lede' }, p))), el('div', {}, stats(), record && el('p', { class: 'lede' }, 'That is a new best.'))),
    el('div', { class: 'menu' }, next ? act(`Next mission: ${next.title}`, () => briefing(index + 1), true) : act('Quit to menu', menu, true),
      act('Fly it again', () => play({ mission: index })), next && act('Quit to menu', menu))));
}

// ------------------------------------------------------------------ screens

const SIMPLE_KEYS = [
  ['Mouse', 'Point where you want to fly'], ['Left click', 'Shoot'], ['Right click', 'Fire a missile when it says LOCK'], ['Space', 'Drop flares to dodge a missile'],
  ['W / S', 'Speed up / slow down'], ['Hold Q', 'Manoeuvres: tap W A S D as shown'], ['G', 'Tell Ash: attack my target, stay close, or fight freely'], ['Esc', 'Pause'], ['No mouse?', 'Arrows steer, F shoots, E fires'],
];
const KEYS = [
  ['Mouse', 'Point where you want to fly'], ['W S  A D', 'Pitch and roll by hand (arrows too)'], ['Q E', 'Rudder'], ['Shift', 'Afterburner'], ['X', 'Air brake'], ['Hold Z', 'Manoeuvres: tap W A S D as shown'],
  ['Left click, Space', 'Cannon'], ['Right click, F', 'Missile, once locked'], ['R', 'Flares'], ['T, Tab', 'Next target'], ['G', 'Orders for Ash, your wingman'], ['C', 'Hold to watch the target'], ['V', 'Chase or nose view'], ['B', 'Hold to look back'], ['M', 'Mouse or keyboard flight'], ['P, Esc', 'Pause'], ...(desktop ? [['F11', 'Full screen or window']] : []),
];
const padKeys = () => [
  ['Left stick', input.simple ? 'Point where you want to fly' : 'Pitch and roll'], ['Right stick', 'Look around'],
  ...Object.entries(PAD_ACTIONS).filter(([k]) => pads.map[k] != null && !(input.simple && (k === 'left' || k === 'right'))).map(([k, what]) => [pads.label(k), what.replace(/ \(Expert\)/, '')]), ['D-pad', 'Manoeuvres: tap as shown, up is W'],
];
const controls = () => el('dl', { class: 'keys lede', style: 'max-width:none' }, (pads.inUse ? padKeys() : input.simple ? SIMPLE_KEYS : KEYS).flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v)]));

function choice(label, key, values, after) {
  const set = el('fieldset', { class: 'pick' }, el('legend', {}, label));
  for (const [id, name] of values) {
    set.append(el('button', { type: 'button', 'aria-pressed': String(settings[key] === id), onclick: (ev) => {
      settings[key] = id; save(); after?.();
      set.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b === ev.currentTarget)));
    } }, name));
  }
  return set;
}

function options(back) {
  const range = (label, key, min, max, after) => el('label', { class: 'row' }, label, el('input', { type: 'range', min, max, step: 0.05, value: settings[key], oninput: (e) => { settings[key] = Number(e.target.value); save(); after?.(); } }));
  const check = (label, key, after) => el('label', { class: 'row' }, label, el('input', { type: 'checkbox', checked: settings[key], onchange: (e) => { settings[key] = e.target.checked; save(); after?.(); } }));
  show(el('div', { class: 'screen full' },
    el('div', {}, el('h2', {}, 'Settings'), el('div', { class: 'lede' },
      choice('Controls', 'scheme', [['simple', 'Simple'], ['expert', 'Expert']]),
      choice('Graphics', 'quality', [['low', 'Low'], ['medium', 'Medium'], ['high', 'High']], () => stage.setQuality(settings.quality)),
      range('Volume', 'volume', 0, 1, () => sound.setVolume()), range('Mouse sensitivity', 'sensitivity', 0.3, 2.5),
      choice('Sun glare and lens streaks', 'flare', [['off', 'Off'], ['soft', 'Soft'], ['full', 'Full']], () => { stage.glare = GLARE[settings.flare]; }),
      check('Motion blur', 'blur', () => { stage.motionBlur = settings.blur; }), check('Fly with the mouse', 'mouse'), check('Invert pitch', 'invert')),
    el('p', { class: 'note' }, 'If the game stutters, choose Medium or Low graphics. Expert controls give you the stick itself: pitch, roll and rudder.')),
    el('div', { class: 'menu' }, act('Back', back, true), act('Controller', () => controllerScreen(() => options(back))))));
}

/** Which controller is in hand, what every button does, and a way to change it. */
let capture = null; // the action waiting for a button
function controllerScreen(back) {
  const known = pads.connected, rows = el('div', { class: 'binds' });
  const draw = (focus) => {
    rows.replaceChildren(...Object.entries(PAD_ACTIONS).map(([k, what]) => el('button', { type: 'button', class: capture === k ? 'bind on' : 'bind', disabled: !known, 'data-k': k, onclick: () => { pads.hush(); capture = k; draw(k); } },
      el('span', {}, what), el('b', {}, capture === k ? 'Press a button' : pads.label(k)))));
    if (focus) rows.querySelector(`[data-k=${focus}]`)?.focus();
  };
  capture = null; draw(); controllerScreen.draw = draw;
  show(el('div', { class: 'screen full' },
    el('div', {}, el('h2', {}, 'Controller'), el('p', { class: 'lede' }, known ? `${pads.name} is connected. Choose an action, then press the button you want for it.` : 'No controller found. Plug one in or pair it, then press any button on it.'), rows,
      el('div', { class: 'lede' }, el('label', { class: 'row' }, 'Vibration', el('input', { type: 'checkbox', checked: settings.rumble, onchange: (e) => { settings.rumble = e.target.checked; save(); pads.rumble(0.6, 0.6, 250); } })))),
    el('div', { class: 'menu' }, act('Back', () => { capture = null; back(); }, true), known && act('Restore the usual buttons', () => { settings.pad = {}; save(); draw(); }))));
  controllerScreen.open = { node: rows, known, again: () => controllerScreen(back) };
}

/** Give the button to the action; whatever had it before takes the old one in exchange. */
function bind(action, button) {
  const map = pads.map, other = Object.keys(map).find((k) => k !== action && map[k] === button);
  settings.pad = { ...settings.pad, [action]: button, ...(other && { [other]: map[action] }) };
  if (Object.keys(PAD_DEFAULTS).every((k) => pads.map[k] === PAD_DEFAULTS[k])) settings.pad = {};
  capture = null; save(); pads.hush();
}

/** The controller in the menus: move, choose with the bottom button, go back with the right one, Start to resume. */
function menuPad(dt) {
  pads.poll(); document.body.classList.toggle('pad', pads.inUse);
  const screen = controllerScreen.open;
  if (screen?.node.isConnected && screen.known !== pads.connected) { screen.again(); return; }
  if (!pads.connected || state === 'loading') return;
  if (capture) { const b = pads.now.findIndex((on, i) => on && pads.pressed(i)); if (b >= 0) { const k = capture; bind(k, b); controllerScreen.draw(k); } return; }
  const dir = pads.direction(dt); if (dir) moveFocus(ui, dir);
  if (pads.pressed(0)) { const at = document.activeElement; if (ui.contains(at)) at.click(); else moveFocus(ui, 'down'); }
  else if (pads.pressed(1)) [...ui.querySelectorAll('.act')].find((n) => ['Back', 'Resume', 'All missions'].includes(n.textContent))?.click();
  else if (pads.pressed(9) && state === 'paused') resume();
}
addEventListener('keydown', (ev) => { // arrow keys walk the menus too
  if (state === 'playing' || state === 'loading') return;
  if (capture && ev.code === 'Escape') { const k = capture; capture = null; controllerScreen.draw(k); return; }
  const dir = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' }[ev.code]; if (!dir) return;
  ev.preventDefault(); moveFocus(ui, dir);
});
addEventListener('gamepaddisconnected', () => { if (state === 'playing' && pads.inUse) pause(); });

/** Every special manoeuvre, with the taps that call it. */
function tricks(back) {
  const seen = new Set(), rows = Object.values(MANEUVERS).filter((m) => { const pair = m.name; if (seen.has(pair)) return false; seen.add(pair); return true; });
  const caps = (m) => { const both = Object.values(MANEUVERS).filter((o) => o.name === m.name).map((o) => [...o.keys].join(' ')); return both.join('  or  '); };
  show(el('div', { class: 'screen full' },
    el('div', {}, el('h2', {}, 'Manoeuvres'), el('p', { class: 'lede' }, `Hold ${input.simple ? 'Q' : 'Z'} and tap the letters. The jet flies the figure, you keep the trigger. Steer at any time to take over. On a controller, tap the directional pad: up is W, down is S. No need to hold anything.`),
      el('dl', { class: 'keys lede', style: 'max-width:none' }, rows.flatMap((m) => [el('dt', {}, caps(m)), el('dd', {}, `${m.name}. ${m.tip.replace(/ (left|right)\b/, '')}.`)]))),
    el('div', { class: 'menu' }, act('Back', back, true))));
}

function help() {
  show(el('div', { class: 'screen full' },
    el('div', { class: 'cols' }, el('div', {}, el('h2', {}, 'Controls'), controls()),
      el('div', { style: 'max-width:46ch' }, el('h2', {}, 'Staying alive'),
        el('p', { class: 'lede' }, 'Turning costs energy. E on the right of the display is your height plus the height your speed could buy; the arrow under it shows whether this turn is spending it. Win by having more left than they do.'),
        el('p', { class: 'lede' }, 'Put the crosshair on the small lead circle, not on the jet. Rounds take a second to arrive, and it marks where they will meet.'),
        el('p', { class: 'lede' }, 'Missiles steer by the rotation of their line of sight to you. Turn across their path so that angle keeps changing, then drop flares when they are within 2 km.'),
        el('p', { class: 'lede' }, 'Launchers need to see you. Below the ridgeline, they cannot.'),
        el('p', { class: 'lede' }, `Ash flies with you, on either side or out in front, and fights whoever you are not fighting. Ash takes damage like you do and can be shot down, so help when the display says badly hit. ${pads.inUse ? pads.label('order') : 'G'} gives orders: attack your target, stay close and watch your tail, or fight freely.`))),
    el('div', { class: 'menu' }, act('Manoeuvres', () => tricks(help)), act('Back', menu, true))));
}

/** The sortie before you fly it: the story so far, the goal and the ground, over the place itself. */
async function briefing(index) {
  const m = MISSIONS[index];
  sound.quiet(true);
  await load(m.title, m.when, { mode: 'demo', map: m.map, hour: m.hour, from: m.sectors[0].start + 6500 }, true);
  state = 'menu';
  show(el('div', { class: 'screen' },
    el('div', { class: 'story' }, el('h2', {}, m.title), el('p', { class: 'when' }, m.when), m.brief.map((p) => el('p', { class: 'lede' }, p)), el('p', { class: 'lede goal' }, m.objective)),
    routeStrip(m, 0),
    el('div', { class: 'menu' }, act('Take off', () => play({ mission: index }), true), act('All missions', campaign), act('Quit to menu', menu))));
}

function campaign() {
  state = 'menu';
  show(el('div', { class: 'screen' },
    el('div', {}, el('h2', {}, 'Campaign'), el('p', { class: 'lede' }, 'Seven missions over four maps. Finish one to open the next.')),
    el('ol', { class: 'missions' }, MISSIONS.map((m, i) => {
      const open = i <= settings.open;
      return el('li', {}, el('button', { class: i === settings.open ? 'mission main' : 'mission', disabled: !open, onclick: () => briefing(i) }, el('b', {}, m.title), el('span', {}, open ? `${mapName(m.map)}. ${m.objective}` : `${mapName(m.map)}. Not yet open.`)));
    })),
    el('div', { class: 'menu' }, act('Back', menu))));
}

function openSkies() {
  state = 'menu';
  show(el('div', { class: 'screen' },
    el('div', {}, el('h2', {}, 'Open Skies'), el('p', { class: 'lede' }, 'No mission and no end. Each wave is harder than the last, and every fifth is led by an ace.')),
    choice('Where', 'sky', Object.keys(MAPS).map((id) => [id, mapName(id)])),
    el('div', { class: 'menu' }, act('Take off', () => play({ mode: 'endless', map: settings.sky }), true), act('Back', menu))));
}

function menu() {
  const wasMenu = state === 'menu';
  state = 'menu'; input.active = false; sound.quiet(true);
  if (!wasMenu || !world.player.invulnerable) begin({ mode: 'demo' }, true); // cruise whichever map is loaded
  const at = settings.resume, m = at && MISSIONS[at.mission], fresh = !at && !settings.open;
  show(el('div', { class: 'screen' },
    el('div', {}, el('h1', {}, 'Aerial Ace'), el('p', { class: 'lede' }, 'Eleven pilots flew this coast and were met every time by a fighter already waiting. You are the twelfth.')),
    el('div', { class: 'menu' },
      choice('Difficulty', 'difficulty', Object.entries(DIFFICULTY).map(([id, d]) => [id, d.name])),
      m && act(at.sector ? `Continue: ${m.title}, ${m.sectors[at.sector].name}` : `Continue: ${m.title}`, () => (at.sector ? play({ ...at }) : briefing(at.mission)), true),
      fresh ? act('Start the campaign', () => briefing(0), true) : act('Campaign', campaign, !m),
      act('Open Skies: endless dogfight', openSkies), act('Manoeuvres', () => tricks(menu)), act('Controls and tactics', help), act('Settings', () => options(menu)),
      desktop && act('Quit game', () => window.close()),
      (settings.best > 0 || settings.bestWave > 0) && el('p', { class: 'note' }, [settings.best > 0 && `Best mission score ${settings.best}`, settings.bestWave > 0 && `Best wave ${settings.bestWave}`].filter(Boolean).join('. ')))));
}

// ------------------------------------------------------------------ main loop

const goal = new Vector3();

function demoFlight(dt) { // the menu backdrop cruises the valley on autopilot
  const p = world.player, s = world.progress + 1800, x = valleyCenter(s);
  goal.set(x, Math.max(520, surfaceAt(x, -s) + 380), -s).sub(p.pos).normalize();
  steerToward(p, goal, { aggression: 0.35 });
  world.step(dt);
  if (world.progress > CORRIDOR_END - 9000) begin({ mode: 'demo', hour: world.hour }, true);
  const t = performance.now() / 9000;
  menuLook.setFromAxisAngle(goal.set(0, 1, 0), Math.PI * 0.82 + Math.sin(t) * 0.35).multiply(new Quaternion().setFromAxisAngle(goal.set(1, 0, 0), -0.08));
}

function updateAlerts() {
  const p = world.player, m = world.incomingFor(p, 5000);
  alerts.missile = Boolean(m); alerts.missileRange = m ? m.pos.distanceTo(p.pos) : 0;
  alerts.simple = input.simple; alerts.pad = pads.inUse;
  alerts.tracking = Boolean(world.samTracking);
  alerts.pullUp = false;
  const sea = overWater(p.pos.x, p.pos.z) && overWater(p.pos.x + p.vel.x * 2.8, p.pos.z + p.vel.z * 2.8); // skimming the sea is allowed
  for (const t of sea ? [0.5] : [1, 1.9, 2.8]) if (p.pos.y + p.vel.y * t < surfaceAt(p.pos.x + p.vel.x * t, p.pos.z + p.vel.z * t) + (sea ? 0 : 8)) alerts.pullUp = true;
}

function advance(dt) {
  const steps = Math.max(1, Math.ceil(dt * 90)), h = dt / steps;
  if (state === 'menu') { for (let i = 0; i < steps; i++) demoFlight(h); return; }
  const p = world.player;
  let cmd = {};
  if (p.alive) {
    cmd = input.update(p, dt);
    if (cmd.pause) { pause(); return; }
    if (cmd.view) view = view === 'chase' ? 'nose' : 'chase';
    if (cmd.mouseToggle && !input.simple) { settings.mouse = !settings.mouse; save(); if (settings.mouse) input.lock(); else document.exitPointerLock?.(); hud.announce(settings.mouse ? 'Mouse flight' : 'Keyboard flight', settings.mouse ? 'The jet follows your aim. Click if the pointer is free.' : 'W and S pitch, A and D roll.'); }
  }
  const mode = cmd.back ? 'back' : cmd.track ? 'target' : view;
  for (let i = 0; i < steps; i++) {
    world.step(h, cmd);
    cmd = { gun: cmd.gun, auto: cmd.auto }; // one-shot actions apply to the first substep only
  }
  updateAlerts();
  sound.update(dt, world, alerts);
  if (world.status !== 'flying') { endTimer += dt; if (endTimer > (world.status === 'won' ? 1.5 : 3)) finish(world.status === 'won'); }
  return mode;
}

let last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000)); last = now;
  if (state === 'loading' || !world) return;
  if (state !== 'playing') menuPad(dt);
  if (state === 'loading') return;
  if (state === 'paused' || state === 'over') return;
  const mode = advance(dt);
  if (state === 'menu') stage.render(dt, menuLook, 'menu', 6);
  else { stage.glance = input.glance; stage.render(dt, input.look, mode ?? view, 4); hud.draw(dt, world, stage.camera, { alerts, mode, input, paused: state !== 'playing' }); }
}

document.addEventListener('pointerlockchange', () => { if (!input.locked && state === 'playing' && settings.mouse && world.player.alive) pause(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });

async function boot() {
  begin({ mode: 'demo' }, true);
  document.fonts.load('400 16px "B612 Mono"').catch(() => {});
  await document.fonts.load('700 40px B612').catch(() => {});
  await load('Aerial Ace');
  menu();
  requestAnimationFrame(frame);
}
boot();

// Opened with #test, the page hands its internals to the browser smoke test.
if (location.hash === '#test') {
  window.aerialAce = { stage, hud, input, settings, alerts, play, menu, briefing, begin, load, advance, steerToward, get world() { return world; }, get state() { return state; }, get view() { return view; }, set view(v) { view = v; } };
}
