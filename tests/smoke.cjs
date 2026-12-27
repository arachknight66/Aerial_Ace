// Browser smoke test: opens the built file from disk with the network cut, then
// plays it through real mouse, keyboard and menu input. Needs Playwright.
const { chromium } = require('playwright');
const path = require('node:path');
const assert = require('node:assert');

(async () => {
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
  const ctx = await browser.newContext({ viewport: { width: 960, height: 540 }, offline: true });
  const page = await ctx.newPage(), errors = [], external = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.stack));
  page.on('request', (r) => { if (!/^(file|data|blob):/.test(r.url())) external.push(r.url()); });
  await page.addInitScript(() => localStorage.setItem('aerial-ace', JSON.stringify({ quality: 'low', ...JSON.parse(localStorage.getItem('aerial-ace') ?? '{}') })));
  await page.goto(`file://${path.resolve(__dirname, '../dist/aerial-ace.html')}#test`);
  const until = (state) => page.waitForFunction((s) => aerialAce.state === s, state, { timeout: 45000 });
  const get = (fn) => page.evaluate(fn);
  const ok = (name) => console.log(`ok  ${name}`);

  await until('menu');
  await page.getByRole('button', { name: 'Controls and tactics' }).click();
  await page.getByRole('button', { name: 'Back' }).click();
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Back' }).click();
  await page.getByRole('button', { name: 'Cadet' }).click();
  assert.equal(await get(() => aerialAce.settings.difficulty), 'cadet');
  ok('menus');

  await page.getByRole('button', { name: 'Fly the mission' }).click();
  await until('playing');
  assert.equal(await get(() => aerialAce.input.locked), true);
  const x0 = await get(() => aerialAce.world.player.forward.x);
  await page.mouse.move(500, 270); await page.mouse.move(800, 270, { steps: 6 });
  await page.waitForFunction((x) => aerialAce.world.player.forward.x > x + 0.15, x0, { timeout: 15000 });
  ok('mouse aim turns the jet right');

  await page.mouse.down(); await page.waitForFunction(() => aerialAce.world.player.gunAmmo < 900); await page.mouse.up();
  await page.mouse.click(800, 270, { button: 'right' }); await page.waitForFunction(() => aerialAce.world.player.missiles === 15);
  await page.keyboard.press('KeyR'); await page.waitForFunction(() => aerialAce.world.player.flareCount === 7);
  await page.keyboard.press('KeyV'); await page.waitForFunction(() => aerialAce.view === 'nose'); await page.keyboard.press('KeyV');
  ok('cannon, missile, flares, view');

  await page.keyboard.press('KeyP'); await until('paused');
  const t = await get(() => aerialAce.world.time); await page.waitForTimeout(400);
  assert.equal(await get(() => aerialAce.world.time), t);
  await page.getByRole('button', { name: 'Resume' }).click(); await until('playing');
  ok('pause freezes the world and resumes');

  await page.keyboard.press('KeyM'); await page.waitForFunction(() => !aerialAce.settings.mouse);
  await get(() => { aerialAce.world.player.quat.identity(); aerialAce.world.player.updateAxes(); });
  await page.keyboard.down('KeyD'); await page.waitForFunction(() => aerialAce.world.player.right.y < -0.3, null, { timeout: 15000 }); await page.keyboard.up('KeyD');
  ok('keyboard roll');

  await get(() => { const p = aerialAce.world.player; p.pos.z = -9100; p.pos.y = 1800; });
  await page.waitForFunction(() => aerialAce.world.sector === 1);
  await get(() => aerialAce.world.damage(aerialAce.world.player, 999, 'them'));
  await until('over');
  await page.getByRole('button', { name: 'Retry from checkpoint' }).click(); await until('playing');
  assert.equal(await get(() => aerialAce.world.sector), 1);
  ok('checkpoint, death and retry');

  await get(() => { const w = aerialAce.world; w.sector = 4; w.aceDown = true; w.player.pos.z = -56100; w.player.pos.y = 1500; });
  await until('over');
  await page.getByText('Feet wet. You made it.').waitFor();
  assert.ok(await get(() => JSON.parse(localStorage.getItem('aerial-ace')).best > 0));
  ok('victory screen and saved score');

  await page.getByRole('button', { name: 'Quit to menu' }).click(); await until('menu');
  await page.getByRole('button', { name: /Continue from/ }).waitFor();
  await page.getByRole('button', { name: /Open Skies/ }).click(); await until('playing');
  await page.waitForFunction(() => aerialAce.world.livingEnemies.length > 0, null, { timeout: 30000 });
  ok('endless mode spawns a wave');

  for (const quality of ['medium', 'high', 'low']) { // software rendering is slow, so a couple of frames each
    await page.evaluate((q) => { const s = aerialAce.stage; s.setQuality(q); s.adaptive = false; s.renderer.setPixelRatio(0.4); s.composer?.setPixelRatio(0.4); aerialAce.f0 = s.renderer.info.render.frame; }, quality);
    await page.waitForFunction(() => aerialAce.stage.renderer.info.render.frame > aerialAce.f0 + 40, null, { timeout: 60000, polling: 250 });
  }
  ok('ocean, forest, ray-marched vapour: every graphics setting draws');

  assert.deepEqual(errors, []); assert.deepEqual(external, []);
  ok('no console errors, no network requests');
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
