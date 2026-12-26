# Changelog

Installed bots read the newest entry below: its bullets are shown in Telegram when
the owner is told an update is available. Keep them short and in plain English.
Bullets under a "### Manual wrangler steps" heading are shown as a manual step
(an update never changes your wrangler.toml).

## 1.7.2 — 2026-12-26

- **Smarter scoring.** Papers are no longer judged by exact keywords alone. A semantic layer compares each paper with your topic sections, so a paper about "electronic beam steering" is recognised as belonging with "phased array" even when it never uses those words. Such near-misses land in /review for your OK first — never straight into your channel — and ML-only or acoustics papers still stay out.
- **AI rescue, with a safety net.** If your Cloudflare account has the Workers AI binding (the installer and one-tap update add it; no key, free tier), an embedding model also looks at papers your keywords rejected and can add near-misses to /review — it can never remove, demote or auto-send anything, and your taxonomy stays exactly yours. If Cloudflare ever removes the model, the bot tries backup models, then pauses the AI layer for a day and tells you once, while keyword scoring carries on unchanged. /stats shows whether AI rescue is on, paused or off.
- **Your 👍/👎 now teach the bot.** Votes on delivered papers and review cards build a picture of what you like and dislike; similar papers rank higher, disliked neighbours sink. If delivered papers keep getting 👎, the accept bar rises a little by itself (and eases when you mostly 👍) — /stats shows where it stands. Only the owner's votes teach.
- **/stats now shows the learning.** Alongside the venue histogram for the last 30 runs, /stats reports how many 👍/👎 the bot has learned from, whether the accept bar has moved, and whether AI rescue is on, paused or off, with how many rescued papers you accepted — so you can see whether the smarter scoring is earning its place. The histogram picture at the end of each run still shows that run alone; /stats combines the last 30 runs.
- **📚 BibTeX export.** /bib (or the 📚 button under /saved) sends your bookmarked papers as a `paperboy-saved.bib` file for Zotero, Mendeley or LaTeX, with DOI and arXiv identifiers included. Allowed users export their own bookmark list.

## 1.7.1 — 2026-12-25

- 📰 Read now changed again, by request: the one-message pager is gone. The whole paper now arrives packed into as **few long rich messages** as possible (a typical paper is about three), each long enough to collapse behind Telegram's own **"Show more"** — the reading mode that works best, especially on desktop. Chapters, figures, tables and references flow in order; the first message sounds, the rest arrive silently. No page buttons to press, and nothing to conflict over when several people read the same paper: everyone who taps 📰 (you or an allowed user) gets their own copy in their own chat.
- Buttons on a reading copy from the previous version now just say to tap 📰 on the paper again.

## 1.7.0 — 2026-12-25

- 📰 Read now is now ONE message with page buttons instead of a message per chapter: it opens on the title, abstract and contents, and **◀ Prev / Next ▶** plus **📑 Contents** (tap a chapter to jump to it) swap the same message's contents. No more flooding the chat with eight messages, and no index message — its jump links could never work in a private chat anyway ("Bot application not found": Telegram only allows message links in channels and groups).
- Removed the extra "📖 Show more" layer on chapters: Telegram collapses long rich messages itself, and the two layers together made some chapters collapse and others not. Chapters now display evenly.
- One honest limit of paging: you read one chapter at a time, so you cannot scroll or search the whole paper at once. The arXiv/Crossref link on the first page is still there for that.

## 1.6.9 — 2026-12-25

- 📰 Read now chapters now collapse behind a "📖 Show more" tap — every chapter and the references, short ones too, so a long paper is easy to scan (especially on desktop). The first message (title, abstract, contents) stays open.
- After the chapters, a short index message lists how many parts the paper was split into, with a tappable link to each part, plus "⬆️ Go to top" and "📌 Original post" jump links.
- Fixed: wide tables (like a 9-column results table) degraded into a confusing repeated-label list. Tables up to 12 columns now render as real tables, including two-row headers ("Training samples / 120"); only wider ones become key-value rows, correctly labelled.
- SVG figures now embed in the paper like other pictures: Telegram cannot draw SVG itself, so they are converted to PNG on the way by the wsrv.nl image service (which sees the public figure address), with the original "open figure" link kept under each one. If that service is ever unreachable, the chapter retries without the converted picture and the link still works.

