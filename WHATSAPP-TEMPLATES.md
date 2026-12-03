# WhatsApp marketing — templates from creation to approval

School Reach sends **WhatsApp marketing through CRM-Messaging** — the same gateway the
Prime admission and forum-filling projects use. SMS is gone: there is no SMS channel, no
DLT registration and no carrier sender ID to manage. Everything in this app is WhatsApp.

The one rule that shapes the whole app:

> WhatsApp only delivers a template **Meta has approved**. Free-typed text reaches a parent
> only if they messaged you in the last 24 hours — which marketing messages cannot rely on.

So every campaign is sent from a stored template, and a template can only be sent after it
is marked **approved** in this app. Compose never offers an unapproved template.

---

## 1. How the pieces fit

```
App template (body with {{father_name}}, ...)
        │  has provider_template = the tempName approved in CRM-Messaging
        ▼
POST https://app.crm-messaging.cloud/index.php/Api/sendMsg
Authorization: Bearer <WHATSAPP_API_TOKEN>

to=+919876543210
msg=Dear [Rakesh Sharma], admissions for [Class 5] at [Green Valley] are now open...
tempName=school_admission_open
channel=whatsapp
mediaUrl=
        ▼
Meta-approved template on the parent's phone
```

The gateway replaces each `[value]` in `msg` with the template's next variable: the
**first bracket is `{{1}}`, the second is `{{2}}`**, and so on. That is why the order of
merge fields in the app's body is also the variable order registered with Meta.

| App merge field | Becomes | Typical text |
| --- | --- | --- |
| `{{father_name}}` | `[father's name]` | Dear **Rakesh Sharma**, |
| `{{student_name}}` | `[student's name]` | the fee for **Aarav Sharma** |
| `{{class_name}}` | `[class]` | admissions for **Class 5** |
| `{{school_name}}` | `[school name]` | at **Green Valley School** |
| `{{dob}}`, `{{contact_number}}`, `{{father_occupation}}` | one variable each | optional |

Each merge field may appear **once** in a template. A repeated field would become a second
variable and the gateway would fill it with the next value, so the app refuses it.

---

## 2. Before the first template (one-time)

1. Open the **CRM-Messaging panel** for the school's WhatsApp Business account.
2. Make sure the WhatsApp number is connected and the Meta business verification is done.
   Templates cannot be submitted for an unverified business.
3. Copy the **API token** — that is `WHATSAPP_API_TOKEN`. Do not paste it into a chat, a
   commit or a screenshot.
4. Put the token where the app reads it:
   - **Local:** `.env` (gitignored).
   - **Render:** the `school-reach` service → **Environment** → `WHATSAPP_API_TOKEN`, then
     redeploy.

Verify the app is pointed at WhatsApp, not the simulator:

```json
GET /health → "whatsapp": {
  "driver": "crm",
  "checked": true,
  "verified": null,
  "reason": "gateway configured (https://app.crm-messaging.cloud/index.php/Api/sendMsg); the provider has no read-only check"
}
```

`verified: null` is expected — the gateway has no read-only check, so a real test message is
the proof. `driver: "log"` means the token is missing and sends are simulated.

---

## 3. Step A — write the template text

Meta reviews the exact wording, so write it as the parent will read it.

**Do**

- Keep a clear fixed part: who you are, what the message is about, what to do next.
- Put variables in the middle of a sentence, never as the first or last characters.
- Use realistic sample values (a real-looking name, class and school).
- Choose category **MARKETING** for admissions, fees, events and reminders.
- Keep it short: one or two sentences, no links you have not verified.
- Hindi/regional text is fine — WhatsApp handles Unicode. Keep the same variable order.

**Don't**

- Make the whole message a variable ("{{1}} {{2}}").
- Repeat a variable.
- Use the same variable number in a different position than the app's body.
- Promise fees, discounts or seats you cannot honour.
- Add a variable for something many records do not have (an empty value makes Meta reject
  that recipient; the app fails that row with a clear "Missing {{field}}" error).

The app shows the variable order live on the **Templates** page and in the API:

```
Variables: {{1}} = father_name · {{2}} = class_name · {{3}} = school_name
```

---

## 4. Step B — create it in CRM-Messaging

In the panel open **WhatsApp → Templates → Create template**. The menu label may differ
slightly; the fields are the same.

1. **Name**: the `tempName` — lowercase letters, numbers and `_`. Use the same name in the
   app. Recommended: `school_<purpose>`.
2. **Category**: `MARKETING`.
3. **Language**: `en` (or `hi` for a Hindi template). The app sends the template row's
   `language` (default `en`) with every request, so it must match the language you submit
   here — a mismatch reads as "template not found" on the provider side.
4. **Body**: paste the text with `{{1}}`, `{{2}}` … in the same order as the app's merge
   fields.
5. **Sample values**: fill every variable with a realistic value. They are only for review;
   they are never sent to a parent.
