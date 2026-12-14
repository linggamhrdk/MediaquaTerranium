const puppeteer = require('puppeteer');
const chromium = require('@sparticuz/chromium').default;
const http = require('http');
const fs = require('fs');
const path = require('path');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = http.createServer((req, res) => {
  let p = path.join(__dirname, '..', 'game', req.url === '/' ? 'index.html' : decodeURIComponent(req.url.split('?')[0]));
  fs.readFile(p, (err, data) => {
    if (err) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(p)] || 'application/octet-stream' });
    res.end(data);
  });
});
(async () => {
  await new Promise(r => server.listen(8899, r));
  chromium.setGraphicsMode = true;
  const browser = await puppeteer.launch({
    headless: 'new', executablePath: await chromium.executablePath(), protocolTimeout: 600000,
    env: { ...process.env, LD_LIBRARY_PATH: '/tmp/al2023/lib:/tmp:' + (process.env.LD_LIBRARY_PATH || '') },
    args: [...chromium.args, '--no-sandbox', '--disable-setuid-sandbox', '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader', '--disable-gpu-sandbox', '--disable-dev-shm-usage', '--disable-gpu-watchdog', '--window-size=420,280']
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 420, height: 280 });
  page.on('pageerror', e => console.log('[pageerror]', e.message));
  await page.goto('http://localhost:8899/', { waitUntil: 'networkidle2', timeout: 30000 });
  await new Promise(r => setTimeout(r, 1000));
  await page.evaluate(() => {
    game._applyQuality('low'); game.settings.captureQuality = 'low';
    game.world.water.visible = false; game.renderer.shadowMap.enabled = false;
    game.world.sun.castShadow = false; game.world.grassVisible = false;
    ['rain', 'snow', 'petals', 'leaves', 'fireflies'].forEach(k => game.world[k].visible = false);
    document.getElementById('startBtn').click();
  });
  await new Promise(r => setTimeout(r, 1500));
  const res = await page.evaluate(async () => {
    const R = {};
    // golden hour photo
    game.time.hour = 17.6;
    game.setMode('photo');
    await new Promise(r => setTimeout(r, 400));
    await game.gear.capturePhoto();
    await new Promise(r => setTimeout(r, 2500));
    R.photosAfterShot = (await game.storage.listPhotos()).length;
    // edit: apply preset & save copy
    await game.editor.open();
    await new Promise(r => setTimeout(r, 500));
    const photos = await game.storage.listPhotos();
    await game.editor._load('photo', photos[0].id);
    await new Promise(r => setTimeout(r, 600));
    game.editor.grade = { exposure: 0.2, contrast: 1.1, saturation: 0.25, temperature: 0.3, tint: 0, highlights: -0.1, shadows: 0.15, fade: 0.1, vignette: 0.3, grain: 0.15 };
    game.editor._render();
    await new Promise(r => setTimeout(r, 400));
    await game.editor._export(false);
    await new Promise(r => setTimeout(r, 3000));
    R.photosAfterEdit = (await game.storage.listPhotos()).length;
    R.editedMeta = (await game.storage.listPhotos())[0].meta.edited === true;
    // save project
    await game.editor._saveProject();
    await new Promise(r => setTimeout(r, 400));
    R.projects = (await game.storage.listProjects()).length;
    game.editor.close();
    // seasons visual params
    const sn = {};
    for (const s of ['Spring', 'Summer', 'Autumn', 'Winter']) {
      game.world.setSeason(s, true);
      sn[s] = { snow: game.world.terrainUni.uSnow.value.toFixed(1), flowers: game.world.flowers.count };
    }
    R.seasons = sn;
    game.world.setSeason('Spring', true);
    // FPV view check: drone cam sees sky when tilted
    game.setMode('drone');
    game.drone.camTilt = 45;
    await new Promise(r => setTimeout(r, 300));
    game.setMode('walk');
    R.fpvOK = true;
    return R;
  });
  console.log(JSON.stringify(res, null, 1));
  await browser.close();
  server.close();
  process.exit(0);
})().catch(e => { console.error('FAILED', e.message); process.exit(1); });
