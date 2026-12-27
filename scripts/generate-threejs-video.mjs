import { spawn, execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { configuredOfficeBots, sendOfficeBotMessage } from '../server/telegram-office.ts';

const execFileAsync = promisify(execFile);
const env = process.env;
const apiKey = String(env.GEMINI_API_KEY || '').trim();
if (!apiKey) throw new Error('GEMINI_API_KEY wajib diisi.');

const topic = (
  process.argv[2] ||
  env.VIDEO_TOPIC ||
  'Bagaimana kapal baja seberat ribuan ton bisa mengapung di atas laut tanpa tenggelam'
).trim();
const voiceGender = (env.VIDEO_VOICE || 'male').toLowerCase() === 'female' ? 'female' : 'male';
const outDir = resolve('dist-video');
const FPS = 24;
const W = 720;
const H = 1280;

const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models/';
const SCRIPT_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.7-flash'];
const SCENE_MODELS = ['gemini-3.7-flash', 'gemini-3.5-flash-lite'];
const TTS_MODELS = ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts'];

await mkdir(outDir, { recursive: true });

async function geminiJson(modelOrList, body, timeoutMs = 60_000) {
  const models = Array.isArray(modelOrList) ? modelOrList : [modelOrList];
  let lastErr;
  for (const model of models) {
    try {
      const res = await fetch(`${GEMINI_BASE}${model}:generateContent?key=${apiKey}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(`Gemini ${model} HTTP ${res.status}: ${data?.error?.message || 'unknown'}`);
      }
      return data;
    } catch (err) {
      lastErr = err;
      console.warn(`[gemini] ${model} failed:`, err instanceof Error ? err.message : String(err));
    }
  }
  throw lastErr || new Error('Semua model Gemini gagal merespons.');
}

function extractText(data) {
  const parts = data?.candidates?.[0]?.content?.parts || [];
  return parts
    .filter((p) => p?.thought !== true && typeof p?.text === 'string')
    .map((p) => p.text)
    .join('')
    .trim();
}

async function generateViralScript(videoTopic) {
  const prompt = [
    'Kamu adalah sutradara & penulis naskah YouTube Shorts edukasi/storytelling 3D viral (gaya Zack D. Films / Fern / Kurzgesagt dalam bahasa Indonesia).',
    `Topik: "${videoTopic}".`,
    '',
    'ATURAN KETAT:',
    '1. Buat TEPAT 5 beat cerita berurutan dengan visual cause-and-effect yang JELAS dan bisa divisualisasikan secara keren dalam animasi 3D Three.js (diorama 3D, cutaway/irisan mekanisme, simulasi fisika/alam/arsitektur/teknologi — BUKAN manusia berdiri bicara).',
    '2. Beat 1 = HOOK rasa penasaran instan di 3 detik pertama. Beat 2-4 = Penjelasan visual langkah demi langkah yang seru & gampang dibayangkan. Beat 5 = Fakta pamungkas / twist yang bikin penonton terkesima.',
    '3. Narasi WAJIB bahasa Indonesia lisan yang SANGAT NATURAL, santai, mengalir seperti kreator YouTube Shorts top Indonesia (11-18 kata per beat, total ~22-30 detik). Jangan pakai bahasa buku/kaku.',
    '4. Untuk setiap beat, berikan voiceStyle (arahan akting suara untuk Google AI TTS, misal: "penasaran dan cepat", "tenang namun dramatis", "antusias dan takjub") dan visualAction (deskripsi spesifik objek 3D, gerakan, cutaway, partikel, dan sudut kamera yang harus terjadi pada beat itu).',
    '5. Balas HANYA JSON valid:',
    '{"title":"Judul viral maks 68 karakter","caption":"Caption seru 1-2 kalimat + 4 hashtag","palette":["#090d1a","#38bdf8","#f59e0b"],"beats":[{"narration":"...","voiceStyle":"...","visualAction":"...","onScreenStat":"OPSIONAL 2-3 KATA"}]}',
  ].join('\n');

  const data = await geminiJson(SCRIPT_MODELS, {
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: {
      temperature: 0.85,
      maxOutputTokens: 2048,
      responseMimeType: 'application/json',
    },
  }, 45_000);

  const parsed = JSON.parse(extractText(data));
  if (!parsed?.title || !Array.isArray(parsed.beats) || parsed.beats.length < 3) {
    throw new Error('Format naskah Gemini tidak valid.');
  }
  return {
    title: String(parsed.title).trim().slice(0, 95),
    caption: String(parsed.caption || parsed.title).trim().slice(0, 600),
    palette: Array.isArray(parsed.palette) && parsed.palette.length >= 3 ? parsed.palette : ['#080d1a', '#38bdf8', '#f59e0b'],
    beats: parsed.beats.slice(0, 5).map((b) => ({
      narration: String(b.narration || '').trim().slice(0, 220),
      voiceStyle: String(b.voiceStyle || 'santai, ekspresif, dan natural seperti kreator YouTube Indonesia').trim(),
      visualAction: String(b.visualAction || '').trim(),
      onScreenStat: String(b.onScreenStat || '').trim().slice(0, 28),
    })),
  };
}

/**
 * Generates genuinely natural Indonesian speech using Google AI Gemini 3.8 Flash TTS.
 */
async function synthesizeGoogleAiVoice(beat, idx, sandbox) {
  const voiceName = voiceGender === 'female' ? 'Kore' : 'Puck';
  const promptText =
    `Bacakan HANYA teks di dalam tanda kutip berikut dalam bahasa Indonesia yang sangat natural, lancar, hidup, dan ekspresif (gaya: ${beat.voiceStyle}, seperti narator YouTube Shorts Indonesia, tanpa membaca arahan ini):\n` +
    `"${beat.narration}"`;

  let lastErr;
  for (const model of TTS_MODELS) {
    try {
      const data = await geminiJson(
        model,
        {
          contents: [{ role: 'user', parts: [{ text: promptText }] }],
          generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName },
              },
            },
          },
        },
        40_000
      );

      const audioPart = data?.candidates?.[0]?.content?.parts?.find((p) => p?.inlineData?.data);
      if (!audioPart) throw new Error(`No audio inlineData from ${model}`);

      const rawBuf = Buffer.from(audioPart.inlineData.data, 'base64');
      const mime = String(audioPart.inlineData.mimeType || 'audio/wav').toLowerCase();
      const rawPath = join(sandbox, `beat-${idx}-raw.${mime.includes('wav') ? 'wav' : 'pcm'}`);
      const wavPath = join(sandbox, `beat-${idx}.wav`);
      await writeFile(rawPath, rawBuf);

      const inArgs = mime.includes('wav')
        ? ['-i', rawPath]
        : ['-f', 's16le', '-ar', '24000', '-ac', '1', '-i', rawPath];

      await execFileAsync('ffmpeg', [
        '-v', 'error', '-y',
        ...inArgs,
        '-af', 'silenceremove=start_periods=1:start_silence=0.04:start_threshold=-42dB,areverse,silenceremove=start_periods=1:start_silence=0.05:start_threshold=-42dB,areverse',
        '-ar', '44100', '-ac', '2',
        wavPath,
      ]);

      const { stdout } = await execFileAsync('ffprobe', [
        '-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', wavPath,
      ]);
      const duration = Math.max(0.8, Number.parseFloat(stdout.trim()) || 3.0);
      return { wavPath, duration, model };
    } catch (err) {
      lastErr = err;
      console.warn(`[tts] ${model} gagal pada beat ${idx}:`, err instanceof Error ? err.message : String(err));
    }
  }
  throw lastErr || new Error('Google AI TTS gagal.');
}

/**
 * Asks Gemini 3.8 Flash (3D Technical Director) to write a bespoke, story-specific
 * Three.js 3D animated diorama/cutaway scene synced to the exact beat timestamps.
 */
async function generateBespokeThreeJsScene(script, timeline, totalDuration, repairError = null, previousCode = null) {
  const timelineSpec = timeline.map((b, i) => ({
    beat: i + 1,
    startSec: Number(b.start.toFixed(2)),
    endSec: Number((b.start + b.duration).toFixed(2)),
    narration: b.narration,
    visualAction: b.visualAction,
    onScreenStat: b.onScreenStat,
  }));

  const directorPrompt = repairError
    ? [
        'Kode Three.js sebelumnya mengalami error saat diuji di headless Chromium.',
        `ERROR: ${repairError}`,
        'Perbaiki kode JavaScript ES Module di bawah agar 100% bebas error, merender adegan 3D yang kaya, bercahaya, dan bergerak mulus di setiap timestamp t.',
        'Balas HANYA kode JavaScript murni (tanpa markdown ```).',
        '',
        previousCode,
      ].join('\n')
    : [
        'Kamu adalah Senior Three.js 3D Motion Designer (sekelas studio Kurzgesagt / Fern / Vox / Zack D. Films).',
        `Topik video: "${topic}"`,
        `Judul: "${script.title}"`,
        `Durasi total: ${totalDuration.toFixed(2)} detik. Resolusi vertikal 9:16 (720x1280).`,
        `Palet warna utama: ${JSON.stringify(script.palette)}.`,
        '',
        'TIMELINE BEAT (setiap perubahan visual & kamera WAJIB sinkron tepat dengan startSec..endSec):',
        JSON.stringify(timelineSpec, null, 2),
        '',
        'TUGAS: Tulis SATU file JavaScript ES module yang mengekspor fungsi:',
        '  export function createScene(THREE, renderer) { ... return { seekTo(t) { ... } }; }',
        '',
        'ATURAN KUALITAS VISUAL (SANGAT PENTING):',
        '1. BANGUN DUNIA 3D NYATA YANG KHUSUS UNTUK TOPIK INI! Jangan pernah buat karakter manusia/snowman jelek dari kapsul+bola. Fokus pada diorama 3D detail, potongan cutaway mekanisme/objek utama, lingkungan 3D, panah gaya/aliran energi, partikel, gelombang air/awan/cahaya, dan transformasi objek nyata yang memvisualisasikan setiap beat!',
        '2. Gunakan geometri & material kaya: ExtrudeGeometry, LatheGeometry, TubeGeometry, CylinderGeometry, BoxGeometry terkomposisi detail, MeshStandardMaterial / MeshPhysicalMaterial dengan metalness, roughness, emissive, dan tekstur prosedural (CanvasTexture) untuk grid, permukaan, atau label 3D.',
        '3. Pencahayaan sinematik: background gradien/warna gelap elegan + FogExp2 + HemisphereLight + DirectionalLight (key) + 2 PointLight berwarna (rim & accent) agar objek 3D berkilau, dalam, dan berdimensi (BUKAN datar/gelap).',
        '4. Gerakan halus & sinematik di `seekTo(t)`: gunakan fungsi helper `clamp`, `smoothstep`, `lerp` berdasarkan `t` (detik). Di setiap beat, gerakkan kamera secara sinematik (push-in, orbit, cutaway reveal, pan) DAN animasikan objek 3D utama secara nyata sehingga setiap detik selalu ada progres visual yang menarik!',
        '5. DETERMINISTIK: DILARANG memanggil `Math.random()` atau `Date.now()` di dalam `seekTo(t)` (boleh buat posisi partikel tetap saat setup di `createScene` dengan PRNG sederhana).',
        '6. Di akhir `seekTo(t)`, WAJIB panggil `renderer.render(scene, camera);`.',
        '7. DILARANG import apapun dari luar (THREE sudah diberikan sebagai parameter). Jangan sentuh DOM.',
        '8. Balas HANYA kode JavaScript ES module murni tanpa pembungkus markdown ```.',
      ].join('\n');

  const data = await geminiJson(
    SCENE_MODELS,
    {
      contents: [{ role: 'user', parts: [{ text: directorPrompt }] }],
      generationConfig: {
        temperature: 0.45,
        maxOutputTokens: 8192,
      },
    },
    90_000
  );

  let code = extractText(data);
  code = code.replace(/^```(?:javascript|js|mjs)?\s*/i, '').replace(/\s*```$/i, '').trim();
  if (!code.includes('export function createScene')) {
    throw new Error('Kode Three.js tidak mengekspor createScene(THREE, renderer).');
  }
  return code;
}

function buildHostHtml() {
  return `<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <style>
    html, body { margin: 0; padding: 0; width: ${W}px; height: ${H}px; overflow: hidden; background: #070b14; }
    canvas { display: block; }
  </style>
</head>
<body>
<script type="module">
import * as THREE from '/three.module.js';
import { createScene } from '/generated-scene.mjs';

const W = ${W};
const H = ${H};

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setSize(W, H, false);
renderer.setPixelRatio(1);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const controller = createScene(THREE, renderer);
if (!controller || typeof controller.seekTo !== 'function') {
  throw new Error('createScene must return { seekTo(t) }');
}

const comp = document.createElement('canvas');
comp.width = W;
comp.height = H;
const ctx = comp.getContext('2d');

function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

window.renderAt = ({ t, words, activeWordIndex, statLabel, hookTitle, accent }) => {
  controller.seekTo(t);
  ctx.clearRect(0, 0, W, H);
  ctx.drawImage(renderer.domElement, 0, 0, W, H);

  // Subtle cinema vignette top & bottom
  const topG = ctx.createLinearGradient(0, 0, 0, 210);
  topG.addColorStop(0, 'rgba(5, 8, 18, 0.72)');
  topG.addColorStop(1, 'rgba(5, 8, 18, 0)');
  ctx.fillStyle = topG;
  ctx.fillRect(0, 0, W, 210);

  const botG = ctx.createLinearGradient(0, H - 420, 0, H);
  botG.addColorStop(0, 'rgba(5, 8, 18, 0)');
  botG.addColorStop(1, 'rgba(5, 8, 18, 0.84)');
  ctx.fillStyle = botG;
  ctx.fillRect(0, H - 420, W, 420);

  // Opening title hook (first 2.3s) or beat stat badge
  if (hookTitle && t < 2.3) {
    ctx.font = '900 32px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const bw = Math.min(W - 72, ctx.measureText(hookTitle).width + 48);
    roundRect((W - bw) / 2, 76, bw, 58, 16);
    ctx.fillStyle = 'rgba(250, 204, 21, 0.95)';
    ctx.fill();
    ctx.fillStyle = '#0f172a';
    ctx.fillText(hookTitle, W / 2, 105, W - 100);
  } else if (statLabel) {
    ctx.font = '800 26px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const lbl = statLabel.toUpperCase();
    const bw = Math.min(W - 96, ctx.measureText(lbl).width + 46);
    roundRect((W - bw) / 2, 82, bw, 48, 24);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.82)';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = accent || '#38bdf8';
    ctx.stroke();
    ctx.fillStyle = '#f8fafc';
    ctx.fillText(lbl, W / 2, 106, W - 120);
  }

  // Viral Bounce Kinetic Captions (3-word chunks)
  if (Array.isArray(words) && words.length > 0) {
    const chunkSize = 3;
    const safeIdx = Math.max(0, Math.min(words.length - 1, activeWordIndex));
    const startIdx = Math.floor(safeIdx / chunkSize) * chunkSize;
    const chunk = words.slice(startIdx, startIdx + chunkSize);
    const localActive = safeIdx - startIdx;

    ctx.font = '900 46px sans-serif';
    ctx.textBaseline = 'middle';
    const spaceW = 15;
    const widths = chunk.map((w) => ctx.measureText(w).width);
    const totalW = widths.reduce((a, b) => a + b, 0) + spaceW * (chunk.length - 1);
    const scaleDown = totalW > W - 88 ? (W - 88) / totalW : 1;

    ctx.save();
    ctx.translate(W / 2, 975);
    ctx.scale(scaleDown, scaleDown);
    let cx = -totalW / 2;
    ctx.textAlign = 'left';
    chunk.forEach((word, i) => {
      const active = i === localActive;
      ctx.save();
      if (active) {
        ctx.translate(cx + widths[i] / 2, 0);
        ctx.scale(1.12, 1.12);
        ctx.translate(-(cx + widths[i] / 2), 0);
      }
      ctx.lineWidth = 10;
      ctx.strokeStyle = 'rgba(0,0,0,0.94)';
      ctx.strokeText(word, cx, 0);
      ctx.fillStyle = active ? '#fde047' : '#ffffff';
      ctx.fillText(word, cx, 0);
      ctx.restore();
      cx += widths[i] + spaceW;
    });
    ctx.restore();
  }

  return comp.toDataURL('image/jpeg', 0.90).split(',')[1];
};

window.qaSample = (t) => {
  controller.seekTo(t);
  ctx.clearRect(0, 0, W, H);
  ctx.drawImage(renderer.domElement, 0, 0, W, H);
  const img = ctx.getImageData(0, 0, W, H).data;
  let sum = 0, sumSq = 0, n = 0;
  const sig = [];
  for (let i = 0; i < img.length; i += 64 * 4) {
    const lum = 0.299 * img[i] + 0.587 * img[i + 1] + 0.114 * img[i + 2];
    sum += lum;
    sumSq += lum * lum;
    sig.push(lum);
    n++;
  }
  const mean = sum / n;
  const std = Math.sqrt(Math.max(0, sumSq / n - mean * mean));
  return { mean, std, sig };
};

window.__SCENE_READY__ = true;
</script>
</body>
</html>`;
}

async function sendTelegramVideo(token, chatId, mp4Path, caption) {
  const bytes = await readFile(mp4Path);
  const form = new FormData();
  form.append('chat_id', String(chatId));
  form.append('caption', caption.slice(0, 1000));
  form.append('supports_streaming', 'true');
  form.append('video', new Blob([bytes], { type: 'video/mp4' }), 'anshel-3d-story.mp4');
  const res = await fetch(`https://api.telegram.org/bot${token}/sendVideo`, {
    method: 'POST',
    body: form,
    signal: AbortSignal.timeout(60_000),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.ok) {
    throw new Error(`Telegram sendVideo gagal: ${data?.description || res.status}`);
  }
  return data.result.message_id;
}

const sandbox = await mkdtemp(join(tmpdir(), 'anshel-3d-v3-'));
let browser;
let server;

try {
  console.log('[1/5] Menyusun naskah visual storytelling 3D untuk topik:', topic);
  const script = await generateViralScript(topic);
  console.log('[1/5] Judul:', script.title, '| Beats:', script.beats.length);

  console.log('[2/5] Generate suara natural Google AI Voice (Gemini 3.8 Flash TTS)...');
  const gapSec = 0.18;
  const gapPath = join(sandbox, 'gap.wav');
  await execFileAsync('ffmpeg', [
    '-v', 'error', '-y',
    '-f', 'lavfi', '-i', `aevalsrc='0.045*sin(2*PI*(440+1400*t)*t)*exp(-20*t)':s=44100:d=${gapSec}`,
    '-ac', '2', gapPath,
  ]);

  const timeline = [];
  const concatLines = [];
  let totalDuration = 0;

  for (let i = 0; i < script.beats.length; i++) {
    const beat = script.beats[i];
    const tts = await synthesizeGoogleAiVoice(beat, i, sandbox);
    console.log(`  - Beat ${i + 1} (${tts.model}, ${tts.duration.toFixed(2)}s): ${beat.narration}`);
    timeline.push({
      ...beat,
      start: totalDuration,
      duration: tts.duration + gapSec,
      speechDuration: tts.duration,
      words: beat.narration.split(/\s+/).filter(Boolean),
    });
    concatLines.push(`file '${tts.wavPath}'`, `file '${gapPath}'`);
    totalDuration += tts.duration + gapSec;
  }

  const concatTxt = join(sandbox, 'concat.txt');
  await writeFile(concatTxt, concatLines.join('\n') + '\n');
  const voiceWav = join(sandbox, 'voice.wav');
  await execFileAsync('ffmpeg', [
    '-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', concatTxt, '-c', 'copy', voiceWav,
  ]);

  // Warm cinematic ambient synth bed under Google AI Voice
  const finalAudio = join(sandbox, 'mixed.aac');
  const padExpr =
    '0.028*sin(2*PI*110*t)+0.020*sin(2*PI*164.81*t)+0.014*sin(2*PI*220*t)*pow(0.5+0.5*sin(2*PI*0.5*t),2)';
  await execFileAsync('ffmpeg', [
    '-v', 'error', '-y',
    '-i', voiceWav,
    '-f', 'lavfi', '-t', String(totalDuration.toFixed(2)),
    '-i', `aevalsrc='${padExpr}':s=44100`,
    '-filter_complex', '[0:a]volume=1.18[v];[1:a]lowpass=f=700,volume=0.30[bg];[v][bg]amix=inputs=2:duration=first:dropout_transition=2[out]',
    '-map', '[out]', '-c:a', 'aac', '-b:a', '160k',
    finalAudio,
  ]);

  console.log('[3/5] Gemini 3.8 Flash mendesain scene 3D Three.js khusus untuk topik ini...');
  let sceneCode = await generateBespokeThreeJsScene(script, timeline, totalDuration);
  const hostHtml = buildHostHtml();
  const threeJs = await readFile(resolve('node_modules/three/build/three.module.js'));
  const threeCore = await readFile(resolve('node_modules/three/build/three.core.js'));

  server = createServer((req, res) => {
    if (req.url === '/three.module.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' }).end(threeJs);
      return;
    }
    if (req.url === '/three.core.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' }).end(threeCore);
      return;
    }
    if (req.url === '/generated-scene.mjs') {
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' }).end(sceneCode);
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(hostHtml);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;

  const { chromium } = await import('playwright');
  browser = await chromium.launch({
    headless: true,
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
  });
  const page = await browser.newPage({ viewport: { width: W, height: H } });

  // Automated Visual QA + Auto-Repair Loop (up to 3 total attempts)
  let qaPassed = false;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const errors = [];
    const onPageError = (e) => errors.push(e.message);
    const onConsole = (m) => { if (m.type() === 'error') errors.push(m.text()); };
    page.on('pageerror', onPageError);
    page.on('console', onConsole);
    try {
      await page.goto(origin, { waitUntil: 'networkidle' });
      await page.waitForFunction(() => window.__SCENE_READY__ === true, null, { timeout: 10_000 });
      const s1 = await page.evaluate((t) => window.qaSample(t), totalDuration * 0.15);
      const s2 = await page.evaluate((t) => window.qaSample(t), totalDuration * 0.55);
      const s3 = await page.evaluate((t) => window.qaSample(t), totalDuration * 0.88);
      const diff12 = s1.sig.reduce((acc, v, i) => acc + Math.abs(v - s2.sig[i]), 0) / s1.sig.length;
      const diff23 = s2.sig.reduce((acc, v, i) => acc + Math.abs(v - s3.sig[i]), 0) / s2.sig.length;
      console.log(`[QA attempt ${attempt}] std=${s1.std.toFixed(1)}/${s2.std.toFixed(1)} diff=${diff12.toFixed(1)}/${diff23.toFixed(1)} errors=${errors.length}`);
      if (errors.length > 0) throw new Error(errors.join('; '));
      if (s1.std < 5 || s2.std < 5) throw new Error('Rendered 3D frame looks blank or single-color.');
      if (diff12 < 1.0 && diff23 < 1.0) throw new Error('Rendered 3D scene appears frozen between timestamps.');
      qaPassed = true;
      break;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn(`[QA attempt ${attempt} failed]:`, msg);
      if (attempt < 3) {
        sceneCode = await generateBespokeThreeJsScene(script, timeline, totalDuration, msg, sceneCode);
      } else {
        throw err;
      }
    } finally {
      page.off('pageerror', onPageError);
      page.off('console', onConsole);
    }
  }
  if (!qaPassed) throw new Error('Visual QA gagal.');

  console.log(`[4/5] Render video 3D khusus (${totalDuration.toFixed(1)}s @ ${FPS}fps)...`);
  const outputMp4 = join(outDir, 'video.mp4');
  const totalFrames = Math.ceil(totalDuration * FPS);

  const ffmpeg = spawn(
    'ffmpeg',
    [
      '-v', 'error', '-y',
      '-f', 'image2pipe', '-framerate', String(FPS), '-vcodec', 'mjpeg', '-i', 'pipe:0',
      '-i', finalAudio,
      '-map', '0:v', '-map', '1:a',
      '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-crf', '21',
      '-c:a', 'copy', '-shortest', '-movflags', '+faststart',
      outputMp4,
    ],
    { stdio: ['pipe', 'ignore', 'inherit'] }
  );
  const ffmpegClosed = once(ffmpeg, 'close');

  for (let f = 0; f < totalFrames; f++) {
    const t = f / FPS;
    const bIdx = timeline.findIndex((b) => t >= b.start && t < b.start + b.duration);
    const beat = timeline[bIdx >= 0 ? bIdx : timeline.length - 1];
    const localT = Math.max(0, t - beat.start);
    const activeWordIndex = Math.min(
      beat.words.length - 1,
      Math.floor((localT / Math.max(0.2, beat.speechDuration)) * beat.words.length)
    );

    const b64 = await page.evaluate(
      (args) => window.renderAt(args),
      {
        t,
        words: beat.words,
        activeWordIndex,
        statLabel: beat.onScreenStat,
        hookTitle: script.title,
        accent: script.palette[1] || '#38bdf8',
      }
    );

    if (!ffmpeg.stdin.write(Buffer.from(b64, 'base64'))) {
      await once(ffmpeg.stdin, 'drain');
    }
  }

  ffmpeg.stdin.end();
  const [exitCode] = await ffmpegClosed;
  if (exitCode !== 0) throw new Error(`FFmpeg gagal encode video (exit ${exitCode}).`);

  const releaseId = randomBytes(4).toString('hex');
  const metadata = {
    id: releaseId,
    topic,
    title: script.title,
    caption: script.caption,
    voiceEngine: 'Google AI Gemini 3.8 Flash TTS',
    durationSeconds: Number(totalDuration.toFixed(1)),
    artifactRunId: env.GITHUB_RUN_ID || null,
    status: 'pending_approval',
    createdAt: Date.now(),
  };
  await writeFile(join(outDir, 'metadata.json'), JSON.stringify(metadata, null, 2));
  console.log('[5/5] Render v3 selesai:', outputMp4, `(${totalDuration.toFixed(1)}s)`);

  if (env.DATABASE_URL) {
    const pgMod = await import('pg');
    const pool = new pgMod.default.Pool({ connectionString: env.DATABASE_URL, max: 1, allowExitOnIdle: true });
    await pool.query(
      'INSERT INTO anshel.setting(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
      [`video_release:${releaseId}`, JSON.stringify(metadata)]
    );
    await pool.end();
  }

  if (env.TELEGRAM_BOT_TOKENS_JSON && env.TELEGRAM_CHAT_ID) {
    const bots = configuredOfficeBots(env);
    const galihToken = bots.parsed.video || bots.parsed.management;
    const chatId = env.TELEGRAM_CHAT_ID;
    const videoMsgId = await sendTelegramVideo(
      galihToken,
      chatId,
      outputMp4,
      `🎬 Video 3D Custom Three.js v3 beres, Bos! (${metadata.durationSeconds} dtk · Google AI Voice Gemini 3.8 TTS · Scene 3D Khusus Topik)\nTopik: ${topic}`
    );

    const hanaText = [
      `Halo Bos Dika! Video 3D v3 (pakai Google AI Voice + animasi 3D khusus topik) dari Galih udah jadi nih (ID: ${releaseId}).`,
      '',
      `📌 Usulan Judul:`,
      metadata.title,
      '',
      `📝 Caption:`,
      metadata.caption,
      '',
      `Gimana Bos, suara & animasinya udah jauh lebih masuk? Mau langsung rilis atau ganti judul?`,
    ].join('\n');

    await sendOfficeBotMessage(env, bots.configured.includes('social') ? 'social' : 'management', hanaText, {
      replyTo: videoMsgId,
      replyMarkup: {
        inline_keyboard: [
          [
            { text: '✅ Setujui & Upload', callback_data: `vid:approve:${releaseId}` },
            { text: '✏️ Ganti Judul', callback_data: `vid:rename:${releaseId}` },
          ],
          [{ text: '❌ Tolak / Batal', callback_data: `vid:reject:${releaseId}` }],
        ],
      },
    });
    console.log('[5/5] Video v3 terkirim oleh Galih & approval card terkirim oleh Hana!');
  }
} finally {
  await browser?.close().catch(() => {});
  if (server) await new Promise((r) => server.close(r));
  await rm(sandbox, { recursive: true, force: true });
}
