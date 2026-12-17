import { createHash } from 'node:crypto';
import { AutomationFault } from './automation-domain.ts';
import { handleAutomationCallback } from './automation-commands.ts';
import { finishLeadAnalysis, runOfficeAutomation } from './automation-service.ts';
import { deliverOfficeNaturalChat, prepareOfficeNaturalChat } from './telegram-natural.ts';
import { configuredOfficeBots, sendOfficeBotPersonalDM } from './telegram-office.ts';

const DEFAULT_OFFICE_URL = 'https://anshel-virtual.vercel.app';
const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models/';

export function telegramWebhookSecret(env, division = 'management') {
  const base = env.TELEGRAM_WEBHOOK_SECRET || env.N8N_TOKEN || '';
  return createHash('sha256').update(`${base}|telegram-webhook|${division}`).digest('hex');
}

export function geminiModelName(env) {
  const raw = String(env?.GEMINI_MODEL || DEFAULT_GEMINI_MODEL).trim();
  return /^gemini-[a-z0-9.-]+$/i.test(raw) ? raw : DEFAULT_GEMINI_MODEL;
}

export async function callGemini(env, payload, { fetchImpl = fetch, timeoutMs = 25000 } = {}) {
  const apiKey = String(env?.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    return { ok: false, status: 0, body: null, text: null, reason: 'gemini-not-configured' };
  }
  const url = `${GEMINI_BASE}${geminiModelName(env)}:generateContent`;
  try {
    const response = await fetchImpl(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const body = await response.json().catch(() => null);
    if (!response.ok) {
      return { ok: false, status: response.status, body, text: null, reason: `http-${response.status}` };
    }
    const candidate = body?.candidates?.[0];
    if (candidate?.finishReason !== 'STOP') {
      return { ok: false, status: response.status, body, text: null, reason: candidate?.finishReason || 'no-stop' };
    }
    const parts = Array.isArray(candidate?.content?.parts) ? candidate.content.parts : [];
    const text = parts
      .filter((p) => p?.thought !== true && typeof p?.text === 'string')
      .map((p) => p.text)
      .join('')
      .trim();
    return { ok: text.length > 0, status: response.status, body, text: text || null, reason: text ? 'ok' : 'empty' };
  } catch (error) {
    return { ok: false, status: 0, body: null, text: null, reason: error?.name || 'fetch-error' };
  }
}

/**
 * Mirrors workflows/n8n_saring_pesan_manusia_telegram_2026.js directly in backend code.
 */
export function extractTelegramGroupPayload(update) {
  const message = update?.message;
  if (
    !message ||
    !['group', 'supergroup'].includes(message.chat?.type) ||
    message.from?.is_bot !== false ||
    !message.from?.id
  ) {
    return null;
  }
  const mediaType = message.voice
    ? 'voice'
    : message.photo?.length
      ? 'photo'
      : message.document
        ? 'document'
        : message.audio
          ? 'audio'
          : message.video
            ? 'video'
            : null;
  const text =
    typeof message.text === 'string'
      ? message.text
      : typeof message.caption === 'string'
        ? message.caption
        : '';
  if (!text.trim() && !mediaType) return null;

  const old = message.reply_to_message;
  const quoted =
    old && (typeof old.text === 'string' || typeof old.caption === 'string')
      ? {
          sender: String(old.from?.first_name || old.from?.username || 'anggota grup').slice(0, 45),
          text: String(old.text || old.caption || '').slice(0, 350),
        }
      : null;

  const photos = (message.photo || []).filter((x) => Number(x.file_size || 0) <= 1500000);
  const file = mediaType === 'photo' ? photos.at(-1) : mediaType ? message[mediaType] : null;
  const mimeType =
    mediaType === 'photo'
      ? 'image/jpeg'
      : mediaType === 'voice'
        ? 'audio/ogg'
        : String(file?.mime_type || '');

  return {
    chatId: String(message.chat.id),
    userId: String(message.from.id),
    updateId: String(update.update_id),
    text: text.slice(0, 1500),
    isBot: false,
    ...(quoted ? { replyTo: quoted } : {}),
    ...(mediaType
      ? {
          mediaType,
          fileId: String(file?.file_id || ''),
          fileSize: Number(file?.file_size || 0),
          mimeType,
        }
      : {}),
    ...(Number.isSafeInteger(message.message_id) ? { messageId: message.message_id } : {}),
  };
}

/**
 * Direct replacement for n8n workflow: Anshel · Grup AI Natural Gemini (12 pegawai)
 * Handles both callback_query (avt:* buttons) and group/supergroup messages.
 */
const DM_PERSONAS = {
  management: 'Kamu adalah Alya, manajer sekaligus asisten pribadi Bos Dika di Anshel Virtual Tech. Gaya bicaramu hangat, ceria, perhatian, santai, dan sedikit manja/menggoda ringan secara sopan (PG, tanpa konten seksual eksplisit).',
  operations: 'Kamu adalah Bima, staf IT & Operasional di Anshel Virtual Tech. Gaya bicaramu praktis, kasual, to the point, dan membantu urusan teknis.',
  administration: 'Kamu adalah Citra, staf Administrasi di Anshel Virtual Tech. Tutur katamu kalem, teliti, rapi soal jadwal, dokumen, dan catatan.',
  hr: 'Kamu adalah Dara, staf SDM (HR) di Anshel Virtual Tech. Gaya bicaramu empatik, hangat, dan peduli kebutuhan tim.',
  development: 'Kamu adalah Eka, staf Pengembangan (Developer) di Anshel Virtual Tech. Gaya bicaramu santai, penasaran, dan suka contoh teknis konkret.',
  creative: 'Kamu adalah Fara, staf Kreatif & Desain di Anshel Virtual Tech. Gaya bicaramu spontan, imajinatif, dan antusias bahas visual & desain.',
  video: 'Kamu adalah Galih, staf Produksi Video di Anshel Virtual Tech. Gaya bicaramu energik soal adegan, ritme, audio, dan editing.',
  social: 'Kamu adalah Hana, staf Media Sosial di Anshel Virtual Tech. Gaya bicaramu komunikatif, ringkas, dan antusias bahas konten & audiens.',
  research: 'Kamu adalah Indra, staf Riset & Intelijen di Anshel Virtual Tech. Gaya bicaramu kritis, analitis, dan membedakan fakta dari asumsi.',
  marketing: 'Kamu adalah Jihan, staf SEO & Pemasaran di Anshel Virtual Tech (fokus BCIFT / bcift.co.id). Gaya bicaramu responsif, terstruktur, dan fokus pertumbuhan.',
  qa: 'Kamu adalah Kirana, staf Jaminan Mutu (QA) di Anshel Virtual Tech. Gaya bicaramu cermat, blak-blakan tapi sopan soal kualitas dan bug.',
  finance: 'Kamu adalah Laras, staf Keuangan di Anshel Virtual Tech. Gaya bicaramu sistematis, hemat kata, dan teliti soal angka dan biaya.',
};

export async function handleDirectTelegramWebhook(office, env, update, { division = 'management', fetchImpl = fetch } = {}) {
  const callback = update?.callback_query;
  if (callback) {
    if (typeof callback.data === 'string' && callback.data.startsWith('avt:')) {
      return handleAutomationCallback(
        office,
        env,
        {
          chatId: callback.message?.chat?.id,
          userId: callback.from?.id,
          callbackId: callback.id,
          data: callback.data,
        },
        fetchImpl
      );
    }
    return { ok: true, ignored: true, reason: 'non-avt-callback' };
  }

  const privMsg = update?.message;
  if (
    privMsg?.chat?.type === 'private' &&
    privMsg.from?.is_bot === false &&
    env?.TELEGRAM_USER_ID &&
    String(privMsg.from?.id) === String(env.TELEGRAM_USER_ID) &&
    typeof privMsg.text === 'string' &&
    privMsg.text.trim()
  ) {
    const personaLine = DM_PERSONAS[division] || DM_PERSONAS.management;
    const userText = privMsg.text.trim().slice(0, 1000);
    const prompt = [
      personaLine,
      'Ini adalah chat pribadi (DM) langsung dengan Bos Dika. Jawab santai, natural, dan langsung menanggapi obrolan atau permintaannya tanpa terus-menerus menyuruh pindah ke grup.',
      'Jika pesan berupa /start, sambut Bos Dika dengan singkat dan ramah sesuai karaktermu.',
      'Balas singkat dan natural dalam bahasa Indonesia (maksimal 3-4 kalimat).',
      '',
      `Pesan Bos Dika: ${userText}`,
    ].join('\n');
    const gemini = await callGemini(env, {
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.75, maxOutputTokens: 320 },
    }, { fetchImpl, timeoutMs: 25000 });
    const replyText = gemini.ok && gemini.text
      ? gemini.text.slice(0, 2000)
      : 'Halo Bos Dika! Pesannya sudah masuk ya, siap bantu sesuai divisi.';
    const dm = await sendOfficeBotPersonalDM(env, division, replyText, { fetchImpl });
    return { ok: true, mode: 'private-dm', division, geminiStatus: gemini.reason, dm };
  }

  if (division !== 'management') {
    return { ok: true, ignored: true, reason: 'non-primary-group-listener', division };
  }

  const payload = extractTelegramGroupPayload(update);
  if (!payload) {
    return { ok: true, ignored: true, reason: 'filtered-update' };
  }

  const prepared = await prepareOfficeNaturalChat(office, env, payload, fetchImpl);
  if (prepared?.mode !== 'generate') {
    return { ok: true, mode: prepared?.mode || 'handled', result: prepared };
  }

  const gemini = await callGemini(env, prepared.request, { fetchImpl, timeoutMs: 25000 });
  const output = gemini.ok && gemini.text && gemini.text.length >= 4 && gemini.text.length <= 2000 ? gemini.text : null;

  const delivered = await deliverOfficeNaturalChat(
    office,
    env,
    {
      updateId: prepared.updateId,
      ticket: prepared.ticket,
      output,
    },
    fetchImpl
  );

  return {
    ok: true,
    mode: 'generate',
    geminiStatus: gemini.reason,
    delivered,
  };
}

