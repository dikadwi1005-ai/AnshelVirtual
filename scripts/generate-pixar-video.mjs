import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { configuredOfficeBots, sendOfficeBotMessage } from '../server/telegram-office.ts';

const execFileAsync = promisify(execFile);
const env = process.env;
const geminiKey = String(env.GEMINI_API_KEY || '').trim();
const hfToken = String(env.HF_TOKEN || '').trim();
if (!geminiKey) throw new Error('GEMINI_API_KEY wajib diisi.');
if (!hfToken) throw new Error('HF_TOKEN wajib diisi untuk generate gambar 3D Pixar FLUX.1.');

const topic = (
  process.argv[2] ||
  env.VIDEO_TOPIC ||
  'Paket COD Bu Endang nyasar ke rumah tetangga yang pelit'
).trim();
const voiceGender = (env.VIDEO_VOICE || 'male').toLowerCase() === 'female' ? 'female' : 'male';
const outDir = resolve('dist-video');
const FPS = 24;
const W = 720;
const H = 1280;

const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models/';
const FLUX_SPACE = 'https://black-forest-labs-flux-1-schnell.hf.space';

await mkdir(outDir, { recursive: true });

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

async function generatePixarStory(videoTopic) {
  const prompt = [
    'Kamu adalah penulis cerita pendek animasi 3D Pixar Indonesia bergaya @TinyFabelWorld (cerita lucu/relatable keseharian Indonesia, penuh ekspresi, dengan ending plot twist yang bikin penonton komen).',
    `Topik cerita: "${videoTopic}".`,
    '',
    'ATURAN KETAT:',
    '1. Buat TEPAT 5 adegan berurutan (Hook -> Kejadian -> Reaksi Kocak -> Eskalasi -> Plot Twist Ending).',
    '2. Setiap adegan punya `narration` bahasa Indonesia lisan yang SANGAT NATURAL, santai, seru seperti cerita teman di YouTube Shorts (10-16 kata per adegan, total 22-30 detik).',
    '3. Definisikan `characterStyle` (bahasa Inggris, 1-2 kalimat) yang SANGAT SPESIFIK untuk menjaga konsistensi wajah, rambut, dan warna baju karakter utama di semua 5 adegan (misal: "young Indonesian courier man with spiky black hair in a bright orange zip jacket and gray pants, and a middle-aged Indonesian woman wearing a cream hijab and maroon floral daster dress").',
    '4. Setiap adegan punya `sceneVisual` (bahasa Inggris): deskripsikan aksi, ekspresi wajah (surprised, laughing, annoyed, shocked, smug), properti, dan sudut kamera (close-up, medium shot, wide shot) di lingkungan rumah/komplek/kantor Indonesia yang CERAH dan PENUH WARNA (bright warm daylight, sunny Indonesian neighborhood). JANGAN minta teks di dalam gambar.',
    '5. Pilih `motion` dari: "zoom-in", "zoom-out", "pan-left", "pan-right".',
    '6. Balas HANYA JSON valid:',
    '{"title":"Judul viral maks 65 karakter","caption":"Caption lucu 1-2 kalimat + 4 hashtag (#aivideo #animasi #shorts)","characterStyle":"...","scenes":[{"narration":"...","sceneVisual":"...","motion":"zoom-in"}]}',
  ].join('\n');

  const data = await geminiPost(['gemini-3.5-flash-lite', 'gemini-3.7-flash', 'gemini-3.6-flash', 'gemini-2.5-flash-lite'], {
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: {
      temperature: 0.85,
      maxOutputTokens: 2400,
      responseMimeType: 'application/json',
    },
  });

  const parsed = JSON.parse(extractText(data));
  if (!parsed?.title || !Array.isArray(parsed.scenes) || parsed.scenes.length < 3) {
    throw new Error('Format cerita Gemini tidak valid.');
  }
  return {
    title: String(parsed.title).trim().slice(0, 95),
    caption: String(parsed.caption || parsed.title).trim().slice(0, 600),
    characterStyle: String(parsed.characterStyle || '').trim(),
    scenes: parsed.scenes.slice(0, 5).map((s, i) => ({
      narration: String(s.narration || '').trim().slice(0, 220),
      sceneVisual: String(s.sceneVisual || '').trim(),
      motion: ['zoom-in', 'zoom-out', 'pan-left', 'pan-right'].includes(s.motion)
        ? s.motion
        : ['zoom-in', 'pan-right', 'zoom-out', 'pan-left', 'zoom-in'][i % 5],
    })),
  };
}

