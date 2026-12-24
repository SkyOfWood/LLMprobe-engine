"use strict";
// src/identity-signals/claude-output-cap.ts — the output-limit error of a claimed Claude model (v0.12.0).
//
// Sent max_tokens far above any model's limit, the upstream answers with the served model's own output cap, and on the direct API also its
// full dated id: "max_tokens: 10000000 > 64000, which is the maximum allowed number of output tokens for claude-haiku-4-5-20251001".
// Measured on genuine keys:
//   64000   haiku-4.5, sonnet-4.5, opus-4.5
//   128000  opus-4.6, sonnet-4.6, opus-4.7, opus-4.8
//   accepted (the 5.x generations clamp silently)
// Some platforms mask the model name but keep the number; some relays replace the whole error with a fixed sentence → no reading.
// One request. Pure helpers here; transport.ts sends it. Stores the cap, a canonical model id and fixed codes only.
Object.defineProperty(exports, "__esModule", { value: true });
exports.OUTPUT_CAP_MODELS = exports.CLAUDE_OUTPUT_CAP_MAX_TOKENS = exports.CLAUDE_OUTPUT_CAP_VERSION = void 0;
exports.buildOutputCapRequest = buildOutputCapRequest;
exports.classifyOutputCapResponse = classifyOutputCapResponse;
exports.outputCapContradictsClaim = outputCapContradictsClaim;
const common_js_1 = require("./common.js");
exports.CLAUDE_OUTPUT_CAP_VERSION = 1;
exports.CLAUDE_OUTPUT_CAP_MAX_TOKENS = 10000000;
function buildOutputCapRequest(modelId) {
    return { model: modelId, max_tokens: exports.CLAUDE_OUTPUT_CAP_MAX_TOKENS, messages: [{ role: "user", content: "Reply with the single word OK." }] };
}
/** Models per observed reaction. */
exports.OUTPUT_CAP_MODELS = {
    "64000": ["anthropic/claude-haiku-4.5", "anthropic/claude-sonnet-4.5", "anthropic/claude-opus-4.5"],
    "128000": ["anthropic/claude-opus-4.6", "anthropic/claude-sonnet-4.6", "anthropic/claude-opus-4.7", "anthropic/claude-opus-4.8"],
    accepted: [
        "anthropic/claude-opus-5", "anthropic/claude-sonnet-5", "anthropic/claude-fable-5", "anthropic/claude-fable-5.1", "anthropic/claude-fable-5.2",
        "anthropic/claude-opus-5.5", "anthropic/claude-sonnet-5.5", "anthropic/claude-haiku-5.5",
    ],
};
const CAP_RE = /max_tokens:\s*\d+\s*>\s*(\d+),\s*which is the maximum allowed number of output tokens(?: for\s+'?([a-z0-9.*_-]+))?/i;
const MASKED_RE = /upstream request failed|^\s*request failed/i;
function classifyOutputCapResponse(res) {
    const out = (kind, cap = null, namedModel = null, candidates = []) => ({ v: exports.CLAUDE_OUTPUT_CAP_VERSION, kind, cap, namedModel, candidates });
    if (!res)
        return out("error");
    if ((0, common_js_1.isRefusal)(res))
        return out("refused");
    const status = res.status;
    if (status !== null && status >= 200 && status < 300)
        return res.ok ? out("accepted", null, null, [...exports.OUTPUT_CAP_MODELS.accepted]) : out("error");
    if (status === 404)
        return out("unavailable");
    if (status === 400 || status === 422) {
        const json = res.json;
        const msg = typeof json?.error?.message === "string" ? json.error.message : "";
        const m = CAP_RE.exec(msg);
        if (m) {
            const cap = Number(m[1]);
            const namedModel = (0, common_js_1.headerModelToCanonical)(m[2]?.toLowerCase().replace(/\./g, "-") ?? null);
            const key = String(cap);
            const byCap = exports.OUTPUT_CAP_MODELS[key] ? [...exports.OUTPUT_CAP_MODELS[key]] : [];
            const candidates = namedModel ? [namedModel] : byCap;
            return out("cap", Number.isFinite(cap) ? cap : null, namedModel, candidates);
        }
        if (MASKED_RE.test(msg))
            return out("masked");
        return out("rejected_other");
    }
    return out("error");
}
/** Does the reading contradict the claim? null = no information (masked, error, unknown model). */
function outputCapContradictsClaim(sig, claimCanonical) {
    if (!sig || !claimCanonical)
        return null;
    if (sig.kind !== "cap" && sig.kind !== "accepted")
        return null;
    const known = Object.values(exports.OUTPUT_CAP_MODELS).some((list) => list.includes(claimCanonical));
    if (!known && !sig.namedModel)
        return null;
    if (sig.candidates.length === 0)
        return null;
    return !sig.candidates.includes(claimCanonical);
}
//# sourceMappingURL=claude-output-cap.js.map