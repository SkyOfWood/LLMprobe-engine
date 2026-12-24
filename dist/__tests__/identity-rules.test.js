"use strict";
// v0.12.0 — verdict rules: legacy (default) changes nothing, shadow only records, new applies.
Object.defineProperty(exports, "__esModule", { value: true });
const vitest_1 = require("vitest");
const identity_rules_js_1 = require("../identity-signals/identity-rules.js");
const verdict = (status, extra = {}) => ({
    status, trueFamily: "anthropic", trueModel: null, spoofMethod: null, confidence: "medium", reasoning: [], ...extra,
});
const v3hAccusation = (model) => verdict("clean_match_submodel_mismatch", { trueModel: model, reasoning: [`v3h override: sub-model=${model} ≠ claim → submodel_mismatch`] });
(0, vitest_1.describe)("mode switch", () => {
    (0, vitest_1.it)("anything but shadow / new is legacy", () => {
        (0, vitest_1.expect)((0, identity_rules_js_1.parseIdentityRuleMode)(undefined)).toBe("legacy");
        (0, vitest_1.expect)((0, identity_rules_js_1.parseIdentityRuleMode)(" NEW ")).toBe("new");
        (0, vitest_1.expect)((0, identity_rules_js_1.parseIdentityRuleMode)("shadow")).toBe("shadow");
        (0, vitest_1.expect)((0, identity_rules_js_1.parseIdentityRuleMode)("on")).toBe("legacy");
    });
    (0, vitest_1.it)("legacy (the default) returns the verdict untouched and an empty trace", () => {
        const v = v3hAccusation("claude-fable-5.1");
        const input = { verdict: v, claimedModel: "claude-haiku-4-5", claimClusterFit: { fit: -3.1 }, claudeIdentity: { accusedModel: "anthropic/claude-fable-5.1", tokenizer: "old" } };
        const r = (0, identity_rules_js_1.applyIdentityRules)(input);
        (0, vitest_1.expect)(r.verdict).toBe(v);
        (0, vitest_1.expect)(r.trace).toEqual([]);
    });
    (0, vitest_1.it)("shadow records what the rule would do without changing the verdict; new applies it", () => {
        const v = v3hAccusation("claude-fable-5.1");
        const input = { verdict: v, claimedModel: "claude-haiku-4-5", claimClusterFit: { fit: -3.1 }, claudeIdentity: { accusedModel: "anthropic/claude-fable-5.1", tokenizer: null } };
        const shadow = (0, identity_rules_js_1.applyIdentityRules)(input, { claude: "shadow" });
        (0, vitest_1.expect)(shadow.verdict).toBe(v);
        (0, vitest_1.expect)(shadow.trace).toEqual([{ rule: "claude_identity_rule", mode: "shadow", applied: false, from: "clean_match_submodel_mismatch", to: "clean_match_family_only" }]);
        const applied = (0, identity_rules_js_1.applyIdentityRules)(input, { claude: "new" });
        (0, vitest_1.expect)(applied.verdict?.status).toBe("clean_match_family_only");
        (0, vitest_1.expect)(applied.trace[0].applied).toBe(true);
    });
});
(0, vitest_1.describe)("claude_identity_rule", () => {
    (0, vitest_1.it)("R1: withdraws a V3H accusation on a low claim fit or a tokenizer clash, keeps a well-fitting one", () => {
        const base = { verdict: v3hAccusation("claude-fable-5.1"), claimedModel: "anthropic/claude-opus-4.5" };
        (0, vitest_1.expect)((0, identity_rules_js_1.claudeIdentityRule)({ ...base, claimClusterFit: { fit: identity_rules_js_1.CLAUDE_IDENTITY_FIT_FLOOR - 0.1 } })?.verdict.status).toBe("clean_match_family_only");
        (0, vitest_1.expect)((0, identity_rules_js_1.claudeIdentityRule)({ ...base, claudeIdentity: { accusedModel: "anthropic/claude-fable-5.1", tokenizer: "old" } })?.verdict.status).toBe("clean_match_family_only");
        (0, vitest_1.expect)((0, identity_rules_js_1.claudeIdentityRule)({ ...base, claimClusterFit: { fit: -1.5 }, claudeIdentity: { accusedModel: "anthropic/claude-fable-5.1", tokenizer: "new" } })).toBeNull();
    });
    (0, vitest_1.it)("R1 only touches V3H-sourced accusations", () => {
        const v = verdict("clean_match_submodel_mismatch", { trueModel: "x" });
        (0, vitest_1.expect)((0, identity_rules_js_1.claudeIdentityRule)({ verdict: v, claimedModel: "claude-opus-4-5", claimClusterFit: { fit: -5 } })).toBeNull();
    });
    (0, vitest_1.it)("R2: a cross-family accusation on a Claude claim with an exact Claude tokenizer is withdrawn", () => {
        const hit = (0, identity_rules_js_1.claudeIdentityRule)({ verdict: verdict("plain_mismatch", { trueFamily: "openai" }), claimedModel: "claude-sonnet-4-6", claudeIdentity: { accusedModel: null, tokenizer: "old" } });
        (0, vitest_1.expect)(hit?.verdict).toMatchObject({ status: "clean_match_family_only", trueFamily: "anthropic" });
    });
    (0, vitest_1.it)("R3: a match whose tokenizer generation contradicts the claim becomes family-only; it never accuses", () => {
        const hit = (0, identity_rules_js_1.claudeIdentityRule)({ verdict: verdict("clean_match"), claimedModel: "claude-opus-4-5", claudeIdentity: { accusedModel: null, tokenizer: "new" } });
        (0, vitest_1.expect)(hit?.verdict.status).toBe("clean_match_family_only");
        (0, vitest_1.expect)((0, identity_rules_js_1.claudeIdentityRule)({ verdict: verdict("clean_match"), claimedModel: "claude-opus-4-7", claudeIdentity: { accusedModel: null, tokenizer: "new" } })).toBeNull();
    });
});
(0, vitest_1.describe)("claude_api_identity_rule", () => {
    const signal = (codes, decided) => ({ status: "ok", codes, decided, strength: "named", conflict: false });
    (0, vitest_1.it)("withdraws a V3H accusation when the upstream named the claimed model and nothing else", () => {
        const hit = (0, identity_rules_js_1.claudeApiIdentityRule)({
            verdict: v3hAccusation("claude-opus-5.5"), claimedModel: "claude-fable-5-2",
            claudeApiIdentity: { signal: signal({ between_tools: "named:anthropic/claude-fable-5.2", forced_tool: "named:anthropic/claude-fable-5.2" }, "anthropic/claude-fable-5.2") },
        });
        (0, vitest_1.expect)(hit?.verdict.status).toBe("clean_match_family_only");
    });
    (0, vitest_1.it)("does nothing on a pattern, another name, or no probe", () => {
        const v = v3hAccusation("claude-opus-5.5");
        (0, vitest_1.expect)((0, identity_rules_js_1.claudeApiIdentityRule)({ verdict: v, claimedModel: "claude-fable-5-2", claudeApiIdentity: { signal: { ...signal({}, "anthropic/claude-fable-5.2"), strength: "pattern" } } })).toBeNull();
        (0, vitest_1.expect)((0, identity_rules_js_1.claudeApiIdentityRule)({ verdict: v, claimedModel: "claude-fable-5-2", claudeApiIdentity: { signal: signal({ a: "named:anthropic/claude-opus-5.5" }, "anthropic/claude-opus-5.5") } })).toBeNull();
        (0, vitest_1.expect)((0, identity_rules_js_1.claudeApiIdentityRule)({ verdict: v, claimedModel: "claude-fable-5-2" })).toBeNull();
    });
});
(0, vitest_1.describe)("openai_identity_rule", () => {
    const gptVerdict = (status, trueModel = null) => verdict(status, { trueFamily: "openai", trueModel });
    (0, vitest_1.it)("stands down entirely when the GPT probe was not enabled", () => {
        (0, vitest_1.expect)((0, identity_rules_js_1.openaiIdentityRule)({ verdict: gptVerdict("clean_match_submodel_mismatch", "GPT 5.4"), claimedModel: "gpt-5.6-sol" })).toBeNull();
    });
    (0, vitest_1.it)("O1: withdraws an unsupported accusation, replaces it with an upstream name, keeps a contradiction", () => {
        const v = gptVerdict("clean_match_submodel_mismatch", "GPT 5.4");
        (0, vitest_1.expect)((0, identity_rules_js_1.openaiIdentityRule)({ verdict: v, claimedModel: "gpt-5.6-sol", openaiIdentity: { signal: null } })?.verdict.status).toBe("clean_match_family_only");
        (0, vitest_1.expect)((0, identity_rules_js_1.openaiIdentityRule)({ verdict: v, claimedModel: "gpt-5.6-sol", openaiIdentity: { signal: { outcome: "consistent", namedModel: null, candidates: [] } } })?.verdict.status).toBe("clean_match_family_only");
        const named = (0, identity_rules_js_1.openaiIdentityRule)({ verdict: v, claimedModel: "gpt-5.6-sol", openaiIdentity: { signal: { outcome: "named_other", namedModel: "openai/gpt-5.5", candidates: null } } });
        (0, vitest_1.expect)(named?.verdict).toMatchObject({ status: "clean_match_submodel_mismatch", trueModel: "GPT 5.5" });
        (0, vitest_1.expect)((0, identity_rules_js_1.openaiIdentityRule)({ verdict: v, claimedModel: "gpt-5.6-sol", openaiIdentity: { signal: { outcome: "contradiction", namedModel: null, candidates: [] } } })).toBeNull();
    });
    (0, vitest_1.it)("O2: a match becomes an accusation only with a named model; an unnamed contradiction becomes family-only", () => {
        const m = gptVerdict("clean_match");
        (0, vitest_1.expect)((0, identity_rules_js_1.openaiIdentityRule)({ verdict: m, claimedModel: "gpt-5.6-sol", openaiIdentity: { signal: { outcome: "named_other", namedModel: "openai/gpt-5.4", candidates: null } } })?.verdict.status).toBe("clean_match_submodel_mismatch");
        (0, vitest_1.expect)((0, identity_rules_js_1.openaiIdentityRule)({ verdict: m, claimedModel: "gpt-5.6-sol", openaiIdentity: { signal: { outcome: "contradiction", namedModel: null, candidates: ["openai/gpt-6-sol"] } } })?.verdict.trueModel).toBe("GPT 6 Sol");
        (0, vitest_1.expect)((0, identity_rules_js_1.openaiIdentityRule)({ verdict: m, claimedModel: "gpt-5.6-sol", openaiIdentity: { signal: { outcome: "contradiction", namedModel: null, candidates: ["openai/gpt-6-sol", "openai/gpt-6.2-sol"] } } })?.verdict.status).toBe("clean_match_family_only");
        (0, vitest_1.expect)((0, identity_rules_js_1.openaiIdentityRule)({ verdict: m, claimedModel: "gpt-5.6-sol", openaiIdentity: { signal: { outcome: "consistent", namedModel: "openai/gpt-5.6-sol", candidates: [] } } })).toBeNull();
    });
});
(0, vitest_1.describe)("gemini_identity_rule", () => {
    (0, vitest_1.it)("only adds accusations to match / family-only / ambiguous verdicts", () => {
        const fam = verdict("clean_match_family_only", { trueFamily: "google" });
        (0, vitest_1.expect)((0, identity_rules_js_1.geminiIdentityRule)({ verdict: fam, claimedModel: "gemini-4-neon", geminiIdentity: { outcome: "other_generation", observedFamily: "google", observedModel: null, source: "tokenizer" } })?.verdict.status).toBe("clean_match_submodel_mismatch");
        (0, vitest_1.expect)((0, identity_rules_js_1.geminiIdentityRule)({ verdict: verdict("ambiguous"), claimedModel: "gemini-4-neon", geminiIdentity: { outcome: "other_family", observedFamily: "openai", observedModel: null, source: "tokenizer" } })?.verdict).toMatchObject({ status: "plain_mismatch", trueFamily: "openai" });
        (0, vitest_1.expect)((0, identity_rules_js_1.geminiIdentityRule)({ verdict: verdict("plain_mismatch"), claimedModel: "gemini-4-neon", geminiIdentity: { outcome: "consistent", observedFamily: "google", observedModel: null, source: "tokenizer" } })).toBeNull();
        (0, vitest_1.expect)((0, identity_rules_js_1.geminiIdentityRule)({ verdict: fam, claimedModel: "gemini-4-neon", geminiIdentity: { outcome: "consistent", observedFamily: "google", observedModel: null, source: "tokenizer" } })).toBeNull();
    });
});
(0, vitest_1.describe)("withdrawAccusation", () => {
    (0, vitest_1.it)("returns the same object when nothing accuses", () => {
        const v = verdict("clean_match");
        (0, vitest_1.expect)((0, identity_rules_js_1.withdrawAccusation)(v, "x")).toBe(v);
    });
});
//# sourceMappingURL=identity-rules.test.js.map