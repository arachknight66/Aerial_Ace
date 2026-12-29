// Browser smoke test for controllers and the quiet mission: plays the built file with nothing
// but a simulated controller, from the first menu to the end of a sortie. Needs Playwright.
const { chromium } = require('playwright');
const path = require('node:path');
const assert = require('node:assert');

(async () => {
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
  const page = await (await browser.newContext({ viewport: { width: 960, height: 540 }, offline: true })).newPage(), errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.stack));
  await page.addInitScript(() => {
    // A save from before the quiet mission existed: missions 0 to 4 open, and a checkpoint in the old number 4.
    localStorage.getItem('aerial-ace') ?? localStorage.setItem('aerial-ace', JSON.stringify({ quality: 'low', open: 4, resume: { mission: 4, sector: 1 } }));
    const pad = { index: 0, id: 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 02fd)', mapping: 'standard', connected: true, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })), shakes: 0, vibrationActuator: { playEffect: async () => { pad.shakes++; } } };
    window.fakePad = pad; window.plugged = true; navigator.getGamepads = () => (window.plugged ? [pad] : [null]);
  });
  await page.goto(`file://${path.resolve(__dirname, '../dist/aerial-ace.html')}#test`);
  const wait = (fn, arg, timeout = 45000) => page.waitForFunction(fn, arg, { timeout });
  const until = (state) => wait((s) => window.aerialAce?.state === s, state);
  const get = (fn, arg) => page.evaluate(fn, arg);
  const ok = (name) => console.log(`ok  ${name}`);
  const frames = (n = 3) => get((k) => new Promise((done) => { const f = () => (k-- > 0 ? requestAnimationFrame(f) : done()); f(); }), n);
  const hold = async (b, on = true) => { await get(([i, v]) => { fakePad.buttons[i].pressed = v; fakePad.buttons[i].value = v ? 1 : 0; }, [b, on]); await frames(); };
  const press = async (b) => { await hold(b); await hold(b, false); };
  const stick = async (x, y) => { await get((v) => { fakePad.axes[0] = v[0]; fakePad.axes[1] = v[1]; }, [x, y]); await frames(); };
  const focus = () => get(() => document.activeElement?.textContent ?? '');
  const A = 0, B = 1, X = 2, LB = 4, RT = 7, VIEW = 8, START = 9, UP = 12, DOWN = 13;
  /** Walks the highlight the way a person would: toward the thing wanted, one press at a time. */
  const choose = async (text) => {
    for (let i = 0; i < 40; i++) {
      if ((await focus()).includes(text)) return press(A);
      await press(await get((want) => {
        const all = [...document.querySelectorAll('#ui button')], to = all.find((n) => n.textContent.includes(want))?.getBoundingClientRect(), at = document.activeElement.getBoundingClientRect();
        if (!to || !document.querySelector('#ui').contains(document.activeElement)) return 13;
        const dy = to.top - at.top; return Math.abs(dy) > 6 ? (dy > 0 ? 13 : 12) : to.left > at.left ? 15 : 14;
      }, text));
    }
    throw new Error(`could not reach "${text}" with the directional pad, at "${await focus()}"`);
  };

  await until('menu');
  const saved = await get(() => ({ open: aerialAce.settings.open, mission: aerialAce.settings.resume.mission }));
  assert.deepEqual(saved, { open: 5, mission: 5 }); // still The Oracle, which moved up by one
  ok('an old save keeps its place in the longer campaign');

  await choose('Settings'); await choose('Controller'); await page.getByText('Xbox Wireless Controller is connected').waitFor();
  await choose('Cannon'); await page.getByText('Press a button').waitFor(); await press(LB);
  assert.equal(await get(() => aerialAce.input.pads.map.gun), LB); assert.equal(await get(() => aerialAce.input.pads.map.left), A);
  await page.getByRole('button', { name: 'Cannon' }).getByText('LB').waitFor();
  await choose('Restore the usual buttons'); assert.equal(await get(() => aerialAce.input.pads.map.gun), A);
  await press(B); await page.getByRole('heading', { name: 'Settings' }).waitFor(); await press(B);
  ok('menus and button mapping by controller');

  await choose('Campaign'); assert.equal(await page.locator('.mission').count(), 7);
  await choose('Unobserved'); await page.getByRole('button', { name: 'Take off' }).waitFor({ timeout: 45000 }); await until('menu');
  await choose('Take off'); await until('playing');
  assert.equal(await get(() => aerialAce.world.player.gunAmmo), 900); // the press that chose "Take off" is not a shot
  assert.equal(await get(() => aerialAce.input.locked), false);
  await get(() => { aerialAce.world.watch.look = () => {}; const p = aerialAce.world.player; p.pos.y += 900; });
  const x0 = await get(() => aerialAce.world.player.forward.x);
  await stick(0.9, 0); await wait((x) => aerialAce.world.player.forward.x > x + 0.12, x0); await stick(0, 0);
  await hold(RT); await wait(() => aerialAce.world.player.controls.burner === 1); await hold(RT, false);
  await press(X); await wait(() => aerialAce.world.player.flareCount === 7);
  await press(VIEW); await wait(() => aerialAce.world.wing.pilot.order !== 'free');
  await hold(A); await wait(() => aerialAce.world.player.gunAmmo < 900); await hold(A, false);
  assert.ok(await get(() => fakePad.shakes > 0));
  await get(() => { aerialAce.world.player.vel.setLength(260); }); await press(UP); await press(UP); await wait(() => aerialAce.world.player.trick?.id === 'cobra');
  ok('steering, afterburner, flares, orders, cannon, vibration and a cobra');

  await press(START); await until('paused'); await press(START); await until('playing');
  await get(() => { window.plugged = false; dispatchEvent(new Event('gamepaddisconnected')); }); await until('paused');
  await get(() => { window.plugged = true; }); await frames(); await stick(0, 0.9); await stick(0, 0); await press(START); await until('playing');
  ok('pausing, and unplugging pauses too');

  await get(() => { const w = aerialAce.world; delete w.watch.look; w.watch.exposure = 1; w.watch.rate = 1; });
  await wait(() => aerialAce.world.watch.alarms === 1 && aerialAce.world.livingEnemies.length >= 2);
  await get(() => { const v = aerialAce.world.watch; v.alarms = v.limit; v.alarm = false; v.raise(); });
  await until('over'); await page.getByRole('button', { name: 'Retry from checkpoint' }).waitFor();
  await press(A); await until('playing'); assert.equal(await get(() => aerialAce.world.watch.alarms), 0);
  ok('the alarm, being seen too often, and trying again');

  for (const quality of ['medium', 'high', 'low']) {
    await get((q) => { const s = aerialAce.stage; s.setQuality(q); s.adaptive = false; s.renderer.setPixelRatio(0.4); s.composer?.setPixelRatio(0.4); aerialAce.f0 = s.renderer.info.render.frame; }, quality);
    await page.waitForFunction(() => aerialAce.stage.renderer.info.render.frame > aerialAce.f0 + 60, null, { timeout: 60000, polling: 250 });
  }
  ok('night draws on every graphics setting');

  assert.deepEqual(errors, []); ok('no console errors');
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