## 1.6.8 — 2026-12-25

- 📰 Read now sends the paper chapter by chapter: first the title, authors, abstract and table of contents, then each chapter as its own rich message (figures and tables inside their chapter), references last. A very long chapter continues in a follow-up message. The first message sounds, the chapters arrive silently.
- Fixed: read now could collapse to one ordinary abstract post when Telegram rejected a rich message (for example a part containing an SVG figure or a table). Now every chapter is checked before sending, retried in a plainer form if rejected, and only then sent as plain text — one bad part can no longer take the whole paper down with it. SVG figures are tappable links instead of embedded pictures.

## 1.6.7 — 2026-12-25

- 📰 Read now goes straight to rich reading again: tap it and the whole paper arrives as rich messages, no choice step. The 🌐 HTML file option is removed — anyone who wants HTML can open the paper's arXiv/Crossref link.
- Fixed: tables in rich reading showed only their caption — arXiv wraps tables in a figure element and the table body was skipped. Tables render now (including merged cells and math in cells); very wide ones become readable key-value rows instead of losing columns.
- Fixed: invisible soft hyphens from publisher markup showed as "?" inside words ("three?dimensional", "More?over"). They are cleaned now: "three-dimensional", "Moreover".

## 1.6.6 — 2026-12-25

- Hardened: 📰 Read now conversion is about 3× faster, and very large papers (over about 1.2 MB of full text, or with an extreme number of equations) now degrade gracefully to the abstract plus a full-text link, with a clear note — instead of risking the Cloudflare free plan's CPU limit and failing. Oversized downloads are refused before they are even read into memory. Normal papers, including long equation-heavy ones, still convert in full.

## 1.6.5 — 2026-12-25

- New: 👥 Allowed users. In /settings you can add up to 10 people (by their numeric Telegram ID — @userinfobot tells them theirs) who may use the paper buttons — 👍 👎 ➕ ⭐ bookmark, 📰 read now, in your channel too — and /saved (their own list), /recent, /stats, /version and /help. They cannot change topics or settings, run scans, update, back up, or add people; that stays yours alone, and everyone else still gets no reply at all. Bookmarks are per person now (yours are kept exactly as they were), and 10 people plus you stays comfortably inside the Cloudflare free plan.

## 1.6.4 — 2026-12-25

- Fixed: equations in the 🌐 HTML file looked like a mess of raw TeX. They are now embedded as real MathML from the paper itself, so the browser renders proper equations (fractions, roots, sub/superscripts) inline and centered on their own line. Papers already cached are fetched once more so their equations upgrade too.
- Channel buttons are owner-only, confirmed and locked in with tests: when papers go to a channel, subscribers see the 👍 👎 ➕ buttons, but only your taps do anything — anyone else tapping gets no reply and changes nothing, exactly as in your private chat.

## 1.6.3 — 2026-12-25

- 📰 Read now asks first: a short message identifies the paper and offers 📖 Read in Telegram (the whole paper as rich messages — a long paper is split across a few messages) or 🌐 HTML file (the whole paper as one .html document to keep and open in a browser, with a clickable table of contents). Either way it is fetched once and cached, so the second choice is instant too.
- Fixed: some figures were missing from read-now — arXiv embeds vector figures (SVG) differently from photos, and those were skipped. They are included now, with an "open figure" link under each in case Telegram does not show the SVG inline.
- Read-in-Telegram messages are packed closer to Telegram's size limit, so more papers fit in a single message.

## 1.6.2 — 2026-12-25

- 📰 Read now sends the whole paper, not just the abstract: when an open full text exists (arXiv HTML version, Europe PMC open access, or a publisher open copy), you get the complete paper inside Telegram — table of contents, every section, figures with captions, tables, equations and references, split across messages if long. When no open copy exists (paywalled journal papers), you get the abstract with all links, plus an open-access PDF link when one is known. The fetched paper is cached, so tapping 📰 again is instant.

## 1.6.1 — 2026-12-25

