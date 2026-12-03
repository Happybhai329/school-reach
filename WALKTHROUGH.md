# School Reach — the 3-minute walkthrough

Checked screen by screen on the live deployment at https://school-reach.onrender.com on
29 Nov 2026 (commit `614d704`), then re-checked locally and again live on 3 Dec 2026 (commit
`1d6c542`) — dashboard, Compose, the Templates page, campaign detail, the entry form, the empty
state, `/health`, and a Sheets export with the workbook read back afterwards.

The app sends **WhatsApp only**, through CRM-Messaging, from Meta-approved templates. Access is
now by **employee ID**: sign in with the ID from the department sheet and only an `Active` row is
accepted. The entry form is a staff screen behind that sign-in, not a public page. The sign-in,
the staff-only entry form, the template-send-on-submit and the Compose name suggestions described
below are in the current local build and **not yet deployed** — the live site still serves
`1d6c542`. While `SMS_DRIVER=log` (no gateway token) every message is simulated: it is written to
`message_logs` with a `log_…` id and no phone receives anything. The template process up to a
real send is in `WHATSAPP-TEMPLATES.md`.

---

## Live site

The live deployment runs commit `1d6c542` — the WhatsApp-only build with the six seeded
templates. The employee sign-in and staff entry form are newer than that deployment; the rows
below marked *(local build)* are what the current code shows.

| What | Live / current build |
| --- | --- |
| Sign-in | *(local build)* Employee ID card; an unknown ID is refused, a Resigned ID says so |
| Empty dashboard wording | *(local build)* “No contacts yet” + “Use Add student above, or fill in the entry form to start collecting details.” |
| Campaign detail columns | Student · Contact · Status · **Provider id** · Sent at · Message sent |
| Phone format in `SR_Message_Log` | `+919990090003` (written with `RAW` so Sheets keeps the `+`) |
| Sync when Sheets is off / rejected | **200** with `{"status":"not_configured"}` or `{"status":"error"}` plus the reason in the log |

## The six seeded WhatsApp templates

Every install inserts these rows on startup when they are missing (matched on `tempName`). All
six start **pending**, so Compose offers none of them until CRM-Messaging shows Approved and
someone clicks **Mark approved** on **Templates**:

| Templates page | tempName | Variables (in order) |
| --- | --- | --- |
| Admission open | `school_admission_open` | `father_name`, `class_name`, `school_name` |
| Fee reminder | `school_fee_reminder` | `father_name`, `student_name`, `class_name` |
| Open house invite | `school_open_house_invite` | `father_name`, `school_name` |
| Prime Classes admission (demo) | `prime_classes_admission_open` | `father_name`, `class_name` |
| Prime Classes thank you (warm) | `prime_classes_thank_you` | `father_name`, `student_name` |
| Prime Classes thank you (Sainik, RMS, Navodaya) | `prime_classes_thank_you_entrance` | `father_name`, `student_name` |

The exact provider body, category (`MARKETING`), language (`en`) and sample values for each are
in [`WHATSAPP-TEMPLATES.md`](WHATSAPP-TEMPLATES.md); the app sends the row's `language` and
`tempName` with every message.

---

## The 3 minutes

1. **Sign in** — open https://school-reach.onrender.com/ and enter an Active employee ID from the
   department sheet (for example `TPC2510AP`). Only Active rows are accepted, and the sidebar then
   shows the employee's name and ID with a **Sign out** button.
   With no contacts the table reads **“No contacts yet”** and the footer **“0 contacts · page 1 of 1”**.
   With the three demo contacts present this state cannot appear: a page number past the end is
   clamped to the last real page, so `/?page=99` opens **`3 contacts · page 1 of 1`** with the three
   rows. Delete the demo contacts (below) to see the empty state.

2. **Add a student** — click **Add student** (top right), fill **Student name** and
   **Contact number** (only those two are required), optionally class/school, then
   **Save student**. The row appears in the table immediately.
   A number typed as `9990070001` is stored and displayed as `+91 99900 70001`.

3. **Or use the entry form** — **Entry form** in the sidebar (https://school-reach.onrender.com/form)
   Fill the parent's details and, optionally, pick an approved template under **Send a WhatsApp
   message** at the bottom. **Save and send message** stores the contact and sends that template to
   the number in the same pass; the confirmation names the employee who saved it and reports whether
   the message went out. With no template selected the button just reads **Save details**.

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
   SR_Templates   6 rows   pending / approved state per template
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

1. **Create the templates** in CRM-Messaging, exactly as listed in `WHATSAPP-TEMPLATES.md`:
   `school_admission_open`, `school_fee_reminder`, `school_open_house_invite`,
   `prime_classes_admission_open`, `prime_classes_thank_you` and
   `prime_classes_thank_you_entrance`. The app's six seeded rows already carry those
   tempNames, so nothing has to be typed into the app.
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
