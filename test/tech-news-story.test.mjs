import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTechFeed, fetchTechBrief } from '../scripts/tech-news-story.mjs';

const now = Date.parse('2026-12-28T00:00:00Z');
const item = (title, date) => '<item><title>' + title + '</title><link>https://example.com/article</link><pubDate>' + date + '</pubDate><description><![CDATA[<p>Product details</p>]]></description></item>';
const fresh = item('New AI laptop &amp; tablet', 'Sun, 27 Dec 2026 18:00:00 GMT');
const old = item('Old laptop', 'Mon, 21 Dec 2026 00:00:00 GMT');

test('parses recent technology reporting and decodes text', () => {
  const rows = parseTechFeed('<rss>' + fresh + old + '</rss>', now);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].title, 'New AI laptop & tablet');
  assert.equal(rows[0].summary, 'Product details');
});

test('uses an available feed when another fails', async () => {
  let calls = 0;
  const brief = await fetchTechBrief(async () => {
    if (++calls === 1) throw new Error('offline');
    return { ok: true, text: async () => '<rss>' + fresh + '</rss>' };
  }, now);
  assert.equal(brief.title, 'New AI laptop & tablet');
  assert.ok(brief.feed);
});

test('does not silently use stale reporting', async () => {
  await assert.rejects(fetchTechBrief(async () => ({ ok: true, text: async () => '<rss>' + old + '</rss>' }), now));
});
