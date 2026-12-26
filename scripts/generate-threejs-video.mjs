import { spawn, execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { createCloudStore } from '../server/cloud-store.ts';
import { callGemini } from '../server/native-automation.ts';
import { configuredOfficeBots, sendOfficeBotMessage } from '../server/telegram-office.ts';

const execFileAsync = promisify(execFile);
const env = process.env;
const topic = (process.argv[2] || env.VIDEO_TOPIC || 'Fakta seru kerja bareng tim AI di kantor virtual').trim();
const requestedVoice = (env.VIDEO_VOICE || 'male').toLowerCase() === 'female' ? 'female' : 'male';
const outDir = resolve('dist-video');
const FPS = 24;

await mkdir(outDir, { recursive: true });

async function generateStoryboard(videoTopic) {
  const prompt = [
    'Kamu adalah Galih (Produser Video 3D Three.js) dan Hana (Strategis Sosmed) di Anshel Virtual Tech.',
    `Buatkan naskah video animasi 3D vertikal (9:16) bergaya viral TikTok/Reels/Shorts tentang topik: "${videoTopic}".`,
    '',
    'ATURAN KETAT:',
    '1. Bahasa Indonesia sehari-hari yang SUPER NATURAL untuk dibacakan voice-over (bukan bahasa buku/formal, enak didengar saat didubbing).',
    '2. Tepat 4 scene berurutan: Scene 1 = Hook kuat 3 detik pertama; Scene 2-3 = Isi menarik & konkret; Scene 4 = Penutup + CTA singkat.',
    '3. Setiap narration 10-20 kata saja agar total video pas 22-32 detik.',
    '4. Pilih visualType dari daftar ini saja: "rocket", "globe", "chart", "spark", "clock", "trophy".',
    '5. Pilih cameraMove dari daftar ini saja: "orbit", "zoom-in", "hero-low", "pan-right", "dramatic-push".',
    '6. Pilih accentColor hex cerah yang cocok dengan mood topik (misal "#38bdf8", "#f472b6", "#22c55e", "#f59e0b", "#a855f7").',
    '7. Balas HANYA JSON valid dengan struktur:',
    '{"title":"Judul viral singkat maks 70 karakter","caption":"Caption sosmed 1-2 kalimat + 4 hashtag relevan","badge":"Label pendek 2-3 kata","accentColor":"#38bdf8","scenes":[{"narration":"...","visualType":"spark","cameraMove":"zoom-in"}]}',
  ].join('\n');

  const res = await callGemini(
    env,
    {
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.85,
        maxOutputTokens: 1200,
        responseMimeType: 'application/json',
      },
    },
    { timeoutMs: 25000 }
  );

  if (res.ok && res.text) {
    try {
      const parsed = JSON.parse(res.text);
      if (parsed?.title && Array.isArray(parsed.scenes) && parsed.scenes.length >= 2) {
        return {
          title: String(parsed.title).trim().slice(0, 95),
          caption: String(parsed.caption || parsed.title).trim().slice(0, 600),
          badge: String(parsed.badge || 'ANSHEL 3D').trim().slice(0, 26),
          accentColor: /^#[0-9a-f]{6}$/i.test(parsed.accentColor || '') ? parsed.accentColor : '#38bdf8',
          scenes: parsed.scenes.slice(0, 5).map((s) => ({
            narration: String(s.narration || '').trim().slice(0, 220),
            visualType: String(s.visualType || 'spark'),
            cameraMove: String(s.cameraMove || 'orbit'),
          })),
        };
      }
    } catch {
      // fall through to clean fallback
    }
  }

  return {
    title: `${topic.slice(0, 65)} #Shorts`,
    caption: `${topic}\n\nGimana menurut kalian? Tulis di komentar ya! #AnshelVirtual #3DAnimation #Shorts #FaktaUnik`,
    badge: 'ANSHEL 3D',
    accentColor: '#38bdf8',
    scenes: [
      {
        narration: `Pernah kepikiran nggak soal ${topic}? Ini fakta menarik yang jarang dibahas.`,
        visualType: 'spark',
        cameraMove: 'zoom-in',
      },
      {
        narration: 'Kalau dilihat lebih dekat, kuncinya ada di konsistensi eksekusi setiap hari.',
        visualType: 'chart',
        cameraMove: 'orbit',
      },
      {
        narration: 'Dengan sistem yang rapi dan tim yang kompak, hasilnya bisa jauh lebih cepat terasa.',
        visualType: 'rocket',
        cameraMove: 'hero-low',
      },
      {
        narration: 'Menurut kamu gimana? Jangan lupa simpan video ini dan tulis pendapatmu di komentar ya!',
        visualType: 'trophy',
        cameraMove: 'dramatic-push',
      },
    ],
  };
}

