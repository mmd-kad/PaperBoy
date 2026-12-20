# Paper Selection — Relevance Gate (reconciled spec)

Single source of truth for how papers are filtered before anything reaches Telegram.
Reconciles an externally-drafted spec (v2.0) plus a critical review of it against this
actual codebase. Where the draft contradicted the code, the code won; every deviation
is in §1 with its reason.

---

## 1. Deviations from the draft (and why)

| # | Draft says | Decision here | Why |
|---|---|---|---|
| 1 | "Fetch from Crossref and arXiv" | Gate is **source-agnostic**; 4 sources exist | It scores a `Paper`, not a source |
| 2 | Field weight `keywords` 1.5 | Dropped → title 3 / abstract 2 / venue 0.5 | `Paper` has no `keywords` field |
| 3 | Thresholds 10 / 7 / 4.5 | **8 / 5 / 3** | Under the draft's own bonus maths the FCMW+CFAR case scores 5.5 — a flagship radar paper would land in `review`. Recalibrated (verified by test) |
| 4 | arXiv category gate | `Paper.category` added and parsed from `<arxiv:primary_category>` | The rule was unimplementable without it |
| 5 | Soft negatives include `weather radar`, `ground penetrating radar`, `radar astronomy` | Default **empty**, mechanism kept | Real RF/EM sensing topics for this reader; penalising them silently is someone else's content call |
| 6 | `acoustic` / `ultrasonic` as negatives | **Not** defaulted | SAW (surface acoustic wave) filters are legitimate RF components. Context-gating (§4) already rejects pure-acoustics papers |
| 7 | `radar gun` as hard negative | Soft | It is a real radar device |
| 8 | Debounce/queue for KV's 1 write/s | **Not built** | One operator, edits minutes apart. Also: in-memory debounce is meaningless across isolates |
| 9 | "Durable Objects not on free plan" | Not relied on; KV is enough | Possibly outdated (SQLite-backed DO has a free tier) — irrelevant at this scale |
| 10 | Messages drop the abstract, add emoji blocks | Existing format kept + **one italic score line** | The draft's template is a regression: it lost the collapsible abstract and the title link |
| 11 | `review` gets sent | `review` **counted, not sent** | The goal is fewer, better messages |
| 12 | Three near-identical command families | One uniform `/add <section> <term>` + `/exclude` sugar | Fewer branches; negatives use the same path as topics |
| 13 | `/reset` | `/reset confirm` | A one-word reset that wipes a tuned list is a footgun |
| 14 | — | `/export` added | Sending the `.txt` back makes bulk editing practical |
| 15 | — | Match-time **synonyms + plural folding** | Without it "Integrated Sensing and Communication in mmWave Phased Arrays" never matched: `phased arrays` vs `phased array`, `mmWave` vs `mm-wave` vs `millimetre-wave` |
| 16 | — | **`weak_anchor` tier + RF context gate** | `sar` (specific absorption rate), `fem` (structural mechanics), `method of moments` (statistics), `guided wave` (ultrasound), `metamaterial`/`beamforming`/`phased array` (acoustics, optics) were all counted as unambiguous anchors → non-RF papers passed |
| 17 | — | Single KV key kept, read-after-write served from memory | Per-section keys don't fix KV eventual consistency (~60s). Replying from the just-written in-memory config avoids "I added it and `/topics` didn't show it" |

### Contradictions in the draft that this spec resolves
* `acceptThreshold` was never initialised → defined.
* `onlyConditionalGroupsMatched` was checked *after* the no-anchor return, so it was dead code → folded into the anchor rule.
* The arXiv rule ("score ≥ 9" then "-0.5") contradicted its own text → replaced with an explicit strict-category downgrade.
* Its own rejection rule ("no specific anchor → reject") contradicted its expected `review` for "Deep Learning for Wireless Channel Modeling" → **reject wins**.

---

## 2. Data model additions

```ts
interface Paper {
  category?: string;   // arXiv primary category, e.g. "eess.SP"
  keywords?: string[]; // preserved for future sources; not scored
  // set by the gate:
  score?: number; decision?: Decision; matchedGroups?: string[]; reason?: string;
}
```

---

## 3. Sections

| Section | Role |
|---|---|
| `include.radar_core` | anchor |
| `include.rf_microwave` | anchor |
| `include.antennas` | anchor |
| `include.electromagnetics` | anchor |
| `include.weak_anchor` | weak anchor — needs a context term |
| `include.conditional` | conditional — never sufficient alone |
| `context.rf` | the RF words that legitimise a weak anchor |
| `exclude.hard_title` | reject if in title |
| `exclude.soft_abstract` | penalty if in abstract |
| `exclude.titles` | reject if the title contains it |

