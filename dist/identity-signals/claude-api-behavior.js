"use strict";
// src/identity-signals/claude-api-behavior.ts — API behaviour fingerprint of a claimed Claude model (v0.12.0).
//
// Why: a relay can inject a hidden system prompt that moves every answer-based fingerprint, but it cannot change how the upstream API
// validates a request. Sent a parameter the served model does not support, the upstream 400 names the served model ("claude-opus-5-5 does
// not support forced tool_choice…"), and the accept / reject pattern of two requests separates the five newest models even when a relay
// masks the error text. Measured on genuine keys across several channels: identical on every key.
//
// Needs the Anthropic Messages protocol (POST /v1/messages). Pure helpers here; transport.ts sends the requests.
// Stores codes and canonical model ids only — never upstream text.
Object.defineProperty(exports, "__esModule", { value: true });
exports.BEHAVIOR_TABLE = exports.STAGE2_PROBES = exports.STAGE1_PROBES = exports.CLAUDE_API_BEHAVIOR_STAGE_BUDGET_MS = exports.CLAUDE_API_BEHAVIOR_CALL_TIMEOUT_MS = exports.CLAUDE_API_BEHAVIOR_VERSION = void 0;
exports.isClaudeApiBehaviorEligible = isClaudeApiBehaviorEligible;
exports.buildBehaviorRequest = buildBehaviorRequest;
exports.classifyBehaviorResponse = classifyBehaviorResponse;
exports.decideClaudeApiBehavior = decideClaudeApiBehavior;
exports.collectClaudeApiBehavior = collectClaudeApiBehavior;
exports.apiIdentityReading = apiIdentityReading;
const common_js_1 = require("./common.js");
exports.CLAUDE_API_BEHAVIOR_VERSION = 1;
/** Each request gets its own deadline; they are tiny ("Reply with the single word OK.", max_tokens 16). */
exports.CLAUDE_API_BEHAVIOR_CALL_TIMEOUT_MS = 15000;
/** The whole stage, all requests together (a slow relay must not hold the run). */
exports.CLAUDE_API_BEHAVIOR_STAGE_BUDGET_MS = 15000;
/** A request is not started with less than this left of the stage budget. */
const MIN_CALL_MS = 1000;
exports.STAGE1_PROBES = ["between_tools", "forced_tool"];
exports.STAGE2_PROBES = ["temperature", "computer_tool", "speed_fast"];
/** Platforms answer these two the same for every model unless the error names one (some platforms reject the computer tool by tag; some
 *  platforms and relays drop `speed`). */
