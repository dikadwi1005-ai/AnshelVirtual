import { execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { configuredOfficeBots, sendOfficeBotMessage } from '../server/telegram-office.ts';

const execFileAsync = promisify(execFile);
const env = process.env;
const geminiKey = String(env.GEMINI_API_KEY || '').trim();
if (!geminiKey) throw new Error('GEMINI_API_KEY wajib diisi.');

const topic = (
  process.argv[2] ||
  env.VIDEO_TOPIC ||
  'Paket COD Bu Endang nyasar ke rumah Pak RT yang pelit'
).trim();
const voiceGender = (env.VIDEO_VOICE || 'male').toLowerCase() === 'female' ? 'female' : 'male';
const skipTelegram = env.SKIP_TELEGRAM === '1';

const outDir = resolve('dist-video');
const RENDER_W = 540;
const RENDER_H = 960;
const OUT_W = 720;
const OUT_H = 1280;
const RENDER_FPS = 15;
const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models/';

await mkdir(outDir, { recursive: true });

function findChromeBinary() {
  const candidates = [
    env.CHROME_BIN,
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  throw new Error('Chrome/Chromium binary tidak ditemukan di sistem.');
}

async function geminiPost(modelOrList, body, timeoutMs = 45_000) {
  const models = Array.isArray(modelOrList) ? modelOrList : [modelOrList];
  let lastErr;
  for (const model of models) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const res = await fetch(`${GEMINI_BASE}${model}:generateContent?key=${geminiKey}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(timeoutMs),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok) {
          const err = new Error(`Gemini ${model} HTTP ${res.status}: ${data?.error?.message || 'unknown'}`);
          if (res.status === 503 && attempt === 1) {
            await new Promise((r) => setTimeout(r, 2000));
            continue;
          }
          throw err;
        }
        return data;
      } catch (err) {
        lastErr = err;
        console.warn(`[gemini] ${model} attempt ${attempt} failed:`, err instanceof Error ? err.message : String(err));
      }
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

async function generateThreeJsStory(videoTopic) {
  const prompt = [
    'Kamu adalah sutradara animasi 3D pendek Indonesia bergaya komedi keseharian (seperti @TinyFabelWorld di YouTube Shorts).',
    `Topik cerita: "${videoTopic}".`,
    '',
    'ATURAN KETAT:',
    '1. Tentukan `setting`: pilih salah satu dari "neighborhood" (teras rumah/komplek Indonesia cerah), "office" (ruang kantor modern cerah), atau "cafe" (warung/kafe santai cerah).',
    '2. Tentukan `cast`: TEPAT 3 karakter yang cocok dengan cerita (2 tokoh utama + 1 tokoh pendukung/tetangga/kurir/teman biar ramai!). Setiap karakter punya:',
    '   - `id` (string pendek huruf kecil, misal "galih", "bu_endang", "pak_rt")',
    '   - `name` (nama panggilan)',
    '   - `gender`: "male" atau "female"',
    '   - `hairStyle`: pilih dari "comma_hair", "modern_quiff", "bapak_part", "short_neat" (untuk male) atau "long_wave", "bob_cut", "high_ponytail", "hijab_modern" (untuk female)',
    '   - `bodyBuild`: "slim", "average", "chubby", atau "kid"',
    '   - `skinHex`: warna kulit hangat Indonesia (misal "#e6b18a", "#edbda0", "#dca27a")',
    '   - `outfitHex`: warna baju cerah kontras (hex)',
    '   - `outfitPattern`: pilih dari "jacket", "blazer", "hoodie", "floral", "batik", "striped", "solid"',
    '   - `outfitAccent`: warna aksen hex',
    '   - `pantsHex`: warna celana hex',
    '   - `hairHex`: warna rambut gelap natural (misal "#1c1917", "#2c1810", "#3b2114")',
    '   - `hijabHex`: string hex jika `hairStyle === "hijab_modern"`, selain itu null',
    '   - `glasses`: boolean, `mustache`: boolean (khusus bapak-bapak), `capHex`: string hex atau null',
    '3. Buat TEPAT 5 adegan berurutan (Hook -> Kejadian -> Reaksi Kocak -> Eskalasi -> Plot Twist Ending).',
    '4. Setiap adegan WAJIB punya aksi berbeda agar video DINAMIS:',
    '   - `narration`: bahasa Indonesia lisan yang SANGAT NATURAL, kocak, santai seperti bercerita ke teman (10-15 kata per adegan, total 20-26 detik). JANGAN pakai tanda kurung aksi atau label nama.',
    '   - `speakerId`: salah satu `id` dari `cast` yang sedang bicara/beraksi.',
    '   - `expression`: "happy", "shock", atau "annoyed".',
    '   - `choreography`: pilih BERBEDA tiap adegan dari: "walk_in" (jalan masuk frame bawa barang), "handover" (serahkan barang/ngobrol dekat), "shock_recoil" (lompat kaget mundur + tanda seru!), "argue_point" (debat tunjuk-tunjuk + emosi), "explain_chat" (menjelaskan antusias), "run_away" (kabur lari di ending!).',
    '   - `camera`: "tracking_walk", "two_shot", "closeup_speaker", "dramatic_zoom", atau "wide_reveal".',
    '   - `prop`: "package", "coffee", "phone", atau "none".',
    '5. Balas HANYA JSON valid:',
    '{"title":"Judul viral maks 65 karakter","caption":"Caption lucu 1-2 kalimat + 4 hashtag (#animasi3d #komedi #shorts #threejs)","setting":"neighborhood","cast":[...],"scenes":[...]}',
  ].join('\n');

  const data = await geminiPost(['gemini-3.5-flash-lite', 'gemini-3.7-flash', 'gemini-3.6-flash', 'gemini-2.5-flash-lite'], {
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: {
      temperature: 0.85,
      maxOutputTokens: 2800,
      responseMimeType: 'application/json',
    },
  });

  const parsed = JSON.parse(extractText(data));
  if (!parsed?.title || !Array.isArray(parsed.cast) || parsed.cast.length < 2 || !Array.isArray(parsed.scenes)) {
    throw new Error('Format skrip cerita Three.js tidak valid.');
  }

  const cast = parsed.cast.slice(0, 3).map((c, idx) => ({
    id: String(c.id || `char_${idx}`),
    name: String(c.name || `Karakter ${idx + 1}`),
    gender: c.gender === 'female' ? 'female' : 'male',
    hairStyle: c.hairStyle || (c.gender === 'female' ? 'long_wave' : 'comma_hair'),
    bodyBuild: ['slim', 'average', 'chubby', 'kid'].includes(c.bodyBuild) ? c.bodyBuild : 'average',
    skinHex: /^#[0-9a-fA-F]{6}$/.test(String(c.skinHex || '')) ? c.skinHex : '#e8b590',
    outfitHex: /^#[0-9a-fA-F]{6}$/.test(String(c.outfitHex || '')) ? c.outfitHex : idx === 0 ? '#f97316' : '#e11d48',
    outfitPattern: ['jacket', 'blazer', 'hoodie', 'floral', 'batik', 'striped', 'solid'].includes(c.outfitPattern)
      ? c.outfitPattern
      : 'solid',
    outfitAccent: /^#[0-9a-fA-F]{6}$/.test(String(c.outfitAccent || '')) ? c.outfitAccent : '#fef08a',
    pantsHex: /^#[0-9a-fA-F]{6}$/.test(String(c.pantsHex || '')) ? c.pantsHex : '#1e293b',
    shoeHex: /^#[0-9a-fA-F]{6}$/.test(String(c.shoeHex || '')) ? c.shoeHex : '#ffffff',
    hairHex: /^#[0-9a-fA-F]{6}$/.test(String(c.hairHex || '')) ? c.hairHex : '#1c1917',
    hijabHex:
      c.hairStyle === 'hijab_modern' || /^#[0-9a-fA-F]{6}$/.test(String(c.hijabHex || ''))
        ? /^#[0-9a-fA-F]{6}$/.test(String(c.hijabHex || ''))
          ? c.hijabHex
          : '#f5f5f4'
        : null,
    glasses: Boolean(c.glasses),
    mustache: Boolean(c.mustache) && c.gender !== 'female',
    capHex: /^#[0-9a-fA-F]{6}$/.test(String(c.capHex || '')) ? c.capHex : null,
  }));

  const defaultChoreo = ['walk_in', 'handover', 'shock_recoil', 'argue_point', 'run_away'];
  const defaultCams = ['tracking_walk', 'two_shot', 'dramatic_zoom', 'closeup_speaker', 'wide_reveal'];
  const validChoreo = ['walk_in', 'handover', 'shock_recoil', 'argue_point', 'explain_chat', 'run_away'];
  const validCams = ['tracking_walk', 'two_shot', 'closeup_speaker', 'dramatic_zoom', 'wide_reveal'];
  const validIds = new Set(cast.map((c) => c.id));

  const scenes = parsed.scenes.slice(0, 5).map((s, i) => ({
    narration: String(s.narration || '').replace(/\([^)]*\)/g, '').trim().slice(0, 220),
    speakerId: validIds.has(s.speakerId) ? s.speakerId : cast[i % cast.length].id,
    expression: ['happy', 'shock', 'annoyed'].includes(s.expression) ? s.expression : 'happy',
    choreography: validChoreo.includes(s.choreography) ? s.choreography : defaultChoreo[i % 5],
    camera: validCams.includes(s.camera) ? s.camera : defaultCams[i % 5],
    prop: ['package', 'coffee', 'phone', 'none'].includes(s.prop) ? s.prop : 'none',
  }));

  return {
    title: String(parsed.title).trim().slice(0, 95),
    caption: String(parsed.caption || parsed.title).trim().slice(0, 600),
    setting: ['neighborhood', 'office', 'cafe'].includes(parsed.setting) ? parsed.setting : 'neighborhood',
    cast,
    scenes,
  };
}

function pcmToWavBuffer(pcmBuf, sampleRate = 24000, channels = 1, bitsPerSample = 16) {
  const header = Buffer.alloc(44);
  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  const blockAlign = (channels * bitsPerSample) / 8;
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcmBuf.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcmBuf.length, 40);
  return Buffer.concat([header, pcmBuf]);
}

async function synthesizeGoogleAiVoice(fullText, sandbox) {
  const voiceName = voiceGender === 'female' ? 'Kore' : 'Puck';
  const models = ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts'];
  let lastErr;

  for (const model of models) {
    try {
      const res = await fetch(`${GEMINI_BASE}${model}:generateContent?key=${geminiKey}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: fullText }] }],
          generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName },
              },
            },
          },
        }),
        signal: AbortSignal.timeout(90_000),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(`TTS ${model} HTTP ${res.status}: ${data?.error?.message || 'unknown'}`);
      }
      const part = data?.candidates?.[0]?.content?.parts?.find((p) => p?.inlineData?.data);
      if (!part) throw new Error(`TTS ${model} tidak mengembalikan audio.`);
      const rawBuf = Buffer.from(part.inlineData.data, 'base64');
      const mime = String(part.inlineData.mimeType || '');
      const wavBuf = mime.includes('wav') || rawBuf.subarray(0, 4).toString('ascii') === 'RIFF'
        ? rawBuf
        : pcmToWavBuffer(rawBuf, 24000, 1, 16);
      const wavPath = join(sandbox, 'voice.wav');
      await writeFile(wavPath, wavBuf);

      const { stdout } = await execFileAsync('ffprobe', [
        '-v', 'error',
        '-show_entries', 'format=duration',
        '-of', 'default=noprint_wrappers=1:nokey=1',
        wavPath,
      ]);
      const duration = Math.max(8, Number.parseFloat(stdout.trim()) || 20);
      console.log(`[tts] Google AI Voice (${model}, ${voiceName}) sukses: ${duration.toFixed(1)}s`);
      return { wavPath, duration, model, voiceName };
    } catch (err) {
      lastErr = err;
      console.warn(`[tts] ${model} failed:`, err instanceof Error ? err.message : String(err));
    }
  }
  throw lastErr || new Error('Google AI Voice TTS gagal.');
}

