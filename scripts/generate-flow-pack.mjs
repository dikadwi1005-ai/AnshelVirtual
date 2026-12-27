import { configuredOfficeBots, sendOfficeBotMessage } from '../server/telegram-office.ts';

const env = process.env;
const apiKey = String(env.GEMINI_API_KEY || '').trim();
if (!apiKey) throw new Error('GEMINI_API_KEY wajib diisi.');

const topic = (
  process.argv[2] ||
  env.VIDEO_TOPIC ||
  'Paket COD Bu Endang nyasar ke rumah tetangga yang pelit'
).trim();

const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models/';

async function geminiPost(model, body, timeoutMs = 45_000) {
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
}

function extractText(data) {
  const parts = data?.candidates?.[0]?.content?.parts || [];
  return parts
    .filter((p) => p?.thought !== true && typeof p?.text === 'string')
    .map((p) => p.text)
    .join('')
    .trim();
}

async function buildGoogleFlowPack(videoTopic) {
  const prompt = [
    'Kamu adalah Galih, 3D Animation Director untuk YouTube Shorts bergaya @TinyFabelWorld (film pendek animasi 3D Pixar lucu/komedi keseharian Indonesia dengan akting karakter ekspresif, dialog bahasa Indonesia natural, dan ending plot twist).',
    `Topik cerita: "${videoTopic}".`,
    '',
    'Buatkan paket produksi lengkap SIAP COPY-PASTE ke Google Flow (model: Omni 1.2 Flash, aspect ratio 9:16, durasi 8-10 detik per klip):',
    '1. `title`: Judul viral YouTube Shorts / TikTok bahasa Indonesia (maks 65 karakter, bikin penasaran).',
    '2. `caption`: Caption santai 1-2 kalimat + 4 hashtag (#aivideo #animasi #shorts + 1 relevan).',
    '3. `characterBible`: Deskripsi visual SANGAT SPESIFIK dalam bahasa Inggris untuk 2 karakter utama gaya Disney/Pixar 3D Indonesia (umur, wajah, gaya rambut, warna baju yang SAMA PERSIS agar konsisten di semua scene).',
    '4. `scenes`: Tepat 4 scene berurutan (Hook -> Konflik -> Eskalasi -> Plot Twist Lucu). Setiap scene berisi:',
    '   - `label`: nama singkat scene (misal "Scene 1 - Hook")',
    '   - `flowPrompt`: Prompt lengkap dalam bahasa Inggris siap tempel langsung ke Google Flow (Omni 1.2 Flash), WAJIB menyertakan: gaya "Bright daylight Disney Pixar 3D CGI animation, ultra detailed, expressive faces, natural body acting, Indonesian residential neighborhood", deskripsi fisik karakter dari characterBible agar 100% konsisten, gerakan kamera sinematik, pencahayaan siang cerah, DAN dialog bahasa Indonesia persis di dalam tanda kutip seperti: `Character A says in natural casual Indonesian: "..."` agar Omni 1.2 Flash langsung menghasilkan suara dubbing & lip-sync bahasa Indonesia yang natural!',
    '   - `dialogueId`: ringkasan dialog bahasa Indonesia di scene itu.',
    '',
    'Balas HANYA JSON valid:',
    '{"title":"...","caption":"...","characterBible":"...","scenes":[{"label":"Scene 1 - Hook","flowPrompt":"...","dialogueId":"..."}]}',
  ].join('\n');

  const data = await geminiPost('gemini-3.5-flash-lite', {
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: {
      temperature: 0.85,
      maxOutputTokens: 3200,
      responseMimeType: 'application/json',
    },
  });

  const parsed = JSON.parse(extractText(data));
  if (!parsed?.title || !Array.isArray(parsed.scenes) || parsed.scenes.length < 2) {
    throw new Error('Gagal menyusun paket Google Flow dari Gemini.');
  }
  return parsed;
}

console.log('[1/2] Menyusun paket produksi Google Flow (Omni 1.2 Flash) gaya @TinyFabelWorld untuk:', topic);
const pack = await buildGoogleFlowPack(topic);
console.log('[1/2] Judul:', pack.title, '| Scenes:', pack.scenes.length);

if (env.TELEGRAM_BOT_TOKENS_JSON && env.TELEGRAM_CHAT_ID) {
  const bots = configuredOfficeBots(env);
  const galihDiv = bots.configured.includes('video') ? 'video' : 'management';
  const hanaDiv = bots.configured.includes('social') ? 'social' : 'management';

  const headerMsg = [
    `🎬 Paket Produksi Google Flow (Omni 1.2 Flash · Gaya @TinyFabelWorld) siap, Bos!`,
    `Topik: ${topic}`,
    `Usulan Judul: ${pack.title}`,
    '',
    `👤 Character Bible (konsistensi karakter):`,
    pack.characterBible,
    '',
    `Cara pakai di Google Flow (https://labs.google/fx/tools/flow):`,
    `1. Pilih Video -> Model: Omni 1.2 Flash -> Rasio 9:16 (8-10 dtk).`,
    `2. Copy-paste tiap prompt Scene 1-4 di bawah ini satu per satu.`,
    `3. Setelah videonya jadi, tinggal kirim/forward MP4-nya ke grup ini — Hana langsung siapin judul & tombol Setujui & Upload!`,
  ].join('\n');

  const firstMsgId = await sendOfficeBotMessage(env, galihDiv, headerMsg.slice(0, 3700));

  for (const sc of pack.scenes.slice(0, 4)) {
    await new Promise((r) => setTimeout(r, 1200));
    const sceneText = [
      `🎥 ${sc.label}`,
      `🗣️ Dialog: ${sc.dialogueId}`,
      '',
      `📋 Prompt Google Flow (copy-paste):`,
      sc.flowPrompt,
    ].join('\n');
    await sendOfficeBotMessage(env, galihDiv, sceneText.slice(0, 3700), { replyTo: firstMsgId });
  }

  await new Promise((r) => setTimeout(r, 1200));
  await sendOfficeBotMessage(
    env,
    hanaDiv,
    `Siap Bos Dika! Begitu hasil video dari Google Flow udah jadi, tinggal kirim aja MP4-nya ke grup ini ya — nanti Hana langsung cek judul (${pack.title}) & kasih tombol Setujui & Upload ke YouTube Shorts / TikTok / Reels!`,
    { replyTo: firstMsgId }
  );
  console.log('[2/2] Paket Google Flow terkirim oleh Galih & Hana!');
}
