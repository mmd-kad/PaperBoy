import { describe, it, expect } from "vitest";
import {
  deriveWebhookSecret,
  expectedWebhookSecret,
  verifyWebhookRequest,
} from "../src/utils/helpers";
import {
  CLAIM_KEY,
  SETTINGS_KEY,
  loadSettings,
  saveSettings,
  updateSettings,
  getOrCreateClaimCode,
  redeemClaim,
  randomClaimCode,
  hasOwner,
  resolveDeliveryTarget,
  decideChannelEvent,
  parseUtcOffset,
  formatUtcOffset,
  isDue,
  isDueHour,
} from "../src/services/settings";
import { isAuthorizedUser } from "../src/handlers/telegram";
import { nextOnboardingStep, stepNumber } from "../src/handlers/settings_ui";
import { fakeEnv, FAKE_TOKEN } from "./fakes";

const H = "X-Telegram-Bot-Api-Secret-Token";
const req = (headers: Record<string, string> = {}) =>
  new Request("https://example.test/webhook", { method: "POST", headers });

describe("derived webhook secret", () => {
  it("is 64 hex chars, inside Telegram's allowed alphabet", async () => {
    const s = await deriveWebhookSecret(FAKE_TOKEN);
    expect(s).toMatch(/^[0-9a-f]{64}$/);
    expect(s).toMatch(/^[A-Za-z0-9_-]{1,256}$/);
  });
  it("is deterministic and depends on the token", async () => {
    expect(await deriveWebhookSecret(FAKE_TOKEN)).toBe(await deriveWebhookSecret(FAKE_TOKEN));
    expect(await deriveWebhookSecret(FAKE_TOKEN)).not.toBe(await deriveWebhookSecret("654321:TEST"));
    expect(await deriveWebhookSecret(FAKE_TOKEN)).not.toContain(FAKE_TOKEN);
  });
  it("an explicit TELEGRAM_WEBHOOK_SECRET (16+ chars) wins over the derived one", async () => {
    const explicit = "x".repeat(32);
    expect(await expectedWebhookSecret({ TELEGRAM_BOT_TOKEN: FAKE_TOKEN, TELEGRAM_WEBHOOK_SECRET: explicit })).toBe(explicit);
    expect(await expectedWebhookSecret({ TELEGRAM_BOT_TOKEN: FAKE_TOKEN, TELEGRAM_WEBHOOK_SECRET: "short" }))
      .toBe(await deriveWebhookSecret(FAKE_TOKEN));
  });
});

describe("webhook verification fails closed", () => {
  it("rejects everything with no token and no secret", async () => {
    expect(await verifyWebhookRequest(req(), {})).toBe(false);
    expect(await verifyWebhookRequest(req({ [H]: "" }), { TELEGRAM_BOT_TOKEN: "" })).toBe(false);
  });
  it("rejects a missing or wrong header", async () => {
    const env = { TELEGRAM_BOT_TOKEN: FAKE_TOKEN };
    expect(await verifyWebhookRequest(req(), env)).toBe(false);
    expect(await verifyWebhookRequest(req({ [H]: "nope" }), env)).toBe(false);
  });
  it("accepts the derived secret", async () => {
    const env = { TELEGRAM_BOT_TOKEN: FAKE_TOKEN };
    expect(await verifyWebhookRequest(req({ [H]: await deriveWebhookSecret(FAKE_TOKEN) }), env)).toBe(true);
  });
});