async function synthesizeVoiceOver(text, outMp3, voiceGender) {
  const voiceName = voiceGender === 'female' ? 'id-ID-GadisNeural' : 'id-ID-ArdiNeural';
  await execFileAsync('edge-tts', [
    '--voice',
    voiceName,
    '--rate=+4%',
    '--text',
    text,
    '--write-media',
    outMp3,
  ]);
  const { stdout } = await execFileAsync('ffprobe', [
    '-v',
    'error',
    '-show_entries',
    'format=duration',
    '-of',
    'default=noprint_wrappers=1:nokey=1',
    outMp3,
  ]);
  const dur = Number.parseFloat(stdout.trim());
  return Number.isFinite(dur) && dur > 0.4 ? dur : 3.5;
}

async function sendTelegramVideo(token, chatId, mp4Path, caption) {
  const bytes = await readFile(mp4Path);
  const form = new FormData();
  form.append('chat_id', String(chatId));
  form.append('caption', caption.slice(0, 1000));
  form.append('supports_streaming', 'true');
  form.append('video', new Blob([bytes], { type: 'video/mp4' }), 'anshel-3d-video.mp4');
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

const sandbox = await mkdtemp(join(tmpdir(), 'anshel-3d-vid-'));
let browser;
let server;

try {
  console.log('[1/4] Membuat naskah & storyboard 3D untuk topik:', topic);
  const storyboard = await generateStoryboard(topic);
  console.log('[1/4] Judul:', storyboard.title, '| Scenes:', storyboard.scenes.length);

  console.log('[2/4] Generate voice-over neural bahasa Indonesia...');
  const sceneTracks = [];
  const concatList = [];
  let totalDuration = 0;

  // 0.25s silence spacer for crisp scene pacing
  const silencePath = join(sandbox, 'silence.wav');
  await execFileAsync('ffmpeg', [
    '-v', 'error', '-y',
    '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo',
    '-t', '0.25',
    silencePath,
  ]);

  for (let i = 0; i < storyboard.scenes.length; i++) {
    const sc = storyboard.scenes[i];
    const mp3Path = join(sandbox, `scene-${i}.mp3`);
    const wavPath = join(sandbox, `scene-${i}.wav`);
    const dur = await synthesizeVoiceOver(sc.narration, mp3Path, requestedVoice);
    await execFileAsync('ffmpeg', [
      '-v', 'error', '-y', '-i', mp3Path, '-ar', '44100', '-ac', '2', wavPath,
    ]);
    sceneTracks.push({
      ...sc,
      start: totalDuration,
      duration: dur + 0.25,
      words: sc.narration.split(/\s+/).filter(Boolean),
    });
    concatList.push(`file '${wavPath}'`, `file '${silencePath}'`);
    totalDuration += dur + 0.25;
  }

  const concatTxt = join(sandbox, 'concat.txt');
  await writeFile(concatTxt, concatList.join('\n') + '\n');
  const voiceWav = join(sandbox, 'voice.wav');
  await execFileAsync('ffmpeg', [
    '-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', concatTxt, '-c', 'copy', voiceWav,
  ]);

  // Mix natural voice-over with subtle warm ambient synth pad
  const finalAudio = join(sandbox, 'mixed.aac');
  await execFileAsync('ffmpeg', [
    '-v', 'error', '-y',
    '-i', voiceWav,
    '-f', 'lavfi', '-t', String(totalDuration.toFixed(2)),
    '-i', 'aevalsrc=0.025*sin(2*PI*174.61*t)+0.018*sin(2*PI*220*t)+0.012*sin(2*PI*261.63*t):s=44100',
    '-filter_complex', '[0:a]volume=1.15[v];[1:a]lowpass=f=600,volume=0.35[bg];[v][bg]amix=inputs=2:duration=first:dropout_transition=2[out]',
    '-map', '[out]', '-c:a', 'aac', '-b:a', '128k',
    finalAudio,
  ]);

  console.log(`[3/4] Render animasi 3D Three.js (${totalDuration.toFixed(1)}s @ ${FPS}fps)...`);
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
  await page.evaluate(({ voice, accentColor }) => window.configureActorStyle({ voice, accentColor }), {
    voice: requestedVoice,
    accentColor: storyboard.accentColor,
  });

  const outputMp4 = join(outDir, 'video.mp4');
  const totalFrames = Math.ceil(totalDuration * FPS);

  const ffmpeg = spawn(
    'ffmpeg',
    [
      '-v', 'error', '-y',
      '-f', 'image2pipe', '-framerate', String(FPS), '-vcodec', 'mjpeg', '-i', 'pipe:0',
      '-i', finalAudio,
      '-map', '0:v', '-map', '1:a',
      '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-crf', '23',
      '-c:a', 'copy', '-shortest', '-movflags', '+faststart',
      outputMp4,
    ],
    { stdio: ['pipe', 'ignore', 'inherit'] }
  );
  const ffmpegClosed = once(ffmpeg, 'close');

  for (let f = 0; f < totalFrames; f++) {
    const t = f / FPS;
    const scIdx = sceneTracks.findIndex((s) => t >= s.start && t < s.start + s.duration);
    const sc = sceneTracks[scIdx >= 0 ? scIdx : sceneTracks.length - 1];
    const localT = Math.max(0, t - sc.start);
    const progress = Math.min(1, localT / sc.duration);
    const activeWordIndex = Math.min(
      sc.words.length - 1,
      Math.floor((localT / Math.max(0.2, sc.duration - 0.25)) * sc.words.length)
    );
    const speaking = localT < sc.duration - 0.22;
    const voiceEnergy = speaking ? 0.35 + 0.55 * Math.abs(Math.sin(t * 17.5) * Math.cos(t * 7.2)) : 0.05;

    const b64 = await page.evaluate(
      (args) => window.renderVideoFrame(args),
      {
        globalTime: t,
        sceneProgress: progress,
        visualType: sc.visualType,
        cameraMove: sc.cameraMove,
        voiceEnergy,
        badge: storyboard.badge,
        words: sc.words,
        activeWordIndex,
        titleHook: storyboard.title,
        accentColor: storyboard.accentColor,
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
    voice: requestedVoice,
    durationSeconds: Number(totalDuration.toFixed(1)),
    artifactRunId: env.GITHUB_RUN_ID || null,
    status: 'pending_approval',
    createdAt: Date.now(),
  };
  await writeFile(join(outDir, 'metadata.json'), JSON.stringify(metadata, null, 2));
  console.log('[4/4] Render selesai:', outputMp4, `(${totalDuration.toFixed(1)}s)`);

  // Save release record in PostgreSQL + send to Telegram via Galih & Hana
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
      `🎬 Render 3D Three.js beres, Bos! (${metadata.durationSeconds} dtk · VO ${requestedVoice === 'female' ? 'Gadis' : 'Ardi'} Neural)\nTopik: ${topic}`
    );

    const hanaText = [
      `Halo Bos Dika! Video dari Galih udah siap nih buat dirilis (ID: ${releaseId}).`,
      '',
      `📌 Usulan Judul:`,
      metadata.title,
      '',
      `📝 Caption:`,
      metadata.caption,
      '',
      `Gimana Bos, judul & videonya udah oke buat di-upload ke sosmed (YouTube Shorts / TikTok / Instagram Reels)?`,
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
    console.log('[4/4] Video terkirim oleh Galih & approval card terkirim oleh Hana!');
  }
} finally {
  await browser?.close().catch(() => {});
  if (server) await new Promise((r) => server.close(r));
  await rm(sandbox, { recursive: true, force: true });
}
