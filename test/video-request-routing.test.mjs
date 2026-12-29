import test from 'node:test';
import assert from 'node:assert/strict';
import { videoRequestDivision } from '../scripts/video-request-routing.mjs';

test('routes group video requests to Galih when configured', () => {
  assert.equal(videoRequestDivision(['management', 'video', 'social']), 'video');
});

test('uses management as fallback without the video bot', () => {
  assert.equal(videoRequestDivision(['management', 'social']), 'management');
});
