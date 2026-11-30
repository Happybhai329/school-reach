# 🏫 School Reach — Student CRM, Intake Portal & SMS/WhatsApp Campaign Platform

<p align="center">
  <a href="https://school-reach.onrender.com"><img src="https://img.shields.io/badge/Live%20App-Render-46E3B7?style=for-the-badge&logo=render&logoColor=black" alt="Live App"></a>
  <a href="https://github.com/Happybhai329"><img src="https://img.shields.io/badge/Author-Happy%20Bhasin-blue.svg?style=for-the-badge&logo=github" alt="Author"></a>
  <a href="https://www.linkedin.com/in/happy-bhasin-908191267"><img src="https://img.shields.io/badge/LinkedIn-Connect-0A66C2.svg?style=for-the-badge&logo=linkedin" alt="LinkedIn"></a>
  <a href="mailto:bhasinhappy0506@gmail.com"><img src="https://img.shields.io/badge/Email-bhasinhappy0506%40gmail.com-D14836.svg?style=for-the-badge&logo=gmail&logoColor=white" alt="Email"></a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/React-18.3.1-61DAFB?style=for-the-badge&logo=react&logoColor=black" alt="React">
  <img src="https://img.shields.io/badge/Vite-5.4.2-646CFF?style=for-the-badge&logo=vite&logoColor=white" alt="Vite">
  <img src="https://img.shields.io/badge/Node.js-%3E=18-339933?style=for-the-badge&logo=node.js&logoColor=white" alt="Node.js">
  <img src="https://img.shields.io/badge/Express-4.19.2-000000?style=for-the-badge&logo=express&logoColor=white" alt="Express">
  <img src="https://img.shields.io/badge/PostgreSQL-Supabase-4169E1?style=for-the-badge&logo=postgresql&logoColor=white" alt="PostgreSQL">
  <img src="https://img.shields.io/badge/SQLite-Fallback-003B57?style=for-the-badge&logo=sqlite&logoColor=white" alt="SQLite">
  <img src="https://img.shields.io/badge/Twilio-SMS%20%26%20WhatsApp-F22F46?style=for-the-badge&logo=twilio&logoColor=white" alt="Twilio">
</p>

**School Reach** is a full-stack student admissions CRM, public parent intake portal, and template-driven **SMS & WhatsApp campaign automation platform**. Built with **React 18**, **Vite**, **Express**, dual-engine **PostgreSQL (Supabase) / SQLite3**, **Twilio**, and **Google Sheets API v4** mirroring.