/**
 * Direct replacement for n8n workflow: Anshel · Lead Hunter + Flight Tracker · 24 jam
 */
export async function runNativeAutomationTick(office, env, { fetchImpl = fetch } = {}) {
  const tick = await runOfficeAutomation(office, env, fetchImpl);
  if (tick?.leads?.mode !== 'analyze') {
    return { ...tick, nativeLeadAnalysis: null };
  }

  const gemini = await callGemini(env, tick.leads.request, { fetchImpl, timeoutMs: 25000 });
  const saved = await finishLeadAnalysis(office, tick.leads.job, gemini.body || { error: gemini.reason });
  return {
    ...tick,
    nativeLeadAnalysis: {
      geminiStatus: gemini.reason,
      saved,
    },
  };
}

/**
 * Direct replacement for n8n workflow: Anshel · Gemini terjadwal (maks 3 draf per hari)
 */
export async function runNativeScheduledDraftWorker(office, env, { fetchImpl = fetch } = {}) {
  const task = await office.claim(['draft'], null, true);
  if (!task) {
    return { claimed: false, reason: 'no-scheduled-draft' };
  }

  const prompt = [
    `Kamu adalah staf ${task.division || 'Anshel'} di Anshel Virtual Tech.`,
    `Susun draf kerja ringkas, jelas, dan faktual dalam bahasa Indonesia untuk tugas berikut.`,
    `Jangan mengarang akses server, pembayaran, atau publikasi nyata.`,
    `Judul/Proyek: ${task.project || task.title || 'Tugas draf'}`,
    `Instruksi: ${task.prompt || task.instruction || task.description || ''}`,
  ].join('\n');

  const gemini = await callGemini(
    env,
    {
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { maxOutputTokens: 1600, temperature: 0.4 },
    },
    { fetchImpl, timeoutMs: 25000 }
  );

  if (!gemini.ok || !gemini.text) {
    await office.finish(task.id, task.token, {
      status: 'blocked',
      summary: `Draf otomatis ditunda (${gemini.reason}).`,
      output: '',
    });
    return { claimed: true, taskId: task.id, status: 'blocked', reason: gemini.reason };
  }

  const summary = gemini.text.split(/\n+/)[0].slice(0, 180);
  await office.finish(task.id, task.token, {
    status: 'completed',
    summary,
    output: gemini.text,
  });
  return { claimed: true, taskId: task.id, status: 'completed', summary };
}

