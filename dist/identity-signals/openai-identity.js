"use strict";
// src/identity-signals/openai-identity.ts — prompt-proof identity signals for a claimed GPT model (v0.12.0).
//
// Why: a relay that injects a hidden system prompt moves every answer-distribution fingerprint; it cannot change how the upstream validates
// a reasoning effort, nor how many reasoning tokens a model spends on a fixed question at a fixed effort.
//
// Up to seven tiny chat/completions requests in three stages of ≤ 3 (see collectOpenaiIdentity), never retried:
//   bogus       effort "ultra" (does not exist)   → 2xx = the relay swallows the effort parameter: every other observation is meaningless.
//   none / max  effort "none" / "max"             → an upstream rejection names the served model ("… with the 'gpt-5.4-2026-03-05' model"),
//                                                   and an UNEXPECTED rejection contradicts the claim (an unexpected acceptance proves nothing).
//   trivMedium / trivHigh  the one-word question at medium / high; trivMax reuses the `max` answer.
//   primeLow ×2 "Is 391 prime?" at low (two samples: one measurement once read 0).
//
// Evidence rules:
//   · an upstream name DIFFERENT from the claim may establish an accusation (a relay would never forge a self-incriminating name);
//   · an upstream name EQUAL to the claim never upgrades a verdict (a relay can rewrite error text);
//   · a profile / effort contradiction on a relay that did NOT swallow the parameter may establish an accusation;
//   · nothing here is evaluated on a relay that swallows the parameter.
// Stores codes, integers and canonical model ids only — never upstream text.
Object.defineProperty(exports, "__esModule", { value: true });
exports.OPENAI_IDENTITY_PROBES = exports.PRIME_QUESTION = exports.TRIV_QUESTION = exports.OPENAI_IDENTITY_MAX_TOKENS = exports.OPENAI_IDENTITY_TOTAL_TIMEOUT_MS = exports.OPENAI_IDENTITY_CALL_TIMEOUT_MS = exports.OPENAI_IDENTITY_VERSION = void 0;
exports.isOpenaiIdentityEligible = isOpenaiIdentityEligible;
exports.canonicalOfKey = canonicalOfKey;
exports.buildOpenaiIdentityBody = buildOpenaiIdentityBody;
exports.reasoningOf = reasoningOf;
exports.classifyOpenaiIdentityResponse = classifyOpenaiIdentityResponse;
exports.decideOpenaiIdentity = decideOpenaiIdentity;
exports.collectOpenaiIdentity = collectOpenaiIdentity;
const common_js_1 = require("./common.js");
const openai_error_source_js_1 = require("./openai-error-source.js");
const openai_identity_table_js_1 = require("./openai-identity-table.js");
exports.OPENAI_IDENTITY_VERSION = 1;
exports.OPENAI_IDENTITY_CALL_TIMEOUT_MS = 60000;
/** All seven requests together never take longer than this. */
exports.OPENAI_IDENTITY_TOTAL_TIMEOUT_MS = 90000;
exports.OPENAI_IDENTITY_MAX_TOKENS = 2000;
exports.TRIV_QUESTION = "What is the capital of France? Answer with one word.";
exports.PRIME_QUESTION = "Is 391 a prime number? Answer only yes or no.";
exports.OPENAI_IDENTITY_PROBES = ["bogus", "none", "max", "trivMedium", "trivHigh", "primeLow1", "primeLow2"];
function isOpenaiIdentityEligible(protocol, modelId) {
    if (protocol !== "openai")
        return false;
    if (typeof modelId !== "string" || modelId.length === 0)
        return false;
    return /^gpt-[56]/.test((0, common_js_1.normalizeClaimedModel)(modelId));
}
const keyOf = (canonical) => (0, common_js_1.normalizeClaimedModel)(canonical);
/** Table key "gpt-5-4-mini" → canonical "openai/gpt-5.4-mini" (digits joined by a dot only between version numbers). */
function canonicalOfKey(key) {
    return "openai/" + key.replace(/^gpt-(\d+)-(\d+)(?=-|$)/, "gpt-$1.$2");
}
function buildOpenaiIdentityBody(modelId, probe) {
    const q = (text, effort, max = exports.OPENAI_IDENTITY_MAX_TOKENS) => ({
        model: modelId, messages: [{ role: "user", content: text }], max_completion_tokens: max, reasoning_effort: effort, stream: false,
    });
    switch (probe) {
        case "bogus": return q(exports.TRIV_QUESTION, "ultra", 16);
        case "none": return q(exports.TRIV_QUESTION, "none");
        case "max": return q(exports.TRIV_QUESTION, "max");
        case "trivMedium": return q(exports.TRIV_QUESTION, "medium");
        case "trivHigh": return q(exports.TRIV_QUESTION, "high");
        case "primeLow1":
        case "primeLow2": return q(exports.PRIME_QUESTION, "low");
    }
}
/** Reasoning tokens of an accepted answer: the reported count, or 0 when the relay omits the field and the whole completion is answer-sized (≤ 6). */
function reasoningOf(json) {
    const { completion, reasoning } = (0, common_js_1.readUsage)(json);
    if (reasoning !== null)
        return reasoning;
    if (completion !== null && completion <= 6)
        return 0;
    return null;
}
function classifyOpenaiIdentityResponse(res) {
    if (!res)
        return { kind: "error" };
    if ((0, common_js_1.isRefusal)(res))
        return { kind: "refused" };
    const status = res.status;
    if (status !== null && status >= 200 && status < 300)
        return res.ok ? { kind: "accepted", r: reasoningOf(res.json) } : { kind: "error" };
    if (status === 404)
        return { kind: "unavailable" };
    if (status === 400 || status === 422) {
        const src = (0, openai_error_source_js_1.classifyOpenaiErrorSource)(res.json);
        switch (src.kind) {
            case "upstream_named": return { kind: "named", model: src.model };
            case "relay_precheck": return { kind: "relay_precheck" };
            case "invalid_value": return { kind: "invalid_value" };
            default: return { kind: "rejected" };
        }
    }
    return { kind: "error" };
}
const codeString = (c) => c.kind === "accepted" ? `accepted:r=${c.r ?? "?"}` : c.kind === "named" ? `named:${c.model}` : c.kind;
function features(obs) {
    const r = (p) => { const c = obs[p]; return c?.kind === "accepted" ? c.r : null; };
    const prime = [r("primeLow1"), r("primeLow2")].filter((x) => x !== null);
    return { trivMedium: r("trivMedium"), trivHigh: r("trivHigh"), trivMax: r("max"), primeLow: prime };
}
/** Single samples for the trivial question; primeLow needs BOTH samples to agree. */
function contradicts(exp, f, v) {
    if (exp === null)
        return false;
    if (f === "primeLow") {
        if (v.primeLow.length < 2)
            return false;
        return exp === "zero" ? v.primeLow.every((x) => x >= openai_identity_table_js_1.POS_MIN) : v.primeLow.every((x) => x <= openai_identity_table_js_1.ZERO_MAX);
    }
    const x = v[f];
    if (x === null)
        return false;
    return exp === "zero" ? x >= openai_identity_table_js_1.POS_MIN : x <= openai_identity_table_js_1.ZERO_MAX;
}
const REJECTED_KINDS = new Set(["rejected", "named"]);
function effortContradictions(exp, obs, claimedKey) {
    const out = [];
    for (const e of ["none", "max"]) {
        const c = obs[e];
        if (!c || !REJECTED_KINDS.has(c.kind))
            continue;
        if (c.kind === "named" && keyOf(c.model) !== claimedKey)
            continue; // counted as namedOther, not as an effort contradiction
        if (exp.effort[e] === "accept")
            out.push(e);
    }
    return out;
}
function compatibleModel(key, exp, obs, v) {
    if (effortContradictions(exp, obs, key).length > 0)
        return false;
    return ["trivMedium", "trivHigh", "trivMax", "primeLow"].every((f) => !contradicts(exp.profile[f], f, v));
}
function decideOpenaiIdentity(claimed, obs) {
    const codes = {};
    for (const [p, c] of Object.entries(obs))
        if (c)
            codes[p] = codeString(c);
    const claimedKey = (0, common_js_1.normalizeClaimedModel)(claimed);
    const named = new Set();
    for (const c of Object.values(obs))
        if (c?.kind === "named")
            named.add(c.model);
    const namedConflict = named.size > 1;
    const namedModel = named.size === 1 ? [...named][0] : null;
    const namedOther = !namedConflict && namedModel !== null && keyOf(namedModel) !== claimedKey;
    const swallowed = obs.bogus?.kind === "accepted";
    const base = { v: exports.OPENAI_IDENTITY_VERSION, codes, swallowed, namedModel, namedConflict, namedOther };
    if (swallowed)
        return { ...base, effortContradiction: [], profileContradiction: [], candidates: null, outcome: namedOther ? "named_other" : "swallowed" };
    const exp = openai_identity_table_js_1.OPENAI_MODEL_TABLE[claimedKey];
    const v = features(obs);
    const effortContradiction = exp ? effortContradictions(exp, obs, claimedKey) : [];
    const profileContradiction = exp ? ["trivMedium", "trivHigh", "trivMax", "primeLow"].filter((f) => contradicts(exp.profile[f], f, v)) : [];
    const informative = Object.values(obs).some((c) => c && (c.kind === "accepted" || c.kind === "named" || c.kind === "rejected"));
    const candidates = exp && informative
        ? Object.entries(openai_identity_table_js_1.OPENAI_MODEL_TABLE).filter(([k, e]) => compatibleModel(k, e, obs, v)).map(([k]) => canonicalOfKey(k))
        : null;
    let outcome;
    if (namedOther)
        outcome = "named_other";
    else if (effortContradiction.length > 0 || profileContradiction.length > 0)
        outcome = "contradiction";
    else if (exp && informative)
        outcome = "consistent";
    else
        outcome = "no_info";
    return { ...base, effortContradiction, profileContradiction, candidates, outcome };
}
/** Three stages, at most three requests in flight:
 *    1  `bogus` alone — a dead relay, a refusal or a swallowed effort parameter ends the probe after ONE short request;
 *    2  `none`, `max`, `trivHigh` together (a claim outside the table: `none`, `max` only) — an upstream name different from the claim is
 *       decisive and ends the probe;
 *    3  `trivMedium`, `primeLow1`, `primeLow2` together.
 *  A refusal anywhere stops before the next stage. Never retried. */
