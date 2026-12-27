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
const skipTelegram = env.SKIP_TELEGRAM === '1';

const outDir = resolve('dist-video');
const RENDER_W = 540;
const RENDER_H = 960;
const OUT_W = 720;
const OUT_H = 1280;
const RENDER_FPS = 12;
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

async function geminiPost(modelOrList, body, timeoutMs = 50_000) {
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

async function generateEpisodeScript(videoTopic) {
  const prompt = [
    'Kamu adalah penulis & sutradara film animasi 3D pendek Indonesia berdurasi ~55-65 detik bergaya @kisah.seatap / @TinyFabelWorld di YouTube Shorts.',
    `Topik cerita: "${videoTopic}".`,
    '',
    'ATURAN KETAT (WAJIB IKUTI AGAR CERITA NYAMBUNG, SERU, DAN BERDURASI ~55-65 DETIK):',
    '1. Buat TEPAT 3 karakter (`cast`) yang relevan dengan cerita:',
    '   - `id` (huruf kecil tanpa spasi, misal "bu_endang", "pak_rt", "joko")',
    '   - `name` (nama panggilan pendek, misal "Bu Endang", "Pak RT", "Joko")',
    '   - `gender`: "male" atau "female"',
    '   - `voiceName`: pilih suara Google AI yang cocok & berbeda: "Charon" (bapak-bapak/dewasa), "Fenrir" (cowok muda/kurir), "Kore" (cewek ceria/ibu), "Aoede" (cewek hangat/santai)',
    '   - `hairStyle`: "comma_hair", "modern_quiff", "bapak_part", "short_neat" (male) atau "long_wave", "bob_cut", "high_ponytail", "hijab_modern" (female)',
    '   - `bodyBuild`: "slim", "average", "chubby", atau "kid"',
    '   - `skinHex`, `outfitHex`, `outfitAccent`, `pantsHex`, `hairHex`: kode hex 6 digit yang cerah & kontras',
    '   - `outfitPattern`: "jacket", "blazer", "hoodie", "floral", "batik", "striped", atau "solid"',
    '   - `hijabHex`: kode hex jika `hairStyle === "hijab_modern"`, selain itu null',
    '   - `glasses`: boolean, `mustache`: boolean (khusus bapak-bapak), `capHex`: hex atau null',
    '',
    '2. Buat TEPAT 9 adegan (`scenes`) dengan alur cerita LENGKAP & NYAMBUNG (55-65 detik total!):',
    '   - Adegan 1: Hook kuat di lokasi pertama (1 karakter atau 2 karakter).',
    '   - Adegan 2: Setup situasi di lokasi BERBEDA (misal pindah dari dapur/ruang tamu ke teras depan!).',
    '   - Adegan 3: Kejadian pemicu (dialog karakter pertama!).',
    '   - Adegan 4: Reaksi & kesalahpahaman (dialog karakter kedua!).',
    '   - Adegan 5: Eskalasi konflik kocak (narasi atau dialog karakter ketiga!).',
    '   - Adegan 6: Debat / interaksi makin panas (shot-reverse-shot!).',
    '   - Adegan 7: Momen klimaks / plot twist tak terduga!',
    '   - Adegan 8: Reaksi kocak setelah plot twist terbongkar.',
    '   - Adegan 9: Punchline penutup + pertanyaan santai ke penonton biar komen.',
    '',
    '3. Setiap adegan WAJIB punya field:',
    '   - `location`: pilih lokasi yang BENAR-BENAR COCOK dengan isi adegan! Pilih dari: "living_room", "kitchen", "front_porch", "street_warung", "office", "bedroom". Ganti lokasi antar adegan saat cerita berpindah tempat!',
    '   - `presentIds`: array berisi 1 atau 2 `id` dari `cast` yang BENAR-BENAR ADA di adegan itu (JANGAN taruh 3 orang sekaligus kecuali `shotType === "wide_establishing"`!).',
    '   - `speakerId`: `id` karakter utama yang sedang bicara/beraksi di adegan itu (WAJIB ada di dalam `presentIds`).',
    '   - `voiceSpeaker`: "Narator" jika adegan ini dinarasikan, ATAU `id` karakter (sama dengan `speakerId`) jika adegan ini adalah DIALOG LANGSUNG karakter tersebut! Campurkan narasi (~4 adegan) dan dialog langsung antar karakter (~5 adegan) biar ceritanya hidup!',
    '   - `text`: kalimat bahasa Indonesia lisan yang SANGAT NATURAL, kocak, mengalir (14-20 kata per adegan — JANGAN pakai tanda kurung aksi atau nama pembicara di dalam teks!).',
    '   - `shotType`: "solo_medium" (jika `presentIds.length === 1`), atau jika 2 orang pilih dari: "two_shot_faceoff", "ots_speaker", "closeup_speaker", "wide_establishing".',
    '   - `action`: pilih yang COCOK dengan kalimat `text`: "walk_in", "handover", "check_phone", "cooking", "shock_recoil", "argue_point", "explain_chat", "celebrate", "run_away".',
    '   - `expression`: "happy", "shock", atau "annoyed".',
    '   - `prop`: properti yang BENAR-BENAR dipegang karakter di adegan ini: "package", "phone", "coffee", "pan", "money", "broom", atau "none".',
    '',
    '4. Balas HANYA JSON valid:',
    '{"title":"Judul viral maks 65 karakter","caption":"Caption lucu + ajakan komen + 4 hashtag (#ceritakeluarga #animasi3d #komedi #shorts)","cast":[...],"scenes":[...]}',
  ].join('\n');

  const data = await geminiPost(['gemini-3.5-flash-lite', 'gemini-3.7-flash', 'gemini-3.6-flash', 'gemini-2.5-flash-lite'], {
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: {
      temperature: 0.85,
      maxOutputTokens: 4096,
      responseMimeType: 'application/json',
    },
  });

  const parsed = JSON.parse(extractText(data));
  if (!parsed?.title || !Array.isArray(parsed.cast) || parsed.cast.length < 2 || !Array.isArray(parsed.scenes) || parsed.scenes.length < 6) {
    throw new Error('Format episode Three.js dari Gemini tidak valid.');
  }

  const validVoices = ['Puck', 'Charon', 'Fenrir', 'Kore', 'Aoede'];
  const cast = parsed.cast.slice(0, 3).map((c, idx) => {
    const gender = c.gender === 'female' ? 'female' : 'male';
    const defaultVoice = gender === 'female' ? (idx % 2 === 0 ? 'Kore' : 'Aoede') : idx === 0 ? 'Charon' : 'Fenrir';
    return {
      id: String(c.id || `char_${idx}`).replace(/[^a-zA-Z0-9_]/g, '') || `char_${idx}`,
      name: String(c.name || `Karakter ${idx + 1}`).slice(0, 24),
      gender,
      voiceName: validVoices.includes(c.voiceName) ? c.voiceName : defaultVoice,
      hairStyle: c.hairStyle || (gender === 'female' ? 'long_wave' : 'comma_hair'),
      bodyBuild: ['slim', 'average', 'chubby', 'kid'].includes(c.bodyBuild) ? c.bodyBuild : 'average',
      skinHex: /^#[0-9a-fA-F]{6}$/.test(String(c.skinHex || '')) ? c.skinHex : '#e8b590',
      outfitHex: /^#[0-9a-fA-F]{6}$/.test(String(c.outfitHex || '')) ? c.outfitHex : idx === 0 ? '#f97316' : idx === 1 ? '#e11d48' : '#0284c7',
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
      mustache: Boolean(c.mustache) && gender !== 'female',
      capHex: /^#[0-9a-fA-F]{6}$/.test(String(c.capHex || '')) ? c.capHex : null,
    };
  });

  const validIds = new Set(cast.map((c) => c.id));
  const validLocs = ['living_room', 'kitchen', 'front_porch', 'street_warung', 'office', 'bedroom'];
  const validShots = ['solo_medium', 'two_shot_faceoff', 'ots_speaker', 'closeup_speaker', 'wide_establishing'];
  const validActions = ['walk_in', 'handover', 'check_phone', 'cooking', 'shock_recoil', 'argue_point', 'explain_chat', 'celebrate', 'run_away'];
  const validProps = ['package', 'phone', 'coffee', 'pan', 'money', 'broom', 'none'];

  const scenes = parsed.scenes.slice(0, 9).map((s, i) => {
    const rawPresent = Array.isArray(s.presentIds) ? s.presentIds.filter((id) => validIds.has(id)) : [];
    const speakerId = validIds.has(s.speakerId) ? s.speakerId : rawPresent[0] || cast[i % cast.length].id;
    const presentIds = Array.from(new Set([speakerId, ...rawPresent])).slice(0, 2);
    const voiceSpeaker = s.voiceSpeaker === 'Narator' || !validIds.has(s.voiceSpeaker) ? 'Narator' : s.voiceSpeaker;
    const rawShot = validShots.includes(s.shotType) ? s.shotType : presentIds.length === 1 ? 'solo_medium' : 'two_shot_faceoff';
    const shotType = presentIds.length === 1 ? 'solo_medium' : rawShot === 'solo_medium' ? 'two_shot_faceoff' : rawShot;

    return {
      location: validLocs.includes(s.location) ? s.location : 'front_porch',
      presentIds,
      speakerId,
      voiceSpeaker,
      text: String(s.text || s.narration || '').replace(/\([^)]*\)/g, '').replace(/^[^:]{1,18}:\s*/, '').trim().slice(0, 260),
      shotType,
      action: validActions.includes(s.action) ? s.action : 'explain_chat',
      expression: ['happy', 'shock', 'annoyed'].includes(s.expression) ? s.expression : 'happy',
      prop: validProps.includes(s.prop) ? s.prop : 'none',
    };
  });

  return {
    title: String(parsed.title).trim().slice(0, 95),
    caption: String(parsed.caption || parsed.title).trim().slice(0, 650),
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

/**
 * Computes exact per-frame audio loudness envelope (0..1) from a 16-bit PCM WAV file
 * so character lip-sync matches the REAL spoken syllables & pauses!
 */
function extractAudioEnvelope(wavBuf, fps) {
  // Locate 'data' chunk
  let dataOffset = 44;
  let sampleRate = 24000;
  if (wavBuf.subarray(0, 4).toString('ascii') === 'RIFF') {
    sampleRate = wavBuf.readUInt32LE(24) || 24000;
    for (let off = 12; off < Math.min(wavBuf.length - 8, 512); ) {
      const id = wavBuf.subarray(off, off + 4).toString('ascii');
      const sz = wavBuf.readUInt32LE(off + 4);
      if (id === 'data') {
        dataOffset = off + 8;
        break;
      }
      off += 8 + sz;
    }
  }
  const pcmBytes = wavBuf.length - dataOffset;
  const totalSamples = Math.floor(pcmBytes / 2);
  const samplesPerFrame = Math.max(1, Math.floor(sampleRate / fps));
  const totalFrames = Math.ceil(totalSamples / samplesPerFrame);
  const envArr = [];

  for (let f = 0; f < totalFrames; f++) {
    const start = dataOffset + f * samplesPerFrame * 2;
    const end = Math.min(wavBuf.length - 2, start + samplesPerFrame * 2);
    let sumSq = 0;
    let count = 0;
    for (let p = start; p < end; p += 8) {
      const s = wavBuf.readInt16LE(p) / 32768;
      sumSq += s * s;
      count++;
    }
    const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
    envArr.push(Number(Math.min(1, rms * 5.2).toFixed(2)));
  }
  return envArr;
}

/**
 * Synthesizes multi-speaker Google AI Voice dialogue + narration in ONE single Gemini 3.8 Flash TTS call!
 */
async function synthesizeMultiSpeakerVoice(story, sandbox) {
  const usedSpeakers = new Set(story.scenes.map((s) => s.voiceSpeaker));
  const speakerConfigs = [];
  if (usedSpeakers.has('Narator')) {
    speakerConfigs.push({ speaker: 'Narator', voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Puck' } } });
  }
  for (const c of story.cast) {
    if (usedSpeakers.has(c.id)) {
      speakerConfigs.push({ speaker: c.id, voiceConfig: { prebuiltVoiceConfig: { voiceName: c.voiceName } } });
    }
  }

  const parts = story.scenes.map((s) => ({
    text: s.text,
    speech_metadata: { speaker: s.voiceSpeaker },
  }));

  const models = ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts'];
  let lastErr;

  // Attempt 1: Native Multi-Speaker (different voice for Narator + each character!)
  if (speakerConfigs.length >= 2) {
    for (const model of models) {
      try {
        const res = await fetch(`${GEMINI_BASE}${model}:generateContent?key=${geminiKey}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts }],
            generationConfig: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                multiSpeakerVoiceConfig: {
                  speakerVoiceConfigs: speakerConfigs,
                },
              },
            },
          }),
          signal: AbortSignal.timeout(120_000),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok) throw new Error(`Multi-TTS ${model} HTTP ${res.status}: ${data?.error?.message || 'unknown'}`);
        const part = data?.candidates?.[0]?.content?.parts?.find((p) => p?.inlineData?.data);
        if (!part) throw new Error(`Multi-TTS ${model} tidak mengembalikan audio.`);
        const rawBuf = Buffer.from(part.inlineData.data, 'base64');
        const mime = String(part.inlineData.mimeType || '');
        const wavBuf = mime.includes('wav') || rawBuf.subarray(0, 4).toString('ascii') === 'RIFF'
          ? rawBuf
          : pcmToWavBuffer(rawBuf, 24000, 1, 16);
        const wavPath = join(sandbox, 'voice.wav');
        await writeFile(wavPath, wavBuf);

        const { stdout } = await execFileAsync('ffprobe', [
          '-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', wavPath,
        ]);
        const duration = Math.max(12, Number.parseFloat(stdout.trim()) || 45);
        const envelope = extractAudioEnvelope(wavBuf, RENDER_FPS);
        console.log(`[tts] Multi-Speaker Google AI Voice (${model}, ${speakerConfigs.length} suara) sukses: ${duration.toFixed(1)}s`);
        return { wavPath, duration, model, multiSpeaker: true, envelope };
      } catch (err) {
        lastErr = err;
        console.warn(`[tts] Multi-speaker ${model} gagal:`, err instanceof Error ? err.message : String(err));
      }
    }
  }

  // Fallback: Single storyteller voice if multi-speaker hits a transient error
  const fullText = story.scenes.map((s) => s.text).join(' ... ');
  for (const model of models) {
    try {
      const res = await fetch(`${GEMINI_BASE}${model}:generateContent?key=${geminiKey}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: fullText }] }],
          generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Puck' } } },
          },
        }),
        signal: AbortSignal.timeout(120_000),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(`TTS ${model} HTTP ${res.status}: ${data?.error?.message || 'unknown'}`);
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
        '-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', wavPath,
      ]);
      const duration = Math.max(12, Number.parseFloat(stdout.trim()) || 45);
      const envelope = extractAudioEnvelope(wavBuf, RENDER_FPS);
      console.log(`[tts] Google AI Voice fallback (${model}, Puck) sukses: ${duration.toFixed(1)}s`);
      return { wavPath, duration, model, multiSpeaker: false, envelope };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('Google AI Voice TTS gagal.');
}

