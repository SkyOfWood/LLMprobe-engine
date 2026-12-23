// v0.13.0 — Unit tests for Gemini 4 native protocol deep probes (--gemini-base-url).

import { describe, expect, it } from "vitest";
import { geminiClaim } from "../identity-signals/gemini-identity.js";
import { buildGeminiGenerateContentUrl } from "../identity-signals/transport.js";
import {
  collectGeminiNative,
  decideGeminiNative,
  inspectGeminiUsageMetadata,
  type GeminiNativeProbeId,
} from "../identity-signals/gemini-native.js";
import { collectIdentitySignals } from "../identity-signals/run.js";
import { describeIdentitySignals } from "../identity-signals/describe.js";
import type { CallLike } from "../identity-signals/common.js";

const SAMPLE_SIG = "QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVowMTIzNDU2Nzg5";

function makeNativeOk(opts: {
  prompt?: number;
  candidates?: number;
  thoughts?: number;
  total?: number;
  withThoughtPart?: boolean;
  withTextSig?: boolean;
  functionCalls?: Array<{ name: string; args: Record<string, unknown>; withSig?: boolean }>;
  durationMs?: number;
} = {}): CallLike {
  const promptTokenCount = opts.prompt ?? 20;
  const candidatesTokenCount = opts.candidates ?? 15;
  const thoughtsTokenCount = opts.thoughts ?? 80;
  const totalTokenCount = opts.total ?? (promptTokenCount + candidatesTokenCount + thoughtsTokenCount);

  const parts: Array<Record<string, unknown>> = [];
  if (opts.withThoughtPart) {
    parts.push({ thought: true, text: "Let me compute 17 * 23..." });
  }
  if (opts.functionCalls && opts.functionCalls.length > 0) {
    for (const fc of opts.functionCalls) {
      parts.push({
        functionCall: { name: fc.name, args: fc.args },
        ...(fc.withSig ? { thoughtSignature: SAMPLE_SIG } : {}),
      });
    }
  } else {
    parts.push({
      text: "391",
      ...(opts.withTextSig ? { thoughtSignature: SAMPLE_SIG } : {}),
    });
  }

  return {
    ok: true,
    status: 200,
    durationMs: opts.durationMs ?? 500,
    headers: { "content-type": "application/json" },
    json: {
      candidates: [{ content: { role: "model", parts }, finishReason: "STOP" }],
      usageMetadata: {
        promptTokenCount,
        candidatesTokenCount,
        thoughtsTokenCount,
        totalTokenCount,
        promptTokensDetails: [{ modality: "TEXT", tokenCount: promptTokenCount }],
        candidatesTokensDetails: [{ modality: "TEXT", tokenCount: candidatesTokenCount }],
      },
    },
  };
}

function make400(message: string): CallLike {
  return {
    ok: false,
    status: 400,
    rawBody: JSON.stringify({ error: { code: 400, status: "INVALID_ARGUMENT", message } }),
    json: { error: { code: 400, status: "INVALID_ARGUMENT", message } },
  };
}

describe("Gemini 4 model naming & URL normalization", () => {
  it("recognizes gemini-helium as Gemini 4 generation", () => {
    expect(geminiClaim("gemini-helium")).toEqual({ gen: "g4", sub: "helium" });
    expect(geminiClaim("google/gemini-helium")).toEqual({ gen: "g4", sub: "helium" });
    expect(geminiClaim("gemini-4-carbon")).toEqual({ gen: "g4", sub: "carbon" });
    expect(geminiClaim("gemini-4-argon")).toEqual({ gen: "g4", sub: "argon" });
  });

  it("normalizes native generateContent endpoint paths", () => {
    expect(buildGeminiGenerateContentUrl("gemini-api.local", "gemini-4-neon"))
      .toBe("gemini-api.local/v1beta/models/gemini-4-neon:generateContent");
    expect(buildGeminiGenerateContentUrl("gemini-api.local/v1beta/", "google/gemini-helium"))
      .toBe("gemini-api.local/v1beta/models/gemini-helium:generateContent");
    expect(buildGeminiGenerateContentUrl("proxy.local/v1beta/models", "models/gemini-4-carbon"))
      .toBe("proxy.local/v1beta/models/gemini-4-carbon:generateContent");
  });
});

