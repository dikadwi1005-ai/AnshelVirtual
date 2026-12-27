import { spawn, execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { callGemini } from '../server/native-automation.ts';
import { configuredOfficeBots, sendOfficeBotMessage } from '../server/telegram-office.ts';

const execFileAsync = promisify(execFile);
const env = process.env;
const topic = (process.argv[2] || env.VIDEO_TOPIC || 'Kenapa kerja pakai tim AI jauh lebih cepat dari kerja sendirian').trim();
const outDir = resolve('dist-video');
const FPS = 24;

await mkdir(outDir, { recursive: true });

async function generateDialogueStoryboard(videoTopic) {
  const prompt = [
    'Kamu adalah penulis naskah YouTube Shorts / TikTok animasi 3D kartun Indonesia yang SANGAT VIRAL (gaya dialog 2 karakter lucu, cepat, ekspresif, dan interaktif).',
    `Topik video: "${videoTopic}".`,
    '',
    'KARAKTER (wajib saling menyahut & bereaksi, BUKAN monolog):',
    '- speaker="male" (Galih, cowok santai, ekspresif, suka penasaran/kaget, gaya bicara cowok Indonesia: "Eh seriusan?", "Lah kok bisa?", "Gokil sih!").',
    '- speaker="female" (Alya, cewek cerdas, ceria, cepat tanggap, suka jelasin pakai gaya santai: "Iya dong!", "Nih liat nih!", "Nah itu bedanya!").',
    '',
    'ATURAN KETAT:',
    '1. Buat TEPAT 6 beat dialog bergantian antara Galih ("male") dan Alya ("female") — mulai dari HOOK langsung di detik 0 (masalah/pertanyaan bikin penasaran), lalu reaksi kaget, lalu penjelasan/demonstrasi 3D, lalu hasil gokil, lalu penutup/CTA singkat.',
    '2. Tiap kalimat WAJIB PENDEK & NATURAL seperti ngobrol beneran di tongkrongan/kantor (8-16 kata per beat) agar total video pas 22-30 detik dengan pacing cepat ala YouTube Shorts!',
    '3. Pilih emotionA (emosi Galih) & emotionB (emosi Alya) dari: "neutral", "shock", "stress", "excited", "happy".',
    '4. Pilih shot dari: "two-shot", "closeup-a", "closeup-b", "prop-zoom", "reaction-punch". Gunakan shot-reverse-shot yang bervariasi!',
    '5. Pilih propType dari: "none", "chaos", "idea", "ai", "rocket", "growth".',
    '6. Balas HANYA JSON valid:',
    '{"title":"Judul viral singkat maks 65 karakter","caption":"Caption seru 1-2 kalimat + 4 hashtag","hookBanner":"HOOK 3-5 KATA","beats":[{"speaker":"male","line":"...","emotionA":"stress","emotionB":"neutral","shot":"closeup-a","propType":"chaos"}]}',
  ].join('\n');

  const res = await callGemini(
    env,
    {
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.9,
        maxOutputTokens: 1500,
        responseMimeType: 'application/json',
      },
    },
    { timeoutMs: 25000 }
  );

  if (res.ok && res.text) {
    try {
      const parsed = JSON.parse(res.text);
      if (parsed?.title && Array.isArray(parsed.beats) && parsed.beats.length >= 4) {
        return {
          title: String(parsed.title).trim().slice(0, 95),
          caption: String(parsed.caption || parsed.title).trim().slice(0, 600),
          hookBanner: String(parsed.hookBanner || parsed.title).trim().slice(0, 34),
          beats: parsed.beats.slice(0, 6).map((b, i) => ({
            speaker: b.speaker === 'female' ? 'female' : b.speaker === 'male' ? 'male' : i % 2 === 0 ? 'male' : 'female',
            line: String(b.line || '').trim().slice(0, 180),
            emotionA: String(b.emotionA || 'neutral'),
            emotionB: String(b.emotionB || 'neutral'),
            shot: String(b.shot || (i % 2 === 0 ? 'closeup-a' : 'closeup-b')),
            propType: String(b.propType || 'none'),
          })),
        };
      }
    } catch {
      // fall through
    }
  }

  return {
    title: `${topic.slice(0, 60)} #Shorts`,
    caption: `${topic}\n\nKamu tim kerja sendiri atau dibantu AI nih? Komen di bawah! #AnshelVirtual #Animasi3D #Shorts #FaktaUnik`,
    hookBanner: 'KOK BISA SECEPAT INI?!',
    beats: [
      {
        speaker: 'male',
        line: 'Alya, seriusan deh! Kok kerjaan numpuk segini banyak nggak kelar-kelar ya?',
        emotionA: 'stress',
        emotionB: 'neutral',
        shot: 'closeup-a',
        propType: 'chaos',
      },
      {
        speaker: 'female',
        line: 'Lah, kamu masih kerjain semuanya sendirian satu-satu, Galih? Pantesan capek!',
        emotionA: 'shock',
        emotionB: 'shock',
        shot: 'closeup-b',
        propType: 'chaos',
      },
      {
        speaker: 'female',
        line: 'Coba bagi tugasnya ke tim AI! Riset, draf, sampai jadwal langsung jalan barengan.',
        emotionA: 'neutral',
        emotionB: 'excited',
        shot: 'two-shot',
        propType: 'idea',
      },
      {
        speaker: 'male',
        line: 'Wih, jadi kayak punya studio sendiri yang jalan otomatis dong?!',
        emotionA: 'excited',
        emotionB: 'happy',
        shot: 'prop-zoom',
        propType: 'ai',
      },
      {
        speaker: 'female',
        line: 'Persis! Kerjaan yang biasanya makan seharian, sekarang beres dalam hitungan menit.',
        emotionA: 'happy',
        emotionB: 'excited',
        shot: 'closeup-b',
        propType: 'rocket',
      },
      {
        speaker: 'male',
        line: 'Gokil sih! Kalian udah nyobain cara ini belum? Tulis di komentar ya!',
        emotionA: 'happy',
        emotionB: 'happy',
        shot: 'two-shot',
        propType: 'growth',
      },
    ],
  };
}