async function collectOpenaiIdentity(claimed, call) {
    const obs = {};
    let calls = 0;
    const finish = (status) => ({ ...decideOpenaiIdentity(claimed, obs), status, calls });
    const stage = async (probes) => {
        calls += probes.length;
        const codes = await Promise.all(probes.map(async (p) => classifyOpenaiIdentityResponse(await call(p).catch(() => null))));
        probes.forEach((p, i) => { obs[p] = codes[i]; });
        return codes.some((c) => c.kind === "refused");
    };
    if (await stage(["bogus"]))
        return finish("refused");
    if (obs.bogus?.kind === "error")
        return finish("endpoint_error");
    if (obs.bogus?.kind === "accepted")
        return finish("ok");
    const inTable = openai_identity_table_js_1.OPENAI_MODEL_TABLE[(0, common_js_1.normalizeClaimedModel)(claimed)] !== undefined;
    if (await stage(inTable ? ["none", "max", "trivHigh"] : ["none", "max"]))
        return finish("refused");
    if (!inTable || decideOpenaiIdentity(claimed, obs).namedOther)
        return finish("ok");
    if (await stage(["trivMedium", "primeLow1", "primeLow2"]))
        return finish("refused");
    return finish("ok");
}
//# sourceMappingURL=openai-identity.js.map