# 🏫 School Reach — Student CRM, Parent Intake Portal & WhatsApp Campaign Platform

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
  <img src="https://img.shields.io/badge/WhatsApp-Templates-25D366?style=for-the-badge&logo=whatsapp&logoColor=white" alt="WhatsApp">
</p>

**School Reach** is a full-stack student admissions CRM with a staff entry form and a template-driven **WhatsApp campaign platform**. Built with **React 18**, **Vite**, **Express**, dual-engine **PostgreSQL (Supabase) / SQLite3**, the **CRM-Messaging WhatsApp gateway**, and **Google Sheets API v4** mirroring.

Access is by **employee ID**. Staff sign in with the ID from the department sheet, and only a row whose `Status` is `Active` may use the app — the entry form is filled in by an employee, not by a parent. Every contact stores the employee who entered it. The only gate on a send is WhatsApp itself: every campaign goes out from a stored template that Meta has approved, and six of them are seeded (see [Template-Based WhatsApp Campaigns](#3-template-based-whatsapp-campaigns-compose)).

- 🌐 **Live Dashboard:** [https://school-reach.onrender.com](https://school-reach.onrender.com)
- 📝 **Staff Entry Form:** [https://school-reach.onrender.com/form](https://school-reach.onrender.com/form) (sign in with your employee ID)
- 📖 **3-Minute Verified Walkthrough:** See [`WALKTHROUGH.md`](WALKTHROUGH.md)

---

## 🏗️ System Architecture

```mermaid
flowchart TD
    Staff["Staff member"] -->|"Employee ID (Active rows only)"| Auth["sr_session cookie"]
    Auth --> Dashboard["React 18 CRM & Composer"]
    Auth --> StaffUI["Staff Entry Form (/form)"]

    StaffUI -->|"POST /api/students (+ optional template send)"| API["Express.js REST API"]
    Dashboard -->|Filter, Stats, Campaigns| API

    API --> DBSelector{"DATABASE_URL Reachable?"}
    DBSelector -- Yes --> PG["PostgreSQL (Supabase Schema: school_reach, Pooler :6543)"]
    DBSelector -- No / Fallback --> SQLite["Local SQLite3 (./data/app.db)"]

    API -->|"Batch Size 25 / Concurrency 5"| WALayer{"SMS_DRIVER"}
    WALayer -- crm --> CRMGateway["CRM-Messaging WhatsApp Gateway (Meta-approved template)"]
    WALayer -- log --> SimLog["Simulated Audit Log (log_*)"]

    API -->|"Optimistic Write-Back / Export (RAW E.164)"| GSheets["Google Sheets Mirror (SR_Students, SR_Leads, SR_Campaigns, SR_Templates, SR_Message_Log)"]
```

---

## ✨ Key Capabilities

### 1. Employee-Gated Entry & Deduplication (`/form`)
- **Employee ID sign-in.** no staff details are stored in this repository: `createTables()` seeds the `sr_employees` table only from the optional ID list in `EMPLOYEE_BOOTSTRAP_IDS` (on a fresh database), and the sheet sync supplies every name, department, role and status (the shared schema already has another app's `employees` table, which this app never touches), and `server/employeeSheet.js` then refreshes that table from the live sheet (`EMPLOYEE_SHEET_ID`/`EMPLOYEE_SHEET_GID`) at boot and every `EMPLOYEE_SYNC_MINUTES` (default 15). The sheet must be shared with `GOOGLE_SERVICE_ACCOUNT_EMAIL` as Viewer; until it is, the built-in roster is used and `/health.employees` reports the reason. Only `Active` rows sign in; a `Resigned` ID is refused, and an existing session stops working on its next request once the sheet marks that person Resigned.
- The entry form is a staff screen behind that gate — it is not a public portal. Each saved contact stores `created_by_employee_id`, so the dashboard list can be traced back to the employee who entered it.
- Form submission with honey-pot trap (`website` field) and sliding-window rate limiting (`20 req/min`).
- Automatic **E.164 phone number normalization** (e.g., `9990070001` $\rightarrow$ `+919990070001`).
- Upserts returning families from `/form` while preventing accidental overwrites via `409 Conflict` when staff add students from the dashboard.
- **Send while you save.** At the bottom of the form, pick an approved WhatsApp template and it is sent to that parent as soon as the details are stored — the form creates a one-recipient campaign, processes it and reports sent/failed on the confirmation screen.

### 2. Dual-Engine Database Resilience (`server/db.js` & `server/schema.js`)
- **Isolated PostgreSQL Schema (`school_reach`):** Prevents table collisions (`students`, `campaigns`, `templates`, `message_logs`, `sync_meta`) when sharing a multi-app Supabase instance.
- **Auto Transaction Pooler Rewrite:** Automatically rewrites Supabase session pooler URLs (`*.pooler.supabase.com:5432`) to transaction mode (`:6543`) with TCP keep-alive guards.
- **Automatic SQLite Fallback:** Gracefully retries PostgreSQL at startup (`3` attempts) and seamlessly falls back to `./data/app.db` (`SQLite3`) without downtime if Postgres is unavailable.

### 3. Template-Based WhatsApp Campaigns (`/compose`)
- One channel, WhatsApp, through **CRM-Messaging**. `SMS_DRIVER=crm` posts each send to the gateway with its `tempName`, `language` and bracket-filled body; `SMS_DRIVER=log` writes the same send into `message_logs` with a `log_…` id, so the app is demoable with no token.
- **Six seeded templates.** On startup the app inserts a row for each template it does not already have (matched on the provider `tempName`). All six start `pending`:

  | App name | tempName | Variables (in order) |
  | --- | --- | --- |
  | Admission open | `school_admission_open` | `father_name`, `class_name`, `school_name` |
  | Fee reminder | `school_fee_reminder` | `father_name`, `student_name`, `class_name` |
  | Open house invite | `school_open_house_invite` | `father_name`, `school_name` |
  | Prime Classes admission (demo) | `prime_classes_admission_open` | `father_name`, `class_name` |
  | Prime Classes thank you (warm) | `prime_classes_thank_you` | `father_name`, `student_name` |
  | Prime Classes thank you (Sainik, RMS, Navodaya) | `prime_classes_thank_you_entrance` | `father_name`, `student_name` |

  [`WHATSAPP-TEMPLATES.md`](WHATSAPP-TEMPLATES.md) has the exact provider body, sample values and approval steps for each one.
- **Approval gate:** a template is created `pending` and Compose offers only `approved` rows. Marking one approved sends nothing — it only unlocks the template; editing the wording or tempName puts it back to `pending`.
- Dynamic merge-tag renderer (`renderTemplate`) supporting `{{student_name}}`, `{{father_name}}`, `{{class_name}}`, `{{school_name}}`, `{{dob}}`, `{{contact_number}}`, and `{{father_occupation}}`, stripping unresolved tags so no `{{…}}` markup can reach a parent. Compose warns before a send when a contact is missing a field.
- **Strict Eligibility Filtering:** excludes opted-out or non-consenting students and records them in `message_logs` with `status = 'skipped'` and an explicit reason rather than inflating send counts.
- **Resumable Chunked Dispatch:** processes recipients in micro-batches (`BATCH_SIZE = 25`, `CONCURRENCY = 5`) via `POST /api/campaigns/:id/process`, with per-recipient `provider_sid` tracking and **Retry failed**. `message_logs.provider_body` keeps the exact string the gateway received, next to the readable `rendered_body`.
- **Startup Sender Preflight:** reports the driver and whether `WHATSAPP_API_TOKEN` is set at boot, exposing the state at `/health` without crashing (`log` driver when the token is absent).

### 4. Non-Blocking Google Sheets Mirror (`server/googleSheets.js` & `server/sheetStore.js`)
- Lazily provisions and synchronizes 5 dedicated tabs using Google Service Account credentials:
  - `SR_Students` — current student directory (updated in place)
  - `SR_Leads` — append-only intake audit log
  - `SR_Campaigns` — campaign metrics and status summaries
  - `SR_Templates` — each WhatsApp template with its tempName, approval state, variable order and body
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
│       ├── App.jsx                 # Session gate + routes (/, /form, /compose, /campaigns/:id)
│       ├── main.jsx
│       ├── styles.css
│       ├── lib/api.js              # JSON fetch wrapper (same-origin session cookie)
│       ├── components/
│       │   ├── Filters.jsx         # Search/filters, optional name autocomplete
│       │   ├── Shell.jsx           # Navigation, sender badge & signed-in employee
│       │   └── StudentModal.jsx    # Add/edit student record modal
│       └── pages/
│           ├── Login.jsx           # Employee ID sign-in
│           ├── Dashboard.jsx       # KPI summary, charts, paginated table & CSV export
│           ├── EntryForm.jsx       # Staff entry form with optional template send (/form)
│           ├── Compose.jsx         # Audience filter, name suggestions, template picker & preview
│           ├── Campaigns.jsx       # Campaign history list
│           └── CampaignDetail.jsx  # Real-time progress bar, skipped/sent logs & retry button
└── server/
    ├── index.js                    # Express server, static SPA serve, /health & startup bootstrap
    ├── auth.js                     # HMAC session cookie & requireEmployee middleware
    ├── employees.js                # Staff roster (employee IDs, status) from the sheet
    ├── routes/auth.js              # POST /api/auth/login, /logout, GET /me
    ├── db.js                       # PostgreSQL (Supabase :6543) & SQLite3 dual driver
    ├── schema.js                   # Cross-engine DDL & the six seeded template rows
    ├── sms.js                      # WhatsApp gateway & simulated log driver + preflight
    ├── whatsapp.js                 # Provider body, variable order & missing-field checks
    ├── templates.js                # Merge-tag compiler & the six seeded templates
    ├── googleSheets.js             # Google Sheets API v4 JWT client
    ├── sheetStore.js               # 5-tab mirror mapping & lazy spreadsheet setup
    ├── syncEngine.js               # Periodic & on-demand sync coordinator
    ├── studentsQuery.js            # Parameterized filter & sort builder
    ├── phone.js                    # E.164 phone number normalization
    ├── limiter.js                  # In-memory sliding-window rate limiter
    ├── cache.js                    # Short-TTL stats response cache
    └── routes/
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
- *(Optional)* a CRM-Messaging WhatsApp gateway token and Google Service Account JSON keys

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

> **Note on Zero-Config Demo Mode:** Leave `DATABASE_URL`, `SMS_DRIVER=log`, `WHATSAPP_API_TOKEN` and `GOOGLE_SERVICE_ACCOUNT_*` empty to run immediately against SQLite with simulated `log_*` message IDs. The roster comes from the department sheet, so any Active ID from it signs in (set `EMPLOYEE_BOOTSTRAP_IDS` only if you need an ID before the first sheet read); set `AUTH_SECRET` in production so the session cookie is signed with your own key.

---

## 🔌 Core API Reference

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `POST` | `/api/auth/login` | Sign in with `employeeId`; sets the signed `sr_session` cookie (Active rows only) |
| `POST` | `/api/auth/logout` | Clear the session cookie |
| `GET` | `/api/auth/me` | Session state plus the signed-in employee row |
| `GET` | `/health` | System uptime, DB engine (`postgres`/`sqlite`), sync state & WhatsApp driver/token state |
| `POST` | `/api/students` | Submit parent intake form (honeypot, phone normalization & upserts) |
| `GET` | `/api/students` | Paginated, filtered student list (`q`, `class_name`, `school_name`, `from`, `to`) |
| `GET` | `/api/students/export.csv` | Download CSV matching active filter parameters |
| `GET` | `/api/stats/summary` | KPI totals, delivery rate, class/school breakdowns & 14-day trend |
| `GET` / `POST` | `/api/templates` | List the six seeded WhatsApp templates, or add one (always `pending`) |
| `PATCH` | `/api/templates/:id` | Edit a template, mark it approved/pending, or set `active: false` |
| `POST` | `/api/messages/preview` | Render a template for one `studentId`, with the merge fields it is missing |
| `POST` | `/api/campaigns` | Create a campaign; skips opted-out / non-consenting contacts and unapproved templates |
| `POST` | `/api/campaigns/:id/process` | Dispatch the next batch (`BATCH_SIZE=25`, `CONCURRENCY=5`) |
| `POST` | `/api/campaigns/:id/retry-failed` | Re-queue failed recipients |
| `POST` | `/api/sync/sheets/export` | Export full database snapshot to configured Google Sheets workbook |

Every route above except `/health`, `/api/meta` and `/api/auth/*` requires the `sr_session` cookie from a successful employee sign-in; without it the API answers `401`, and a Resigned employee gets `403`.

---

## 🚀 Deployment (Render Blueprint)

This repository includes [`render.yaml`](render.yaml) for one-click deployment on [Render](https://render.com):
1. Connect `Happybhai329/school-reach` as a Blueprint or Web Service on Render.
2. Build Command: `npm install --include=dev && npm run build`
3. Start Command: `npm start` | Health Check Path: `/health`
4. Set secret environment variables (`DATABASE_URL`, `WHATSAPP_API_TOKEN`, `AUTH_SECRET` for cookie signing, and the optional Google Service Account keys).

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