function buildStageHtml(story, timeline, totalDuration) {
  const payload = JSON.stringify({
    setting: story.setting,
    cast: story.cast,
    timeline,
    totalDuration,
    fps: RENDER_FPS,
    w: RENDER_W,
    h: RENDER_H,
  });

  return `<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <style>
    html, body { margin: 0; padding: 0; width: ${RENDER_W}px; height: ${RENDER_H}px; overflow: hidden; background: #93c5fd; }
    canvas { display: block; }
  </style>
</head>
<body>
<script type="importmap">
{
  "imports": {
    "three": "/three/build/three.module.js",
    "three/addons/": "/three/examples/jsm/"
  }
}
</script>
<script type="module">
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { createPixarCharacter } from '/pixar-character-rig.mjs';

const DATA = ${payload};
const { w: W, h: H, fps: FPS, totalDuration, cast, timeline, setting } = DATA;

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setSize(W, H, false);
renderer.setPixelRatio(1);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.98;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();

const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.30;

// Bright sunlit Indonesian sky gradient
const bgCanvas = document.createElement('canvas');
bgCanvas.width = 4;
bgCanvas.height = 512;
const bctx = bgCanvas.getContext('2d');
const grad = bctx.createLinearGradient(0, 0, 0, 512);
if (setting === 'office') {
  grad.addColorStop(0, '#bae6fd');
  grad.addColorStop(0.55, '#f0f9ff');
  grad.addColorStop(1, '#e2e8f0');
} else {
  grad.addColorStop(0, '#38bdf8');
  grad.addColorStop(0.52, '#bae6fd');
  grad.addColorStop(1, '#fef3c7');
}
bctx.fillStyle = grad;
bctx.fillRect(0, 0, 4, 512);
const bgTex = new THREE.CanvasTexture(bgCanvas);
bgTex.colorSpace = THREE.SRGBColorSpace;
scene.background = bgTex;

const camera = new THREE.PerspectiveCamera(34, W / H, 0.1, 80);

// Warm golden Pixar 3-point lighting
scene.add(new THREE.HemisphereLight('#fffaf0', '#d6b49c', 0.60));
const sun = new THREE.DirectionalLight('#fff7ed', 1.85);
sun.position.set(-4.5, 8.5, 6.5);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
sun.shadow.camera.left = -6;
sun.shadow.camera.right = 6;
sun.shadow.camera.top = 6;
sun.shadow.camera.bottom = -4;
sun.shadow.bias = -0.0005;
scene.add(sun);

const rim = new THREE.DirectionalLight('#bae6fd', 0.72);
rim.position.set(5.0, 4.5, -4.5);
scene.add(rim);

// === BRIGHT, LIVELY, DETAILED 3D INDONESIAN ENVIRONMENT SET ===
const clouds = [];
const trees = [];

function buildHouse(x, z, wallColor, roofColor, scale = 1.0) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  g.scale.setScalar(scale);

  // Main house walls + lower plinth
  const body = new THREE.Mesh(
    new THREE.BoxGeometry(5.6, 3.5, 3.2),
    new THREE.MeshStandardMaterial({ color: wallColor, roughness: 0.82 })
  );
  body.position.y = 1.75;
  body.castShadow = true;
  body.receiveShadow = true;
  g.add(body);

  const plinth = new THREE.Mesh(
    new THREE.BoxGeometry(5.8, 0.35, 3.4),
    new THREE.MeshStandardMaterial({ color: '#94a3b8', roughness: 0.88 })
  );
  plinth.position.y = 0.175;
  g.add(plinth);

  // Pitched terracotta roof
  const roof = new THREE.Mesh(
    new THREE.ConeGeometry(4.55, 1.75, 4),
    new THREE.MeshStandardMaterial({ color: roofColor, roughness: 0.72 })
  );
  roof.rotation.y = Math.PI / 4;
  roof.position.y = 4.35;
  roof.castShadow = true;
  g.add(roof);

  // Porch canopy + 2 white pillars
  const canopy = new THREE.Mesh(
    new THREE.BoxGeometry(2.8, 0.14, 1.35),
    new THREE.MeshStandardMaterial({ color: roofColor, roughness: 0.65 })
  );
  canopy.position.set(0, 2.55, 2.15);
  canopy.rotation.x = 0.14;
  canopy.castShadow = true;
  g.add(canopy);

  const pillarMat = new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.6 });
  for (const px of [-1.25, 1.25]) {
    const pil = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.10, 2.5, 12), pillarMat);
    pil.position.set(px, 1.25, 2.65);
    pil.castShadow = true;
    g.add(pil);
  }

  // Detailed framed wooden door + gold doorknob + welcome doormat
  const doorFrame = new THREE.Mesh(
    new THREE.BoxGeometry(1.18, 2.18, 0.14),
    new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.55 })
  );
  doorFrame.position.set(0, 1.15, 1.62);
  g.add(doorFrame);

  const door = new THREE.Mesh(
    new THREE.BoxGeometry(1.0, 2.02, 0.16),
    new THREE.MeshStandardMaterial({ color: '#92400e', roughness: 0.65 })
  );
  door.position.set(0, 1.12, 1.64);
  g.add(door);

  const knob = new THREE.Mesh(
    new THREE.SphereGeometry(0.055, 12, 10),
    new THREE.MeshStandardMaterial({ color: '#facc15', roughness: 0.25, metalness: 0.7 })
  );
  knob.position.set(0.36, 1.06, 1.75);
  g.add(knob);

  const mat = new THREE.Mesh(
    new THREE.BoxGeometry(0.95, 0.04, 0.55),
    new THREE.MeshStandardMaterial({ color: '#dc2626', roughness: 0.9 })
  );
  mat.position.set(0, 0.03, 2.15);
  g.add(mat);

  // Windows with white frames, sky reflection, and flower boxes
  for (const wx of [-1.85, 1.85]) {
    const frame = new THREE.Mesh(
      new THREE.BoxGeometry(1.08, 1.08, 0.12),
      new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.5 })
    );
    frame.position.set(wx, 1.88, 1.62);
    g.add(frame);
    const pane = new THREE.Mesh(
      new THREE.PlaneGeometry(0.88, 0.88),
      new THREE.MeshStandardMaterial({ color: '#7dd3fc', roughness: 0.15 })
    );
    pane.position.set(wx, 1.88, 1.69);
    g.add(pane);
    const sill = new THREE.Mesh(
      new THREE.BoxGeometry(1.18, 0.10, 0.22),
      new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.6 })
    );
    sill.position.set(wx, 1.32, 1.70);
    g.add(sill);
  }

  return g;
}

function buildScooter(x, z, rotY) {
  const s = new THREE.Group();
  s.position.set(x, 0, z);
  s.rotation.y = rotY;
  const bodyMat = new THREE.MeshStandardMaterial({ color: '#ef4444', roughness: 0.35, metalness: 0.15 });
  const darkMat = new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.7 });
  const tireMat = new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.85 });

  // Wheels
  for (const wx of [-0.46, 0.46]) {
    const tire = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.08, 10, 20), tireMat);
    tire.position.set(wx, 0.26, 0);
    tire.castShadow = true;
    s.add(tire);
  }
  // Scooter deck & body
  const chassis = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.24, 0.36), bodyMat);
  chassis.position.set(-0.05, 0.44, 0);
  chassis.castShadow = true;
  s.add(chassis);
  const frontShield = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.68, 0.38), bodyMat);
  frontShield.position.set(0.36, 0.68, 0);
  frontShield.rotation.z = 0.2;
  frontShield.castShadow = true;
  s.add(frontShield);
  const seat = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.14, 0.32), darkMat);
  seat.position.set(-0.22, 0.64, 0);
  s.add(seat);
  // Courier delivery box on rear rack!
  const box = new THREE.Mesh(
    new THREE.BoxGeometry(0.42, 0.36, 0.38),
    new THREE.MeshStandardMaterial({ color: '#f97316', roughness: 0.55 })
  );
  box.position.set(-0.56, 0.86, 0);
  box.castShadow = true;
  s.add(box);
  // Headlight
  const lamp = new THREE.Mesh(
    new THREE.SphereGeometry(0.08, 12, 10),
    new THREE.MeshStandardMaterial({ color: '#fef08a', emissive: '#fde047', emissiveIntensity: 0.6 })
  );
  lamp.position.set(0.48, 0.92, 0);
  s.add(lamp);
  return s;
}

function buildEnvironment(kind) {
  const envGroup = new THREE.Group();

  // Fluffy moving 3D clouds
  if (kind !== 'office') {
    const cloudMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.9 });
    for (const [cx, cy, cz, cs] of [[-5.5, 5.2, -10.5, 1.15], [3.5, 5.9, -12.0, 1.35], [-0.5, 6.4, -14.0, 0.95], [7.2, 5.1, -11.5, 1.0]]) {
      const cl = new THREE.Group();
      for (const [ox, oy, r] of [[0, 0, 0.65], [-0.55, -0.1, 0.48], [0.58, -0.08, 0.52]]) {
        const puff = new THREE.Mesh(new THREE.SphereGeometry(r, 14, 12), cloudMat);
        puff.position.set(ox, oy, 0);
        cl.add(puff);
      }
      cl.position.set(cx, cy, cz);
      cl.scale.setScalar(cs);
      envGroup.add(cl);
      clouds.push({ mesh: cl, baseX: cx, speed: 0.14 + (cs - 0.9) * 0.12 });
    }
  }

  if (kind === 'office') {
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(20, 20),
      new THREE.MeshStandardMaterial({ color: '#e2e8f0', roughness: 0.6 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    envGroup.add(floor);

    const wall = new THREE.Mesh(
      new THREE.BoxGeometry(16, 6.5, 0.25),
      new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.85 })
    );
    wall.position.set(0, 3.25, -3.5);
    wall.receiveShadow = true;
    envGroup.add(wall);

    // Panoramic window + whiteboard + desk with monitor
    const winFrame = new THREE.Mesh(new THREE.BoxGeometry(4.6, 2.3, 0.12), new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.4 }));
    winFrame.position.set(0, 2.75, -3.35);
    envGroup.add(winFrame);
    const winGlass = new THREE.Mesh(new THREE.PlaneGeometry(4.3, 2.0), new THREE.MeshStandardMaterial({ color: '#7dd3fc', emissive: '#38bdf8', emissiveIntensity: 0.35 }));
    winGlass.position.set(0, 2.75, -3.28);
    envGroup.add(winGlass);

    const desk = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.12, 1.0), new THREE.MeshStandardMaterial({ color: '#b45309', roughness: 0.65 }));
    desk.position.set(0, 0.82, -2.1);
    desk.castShadow = true;
    envGroup.add(desk);
    const mon = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.58, 0.06), new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.3 }));
    mon.position.set(0, 1.25, -2.25);
    envGroup.add(mon);
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.86, 0.48), new THREE.MeshStandardMaterial({ color: '#38bdf8', emissive: '#0ea5e9', emissiveIntensity: 0.45 }));
    scr.position.set(0, 1.25, -2.21);
    envGroup.add(scr);

    for (const px of [-2.9, 2.9]) {
      const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.20, 0.44, 16), new THREE.MeshStandardMaterial({ color: '#d97706', roughness: 0.7 }));
      pot.position.set(px, 0.22, -2.3);
      envGroup.add(pot);
      const bush = new THREE.Mesh(new THREE.SphereGeometry(0.48, 16, 14), new THREE.MeshStandardMaterial({ color: '#16a34a', roughness: 0.8 }));
      bush.position.set(px, 0.80, -2.3);
      envGroup.add(bush);
    }
  } else {
    // Vibrant sunny Indonesian komplek street + 3 colorful houses + scooter + flower pots + trees!
    const grass = new THREE.Mesh(
      new THREE.PlaneGeometry(40, 40),
      new THREE.MeshStandardMaterial({ color: '#4ade80', roughness: 0.92 })
    );
    grass.rotation.x = -Math.PI / 2;
    grass.position.y = -0.04;
    grass.receiveShadow = true;
    envGroup.add(grass);

    // Asphalt street with dashed white center line
    const road = new THREE.Mesh(
      new THREE.PlaneGeometry(36, 3.6),
      new THREE.MeshStandardMaterial({ color: '#475569', roughness: 0.9 })
    );
    road.rotation.x = -Math.PI / 2;
    road.position.set(0, -0.02, 1.65);
    road.receiveShadow = true;
    envGroup.add(road);

    const dashMat = new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.8 });
    for (let dx = -12; dx <= 12; dx += 2.2) {
      const dash = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 0.14), dashMat);
      dash.rotation.x = -Math.PI / 2;
      dash.position.set(dx, -0.01, 1.65);
      envGroup.add(dash);
    }

    // Concrete sidewalk / terrace where characters act!
    const sidewalk = new THREE.Mesh(
      new THREE.BoxGeometry(28, 0.08, 3.2),
      new THREE.MeshStandardMaterial({ color: '#e7e5e4', roughness: 0.85 })
    );
    sidewalk.position.set(0, -0.03, -0.45);
    sidewalk.receiveShadow = true;
    envGroup.add(sidewalk);

    // 3 colorful Indonesian komplek houses in a row!
    envGroup.add(buildHouse(0, -4.6, kind === 'cafe' ? '#fef3c7' : '#ffedd5', '#c2410c', 1.0));
    envGroup.add(buildHouse(-6.5, -5.0, '#dcfce7', '#0f766e', 0.94));
    envGroup.add(buildHouse(6.5, -5.0, '#fef9c3', '#b45309', 0.94));

    // Parked 3D Indonesian courier scooter at the right curb!
    envGroup.add(buildScooter(2.65, 0.55, -2.75));

    // White picket fence + colorful flower pots!
    const fenceMat = new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.65 });
    for (let fx = -7.2; fx <= 7.2; fx += 0.44) {
      if (Math.abs(fx) < 1.35) continue;
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.92, 0.06), fenceMat);
      post.position.set(fx, 0.46, -1.95);
      post.castShadow = true;
      envGroup.add(post);
    }
    const potColors = ['#f43f5e', '#facc15', '#ec4899', '#fb923c'];
    for (const [idx, px] of [-1.75, 1.75, -2.55, 2.55].entries()) {
      const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.13, 0.28, 12), new THREE.MeshStandardMaterial({ color: '#b45309', roughness: 0.8 }));
      pot.position.set(px, 0.14, -1.55);
      envGroup.add(pot);
      const fl = new THREE.Mesh(new THREE.SphereGeometry(0.22, 12, 10), new THREE.MeshStandardMaterial({ color: potColors[idx % potColors.length], roughness: 0.7 }));
      fl.position.set(px, 0.36, -1.55);
      envGroup.add(fl);
    }

    // Garden street lamp
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.075, 3.4, 12), new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.5 }));
    pole.position.set(-2.95, 1.7, -1.45);
    envGroup.add(pole);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.18, 14, 12), new THREE.MeshStandardMaterial({ color: '#fef9c3', emissive: '#fde047', emissiveIntensity: 0.6 }));
    bulb.position.set(-2.95, 3.45, -1.45);
    envGroup.add(bulb);

    // Lush tropical trees gently swaying
    const trunkMat = new THREE.MeshStandardMaterial({ color: '#78350f', roughness: 0.9 });
    const leafMat = new THREE.MeshStandardMaterial({ color: '#22c55e', roughness: 0.8 });
    for (const [tx, tz] of [[-4.0, -2.4], [4.1, -2.3], [-8.5, -3.0], [8.5, -3.0]]) {
      const tg = new THREE.Group();
      tg.position.set(tx, 0, tz);
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.24, 1.85, 12), trunkMat);
      trunk.position.y = 0.92;
      trunk.castShadow = true;
      tg.add(trunk);
      const c1 = new THREE.Mesh(new THREE.SphereGeometry(1.1, 16, 14), leafMat);
      c1.position.set(0, 2.35, 0);
      c1.castShadow = true;
      const c2 = new THREE.Mesh(new THREE.SphereGeometry(0.8, 14, 12), leafMat);
      c2.position.set(0.55, 2.05, 0.25);
      const c3 = new THREE.Mesh(new THREE.SphereGeometry(0.75, 14, 12), leafMat);
      c3.position.set(-0.55, 2.1, -0.2);
      tg.add(c1, c2, c3);
      envGroup.add(tg);
      trees.push(tg);
    }
  }

  scene.add(envGroup);
}
buildEnvironment(setting);

// === SPAWN DYNAMIC MODULAR CHARACTER CAST (3 LIVELY CHARACTERS!) ===
const chars = {};
const baseSlots =
  cast.length === 2
    ? [
        { x: -0.62, z: 0.12, rotY: 0.42 },
        { x: 0.62, z: 0.12, rotY: -0.42 },
      ]
    : [
        { x: -0.92, z: 0.16, rotY: 0.44 },
        { x: 0.05, z: -0.28, rotY: 0.05 },
        { x: 0.96, z: 0.16, rotY: -0.44 },
      ];

cast.forEach((c, idx) => {
  const rig = createPixarCharacter(THREE, c);
  const slot = baseSlots[idx];
  rig.root.position.set(slot.x, 0, slot.z);
  rig.root.rotation.y = slot.rotY;
  scene.add(rig.root);
  chars[c.id] = { rig, slot, meta: c, idx };
});

// === 3D STORY PROPS (Cardboard COD Package, Coffee Cup, Smartphone) ===
const propGroup = new THREE.Group();
scene.add(propGroup);

const pkgMesh = new THREE.Group();
const boxMesh = new THREE.Mesh(
  new THREE.BoxGeometry(0.38, 0.28, 0.30),
  new THREE.MeshStandardMaterial({ color: '#d97706', roughness: 0.82 })
);
boxMesh.castShadow = true;
pkgMesh.add(boxMesh);
const tapeMesh = new THREE.Mesh(
  new THREE.BoxGeometry(0.39, 0.055, 0.08),
  new THREE.MeshStandardMaterial({ color: '#fef3c7', roughness: 0.55 })
);
tapeMesh.position.y = 0.12;
pkgMesh.add(tapeMesh);
pkgMesh.visible = false;
propGroup.add(pkgMesh);

const coffeeMesh = new THREE.Group();
const cup = new THREE.Mesh(
  new THREE.CylinderGeometry(0.08, 0.06, 0.18, 16),
  new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.4 })
);
const sleeve = new THREE.Mesh(
  new THREE.CylinderGeometry(0.075, 0.068, 0.07, 16),
  new THREE.MeshStandardMaterial({ color: '#92400e', roughness: 0.8 })
);
coffeeMesh.add(cup, sleeve);
coffeeMesh.visible = false;
propGroup.add(coffeeMesh);

const phoneMesh = new THREE.Mesh(
  new THREE.BoxGeometry(0.11, 0.20, 0.018),
  new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.25, metalness: 0.3 })
);
phoneMesh.visible = false;
propGroup.add(phoneMesh);

function getSceneAt(t) {
  for (let i = 0; i < timeline.length; i++) {
    if (t >= timeline[i].start && t < timeline[i].end) return { sc: timeline[i], idx: i };
  }
  return { sc: timeline[timeline.length - 1], idx: timeline.length - 1 };
}

function updateFrame(t) {
  // Living world ambient motion (drifting clouds & swaying trees!)
  for (const c of clouds) c.mesh.position.x = c.baseX + t * c.speed;
  for (let i = 0; i < trees.length; i++) trees[i].rotation.z = Math.sin(t * 1.4 + i) * 0.025;

  const { sc } = getSceneAt(t);
  const localT = Math.max(0, t - sc.start);
  const p = Math.min(1, localT / Math.max(0.1, sc.duration));
  const choreo = sc.choreography || 'explain_chat';
  const speaker = chars[sc.speakerId] || Object.values(chars)[0];

  // Dynamic per-scene blocking & full-body acting!
  for (const [id, entry] of Object.entries(chars)) {
    const isSpeaker = id === sc.speakerId;
    const talkAmp = isSpeaker ? Math.abs(Math.sin(t * 14.0)) * 0.88 : 0;

    let posX = entry.slot.x;
    let posZ = entry.slot.z;
    let posY = 0;
    let rotY = entry.slot.rotY;
    let walkSpeed = 0;
    let armPose = isSpeaker ? 'explain' : 'idle';
    let bodyLean = 0;
    let headShake = false;
    let headNod = false;
    let emotionIcon = 'none';
    let expr = isSpeaker ? sc.expression : 'happy';

    if (choreo === 'walk_in' && isSpeaker) {
      // Speaker walks briskly along the front sidewalk lane (zero overlap with standing cast!)
      const ease = 1 - Math.pow(1 - Math.min(1, p * 1.25), 2);
      posX = entry.slot.x - 2.2 * (1 - ease);
      posZ = 0.68;
      rotY = p < 0.78 ? 1.15 : entry.slot.rotY;
      walkSpeed = p < 0.82 ? 1.3 : 0;
      armPose = sc.prop === 'package' ? 'hold_box' : p >= 0.82 ? 'wave' : 'idle';
    } else if (choreo === 'handover') {
      if (isSpeaker) {
        posX = entry.slot.x * 0.65;
        posZ = entry.slot.z + 0.16;
        armPose = sc.prop !== 'none' ? 'hold_box' : 'explain';
        headNod = true;
      } else {
        armPose = 'explain';
        emotionIcon = 'question';
      }
    } else if (choreo === 'shock_recoil') {
      if (isSpeaker) {
        const jump = Math.sin(Math.min(1, p * 2.5) * Math.PI) * 0.18;
        posY = jump;
        posZ = entry.slot.z - Math.min(0.28, p * 0.45);
        bodyLean = -0.22;
        armPose = 'hands_up';
        expr = 'shock';
        emotionIcon = 'exclamation';
      } else {
        expr = 'shock';
        armPose = 'hands_up';
      }
    } else if (choreo === 'argue_point') {
      if (isSpeaker) {
        posX = entry.slot.x * 0.82;
        bodyLean = 0.16;
        armPose = 'point';
        headShake = true;
        expr = 'annoyed';
        emotionIcon = 'angry';
      } else {
        armPose = 'akimbo';
        expr = 'annoyed';
        bodyLean = -0.06;
      }
    } else if (choreo === 'run_away') {
      if (isSpeaker) {
        // Comedic sprint away on front sidewalk lane (zero collision with others!)
        posX = entry.slot.x + p * 3.4;
        posZ = 0.72;
        rotY = 1.45;
        walkSpeed = 2.2;
        armPose = 'idle';
        expr = 'shock';
        emotionIcon = 'exclamation';
      } else {
        armPose = 'hands_up';
        expr = 'shock';
        emotionIcon = 'question';
      }
    } else {
      // 'explain_chat'
      if (isSpeaker) {
        armPose = 'explain';
        headNod = true;
        posY = Math.abs(Math.sin(t * 5.0)) * 0.03;
      } else {
        armPose = 'akimbo';
        emotionIcon = p > 0.4 ? 'question' : 'none';
      }
    }

    entry.rig.root.position.set(posX, posY, posZ);
    entry.rig.root.rotation.y = rotY;
    entry.rig.setPose({
      expression: expr,
      talking: talkAmp,
      armPose,
      walkSpeed,
      bodyLean,
      headShake,
      headNod,
      emotionIcon,
      t: t + entry.idx * 1.3,
    });

    if (!isSpeaker && !headShake) {
      const dx = speaker.rig.root.position.x - posX;
      entry.rig.headGroup.rotation.y = Math.sign(dx) * 0.28 + Math.sin(t * 1.4) * 0.05;
    }
  }

  // Position active 3D prop directly on top of the speaker's hands!
  pkgMesh.visible = sc.prop === 'package';
  coffeeMesh.visible = sc.prop === 'coffee';
  phoneMesh.visible = sc.prop === 'phone';
  if (sc.prop !== 'none') {
    const spPos = speaker.rig.root.position;
    const spRot = speaker.rig.root.rotation.y;
    const fwdX = Math.sin(spRot) * 0.46;
    const fwdZ = Math.cos(spRot) * 0.46;
    const py = spPos.y + 1.32 + Math.sin(t * 5.0) * 0.025;
    pkgMesh.position.set(spPos.x + fwdX, py, spPos.z + fwdZ);
    pkgMesh.rotation.y = spRot;
    coffeeMesh.position.set(spPos.x + fwdX, py + 0.04, spPos.z + fwdZ);
    phoneMesh.position.set(spPos.x + fwdX, py + 0.08, spPos.z + fwdZ);
    phoneMesh.rotation.y = spRot;
  }

  // Dynamic 9:16 cinema camera tracking the action!
  const spX = speaker.rig.root.position.x;
  const spZ = speaker.rig.root.position.z;
  let camPos, lookAt;
  if (sc.camera === 'tracking_walk') {
    camPos = new THREE.Vector3(spX * 0.65 - 0.35, 1.85, 5.65 - p * 0.45);
    lookAt = new THREE.Vector3(spX * 0.80, 1.55, spZ);
  } else if (sc.camera === 'closeup_speaker') {
    camPos = new THREE.Vector3(spX * 0.88 + Math.sin(p * 1.4) * 0.22, 2.02, 4.15 - p * 0.25);
    lookAt = new THREE.Vector3(spX * 0.94, 1.86, spZ);
  } else if (sc.camera === 'dramatic_zoom') {
    camPos = new THREE.Vector3(spX * 0.85, 1.98, 4.65 - p * 0.72);
    lookAt = new THREE.Vector3(spX * 0.92, 1.86, spZ);
  } else if (sc.camera === 'wide_reveal') {
    camPos = new THREE.Vector3(Math.sin(p * 1.2) * 0.45, 2.02, 6.85 + p * 0.55);
    lookAt = new THREE.Vector3(0.25, 1.48, 0);
  } else {
    camPos = new THREE.Vector3((p - 0.5) * 0.55, 1.88, 6.15 - p * 0.28);
    lookAt = new THREE.Vector3(spX * 0.15, 1.52, 0.08);
  }
  camera.position.copy(camPos);
  camera.lookAt(lookAt);
}

const totalFrames = Math.max(1, Math.ceil(totalDuration * FPS));
for (let f = 0; f < totalFrames; f++) {
  const t = f / FPS;
  updateFrame(t);
  renderer.render(scene, camera);
  const blob = await new Promise((res) => renderer.domElement.toBlob(res, 'image/jpeg', 0.90));
  const buf = await blob.arrayBuffer();
  await fetch('/frame?i=' + f, { method: 'POST', body: buf });
}
await fetch('/done', { method: 'POST' });
</script>
</body>
</html>`;
}