describe("Gemini 4 usageMetadata inspection", () => {
  it("validates equation and modality details", () => {
    const ok = inspectGeminiUsageMetadata(makeNativeOk({ prompt: 12, candidates: 18, thoughts: 70, total: 100 }).json);
    expect(ok).toMatchObject({ valid: true, equationHolds: true, hasPromptTokensDetails: true, hasThoughtsTokenCount: true });

    const bad = inspectGeminiUsageMetadata(makeNativeOk({ prompt: 12, candidates: 18, thoughts: 70, total: 999 }).json);
    expect(bad).toMatchObject({ valid: false, equationHolds: false });
  });
});

describe("Gemini 4 native protocol decision matrix", () => {
  it("confirms genuine gemini-4-neon (thinkingBudget 400, XHIGH 200, MINIMAL 400, sync40k 200, tamper 400)", () => {
    const res = decideGeminiNative("gemini-4-neon", {
      thinking_budget_reject: make400("thinkingBudget is not supported on Gemini 4; use thinkingLevel"),
      thinking_level_xhigh: makeNativeOk({ thoughts: 320, withThoughtPart: true, withTextSig: true }),
      thinking_level_minimal: make400("thinkingLevel MINIMAL is not supported for this model"),
      thinking_level_low: makeNativeOk({ thoughts: 45, durationMs: 300 }),
      thinking_level_high: makeNativeOk({ thoughts: 260, durationMs: 1100, withThoughtPart: true, withTextSig: true }),
      sync_output_cap: makeNativeOk(),
      thought_sig_turn1: makeNativeOk({ functionCalls: [{ name: "get_weather", args: { city: "Tokyo" }, withSig: true }] }),
      thought_sig_tamper: make400("Function call is missing a thought_signature in functionCall parts"),
    });

    expect(res.status).toBe("ok");
    expect(res.thinkingBudgetRejected).toBe(true);
    expect(res.thinkingLevels.xhigh).toBe("accepted");
    expect(res.thinkingLevels.minimal).toBe("rejected");
    expect(res.thinkingLevels.stepDetected).toBe(true);
    expect(res.thoughtSignature.presentInText).toBe(true);
    expect(res.thoughtSignature.presentInFunctionCall).toBe(true);
    expect(res.thoughtSignature.tamperRejected).toBe(true);
    expect(res.syncOutputCap40k).toBe("accepted");
    expect(res.inferredModels).toEqual(["gemini-4-neon", "gemini-4-hydrogen"]);
    expect(res.contradictions).toEqual([]);
  });

  it("narrows uniquely to gemini-helium when MINIMAL is accepted", () => {
    const res = decideGeminiNative("gemini-helium", {
      thinking_budget_reject: make400("INVALID_ARGUMENT: thinkingBudget not supported"),
      thinking_level_xhigh: makeNativeOk({ thoughts: 150, withTextSig: true }),
      thinking_level_minimal: makeNativeOk({ thoughts: 0 }),
      sync_output_cap: makeNativeOk(),
    });
    expect(res.inferredModels).toEqual(["gemini-helium"]);
    expect(res.contradictions).toEqual([]);
  });

  it("narrows uniquely to gemini-4-carbon when XHIGH and sync40k are rejected", () => {
    const res = decideGeminiNative("gemini-4-carbon", {
      thinking_budget_reject: make400("INVALID_ARGUMENT: thinkingBudget not supported"),
      thinking_level_xhigh: make400("XHIGH is not supported"),
      thinking_level_minimal: make400("MINIMAL is not supported"),
      sync_output_cap: make400("maxOutputTokens exceeds 32768"),
    });
    expect(res.inferredModels).toEqual(["gemini-4-carbon"]);
    expect(res.contradictions).toEqual([]);
  });

  it("flags contradictions when thinkingBudget or tampered thoughtSignature is accepted with 200", () => {
    const res = decideGeminiNative("gemini-4-neon", {
      thinking_budget_reject: makeNativeOk(),
      thinking_level_xhigh: make400("XHIGH not supported"),
      thought_sig_turn1: makeNativeOk({ functionCalls: [{ name: "get_weather", args: { city: "Tokyo" }, withSig: false }] }),
      thought_sig_tamper: makeNativeOk(),
    });
    expect(res.thinkingBudgetRejected).toBe(false);
    expect(res.thoughtSignature.tamperRejected).toBe(false);
    expect(res.inferredModels).toEqual([]);
    expect(res.contradictions).toContain("thinking_budget_accepted");
    expect(res.contradictions).toContain("thought_signature_tamper_accepted");
    expect(res.contradictions).toContain("xhigh_rejected_for_neon");
  });
});

