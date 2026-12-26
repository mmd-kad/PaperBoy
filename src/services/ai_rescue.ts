// AI rescue layer (v1.7.2) — Workers AI embeddings with hard safeguards.
//
// Safety contract, in order:
//  1. The keyword/taxonomy system is unchanged and primary. Papers it accepts
//     are delivered exactly as before; this layer never sees them, never
//     demotes anything, and never auto-delivers. It can only ADD candidates
//     the keyword system rejected into /review, where the owner decides.
//  2. The TF-IDF semantic layer (semantic.ts) stays as the middle layer and
//     needs no service at all.
//  3. The embedding model is not hardcoded: a chain lives in KV (ai:config),
//     seeded from the defaults below and adoptable from version.json's
//     optional aiModels field during the normal update check — so if
//     Cloudflare renames or removes a model, a new model list reaches every
//     installed bot without a code update. On a model error the next model
//     in the chain is tried; if all fail, a circuit breaker (ai:health)
//     pauses the AI layer for 24 h and keyword + TF-IDF carry on alone.
//     The owner is told once; /stats always shows the state.
//  4. The AI binding is optional. No binding (manual updaters, notify-only
//     users) = AI layer off, everything else identical.
//  5. Quota guard: at most AI_DAILY_PAPER_CAP rejected papers are embedded
//     per UTC day, batched, and only papers the keyword system did not
//     already accept. Taxonomy profiles are embedded from the owner's own
//     taxonomy sections and cached by taxonomy hash in KV.

import type { Taxonomy } from "./taxonomy";
import type { ScoredPaper } from "./relevance";

export const AI_CONFIG_KEY = "ai:config";
export const AI_HEALTH_KEY = "ai:health";
export const AI_PROFILES_KEY = "ai:profiles";

/** Seed chain; version.json aiModels can replace it on installed bots. */
export const DEFAULT_AI_MODELS = [
  "@cf/baai/bge-m3",
  "@cf/baai/bge-base-en-v1.5",
  "@cf/baai/bge-small-en-v1.5",
];
/** Cosine at/above this against an anchor/keyword topic rescues to /review. */
export const AI_RESCUE_MIN = 0.55;
/** Weak-anchor topics need a stronger match (no field-context check here). */
export const AI_RESCUE_WEAK_MIN = 0.62;
/** Max rejected papers embedded per UTC day (free tier is far above this). */
export const AI_DAILY_PAPER_CAP = 300;
export const AI_BREAKER_COOLDOWN_MS = 24 * 3600 * 1000;
const EMBED_BATCH = 25;
const MODEL_RE = /^@cf\/[A-Za-z0-9_.\/-]{1,80}$/;

export interface AiBinding {
  run(model: string, input: { text: string[] }): Promise<any>;
}

export interface AiConfig {
  models: string[];
  enabled: boolean;
}

export interface AiHealth {
  /** Model that last embedded successfully. */
  model?: string;
  /** Circuit breaker: AI layer paused until this epoch ms. */
  breakerUntil?: number;
  /** Owner already told about the current breaker episode. */
  notified?: boolean;
  rescuesOffered: number;
  rescuesAccepted: number;
  /** UTC day (YYYY-MM-DD) the quota counter belongs to. */
  day?: string;
  embeddedToday: number;
  lastError?: string;
}

type KVish = {
  get(k: string): Promise<string | null>;
  put(k: string, v: string, o?: any): Promise<void>;
  delete(k: string): Promise<void>;
};
export type AiEnv = { PAPER_KV: KVish; AI?: AiBinding };

export function sanitizeAiModels(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const m of raw) {
    if (typeof m === "string" && MODEL_RE.test(m.trim()) && !out.includes(m.trim())) out.push(m.trim());
    if (out.length >= 5) break;
  }
  return out;
}

export async function loadAiConfig(env: AiEnv): Promise<AiConfig> {
  try {
    const raw = await env.PAPER_KV.get(AI_CONFIG_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      const models = sanitizeAiModels(p?.models);
      return { models: models.length ? models : [...DEFAULT_AI_MODELS], enabled: p?.enabled !== false };
    }
  } catch { /* fall through to defaults */ }
  return { models: [...DEFAULT_AI_MODELS], enabled: true };
}