function parseVttTime(ts) {
  const m = /(\d+):(\d+):(\d+)[.,](\d+)/.exec(ts.trim());
  if (!m) return 0;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]) / 1000;
}

function parseVttCues(vttText) {
  const cues = [];
  const blocks = vttText.split(/\r?\n\r?\n/);
  for (const block of blocks) {
    const lines = block.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const timeIdx = lines.findIndex((l) => l.includes('-->'));
    if (timeIdx < 0) continue;
    const [startRaw, endRaw] = lines[timeIdx].split('-->');
    const text = lines.slice(timeIdx + 1).join(' ').replace(/<[^>]+>/g, '').trim();
    if (!text) continue;
    cues.push({ start: parseVttTime(startRaw), end: parseVttTime(endRaw), text });
  }
  return cues;
}

async function synthesizeBeat(beat, idx, sandbox) {
  const voiceName = beat.speaker === 'female' ? 'id-ID-GadisNeural' : 'id-ID-ArdiNeural';
  const emo = beat.speaker === 'female' ? beat.emotionB : beat.emotionA;
  const pitch = emo === 'excited' || emo === 'shock' ? '+4Hz' : emo === 'stress' ? '-2Hz' : '+1Hz';
  const rate = emo === 'excited' || emo === 'shock' ? '+10%' : '+7%';

  const mp3Path = join(sandbox, `beat-${idx}.mp3`);
  const wavPath = join(sandbox, `beat-${idx}.wav`);
  const vttPath = join(sandbox, `beat-${idx}.vtt`);

  await execFileAsync('edge-tts', [
    '--voice', voiceName,
    `--rate=${rate}`,
    `--pitch=${pitch}`,
    '--text', beat.line,
    '--write-media', mp3Path,
    '--write-subtitles', vttPath,
  ]);

  // Trim leading/trailing silence slightly for snappy YouTube Shorts pacing
  await execFileAsync('ffmpeg', [
    '-v', 'error', '-y', '-i', mp3Path,
    '-af', 'silenceremove=start_periods=1:start_silence=0.05:start_threshold=-45dB',
    '-ar', '44100', '-ac', '2', wavPath,
  ]);

  const { stdout } = await execFileAsync('ffprobe', [
    '-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', wavPath,
  ]);
  const dur = Math.max(0.6, Number.parseFloat(stdout.trim()) || 2.5);
  const vttRaw = await readFile(vttPath, 'utf8').catch(() => '');
  const cues = parseVttCues(vttRaw);

  // Build exact word timeline from cues (or evenly distributed fallback)
  const words = beat.line.split(/\s+/).filter(Boolean);
  let wordTimings = [];
  if (cues.length > 0) {
    for (const cue of cues) {
      const cw = cue.text.split(/\s+/).filter(Boolean);
      const span = Math.max(0.08, cue.end - cue.start);
      cw.forEach((w, wi) => {
        wordTimings.push({
          word: w,
          start: cue.start + (wi / cw.length) * span,
          end: cue.start + ((wi + 1) / cw.length) * span,
        });
      });
    }
  }
  if (wordTimings.length === 0) {
    wordTimings = words.map((w, wi) => ({
      word: w,
      start: (wi / words.length) * dur,
      end: ((wi + 1) / words.length) * dur,
    }));
  }

  return { wavPath, duration: dur, wordTimings };
}

