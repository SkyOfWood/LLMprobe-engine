"use strict";
// src/identity-signals/common.ts — shared helpers of the identity signals (v0.12.0).
//
// Pure, zero I/O, never throws. Only fixed codes, integers and canonical model ids ever leave these helpers —
// upstream error text is read for a pattern and discarded.
Object.defineProperty(exports, "__esModule", { value: true });
exports.isRecord = void 0;
exports.normalizeClaimedModel = normalizeClaimedModel;
exports.canonicalClaudeId = canonicalClaudeId;
exports.headerModelToCanonical = headerModelToCanonical;
exports.isRefusal = isRefusal;
exports.errorTexts = errorTexts;
exports.nonNeg = nonNeg;
exports.readUsage = readUsage;
/** Lower-case, provider prefix and `-latest` / `-YYYYMMDD` suffix dropped, dots → dashes
 *  ("anthropic/claude-opus-5.5" → "claude-opus-5-5"). */
function normalizeClaimedModel(modelId) {
    const lower = modelId.trim().toLowerCase();
    const bare = lower.includes("/") ? lower.slice(lower.lastIndexOf("/") + 1) : lower;
    return bare.replace(/-latest$/, "").replace(/-\d{8}$/, "").replace(/\./g, "-");
}
/** "claude-opus-5-5", "anthropic/claude-opus-4.5", "claude-haiku-4-5-20251001", "claude-opus-5-some-suffix"
 *  → "anthropic/claude-<line>-<major>[.<minor>]"; null when not a Claude id. */
function canonicalClaudeId(id) {
    if (!id)
        return null;
    const s = id.toLowerCase().trim().replace(/^.*\//, "");
    const m = /^(claude-[a-z]+)-(\d{1,2})(?:[-.](\d{1,2}))?(?!\d)/.exec(s);
    return m ? `anthropic/${m[1]}-${m[2]}${m[3] !== undefined ? "." + m[3] : ""}` : null;
}
/** "claude-opus-4-5-20251101" → "anthropic/claude-opus-4.5"; "claude-sonnet-5" → "anthropic/claude-sonnet-5". Strict: the whole string must be a model id. */
function headerModelToCanonical(model) {
    if (!model)
        return null;
    const noDate = model.replace(/-\d{8}$/, "");
    const m = /^(claude-[a-z]+)-(\d+)(?:-(\d+))?$/.exec(noDate);
    if (!m)
        return null;
    return `anthropic/${m[1]}-${m[2]}${m[3] !== undefined ? "." + m[3] : ""}`;
}
const isRecord = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
exports.isRecord = isRecord;
/** Policy wording in an error TYPE. */
const POLICY_TYPE_RE = /policy|safety|content_filter|moderation|refus|violation/i;
/** Exact upstream refusal phrases (public error formats). */
const EXACT_REFUSAL_RE = [
    /unable to respond to this request, which appears to violate our usage polic/i,
    /your prompt was flagged as potentially violating our usage polic/i,
    /content management polic|content filtering polic/i,
    /requires moderation and your input was flagged/i,
];
/** A policy phrase that is not one of the exact ones is still read as a refusal on any status. */
const STRONG_POLICY_RE = /terms of service|usage polic|content polic/i;
/** Did the MODEL (or a moderation layer) refuse? A refusal stops every further identity request of the run.
 *  A relay's own 4xx / 5xx for a parameter is NOT a refusal — it is the very signal these probes read. */
function isRefusal(res) {
    if (!res)
        return false;
    const json = res.json;
    if (isRecord(json)) {
        if (json.stop_reason === "refusal")
            return true;
        const choice = Array.isArray(json.choices) && isRecord(json.choices[0]) ? json.choices[0] : null;
        if (choice && choice.finish_reason === "content_filter")
            return true;
    }
    const status = res.status;
    if (status === null || status < 400 || status >= 500)
        return false;
    const err = isRecord(json) && isRecord(json.error) ? json.error : null;
    if (!err)
        return false;
    const t = typeof err.type === "string" ? err.type : typeof err.code === "string" ? err.code : "";
    if (POLICY_TYPE_RE.test(t))
        return true;
    const msg = typeof err.message === "string" ? err.message : "";
    if (msg === "")
        return false;
    return EXACT_REFUSAL_RE.some((re) => re.test(msg)) || STRONG_POLICY_RE.test(msg);
}
/** Every message string an error body carries: `error.message` and, when a gateway wraps the upstream body, `error.metadata.raw`. */
function errorTexts(json) {
    if (!isRecord(json) || !isRecord(json.error))
        return [];
    const e = json.error;
    const out = [];
    if (typeof e.message === "string")
        out.push(e.message);
    const raw = isRecord(e.metadata) ? e.metadata.raw : undefined;
    if (typeof raw === "string")
        out.push(raw);
    return out;
}
/** Non-negative integer or null. */
function nonNeg(v) {
    return typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null;
}
/** `usage` of an OpenAI- or Anthropic-shaped body: completion / reasoning / prompt tokens (null when missing). */
function readUsage(json) {
    const usage = isRecord(json) && isRecord(json.usage) ? json.usage : null;
    if (!usage)
        return { completion: null, reasoning: null, prompt: null };
    const completion = nonNeg(usage.completion_tokens) ?? nonNeg(usage.output_tokens);
    const details = isRecord(usage.completion_tokens_details) ? usage.completion_tokens_details : null;
    const reasoning = details ? nonNeg(details.reasoning_tokens) : null;
    return { completion, reasoning, prompt: nonNeg(usage.prompt_tokens) ?? nonNeg(usage.input_tokens) };
}
//# sourceMappingURL=common.js.map