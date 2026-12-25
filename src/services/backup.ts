// Backups: everything the owner set up, as one JSON file sent to them in Telegram.
// Sent automatically before every update (the update waits until Telegram confirms the
// file arrived), on /backup, and from Settings → Backup & restore. Sending the file back
// restores it.
//
// What's in it: settings (delivery, schedule, papers per delivery, update method,
// allowed users), the
// topic list (with phrases learned from /review), the last review queue and the 👍/👎
// tally. What's never in it: tokens or keys (Telegram, Cloudflare, GitHub), the owner's
// Telegram ID, half-finished prompts, and transient data such as the 30-day
// "already sent" ledger, run logs and caches.
//
// Cost: 4 KV reads. A restore writes at most 4 keys.

import { VERSION } from "../version";
import { SETTINGS_KEY, Settings, loadSettings, saveSettings, sanitizeAllowedUserIds } from "./settings";
import { TAXONOMY_KEY } from "../../config/taxonomy";
import { REVIEW_KEY, FEEDBACK_AGG_KEY, RUN_LOG_TTL_DAYS } from "../../config/keywords";
import { parseTaxonomy, anchorTermCount } from "./taxonomy";

export const BACKUP_FORMAT = "paperboy-backup";
export const BACKUP_FORMAT_VERSION = 1;
/** A restore is staged here between "here's what I'd restore" and the Restore tap. */
export const BACKUP_PENDING_KEY = "backup:pending";
/** Above this the optional parts (review queue, then the tally) are left out. */
export const BACKUP_SOFT_LIMIT = 900_000;
/** Largest backup file accepted for a restore. */
export const RESTORE_MAX_BYTES = 1_000_000;

/** The only settings a backup carries — and the only ones a restore may set. */
const SETTING_FIELDS: Record<string, (v: unknown) => boolean> = {
  field: v => typeof v === "string" && /^[a-z_]{1,20}$/.test(v),
  delivery: v => v === "chat" || v === "channel",
  channelId: v => typeof v === "number" && Number.isSafeInteger(v),
  channelTitle: v => typeof v === "string" && v.length <= 256,
  utcOffsetMinutes: v => typeof v === "number" && Number.isInteger(v) && v >= -720 && v <= 840,
  hour: v => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 23,
  period: v => v === "daily" || v === "twice" || v === "weekly",
  weekday: v => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 6,
  maxPapers: v => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 100,
  updateMethod: v => v === "notify" || v === "cloudflare" || v === "github",
  topicsAsked: v => typeof v === "boolean",
  updatesAsked: v => typeof v === "boolean",
};

export function pickBackupSettings(s: Record<string, unknown>): Partial<Settings> {
  const out: Record<string, unknown> = {};
  for (const [k, ok] of Object.entries(SETTING_FIELDS)) {
    if (k in s && ok(s[k])) out[k] = s[k];
  }
  // Allowed users ride along (they are not secrets), but only as a clean,
  // de-duplicated, capped list of numeric IDs — a crafted file cannot
  // smuggle in owners, strings, or hundreds of users.
  if ("allowedUserIds" in s) out.allowedUserIds = sanitizeAllowedUserIds(s.allowedUserIds);
  return out as Partial<Settings>;
}

export interface Backup {
  format: typeof BACKUP_FORMAT;
  formatVersion: number;
  botVersion: string;
  createdAt: string;
  settings: Partial<Settings>;
  /** The topic list exactly as stored (the same text /export sends). */
  topics?: string;
  review?: unknown;
  feedback?: unknown;
}

interface KVRead {
  get(key: string): Promise<string | null>;
}

