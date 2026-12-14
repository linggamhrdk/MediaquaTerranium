// smoke-test.js — headless browser test (lightweight for software GL)
const puppeteer = require('puppeteer');
const chromium = require('@sparticuz/chromium').default;
const http = require('http');
const fs = require('fs');
const path = require('path');

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = http.createServer((req, res) => {
  let p = path.join(__dirname, '..', 'game', req.url === '/' ? 'index.html' : decodeURIComponent(req.url.split('?')[0]));
  fs.readFile(p, (err, data) => {
    if (err) { res.writeHead(404); res.end('nf'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(p)] || 'application/octet-stream' });
    res.end(data);
  });
});

(async () => {
  await new Promise(r => server.listen(8899, r));
  chromium.setGraphicsMode = true;
  const exePath = await chromium.executablePath();
  const browser = await puppeteer.launch({
    headless: 'new',
    executablePath: exePath,
    protocolTimeout: 600000,
    env: { ...process.env, LD_LIBRARY_PATH: '/tmp/al2023/lib:/tmp:' + (process.env.LD_LIBRARY_PATH || '') },
    args: [...chromium.args, '--no-sandbox', '--disable-setuid-sandbox', '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader', '--disable-gpu-sandbox', '--disable-dev-shm-usage', '--disable-gpu-watchdog', '--window-size=400,260']
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 400, height: 260 });
  const logs = [];
  page.on('console', m => logs.push(`[console.${m.type()}] ${m.text()}`));
  page.on('pageerror', e => logs.push(`[pageerror] ${e.message}`));
  page.on('requestfailed', r => logs.push(`[reqfail] ${r.url()}`));
  browser.process().stderr.on('data', d => { const s = d.toString(); if (s.includes('ERROR') || s.includes('Fatal')) logs.push('[chrome] ' + s.slice(0, 300)); });
  await page.goto('http://localhost:8899/', { waitUntil: 'networkidle2', timeout: 30000 });
  await new Promise(r => setTimeout(r, 1500));
  await page.evaluate(() => {
    game._applyQuality('low');
    game.settings.captureQuality = 'low';
    // lighten for software GL: no reflections/shadows/grass/particles
    game.world.water.visible = false;
    game.renderer.shadowMap.enabled = false;
    game.world.sun.castShadow = false;
    game.world.grassVisible = false;
    ['rain', 'snow', 'petals', 'leaves', 'fireflies'].forEach(k => game.world[k].visible = false);
    document.getElementById('startBtn').click();
  });
  await new Promise(r => setTimeout(r, 8000));
  const frames = await page.evaluate(() => window.__frames || 0);
  await page.evaluate(() => { let n = 0; const old = game.loop.bind(game); game.loop = () => { window.__frames = ++n; return old(); }; });

  console.log('STEP: state');
  const state = await page.evaluate(() => ({
    mode: game.mode, hour: game.time.hour.toFixed(2), luminance: game.world.luminance.toFixed(4),
    grassTiles: game.world._grassTiles.size, interactables: game.world.interactables.length,
    animals: game.wildlife.animals.length, playerY: game.player.position.y.toFixed(1),
    weather: game.world.weatherName, season: game.world.season, sunEl: game.world.sunDir.y.toFixed(2)
  }));
  console.log('STEP: photo');
  const photoRes = await page.evaluate(async () => {
    game.setMode('photo');
    await new Promise(r => setTimeout(r, 1500));
    const a = game.gear.state.photo;
    const before = { shIdx: a.shIdx, isoIdx: a.isoIdx, B: game.gear.brightness().toFixed(3), ev: game.gear.evMeter().toFixed(2) };
    await game.gear.capturePhoto();
    const hist = Array.from(game.gear.hist);
    return { before, shots: game.gear.shots, histSum: hist.reduce((s, x) => s + x, 0).toFixed(3), histPeak: hist.indexOf(Math.max(...hist)) };
  });
  console.log('STEP: night');
  const nightRes = await page.evaluate(async () => {
    game.setMode('walk');
    game.time.hour = 23.5;
    await new Promise(r => setTimeout(r, 800));
    game.setMode('photo');
    game.gear.state.photo.shIdx = 4; game.gear.state.photo.isoIdx = 5; game.gear.state.photo.fIdx = 0;
    game.gear.state.photo.auto = false;
    await new Promise(r => setTimeout(r, 400));
    return { L: game.world.luminance.toExponential(2), B: game.gear.brightness().toFixed(4), night: game.world.skyUniforms.uNight.value.toFixed(2) };
  });
  console.log('STEP: canvas-sample');
  const sample = await page.evaluate(() => {
    game.time.hour = 16.5; game.setMode('walk');
    return new Promise(res => setTimeout(() => {
      const c = game.renderer.domElement;
      const ctx = c.getContext('webgl2') || c.getContext('webgl');
      const px = new Uint8Array(4);
      const pts = {};
      for (const [name, x, y] of [['sky', 0.5, 0.08], ['mid', 0.5, 0.45], ['ground', 0.5, 0.9], ['left', 0.1, 0.5], ['right', 0.9, 0.5]]) {
        ctx.readPixels(Math.round(c.width * x), Math.round(c.height * (1 - y)), 1, 1, ctx.RGBA, ctx.UNSIGNED_BYTE, px);
        pts[name] = [px[0], px[1], px[2]];
      }
      res(pts);
    }, 2500));
  });
  console.log('STEP: drone');
  const droneRes = await page.evaluate(async () => {
    game.time.hour = 9;
    game.setMode('drone');
    await new Promise(r => setTimeout(r, 500));
    game.drone.throttle = 0.72;
    await new Promise(r => setTimeout(r, 6000));
    return { deployed: game.drone.deployed, y: game.drone.pos.y.toFixed(1), battery: game.drone.battery.toFixed(3), rssi: game.drone.rssi().toFixed(2), dmg: game.drone.damage.toFixed(2) };
  });
  console.log('STEP: editor');
  const edRes = await page.evaluate(async () => {
    game.setMode('walk');
    await game.editor.open();
    await new Promise(r => setTimeout(r, 600));
    const pool = document.querySelectorAll('#edPhotos .pool-item').length;
    await game.editor._load('photo', (await game.storage.listPhotos())[0].id);
    await new Promise(r => setTimeout(r, 500));
    const canvas = document.querySelector('#edViewer canvas');
    return { pool, viewerCanvas: !!canvas, w: canvas ? canvas.width : 0 };
  });
  console.log('STEP: gallery');
  const galRes = await page.evaluate(async () => {
    game.editor.close();
    await game.ui.openGallery();
    await new Promise(r => setTimeout(r, 500));
    return { items: document.querySelectorAll('#galGrid .gal-item').length };
  });
  await page.screenshot({ path: '/tmp/shot_walk.png' });
  console.log(JSON.stringify({ frames, state, photoRes, nightRes, sample, droneRes, edRes, galRes }, null, 1));
  console.log('--- LOGS (' + logs.length + ') ---');
  [...new Set(logs)].slice(0, 25).forEach(l => console.log(l));
  await browser.close();
  server.close();
  process.exit(0);
})().catch(e => { console.error('TEST FAILED:', e.message); process.exit(1); });