function buildStageHtml(story, timeline, totalDuration, audioEnvelope) {
  const payload = JSON.stringify({
    cast: story.cast,
    timeline,
    totalDuration,
    fps: RENDER_FPS,
    w: RENDER_W,
    h: RENDER_H,
    audioEnvelope,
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
const { w: W, h: H, fps: FPS, totalDuration, cast, timeline, audioEnvelope } = DATA;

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

function makeSkyTexture(topHex, midHex, botHex) {
  const c = document.createElement('canvas');
  c.width = 4;
  c.height = 512;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, 512);
  g.addColorStop(0, topHex);
  g.addColorStop(0.55, midHex);
  g.addColorStop(1, botHex);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 4, 512);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const skyOutdoor = makeSkyTexture('#38bdf8', '#bae6fd', '#fef3c7');
const skyIndoor = makeSkyTexture('#fef3c7', '#fffbeb', '#e2e8f0');
scene.background = skyOutdoor;

const camera = new THREE.PerspectiveCamera(34, W / H, 0.1, 80);

// Warm Pixar studio 3-point lighting
scene.add(new THREE.HemisphereLight('#fffaf0', '#d6b49c', 0.65));
const sun = new THREE.DirectionalLight('#fff7ed', 1.85);
sun.position.set(-4.5, 8.5, 6.5);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
sun.shadow.camera.left = -7;
sun.shadow.camera.right = 7;
sun.shadow.camera.top = 7;
sun.shadow.camera.bottom = -4;
sun.shadow.bias = -0.0005;
scene.add(sun);

const rim = new THREE.DirectionalLight('#bae6fd', 0.72);
rim.position.set(5.0, 4.5, -4.5);
scene.add(rim);

// =========================================================================
// 6 DISTINCT, DETAILED 3D INDONESIAN LOCATIONS (SWITCHED LIVE PER SCENE!)
// =========================================================================
const locations = {};
const clouds = [];
const trees = [];
const steamPuffs = [];

function box(w, h, d, color, roughness = 0.78, metalness = 0.0) {
  const m = new THREE.Mesh(
    new THREE.BoxGeometry(w, h, d),
    new THREE.MeshStandardMaterial({ color, roughness, metalness })
  );
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

function buildHouse(x, z, wallColor, roofColor, scale = 1.0) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  g.scale.setScalar(scale);

  const body = box(5.6, 3.5, 3.2, wallColor, 0.82);
  body.position.y = 1.75;
  g.add(body);

  const plinth = box(5.8, 0.35, 3.4, '#94a3b8', 0.88);
  plinth.position.y = 0.175;
  g.add(plinth);

  const roof = new THREE.Mesh(
    new THREE.ConeGeometry(4.55, 1.75, 4),
    new THREE.MeshStandardMaterial({ color: roofColor, roughness: 0.72 })
  );
  roof.rotation.y = Math.PI / 4;
  roof.position.y = 4.35;
  roof.castShadow = true;
  g.add(roof);

  const canopy = box(2.8, 0.14, 1.35, roofColor, 0.65);
  canopy.position.set(0, 2.55, 2.15);
  canopy.rotation.x = 0.14;
  g.add(canopy);

  for (const px of [-1.25, 1.25]) {
    const pil = new THREE.Mesh(
      new THREE.CylinderGeometry(0.085, 0.10, 2.5, 12),
      new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.6 })
    );
    pil.position.set(px, 1.25, 2.65);
    pil.castShadow = true;
    g.add(pil);
  }

  const doorFrame = box(1.18, 2.18, 0.14, '#ffffff', 0.55);
  doorFrame.position.set(0, 1.15, 1.62);
  g.add(doorFrame);
  const door = box(1.0, 2.02, 0.16, '#92400e', 0.65);
  door.position.set(0, 1.12, 1.64);
  g.add(door);
  const knob = new THREE.Mesh(
    new THREE.SphereGeometry(0.055, 10, 10),
    new THREE.MeshStandardMaterial({ color: '#facc15', roughness: 0.25, metalness: 0.7 })
  );
  knob.position.set(0.36, 1.06, 1.75);
  g.add(knob);
  const mat = box(0.95, 0.04, 0.55, '#dc2626', 0.9);
  mat.position.set(0, 0.03, 2.15);
  g.add(mat);

  for (const wx of [-1.85, 1.85]) {
    const frame = box(1.08, 1.08, 0.12, '#ffffff', 0.5);
    frame.position.set(wx, 1.88, 1.62);
    g.add(frame);
    const pane = new THREE.Mesh(
      new THREE.PlaneGeometry(0.88, 0.88),
      new THREE.MeshStandardMaterial({ color: '#7dd3fc', roughness: 0.15 })
    );
    pane.position.set(wx, 1.88, 1.69);
    g.add(pane);
  }
  return g;
}

