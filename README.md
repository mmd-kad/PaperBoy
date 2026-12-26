# Paperboy

*Formerly Paper Sift.*

<p align="center">
  <img src="https://github.com/user-attachments/assets/293f9b61-7b8e-46f0-b0f9-ccdb969cb01e" width="320" alt="Paperboy delivering new papers in Telegram">
</p>

A self-hosted Telegram bot that watches the research literature, filters out the noise with
a configurable relevance model, and sends the genuinely relevant new papers to your chat or
channel on your schedule — every day, twice a day or once a week. It ships with ready-made topic lists for **RF / microwave / radar**,
**machine learning** and **biomedical engineering**, and the list is fully editable from
Telegram, so you can point it at your own field.

It runs entirely on **Cloudflare Workers** (free plan) with **KV** as its only storage, so
there is no server to maintain. Papers come from arXiv and Crossref (plus Semantic Scholar
with a free API key), every paper is scored against an editable topic taxonomy, duplicates
are suppressed, and only the top matches are delivered. You can
trigger a run, review borderline papers, and tune what counts as "relevant" — all from
Telegram, without redeploying.

## Quick start

You need a **Telegram** account and a free **Cloudflare** account. No terminal, no GitHub.

1. **Create your bot.** In Telegram, open [@BotFather](https://t.me/BotFather), send
   `/newbot`, pick a name and a username, and copy the token it gives you
   (it looks like `123456789:AA…`).
2. **Get your Telegram user ID** (optional, recommended). Open
   [@userinfobot](https://t.me/userinfobot), send `/start`, and copy the **Id** number.
   It locks the bot to you from the first second. Without it, the installer gives you a
   one-time claim link instead, and whoever opens it first becomes the owner, so open it
   right away.
3. **Open the installer:** <https://installer.paperboy-bot.workers.dev>
4. **Fill in the form:** your bot token, your user ID (if you have it), and a **Cloudflare token**
   (tap *Open the pre-filled token page*, scroll down, tap **Continue to summary**, then
   **Create Token**, and copy it in). Tap **Install Paperboy**.

   The installer puts the bot into **your** Cloudflare account: it creates the Worker's
   storage, saves the tokens as secrets of that Worker, sets the schedule and connects
   the bot to Telegram. The installer itself stores nothing; the Cloudflare token stays
   inside your own bot, so updates are one tap from day one.
5. **Open your bot in Telegram**, send `/start`, and follow the five short steps:
   1. **Updates** — keep one-tap updates, or just be told about new versions;
   2. **Your topics** — the bot sends you a `topics.txt`: write your keywords under
      `[include.keywords]` and send the file back, or start from a ready list
      (**RF**, **Machine learning**, **Biomedical**) and edit that;
   3. **Where papers go** — this chat, or a channel you own;
   4. **Schedule** — every day, twice a day, or once a week, at your local time;
   5. **Papers per delivery** — 10, 20, or all.

   Then tap **Run first scan**. Change any of it later with `/settings`.

**Only you — plus people you allow.** The bot answers its owner (your Telegram ID, or
whoever opened the claim link) with full control. In `/settings` → **👥 Allowed users**
you can add up to 10 people who may use the paper buttons and a few read commands
(see [Who can operate the bot](#who-can-operate-the-bot)); messages, commands and
buttons from everyone else are ignored without a reply.

**Updates, always with your permission.** When a new version is out, the bot tells you
what's new and asks: **Update now** or **Later**. Nothing changes until you tap. Before
updating it sends you a **backup file** (settings and topics, never tokens); after a
one-tap update you get **Undo update** for 7 days, which puts the previous version back
without touching your data. You can switch to notifications only (the bot then deletes its
Cloudflare token) in `/settings` → **Updates**. See [Updating](#updating).

**Backup & restore.** `/backup` (or `/settings` → **Backup & restore**) sends you the same
file any time. To restore, send the file back to the bot; it shows what's inside and asks
before changing anything.

### Prefer not to use the installer?

Install it yourself, still without Git: in the
[Cloudflare dashboard](https://dash.cloudflare.com) go to **Workers & Pages → Create →
Start with Hello World**, name it `paperboy`, tap **Deploy**, then **Edit code**, delete
everything, paste all of
[update/worker.js](https://raw.githubusercontent.com/mmd-kad/PaperBoy/main/update/worker.js),
tap **Deploy**, and open your Worker's address. The same form appears there (the Telegram
user ID is optional on that page: leave it empty and you claim the bot with a one-time
link instead). Do it right after creating the Worker, before anyone else finds the address.

### Run your own installer

The installer is one small, stateless Worker: no storage, no secrets, no logs.
The public one at <https://installer.paperboy-bot.workers.dev> is run by the maintainer. To host your own copy,
create a Worker the same way (**Workers & Pages → Create → Start with Hello World**, any
name, for example `installer`), tap **Edit code**, paste all of
[installer/worker.js](https://raw.githubusercontent.com/mmd-kad/PaperBoy/main/installer/worker.js),
and tap **Deploy**. Its address (`https://<name>.<your-subdomain>.workers.dev`) is then your
installer; share it with anyone who wants a bot. After each Paperboy release, paste the new
`installer/worker.js` again. Source: [`installer/`](installer/).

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
- **Hybrid ranking** — on top of the keyword score, a pure-JS TF-IDF semantic layer compares
  each paper with your topic sections (phrases sharing a section are related concepts, so
  "electronic beam steering" matches the "phased array" profile), and your 👍/👎 votes build
  liked/disliked centroids that nudge ranking. Semantic near-misses with no exact anchor go
  to `/review` for your OK, never straight to delivery. No API, no extra cost.
- **AI rescue (optional, fail-safe)** — with the Workers AI binding (installer and one-tap
  update add it; no key, free tier), an embedding model (`@cf/baai/bge-m3` by default) also
  checks papers the keyword system rejected against your own taxonomy sections and can add
  near-misses to `/review`. It can never remove, demote or auto-deliver anything, your taxonomy
  stays yours, and at most 300 rejected papers/day are embedded. The model is a chain, not a
  hardcode: `version.json` publishes `aiModels`, bots adopt a new list on the normal update
  check, a removed model falls through to the next, and if all fail a 24 h circuit breaker
  pauses only the AI layer (owner told once, state in `/stats`) while keyword + TF-IDF scoring
  carries on unchanged. No binding = layer off, everything else identical.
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
- **Your schedule** — every day, twice a day (the second delivery is 12 hours after the
  first) or once a week on a weekday you pick, at a local hour in your time zone
  (half-hour offsets such as +3:30 and +5:30 included), with at most 10, 20 or all papers
  per delivery.
- Formatted Telegram messages: title link, one metadata line, a collapsible abstract, and
  a compact score line. Papers arrive silently; each delivery ends with a silent venue
  histogram picture and one sounding **rich digest** — every paper of the run on a single
  readable page inside Telegram, grouped by venue, abstracts tap-to-open (with a plain
  text report as fallback if Telegram rejects the rich format).
- **Cross-source deduplication** by DOI → arXiv ID → normalised title, held in KV for 30
  days, so a paper that appears in two sources is sent once and never re-sent.
- **Per-run caps** and a **time budget** so a manual run cannot be killed mid-flight and
  leave you with no report.
- A **completion report** on every path — success, empty and failure.

**Operating**
- **Button-driven setup** — the installer connects everything; the bot then walks you
  through five short steps (updates, topics, delivery, schedule, papers per delivery).
  `/settings` changes any of it later.
- **`/scan`** to run the pipeline on demand, **`/recent`** to re-post the last batch,
  **`/status`** for a health snapshot.
- **`/review`** — a swipeable deck of the borderline papers (scored `review`), shown exactly
  as they would be delivered. 👍 publishes the paper *and* adds one concrete,
  reversible taxonomy phrase; 👎 keeps it out and changes nothing.
- **👍 / 👎 under every delivered paper**, logged for two weeks so thresholds can be tuned
  on real judgements rather than guesswork. **➕** beside them opens ⭐ bookmark
  (`/saved`) and 📰 read-now for that paper.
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

**Presets.** `/settings` → *Topics* switches between **RF / radar** (the default below),
**Machine learning**, **Biomedical** and **Blank** (start from nothing). The bot sends the
chosen list as an editable `topics.txt`; fill in your keywords and send it back. In every field the search queries come from the active topic list, so an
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

keyword  =  Σ group scores
            + 2.0  if a *_core section (radar_core in RF) matched in title or abstract
            − 3.0 × (soft negatives in abstract, capped at 6.0)
total    =  keyword + semantic × 2.0 (max +2) + feedback × 1.5 (−1.5…+1.5)
            semantic = TF-IDF cosine vs topic-section profiles (src/services/semantic.ts)
            feedback = liked−disliked centroid similarity from the owner's 👍/👎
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
immediately. **No anchor match** rejects outright — this is what kills "5G economics" and
"machine learning for social networks" — *unless* the semantic layer finds a strong topic
match (≥ 0.30 against an anchor/keyword section, or a weak-anchor section with field
context), which rescues the paper into `review` for the owner's OK. Conditional topics
never rescue. The accept threshold also drifts slowly with the owner's 👍/👎 precision
(bounded −0.5…+1.5, shown in `/stats`; `include.keywords` hits are exempt).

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

Private chat only. The owner (plus any IDs in the optional `AUTHORIZED_USER_IDS`) can
use every command; allowed users (added in `/settings` → **👥 Allowed users**, at most
10) can use `/saved`, `/recent`, `/stats`, `/version` and `/help`. Commands sent to a
channel are ignored.

| Command | What it does |
|---|---|
| `/start` | Claim link target on first run; afterwards shows the current settings. |
| `/settings` | Topics, where papers go (this chat / a channel), schedule, papers per delivery, allowed users, updates. Owner only. |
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
| `/stats` | Venue histogram picture and totals (checked → matched → delivered) for the last 30 runs. |
| `/saved` | ⭐ Your bookmarked papers (newest first, per person), with BibTeX export and clear-all buttons. Save via ➕ → ☆ Bookmark under a paper. |
| `/bib` | 📚 Export your bookmarked papers as a `paperboy-saved.bib` BibTeX file for Zotero, Mendeley or LaTeX (each person exports their own list). |
| `/status` | Time of the last run, papers found per source, errors, and how many papers are tracked. |
| `/update` | Check for a new version; **Update now** installs it after sending you a backup (see [Updating](#updating)). |
| `/version` | Show the running version. |
| `/backup` | Get a backup file (settings, topics, review queue, tally; no tokens). Send it back to restore. |
| `/help` | The in-chat command list. |

> The command **menu** shown by Telegram is stored server-side. Opening `/setup` publishes it
> (and again whenever the webhook needs re-pointing). `POST /setup-commands` (with
> `X-Run-Token`) republishes it on demand and returns Telegram's own reply.

---

## Inline buttons

**Settings and onboarding** — every choice in `/settings` and the five first-run steps is a
button (with **Back**), except a custom UTC offset (e.g. `+5:45`), which is typed, and the
topics file, which is sent as a `.txt`.

**Under every delivered paper** (chat or channel) — 👍, 👎 and ➕. One tap records a vote (the
vote buttons are replaced with the recorded choice so a message cannot be voted twice; ➕
stays). Votes are kept for two weeks and summarised by `/feedback`. **➕** expands a second
row: **☆ Bookmark** saves the paper to `/saved` (tap again to remove; ⭐ shows it is saved)
and **📰 Read now** opens that single paper straight away, packed into
as **few long rich messages** as possible (a typical paper is about
three): first the title, authors, abstract and table of contents, then
the whole body flowing in order — chapters, figures, tables and
equations inside (SVG vector figures converted to PNG by the wsrv.nl
image proxy, because Telegram fetches embedded pictures itself and
cannot draw SVG — the proxy sees the public figure URL, and the
original "open figure" link stays under each one), references last.
Each message is long enough to collapse behind Telegram's own
**"Show more"**, so a paper is easy to scan and open where you want;
the first message sounds, the rest arrive silently. Everyone who taps
📰 gets their **own copy in their own chat**, so several readers never
conflict. If Telegram rejects one part's rich format, that part alone
is retried plainer, then as plain text — never the whole paper
collapsing to an abstract post. It works whenever an open full text
exists (arXiv HTML version, Europe PMC open access, publisher open
copy); paywalled papers fall back to the abstract with all links (plus
an open-access PDF link when known). One honest limit: converting a
whole paper is the most CPU-heavy thing Paperboy does, and the
Workers free plan caps CPU per request — so a very large paper (over
about 1.2 MB of full text, or with an extreme equation count) is not
converted; you get the abstract plus a clear note and the full-text
link instead of a failed request. Long equation-heavy papers under
that size still convert in full, and the result is cached. The
reading copy goes to the tapper's private chat when tapped in a
channel, so the channel stays clean, and the fetched paper is cached,
so the second tap is instant.
➖ collapses the row again. **Buttons work for the owner and allowed users only**:
channel subscribers can see 👍 👎 ➕ under a paper, but only taps from the owner or
someone the owner added (👥 Allowed users) do anything — anyone else tapping gets no
reply and changes nothing (no vote, no bookmark, no reading copy). Bookmarks and the
⭐ state are per person: the label on a shared post shows the last tapper's state,
and the toast always tells you the truth about your own list.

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
    setup.ts               GET /setup page (connects the webhook, claim link)
    install.ts             Setup form for the paste-it-yourself install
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
    cf_update.ts           Cloudflare key: find the Worker, upload updates, forget the key
    cf_install.ts          Install into the owner's account through the Cloudflare API
    query.ts               Search chunks + rotation + arXiv categories from the active taxonomy
    update.ts              Version check, bundle verification, update plan, GitHub commits
    digest.ts              Rich-message header/chunking for 📰 Read now
    fulltext.ts            Whole-paper fetch + HTML/XML → rich Markdown conversion
    telegram_api.ts        Low-level Telegram Bot API calls
  version.ts               The running version (from package.json)
  brand.ts                 Product name + installer address
  bot_wiring.ts            Command menu + webhook settings, shared with the installer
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
  worker.js                The bot as one pasteable file (manual install / update)
installer/
  src/                     The stateless installer Worker (form + install sequence)
  worker.js                The installer as one pasteable file (run your own)
  wrangler.toml            Its config: no storage, no secrets, logs off
CHANGELOG.md               Release notes shown in Telegram
docs/
  SELECTION.md             The relevance-gate specification
test/                      Vitest suites (scoring, taxonomy, review, history, auth, setup flow, presets, updates, installer) + real API fixtures
wrangler.toml              Worker config (no secrets, no IDs: KV is provisioned on deploy)
.dev.vars.example          Secrets for local development
```

---

## Configuration

`wrangler.toml` is committed and holds no secrets or account IDs. The KV binding has no `id`:
the installer creates the namespace, and `wrangler deploy` provisions it on first deploy.

### Secrets

| Name | Required | Meaning |
|---|---|---|
| `TELEGRAM_BOT_TOKEN` | **yes** | From **@BotFather** (set by the installer) |
| `CONTACT_EMAIL` | recommended | Contact address sent in API `User-Agent` headers (polite pools) |
| `SEMANTIC_SCHOLAR_API_KEY` | optional | Enables the Semantic Scholar source |
| `RUN_TOKEN` | optional | Random, ≥ 16 chars. Enables `/fetch`, `/run-cron` and `/setup-commands`; without it they stay off |
| `TELEGRAM_WEBHOOK_SECRET` | optional | Random, ≥ 16 chars. Overrides the webhook secret derived from the bot token |
| `IEEE_API_KEY` | optional | IEEE Xplore key (see [known limitations](#known-limitations)) |
| `OWNER_ID` | recommended | Your Telegram numeric user ID. Locks the bot to you and turns the claim step off. `none`, empty or non-numeric counts as unset |
| `CF_API_TOKEN` | optional | Cloudflare token for one-tap updates (the installer sets it, with `CF_ACCOUNT_ID` and `CF_SCRIPT_NAME`). Saying no to one-tap updates deletes it |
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
| **Updates** | first run, `/settings` → Updates | One-tap (*Cloudflare key*), *GitHub* (developers) or *Just tell me*. Turning one-tap off deletes the stored Cloudflare token. |
| **Topics** | first run, `/settings` → Topics | Your own `topics.txt`, or a ready list: RF / radar · Machine learning · Biomedical · Blank. The bot sends the list as a file you can edit and send back. Switching replaces the topic list after a confirmation. |
| **Delivery** | first run, `/settings` → Delivery | *This chat* (your private chat with the bot) or *A channel*: add the bot to your channel as an admin with *Post messages*; it detects the channel when **you** add it and confirms in chat. Until a channel is connected, papers come to your chat. |
| **Schedule** | first run, `/settings` → Schedule | Every day, twice a day (second delivery +12 h) or every week on a chosen weekday; UTC offset (buttons or typed, e.g. `+3:30`) and a local hour. Default daily 06:00 UTC. The cron fires every minute and a per-slot guard keeps each delivery to once. |
| **Papers per delivery** | first run, `/settings` → Papers per delivery | At most 10, 20, or all (capped at 38 by the free plan). |

### Variables (`wrangler.toml` → `[vars]`)

| Name | Meaning |
|---|---|
| `LOG_LEVEL` | `debug` · `info` · `warn` · `error` (default `info`) |
| `AUTHORIZED_USER_IDS` | Optional, legacy: extra operator IDs besides the owner (comma-separated numeric IDs) |
| `TELEGRAM_CHANNEL_ID` | Optional, legacy: a fixed channel (`-100…`), used when no channel was connected from `/settings` |

### Who can operate the bot

Two roles:

- **Owner** (full control) — `OWNER_ID` if set, otherwise whoever claimed the bot on
  `/setup`, plus anyone in `AUTHORIZED_USER_IDS`. When `OWNER_ID` is set it wins over a
  claimed owner stored in KV, so the lock survives a storage reset.
- **Allowed users** (limited) — up to **10** people the owner adds in `/settings` →
  **👥 Allowed users**, by numeric Telegram ID (they can get theirs from @userinfobot;
  afterwards they should open the bot and press Start once, so reading copies can reach
  them). They can tap 👍 👎 ➕ ⭐ 📰 under papers — in the channel too — and use `/saved`
  (their own bookmark list), `/recent` (re-posts go to their chat, never the channel),
  `/stats`, `/version` and `/help`. They **cannot** change topics or settings, run
  `/scan`, update, back up/restore, use `/review`, or add/remove people; their votes are
  logged like the owner's but never edit the taxonomy. Removing someone in the same
  screen cuts them off immediately (their saved list stays in KV, unreachable, in case
  you re-add them).

The cap of 10 is deliberate: each tap or command is only a handful of Worker requests
and KV operations, so 11 people using the bot heavily is still far under the free
plan's 100,000 requests/day — the limit mainly prevents abuse and runaway sharing.

The check covers messages, commands and button presses and **fails closed**: with no
owner and no IDs, every command is ignored. Strangers get **no reply at all** (no "not
authorised", no button answer), group chats are ignored, and the only thing a stranger
can do with an unowned bot is redeem a valid claim link. Deployments that predate
`/setup` and set `AUTHORIZED_USER_IDS` keep working and count as already owned, so no
claim code is shown.

---

## Manual setup (developers)

**Prerequisites:** Node 18+ and a Cloudflare account.

```bash
# 1. Install
git clone https://github.com/mmd-kad/PaperBoy.git
cd PaperBoy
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

Then open `https://<worker>.<subdomain>.workers.dev/setup`, tap **Open in Telegram** and send
`/start`: the bot runs the same five setup steps (with no Cloudflare token connected, step 1
offers the pre-filled token link or **Skip for now**). No `curl` to Telegram is needed:
`/setup` sets the webhook (with the derived or explicit secret) and publishes the command menu.
Opening the Worker's root address does the same thing.

If you prefer your own KV namespace, create it with `npm run kv:create` and add its `id` to
the `[[kv_namespaces]]` block in your copy of `wrangler.toml`.

---

## Updating

The bot checks once a day and tells you when a new version is out, with what's new (or send
`/update` / tap **Settings → Check for updates**). How it then updates is your choice, in
`/settings` → **Updates**. The first update notice also offers it.

Installed with the installer (or the paste-it-yourself form)? Your Cloudflare token was saved
as the Worker secret `CF_API_TOKEN` during setup, so the method is already **Cloudflare key**
and **Update now** is one tap, unless you said no in step 1 of the first run. There is no
GitHub copy to keep in sync. (Without the token, the paste method under *Just tell me*
always works.)

### Cloudflare key (recommended)

Your bot already runs on Cloudflare, so it can replace its own code through the Cloudflare
API. No GitHub needed.

1. `/settings` → **Updates** → **Cloudflare key** → **Create key on Cloudflare**. The link opens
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

Every update path waits for your tap: the notice lists what's new and asks **Update now** or
**Later**, and connecting a key never updates by itself. Before uploading anything the bot
sends you a backup file (`paperboy-backup-<version>-<date>.json`) and waits for Telegram to
confirm it; if that fails, nothing changes and you can retry or tap *Update without backup*.
After a Cloudflare-key update, the "now running vX" message has **Undo update**, also in
`/settings` → Updates for 7 days. It redeploys the Worker version that was live before
(Cloudflare *Deployments* API, same key); storage, settings and schedule aren't part of a
version, so nothing else changes. Cloudflare refuses an undo if a secret changed in between;
then use the dashboard: your Worker → **Deployments** → **Rollback**.

*If your Worker is built from a GitHub repository* (Worker → *Settings* → *Build*), that copy
is not changed by a Cloudflare-key update, so your Worker is now newer than it. That is
harmless. Just don't push old code to that copy (or click "Retry deployment" on an old build),
because Cloudflare would deploy the older version again. If that happens, tap Update now again.

### GitHub (developers)

For Workers built from your own GitHub repository (Worker → *Settings* → *Build*) that should
keep that copy current. Choose **GitHub**, then tap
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

- **Paste it yourself:** open
  [`update/worker.js`](https://github.com/mmd-kad/PaperBoy/blob/main/update/worker.js), copy
  everything, then Cloudflare dashboard → *Workers & Pages* → your Worker → **Edit code**, select
  all, paste, **Deploy**. Your storage and secrets stay because they belong to the Worker, not to
  the code. (Or pick a key method once and let the bot do it.)
- **Terminal installs:** `git pull && npm run deploy`.

### What the keys can do, and how to revoke them

| Key | Can do | Can't do | Revoke |
|---|---|---|---|
| Cloudflare token (*Workers Scripts: Edit*, *Account Settings: Read*; the installer token also has *Workers KV Storage: Edit*) | Read and replace the code and settings of the Workers in your account (and, for the installer token, create and edit KV storage); read your account's name and ID. Because it can replace code, whoever holds it could run their own code with your bot's storage and secrets: treat it like a password | Touch DNS, domains, billing, members or other products | Cloudflare → *My Profile* → *API Tokens* → the token → *Delete*. In the bot, `/settings` → **Updates** → *Just tell me* (or **Disconnect Cloudflare**) makes it forget the token and deletes the `CF_API_TOKEN` secret |
| GitHub token (fine-grained, one repo, *Contents: read and write*) | Read and write files in that one repository | See your other repositories or account | GitHub → *Settings* → *Developer settings* → *Fine-grained tokens* → *Delete*, or **Disconnect GitHub** |

Keys are stored only in your own Cloudflare account (the installer token as an encrypted
secret of your Worker, a pasted key in your KV), deleted from the chat as soon as you paste them,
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
`update/version.json` (both sha256 hashes, compatibility date and flags),
`update/manifest.json` and `installer/worker.js` (the installer, same kind of build from
`installer/wrangler.toml`); a test rebuilds them and fails if they are stale. After pushing a
release, update the hosted installer too: paste the new `installer/worker.js` into its Worker
(or `npx wrangler deploy -c installer/wrangler.toml`). Push to `main` and installed bots see it on their next daily check.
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
curl "http://localhost:8787/cdn-cgi/local/scheduled?cron=*+*+*+*+*"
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
| `config:settings` | Owner, allowed users (≤10), topics field, delivery mode and channel, schedule, papers per delivery, update method | — |
| `bookmarks:<userId>` | ⭐ Saved papers, one list per person (the pre-1.6.5 `bookmarks:list` is adopted as the owner's on first use) | — |
| `setup:claim` | The one-time claim code (until redeemed) | 1 hour |
| `setup:origin`, `setup:webhook` | The Worker's address and a marker so `/setup` skips redundant Telegram calls | — |
| `schedule:last_local_date` | The last delivery slot that ran (local date, or `date@HH` when twice a day) | 9 days |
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

- **Install** — the installer makes about 15 subrequests (Telegram getMe/setWebhook/
  setMyCommands, ~10 Cloudflare API calls, 2 downloads) and the paste-it-yourself form about
  10; the full `worker.js` (~220 KiB) is passed through with one sha256, no JSON parsing.
- **≤ 50 subrequests per invocation** — sequential fetching, at most 3 searches per source
  (20 OR-ed terms each; arXiv ≤ 5 pages in total), one update check a day, and a per-run send
  cap (38 for cron, 10 for manual).
- **Cron every minute** — scans run as a job in KV, one source request (a Crossref search
  or one arXiv page) per step, saved after every step and continued on the next tick; a tick
  with nothing to do reads a few KV keys and stops. A cron invocation may run for 15 minutes,
  while work started from the Telegram webhook is cut off 30 s after the reply
  ([limits](https://developers.cloudflare.com/workers/platform/limits/)), so the webhook only
  queues the scan. Every scan ends with a report, also when nothing new matched.
  Installs from before 1.4.1 switch their trigger to every minute by themselves when they have
  one-tap updates (a saved Cloudflare key); otherwise change it to `* * * * *` in the
  Cloudflare dashboard (Worker → Settings → Trigger events) or in `wrangler.toml`.
- **KV writes** — batched (dedupe marks are written in one pass), not one call per paper.
- **CPU** — the gate scores at most `MAX_SCORED_PAPERS` (400) papers per run.
- **Time** — a cron invocation has up to ~15 minutes; an HTTP invocation does not. Manual
  runs carry a 28 s budget and a 12 s per-request timeout, and report the remainder rather
  than being killed silently.

---

## Security

- Secrets live only in Cloudflare (installer, setup form, dashboard, or
  `wrangler secret put`) and in your git-ignored `.dev.vars`. `wrangler.toml` is committed and
  holds none.
- **The installer stores and logs nothing.** It is a stateless Worker with Workers Logs off,
  no storage and no secrets of its own. Your tokens travel only in the form's POST body to the
  installer, which passes them to Telegram and Cloudflare and keeps no copy; they never appear
  in a URL, a response or a log. Same-origin POSTs only, with a per-address attempt limit.
  A Cloudflare token only works on its own account, so nobody can use the installer to touch
  your account without your token. Its source is in [`installer/`](installer/); run your own
  copy if you prefer.
- The paste-it-yourself setup form exists only while the Worker has no bot token. Same rules;
  once installed, the form is gone and `POST /setup` is refused.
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
| Installer: "no workers.dev address yet" | The account never opened Workers & Pages | Open **Workers & Pages** in the dashboard once (pick a name), then submit again |
| Installer: "already have a Worker with that name" | Another Worker uses `paperboy` | Choose another bot address name in the form |
| Setup form: "can't find this Worker" | The Cloudflare token belongs to another account, or the Worker was renamed | Create the token while logged in to the account that has the Worker |
| Setup form: "Creating storage failed" | Token lacks *Workers KV Storage: Edit* | Use the pre-filled link on the form, which includes it |
| Setup form on a custom domain | The form finds the Worker from its `workers.dev` address | Open the `workers.dev` address once for setup |
| Bot doesn't answer at all | Webhook not set, or token changed | Open `/setup` again; it shows what Telegram said |
| `/setup` says the token was rejected | Wrong or revoked `TELEGRAM_BOT_TOKEN` | Copy it again from @BotFather, update the secret, reload |
| Commands ignored | Not the owner, or not a private chat | Claim on `/setup`; if someone else claimed first, see Known limitations |
| Channel not detected | Bot added by someone else, or without admin rights | Add it yourself, as an admin with *Post messages* |
| Digest at the wrong time | Period, weekday, offset or hour | `/settings` → Schedule |
| `/fetch` always `401` | `RUN_TOKEN` unset or < 16 chars | Optional: set a longer `RUN_TOKEN` to enable it |
| `/update` says it updated, but the version doesn't change | GitHub method: Worker not linked to the GitHub copy, or the build failed | Cloudflare → your Worker → *Deployments*; or switch to the Cloudflare-key method |
| Bot went back to an older version | A push or "Retry deployment" in a linked GitHub copy redeployed old code | Tap Update now again (Cloudflare key) |
| Strangers say the bot doesn't answer them | By design: it only answers its owner and allowed users | Add them in `/settings` → 👥 Allowed users |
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
- **The pre-setup form is public for a moment** (paste-it-yourself install only; the
  installer has no such window). Between pasting the code and submitting the form, anyone who
  guesses the new `workers.dev` address could submit it first. Their token only works on their
  own Cloudflare account, so they can't change your Worker, but submit the form right away.
  The rate limit is in memory, per Worker instance.
- **First to claim wins.** The claim link is shown only on the `/setup` page, but that page is
  public: anyone who opens it before you claim could become the owner. Claim right after
  deploying, or set `OWNER_ID`. If it ever happens, delete the `config:settings` key in the KV namespace
  (dashboard → Storage → KV) and open `/setup` again.
- **Channel posts need admin rights.** The bot can only post where it is an admin with
  *Post messages*.
- **One owner, a few allowed users.** Settings, topics and the schedule are shared and
  owner-controlled; only bookmarks are per person. There is no multi-tenant state beyond
  that, and allowed users are capped at 10 to stay free-plan friendly.

---

## License

MIT, see [LICENSE](LICENSE).

---

### خلاصه فارسی

Paperboy (نام قبلی: Paper Sift) یک ربات تلگرامی است که روی Cloudflare Workers (پلن رایگان) اجرا می‌شود و
طبق زمان‌بندی شما (هر روز، روزی دوبار یا هفته‌ای یک بار) مقالات تازه‌ی حوزه‌تان را از arXiv و Crossref
(و به‌صورت اختیاری Semantic Scholar) جمع می‌کند، با یک فهرست موضوعی قابل‌ویرایش امتیاز می‌دهد، تکراری‌ها را
حذف می‌کند و فقط مقالات مرتبط را به چت خصوصی یا کانال شما می‌فرستد. فهرست‌های آماده: RF/رادار، یادگیری
ماشین و مهندسی پزشکی؛ یا کلیدواژه‌های خودتان.

**راه‌اندازی سریع** — فقط حساب تلگرام و حساب رایگان Cloudflare لازم است؛ نه ترمینال، نه GitHub:
۱) در تلگرام با @BotFather ربات بسازید (`/newbot`) و توکن را کپی کنید.
۲) (اختیاری، توصیه‌شده) شناسه‌ی عددی تلگرامتان را از @userinfobot بگیرید (عدد Id). با آن ربات از همان لحظه‌ی اول
فقط مال شماست؛ بدون آن، نصب‌کننده یک لینک یک‌بارمصرف می‌دهد و هر کس اول بازش کند مالک ربات می‌شود، پس فوراً بازش کنید.
۳) نصب‌کننده را باز کنید: <https://installer.paperboy-bot.workers.dev>
۴) فرم را پر کنید: توکن ربات، شناسه‌ی تلگرام و یک توکن Cloudflare (لینک آماده را بزنید، پایین صفحه
Continue to summary و بعد Create Token) و Install Paperboy را بزنید. نصب‌کننده ربات را داخل حساب
Cloudflare خودتان می‌سازد (فضای ذخیره، رمزها، زمان‌بندی و اتصال به تلگرام) و خودش هیچ‌چیز ذخیره یا ثبت
نمی‌کند؛ توکن Cloudflare فقط داخل ربات خودتان می‌ماند تا به‌روزرسانی یک‌دکمه‌ای باشد.
۵) ربات را در تلگرام باز کنید و `/start` بفرستید. پنج مرحله‌ی کوتاه با دکمه:
۱) به‌روزرسانی یک‌دکمه‌ای بماند یا فقط خبر نسخه‌ی تازه را بگیرید؛
۲) موضوعات: ربات فایل `topics.txt` را می‌فرستد، کلیدواژه‌هایتان را زیر `[include.keywords]` بنویسید و
فایل را برگردانید، یا از یک فهرست آماده (RF، یادگیری ماشین، مهندسی پزشکی) شروع کنید؛
۳) مقصد مقالات: همین چت یا کانال شما؛
۴) زمان‌بندی: هر روز، روزی دوبار (دومی ۱۲ ساعت بعد) یا هفته‌ای یک بار در روز دلخواه، به وقت محلی شما؛
۵) حداکثر چند مقاله در هر ارسال: ۱۰، ۲۰ یا همه.
بعد Run first scan را بزنید. همه‌ی این‌ها بعداً از `/settings` قابل تغییر است.
ربات فقط به مالکش جواب می‌دهد؛ پیام، دستور و دکمه‌ی دیگران بی‌پاسخ نادیده گرفته می‌شود.

**نمی‌خواهید از نصب‌کننده استفاده کنید؟** خودتان نصب کنید، باز هم بدون Git: در داشبورد Cloudflare
Workers & Pages ← Create ← Start with Hello World، نام paperboy و Deploy؛ بعد Edit code، همه‌ی کد را پاک
کنید، محتوای [update/worker.js](https://raw.githubusercontent.com/mmd-kad/PaperBoy/main/update/worker.js)
را جای‌گذاری کنید، Deploy بزنید و آدرس Worker را باز کنید؛ همان فرم آنجا می‌آید (شناسه‌ی تلگرام در آن
صفحه اختیاری است و بدون آن ربات را با یک لینک یک‌بارمصرف تصاحب می‌کنید).
**نصب‌کننده‌ی خودتان:** نصب‌کننده‌ی عمومی (آدرس بالا) را نگه‌دارنده‌ی پروژه اجرا می‌کند. برای نسخه‌ی خودتان
یک Worker کوچک و بدون ذخیره و لاگ بسازید (با هر نامی، مثلاً installer) و محتوای [installer/worker.js](https://raw.githubusercontent.com/mmd-kad/PaperBoy/main/installer/worker.js)
را در Edit code جای‌گذاری و Deploy کنید.

**کلیدواژه‌های خودتان:** با `/export` فایل `.txt` فهرست را بگیرید، کلیدواژه‌هایتان را زیر
`[include.keywords]` (هر کدام در یک خط) بنویسید و فایل را برای ربات بفرستید. این کلمات در هر جست‌وجو
استفاده می‌شوند و مقاله‌ای که یکی از آن‌ها را در عنوان یا چکیده داشته باشد فرستاده می‌شود.

**به‌روزرسانی، همیشه با اجازه‌ی شما:** وقتی نسخه‌ی تازه بیاید ربات تغییرات را می‌گوید و می‌پرسد: Update now
یا Later؛ تا دکمه را نزنید چیزی عوض نمی‌شود. قبل از به‌روزرسانی یک فایل پشتیبان (تنظیمات و موضوعات، بدون هیچ
توکنی) برایتان می‌فرستد و بعد از به‌روزرسانی یک‌دکمه‌ای تا ۷ روز دکمه‌ی Undo update دارید که نسخه‌ی قبلی را
برمی‌گرداند و به داده‌هایتان دست نمی‌زند. با `/backup` (یا `/settings` ← Backup & restore) هر وقت خواستید
پشتیبان بگیرید؛ برای بازگردانی، همان فایل را برای ربات بفرستید؛ ربات محتوایش را نشان می‌دهد و قبل از تغییر می‌پرسد. در `/settings` ← Updates می‌توانید به «فقط خبرم کن» برگردید؛ آن‌وقت ربات توکن Cloudflare را
پاک می‌کند. توکن Cloudflare فقط Workerها و فضای KV حساب شما را می‌تواند تغییر دهد، نه DNS یا صورت‌حساب؛
ولی مثل رمز عبور از آن محافظت کنید و هر وقت خواستید در Cloudflare ← My Profile ← API Tokens حذفش کنید.

دستورهای اصلی در چت خصوصی: `/settings` (موضوعات، مقصد، زمان‌بندی، تعداد مقاله، به‌روزرسانی)،
`/scan` (اجرای فوری)، `/review` (مرور مقالات مرزی با 👍/👎)، `/report`، `/feedback`، `/status` و `/help`.
فهرست موضوعی با `/export` و فرستادن فایل `.txt`، با `/add` و `/remove`، یا با رأی روی کارت‌های مرور
به‌روزرسانی می‌شود؛ نیازی به انتشار مجدد نیست.
