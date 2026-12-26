import { createHash } from 'node:crypto';
import { AutomationFault } from './automation-domain.ts';
import { handleAutomationCallback } from './automation-commands.ts';
import { finishLeadAnalysis, runOfficeAutomation } from './automation-service.ts';
import { deliverOfficeNaturalChat, prepareOfficeNaturalChat } from './telegram-natural.ts';
import { configuredOfficeBots, officeGroupConfig, sendOfficeBotMessage, sendOfficeBotPersonalDM } from './telegram-office.ts';
import { OFFICE_PERSONAS, SHARED_RESPONSE_GUIDELINES } from './office-personas.ts';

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
const getDmPersona = (division) =>
  OFFICE_PERSONAS[division]?.dmPrompt || OFFICE_PERSONAS.management.dmPrompt;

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
    const personaLine = getDmPersona(division);
    const userText = privMsg.text.trim().slice(0, 1000);
    const prompt = [
      personaLine,
      SHARED_RESPONSE_GUIDELINES,
      'Ini adalah chat pribadi (DM) langsung dengan Bos Dika. Jawab santai, natural, dan langsung menanggapi obrolan atau permintaannya tanpa terus-menerus menyuruh pindah ke grup.',
      'Jika pesan berupa /start, sambut Bos Dika dengan singkat dan ramah sesuai karakter & gendermu.',
      'Balas singkat dan natural dalam bahasa Indonesia (maksimal 3-4 kalimat).',
      '',
      `Pesan Bos Dika: ${userText}`,
    ].join('\n');
    const gemini = await callGemini(env, {
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.75, maxOutputTokens: 320 },
    }, { fetchImpl, timeoutMs: 25000 });
    const personaMeta = OFFICE_PERSONAS[division] || OFFICE_PERSONAS.management;
    const defaultFallback = personaMeta.gender === 'male'
      ? `Siap Bos Dika, pesan sudah masuk. Ada yang bisa ${personaMeta.name} bantu di bagian ${personaMeta.role}?`
      : `Halo Bos Dika! Pesannya sudah masuk ya, ${personaMeta.name} siap bantu untuk urusan ${personaMeta.role}.`;
    const replyText = gemini.ok && gemini.text
      ? gemini.text.slice(0, 2000)
      : defaultFallback;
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

function wibHourNow(now = Date.now()) {
  const hourStr = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jakarta',
    hour: '2-digit',
    hour12: false,
  }).format(new Date(now));
  return Number(hourStr);
}

function pickBanterParticipants(configured: string[], count = 3) {
  const pool = configured.filter((id) => OFFICE_PERSONAS[id]);
  if (pool.length < 2) return pool;
  const shuffled = [...pool].sort(() => Math.random() - 0.5);
  const males = shuffled.filter((id) => OFFICE_PERSONAS[id].gender === 'male');
  const females = shuffled.filter((id) => OFFICE_PERSONAS[id].gender === 'female');
  const chosen: string[] = [];
  if (males.length && females.length) {
    chosen.push(females[0], males[0]);
    const rest = shuffled.filter((id) => !chosen.includes(id));
    if (rest.length && count >= 3) chosen.push(rest[0]);
  } else {
    chosen.push(...shuffled.slice(0, count));
  }
  return chosen.sort(() => Math.random() - 0.5).slice(0, Math.min(count, pool.length));
}

/**
 * Generates and sends a natural 3-turn group conversation between 2-3 office bots
 * so the Telegram Virtual Office group feels alive and authentic.
 */
