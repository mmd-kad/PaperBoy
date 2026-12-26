// AI rescue layer safeguards: keyword system primary, AI only adds to
// /review, model chain fallback, circuit breaker, quota, profile cache.
import { describe, it, expect } from "vitest";
import { fakeEnv } from "./fakes";
import { parseTaxonomy } from "../src/services/taxonomy";
import {
  aiRescue, adoptAiModels, aiStatusLine, isAiRescueCandidate,
  AI_CONFIG_KEY, AI_HEALTH_KEY, AI_PROFILES_KEY, DEFAULT_AI_MODELS,
} from "../src/services/ai_rescue";
import { parseVersionInfo } from "../src/services/update";
import { buildInstallMetadata } from "../src/services/cf_install";
import { buildUploadMetadata } from "../src/services/cf_update";

const TAX = parseTaxonomy(`
[include.anchor]
phased array
radar
[include.weak_anchor]
beam steering
`);

function paper(id: string, title: string, decision: any = "reject", reason = "no specific anchor matched"): any {
  return { id, title, abstract: "", source: "arXiv", url: "https://x", publishedAt: "2026-12-26", score: 0, decision, matchedGroups: [], reason };
}

/** Fake embeddings: radar-ish text -> [1,0], anything else -> [0,1]. */
function fakeAI(failModels: string[] = []) {
  const calls: Array<{ model: string; texts: string[] }> = [];
  return {
    calls,
    async run(model: string, input: { text: string[] }) {
      calls.push({ model, texts: input.text });
      if (failModels.includes(model)) throw new Error("404: model not found");
      return {
        data: input.text.map(t =>
          /phased|radar|beam|steering|array/i.test(t) ? [1, 0.05] : [0.05, 1]
        ),
      };
    },
  };
}

