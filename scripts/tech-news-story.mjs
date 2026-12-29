// Recent technology reporting for the video studio. Only reporting facts are passed to the script writer.
const FEEDS = [
  'https://www.theverge.com/rss/index.xml',
  'https://techcrunch.com/feed/',
];

function decode(value) {
  return value.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
}

export function parseTechFeed(xml, now = Date.now()) {
  const field = (item, name) => decode((item.match(new RegExp('<' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + name + '>', 'i')) || [,''])[1]);
  return Array.from(xml.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi), m => {
    const item = m[1];
    const title = field(item, 'title');
    const url = field(item, 'link');
    const published = Date.parse(field(item, 'pubDate'));
    const summary = field(item, 'description').slice(0, 1100);
    return { title, url, published, summary };
  }).filter(x => x.title && /^https:\/\//i.test(x.url) &&
    Number.isFinite(x.published) && x.published <= now && now - x.published <= 72 * 3600000 &&
    /\b(AI|Apple|Google|Microsoft|Nvidia|chip|robot|robotics|smartphone|phone|laptop|tablet|battery|processor|device|space|satellite|screen|console|graphics)\b/i.test(x.title) &&
    !/\b(security|hack|hacking|breach|malware|ransomware|vulnerability|exploit|password|surveillance)\b/i.test(x.title));
}

export async function fetchTechBrief(fetchImpl = fetch, now = Date.now()) {
  const results = await Promise.allSettled(FEEDS.map(async feed => {
    const res = await fetchImpl(feed, { signal: AbortSignal.timeout(20000), headers: { 'User-Agent': 'AnshelVideoStudio/1.0' } });
    if (!res.ok) throw new Error('Feed HTTP ' + res.status);
    const xml = await res.text();
    return parseTechFeed(xml, now).map(x => ({ ...x, feed }));
  }));
  const articles = results.flatMap(r => r.status === 'fulfilled' ? r.value : [])
    .sort((a, b) => b.published - a.published);
  if (!articles.length) throw new Error('Tidak ada berita teknologi terverifikasi dari 72 jam terakhir. Coba lagi atau berikan topik manual.');
  return articles[0];
}
