# Migrasi Penuh dari n8n ke GitHub + Vercel (Native Automation)

Seluruh alur n8n di folder `workflows/` sekarang memiliki pengganti langsung di kode repo (`server/native-automation.ts`, `api/route.ts`, dan `.github/workflows/anshel-automation.yml`) sehingga **n8n tidak lagi dibutuhkan**.

## Pemetaan Workflow Lama (n8n) -> Native

| Workflow n8n Lama | Pengganti Native |
| --- | --- |
| `office_telegram_group_natural.json` + `n8n_saring_pesan_manusia_telegram_2026.js` | `POST /api/telegram-webhook/management` (Telegram -> Vercel -> Gemini langsung) |
| `office_leads_flights.json` | GitHub Actions tiap 15 menit -> `POST /api/integrations/automation/run` |
| `office_gmail_flight_alerts.json` | GitHub Actions tiap 15 menit -> `POST /api/integrations/automation/gmail-poll` |
| `office_studio_schedule.json` | GitHub Actions tiap 15 menit -> `POST /api/integrations/studio-tick` |
| `office_telegram_fourbot_auto.json` | GitHub Actions tiap jam & 12:00 WIB -> `/api/integrations/office-group/dispatch` & `/checkin` |
| `office_gemini_scheduled.json` | GitHub Actions tiap 20 menit (09-16 WIB) -> `POST /api/integrations/worker/run-scheduled` |

## Langkah Aktivasi (Sekali Saja)

### 1. Tambah Environment Variable di Vercel Production
- `GEMINI_API_KEY`: API key Google AI Studio / Gemini (yang sebelumnya disimpan di n8n).
- `GEMINI_MODEL` (opsional): default `gemini-3.5-flash-lite`.
- `N8N_TOKEN`: tetap pakai token acak minimal 24 karakter yang sudah ada (dipakai sebagai Bearer token dari GitHub Actions & dasar secret webhook Telegram).
- **Opsional (khusus Gmail Flight Alerts tanpa n8n):** `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN`, dan `GMAIL_FLIGHT_ALERT_LABEL=Anshel/FlightAlerts`.

Deploy ulang Vercel Production dari commit `main` terbaru.

### 2. Tambah Secret di GitHub Repository
Buka **Settings -> Secrets and variables -> Actions** di repo GitHub:
- **Repository Secret:** `ANSHEL_AUTOMATION_TOKEN` = isi dengan nilai yang sama persis seperti `N8N_TOKEN` di Vercel.
- **Repository Variable (opsional):** `ANSHEL_API_URL` = `https://anshel-virtual.vercel.app` (default sudah mengarah ke URL ini).

### 3. Pindahkan Webhook Telegram Alya dari n8n ke Vercel
Setelah Vercel Production aktif, login ke dashboard Anshel lalu panggil `POST /api/automation/native-setup` (dengan body `{}`), atau jalankan sekali dari browser console saat sudah login:
```js
await fetch('/api/automation/native-setup', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: '{}'
}).then(r => r.json());
```
Endpoint ini akan memindahkan webhook bot Alya langsung ke `https://anshel-virtual.vercel.app/api/telegram-webhook/management` (dan callback Jihan jika aktif).

### 4. Matikan n8n
Setelah webhook dipindahkan dan GitHub Actions `Anshel Native Automation (Pengganti n8n)` berjalan normal, semua workflow di n8n dapat di-Unpublish atau dimatikan sepenuhnya.