function buildScooter(x, z, rotY) {
  const s = new THREE.Group();
  s.position.set(x, 0, z);
  s.rotation.y = rotY;
  const tireMat = new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.85 });
  for (const wx of [-0.46, 0.46]) {
    const tire = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.08, 10, 20), tireMat);
    tire.position.set(wx, 0.26, 0);
    s.add(tire);
  }
  const ch = box(0.95, 0.24, 0.36, '#ef4444', 0.35, 0.15);
  ch.position.set(-0.05, 0.44, 0);
  s.add(ch);
  const fs = box(0.22, 0.68, 0.38, '#ef4444', 0.35, 0.15);
  fs.position.set(0.36, 0.68, 0);
  fs.rotation.z = 0.2;
  s.add(fs);
  const seat = box(0.55, 0.14, 0.32, '#1e293b', 0.7);
  seat.position.set(-0.22, 0.64, 0);
  s.add(seat);
  const rbox = box(0.42, 0.36, 0.38, '#f97316', 0.55);
  rbox.position.set(-0.56, 0.86, 0);
  s.add(rbox);
  return s;
}

// 1. FRONT PORCH / KOMPLEK INDONESIA
{
  const g = new THREE.Group();
  const grass = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.MeshStandardMaterial({ color: '#4ade80', roughness: 0.92 }));
  grass.rotation.x = -Math.PI / 2;
  grass.position.y = -0.04;
  grass.receiveShadow = true;
  g.add(grass);

  const road = new THREE.Mesh(new THREE.PlaneGeometry(36, 3.6), new THREE.MeshStandardMaterial({ color: '#475569', roughness: 0.9 }));
  road.rotation.x = -Math.PI / 2;
  road.position.set(0, -0.02, 1.85);
  road.receiveShadow = true;
  g.add(road);

  const dashMat = new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.8 });
  for (let dx = -12; dx <= 12; dx += 2.2) {
    const dash = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 0.14), dashMat);
    dash.rotation.x = -Math.PI / 2;
    dash.position.set(dx, -0.01, 1.85);
    g.add(dash);
  }

  const sidewalk = box(28, 0.08, 3.4, '#e7e5e4', 0.85);
  sidewalk.position.set(0, -0.03, -0.35);
  g.add(sidewalk);

  g.add(buildHouse(0, -4.6, '#ffedd5', '#c2410c', 1.0));
  g.add(buildHouse(-6.5, -5.0, '#dcfce7', '#0f766e', 0.94));
  g.add(buildHouse(6.5, -5.0, '#fef9c3', '#b45309', 0.94));
  g.add(buildScooter(2.55, 0.85, -2.75));

  for (let fx = -7.2; fx <= 7.2; fx += 0.44) {
    if (Math.abs(fx) < 1.35) continue;
    const post = box(0.14, 0.92, 0.06, '#f8fafc', 0.65);
    post.position.set(fx, 0.46, -1.95);
    g.add(post);
  }

  const potColors = ['#f43f5e', '#facc15', '#ec4899', '#fb923c'];
  for (const [idx, px] of [-1.75, 1.75, -2.55, 2.55].entries()) {
    const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.13, 0.28, 12), new THREE.MeshStandardMaterial({ color: '#b45309', roughness: 0.8 }));
    pot.position.set(px, 0.14, -1.55);
    g.add(pot);
    const fl = new THREE.Mesh(new THREE.SphereGeometry(0.22, 12, 10), new THREE.MeshStandardMaterial({ color: potColors[idx % potColors.length], roughness: 0.7 }));
    fl.position.set(px, 0.36, -1.55);
    g.add(fl);
  }

  const trunkMat = new THREE.MeshStandardMaterial({ color: '#78350f', roughness: 0.9 });
  const leafMat = new THREE.MeshStandardMaterial({ color: '#22c55e', roughness: 0.8 });
  for (const [tx, tz] of [[-4.0, -2.4], [4.1, -2.3]]) {
    const tg = new THREE.Group();
    tg.position.set(tx, 0, tz);
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.24, 1.85, 12), trunkMat);
    trunk.position.y = 0.92;
    tg.add(trunk);
    const c1 = new THREE.Mesh(new THREE.SphereGeometry(1.1, 14, 12), leafMat);
    c1.position.set(0, 2.35, 0);
    tg.add(c1);
    g.add(tg);
    trees.push(tg);
  }

  const cloudMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.9 });
  for (const [cx, cy, cz, cs] of [[-5.0, 5.2, -10.5, 1.15], [3.5, 5.9, -12.0, 1.35], [-0.5, 6.4, -14.0, 0.95]]) {
    const cl = new THREE.Group();
    for (const [ox, oy, r] of [[0, 0, 0.65], [-0.55, -0.1, 0.48], [0.58, -0.08, 0.52]]) {
      const puff = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 10), cloudMat);
      puff.position.set(ox, oy, 0);
      cl.add(puff);
    }
    cl.position.set(cx, cy, cz);
    cl.scale.setScalar(cs);
    g.add(cl);
    clouds.push({ mesh: cl, baseX: cx, speed: 0.14 });
  }

  locations.front_porch = { group: g, indoor: false };
  scene.add(g);
}

