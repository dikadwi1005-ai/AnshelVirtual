import { createCloudStore } from '../server/cloud-store.ts';
import { configuredOfficeBots } from '../server/telegram-office.ts';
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

// Clear any legacy webhooks (e.g. old Vercel URL) without dropping queued updates.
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

// Acknowledge final offsets with Telegram so processed updates are never replayed.
if (dirtyOffsets.size > 0) {
  await Promise.allSettled(
    [...dirtyOffsets].map(async (division) => {
      const offset = offsets.get(division);
      if (offset === undefined) return;
      await telegramCall(tokens[division], 'getUpdates', { offset, limit: 1, timeout: 0 });
    })
  );
}

console.log(`Poller cycle selesai. Total update diproses: ${processedCount}.`);
process.exit(0);