function buildViralSubtitlesAss(timeline) {
  const fmt = (sec) => {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = Math.floor(sec % 60);
    const cs = Math.floor((sec - Math.floor(sec)) * 100);
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
  };

  const lines = [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${OUT_W}`,
    `PlayResY: ${OUT_H}`,
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    'Style: Viral,DejaVu Sans,44,&H0000F2FF,&H00FFFFFF,&H00120A05,&H80000000,-1,0,0,0,100,100,0,0,1,4,2,2,42,42,170,1',
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];

  for (const sc of timeline) {
    const words = sc.narration.split(/\s+/).filter(Boolean);
    if (!words.length) continue;
    const chunks = [];
    for (let i = 0; i < words.length; i += 4) {
      chunks.push(words.slice(i, i + 4).join(' '));
    }
    const perChunk = sc.duration / chunks.length;
    chunks.forEach((chunk, idx) => {
      const start = sc.start + idx * perChunk;
      const end = Math.min(sc.end, start + perChunk);
      const safe = chunk.replace(/[{}]/g, '');
      lines.push(`Dialogue: 0,${fmt(start)},${fmt(end)},Viral,,0,0,0,,${safe}`);
    });
  }
  return lines.join('\n') + '\n';
}

async function sendTelegramVideo(token, chatId, videoPath, caption) {
  const bytes = await readFile(videoPath);
  const form = new FormData();
  form.append('chat_id', String(chatId));
  form.append('caption', caption);
  form.append('supports_streaming', 'true');
  form.append('video', new Blob([bytes], { type: 'video/mp4' }), 'anshel-3d-story.mp4');

  const res = await fetch(`https://api.telegram.org/bot${token}/sendVideo`, {
    method: 'POST',
    body: form,
    signal: AbortSignal.timeout(90_000),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.ok) {
    throw new Error(`Telegram sendVideo gagal: ${data?.description || res.status}`);
  }
  return data.result.message_id;
}