// 2. LIVING ROOM (RUANG TAMU INDONESIA HANGAT!)
{
  const g = new THREE.Group();
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(18, 18), new THREE.MeshStandardMaterial({ color: '#d6b48c', roughness: 0.72 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  g.add(floor);

  const rug = box(3.8, 0.03, 2.6, '#fef3c7', 0.95);
  rug.position.set(0, 0.015, 0.15);
  g.add(rug);

  const backWall = box(14, 6.2, 0.25, '#fef9c3', 0.88);
  backWall.position.set(0, 3.1, -2.9);
  g.add(backWall);

  // Cozy 3D sofa + cushions behind characters
  const sofaBase = box(3.2, 0.55, 1.05, '#0d9488', 0.85);
  sofaBase.position.set(0, 0.35, -2.05);
  g.add(sofaBase);
  const sofaBack = box(3.2, 0.78, 0.26, '#0f766e', 0.85);
  sofaBack.position.set(0, 0.92, -2.45);
  g.add(sofaBack);
  for (const ax of [-1.52, 1.52]) {
    const arm = box(0.24, 0.72, 1.05, '#0f766e', 0.85);
    arm.position.set(ax, 0.55, -2.05);
    g.add(arm);
  }
  for (const [cx, col] of [[-0.85, '#facc15'], [0.85, '#fb7185']]) {
    const cush = box(0.48, 0.42, 0.18, col, 0.9);
    cush.position.set(cx, 0.82, -2.22);
    cush.rotation.z = cx > 0 ? -0.15 : 0.15;
    g.add(cush);
  }

  // Wall framed painting + sunny window on side
  const frame = box(1.5, 1.05, 0.08, '#78350f', 0.6);
  frame.position.set(0, 2.35, -2.74);
  g.add(frame);
  const art = box(1.3, 0.85, 0.09, '#38bdf8', 0.5);
  art.position.set(0, 2.35, -2.72);
  g.add(art);

  const winFrame = box(1.4, 1.6, 0.1, '#ffffff', 0.5);
  winFrame.position.set(-2.5, 2.2, -2.74);
  g.add(winFrame);
  const winPane = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 1.4), new THREE.MeshStandardMaterial({ color: '#bae6fd', emissive: '#7dd3fc', emissiveIntensity: 0.4 }));
  winPane.position.set(-2.5, 2.2, -2.67);
  g.add(winPane);

  // Potted indoor plant
  const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.18, 0.40, 14), new THREE.MeshStandardMaterial({ color: '#d97706', roughness: 0.75 }));
  pot.position.set(2.35, 0.20, -2.1);
  g.add(pot);
  const leaf = new THREE.Mesh(new THREE.SphereGeometry(0.46, 14, 12), new THREE.MeshStandardMaterial({ color: '#16a34a', roughness: 0.8 }));
  leaf.position.set(2.35, 0.78, -2.1);
  g.add(leaf);

  g.visible = false;
  locations.living_room = { group: g, indoor: true };
  scene.add(g);
}