describe("claim flow", () => {
  it("claim codes fit Telegram's /start payload rules", () => {
    for (let i = 0; i < 20; i++) expect(randomClaimCode()).toMatch(/^[A-Za-z0-9_-]{24}$/);
  });

  it("reuses an unexpired code instead of minting a new one", async () => {
    const env = fakeEnv();
    const a = await getOrCreateClaimCode(env, 1_000_000);
    const b = await getOrCreateClaimCode(env, 1_000_000 + 10 * 60 * 1000);
    expect(b.code).toBe(a.code);
    const c = await getOrCreateClaimCode(env, a.expiresAt - 60 * 1000); // under 5 min left
    expect(c.code).not.toBe(a.code);
  });

  it("a valid code makes the user owner and is then deleted", async () => {
    const env = fakeEnv();
    const { code } = await getOrCreateClaimCode(env);
    const result = await redeemClaim(env, 42, code);
    expect(result.ok).toBe(true);
    expect((await loadSettings(env)).ownerId).toBe(42);
    expect((await loadSettings(env)).onboarded).toBe(false);
    expect(await env.PAPER_KV.get(CLAIM_KEY)).toBeNull();
  });

  it("rejects an invalid code", async () => {
    const env = fakeEnv();
    await getOrCreateClaimCode(env);
    expect(await redeemClaim(env, 42, "wrong")).toEqual({ ok: false, reason: "invalid" });
    expect(await redeemClaim(env, 42, "")).toEqual({ ok: false, reason: "invalid" });
    expect((await loadSettings(env)).ownerId).toBeUndefined();
  });

  it("rejects when no code was ever created", async () => {
    expect(await redeemClaim(fakeEnv(), 42, "anything")).toEqual({ ok: false, reason: "invalid" });
  });

  it("rejects an expired code", async () => {
    const env = fakeEnv();
    const { code, expiresAt } = await getOrCreateClaimCode(env, 0);
    expect(await redeemClaim(env, 42, code, expiresAt + 1)).toEqual({ ok: false, reason: "expired" });
    expect((await loadSettings(env)).ownerId).toBeUndefined();
  });

  it("a code cannot be reused, and a second claimer gets already_owned", async () => {
    const env = fakeEnv();
    const { code } = await getOrCreateClaimCode(env);
    expect((await redeemClaim(env, 42, code)).ok).toBe(true);
    expect(await redeemClaim(env, 43, code)).toEqual({ ok: false, reason: "already_owned" });
    expect((await loadSettings(env)).ownerId).toBe(42);
  });

  it("legacy AUTHORIZED_USER_IDS counts as already owned", async () => {
    const env = fakeEnv({ AUTHORIZED_USER_IDS: "7" });
    const { code } = await getOrCreateClaimCode(env);
    expect(await redeemClaim(env, 42, code)).toEqual({ ok: false, reason: "already_owned" });
    expect(hasOwner(env, await loadSettings(env))).toBe(true);
  });
});

describe("authorization = KV owner ∪ AUTHORIZED_USER_IDS, failing closed", () => {
  it("nobody is authorised with neither", () => {
    expect(isAuthorizedUser({} as any, 42)).toBe(false);
    expect(isAuthorizedUser({} as any, 42, undefined, undefined)).toBe(false);
  });
  it("the owner is authorised, others are not", () => {
    expect(isAuthorizedUser({} as any, 42, undefined, 42)).toBe(true);
    expect(isAuthorizedUser({} as any, 43, undefined, 42)).toBe(false);
    expect(isAuthorizedUser({} as any, "42", undefined, 42)).toBe(false);
  });
  it("legacy env IDs still work alongside the owner", () => {
    const env = { AUTHORIZED_USER_IDS: "7, 8" } as any;
    expect(isAuthorizedUser(env, 7, undefined, 42)).toBe(true);
    expect(isAuthorizedUser(env, 42, undefined, 42)).toBe(true);
    expect(isAuthorizedUser(env, 9, undefined, 42)).toBe(false);
  });
});

