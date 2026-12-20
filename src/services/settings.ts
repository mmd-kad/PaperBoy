// Owner, field, delivery and schedule settings, stored in KV so they can be changed
// from Telegram without a redeploy. Everything here except the KV wrappers is pure
// so it can be unit tested directly.

import { FieldId } from "../../config/presets";

export const SETTINGS_KEY = "config:settings";
export const CLAIM_KEY = "setup:claim";
export const ORIGIN_KEY = "setup:origin";
export const SCHEDULE_GUARD_KEY = "schedule:last_local_date";
export const CLAIM_TTL_SECONDS = 3600;

export type DeliveryMode = "chat" | "channel";
export type UpdateMethod = "notify" | "cloudflare" | "github";

export interface Settings {
  /** Telegram user ID of the person who claimed the bot. */
  ownerId?: number;
  /** Which preset the taxonomy came from ("custom" after an import). */
  field?: FieldId;
  delivery?: DeliveryMode;
  /** Channel detected when the owner made the bot an admin there. */
  channelId?: number;
  channelTitle?: string;
  utcOffsetMinutes?: number;
  hour?: number;
  /** False until the owner has answered the first-run questions. */
  onboarded?: boolean;
  /** Set while the bot waits for a typed answer (e.g. "+3:30"). */
  awaiting?: "offset" | "github_token" | "cloudflare_token";
  /** How updates are installed: notify only (default), Cloudflare API key, or GitHub copy. */
  updateMethod?: UpdateMethod;
  /** The optional first-run "one-tap updates" step was answered (key sent or skipped). */
  updatesAsked?: boolean;
  updatedAt?: string;
}

/** 06:00 UTC unless the owner picks something else. */
export const DEFAULT_UTC_OFFSET_MINUTES = 0;
export const DEFAULT_HOUR = 6;

interface KVLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
}

