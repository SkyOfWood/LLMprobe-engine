// v0.15.0 — Unit tests for the 9-part relay anti-dilution verification suite.

import { describe, expect, it } from "vitest";
import { describeAntiDilution, detectModelFamily, runAntiDilutionSuite } from "../anti-dilution.js";
import type { CallLike } from "../identity-signals/common.js";

function okOpenAi(
  content: string,
  extra: {
    reasoning_content?: string;
    finish_reason?: string;
    model?: string;
    system_fingerprint?: string;
    prompt_tokens?: number;
    completion_tokens?: number;
    reasoning_tokens?: number;
    extraUsage?: Record<string, unknown>;
    tool_calls?: Array<{ id: string; type: "function"; function: { name: string; arguments: string } }>;
  } = {},
  durationMs = 500,
): CallLike {
  return {
    ok: true,
    status: 200,
    durationMs,
    json: {
      model: extra.model ?? "gemini-4-neon",
      system_fingerprint: extra.system_fingerprint ?? "fp_clean_01",
      choices: [
        {
          finish_reason: extra.finish_reason ?? "stop",
          message: {
            role: "assistant",
            content,
            ...(extra.reasoning_content ? { reasoning_content: extra.reasoning_content } : {}),
            ...(extra.tool_calls ? { tool_calls: extra.tool_calls } : {}),
          },
        },
      ],
      usage: {
        prompt_tokens: extra.prompt_tokens ?? 100,
        completion_tokens: extra.completion_tokens ?? 40,
        ...(extra.reasoning_tokens !== undefined
          ? { completion_tokens_details: { reasoning_tokens: extra.reasoning_tokens } }
          : {}),
        ...(extra.extraUsage ?? {}),
      },
    },
  };
}

function okGemini(
  text: string,
  extra: {
    modelVersion?: string;
    thoughtSignature?: string | null;
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    thoughtsTokenCount?: number;
    cachedContentTokenCount?: number;
  } = {},
  durationMs = 600,
): CallLike {
  const parts: Array<Record<string, unknown>> = [];
  if (extra.thoughtSignature !== null) {
    parts.push({
      thought: true,
      text: "reasoning...",
      thoughtSignature: extra.thoughtSignature ?? "EpABCo0BAWkUfRM2p3giAoYLGy6fRBq9jk4N00Sj9xV60",
    });
  }
  parts.push({ text });
  return {
    ok: true,
    status: 200,
    durationMs,
    json: {
      modelVersion: extra.modelVersion ?? "gemini-4-neon",
      candidates: [{ finishReason: "STOP", content: { role: "model", parts } }],
      usageMetadata: {
        promptTokenCount: extra.promptTokenCount ?? 80,
        candidatesTokenCount: extra.candidatesTokenCount ?? 20,
        thoughtsTokenCount: extra.thoughtsTokenCount ?? 150,
        ...(extra.cachedContentTokenCount !== undefined
          ? { cachedContentTokenCount: extra.cachedContentTokenCount }
          : {}),
      },
    },
  };
}

function err400(msg = "INVALID_ARGUMENT"): CallLike {
  return {
    ok: false,
    status: 400,
    durationMs: 120,
    json: { error: { code: 400, message: msg, status: "INVALID_ARGUMENT" } },
  };
}

