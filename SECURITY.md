# Security policy

## Reporting a vulnerability

Please **do not open a public issue** for security problems. Use GitHub's
[private vulnerability reporting](../../security/advisories/new) on this repository instead.
You will get a reply as soon as possible.

## Keeping your own deployment safe

- Never commit `.dev.vars` or any `.env` file (they are git-ignored). `wrangler.toml` is
  committed on purpose and must stay free of secrets and account IDs.
- `TELEGRAM_BOT_TOKEN` is the only required secret. Set it through the Deploy button prompt,
  the Cloudflare dashboard, or `npx wrangler secret put`.
- The webhook secret is derived from the bot token (HMAC-SHA256) unless you set
  `TELEGRAM_WEBHOOK_SECRET` (≥ 16 random characters). `/webhook` rejects every request when
  neither a token nor a secret is available.
- `/fetch`, `/run-cron` and `/setup-commands` need `RUN_TOKEN` (≥ 16 random characters) and
  are off when it is unset.
- `/setup` is public by design: it only points the bot at the same Worker and, until the bot
  has an owner, shows a single-use claim link that expires after about an hour. **Claim the
  bot right after deploying**; whoever redeems the link first becomes the owner. If someone
  else got there first, delete the `config:settings` key in your KV namespace and claim again.
- Only the owner (plus any IDs in the optional `AUTHORIZED_USER_IDS`) can use commands and
  buttons, and only the owner can connect a channel.
- If the bot token leaks, revoke it in @BotFather (`/revoke`), update `TELEGRAM_BOT_TOKEN`,
  and open `/setup` again so the webhook uses the new derived secret.
