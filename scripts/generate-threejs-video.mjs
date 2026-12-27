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
    '2. Tentukan `cast`: TEPAT 2 atau 3 karakter yang cocok dengan cerita! Setiap karakter punya:',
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
    '4. Setiap adegan punya:',
    '   - `narration`: bahasa Indonesia lisan yang SANGAT NATURAL, kocak, santai seperti bercerita ke teman (10-15 kata per adegan, total 20-26 detik). JANGAN pakai tanda kurung aksi atau label nama.',
    '   - `speakerId`: salah satu `id` dari `cast` yang sedang bicara/beraksi.',
    '   - `expression`: "happy", "shock", atau "annoyed".',
    '   - `action`: "wave", "talk", "bounce", atau "idle".',
    '   - `camera`: "two_shot", "closeup_speaker", "wide_reveal", atau "dramatic_zoom".',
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

  const validIds = new Set(cast.map((c) => c.id));
  const scenes = parsed.scenes.slice(0, 5).map((s, i) => ({
    narration: String(s.narration || '').replace(/\([^)]*\)/g, '').trim().slice(0, 220),
    speakerId: validIds.has(s.speakerId) ? s.speakerId : cast[i % cast.length].id,
    expression: ['happy', 'shock', 'annoyed'].includes(s.expression) ? s.expression : 'happy',
    action: ['wave', 'talk', 'bounce', 'idle'].includes(s.action) ? s.action : 'talk',
    camera: ['two_shot', 'closeup_speaker', 'wide_reveal', 'dramatic_zoom'].includes(s.camera)
      ? s.camera
      : i === 0
        ? 'two_shot'
        : i % 2 === 1
          ? 'closeup_speaker'
          : 'two_shot',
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

// === BRIGHT COLORFUL 3D INDONESIAN ENVIRONMENT SET ===
function buildEnvironment(kind) {
  const envGroup = new THREE.Group();

  // Fluffy clouds for outdoor sets
  if (kind !== 'office') {
    const cloudMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.9 });
    for (const [cx, cy, cz, cs] of [[-4.5, 5.2, -9.5, 1.1], [3.8, 5.8, -11.0, 1.3], [0.2, 6.2, -13.0, 0.9]]) {
      const cl = new THREE.Group();
      for (const [ox, oy, r] of [[0, 0, 0.65], [-0.55, -0.1, 0.48], [0.58, -0.08, 0.50]]) {
        const puff = new THREE.Mesh(new THREE.SphereGeometry(r, 16, 14), cloudMat);
        puff.position.set(ox, oy, 0);
        cl.add(puff);
      }
      cl.position.set(cx, cy, cz);
      cl.scale.setScalar(cs);
      envGroup.add(cl);
    }
  }

  if (kind === 'office') {
    // Bright modern Indonesian office
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(18, 18),
      new THREE.MeshStandardMaterial({ color: '#e2e8f0', roughness: 0.65 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    envGroup.add(floor);

    const wall = new THREE.Mesh(
      new THREE.BoxGeometry(14, 6.5, 0.25),
      new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.85 })
    );
    wall.position.set(0, 3.25, -3.2);
    wall.receiveShadow = true;
    envGroup.add(wall);

    // Panoramic window frame showing blue sky
    const winFrame = new THREE.Mesh(
      new THREE.BoxGeometry(4.4, 2.3, 0.12),
      new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.4 })
    );
    winFrame.position.set(0, 2.55, -3.05);
    envGroup.add(winFrame);

    const winGlass = new THREE.Mesh(
      new THREE.PlaneGeometry(4.1, 2.0),
      new THREE.MeshStandardMaterial({ color: '#7dd3fc', emissive: '#38bdf8', emissiveIntensity: 0.35 })
    );
    winGlass.position.set(0, 2.55, -2.98);
    envGroup.add(winGlass);

    // Potted office plants
    for (const px of [-2.8, 2.8]) {
      const pot = new THREE.Mesh(
        new THREE.CylinderGeometry(0.26, 0.20, 0.42, 18),
        new THREE.MeshStandardMaterial({ color: '#d97706', roughness: 0.7 })
      );
      pot.position.set(px, 0.21, -2.1);
      pot.castShadow = true;
      envGroup.add(pot);
      const bush = new THREE.Mesh(
        new THREE.SphereGeometry(0.45, 16, 14),
        new THREE.MeshStandardMaterial({ color: '#16a34a', roughness: 0.8 })
      );
      bush.position.set(px, 0.75, -2.1);
      bush.castShadow = true;
      envGroup.add(bush);
    }
  } else {
    // Sunny Indonesian komplek / teras rumah or warm street cafe!
    const grass = new THREE.Mesh(
      new THREE.PlaneGeometry(30, 30),
      new THREE.MeshStandardMaterial({ color: '#4ade80', roughness: 0.92 })
    );
    grass.rotation.x = -Math.PI / 2;
    grass.position.y = -0.02;
    grass.receiveShadow = true;
    envGroup.add(grass);

    // Clean warm terrace / sidewalk paving
    const path = new THREE.Mesh(
      new THREE.BoxGeometry(10, 0.08, 4.4),
      new THREE.MeshStandardMaterial({ color: '#e7e5e4', roughness: 0.85 })
    );
    path.position.set(0, -0.02, 0.4);
    path.receiveShadow = true;
    envGroup.add(path);

    // Cozy pastel Indonesian house / warung facade in background
    const houseColor = kind === 'cafe' ? '#fef3c7' : '#ffedd5';
    const house = new THREE.Mesh(
      new THREE.BoxGeometry(6.8, 3.6, 3.2),
      new THREE.MeshStandardMaterial({ color: houseColor, roughness: 0.8 })
    );
    house.position.set(0, 1.8, -3.6);
    house.castShadow = true;
    house.receiveShadow = true;
    envGroup.add(house);

    // Classic Indonesian terracotta pitched roof (genteng!)
    const roof = new THREE.Mesh(
      new THREE.ConeGeometry(5.2, 1.8, 4),
      new THREE.MeshStandardMaterial({ color: '#c2410c', roughness: 0.72 })
    );
    roof.rotation.y = Math.PI / 4;
    roof.position.set(0, 4.5, -3.6);
    roof.castShadow = true;
    envGroup.add(roof);

    // Wooden door + bright windows
    const door = new THREE.Mesh(
      new THREE.BoxGeometry(1.05, 2.05, 0.1),
      new THREE.MeshStandardMaterial({ color: '#78350f', roughness: 0.7 })
    );
    door.position.set(0, 1.05, -1.98);
    envGroup.add(door);

    for (const wx of [-1.95, 1.95]) {
      const frame = new THREE.Mesh(
        new THREE.BoxGeometry(1.05, 1.05, 0.1),
        new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.5 })
      );
      frame.position.set(wx, 1.85, -1.98);
      envGroup.add(frame);
      const pane = new THREE.Mesh(
        new THREE.PlaneGeometry(0.86, 0.86),
        new THREE.MeshStandardMaterial({ color: '#7dd3fc', roughness: 0.15 })
      );
      pane.position.set(wx, 1.85, -1.92);
      envGroup.add(pane);
    }

    // White picket fence
    const fenceMat = new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.65 });
    for (let fx = -4.2; fx <= 4.2; fx += 0.42) {
      if (Math.abs(fx) < 1.1) continue;
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.95, 0.06), fenceMat);
      post.position.set(fx, 0.48, -1.55);
      post.castShadow = true;
      envGroup.add(post);
    }

    // Lush rounded tropical trees on left & right
    const trunkMat = new THREE.MeshStandardMaterial({ color: '#78350f', roughness: 0.9 });
    const leafMat = new THREE.MeshStandardMaterial({ color: '#22c55e', roughness: 0.82 });
    for (const [tx, tz] of [[-3.8, -2.5], [3.9, -2.4]]) {
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.24, 1.8, 12), trunkMat);
      trunk.position.set(tx, 0.9, tz);
      trunk.castShadow = true;
      envGroup.add(trunk);
      const canopy = new THREE.Mesh(new THREE.SphereGeometry(1.15, 18, 16), leafMat);
      canopy.position.set(tx, 2.35, tz);
      canopy.castShadow = true;
      envGroup.add(canopy);
    }
  }

  scene.add(envGroup);
}
buildEnvironment(setting);

