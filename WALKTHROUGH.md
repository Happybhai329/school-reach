# School Reach — the 3-minute walkthrough

Checked screen by screen on the live deployment at https://school-reach.onrender.com on
29 Nov 2026 (commit `614d704`), then re-checked locally against the WhatsApp-only build:
dashboard, Compose, the Templates page, campaign detail, the public form, the empty state,
`/health`, and a Sheets export with the workbook read back afterwards.

The app sends **WhatsApp only**, through CRM-Messaging, from Meta-approved templates. While
`SMS_DRIVER=log` (no gateway token) every message is simulated: it is written to
`message_logs` with a `log_…` id and no phone receives anything. The template process up to a
real send is in `WHATSAPP-TEMPLATES.md`.

---

## Live site

The live deployment runs the last published commit; the screens below describe the app in
this repository (the WhatsApp-only build needs a redeploy to appear there):

| What | Live |
| --- | --- |
| Empty dashboard wording | “No contacts yet” + “Use Add student above, or share the public form link with parents to start collecting details.” |
| Campaign detail columns | Student · Contact · Status · **Provider id** · Sent at · Message sent |
| Phone format in `SR_Message_Log` | `+919990090003` (written with `RAW` so Sheets keeps the `+`) |
| Sync when Sheets is off / rejected | **200** with `{"status":"not_configured"}` or `{"status":"error"}` plus the reason in the log |

---

## The 3 minutes

1. **Open the dashboard** — https://school-reach.onrender.com/
   With no contacts the table reads **“No contacts yet”** and the footer **“0 contacts · page 1 of 1”**.
   With the three demo contacts present this state cannot appear: a page number past the end is
   clamped to the last real page, so `/?page=99` opens **`3 contacts · page 1 of 1`** with the three
   rows. Delete the demo contacts (below) to see the empty state.

2. **Add a student** — click **Add student** (top right), fill **Student name** and
   **Contact number** (only those two are required), optionally class/school, then
   **Save student**. The row appears in the table immediately.
   A number typed as `9990070001` is stored and displayed as `+91 99900 70001`.

3. **Or let a parent do it** — send them https://school-reach.onrender.com/apply
   Submitting **Submit details** shows **“Details received”** and the student appears in the
   dashboard list immediately.

4. **Compose** — https://school-reach.onrender.com/compose
   The blue chip shows **`3 recipients`** with the three demo contacts. The `0 recipients` state
   needs an empty contact list, so it is not visible on the live demo data. Opted-out and non-consenting contacts are excluded from that
   number *and* from the send; they show up on the campaign as **skipped** with a reason.
   **All contacts (bulk)** is selected by default, so one click targets every number in the
   list; **Filter the list** narrows by search, class, school or date first. Pick an
   **approved** template (the body is fixed — WhatsApp delivers the approved text), optionally
   name the campaign, then click **Send to 3** (the button label is always `Send to <count>`).
   A template that is still pending is not offered; approve it on **Templates** first.

5. **Watch the campaign** — it opens `/campaigns/<id>`:
   - **Progress** reads `3 of 3 processed · 0 failed`, status **completed**.
   - **Recipients** shows exactly one row per student: their own contact
     (`+91 99900 90001`, `+91 99900 90002`, `+91 99900 90003`), status `sent`, the **Provider id**
     (`log_7b0b5e43de278638`, `log_b6f8a1918cd85d08`, `log_8cb1d7769ad1fa37` — ids are issued per
     send, so a new campaign shows new ones), the time, and the message rendered **for that
     student** (“…a seat reserved for DEMO Aarav Sharma…”).
   - The same values are available without the UI: `GET /api/campaigns/<id>` → each log’s
     `provider_sid`.

6. **Dashboard totals** — back on `/`, “Messages sent” now shows 3.

7. **Uptime route** — https://school-reach.onrender.com/health returns 200:
   `{"status":"ok","database":"postgres","sync":{"sheetsConfigured":true,…},"whatsapp":{…}}`.

8. **Google Sheets** — every form/dashboard submission is mirrored to **`SR_Students`** (one row
   per contact, updated in place) and appended to **`SR_Leads`**; a finished campaign appends its
   rows to **`SR_Message_Log`**; a full export rewrites **`SR_Campaigns`** and
   **`SR_Templates`** (tempName, approval state, variable order, body). Observed after one
   3-recipient campaign:

   ```
   SR_Students    3 rows   contact +919990090003
   SR_Leads       3 rows   contact +919990090003
   SR_Campaigns   1 row    completed, total 3, sent 3
   SR_Templates   3 rows   pending / approved state per template
   SR_Message_Log 3 rows   contact +919990090003  status sent  sid log_8cb1d7769ad1fa37
   ```

   The log tab keeps the number in E.164 with the leading `+`, written with
   `valueInputOption=RAW` so Sheets stores it as text.
   Export from the UI/API with `POST /api/sync/sheets/export`.