// 3. KITCHEN (DAPUR RUMAH INDONESIA: KOMPOR + PANCI BERUAP + KULKAS!)
{
  const g = new THREE.Group();
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(18, 18), new THREE.MeshStandardMaterial({ color: '#f1f5f9', roughness: 0.6 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  g.add(floor);

  const wall = box(14, 6.2, 0.25, '#ecfdf5', 0.85);
  wall.position.set(0, 3.1, -2.8);
  g.add(wall);

  // Kitchen counter + stove + steaming pot
  const counter = box(3.6, 0.92, 0.95, '#ffffff', 0.6);
  counter.position.set(-0.5, 0.46, -2.1);
  g.add(counter);
  const counterTop = box(3.7, 0.08, 1.0, '#64748b', 0.4);
  counterTop.position.set(-0.5, 0.95, -2.1);
  g.add(counterTop);

  // Gas stove + flame glow + cooking pot
  const stove = box(0.95, 0.12, 0.62, '#1e293b', 0.4, 0.3);
  stove.position.set(0.2, 1.05, -2.05);
  g.add(stove);
  const flame = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.03, 8, 16), new THREE.MeshStandardMaterial({ color: '#38bdf8', emissive: '#0ea5e9', emissiveIntensity: 0.9 }));
  flame.rotation.x = Math.PI / 2;
  flame.position.set(0.2, 1.13, -2.05);
  g.add(flame);
  const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.20, 0.18, 0.22, 16), new THREE.MeshStandardMaterial({ color: '#ef4444', roughness: 0.35, metalness: 0.2 }));
  pot.position.set(0.2, 1.24, -2.05);
  g.add(pot);

  // Rising steam puffs above pot!
  const steamMat = new THREE.MeshStandardMaterial({ color: '#ffffff', transparent: true, opacity: 0.72, roughness: 0.9 });
  for (let i = 0; i < 3; i++) {
    const sf = new THREE.Mesh(new THREE.SphereGeometry(0.11 + i * 0.03, 10, 10), steamMat);
    sf.position.set(0.2 + (i - 1) * 0.06, 1.55 + i * 0.25, -2.05);
    g.add(sf);
    steamPuffs.push({ mesh: sf, phase: i * 2.1 });
  }

  // Tall 2-door Fridge on right
  const fridge = box(1.1, 2.35, 0.95, '#e2e8f0', 0.35, 0.15);
  fridge.position.set(2.15, 1.175, -2.05);
  g.add(fridge);
  const fridgeLine = box(1.12, 0.03, 0.97, '#94a3b8', 0.5);
  fridgeLine.position.set(2.15, 1.55, -2.05);
  g.add(fridgeLine);

  // Hanging wall cabinets
  const cab = box(3.2, 0.78, 0.45, '#0d9488', 0.65);
  cab.position.set(-0.5, 2.48, -2.42);
  g.add(cab);

  g.visible = false;
  locations.kitchen = { group: g, indoor: true };
  scene.add(g);
}

// 4. STREET WARUNG / CAFE
{
  const g = new THREE.Group();
  const road = new THREE.Mesh(new THREE.PlaneGeometry(36, 18), new THREE.MeshStandardMaterial({ color: '#cbd5e1', roughness: 0.88 }));
  road.rotation.x = -Math.PI / 2;
  road.receiveShadow = true;
  g.add(road);

  const warungBack = box(5.4, 3.2, 2.2, '#fef3c7', 0.82);
  warungBack.position.set(0, 1.6, -3.4);
  g.add(warungBack);

  // Red & white striped warung awning!
  for (let i = -5; i <= 5; i++) {
    const stripe = box(0.52, 0.12, 1.6, i % 2 === 0 ? '#ef4444' : '#ffffff', 0.65);
    stripe.position.set(i * 0.52, 2.85, -1.85);
    stripe.rotation.x = 0.28;
    g.add(stripe);
  }
  // Wooden serving counter & glass etalase
  const counter = box(3.8, 1.05, 0.85, '#b45309', 0.72);
  counter.position.set(0, 0.525, -2.0);
  g.add(counter);
  const etalase = new THREE.Mesh(
    new THREE.BoxGeometry(1.4, 0.75, 0.65),
    new THREE.MeshStandardMaterial({ color: '#e0f2fe', transparent: true, opacity: 0.55, roughness: 0.15 })
  );
  etalase.position.set(0.85, 1.42, -1.95);
  g.add(etalase);

  g.visible = false;
  locations.street_warung = { group: g, indoor: false };
  scene.add(g);
}

// 5. OFFICE (KANTOR MODERN CERAH)
{
  const g = new THREE.Group();
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(20, 20), new THREE.MeshStandardMaterial({ color: '#e2e8f0', roughness: 0.6 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  g.add(floor);
  const wall = box(16, 6.5, 0.25, '#f8fafc', 0.85);
  wall.position.set(0, 3.25, -3.2);
  g.add(wall);
  const winFrame = box(4.6, 2.2, 0.12, '#334155', 0.4);
  winFrame.position.set(0, 2.65, -3.05);
  g.add(winFrame);
  const winGlass = new THREE.Mesh(new THREE.PlaneGeometry(4.3, 1.9), new THREE.MeshStandardMaterial({ color: '#7dd3fc', emissive: '#38bdf8', emissiveIntensity: 0.35 }));
  winGlass.position.set(0, 2.65, -2.98);
  g.add(winGlass);
  const desk = box(2.8, 0.12, 1.0, '#b45309', 0.65);
  desk.position.set(0, 0.82, -1.95);
  g.add(desk);
  const mon = box(0.95, 0.58, 0.06, '#0f172a', 0.3);
  mon.position.set(0, 1.25, -2.1);
  g.add(mon);
  const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.86, 0.48), new THREE.MeshStandardMaterial({ color: '#38bdf8', emissive: '#0ea5e9', emissiveIntensity: 0.45 }));
  scr.position.set(0, 1.25, -2.06);
  g.add(scr);

  g.visible = false;
  locations.office = { group: g, indoor: true };
  scene.add(g);
}

