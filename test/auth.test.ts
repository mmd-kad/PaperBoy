import { describe, it, expect } from "vitest";
import { verifyRunToken, verifyWebhookSecret } from "../src/utils/helpers";
import { isAuthorizedUser, parseAuthorizedUserIds } from "../src/handlers/telegram";

const SECRET = "x".repeat(32); // dummy test value
const req = (headers: Record<string, string> = {}) =>
  new Request("https://example.test/fetch", { method: "POST", headers });

describe("RUN_TOKEN check fails closed", () => {
  it("rejects when the secret is not configured, even with no header", () => {
    expect(verifyRunToken(req(), {})).toBe(false);
    expect(verifyRunToken(req({ "X-Run-Token": "" }), { RUN_TOKEN: "" })).toBe(false);
  });
  it("rejects a too-short configured secret", () => {
    expect(verifyRunToken(req({ "X-Run-Token": "short" }), { RUN_TOKEN: "short" })).toBe(false);
  });
  it("rejects a wrong header and accepts the right one", () => {
    expect(verifyRunToken(req({ "X-Run-Token": "nope" }), { RUN_TOKEN: SECRET })).toBe(false);
    expect(verifyRunToken(req({ "X-Run-Token": SECRET }), { RUN_TOKEN: SECRET })).toBe(true);
  });
});

describe("webhook secret check fails closed", () => {
  const H = "X-Telegram-Bot-Api-Secret-Token";
  it("rejects when the secret is not configured", () => {
    expect(verifyWebhookSecret(req(), {})).toBe(false);
  });
  it("rejects a wrong header and accepts the right one", () => {
    expect(verifyWebhookSecret(req({ [H]: "nope" }), { TELEGRAM_WEBHOOK_SECRET: SECRET })).toBe(false);
    expect(verifyWebhookSecret(req({ [H]: SECRET }), { TELEGRAM_WEBHOOK_SECRET: SECRET })).toBe(true);
  });
});

describe("operator allowlist", () => {
  it("parses a comma-separated list and ignores junk", () => {
    expect(parseAuthorizedUserIds(" 123, 456 ,abc,,789 ")).toEqual([123, 456, 789]);
  });
  it("authorises nobody when unset or empty", () => {
    expect(isAuthorizedUser({} as any, 123)).toBe(false);
    expect(isAuthorizedUser({ AUTHORIZED_USER_IDS: "" } as any, 123)).toBe(false);
  });
  it("authorises only listed numeric IDs", () => {
    const env = { AUTHORIZED_USER_IDS: "123,456" } as any;
    expect(isAuthorizedUser(env, 123)).toBe(true);
    expect(isAuthorizedUser(env, 999)).toBe(false);
    expect(isAuthorizedUser(env, "123")).toBe(false);
  });
});