export async function dispatchNaturalOfficeBanter(
  office,
  env,
  { fetchImpl = fetch, delayMs = 3200, organic = false } = {}
) {
  officeGroupConfig(env);
  const bots = configuredOfficeBots(env);
  if (bots.configured.length < 2) {
    return { sent: false, reason: 'not-enough-bots' };
  }

  const hour = wibHourNow();
  if (organic) {
    // Organic mode: let bots chat spontaneously whenever they feel like it
    // (skipping late night 00:00-06:59 WIB, with ~35% hourly spontaneity).
    if (hour < 7) {
      return { sent: false, reason: 'organic-quiet-night' };
    }
    if (Math.random() > 0.35) {
      return { sent: false, reason: 'organic-skip' };
    }
  }

  let settings = null;
  let openTasks = [];
  try {
    if (typeof office?.officeGroupWorkspace === 'function') {
      settings = await office.officeGroupWorkspace();
    }
    if (settings?.notifications === 'important') {
      return { sent: false, reason: 'non-essential-messages-disabled' };
    }
    if (typeof office?.state === 'function') {
      const state = await office.state();
      openTasks = (state?.tasks || [])
        .filter((t) => ['queued', 'running', 'awaiting_approval'].includes(t.status))
        .slice(0, 3)
        .map((t) => ({ division: t.division, status: t.status, project: String(t.project || '').slice(0, 60) }));
    }
  } catch {
    // Non-fatal: continue with casual banter even if workspace state is unavailable.
  }

  const participants = pickBanterParticipants(bots.configured, 3);
  const timeSlot =
    hour >= 7 && hour < 11
      ? 'pagi (baru mulai jam kerja, ngopi, nyiapin fokus hari ini)'
      : hour >= 11 && hour < 15
        ? 'siang (istirahat makan siang / rehat sebentar di kantor)'
        : hour >= 15 && hour < 19
          ? 'sore (menjelang selesai kerja, obrolan santai/ide ringan)'
          : 'malam (santai di luar jam sibuk)';

  const castLines = participants.map((id, idx) => {
    const p = OFFICE_PERSONAS[id];
    return `${idx + 1}. division="${id}" | Nama: ${p.name} | Gender: ${p.gender === 'male' ? 'LAKI-LAKI' : 'PEREMPUAN'} | Divisi: ${p.role} | Tugas: ${p.duties} | Gaya: ${p.tone}`;
  });

  const prompt = [
    'Buat obrolan singkat dan SANGAT NATURAL di grup Telegram internal Anshel Virtual Tech antar pegawai berikut supaya grup terasa hidup dan hangat (tidak sepi).',
    `Waktu sekarang (WIB): ${timeSlot}.`,
    openTasks.length
      ? `Catatan tugas kantor nyata yang ada (opsional boleh disinggung ringan tanpa mengarang selesai): ${JSON.stringify(openTasks)}`
      : 'Tidak ada tugas mendesak yang perlu dilaporkan; buat obrolan ringan kantor yang relevan dengan peran/hobi/ide kerja masing-masing.',
    '',
    'PESERTA OBROLAN (HARUS sesuai urutan ini, tepat 1 pesan per peserta):',
    ...castLines,
    '',
    'ATURAN KETAT:',
    '1. WAJIB BEDAKAN GENDER: Pegawai LAKI-LAKI (Bima, Eka, Galih, Indra) harus ngobrol dengan gaya cowok Indonesia yang santai, lugas, bro/kasual (misal "Eh", "Aman", "Gas", "Boleh tuh"). DILARANG keras cowok pakai gaya manja/genit/imut ala cewek.',
    '2. Pegawai PEREMPUAN (Alya, Citra, Dara, Fara, Hana, Jihan, Kirana, Laras) ngobrol dengan gaya cewek kantor yang ramah, luwes, dan natural sesuai kepribadiannya.',
    '3. Peserta ke-1 membuka obrolan sambil menyapa/mention peserta ke-2. Peserta ke-2 membalas peserta ke-1. Peserta ke-3 (jika ada) ikut nimbrung menanggapi obrolan mereka.',
    '4. Tiap pesan maksimal 1-2 kalimat pendek (40-150 karakter), bahasa Indonesia sehari-hari yang natural, tanpa gaya laporan formal, tanpa emoji berlebihan.',
    '5. DILARANG mengarang pekerjaan sudah selesai, sudah deploy, sudah posting, atau hasil cek server palsu.',
    '6. Balas HANYA JSON array: [{"division":"...","text":"..."}, ...].',
  ].join('\n');

  const gemini = await callGemini(
    env,
    {
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.9,
        maxOutputTokens: 700,
        responseMimeType: 'application/json',
      },
    },
    { fetchImpl, timeoutMs: 25000 }
  );

  let turns: Array<{ division: string; text: string }> = [];
  if (gemini.ok && gemini.text) {
    try {
      const parsed = JSON.parse(gemini.text);
      if (Array.isArray(parsed)) {
        turns = parsed
          .filter(
            (item) =>
              item &&
              participants.includes(item.division) &&
              typeof item.text === 'string' &&
              item.text.trim().length >= 8
          )
          .slice(0, participants.length)
          .map((item) => ({ division: item.division, text: item.text.trim().slice(0, 300) }));
      }
    } catch {
      turns = [];
    }
  }

  if (turns.length < 2) {
    const [d1, d2] = participants;
    const p1 = OFFICE_PERSONAS[d1];
    const p2 = OFFICE_PERSONAS[d2];
    turns = [
      {
        division: d1,
        text:
          p1.gender === 'male'
            ? `Eh ${p2.name}, lagi fokus bahas apa nih hari ini? Biar nggak sepi grupnya.`
            : `Halo ${p2.name}! Hari ini lagi kepikiran ide atau rencana apa nih di bagian ${p2.role}?`,
      },
      {
        division: d2,
        text:
          p2.gender === 'male'
            ? `Aman ${p1.name}, lagi nyiapin catatan kecil dulu buat bagian ${p2.role}. Kalau ada yang butuh bareng, langsung lempar aja di sini.`
            : `Hai ${p1.name}, lagi santai sambil nyicil ide untuk ${p2.role} nih. Kalau Bos Dika atau tim ada yang mau dibahas, langsung aja ya!`,
      },
    ];
  }

  const silent = settings?.quiet === true;
  let lastMessageId: number | undefined;
  const delivered = [];
  for (let i = 0; i < turns.length; i++) {
    if (i > 0 && delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
    const turn = turns[i];
    const msgId = await sendOfficeBotMessage(env, turn.division, turn.text, {
      fetchImpl,
      replyTo: lastMessageId,
      silent,
    });
    lastMessageId = msgId;
    delivered.push({ division: turn.division, name: OFFICE_PERSONAS[turn.division]?.name, messageId: msgId });
  }

  return { sent: true, mode: 'natural-banter', geminiStatus: gemini.reason, delivered };
}

