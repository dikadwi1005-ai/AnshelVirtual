import pg from 'pg';
import { videoRequestDivision } from './video-request-routing.mjs';
import { createCloudStore } from '../server/cloud-store.ts';
import { configuredOfficeBots, sendOfficeBotMessage, sendOfficeBotPersonalDM } from '../server/telegram-office.ts';
import { handleDirectTelegramWebhook } from '../server/native-automation.ts';

const env = process.env;
const durationMs = Math.max(5_000, Number(env.POLL_DURATION_MS || 270_000));
const intervalMs = Math.max(1_000, Number(env.POLL_INTERVAL_MS || 2_000));

if (!env.DATABASE_URL) {
  console.error('DATABASE_URL belum diatur. Melewati poller.');
  process.exit(0);
}
if (!env.TELEGRAM_BOT_TOKENS_JSON || !env.TELEGRAM_CHAT_ID || !env.TELEGRAM_USER_ID) {
  console.error('Konfigurasi Telegram belum lengkap. Melewati poller.');
  process.exit(0);
}

const { parsed: tokens, configured: divisions } = configuredOfficeBots(env);
if (divisions.length === 0) {
  console.error('Tidak ada token bot Telegram valid di TELEGRAM_BOT_TOKENS_JSON.');
  process.exit(0);
}

const office = createCloudStore(env.DATABASE_URL);
const settingPool = new pg.Pool({ connectionString: env.DATABASE_URL, max: 2, allowExitOnIdle: true });
const offsets = new Map<string, number>();
const dirtyOffsets = new Set<string>();

async function telegramCall(token: string, method: string, params: Record<string, unknown> = {}) {
  const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
    signal: AbortSignal.timeout(15_000),
  });
  return response.json().catch(() => ({ ok: false, description: `HTTP ${response.status}` }));
}