describe("settings persistence", () => {
  it("defaults when nothing is stored, and survives a corrupt record", async () => {
    const env = fakeEnv();
    expect(await loadSettings(env)).toEqual({});
    await env.PAPER_KV.put(SETTINGS_KEY, "{not json");
    expect(await loadSettings(env)).toEqual({});
  });
  it("save, update and reload", async () => {
    const env = fakeEnv();
    await saveSettings(env, { ownerId: 42, field: "ml" });
    await updateSettings(env, { delivery: "channel", utcOffsetMinutes: 210, hour: 7 });
    const s = await loadSettings(env);
    expect(s).toMatchObject({ ownerId: 42, field: "ml", delivery: "channel", utcOffsetMinutes: 210, hour: 7 });
    expect(typeof s.updatedAt).toBe("string");
  });
  it("onboarding walks updates → topics → delivery → period (→ weekday) → offset → hour → max → done", () => {
    const base: any = {};
    expect(nextOnboardingStep(base)).toBe("updates");
    expect(nextOnboardingStep({ updatesAsked: true })).toBe("topics");
    expect(nextOnboardingStep({ updatesAsked: true, topicsAsked: true })).toBe("delivery");
    const d: any = { updatesAsked: true, topicsAsked: true, delivery: "chat" };
    expect(nextOnboardingStep(d)).toBe("period");
    expect(nextOnboardingStep({ ...d, period: "daily" })).toBe("offset");
    expect(nextOnboardingStep({ ...d, period: "weekly" })).toBe("weekday");
    expect(nextOnboardingStep({ ...d, period: "weekly", weekday: 3 })).toBe("offset");
    expect(nextOnboardingStep({ ...d, period: "twice", utcOffsetMinutes: 0 })).toBe("hour");
    expect(nextOnboardingStep({ ...d, period: "twice", utcOffsetMinutes: 0, hour: 6 })).toBe("max");
    expect(nextOnboardingStep({ ...d, period: "twice", utcOffsetMinutes: 0, hour: 6, maxPapers: 0 })).toBe("done");
  });

  it("step numbers: 1 updates, 2 topics, 3 delivery, 4 schedule, 5 papers per delivery", () => {
    expect([stepNumber("updates"), stepNumber("topics"), stepNumber("delivery"), stepNumber("period"), stepNumber("weekday"), stepNumber("offset"), stepNumber("hour"), stepNumber("max")]).toEqual([1, 2, 3, 4, 4, 4, 4, 5]);
  });
});

describe("UTC offsets", () => {
  it.each([
    ["+3:30", 210], ["3:30", 210], ["+03:30", 210], ["UTC+4:30", 270], ["+0530", 330],
    ["-5", -300], ["GMT-03:00", -180], ["+5:45", 345], ["0", 0], ["5.5", 330], ["+14", 840], ["-12", -720],
  ])("parses %s", (input, minutes) => {
    expect(parseUtcOffset(input)).toBe(minutes);
  });
  it.each(["", "abc", "+15", "-13", "+3:70", "+3:10", "3:30pm"])("rejects %s", input => {
    expect(parseUtcOffset(input)).toBeNull();
  });
  it("formats back", () => {
    expect(formatUtcOffset(210)).toBe("UTC+3:30");
    expect(formatUtcOffset(-300)).toBe("UTC-5");
    expect(formatUtcOffset(0)).toBe("UTC+0");
  });
});

