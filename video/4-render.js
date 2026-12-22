// Opens film.html in several headless browsers, asks each for its share of frames, pipes them into ffmpeg.
// node 4-render.js            -> full film      node 4-render.js 3.5 12 40  -> stills at those seconds
const fs = require('fs'), path = require('path'), http = require('http'), { spawn, execFileSync } = require('child_process'), { once } = require('events');
const { chromium } = require('playwright');
const B = process.env.BUILD || path.join(__dirname, 'build'), F = process.env.FONTS, ROOT = path.join(__dirname, '..'), FPS = 30, N = 4;
const TALL = !!process.env.TALL, [W, H] = TALL ? [1080, 1920] : [1920, 1080], NAME = process.env.OUT || 'autopro-film.mp4'; // TALL=1 gives the 9:16 layout
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const TL = JSON.parse(fs.readFileSync(B + '/timeline.json'));
const resDir = path.join(ROOT, 'tests/results'), resFile = fs.readdirSync(resDir).filter((f) => f.includes('mock')).sort().pop();
if (!fs.readFileSync(path.join(resDir, resFile), 'utf8').includes('Passed 20 of 20')) throw new Error('Film says 20 passed, tests disagree. Run npm test.');
const APP = read('public/index.html').replace(/<script.*?<\/script>/s, '').replace(/<link rel="stylesheet".*?>/, '<style>' + read('public/style.css') + '</style>');
const data = { TL, TESTS: require('../tests/scenarios').map((s) => s.title), APP_HTML: APP, SRC: read('video/film.html') };
const fonts = { '/font/archivo.woff2': F + '/archivo/files/archivo-latin-standard-normal.woff2', '/font/mono.woff2': F + '/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2' };
const srv = http.createServer((q, r) => { if (q.url.split('?')[0] === '/') { r.setHeader('content-type', 'text/html'); return r.end(read('video/film.html')); } if (fonts[q.url]) return r.end(fs.readFileSync(fonts[q.url])); r.writeHead(404); r.end(); });
(async () => {
  srv.listen(0); await once(srv, 'listening'); const url = `http://localhost:${srv.address().port}/${TALL ? '?tall' : ''}`;
  const open = async () => { const br = await chromium.launch(), p = await br.newPage({ viewport: { width: W, height: H } }); p.on('pageerror', (e) => { console.error('PAGE', e.message); process.exitCode = 1; }); await p.goto(url); await p.evaluate(async (d) => { Object.assign(window, d); await init(); }, data); return [br, p]; };
  const stills = process.argv.slice(2).map(Number);
  if (stills.length) { const [br, p] = await open(); for (const t of stills) { await p.evaluate((t) => draw(t), t); await p.screenshot({ path: `${B}/${TALL ? 'v' : ''}still-${String(t).padStart(6, '0')}.jpg`, type: 'jpeg', quality: 80 }); } await br.close(); srv.close(); return; }
  const total = Math.round(TL.total * FPS), t0 = Date.now();
  await Promise.all(Array.from({ length: N }, async (_, w) => {
    const [br, p] = await open(), a = Math.round(total * w / N), z = Math.round(total * (w + 1) / N);
    const ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-c:v', 'mjpeg', '-r', FPS, '-i', '-', '-vf', 'scale=in_range=pc:out_range=tv:out_color_matrix=bt709', '-c:v', 'libx264', '-threads', '1', '-preset', 'veryfast', '-crf', '17', '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', `${B}/${TALL ? 'v' : ''}seg${w}.mp4`], { stdio: ['pipe', 'inherit', 'inherit'] });
    for (let i = a; i < z; i++) { await p.evaluate((t) => draw(t), i / FPS); if (!ff.stdin.write(await p.screenshot({ type: 'jpeg', quality: 95 }))) await once(ff.stdin, 'drain'); if ((i - a) % 200 === 0) console.log(`worker ${w}: ${i - a}/${z - a}  ${((Date.now() - t0) / 1000).toFixed(0)}s`); }
    ff.stdin.end(); await once(ff, 'close'); await br.close();
  }));
  srv.close(); fs.writeFileSync(B + '/segs.txt', Array.from({ length: N }, (_, w) => `file '${TALL ? 'v' : ''}seg${w}.mp4'`).join('\n'));
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', B + '/segs.txt', '-i', B + '/mix.wav', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', '-shortest', path.join(__dirname, NAME)]);
  console.log('done', ((Date.now() - t0) / 1000).toFixed(0) + 's');
})();
