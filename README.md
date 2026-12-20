# AI Lead Enrichment (n8n)

> A three-workflow cold outreach pipeline: it scrapes each lead's website, scores fit with an LLM,
> sends at most 25 researched emails a day at 09:30 in the prospect's timezone, and follows up on
> the same thread four times, stopping the moment someone replies.

A live build page with the 30s overview: **[inodepi.github.io/lead-enrichment →](https://inodepi.github.io/lead-enrichment/)**

![n8n](https://img.shields.io/badge/automation-n8n-EA4B71?logo=n8n&logoColor=white)
![Google Sheets](https://img.shields.io/badge/list-Google%20Sheets-34A853?logo=googlesheets&logoColor=white)
![OpenAI](https://img.shields.io/badge/llm-OpenAI-412991?logo=openai&logoColor=white)
![Gmail](https://img.shields.io/badge/email-Gmail-EA4335?logo=gmail&logoColor=white)
![Discord](https://img.shields.io/badge/ping-Discord-5865F2?logo=discord&logoColor=white)


A three-workflow pipeline for a 25/day B2B cold outreach sequence.

![Cold Outreach 1 — CSV Ingest & Enrichment](./assets/screenshot-1.png)
![Cold Outreach 2 — Cold Email Sender](./assets/screenshot-2.png)
![Cold Outreach 3 — Reply Watcher & Follow-Ups](./assets/screenshot-3.png)

## Bind before activating

1. **Google Drive**
   - Workflow 1 → `New CSV in lead_csv` → your `LEADS/lead_csv/` folder (`YOUR_DRIVE_LEAD_CSV_FOLDER_ID`)
   - Workflow 1 → `Move CSV to Completed` → `LEADS/leads_csv_completed/` (`YOUR_DRIVE_COMPLETED_FOLDER_ID`)
2. **Google Sheets**
   - Every Google Sheets node → your `LEADS` spreadsheet (`YOUR_GOOGLE_SHEET_ID`), tab `LEADS`
   - Create the tab with the schema below first.
3. **Credentials**
   - Attach your own Google Drive/Sheets, Gmail, OpenAI and Discord credentials to the nodes that need them (credential IDs were removed from the exports).
   - LLM: `OpenAI account` (used with model `beam-free`)
4. **Daily cap**
   - `25` is hardcoded in Workflow 2 `Cap & Pick Target` and Workflow 3 `Cap & Filter Active`.
   - Change both together; they share the same day count.
5. **Signature**
   - Hardcoded in Workflow 2 `Prepare Email` and Workflow 3 `Analyze Thread`, and sent as HTML (`emailType: html`):
     ```
     --
     Your Name
     n8n Automation Architect • inodepi
     inodepi.github.io  |  GitHub  |  you@example.com  |  WhatsApp: +00 000 000 0000

     Fully automated — this email was written and sent by a workflow I built. The same build can run for your business.
     ```
   - The last line renders below the contact details, at 11.5px italic grey. The model's text is HTML-escaped before it is wrapped, so a stray `<` or `&` in a generated line cannot break the markup.
   - Paragraphs: the prompt asks the model for one sentence per line, and `Prepare Email` falls back to splitting on sentence boundaries when the model returns a single block. Lines are joined with `<br><br>` so the email never renders as one wall of text.

## LEADS schema

| Column | Example / values |
|---|---|
| `Company Name` | Acme Co |
| `CEO` | Jane Doe |
| `email address` | jane@acme.com |
| `phone number` | +1 555 0100 |
| `website` | https://acme.com |
| `scraped_context` | truncated Jina markdown (max 2500 chars) |
| `fit score` | 1–10 |
| `best workflow to offer` | Lead intake + CRM sync |
| `timezone` | America/New_York |
| `best_send_time` | ISO 8601 UTC, e.g. `2026-12-02T14:30:00.000Z` |
| `enriched?` | No / Yes |
| `Cold email sent` | Pending / Sent / Bounced |
| `replied_cold?` | No / Yes |
| `follow up 1` | Pending / Sent |
| `replied_fu1?` | No / Yes |
| `follow up 2` | Pending / Sent |
| `replied_fu2?` | No / Yes |
| `follow up 3` | Pending / Sent |
| `replied_fu3?` | No / Yes |
| `follow up 4` | Pending / Sent — referral ask |
| `replied_fu4?` | No / Yes |
| `Final status` | Ready / Active / Bounced / Replied / Completed |
| `thread_id` | Gmail thread ID |
| `last_contacted` | ISO 8601 UTC |

## How it runs

- **W1** polls `lead_csv/` every 5 minutes. It parses the CSV, drops rows with no email/website, drops duplicates already in LEADS, scrapes `r.jina.ai` at 3.5s intervals, enriches with Beam Free strict JSON, computes the next weekday 09:30 in the prospect's timezone, appends with `Final status = Ready`, moves the CSV, and posts to `lead-uploads`.
- **W2** runs every 15 minutes. It counts today's sends, stops at 25, picks one `Ready` row whose `best_send_time` is due, writes the email with Beam Free, sends via Gmail (no blind retry), immediately marks the row `Active` with its `thread_id` and next `best_send_time`, waits 10 minutes, checks `from:mailer-daemon`, then marks `Bounced` or posts to `outreach-logs`.
- **W3** runs every 30 minutes. It selects due `Active` rows, skips bounced/missing-thread rows, compares the Gmail thread's message count to the expected outbound count, marks replies, and otherwise sends FU1/FU2/FU3/FU4 at +3 business days 09:30 local (FU4 is the referral ask). After FU4 is sent, the next run marks the row `Completed`.

## Tests already run

Pin-data tests passed for:

- W1: CSV → dedupe → enrich → timezone math → append output.
- W2: due row → email body + signature → delivered path → next follow-up at +3 business days.
- W3: reply detected after cold email, FU1 sent path, FU4 referral ask, and FU4 → Completed path.

## Known limitations

- The n8n MCP validator flags the Discord webhook nodes (`operation: sendLegacy`) as invalid because its schema does not expose webhook mode. The nodes use `authentication: webhook` and the saved credential, which is the correct n8n configuration.
- **LLM is Beam Free.** W1 and W2 use the `OpenAI account` credential with model `beam-free`, temperature 0.2. W3 has no LLM node.
- The 10-minute bounce wait is shorter than some async bounces. Late bounces after the wait are not caught by W2; W3 only skips rows already marked Bounced.
- The daily cap counts `last_contacted` dates in UTC. If you want the cap to reset on Manila time, change the `today` calculation in both Code nodes.