describe("collectGeminiNative & integration with collectIdentitySignals", () => {
  it("runs all 8 native steps including thoughtSignature tamper roundtrip and integrates with describeIdentitySignals", async () => {
    const seen: GeminiNativeProbeId[] = [];
    const signal = await collectGeminiNative("gemini-4-neon", async (probe) => {
      seen.push(probe);
      if (probe === "thinking_budget_reject" || probe === "thinking_level_minimal" || probe === "thought_sig_tamper") {
        return make400("INVALID_ARGUMENT: thought_signature / thinkingConfig");
      }
      if (probe === "thought_sig_turn1") {
        return makeNativeOk({ functionCalls: [{ name: "get_weather", args: { city: "Tokyo" }, withSig: true }] });
      }
      return makeNativeOk({ thoughts: probe === "thinking_level_low" ? 40 : 200, withThoughtPart: true, withTextSig: true });
    });

    expect(seen).toEqual([
      "thinking_budget_reject",
      "thinking_level_xhigh",
      "thinking_level_minimal",
      "thinking_level_low",
      "thinking_level_high",
      "sync_output_cap",
      "thought_sig_turn1",
      "thought_sig_tamper",
    ]);
    expect(signal.status).toBe("ok");
    expect(signal.capturedCalls?.length).toBe(8);

    const full = await collectIdentitySignals([], {
      active: true,
      modelId: "gemini-4-neon",
      openai: { baseUrl: "proxy.local/v1", apiKey: "k" },
      gemini: { baseUrl: "proxy.local/v1beta", apiKey: "k" },
      send: {
        openai: async () => ({ ok: true, status: 200, json: { usage: { prompt_tokens: 40 } } }),
        gemini: async (_m, body) => {
          const tc = (body.generationConfig as { thinkingConfig?: Record<string, unknown> } | undefined)?.thinkingConfig;
          if (tc && "thinkingBudget" in tc) return make400("thinkingBudget rejected");
          if (tc?.thinkingLevel === "MINIMAL") return make400("MINIMAL rejected");
          return makeNativeOk({ withTextSig: true });
        },
      },
    });

    expect(full.geminiNative?.status).toBe("ok");
    expect(describeIdentitySignals(full).join("\n")).toContain("Gemini native");
  });

  it("stops early on safety refusal or dead endpoint", async () => {
    const dead = await collectGeminiNative("gemini-4-neon", async () => ({ ok: false, status: null, json: null, error: "timeout" }));
    expect(dead.status).toBe("endpoint_error");

    const refused = await collectGeminiNative("gemini-4-neon", async () => ({
      ok: true,
      status: 200,
      json: { promptFeedback: { blockReason: "SAFETY" } },
    }));
    expect(refused.status).toBe("refused");
  });
});