/**
 * Generates ultra-natural Indonesian storytelling voice in ONE call via Google AI Gemini 3.8 Flash TTS.
 */
async function synthesizeGoogleAiVoice(fullText, sandbox) {
  const voiceName = voiceGender === 'female' ? 'Kore' : 'Puck';
  const models = ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts'];
  let lastErr;
  for (const model of models) {
    try {
      const data = await geminiPost(
        model,
        {
          contents: [{ parts: [{ text: fullText }] }],
          generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName } } },
          },
        },
        45_000
      );
      const audioPart = data?.candidates?.[0]?.content?.parts?.find((p) => p?.inlineData?.data);
      if (!audioPart) throw new Error(`No audio data from ${model}`);

      const rawBuf = Buffer.from(audioPart.inlineData.data, 'base64');
      const mime = String(audioPart.inlineData.mimeType || 'audio/wav').toLowerCase();
      const rawPath = join(sandbox, `voice-raw.${mime.includes('wav') ? 'wav' : 'pcm'}`);
      const wavPath = join(sandbox, 'voice.wav');
      await writeFile(rawPath, rawBuf);

      const inArgs = mime.includes('wav')
        ? ['-i', rawPath]
        : ['-f', 's16le', '-ar', '24000', '-ac', '1', '-i', rawPath];

      await execFileAsync('ffmpeg', [
        '-v', 'error', '-y',
        ...inArgs,
        '-af', 'silenceremove=start_periods=1:start_silence=0.05:start_threshold=-42dB',
        '-ar', '44100', '-ac', '2',
        wavPath,
      ]);
      const { stdout } = await execFileAsync('ffprobe', [
        '-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', wavPath,
      ]);
      return { wavPath, duration: Math.max(5.0, Number.parseFloat(stdout.trim()) || 22.0), model };
    } catch (err) {
      lastErr = err;
      console.warn(`[tts] ${model} failed:`, err instanceof Error ? err.message : String(err));
    }
  }
  throw lastErr || new Error('Google AI TTS gagal.');
}

/**
 * Generates a bright, crisp Disney/Pixar 3D CGI vertical frame via official FLUX.1-schnell ZeroGPU A100 Space.
 */
async function generateFluxPixarImage(promptText, seed, outPath) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const callRes = await fetch(`${FLUX_SPACE}/gradio_api/call/infer`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${hfToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ data: [promptText, seed, false, 576, 1024, 4] }),
        signal: AbortSignal.timeout(30_000),
      }).then((r) => r.json());

      if (!callRes?.event_id) throw new Error('FLUX Space did not return event_id');

      const sse = await fetch(`${FLUX_SPACE}/gradio_api/call/infer/${callRes.event_id}`, {
        headers: { Authorization: `Bearer ${hfToken}` },
        signal: AbortSignal.timeout(60_000),
      }).then((r) => r.text());

      const dataLine = sse.split('\n').find((l) => l.startsWith('data: ['));
      if (!dataLine) throw new Error(`FLUX SSE incomplete: ${sse.slice(0, 160)}`);
      const arr = JSON.parse(dataLine.slice(6));
      const imgUrl = arr?.[0]?.url;
      if (!imgUrl) throw new Error('FLUX output URL missing');

      const imgRes = await fetch(imgUrl, {
        headers: { Authorization: `Bearer ${hfToken}` },
        signal: AbortSignal.timeout(30_000),
      });
      if (!imgRes.ok) throw new Error(`Download image HTTP ${imgRes.status}`);
      const buf = Buffer.from(await imgRes.arrayBuffer());
      if (buf.length < 5000) throw new Error('Image too small');

      const webpPath = outPath.replace(/\.png$/, '.webp');
      await writeFile(webpPath, buf);
      // Convert to clean 720x1280 PNG for rock-solid FFmpeg zoompan
      await execFileAsync('ffmpeg', [
        '-v', 'error', '-y', '-i', webpPath,
        '-vf', `scale=${W}:${H}:flags=lanczos`,
        outPath,
      ]);
      return outPath;
    } catch (err) {
      console.warn(`[flux attempt ${attempt}]`, err instanceof Error ? err.message : String(err));
      if (attempt === 3) throw err;
      await new Promise((r) => setTimeout(r, 2500));
    }
  }
}