describe("schedule: is the daily run due?", () => {
  const at = (iso: string) => Date.parse(iso);

  it("defaults to 06:00 UTC like the old fixed cron", () => {
    expect(isDue(at("2026-01-10T06:00:00Z"), {}, null).due).toBe(true);
    expect(isDue(at("2026-01-10T05:30:00Z"), {}, null).due).toBe(false);
  });

  it("half-hour offset +3:30, 07:00 local = 03:30 UTC", () => {
    const s = { utcOffsetMinutes: 210, hour: 7 };
    expect(isDue(at("2026-01-10T03:00:00Z"), s, null).due).toBe(false); // 06:30 local
    expect(isDue(at("2026-01-10T03:30:00Z"), s, null)).toEqual({ due: true, localDate: "2026-01-10" });
    expect(isDue(at("2026-01-10T04:00:00Z"), s, null).due).toBe(true); // 07:30 local, second tick
    expect(isDue(at("2026-01-10T04:30:00Z"), s, null).due).toBe(false); // 08:00 local
  });

  it("negative offset crosses the UTC date line correctly", () => {
    const s = { utcOffsetMinutes: -300, hour: 22 }; // 22:00 in UTC-5 = 03:00 UTC next day
    const r = isDue(at("2026-01-11T03:00:00Z"), s, null);
    expect(r).toEqual({ due: true, localDate: "2026-01-10" });
  });

  it("positive offset past midnight uses the local date", () => {
    const s = { utcOffsetMinutes: 330, hour: 1 }; // 01:00 IST = 19:30 UTC previous day
    expect(isDue(at("2026-01-09T19:30:00Z"), s, null)).toEqual({ due: true, localDate: "2026-01-10" });
  });

  it("quarter-hour offsets still get two ticks inside the hour", () => {
    const s = { utcOffsetMinutes: 345, hour: 8 }; // 08:00 +5:45 = 02:15 UTC
    expect(isDue(at("2026-01-10T02:30:00Z"), s, null).due).toBe(true); // 08:15 local
    expect(isDue(at("2026-01-10T03:00:00Z"), s, null).due).toBe(true); // 08:45 local
    expect(isDue(at("2026-01-10T02:00:00Z"), s, null).due).toBe(false); // 07:45 local
  });

  it("same-day guard: runs once per local date", () => {
    const s = { utcOffsetMinutes: 210, hour: 7 };
    const first = isDue(at("2026-01-10T03:30:00Z"), s, null);
    expect(first.due).toBe(true);
    expect(isDue(at("2026-01-10T04:00:00Z"), s, first.localDate).due).toBe(false);
    expect(isDue(at("2026-01-11T03:30:00Z"), s, first.localDate).due).toBe(true);
  });

  it("weekly: only the chosen weekday, in local time (+3:30, Wednesday 07:00 = 03:30 UTC)", () => {
    const s = { utcOffsetMinutes: 210, hour: 7, period: "weekly" as const, weekday: 3 };
    // 2026-01-07 is a Wednesday.
    expect(isDue(at("2026-01-07T03:30:00Z"), s, null)).toEqual({ due: true, localDate: "2026-01-07" });
    expect(isDue(at("2026-01-08T03:30:00Z"), s, null).due).toBe(false); // Thursday
    expect(isDue(at("2026-01-06T03:30:00Z"), s, null).due).toBe(false); // Tuesday
    expect(isDue(at("2026-01-07T04:00:00Z"), s, "2026-01-07").due).toBe(false); // guard
    expect(isDue(at("2026-01-14T03:30:00Z"), s, "2026-01-07").due).toBe(true); // next Wednesday
  });

  it("weekly weekday is the LOCAL weekday when the offset crosses midnight", () => {
    // UTC-5, Sunday 22:00 local = Monday 03:00 UTC.
    const s = { utcOffsetMinutes: -300, hour: 22, period: "weekly" as const, weekday: 0 };
    expect(isDue(at("2026-01-12T03:00:00Z"), s, null)).toEqual({ due: true, localDate: "2026-01-11" });
    expect(isDue(at("2026-01-13T03:00:00Z"), s, null).due).toBe(false);
  });

  it("twice a day: the second delivery is +12h, each slot guarded separately", () => {
    const s = { utcOffsetMinutes: 210, hour: 7, period: "twice" as const };
    const morning = isDue(at("2026-01-10T03:30:00Z"), s, null); // 07:00 local
    expect(morning).toEqual({ due: true, localDate: "2026-01-10@07" });
    expect(isDue(at("2026-01-10T04:00:00Z"), s, morning.localDate).due).toBe(false); // 07:30, already ran
    expect(isDue(at("2026-01-10T09:30:00Z"), s, morning.localDate).due).toBe(false); // 13:00 local
    const evening = isDue(at("2026-01-10T15:30:00Z"), s, morning.localDate); // 19:00 local
    expect(evening).toEqual({ due: true, localDate: "2026-01-10@19" });
    expect(isDue(at("2026-01-10T16:00:00Z"), s, evening.localDate).due).toBe(false);
    expect(isDue(at("2026-01-11T03:30:00Z"), s, evening.localDate).due).toBe(true); // next morning
  });

  it("twice a day wraps past midnight (22:00 and 10:00)", () => {
    const s = { utcOffsetMinutes: 0, hour: 22, period: "twice" as const };
    expect(isDue(at("2026-01-10T22:00:00Z"), s, null).localDate).toBe("2026-01-10@22");
    expect(isDue(at("2026-01-10T10:00:00Z"), s, null).localDate).toBe("2026-01-10@10");
    expect(isDue(at("2026-01-10T16:00:00Z"), s, null).due).toBe(false);
  });

  it("old settings without a period stay daily, with the old guard key", () => {
    const s = { utcOffsetMinutes: 0, hour: 6 };
    expect(isDue(at("2026-01-10T06:00:00Z"), s, "2026-01-09")).toEqual({ due: true, localDate: "2026-01-10" });
  });

  it("isDueHour is the cheap pre-check and agrees with isDue (every period)", () => {
    for (const s of [
      { utcOffsetMinutes: 210, hour: 7 },
      { utcOffsetMinutes: 210, hour: 7, period: "twice" as const },
      { utcOffsetMinutes: 210, hour: 7, period: "weekly" as const, weekday: 6 },
    ]) {
    for (let m = 0; m < 24 * 60; m += 30) {
      const now = at("2026-01-10T00:00:00Z") + m * 60_000;
        expect(isDueHour(now, s)).toBe(isDue(now, s, null).due);
      }
    }
  });
});