---

## When Sheets is off (verified)

With `GOOGLE_SERVICE_ACCOUNT_EMAIL` / `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY` unset:

```
health: {"status":"ok","sync":{"sheetsConfigured":false,
        "message":"GOOGLE_SERVICE_ACCOUNT_EMAIL / GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY are not set,
                   so the Google Sheets mirror is off and nothing is written to Sheets."}}
POST /api/sync/sheets/export → HTTP 200 {"status":"not_configured","message":"…"}
stderr: [sheets] export skipped: GOOGLE_SERVICE_ACCOUNT_EMAIL / … are not set, …
POST /api/students → HTTP 201   (the app keeps working; Postgres/SQLite is the record)
```

With credentials present but **rejected** (unusable private key):

```
POST /api/sync/sheets/export → HTTP 200 {"status":"error","message":"error:1E08010C:DECODER routines::unsupported"}
stderr: [sheets] export failed: error:1E08010C:DECODER routines::unsupported
```

No 500 either way. Both states were reproduced on the live deployment itself, by removing and
then corrupting `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY` on Render, redeploying, calling the export,
and restoring the key afterwards.

## When Postgres is unreachable (verified)

```
[db] PostgreSQL attempt 1/3 failed (connect ECONNREFUSED 127.0.0.1:1)
[db] PostgreSQL attempt 2/3 failed (connect ECONNREFUSED 127.0.0.1:1)
[db] PostgreSQL attempt 3/3 failed (connect ECONNREFUSED 127.0.0.1:1)
[db] PostgreSQL unavailable - falling back to SQLite
GET /health → {"status":"ok","database":"sqlite"}
```

The same flow then works on the SQLite file `data/app.db`: students created, campaign sent,
`3` `message_logs` rows with `log_…` ids.

---

## Sender state (`/health`)

The app never exposes the token. It reports the driver and whether a gateway token exists:

```
driver=log      whatsapp = {"driver":"log","checked":false,"verified":null,
                            "reason":"driver is log - no provider call"}
token set       whatsapp = {"driver":"crm","checked":true,"verified":null,
                            "reason":"gateway configured (https://app.crm-messaging.cloud/index.php/Api/sendMsg); the provider has no read-only check"}
token missing   whatsapp = {"driver":"crm","checked":true,"verified":false,
                            "reason":"WHATSAPP_API_TOKEN is not set - every send will fail"}
```

`verified: null` is expected on the live gateway: it publishes no read-only endpoint, so a real
test message is the only proof. The same state is logged once at boot as `[whatsapp] preflight: …`.

---

## Demo data in the app

Three labelled sample contacts are in the live app so Compose and the dashboard open with a
non-zero audience: **DEMO Aarav Sharma** (`+91 99900 90001`), **DEMO Diya Verma**
(`+91 99900 90002`), **DEMO Kabir Nair** (`+91 99900 90003`). Each says “DEMO sample row … safe
to delete” in **Remarks**.

- **Delete:** Dashboard → the row’s **Delete** link (confirm) — removes the contact and their
  message history.
- Their one campaign (`Campaign 2026-11-28`, 3 sent) stays in **Campaigns**: campaigns have no
  delete button in the UI.

## Still needed to reach a phone

This app sends **WhatsApp through CRM-Messaging** (`SMS_DRIVER=crm`), not SMS: no DLT
registration, but every message must be a Meta-approved template.

1. **Create the templates** in CRM-Messaging, exactly as listed in `WHATSAPP-TEMPLATES.md`
   (`school_admission_open`, `school_fee_reminder`, `school_open_house_invite`). The app's
   seeded rows already carry those tempNames.
2. **Mark each one approved** on the **Templates** page once CRM-Messaging shows Approved.
   Compose only offers approved templates.
3. **Set `WHATSAPP_API_TOKEN`** in the Render environment (and `.env` locally), then
   redeploy so the running instance picks it up.
4. **Check `/health`** — `whatsapp.driver` should read `crm`, with
   `reason: "gateway configured (…); the provider has no read-only check"`.
5. **Send one test message** to a number you control before messaging parents.

New templates can be added from the dashboard at any time (Templates → Add a template); each
starts as pending and becomes sendable only after you mark it approved.

Until the token is set the app runs the `log` driver, so everything stays demoable and
nothing leaves the server.
