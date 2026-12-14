const puppeteer = require('puppeteer');
const chromium = require('@sparticuz/chromium').default;
(async () => {
  chromium.setGraphicsMode = true;
  const browser = await puppeteer.launch({
    headless: 'new', executablePath: await chromium.executablePath(), protocolTimeout: 600000,
    env: { ...process.env, LD_LIBRARY_PATH: '/tmp/al2023/lib:/tmp:' + (process.env.LD_LIBRARY_PATH || '') },
    args: [...chromium.args, '--no-sandbox', '--disable-setuid-sandbox', '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader', '--disable-gpu-sandbox', '--disable-dev-shm-usage', '--disable-gpu-watchdog', '--window-size=420,280']
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 420, height: 280 });
  const errs = [];
  page.on('pageerror', e => errs.push(e.message));
  await page.goto('http://localhost:3000/', { waitUntil: 'networkidle2', timeout: 30000 });
  await new Promise(r => setTimeout(r, 1000));
  await page.evaluate(() => {
    game._applyQuality('low');
    game.world.water.visible = false; game.renderer.shadowMap.enabled = false;
    game.world.sun.castShadow = false; game.world.grassVisible = false;
    ['rain', 'snow', 'petals', 'leaves', 'fireflies'].forEach(k => game.world[k].visible = false);
    document.getElementById('startBtn').click();
  });
  await new Promise(r => setTimeout(r, 4000));
  const res = await page.evaluate(async () => {
    const states = {};
    for (const [name, hour, season] of [['morning', 7.5, 'Spring'], ['noon', 12, 'Summer'], ['goldenHour', 17.7, 'Autumn'], ['night', 23, 'Spring'], ['winterDay', 11, 'Winter']]) {
      game.time.hour = hour;
      game.world.setSeason(season, true);
      await new Promise(r => setTimeout(r, 700));
      game.world.update(0.02);
      game._updateCamera(0.02);
      game.postfx.render(game.scene, game.camera, game._postParams());
      const c = game.renderer.domElement;
      const ctx = c.getContext('webgl2') || c.getContext('webgl');
      const px = new Uint8Array(12);
      const pts = [];
      for (const y of [0.1, 0.5, 0.9]) {
        ctx.readPixels(Math.round(c.width / 2), Math.round(c.height * (1 - y)), 1, 1, ctx.RGBA, ctx.UNSIGNED_BYTE, px);
        pts.push([px[0], px[1], px[2]]);
      }
      states[name] = { L: game.world.luminance.toExponential(1), pts };
    }
    // HUD/menu state checks
    states.hudVisible = !document.getElementById('hud').classList.contains('hidden');
    game.setMode('photo');
    await new Promise(r => setTimeout(r, 600));
    states.vfVisible = !document.getElementById('vf').classList.contains('hidden');
    states.vfText = document.getElementById('vfFocal').textContent + ' ' + document.getElementById('vfF').textContent + ' ' + document.getElementById('vfISO').textContent;
    game.setMode('walk');
    return states;
  });
  console.log(JSON.stringify(res, null, 1));
  console.log('PAGE ERRORS:', errs.length ? errs : 'none');
  await browser.close();
  process.exit(0);
})().catch(e => { console.error('FAILED', e.message); process.exit(1); });