async function dispatchGitHubWorkflow(workflowFile: string, inputs: Record<string, string>) {
  const ghToken = env.GITHUB_TOKEN || '';
  const repo = env.GITHUB_REPOSITORY || 'dikadwi1005-ai/AnshelVirtual';
  if (!ghToken) return { ok: false, reason: 'no-github-token' };
  const res = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/${workflowFile}/dispatches`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${ghToken}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ ref: 'main', inputs }),
    signal: AbortSignal.timeout(10_000),
  });
  return { ok: res.ok, status: res.status };
}

async function handleVideoStudioCommands(update: any, division: string) {
  const ownerId = String(env.TELEGRAM_USER_ID || '');

  // 1. Inline button callbacks from Hana's approval card (vid:approve|rename|reject:<id>)
  const cb = update?.callback_query;
  if (cb && typeof cb.data === 'string' && cb.data.startsWith('vid:')) {
    const [, action, releaseId] = cb.data.split(':');
    const botToken = tokens[division] || tokens.social || tokens.management;
    if (String(cb.from?.id) !== ownerId) {
      await telegramCall(botToken, 'answerCallbackQuery', {
        callback_query_id: cb.id,
        text: 'Khusus persetujuan Bos Dika ya.',
        show_alert: true,
      });
      return { handled: true, mode: 'video-callback-unauthorized' };
    }

    const row = (await settingPool.query('SELECT value FROM anshel.setting WHERE key=$1', [`video_release:${releaseId}`])).rows[0];
    if (!row) {
      await telegramCall(botToken, 'answerCallbackQuery', {
        callback_query_id: cb.id,
        text: 'Data video tidak ditemukan.',
        show_alert: true,
      });
      return { handled: true, mode: 'video-callback-not-found' };
    }
    const release = JSON.parse(row.value);
    const hanaDiv = divisions.includes('social') ? 'social' : 'management';

    if (action === 'approve') {
      release.status = 'approved';
      release.approvedAt = Date.now();
      await settingPool.query(
        'INSERT INTO anshel.setting(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
        [`video_release:${releaseId}`, JSON.stringify(release)]
      );
      await telegramCall(botToken, 'answerCallbackQuery', {
        callback_query_id: cb.id,
        text: 'Disetujui! Hana mulai proses upload...',
      });
      const dispatched = await dispatchGitHubWorkflow('anshel-social-publish.yml', {
        release_id: releaseId,
        artifact_run_id: String(release.artifactRunId || ''),
      });
      await sendOfficeBotMessage(
        env,
        hanaDiv,
        dispatched.ok
          ? `Siap Bos Dika! Judul "${release.title}" disetujui. Hana lagi jalanin proses upload ke sosmed sekarang ya 🚀`
          : `Judul "${release.title}" sudah disetujui Bos! Tapi trigger upload otomatis belum terhubung (status: ${dispatched.status || dispatched.reason}).`
      );
      return { handled: true, mode: 'video-approved', releaseId };
    }

    if (action === 'rename') {
      await telegramCall(botToken, 'answerCallbackQuery', {
        callback_query_id: cb.id,
        text: 'Kirim /judul ' + releaseId + ' Judul Baru di grup ya Bos!',
      });
      await sendOfficeBotMessage(
        env,
        hanaDiv,
        `Oke Bos! Untuk ganti judul video ${releaseId}, cukup ketik:\n/judul ${releaseId} Judul Baru Yang Bos Mau\nNanti langsung Hana update sebelum upload ya.`
      );
      return { handled: true, mode: 'video-rename-prompt', releaseId };
    }

    if (action === 'reject') {
      release.status = 'rejected';
      await settingPool.query(
        'INSERT INTO anshel.setting(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
        [`video_release:${releaseId}`, JSON.stringify(release)]
      );
      await telegramCall(botToken, 'answerCallbackQuery', {
        callback_query_id: cb.id,
        text: 'Rilis video dibatalkan.',
      });
      await sendOfficeBotMessage(env, hanaDiv, `Siap Bos, video "${release.title}" (ID: ${releaseId}) dibatalkan dan tidak di-upload.`);
      return { handled: true, mode: 'video-rejected', releaseId };
    }
  }

  // 2. Owner video upload (e.g. rendered from Google Flow) -> Hana immediately prepares Title + Approval Card!
  const msg = update?.message;
  if (!msg || msg.from?.is_bot !== false || String(msg.from?.id) !== ownerId) {
    return { handled: false };
  }
  const isGroup = ['group', 'supergroup'].includes(msg.chat?.type);
  if (isGroup && division !== 'management' && division !== 'video') {
    return { handled: false };
  }

  if (msg.video?.file_id && (!isGroup || division === 'management')) {
    const hanaDiv = divisions.includes('social') ? 'social' : 'management';
    const rawCaption = String(msg.caption || '').trim();
    const releaseId = Math.random().toString(16).slice(2, 10);
    let title = rawCaption ? rawCaption.slice(0, 75) : 'Cerita Lucu Hari Ini yang Bikin Ngakak #Shorts';
    let caption = rawCaption
      ? `${rawCaption}\n\n#aivideo #animasi #shorts #lucu`
      : 'Gimana menurut kalian endingnya? Tulis di komentar ya! #aivideo #animasi #shorts #lucu';

    if (env.GEMINI_API_KEY) {
      try {
        const gRes = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${env.GEMINI_API_KEY}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [{
                parts: [{
                  text: `Buatkan judul viral YouTube Shorts/TikTok (maks 65 karakter) dan caption santai + 4 hashtag (#aivideo #animasi #shorts) dalam bahasa Indonesia untuk video animasi 3D dengan catatan: "${rawCaption || 'animasi 3D komedi keseharian Indonesia'}". Balas HANYA JSON: {"title":"...","caption":"..."}`,
                }],
              }],
              generationConfig: { responseMimeType: 'application/json', maxOutputTokens: 300 },
            }),
            signal: AbortSignal.timeout(12_000),
          }
        ).then((r) => r.json());
        const txt = gRes?.candidates?.[0]?.content?.parts?.find((p: any) => typeof p?.text === 'string')?.text;
        if (txt) {
          const parsed = JSON.parse(txt);
          if (parsed?.title) title = String(parsed.title).trim().slice(0, 95);
          if (parsed?.caption) caption = String(parsed.caption).trim().slice(0, 600);
        }
      } catch {
        // use clean fallback title/caption
      }
    }

    const release = {
      id: releaseId,
      topic: rawCaption || 'Google Flow 3D Video',
      title,
      caption,
      telegramFileId: msg.video.file_id,
      telegramBotDivision: division,
      status: 'pending_approval',
      createdAt: Date.now(),
    };
    await settingPool.query(
      'INSERT INTO anshel.setting(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
      [`video_release:${releaseId}`, JSON.stringify(release)]
    );

    const hanaText = [
      `Video Google Flow udah Hana terima ya Bos! (ID: ${releaseId})`,
      '',
      `📌 Usulan Judul:`,
      title,
      '',
      `📝 Caption:`,
      caption,
      '',
      `Judul & videonya udah oke buat langsung Hana upload ke sosmed (YouTube Shorts / TikTok / Reels)?`,
    ].join('\n');

    await sendOfficeBotMessage(env, hanaDiv, hanaText, {
      replyTo: msg.message_id,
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
    return { handled: true, mode: 'flow-video-received', releaseId };
  }

  if (typeof msg.text !== 'string') {
    return { handled: false };
  }
  const text = msg.text.trim();

  const slashVideoMatch = /^\/buatvideo(?:@\w+)?\s+(.{3,200})$/i.exec(text);
  const addressedToGalih = /\bgalih\b/i.test(text);
  const createIntent = /\b(?:buat(?:kan)?|bikin(?:kan|in)?|buatin|dibuat(?:kan)?|dibikin(?:kan)?|render|generate|produksi)\b/i.test(text);
  const videoIntent = /\b(?:video|animasi|shorts|mp4)\b/i.test(text);
  const negatedVideoIntent = /\b(?:jangan|jgn)\s+(?:dulu\s+)?(?:buat(?:kan)?|bikin(?:kan|in)?|render|generate|produksi)\b|\b(?:tidak|ga|gak|nggak|enggak)\s+(?:usah\s+)?(?:buat(?:kan)?|bikin(?:kan|in)?|render|generate|produksi)\b/i.test(text);
  const naturalVideoTopic = /\b(?:video(?:\s+(?:animasi|3d|kartun))?|animasi(?:\s+video)?|shorts)\b\s*(?:(?:dong|ya|nih)\s+)?(?:(?:tentang|soal|mengenai|tema|topik)\s+)?(.{3,200})$/i.exec(text);
  const naturalVideoMatch = addressedToGalih && createIntent && videoIntent && !negatedVideoIntent && naturalVideoTopic;
  const makeVideoMatch = slashVideoMatch || naturalVideoMatch;
  if (makeVideoMatch) {
    // Process a group request once, through Galih's bot when available.
    if (isGroup && division !== videoRequestDivision(divisions)) {
      return { handled: false };
    }
    const topic = makeVideoMatch[1].trim();
    const voice = /\b(?:cewek|perempuan|wanita|gadis)\b/i.test(topic) ? 'female' : 'male';
    const dispatched = await dispatchGitHubWorkflow('anshel-video-studio.yml', { topic, voice });
    const galihDiv = divisions.includes('video') ? 'video' : 'management';
    const reply = dispatched.ok
      ? `Siap Bos! Workflow video tentang "${topic}" sudah diterima GitHub. Render biasanya beberapa menit. Kalau berhasil, MP4 akan dikirim ke grup dan Hana menyiapkan approval.`
      : `Siap Bos, topik "${topic}" sudah masuk, tapi trigger studio lagi belum kebuka (${dispatched.status || dispatched.reason}).`;
    if (isGroup) {
      await sendOfficeBotMessage(env, galihDiv, reply, { replyTo: msg.message_id });
    } else {
      await sendOfficeBotPersonalDM(env, galihDiv, reply);
    }
    return { handled: true, mode: dispatched.ok ? 'video-workflow-dispatched' : 'video-workflow-dispatch-failed', topic };
  }

  const renameMatch = /^\/judul(?:@\w+)?\s+([a-f0-9]{6,12})\s+(.{3,100})$/i.exec(text);
  if (renameMatch) {
    const [, releaseId, newTitle] = renameMatch;
    const row = (await settingPool.query('SELECT value FROM anshel.setting WHERE key=$1', [`video_release:${releaseId}`])).rows[0];
    const hanaDiv = divisions.includes('social') ? 'social' : 'management';
    if (!row) {
      await sendOfficeBotMessage(env, hanaDiv, `ID video ${releaseId} nggak ketemu nih Bos. Cek lagi ID-nya ya.`, { replyTo: msg.message_id });
      return { handled: true, mode: 'video-rename-missing' };
    }
    const release = JSON.parse(row.value);
    release.title = newTitle.trim();
    await settingPool.query(
      'INSERT INTO anshel.setting(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
      [`video_release:${releaseId}`, JSON.stringify(release)]
    );
    await sendOfficeBotMessage(
      env,
      hanaDiv,
      `Udah Hana update ya Bos! (ID: ${releaseId})\n\n📌 Judul Baru:\n${release.title}\n\nKalau udah oke, langsung klik Setujui & Upload di bawah ya:`,
      {
        replyTo: msg.message_id,
        replyMarkup: {
          inline_keyboard: [
            [
              { text: '✅ Setujui & Upload', callback_data: `vid:approve:${releaseId}` },
              { text: '✏️ Ganti Lagi', callback_data: `vid:rename:${releaseId}` },
            ],
            [{ text: '❌ Tolak / Batal', callback_data: `vid:reject:${releaseId}` }],
          ],
        },
      }
    );
    return { handled: true, mode: 'video-renamed', releaseId };
  }

  return { handled: false };
}