export async function loadSettings(env: { PAPER_KV: KVLike }): Promise<Settings> {
  const raw = await env.PAPER_KV.get(SETTINGS_KEY);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export async function saveSettings(env: { PAPER_KV: KVLike }, settings: Settings): Promise<Settings> {
  const next = { ...settings, updatedAt: new Date().toISOString() };
  await env.PAPER_KV.put(SETTINGS_KEY, JSON.stringify(next));
  return next;
}

export async function updateSettings(env: { PAPER_KV: KVLike }, patch: Partial<Settings>): Promise<Settings> {
  const current = await loadSettings(env);
  const next: Settings = { ...current, ...patch };
  for (const key of Object.keys(patch) as Array<keyof Settings>) {
    if (patch[key] === undefined) delete next[key];
  }
  return saveSettings(env, next);
}

// ---------------------------------------------------------------------------
// Authorisation
// ---------------------------------------------------------------------------

/** Legacy allowlist from the AUTHORIZED_USER_IDS variable (comma-separated numeric IDs). */
export function parseAuthorizedUserIds(raw: string | undefined): number[] {
  return String(raw || "")
    .split(",")
    .map(s => s.trim())
    .filter(s => /^\d+$/.test(s))
    .map(Number);
}

export interface OwnerEnv {
  AUTHORIZED_USER_IDS?: string;
  OWNER_ID?: string;
}

/**
 * Optional OWNER_ID variable/secret: the owner's numeric Telegram user ID. Empty,
 * the "none" placeholder, or anything non-numeric means "not set".
 */
export function envOwnerId(env: { OWNER_ID?: string }): number | undefined {
  const raw = String(env.OWNER_ID ?? "").trim();
  if (!/^\d{1,16}$/.test(raw)) return undefined;
  const id = Number(raw);
  return Number.isSafeInteger(id) && id > 0 ? id : undefined;
}

/**
 * Operators. With OWNER_ID set: that ID (plus the legacy list) and nobody else, so
 * the bot stays locked to its owner even if storage is reset. Otherwise the owner
 * who claimed the bot (KV) plus the legacy list. Fails closed when all are empty.
 */
export function operatorIds(env: OwnerEnv, ownerId?: number): number[] {
  const ids = parseAuthorizedUserIds(env.AUTHORIZED_USER_IDS);
  const locked = envOwnerId(env);
  const owner = locked ?? ownerId;
  if (typeof owner === "number" && Number.isSafeInteger(owner) && owner > 0) {
    const at = ids.indexOf(owner);
    if (at !== -1) ids.splice(at, 1);
    ids.unshift(owner);
  }
  return ids;
}

export function hasOwner(env: OwnerEnv, settings: Settings): boolean {
  return operatorIds(env, settings.ownerId).length > 0;
}

// ---------------------------------------------------------------------------
// One-time claim code
// ---------------------------------------------------------------------------

export interface ClaimRecord {
  code: string;
  expiresAt: number;
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let result = 0;
  for (let i = 0; i < a.length; i++) result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return result === 0;
}

/** 24 URL-safe characters (144 bits). Fits Telegram's /start payload alphabet. */
export function randomClaimCode(): string {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Reuse an unexpired code (so refreshing /setup does not churn KV), else mint one. */
export async function getOrCreateClaimCode(env: { PAPER_KV: KVLike }, now: number = Date.now()): Promise<ClaimRecord> {
  const raw = await env.PAPER_KV.get(CLAIM_KEY);
  if (raw) {
    try {
      const record = JSON.parse(raw) as ClaimRecord;
      // Keep a few minutes of headroom so a freshly shown link does not expire mid-tap.
      if (record.code && record.expiresAt - now > 5 * 60 * 1000) return record;
    } catch {
      // fall through and replace it
    }
  }
  const record: ClaimRecord = { code: randomClaimCode(), expiresAt: now + CLAIM_TTL_SECONDS * 1000 };
  await env.PAPER_KV.put(CLAIM_KEY, JSON.stringify(record), { expirationTtl: CLAIM_TTL_SECONDS });
  return record;
}

export type ClaimResult =
  | { ok: true; settings: Settings }
  | { ok: false; reason: "already_owned" | "invalid" | "expired" };

/** /start claim_<code>: the first valid redemption becomes the owner; the code is then deleted. */
export async function redeemClaim(
  env: { PAPER_KV: KVLike; AUTHORIZED_USER_IDS?: string; OWNER_ID?: string },
  userId: number,
  code: string,
  now: number = Date.now()
): Promise<ClaimResult> {
  const settings = await loadSettings(env);
  if (hasOwner(env, settings)) return { ok: false, reason: "already_owned" };
  if (!Number.isSafeInteger(userId) || userId <= 0) return { ok: false, reason: "invalid" };

  const raw = await env.PAPER_KV.get(CLAIM_KEY);
  if (!raw) return { ok: false, reason: "invalid" };
  let record: ClaimRecord;
  try {
    record = JSON.parse(raw);
  } catch {
    return { ok: false, reason: "invalid" };
  }
  if (!record.code || !constantTimeEqual(String(code || ""), record.code)) return { ok: false, reason: "invalid" };
  if (record.expiresAt <= now) {
    await env.PAPER_KV.delete(CLAIM_KEY);
    return { ok: false, reason: "expired" };
  }

  await env.PAPER_KV.delete(CLAIM_KEY);
  const saved = await saveSettings(env, { ...settings, ownerId: userId, onboarded: false });
  return { ok: true, settings: saved };
}

// ---------------------------------------------------------------------------
// Delivery target
// ---------------------------------------------------------------------------

export interface DeliveryTarget {
  chatId: number | string;
  kind: DeliveryMode;
  /** Set when "channel" was chosen but no channel is known yet, so papers go to the chat. */
  fallback?: boolean;
}

function legacyChannel(env: { TELEGRAM_CHANNEL_ID?: string }): string | null {
  const value = String(env.TELEGRAM_CHANNEL_ID || "").trim();
  return /^-100\d+$/.test(value) || /^@\w{4,}$/.test(value) ? value : null;
}

/** The one place that decides where papers go. */
export function resolveDeliveryTarget(
  settings: Settings,
  env: { TELEGRAM_CHANNEL_ID?: string; AUTHORIZED_USER_IDS?: string; OWNER_ID?: string }
): DeliveryTarget | null {
  const ownerChat = operatorIds(env, settings.ownerId)[0];
  const channel = settings.channelId ?? legacyChannel(env);

  if (settings.delivery === "chat") {
    return ownerChat !== undefined ? { chatId: ownerChat, kind: "chat" } : null;
  }
  if (settings.delivery === "channel") {
    if (channel !== null && channel !== undefined) return { chatId: channel, kind: "channel" };
    return ownerChat !== undefined ? { chatId: ownerChat, kind: "chat", fallback: true } : null;
  }
  // Not chosen yet (legacy deployment): configured channel first, else the owner's chat.
  if (channel !== null && channel !== undefined) return { chatId: channel, kind: "channel" };
  return ownerChat !== undefined ? { chatId: ownerChat, kind: "chat" } : null;
}

// ---------------------------------------------------------------------------
// Channel auto-detection (my_chat_member updates)
// ---------------------------------------------------------------------------

export type ChannelEvent =
  | { action: "saved"; channelId: number; title: string; canPost: boolean }
  | { action: "removed"; channelId: number; title: string }
  | { action: "ignore"; reason: string };

export function decideChannelEvent(
  update: any,
  settings: Settings,
  env: OwnerEnv
): ChannelEvent {
  const chat = update?.chat;
  const status = update?.new_chat_member?.status;
  const fromId = update?.from?.id;
  if (!chat || chat.type !== "channel" || typeof chat.id !== "number") return { action: "ignore", reason: "not a channel" };
  const title = String(chat.title || "your channel");

  if ((status === "left" || status === "kicked") && settings.channelId === chat.id) {
    return { action: "removed", channelId: chat.id, title };
  }
  if (status !== "administrator") return { action: "ignore", reason: `status ${status}` };
  if (!operatorIds(env, settings.ownerId).includes(fromId)) return { action: "ignore", reason: "not added by the owner" };

  const canPost = update?.new_chat_member?.can_post_messages !== false;
  return { action: "saved", channelId: chat.id, title, canPost };
}

// ---------------------------------------------------------------------------
// Daily schedule
// ---------------------------------------------------------------------------

export const MIN_UTC_OFFSET = -12 * 60;
export const MAX_UTC_OFFSET = 14 * 60;

/** "+3:30", "-5", "UTC+4:30", "GMT-03:00", "+0530", "5.5" -> minutes, or null. */
export function parseUtcOffset(input: string): number | null {
  const text = String(input || "").trim().toUpperCase().replace(/^(UTC|GMT)\s*/, "");
  if (text === "" || text === "0" || text === "Z") return text === "" ? null : 0;
  let m = text.match(/^([+-]?)(\d{1,2})(?::?(\d{2}))?$/);
  let minutes: number;
  if (m) {
    minutes = Number(m[2]) * 60 + (m[3] ? Number(m[3]) : 0);
    if (m[3] && Number(m[3]) >= 60) return null;
    if (m[1] === "-") minutes = -minutes;
  } else {
    m = text.match(/^([+-]?)(\d{1,2})\.(\d+)$/);
    if (!m) return null;
    minutes = Math.round(Number(`${m[2]}.${m[3]}`) * 60);
    if (m[1] === "-") minutes = -minutes;
  }
  if (minutes < MIN_UTC_OFFSET || minutes > MAX_UTC_OFFSET || minutes % 15 !== 0) return null;
  return minutes;
}

export function formatUtcOffset(minutes: number): string {
  const sign = minutes < 0 ? "-" : "+";
  const abs = Math.abs(minutes);
  const h = Math.floor(abs / 60);
  const mm = abs % 60;
  return `UTC${sign}${h}${mm ? ":" + String(mm).padStart(2, "0") : ""}`;
}

export function scheduleOf(settings: Settings): { offset: number; hour: number } {
  const offset = typeof settings.utcOffsetMinutes === "number" ? settings.utcOffsetMinutes : DEFAULT_UTC_OFFSET_MINUTES;
  const hour = typeof settings.hour === "number" && settings.hour >= 0 && settings.hour <= 23 ? settings.hour : DEFAULT_HOUR;
  return { offset, hour };
}

export function localParts(nowMs: number, offsetMinutes: number): { date: string; hour: number; minute: number } {
  const local = new Date(nowMs + offsetMinutes * 60 * 1000);
  return { date: local.toISOString().slice(0, 10), hour: local.getUTCHours(), minute: local.getUTCMinutes() };
}

/**
 * The cron fires every 30 minutes. A run is due during the chosen local hour, once
 * per local date. Two ticks fall inside any hour, whatever the offset (including
 * half- and quarter-hour offsets), so a single missed tick does not skip a day.
 */
export function isDue(nowMs: number, settings: Settings, lastRunLocalDate: string | null): { due: boolean; localDate: string } {
  const { offset, hour } = scheduleOf(settings);
  const local = localParts(nowMs, offset);
  return { due: local.hour === hour && lastRunLocalDate !== local.date, localDate: local.date };
}

/** Cheap check used by the hourly tick: only touches the guard key when the hour matches. */
export function isDueHour(nowMs: number, settings: Settings): boolean {
  const { offset, hour } = scheduleOf(settings);
  return localParts(nowMs, offset).hour === hour;
}
