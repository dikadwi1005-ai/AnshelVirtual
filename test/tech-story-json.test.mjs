import test from 'node:test';
import assert from 'node:assert/strict';
import { requestStoryJson, storySchema } from '../scripts/tech-story-json.mjs';

const valid = { title: 'Teknologi', cast: [{ id: 'a' }, { id: 'b' }], scenes: Array(9).fill({}) };

test('retries invalid JSON and returns a complete story', async () => {
  let calls = 0;
  const story = await requestStoryJson(async () => ++calls === 1 ? '{broken' : JSON.stringify(valid), x => x);
  assert.equal(calls, 2);
  assert.equal(story.title, 'Teknologi');
});

test('fails after three malformed responses', async () => {
  let calls = 0;
  await assert.rejects(requestStoryJson(async () => { calls++; return '{'; }, x => x));
  assert.equal(calls, 3);
});

test('requires structured cast and scenes', () => {
  assert.ok(storySchema.required.includes('cast'));
  assert.ok(storySchema.required.includes('scenes'));
});