describe("ai rescue safeguards", () => {
  it("no AI binding: layer off, nothing rescued, status says off", async () => {
    const env = fakeEnv();
    const r = await aiRescue(env, TAX, [paper("1", "Beam steering network")]);
    expect(r.state).toBe("off");
    expect(r.rescued).toEqual([]);
    expect(await aiStatusLine(env)).toContain("off (no Workers AI binding)");
  });

  it("rescues keyword-rejected papers to /review only, capped below accept", async () => {
    const env = fakeEnv({ AI: fakeAI() });
    const r = await aiRescue(env, TAX, [
      paper("1", "Electronic beam steering with wavefront shaping"),
      paper("2", "Cooking recipes for winter"),
    ]);
    expect(r.state).toBe("ok");
    expect(r.rescued.map(p => p.id)).toEqual(["1"]);
    expect(r.rescued[0].decision).toBe("review");
    expect(r.rescued[0].score).toBeLessThan(5);
    expect(r.rescued[0].reason).toContain("AI rescue");
    const health = JSON.parse(env.PAPER_KV.store.get(AI_HEALTH_KEY));
    expect(health.rescuesOffered).toBe(1);
    expect(health.model).toBe(DEFAULT_AI_MODELS[0]);
  });

  it("never a candidate: accepted papers and hard exclusions", () => {
    expect(isAiRescueCandidate(paper("1", "x", "accept"))).toBe(false);
    expect(isAiRescueCandidate(paper("2", "x", "strong_accept"))).toBe(false);
    expect(isAiRescueCandidate(paper("3", "x", "review"))).toBe(false);
    expect(isAiRescueCandidate(paper("4", "x", "reject", "hard negative in title: foo"))).toBe(false);
    expect(isAiRescueCandidate(paper("5", "x", "reject", "excluded title: foo"))).toBe(false);
    expect(isAiRescueCandidate(paper("6", "x", "reject"))).toBe(true);
  });

  it("removed primary model falls through to the next in the chain", async () => {
    const ai = fakeAI([DEFAULT_AI_MODELS[0]]);
    const env = fakeEnv({ AI: ai });
    const r = await aiRescue(env, TAX, [paper("1", "Beam steering array")]);
    expect(r.state).toBe("ok");
    expect(r.rescued).toHaveLength(1);
    const health = JSON.parse(env.PAPER_KV.store.get(AI_HEALTH_KEY));
    expect(health.model).toBe(DEFAULT_AI_MODELS[1]);
    expect(health.breakerUntil).toBeUndefined();
  });

  it("all models fail: breaker opens, owner notified once, keyword path untouched", async () => {
    const ai = fakeAI(DEFAULT_AI_MODELS);
    const env = fakeEnv({ AI: ai });
    const cand = paper("1", "Beam steering array");
    const r1 = await aiRescue(env, TAX, [cand], 1_000_000);
    expect(r1.state).toBe("error");
    expect(r1.rescued).toEqual([]);
    expect(r1.breakerJustOpened).toBe(true);
    expect(cand.decision).toBe("reject"); // input untouched
    const callsAfter = ai.calls.length;
    // During cooldown: no AI calls at all, no second notification.
    const r2 = await aiRescue(env, TAX, [cand], 1_000_000 + 3600_000);
    expect(r2.state).toBe("paused");
    expect(r2.breakerJustOpened).toBe(false);
    expect(ai.calls.length).toBe(callsAfter);
    expect(await aiStatusLine(env, 1_000_000 + 3600_000)).toContain("paused");
    expect(await aiStatusLine(env, 1_000_000 + 3600_000)).toContain("keyword system unaffected");
    // After cooldown it retries by itself.
    const r3 = await aiRescue(env, TAX, [cand], 1_000_000 + 25 * 3600_000);
    expect(r3.state).toBe("error");
    expect(ai.calls.length).toBeGreaterThan(callsAfter);
  });

  it("quota cap: 300 papers/day embedded, then silent skip", async () => {
    const ai = fakeAI();
    const env = fakeEnv({ AI: ai });
    const today = new Date().toISOString().slice(0, 10);
    await env.PAPER_KV.put(AI_HEALTH_KEY, JSON.stringify({
      rescuesOffered: 0, rescuesAccepted: 0, day: today, embeddedToday: 300,
    }));
    const r = await aiRescue(env, TAX, [paper("1", "Beam steering array")]);
    expect(r.state).toBe("quota");
    expect(ai.calls).toEqual([]);
  });

  it("taxonomy profiles cached by hash; taxonomy edit re-embeds", async () => {
    const ai = fakeAI();
    const env = fakeEnv({ AI: ai });
    await aiRescue(env, TAX, [paper("1", "Beam steering array")]);
    const firstTexts = ai.calls.flatMap(c => c.texts);
    expect(firstTexts.some(t => t.includes("phased array"))).toBe(true); // profiles embedded
    ai.calls.length = 0;
    await aiRescue(env, TAX, [paper("2", "Beam steering array")]);
    const secondTexts = ai.calls.flatMap(c => c.texts);
    expect(secondTexts.some(t => t.includes("phased array, radar"))).toBe(false); // cache hit
    const edited = parseTaxonomy("[include.anchor]\nphased array\nradar\nmetasurface\n[include.weak_anchor]\nbeam steering\n");
    ai.calls.length = 0;
    await aiRescue(env, edited, [paper("3", "Beam steering array")]);
    const thirdTexts = ai.calls.flatMap(c => c.texts);
    expect(thirdTexts.some(t => t.includes("metasurface"))).toBe(true); // re-embedded
    expect(env.PAPER_KV.store.has(AI_PROFILES_KEY)).toBe(true);
  });

  it("version.json aiModels adopted; new list clears the breaker", async () => {
    const env = fakeEnv({ AI: fakeAI() });
    await env.PAPER_KV.put(AI_HEALTH_KEY, JSON.stringify({
      rescuesOffered: 2, rescuesAccepted: 1, embeddedToday: 0,
      breakerUntil: Date.now() + 3600_000, notified: true,
    }));
    const changed = await adoptAiModels(env, ["@cf/baai/bge-m3", "@cf/new/model-x", "junk", 42]);
    expect(changed).toBe(true);
    const config = JSON.parse(env.PAPER_KV.store.get(AI_CONFIG_KEY));
    expect(config.models).toEqual(["@cf/baai/bge-m3", "@cf/new/model-x"]);
    const health = JSON.parse(env.PAPER_KV.store.get(AI_HEALTH_KEY));
    expect(health.breakerUntil).toBeUndefined();
    expect(health.rescuesOffered).toBe(2); // counts survive
    expect(await adoptAiModels(env, ["@cf/baai/bge-m3", "@cf/new/model-x"])).toBe(false);
    expect(await adoptAiModels(env, ["not-a-model"])).toBe(false);
  });

  it("parseVersionInfo keeps a valid aiModels chain, drops junk", () => {
    const base = { version: "1.7.2", bundle: "update/bundle.json", sha256: "a".repeat(64) };
    const ok = parseVersionInfo({ ...base, aiModels: ["@cf/baai/bge-m3", "evil;rm", "@cf/x/y"] });
    expect(ok?.aiModels).toEqual(["@cf/baai/bge-m3", "@cf/x/y"]);
    expect(parseVersionInfo(base)?.aiModels).toBeUndefined();
  });

  it("installer and CF-update upload both carry the AI binding", () => {
    const install = buildInstallMetadata({
      input: { botToken: "1:x", cfToken: "y" }, accountId: "a", scriptName: "paperboy",
      namespaceId: "b", mainModule: "worker.js", compatibilityDate: "2024-11-01",
      compatibilityFlags: [], version: "1.7.2", existingBindings: [{ name: "AI" }],
    }) as any;
    expect(install.bindings.filter((b: any) => b.name === "AI")).toEqual([{ type: "ai", name: "AI" }]);
    const update = buildUploadMetadata(
      { version: "1.7.2" } as any,
      { bindings: [{ type: "kv_namespace", name: "PAPER_KV" }] }
    ) as any;
    expect(update.bindings).toContainEqual({ type: "ai", name: "AI" });
    const updateHas = buildUploadMetadata(
      { version: "1.7.2" } as any,
      { bindings: [{ type: "ai", name: "AI" }, { type: "kv_namespace", name: "PAPER_KV" }] }
    ) as any;
    expect(updateHas.bindings.filter((b: any) => b.name === "AI")).toHaveLength(1);
  });
});