// === SPAWN DYNAMIC MODULAR CHARACTER CAST ===
const chars = {};
const slots =
  cast.length === 2
    ? [
        { x: -0.58, z: 0.15, rotY: 0.36 },
        { x: 0.58, z: 0.15, rotY: -0.36 },
      ]
    : [
        { x: -0.82, z: 0.08, rotY: 0.38 },
        { x: 0.0, z: -0.18, rotY: 0.0 },
        { x: 0.82, z: 0.08, rotY: -0.38 },
      ];

cast.forEach((c, idx) => {
  const rig = createPixarCharacter(THREE, c);
  const slot = slots[idx];
  rig.root.position.set(slot.x, 0, slot.z);
  rig.root.rotation.y = slot.rotY;
  scene.add(rig.root);
  chars[c.id] = { rig, slot, meta: c };
});

// === OPTIONAL 3D STORY PROPS (Cardboard COD Package, Coffee Cup, Smartphone) ===
const propGroup = new THREE.Group();
scene.add(propGroup);

const pkgMesh = new THREE.Group();
const boxMesh = new THREE.Mesh(
  new THREE.BoxGeometry(0.40, 0.30, 0.32),
  new THREE.MeshStandardMaterial({ color: '#d97706', roughness: 0.85 })
);
boxMesh.castShadow = true;
pkgMesh.add(boxMesh);
const tapeMesh = new THREE.Mesh(
  new THREE.BoxGeometry(0.41, 0.055, 0.075),
  new THREE.MeshStandardMaterial({ color: '#fef3c7', roughness: 0.6 })
);
tapeMesh.position.y = 0.13;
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
  const { sc } = getSceneAt(t);
  const localT = Math.max(0, t - sc.start);
  const progress = Math.min(1, localT / Math.max(0.1, sc.duration));
  const speaker = chars[sc.speakerId] || Object.values(chars)[0];

  // Animate all characters: speaker talks/gestures, listeners react & look at speaker!
  for (const [id, entry] of Object.entries(chars)) {
    const isSpeaker = id === sc.speakerId;
    const talkAmp = isSpeaker ? Math.abs(Math.sin(t * 13.5)) * 0.85 : 0;
    const expr = isSpeaker ? sc.expression : sc.expression === 'shock' ? 'shock' : 'happy';
    const wave = isSpeaker && sc.action === 'wave';
    entry.rig.setPose({ expression: expr, talking: talkAmp, wave, t: t + (isSpeaker ? 0 : 1.7) });

    const bounce = isSpeaker && (sc.action === 'bounce' || sc.expression === 'shock')
      ? Math.abs(Math.sin(t * 7.5)) * 0.075
      : 0;
    entry.rig.root.position.y = bounce;

    if (!isSpeaker) {
      const dx = speaker.slot.x - entry.slot.x;
      entry.rig.headGroup.rotation.y = Math.sign(dx) * 0.24 + Math.sin(t * 1.4) * 0.05;
    } else {
      entry.rig.headGroup.rotation.y = Math.sin(t * 2.2) * 0.10;
    }
  }

  // Position active 3D prop neatly in front of speaker
  pkgMesh.visible = sc.prop === 'package';
  coffeeMesh.visible = sc.prop === 'coffee';
  phoneMesh.visible = sc.prop === 'phone';
  if (sc.prop !== 'none') {
    const px = speaker.slot.x * 0.50;
    const py = 1.12 + Math.sin(t * 4.0) * 0.03;
    const pz = speaker.slot.z + 0.50;
    pkgMesh.position.set(px, py - 0.12, pz);
    pkgMesh.rotation.y = Math.sin(t * 2.0) * 0.25;
    coffeeMesh.position.set(px, py, pz);
    phoneMesh.position.set(px, py + 0.08, pz);
    phoneMesh.rotation.y = Math.sin(t * 2.5) * 0.3;
  }

  // Properly framed vertical 9:16 Pixar camera shots (never crops heads or side characters!)
  const sx = speaker.slot.x;
  let camPos, lookAt;
  if (sc.camera === 'closeup_speaker') {
    camPos = new THREE.Vector3(sx * 0.88, 2.05, 4.15 - progress * 0.25);
    lookAt = new THREE.Vector3(sx * 0.94, 1.92, 0.12);
  } else if (sc.camera === 'dramatic_zoom') {
    camPos = new THREE.Vector3(sx * 0.82, 2.00, 4.55 - progress * 0.55);
    lookAt = new THREE.Vector3(sx * 0.90, 1.88, 0.12);
  } else if (sc.camera === 'wide_reveal') {
    camPos = new THREE.Vector3(Math.sin(progress * 1.2) * 0.30, 1.95, 7.10 - progress * 0.35);
    lookAt = new THREE.Vector3(0, 1.48, 0);
  } else {
    // 'two_shot' — full crisp framing of both characters + colorful neighborhood sky/roof!
    camPos = new THREE.Vector3((progress - 0.5) * 0.28, 1.88, 6.25 - progress * 0.25);
    lookAt = new THREE.Vector3(sx * 0.12, 1.52, 0.08);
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

  // Save 2 sample frames for visual QA
  const sample1 = join(framesDir, `frame_${String(Math.floor(frameCount * 0.15)).padStart(5, '0')}.jpg`);
  const sample2 = join(framesDir, `frame_${String(Math.floor(frameCount * 0.65)).padStart(5, '0')}.jpg`);
  if (existsSync(sample1)) await writeFile(join(outDir, 'preview-frame-1.jpg'), await readFile(sample1));
  if (existsSync(sample2)) await writeFile(join(outDir, 'preview-frame-2.jpg'), await readFile(sample2));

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