function parseJson(raw: string | null): unknown {
  if (!raw) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

/** Read the owner's data and build the backup (4 KV reads). */
export async function buildBackup(env: { PAPER_KV: KVRead }, now: Date = new Date()): Promise<Backup> {
  const [settingsRaw, topics, review, feedback] = await Promise.all([
    env.PAPER_KV.get(SETTINGS_KEY),
    env.PAPER_KV.get(TAXONOMY_KEY),
    env.PAPER_KV.get(REVIEW_KEY),
    env.PAPER_KV.get(FEEDBACK_AGG_KEY),
  ]);
  const settings = parseJson(settingsRaw);
  const backup: Backup = {
    format: BACKUP_FORMAT,
    formatVersion: BACKUP_FORMAT_VERSION,
    botVersion: VERSION,
    createdAt: now.toISOString(),
    settings: settings && typeof settings === "object" ? pickBackupSettings(settings as Record<string, unknown>) : {},
  };
  if (topics) backup.topics = topics;
  const r = parseJson(review);
  if (r !== undefined) backup.review = r;
  const f = parseJson(feedback);
  if (f !== undefined) backup.feedback = f;
  // Stay small: drop the optional parts first.
  if (JSON.stringify(backup).length > BACKUP_SOFT_LIMIT) delete backup.review;
  if (JSON.stringify(backup).length > BACKUP_SOFT_LIMIT) delete backup.feedback;
  return backup;
}

export function backupFileName(backup: Backup): string {
  return `paperboy-backup-${backup.botVersion}-${backup.createdAt.slice(0, 10)}.json`;
}

export function backupText(backup: Backup): string {
  return JSON.stringify(backup, null, 2);
}

export interface BackupSummary {
  botVersion: string;
  createdAt: string;
  settingsCount: number;
  topicTerms?: number;
  hasReview: boolean;
  hasFeedback: boolean;
}

export function summarizeBackup(b: Backup): BackupSummary {
  let topicTerms: number | undefined;
  if (typeof b.topics === "string") topicTerms = anchorTermCount(parseTaxonomy(b.topics));
  return {
    botVersion: b.botVersion,
    createdAt: b.createdAt,
    settingsCount: Object.keys(b.settings).length,
    topicTerms,
    hasReview: b.review !== undefined,
    hasFeedback: b.feedback !== undefined,
  };
}

export type ParsedBackup = { ok: true; backup: Backup } | { ok: false; reason: string };

/**
 * Validate a backup file sent back to the bot. Unknown fields are dropped, so a file
 * can never set a token, a key or the owner: only the fields listed above survive.
 */
export function parseBackup(text: string): ParsedBackup {
  if (text.length > RESTORE_MAX_BYTES) return { ok: false, reason: "The file is too large to be a Paperboy backup." };
  let raw: any;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, reason: "That file isn't valid JSON." };
  }
  if (!raw || typeof raw !== "object" || raw.format !== BACKUP_FORMAT) return { ok: false, reason: "That isn't a Paperboy backup file." };
  if (typeof raw.formatVersion !== "number" || raw.formatVersion > BACKUP_FORMAT_VERSION) {
    return { ok: false, reason: "This backup was made by a newer Paperboy. Update the bot first (/update), then send it again." };
  }
  const backup: Backup = {
    format: BACKUP_FORMAT,
    formatVersion: raw.formatVersion,
    botVersion: typeof raw.botVersion === "string" ? raw.botVersion.slice(0, 20) : "?",
    createdAt: typeof raw.createdAt === "string" ? raw.createdAt.slice(0, 40) : "",
    settings: raw.settings && typeof raw.settings === "object" ? pickBackupSettings(raw.settings) : {},
  };
  if (typeof raw.topics === "string" && raw.topics.trim()) {
    if (Object.keys(parseTaxonomy(raw.topics).sections).length === 0) return { ok: false, reason: "The topic list in this backup is damaged." };
    backup.topics = raw.topics;
  }
  if (raw.review && typeof raw.review === "object") backup.review = raw.review;
  if (raw.feedback && typeof raw.feedback === "object") backup.feedback = raw.feedback;
  return { ok: true, backup };
}

interface KVWrite extends KVRead {
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
}

/**
 * Apply a validated backup. The owner, half-finished prompts and every connection
 * (keys/tokens) stay as they are now. A restored "one tap" update method only applies
 * when that connection exists right now (`connected`); otherwise the current method stays.
 */
export async function restoreBackup(
  env: { PAPER_KV: KVWrite },
  backup: Backup,
  connected: { cloudflare: boolean; github: boolean }
): Promise<void> {
  const current = await loadSettings(env);
  const patch = { ...backup.settings };
  if (patch.allowedUserIds) {
    patch.allowedUserIds = sanitizeAllowedUserIds(patch.allowedUserIds,
      typeof current.ownerId === "number" ? [current.ownerId] : []);
  }
  if (patch.updateMethod === "cloudflare" && !connected.cloudflare) delete patch.updateMethod;
  if (patch.updateMethod === "github" && !connected.github) delete patch.updateMethod;
  await saveSettings(env, { ...current, ...patch, ownerId: current.ownerId, awaiting: undefined, onboarded: current.onboarded === false ? true : current.onboarded });
  if (typeof backup.topics === "string") await env.PAPER_KV.put(TAXONOMY_KEY, backup.topics);
  if (backup.review !== undefined) await env.PAPER_KV.put(REVIEW_KEY, JSON.stringify(backup.review), { expirationTtl: 86400 * 7 });
  if (backup.feedback !== undefined) {
    await env.PAPER_KV.put(FEEDBACK_AGG_KEY, JSON.stringify(backup.feedback), { expirationTtl: 86400 * RUN_LOG_TTL_DAYS });
  }
}