/**
 * Registers Telegram webhooks directly to Vercel for ALL configured office bots.
 */
export async function configureNativeTelegramWebhook(env, { fetchImpl = fetch } = {}) {
  const bots = configuredOfficeBots(env);
  if (!bots.parsed.management) throw new AutomationFault('Bot Alya (management) belum terhubung.', 503);

  const origin = String(env.PUBLIC_APP_URL || DEFAULT_OFFICE_URL).replace(/\/+$/, '');
  const results = [];
  for (const division of bots.configured) {
    const token = bots.parsed[division];
    if (!token) continue;
    const expected = `${origin}/api/telegram-webhook/${division}`;
    const api = `https://api.telegram.org/bot${token}`;
    try {
      const response = await fetchImpl(`${api}/setWebhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(8000),
        body: JSON.stringify({
          url: expected,
          allowed_updates: ['message', 'callback_query'],
          secret_token: telegramWebhookSecret(env, division),
          drop_pending_updates: false,
        }),
      });
      const result = await response.json().catch(() => null);
      results.push({ division, url: expected, webhookConfigured: Boolean(result?.ok) });
    } catch {
      results.push({ division, url: expected, webhookConfigured: false });
    }
  }
  const alya = results.find((r) => r.division === 'management');
  if (!alya?.webhookConfigured) {
    throw new AutomationFault('Gagal mendaftarkan webhook Telegram Alya langsung ke Vercel.', 503);
  }
  return { alya, totalConfigured: results.filter((r) => r.webhookConfigured).length, bots: results };
}
