"use strict";
// v0.13.0 — Unit tests for Gemini 4 native protocol deep probes (--gemini-base-url).
Object.defineProperty(exports, "__esModule", { value: true });
const vitest_1 = require("vitest");
const gemini_identity_js_1 = require("../identity-signals/gemini-identity.js");
const transport_js_1 = require("../identity-signals/transport.js");
const gemini_native_js_1 = require("../identity-signals/gemini-native.js");
const run_js_1 = require("../identity-signals/run.js");
const describe_js_1 = require("../identity-signals/describe.js");
const SAMPLE_SIG = "QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVowMTIzNDU2Nzg5";
function makeNativeOk(opts = {}) {
    const promptTokenCount = opts.prompt ?? 20;
    const candidatesTokenCount = opts.candidates ?? 15;
    const thoughtsTokenCount = opts.thoughts ?? 80;
    const totalTokenCount = opts.total ?? (promptTokenCount + candidatesTokenCount + thoughtsTokenCount);
    const parts = [];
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
    }
    else {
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
function make400(message) {
    return {
        ok: false,
        status: 400,
        rawBody: JSON.stringify({ error: { code: 400, status: "INVALID_ARGUMENT", message } }),
        json: { error: { code: 400, status: "INVALID_ARGUMENT", message } },
    };
}
(0, vitest_1.describe)("Gemini 4 model naming & URL normalization", () => {
    (0, vitest_1.it)("recognizes gemini-helium as Gemini 4 generation", () => {
        (0, vitest_1.expect)((0, gemini_identity_js_1.geminiClaim)("gemini-helium")).toEqual({ gen: "g4", sub: "helium" });
        (0, vitest_1.expect)((0, gemini_identity_js_1.geminiClaim)("google/gemini-helium")).toEqual({ gen: "g4", sub: "helium" });
        (0, vitest_1.expect)((0, gemini_identity_js_1.geminiClaim)("gemini-4-carbon")).toEqual({ gen: "g4", sub: "carbon" });
        (0, vitest_1.expect)((0, gemini_identity_js_1.geminiClaim)("gemini-4-argon")).toEqual({ gen: "g4", sub: "argon" });
    });
    (0, vitest_1.it)("normalizes native generateContent endpoint paths", () => {
        (0, vitest_1.expect)((0, transport_js_1.buildGeminiGenerateContentUrl)("gemini-api.local", "gemini-4-neon"))
            .toBe("gemini-api.local/v1beta/models/gemini-4-neon:generateContent");
        (0, vitest_1.expect)((0, transport_js_1.buildGeminiGenerateContentUrl)("gemini-api.local/v1beta/", "google/gemini-helium"))
            .toBe("gemini-api.local/v1beta/models/gemini-helium:generateContent");
        (0, vitest_1.expect)((0, transport_js_1.buildGeminiGenerateContentUrl)("proxy.local/v1beta/models", "models/gemini-4-carbon"))
            .toBe("proxy.local/v1beta/models/gemini-4-carbon:generateContent");
    });
});
(0, vitest_1.describe)("Gemini 4 usageMetadata inspection", () => {
    (0, vitest_1.it)("validates equation and modality details", () => {
        const ok = (0, gemini_native_js_1.inspectGeminiUsageMetadata)(makeNativeOk({ prompt: 12, candidates: 18, thoughts: 70, total: 100 }).json);
        (0, vitest_1.expect)(ok).toMatchObject({ valid: true, equationHolds: true, hasPromptTokensDetails: true, hasThoughtsTokenCount: true });
        const bad = (0, gemini_native_js_1.inspectGeminiUsageMetadata)(makeNativeOk({ prompt: 12, candidates: 18, thoughts: 70, total: 999 }).json);
        (0, vitest_1.expect)(bad).toMatchObject({ valid: false, equationHolds: false });
    });
});
(0, vitest_1.describe)("Gemini 4 native protocol decision matrix", () => {
    (0, vitest_1.it)("confirms genuine gemini-4-neon (thinkingBudget 400, XHIGH 200, MINIMAL 400, sync40k 200, tamper 400)", () => {
        const res = (0, gemini_native_js_1.decideGeminiNative)("gemini-4-neon", {
            thinking_budget_reject: make400("thinkingBudget is not supported on Gemini 4; use thinkingLevel"),
            thinking_level_xhigh: makeNativeOk({ thoughts: 320, withThoughtPart: true, withTextSig: true }),
            thinking_level_minimal: make400("thinkingLevel MINIMAL is not supported for this model"),
            thinking_level_low: makeNativeOk({ thoughts: 45, durationMs: 300 }),
            thinking_level_high: makeNativeOk({ thoughts: 260, durationMs: 1100, withThoughtPart: true, withTextSig: true }),
            sync_output_cap: makeNativeOk(),
            thought_sig_turn1: makeNativeOk({ functionCalls: [{ name: "get_weather", args: { city: "Tokyo" }, withSig: true }] }),
            thought_sig_tamper: make400("Function call is missing a thought_signature in functionCall parts"),
        });
        (0, vitest_1.expect)(res.status).toBe("ok");
        (0, vitest_1.expect)(res.thinkingBudgetRejected).toBe(true);
        (0, vitest_1.expect)(res.thinkingLevels.xhigh).toBe("accepted");
        (0, vitest_1.expect)(res.thinkingLevels.minimal).toBe("rejected");
        (0, vitest_1.expect)(res.thinkingLevels.stepDetected).toBe(true);
        (0, vitest_1.expect)(res.thoughtSignature.presentInText).toBe(true);
        (0, vitest_1.expect)(res.thoughtSignature.presentInFunctionCall).toBe(true);
        (0, vitest_1.expect)(res.thoughtSignature.tamperRejected).toBe(true);
        (0, vitest_1.expect)(res.syncOutputCap40k).toBe("accepted");
        (0, vitest_1.expect)(res.inferredModels).toEqual(["gemini-4-neon", "gemini-4-hydrogen"]);
        (0, vitest_1.expect)(res.contradictions).toEqual([]);
    });
    (0, vitest_1.it)("narrows uniquely to gemini-helium when MINIMAL is accepted", () => {
        const res = (0, gemini_native_js_1.decideGeminiNative)("gemini-helium", {
            thinking_budget_reject: make400("INVALID_ARGUMENT: thinkingBudget not supported"),
            thinking_level_xhigh: makeNativeOk({ thoughts: 150, withTextSig: true }),
            thinking_level_minimal: makeNativeOk({ thoughts: 0 }),
            sync_output_cap: makeNativeOk(),
        });
        (0, vitest_1.expect)(res.inferredModels).toEqual(["gemini-helium"]);
        (0, vitest_1.expect)(res.contradictions).toEqual([]);
    });
    (0, vitest_1.it)("narrows uniquely to gemini-4-carbon when XHIGH and sync40k are rejected", () => {
        const res = (0, gemini_native_js_1.decideGeminiNative)("gemini-4-carbon", {
            thinking_budget_reject: make400("INVALID_ARGUMENT: thinkingBudget not supported"),
            thinking_level_xhigh: make400("XHIGH is not supported"),
            thinking_level_minimal: make400("MINIMAL is not supported"),
            sync_output_cap: make400("maxOutputTokens exceeds 32768"),
        });
        (0, vitest_1.expect)(res.inferredModels).toEqual(["gemini-4-carbon"]);
        (0, vitest_1.expect)(res.contradictions).toEqual([]);
    });
    (0, vitest_1.it)("flags contradictions when thinkingBudget or tampered thoughtSignature is accepted with 200", () => {
        const res = (0, gemini_native_js_1.decideGeminiNative)("gemini-4-neon", {
            thinking_budget_reject: makeNativeOk(),
            thinking_level_xhigh: make400("XHIGH not supported"),
            thought_sig_turn1: makeNativeOk({ functionCalls: [{ name: "get_weather", args: { city: "Tokyo" }, withSig: false }] }),
            thought_sig_tamper: makeNativeOk(),
        });
        (0, vitest_1.expect)(res.thinkingBudgetRejected).toBe(false);
        (0, vitest_1.expect)(res.thoughtSignature.tamperRejected).toBe(false);
        (0, vitest_1.expect)(res.inferredModels).toEqual([]);
        (0, vitest_1.expect)(res.contradictions).toContain("thinking_budget_accepted");
        (0, vitest_1.expect)(res.contradictions).toContain("thought_signature_tamper_accepted");
        (0, vitest_1.expect)(res.contradictions).toContain("xhigh_rejected_for_neon");
    });
});
(0, vitest_1.describe)("collectGeminiNative & integration with collectIdentitySignals", () => {
    (0, vitest_1.it)("runs all 8 native steps including thoughtSignature tamper roundtrip and integrates with describeIdentitySignals", async () => {
        const seen = [];
        const signal = await (0, gemini_native_js_1.collectGeminiNative)("gemini-4-neon", async (probe) => {
            seen.push(probe);
            if (probe === "thinking_budget_reject" || probe === "thinking_level_minimal" || probe === "thought_sig_tamper") {
                return make400("INVALID_ARGUMENT: thought_signature / thinkingConfig");
            }
            if (probe === "thought_sig_turn1") {
                return makeNativeOk({ functionCalls: [{ name: "get_weather", args: { city: "Tokyo" }, withSig: true }] });
            }
            return makeNativeOk({ thoughts: probe === "thinking_level_low" ? 40 : 200, withThoughtPart: true, withTextSig: true });
        });
        (0, vitest_1.expect)(seen).toEqual([
            "thinking_budget_reject",
            "thinking_level_xhigh",
            "thinking_level_minimal",
            "thinking_level_low",
            "thinking_level_high",
            "sync_output_cap",
            "thought_sig_turn1",
            "thought_sig_tamper",
        ]);
        (0, vitest_1.expect)(signal.status).toBe("ok");
        (0, vitest_1.expect)(signal.capturedCalls?.length).toBe(8);
        const full = await (0, run_js_1.collectIdentitySignals)([], {
            active: true,
            modelId: "gemini-4-neon",
            openai: { baseUrl: "proxy.local/v1", apiKey: "k" },
            gemini: { baseUrl: "proxy.local/v1beta", apiKey: "k" },
            send: {
                openai: async () => ({ ok: true, status: 200, json: { usage: { prompt_tokens: 40 } } }),
                gemini: async (_m, body) => {
                    const tc = body.generationConfig?.thinkingConfig;
                    if (tc && "thinkingBudget" in tc)
                        return make400("thinkingBudget rejected");
                    if (tc?.thinkingLevel === "MINIMAL")
                        return make400("MINIMAL rejected");
                    return makeNativeOk({ withTextSig: true });
                },
            },
        });
        (0, vitest_1.expect)(full.geminiNative?.status).toBe("ok");
        (0, vitest_1.expect)((0, describe_js_1.describeIdentitySignals)(full).join("\n")).toContain("Gemini native");
    });
    (0, vitest_1.it)("stops early on safety refusal or dead endpoint", async () => {
        const dead = await (0, gemini_native_js_1.collectGeminiNative)("gemini-4-neon", async () => ({ ok: false, status: null, json: null, error: "timeout" }));
        (0, vitest_1.expect)(dead.status).toBe("endpoint_error");
        const refused = await (0, gemini_native_js_1.collectGeminiNative)("gemini-4-neon", async () => ({
            ok: true,
            status: 200,
            json: { promptFeedback: { blockReason: "SAFETY" } },
        }));
        (0, vitest_1.expect)(refused.status).toBe("refused");
    });
});
//# sourceMappingURL=gemini-native.test.js.map