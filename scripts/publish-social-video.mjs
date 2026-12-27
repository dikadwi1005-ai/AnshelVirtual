import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import pg from 'pg';
import { configuredOfficeBots, sendOfficeBotMessage } from '../server/telegram-office.ts';

const env = process.env;
const releaseId = (process.argv[2] || env.RELEASE_ID || '').trim();
if (!releaseId) {
  console.error('RELEASE_ID wajib diisi.');
  process.exit(1);
}
if (!env.DATABASE_URL) {
  console.error('DATABASE_URL belum diatur.');
  process.exit(1);
}

const pool = new pg.Pool({ connectionString: env.DATABASE_URL, max: 1, allowExitOnIdle: true });
const row = (await pool.query('SELECT value FROM anshel.setting WHERE key=$1', [`video_release:${releaseId}`])).rows[0];
if (!row) {
  console.error(`Release ${releaseId} tidak ditemukan di database.`);
  await pool.end();
  process.exit(1);
}
const release = JSON.parse(row.value);
const mp4Path = resolve('dist-video/video.mp4');
if (!existsSync(mp4Path) && release.telegramFileId && env.TELEGRAM_BOT_TOKENS_JSON) {
  const bots = configuredOfficeBots(env);
  const token = bots.parsed[release.telegramBotDivision || 'management'] || bots.parsed.management;
  const info = await fetch(`https://api.telegram.org/bot${token}/getFile?file_id=${encodeURIComponent(release.telegramFileId)}`).then((r) => r.json());
  const filePath = info?.result?.file_path;
  if (!info?.ok || !filePath) {
    throw new Error(`Gagal mengambil file video dari Telegram: ${info?.description || 'unknown'}`);
  }
  const fileRes = await fetch(`https://api.telegram.org/file/bot${token}/${filePath}`);
  if (!fileRes.ok) throw new Error(`Gagal download video dari Telegram HTTP ${fileRes.status}`);
  await mkdir(dirname(mp4Path), { recursive: true });
  await writeFile(mp4Path, Buffer.from(await fileRes.arrayBuffer()));
}
if (!existsSync(mp4Path)) {
  throw new Error(`File video tidak ditemukan di ${mp4Path}`);
}
const videoBytes = await readFile(mp4Path);

const results = [];

// 1. YouTube Shorts (YouTube Data API v3)
async function uploadYouTubeShorts() {
  const { YOUTUBE_CLIENT_ID, YOUTUBE_CLIENT_SECRET, YOUTUBE_REFRESH_TOKEN } = env;
  if (!YOUTUBE_CLIENT_ID || !YOUTUBE_CLIENT_SECRET || !YOUTUBE_REFRESH_TOKEN) {
    return { platform: 'YouTube Shorts', status: 'skipped', detail: 'Token OAuth YouTube belum diatur di GitHub Secrets' };
  }
  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: YOUTUBE_CLIENT_ID,
      client_secret: YOUTUBE_CLIENT_SECRET,
      refresh_token: YOUTUBE_REFRESH_TOKEN,
      grant_type: 'refresh_token',
    }),
  }).then((r) => r.json());
  if (!tokenRes.access_token) {
    return { platform: 'YouTube Shorts', status: 'failed', detail: tokenRes.error_description || 'Gagal refresh token YouTube' };
  }

  const title = release.title.includes('#Shorts') ? release.title.slice(0, 100) : `${release.title.slice(0, 92)} #Shorts`;
  const initRes = await fetch(
    'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenRes.access_token}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Length': String(videoBytes.length),
        'X-Upload-Content-Type': 'video/mp4',
      },
      body: JSON.stringify({
        snippet: {
          title,
          description: release.caption || release.title,
          categoryId: '22',
        },
        status: {
          privacyStatus: env.YOUTUBE_PRIVACY || 'public',
          selfDeclaredMadeForKids: false,
        },
      }),
    }
  );
  const uploadUrl = initRes.headers.get('location');
  if (!initRes.ok || !uploadUrl) {
    return { platform: 'YouTube Shorts', status: 'failed', detail: `Init upload HTTP ${initRes.status}` };
  }
  const upRes = await fetch(uploadUrl, {
    method: 'PUT',
    headers: { 'Content-Type': 'video/mp4', 'Content-Length': String(videoBytes.length) },
    body: videoBytes,
  });
  const data = await upRes.json().catch(() => null);
  if (!upRes.ok || !data?.id) {
    return { platform: 'YouTube Shorts', status: 'failed', detail: data?.error?.message || `Upload HTTP ${upRes.status}` };
  }
  return { platform: 'YouTube Shorts', status: 'uploaded', url: `https://youtube.com/shorts/${data.id}` };
}