const sandbox = await mkdtemp(join(tmpdir(), 'anshel-threejs-'));
const framesDir = join(sandbox, 'frames');
await mkdir(framesDir, { recursive: true });

try {
  console.log(`[1/4] Menulis skrip & cast modular Three.js untuk topik: "${topic}"...`);
  const story = await generateThreeJsStory(topic);
  console.log(
    `[1/4] Judul: "${story.title}" | Setting: ${story.setting} | Cast: ${story.cast.map((c) => `${c.name}(${c.hairStyle})`).join(', ')}`
  );

  console.log('[2/4] Mensintesis dubbing Google AI Voice (gemini-3.8-flash-tts)...');
  const fullNarration = story.scenes.map((s) => s.narration).join(' ... ');
  const tts = await synthesizeGoogleAiVoice(fullNarration, sandbox);

  const weights = story.scenes.map((s) => Math.max(6, s.narration.split(/\s+/).length));
  const totalWeight = weights.reduce((a, b) => a + b, 0);
  const totalDuration = tts.duration + 0.5;
  let cursor = 0;
  const timeline = story.scenes.map((s, i) => {
    const dur = (weights[i] / totalWeight) * totalDuration;
    const item = { ...s, start: cursor, end: cursor + dur, duration: dur };
    cursor += dur;
    return item;
  });

  console.log(`[3/4] Merender animasi 3D Three.js (${Math.ceil(totalDuration * RENDER_FPS)} frame @ ${RENDER_FPS}fps)...`);
  const stageHtml = buildStageHtml(story, timeline, totalDuration);
  const mime = { '.html': 'text/html', '.js': 'application/javascript', '.mjs': 'application/javascript' };

  let frameCount = 0;
  let doneResolve;
  const donePromise = new Promise((r) => (doneResolve = r));

  const server = http.createServer((req, res) => {
    const urlObj = new URL(req.url, 'http://127.0.0.1');
    if (urlObj.pathname === '/frame' && req.method === 'POST') {
      const idx = Number(urlObj.searchParams.get('i') || 0);
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', async () => {
        const buf = Buffer.concat(chunks);
        const fPath = join(framesDir, `frame_${String(idx).padStart(5, '0')}.jpg`);
        await writeFile(fPath, buf);
        frameCount++;
        res.writeHead(200);
        res.end('ok');
      });
      return;
    }
    if (urlObj.pathname === '/done' && req.method === 'POST') {
      res.writeHead(200);
      res.end('ok');
      doneResolve();
      return;
    }
    if (urlObj.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(stageHtml);
      return;
    }
    let filePath = null;
    if (urlObj.pathname === '/pixar-character-rig.mjs') {
      filePath = resolve('scripts/pixar-character-rig.mjs');
    } else if (urlObj.pathname.startsWith('/three/')) {
      filePath = resolve('node_modules/three', urlObj.pathname.slice(7));
    }
    if (!filePath || !existsSync(filePath)) {
      res.writeHead(404);
      res.end('not found');
      return;
    }
    res.writeHead(200, { 'Content-Type': mime[extname(filePath)] || 'application/octet-stream' });
    createReadStream(filePath).pipe(res);
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const chromeBin = findChromeBinary();
  const chromeProc = spawn(
    chromeBin,
    [
      '--headless=new',
      '--no-sandbox',
      '--disable-gpu-sandbox',
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      `--window-size=${RENDER_W},${RENDER_H}`,
      `http://127.0.0.1:${port}/`,
    ],
    { stdio: 'ignore' }
  );

  const renderTimeout = setTimeout(() => {
    chromeProc.kill('SIGKILL');
    doneResolve();
  }, 180_000);

  await donePromise;
  clearTimeout(renderTimeout);
  chromeProc.kill('SIGKILL');
  server.close();

  if (frameCount < 15) {
    throw new Error(`Render Three.js gagal, hanya menghasilkan ${frameCount} frame.`);
  }
  console.log(`[3/4] Render 3D selesai: ${frameCount} frame!`);

  // Save 1 sample frame from the midpoint of each scene for thorough visual QA
  for (let s = 0; s < timeline.length; s++) {
    const midSec = timeline[s].start + timeline[s].duration * 0.5;
    const midFrame = Math.min(frameCount - 1, Math.max(0, Math.floor(midSec * RENDER_FPS)));
    const fPath = join(framesDir, `frame_${String(midFrame).padStart(5, '0')}.jpg`);
    if (existsSync(fPath)) await writeFile(join(outDir, `preview-frame-${s}.jpg`), await readFile(fPath));
  }

  console.log('[4/4] Menggabungkan video Three.js + Google AI Voice + musik latar + subtitle viral...');
  const mixedAudio = join(sandbox, 'mixed.aac');
  const bgExpr =
    '0.025*sin(2*PI*261.63*t)*pow(0.5+0.5*sin(2*PI*1.5*t),2)+0.018*sin(2*PI*329.63*t)+0.014*sin(2*PI*392*t)';
  await execFileAsync('ffmpeg', [
    '-v', 'error', '-y',
    '-i', tts.wavPath,
    '-f', 'lavfi', '-t', totalDuration.toFixed(2),
    '-i', `aevalsrc='${bgExpr}':s=44100`,
    '-filter_complex', '[0:a]volume=1.22[v];[1:a]lowpass=f=850,volume=0.25[bg];[v][bg]amix=inputs=2:duration=first:dropout_transition=2[out]',
    '-map', '[out]', '-c:a', 'aac', '-b:a', '160k',
    mixedAudio,
  ]);

  const assPath = join(sandbox, 'subtitles.ass');
  await writeFile(assPath, buildViralSubtitlesAss(timeline));

  const outputMp4 = join(outDir, 'video.mp4');
  await execFileAsync('ffmpeg', [
    '-v', 'error', '-y',
    '-framerate', String(RENDER_FPS),
    '-i', join(framesDir, 'frame_%05d.jpg'),
    '-i', mixedAudio,
    '-vf', `scale=${OUT_W}:${OUT_H}:flags=lanczos,fps=24,ass=${assPath}`,
    '-map', '0:v', '-map', '1:a',
    '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-crf', '20',
    '-c:a', 'copy', '-shortest', '-movflags', '+faststart',
    outputMp4,
  ]);

  const releaseId = randomBytes(4).toString('hex');
  const metadata = {
    id: releaseId,
    topic,
    title: story.title,
    caption: story.caption,
    setting: story.setting,
    cast: story.cast.map((c) => c.name),
    engine: 'Three.js 3D Pixar Studio + Google AI Gemini 3.8 TTS',
    durationSeconds: Number(totalDuration.toFixed(1)),
    artifactRunId: env.GITHUB_RUN_ID || null,
    status: 'pending_approval',
    createdAt: Date.now(),
  };
  await writeFile(join(outDir, 'metadata.json'), JSON.stringify(metadata, null, 2));
  console.log('[4/4] Selesai! Output:', outputMp4, `(${metadata.durationSeconds}s)`);

  if (env.DATABASE_URL) {
    const pgMod = await import('pg');
    const pool = new pgMod.default.Pool({ connectionString: env.DATABASE_URL, max: 1, allowExitOnIdle: true });
    await pool.query(
      'INSERT INTO anshel.setting(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
      [`video_release:${releaseId}`, JSON.stringify(metadata)]
    );
    await pool.end();
  }

  if (!skipTelegram && env.TELEGRAM_BOT_TOKENS_JSON && env.TELEGRAM_CHAT_ID) {
    const bots = configuredOfficeBots(env);
    const galihToken = bots.parsed.video || bots.parsed.management;
    const videoMsgId = await sendTelegramVideo(
      galihToken,
      env.TELEGRAM_CHAT_ID,
      outputMp4,
      `🎬 Video Animasi 3D Three.js + Google AI Voice beres, Bos! (${metadata.durationSeconds} dtk)\nTopik: ${topic}`
    );

    const hanaText = [
      `Halo Bos Dika! Video animasi 3D Three.js dari Galih udah siap nih (ID: ${releaseId}).`,
      '',
      `📌 Usulan Judul:`,
      metadata.title,
      '',
      `📝 Caption:`,
      metadata.caption,
      '',
      `Gimana Bos, udah oke buat langsung Hana rilis ke sosmed, atau mau ganti judul dulu?`,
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
    console.log('[4/4] Video Three.js terkirim oleh Galih & approval card terkirim oleh Hana!');
  }
} finally {
  await rm(sandbox, { recursive: true, force: true });
}