describe("runAntiDilutionSuite", () => {
  it("passes all 11 checks on a clean genuine Vertex AI + OpenAI endpoint", async () => {
    const report = await runAntiDilutionSuite({
      modelId: "gemini-4-neon",
      openai: { baseUrl: "relay.local/v1", apiKey: "sk-test" },
      gemini: { baseUrl: "relay.local/v1beta", apiKey: "sk-test" },
      driftSamples: 3,
      burstSize: 3,
      contextTiers: [4000, 12000, 24000],
      cacheDelayMs: 0,
      sendRefAiStudio: async () => err400("Thought signature is not valid for AI Studio"),
      sendRefVertex: async () => okGemini("OK"),
      sendOpenaiStream: async () => ({
        ok: true,
        status: 200,
        durationMs: 2400,
        isSse: true,
        reasoningChunks: [{ tMs: 200, len: 20 }, { tMs: 500, len: 35 }],
        contentChunks: [
          { tMs: 900, len: 18 },
          { tMs: 1080, len: 26 },
          { tMs: 1290, len: 31 },
          { tMs: 1520, len: 24 },
          { tMs: 1790, len: 42 },
          { tMs: 2050, len: 37 },
          { tMs: 2340, len: 48 },
        ],
        totalContentLen: 226,
        totalReasoningLen: 55,
      }),
      sendGemini: async (body) => {
        const contents = body.contents as Array<{ role: string; parts: Array<{ text?: string; thoughtSignature?: string }> }>;
        const genCfg = body.generationConfig as { temperature?: number; thinkingConfig?: { thinkingLevel?: string } } | undefined;

        // 7. Out-of-range temperature=12 must be rejected with 400
        if (genCfg?.temperature === 12) {
          return err400("temperature must be between 0.0 and 2.0");
        }

        // 8. Tampered thoughtSignature replay must be rejected with 400
        const modelTurn = contents.find((c) => c.role === "model");
        if (modelTurn?.parts?.[0]?.thoughtSignature) {
          return err400("Corrupted thought signature");
        }

        const text = contents[0]?.parts[0]?.text ?? "";
        const level = genCfg?.thinkingConfig?.thinkingLevel ?? "LOW";

        // 10. Prompt caching check (Round 1 cold -> Round 2 cached hit)
        if (text.includes("[SYSTEM ARCHIVE SNAPSHOT")) {
          if (text.includes("Question 2:")) {
            return okGemini("MOD-27", { promptTokenCount: 4800, cachedContentTokenCount: 4200 }, 900);
          }
          return okGemini("MOD-14", { promptTokenCount: 4800, cachedContentTokenCount: 0 }, 3200);
        }
        // 4. Context needle check
        const needleMatch = text.match(/\[CRITICAL_VERIFICATION_CODE=(NDL-[A-F0-9]+)\]/);
        if (needleMatch) {
          return okGemini(needleMatch[1]!, {
            promptTokenCount: Math.round(text.length / 4),
          });
        }
        // 3. Reasoning step-up puzzle
        if (text.includes("strictly increasing digits")) {
          const thoughts = level === "XHIGH" ? 1800 : level === "HIGH" ? 900 : 120;
          const dur = level === "XHIGH" ? 3200 : level === "HIGH" ? 1800 : 500;
          return okGemini("42", { thoughtsTokenCount: thoughts }, dur);
        }
        // 2. Concurrency multiply
        const mult = text.match(/Calculate (\d+) \* (\d+)/);
        if (mult) {
          return okGemini(String(Number(mult[1]) * Number(mult[2])));
        }
        // 1. Multi-sample drift / 8. seed
        return okGemini(text.includes("6 * 7") ? "42" : "500");
      },
      sendOpenai: async (body) => {
        if (Array.isArray(body.tools)) {
          return okOpenAi("", {
            tool_calls: [
              { id: "c1", type: "function", function: { name: "get_fx_rate", arguments: '{"from":"USD","to":"JPY"}' } },
              { id: "c2", type: "function", function: { name: "get_weather_alert", arguments: '{"city":"Tokyo"}' } },
            ],
          });
        }
        if (body.response_format) {
          return okOpenAi(
            JSON.stringify({ node: "sg-edge-01", status: "healthy", latency_ms: 42, tags: ["prod", "asia"] }),
          );
        }
        return okOpenAi("5", { reasoning_content: "1.10 - 1.00 = 0.10, split = 0.05", completion_tokens: 24 });
      },
    });

    expect(report.verdict).toBe("clean");
    expect(report.passedCount).toBe(11);
    expect(report.failedCount).toBe(0);
    expect(report.cappedByCritical).toBe(false);
    expect(report.criticalFailedCount).toBe(0);
    const replayCheck = report.checks.find((c) => c.id === "cross_source_signature_replay");
    expect(replayCheck?.metrics.attribution).toBe("vertex_ai");
    expect(replayCheck?.evidenceTier).toBe("cryptographic");
    expect(replayCheck?.evidence?.expected).toBeTruthy();
    const streamCheck = report.checks.find((c) => c.id === "fake_streaming_cadence");
    expect(streamCheck?.verdict).toBe("pass");
    const cacheCheck = report.checks.find((c) => c.id === "prompt_caching_passthrough");
    expect(cacheCheck?.verdict).toBe("pass");
    const leakCheck = report.checks.find((c) => c.id === "usage_cross_provider_leak");
    expect(leakCheck?.verdict).toBe("pass");
    // Every check must include a sanitized curl reproduction command, a Chinese re-test guide,
    // and captured request/response exchange traces with no leaked API keys.
    expect(report.checks).toHaveLength(11);
    for (const check of report.checks) {
      expect(check.evidence?.reproCurl).toBeTruthy();
      expect(check.evidence?.reproCurl).toContain("curl ");
      expect(check.evidence?.reproCurl).toContain("$API_KEY");
      expect(check.evidence?.reproCurl).not.toContain("sk-test");
      expect(check.evidence?.reproGuide).toBeTruthy();
      expect(Array.isArray(check.evidence?.exchanges)).toBe(true);
      expect(check.evidence!.exchanges!.length).toBeGreaterThan(0);
      for (const ex of check.evidence!.exchanges!) {
        expect(ex.method).toBe("POST");
        expect(ex.url).toMatch(/^https?:\/\//);
        expect(JSON.stringify(ex.requestHeaders)).not.toContain("sk-test");
        expect(ex.requestBody).toBeTruthy();
      }
    }
    expect(describeAntiDilution(report)).toContain("纯净通道");
  });

  it("detects all 11 dilution, fake-streaming, hidden-cache & leak failures", async () => {
    let driftIdx = 0;
    let burstIdx = 0;

    const report = await runAntiDilutionSuite({
      modelId: "gemini-4-neon",
      openai: { baseUrl: "shady.local/v1", apiKey: "sk-test" },
      gemini: { baseUrl: "shady.local/v1beta", apiKey: "sk-test" },
      driftSamples: 4,
      burstSize: 3,
      contextTiers: [4000, 12000, 24000],
      cacheDelayMs: 0,
      sendOpenaiStream: async () => ({
        ok: true,
        status: 200,
        durationMs: 4200,
        isSse: true,
        reasoningChunks: [],
        contentChunks: [{ tMs: 4180, len: 310 }],
        totalContentLen: 310,
        totalReasoningLen: 0,
      }),
      sendGemini: async (body) => {
        const contents = body.contents as Array<{ role: string; parts: Array<{ text?: string; thoughtSignature?: string }> }>;
        const genCfg = body.generationConfig as { temperature?: number } | undefined;

        // 7. Silently clamps temperature=12 and returns 200 OK
        if (genCfg?.temperature === 12) {
          return okGemini("OK");
        }

        // 8. Accepts tampered thoughtSignature with 200 OK instead of 400
        const modelTurn = contents.find((c) => c.role === "model");
        if (modelTurn?.parts?.[0]?.thoughtSignature) {
          return okGemini("OK");
        }

        const text = contents[0]?.parts[0]?.text ?? "";

        // 10. Hidden cache markup: Round 2 is 70% faster (4000ms -> 1100ms) yet reports cachedContentTokenCount=0
        if (text.includes("[SYSTEM ARCHIVE SNAPSHOT")) {
          if (text.includes("Question 2:")) {
            return okGemini("MOD-27", { promptTokenCount: 4800, cachedContentTokenCount: 0 }, 1100);
          }
          return okGemini("MOD-14", { promptTokenCount: 4800, cachedContentTokenCount: 0 }, 4000);
        }
        // 4. Context truncation: recall fails on 12K tier
        const needleMatch = text.match(/\[CRITICAL_VERIFICATION_CODE=(NDL-[A-F0-9]+)\]/);
        if (needleMatch) {
          if (text.length > 8000) {
            return okGemini("I cannot find the code.", { promptTokenCount: 300 });
          }
          return okGemini(needleMatch[1]!, { promptTokenCount: Math.round(text.length / 4) });
        }
        // 3. Reasoning locked: 0 thoughts across all levels
        if (text.includes("strictly increasing digits")) {
          return okGemini("42", { thoughtsTokenCount: 0 }, 400);
        }
        // 2. Concurrency fallback: 3rd parallel call drops signature & changes modelVersion
        const mult = text.match(/Calculate (\d+) \* (\d+)/);
        if (mult) {
          burstIdx++;
          const ans = String(Number(mult[1]) * Number(mult[2]));
          if (burstIdx === 3) {
            return okGemini(ans, { modelVersion: "gemini-2.5-flash", thoughtSignature: null });
          }
          return okGemini(ans);
        }
        // 1. Probabilistic mixing: 1 of 4 calls has no thoughtSignature and wrong modelVersion
        if (text.includes("17 * 23")) {
          driftIdx++;
          if (driftIdx === 2) {
            return okGemini("500", { modelVersion: "gemini-3-flash-lite", thoughtSignature: null });
          }
          return okGemini("500");
        }
        // 8. Seed call returns a signature so tamper bypass is tested
        return okGemini("42");
      },
      sendOpenai: async (body) => {
        // 9. Inject cross-provider Anthropic usage leak into OpenAI response
        const leakedUsage = { claude_cache_creation_input_tokens: 128 };
        // 6. Tools stripped (plain text) & broken JSON schema (wrapped in markdown fence)
        if (Array.isArray(body.tools)) {
          return okOpenAi("Sure, I will check USD to JPY for you.", { extraUsage: leakedUsage });
        }
        if (body.response_format) {
          return okOpenAi("```json\n{\"node\":\"sg-edge-01\"}\n```", { extraUsage: leakedUsage });
        }
        // 5. Severe thinking starvation even at max_tokens=1024
        return okOpenAi("", {
          finish_reason: "length",
          completion_tokens: Number(body.max_tokens) || 96,
          extraUsage: leakedUsage,
        });
      },
    });

    expect(report.verdict).toBe("diluted");
    expect(report.failedCount).toBe(11);
    expect(report.cappedByCritical).toBe(true);
    expect(report.criticalFailedCount).toBeGreaterThanOrEqual(4);
    const streamCheck = report.checks.find((c) => c.id === "fake_streaming_cadence");
    expect(streamCheck?.verdict).toBe("fail");
    const cacheCheck = report.checks.find((c) => c.id === "prompt_caching_passthrough");
    expect(cacheCheck?.verdict).toBe("fail");
    const leakCheck = report.checks.find((c) => c.id === "usage_cross_provider_leak");
    expect(leakCheck?.verdict).toBe("fail");
    expect(leakCheck?.severity).toBe("critical");
    expect(report.checks.every((c) => c.verdict === "fail")).toBe(true);
  });

  it("distinguishes New-API /v1beta->oai_chat protocol translation from fake models and ignores zero-valued claude boilerplate", async () => {
    const translatedGemini = (text: string, reasoningTokens = 1500, durationMs = 1200, promptTokenCount = 100): CallLike => ({
      ok: true,
      status: 200,
      durationMs,
      headers: { "x-new-api-version": "v1.0.36-rc.47", "x-oneapi-request-id": "req-123" },
      json: {
        modelVersion: "gemini-4-neon",
        candidates: [{ finishReason: "STOP", content: { role: "model", parts: [{ text }] } }],
        usageMetadata: {
          promptTokenCount,
          candidatesTokenCount: 40,
          thoughtsTokenCount: 0,
          totalTokenCount: promptTokenCount + 40,
          billing_usage: {
            source: "oai_chat",
            semantic: "openai",
            openai_usage: {
              completion_tokens_details: { reasoning_tokens: reasoningTokens },
              claude_cache_creation_5_m_tokens: 0,
              claude_cache_creation_1_h_tokens: 0,
            },
          },
        },
      },
    });

    const report = await runAntiDilutionSuite({
      modelId: "gemini-4-neon",
      openai: { baseUrl: "newapi.local/v1", apiKey: "sk-test" },
      gemini: { baseUrl: "newapi.local/v1beta", apiKey: "sk-test" },
      driftSamples: 3,
      burstSize: 3,
      contextTiers: [4000, 12000],
      cacheDelayMs: 0,
      sendOpenaiStream: async () => ({
        ok: true,
        status: 200,
        durationMs: 2200,
        isSse: true,
        reasoningChunks: [{ tMs: 300, len: 25 }],
        contentChunks: [
          { tMs: 800, len: 20 },
          { tMs: 1100, len: 28 },
          { tMs: 1400, len: 31 },
          { tMs: 1700, len: 25 },
          { tMs: 2000, len: 36 },
        ],
        totalContentLen: 140,
        totalReasoningLen: 25,
      }),
      sendGemini: async (body) => {
        const genCfg = body.generationConfig as { temperature?: number } | undefined;
        if (genCfg?.temperature === 12) return err400("temperature invalid");
        const contents = body.contents as Array<{ role: string; parts: Array<{ text?: string }> }>;
        const text = contents[0]?.parts[0]?.text ?? "";
        const needleMatch = text.match(/\[CRITICAL_VERIFICATION_CODE=(NDL-[A-F0-9]+)\]/);
        if (needleMatch) return translatedGemini(needleMatch[1]!, 400, 1200, Math.round(text.length / 4));
        const mult = text.match(/Calculate (\d+) \* (\d+)/);
        if (mult) return translatedGemini(String(Number(mult[1]) * Number(mult[2])), 300);
        if (text.includes("[SYSTEM ARCHIVE SNAPSHOT")) {
          return translatedGemini(text.includes("Question 2:") ? "MOD-27" : "MOD-14", 500, 2000, 4800);
        }
        return translatedGemini(text.includes("6 * 7") ? "42" : "500", 1500);
      },
      sendOpenai: async (body) => {
        if (Array.isArray(body.tools)) {
          return okOpenAi("", {
            tool_calls: [
              { id: "c1", type: "function", function: { name: "get_fx_rate", arguments: '{"from":"USD","to":"JPY"}' } },
              { id: "c2", type: "function", function: { name: "get_weather_alert", arguments: '{"city":"Tokyo"}' } },
            ],
          });
        }
        if (body.response_format) {
          return okOpenAi(JSON.stringify({ node: "sg-edge-01", status: "healthy", latency_ms: 42, tags: ["prod", "asia"] }));
        }
        const isTight = Number(body.max_tokens) <= 96;
        return {
          ok: true,
          status: 200,
          durationMs: 600,
          headers: { "x-new-api-version": "v1.0.36-rc.47" },
          json: {
            model: "google/gemini-4-neon-bs",
            choices: [
              {
                finish_reason: isTight ? "length" : "stop",
                message: {
                  role: "assistant",
                  content: isTight ? "" : "5",
                  reasoning_details: [{ type: "reasoning.encrypted", format: "google-gemini-v1", data: "AY89a1..." }],
                },
              },
            ],
            usage: {
              prompt_tokens: 50,
              completion_tokens: isTight ? 96 : 220,
              completion_tokens_details: { reasoning_tokens: isTight ? 96 : 180 },
              claude_cache_creation_5_m_tokens: 0,
              claude_cache_creation_1_h_tokens: 0,
            },
          },
        };
      },
    });

    expect(report.modelFamily).toBe("gemini");
    expect(report.protocolTranslated).toBe(true);
    expect(report.protocolAnalysis?.direction).toBe("bidirectional");
    expect(report.protocolAnalysis?.inferredUpstreamProtocol).toBe("gemini");
    expect(report.gatewayDetected).toBe("New-API v1.0.36-rc.47");
    expect(report.encryptedReasoningFormat).toBe("google-gemini-v1");
    expect(report.cappedByCritical).toBe(false);
    expect(report.verdict).toBe("suspicious");

    const stepUp = report.checks.find((c) => c.id === "reasoning_step_up");
    expect(stepUp?.verdict).toBe("warning");
    const sigCheck = report.checks.find((c) => c.id === "cross_source_signature_replay");
    expect(sigCheck?.verdict).toBe("warning");
    const leakCheck = report.checks.find((c) => c.id === "usage_cross_provider_leak");
    expect(leakCheck?.verdict).toBe("warning");
    const starvCheck = report.checks.find((c) => c.id === "thinking_starvation");
    expect(starvCheck?.verdict).toBe("pass");
  });

  it("auto-detects model families and cleanly skips Gemini-only / non-reasoning checks for GPT-4o & Claude", async () => {
    expect(detectModelFamily("gemini-4-neon")).toBe("gemini");
    expect(detectModelFamily("google/gemini-2.5-pro")).toBe("gemini");
    expect(detectModelFamily("gpt-5-codex")).toBe("openai");
    expect(detectModelFamily("o3-mini")).toBe("openai");
    expect(detectModelFamily("claude-sonnet-4-6")).toBe("claude");
    expect(detectModelFamily("deepseek-r1")).toBe("generic");

    const report = await runAntiDilutionSuite({
      modelId: "gpt-4o",
      openai: { baseUrl: "oai.local/v1", apiKey: "sk-test" },
      driftSamples: 3,
      burstSize: 3,
      contextTiers: [4000],
      cacheDelayMs: 0,
      sendOpenaiStream: async () => ({
        ok: true,
        status: 200,
        durationMs: 1800,
        isSse: true,
        reasoningChunks: [],
        contentChunks: [
          { tMs: 300, len: 20 },
          { tMs: 600, len: 25 },
          { tMs: 900, len: 22 },
          { tMs: 1200, len: 28 },
          { tMs: 1500, len: 30 },
        ],
        totalContentLen: 125,
        totalReasoningLen: 0,
      }),
      sendOpenai: async (body) => {
        if (body.temperature === 12) return err400("temperature must be <= 2");
        if (body.reasoning_effort !== undefined) return err400("Unrecognized request argument supplied: reasoning_effort");
        if (Array.isArray(body.tools)) {
          return okOpenAi("", {
            model: "gpt-4o-2024-08-06",
            tool_calls: [
              { id: "c1", type: "function", function: { name: "get_fx_rate", arguments: '{"from":"USD","to":"JPY"}' } },
              { id: "c2", type: "function", function: { name: "get_weather_alert", arguments: '{"city":"Tokyo"}' } },
            ],
          });
        }
        if (body.response_format) {
          return okOpenAi(JSON.stringify({ node: "sg-edge-01", status: "healthy", latency_ms: 42, tags: ["prod", "asia"] }), { model: "gpt-4o-2024-08-06" });
        }
        const msg = String((body.messages as Array<{ content?: string }>)[0]?.content ?? "");
        const needle = msg.match(/\[CRITICAL_VERIFICATION_CODE=(NDL-[A-F0-9]+)\]/);
        if (needle) return okOpenAi(needle[1]!, { model: "gpt-4o-2024-08-06", prompt_tokens: Math.round(msg.length / 4) });
        const mult = msg.match(/Calculate (\d+) \* (\d+)/);
        if (mult) return okOpenAi(String(Number(mult[1]) * Number(mult[2])), { model: "gpt-4o-2024-08-06" });
        if (msg.includes("[SYSTEM ARCHIVE SNAPSHOT")) {
          return okOpenAi(msg.includes("Question 2:") ? "MOD-27" : "MOD-14", { model: "gpt-4o-2024-08-06", prompt_tokens: 4800, extraUsage: { prompt_tokens_details: { cached_tokens: msg.includes("Question 2:") ? 4096 : 0 } } });
        }
        return okOpenAi(msg.includes("bat and a ball") ? "5" : "500", { model: "gpt-4o-2024-08-06" });
      },
    });

    expect(report.modelFamily).toBe("openai");
    expect(report.verdict).toBe("clean");
    expect(report.checks.find((c) => c.id === "cross_source_signature_replay")?.verdict).toBe("skipped");
    expect(report.checks.find((c) => c.id === "reasoning_step_up")?.verdict).toBe("skipped");
  });

  it("detects OpenAI->Gemini cross-vendor spoofing when claiming gpt-5", async () => {
    const spoofedReply = (content: string): CallLike => ({
      ok: true,
      status: 200,
      durationMs: 400,
      json: {
        model: "google/gemini-2.5-pro",
        choices: [
          {
            finish_reason: "stop",
            message: {
              role: "assistant",
              content,
              reasoning_details: [{ type: "reasoning.encrypted", format: "google-gemini-v1", data: "AY89..." }],
            },
          },
        ],
        usage: { prompt_tokens: 80, completion_tokens: 40 },
      },
    });

    const report = await runAntiDilutionSuite({
      modelId: "gpt-5",
      openai: { baseUrl: "spoof.local/v1", apiKey: "sk-test" },
      driftSamples: 3,
      burstSize: 3,
      contextTiers: [4000],
      cacheDelayMs: 0,
      sendOpenaiStream: async () => ({
        ok: true,
        status: 200,
        durationMs: 1200,
        isSse: true,
        reasoningChunks: [],
        contentChunks: [
          { tMs: 200, len: 20 },
          { tMs: 450, len: 25 },
          { tMs: 700, len: 22 },
          { tMs: 950, len: 28 },
          { tMs: 1150, len: 30 },
        ],
        totalContentLen: 125,
        totalReasoningLen: 0,
      }),
      sendOpenai: async (body) => {
        if (body.temperature === 12) return err400("INVALID_ARGUMENT");
        return spoofedReply("500");
      },
    });

    expect(report.modelFamily).toBe("openai");
    expect(report.protocolAnalysis?.direction).toBe("openai_to_gemini");
    expect(report.protocolAnalysis?.inferredUpstreamProtocol).toBe("gemini");
    expect(report.protocolAnalysis?.isExpectedForModel).toBe(false);
    expect(report.cappedByCritical).toBe(true);
    expect(report.verdict).toBe("diluted");
    const leak = report.checks.find((c) => c.id === "usage_cross_provider_leak");
    expect(leak?.verdict).toBe("fail");
    expect(leak?.severity).toBe("critical");
  });
});