6. Submit.

### The templates this app already has rows for

Create these with exactly these names and bodies; the seeded rows already carry the
tempName, so nothing else needs editing.

**1. `school_admission_open`**

```
Dear {{1}}, admissions for {{2}} at {{3}} are now open. Reply to this message and our team will help you complete the admission form.
```

| Variable | Sample | Comes from |
| --- | --- | --- |
| `{{1}}` | Rakesh Sharma | `father_name` |
| `{{2}}` | Class 5 | `class_name` |
| `{{3}}` | Green Valley School | `school_name` |

**2. `school_fee_reminder`**

```
Dear {{1}}, the fee instalment for {{2}} in {{3}} is due this week. Please contact the school office if you need any help.
```

| Variable | Sample | Comes from |
| --- | --- | --- |
| `{{1}}` | Rakesh Sharma | `father_name` |
| `{{2}}` | Aarav Sharma | `student_name` |
| `{{3}}` | Class 5 | `class_name` |

**3. `school_open_house_invite`**

```
Dear {{1}}, you are invited to the open house at {{2}} this Saturday. We look forward to meeting you there.
```

| Variable | Sample | Comes from |
| --- | --- | --- |
| `{{1}}` | Rakesh Sharma | `father_name` |
| `{{2}}` | Green Valley School | `school_name` |

**4. `prime_classes_admission_open`** (demo marketing template)

```
Dear {{1}}, admissions are open at Prime Classes for {{2}}. Small batches, daily practice tests and doubt-clearing sessions help every student score better. Reply to this message to book a free demo class.
```

| Variable | Sample | Comes from |
| --- | --- | --- |
| `{{1}}` | Rakesh Sharma | `father_name` |
| `{{2}}` | Class 5 | `class_name` |

It is seeded as **pending** like the others: create it in CRM-Messaging with this exact
wording, the same two variables in that order, category **MARKETING**, then mark it approved
in the app once Meta approves it. A contact without a father's name fails that row with
"Missing {{father_name}}", so fill father names for this audience — or remove the first
variable from both the provider template and the app body.

**5. `prime_classes_thank_you`** (warm thank-you for parents who enquired)

```
Dear {{1}}, thank you for considering Prime Classes for {{2}}. Our teachers focus on strong basics, small batches and regular practice tests so every child improves with confidence. Reply to this message to book a free demo class, and we will be glad to guide your family.
```

| Variable | Sample | Comes from |
| --- | --- | --- |
| `{{1}}` | Rakesh Sharma | `father_name` |
| `{{2}}` | Aarav Sharma | `student_name` |

`student_name` is required on every record, so this template only fails a row that has no
father's name ("Missing {{father_name}}"). Send it to the parents who filled the public form
in the last few days rather than to the whole list — it reads as a reply to their enquiry.

**6. `prime_classes_thank_you_entrance`** (warm thank-you naming the exams and batches)

```
Dear {{1}}, thank you for considering Prime Classes for {{2}}. Our Sainik School, RMS and Navodaya preparation in the Aarambh and Aaveg batches builds strong basics with daily practice and regular tests. Reply to this message to book a free demo class and meet the teachers.
```

| Variable | Sample | Comes from |
| --- | --- | --- |
| `{{1}}` | Rakesh Sharma | `father_name` |
| `{{2}}` | Aarav Sharma | `student_name` |

The exam names and the batch names are fixed wording, not variables, so every parent gets the
same approved sentence and the app never sends an empty batch name. Keep them in that exact
form when you create the provider template — the sentence "Our Sainik School, RMS and Navodaya
preparation in the Aarambh and Aaveg batches" is one string, so a comma or wording change in
the app means the same change in CRM-Messaging and a fresh review. Like entry 5 it only fails
a row with no father's name.

---

## 5. Step C — wait for approval

| Status in CRM-Messaging | What it means | What to do |
| --- | --- | --- |
| **In review / Pending** | Meta is checking the wording, category and samples. | Wait. Usually minutes to a few hours; can take up to 24 hours. |
| **Approved** | The exact body and variable count are live. | Mark it approved in this app (step D). |
| **Rejected** | Meta refused the wording, category or samples. | Read the reason, edit the template in CRM-Messaging, resubmit, wait again. |

### Common rejection reasons and fixes

| Reason | Fix |
| --- | --- |
| "Template text is too generic" | Say what the message is about in the fixed text; do not make it all variables. |
| Variable at the very start or end | Start and end with fixed words ("Dear …", "… the school office."). |
| Sample values look like placeholders | Use realistic names, classes and school names. |
| Wrong category | Admission, fee and event messages are **MARKETING**, not UTILITY. |
| Wording differs from what the app sends | The fixed words must match exactly. If you change one, change both. |
| Too many variables | Keep to the values the app can guarantee for every recipient. |