// 6. BEDROOM / KOSAN
{
  const g = new THREE.Group();
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(18, 18), new THREE.MeshStandardMaterial({ color: '#e7d4bd', roughness: 0.78 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  g.add(floor);
  const wall = box(14, 6.2, 0.25, '#e0f2fe', 0.88);
  wall.position.set(0, 3.1, -2.9);
  g.add(wall);
  // Cozy bed + blanket + pillow
  const bed = box(2.4, 0.52, 1.5, '#f8fafc', 0.85);
  bed.position.set(-0.9, 0.26, -1.95);
  g.add(bed);
  const blanket = box(1.75, 0.55, 1.54, '#3b82f6', 0.9);
  blanket.position.set(-0.55, 0.28, -1.95);
  g.add(blanket);
  const pillow = box(0.52, 0.22, 0.72, '#fef08a', 0.9);
  pillow.position.set(-1.75, 0.62, -1.95);
  g.add(pillow);
  // Wardrobe on right
  const ward = box(1.3, 2.4, 0.8, '#92400e', 0.7);
  ward.position.set(2.0, 1.2, -2.25);
  g.add(ward);

  g.visible = false;
  locations.bedroom = { group: g, indoor: true };
  scene.add(g);
}

// =========================================================================
// SPAWN MODULAR CAST + PARENTED HAND PROPS (NEVER FLOATING ON STOMACH!)
// =========================================================================
const chars = {};

function createCharacterProps(rig) {
  const props = {};

  // 1. Cardboard COD Package (parented to bodyGroup right between bent hold_box arms!)
  const pkg = new THREE.Group();
  const b = box(0.38, 0.28, 0.30, '#d97706', 0.82);
  const tape = box(0.39, 0.055, 0.08, '#fef3c7', 0.55);
  tape.position.y = 0.12;
  pkg.add(b, tape);
  pkg.position.set(0, 0.62, 0.44);
  pkg.visible = false;
  rig.bodyGroup.add(pkg);
  props.package = pkg;

  // 2. Smartphone (parented directly to rightArm.hand!)
  const phone = new THREE.Group();
  const phBody = box(0.11, 0.20, 0.018, '#0f172a', 0.25, 0.3);
  const phScr = new THREE.Mesh(
    new THREE.PlaneGeometry(0.09, 0.17),
    new THREE.MeshStandardMaterial({ color: '#38bdf8', emissive: '#0ea5e9', emissiveIntensity: 0.7 })
  );
  phScr.position.z = 0.011;
  phone.add(phBody, phScr);
  phone.position.set(-0.02, -0.09, 0.06);
  phone.rotation.x = -0.35;
  phone.visible = false;
  rig.rightArm.hand.add(phone);
  props.phone = phone;

  // 3. Coffee cup (parented to rightArm.hand)
  const coffee = new THREE.Group();
  const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.055, 0.17, 14), new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.4 }));
  const slv = new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.064, 0.06, 14), new THREE.MeshStandardMaterial({ color: '#92400e', roughness: 0.8 }));
  coffee.add(cup, slv);
  coffee.position.set(0, -0.09, 0.07);
  coffee.visible = false;
  rig.rightArm.hand.add(coffee);
  props.coffee = coffee;

  // 4. Frying pan / spatula (parented to rightArm.hand)
  const pan = new THREE.Group();
  const handle = box(0.04, 0.28, 0.03, '#1e293b', 0.5);
  handle.position.y = -0.14;
  const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.16, 0.06, 16), new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.35, metalness: 0.5 }));
  bowl.position.set(0, -0.34, 0);
  bowl.rotation.x = Math.PI / 2;
  pan.add(handle, bowl);
  pan.position.set(0, -0.06, 0.05);
  pan.visible = false;
  rig.rightArm.hand.add(pan);
  props.pan = pan;

  // 5. Cash bills (Rp 100rb pink-red Indonesian banknotes!)
  const money = new THREE.Group();
  const bill = box(0.16, 0.08, 0.015, '#fb7185', 0.7);
  money.add(bill);
  money.position.set(0, -0.09, 0.06);
  money.visible = false;
  rig.rightArm.hand.add(money);
  props.money = money;

  // 6. Broom (Sapu ijuk Indonesia!)
  const broom = new THREE.Group();
  const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 1.15, 10), new THREE.MeshStandardMaterial({ color: '#b45309', roughness: 0.8 }));
  const bristle = box(0.28, 0.22, 0.08, '#1e293b', 0.95);
  bristle.position.y = -0.62;
  broom.add(stick, bristle);
  broom.position.set(0, -0.05, 0.06);
  broom.visible = false;
  rig.rightArm.hand.add(broom);
  props.broom = broom;

  return props;
}

cast.forEach((c, idx) => {
  const rig = createPixarCharacter(THREE, c);
  const props = createCharacterProps(rig);
  scene.add(rig.root);
  chars[c.id] = { rig, props, meta: c, idx };
});

function getSceneAt(t) {
  for (let i = 0; i < timeline.length; i++) {
    if (t >= timeline[i].start && t < timeline[i].end) return { sc: timeline[i], idx: i };
  }
  return { sc: timeline[timeline.length - 1], idx: timeline.length - 1 };
}