function formatAssTime(sec) {
  const s = Math.max(0, sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  const whole = Math.floor(rem);
  const cs = Math.floor((rem - whole) * 100);
  return `${h}:${String(m).padStart(2, '0')}:${String(whole).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function buildViralSubtitlesAss(timeline) {
  const header = `[Script Info]
ScriptType: v4.00+
PlayResX: ${W}
PlayResY: ${H}
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Viral,DejaVu Sans,52,&H0000EAFF,&H00FFFFFF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,5,3,2,42,42,210,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;
  const events = [];
  for (const sc of timeline) {
    const words = sc.words;
    const chunkSize = 3;
    const chunks = [];
    for (let i = 0; i < words.length; i += chunkSize) {
      chunks.push(words.slice(i, i + chunkSize).join(' '));
    }
    const chunkDur = sc.duration / Math.max(1, chunks.length);
    chunks.forEach((txt, idx) => {
      const start = sc.start + idx * chunkDur;
      const end = Math.min(sc.start + sc.duration, start + chunkDur);
      const cleanTxt = txt.replace(/[\r\n{}]/g, ' ').trim();
      events.push(`Dialogue: 0,${formatAssTime(start)},${formatAssTime(end)},Viral,,0,0,0,,${cleanTxt}`);
    });
  }
  return header + events.join('\n') + '\n';
}

function zoompanFilterFor(motion, frames) {
  const f = Math.max(24, frames);
  if (motion === 'zoom-out') {
    return `scale=1440:2560,zoompan=z='max(1.0,1.16-0.16*on/${f})':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${f}:s=${W}x${H}:fps=${FPS}`;
  }
  if (motion === 'pan-left') {
    return `scale=1440:2560,zoompan=z='1.12':x='(iw-iw/zoom)*(1-on/${f})':y='ih/2-(ih/zoom/2)':d=${f}:s=${W}x${H}:fps=${FPS}`;
  }
  if (motion === 'pan-right') {
    return `scale=1440:2560,zoompan=z='1.12':x='(iw-iw/zoom)*(on/${f})':y='ih/2-(ih/zoom/2)':d=${f}:s=${W}x${H}:fps=${FPS}`;
  }
  // default: smooth push-in zoom
  return `scale=1440:2560,zoompan=z='min(1.16,1.0+0.16*on/${f})':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${f}:s=${W}x${H}:fps=${FPS}`;
}

async function sendTelegramVideo(token, chatId, mp4Path, caption) {
  const bytes = await readFile(mp4Path);
  const form = new FormData();
  form.append('chat_id', String(chatId));
  form.append('caption', caption.slice(0, 1000));
  form.append('supports_streaming', 'true');
  form.append('video', new Blob([bytes], { type: 'video/mp4' }), 'anshel-pixar-3d.mp4');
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

const sandbox = await mkdtemp(join(tmpdir(), 'anshel-pixar-'));

try {
  console.log('[1/4] Menulis cerita 3D Pixar gaya @TinyFabelWorld untuk topik:', topic);
  const story = await generatePixarStory(topic);
  console.log('[1/4] Judul:', story.title, '| Scenes:', story.scenes.length);

  console.log('[2/4] Generate suara natural Google AI Voice (Gemini 3.8 Flash TTS)...');
  const fullNarration = story.scenes.map((s) => s.narration).join(' ');
  const tts = await synthesizeGoogleAiVoice(fullNarration, sandbox);
  const totalDuration = tts.duration;
  console.log(`[2/4] Google AI Voice (${tts.model}): ${totalDuration.toFixed(2)}s`);

  // Build proportional scene timeline
  const sceneWords = story.scenes.map((s) => s.narration.split(/\s+/).filter(Boolean));
  const totalWords = Math.max(1, sceneWords.reduce((a, b) => a + b.length, 0));
  const timeline = [];
  let cursor = 0;
  for (let i = 0; i < story.scenes.length; i++) {
    const dur = Math.max(2.2, (sceneWords[i].length / totalWords) * totalDuration);
    timeline.push({
      ...story.scenes[i],
      start: cursor,
      duration: dur,
      words: sceneWords[i],
    });
    cursor += dur;
  }
  // Normalize last scene so sum == totalDuration exactly
  const scaleDur = totalDuration / cursor;
  cursor = 0;
  for (const item of timeline) {
    item.start = cursor;
    item.duration = item.duration * scaleDur;
    cursor += item.duration;
  }

  console.log('[3/4] Generate 5 adegan 3D Pixar CGI via FLUX.1-schnell (ZeroGPU A100)...');
  const baseSeed = Math.floor(Math.random() * 100000) + 100;
  const clipPaths = [];

  for (let i = 0; i < timeline.length; i++) {
    const sc = timeline[i];
    const fullPrompt = [
      'Disney Pixar 3D animated movie still, vibrant bright daylight, ultra crisp 3D CGI animation, expressive cartoon faces, warm cinematic lighting, no text, no watermark.',
      story.characterStyle ? `Consistent characters: ${story.characterStyle}.` : '',
      `Scene: ${sc.sceneVisual}`,
    ]
      .filter(Boolean)
      .join(' ');
    const imgPath = join(sandbox, `scene-${i}.png`);
    await generateFluxPixarImage(fullPrompt, baseSeed + i, imgPath);
    console.log(`  - Scene ${i + 1}/${timeline.length} rendered (${sc.duration.toFixed(1)}s, ${sc.motion})`);

    // Animate scene with smooth Ken Burns camera motion
    const clipPath = join(sandbox, `clip-${i}.mp4`);
    const frames = Math.ceil(sc.duration * FPS);
    await execFileAsync('ffmpeg', [
      '-v', 'error', '-y',
      '-loop', '1', '-i', imgPath,
      '-vf', `${zoompanFilterFor(sc.motion, frames)},format=yuv420p`,
      '-t', sc.duration.toFixed(3),
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20',
      clipPath,
    ]);
    clipPaths.push(clipPath);
  }

  console.log('[4/4] Menggabungkan klip Pixar 3D + Google AI Voice + musik latar + subtitle viral...');
  const concatList = join(sandbox, 'clips.txt');
  await writeFile(concatList, clipPaths.map((p) => `file '${p}'`).join('\n') + '\n');
  const rawVideo = join(sandbox, 'video-nosub.mp4');
  await execFileAsync('ffmpeg', [
    '-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', concatList, '-c', 'copy', rawVideo,
  ]);

  // Mix Google AI Voice with soft cheerful ambient bed
  const mixedAudio = join(sandbox, 'mixed.aac');
  const bgExpr =
    '0.025*sin(2*PI*261.63*t)*pow(0.5+0.5*sin(2*PI*1.5*t),2)+0.018*sin(2*PI*329.63*t)+0.014*sin(2*PI*392*t)';
  await execFileAsync('ffmpeg', [
    '-v', 'error', '-y',
    '-i', tts.wavPath,
    '-f', 'lavfi', '-t', totalDuration.toFixed(2),
    '-i', `aevalsrc='${bgExpr}':s=44100`,
    '-filter_complex', '[0:a]volume=1.22[v];[1:a]lowpass=f=850,volume=0.28[bg];[v][bg]amix=inputs=2:duration=first:dropout_transition=2[out]',
    '-map', '[out]', '-c:a', 'aac', '-b:a', '160k',
    mixedAudio,
  ]);

  const assPath = join(sandbox, 'subtitles.ass');
  await writeFile(assPath, buildViralSubtitlesAss(timeline));

  const outputMp4 = join(outDir, 'video.mp4');
  await execFileAsync('ffmpeg', [
    '-v', 'error', '-y',
    '-i', rawVideo,
    '-i', mixedAudio,
    '-vf', `ass=${assPath}`,
    '-map', '0:v', '-map', '1:a',
    '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-crf', '21',
    '-c:a', 'copy', '-shortest', '-movflags', '+faststart',
    outputMp4,
  ]);

  const releaseId = randomBytes(4).toString('hex');
  const metadata = {
    id: releaseId,
    topic,
    title: story.title,
    caption: story.caption,
    engine: 'FLUX.1 Pixar 3D + Google AI Gemini 3.8 TTS',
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

  if (env.TELEGRAM_BOT_TOKENS_JSON && env.TELEGRAM_CHAT_ID) {
    const bots = configuredOfficeBots(env);
    const galihToken = bots.parsed.video || bots.parsed.management;
    const videoMsgId = await sendTelegramVideo(
      galihToken,
      env.TELEGRAM_CHAT_ID,
      outputMp4,
      `🎬 Video Animasi 3D Pixar (FLUX.1 + Google AI Voice) beres, Bos! (${metadata.durationSeconds} dtk)\nTopik: ${topic}`
    );

    const hanaText = [
      `Halo Bos Dika! Video 3D Pixar gaya @TinyFabelWorld dari Galih udah jadi nih (ID: ${releaseId}).`,
      '',
      `📌 Usulan Judul:`,
      metadata.title,
      '',
      `📝 Caption:`,
      metadata.caption,
      '',
      `Gimana Bos, visual Pixar & suaranya udah mantap buat langsung Hana upload ke sosmed?`,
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
    console.log('[4/4] Video Pixar 3D terkirim oleh Galih & approval card terkirim oleh Hana!');
  }
} finally {
  await rm(sandbox, { recursive: true, force: true });
}