- New: every delivered paper now has a ➕ button beside 👍/👎. Tap it and two more buttons appear under that paper: ☆ Bookmark saves it to your list (/saved shows them, tap again to remove), and 📰 Read now sends that one paper as a single readable message with the full abstract. Reading is per paper now, when you choose it — so the end of a delivery is back to the histogram picture with its caption as the one sounding message, instead of the all-papers digest from 1.6.0.

## 1.6.0 — 2026-12-25

- New: every delivery now ends with a readable digest inside Telegram — all the run's papers on one page, grouped by journal/conference, with each abstract behind a tap-to-open section. The venue histogram picture still comes, silently, just before it; the digest is the one message that makes a sound. If Telegram rejects the new format, the plain report is sent instead.
- Fixed: some Crossref titles and journal names arrived with raw markup in them (like &amp; or <i>). They are cleaned before scoring and sending now, and arXiv titles/abstracts with "&" no longer show as "&amp;".
- Fixed: tapping 👍/👎 during a long delivery could be ignored because the button map was only saved at the end of the run. It is saved after each batch now, and a run crossing midnight UTC keeps its buttons working.
- Fixed: author names could come out as "undefined Lee" when a publisher record was missing a first name.

## 1.5.1 — 2026-12-25

- Fixed: the same arXiv paper could be sent twice when a new version (v2) appeared, or when it also turned up via Semantic Scholar. Papers are now recognised by their arXiv ID without the version number, and papers sent before this update are still recognised.
- Fixed: Crossref papers could be missed when the publisher only gave a month and year, or deposited the record late. Newness is now judged by when Crossref first received the paper, not its publication date (the date shown on the paper is unchanged).

## 1.5.0 — 2026-12-24

- New: every delivery now ends with a picture — a histogram of where this run's papers came from (which journals, conferences and arXiv categories repeat most). The caption shows the funnel: checked → matched your topics → delivered.
- New: /stats shows the same histogram combined over your last 30 runs, with totals and the delivered-by-source split. The chart is drawn inside your own bot; nothing is sent to any chart service.

## 1.4.6 — 2026-12-22

- Better publisher coverage: papers without an abstract in Crossref are no longer dropped. IEEE and Springer Nature do not deposit abstracts for much of their catalogue, so requiring one silently removed exactly those publishers (Wiley already deposited most of theirs). Such papers are judged on title and venue, and arrive with a "No abstract available from the publisher" note instead of an empty box.

## 1.4.5 — 2026-12-22

- The journal or conference a paper was published in now gets its own line (🏛) under the title, instead of hiding in the metadata line. For arXiv papers accepted but not yet published, the venue is read from the arXiv comment ("Accepted to …", "To appear in …"); for conference papers from Crossref, the event name is used when available.

## 1.4.4 — 2026-12-22

- Quieter deliveries: papers now arrive silently, without a sound or vibration for each one. Only the summary at the end makes a sound, so you get one notification per delivery.
- Fixed: a paper sent again after a Telegram slowdown lost its 👍/👎 buttons.

## 1.4.3 — 2026-12-22

- New: the bot tells you about a new version by itself, within about an hour of its release, instead of waiting for your next delivery. It checks once an hour between 08:00 and 22:00 your time, so it never messages you at night, and tells you once per version. Nothing changes until you tap Update now.

## 1.4.2 — 2026-12-22

- Fixed: scheduled scans could miss arXiv papers. When arXiv was slow or busy for a moment, those pages were given up and listed under "Problems". Now each one is tried again 3 minutes later, and once more after 8 minutes, before the bot gives up.
- When a source still fails, the report now says why in plain words, for example "timed out" or "rate-limited".

## 1.4.1 — 2026-12-20

- Fixed: the first scan could stop silently on the free plan — "Searching…" and then nothing. Cloudflare stops work started from a Telegram message 30 seconds after the reply, and a scan takes longer than that.
- Scans now run in small steps in the background and pick up where they left off. You always get a message at the end: the papers found, "no new papers matched your topics", or what went wrong.
- The bot now checks in every minute instead of every 30 minutes, so scans finish within a few minutes. With one-tap updates on, it changes this by itself after updating.
- A scan that gets stuck is stopped after 30 minutes and you're told why.
- Fixed: a paper containing the word "constructor" could make a scan fail.
- Faster and lighter searches: Crossref now returns only papers with abstracts, and only the fields the bot uses.