- 🌐 **Live Dashboard:** [https://school-reach.onrender.com](https://school-reach.onrender.com)
- 📝 **Public Parent Intake Form:** [https://school-reach.onrender.com/apply](https://school-reach.onrender.com/apply)
- 📖 **3-Minute Verified Walkthrough:** See [`WALKTHROUGH.md`](WALKTHROUGH.md)

---

## 🏗️ System Architecture

```mermaid
flowchart TD
    Parent["Parent / Guardian"] -->|Submits Form| PublicUI["Public Form (/apply)"]
    Admin["Admissions Staff"] -->|Auth Cookie Session| Dashboard["React 18 CRM & Composer"]

    PublicUI -->|"POST /api/students (Rate Limited + Honeypot)"| API["Express.js REST API"]
    Dashboard -->|Filter, Stats, Campaigns| API

    API --> DBSelector{"DATABASE_URL Reachable?"}
    DBSelector -- Yes --> PG["PostgreSQL (Supabase Schema: school_reach, Pooler :6543)"]
    DBSelector -- No / Fallback --> SQLite["Local SQLite3 (./data/app.db)"]

    API -->|"Batch Size 25 / Concurrency 5"| SMSLayer{"SMS_DRIVER"}
    SMSLayer -- twilio --> TwilioSMS["Twilio Programmable SMS (DLT Ready)"]
    SMSLayer -- whatsapp --> TwilioWA["Twilio WhatsApp Business"]
    SMSLayer -- log --> SimLog["Simulated Audit Log (log_*)"]

    TwilioSMS -->|"Webhook: /api/twilio/status"| API
    TwilioWA -->|"Webhook: /api/twilio/status"| API

    API -->|"Optimistic Write-Back / Export (RAW E.164)"| GSheets["Google Sheets Mirror (SR_Students, SR_Leads, SR_Campaigns, SR_Message_Log)"]
```

---

## ✨ Key Capabilities

### 1. Public Lead Capture & Deduplication (`/apply`)
- Zero-friction parent submission form with honey-pot spam trap (`website` field) and sliding-window rate limiting (`20 req/min`).
- Automatic **E.164 phone number normalization** (e.g., `9990070001` $\rightarrow$ `+919990070001`).
- Upserts returning families from `/apply` while preventing accidental overwrites via `409 Conflict` when staff add students in the authenticated CRM.

### 2. Dual-Engine Database Resilience (`server/db.js` & `server/schema.js`)
- **Isolated PostgreSQL Schema (`school_reach`):** Prevents table collisions (`students`, `campaigns`, `templates`, `message_logs`, `sync_meta`) when sharing a multi-app Supabase instance.
- **Auto Transaction Pooler Rewrite:** Automatically rewrites Supabase session pooler URLs (`*.pooler.supabase.com:5432`) to transaction mode (`:6543`) with TCP keep-alive guards.
- **Automatic SQLite Fallback:** Gracefully retries PostgreSQL at startup (`3` attempts) and seamlessly falls back to `./data/app.db` (`SQLite3`) without downtime if Postgres is unavailable.

### 3. Template-Based Campaign Engine & DLT Compliance (`/compose`)
- Supports **SMS**, **WhatsApp**, and **Simulated (`log`)** drivers controlled via `SMS_DRIVER`.
- Dynamic merge-tag renderer (`renderTemplate`) supporting `{{student_name}}`, `{{father_name}}`, `{{class_name}}`, `{{school_name}}`, `{{dob}}`, `{{contact_number}}`, and `{{father_occupation}}`, automatically stripping unresolved tags cleanly for DLT carrier safety.
- **Strict Eligibility Filtering:** Automatically excludes opted-out or non-consenting students and records them in `message_logs` with `status = 'skipped'` and explicit audit reasons rather than inflating send counts.
- **Resumable Chunked Dispatch:** Processes recipients in micro-batches (`BATCH_SIZE = 25`, `CONCURRENCY = 5`) via `POST /api/campaigns/:id/process` with per-recipient Twilio SID tracking (`provider_sid`), failed-recipient retry support, and live `/api/twilio/status` delivery webhooks.
- **Startup Sender Preflight:** Verifies `TWILIO_FROM` / `TWILIO_WHATSAPP_FROM` against Twilio on boot without crashing, exposing readiness at `/health`.

### 4. Non-Blocking Google Sheets Mirror (`server/googleSheets.js` & `server/sheetStore.js`)
- Lazily provisions and synchronizes 4 dedicated tabs using Google Service Account credentials:
  - `SR_Students` — current student directory (updated in place)
  - `SR_Leads` — append-only intake audit log
  - `SR_Campaigns` — campaign metrics and status summaries
  - `SR_Message_Log` — per-message delivery attempts written with `valueInputOption=RAW` so `+91...` phone numbers remain text.
- Database remains the strict source of truth; unconfigured or rejected Sheets credentials degrade gracefully (`200 OK` with `status: "not_configured"` or `"error"`).

### 5. Analytics, Filtering & CSV Export (`/`)
- Filtered KPIs (`/api/stats/summary` with response caching), 14-day acquisition trend chart, class/school breakdowns, out-of-range page clamping (`/?page=99` safely clamps to the last page), and filter-aware CSV export (`/api/students/export.csv`).

---

## 📂 Project Structure

```text
school-reach/
├── .env.example                    # Environment configuration template
├── package.json                    # Scripts & dependencies (ESM)
├── render.yaml                     # Render deployment blueprint
├── vite.config.js                  # Vite dev server & build config
├── WALKTHROUGH.md                  # End-to-end live verification walkthrough
├── client/
│   ├── index.html
│   └── src/
│       ├── App.jsx                 # Client routes (/apply, /login, /, /compose, /campaigns/:id)
│       ├── main.jsx
│       ├── styles.css
│       ├── lib/api.js              # Fetch wrapper with 401 session handling
│       ├── components/
│       │   ├── Filters.jsx         # Class, school, status, date-range & search filters
│       │   ├── Shell.jsx           # Authenticated app navigation & sender/DB badges
│       │   └── StudentModal.jsx    # Add/edit student record modal
│       └── pages/
│           ├── Dashboard.jsx       # KPI summary, charts, paginated table & CSV export
│           ├── Compose.jsx         # Audience filter, DLT template editor & live preview
│           ├── Campaigns.jsx       # Campaign history list
│           ├── CampaignDetail.jsx  # Real-time progress bar, skipped/sent logs & retry button
│           ├── Login.jsx           # Shared dashboard password login
│           └── PublicForm.jsx      # Public parent lead submission portal (/apply)
└── server/
    ├── index.js                    # Express server, static SPA serve, /health & startup bootstrap
    ├── db.js                       # PostgreSQL (Supabase :6543) & SQLite3 dual driver
    ├── schema.js                   # Cross-engine DDL & default DLT template seeding
    ├── sms.js                      # Twilio SMS, WhatsApp & simulated log driver + preflight
    ├── templates.js                # Merge-tag compiler & default SMS/WhatsApp templates
    ├── googleSheets.js             # Google Sheets API v4 JWT client
    ├── sheetStore.js               # 4-tab mirror mapping & lazy spreadsheet setup
    ├── syncEngine.js               # Periodic & on-demand sync coordinator
    ├── studentsQuery.js            # Parameterized filter & sort builder
    ├── phone.js                    # E.164 phone number normalization
    ├── auth.js                     # HMAC-signed session cookies & auth middleware
    ├── limiter.js                  # In-memory sliding-window rate limiter
    ├── cache.js                    # Short-TTL stats response cache
    └── routes/
        ├── auth.js                 # /api/auth/*
        ├── students.js             # /api/students/* & /export.csv
        ├── stats.js                # /api/stats/summary
        ├── campaigns.js            # /api/templates, /api/messages/preview, /api/campaigns/*
        └── sync.js                 # /api/sync/*
```

---

## ⚙️ Quick Start & Local Development

### Prerequisites
- **Node.js `>= 18`** and **npm**
- *(Optional)* PostgreSQL / Supabase connection URL (defaults cleanly to local SQLite `./data/app.db` when omitted)
- *(Optional)* Twilio account credentials & Google Service Account JSON keys

### Installation & Setup

```bash
# 1. Clone the repository
git clone https://github.com/Happybhai329/school-reach.git
cd school-reach

# 2. Install dependencies
npm install

# 3. Copy environment template and configure values
cp .env.example .env
```

### Running Locally

```bash
# Terminal 1: Start Express API server with hot reload (port 10000)
npm run dev:server

# Terminal 2: Start Vite React dev server with API proxy
npm run dev
```

Or run the production bundle directly:

```bash
npm run build
npm start
```

> **Note on Zero-Config Demo Mode:** Leave `DATABASE_URL`, `SMS_DRIVER=log`, and `GOOGLE_SERVICE_ACCOUNT_*` empty to run immediately against SQLite with simulated `log_*` message IDs. Default `DASHBOARD_PASSWORD` falls back to `admin123` locally (with a startup warning) unless overridden or `AUTH_DISABLED=true`.

---

## 🔌 Core API Reference

| Method | Endpoint | Description | Auth |
| :--- | :--- | :--- | :---: |
| `GET` | `/health` | System uptime, DB engine (`postgres`/`sqlite`), sync state & Twilio sender preflight | No |
| `POST` | `/api/auth/login` | Authenticate with dashboard password and issue signed session cookie | No |
| `GET` | `/api/auth/me` | Check authentication state (`authenticated`, `authDisabled`, `defaultPassword`) | No |
| `POST` | `/api/students` | Submit parent intake form (with honeypot, phone normalization & upserts) | Optional |
| `GET` | `/api/students` | Paginated, filtered student list (`q`, `class_name`, `school_name`, `from`, `to`) | Yes |
| `GET` | `/api/students/export.csv` | Download CSV matching active filter parameters | Yes |
| `GET` | `/api/stats/summary` | KPI totals, delivery rate, class/school breakdowns & 14-day trend | Yes |
| `GET` / `POST` | `/api/templates` | List or create reusable SMS/WhatsApp templates | Yes |
| `POST` | `/api/messages/preview` | Preview merge-tag substitution for a given `studentId` | Yes |
| `POST` | `/api/campaigns` | Create campaign & partition eligible vs. opted-out (`skipped`) recipients | Yes |
| `POST` | `/api/campaigns/:id/process` | Dispatch next batch (`BATCH_SIZE=25`, `CONCURRENCY=5`) | Yes |
| `POST` | `/api/campaigns/:id/retry-failed` | Re-queue failed/undelivered recipients for retry | Yes |
| `POST` | `/api/twilio/status` | Webhook receiver for Twilio message delivery receipts | Token |
| `POST` | `/api/sync/sheets/export` | Export full database snapshot to configured Google Sheets workbook | Yes |

---

## 🚀 Deployment (Render Blueprint)

This repository includes [`render.yaml`](render.yaml) for one-click deployment on [Render](https://render.com):
1. Connect `Happybhai329/school-reach` as a Blueprint or Web Service on Render.
2. Build Command: `npm install --include=dev && npm run build`
3. Start Command: `npm start` | Health Check Path: `/health`
4. Set secret environment variables (`DATABASE_URL`, `DASHBOARD_PASSWORD`, and optional Twilio / Google Service Account keys).

---

## 👤 Author & Maintainer

**Happy Bhasin**  
*Full Stack & AI Engineer* | Amity University Madhya Pradesh (B.Tech CSE with Minor in AI/ML)

- 🌐 **GitHub:** [@Happybhai329](https://github.com/Happybhai329)
- 💼 **LinkedIn:** [Happy Bhasin](https://www.linkedin.com/in/happy-bhasin-908191267)
- 📧 **Email:** [bhasinhappy0506@gmail.com](mailto:bhasinhappy0506@gmail.com)
- 📱 **Phone:** +91 9220553665

---

## 📄 License

This project is licensed under the MIT License.
