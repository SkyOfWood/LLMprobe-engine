"use strict";
// src/identity-signals/identity-rules.ts — verdict rules that read the identity signals (v0.12.0).
//
// Four rules, each behind a mode switch:
//   legacy  the rule is not evaluated at all (byte-identical to v0.11) — the DEFAULT for every rule;
//   shadow  evaluated and recorded in the trace only, the verdict is unchanged;
//   new     applied.
// They act on a VerdictResult (identity-verdict.ts). Order when several are "new": claude_identity_rule, claude_api_identity_rule,
// openai_identity_rule, gemini_identity_rule; the first that fires wins (they cover disjoint claims, except the two Claude rules, which
// both only withdraw).
Object.defineProperty(exports, "__esModule", { value: true });
exports.CLAUDE_IDENTITY_FIT_FLOOR = exports.V3H_OVERRIDE_MARKER = void 0;
exports.parseIdentityRuleMode = parseIdentityRuleMode;
exports.isV3hSourcedVerdict = isV3hSourcedVerdict;
exports.withdrawAccusation = withdrawAccusation;
exports.claudeIdentityRule = claudeIdentityRule;
exports.claudeApiIdentityRule = claudeApiIdentityRule;
exports.openaiIdentityRule = openaiIdentityRule;
exports.geminiIdentityRule = geminiIdentityRule;
exports.applyIdentityRules = applyIdentityRules;
const common_js_1 = require("./common.js");
const claude_tokenizer_class_js_1 = require("./claude-tokenizer-class.js");
const sub_model_v3g_bias_fingerprint_js_1 = require("../sub-model-v3g-bias-fingerprint.js");
/** legacy | shadow | new (case and surrounding spaces ignored); anything else, including undefined → legacy. */
function parseIdentityRuleMode(raw) {
    const v = raw?.trim().toLowerCase();
    return v === "shadow" || v === "new" ? v : "legacy";
}
/** Statuses that assert a substitution. */
const ACCUSING = new Set(["clean_match_submodel_mismatch", "plain_mismatch", "spoof_behavior_induced", "spoof_selfclaim_forged"]);
/** Marker every V3H-sourced verdict carries in its reasoning (identity-verdict.ts recomputeVerdictAfterV3HOverride). */
exports.V3H_OVERRIDE_MARKER = "v3h override";
function isV3hSourcedVerdict(v) {
    return !!v && v.reasoning.some((line) => line.includes(exports.V3H_OVERRIDE_MARKER));
}
/** Withdraw a substitution claim, keeping the family finding. Returns the SAME object when there is nothing to withdraw. */
function withdrawAccusation(verdict, reason) {
    if (!ACCUSING.has(verdict.status))
        return verdict;
    return {
        ...verdict,
        status: "clean_match_family_only",
        trueModel: null,
        confidence: "low",
        reasoning: [...verdict.reasoning, `substitution not asserted: ${reason}`],
    };
}
// ── claude_identity_rule ─────────────────────────────────────────────────────
// A relay that injects a hidden system prompt moves every V3H answer, and a poorly fitting answer set lands on whichever Claude model is
// most diffuse. Week backtest on lines proven genuine: accusations dropped from 15 to 2, 0 matches downgraded; it never accuses.
//  R1  a V3H sub-model accusation is withdrawn when the claim's own cluster fit is below CLAUDE_IDENTITY_FIT_FLOOR, or the run's Claude
//      tokenizer generation contradicts the accused model's;
//  R2  a cross-family accusation on a Claude claim is withdrawn when the run's tokenizer is exactly a Claude one;
//  R3  a Claude match is downgraded to family-only when the run's tokenizer generation contradicts the claimed model's.
exports.CLAUDE_IDENTITY_FIT_FLOOR = -2.2;
function claudeIdentityRule(input) {
    const v = input.verdict;
    const claim = (0, common_js_1.canonicalClaudeId)(input.claimedModel);
    if (!v || !claim)
        return null;
    const tok = input.claudeIdentity?.tokenizer ?? null;
    if (v.status === "clean_match_submodel_mismatch" && isV3hSourcedVerdict(v)) {
        const accused = (0, common_js_1.canonicalClaudeId)(input.claudeIdentity?.accusedModel);
        const fit = input.claimClusterFit?.fit;
        const lowFit = typeof fit === "number" && Number.isFinite(fit) && fit < exports.CLAUDE_IDENTITY_FIT_FLOOR;
        const clash = tok !== null && accused !== null && (0, claude_tokenizer_class_js_1.claudeTokenizerOf)(accused) !== tok;
        if (lowFit || clash) {
            const why = lowFit
                ? `the claimed model's V3H cluster fit ${fit.toFixed(2)} is below ${exports.CLAUDE_IDENTITY_FIT_FLOOR} (answers moved, e.g. by a hidden relay prompt)`
                : `the run's Claude tokenizer (${tok}) contradicts the accused model's`;
            return { rule: "claude_identity_rule", verdict: withdrawAccusation(v, why) };
        }
        return null;
    }
    if (v.status === "plain_mismatch" && tok !== null) {
        const w = withdrawAccusation(v, `the run's prompt-token differences match a Claude tokenizer (${tok}) exactly — not another family`);
        return { rule: "claude_identity_rule", verdict: { ...w, trueFamily: "anthropic", spoofMethod: null } };
    }
    if (v.status === "clean_match" && tok !== null && (0, claude_tokenizer_class_js_1.claudeTokenizerOf)(claim) !== tok) {
        return {
            rule: "claude_identity_rule",
            verdict: {
                ...v, status: "clean_match_family_only", trueModel: null, confidence: "low",
                reasoning: [...v.reasoning, `claude identity rule: the run's Claude tokenizer (${tok}) is not the claimed model's — family confirmed, model not`],
            },
        };
    }
    return null;
}
// ── claude_api_identity_rule ─────────────────────────────────────────────────
// Within the newest generation only the upstream's own words separate the models. Withdraws a V3H sub-model accusation to family-only when
// the API-behaviour probe NAMED the claimed model and named nothing else. Never upgrades, never accuses. "Named" is only the upstream's
// fixed sentences (claude-api-behavior.ts): a relay's own routing error that echoes the requested name is not one.
function claudeApiIdentityRule(input) {
    const v = input.verdict;
    const claim = (0, common_js_1.canonicalClaudeId)(input.claimedModel);
    const s = input.claudeApiIdentity?.signal ?? null;
    if (!v || !claim || !s || v.status !== "clean_match_submodel_mismatch" || !isV3hSourcedVerdict(v))
        return null;
    if (s.status !== "ok" || s.strength !== "named" || s.conflict || s.decided !== claim)
        return null;
    const named = Object.values(s.codes ?? {}).filter((c) => typeof c === "string" && c.startsWith("named:")).map((c) => c.slice("named:".length));
    if (named.length === 0 || named.some((m) => m !== claim))
        return null;
    return {
        rule: "claude_api_identity_rule",
        verdict: withdrawAccusation(v, `the upstream's own error named the claimed model ${claim} (${named.length}×) — the answer-based sub-model guess is not asserted`),
    };
}
// ── openai_identity_rule ─────────────────────────────────────────────────────
//  O1  a sub-model accusation on a GPT claim stays only when the GPT identity probe supports it ("named_other": the upstream named a
//      different model — the named model replaces the accused one; "contradiction": the claim's measured effort / profile shape is
//      contradicted on a relay that did not swallow the parameter). Otherwise it is withdrawn to family-only: answer-based layers alone
//      may not accuse a GPT sub-model swap (week backtest: 2/9 genuine runs wrongly accused by them, 0 with this rule).
//  O2  a match / family-only verdict becomes a sub-model accusation when the probe establishes one with a NAMED model (the upstream name,
//      or the only table model compatible with every observation); a contradicted match that names no model becomes family-only.
// An upstream name EQUAL to the claim never upgrades anything (a relay can rewrite error text).
const isGptClaim = (claim) => !!claim && /^gpt-[56]/.test((0, common_js_1.normalizeClaimedModel)(claim));
const sameModel = (a, b) => (0, common_js_1.normalizeClaimedModel)(a) === (0, common_js_1.normalizeClaimedModel)(b);
function openaiIdentityRule(input) {
    const v = input.verdict;
    if (!v || !isGptClaim(input.claimedModel))
        return null;
    if (!input.openaiIdentity)
        return null;
    const s = input.openaiIdentity.signal ?? null;
    const outcome = s?.outcome ?? "none";
    const accuse = (model, why) => ({
        rule: "openai_identity_rule",
        verdict: {
            ...v, status: "clean_match_submodel_mismatch", trueFamily: "openai", trueModel: (0, sub_model_v3g_bias_fingerprint_js_1.biasDisplayName)(model), spoofMethod: null, confidence: "medium",
            reasoning: [...v.reasoning, `openai identity rule: ${why}`],
        },
    });
    if (v.status === "clean_match_submodel_mismatch") {
        if (outcome === "named_other" && s?.namedModel) {
            if (v.trueModel && sameModel(v.trueModel.replace(/\s+/g, "-"), s.namedModel))
                return null;
            return accuse(s.namedModel, `the upstream rejection names ${s.namedModel} — it replaces the answer-based guess`);
        }
        if (outcome === "contradiction")
            return null;
        const why = outcome === "none"
            ? "no GPT identity probe evidence — answer-based layers alone may not accuse a GPT sub-model swap"
            : `the GPT identity probe (${outcome}) does not support a sub-model swap`;
        return { rule: "openai_identity_rule", verdict: withdrawAccusation(v, why) };
    }
    if (v.status !== "clean_match" && v.status !== "clean_match_family_only")
        return null;
    if (outcome === "named_other" && s?.namedModel) {
        return accuse(s.namedModel, `the upstream rejection names ${s.namedModel}, not the claimed model`);
    }
    if (outcome === "contradiction") {
        const cands = (s?.candidates ?? []).filter((c) => !sameModel(c, input.claimedModel));
        if (cands.length === 1)
            return accuse(cands[0], `the measured effort / reasoning profile contradicts the claim and fits only ${cands[0]}`);
        if (v.status === "clean_match") {
            return {
                rule: "openai_identity_rule",
                verdict: {
                    ...v, status: "clean_match_family_only", trueModel: null, confidence: "low",
                    reasoning: [...v.reasoning, "openai identity rule: the measured effort / reasoning profile contradicts the claimed model — family confirmed, model not"],
                },
            };
        }
    }
    return null;
}
// ── gemini_identity_rule ─────────────────────────────────────────────────────
// A Gemini claim whose readings contradict it: another family's tokenizer, the other Gemini generation (3.x vs 4), or — for Gemini-4 — a
// language-probe pattern the claimed model never shows. It only ADDS an accusation to a match / family-only / ambiguous verdict; it never
// withdraws or changes an existing accusation. Week backtest: 16/16 ground-truth readings consistent (0 wrongly accused).
const GEMINI_RULE_TARGETS = new Set(["clean_match", "clean_match_family_only", "ambiguous"]);
function geminiIdentityRule(input) {
    const v = input.verdict;
    const g = input.geminiIdentity;
    if (!v || !g || !GEMINI_RULE_TARGETS.has(v.status))
        return null;
    if (g.outcome === "other_family" && g.observedFamily) {
        return {
            rule: "gemini_identity_rule",
            verdict: {
                ...v, status: "plain_mismatch", trueFamily: g.observedFamily, trueModel: null, spoofMethod: null, confidence: "medium",
                reasoning: [...v.reasoning, `gemini identity rule: the prompt-token differences match the ${g.observedFamily} tokenizer exactly, not a Gemini one`],
            },
        };
    }
    if (g.outcome === "other_generation" || g.outcome === "other_submodel") {
        const why = g.outcome === "other_submodel"
            ? "the Gemini-4 language-probe pattern is one the claimed model never shows"
            : g.source === "active"
                ? "the short-sentence token count / output-cap answer is one no Gemini-4 model gives"
                : "the prompt-token differences match the other Gemini tokenizer generation (3.x vs 4) exactly";
        return {
            rule: "gemini_identity_rule",
            verdict: {
                ...v, status: "clean_match_submodel_mismatch", trueFamily: g.observedFamily ?? v.trueFamily ?? "google", trueModel: g.observedModel, spoofMethod: null, confidence: "medium",
                reasoning: [...v.reasoning, `gemini identity rule: ${why}`],
            },
        };
    }
    return null;
}
const RULES = [
    ["claude_identity_rule", "claude", claudeIdentityRule],
    ["claude_api_identity_rule", "claudeApi", claudeApiIdentityRule],
    ["openai_identity_rule", "openai", openaiIdentityRule],
    ["gemini_identity_rule", "gemini", geminiIdentityRule],
];
/** Runs every rule whose mode is not legacy. Shadow rules are traced only; the first "new" rule that fires changes the verdict.
 *  With every mode legacy (the default) the input verdict comes back unchanged and the trace is empty. */
function applyIdentityRules(input, modes = {}) {
    const original = input.verdict ?? null;
    let verdict = original;
    const trace = [];
    let applied = false;
    for (const [id, key, rule] of RULES) {
        const mode = modes[key] ?? "legacy";
        if (mode === "legacy")
            continue;
        const hit = rule({ ...input, verdict: original });
        if (!hit)
            continue;
        const apply = mode === "new" && !applied;
        trace.push({ rule: id, mode, applied: apply, from: original?.status ?? "none", to: hit.verdict.status });
        if (apply) {
            verdict = hit.verdict;
            applied = true;
        }
    }
    return { verdict, trace };
}
//# sourceMappingURL=identity-rules.js.map