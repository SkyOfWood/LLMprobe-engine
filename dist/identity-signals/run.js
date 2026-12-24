"use strict";
// src/identity-signals/run.ts — collects the identity signals of one run (v0.13.0).
//
// Passive (always, zero requests): the tokenizer differences of the probes the run already sent, the Claude tokenizer generation and the
// Gemini tokenizer generation.
// Active (opt-in, `active: true`), chosen by the claim, never retried, a refusal stops all of them:
//   · Claude claim + an Anthropic Messages endpoint: API behaviour (2–5 tiny requests, 15 s budget), output cap (1), one thinking request
//     whose signature header is read;
//   · GPT claim: the GPT identity probe (≤ 7 tiny requests in three stages);
//   · Gemini claim: short-sentence token count and output cap (2) via OpenAI-compatible endpoint, PLUS
//     when a native Gemini endpoint (--gemini-base-url) is supplied, Gemini 4 native protocol deep probes
//     (thinkingBudget reject, thinkingLevel matrix, thoughtSignature tamper, usageMetadata, sync 40k cap).
Object.defineProperty(exports, "__esModule", { value: true });
exports.collectIdentitySignals = collectIdentitySignals;
const common_js_1 = require("./common.js");
const tokenizer_diff_js_1 = require("./tokenizer-diff.js");
const claude_tokenizer_class_js_1 = require("./claude-tokenizer-class.js");
const claude_api_behavior_js_1 = require("./claude-api-behavior.js");
const claude_output_cap_js_1 = require("./claude-output-cap.js");
const claude_signature_header_js_1 = require("./claude-signature-header.js");
const openai_identity_js_1 = require("./openai-identity.js");
const gemini_identity_js_1 = require("./gemini-identity.js");
const gemini_native_js_1 = require("./gemini-native.js");
const transport_js_1 = require("./transport.js");
/** Extract every thinking signature from an Anthropic Messages body. */
function signaturesOf(json) {
    const out = [];
    const content = json?.content;
    if (Array.isArray(content)) {
        for (const b of content) {
            const sig = b?.signature;
            if (typeof sig === "string")
                out.push(sig);
        }
    }
    return out;
}
async function collectIdentitySignals(results, opts) {
    const claim = opts.claimedModel ?? opts.modelId;
    const tokenizerDiff = (0, tokenizer_diff_js_1.analyzeTokenizerDiff)(results);
    const claudeTokenizer = (0, claude_tokenizer_class_js_1.classifyClaudeTokenizer)(tokenizerDiff);
    const geminiTokenizer = (0, gemini_identity_js_1.classifyGeminiTokenizer)(tokenizerDiff);
    const out = { tokenizerDiff, claudeTokenizer, geminiTokenizer, geminiJudgement: (0, gemini_identity_js_1.judgeGeminiIdentity)(claim, geminiTokenizer) };
    if (!opts.active)
        return out;
    const sendOpenai = opts.send?.openai ?? ((body, t) => (0, transport_js_1.sendOpenaiChat)(opts.openai, body, t));
    const anth = opts.anthropic ?? null;
    const sendAnth = opts.send?.anthropic ?? (anth ? (body, h, t) => (0, transport_js_1.sendAnthropicMessages)(anth, body, h, t) : null);
    const gem = opts.gemini ?? null;
    const sendGem = opts.send?.gemini ?? (gem ? (m, body, t) => (0, transport_js_1.sendGeminiGenerateContent)(gem, m, body, t) : null);
    // Claude
    if ((0, common_js_1.canonicalClaudeId)(claim) && sendAnth && (0, claude_api_behavior_js_1.isClaudeApiBehaviorEligible)("anthropic", claim)) {
        const behavior = await (0, claude_api_behavior_js_1.collectClaudeApiBehavior)((probe, remainingMs) => {
            const { body, headers } = (0, claude_api_behavior_js_1.buildBehaviorRequest)(opts.modelId, probe);
            return sendAnth(body, headers, Math.min(claude_api_behavior_js_1.CLAUDE_API_BEHAVIOR_CALL_TIMEOUT_MS, remainingMs));
        });
        out.claudeApiBehavior = behavior;
        if (behavior.status === "ok") {
            const capRes = await sendAnth((0, claude_output_cap_js_1.buildOutputCapRequest)(opts.modelId), {}, claude_api_behavior_js_1.CLAUDE_API_BEHAVIOR_CALL_TIMEOUT_MS);
            out.claudeOutputCap = (0, claude_output_cap_js_1.classifyOutputCapResponse)(capRes);
            if (out.claudeOutputCap.kind !== "refused") {
                const thinkRes = await sendAnth({ model: opts.modelId, max_tokens: 1200, thinking: { type: "enabled", budget_tokens: 1024 }, messages: [{ role: "user", content: "What is 17 * 23? Answer with the number." }] }, {}, 30000);
                out.claudeSignatureHeader = (0, common_js_1.isRefusal)(thinkRes) || !thinkRes.ok ? null : (0, claude_signature_header_js_1.summarizeSignatureHeaders)(signaturesOf(thinkRes.json));
            }
        }
    }
    // GPT
    if ((0, openai_identity_js_1.isOpenaiIdentityEligible)("openai", claim)) {
        const deadline = Date.now() + openai_identity_js_1.OPENAI_IDENTITY_TOTAL_TIMEOUT_MS;
        out.openaiIdentity = await (0, openai_identity_js_1.collectOpenaiIdentity)(claim, async (probe) => {
            const left = deadline - Date.now();
            if (left < 1000)
                return { ok: false, status: null, json: null, error: "deadline" };
            return sendOpenai((0, openai_identity_js_1.buildOpenaiIdentityBody)(opts.modelId, probe), Math.min(openai_identity_js_1.OPENAI_IDENTITY_CALL_TIMEOUT_MS, left));
        }).catch(() => null);
    }
    // Gemini (OpenAI-compatible active signals + optional native protocol deep probes)
    if ((0, gemini_identity_js_1.geminiClaim)(claim) || /^gemini/.test((0, common_js_1.normalizeClaimedModel)(claim)) || sendGem) {
        out.geminiActive = await (0, gemini_identity_js_1.collectGeminiActive)((probe) => sendOpenai((0, gemini_identity_js_1.buildGeminiActiveBody)(opts.modelId, probe), 30000)).catch(() => null);
        if (sendGem) {
            opts.onStageProgress?.("gemini_native", "开始执行 Gemini 原生协议深度探针 (8 项)...");
            out.geminiNative = await (0, gemini_native_js_1.collectGeminiNative)(claim, (_probe, body) => sendGem(opts.modelId, body, gemini_native_js_1.GEMINI_NATIVE_CALL_TIMEOUT_MS), (idx, total, _probe, label, res) => {
                const st = res?.status !== null && res?.status !== undefined ? `HTTP ${res.status}` : (res?.error ?? "network error");
                const dur = res?.durationMs != null ? ` (${(res.durationMs / 1000).toFixed(1)}s)` : "";
                opts.onStageProgress?.("gemini_native", `[Gemini原生 ${idx}/${total}] ${label} → ${st}${dur}`);
            }).catch(() => null);
        }
        out.geminiJudgement = (0, gemini_identity_js_1.judgeGeminiIdentity)(claim, geminiTokenizer, out.geminiActive);
    }
    return out;
}
//# sourceMappingURL=run.js.map