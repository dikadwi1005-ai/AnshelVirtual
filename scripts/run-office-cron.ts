import { createCloudStore } from '../server/cloud-store.ts';
import { dispatchOfficeGroupCheckin, dispatchOfficeGroupEvent, configuredOfficeBots, officeGroupConfig, sendOfficeBotMessage } from '../server/telegram-office.ts';
import { dispatchNaturalOfficeBanter, runNativeAutomationTick, runNativeScheduledDraftWorker } from '../server/native-automation.ts';
import { notifyAutomation, runAutomation } from '../server/studio-schedule.ts';

const task = process.argv[2] || 'all';
const env = process.env;

if (!env.DATABASE_URL) {
  console.error('DATABASE_URL belum diatur. Melewati eksekusi.');
  process.exit(0);
}
if (!env.TELEGRAM_BOT_TOKENS_JSON || !env.TELEGRAM_CHAT_ID || !env.TELEGRAM_USER_ID) {
  console.error('Konfigurasi Telegram (TELEGRAM_BOT_TOKENS_JSON / TELEGRAM_CHAT_ID / TELEGRAM_USER_ID) belum lengkap. Melewati eksekusi.');
  process.exit(0);
}

const office = createCloudStore(env.DATABASE_URL);

async function runTask(name: string) {
  if (name === 'automation-15m') {
    const tick = await runNativeAutomationTick(office, env);
    console.log('[automation-15m]', JSON.stringify(tick));
    if (env.STUDIO_SCHEDULER_ENABLED === 'true') {
      const studio = await runAutomation(office);
      const notified =
        env.STUDIO_SCHEDULER_TELEGRAM === 'true' &&
        configuredOfficeBots(env).configured.includes('management') &&
        officeGroupConfig(env).chatId
          ? await notifyAutomation(office, (message) =>
              sendOfficeBotMessage(env, 'management', message, {
                fetchImpl: (url, options) => fetch(url, { ...options, signal: AbortSignal.timeout(4000) }),
              })
            )
          : 0;
      console.log('[studio-tick]', JSON.stringify({ ...studio, notified }));
    }
    return;
  }

  if (name === 'auto-office-hourly') {
    if (env.STUDIO_SCHEDULER_ENABLED === 'true' && env.STUDIO_SCHEDULER_USE_AUTO_OFFICE === 'true') {
      try {
        const studio = await runAutomation(office);
        console.log('[auto-office-studio]', JSON.stringify(studio));
      } catch (err) {
        console.warn('[auto-office-studio] skipped:', err instanceof Error ? err.message : String(err));
      }
    }
    const result = await dispatchOfficeGroupEvent(office, env);
    console.log('[auto-office-hourly]', JSON.stringify(result));
    return;
  }

  if (name === 'auto-office-checkin') {
    const result = await dispatchOfficeGroupCheckin(office, env);
    console.log('[auto-office-checkin]', JSON.stringify(result));
    return;
  }

  if (name === 'office-banter') {
    const result = await dispatchNaturalOfficeBanter(office, env, { organic: false });
    console.log('[office-banter]', JSON.stringify(result));
    return;
  }

  if (name === 'office-banter-organic') {
    const result = await dispatchNaturalOfficeBanter(office, env, { organic: true });
    console.log('[office-banter-organic]', JSON.stringify(result));
    return;
  }

  if (name === 'gemini-scheduled-draft') {
    const result = await runNativeScheduledDraftWorker(office, env);
    console.log('[gemini-scheduled-draft]', JSON.stringify(result));
    return;
  }

  throw new Error(`Tugas tidak dikenal: ${name}`);
}

const tasks =
  task === 'all'
    ? ['automation-15m', 'auto-office-hourly', 'auto-office-checkin', 'gemini-scheduled-draft']
    : [task];

for (const name of tasks) {
  await runTask(name);
}

process.exit(0);