export async function loadAiHealth(env: AiEnv): Promise<AiHealth> {
  const empty: AiHealth = { rescuesOffered: 0, rescuesAccepted: 0, embeddedToday: 0 };
  try {
    const raw = await env.PAPER_KV.get(AI_HEALTH_KEY);
    if (!raw) return empty;
    const p = JSON.parse(raw);
    return {
      model: typeof p?.model === "string" ? p.model : undefined,
      breakerUntil: Number(p?.breakerUntil) || undefined,
      notified: p?.notified === true,
      rescuesOffered: Number(p?.rescuesOffered) || 0,
      rescuesAccepted: Number(p?.rescuesAccepted) || 0,
      day: typeof p?.day === "string" ? p.day : undefined,
      embeddedToday: Number(p?.embeddedToday) || 0,
      lastError: typeof p?.lastError === "string" ? p.lastError : undefined,
    };
  } catch {
    return empty;
  }
}

async function saveAiHealth(env: AiEnv, health: AiHealth): Promise<void> {
  await env.PAPER_KV.put(AI_HEALTH_KEY, JSON.stringify(health));
}

/**
 * Adopt a model chain published in version.json. A changed list also clears
 * the circuit breaker: a removed model is exactly what a new list fixes.
 * Returns true when the stored config changed.
 */
export async function adoptAiModels(env: AiEnv, rawModels: unknown): Promise<boolean> {
  const models = sanitizeAiModels(rawModels);
  if (!models.length) return false;
  const current = await loadAiConfig(env);
  if (JSON.stringify(current.models) === JSON.stringify(models)) return false;
  await env.PAPER_KV.put(AI_CONFIG_KEY, JSON.stringify({ models, enabled: current.enabled }));
  const health = await loadAiHealth(env);
  if (health.breakerUntil || health.notified) {
    health.breakerUntil = undefined;
    health.notified = false;
    await saveAiHealth(env, health);
  }
  return true;
}

/** One /stats line: on / paused / off, model in use, rescue counts. */
export async function aiStatusLine(env: AiEnv, now: number = Date.now()): Promise<string> {
  const health = await loadAiHealth(env);
  const counts = `rescues offered ${health.rescuesOffered}, accepted ${health.rescuesAccepted}`;
  if (!env.AI) return `\n🤖 AI rescue: off (no Workers AI binding) · ${counts}`;
  const config = await loadAiConfig(env);
  if (!config.enabled) return `\n🤖 AI rescue: off (disabled) · ${counts}`;
  if (health.breakerUntil && health.breakerUntil > now) {
    const until = new Date(health.breakerUntil).toISOString().slice(0, 16).replace("T", " ");
    return `\n🤖 AI rescue: paused until ${until} UTC (model problem) — keyword system unaffected · ${counts}`;
  }
  const model = health.model || config.models[0];
  return `\n🤖 AI rescue: on (${model}) · ${counts}`;
}

/** Owner approved an AI-rescued review card: count it (best-effort). */
export async function recordAiRescueAccepted(env: AiEnv): Promise<void> {
  const health = await loadAiHealth(env);
  health.rescuesAccepted++;
  await saveAiHealth(env, health);
}

// ------------------------------------------------------------- profiles

export interface AiProfile {
  name: string;
  role: string;
  text: string;
}

const PROFILE_ROLES = new Set(["anchor", "keyword", "weak_anchor"]);

/** Profile documents from the owner's own taxonomy sections. */
export function aiProfiles(taxonomy: Taxonomy): AiProfile[] {
  const out: AiProfile[] = [];
  for (const section of Object.values(taxonomy.sections)) {
    if (!PROFILE_ROLES.has(section.role) || section.terms.length === 0) continue;
    const label = section.name.replace(/^include\./, "").replace(/_/g, " ");
    const text = (label + ": " + section.terms.slice(0, 80).join(", ")).slice(0, 2000);
    out.push({ name: section.name, role: section.role, text });
  }
  return out;
}

