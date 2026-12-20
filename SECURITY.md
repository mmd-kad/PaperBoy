# Security policy

## Reporting a vulnerability

Please **do not open a public issue** for security problems. Use GitHub's
[private vulnerability reporting](../../security/advisories/new) on this repository instead.
You will get a reply as soon as possible.

## Keeping your own deployment safe

- Never commit `wrangler.toml`, `.dev.vars` or any `.env` file. They are git-ignored by default.
- Set `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET` and `RUN_TOKEN` with
  `npx wrangler secret put`. Use random values of at least 16 characters
  (for example `openssl rand -hex 32`).
- Protected routes (`/webhook`, `/fetch`, `/run-cron`, `/setup-commands`) fail closed: if their
  secret is missing they reject every request.
- Keep `AUTHORIZED_USER_IDS` to the people who should operate the bot. An empty list means
  nobody can.
- If a secret ever leaks, rotate it with `wrangler secret put` and re-run `setWebhook` with the
  new webhook secret.
