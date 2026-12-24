"use strict";
// v0.12.0 — collectIdentitySignals: passive by default (zero requests), active only when asked, chosen by the claim.
Object.defineProperty(exports, "__esModule", { value: true });
const vitest_1 = require("vitest");
const run_js_1 = require("../identity-signals/run.js");
const describe_js_1 = require("../identity-signals/describe.js");
const claude_tokenizer_class_js_1 = require("../identity-signals/claude-tokenizer-class.js");
const tokenizer_diff_js_1 = require("../identity-signals/tokenizer-diff.js");
const probe_suite_js_1 = require("../probe-suite.js");
const tokenizer_diff_js_2 = require("../identity-signals/tokenizer-diff.js");
const items = [
    { probeId: tokenizer_diff_js_1.TOKENIZER_DIFF_REF, status: "done", inputTokens: 60 },
    ...Object.entries(claude_tokenizer_class_js_1.CLAUDE_TOKENIZER_VECTORS.old).map(([probeId, d]) => ({ probeId, status: "done", inputTokens: 60 + d })),
];
const ep = { baseUrl: "https://example.invalid/v1", apiKey: "test" };
(0, vitest_1.describe)("collectIdentitySignals", () => {
    (0, vitest_1.it)("every tokenizer-difference probe exists in the suite", () => {
        const ids = new Set(probe_suite_js_1.PROBE_SUITE.map((p) => p.id));
        for (const id of [tokenizer_diff_js_1.TOKENIZER_DIFF_REF, ...tokenizer_diff_js_2.TOKENIZER_DIFF_PROBES])
            (0, vitest_1.expect)(ids.has(id)).toBe(true);
    });
    (0, vitest_1.it)("passive by default: no request is sent", async () => {
        let calls = 0;
        const send = { openai: async () => { calls++; return { ok: true, status: 200, json: {} }; } };
        const s = await (0, run_js_1.collectIdentitySignals)(items, { modelId: "claude-opus-4-6", openai: ep, send });
        (0, vitest_1.expect)(calls).toBe(0);
        (0, vitest_1.expect)(s.claudeTokenizer.tokenizer).toBe("old");
        (0, vitest_1.expect)(s.claudeApiBehavior).toBeUndefined();
        (0, vitest_1.expect)((0, describe_js_1.describeIdentitySignals)(s).join("\n")).toContain("old (4.5 / 4.6 generation)");
    });
    (0, vitest_1.it)("Claude claim without an Anthropic endpoint skips the Claude active signals", async () => {
        let calls = 0;
        const s = await (0, run_js_1.collectIdentitySignals)(items, {
            active: true, modelId: "claude-opus-4-6", openai: ep,
            send: { openai: async () => { calls++; return { ok: true, status: 200, json: {} }; } },
        });
        (0, vitest_1.expect)(calls).toBe(0);
        (0, vitest_1.expect)(s.claudeApiBehavior).toBeUndefined();
    });
    (0, vitest_1.it)("Claude claim with an Anthropic endpoint: behaviour, output cap and signature header", async () => {
        const seen = [];
        const s = await (0, run_js_1.collectIdentitySignals)(items, {
            active: true, modelId: "claude-opus-4-6", openai: ep, anthropic: ep,
            send: {
                anthropic: async (body) => {
                    seen.push(body);
                    if (body.thinking && body.thinking.type === "between_tools")
                        return { ok: false, status: 400, json: { error: { message: "thinking.type: is not supported for this model" } } };
                    if (body.max_tokens === 10000000)
                        return { ok: false, status: 400, json: { error: { message: "max_tokens: 10000000 > 128000, which is the maximum allowed number of output tokens for claude-opus-4-6" } } };
                    return { ok: true, status: 200, json: { content: [{ type: "text", text: "OK" }] } };
                },
            },
        });
        (0, vitest_1.expect)(s.claudeApiBehavior?.status).toBe("ok");
        (0, vitest_1.expect)(s.claudeOutputCap).toMatchObject({ kind: "cap", cap: 128000, namedModel: "anthropic/claude-opus-4.6" });
        (0, vitest_1.expect)(s.claudeSignatureHeader).toBeNull();
        (0, vitest_1.expect)(seen.length).toBeGreaterThanOrEqual(4);
    });
    (0, vitest_1.it)("GPT claim runs the GPT probe; Gemini claim runs the two Gemini requests", async () => {
        const gpt = await (0, run_js_1.collectIdentitySignals)([], {
            active: true, modelId: "gpt-5.6-sol", openai: ep,
            send: { openai: async () => ({ ok: true, status: 200, json: { choices: [{ message: { content: "x" } }], usage: { completion_tokens: 3 } } }) },
        });
        (0, vitest_1.expect)(gpt.openaiIdentity?.outcome).toBe("swallowed");
        const gem = await (0, run_js_1.collectIdentitySignals)([], {
            active: true, modelId: "gemini-4-neon", openai: ep,
            send: { openai: async (body) => (body.max_tokens === 65537 ? { ok: false, status: 400, json: { error: { message: "too large" } } } : { ok: true, status: 200, json: { usage: { prompt_tokens: 7 } } }) },
        });
        (0, vitest_1.expect)(gem.geminiActive?.notG4).toEqual(["short_tokens", "output_cap"]);
        (0, vitest_1.expect)(gem.geminiJudgement).toMatchObject({ outcome: "other_generation", source: "active" });
    });
});
//# sourceMappingURL=identity-signals-run.test.js.map