describe("channel auto-detect (my_chat_member)", () => {
  const owner = { ownerId: 42 };
  const update = (over: any = {}) => ({
    chat: { id: -1001234567890, type: "channel", title: "Test Channel" },
    from: { id: 42 },
    new_chat_member: { status: "administrator", can_post_messages: true },
    ...over,
  });

  it("saves a channel when the owner makes the bot an admin", () => {
    expect(decideChannelEvent(update(), owner, {})).toEqual({
      action: "saved", channelId: -1001234567890, title: "Test Channel", canPost: true,
    });
  });
  it("flags a missing post permission", () => {
    const e = decideChannelEvent(update({ new_chat_member: { status: "administrator", can_post_messages: false } }), owner, {});
    expect(e).toMatchObject({ action: "saved", canPost: false });
  });
  it("ignores anyone but the owner", () => {
    expect(decideChannelEvent(update({ from: { id: 99 } }), owner, {}).action).toBe("ignore");
    expect(decideChannelEvent(update(), {}, {}).action).toBe("ignore"); // no owner at all
  });
  it("ignores non-admin statuses and non-channels", () => {
    expect(decideChannelEvent(update({ new_chat_member: { status: "member" } }), owner, {}).action).toBe("ignore");
    expect(decideChannelEvent(update({ chat: { id: -100, type: "supergroup", title: "G" } }), owner, {}).action).toBe("ignore");
  });
  it("reports removal from the saved channel only", () => {
    const saved = { ownerId: 42, channelId: -1001234567890 };
    expect(decideChannelEvent(update({ new_chat_member: { status: "left" } }), saved, {}).action).toBe("removed");
    expect(decideChannelEvent(update({ new_chat_member: { status: "kicked" }, from: { id: 99 } }), saved, {}).action).toBe("removed");
    expect(decideChannelEvent(update({ new_chat_member: { status: "left" } }), owner, {}).action).toBe("ignore");
  });
});

describe("delivery target", () => {
  it("nowhere before anyone owns the bot", () => {
    expect(resolveDeliveryTarget({}, {})).toBeNull();
  });
  it("chat mode → the owner's private chat", () => {
    expect(resolveDeliveryTarget({ ownerId: 42, delivery: "chat", channelId: -1001 }, {})).toEqual({ chatId: 42, kind: "chat" });
  });
  it("channel mode → the detected channel", () => {
    expect(resolveDeliveryTarget({ ownerId: 42, delivery: "channel", channelId: -1001 }, {})).toEqual({ chatId: -1001, kind: "channel" });
  });
  it("channel mode without a channel falls back to the chat", () => {
    expect(resolveDeliveryTarget({ ownerId: 42, delivery: "channel" }, {})).toEqual({ chatId: 42, kind: "chat", fallback: true });
  });
  it("legacy env TELEGRAM_CHANNEL_ID still works, and a bad value is ignored", () => {
    const legacy = { AUTHORIZED_USER_IDS: "7", TELEGRAM_CHANNEL_ID: "-1009876543210" };
    expect(resolveDeliveryTarget({}, legacy)).toEqual({ chatId: "-1009876543210", kind: "channel" });
    expect(resolveDeliveryTarget({}, { AUTHORIZED_USER_IDS: "7", TELEGRAM_CHANNEL_ID: "<-100xxxxxxxxxx>" })).toEqual({ chatId: 7, kind: "chat" });
  });
  it("a detected channel wins over the legacy env value", () => {
    const env = { TELEGRAM_CHANNEL_ID: "-1009876543210" };
    expect(resolveDeliveryTarget({ ownerId: 42, delivery: "channel", channelId: -1001 }, env)?.chatId).toBe(-1001);
  });
});