function updateFrame(t, frameIdx) {
  // Ambient living world
  for (const c of clouds) c.mesh.position.x = c.baseX + t * c.speed;
  for (let i = 0; i < trees.length; i++) trees[i].rotation.z = Math.sin(t * 1.4 + i) * 0.025;
  for (const sf of steamPuffs) {
    const cyc = ((t * 0.9 + sf.phase) % 1.0);
    sf.mesh.position.y = 1.42 + cyc * 0.65;
    sf.mesh.scale.setScalar(0.6 + cyc * 0.9);
  }

  const { sc } = getSceneAt(t);
  const localT = Math.max(0, t - sc.start);
  const p = Math.min(1, localT / Math.max(0.1, sc.duration));
  const loud = audioEnvelope[Math.min(audioEnvelope.length - 1, frameIdx)] || 0;

  // Switch active 3D Location!
  const locKey = locations[sc.location] ? sc.location : 'front_porch';
  for (const [k, v] of Object.entries(locations)) {
    v.group.visible = k === locKey;
  }
  scene.background = locations[locKey].indoor ? skyIndoor : skyOutdoor;

  // Hide all characters first, then place ONLY sc.presentIds cleanly!
  for (const entry of Object.values(chars)) {
    entry.rig.root.visible = false;
    for (const pm of Object.values(entry.props)) pm.visible = false;
  }

  const present = sc.presentIds.map((id) => chars[id]).filter(Boolean);
  const speaker = chars[sc.speakerId] || present[0];
  const listener = present.find((e) => e.meta.id !== speaker.meta.id) || null;
  const isTwo = present.length >= 2 && listener !== null;
  const isDialogue = sc.voiceSpeaker === speaker.meta.id;

  // Natural movie blocking: solo centered OR 2 characters FACE-TO-FACE!
  const placed = new Map();
  if (!isTwo) {
    placed.set(speaker.meta.id, { x: 0.0, z: 0.15, rotY: 0.12 });
  } else {
    // Speaker on left or right consistently based on cast index so cuts never flip-flop awkwardly (180-degree rule!)
    const leftEntry = speaker.idx <= listener.idx ? speaker : listener;
    const rightEntry = leftEntry === speaker ? listener : speaker;
    placed.set(leftEntry.meta.id, { x: -0.70, z: 0.15, rotY: 1.02 });
    placed.set(rightEntry.meta.id, { x: 0.70, z: 0.15, rotY: -1.02 });
  }

  for (const entry of present) {
    entry.rig.root.visible = true;
    const isSp = entry.meta.id === speaker.meta.id;
    const slot = placed.get(entry.meta.id);
    let posX = slot.x;
    let posZ = slot.z;
    let posY = 0;
    let rotY = slot.rotY;
    let walkSpeed = 0;
    let armPose = isSp ? 'explain' : 'idle';
    let bodyLean = 0;
    let headShake = false;
    let headNod = false;
    let emotionIcon = 'none';
    let expr = isSp ? sc.expression : 'happy';

    // Exact audio-driven lip-sync! Speaker moves mouth ONLY when speaking dialogue (or expressive narration reaction)
    const talkAmp = isSp && (isDialogue || sc.action === 'argue_point' || sc.action === 'explain_chat') ? loud : 0;

    if (sc.action === 'walk_in' && isSp) {
      const ease = 1 - Math.pow(1 - Math.min(1, p * 1.25), 2);
      posX = slot.x - 1.9 * (1 - ease);
      rotY = p < 0.78 ? 1.32 : slot.rotY;
      walkSpeed = p < 0.80 ? 1.4 : 0;
      armPose = sc.prop === 'package' ? 'hold_box' : sc.prop !== 'none' ? 'hold_item' : p >= 0.80 ? 'wave' : 'idle';
    } else if (sc.action === 'check_phone' && isSp) {
      armPose = 'check_phone';
      expr = sc.expression;
      emotionIcon = sc.expression === 'shock' ? 'exclamation' : 'none';
    } else if (sc.action === 'cooking' && isSp) {
      armPose = 'hold_item';
      headNod = true;
      posZ = -0.35;
    } else if (sc.action === 'handover') {
      if (isSp) {
        armPose = sc.prop === 'package' ? 'hold_box' : sc.prop !== 'none' ? 'hold_item' : 'explain';
        headNod = true;
      } else {
        armPose = 'explain';
        emotionIcon = 'question';
      }
    } else if (sc.action === 'shock_recoil') {
      if (isSp) {
        posY = Math.sin(Math.min(1, p * 2.4) * Math.PI) * 0.16;
        bodyLean = -0.20;
        armPose = 'hands_up';
        expr = 'shock';
        emotionIcon = 'exclamation';
      } else {
        armPose = 'akimbo';
        expr = 'shock';
      }
    } else if (sc.action === 'argue_point') {
      if (isSp) {
        bodyLean = 0.14;
        armPose = 'point';
        headShake = true;
        expr = 'annoyed';
        emotionIcon = 'angry';
      } else {
        armPose = 'akimbo';
        expr = 'annoyed';
        emotionIcon = p > 0.45 ? 'question' : 'none';
      }
    } else if (sc.action === 'celebrate') {
      if (isSp) {
        posY = Math.abs(Math.sin(t * 7.0)) * 0.14;
        armPose = 'hands_up';
        expr = 'happy';
        emotionIcon = 'exclamation';
      } else {
        armPose = 'wave';
      }
    } else if (sc.action === 'run_away') {
      if (isSp) {
        const dir = slot.x >= 0 ? 1 : -1;
        posX = slot.x + dir * p * 3.1;
        posZ = slot.z + 0.45;
        rotY = dir > 0 ? 1.48 : -1.48;
        walkSpeed = 2.2;
        armPose = sc.prop === 'package' ? 'hold_box' : 'idle';
        expr = 'shock';
        emotionIcon = 'exclamation';
      } else {
        armPose = 'hands_up';
        expr = 'shock';
        emotionIcon = 'question';
      }
    } else {
      // 'explain_chat'
      if (isSp) {
        armPose = sc.prop === 'package' ? 'hold_box' : sc.prop !== 'none' ? 'hold_item' : 'explain';
        headNod = true;
      } else {
        armPose = 'akimbo';
        headNod = p > 0.5;
      }
    }

    // If closeup_speaker, keep listener slightly outside frame so NEVER half-cropped!
    if (sc.shotType === 'closeup_speaker' && !isSp) {
      entry.rig.root.visible = false;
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
      t: t + entry.idx * 1.1,
    });

    // Attach requested prop strictly to the speaker!
    if (isSp && sc.prop !== 'none' && entry.props[sc.prop]) {
      entry.props[sc.prop].visible = true;
    }
  }

  // =========================================================================
  // TRUE CINEMATIC 9:16 CAMERA FRAMING (ZERO HALF-CROPPED FACES!)
  // =========================================================================
  const spPos = speaker.rig.root.position;
  let camPos, lookAt;

  if (!isTwo || sc.shotType === 'solo_medium') {
    camPos = new THREE.Vector3(spPos.x * 0.6 + (p - 0.5) * 0.35, 1.85, 4.75 - p * 0.35);
    lookAt = new THREE.Vector3(spPos.x * 0.85, 1.62, spPos.z);
  } else if (sc.shotType === 'closeup_speaker') {
    // Clean centered expressive closeup on ONLY the speaker!
    const sideSign = spPos.x >= 0 ? -1 : 1;
    camPos = new THREE.Vector3(spPos.x + sideSign * 0.55, 2.02, 3.35 - p * 0.25);
    lookAt = new THREE.Vector3(spPos.x, 1.88, spPos.z);
  } else if (sc.shotType === 'ots_speaker' && listener) {
    // Classic movie Over-The-Shoulder angle looking across listener onto speaker!
    const lstPos = listener.rig.root.position;
    const outX = lstPos.x >= 0 ? lstPos.x + 0.55 : lstPos.x - 0.55;
    camPos = new THREE.Vector3(outX, 2.06, 2.95 - p * 0.20);
    lookAt = new THREE.Vector3(spPos.x * 0.85, 1.84, spPos.z);
  } else if (sc.shotType === 'wide_establishing') {
    camPos = new THREE.Vector3(Math.sin(p * 1.1) * 0.45, 1.95, 6.75 - p * 0.35);
    lookAt = new THREE.Vector3(0, 1.48, -0.3);
  } else {
    // 'two_shot_faceoff' — full crisp head-to-toe face-to-face shot with generous margins!
    camPos = new THREE.Vector3((p - 0.5) * 0.28, 1.88, 6.85 - p * 0.25);
    lookAt = new THREE.Vector3(0, 1.54, 0.10);
  }

  camera.position.copy(camPos);
  camera.lookAt(lookAt);
}

