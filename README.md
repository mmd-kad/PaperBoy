# Paper Sift

A self-hosted Telegram bot that watches the research literature, filters out the noise with
a configurable relevance model, and posts the genuinely relevant new papers to a channel once
a day. It ships with an RF / microwave / radar taxonomy as the default, and the taxonomy is
fully editable from Telegram, so you can point it at your own field.

It runs entirely on **Cloudflare Workers** (free plan) with **KV** as its only storage, so
there is no server to maintain. Papers come from arXiv and Crossref (plus Semantic Scholar
with a free API key), every paper is scored against an editable topic taxonomy, duplicates
are suppressed, and only the top matches are delivered. You can
trigger a run, review borderline papers, and tune what counts as "relevant" — all from
Telegram, without redeploying.

---

## Table of contents

- [Why it exists](#why-it-exists)
- [Features](#features)
- [How a run works](#how-a-run-works)
- [Paper sources](#paper-sources)
- [Relevance gate](#relevance-gate)
- [Telegram commands](#telegram-commands)
- [Inline buttons](#inline-buttons)
- [Message format](#message-format)
- [Architecture](#architecture)
- [Project layout](#project-layout)
- [Configuration](#configuration)
- [Deployment](#deployment)
- [Local development](#local-development)
- [Where data is stored](#where-data-is-stored)
- [Free-plan budget](#free-plan-budget)
- [Security](#security)
- [Troubleshooting](#troubleshooting)
- [Known limitations](#known-limitations)
- [License](#license)

---

## Why it exists

A keyword query like `radar` returns radar charts, weather models, 5G economics and
signal-processing theory alongside the actual RF work. Posting all of it is noise; posting
none of it misses papers. This project separates the two jobs:

1. **Fetch broadly** from several sources (preprints *and* journal metadata).
2. **Score precisely** each paper against an editable topic taxonomy (RF by default), and only deliver what
   clears a threshold.
3. **Let the operator steer** the model from a phone: review the borderline cases, and let
   one tap both publish a paper and teach the taxonomy the phrase that would have accepted it.

---

## Features

**Collecting**
- Four source clients behind one interface: **arXiv**, **Crossref**, **Semantic Scholar**
  and **OpenAlex** (see [Paper sources](#paper-sources) for what is live).
- **Sequential** fetching, never parallel, with a pause between sources to respect each
  API's rate limit.
- **Retries with exponential backoff** on `429` and `5xx` only; other `4xx` fail fast.
  `Retry-After` is honoured.
- **Pagination** for arXiv (100 entries per page, up to 5 pages) instead of one huge
  response that can blow a request timeout.
- Missing credentials are a **clean skip**, not an error: a source without a key reports
  `skipped: no API key` so the status is honest.

**Filtering**
- **Relevance gate** — every paper is scored against a taxonomy of anchors, weak anchors,
  conditional topics and exclusions; only `accept` and above are delivered.
- **Semantic normalisation** so one term covers its variants: `phased arrays` matches
  `phased array`, `mmWave` matches `mm-wave` / `millimetre-wave`, `THz` matches `terahertz`.
- **Weak-anchor context rule** — ambiguous words (`SAR`, `FEM`, `beamforming`,
  `metamaterial`, `guided wave`) only count when an RF context word is present, which is
  what rejects acoustics/optics/statistics papers that merely share a word.
- **arXiv category awareness** — the primary category is parsed and used to stop a paper
  in an ML/optics category from reaching the top tier on a generic keyword alone.

**Delivering**
- Formatted Telegram messages: title link, one metadata line, a collapsible abstract, and
  a compact score line.
- **Cross-source deduplication** by DOI → arXiv ID → normalised title, held in KV for 30
  days, so a paper that appears in two sources is sent once and never re-sent.
- **Per-run caps** and a **time budget** so a manual run cannot be killed mid-flight and
  leave you with no report.
- A **completion report** on every path — success, empty and failure.

**Operating**
- **`/scan`** to run the pipeline on demand, **`/recent`** to re-post the last batch,
  **`/status`** for a health snapshot.
- **`/review`** — a swipeable deck of the borderline papers (scored `review`), shown exactly
  as they would appear in the channel. 👍 publishes the paper *and* adds one concrete,
  reversible taxonomy phrase; 👎 keeps it out and changes nothing.
- **👍 / 👎 under every delivered paper**, logged for two weeks so thresholds can be tuned
  on real judgements rather than guesswork.
- **`/report`** — per-day history (fetched → relevant → delivered) read back from KV,
  because Worker logs only survive a few days on the free plan.
- **`/export` / import** — round-trip the whole taxonomy as a `.txt` file for bulk editing.
- **Taxonomy lives in KV**, so tuning it needs no redeploy.
- **Protected endpoints** and a **webhook secret**, with constant-time comparison that fails closed when a secret is missing.

---

## How a run works

```
cron (02:30 UTC) ─┐
/scan ────────────┼─▶ fetch each source in turn
POST /fetch ──────┘        │
                           ▼
              dedupe across sources  (DOI → arXiv ID → title)
                           │
                           ▼
                  relevance gate  ──▶  reject / review  (stored, not sent)
                           │
                           ▼
                freshness window (168 h) + KV "already sent"
                           │
                           ▼
             sort by score ─▶ send (cap per run) ─▶ mark sent in KV
                           │
                           ▼
        write run log + feedback map  ─▶  reply with a completion report
```

Ordering matters in two places, both for reliability:

- **Sources are fetched fastest-first** (Crossref, then arXiv, then the rest) so a slow or
  failing source cannot swallow the time budget for the ones that matter.
- **The gate runs before the KV/freshness check**, so an irrelevant paper never consumes a
  send slot or a KV write.

---

## Paper sources

| Source | Status | Notes |
|---|---|---|
| **arXiv** | Live | Primary preprint source. Paginated, sorted newest-first, ~3-day indexing lag accounted for by the 7-day window. |
| **Crossref** | Live | Journal metadata. Abstracts are JATS/HTML and are cleaned (double entity-decoding + tag stripping). Polite-pool headers include a contact email. |
| **Semantic Scholar** | Optional | Enabled only when `SEMANTIC_SCHOLAR_API_KEY` is set; otherwise reported as skipped. |
| **OpenAlex** | Disabled | Returns `429` on every attempt from Cloudflare's shared egress IPs (the same request succeeds from a home connection). Left in the code, switched off, to avoid burning a run on retries. |
| **IEEE Xplore** | Disabled | Client is complete, but IEEE's WAF answers Cloudflare egress IPs with the web login page (`403`) instead of the REST API. Enabled by one config flag once the request can reach IEEE (e.g. via a residential tunnel). |

Both disabled sources are one boolean away from returning: see `SOURCES` in
`config/keywords.ts`. Each carries a comment explaining exactly why it is off.

> **Indexing lag is real.** arXiv filters on `submittedDate`, but its index trails
> submission by up to ~3 days, so a paper submitted Monday may only appear in the API on
> Thursday. The query and freshness windows are therefore 168 hours (7 days); the KV
> dedupe — not a narrow window — is what prevents re-sends.

---

## Relevance gate

Fetching is not the same as being relevant. Every fetched paper is scored before it can
reach the channel. The full rules live in [`docs/SELECTION.md`](docs/SELECTION.md); the
defaults live in `config/taxonomy.ts`.

**Sections and roles**

| Section | Role |
|---|---|
| `include.radar_core` | Anchor — a match makes a paper eligible on its own |
| `include.rf_microwave` | Anchor |
| `include.antennas` | Anchor |
| `include.electromagnetics` | Anchor |
| `include.weak_anchor` | Ambiguous across fields — only counts with a `context.rf` term present |
| `include.conditional` | Never sufficient alone (5G/6G, ML, compressed sensing…) |
| `context.rf` | The RF words that legitimise a weak anchor |
| `exclude.hard_title` | Reject immediately if found in the title |
| `exclude.soft_abstract` | Penalty if found in the abstract (empty by default) |
| `exclude.titles` | Reject if the title contains this fragment |

**Scoring** (per paper)

```
per group:  min( best field weight of its matches  + 0.5 if ≥2 distinct terms , 5 )
            field weights:  title 3   abstract 2   venue 0.5

total    =  Σ group scores
            + 2.0  if radar_core matched in title or abstract
            − 3.0 × (soft negatives in abstract, capped at 6.0)
```

**Decisions**

| Total | Decision | Delivered |
|---|---|---|
| ≥ 8.0 | `strong_accept` | yes |
| ≥ 5.0 (≥ 6.0 if no abstract) | `accept` | yes |
| ≥ 3.0 | `review` | no — appears in `/review` |
| < 3.0 | `reject` | no |

Hard rules run before scoring: a hard negative or excluded fragment in the title rejects
immediately, and **no anchor match rejects outright** — this is what kills "5G economics" and
"machine learning for social networks".

**Editable without a redeploy.** The live taxonomy is stored in KV (`config:topics`) and can
be changed two ways:

- **`/export`** the current taxonomy as `.txt`, edit it, then **send the `.txt` back**. The
  import is validated, diffed, and only saved if it is well-formed.
- **`/review`** and tap 👍 on a borderline paper: it is published *and* the phrase that would
  have accepted it is added to the matching section, with an **Undo** button.

---

## Telegram commands

Private chat only, and only for the user IDs in `AUTHORIZED_USER_IDS`. Commands sent to the
channel are ignored.

| Command | What it does |
|---|---|
| `/scan` | Run the whole pipeline now and post new papers to the channel. 120 s cooldown. |
| `/review [n]` | Swipeable cards for papers scored `review` (not delivered), shown in the channel format. |
| `/review list` | The same queue as a plain text list. |
| `/report [days]` | Per-day history: fetched → relevant → delivered, plus per-source counts. Default 14, max 60. |
| `/feedback` | 👍/👎 tallies, overall and broken down by decision and by matched group. |
| `/export` | Send the current taxonomy as `taxonomy.txt`. |
| *(send a `.txt`)* | Import a taxonomy file: validated, diffed, and saved only if valid (≤ 200 KB). |
| `/recent [n]` | Re-post the last run's papers (default 5, max 10). Ignores the dedupe ledger. |
| `/status` | Time of the last run, papers found per source, errors, and how many papers are tracked. |
| `/help` | The in-chat command list. |

> The command **menu** shown by Telegram is stored server-side. After changing the command
> list in code, call `POST /setup-commands` (with `X-Run-Token`) to republish it — a deploy alone does not update
> the menu. The endpoint returns Telegram's own reply so you can confirm it took.

---

## Inline buttons

**Under every delivered paper** — 👍 and 👎. One tap records a vote (and replaces the two
buttons with the recorded choice so a message cannot be voted twice). Votes are kept for two
weeks and summarised by `/feedback`.

**On review cards** — `👍 Send to channel` / `👎 Keep out`, plus `◀ / ▶` navigation:
- 👍 publishes the paper and adds one taxonomy phrase (`↩ Undo` reverts it).
- 👎 records the vote and changes nothing, so a mis-tap can never erode the taxonomy.

---

## Message format

```
<b><a href="…">Paper title</a></b>
<i>Authors / Journal / 2026-11-05 / DOI: 10.xxxx/xxxx</i>
<i>🎯 8.5 · strong accept · radar_core, antennas</i>
<blockquote expandable>Abstract text, max ~3000 characters, tags stripped, HTML escaped.</blockquote>
```

- `parse_mode: HTML`, link previews disabled.
- Abstracts are truncated at a sentence boundary **before** escaping, and every field is
  escaped, so a title containing `<` cannot break the message.
- The fourth line is the only addition the gate makes to the message — the title link,
  metadata and collapsible abstract are unchanged.

---

## Architecture

```
                 ┌──────────────────────────────┐
   cron / /scan  │        Cloudflare Worker      │
  /fetch  ──────▶│  fetch → gate → dedupe → send │
                 └───────┬───────────────┬───────┘
                         │               │
        ┌────────────────┼───────────┐   │
        ▼                ▼           ▼   ▼
   ┌─────────┐    ┌───────────┐  ┌────────┐   ┌──────────────┐
   │ arXiv   │    │ Crossref  │  │  S2 /  │   │  Telegram    │
   │         │    │           │  │ OpenAlex│  │  channel     │
   └─────────┘    └───────────┘  └────────┘   └──────────────┘
                         │
                         ▼
                 ┌───────────────┐
                 │  KV (PAPER_KV)│  dedupe · taxonomy · logs · feedback
                 └───────────────┘
```

The Worker exposes a handful of HTTP routes:

| Route | Auth | Purpose |
|---|---|---|
| `GET /` | — | Help text |
| `GET /health` | — | `{status, timestamp, version}` |
| `POST /setup-commands` | `X-Run-Token` | Republish the Telegram command menu |
| `POST /fetch` | `X-Run-Token` | Manual run (10-paper cap, 28 s budget) |
| `POST /run-cron` | `X-Run-Token` | Run the exact cron code path; `?full=1` runs the unbudgeted cron profile |
| `POST /webhook` | `X-Telegram-Bot-Api-Secret-Token` | Telegram updates |

`RUN_TOKEN` and the webhook secret are compared in constant time and **fail closed**: if a
secret is missing or shorter than 16 characters, the protected route rejects every request.

---

## Project layout

```
src/
  index.ts                 Worker entry: routing, the fetch pipeline, cron handler
  types.ts                 Shared types (Paper, Env, run status, KV interface)
  handlers/
    telegram.ts            Webhook, commands, review cards, message sending
  services/
    arxiv.ts               arXiv Atom API (paginated)
    crossref.ts            Crossref (JATS stripping, entity decoding)
    semantic_scholar.ts    Semantic Scholar (skip when no key)
    openalex.ts            OpenAlex (disabled: 429 from CF egress)
    ieee.ts                IEEE Xplore (disabled: 403 from CF egress)
    relevance.ts           Scoring engine + matching/normalisation
    taxonomy.ts            Parse / serialise / add / remove / diff the taxonomy
    review.ts              Review-card build + candidate-term extraction
    history.ts             KV persistence: run logs, review queue, feedback
  utils/
    helpers.ts             Logger, fetchWithRetry, escaping, KV batching, formatting
config/
  keywords.ts              Sources, windows, caps, retry/timeout constants
  taxonomy.ts              Default taxonomy + section roles
docs/
  SELECTION.md             The relevance-gate specification
test/                      Vitest suites (scoring, taxonomy, review, history, auth) + real API fixtures
wrangler.toml.example      Config template (copy to wrangler.toml)
```

---

## Configuration

Copy `wrangler.toml.example` to `wrangler.toml` and fill it in. `wrangler.toml` is git-ignored,
so your KV ids and Telegram ids never end up in a commit.

### Variables (`wrangler.toml` → `[vars]`)

| Name | Meaning |
|---|---|
| `AUTHORIZED_USER_IDS` | Comma-separated numeric Telegram user IDs allowed to use commands and buttons |
| `TELEGRAM_CHANNEL_ID` | Target channel (must start with `-100`) |
| `LOG_LEVEL` | `debug` · `info` · `warn` · `error` (default `info`) |

### Secrets (`wrangler secret put` — never committed)

| Name | Required | Meaning |
|---|---|---|
| `TELEGRAM_BOT_TOKEN` | yes | From **@BotFather** |
| `TELEGRAM_WEBHOOK_SECRET` | yes | Random string, ≥ 16 chars; Telegram echoes it in `X-Telegram-Bot-Api-Secret-Token` |
| `RUN_TOKEN` | yes | Random string, ≥ 16 chars; required by `/fetch`, `/run-cron` and `/setup-commands` |
| `CONTACT_EMAIL` | recommended | Contact address sent in API `User-Agent` headers (polite pools) |
| `SEMANTIC_SCHOLAR_API_KEY` | optional | Enables the Semantic Scholar source |
| `IEEE_API_KEY` | optional | IEEE Xplore key (see [known limitations](#known-limitations)) |

Generate the two random secrets with e.g. `openssl rand -hex 32`.

### Authorised operators

Commands are restricted to the `AUTHORIZED_USER_IDS` variable in `wrangler.toml`. Get your
numeric ID from **@userinfobot**. The allowlist is enforced for both messages and button
presses, and it **fails closed**: if the list is empty, every command is ignored.

---

## Deployment

**Prerequisites:** Node 18+, a Cloudflare account, and Wrangler (`npm i -g wrangler`).

```bash
# 1. Install
git clone https://github.com/mmd-kad/Paper-sift.git
cd Paper-sift
npm ci
cp wrangler.toml.example wrangler.toml   # then edit it

# 2. Create the KV namespace, then paste the returned id into wrangler.toml
npx wrangler kv namespace create PAPER_KV
npx wrangler kv namespace create PAPER_KV --preview

# 3. Set the secrets (each prompts for the value)
npx wrangler secret put TELEGRAM_BOT_TOKEN
npx wrangler secret put TELEGRAM_WEBHOOK_SECRET
npx wrangler secret put RUN_TOKEN
npx wrangler secret put CONTACT_EMAIL

# 4. Check, then deploy
npm run typecheck
npm run deploy

# 5. Point Telegram at the Worker (one time)
curl -X POST "https://api.telegram.org/bot<BOT_TOKEN>/setWebhook" \
  -H "Content-Type: application/json" \
  -d '{"url":"https://<worker>.<subdomain>.workers.dev/webhook","secret_token":"<WEBHOOK_SECRET>"}'

# 6. Publish the command menu
curl -X POST "https://<worker>.<subdomain>.workers.dev/setup-commands" -H "X-Run-Token: <RUN_TOKEN>"
```

The cron trigger is declared in `wrangler.toml` (`30 2 * * *` = 02:30 UTC); change it to suit your timezone.

> Step 5 puts your bot token on the command line. Run it in a shell whose history you trust,
> or prefix the command with a space if your shell ignores such lines.

---

## Local development

```bash
npm run typecheck      # tsc --noEmit
npm test               # vitest
npm run dev            # wrangler dev, with scheduled handler for local cron testing
```

`npm run dev` serves the Worker locally; add a `.dev.vars` file (git-ignored) with the same
names as the secrets. Test the cron path locally without waiting for the schedule:

```bash
curl "http://localhost:8787/cdn-cgi/local/scheduled?cron=30+2+*+*+*"
```

Use `/cdn-cgi/local/scheduled`, **not** `/__scheduled`: the latter falls through to the
fetch handler, answers `200`, and hides the fact that the scheduled handler is not registered.

In production, use the authenticated equivalents instead:

```bash
curl -X POST "https://<worker>/run-cron?full=1" -H "X-Run-Token: <RUN_TOKEN>"
```

The test suite covers the scoring rules, taxonomy add/remove/import, review-card rendering,
and the KV history layer. Real API responses are kept in `test/fixtures/` so parsing
regressions are caught without network access.

---

## Where data is stored

Worker logs expire after a few days on the free plan, so anything you want to review later is
persisted in `PAPER_KV`:

| Key | Contents | TTL |
|---|---|---|
| `sent:<paperId>` | Dedupe ledger (DOI / arXiv id / title hash) | 30 days |
| `last_run` | Last run summary + the accepted papers (for `/recent`) | — |
| `config:topics` | The live taxonomy | — |
| `last_review` | The `review` queue with score, groups and reason | 7 days |
| `runlog:<YYYYMMDD>` | Per-day fetched / accepted / new / sent + decision tally + per-source counts | 60 days |
| `fbmap:<YYYYMMDD>` | Button code → paper (title, score, groups, link) | 60 days |
| `fb_agg` | Feedback rollup: totals, by decision, by group, last 100 votes | 60 days |
| `undo:<tag>` | A pending taxonomy undo from a review card | 7 days |
| `cooldown:<userId>` | Per-user command cooldown | minutes |

Read them back with `/report`, `/review` and `/feedback` — you never have to open the
dashboard. Writes are cheap: a handful of KV writes per run (dedupe marks are batched into
one pass), plus one per vote.

---

## Free-plan budget

The Worker is written to live inside the free tier:

- **≤ 50 subrequests per invocation** — sequential fetching, one search per source, and a
  per-run send cap (45 for cron, 10 for manual).
- **KV writes** — batched (dedupe marks are written in one pass), not one call per paper.
- **CPU** — the gate scores at most `MAX_SCORED_PAPERS` (400) papers per run.
- **Time** — a cron invocation has up to ~15 minutes; an HTTP invocation does not. Manual
  runs carry a 28 s budget and a 12 s per-request timeout, and report the remainder rather
  than being killed silently.

---

## Security

- Secrets live only in Cloudflare (`wrangler secret put`) and in your git-ignored `.dev.vars`.
  `wrangler.toml`, `.dev.vars` and `.env*` are git-ignored.
- Every protected route fails closed when its secret is missing.
- Found a vulnerability? See [SECURITY.md](SECURITY.md).

---

## Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| Empty digest, sources look healthy | Query window shorter than the source's indexing lag | Keep `QUERY_WINDOW_HOURS` ≥ 168 h |
| Cron fired but nothing happened | Handler not inside `export default {}` | Handlers must be properties of the default export |
| A source contributes 0 with an error | See the per-source error in `/status` | `429`/`5xx` retry automatically; `4xx` are permanent |
| Commands ignored | Sender not in `AUTHORIZED_USER_IDS`, or not a private chat | Add the numeric ID in `wrangler.toml`, redeploy |
| `/fetch` or webhook always `401` | `RUN_TOKEN` / `TELEGRAM_WEBHOOK_SECRET` unset or < 16 chars | `wrangler secret put …` with a longer value |
| Menu shows stale commands | Telegram stores the menu server-side | `POST /setup-commands` after changing the list |
| `/scan` returns no report | HTTP invocation killed mid-run | It is budgeted now; check `/status` for what completed |
| Abstract shows stray tags | Source returned double-encoded JATS/HTML | Handled in `crossref.ts` / `ieee.ts` cleaning |
| Telegram send fails silently | Network/Telegram outage | Sends are caught and logged; the run still reports |

---

## Known limitations

- **OpenAlex** is disabled: it answers `429` from Cloudflare's shared egress IPs even when the
  identical request succeeds from a residential connection. Re-enable in `SOURCES` once it
  answers `200` from inside the Worker.
- **IEEE Xplore** is disabled: its WAF returns the web login page (`403`) to Cloudflare egress
  IPs for the free metadata API. The client is complete; route the request through a
  residential endpoint (for example a Cloudflare Tunnel) and flip `ieee_xplore.enabled`.
- **The relevance taxonomy is code + KV only.** Editing happens through importing a `.txt`
  file or through review-card votes; there are no per-term chat commands yet.
- **Single operator by design.** Cooldowns and the allowlist assume one or two users; there is
  no multi-tenant state.

---

## License

MIT, see [LICENSE](LICENSE).

---

### خلاصه فارسی

Paper Sift یک ربات تلگرامی است که روی Cloudflare Workers (پلن رایگان) اجرا می‌شود و هر روز
مقالات تازه‌ی هر حوزه‌ای که تعریف کنید (پیش‌فرض: RF، مایکروویو و رادار) را از arXiv و Crossref (و به‌صورت اختیاری
Semantic Scholar) جمع می‌کند. هر مقاله با یک تاکسونومی قابل‌ویرایش امتیازدهی می‌شود،
تکراری‌ها با KV حذف می‌شوند و فقط مقالات مرتبط در کانال منتشر می‌شوند.

دستورهای اصلی در چت خصوصی: `/scan` (اجرای فوری)، `/review` (مرور مقالات مرزی با دکمه‌های
👍/👎)، `/report` (تاریخچه‌ی روزانه)، `/feedback` (آمار بازخورد)، `/status` و `/help`.
تاکسونومی از طریق `/export` و فرستادن فایل `.txt` یا با رأی دادن روی کارت‌های مرور
به‌روزرسانی می‌شود؛ نیازی به انتشار مجدد نیست.