// test-gameplay.js — logic-focused headless tests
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
    headless: 'new', executablePath: exePath, protocolTimeout: 600000,
    env: { ...process.env, LD_LIBRARY_PATH: '/tmp/al2023/lib:/tmp:' + (process.env.LD_LIBRARY_PATH || '') },
    args: [...chromium.args, '--no-sandbox', '--disable-setuid-sandbox', '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader', '--disable-gpu-sandbox', '--disable-dev-shm-usage', '--disable-gpu-watchdog', '--window-size=400,260']
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 400, height: 260 });
  const logs = [];
  page.on('pageerror', e => logs.push('[pageerror] ' + e.message));
  page.on('console', m => logs.push('[console.' + m.type() + '] ' + m.text()));
  await page.goto('http://localhost:8899/', { waitUntil: 'networkidle2', timeout: 30000 });
  await page.evaluateOnNewDocument(() => {});
  await new Promise(r => setTimeout(r, 1200));
  await page.evaluate(() => {
    game._applyQuality('low');
    game.world.water.visible = false;
    game.renderer.shadowMap.enabled = false;
    game.world.sun.castShadow = false;
    game.world.grassVisible = false;
    ['rain', 'snow', 'petals', 'leaves', 'fireflies'].forEach(k => game.world[k].visible = false);
    document.getElementById('startBtn').click();
  });
  await new Promise(r => setTimeout(r, 1500));

  const results = await page.evaluate(async () => {
    const R = {};
    // ---- 1. player movement direction: yaw=0 faces -z, W should decrease z
    const p = game.player;
    const z0 = p.position.z, x0 = p.position.x;
    game.input.keys.add('KeyW');
    for (let i = 0; i < 10; i++) p.update(0.1);
    game.input.keys.delete('KeyW');
    R.moveForward = { dx: (p.position.x - x0).toFixed(2), dz: (p.position.z - z0).toFixed(2), ok: p.position.z < z0 - 1 };
    // strafe right: D should increase x (right = (cos0,0,-sin0) = +x)
    const x1 = p.position.x;
    game.input.keys.add('KeyD');
    for (let i = 0; i < 10; i++) p.update(0.1);
    game.input.keys.delete('KeyD');
    R.strafeRight = { dx: (p.position.x - x1).toFixed(2), ok: p.position.x > x1 + 1 };
    // look direction sanity
    p.yaw = 0; p.pitch = 0;
    const ld = p.lookDir;
    R.lookDir = { v: [ld.x.toFixed(2), ld.y.toFixed(2), ld.z.toFixed(2)], ok: Math.abs(ld.z + 1) < 0.01 };

    // ---- 2. drone: pitch forward should accelerate along camera horizontal forward
    const d = game.drone;
    game.setMode('drone');
    d.deploy();
    d.throttle = 0.45; // hover
    for (let i = 0; i < 20; i++) d.update(0.05);
    d.stick.y = 0.9; // forward (nose down)
    for (let i = 0; i < 30; i++) d.update(0.05);
    d.applyFPVCamera(game.camera);
    const camDir = game.camera.getWorldDirection(new THREE.Vector3());
    const horizVel = new THREE.Vector3(d.vel.x, 0, d.vel.z).normalize();
    const horizCam = new THREE.Vector3(camDir.x, 0, camDir.z).normalize();
    const align = horizVel.dot(horizCam);
    R.droneForward = { vel: [d.vel.x.toFixed(1), d.vel.y.toFixed(1), d.vel.z.toFixed(1)], camDir: [camDir.x.toFixed(2), camDir.y.toFixed(2), camDir.z.toFixed(2)], align: align.toFixed(2), ok: align > 0.7 };
    d.stick.y = 0; d.throttle = 0; d.retract();
    game.setMode('walk');

    // ---- 3. drone yaw: A key should turn left (yaw increase)
    game.setMode('drone');
    d.deploy();
    d.yawStick = 1;
    for (let i = 0; i < 30; i++) d.update(0.05);
    const e = new THREE.Euler().setFromQuaternion(d.quat, 'YXZ');
    R.droneYawA = { yaw: e.y.toFixed(2), ok: e.y > 0.3 };
    d.yawStick = 0; d.retract();
    game.setMode('walk');

    // ---- 4. sleep advances to morning
    game.time.hour = 23;
    const day0 = game.time.day;
    game.sleep('home');
    await new Promise(r => setTimeout(r, 4200));
    R.sleep = { hour: game.time.hour.toFixed(1), day: game.time.day, ok: Math.abs(game.time.hour - 7) < 0.5 && game.time.day === day0 + 1 };

    // ---- 5. tent placement
    game.player.placeMode = 'tent';
    game.world.beginPlace('tent');
    const tp = new THREE.Vector3(50, game.world.groundHeight(50, 40), 40);
    game.world.updatePlace(tp);
    const kind = game.world.confirmPlace();
    R.tent = { kind, interactables: game.world.interactables.length, ok: kind === 'tent' };

    // ---- 6. seasons
    game.world.setSeason('Winter', true);
    R.season = { name: game.world.season, snow: game.world.terrainUni.uSnow.value.toFixed(2), ok: game.world.season === 'Winter' };
    game.world.setSeason('Autumn');
    R.autumn = { tint: game.world.terrainUni.uSeasonTint.value.x.toFixed(2) };

    // ---- 7. weather director
    game.world.setWeather('Storm', true);
    R.storm = { cloud: game.world.weatherParams.cloud.toFixed(2), rain: game.world.weatherParams.rain.toFixed(2), ok: game.world.weatherParams.rain > 0.9 };
    game.world.setWeather('Clear', true);

    // ---- 8. wildlife scan
    game.setMode('photo');
    game.gear.active().focus = 10;
    const scan = game.wildlife.scanForPhoto(game.camera);
    R.scan = { count: scan.length };

    // ---- 9. video recording (real-time canvas capture)
    const vids0 = (await game.storage.listVideos()).length;
    game.setMode('video');
    game.gear.startRecording('cine');
    await new Promise(r => setTimeout(r, 4000));
    game.gear.stopRecording();
    await new Promise(r => setTimeout(r, 5000));
    R.video = { before: vids0, after: (await game.storage.listVideos()).length, rec: !!game.gear.recording };

    // ---- 10. gear recharge + flashlight
    game.gear.state.batteries = 0;
    game.gear.recharge();
    R.recharge = { batteries: game.gear.state.batteries };
    game.gear.toggleFlashlight();
    R.flashlight = { on: game.gear.state.flashlight, intensity: game.flashlight.intensity > 0 };
    game.gear.toggleFlashlight();

    // ---- 11. exposure ranges through a day (photo mode with tripod for long exposures)
    game.setMode('photo');
    game.gear.state.tripod = true;
    const exposures = {};
    for (const h of [1, 6.2, 8, 12, 17.9, 20, 23]) {
      game.time.hour = h;
      game.world.update(0.05);
      game.gear.autoExpose();
      exposures[h] = { L: game.world.luminance.toExponential(1), B: game.gear.brightness().toFixed(2) };
    }
    R.exposures = exposures;
    game.setMode('walk');
    return R;
  });
  console.log(JSON.stringify(results, null, 1));
  console.log('--- ERRORS ---');
  logs.filter(l => l.includes('error') || l.includes('Error')).slice(0, 10).forEach(l => console.log(l));
  await browser.close();
  server.close();
  process.exit(0);
})().catch(e => { console.error('TEST FAILED:', e.message); process.exit(1); });