const totalFrames = Math.max(1, Math.ceil(totalDuration * FPS));
for (let f = 0; f < totalFrames; f++) {
  const t = f / FPS;
  updateFrame(t, f);
  renderer.render(scene, camera);
  const blob = await new Promise((res) => renderer.domElement.toBlob(res, 'image/jpeg', 0.88));
  const buf = await blob.arrayBuffer();
  await fetch('/frame?i=' + f, { method: 'POST', body: buf });
}
await fetch('/done', { method: 'POST' });
</script>
</body>
</html>`;
}

function buildViralSubtitlesAss(timeline, cast) {
  const nameById = Object.fromEntries(cast.map((c) => [c.id, c.name]));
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
    'Style: Viral,DejaVu Sans,42,&H0000F2FF,&H00FFFFFF,&H00120A05,&H80000000,-1,0,0,0,100,100,0,0,1,4,2,2,38,38,165,1',
    'Style: SpeakerTag,DejaVu Sans,30,&H00FFFFFF,&H00FFFFFF,&H00120A05,&H90000000,-1,0,0,0,100,100,0,0,1,3,1,2,38,38,245,1',
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];

  for (const sc of timeline) {
    const speakerLabel = sc.voiceSpeaker !== 'Narator' ? nameById[sc.voiceSpeaker] || sc.voiceSpeaker : null;
    if (speakerLabel) {
      lines.push(`Dialogue: 1,${fmt(sc.start)},${fmt(sc.end)},SpeakerTag,,0,0,0,,{\\c&H0066FF&}${speakerLabel}:`);
    }
    const words = sc.text.split(/\s+/).filter(Boolean);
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
  let lastErr;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const form = new FormData();
      form.append('chat_id', String(chatId));
      form.append('caption', caption);
      form.append('supports_streaming', 'true');
      form.append('video', new Blob([bytes], { type: 'video/mp4' }), 'anshel-3d-episode.mp4');

      const res = await fetch(`https://api.telegram.org/bot${token}/sendVideo`, {
        method: 'POST',
        body: form,
        signal: AbortSignal.timeout(120_000),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        throw new Error(`Telegram sendVideo gagal: ${data?.description || res.status}`);
      }
      return data.result.message_id;
    } catch (err) {
      lastErr = err;
      console.warn(`[telegram] sendVideo attempt ${attempt} gagal:`, err instanceof Error ? err.message : String(err));
      if (attempt < 3) await new Promise((r) => setTimeout(r, attempt * 2500));
    }
  }
  throw lastErr || new Error('Telegram sendVideo gagal setelah 3 percobaan.');
}

const sandbox = await mkdtemp(join(tmpdir(), 'anshel-threejs-ep-'));
const framesDir = join(sandbox, 'frames');
await mkdir(framesDir, { recursive: true });

try {
  console.log(`[1/4] Menulis skrip episode 9-adegan (~60 dtk) untuk topik: "${topic}"...`);
  const story = await generateEpisodeScript(topic);
  const locsUsed = Array.from(new Set(story.scenes.map((s) => s.location))).join(', ');
  console.log(
    `[1/4] Judul: "${story.title}" | Lokasi: [${locsUsed}] | Cast: ${story.cast.map((c) => `${c.name}(${c.voiceName})`).join(', ')}`
  );

  console.log('[2/4] Mensintesis dubbing Multi-Speaker Google AI Voice (gemini-3.8-flash-tts)...');
  const tts = await synthesizeMultiSpeakerVoice(story, sandbox);

  // Align each scene's start/end accurately to actual spoken text length
  const weights = story.scenes.map((s) => Math.max(15, s.text.length));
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
  const stageHtml = buildStageHtml(story, timeline, totalDuration, tts.envelope);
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
  }, 420_000);

  await donePromise;
  clearTimeout(renderTimeout);
  chromeProc.kill('SIGKILL');
  server.close();

  if (frameCount < 24) {
    throw new Error(`Render Three.js gagal, hanya menghasilkan ${frameCount} frame.`);
  }
  console.log(`[3/4] Render 3D selesai: ${frameCount} frame!`);

  // Save sample frames across the episode for visual QA
  for (let s = 0; s < timeline.length; s++) {
    const midSec = timeline[s].start + timeline[s].duration * 0.5;
    const midFrame = Math.min(frameCount - 1, Math.max(0, Math.floor(midSec * RENDER_FPS)));
    const fPath = join(framesDir, `frame_${String(midFrame).padStart(5, '0')}.jpg`);
    if (existsSync(fPath)) await writeFile(join(outDir, `preview-frame-${s}.jpg`), await readFile(fPath));
  }

  console.log('[4/4] Menggabungkan video Three.js + Multi-Speaker Google AI Voice + musik latar + subtitle viral...');
  const mixedAudio = join(sandbox, 'mixed.aac');
  const bgExpr =
    '0.020*sin(2*PI*261.63*t)*pow(0.5+0.5*sin(2*PI*1.2*t),2)+0.014*sin(2*PI*329.63*t)+0.011*sin(2*PI*392*t)';
  await execFileAsync('ffmpeg', [
    '-v', 'error', '-y',
    '-i', tts.wavPath,
    '-f', 'lavfi', '-t', totalDuration.toFixed(2),
    '-i', `aevalsrc='${bgExpr}':s=44100`,
    '-filter_complex', '[0:a]volume=1.28[v];[1:a]lowpass=f=800,volume=0.18[bg];[v][bg]amix=inputs=2:duration=first:dropout_transition=2[out]',
    '-map', '[out]', '-c:a', 'aac', '-b:a', '160k',
    mixedAudio,
  ]);

  const assPath = join(sandbox, 'subtitles.ass');
  await writeFile(assPath, buildViralSubtitlesAss(timeline, story.cast));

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
    locations: Array.from(new Set(story.scenes.map((s) => s.location))),
    cast: story.cast.map((c) => `${c.name} (${c.voiceName})`),
    multiSpeaker: tts.multiSpeaker,
    engine: 'Three.js Multi-Location Episode Studio + Multi-Speaker Google AI Voice',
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
      `🎬 Episode Animasi 3D Three.js (Multi-Lokasi + Multi-Suara Google AI Voice) beres, Bos! (${metadata.durationSeconds} dtk)\nTopik: ${topic}`
    );

    const hanaText = [
      `Halo Bos Dika! Episode animasi 3D Three.js (${metadata.durationSeconds} dtk) dari Galih udah siap nih (ID: ${releaseId}).`,
      '',
      `📌 Usulan Judul:`,
      metadata.title,
      '',
      `📝 Caption:`,
      metadata.caption,
      '',
      `Gimana Bos, udah cocok buat langsung Hana rilis ke sosmed, atau mau ganti judul dulu?`,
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
    console.log('[4/4] Episode Three.js terkirim oleh Galih & approval card terkirim oleh Hana!');
  }
} finally {
  await rm(sandbox, { recursive: true, force: true });
}
