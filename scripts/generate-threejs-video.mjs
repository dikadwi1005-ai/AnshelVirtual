import { execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { fetchTechBrief } from './tech-news-story.mjs';
import { requestStoryJson, storySchema } from './tech-story-json.mjs';
import { configuredOfficeBots, sendOfficeBotMessage } from '../server/telegram-office.ts';

const execFileAsync = promisify(execFile);
const env = process.env;
const geminiKey = String(env.GEMINI_API_KEY || '').trim();
if (!geminiKey) throw new Error('GEMINI_API_KEY wajib diisi.');

const manualTopic = String(process.argv[2] || env.VIDEO_TOPIC || '').trim();
const autoTopic = !manualTopic || /^(?:berita\s+)?(?:teknologi|tech|technology)\s+(?:terbaru|terkini|latest)(?:\s+(?:hari ini|sekarang))?$/i.test(manualTopic);
const newsBrief = autoTopic ? await fetchTechBrief() : null;
const topic = newsBrief?.title || manualTopic;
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

async function generateViralStory(videoTopic, brief = null) {
  let prompt = [
    'Kamu adalah penulis & sutradara YouTube Shorts animasi viral 2D-in-3D Indonesia bergaya @kisah.seatap & Rick Clips (durasi ~50-60 detik, cepat, lucu, menyentuh, penuh plot twist).',
    `Topik cerita: "${videoTopic}".`,
    '',
    'ATURAN KETAT:',
    '1. Buat TEPAT 3 karakter (`cast`) yang relevan dengan cerita:',
    '   - `id` (huruf kecil tanpa spasi, misal "ibu", "bapak", "adek")',
    '   - `name` (nama panggilan pendek)',
    '   - `gender`: "male" atau "female"',
    '   - `voiceName`: pilih suara Google AI yang cocok & berbeda: "Charon" (bapak/pria dewasa), "Fenrir" (cowok muda), "Kore" (cewek ceria/ibu), "Aoede" (cewek hangat)',
    '   - `hairStyle`: "comma_hair", "modern_quiff", "bapak_part", "short_neat" (male) atau "long_wave", "bob_cut", "high_ponytail", "bun", "hijab_modern" (female)',
    '   - `bodyBuild`: "slim", "average", "chubby", atau "kid"',
    '   - `skinHex`, `outfitHex`, `outfitAccent`, `pantsHex`, `hairHex`: warna hex 6 digit yang cerah & kontras',
    '   - `outfitPattern`: "jacket", "blazer", "hoodie", "floral", "batik", "striped", atau "solid"',
    '   - `hijabHex`: warna hex jika `hairStyle === "hijab_modern"`, selain itu null',
    '   - `glasses`: boolean, `mustache`: boolean (khusus bapak-bapak), `capHex`: hex atau null',
    '',
    '2. Buat TEPAT 9 adegan (`scenes`) yang CEPAT, SERU, NYAMBUNG, berdurasi ~50-60 detik total:',
    '   - Adegan 1: Hook tajam langsung masuk kejadian (tanpa basa-basi halo guys!).',
    '   - Adegan 2-3: Setup kocak + reaksi karakter pertama & kedua di lokasi berbeda.',
    '   - Adegan 4-5: Dialog langsung antar karakter (bikin lucu & relatable!).',
    '   - Adegan 6: Momen penasaran / kejanggalan ("Nah tapi anehnya...").',
    '   - Adegan 7: Klimaks / Plot Twist dengan pencahayaan dramatis (`mood: "golden"` atau `"night"`!).',
    '   - Adegan 8: Reaksi kaget / haru setelah terbongkar.',
    '   - Adegan 9: Punchline penutup pendek + pertanyaan ke penonton.',
    '',
    '3. Setiap adegan WAJIB punya:',
    '   - `zone`: pilih zona 3D yang cocok dengan cerita: "street_front" (jalan komplek & teras rumah), "warung" (warung tenda pinggir jalan), "porch" (teras rumah dekat pintu & kursi), "kitchen" (dapur rumah dengan kompor), "living_room" (ruang tamu sofa & TV).',
    '   - `mood`: "day" (siang cerah), "golden" (sore dramatis), atau "night" (malam biru berlampu hangat untuk momen plot twist/rahasia!).',
    '   - `presentIds`: array 1 atau 2 `id` dari `cast` yang ada di adegan ini.',
    '   - `speakerId`: `id` karakter utama di adegan ini (WAJIB ada di `presentIds`).',
    '   - `voiceSpeaker`: "Narator" untuk narasi, ATAU `id` karakter untuk dialog langsung! Campur narasi (~5 adegan) & dialog langsung (~4 adegan).',
    '   - `text`: kalimat bahasa Indonesia lisan SUPER NATURAL & santai (13-18 kata per adegan, tanpa label nama atau tanda kurung aksi).',
    '   - `shot`: "wide_glide", "medium_two", "closeup_focus", atau "dutch_drama".',
    '   - `pose`: "idle", "walk", "run", "point", "cheer", "hands_up", "akimbo", "explain", "phone", "coffee", "package", "money", "broom", "pan", atau "wave".',
    '   - `expr`: "neutral", "happy", "grin", "shocked", "wow", "angry", "smug", "suspicious", "worried", atau "embarrassed".',
    '   - `prop`: "none", "phone", "coffee", "package", "money", "broom", "pan", atau "paper".',
    '   - `fx`: "none", "question", "exclamation", "bulb", "spark", atau "money_rain".',
    '   - `flash`: boolean (true HANYA pada 1-2 momen klimaks/plot twist!).',
    '',
    '4. Balas HANYA JSON valid:',
    '{"title":"Judul viral maks 65 karakter","caption":"Caption seru + ajakan komen + 4 hashtag (#ceritakeluarga #animasi #kartun #shorts)","cast":[...],"scenes":[...]}',
  ].join('\n');

  if (brief) {
    prompt = prompt.concat([
      'FORMAT BARU: Buat explainer berita teknologi berbahasa Indonesia. Dua presenter dan satu ilustrator boleh menjadi karakter fiktif. Gunakan dialog informatif, visualisasi perangkat dan dampak bagi pengguna.',
      'Utamakan fakta dari sumber berikut. Jangan mengarang angka, kutipan, tanggal, ketersediaan, atau klaim. Bedakan pengumuman dan rumor. Hindari topik keamanan siber.',
      'Judul sumber: ' + brief.title,
      'Ringkasan sumber: ' + brief.summary,
      'Tanggal publikasi: ' + new Date(brief.published).toISOString(),
      'Sumber: ' + brief.url,
      'Gunakan struktur 9 adegan dan format JSON di atas. Awali dengan pertanyaan menarik, jelaskan apa yang baru, cara kerja tingkat umum, dampak dan keterbatasan. Cantumkan nama sumber dalam narasi. Hindari plot twist fiktif.',
      'Zona visual tetap mengikuti enum yang tersedia. Semua zona divisualkan sebagai area berbeda di taman teknologi.',
    ]);
  }

  if (!brief) {
    prompt = prompt.concat([
      'FORMAT BARU: Buat explainer teknologi berbahasa Indonesia untuk topik yang diberikan. Gunakan presenter, dialog informatif, dan visualisasi perangkat.',
      'Jangan mengarang berita, angka, kutipan, tanggal, atau ketersediaan. Jika fakta terbaru tidak tersedia, jelaskan konsep umum. Hindari topik keamanan siber.',
      'Pertahankan format JSON dan struktur 9 adegan. Semua zona divisualkan sebagai area berbeda di taman teknologi.',
    ]);
  }

  const parsed = await requestStoryJson((attempt) =>
    geminiPost(['gemini-3.5-flash-lite', 'gemini-3.7-flash', 'gemini-3.6-flash', 'gemini-2.5-flash-lite'], {
      contents: [{ parts: [{ text: prompt + (attempt > 1 ? '\nPastikan JSON lengkap dan ringkas sesuai skema.' : '') }] }],
      generationConfig: {
        temperature: attempt === 1 ? 0.75 : 0.4,
        maxOutputTokens: 8192,
        responseMimeType: 'application/json',
        responseSchema: storySchema,
      },
    }), extractText);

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
      skinHex: /^#[0-9a-fA-F]{6}$/.test(String(c.skinHex || '')) ? c.skinHex : '#f5d2b5',
      outfitHex: /^#[0-9a-fA-F]{6}$/.test(String(c.outfitHex || '')) ? c.outfitHex : idx === 0 ? '#f97316' : idx === 1 ? '#e11d48' : '#2563eb',
      outfitPattern: ['jacket', 'blazer', 'hoodie', 'floral', 'batik', 'striped', 'solid'].includes(c.outfitPattern)
        ? c.outfitPattern
        : 'solid',
      outfitAccent: /^#[0-9a-fA-F]{6}$/.test(String(c.outfitAccent || '')) ? c.outfitAccent : '#fef08a',
      pantsHex: /^#[0-9a-fA-F]{6}$/.test(String(c.pantsHex || '')) ? c.pantsHex : '#1e293b',
      shoeHex: /^#[0-9a-fA-F]{6}$/.test(String(c.shoeHex || '')) ? c.shoeHex : '#ffffff',
      hairHex: /^#[0-9a-fA-F]{6}$/.test(String(c.hairHex || '')) ? c.hairHex : '#1e1620',
      hijabHex:
        c.hairStyle === 'hijab_modern' || /^#[0-9a-fA-F]{6}$/.test(String(c.hijabHex || ''))
          ? /^#[0-9a-fA-F]{6}$/.test(String(c.hijabHex || ''))
            ? c.hijabHex
            : '#f8fafc'
          : null,
      glasses: Boolean(c.glasses),
      mustache: Boolean(c.mustache) && gender !== 'female',
      capHex: /^#[0-9a-fA-F]{6}$/.test(String(c.capHex || '')) ? c.capHex : null,
      _seed: idx * 1.37,
    };
  });

  const validIds = new Set(cast.map((c) => c.id));
  const validZones = ['street_front', 'warung', 'porch', 'kitchen', 'living_room'];
  const validMoods = ['day', 'golden', 'night'];
  const validShots = ['wide_glide', 'medium_two', 'closeup_focus', 'dutch_drama'];
  const validPoses = ['idle', 'walk', 'run', 'point', 'cheer', 'hands_up', 'akimbo', 'explain', 'phone', 'coffee', 'package', 'money', 'broom', 'pan', 'wave'];
  const validExprs = ['neutral', 'happy', 'grin', 'shocked', 'wow', 'angry', 'smug', 'suspicious', 'worried', 'embarrassed'];
  const validProps = ['none', 'phone', 'coffee', 'package', 'money', 'broom', 'pan', 'paper'];
  const validFx = ['none', 'question', 'exclamation', 'bulb', 'spark', 'money_rain'];

  const scenes = parsed.scenes.slice(0, 9).map((s, i) => {
    const rawPresent = Array.isArray(s.presentIds) ? s.presentIds.filter((id) => validIds.has(id)) : [];
    const speakerId = validIds.has(s.speakerId) ? s.speakerId : rawPresent[0] || cast[i % cast.length].id;
    const presentIds = Array.from(new Set([speakerId, ...rawPresent])).slice(0, 2);
    const voiceSpeaker = s.voiceSpeaker === 'Narator' || !validIds.has(s.voiceSpeaker) ? 'Narator' : s.voiceSpeaker;
    return {
      zone: validZones.includes(s.zone) ? s.zone : 'street_front',
      mood: validMoods.includes(s.mood) ? s.mood : i >= 6 ? 'golden' : 'day',
      presentIds,
      speakerId,
      voiceSpeaker,
      text: String(s.text || '').replace(/\([^)]*\)/g, '').replace(/^[^:]{1,18}:\s*/, '').trim().slice(0, 250),
      shot: validShots.includes(s.shot) ? s.shot : presentIds.length === 1 ? 'closeup_focus' : 'medium_two',
      pose: validPoses.includes(s.pose) ? s.pose : 'explain',
      expr: validExprs.includes(s.expr) ? s.expr : 'happy',
      prop: validProps.includes(s.prop) ? s.prop : 'none',
      fx: validFx.includes(s.fx) ? s.fx : 'none',
      flash: Boolean(s.flash) && (i === 0 || i >= 5),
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

function extractAudioEnvelope(wavBuf, fps) {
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
    envArr.push(Number(Math.min(1, rms * 5.4).toFixed(2)));
  }
  return envArr;
}

/**
 * Aligns scene cut points to REAL silence valleys in the audio waveform near expected proportional boundaries!
 * Prevents awkward mid-sentence scene jumps.
 */
function alignScenesToAudioPauses(scenes, envelope, totalDuration, fps) {
  const weights = scenes.map((s) => Math.max(14, s.text.length));
  const totalW = weights.reduce((a, b) => a + b, 0);
  const cuts = [0];
  let accW = 0;

  for (let i = 0; i < scenes.length - 1; i++) {
    accW += weights[i];
    const targetSec = (accW / totalW) * totalDuration;
    const targetFrame = Math.floor(targetSec * fps);
    const searchRadius = Math.floor(fps * 1.4);
    let bestFrame = targetFrame;
    let bestScore = Infinity;

    for (let f = Math.max(cuts[i] * fps + fps * 2, targetFrame - searchRadius); f <= Math.min(envelope.length - fps * 2, targetFrame + searchRadius); f++) {
      // Quiet valley + closeness to target
      const avgVol = ((envelope[f - 1] || 0) + (envelope[f] || 0) + (envelope[f + 1] || 0)) / 3;
      const distPenalty = Math.abs(f - targetFrame) / (searchRadius * 2.5);
      const score = avgVol + distPenalty * 0.25;
      if (score < bestScore) {
        bestScore = score;
        bestFrame = f;
      }
    }
    cuts.push(bestFrame / fps);
  }
  cuts.push(totalDuration);

  return scenes.map((s, i) => ({
    ...s,
    start: cuts[i],
    end: cuts[i + 1],
    duration: Math.max(1.5, cuts[i + 1] - cuts[i]),
  }));
}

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
              speechConfig: { multiSpeakerVoiceConfig: { speakerVoiceConfigs: speakerConfigs } },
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
        const duration = Math.max(12, Number.parseFloat(stdout.trim()) || 48);
        const envelope = extractAudioEnvelope(wavBuf, RENDER_FPS);
        console.log(`[tts] Multi-Speaker Google AI Voice (${model}, ${speakerConfigs.length} suara) sukses: ${duration.toFixed(1)}s`);
        return { wavPath, duration, model, multiSpeaker: true, envelope };
      } catch (err) {
        lastErr = err;
        console.warn(`[tts] Multi-speaker ${model} gagal:`, err instanceof Error ? err.message : String(err));
      }
    }
  }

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
      const duration = Math.max(12, Number.parseFloat(stdout.trim()) || 48);
      const envelope = extractAudioEnvelope(wavBuf, RENDER_FPS);
      console.log(`[tts] Google AI Voice fallback (${model}, Puck) sukses: ${duration.toFixed(1)}s`);
      return { wavPath, duration, model, multiSpeaker: false, envelope };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('Google AI Voice TTS gagal.');
}

