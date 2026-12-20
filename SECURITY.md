# Security policy

## Reporting a vulnerability

Please **do not open a public issue** for security problems. Use GitHub's
[private vulnerability reporting](../../security/advisories/new) on this repository instead.
You will get a reply as soon as possible.

## Keeping your own deployment safe

- Never commit `.dev.vars` or any `.env` file (they are git-ignored). `wrangler.toml` is
  committed on purpose and must stay free of secrets and account IDs.
- `TELEGRAM_BOT_TOKEN` is the only required secret. Set it through the installer, the setup
  form, the Cloudflare dashboard, or `npx wrangler secret put`.
- **Installer.** A separate, stateless Worker (`installer/`) with no storage, no secrets of its
  own and Workers Logs off; it logs nothing. Tokens arrive only in the POST body (never a URL),
  are never echoed back, and are sent only to Telegram, `api.cloudflare.com` and, for the
  sha256-pinned download, `raw.githubusercontent.com`. Same-origin POSTs only, a strict CSP, and
  a per-IP attempt limit (10 per 10 minutes, in memory per instance). A Cloudflare token only
  works on its own account, so the installer cannot touch anyone else's account; it refuses to
  overwrite a Worker that is not a Paperboy bot. The token it installs (*Workers Scripts: Edit*,
  *Workers KV Storage: Edit*, *Account Settings: Read*) is kept as the encrypted Worker secret
  `CF_API_TOKEN` in the owner's account; saying no to one-tap updates (or **Disconnect
  Cloudflare**) deletes that secret, and the token can be revoked in Cloudflare → My Profile →
  API Tokens. Host your own copy from `installer/worker.js` if you prefer not to trust one.
- **Setup form (paste-it-yourself install).** While the Worker has no `TELEGRAM_BOT_TOKEN`, `/` and `/setup`
  show a form for the bot token, a Cloudflare API token and an optional `OWNER_ID`; every other
  route answers 503 and the cron does nothing. The form takes same-origin POSTs only, tokens go in
  the request body (never a URL), are never echoed or logged, and are sent only to Telegram and
  `api.cloudflare.com`. Attempts are limited to 8 per 10 minutes per IP, in memory per Worker
  instance (a best-effort limit). Once the bot token exists the form is never shown again and
  `POST /setup` returns 403. A stranger who finds the brand-new address first can only use a token
  from *their* account, which can't see or change your Worker; still, submit the form right after
  pasting the code. The install token is kept the same way as with the installer.
- The webhook secret is derived from the bot token (HMAC-SHA256) unless you set
  `TELEGRAM_WEBHOOK_SECRET` (≥ 16 random characters). `/webhook` rejects every request when
  neither a token nor a secret is available.
- `/fetch`, `/run-cron` and `/setup-commands` need `RUN_TOKEN` (≥ 16 random characters) and
  are off when it is unset.
- `/setup` (and `/`) is public by design: it only points the bot at the same Worker and, until
  the bot has an owner, shows a single-use claim link that expires after about an hour. Bots
  installed with the installer always have `OWNER_ID` set, so no claim link is shown. Otherwise
  **claim the bot right after deploying**; whoever redeems the link first becomes the owner. If someone
  else got there first, delete the `config:settings` key in your KV namespace and claim again.
- Only the owner (plus any IDs in the optional `AUTHORIZED_USER_IDS`) can use commands and
  buttons, and only the owner can connect a channel. Everyone else gets no reply at all, and
  group chats are ignored. Set the optional `OWNER_ID` secret (your Telegram numeric user ID) to
  lock the bot to you without a claim step; it also survives a KV reset.
- Updates are optional and use one of two keys, only if you choose that method in
  `/settings` → Updates. For both, the bot deletes the pasted message at once, stores the key only
  in your KV, never logs, echoes or exports it, and refuses any download that fails its sha256
  check.
  - **Cloudflare key**: an API token with only *Workers Scripts: Edit* and *Account Settings:
    Read* (`secret:cloudflare_connection`; the installer token also has *Workers KV Storage:
    Edit* and lives in the `CF_API_TOKEN` secret). It can replace the code of the Workers in your
    account, so treat it like a password; give it an expiry. Revoke it in Cloudflare → My Profile →
    API Tokens, or with **Disconnect Cloudflare** in `/settings`, which also deletes the secret.
    The upload keeps every
    existing binding (KV, secrets, variables) by reference, so secret values are never sent.
  - **GitHub token** (developers): fine-grained, limited to your Paperboy repository, with
    *Contents: read and write* and an expiry (`secret:github_connection`). **Disconnect GitHub**
    in `/settings` removes it. GitHub updates never write `wrangler.toml`, `.dev.vars*`,
    `.github/` or `test/`, and only delete files an earlier release added.
- Updates are never applied without the owner tapping **Update now**. Before every update the
  bot sends the owner a backup file and only continues once Telegram confirms it arrived (if
  it can't, nothing is updated unless the owner taps *Update without backup*). Backups contain
  settings, the topic list, the review queue and the 👍/👎 tally; never tokens, keys, the owner's
  ID or the sent-ledger. A restore accepts only those known fields (anything else in the file is
  ignored), keeps the current owner and connections, and asks before writing.
- **Undo update** (Cloudflare key) redeploys the Worker version that was live before the
  update (`POST …/workers/scripts/{name}/deployments`, 100%), recorded right before the upload
  and kept for 7 days. It doesn't touch storage; Cloudflare refuses it if a secret changed since.
- Installer without a Telegram ID: it writes a single-use claim code (about an hour) into the new
  bot's storage and shows the claim link once, on the success page. Whoever opens it first
  becomes the owner, so the page says to open it at once; entering the ID avoids this entirely.
- If the bot token leaks, revoke it in @BotFather (`/revoke`), update `TELEGRAM_BOT_TOKEN`,
  and open `/setup` again so the webhook uses the new derived secret.