/** Stable hash of the profile texts: any taxonomy edit changes it. */
export function taxonomyProfileHash(profiles: AiProfile[]): string {
  let h = 5381;
  const s = profiles.map(p => p.name + "|" + p.role + "|" + p.text).join("\n");
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

interface CachedProfiles {
  hash: string;
  model: string;
  vectors: Array<{ name: string; role: string; vec: number[] }>;
}

async function loadCachedProfiles(env: AiEnv, hash: string): Promise<CachedProfiles | null> {
  try {
    const raw = await env.PAPER_KV.get(AI_PROFILES_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw);
    if (p?.hash !== hash || typeof p?.model !== "string" || !Array.isArray(p?.vectors)) return null;
    return p as CachedProfiles;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------- embedding

function extractVectors(res: any, expected: number): number[][] | null {
  const data = res?.data ?? res?.result?.data;
  if (!Array.isArray(data) || data.length !== expected) return null;
  const vecs: number[][] = [];
  for (const row of data) {
    if (!Array.isArray(row) || row.length === 0 || row.some(v => typeof v !== "number" || !Number.isFinite(v))) return null;
    vecs.push(row);
  }
  const dim = vecs[0].length;
  if (vecs.some(v => v.length !== dim)) return null;
  return vecs;
}

/** Embed all texts with ONE model, batched. Throws on any failure. */
async function embedWithModel(ai: AiBinding, model: string, texts: string[]): Promise<number[][]> {
  const out: number[][] = [];
  for (let i = 0; i < texts.length; i += EMBED_BATCH) {
    const batch = texts.slice(i, i + EMBED_BATCH);
    const res = await ai.run(model, { text: batch });
    const vecs = extractVectors(res, batch.length);
    if (!vecs) throw new Error(`model ${model} returned no usable embeddings`);
    out.push(...vecs);
  }
  return out;
}

/** Try each model in the chain until one embeds everything. */
async function embedWithChain(
  ai: AiBinding,
  models: string[],
  texts: string[]
): Promise<{ vectors: number[][]; model: string } | { error: string }> {
  let lastError = "no models configured";
  for (const model of models) {
    try {
      return { vectors: await embedWithModel(ai, model, texts), model };
    } catch (e) {
      // Removed/renamed model, quota, transient outage — the response is the
      // same: try the next model, and let the breaker handle total failure.
      lastError = String((e as any)?.message || e).slice(0, 200);
    }
  }
  return { error: lastError };
}

export function cosine(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

// ------------------------------------------------------------- rescue

/** Only keyword-rejected papers, and never ones a hard exclusion killed. */
export function isAiRescueCandidate(p: ScoredPaper): boolean {
  if (p.decision !== "reject") return false;
  const reason = p.reason || "";
  if (reason.startsWith("hard negative") || reason.startsWith("excluded title")) return false;
  return !!(p.title || p.abstract);
}

export interface AiRescueResult {
  /** Candidates promoted reject -> review (new objects; inputs untouched). */
  rescued: ScoredPaper[];
  /** Breaker opened on this call and the owner has not been told yet. */
  breakerJustOpened: boolean;
  /** Why nothing happened, for logs: off/paused/quota/error/ok. */
  state: "off" | "paused" | "quota" | "error" | "ok";
}

/**
 * The whole AI layer. Any failure returns zero rescues and leaves the
 * keyword system's decisions exactly as they were.
 */
export async function aiRescue(
  env: AiEnv,
  taxonomy: Taxonomy,
  candidates: ScoredPaper[],
  now: number = Date.now()
): Promise<AiRescueResult> {
  const none = (state: AiRescueResult["state"]): AiRescueResult => ({ rescued: [], breakerJustOpened: false, state });
  if (!env.AI || candidates.length === 0) return none("off");
  const config = await loadAiConfig(env);
  if (!config.enabled || config.models.length === 0) return none("off");
  const health = await loadAiHealth(env);
  if (health.breakerUntil && health.breakerUntil > now) return none("paused");

  const profiles = aiProfiles(taxonomy);
  if (profiles.length === 0) return none("off");

  // Quota guard: cap papers embedded per UTC day.
  const today = new Date(now).toISOString().slice(0, 10);
  if (health.day !== today) {
    health.day = today;
    health.embeddedToday = 0;
  }
  const room = AI_DAILY_PAPER_CAP - health.embeddedToday;
  if (room <= 0) return none("quota");
  const batch = candidates.slice(0, room);
  health.embeddedToday += batch.length;

  const paperTexts = batch.map(p => (p.title + "\n" + (p.abstract || "")).slice(0, 2000));
  const hash = taxonomyProfileHash(profiles);
  const cached = await loadCachedProfiles(env, hash);

  let profileVecs: Array<{ name: string; role: string; vec: number[] }>;
  let paperVecs: number[][];
  let usedModel: string;

  if (cached) {
    // Prefer the cached profiles' model so vectors stay comparable; if it is
    // gone, the chain falls through and profiles are re-embedded below.
    const chain = [cached.model, ...config.models.filter(m => m !== cached.model)];
    const got = await embedWithChain(env.AI, chain, paperTexts);
    if ("error" in got) return openBreaker(env, health, got.error, now);
    paperVecs = got.vectors;
    usedModel = got.model;
    if (usedModel === cached.model) {
      profileVecs = cached.vectors;
    } else {
      try {
        const vecs = await embedWithModel(env.AI, usedModel, profiles.map(p => p.text));
        profileVecs = profiles.map((p, i) => ({ name: p.name, role: p.role, vec: vecs[i] }));
        await env.PAPER_KV.put(AI_PROFILES_KEY, JSON.stringify({ hash, model: usedModel, vectors: profileVecs }));
      } catch (e) {
        return openBreaker(env, health, String((e as any)?.message || e).slice(0, 200), now);
      }
    }
  } else {
    const got = await embedWithChain(env.AI, config.models, [...profiles.map(p => p.text), ...paperTexts]);
    if ("error" in got) return openBreaker(env, health, got.error, now);
    usedModel = got.model;
    profileVecs = profiles.map((p, i) => ({ name: p.name, role: p.role, vec: got.vectors[i] }));
    paperVecs = got.vectors.slice(profiles.length);
    await env.PAPER_KV.put(AI_PROFILES_KEY, JSON.stringify({ hash, model: usedModel, vectors: profileVecs }));
  }

  const rescued: ScoredPaper[] = [];
  batch.forEach((paper, i) => {
    let best = 0;
    let bestProfile: { name: string; role: string } | null = null;
    for (const profile of profileVecs) {
      const sim = cosine(paperVecs[i], profile.vec);
      if (sim > best) {
        best = sim;
        bestProfile = profile;
      }
    }
    if (!bestProfile) return;
    const threshold = bestProfile.role === "weak_anchor" ? AI_RESCUE_WEAK_MIN : AI_RESCUE_MIN;
    if (best < threshold) return;
    const topic = bestProfile.name.replace(/^include\./, "");
    rescued.push({
      ...paper,
      // Review tier only, capped below accept: AI can never auto-deliver.
      score: Math.min(Math.max(paper.score ?? 0, 3), 4.9),
      decision: "review",
      reason: `AI rescue: similar to ${topic} (${best.toFixed(2)}) — keyword system didn't match, needs your OK`,
      aiScore: Math.round(best * 1000) / 1000,
      aiTopic: bestProfile.name,
    });
  });

  health.model = usedModel;
  health.breakerUntil = undefined;
  health.notified = false;
  health.lastError = undefined;
  health.rescuesOffered += rescued.length;
  await saveAiHealth(env, health);
  return { rescued, breakerJustOpened: false, state: "ok" };
}

async function openBreaker(
  env: AiEnv,
  health: AiHealth,
  error: string,
  now: number
): Promise<AiRescueResult> {
  const wasOpen = !!(health.breakerUntil && health.breakerUntil > now);
  health.breakerUntil = now + AI_BREAKER_COOLDOWN_MS;
  health.lastError = error;
  const breakerJustOpened = !wasOpen && !health.notified;
  if (breakerJustOpened) health.notified = true;
  await saveAiHealth(env, health);
  return { rescued: [], breakerJustOpened, state: "error" };
}
