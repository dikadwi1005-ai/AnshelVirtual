import test from 'node:test';
import assert from 'node:assert/strict';
import { createCloudApi } from '../api/route.ts';
import {
  callGemini,
  extractTelegramGroupPayload,
  handleDirectTelegramWebhook,
  pollNativeGmailFlightAlerts,
  runNativeScheduledDraftWorker,
  telegramWebhookSecret,
} from '../server/native-automation.ts';

const TEST_ENV = {
  N8N_TOKEN: 'anshel-native-secret-token-2026-123456',
  GEMINI_API_KEY: 'test-gemini-key',
  TELEGRAM_USER_ID: '1001',
  TELEGRAM_CHAT_ID: '-100999',
  TELEGRAM_BOT_TOKENS_JSON: JSON.stringify({ management: '111:AAA' }),
};

test('extractTelegramGroupPayload filters bots and extracts group message + reply metadata', () => {
  assert.equal(
    extractTelegramGroupPayload({
      update_id: 1,
      message: { chat: { id: -100, type: 'group' }, from: { id: 9, is_bot: true }, text: 'halo' },
    }),
    null
  );

  const extracted = extractTelegramGroupPayload({
    update_id: 42,
    message: {
      message_id: 77,
      chat: { id: -100999, type: 'supergroup' },
      from: { id: 1001, is_bot: false },
      text: 'Alya, cek status ya',
      reply_to_message: {
        from: { first_name: 'Bima' },
        text: 'Antrean masih aman',
      },
    },
  });

  assert.equal(extracted.chatId, '-100999');
  assert.equal(extracted.userId, '1001');
  assert.equal(extracted.updateId, '42');
  assert.equal(extracted.messageId, 77);
  assert.equal(extracted.replyTo.sender, 'Bima');
  assert.equal(extracted.replyTo.text, 'Antrean masih aman');
});

test('callGemini sends x-goog-api-key and extracts non-thought candidate text', async () => {
  let calledUrl = '';
  let calledKey = '';
  const result = await callGemini(
    TEST_ENV,
    { contents: [{ role: 'user', parts: [{ text: 'Halo' }] }] },
    {
      fetchImpl: async (url, options) => {
        calledUrl = String(url);
        calledKey = options.headers['x-goog-api-key'];
        return new Response(
          JSON.stringify({
            candidates: [
              {
                finishReason: 'STOP',
                content: {
                  parts: [
                    { thought: true, text: 'internal reasoning' },
                    { text: 'Halo Pak, semua siap.' },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      },
    }
  );

  assert.match(calledUrl, /gemini-3\.5-flash-lite:generateContent$/);
  assert.equal(calledKey, 'test-gemini-key');
  assert.equal(result.ok, true);
  assert.equal(result.text, 'Halo Pak, semua siap.');
});

test('POST /api/telegram-webhook/management rejects invalid secret token and accepts valid secret', async () => {
  const api = createCloudApi({}, TEST_ENV);

  const rejected = await api.fetch(
    new Request('https://anshel-virtual.vercel.app/api/telegram-webhook/management', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-telegram-bot-api-secret-token': 'wrong-secret',
      },
      body: JSON.stringify({ update_id: 1 }),
    })
  );
  assert.equal(rejected.status, 403);

  const accepted = await api.fetch(
    new Request('https://anshel-virtual.vercel.app/api/telegram-webhook/management', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-telegram-bot-api-secret-token': telegramWebhookSecret(TEST_ENV, 'management'),
      },
      body: JSON.stringify({ update_id: 2, message: { chat: { id: 1, type: 'private' }, from: { id: 1, is_bot: false }, text: 'hi' } }),
    })
  );
  assert.equal(accepted.status, 200);
  const body = await accepted.json();
  assert.equal(body.ignored, true);
});

test('runNativeScheduledDraftWorker claims draft, calls Gemini, and finishes task', async () => {
  let finishedPayload = null;
  const mockOffice = {
    async claim(kinds, taskId, scheduled) {
      assert.deepEqual(kinds, ['draft']);
      assert.equal(scheduled, true);
      return {
        id: 'task-1',
        token: 'lease-1',
        division: 'marketing',
        project: 'BCIFT Blog',
        prompt: 'Buat ringkasan SEO singkat',
      };
    },
    async finish(id, token, payload) {
      assert.equal(id, 'task-1');
      assert.equal(token, 'lease-1');
      finishedPayload = payload;
    },
  };

  const result = await runNativeScheduledDraftWorker(mockOffice, TEST_ENV, {
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          candidates: [
            {
              finishReason: 'STOP',
              content: { parts: [{ text: 'Draf Ringkasan SEO BCIFT\n1. Fokus kata kunci logistik.' }] },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      ),
  });

  assert.equal(result.claimed, true);
  assert.equal(result.status, 'completed');
  assert.equal(finishedPayload.status, 'completed');
  assert.match(finishedPayload.output, /Draf Ringkasan SEO BCIFT/);
});

test('pollNativeGmailFlightAlerts skips cleanly when Gmail OAuth env vars are absent', async () => {
  const result = await pollNativeGmailFlightAlerts({}, TEST_ENV);
  assert.equal(result.ok, true);
  assert.equal(result.skipped, true);
  assert.equal(result.reason, 'gmail-not-configured');
});

test('handleDirectTelegramWebhook ignores non-avt callback queries cleanly', async () => {
  const result = await handleDirectTelegramWebhook({}, TEST_ENV, {
    update_id: 99,
    callback_query: { id: 'cb-1', data: 'other:action', from: { id: 1001 } },
  });
  assert.equal(result.ok, true);
  assert.equal(result.ignored, true);
});