function buildViral2D3DStageHtml(story, timeline, totalDuration, audioEnvelope) {
  const payload = JSON.stringify({
    cast: story.cast,
    timeline,
    totalDuration,
    fps: RENDER_FPS,
    w: RENDER_W,
    h: RENDER_H,
    audioEnvelope,
    title: story.title,
    techMode: true,
  });

  return `<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <style>
    html, body { margin: 0; padding: 0; width: ${RENDER_W}px; height: ${RENDER_H}px; overflow: hidden; background: #0c1838; }
    canvas { display: block; }
  </style>
</head>
<body>
<script type="importmap">
{
  "imports": {
    "three": "/three/build/three.module.js"
  }
}
</script>
<script type="module">
import * as THREE from 'three';
import { CartoonCharacterCard, INK } from '/viral-2d3d-rig.mjs';

const DATA = ${payload};
const { w: W, h: H, fps: FPS, totalDuration, cast, timeline, audioEnvelope } = DATA;

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const lerp = (a, b, u) => a + (b - a) * u;
const V = (x, y, z) => new THREE.Vector3(x, y, z);
function cv(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
function makeTex(c, rx = 1, ry = 1) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(rx, ry);
  return t;
}
function shade(hex, f) {
  const c = new THREE.Color(hex);
  c.offsetHSL(0, 0, f);
  return '#' + c.getHexString();
}

// =========================================================================
// MULTI-PASS WEBGL RENDERER (COLOR RT + NORMAL/DEPTH RT -> INK + DOF SHADER)
// =========================================================================
const renderer = new THREE.WebGLRenderer({ antialias: false, alpha: false, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.setSize(W, H, false);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);

const colorRT = new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType });
const normalRT = new THREE.WebGLRenderTarget(W, H, { depthTexture: new THREE.DepthTexture(W, H) });
normalRT.depthTexture.type = THREE.UnsignedIntType;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(42, W / H, 0.1, 350);
camera.layers.enable(1); // Layer 0 = 3D world (gets crisp Sobel ink outlines), Layer 1 = 2D cards/FX (masked from 3D ink!)

// =========================================================================
// PAINTERLY PROCEDURAL CANVAS TEXTURES (VIRAL 2D-IN-3D AESTHETIC!)
// =========================================================================
function pavingTex(seed, base = '#9d958c') {
  const c = cv(512, 512), x = c.getContext('2d'), r = rng(seed);
  x.fillStyle = '#3d3442'; x.fillRect(0, 0, 512, 512);
  const n = 8, s = 512 / n;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const off = (j % 2) * s * 0.5;
    x.fillStyle = shade(base, (r() - 0.5) * 0.10);
    x.beginPath(); x.roundRect(i * s + off + 4, j * s + 4, s - 8, s - 8, 8); x.fill();
    if (i === 0) { x.beginPath(); x.roundRect(off - s + 4, j * s + 4, s - 8, s - 8, 8); x.fill(); }
    x.fillStyle = 'rgba(255,255,255,0.12)'; x.fillRect(i * s + off + 10, j * s + 9, s * 0.35, 4);
  }
  return c;
}

function grassTex(seed) {
  const c = cv(512, 512), x = c.getContext('2d'), r = rng(seed);
  x.fillStyle = '#5fa444'; x.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 700; i++) {
    x.fillStyle = r() < 0.5 ? '#6db84f' : '#4f8f38';
    x.beginPath(); x.ellipse(r() * 512, r() * 512, 8 + r() * 14, 3 + r() * 6, r() * 3, 0, 7); x.fill();
  }
  return c;
}

function roofTileTex(base = '#c44d2b') {
  const c = cv(256, 256), x = c.getContext('2d'), r = rng(19);
  x.fillStyle = base; x.fillRect(0, 0, 256, 256);
  for (let j = 0; j < 10; j++) for (let i = 0; i < 8; i++) {
    x.fillStyle = shade(base, (r() - 0.5) * 0.12);
    x.beginPath(); x.roundRect(i * 32 + (j % 2) * 16, j * 26, 30, 24, 6); x.fill();
    x.strokeStyle = 'rgba(32,22,40,0.45)'; x.lineWidth = 2; x.stroke();
  }
  return c;
}

function woodTex(base = '#b87d4b') {
  const c = cv(256, 256), x = c.getContext('2d'), r = rng(7);
  x.fillStyle = base; x.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 8; i++) {
    x.fillStyle = 'rgba(32,22,40,0.45)'; x.fillRect(0, i * 32, 256, 3);
    for (let k = 0; k < 5; k++) {
      x.strokeStyle = 'rgba(70,38,18,0.32)'; x.lineWidth = 2;
      const y = i * 32 + 6 + r() * 20;
      x.beginPath(); x.moveTo(0, y); x.bezierCurveTo(85, y + 4, 170, y - 4, 256, y); x.stroke();
    }
  }
  return c;
}

function indoHouseTex(seed, wallHex, trimHex, lit = false) {
  const c = cv(512, 512), x = c.getContext('2d'), r = rng(seed);
  x.fillStyle = lit ? '#000000' : wallHex;
  x.fillRect(0, 0, 512, 512);
  if (!lit) {
    // Subtle painted plaster brush texture
    for (let i = 0; i < 160; i++) {
      x.fillStyle = r() < 0.5 ? 'rgba(255,255,255,0.06)' : 'rgba(40,25,55,0.05)';
      x.fillRect(r() * 512, r() * 512, 40 + r() * 70, 14 + r() * 20);
    }
    x.fillStyle = trimHex; x.fillRect(0, 445, 512, 67);
    x.fillStyle = '#6f3e22'; x.fillRect(202, 265, 108, 247);
    x.strokeStyle = '#ffffff'; x.lineWidth = 10; x.strokeRect(202, 265, 108, 247);
    x.fillStyle = '#facc15'; x.beginPath(); x.arc(290, 390, 7, 0, 7); x.fill();
  }
  // Two Indonesian shuttered windows (glow warmly at dusk/night!)
  for (const wx of [44, 344]) {
    if (!lit) {
      x.fillStyle = '#2d4263'; x.fillRect(wx, 235, 124, 148);
      x.fillStyle = 'rgba(180,220,255,0.35)'; x.fillRect(wx + 10, 245, 48, 65);
      x.strokeStyle = '#ffffff'; x.lineWidth = 9; x.strokeRect(wx, 235, 124, 148);
      x.beginPath(); x.moveTo(wx + 62, 235); x.lineTo(wx + 62, 383); x.moveTo(wx, 310); x.lineTo(wx + 124, 310); x.stroke();
    } else {
      x.fillStyle = '#ffd57e'; x.fillRect(wx + 6, 241, 112, 136);
      x.fillStyle = '#fff2c2'; x.fillRect(wx + 16, 251, 44, 58);
    }
  }
  return c;
}

const nightEmissive = [];
const lam = (opts) => new THREE.MeshLambertMaterial(opts);
const mats = {
  pave: lam({ map: makeTex(pavingTex(1, '#9d958c'), 16, 16) }),
  asphalt: lam({ map: makeTex(pavingTex(2, '#565d6e'), 22, 5) }),
  grass: lam({ map: makeTex(grassTex(3), 18, 18) }),
  wood: lam({ map: makeTex(woodTex('#b87d4b'), 3, 3) }),
  woodDark: lam({ map: makeTex(woodTex('#78472a'), 2, 2) }),
  tile: lam({ map: makeTex(pavingTex(5, '#e8e4dc'), 8, 8) }),
  roofOrange: lam({ map: makeTex(roofTileTex('#c94d2c'), 4, 3) }),
  roofTeal: lam({ map: makeTex(roofTileTex('#1e726b'), 4, 3) }),
  roofAmber: lam({ map: makeTex(roofTileTex('#b86b24'), 4, 3) }),
  white: lam({ color: '#f8f5ee' }),
  cream: lam({ color: '#f6ebd5' }),
  mint: lam({ color: '#dcf2e4' }),
  skyGlass: lam({ color: '#7dd3fc', emissive: '#38bdf8', emissiveIntensity: 0.3 }),
  trunk: lam({ color: '#70442a' }),
  leaf1: lam({ color: '#429944' }),
  leaf2: lam({ color: '#56b54b' }),
  red: lam({ color: '#d9382e' }),
  teal: lam({ color: '#1b857b' }),
  dark: lam({ color: '#272434' }),
  lampBulb: new THREE.MeshBasicMaterial({ color: '#fff3b8' }),
};

function add3D(mesh, shadow = true) {
  mesh.castShadow = shadow;
  mesh.receiveShadow = true;
  mesh.layers.set(0);
  scene.add(mesh);
  return mesh;
}
function box(w, h, d, mat, x, y, z, shadow = true) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  return add3D(m, shadow);
}
function cyl(rt, rb, h, mat, x, y, z, seg = 12) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat);
  m.position.set(x, y, z);
  return add3D(m);
}

// =========================================================================
// BUILD ONE RICH PAINTERLY 3D INDONESIAN NEIGHBORHOOD + WARUNG + INTERIORS
// =========================================================================
// Ground, grass, asphalt road & textured paving sidewalk
{
  const gr = new THREE.Mesh(new THREE.PlaneGeometry(180, 180), mats.grass);
  gr.rotation.x = -Math.PI / 2; gr.position.y = -0.05; gr.receiveShadow = true; scene.add(gr);
  const rd = new THREE.Mesh(new THREE.PlaneGeometry(64, 6.2), mats.asphalt);
  rd.rotation.x = -Math.PI / 2; rd.position.set(0, -0.01, 3.8); rd.receiveShadow = true; scene.add(rd);
  for (let x = -28; x <= 28; x += 4.2) {
    const dash = new THREE.Mesh(new THREE.PlaneGeometry(2.0, 0.22), mats.white);
    dash.rotation.x = -Math.PI / 2; dash.position.set(x, 0.0, 3.8); scene.add(dash);
  }
  const sw = box(58, 0.14, 4.4, mats.pave, 0, -0.06, -0.4, false);
  sw.receiveShadow = true;
}

// Row of Indonesian Complek Houses with glowing night windows!
function buildIndoHouse(x, z, wallHex, trimHex, roofMat, seed) {
  const dayMap = makeTex(indoHouseTex(seed, wallHex, trimHex, false));
  const litMap = makeTex(indoHouseTex(seed, wallHex, trimHex, true));
  const frontMat = lam({ map: dayMap, emissiveMap: litMap, emissive: 0xffffff, emissiveIntensity: 0 });
  nightEmissive.push(frontMat);
  const sideMat = lam({ color: wallHex });
  const body = new THREE.Mesh(new THREE.BoxGeometry(6.4, 4.2, 4.6), [sideMat, sideMat, sideMat, sideMat, frontMat, sideMat]);
  body.position.set(x, 2.1, z);
  add3D(body);

  const roof = new THREE.Mesh(new THREE.ConeGeometry(5.6, 2.3, 4), roofMat);
  roof.rotation.y = Math.PI / 4;
  roof.position.set(x, 5.35, z);
  add3D(roof);

  // Porch canopy & white columns
  const can = box(3.4, 0.18, 1.8, roofMat, x, 2.75, z + 3.0);
  can.rotation.x = 0.15;
  cyl(0.11, 0.13, 2.7, mats.white, x - 1.5, 1.35, z + 3.7, 10);
  cyl(0.11, 0.13, 2.7, mats.white, x + 1.5, 1.35, z + 3.7, 10);

  // Porch bench
  box(1.3, 0.12, 0.52, mats.wood, x - 1.9, 0.56, z + 2.95);
  box(0.08, 0.52, 0.45, mats.dark, x - 2.45, 0.28, z + 2.95);
  box(0.08, 0.52, 0.45, mats.dark, x - 1.35, 0.28, z + 2.95);
}

buildIndoHouse(0, -5.6, '#f6e1c3', '#c8a986', mats.roofOrange, 11);
buildIndoHouse(-9.5, -5.8, '#d9f0dc', '#8fb596', mats.roofTeal, 22);
buildIndoHouse(19.0, -5.8, '#fae9be', '#c9a66b', mats.roofAmber, 33);
buildIndoHouse(-19.0, -5.8, '#f5d9cf', '#c49688', mats.roofOrange, 44);

// Street Warung / Kedai Kopi at x = +9.8 with colorful illuminated snack & coffee display shelves!
{
  const wx = 9.8, wz = -4.6;
  const shelfC = cv(512, 256), sx = shelfC.getContext('2d'), sr = rng(99);
  const wg = sx.createLinearGradient(0, 0, 0, 256);
  wg.addColorStop(0, '#fff3c4'); wg.addColorStop(1, '#f59e0b');
  sx.fillStyle = wg; sx.fillRect(0, 0, 512, 256);
  const itemCols = ['#ef4444', '#22c55e', '#3b82f6', '#facc15', '#ec4899', '#f97316', '#ffffff'];
  for (let row = 0; row < 3; row++) {
    const sy = 64 + row * 72;
    sx.fillStyle = '#78350f'; sx.fillRect(0, sy, 512, 10);
    for (let ix = 14; ix < 495; ix += 22) {
      const ih = 26 + sr() * 24;
      sx.fillStyle = itemCols[Math.floor(sr() * itemCols.length)];
      sx.fillRect(ix, sy - ih, 15, ih);
    }
  }
  sx.strokeStyle = '#334155'; sx.lineWidth = 10;
  sx.strokeRect(5, 5, 502, 246);
  sx.beginPath(); sx.moveTo(170, 0); sx.lineTo(170, 256); sx.moveTo(340, 0); sx.lineTo(340, 256); sx.stroke();

  const shelfTex = makeTex(shelfC);
  const shopGlow = lam({ map: shelfTex, emissiveMap: shelfTex, emissive: '#ffdf99', emissiveIntensity: 0.45 });
  nightEmissive.push(shopGlow);
  box(5.8, 3.6, 3.4, mats.cream, wx, 1.8, wz);
  box(4.6, 1.85, 0.12, shopGlow, wx, 1.65, wz + 1.72, false);
  const awC = cv(256, 128), ax = awC.getContext('2d');
  for (let i = 0; i < 12; i++) { ax.fillStyle = i % 2 ? '#faf6ed' : '#cf342b'; ax.fillRect(i * 22, 0, 22, 128); }
  const aw = new THREE.Mesh(new THREE.BoxGeometry(6.0, 0.14, 2.1), lam({ map: makeTex(awC, 2, 1) }));
  aw.position.set(wx, 3.05, wz + 2.5);
  aw.rotation.x = 0.28;
  add3D(aw);
  box(4.2, 1.05, 0.72, mats.wood, wx, 0.525, wz + 2.05);
  box(1.6, 0.08, 0.9, mats.wood, wx - 1.1, 0.85, -0.5);
  cyl(0.06, 0.06, 0.85, mats.dark, wx - 1.7, 0.42, -0.5, 8);
  cyl(0.06, 0.06, 0.85, mats.dark, wx - 0.5, 0.42, -0.5, 8);
  cyl(0.06, 0.05, 0.16, mats.white, wx - 1.0, 0.97, -0.45, 10);
}

// Cozy Indonesian Courier Scooter parked near street curb (x = -3.4)
{
  const sx = -3.4, sz = 1.45;
  const sc = new THREE.Group(); sc.position.set(sx, 0, sz); sc.rotation.y = 0.35;
  for (const wx of [-0.48, 0.48]) {
    const t = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.08, 10, 18), mats.dark);
    t.position.set(wx, 0.28, 0); t.castShadow = true; sc.add(t);
  }
  const b = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.28, 0.38), mats.red); b.position.set(0, 0.46, 0); b.castShadow = true; sc.add(b);
  const sh = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.72, 0.40), mats.red); sh.position.set(0.38, 0.72, 0); sh.rotation.z = 0.2; sc.add(sh);
  const bx = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.38, 0.40), lam({ color: '#f97316' })); bx.position.set(-0.56, 0.88, 0); sc.add(bx);
  scene.add(sc);
}

// Stylized faceted toon trees + glowing street lamps!
const trees = [];
function buildTree(x, z, s = 1, seed = 1) {
  const r = rng(seed);
  const g = new THREE.Group(); g.position.set(x, 0, z);
  const tr = new THREE.Mesh(new THREE.CylinderGeometry(0.16 * s, 0.26 * s, 2.8 * s, 7), mats.trunk);
  tr.position.y = 1.4 * s; tr.castShadow = true; g.add(tr);
  for (let i = 0; i < 3; i++) {
    const lf = new THREE.Mesh(new THREE.IcosahedronGeometry((1.25 + r() * 0.4) * s, 1), i % 2 ? mats.leaf1 : mats.leaf2);
    lf.position.set((r() - 0.5) * 1.1 * s, (3.1 + r() * 0.9) * s, (r() - 0.5) * 0.9 * s);
    lf.castShadow = true; g.add(lf);
  }
  scene.add(g);
  trees.push(g);
}
for (const [tx, tz, s] of [[-5.2, -3.2, 1.05], [4.9, -3.1, 1.1], [14.5, -3.2, 1.0], [-14.2, -3.0, 1.15]]) {
  buildTree(tx, tz, s, Math.abs(tx * 17));
}

const lampLights = [];
for (const lx of [-4.6, 5.2, 14.2]) {
  cyl(0.08, 0.11, 4.1, mats.dark, lx, 2.05, -2.1, 8);
  box(0.38, 0.48, 0.38, mats.dark, lx, 4.3, -2.1);
  box(0.28, 0.36, 0.28, mats.lampBulb, lx, 4.3, -2.1, false);
  const pl = new THREE.PointLight('#ffc878', 0, 14, 1.5);
  pl.position.set(lx, 4.0, -1.6);
  scene.add(pl);
  lampLights.push(pl);
}

// =========================================================================
// INDOOR DIORAMAS WELL SEPARATED FROM OUTDOOR STREET (KITCHEN x=58, LIVING ROOM x=88)
// =========================================================================
// KITCHEN DIORAMA (x = 58, z = 0)
{
  const kx = 58;
  box(10, 0.16, 9, mats.tile, kx, -0.08, 0, false);
  box(10, 5.2, 0.25, mats.mint, kx, 2.6, -3.4, false);
  box(0.25, 5.2, 9, mats.mint, kx - 4.9, 2.6, 0, false);
  box(0.25, 5.2, 9, mats.mint, kx + 4.9, 2.6, 0, false);
  box(4.2, 0.95, 1.0, mats.white, kx - 0.6, 0.48, -2.6);
  box(4.3, 0.10, 1.08, mats.wood, kx - 0.6, 0.98, -2.6);
  box(1.1, 0.12, 0.68, mats.dark, kx + 0.2, 1.08, -2.55);
  cyl(0.24, 0.21, 0.28, mats.red, kx + 0.2, 1.28, -2.55, 14);
  box(3.8, 0.88, 0.55, mats.teal, kx - 0.6, 2.65, -2.95);
  box(1.25, 2.55, 1.0, mats.white, kx + 2.45, 1.28, -2.55);
  const kl = new THREE.PointLight('#fff4d6', 1.4, 12);
  kl.position.set(kx, 3.8, -0.5);
  scene.add(kl);
}

// LIVING ROOM DIORAMA (x = 88, z = 0)
{
  const lx = 88;
  box(10, 0.16, 9, mats.wood, lx, -0.08, 0, false);
  box(10, 5.2, 0.25, mats.cream, lx, 2.6, -3.4, false);
  box(0.25, 5.2, 9, mats.cream, lx - 4.9, 2.6, 0, false);
  box(0.25, 5.2, 9, mats.cream, lx + 4.9, 2.6, 0, false);
  box(3.6, 0.62, 1.15, mats.teal, lx, 0.36, -2.4);
  box(3.6, 0.85, 0.30, mats.teal, lx, 0.98, -2.85);
  box(1.8, 0.08, 0.85, mats.woodDark, lx, 0.52, -0.8);
  box(1.8, 1.2, 0.10, mats.woodDark, lx, 2.5, -3.22);
  box(1.55, 0.95, 0.12, mats.skyGlass, lx, 2.5, -3.19, false);
  const ll = new THREE.PointLight('#fff0cc', 1.4, 12);
  ll.position.set(lx, 3.8, -0.5);
  scene.add(ll);
}

// =========================================================================

// Technology park, with a paved walkway, outlined gate and distant rounded hills.
{
  const field = new THREE.Mesh(new THREE.PlaneGeometry(82, 70), mats.grass);
  field.rotation.x = -Math.PI / 2;
  field.position.set(145, -0.025, -12);
  field.receiveShadow = true;
  scene.add(field);
  box(55, 0.08, 2.7, mats.pave, 143, -0.015, 0, false);
  const hillMats = ['#76ad79', '#83bb80', '#69a784'].map(color => lam({ color, flatShading: true }));
  for (let i = 0; i < 9; i++) {
    const hill = new THREE.Mesh(new THREE.SphereGeometry(1, 18, 10), hillMats[i % 3]);
    hill.scale.set(10 + i % 3 * 3, 3.5 + i % 4 * 1.1, 7);
    hill.position.set(105 + i * 9, -1.4, -30 - i % 2 * 6);
    add3D(hill, false);
  }
  function parkSignTexture() {
    const c = cv(768, 256);
    const x = c.getContext('2d');
    x.fillStyle = '#173b55'; x.fillRect(0, 0, 768, 256);
    x.fillStyle = '#1d7790'; x.fillRect(12, 12, 744, 232);
    x.fillStyle = '#ffe36b'; x.font = 'bold 63px sans-serif'; x.textAlign = 'center';
    x.fillText('TAMAN TEKNOLOGI', 384, 92);
    x.fillStyle = '#fff8e8'; x.fillRect(38, 118, 692, 100);
    x.fillStyle = '#173b55'; x.font = 'bold 40px sans-serif';
    x.fillText('BERITA • SAINS • INOVASI', 384, 183);
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
    return new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide });
  }
  const signMat = parkSignTexture();
  for (const cx of [125, 143, 161]) {
    for (const dx of [-2.1, 2.1]) {
      box(0.32, 3.4, 0.35, mats.teal, cx + dx, 1.7, -6);
      box(0.53, 0.18, 0.55, mats.dark, cx + dx, 3.38, -6);
    }
    box(4.65, 1.55, 0.28, mats.dark, cx, 3.55, -6);
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(4.4, 1.32), signMat);
    sign.position.set(cx, 3.55, -5.84); scene.add(sign);
    for (const dx of [-5.5, 5.5]) buildTree(cx + dx, -5, 1.05, Math.abs(cx * dx));
    for (let dx = -6; dx <= 6; dx += 2) {
      box(0.08, 1.0, 0.08, mats.woodDark, cx + dx, 0.5, -3.5);
    }
    box(12, 0.07, 0.07, mats.woodDark, cx, 0.72, -3.5);
    // Illustrated board carries the episode headline in the physical set.
    const board = cv(640, 340);
    const bx = board.getContext('2d');
    bx.fillStyle = '#20354a'; bx.fillRect(0, 0, 640, 340);
    bx.fillStyle = '#fff7e4'; bx.fillRect(10, 10, 620, 320);
    bx.fillStyle = '#19748a'; bx.fillRect(24, 24, 592, 58);
    bx.fillStyle = '#ffffff'; bx.font = 'bold 30px sans-serif'; bx.textAlign = 'left';
    bx.fillText('TEKNO UPDATE', 42, 64);
    bx.strokeStyle = '#20354a'; bx.lineWidth = 7;
    bx.fillStyle = '#f4b641'; bx.fillRect(44, 128, 106, 106); bx.strokeRect(44, 128, 106, 106);
    bx.fillStyle = '#fff7e4'; bx.fillRect(66, 150, 62, 62); bx.strokeRect(66, 150, 62, 62);
    for (let pin = 0; pin < 4; pin++) {
      const q = 54 + pin * 25;
      bx.beginPath(); bx.moveTo(q, 128); bx.lineTo(q, 112); bx.moveTo(q, 234); bx.lineTo(q, 250);
      bx.moveTo(44, q + 84); bx.lineTo(28, q + 84); bx.moveTo(150, q + 84); bx.lineTo(166, q + 84); bx.stroke();
    }
    bx.fillStyle = '#20354a'; bx.font = 'bold 34px sans-serif';
    let line = '', lineY = 130;
    for (const word of String(DATA.title || '').split(/\s+/)) {
      const next = line ? line + ' ' + word : word;
      if (line && bx.measureText(next).width > 410) {
        bx.fillText(line, 188, lineY, 410); lineY += 43; line = word;
        if (lineY > 290) break;
      } else line = next;
    }
    if (lineY <= 290 && line) bx.fillText(line, 188, lineY, 410);
    const boardTex = new THREE.CanvasTexture(board); boardTex.colorSpace = THREE.SRGBColorSpace;
    box(2.75, 1.48, 0.14, mats.dark, cx + 3.7, 1.72, -3.1);
    box(0.12, 1.2, 0.12, mats.dark, cx + 3.7, 0.6, -3.1);
    const boardMesh = new THREE.Mesh(new THREE.PlaneGeometry(2.65, 1.4),
      new THREE.MeshBasicMaterial({ map: boardTex, side: THREE.DoubleSide }));
    boardMesh.position.set(cx + 3.7, 1.72, -3.02); scene.add(boardMesh);

  }
}

// LIGHTING MOODS
// =========================================================================
const sunLight = new THREE.DirectionalLight('#fff5e4', 2.2);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(1024, 1024);
sunLight.shadow.camera.left = -22;
sunLight.shadow.camera.right = 22;
sunLight.shadow.camera.top = 18;
sunLight.shadow.camera.bottom = -8;
sunLight.shadow.bias = -0.0008;
scene.add(sunLight);

const hemiLight = new THREE.HemisphereLight('#c8e2ff', '#7d739c', 1.15);
scene.add(hemiLight);

const MOODS = {
  day: { sun: '#fff5e0', si: 2.2, hs: '#cfe6ff', hg: '#7d75a0', hi: 1.1, top: '#4a85d6', hor: '#c9e4ff', fogC: '#c9e4ff', card: '#fffdf8', win: 0.22, lamp: 0.0, sat: 1.14, lift: 0.04, tint: '#ffffff', stars: 0, sunDisc: 0.8 },
  golden: { sun: '#ffb266', si: 2.45, hs: '#ffd2a1', hg: '#6a4c70', hi: 1.0, top: '#786aa0', hor: '#ffc278', fogC: '#f7b97c', card: '#ffeed9', win: 0.65, lamp: 0.45, sat: 1.18, lift: 0.05, tint: '#fff0e0', stars: 0, sunDisc: 1.0 },
  night: { sun: '#9fb8ff', si: 1.2, hs: '#5072bf', hg: '#262f59', hi: 1.35, top: '#0c1838', hor: '#2b498c', fogC: '#233b72', card: '#ebe4f2', win: 1.75, lamp: 1.75, sat: 1.10, lift: 0.06, tint: '#d4deff', stars: 1.0, sunDisc: 0.0 },
};

// =========================================================================
// SOBEL DEPTH+NORMAL INK OUTLINE + CINEMATIC LENS BLUR (DOF) + GRADE SHADER
// =========================================================================
const postMat = new THREE.ShaderMaterial({
  uniforms: {
    tC: { value: colorRT.texture },
    tN: { value: normalRT.texture },
    tD: { value: normalRT.depthTexture },
    res: { value: new THREE.Vector2(W, H) },
    near: { value: camera.near },
    far: { value: camera.far },
    focus: { value: 5.5 },
    cInf: { value: 5.0 },
    fogC: { value: new THREE.Color('#c9e4ff') },
    fogN: { value: 22.0 },
    fogF: { value: 115.0 },
    top: { value: new THREE.Color('#4a85d6') },
    hor: { value: new THREE.Color('#c9e4ff') },
    sat: { value: 1.14 },
    lift: { value: 0.04 },
    tint: { value: new THREE.Color(1, 1, 1) },
    flash: { value: 0 },
    stars: { value: 0 },
    sunDir: { value: new THREE.Vector3(-0.4, 0.6, -0.6).normalize() },
    sunDisc: { value: 0.8 },
    sunC: { value: new THREE.Color('#fff5e0') },
    invProj: { value: new THREE.Matrix4() },
    camW: { value: new THREE.Matrix4() },
  },
  vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }',
  fragmentShader: \`
    precision highp float; varying vec2 vUv;
    uniform sampler2D tC,tN,tD; uniform vec2 res; uniform float near,far,focus,cInf,fogN,fogF,sat,lift,flash,stars,sunDisc;
    uniform vec3 fogC,top,hor,tint,sunDir,sunC; uniform mat4 invProj,camW;
    float lin(float d){ return near*far/(far-d*(far-near)); }
    float depthAt(vec2 uv){ return texture2D(tD,uv).x; }
    bool isMask(vec2 uv){ vec3 n=texture2D(tN,uv).rgb; return dot(n,n)<0.02; }
    vec3 viewDir(vec2 uv){ vec4 p=invProj*vec4(uv*2.-1.,1.,1.); p/=p.w; return normalize((camW*vec4(normalize(p.xyz),0.)).xyz); }
    float hash(vec3 p){ p=fract(p*0.3183099+.1); p*=17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
    vec3 sky(vec2 uv){
      vec3 d=viewDir(uv); float e=d.y;
      vec3 c=mix(hor,top,smoothstep(-0.02,0.52,e));
      float s=max(dot(d,normalize(sunDir)),0.);
      c+=sunC*sunDisc*(smoothstep(0.996,0.9985,s)*1.1+pow(s,32.)*0.28);
      if(stars>0.){ vec3 q=floor(d*320.); float h=hash(q); c+=vec3(1.)*stars*step(0.9965,h)*smoothstep(0.05,0.3,e); }
      return c;
    }
    vec3 grade(vec3 c){
      c=c/(1.0+0.10*max(max(c.r,c.g),c.b));
      c*=tint;
      float l=dot(c,vec3(.2126,.7152,.0722));
      c=mix(vec3(l),c,sat);
      c=c*(1.-lift)+lift*vec3(0.55,0.6,0.88)*0.58;
      return c;
    }
    vec3 toSRGB(vec3 c){ c=max(c,0.); return mix(c*12.92, 1.055*pow(c,vec3(1./2.4))-0.055, step(0.0031308,c)); }
    void main(){
      vec2 px=1./res; float d=depthAt(vUv); bool skyPx=d>=0.99999; float z=lin(d); bool m=isMask(vUv);
      float coc = skyPx ? cInf : cInf*abs(1.-focus/max(z,0.2));
      coc=clamp(coc,0.,12.);
      vec3 col=vec3(0.); float wsum=0.;
      if(coc>0.9 && !m){
        for(int i=0;i<16;i++){
          float fi=float(i); float r=sqrt((fi+.5)/16.)*coc; float a=fi*2.39996;
          vec2 uv=vUv+vec2(cos(a),sin(a))*r*px; float dd=depthAt(uv); float zz=lin(dd);
          float cs = dd>=0.99999 ? cInf : cInf*abs(1.-focus/max(zz,0.2));
          float w=smoothstep(r-1.5,r+0.5,cs); if(zz>z+0.5 && cs<coc) w*=0.5;
          vec3 sc = dd>=0.99999 ? sky(uv) : texture2D(tC,uv).rgb;
          col+=sc*w; wsum+=w;
        }
        col/=max(wsum,1e-3);
      } else col = skyPx ? sky(vUv) : texture2D(tC,vUv).rgb;

      if(!skyPx && !m){ float f=smoothstep(fogN,fogF,z)*0.82; col=mix(col,fogC,f); }

      // Crisp cartoon ink outline on 3D geometry (skipped cleanly on 2D cards via isMask!)
      float inkAmt=0.;
      if(!skyPx && !m){
        float th=mix(2.6,1.4,smoothstep(5.,45.,z));
        vec3 n0=texture2D(tN,vUv).rgb*2.-1.; float e=0.;
        for(int k=0;k<8;k++){
          float a=float(k)*0.785398; vec2 uv=vUv+vec2(cos(a),sin(a))*th*px;
          if(isMask(uv)) continue;
          float dd=depthAt(uv); float zz= dd>=0.99999 ? far : lin(dd);
          if((zz-z)/max(z,0.2)>0.04) e=1.;
          vec3 nn=texture2D(tN,uv).rgb*2.-1.; if(dot(n0,nn)<0.75) e=max(e,0.85);
        }
        inkAmt=e*(1.-smoothstep(55.,130.,z))*(coc>3.5?0.45:1.);
      }
      col=grade(col);
      col=mix(col,vec3(0.05,0.03,0.08),inkAmt*0.92);
      col=mix(col,vec3(1.),flash);
      vec2 q=vUv-.5; col*=1.-dot(q,q)*0.28;
      gl_FragColor=vec4(toSRGB(col),1.);
    }\`,
  depthTest: false,
  depthWrite: false,
});
const postScene = new THREE.Scene();
const postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
postScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), postMat));
const normalMat = new THREE.MeshNormalMaterial();

// =========================================================================
// 2D CARTOON CHARACTER CARDS + 2D FX SPRITES (LAYER 1)
// =========================================================================
const cards = {};
const fxList = [];
cast.forEach((c) => {
  const card = new CartoonCharacterCard(THREE, scene, c);
  cards[c.id] = card;
  fxList.push(card.mesh, card.blob);
});

function makeFxSprite(w, h, drawFn) {
  const c = cv(256, Math.round(256 * h / w));
  drawFn(c.getContext('2d'), c.width, c.height);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: t, alphaTest: 0.35, side: THREE.DoubleSide }));
  m.layers.set(1); m.visible = false;
  m.userData.mask = new THREE.MeshBasicMaterial({ map: t, alphaTest: 0.35, color: 0, side: THREE.DoubleSide });
  scene.add(m); fxList.push(m);
  return m;
}

// Small illustrated nameplates follow each presenter in the park.
const nameplates = {};
for (const person of cast) {
  const plate = makeFxSprite(0.95, 0.25, (x, w, h) => {
    x.fillStyle = '#201628'; x.beginPath(); x.roundRect(2, 2, w - 4, h - 4, 14); x.fill();
    x.fillStyle = '#fffaf0'; x.beginPath(); x.roundRect(6, 6, w - 12, h - 12, 10); x.fill();
    x.fillStyle = '#176f89'; x.beginPath(); x.arc(25, h / 2, 13, 0, Math.PI * 2); x.fill();
    x.fillStyle = '#ffffff'; x.font = 'bold 17px sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillText('T', 25, h / 2);
    x.fillStyle = '#201628'; x.textAlign = 'left'; x.font = 'bold 22px sans-serif';
    x.fillText(person.name, 44, h / 2, w - 53);
  });
  plate.visible = false;
  nameplates[person.id] = plate;
}

const FX = {
  question: makeFxSprite(0.55, 0.72, (x) => {
    x.font = '900 260px sans-serif'; x.textAlign = 'center'; x.lineWidth = 20; x.strokeStyle = INK; x.fillStyle = '#38bdf8';
    x.strokeText('?', 128, 250); x.fillText('?', 128, 250);
  }),
  exclamation: makeFxSprite(0.50, 0.72, (x) => {
    x.font = '900 260px sans-serif'; x.textAlign = 'center'; x.lineWidth = 20; x.strokeStyle = INK; x.fillStyle = '#ef4444';
    x.strokeText('!', 128, 250); x.fillText('!', 128, 250);
  }),
  bulb: makeFxSprite(0.62, 0.78, (x) => {
    x.fillStyle = '#fde047'; x.strokeStyle = INK; x.lineWidth = 14;
    x.beginPath(); x.arc(128, 115, 76, 0, 7); x.fill(); x.stroke();
    x.fillStyle = '#94a3b8'; x.fillRect(92, 185, 72, 54); x.strokeRect(92, 185, 72, 54);
  }),
  spark: makeFxSprite(0.65, 0.65, (x) => {
    x.fillStyle = '#fef08a'; x.strokeStyle = INK; x.lineWidth = 12;
    x.beginPath();
    for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4, r = i % 2 ? 36 : 112; x.lineTo(128 + Math.cos(a) * r, 128 + Math.sin(a) * r); }
    x.closePath(); x.fill(); x.stroke();
  }),
};

// Cartoon clouds in the sky
const skyClouds = [];
for (let i = 0; i < 6; i++) {
  const cl = makeFxSprite(11, 5.2, (x) => {
    x.fillStyle = '#ffffff'; x.strokeStyle = 'rgba(40,48,80,0.5)'; x.lineWidth = 5;
    x.beginPath(); x.arc(72, 74, 34, Math.PI, 0); x.arc(124, 54, 46, Math.PI, 0); x.arc(180, 74, 34, Math.PI, 0);
    x.lineTo(214, 102); x.lineTo(38, 102); x.closePath(); x.fill(); x.stroke();
  });
  cl.visible = true;
  cl.position.set(-28 + i * 14, 13 + (i % 3) * 2.5, -36 - (i % 2) * 10);
  skyClouds.push(cl);
}

// Zone center coordinates inside our continuous 3D world!
const ZONE_ANCHORS = {
  street_front: { x: 125, z: 0.1, indoor: false },
  porch: { x: 125, z: -0.7, indoor: false },
  warung: { x: 143, z: 0.1, indoor: false },
  kitchen: { x: 143, z: -0.7, indoor: false },
  living_room: { x: 161, z: 0.1, indoor: false },
};

function getSceneAt(t) {
  for (let i = 0; i < timeline.length; i++) {
    if (t >= timeline[i].start && t < timeline[i].end) return { sc: timeline[i], idx: i };
  }
  return { sc: timeline[timeline.length - 1], idx: timeline.length - 1 };
}

function renderFrame(t, fIdx) {
  for (let i = 0; i < trees.length; i++) trees[i].rotation.z = Math.sin(t * 1.4 + i) * 0.025;
  for (const cl of skyClouds) cl.position.x += 0.015;

  const { sc } = getSceneAt(t);
  const localT = Math.max(0, t - sc.start);
  const p = clamp(localT / Math.max(0.1, sc.duration));
  const easeOut = 1 - Math.pow(1 - clamp(p * 2.4), 3);
  const loud = audioEnvelope[Math.min(audioEnvelope.length - 1, fIdx)] || 0;

  const anchor = ZONE_ANCHORS[sc.zone] || ZONE_ANCHORS.street_front;
  const mood = MOODS[sc.mood] || MOODS.day;

  // Apply dynamic story lighting mood!
  sunLight.color.set(mood.sun);
  sunLight.intensity = mood.si;
  sunLight.position.set(anchor.x - 10, 16, 12);
  sunLight.target.position.set(anchor.x, 0, anchor.z);
  sunLight.target.updateMatrixWorld();
  hemiLight.color.set(mood.hs);
  hemiLight.groundColor.set(mood.hg);
  hemiLight.intensity = mood.hi;
  for (const m of nightEmissive) m.emissiveIntensity = mood.win;
  for (const l of lampLights) l.intensity = mood.lamp * 3.5;

  // Hide all characters & FX first
  for (const card of Object.values(cards)) card.group.visible = false;
  for (const m of Object.values(FX)) m.visible = false;
  for (const m of Object.values(nameplates)) m.visible = false;

  const present = sc.presentIds.map((id) => ({ id, card: cards[id] })).filter((x) => x.card);
  const spObj = present.find((x) => x.id === sc.speakerId) || present[0];
  const lsObj = present.find((x) => x.id !== spObj.id) || null;
  const isTwo = Boolean(lsObj);
  const cardTint = new THREE.Color(anchor.indoor ? '#fffaf0' : mood.card);

  // Place 1 or 2 crisp 2D cartoon characters cleanly in the 3D zone!
  const positions = {};
  if (!isTwo) {
    let px = anchor.x;
    if (sc.pose === 'walk' || sc.pose === 'run') px = anchor.x - 1.8 * (1 - easeOut);
    positions[spObj.id] = [px, 0, anchor.z];
  } else {
    let leftX = anchor.x - 0.92;
    let rightX = anchor.x + 0.92;
    if (sc.pose === 'walk' || sc.pose === 'run') {
      if (spObj.id === present[0].id) leftX = anchor.x - 2.3 + easeOut * 1.38;
      else rightX = anchor.x + 2.3 - easeOut * 1.38;
    }
    positions[present[0].id] = [leftX, 0, anchor.z];
    positions[present[1].id] = [rightX, 0, anchor.z + 0.12];
  }

  const spPos = positions[spObj.id];
  const focusPos = V(spPos[0], 1.35, spPos[2]);

  // Smooth viral cinema camera with ease-out push-in, subtle dutch tilt & impact shake!
  let camPos, camLook, roll = 0, cInf = 4.5;
  if (sc.shot === 'wide_glide') {
    camPos = V(anchor.x - 1.1 + easeOut * 1.1 + p * 0.4, 2.25 - p * 0.2, anchor.z + 6.8 - p * 0.8);
    camLook = V(anchor.x, 1.45, anchor.z - 0.5);
    cInf = 2.0;
  } else if (sc.shot === 'closeup_focus') {
    camPos = V(spPos[0] + (p - 0.5) * 0.25, 1.58, spPos[2] + 3.25 - p * 0.35);
    camLook = V(spPos[0], 1.48, spPos[2]);
    cInf = 7.5; // Gorgeous shallow DOF lens blur on background!
  } else if (sc.shot === 'dutch_drama') {
    camPos = V(spPos[0] - 0.35, 1.48, spPos[2] + 3.65 - easeOut * 0.75);
    camLook = V(spPos[0], 1.42, spPos[2]);
    roll = 0.075;
    cInf = 7.0;
  } else {
    // 'medium_two' — crisp balanced 2D-in-3D medium shot
    camPos = V(anchor.x + (p - 0.5) * 0.45, 1.65, anchor.z + 4.95 - p * 0.45);
    camLook = V(anchor.x, 1.32, anchor.z);
    cInf = 4.2;
  }

  // Impact shake & 4-frame flash on dramatic beats!
  let flashAmt = 0;
  if (sc.flash && localT < 0.30) {
    flashAmt = (1 - localT / 0.30) * 0.65;
    const shake = (1 - localT / 0.30) * 0.14 * (fIdx % 2 ? 1 : -1);
    camPos.x += shake;
    camPos.y += shake * 0.6;
  }

  camera.position.copy(camPos);
  camera.lookAt(camLook);
  camera.rotation.z += roll;
  camera.updateMatrixWorld();

  // Update visible 2D character cards AFTER camera is placed (for crisp billboarding!)
  for (const { id, card } of present) {
    card.group.visible = true;
    const isSp = id === spObj.id;
    const pos = positions[id];
    const plate = nameplates[id];
    if (plate) {
      plate.visible = true;
      plate.position.set(pos[0], 2.13 + (sc.pose === 'walk' ? 0.03 * Math.abs(Math.sin(t * 9.5)) : 0), pos[2]);
      plate.rotation.y = Math.atan2(camera.position.x - pos[0], camera.position.z - pos[2]);
    }
    const walking = isSp && (sc.pose === 'walk' || sc.pose === 'run') && p < 0.72;
    const isDialogue = sc.voiceSpeaker === id;
    const mouth = isSp && (isDialogue || sc.pose === 'explain' || sc.pose === 'point') ? loud : 0;
    const flip = isTwo ? (pos[0] > anchor.x ? true : false) : false;
    const gaze = isTwo ? (pos[0] < anchor.x ? 1 : -1) : 0;

    card.update(
      t,
      camera,
      {
        pos,
        pose: isSp ? sc.pose : (sc.expr === 'angry' ? 'akimbo' : sc.expr === 'shocked' ? 'hands_up' : 'idle'),
        expr: isSp ? sc.expr : (sc.expr === 'shocked' ? 'shocked' : sc.expr === 'angry' ? 'worried' : 'neutral'),
        prop: isSp ? sc.prop : 'none',
        mouth,
        walking,
        walkPhase: walking ? t * (sc.pose === 'run' ? 14 : 9) : t * 2.5,
        lean: isSp && sc.pose === 'point' ? 0.05 : 0,
        flip,
        gaze,
      },
      cardTint
    );
  }

  // Place 2D cartoon FX sprite floating cleanly beside speaker's head!
  if (sc.fx && FX[sc.fx]) {
    const fxMesh = FX[sc.fx];
    fxMesh.visible = true;
    fxMesh.position.set(spPos[0] + 0.58, 2.15 + Math.abs(Math.sin(t * 7)) * 0.12, spPos[2] + 0.15);
    fxMesh.rotation.y = Math.atan2(camera.position.x - fxMesh.position.x, camera.position.z - fxMesh.position.z);
  }

  // Pass 1: Color Render Target (full 3D world + 2D character cards)
  renderer.setRenderTarget(colorRT);
  renderer.setClearColor(0x000000, 0);
  renderer.clear();
  renderer.render(scene, camera);

  // Pass 2: Normal + Depth Render Target (3D gets MeshNormalMaterial, Layer-1 2D cards render black mask so 3D ink skips them!)
  const prevOverride = scene.overrideMaterial;
  const savedMats = fxList.map((m) => [m, m.material]);
  scene.overrideMaterial = normalMat;
  // Temporarily hide Layer 1 for normal pass, then render Layer 1 mask black into normalRT
  camera.layers.disable(1);
  renderer.setRenderTarget(normalRT);
  renderer.clear();
  renderer.render(scene, camera);

  scene.overrideMaterial = prevOverride;
  camera.layers.disable(0);
  camera.layers.enable(1);
  for (const [m] of savedMats) m.material = m.userData.mask;
  renderer.autoClear = false;
  renderer.render(scene, camera);
  renderer.autoClear = true;
  for (const [m, orig] of savedMats) m.material = orig;
  camera.layers.enable(0);

  // Pass 3: Screen-space Cartoon Ink Outline + Lens Blur DOF + Color Grade!
  postMat.uniforms.focus.value = camera.position.distanceTo(focusPos);
  postMat.uniforms.cInf.value = cInf;
  postMat.uniforms.fogC.value.set(mood.fogC);
  postMat.uniforms.top.value.set(mood.top);
  postMat.uniforms.hor.value.set(mood.hor);
  postMat.uniforms.sat.value = mood.sat;
  postMat.uniforms.lift.value = mood.lift;
  postMat.uniforms.tint.value.set(mood.tint);
  postMat.uniforms.flash.value = flashAmt;
  postMat.uniforms.stars.value = mood.stars;
  postMat.uniforms.sunDisc.value = mood.sunDisc;
  postMat.uniforms.sunC.value.set(mood.sun);
  postMat.uniforms.invProj.value.copy(camera.projectionMatrixInverse);
  postMat.uniforms.camW.value.copy(camera.matrixWorld);

  renderer.setRenderTarget(null);
  renderer.render(postScene, postCam);
}

const totalFrames = Math.max(1, Math.ceil(totalDuration * FPS));
for (let f = 0; f < totalFrames; f++) {
  renderFrame(f / FPS, f);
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

  // Classic viral Rick Clips / 2D-in-3D bold white caption with crisp dark outline, 2-3 words at a time!
  const lines = [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${OUT_W}`,
    `PlayResY: ${OUT_H}`,
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    'Style: Viral,DejaVu Sans,54,&H00FFFFFF,&H00FFFFFF,&H00201628,&H80000000,-1,0,0,0,100,100,0,0,1,6,2,2,36,36,245,1',
    'Style: SpeakerTag,DejaVu Sans,30,&H0047E3FF,&H00FFFFFF,&H00201628,&H80000000,-1,0,0,0,100,100,0,0,1,4,1,2,36,36,335,1',
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];

  for (const sc of timeline) {
    const speakerLabel = sc.voiceSpeaker !== 'Narator' ? nameById[sc.voiceSpeaker] || sc.voiceSpeaker : null;
    if (speakerLabel) {
      lines.push(`Dialogue: 1,${fmt(sc.start)},${fmt(sc.end)},SpeakerTag,,0,0,0,,${speakerLabel}`);
    }
    const words = sc.text.split(/\s+/).filter(Boolean);
    if (!words.length) continue;
    const chunks = [];
    for (let i = 0; i < words.length; i += 3) {
      chunks.push(words.slice(i, i + 3).join(' '));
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
      form.append('video', new Blob([bytes], { type: 'video/mp4' }), 'anshel-2d3d-viral.mp4');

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

const sandbox = await mkdtemp(join(tmpdir(), 'anshel-2d3d-'));
const framesDir = join(sandbox, 'frames');
await mkdir(framesDir, { recursive: true });

try {
  console.log(`[1/4] Menulis skrip viral 2D-in-3D (9 adegan, ~55 dtk) untuk topik: "${topic}"...`);
  const story = await generateViralStory(topic, newsBrief);
  const zonesUsed = Array.from(new Set(story.scenes.map((s) => s.zone))).join(', ');
  console.log(
    `[1/4] Judul: "${story.title}" | Zona: [${zonesUsed}] | Cast: ${story.cast.map((c) => `${c.name}(${c.voiceName})`).join(', ')}`
  );

  console.log('[2/4] Mensintesis dubbing Multi-Speaker Google AI Voice (gemini-3.8-flash-tts)...');
  const tts = await synthesizeMultiSpeakerVoice(story, sandbox);
  const totalDuration = tts.duration + 0.35;
  const timeline = alignScenesToAudioPauses(story.scenes, tts.envelope, totalDuration, RENDER_FPS);

  console.log(`[3/4] Merender animasi viral 2D-in-3D Three.js (${Math.ceil(totalDuration * RENDER_FPS)} frame @ ${RENDER_FPS}fps)...`);
  const stageHtml = buildViral2D3DStageHtml(story, timeline, totalDuration, tts.envelope);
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
        await writeFile(join(framesDir, `frame_${String(idx).padStart(5, '0')}.jpg`), buf);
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
    if (urlObj.pathname === '/viral-2d3d-rig.mjs') {
      filePath = resolve('scripts/viral-2d3d-rig.mjs');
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
    throw new Error(`Render Three.js 2D-in-3D gagal, hanya menghasilkan ${frameCount} frame.`);
  }
  console.log(`[3/4] Render 2D-in-3D selesai: ${frameCount} frame!`);

  for (let s = 0; s < timeline.length; s++) {
    const midSec = timeline[s].start + timeline[s].duration * 0.5;
    const midFrame = Math.min(frameCount - 1, Math.max(0, Math.floor(midSec * RENDER_FPS)));
    const fPath = join(framesDir, `frame_${String(midFrame).padStart(5, '0')}.jpg`);
    if (existsSync(fPath)) await writeFile(join(outDir, `preview-frame-${s}.jpg`), await readFile(fPath));
  }

  console.log('[4/4] Menggabungkan video 2D-in-3D + Multi-Speaker Google AI Voice + musik latar + subtitle viral...');
  const mixedAudio = join(sandbox, 'mixed.aac');
  const bgExpr =
    '0.022*sin(2*PI*261.63*t)*pow(0.5+0.5*sin(2*PI*1.3*t),2)+0.015*sin(2*PI*329.63*t)+0.012*sin(2*PI*392*t)';
  await execFileAsync('ffmpeg', [
    '-v', 'error', '-y',
    '-i', tts.wavPath,
    '-f', 'lavfi', '-t', totalDuration.toFixed(2),
    '-i', `aevalsrc='${bgExpr}':s=44100`,
    '-filter_complex', '[0:a]volume=1.30[v];[1:a]lowpass=f=850,volume=0.16[bg];[v][bg]amix=inputs=2:duration=first:dropout_transition=2[out]',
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
    source: newsBrief ? { url: newsBrief.url, published: new Date(newsBrief.published).toISOString() } : null,
    title: story.title,
    caption: story.caption + (newsBrief ? '\nSumber: ' + newsBrief.url : ''),
    zones: Array.from(new Set(story.scenes.map((s) => s.zone))),
    cast: story.cast.map((c) => `${c.name} (${c.voiceName})`),
    multiSpeaker: tts.multiSpeaker,
    engine: 'Three.js 2D-in-3D Technology Park + Multi-Speaker Google AI Voice',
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
      `🎬 Episode Viral Three.js 2D-in-3D (Ink-Outline + DOF + Multi-Speaker Google AI Voice) beres, Bos! (${metadata.durationSeconds} dtk)\nTopik: ${topic}`
    );

    const hanaText = [
      `Halo Bos Dika! Episode animasi viral Three.js 2D-in-3D (${metadata.durationSeconds} dtk) dari Galih udah siap nih (ID: ${releaseId}).`,
      '',
      `📌 Usulan Judul:`,
      metadata.title,
      '',
      `📝 Caption:`,
      metadata.caption,
      '',
      `Gimana Bos, gaya 2D-in-3D ink-outline ini udah cocok buat langsung Hana rilis ke sosmed?`,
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
    console.log('[4/4] Video 2D-in-3D terkirim oleh Galih & approval card terkirim oleh Hana!');
  }
} finally {
  await rm(sandbox, { recursive: true, force: true });
}