async function sendTelegramVideo(token, chatId, mp4Path, caption) {
  const bytes = await readFile(mp4Path);
  const form = new FormData();
  form.append('chat_id', String(chatId));
  form.append('caption', caption.slice(0, 1000));
  form.append('supports_streaming', 'true');
  form.append('video', new Blob([bytes], { type: 'video/mp4' }), 'anshel-3d-shorts.mp4');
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

const sandbox = await mkdtemp(join(tmpdir(), 'anshel-3d-v2-'));
let browser;
let server;

try {
  console.log('[1/4] Membuat naskah dialog 2 karakter (Galih & Alya) untuk topik:', topic);
  const storyboard = await generateDialogueStoryboard(topic);
  console.log('[1/4] Judul:', storyboard.title, '| Beats:', storyboard.beats.length);

  console.log('[2/4] Generate dual-voice neural dubbing (Ardi + Gadis) & SFX...');
  const gapSec = 0.14;
  const gapPath = join(sandbox, 'gap.wav');
  // Subtle crisp pop/whoosh cue between dialogue cuts
  await execFileAsync('ffmpeg', [
    '-v', 'error', '-y',
    '-f', 'lavfi', '-i', `aevalsrc=0.06*sin(2*PI*(520+1800*t)*t)*exp(-22*t):s=44100:d=${gapSec}`,
    '-ac', '2', gapPath,
  ]);

  const beatTracks = [];
  const concatLines = [];
  let totalDuration = 0;

  for (let i = 0; i < storyboard.beats.length; i++) {
    const beat = storyboard.beats[i];
    const synth = await synthesizeBeat(beat, i, sandbox);
    beatTracks.push({
      ...beat,
      start: totalDuration,
      duration: synth.duration + gapSec,
      speechDuration: synth.duration,
      words: synth.wordTimings.map((w) => w.word),
      wordTimings: synth.wordTimings,
    });
    concatLines.push(`file '${synth.wavPath}'`, `file '${gapPath}'`);
    totalDuration += synth.duration + gapSec;
  }

  const concatTxt = join(sandbox, 'concat.txt');
  await writeFile(concatTxt, concatLines.join('\n') + '\n');
  const voiceWav = join(sandbox, 'voice.wav');
  await execFileAsync('ffmpeg', [
    '-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', concatTxt, '-c', 'copy', voiceWav,
  ]);

  // Upbeat rhythmic background synth pulse mixed softly under dialogue
  const finalAudio = join(sandbox, 'mixed.aac');
  const beatExpr =
    '0.035*sin(2*PI*130.81*t)*pow(0.5+0.5*sin(2*PI*2*t),3)' +
    '+0.022*sin(2*PI*261.63*t)*pow(0.5+0.5*sin(2*PI*4*t),4)' +
    '+0.016*sin(2*PI*329.63*t)*pow(0.5+0.5*sin(2*PI*2*t+1.5),2)';
  await execFileAsync('ffmpeg', [
    '-v', 'error', '-y',
    '-i', voiceWav,
    '-f', 'lavfi', '-t', String(totalDuration.toFixed(2)),
    '-i', `aevalsrc='${beatExpr}':s=44100`,
    '-filter_complex', '[0:a]volume=1.25[v];[1:a]lowpass=f=900,volume=0.38[bg];[v][bg]amix=inputs=2:duration=first:dropout_transition=2[out]',
    '-map', '[out]', '-c:a', 'aac', '-b:a', '128k',
    finalAudio,
  ]);

  console.log(`[3/4] Render animasi 3D 2-karakter interaktif (${totalDuration.toFixed(1)}s @ ${FPS}fps)...`);
  const stageHtml = await readFile(resolve('scripts/threejs-video-stage.html'));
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
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(stageHtml);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;

  const { chromium } = await import('playwright');
  browser = await chromium.launch({
    headless: true,
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
  });
  const page = await browser.newPage({ viewport: { width: 720, height: 1280 } });
  await page.goto(origin, { waitUntil: 'networkidle' });

  const outputMp4 = join(outDir, 'video.mp4');
  const totalFrames = Math.ceil(totalDuration * FPS);

  const ffmpeg = spawn(
    'ffmpeg',
    [
      '-v', 'error', '-y',
      '-f', 'image2pipe', '-framerate', String(FPS), '-vcodec', 'mjpeg', '-i', 'pipe:0',
      '-i', finalAudio,
      '-map', '0:v', '-map', '1:a',
      '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-crf', '22',
      '-c:a', 'copy', '-shortest', '-movflags', '+faststart',
      outputMp4,
    ],
    { stdio: ['pipe', 'ignore', 'inherit'] }
  );
  const ffmpegClosed = once(ffmpeg, 'close');

  for (let f = 0; f < totalFrames; f++) {
    const t = f / FPS;
    const bIdx = beatTracks.findIndex((b) => t >= b.start && t < b.start + b.duration);
    const beat = beatTracks[bIdx >= 0 ? bIdx : beatTracks.length - 1];
    const localT = Math.max(0, t - beat.start);
    const progress = Math.min(1, localT / beat.duration);

    let activeWordIndex = beat.wordTimings.findIndex((w) => localT >= w.start && localT <= w.end);
    if (activeWordIndex < 0) {
      activeWordIndex = Math.min(
        beat.words.length - 1,
        Math.floor((localT / Math.max(0.2, beat.speechDuration)) * beat.words.length)
      );
    }

    const speaking = localT < beat.speechDuration;
    const voiceEnergy = speaking ? 0.35 + 0.6 * Math.abs(Math.sin(t * 19.2) * Math.cos(t * 8.4)) : 0.04;

    const b64 = await page.evaluate(
      (args) => window.renderDialogueFrame(args),
      {
        globalTime: t,
        sceneProgress: progress,
        speaker: beat.speaker,
        speakerName: beat.speaker === 'female' ? 'Alya' : 'Galih',
        emotionA: beat.emotionA,
        emotionB: beat.emotionB,
        propType: beat.propType,
        shot: beat.shot,
        voiceEnergy,
        words: beat.words,
        activeWordIndex,
        hookTitle: storyboard.hookBanner,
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
    title: storyboard.title,
    caption: storyboard.caption,
    durationSeconds: Number(totalDuration.toFixed(1)),
    artifactRunId: env.GITHUB_RUN_ID || null,
    status: 'pending_approval',
    createdAt: Date.now(),
  };
  await writeFile(join(outDir, 'metadata.json'), JSON.stringify(metadata, null, 2));
  console.log('[4/4] Render v2 selesai:', outputMp4, `(${totalDuration.toFixed(1)}s)`);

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
      `🎬 Video 3D Interaktif v2 beres, Bos! (${metadata.durationSeconds} dtk · Dialog 2 Karakter Galih & Alya · Shot-Reverse-Shot)\nTopik: ${topic}`
    );

    const hanaText = [
      `Halo Bos Dika! Versi baru video 3D interaktif dari Galih udah siap nih (ID: ${releaseId}).`,
      '',
      `📌 Usulan Judul:`,
      metadata.title,
      '',
      `📝 Caption:`,
      metadata.caption,
      '',
      `Gimana Bos, interaksi & judulnya udah oke buat di-upload ke sosmed?`,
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
    console.log('[4/4] Video v2 terkirim oleh Galih & approval card terkirim oleh Hana!');
  }
} finally {
  await browser?.close().catch(() => {});
  if (server) await new Promise((r) => server.close(r));
  await rm(sandbox, { recursive: true, force: true });
}