// 2. TikTok (Content Posting API v2 — FILE_UPLOAD)
async function uploadTikTok() {
  const token = env.TIKTOK_ACCESS_TOKEN;
  if (!token) {
    return { platform: 'TikTok', status: 'skipped', detail: 'TIKTOK_ACCESS_TOKEN belum diatur di GitHub Secrets' };
  }
  const initRes = await fetch('https://open.tiktokapis.com/v2/post/publish/inbox/video/init/', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json; charset=UTF-8' },
    body: JSON.stringify({
      source_info: {
        source: 'FILE_UPLOAD',
        video_size: videoBytes.length,
        chunk_size: videoBytes.length,
        total_chunk_count: 1,
      },
    }),
  });
  const initData = await initRes.json().catch(() => null);
  const uploadUrl = initData?.data?.upload_url;
  if (!initRes.ok || !uploadUrl) {
    return { platform: 'TikTok', status: 'failed', detail: initData?.error?.message || `HTTP ${initRes.status}` };
  }
  const putRes = await fetch(uploadUrl, {
    method: 'PUT',
    headers: {
      'Content-Type': 'video/mp4',
      'Content-Range': `bytes 0-${videoBytes.length - 1}/${videoBytes.length}`,
      'Content-Length': String(videoBytes.length),
    },
    body: videoBytes,
  });
  if (!putRes.ok) {
    return { platform: 'TikTok', status: 'failed', detail: `Upload chunk HTTP ${putRes.status}` };
  }
  return { platform: 'TikTok', status: 'uploaded', detail: 'Terkirim ke TikTok (publish_id: ' + (initData?.data?.publish_id || 'ok') + ')' };
}

// 3. Instagram Reels (Instagram Graph API)
async function uploadInstagramReels() {
  const { IG_USER_ID, IG_ACCESS_TOKEN, PUBLIC_VIDEO_URL } = env;
  if (!IG_USER_ID || !IG_ACCESS_TOKEN) {
    return { platform: 'Instagram Reels', status: 'skipped', detail: 'IG_USER_ID / IG_ACCESS_TOKEN belum diatur di GitHub Secrets' };
  }
  if (!PUBLIC_VIDEO_URL) {
    return { platform: 'Instagram Reels', status: 'skipped', detail: 'URL video publik untuk Instagram belum tersedia' };
  }
  const createRes = await fetch(`https://graph.facebook.com/v21.0/${IG_USER_ID}/media`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      media_type: 'REELS',
      video_url: PUBLIC_VIDEO_URL,
      caption: `${release.title}\n\n${release.caption || ''}`.trim().slice(0, 2200),
      access_token: IG_ACCESS_TOKEN,
    }),
  }).then((r) => r.json());
  if (!createRes?.id) {
    return { platform: 'Instagram Reels', status: 'failed', detail: createRes?.error?.message || 'Gagal buat container Reels' };
  }
  // Wait for Meta video processing
  for (let i = 0; i < 12; i++) {
    await new Promise((r) => setTimeout(r, 5000));
    const st = await fetch(`https://graph.facebook.com/v21.0/${createRes.id}?fields=status_code&access_token=${IG_ACCESS_TOKEN}`).then((r) => r.json());
    if (st?.status_code === 'FINISHED') break;
    if (st?.status_code === 'ERROR') {
      return { platform: 'Instagram Reels', status: 'failed', detail: 'Meta gagal memproses video Reels' };
    }
  }
  const pubRes = await fetch(`https://graph.facebook.com/v21.0/${IG_USER_ID}/media_publish`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ creation_id: createRes.id, access_token: IG_ACCESS_TOKEN }),
  }).then((r) => r.json());
  if (!pubRes?.id) {
    return { platform: 'Instagram Reels', status: 'failed', detail: pubRes?.error?.message || 'Gagal publish Reels' };
  }
  return { platform: 'Instagram Reels', status: 'uploaded', detail: `Reels terbit (ID: ${pubRes.id})` };
}

results.push(await uploadYouTubeShorts());
results.push(await uploadTikTok());
results.push(await uploadInstagramReels());

const anyUploaded = results.some((r) => r.status === 'uploaded');
release.status = anyUploaded ? 'published' : 'approved_awaiting_tokens';
release.publishResults = results;
release.publishedAt = Date.now();
await pool.query(
  'INSERT INTO anshel.setting(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
  [`video_release:${releaseId}`, JSON.stringify(release)]
);
await pool.end();

const summaryLines = [
  `📣 Laporan Rilis Video (ID: ${releaseId})`,
  `Judul: ${release.title}`,
  '',
  ...results.map((r) => {
    const icon = r.status === 'uploaded' ? '✅' : r.status === 'skipped' ? '⏸️' : '❌';
    return `${icon} ${r.platform}: ${r.url || r.detail}`;
  }),
];

if (env.TELEGRAM_BOT_TOKENS_JSON && env.TELEGRAM_CHAT_ID) {
  const bots = configuredOfficeBots(env);
  await sendOfficeBotMessage(env, bots.configured.includes('social') ? 'social' : 'management', summaryLines.join('\n'));
}
console.log(JSON.stringify({ releaseId, results }, null, 2));