Defaults live in `config/taxonomy.ts`; the live copy is KV key `config:topics`.

---

## 4. Matching and scoring

**Normalisation** (applied to both the paper text and every configured term):
1. lowercase; `-`, `_`, `/` → space; punctuation stripped; whitespace collapsed
2. word-level synonyms — `mmwave`→`mm wave`, `millimetre`→`millimeter`, `centre`→`center`,
   `modelling`→`modeling`, `thz`→`terahertz`
3. plural folding — trailing `s` dropped unless the word ends in `ss|us|is|ics`, or is ≤3 chars
   (`arrays`→`array`, `metasurfaces`→`metasurface`, `rf`/`sar`/`rcs` untouched)

**Phrase match:** whole-word containment on the normalised text, so `rf` does not match
`rfic`, and `radar` does not match `radars` *only if* stemming missed it (it does not).

**Field weights:** `title` 3, `abstract` 2, `venue` 0.5 (venue = journal or source).

**Per group:** `group_score = min(max(field weight of matches) + (0.5 if ≥2 distinct terms), 5)`

**Total:**
```
total = Σ group_score
      + 2.0  if radar_core matched in title or abstract
      - 3.0 × (soft negatives in abstract), capped at 6.0
```

**Weak anchors** (`include.weak_anchor`) are skipped unless a `context.rf` term appears
in the title, abstract or venue. That single rule is what stops acoustics/optics/statistics
papers that merely say "beamforming", "metamaterial", "SAR" or "FEM".

**Decision:**

| Total | Decision | Sent |
|---|---|---|
| ≥ 8.0 | `strong_accept` | yes |
| ≥ 5.0 (≥6.0 if the abstract is empty) | `accept` | yes |
| ≥ 3.0 | `review` | no — counted in the report |
| < 3.0 | `reject` | no |

**Hard rules, before scoring:** hard negative in title → reject; excluded title → reject;
no anchor group matched → reject (this is what kills "5G economics", "ML for social networks").

**arXiv gate:** `eess.SP`, `eess.IV`, `cs.IT` → normal. Conditional categories
(`cs.LG`, `cs.AI`, `physics.app-ph`, `physics.optics`, `physics.comp-ph`, `math.NA`,
`eess.SY`, `physics.ins-det`, `physics.acc-ph`) → cannot reach `strong_accept` without a
`radar_core` hit. Any other category → never accepted below 9.0.

---

## 5. Rollout — staged, on purpose

**Phase A (this change):** scoring with the taxonomy fixed in code, every decision logged
(score, decision, matched groups). The message format gains only a score line. Run it for
1–2 weeks on real data and look at what got rejected/accepted before trusting thresholds.

**Phase B (only after Phase A is observed):** the Telegram editing commands. Tuning a
taxonomy before seeing what the gate actually does to live traffic is guesswork.

**Phase C (optional):** 👍/👎 buttons under delivered papers — the cheapest signal for
calibrating thresholds and for promoting/demoting terms.

Open question carried over: OpenAlex is currently disabled because it 429s from
Cloudflare egress IPs. Worth retrying with a real `CONTACT_EMAIL` (polite pool) rather
than leaving a whole source off permanently.

---

## 6. Telegram commands (Phase B)

| Command | Effect |
|---|---|
| `/topics [section]` | print taxonomy, chunked at 4096 chars |
| `/add <section> <term>` | add to any section |
| `/remove <section> <term>` | remove from any section |
| `/exclude <fragment>` | `/add exclude.titles …` |
| `/unexclude <fragment>` | `/remove exclude.titles …` |
| `/excluded` | list excluded titles |
| `/export` | send the `.txt` file itself |
| `/config` | counts per section |
| `/reset confirm` | restore defaults |

Private chat only, owner (claimed on `/setup`) plus optional `AUTHORIZED_USER_IDS` only. Reply from the in-memory config after a
write so KV's eventual consistency can't show a stale list.

---

## 7. Pipeline integration

```
fetch → normalise → dedupe by id → GATE → drop reject/review
      → dedupe against KV (sent:*) → sort by score desc → send → mark sent
```
Report gains: `fetched / accepted / new / sent` + a per-decision tally.

---

## 8. Acceptance tests

`test/relevance.test.ts` — all passing. Covers the draft's §10 cases, the
plural/British-spelling variants, the weak-anchor-without-context rejection, and the
three arXiv category branches.