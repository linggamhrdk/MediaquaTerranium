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
    args: [...chromium.args, '--no-sandbox', '--disable-setuid-sandbox', '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader', '--disable-gpu-sandbox', '--disable-dev-shm-usage', '--disable-gpu-watchdog', '--autoplay-policy=no-user-gesture-required', '--window-size=400,260']
  });
  const page = await browser.newPage();
  page.on('console', m => console.log('[page]', m.text()));
  page.on('pageerror', e => console.log('[pageerror]', e.message));
  await page.goto('http://localhost:8899/', { waitUntil: 'networkidle2', timeout: 30000 });
  const res = await page.evaluate(async () => {
    const out = {};
    out.supported = {
      captureStream: typeof HTMLCanvasElement.prototype.captureStream === 'function',
      MediaRecorder: typeof MediaRecorder !== 'undefined',
      types: ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'].map(t => t + ':' + (MediaRecorder.isTypeSupported ? MediaRecorder.isTypeSupported(t) : 'n/a'))
    };
    // simple recording test on a plain 2d canvas
    const c = document.createElement('canvas');
    c.width = 320; c.height = 180;
    const ctx = c.getContext('2d');
    let n = 0;
    const draw = () => { ctx.fillStyle = '#2' + (n % 10) + '4862'; ctx.fillRect(0, 0, 320, 180); ctx.fillStyle = '#fff'; ctx.fillText('frame ' + n, 20, 90); n++; };
    draw();
    const stream = c.captureStream(10);
    out.track = stream.getVideoTracks().map(t => ({ label: t.label }));
    const mime = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find(t => MediaRecorder.isTypeSupported(t));
    out.mime = mime;
    const chunks = [];
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 2e6 });
    rec.ondataavailable = e => { chunks.push(e.data); out.dataEvents = (out.dataEvents || 0) + 1; };
    rec.onstop = () => { out.blobSize = new Blob(chunks).size; out.stopped = true; };
    rec.onerror = (e) => { out.recErr = e.error && e.error.name; };
    rec.start(500);
    const iv = setInterval(draw, 100);
    await new Promise(r => setTimeout(r, 2500));
    rec.stop();
    clearInterval(iv);
    await new Promise(r => setTimeout(r, 2000));
    out.dataEvents = out.dataEvents || 0;
    return out;
  });
  console.log(JSON.stringify(res, null, 1));
  await browser.close();
  server.close();
  process.exit(0);
})().catch(e => { console.error('FAILED', e); process.exit(1); });
