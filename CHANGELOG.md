# Changelog

Installed bots read the newest entry below: its bullets are shown in Telegram when
the owner is told an update is available. Keep them short and in plain English.
Bullets under a "### Manual wrangler steps" heading are shown as a manual step
(an update never changes your wrangler.toml).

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
