# Paperboy

*Formerly Paper Sift.*

A self-hosted Telegram bot that watches the research literature, filters out the noise with
a configurable relevance model, and sends the genuinely relevant new papers to your chat or
channel once a day. It ships with ready-made topic lists for **RF / microwave / radar**,
**machine learning** and **biomedical engineering**, and the list is fully editable from
Telegram, so you can point it at your own field.

It runs entirely on **Cloudflare Workers** (free plan) with **KV** as its only storage, so
there is no server to maintain. Papers come from arXiv and Crossref (plus Semantic Scholar
with a free API key), every paper is scored against an editable topic taxonomy, duplicates
are suppressed, and only the top matches are delivered. You can
trigger a run, review borderline papers, and tune what counts as "relevant" — all from
Telegram, without redeploying.

## Quick start

Pick one. **A** needs no GitHub or GitLab account, and it's the one we recommend.

### A. No Git account (recommended)

You need a **Telegram** account and a free **Cloudflare** account. No terminal, no GitHub.

1. **Create your bot.** In Telegram, open [@BotFather](https://t.me/BotFather), send
   `/newbot`, pick a name and a username, and copy the token it gives you
   (it looks like `123456789:AA…`).
2. **Create an empty Worker.** In the [Cloudflare dashboard](https://dash.cloudflare.com):
   **Workers & Pages → Create → Start with Hello World**, name it (for example `paperboy`)
   and tap **Deploy**.
3. **Paste Paperboy into it.** Tap **Edit code**, select everything in the editor and delete it.
   Open [update/worker.js](https://raw.githubusercontent.com/mmd-kad/Paper-Boy/main/update/worker.js),
   copy all of it (Ctrl+A, Ctrl+C), paste it into the editor and tap **Deploy**.
4. **Open your Worker's address** (`https://<name>.<your-subdomain>.workers.dev`, shown in the
   dashboard). A setup form opens:
   - your **bot token** from step 1;
   - a **Cloudflare API token**: tap *Create the token on Cloudflare* (everything is pre-filled),
     scroll down, tap **Continue to summary**, then **Create Token**, and copy it into the form;
   - *optional:* your **Telegram user ID** (send `/start` to [@userinfobot](https://t.me/userinfobot)).
     Fill it in and the bot answers only you from the first second.

   Tap **Install Paperboy**. It creates the bot's storage, saves your tokens as secrets of your
   Worker, installs the full code, sets the daily schedule and connects the bot to Telegram.
5. **Open in Telegram**, tap **Start**, answer three questions with buttons — your field, where
   papers should go (this chat or a channel), and the daily time — then tap **Run first scan**.

Because the Cloudflare token is saved at install, **updates are one tap from day one**: when a
new version is out, the bot shows **Update now**.

> Do step 4 right after step 3. Until the form is submitted, anyone who finds the brand-new
> address could open it — though a stranger's Cloudflare token only works on *their* account,
> so they can't take over your Worker with it.

### B. Deploy to Cloudflare button (needs a GitHub or GitLab account)

Cloudflare's button copies the code into your GitHub/GitLab account, so it asks you to
connect one ("Connect a Git account to continue"). If you'd rather not, use **A**.

1. **Create your bot** with [@BotFather](https://t.me/BotFather) and copy the token.
2. Click the button, sign in, and paste the token when it asks for `TELEGRAM_BOT_TOKEN`.

   [![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/mmd-kad/Paper-Boy)

   *Optional:* put your Telegram numeric user ID in **`OWNER_ID`** (from
   [@userinfobot](https://t.me/userinfobot)) to lock the bot to you with no claim step; leave
   it as `none` to claim the bot on `/setup` instead.
3. Open `https://<your-worker>.workers.dev/setup`, tap **Open in Telegram**, then **Start**.
4. Answer the three questions. A last, optional step asks for a **Cloudflare token** for
   one-tap updates (same pre-filled link, three clicks) — or tap **Skip** and the bot will just
   tell you about new versions.

That's it. Change anything later with `/settings` in the bot.

**Your own keywords.** Send `/export` to get your topic list as a `.txt`. Put your interests
under `[include.keywords]`, one per line, save, and send the file back to the bot. Those
words are searched on every scan, and a paper that mentions one in its title or abstract
is delivered. See [Your keywords and the topic file](#your-keywords-and-the-topic-file).

**Updates.** When a new version is out, the bot tells you what's new. Installs from **A** update
with one tap through the Cloudflare token saved at install. Others pick in `/settings` →
**Updates**: **Cloudflare key** (paste a token once, then every update is one tap), **GitHub**, or
**Just tell me** (you get the notice and the manual steps). See [Updating](#updating).

**Only you.** Once the bot has an owner it answers nobody else: messages, commands and buttons
from other people are ignored without a reply.

> Claim the bot right after setup (or set `OWNER_ID`): until someone taps the link on
> `/setup`, whoever opens that page first can become the owner. See [Known limitations](#known-limitations).

Prefer the terminal? See [Manual setup (developers)](#manual-setup-developers).

---

## Table of contents

- [Why it exists](#why-it-exists)
- [Features](#features)
- [How a run works](#how-a-run-works)
- [Paper sources](#paper-sources)
- [Relevance gate](#relevance-gate)
- [Your keywords and the topic file](#your-keywords-and-the-topic-file)
- [Telegram commands](#telegram-commands)
- [Inline buttons](#inline-buttons)
- [Message format](#message-format)
- [Architecture](#architecture)
- [Project layout](#project-layout)
- [Configuration](#configuration)
- [Manual setup (developers)](#manual-setup-developers)
- [Updating](#updating)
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
- **Your chat or your channel** — papers go to your private chat with the bot, or to a
  channel: add the bot as an admin and it detects the channel by itself.
- **Your time zone** — pick a UTC offset (half-hour offsets such as +3:30 and +5:30 included)
  and a local hour; the digest runs once a day at that time.
- Formatted Telegram messages: title link, one metadata line, a collapsible abstract, and
  a compact score line.
- **Cross-source deduplication** by DOI → arXiv ID → normalised title, held in KV for 30
  days, so a paper that appears in two sources is sent once and never re-sent.
- **Per-run caps** and a **time budget** so a manual run cannot be killed mid-flight and
  leave you with no report.
- A **completion report** on every path — success, empty and failure.

**Operating**
- **Button-driven setup** — a `/setup` page connects the webhook, and a one-time link makes
  you the owner; `/settings` changes the field, delivery and time later.
- **`/scan`** to run the pipeline on demand, **`/recent`** to re-post the last batch,
  **`/status`** for a health snapshot.
- **`/review`** — a swipeable deck of the borderline papers (scored `review`), shown exactly
  as they would be delivered. 👍 publishes the paper *and* adds one concrete,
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
cron (your hour) ─┐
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
be delivered. The full rules live in [`docs/SELECTION.md`](docs/SELECTION.md); the
RF defaults live in `config/taxonomy.ts` and the other presets in `config/presets.ts`.

**Presets.** `/settings` → *Field* switches between **RF / radar** (the default below),
**Machine learning**, **Biomedical** and **Blank** (start from nothing: `/export`, fill in,
send it back). In every field the search queries come from the active topic list, so an
edited or imported list changes what is fetched (see
[how searching works](#how-searching-works)). Presets add a few fitting arXiv categories;
a list imported on top of *Blank* searches its own terms only. The tables below describe the
RF preset; the others use the same structure with their own `include.*_core` sections.

**Sections and roles**

| Section | Role |
|---|---|
| `include.keywords` | **Your own keywords.** Always searched; one match in the title or abstract delivers the paper (exclusions still apply) |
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
| `search.extra` | Search-only words: used to find papers, never scored (RF: `antenna`, `microwave`, …) |

**Scoring** (per paper)

```
per group:  min( best field weight of its matches  + 0.5 if ≥2 distinct terms , 5 )
            field weights:  title 3   abstract 2   venue 0.5

total    =  Σ group scores
            + 2.0  if a *_core section (radar_core in RF) matched in title or abstract
            − 3.0 × (soft negatives in abstract, capped at 6.0)
keywords:   a match from include.keywords in title/abstract lifts the total to at least 5.0
            (accept), also outside the field's arXiv categories, unless a soft penalty applies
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

## Your keywords and the topic file

The topic list is one plain text file. `/export` sends it to you with a short
"how to edit" block at the top; send the edited `.txt` back to replace it. The bot replies
with what changed, and new terms are searched first on the very next scan.

The simplest file is just your keywords:

```
[include.keywords]
graph neural network
protein folding
spin qubit
```

- One keyword or phrase per line. Capital letters and plurals don't matter.
- Lines starting with `#` are notes and are ignored.
- To keep papers out, add words under `[exclude.hard_title]` (in the title = rejected).
- `/add keywords <phrase>` and `/remove keywords <phrase>` edit one line without a file.
- `/reset confirm` restores your field's preset.

Importing on top of a preset (RF, ML, Biomedical) keeps that field's arXiv categories; importing
on top of *Blank* makes it a custom field that searches only your words.

### How searching works

Every term in `[include.keywords]`, the `include.*` sections and `[search.*]` is searched. Each
request carries up to 20 terms, and a run makes at most 3 requests per source (free-plan
budget). Small lists (up to 60 terms) are searched completely on every run. Longer lists are
split: your keywords, terms added since the last run and the first terms of each section go
into every run, and the rest rotate, so every term is searched at least every few runs.
`/config` shows the exact cycle for your list.

---

## Telegram commands

Private chat only, and only for the bot's owner (plus any IDs in the optional
`AUTHORIZED_USER_IDS`). Commands sent to a channel are ignored.

| Command | What it does |
|---|---|
| `/start` | Claim link target on first run; afterwards shows the current settings. |
| `/settings` | Field preset, where papers go (this chat / a channel), UTC offset and daily hour. |
| `/scan` | Run the whole pipeline now and deliver new papers. 120 s cooldown. |
| `/review [n]` | Swipeable cards for papers scored `review` (not delivered), shown in the delivery format. |
| `/review list` | The same queue as a plain text list. |
| `/report [days]` | Per-day history: fetched → relevant → delivered, plus per-source counts. Default 14, max 60. |
| `/feedback` | 👍/👎 tallies, overall and broken down by decision and by matched group. |
| `/topics [section]` | Show the topic list, or one section. |
| `/add`, `/remove <section> <term>` | Add or remove one term, e.g. `/add keywords world model`. |
| `/config` | Term counts per section, the active field and how often each term is searched. |
| `/export` | Send the topic list as `topics.txt`, with editing instructions at the top. |
| *(send a `.txt`)* | Import a taxonomy file: validated, diffed, and saved only if valid (≤ 200 KB). |
| `/reset` | Restore the active field's preset list (asks for `/reset confirm`). |
| `/recent [n]` | Re-send the last run's papers (default 5, max 10). Ignores the dedupe ledger. |
| `/status` | Time of the last run, papers found per source, errors, and how many papers are tracked. |
| `/update` | Check for a new version; **Update now** installs it into your GitHub copy (see [Updating](#updating)). |
| `/version` | Show the running version. |
| `/help` | The in-chat command list. |

> The command **menu** shown by Telegram is stored server-side. Opening `/setup` publishes it
> (and again whenever the webhook needs re-pointing). `POST /setup-commands` (with
> `X-Run-Token`) republishes it on demand and returns Telegram's own reply.

---

## Inline buttons

**Settings and onboarding** — every choice in `/settings` and the first-run questions is a
button; only a custom UTC offset (e.g. `+5:45`) is typed.

**Under every delivered paper** (chat or channel) — 👍 and 👎. One tap records a vote (and replaces the two
buttons with the recorded choice so a message cannot be voted twice). Votes are kept for two
weeks and summarised by `/feedback`.

**On review cards** — `👍 Publish` / `👎 Keep out`, plus `◀ / ▶` navigation:
- 👍 publishes the paper (to your chat or channel) and adds one taxonomy phrase (`↩ Undo` reverts it).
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
   │         │    │           │  │ OpenAlex│  │ chat/channel │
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
| `GET /` | — | Small status page linking to `/setup` |
| `GET /setup` | — | Self-setup: checks the token (`getMe`), points the webhook at this Worker, publishes the menu, shows the one-time claim link until the bot has an owner |
| `GET /health` | — | `{status, timestamp, version}` |
| `POST /setup-commands` | `X-Run-Token` | Republish the Telegram command menu |
| `POST /fetch` | `X-Run-Token` | Manual run (10-paper cap, 28 s budget) |
| `POST /run-cron` | `X-Run-Token` | Run the exact cron code path; `?full=1` runs the unbudgeted cron profile |
| `POST /webhook` | `X-Telegram-Bot-Api-Secret-Token` | Telegram updates |

`/setup` is safe to leave public: it can only point the bot at this same Worker, it skips
Telegram calls when the webhook is already right, and once an owner exists it shows no code.

`RUN_TOKEN` and the webhook secret are compared in constant time and **fail closed**: if a
secret is missing or shorter than 16 characters, the protected route rejects every request.
Without `RUN_TOKEN` the three admin routes are simply off — the bot does not need them.

---

## Project layout

```
src/
  index.ts                 Worker entry: routing, the fetch pipeline, cron handler
  types.ts                 Shared types (Paper, Env, run status, KV interface)
  handlers/
    telegram.ts            Webhook, commands, onboarding, review cards, delivery
    settings_ui.ts         Onboarding and /settings screens (text + buttons)
    setup.ts               GET /setup page and GET / status page
    update_ui.ts           /update, /version, GitHub connect, one-tap update screens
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
    settings.ts            Owner, claim codes, delivery target, schedule (KV)
    query.ts               Search chunks + rotation + arXiv categories from the active taxonomy
    update.ts              Version check, bundle verification, update plan, GitHub commits
    telegram_api.ts        Low-level Telegram Bot API calls
  version.ts               The running version (from package.json)
  utils/
    helpers.ts             Logger, fetchWithRetry, escaping, KV batching, formatting
config/
  keywords.ts              Sources, windows, caps, retry/timeout constants
  taxonomy.ts              Default (RF) taxonomy + section roles
  presets.ts               ML, Biomedical and Blank presets + arXiv category policies
scripts/
  release-bundle.mjs       npm run release:bundle (maintainers)
  bundle-lib.mjs           Builds the update bundle (shared with a test)
update/
  version.json, bundle.json, manifest.json   What installed bots download on /update
CHANGELOG.md               Release notes shown in Telegram
docs/
  SELECTION.md             The relevance-gate specification
test/                      Vitest suites (scoring, taxonomy, review, history, auth, setup flow, presets, updates) + real API fixtures
wrangler.toml              Worker config (no secrets, no IDs: KV is provisioned on deploy)
.dev.vars.example          The secrets the Deploy button asks for
```

---

## Configuration

`wrangler.toml` is committed and holds no secrets or account IDs. The KV binding has no `id`:
the Deploy button (or `wrangler deploy`) creates the namespace and fills it in.

### Secrets

| Name | Required | Meaning |
|---|---|---|
| `TELEGRAM_BOT_TOKEN` | **yes** | From **@BotFather**. The only value the Deploy button asks for |
| `CONTACT_EMAIL` | recommended | Contact address sent in API `User-Agent` headers (polite pools) |
| `SEMANTIC_SCHOLAR_API_KEY` | optional | Enables the Semantic Scholar source |
| `RUN_TOKEN` | optional | Random, ≥ 16 chars. Enables `/fetch`, `/run-cron` and `/setup-commands`; without it they stay off |
| `TELEGRAM_WEBHOOK_SECRET` | optional | Random, ≥ 16 chars. Overrides the webhook secret derived from the bot token |
| `IEEE_API_KEY` | optional | IEEE Xplore key (see [known limitations](#known-limitations)) |
| `OWNER_ID` | optional | Your Telegram numeric user ID. Locks the bot to you and turns the claim step off. `none`, empty or non-numeric counts as unset |
| `CF_API_TOKEN` | optional | Cloudflare key for updates, instead of pasting one in the chat (with `CF_ACCOUNT_ID`, `CF_SCRIPT_NAME` if they can't be found) |
| `GITHUB_TOKEN`, `GITHUB_REPO` | optional | GitHub token + `owner/repo` for the GitHub update method, instead of pasting a token |

Add optional ones later in the Cloudflare dashboard (*Worker → Settings → Variables and
Secrets*) or with `npx wrangler secret put <NAME>`. Generate random values with e.g.
`openssl rand -hex 32`.

**Derived webhook secret.** When `TELEGRAM_WEBHOOK_SECRET` is unset, the Worker uses
`HMAC-SHA256(bot token, "papersift-webhook-secret-v1")` as hex (the label keeps the old
name on purpose, so existing bots keep their webhook) — deterministic, so `/setup`
and `/webhook` agree without storing anything, and it changes when you rotate the token
(open `/setup` again afterwards). With no token at all, every webhook request is rejected.

### Settings chosen in Telegram (stored in KV)

| Setting | Where | Notes |
|---|---|---|
| **Owner** | `/setup` → *Open in Telegram* | One-time claim code (random, single use, ~1 h). The first person to redeem it owns the bot. Not used when `OWNER_ID` is set. Your ID is shown in `/settings`. |
| **Updates** | `/settings` → Updates | *Cloudflare key*, *GitHub* or *Just tell me* (default). |
| **Field** | `/settings` → Field | RF / radar · Machine learning · Biomedical · Blank. Importing a `.txt` makes it *custom*. Switching replaces the topic list after a confirmation. |
| **Delivery** | `/settings` → Delivery | *This chat* (your private chat with the bot) or *A channel*: add the bot to your channel as an admin with *Post messages*; it detects the channel when **you** add it and confirms in chat. Until a channel is connected, papers come to your chat. |
| **Schedule** | `/settings` → Time | UTC offset (buttons or typed, e.g. `+3:30`) and a local hour. Default 06:00 UTC. The cron fires every 30 min; the digest runs once per local day inside that hour. |

### Variables (`wrangler.toml` → `[vars]`)

| Name | Meaning |
|---|---|
| `LOG_LEVEL` | `debug` · `info` · `warn` · `error` (default `info`) |
| `AUTHORIZED_USER_IDS` | Optional, legacy: extra operator IDs besides the owner (comma-separated numeric IDs) |
| `TELEGRAM_CHANNEL_ID` | Optional, legacy: a fixed channel (`-100…`), used when no channel was connected from `/settings` |

### Who can operate the bot

The owner — `OWNER_ID` if set, otherwise whoever claimed the bot on `/setup` — plus anyone in
`AUTHORIZED_USER_IDS`. When `OWNER_ID` is set it wins over a claimed owner stored in KV, so the
lock survives a storage reset. The check covers messages, commands and button presses and
**fails closed**: with no owner and no IDs, every command is ignored. Other people get **no
reply at all** (no "not authorised", no button answer), group chats are ignored, and the only
thing a stranger can do with an unowned bot is redeem a valid claim link. Deployments that predate `/setup` and set `AUTHORIZED_USER_IDS` keep working and
count as already owned, so no claim code is shown.

---

## Manual setup (developers)

**Prerequisites:** Node 18+ and a Cloudflare account.

```bash
# 1. Install
git clone https://github.com/mmd-kad/Paper-Boy.git
cd Paper-Boy
npm ci

# 2. Log in and set the bot token (prompts for the value)
npx wrangler login
npx wrangler secret put TELEGRAM_BOT_TOKEN
# optional: CONTACT_EMAIL, SEMANTIC_SCHOLAR_API_KEY, RUN_TOKEN, TELEGRAM_WEBHOOK_SECRET

# 3. Check, then deploy (the KV namespace is created on first deploy)
npm run typecheck
npm test
npm run deploy
```

Then open `https://<worker>.<subdomain>.workers.dev/setup` and continue with step 3 of the
[Quick start](#quick-start). No `curl` to Telegram is needed: `/setup` sets the webhook (with
the derived or explicit secret) and publishes the command menu.

If you prefer your own KV namespace, create it with `npm run kv:create` and add its `id` to
the `[[kv_namespaces]]` block in your copy of `wrangler.toml`.

---

## Updating

The bot checks once a day and tells you when a new version is out, with what's new (or send
`/update` / tap **Settings → Check for updates**). How it then updates is your choice, in
`/settings` → **Updates**. The first update notice also offers it.

*Installed with Quick start A?* Your Cloudflare token was saved as the Worker secret
`CF_API_TOKEN` during setup, so the method is already **Cloudflare key** and **Update now** is
one tap. There is no GitHub copy to keep in sync. (Without the token, the paste method under
*Just tell me* always works.)

### Cloudflare key (recommended)

Your bot already runs on Cloudflare, so it can replace its own code through the Cloudflare
API. No GitHub needed.

1. `/settings` → **Updates** → **Cloudflare key** → **Create key on Cloudflare** (Deploy-button
   installs are also offered this as the last, skippable onboarding step). The link opens
   Cloudflare's token page with the permissions (*Workers Scripts: Edit*, *Account Settings:
   Read*) and the name already filled in.
2. Scroll down, tap **Continue to summary**, then **Create Token**.
3. Copy the token and paste it into the chat. The bot deletes your message immediately, checks
   the key, finds your Worker (it asks with buttons if it can't tell which one), and stores the
   key in your own KV.

From then on **Update now** is one tap. The bot downloads the prebuilt `update/worker.js` from
the release, checks it against the sha256 in `update/version.json`, and uploads it as a new
version of your Worker. Your storage (KV), secrets, variables, cron schedule and the rest of the
Worker's settings are kept. A few seconds later it says "now running vX".

*If you deployed with the button:* your GitHub copy is not changed, so your Worker is now newer
than that copy. That is harmless. Just don't push old code to that copy (or click "Retry
deployment" on an old build), because Cloudflare would deploy the older version again. If that
happens, tap Update now again.

### GitHub

For Deploy-button installs that want their GitHub copy kept current. Choose **GitHub**, then tap
**Update now**: the first time, the bot gives you a link to a pre-filled GitHub token page.
Choose **Only select repositories**, pick your copy, generate, and paste the token into the chat.
The bot writes the new files in one commit and Cloudflare *Workers Builds* redeploys it.

What a GitHub update touches: only the files in the release. It never changes your
`wrangler.toml` (your KV id and Worker name), `.dev.vars*`, `.github/` or `test/`, and it only
deletes files that an earlier release added, never files you added yourself. Each download is
checked against a sha256 hash before anything is written. Instead of pasting a token you can set
the secrets `GITHUB_TOKEN` and `GITHUB_REPO` (`owner/repo`). If your Worker isn't linked to the
repo, nothing redeploys it: run `git pull && npm run deploy` there instead.

### Just tell me (default)

No keys. The bot only sends the update notice and, under **How to update**, the manual steps:

- **Deploy-button installs:** clicking *Deploy to Cloudflare* again is **not** an update (it
  creates a second bot). Instead: open
  [`update/worker.js`](https://github.com/mmd-kad/Paper-Boy/blob/main/update/worker.js), copy
  everything, then Cloudflare dashboard → *Workers & Pages* → your Worker → **Edit code**, select
  all, paste, **Deploy**. Your storage and secrets stay because they belong to the Worker, not to
  the code. (Or pick a key method once and let the bot do it.)
- **Terminal installs:** `git pull && npm run deploy`.

### What the keys can do, and how to revoke them

| Key | Can do | Can't do | Revoke |
|---|---|---|---|
| Cloudflare key (*Workers Scripts: Edit*, *Account Settings: Read*; the Quick start A token also has *Workers KV Storage: Edit*) | Read and replace the code and settings of the Workers in your account (and, for A, create and edit KV storage); read your account's name and ID. Because it can replace code, whoever holds it could run their own code with your bot's storage and secrets: treat it like a password | Touch DNS, domains, billing, members or other products | Cloudflare → *My Profile* → *API Tokens* → the token → *Delete*, or `/settings` → **Disconnect Cloudflare** (a Quick start A token is a Worker secret: delete it on Cloudflare, or remove `CF_API_TOKEN` under your Worker → *Settings* → *Variables and Secrets*) |
| GitHub token (fine-grained, one repo, *Contents: read and write*) | Read and write files in that one repository | See your other repositories or account | GitHub → *Settings* → *Developer settings* → *Fine-grained tokens* → *Delete*, or **Disconnect GitHub** |

Pasted keys are stored only in your own Cloudflare KV (the Quick start A token as an encrypted
secret of your Worker), deleted from the chat as soon as you paste them,
never logged, exported or shown again. Disconnect deletes the bot's copy; deleting the token on
Cloudflare or GitHub makes it useless everywhere. If you use the Cloudflare key for nothing else,
give it an expiry and make a new one when it runs out.

**Maintainers: making a release.** Bump `version` in `package.json`, add a `## x.y.z — date`
entry at the top of `CHANGELOG.md` (its bullets are what users see), then:

```bash
git add -A && npm run release:bundle && git add -A && npm test
```

`release:bundle` writes `update/bundle.json` (GitHub method), `update/worker.js` (the
`wrangler deploy --dry-run --outdir` build, for the Cloudflare-key and manual methods),
`update/version.json` (both sha256 hashes, compatibility date and flags) and
`update/manifest.json`; a test rebuilds them and fails if they are stale. Push to `main` and installed bots see it on their next daily check.
Changes to `wrangler.toml` can't be shipped (each user has their own): list them under a
`### Manual wrangler steps` heading in the changelog entry and the bot shows them as a manual step.

---

## Local development

```bash
npm run typecheck      # tsc --noEmit
npm test               # vitest
npm run dev            # wrangler dev, with scheduled handler for local cron testing
```

`npm run dev` serves the Worker locally; copy `.dev.vars.example` to `.dev.vars`
(git-ignored) and fill it in. Telegram cannot reach `localhost`, so `/setup` explains that it
needs the deployed HTTPS address. Test the cron path locally without waiting for the schedule:

```bash
curl "http://localhost:8787/cdn-cgi/local/scheduled?cron=0,30+*+*+*+*"
```

Use `/cdn-cgi/local/scheduled`, **not** `/__scheduled`: the latter falls through to the
fetch handler, answers `200`, and hides the fact that the scheduled handler is not registered.

In production, use the authenticated equivalents instead:

```bash
curl -X POST "https://<worker>/run-cron?full=1" -H "X-Run-Token: <RUN_TOKEN>"
```

The test suite covers the scoring rules, taxonomy add/remove/import, review-card rendering,
the KV history layer, the presets and query derivation, and the setup flow (derived webhook
secret, claim codes, authorisation, settings, schedule, channel detection, delivery target,
and the `/setup` page and onboarding through a mocked Telegram). Real API responses are kept in `test/fixtures/` so parsing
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
| `config:settings` | Owner, field, delivery mode and channel, UTC offset and hour | — |
| `setup:claim` | The one-time claim code (until redeemed) | 1 hour |
| `setup:origin`, `setup:webhook` | The Worker's address and a marker so `/setup` skips redundant Telegram calls | — |
| `schedule:last_local_date` | The local date of the last daily run (once-per-day guard) | 3 days |
| `last_review` | The `review` queue with score, groups and reason | 7 days |
| `runlog:<YYYYMMDD>` | Per-day fetched / accepted / new / sent + decision tally + per-source counts | 60 days |
| `fbmap:<YYYYMMDD>` | Button code → paper (title, score, groups, link) | 60 days |
| `fb_agg` | Feedback rollup: totals, by decision, by group, last 100 votes | 60 days |
| `undo:<tag>` | A pending taxonomy undo from a review card | 7 days |
| `cooldown:<userId>` | Per-user command cooldown | minutes |
| `query:state` | Search rotation cursor + the terms known at the last run (new terms go first) | — |
| `secret:github_connection` | GitHub token + repo for `/update` (only if you connected; never exported) | — |
| `secret:cloudflare_connection` | Cloudflare key + account id + Worker name for `/update` (only if you connected; never exported) | — |
| `update:notified`, `update:pending` | Last version you were told about; an update waiting for its redeploy | 180 / 7 days |

Read them back with `/report`, `/review` and `/feedback` — you never have to open the
dashboard. Writes are cheap: a handful of KV writes per run (dedupe marks are batched into
one pass), plus one per vote.

---

## Free-plan budget

The Worker is written to live inside the free tier:

- **Install (Quick start A)** — the setup form makes 10 subrequests (Telegram getMe, 7
  Cloudflare API calls, 2 downloads), up to 16 when several accounts or Workers have to be
  checked; the full `worker.js` (~220 KiB) is passed through with one sha256, no JSON parsing.
- **≤ 50 subrequests per invocation** — sequential fetching, at most 3 searches per source
  (20 OR-ed terms each; arXiv ≤ 5 pages in total), one update check a day, and a per-run send
  cap (38 for cron, 10 for manual).
- **Cron every 30 min** — 48 ticks a day; a tick that is not due reads one KV key and stops.
- **KV writes** — batched (dedupe marks are written in one pass), not one call per paper.
- **CPU** — the gate scores at most `MAX_SCORED_PAPERS` (400) papers per run.
- **Time** — a cron invocation has up to ~15 minutes; an HTTP invocation does not. Manual
  runs carry a 28 s budget and a 12 s per-request timeout, and report the remainder rather
  than being killed silently.

---

## Security

- Secrets live only in Cloudflare (setup form, Deploy-button prompt, dashboard, or
  `wrangler secret put`) and in your git-ignored `.dev.vars`. `wrangler.toml` is committed and
  holds none.
- The Quick start A form exists only while the Worker has no bot token. It accepts same-origin
  POSTs only, sends tokens in the request body (never in a URL), never shows them back or logs
  them, and slows down repeated attempts (8 per 10 minutes per address, per Worker instance).
  Once installed, the form is gone and `POST /setup` is refused.
- The owner is set by a single-use, expiring claim code compared in constant time, or fixed
  with `OWNER_ID`. Everyone else gets no reply at all.
- Every protected route fails closed when its secret is missing.
- The optional update keys (Cloudflare *Workers Scripts: Edit*, or a GitHub token limited to one
  repository) are stored only in your KV, deleted from the chat as soon as they are pasted, and
  never logged or exported. See [what they can do and how to revoke them](#what-the-keys-can-do-and-how-to-revoke-them).
- Found a vulnerability? See [SECURITY.md](SECURITY.md).

---

## Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| Empty digest, sources look healthy | Query window shorter than the source's indexing lag | Keep `QUERY_WINDOW_HOURS` ≥ 168 h |
| Cron fired but nothing happened | Handler not inside `export default {}` | Handlers must be properties of the default export |
| A source contributes 0 with an error | See the per-source error in `/status` | `429`/`5xx` retry automatically; `4xx` are permanent |
| Setup form: "can't find this Worker" | The Cloudflare token belongs to another account, or the Worker was renamed | Create the token while logged in to the account that has the Worker |
| Setup form: "Creating storage failed" | Token lacks *Workers KV Storage: Edit* | Use the pre-filled link on the form, which includes it |
| Setup form on a custom domain | The form finds the Worker from its `workers.dev` address | Open the `workers.dev` address once for setup |
| Bot doesn't answer at all | Webhook not set, or token changed | Open `/setup` again; it shows what Telegram said |
| `/setup` says the token was rejected | Wrong or revoked `TELEGRAM_BOT_TOKEN` | Copy it again from @BotFather, update the secret, reload |
| Commands ignored | Not the owner, or not a private chat | Claim on `/setup`; if someone else claimed first, see Known limitations |
| Channel not detected | Bot added by someone else, or without admin rights | Add it yourself, as an admin with *Post messages* |
| Digest at the wrong time | Offset or hour | `/settings` → Time |
| `/fetch` always `401` | `RUN_TOKEN` unset or < 16 chars | Optional: set a longer `RUN_TOKEN` to enable it |
| `/update` says it updated, but the version doesn't change | GitHub method: Worker not linked to the GitHub copy, or the build failed | Cloudflare → your Worker → *Deployments*; or switch to the Cloudflare-key method |
| Bot went back to an older version | A push or "Retry deployment" in your GitHub copy redeployed old code | Tap Update now again (Cloudflare key) |
| Strangers say the bot doesn't answer them | By design: it only answers its owner | — |
| A paper with my keyword wasn't sent | Keyword not under `[include.keywords]`, or an exclusion matched | `/export` and check the file; `/review` shows near misses |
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
- **The pre-setup form is public for a moment.** Between pasting the code and submitting the
  form, anyone who guesses the new `workers.dev` address could submit it first. Their token
  only works on their own Cloudflare account, so they can't change your Worker, but submit the
  form right away. The rate limit is in memory, per Worker instance.
- **First to claim wins.** The claim link is shown only on the `/setup` page, but that page is
  public: anyone who opens it before you claim could become the owner. Claim right after
  deploying, or set `OWNER_ID`. If it ever happens, delete the `config:settings` key in the KV namespace
  (dashboard → Storage → KV) and open `/setup` again.
- **Channel posts need admin rights.** The bot can only post where it is an admin with
  *Post messages*.
- **Single operator by design.** Cooldowns and the allowlist assume one or two users; there is
  no multi-tenant state.

---

## License

MIT, see [LICENSE](LICENSE).

---

### خلاصه فارسی

Paperboy (نام قبلی: Paper Sift) یک ربات تلگرامی است که روی Cloudflare Workers (پلن رایگان) اجرا می‌شود و هر روز
مقالات تازه‌ی حوزه‌ی شما را از arXiv و Crossref (و به‌صورت اختیاری Semantic Scholar) جمع می‌کند،
با یک فهرست موضوعی قابل‌ویرایش امتیاز می‌دهد، تکراری‌ها را حذف می‌کند و فقط مقالات مرتبط را
به چت خصوصی یا کانال شما می‌فرستد. فهرست‌های آماده: RF/رادار، یادگیری ماشین، مهندسی پزشکی، یا خالی.

**راه‌اندازی سریع A — بدون حساب GitHub (پیشنهادی)**؛ فقط حساب تلگرام و حساب رایگان Cloudflare لازم است:
۱) در تلگرام با @BotFather ربات بسازید و توکن را کپی کنید.
۲) در داشبورد Cloudflare: Workers & Pages ← Create ← Start with Hello World، یک نام بدهید (مثلاً paperboy) و Deploy بزنید.
۳) Edit code را بزنید، همه‌ی کد را پاک کنید، محتوای [update/worker.js](https://raw.githubusercontent.com/mmd-kad/Paper-Boy/main/update/worker.js) را کامل کپی و جای‌گذاری کنید و Deploy بزنید.
۴) آدرس Worker (`https://<name>.<subdomain>.workers.dev`) را باز کنید. در فرم: توکن ربات، یک توکن API کلودفلر (لینک آماده را بزنید، پایین صفحه Continue to summary و بعد Create Token) و در صورت تمایل شناسه‌ی عددی تلگرامتان (از @userinfobot) را وارد کنید و Install Paperboy را بزنید. ربات خودش فضای ذخیره (KV)، رمزها، کد کامل و زمان‌بندی را تنظیم و به تلگرام وصل می‌کند.
۵) Open in Telegram و Start را بزنید، به سه سؤال با دکمه جواب دهید و Run first scan را بزنید.
چون توکن Cloudflare هنگام نصب ذخیره شده، به‌روزرسانی از روز اول فقط یک دکمه است (Update now). مرحله‌ی ۴ را بلافاصله بعد از ۳ انجام دهید.

**راه B — دکمه‌ی Deploy to Cloudflare** (حساب GitHub یا GitLab لازم است، چون کلودفلر کد را در آن کپی می‌کند): دکمه را بزنید و توکن ربات را وارد کنید، بعد `https://<your-worker>.workers.dev/setup` را باز کنید و Open in Telegram را بزنید. آخرین مرحله‌ی اختیاری راه‌اندازی، توکن Cloudflare را برای به‌روزرسانی یک‌دکمه‌ای می‌خواهد؛ با Skip فقط خبر نسخه‌ی تازه را می‌گیرید.
بلافاصله بعد از راه‌اندازی ربات را تصاحب کنید؛ تا آن موقع هر کس صفحه‌ی `/setup` را زودتر باز کند می‌تواند مالک شود.
اختیاری: فیلد `OWNER_ID` را با شناسه‌ی عددی تلگرام خودتان پر کنید (از @userinfobot بگیرید)؛ آن‌وقت ربات از همان اول فقط مال شماست و مرحله‌ی تصاحب لازم نیست.
ربات فقط به مالکش جواب می‌دهد؛ پیام، دستور و دکمه‌ی دیگران بی‌پاسخ نادیده گرفته می‌شود.

**کلیدواژه‌های خودتان:** با `/export` فایل `.txt` فهرست را بگیرید، کلیدواژه‌هایتان را زیر `[include.keywords]` (هر کدام در یک خط) بنویسید و فایل را برای ربات بفرستید. این کلمات در هر جست‌وجو استفاده می‌شوند و مقاله‌ای که یکی از آن‌ها را در عنوان یا چکیده داشته باشد فرستاده می‌شود.

**به‌روزرسانی:** وقتی نسخه‌ی تازه بیاید ربات خبر می‌دهد و تغییرات را می‌گوید. روش به‌روزرسانی را در `/settings` ← Updates انتخاب کنید:
- **کلید Cloudflare** (پیشنهادی؛ در راه A خودکار فعال است): یک بار با لینک آماده یک توکن «Workers Scripts: Edit» بسازید (پایین صفحه Continue to summary و بعد Create Token) و در چت بفرستید؛ ربات پیام را فوراً پاک می‌کند. از آن به بعد Update now فقط یک دکمه است و ربات کد تازه را (پس از بررسی sha256) خودش روی Worker شما می‌گذارد؛ KV، رمزها و زمان‌بندی دست نمی‌خورند. اگر با دکمه‌ی Deploy نصب کرده‌اید، نسخه‌ی GitHub شما قدیمی می‌ماند که مشکلی نیست، فقط کد قدیمی را دوباره push نکنید.
- **GitHub**: مثل قبل، با توکن محدود به همان مخزن.
- **فقط خبرم کن** (پیش‌فرض): بدون هیچ کلیدی؛ ربات فقط خبر می‌دهد و مراحل دستی را می‌گوید (کپی `update/worker.js` در Edit code داشبورد Cloudflare، یا `git pull && npm run deploy`).
کلیدها فقط در حساب Cloudflare خودتان ذخیره می‌شوند (KV، یا در راه A به‌صورت رمز Worker) و با حذف توکن در Cloudflare ← My Profile ← API Tokens (یا GitHub) یا Disconnect در `/settings` باطل می‌شوند. توکن Cloudflare فقط Workerها (و در راه A فضای KV) را می‌تواند تغییر دهد، نه DNS یا صورت‌حساب؛ ولی مثل رمز عبور از آن محافظت کنید.

دستورهای اصلی در چت خصوصی: `/settings` (حوزه، مقصد، ساعت)، `/scan` (اجرای فوری)،
`/review` (مرور مقالات مرزی با 👍/👎)، `/report`، `/feedback`، `/status` و `/help`.
فهرست موضوعی با `/export` و فرستادن فایل `.txt`، با `/add` و `/remove`، یا با رأی روی کارت‌های مرور
به‌روزرسانی می‌شود؛ نیازی به انتشار مجدد نیست.