### Manual wrangler steps

- Only if one-tap updates are off: set the schedule to every minute — Cloudflare dashboard → your Worker → Settings → Trigger events → `* * * * *` (or `crons = ["* * * * *"]` in wrangler.toml). With one-tap updates the bot does this itself. Without it scans still finish, just more slowly.

## 1.4.0 — 2026-12-20

- New installer page: fill in your bot token, Telegram user ID and a Cloudflare token, and Paperboy is installed in your own Cloudflare account and connected to Telegram. No GitHub account, no terminal. It stores and logs nothing. (Prefer not to use it? The paste-it-yourself install still works.)
- First-run setup is now five short steps: updates, your topics, where papers go, schedule, and papers per delivery. The bot sends you a topics.txt to fill in, or start from a ready list (RF, Machine learning, Biomedical).
- Step 1 asks "Keep one-tap updates on?" — say no and the bot deletes its Cloudflare token and only tells you about new versions. You can change your mind any time in /settings → Updates.
- Schedule choices: every day, twice a day (the second delivery 12 hours later), or once a week on a weekday you pick, in your time zone.
- Choose at most 10, 20 or all papers per delivery.
- Run your own installer: paste installer/worker.js into a new Worker.
- Opening your Worker's address now runs the same setup as /setup.
- Your Telegram user ID is optional on the installer (recommended: it locks the bot to you at once). Without it you get a one-time "become the owner" link on the success page.
- Every update asks first and shows what's new. Before updating, the bot sends you a backup file; if it can't, it doesn't update.
- New /backup and Settings → Backup & restore: get a backup any time, and restore it by sending the file back.
- Undo update: after a one-tap update, go back to the previous version for 7 days. Your settings and topics aren't touched.

## 1.3.0 — 2026-12-20

- Install without a GitHub account: create a Hello World Worker on Cloudflare, paste update/worker.js, open its address and fill in a short form (bot token + Cloudflare token). The bot sets up its storage, secrets, code and schedule by itself.
- Bots installed that way update with one tap from day one, using the Cloudflare token saved at install.
- New optional last step in first-run setup: send a Cloudflare token for one-tap updates, or tap Skip.
- The Cloudflare key link now also asks for "Account Settings: Read", so the bot can find your account.
- The bot no longer needs Node.js compatibility mode, so its code can be pasted into any Worker.

## 1.2.0 — 2026-12-20

- Paper Sift is now Paperboy. Same bot, same settings and history; only the name changed.
- Updates without GitHub: choose how the bot updates in /settings → Updates. "Cloudflare key" (recommended): paste a key once, then every update is one tap. "GitHub" works as before. "Just tell me" (the default) only sends the notice and the manual steps.
- The bot now answers only its owner. Messages, commands and buttons from anyone else are ignored without a reply.
- Optional OWNER_ID: set it to your Telegram user ID to lock the bot to you with no claim step. /settings shows your ID.

### Manual wrangler steps
- Terminal installs only: the default Worker name in wrangler.toml is now "paperboy". Keep name = "papersift" in your own wrangler.toml so `git pull && npm run deploy` updates your existing bot instead of creating a new one.

## 1.1.0 — 2026-12-20

- Your own keywords now drive the search: put them under [include.keywords] in the topic file (/export, edit, send back). They are searched on every scan, and one mention in a title or abstract is enough.
- Every term in your topic list is now searched (long lists rotate over a few days), and newly added terms are searched on the very next scan.
- The exported topic file explains how to edit it, and short keyword-only files import fine.
- One-tap updates: /update (or Settings → Check for updates) installs new versions into your own GitHub copy, and Cloudflare redeploys the bot by itself.
- New /version command.

## 1.0.0 — 2026-12-20

- First public release: Deploy to Cloudflare button, /setup claim link, onboarding with field presets, delivery to this chat or a channel, daily time in your timezone.