**Changing an approved template:** editing the body in CRM-Messaging creates a new review.
The old approved version stays live until the new one is approved. If you change the wording
or variable order in the app before that, the app must not be used to send — update the app body and mark it pending until the provider version is approved again.

### Prove the send path without sending anything

```
node scripts/crm-pipeline-check.mjs
npm run check:ui
```

`crm-pipeline-check` starts the real server on a clean SQLite database with the CRM driver
pointed at a local recording gateway, then checks the seeded template (pending, two
variables), the approval gate, the live preview, one real send with the captured
`tempName`/`language`/bracket values, a revoked approval blocking the batch, a missing
variable failing the row, and a provider error landing as `failed` in `message_logs` and the
campaign counters. `check:ui` mounts the real Compose page in jsdom with a stubbed API and
asserts the preview shows the substituted body for a complete contact and the visible
missing-variable warning for each incomplete one. Neither needs a token or sends a message.

---

## 6. Step D — add it in this app and mark it approved

Open **Templates** in the sidebar.

1. **Add a template**: name it for the school (for example "Results published"), paste the
   approved `tempName`, and write the body using the same merge fields **in the same order**
   as `{{1}}`, `{{2}}` … The page shows the resulting variable order as you type.
2. The new row is **pending**. It appears on Templates, but Compose will not offer it.
3. When CRM-Messaging shows the template **Approved**, click **Mark approved** on its row.
4. It now appears in Compose. "Move to pending" hides it again immediately.

Nothing is sent by approving a row — it only unlocks the template for Compose.

If the sample student has a value for every variable, Compose shows the message rendered for
that real contact before you send.

---

## 7. Step E — bulk sending

Compose has two audience modes:

- **All contacts (bulk)** — every number collected by the app: the public form, Add student,
  CSV import and the Google Sheet mirror. This is the one-click bulk send.
- **Filter the list** — narrow by search, class, school or date, then send to that group.

Both modes apply the same safety rules, so the count you see is the count that will send:

- contacts with `consent = false` are skipped;
- contacts with `opted_out = true` are skipped;
- invalid numbers fail with "Invalid contact number" instead of being counted as sent;
- a missing template variable fails that recipient with "Missing {{field}}";
- every skip and failure is kept on the campaign with its reason.

Type a campaign name (optional), then **Send to N**. The browser pumps the send in batches,
so a free Render instance can finish a large list across several short requests and resume
if it sleeps. Watch progress on the campaign page; **Retry failed** re-queues only the rows
that failed.

---

## 8. Google Sheet tabs this app maintains

All of it lives in the workbook named by `SHEETS_SAVE_SPREADSHEET_ID`, shared with the
service account as Editor. The app creates the tabs itself:

| Tab | Contents |
| --- | --- |
| `SR_Students` | Current contact list, one row per number (the numbers campaigns send to). |
| `SR_Leads` | Every public-form submission, appended (never rewritten). |
| `SR_Campaigns` | Campaign name, status, channel, template, totals, timestamps. |
| `SR_Templates` | Every WhatsApp template with its tempName, approval status, variable order and body. |
| `SR_Message_Log` | Per-recipient result: number, name, class, status, provider id, rendered body, error. |

`POST /api/sync/sheets/export` (or the Dashboard sync button) rewrites the snapshot tabs and
includes `SR_Templates`; a finished campaign also appends its rows to `SR_Message_Log` as it
runs.

---

## 9. Test with one number first

1. Add your own number as a student (for example `9990070001` → stored `+919990070001`).
2. Templates → confirm the template is **approved**.
3. Compose → **Filter the list** → search your number → pick the template → **Send to 1**.
4. Open the campaign: the row should be `sent` with a provider id. The phone should show the
   approved template with your values.

If it fails, the campaign row keeps the gateway's exact error — fix that first.

---

## 10. Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| `/health` shows `driver: "log"` | `WHATSAPP_API_TOKEN` is missing; sends are simulated. Set it and redeploy. |
| HTTP 401/403 from the gateway | Token is wrong or revoked. Copy a fresh one from CRM-Messaging. |
| "is still waiting for Meta approval" | Mark the template approved in the app only after CRM-Messaging shows Approved. |
| "Missing {{father_name}}" on a row | That contact has no father's name. Fill the record, then **Retry failed**. |
| "Invalid contact number" | The number cannot be normalised to E.164. Fix it on the contact. |
| Parent says the message looks different | The provider delivered its approved template, not the app's preview. Re-approve the matching wording. |
| Nothing arrives, no error | Check the template's category/language and the WhatsApp number's quality in CRM-Messaging. |

---

## 11. Consent and cost

- Only message parents who gave consent. The public form records it; the dashboard and
  import default to consent on, and opt-outs are honoured permanently.
- WhatsApp charges per delivered template message (marketing category). A campaign of *N*
  sends is *N* billable messages, regardless of length.
- Keep an audit trail: the campaign page and `SR_Message_Log` show exactly who was messaged,
  with what text, and what the provider returned.
