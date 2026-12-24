"use strict";
// v0.12.0 — GPT identity probe: upstream-named errors, reasoning profile, swallowed-parameter detection.
Object.defineProperty(exports, "__esModule", { value: true });
const vitest_1 = require("vitest");
const openai_error_source_js_1 = require("../identity-signals/openai-error-source.js");
const openai_identity_js_1 = require("../identity-signals/openai-identity.js");
const err = (message, raw) => ({ error: { message, ...(raw ? { metadata: { raw } } : {}) } });
const answer = (reasoning, completion = 5) => ({
    ok: true, status: 200,
    json: { choices: [{ message: { content: "Paris" }, finish_reason: "stop" }], usage: { completion_tokens: completion, ...(reasoning !== null ? { completion_tokens_details: { reasoning_tokens: reasoning } } : {}) } },
});
const rejected = (message) => ({ ok: false, status: 400, json: err(message) });
(0, vitest_1.describe)("OpenAI error source", () => {
    (0, vitest_1.it)("only the upstream's own sentence names the served model", () => {
        (0, vitest_1.expect)((0, openai_error_source_js_1.classifyOpenaiErrorSource)(err("Unsupported value: 'max' is not supported with the 'gpt-5.4-2026-03-05' model. Supported values are: low."))).toEqual({ kind: "upstream_named", model: "openai/gpt-5.4" });
        (0, vitest_1.expect)((0, openai_error_source_js_1.classifyOpenaiErrorSource)(err("Provider returned error", "… is not supported with the 'gpt-5.4-mini-2026-03-17' model."))).toEqual({ kind: "upstream_named", model: "openai/gpt-5.4-mini" });
        (0, vitest_1.expect)((0, openai_error_source_js_1.classifyOpenaiErrorSource)(err('gpt-6.1-sol does not support reasoning effort "none"; use low')).kind).toBe("relay_precheck");
        (0, vitest_1.expect)((0, openai_error_source_js_1.classifyOpenaiErrorSource)(err("Invalid option: expected one of low|medium|high")).kind).toBe("invalid_value");
        (0, vitest_1.expect)((0, openai_error_source_js_1.classifyOpenaiErrorSource)(err("Reasoning is mandatory for this endpoint and cannot be disabled.")).kind).toBe("rejected_generic");
        (0, vitest_1.expect)((0, openai_error_source_js_1.classifyOpenaiErrorSource)(err("Upstream request failed")).kind).toBe("masked");
        (0, vitest_1.expect)((0, openai_error_source_js_1.classifyOpenaiErrorSource)(err("something else")).kind).toBe("rejected_other");
        (0, vitest_1.expect)((0, openai_error_source_js_1.canonicalFromSnapshot)("GPT-5.4-2026-03-05")).toBe("openai/gpt-5.4");
    });
});
(0, vitest_1.describe)("GPT identity probe", () => {
    (0, vitest_1.it)("eligibility: GPT 5/6 claims on the OpenAI protocol only", () => {
        (0, vitest_1.expect)((0, openai_identity_js_1.isOpenaiIdentityEligible)("openai", "openai/gpt-5.4")).toBe(true);
        (0, vitest_1.expect)((0, openai_identity_js_1.isOpenaiIdentityEligible)("anthropic", "gpt-5.4")).toBe(false);
        (0, vitest_1.expect)((0, openai_identity_js_1.isOpenaiIdentityEligible)("openai", "gpt-4o")).toBe(false);
    });
    (0, vitest_1.it)("bodies carry the effort and never a safety prompt", () => {
        (0, vitest_1.expect)((0, openai_identity_js_1.buildOpenaiIdentityBody)("m", "bogus")).toMatchObject({ reasoning_effort: "ultra", max_completion_tokens: 16 });
        (0, vitest_1.expect)((0, openai_identity_js_1.buildOpenaiIdentityBody)("m", "primeLow1")).toMatchObject({ reasoning_effort: "low" });
        (0, vitest_1.expect)((0, openai_identity_js_1.canonicalOfKey)("gpt-5-4-mini")).toBe("openai/gpt-5.4-mini");
    });
    (0, vitest_1.it)("reasoning tokens: reported count, or 0 for an answer-sized completion without details", () => {
        (0, vitest_1.expect)((0, openai_identity_js_1.reasoningOf)(answer(12).json)).toBe(12);
        (0, vitest_1.expect)((0, openai_identity_js_1.reasoningOf)(answer(null, 4).json)).toBe(0);
        (0, vitest_1.expect)((0, openai_identity_js_1.reasoningOf)(answer(null, 40).json)).toBeNull();
    });
    (0, vitest_1.it)("classifies answers", () => {
        (0, vitest_1.expect)((0, openai_identity_js_1.classifyOpenaiIdentityResponse)(answer(3))).toEqual({ kind: "accepted", r: 3 });
        (0, vitest_1.expect)((0, openai_identity_js_1.classifyOpenaiIdentityResponse)(rejected("Unsupported value: 'max' is not supported with the 'gpt-5.4-2026-03-05' model."))).toEqual({ kind: "named", model: "openai/gpt-5.4" });
        (0, vitest_1.expect)((0, openai_identity_js_1.classifyOpenaiIdentityResponse)({ ok: true, status: 200, json: { choices: [{ finish_reason: "content_filter" }] } }).kind).toBe("refused");
    });
    (0, vitest_1.it)("a swallowed effort parameter makes everything else meaningless", () => {
        const d = (0, openai_identity_js_1.decideOpenaiIdentity)("gpt-6-sol", { bogus: { kind: "accepted", r: 0 }, max: { kind: "accepted", r: 0 } });
        (0, vitest_1.expect)(d).toMatchObject({ swallowed: true, outcome: "swallowed", candidates: null });
    });
    (0, vitest_1.it)("an upstream name different from the claim is named_other; the same name proves nothing new", () => {
        const other = (0, openai_identity_js_1.decideOpenaiIdentity)("gpt-5.6-sol", { bogus: { kind: "rejected" }, max: { kind: "named", model: "openai/gpt-5.4" } });
        (0, vitest_1.expect)(other).toMatchObject({ namedOther: true, outcome: "named_other", namedModel: "openai/gpt-5.4" });
        const same = (0, openai_identity_js_1.decideOpenaiIdentity)("gpt-5.4", { bogus: { kind: "rejected" }, max: { kind: "named", model: "openai/gpt-5.4" } });
        (0, vitest_1.expect)(same.namedOther).toBe(false);
        (0, vitest_1.expect)(same.effortContradiction).toEqual([]);
    });
    (0, vitest_1.it)("an unexpected rejection or a profile contradiction is a contradiction; the table narrows the candidates", () => {
        const obs = {
            bogus: { kind: "rejected" }, none: { kind: "accepted", r: 0 }, max: { kind: "accepted", r: 30 }, trivHigh: { kind: "accepted", r: 0 },
            trivMedium: { kind: "accepted", r: 0 }, primeLow1: { kind: "accepted", r: 0 }, primeLow2: { kind: "accepted", r: 0 },
        };
        // gpt-5.6-sol (G1) never reasons on the trivial question at max, and always reasons on the prime question at low.
        const d = (0, openai_identity_js_1.decideOpenaiIdentity)("gpt-5.6-sol", obs);
        (0, vitest_1.expect)(d.outcome).toBe("contradiction");
        (0, vitest_1.expect)(d.profileContradiction).toEqual(vitest_1.expect.arrayContaining(["trivMax", "primeLow"]));
        (0, vitest_1.expect)(d.candidates).toContain("openai/gpt-6-sol");
        (0, vitest_1.expect)(d.candidates).not.toContain("openai/gpt-5.6-sol");
        const mandatory = (0, openai_identity_js_1.decideOpenaiIdentity)("gpt-5.6-sol", { bogus: { kind: "rejected" }, none: { kind: "rejected" } });
        (0, vitest_1.expect)(mandatory.effortContradiction).toEqual(["none"]);
    });
    (0, vitest_1.it)("a measurement that fits the claim is consistent", () => {
        const d = (0, openai_identity_js_1.decideOpenaiIdentity)("gpt-5.6-sol", {
            bogus: { kind: "rejected" }, none: { kind: "accepted", r: 0 }, max: { kind: "accepted", r: 0 }, trivHigh: { kind: "accepted", r: 0 },
            trivMedium: { kind: "accepted", r: 0 }, primeLow1: { kind: "accepted", r: 30 }, primeLow2: { kind: "accepted", r: 25 },
        });
        (0, vitest_1.expect)(d.outcome).toBe("consistent");
        (0, vitest_1.expect)(d.candidates).toContain("openai/gpt-5.6-sol");
    });
    (0, vitest_1.it)("collect: three stages, stops early on a swallowed parameter, a name, a refusal or a dead endpoint", async () => {
        const run = async (claim, answers) => {
            const sent = [];
            const s = await (0, openai_identity_js_1.collectOpenaiIdentity)(claim, async (p) => { sent.push(p); return answers[p] ?? answer(0); });
            return { s, sent };
        };
        const swallowed = await run("gpt-5.6-sol", {});
        (0, vitest_1.expect)(swallowed.sent).toEqual(["bogus"]);
        (0, vitest_1.expect)(swallowed.s.outcome).toBe("swallowed");
        const full = await run("gpt-5.6-sol", { bogus: rejected("Invalid option: expected one of"), primeLow1: answer(30), primeLow2: answer(30) });
        (0, vitest_1.expect)(full.sent).toHaveLength(7);
        (0, vitest_1.expect)(full.s.outcome).toBe("consistent");
        const named = await run("gpt-5.6-sol", { bogus: rejected("Invalid option"), max: rejected("Unsupported value: 'max' is not supported with the 'gpt-5.4-2026-03-05' model.") });
        (0, vitest_1.expect)(named.sent).toHaveLength(4);
        (0, vitest_1.expect)(named.s.outcome).toBe("named_other");
        const outside = await run("gpt-5.3-codex", { bogus: rejected("Invalid option") });
        (0, vitest_1.expect)(outside.sent).toEqual(["bogus", "none", "max"]);
        const dead = await run("gpt-5.6-sol", { bogus: { ok: false, status: 502, json: null } });
        (0, vitest_1.expect)(dead.s.status).toBe("endpoint_error");
        const refused = await run("gpt-5.6-sol", { bogus: rejected("Invalid option"), none: { ok: true, status: 200, json: { choices: [{ finish_reason: "content_filter" }] } } });
        (0, vitest_1.expect)(refused.s.status).toBe("refused");
        (0, vitest_1.expect)(refused.sent).toHaveLength(4);
    });
});
//# sourceMappingURL=identity-signals-openai.test.js.map