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
  const until = (state) => page.waitForFunction((s) => window.aerialAce?.state === s, state, { timeout: 45000 });
  const get = (fn) => page.evaluate(fn);
  const ok = (name) => console.log(`ok  ${name}`);

  await until('menu');
  await page.getByRole('button', { name: 'Controls and tactics' }).click();
  await page.getByText('Shoot', { exact: true }).waitFor(); assert.ok(!(await page.locator('#ui').innerText()).includes('[object'));
  await page.getByRole('button', { name: 'Back' }).click();
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Back' }).click();
  await page.getByRole('button', { name: 'Cadet' }).click();
  assert.equal(await get(() => aerialAce.settings.difficulty), 'cadet');
  ok('menus');

  await page.getByRole('button', { name: 'Manoeuvres' }).click(); await page.getByText('Stand on the tail').waitFor(); await page.getByRole('button', { name: 'Back' }).click();
  await page.getByRole('button', { name: 'Start the campaign' }).click(); await page.getByText('Eleven pilots have flown').waitFor({ timeout: 45000 });
  await page.getByRole('button', { name: 'Take off' }).click();
  await until('playing');
  assert.equal(await get(() => aerialAce.input.locked), true);
  const x0 = await get(() => aerialAce.world.player.forward.x);
  await page.mouse.move(500, 270); await page.mouse.move(800, 270, { steps: 6 });
  await page.waitForFunction((x) => aerialAce.world.player.forward.x > x + 0.15, x0, { timeout: 15000 });
  ok('mouse aim turns the jet right');

  await page.mouse.down(); await page.waitForFunction(() => aerialAce.world.player.gunAmmo < 900); await page.mouse.up();
  await page.mouse.click(800, 270, { button: 'right' }); await page.waitForTimeout(300);
  assert.equal(await get(() => aerialAce.world.player.missiles), 16); // simple controls hold fire until there is a lock
  await page.keyboard.press('Space'); await page.waitForFunction(() => aerialAce.world.player.flareCount === 7);
  await page.keyboard.press('KeyV'); await page.waitForFunction(() => aerialAce.view === 'nose'); await page.keyboard.press('KeyV');
  ok('cannon, missile, flares, view');

  await page.keyboard.press('KeyP'); await until('paused');
  const t = await get(() => aerialAce.world.time); await page.waitForTimeout(400);
  assert.equal(await get(() => aerialAce.world.time), t);
  await page.getByRole('button', { name: 'Resume' }).click(); await until('playing');
  ok('pause freezes the world and resumes');

  await page.keyboard.down('ArrowLeft'); await page.waitForFunction(() => aerialAce.world.player.right.y > 0.25, null, { timeout: 15000 }); await page.keyboard.up('ArrowLeft');
  await get(() => { const p = aerialAce.world.player; p.pos.y = 3500; });
  await page.waitForFunction(() => Math.abs(aerialAce.world.player.right.y) < 0.08 && Math.abs(aerialAce.world.player.forward.y) < 0.15, null, { timeout: 30000 });
  ok('simple controls: one key turns, letting go levels out');

  await get(() => { const p = aerialAce.world.player; p.vel.setLength(260); });
  await page.keyboard.down('KeyQ'); await page.keyboard.press('KeyW'); await page.keyboard.press('KeyW'); await page.keyboard.up('KeyQ');
  await page.waitForFunction(() => aerialAce.world.player.trick?.id === 'cobra'); await page.waitForFunction(() => aerialAce.world.player.alpha > 1.2, null, { timeout: 15000 });
  await page.waitForFunction(() => !aerialAce.world.player.trick, null, { timeout: 30000 });
  await get(() => { aerialAce.world.player.vel.setLength(260); });
  await page.keyboard.down('KeyQ'); await page.keyboard.press('KeyS'); await page.keyboard.press('KeyS'); await page.keyboard.up('KeyQ');
  await page.waitForFunction(() => aerialAce.world.player.trick?.id === 'loop' && aerialAce.world.player.trick.time > 0.6, null, { timeout: 15000 });
  await page.keyboard.press('KeyD'); await page.waitForFunction(() => !aerialAce.world.player.trick, null, { timeout: 15000 });
  ok('key combos: a cobra stands on its tail, steering breaks off a loop');

  await get(() => { aerialAce.settings.scheme = 'expert'; });
  await page.mouse.click(800, 270, { button: 'right' }); await page.waitForFunction(() => aerialAce.world.player.missiles === 15);
  await page.keyboard.press('KeyM'); await page.waitForFunction(() => !aerialAce.settings.mouse);
  await get(() => { aerialAce.world.player.quat.identity(); aerialAce.world.player.updateAxes(); });
  await page.keyboard.down('KeyD'); await page.waitForFunction(() => aerialAce.world.player.right.y < -0.3, null, { timeout: 15000 }); await page.keyboard.up('KeyD');
  ok('expert controls: missile without a lock, keyboard roll');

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
  await page.getByRole('button', { name: /Continue: The Glass Road/ }).waitFor();
  await page.getByRole('button', { name: 'Campaign' }).click(); assert.equal(await page.locator('.mission:not(:disabled)').count(), 2);
  await page.getByRole('button', { name: 'Back' }).click();
  for (const place of ['Tamarisk Basin', 'Vardholm', 'Skarn Fjord']) { // every map builds and draws
    await page.getByRole('button', { name: /Open Skies/ }).click(); await page.getByRole('button', { name: place }).click(); await page.getByRole('button', { name: 'Take off' }).click(); await until('playing');
    await page.waitForFunction((t) => aerialAce.world.time > t, 0.3, { timeout: 20000 });
    if (place !== 'Skarn Fjord') { await page.keyboard.press('KeyP'); await until('paused'); await page.getByRole('button', { name: 'Quit to menu' }).click(); await until('menu'); }
  }
  ok('campaign unlocks the next mission, and all maps load');
  await page.waitForFunction(() => aerialAce.world.livingEnemies.length > 0, null, { timeout: 30000 });
  ok('endless mode spawns a wave');

  for (const quality of ['medium', 'high', 'low']) { // software rendering is slow, so a couple of frames each
    await page.evaluate((q) => { const s = aerialAce.stage; s.setQuality(q); s.adaptive = false; s.renderer.setPixelRatio(0.4); s.composer?.setPixelRatio(0.4); aerialAce.f0 = s.renderer.info.render.frame; }, quality);
    await page.waitForFunction(() => aerialAce.stage.renderer.info.render.frame > aerialAce.f0 + 90, null, { timeout: 60000, polling: 250 });
    if (quality === 'high') { // the transform on the graphics card must give waves as tall as the wind spectrum predicts
      const tall = await page.evaluate(() => {
        const { renderer, env } = aerialAce.stage, n = 256, unhalf = (h) => (h & 0x8000 ? -1 : 1) * ((h & 0x7c00) ? 2 ** (((h >> 10) & 31) - 15) * (1 + (h & 1023) / 1024) : 2 ** -14 * (h & 1023) / 1024);
        const px = new Uint16Array(n * n * 4); renderer.readRenderTargetPixels(env.ocean.cascades[0], 0, 0, n, n, px, undefined, 0);
        let sum = 0; for (let i = 1; i < px.length; i += 4) sum += unhalf(px[i]) ** 2;
        return 4 * Math.sqrt(sum / (n * n));
      });
      assert.ok(tall > 1.8 && tall < 3.2, `significant wave height ${tall}`);
    }
  }
  ok('ocean of the right height, forest, towns, clouds: every graphics setting draws');

  assert.deepEqual(errors, []); assert.deepEqual(external, []);
  ok('no console errors, no network requests');
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