const NAMED_ONLY = new Set(["computer_tool", "speed_fast"]);
function isClaudeApiBehaviorEligible(protocol, modelId) {
    if (protocol !== "anthropic")
        return false;
    if (typeof modelId !== "string" || modelId.length === 0)
        return false;
    return (0, common_js_1.normalizeClaimedModel)(modelId).startsWith("claude");
}
const OK_MESSAGES = [{ role: "user", content: "Reply with the single word OK." }];
const WEATHER_TOOL = { name: "get_weather", description: "Get the current weather for a city.", input_schema: { type: "object", properties: { city: { type: "string" } }, required: ["city"] } };
function buildBehaviorRequest(modelId, probe) {
    const base = { model: modelId, max_tokens: 16, messages: OK_MESSAGES };
    switch (probe) {
        case "between_tools":
            return { body: { ...base, thinking: { type: "between_tools" } }, headers: {} };
        case "forced_tool":
            return { body: { ...base, tools: [WEATHER_TOOL], tool_choice: { type: "any" }, messages: [{ role: "user", content: "What's the weather in Taipei?" }] }, headers: {} };
        case "temperature":
            return { body: { ...base, temperature: 0.5 }, headers: {} };
        case "computer_tool":
            return { body: { ...base, tools: [{ type: "computer_20251124", name: "computer", display_width_px: 1024, display_height_px: 768 }] }, headers: { "anthropic-beta": "computer-use-2025-11-24" } };
        case "speed_fast":
            return { body: { ...base, speed: "fast" }, headers: { "anthropic-beta": "fast-mode-2026-02-01" } };
    }
}
// The model id an upstream validator names: "claude-opus-5-5 requires …", "'claude-haiku-4-5-20251001' does not support …".
const NAMED_RE = /(?:^|[\s:'"(])'?(claude-[a-z]+-\d+(?:-\d+)?(?:-\d{8})?)'?\s+(?:does not support|requires)\b/;
// A gateway's own validator: `… is not supported on anthropic/claude-opus-5.5-20260921.`
const NAMED_ON_RE = /\bnot supported on (?:anthropic\/)?(claude-[a-z]+-\d+(?:[.-]\d+)?(?:-\d{8})?)\b/;
const GENERIC_V1_RE = /type "tool" and "any" are not supported for this model/;
const GENERIC_RE = /is not supported for this model|does not match any of the expected tags/;
const MASKED_RE = /upstream request failed|^\s*request failed/i;
function classifyBehaviorResponse(_probe, res) {
    if (!res)
        return { kind: "error" };
    if ((0, common_js_1.isRefusal)(res))
        return { kind: "refused" };
    const status = res.status;
    if (status !== null && status >= 200 && status < 300)
        return res.ok ? { kind: "accepted" } : { kind: "error" };
    if (status === 404)
        return { kind: "unavailable" };
    if (status === 400 || status === 422) {
        const json = res.json;
        const msg = typeof json?.error?.message === "string" ? json.error.message : "";
        const m = NAMED_RE.exec(msg) ?? NAMED_ON_RE.exec(msg);
        const model = m ? (0, common_js_1.headerModelToCanonical)(m[1].replace(/\./g, "-")) : null;
        if (model)
            return { kind: "named", model };
        if (GENERIC_V1_RE.test(msg))
            return { kind: "generic_v1" };
        if (GENERIC_RE.test(msg))
            return { kind: "generic" };
        if (MASKED_RE.test(msg))
            return { kind: "masked" };
        return { kind: "rejected_other" };
    }
    return { kind: "error" };
}
const OLDER = { between_tools: ["generic"], forced_tool: ["accepted"], temperature: ["accepted"] };
/** Measured outcome per model (≥ 3 keys agreeing). "self" = a 400 that names this model. The 5.0 and older generations answer stage 1
 *  identically; the signature header and the tokenizer separate them. */
exports.BEHAVIOR_TABLE = {
    "anthropic/claude-fable-5.1": { between_tools: ["generic"], forced_tool: ["generic_v1"], temperature: ["accepted"] },
    "anthropic/claude-fable-5.2": { between_tools: ["self"], forced_tool: ["self"], temperature: ["self"] },
    "anthropic/claude-opus-5.5": { between_tools: ["self"], forced_tool: ["self"], temperature: ["accepted"] },
    "anthropic/claude-sonnet-5.5": { between_tools: ["accepted"], forced_tool: ["self"], temperature: ["self"] },
    "anthropic/claude-haiku-5.5": { between_tools: ["self"], forced_tool: ["accepted"], temperature: ["self"] },
    "anthropic/claude-fable-5": OLDER,
    "anthropic/claude-opus-5": OLDER,
    "anthropic/claude-sonnet-5": OLDER,
    "anthropic/claude-opus-4.8": OLDER,
    "anthropic/claude-opus-4.7": OLDER,
    "anthropic/claude-opus-4.6": OLDER,
    "anthropic/claude-sonnet-4.6": OLDER,
    "anthropic/claude-opus-4.5": OLDER,
    "anthropic/claude-haiku-4.5": OLDER,
    "anthropic/claude-sonnet-4.5": OLDER,
};
function compatible(model, probe, code) {
    if (code.kind === "named")
        return code.model === model;
    if (NAMED_ONLY.has(probe))
        return null;
    const row = exports.BEHAVIOR_TABLE[model];
    if (!row)
        return null;
    const exp = row[probe];
    switch (code.kind) {
        case "accepted": return exp.includes("accepted");
        case "generic": return exp.includes("generic");
        // The old forced-tool wording is what the upstream says for fable-5.1, but a gateway's own validator says it for every model that
        // rejects forced tools, so it only means "rejected".
        case "generic_v1":
        case "masked":
        case "rejected_other": return exp.some((e) => e !== "accepted");
        default: return null;
    }
}
const REJECTED = new Set(["generic", "generic_v1", "masked", "rejected_other"]);
function decideClaudeApiBehavior(obs) {
    const codes = {};
    const named = new Set();
    let informative = 0;
    for (const [p, c] of Object.entries(obs)) {
        if (!c)
            continue;
        codes[p] = c.kind === "named" ? `named:${c.model}` : c.kind;
        if (c.kind === "named") {
            named.add(c.model);
            informative++;
            continue;
        }
        if (c.kind === "error" || c.kind === "unavailable" || c.kind === "refused")
            continue;
        if (!NAMED_ONLY.has(p))
            informative++;
    }
    const base = { v: exports.CLAUDE_API_BEHAVIOR_VERSION, codes, informative };
    if (named.size > 1)
        return { ...base, candidates: [], decided: null, strength: null, conflict: true, sanitized: false };
    if (named.size === 1) {
        const m = [...named][0];
        return { ...base, candidates: [m], decided: m, strength: "named", conflict: false, sanitized: false };
    }
    // Only a relay that rejects at least one request shows the upstream's validation; when nothing at all was rejected the relay may be
    // dropping the parameters, and an "accepted" pattern would wrongly point at the one model that accepts them (sonnet-5.5 for between_tools).
    const anyRejected = Object.values(obs).some((c) => !!c && REJECTED.has(c.kind));
    if (!anyRejected) {
        const accepted = Object.values(obs).some((c) => c?.kind === "accepted");
        return { ...base, informative: 0, candidates: [], decided: null, strength: null, conflict: false, sanitized: accepted };
    }
    const candidates = Object.keys(exports.BEHAVIOR_TABLE).filter((model) => Object.entries(obs).every(([p, c]) => compatible(model, p, c) !== false));
    const decided = candidates.length === 1 && informative >= 2 ? candidates[0] : null;
    return { ...base, candidates: informative === 0 ? [] : candidates, decided, strength: decided ? "pattern" : null, conflict: false, sanitized: false };
}
/** Sends stage 1 (two requests) and, only when it did not decide, stage 2 (three). Strictly one request at a time, never retried.
 *  `call` gets the milliseconds left of the stage budget and must not wait longer. Stops early when stage 1 decided, both stage-1 requests
 *  were accepted (no table model accepts both, so the relay drops parameters and stage 2 cannot tell anything either), the budget is
 *  spent, a refusal comes back (the caller stops every other identity request), or the very first request fails outright. */
async function collectClaudeApiBehavior(call, opts = {}) {
    const now = opts.now ?? Date.now;
    const budgetMs = opts.budgetMs ?? exports.CLAUDE_API_BEHAVIOR_STAGE_BUDGET_MS;
    const startedAt = now();
    const obs = {};
    let calls = 0;
    let stage2 = false;
    const finish = (status, stop) => {
        const d = decideClaudeApiBehavior(obs);
        return { ...d, status, stage2, calls, ...(stop ? { stop } : {}) };
    };
    const run = async (probe) => {
        const remainingMs = budgetMs - (now() - startedAt);
        if (remainingMs < MIN_CALL_MS)
            return "budget";
        calls++;
        const code = classifyBehaviorResponse(probe, await call(probe, remainingMs).catch(() => null));
        obs[probe] = code;
        if (code.kind === "refused")
            return "refused";
        if (calls === 1 && code.kind === "error")
            return "dead";
        return null;
    };
    for (const p of exports.STAGE1_PROBES) {
        const stop = await run(p);
        if (stop === "refused")
            return finish("refused");
        if (stop === "dead")
            return finish("endpoint_error");
        if (stop === "budget")
            return finish("ok", "budget");
    }
    const first = decideClaudeApiBehavior(obs);
    if (first.decided || first.conflict)
        return finish("ok");
    if (exports.STAGE1_PROBES.every((p) => obs[p]?.kind === "accepted"))
        return finish("ok", "both_accepted");
    if (budgetMs - (now() - startedAt) < MIN_CALL_MS)
        return finish("ok", "budget");
    stage2 = true;
    for (const p of exports.STAGE2_PROBES) {
        const stop = await run(p);
        if (stop === "refused")
            return finish("refused");
        if (stop === "budget")
            return finish("ok", "budget");
    }
    return finish("ok");
}
function apiIdentityReading(s, claimedModel, fingerprintTop) {
    const b = s?.claudeApiBehavior?.status === "ok" && !s.claudeApiBehavior.conflict ? s.claudeApiBehavior : null;
    const named = new Set(s?.claudeSignatureHeader?.models ?? []);
    if (b?.strength === "named" && b.decided)
        named.add(b.decided);
    if (named.size > 1)
        return null;
    const apiModel = named.size === 1 ? [...named][0] : b?.decided ?? null;
    if (!apiModel)
        return null;
    const strength = named.size === 1 ? "named" : "pattern";
    const claim = (0, common_js_1.canonicalClaudeId)(claimedModel);
    const fp = (0, common_js_1.canonicalClaudeId)(fingerprintTop);
    const claimMatch = claim ? claim === apiModel : null;
    const fingerprintMatch = fp ? fp === apiModel : null;
    return {
        v: 1,
        apiModel,
        strength,
        claimMatch,
        fingerprintMatch,
        wouldWithdraw: fingerprintMatch === false && claim !== null && fp !== claim,
        wouldAccuse: claimMatch === false && strength === "named",
    };
}
//# sourceMappingURL=claude-api-behavior.js.map