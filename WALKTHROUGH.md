# School Reach — the 3-minute walkthrough

Checked screen by screen on the live deployment at https://school-reach.onrender.com on
29 Nov 2026 (commit `614d704`, `SMS_DRIVER=log`): dashboard, Compose, campaign detail, the public
form, the empty state, `/health`, and a Sheets export with the workbook read back afterwards.

Sending is **simulated** while `SMS_DRIVER=log`: every message is written to `message_logs`
with a `log_…` id. No phone receives anything yet — that needs a sender number on the Twilio
account (see the end of this file).

---

## Live site

**https://school-reach.onrender.com** runs the same commit as this document, so what you see
there is what this walkthrough describes:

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
   Pick a **Template**, edit the body if you like, optionally name the campaign, then click
   **Send to 3** (the button label is always `Send to <count>`).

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
   `{"status":"ok","database":"postgres","sync":{"sheetsConfigured":true,…},"sms":{…}}`.

8. **Google Sheets** — every form/dashboard submission is mirrored to **`SR_Students`** (one row
   per contact, updated in place) and appended to **`SR_Leads`**; a finished campaign appends its
   rows to **`SR_Message_Log`**; a full export rewrites **`SR_Campaigns`**. Observed after one
   3-recipient campaign:

   ```
   SR_Students  3 rows   contact +919990090003
   SR_Leads     3 rows   contact +919990090003
   SR_Campaigns 1 row    completed, total 3, sent 3
   SR_Message_Log 3 rows contact +919990090003  status sent  sid log_8cb1d7769ad1fa37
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

## Sender preflight (verified)

At startup the app asks Twilio whether `TWILIO_FROM` is really a number on the account, and says
so once at boot instead of after the first campaign fails. Read-only; it is a warning, never a
crash, and the same state is reported on `/health`:

```
driver=log         health.sms = {"driver":"log","from":"+17372212163","checked":false,"verified":null,
                                 "reason":"driver is log - no provider call"}
driver=twilio      [sms] preflight: TWILIO_FROM +17372212163 is NOT on account ACdb4577… - sends will fail
number on account  health.sms = {"driver":"twilio","checked":true,"verified":true,
                                 "reason":"+1555… is on account AC…"}
number missing     health.sms = {"driver":"twilio","checked":true,"verified":false,
                                 "reason":"+1555… is not a phone number on account AC…"}
```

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

1. **A sender number on the Twilio account** — the account has **none** today, so
   `TWILIO_FROM=+17372212163` fails the preflight. Buy an SMS-capable number
   (Twilio Console → Phone Numbers → Buy a number) and put it in `TWILIO_FROM`.
2. **Verified recipients while on trial** — a trial can only message numbers added as Caller IDs
   (max 5), which is why parents' numbers fail until the account is upgraded.
3. Upgrade the Twilio account (billing) and choose the India route: US sender (no DLT, random
   short code, higher per-message cost) or an Indian sender with DLT registration, or WhatsApp
   via Twilio.

`TWILIO_AUTH_TOKEN` is set in both `.env` and the Render environment.
