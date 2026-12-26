// What connects a bot to Telegram: the command menu, the update types, and the
// marker /setup keeps in KV once the webhook is right. Shared by the bot itself
// (/setup, setMyCommands) and the installer Worker (installer/), so both register
// the bot exactly the same way. Keep this file free of heavy imports.

export interface BotCommand {
  command: string;
  description: string;
}

export const BOT_COMMANDS: BotCommand[] = [
  { command: "scan", description: "Run a scan now — fetch and deliver new papers immediately" },
  { command: "settings", description: "Topics, delivery, schedule, updates" },
  { command: "review", description: "Review cards for papers scored 3.0–5.0 (👍 sends, 👎 keeps out)" },
  { command: "report", description: "Run history for the last N days (default 14)" },
  { command: "feedback", description: "👍/👎 tallies collected from the buttons" },
  { command: "topics", description: "Show the relevance taxonomy (optionally one section)" },
  { command: "add", description: "Add a term: /add <section> <term>" },
  { command: "remove", description: "Remove a term: /remove <section> <term>" },
  { command: "config", description: "Section sizes and when the taxonomy was last edited" },
  { command: "reset", description: "Restore the default taxonomy (/reset confirm)" },
  { command: "export", description: "Send the taxonomy as a .txt file" },
  { command: "import", description: "Send a .txt taxonomy file to replace the current one" },
  { command: "recent", description: "Re-post papers from last run (default 5, max 10)" },
  { command: "stats", description: "Venue histogram and totals for the last 30 runs" },
  { command: "saved", description: "⭐ Bookmarked papers (tap ➕ under a paper to save it)" },
  { command: "bib", description: "📚 Export bookmarked papers as a BibTeX (.bib) file" },
  { command: "status", description: "Show last run status and statistics" },
  { command: "update", description: "Check for a new Paperboy version and update in one tap" },
  { command: "version", description: "Show the running version" },
  { command: "backup", description: "Get a backup of your settings and topics (send it back to restore)" },
  { command: "help", description: "Show available commands" },
];

export const WEBHOOK_MARKER_KEY = "setup:webhook";
export const ALLOWED_UPDATES = ["message", "callback_query", "my_chat_member"];

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, "0")).join("");
}

/** Remembered in KV after a successful setWebhook, so /setup can skip it next time. */
export async function webhookMarker(webhookUrl: string, secret: string): Promise<string> {
  return (await sha256Hex(`${webhookUrl}|${secret}|${ALLOWED_UPDATES.join(",")}`)).slice(0, 32);
}