// Clear any legacy webhooks without dropping queued updates.
await Promise.allSettled(
  divisions.map(async (division) => {
    const res = await telegramCall(tokens[division], 'deleteWebhook', { drop_pending_updates: false });
    if (!res?.ok) {
      console.warn(`[init] deleteWebhook failed for ${division}:`, res?.description || 'unknown');
    }
  })
);

console.log(`Telegram Virtual Office Poller aktif untuk ${divisions.length} bot (${divisions.join(', ')}) selama ${Math.round(durationMs / 1000)}s.`);

const deadline = Date.now() + durationMs;
let processedCount = 0;

while (Date.now() < deadline) {
  await Promise.allSettled(
    divisions.map(async (division) => {
      const token = tokens[division];
      const offset = offsets.get(division);
      const res = await telegramCall(token, 'getUpdates', {
        ...(offset !== undefined ? { offset } : {}),
        limit: 20,
        timeout: 0,
        allowed_updates: ['message', 'callback_query'],
      });

      if (!res?.ok || !Array.isArray(res.result) || res.result.length === 0) {
        return;
      }

      for (const update of res.result) {
        const nextOffset = Number(update.update_id) + 1;
        offsets.set(division, nextOffset);
        dirtyOffsets.add(division);
        try {
          const studio = await handleVideoStudioCommands(update, division);
          if (studio.handled) {
            processedCount++;
            console.log(`[studio] division=${division} id=${update.update_id} mode=${studio.mode}`);
            continue;
          }
          const outcome = await handleDirectTelegramWebhook(office, env, update, { division });
          processedCount++;
          console.log(`[update] division=${division} id=${update.update_id} mode=${outcome?.mode || outcome?.reason || 'ok'}`);
        } catch (err) {
          console.error(`[update-error] division=${division} id=${update.update_id}:`, err instanceof Error ? err.message : String(err));
        }
      }
    })
  );

  if (Date.now() + intervalMs >= deadline) break;
  await new Promise((resolve) => setTimeout(resolve, intervalMs));
}

if (dirtyOffsets.size > 0) {
  await Promise.allSettled(
    [...dirtyOffsets].map(async (division) => {
      const offset = offsets.get(division);
      if (offset === undefined) return;
      await telegramCall(tokens[division], 'getUpdates', { offset, limit: 1, timeout: 0 });
    })
  );
}

await settingPool.end();
console.log(`Poller cycle selesai. Total update diproses: ${processedCount}.`);
process.exit(0);
