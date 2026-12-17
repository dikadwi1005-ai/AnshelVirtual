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
export async function handleDirectTelegramWebhook(office, env, update, { fetchImpl = fetch } = {}) {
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
    const prompt = [
      'Kamu adalah Alya, manajer sekaligus asisten pribadi Bos Dika di Anshel Virtual Tech.',
      'Gaya bicaramu hangat, ceria, perhatian, santai, dan sedikit manja/menggoda ringan secara sopan (PG, tanpa konten seksual eksplisit).',
      'Ini adalah chat pribadi (DM) langsung dengan Bos Dika; untuk urusan tugas tim formal tetap ingatkan bahwa koordinasi utama ada di grup kantor.',
      'Balas singkat, natural dalam bahasa Indonesia (maksimal 3-4 kalimat).',
      '',
      `Pesan Bos Dika: ${privMsg.text.trim().slice(0, 1000)}`,
    ].join('\n');
    const gemini = await callGemini(env, {
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.8, maxOutputTokens: 320 },
    }, { fetchImpl, timeoutMs: 25000 });
    const replyText = gemini.ok && gemini.text
      ? gemini.text.slice(0, 2000)
      : 'Halo Bos Dika! Pesannya sudah masuk ya, sebentar aku bantu cek dari sisi kantor.';
    const dm = await sendOfficeBotPersonalDM(env, 'management', replyText, { fetchImpl });
    return { ok: true, mode: 'private-dm', geminiStatus: gemini.reason, dm };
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
 * Registers Alya's Telegram webhook directly to Vercel (replacing n8n Telegram Trigger).
 */
export async function configureNativeTelegramWebhook(env, { fetchImpl = fetch } = {}) {
  const bots = configuredOfficeBots(env);
  const token = bots.parsed.management;
  if (!token) throw new AutomationFault('Bot Alya (management) belum terhubung.', 503);

  const origin = String(env.PUBLIC_APP_URL || DEFAULT_OFFICE_URL).replace(/\/+$/, '');
  const expected = `${origin}/api/telegram-webhook/management`;
  const api = `https://api.telegram.org/bot${token}`;

  const response = await fetchImpl(`${api}/setWebhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(8000),
    body: JSON.stringify({
      url: expected,
      allowed_updates: ['message', 'callback_query'],
      secret_token: telegramWebhookSecret(env, 'management'),
      drop_pending_updates: false,
    }),
  });
  const result = await response.json().catch(() => null);
  if (!result?.ok) {
    throw new AutomationFault('Gagal mendaftarkan webhook Telegram Alya langsung ke Vercel.', 503);
  }
  return { division: 'management', url: expected, webhookConfigured: true };
}
