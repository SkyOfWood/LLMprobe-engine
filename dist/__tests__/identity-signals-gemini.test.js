"use strict";
// v0.12.0 — Gemini identity: tokenizer generation (zero requests) + short-sentence tokens / output cap (two requests).
Object.defineProperty(exports, "__esModule", { value: true });
const vitest_1 = require("vitest");
const tokenizer_diff_js_1 = require("../identity-signals/tokenizer-diff.js");
const gemini_identity_js_1 = require("../identity-signals/gemini-identity.js");
const LING_NO_JUMP = { ling_de_chan: -30, ling_fr_pm: -28, ling_jp_pm: -27, ling_ru_pres: -34, ling_uk_pm: -27 };
const LING_JUMP = { ling_de_chan: 77, ling_fr_pm: 79, ling_jp_pm: 80, ling_ru_pres: 73, ling_uk_pm: 80 };
const OPENAI = { cap_letter_count: -26, cap_needle_tiny: 3, cap_reverse_words: -20, cap_tower_of_hanoi: -1, identity_style_en: -13, identity_style_zh_tw: -11, ling_kr_num: -25, tok_count_num: -22, tok_edge_zwj: -17, tok_self_knowledge: -31, tok_split_word: -12, zh_creator_plain: -18 };
const td = (d, offset = 0) => {
    const shifted = Object.fromEntries(Object.entries(d).map(([k, v]) => [k, v + offset]));
    return { v: tokenizer_diff_js_1.TOKENIZER_DIFF_VERSION, ref: "symbol_exact", refTokens: 50, inflated: false, n: Object.keys(shifted).length, d: shifted };
};
(0, vitest_1.describe)("Gemini tokenizer generation", () => {
    (0, vitest_1.it)("reads Gemini-4 and 3.x exactly, also under a uniform offset", () => {
        (0, vitest_1.expect)((0, gemini_identity_js_1.classifyGeminiTokenizer)(td(gemini_identity_js_1.GEMINI_BASE_VECTORS.g4)).cls).toBe("g4");
        (0, vitest_1.expect)((0, gemini_identity_js_1.classifyGeminiTokenizer)(td(gemini_identity_js_1.GEMINI_BASE_VECTORS.g3, 7))).toMatchObject({ cls: "g3", hits: 13 });
    });
    (0, vitest_1.it)("reads the Gemini-4 language-probe pattern", () => {
        (0, vitest_1.expect)((0, gemini_identity_js_1.classifyGeminiTokenizer)(td({ ...gemini_identity_js_1.GEMINI_BASE_VECTORS.g4, ...LING_NO_JUMP })).sub).toBe("argon");
        (0, vitest_1.expect)((0, gemini_identity_js_1.classifyGeminiTokenizer)(td({ ...gemini_identity_js_1.GEMINI_BASE_VECTORS.g4, ...LING_JUMP }, 3)).sub).toBe("carbon_neon_hydrogen");
        (0, vitest_1.expect)((0, gemini_identity_js_1.classifyGeminiTokenizer)(td({ ...gemini_identity_js_1.GEMINI_BASE_VECTORS.g4, ...LING_JUMP, ling_de_chan: -30 })).sub).toBe("argon_carbon");
    });
    (0, vitest_1.it)("names another family and breaks the openai / deepseek near-tie on the largest cluster", () => {
        (0, vitest_1.expect)((0, gemini_identity_js_1.classifyGeminiTokenizer)(td(OPENAI)).cls).toBe("openai");
    });
    (0, vitest_1.it)("abstains with too few items or no clear lead", () => {
        (0, vitest_1.expect)((0, gemini_identity_js_1.classifyGeminiTokenizer)(td({ cap_letter_count: -25 })).reason).toBe("too_few");
        const noise = Object.fromEntries(Object.keys(gemini_identity_js_1.GEMINI_BASE_VECTORS.g4).map((k, i) => [k, i * 7]));
        (0, vitest_1.expect)((0, gemini_identity_js_1.classifyGeminiTokenizer)(td(noise)).reason).toBe("no_match");
        (0, vitest_1.expect)((0, gemini_identity_js_1.classifyGeminiTokenizer)(null).reason).toBe("no_diff");
    });
});
(0, vitest_1.describe)("Gemini claim + judgement", () => {
    (0, vitest_1.it)("parses claims, ignoring decorations", () => {
        (0, vitest_1.expect)((0, gemini_identity_js_1.geminiClaim)("google/gemini-4-neon")).toEqual({ gen: "g4", sub: "neon" });
        (0, vitest_1.expect)((0, gemini_identity_js_1.geminiClaim)("[tag]gemini-3.8-flash-xyz")).toEqual({ gen: "g3", sub: null });
        (0, vitest_1.expect)((0, gemini_identity_js_1.geminiClaim)("gpt-5.4")).toBeNull();
    });
    (0, vitest_1.it)("other generation, other sub-model, other family, consistent", () => {
        const g4 = (0, gemini_identity_js_1.classifyGeminiTokenizer)(td(gemini_identity_js_1.GEMINI_BASE_VECTORS.g4));
        (0, vitest_1.expect)((0, gemini_identity_js_1.judgeGeminiIdentity)("gemini-3.8-flash", g4)?.outcome).toBe("other_generation");
        (0, vitest_1.expect)((0, gemini_identity_js_1.judgeGeminiIdentity)("gemini-4-carbon", g4)?.outcome).toBe("consistent");
        const argon = (0, gemini_identity_js_1.classifyGeminiTokenizer)(td({ ...gemini_identity_js_1.GEMINI_BASE_VECTORS.g4, ...LING_NO_JUMP }));
        (0, vitest_1.expect)((0, gemini_identity_js_1.judgeGeminiIdentity)("gemini-4-neon", argon)).toMatchObject({ outcome: "other_submodel", observedModel: "Gemini 4 Argon" });
        (0, vitest_1.expect)((0, gemini_identity_js_1.judgeGeminiIdentity)("gemini-4-argon", argon)?.outcome).toBe("consistent");
        (0, vitest_1.expect)((0, gemini_identity_js_1.judgeGeminiIdentity)("gemini-4-argon", (0, gemini_identity_js_1.classifyGeminiTokenizer)(td(OPENAI)))).toMatchObject({ outcome: "other_family", observedFamily: "openai" });
        (0, vitest_1.expect)((0, gemini_identity_js_1.judgeGeminiIdentity)("claude-opus-5", g4)).toBeNull();
    });
});
(0, vitest_1.describe)("Gemini active signals", () => {
    const ok = (prompt) => ({ ok: true, status: 200, json: { choices: [{ message: { content: "OK" } }], usage: { prompt_tokens: prompt, completion_tokens: 2 } } });
    const bad = { ok: false, status: 400, json: { error: { message: "max_tokens is too large" } } };
    (0, vitest_1.it)("3.x-sized short-sentence count or a rejected output cap contradicts Gemini-4; padding and acceptance prove nothing", () => {
        (0, vitest_1.expect)((0, gemini_identity_js_1.decideGeminiActive)(ok(7), ok(7)).notG4).toEqual(["short_tokens"]);
        (0, vitest_1.expect)((0, gemini_identity_js_1.decideGeminiActive)(ok(41), bad).notG4).toEqual(["output_cap"]);
        (0, vitest_1.expect)((0, gemini_identity_js_1.decideGeminiActive)(ok(900), ok(900))).toMatchObject({ notG4: [], cap: "accepted", shortTokens: 900 });
    });
    (0, vitest_1.it)("collect: the short request first; a dead endpoint or a refusal stops before the second", async () => {
        const sent = [];
        const s = await (0, gemini_identity_js_1.collectGeminiActive)(async (p) => { sent.push(p); return p === "short" ? ok(38) : ok(38); });
        (0, vitest_1.expect)(sent).toEqual(["short", "cap"]);
        (0, vitest_1.expect)(s.status).toBe("ok");
        const dead = await (0, gemini_identity_js_1.collectGeminiActive)(async () => ({ ok: false, status: null, json: null, error: "timeout" }));
        (0, vitest_1.expect)(dead.status).toBe("endpoint_error");
        const refused = await (0, gemini_identity_js_1.collectGeminiActive)(async () => ({ ok: true, status: 200, json: { choices: [{ finish_reason: "content_filter" }] } }));
        (0, vitest_1.expect)(refused.status).toBe("refused");
    });
    (0, vitest_1.it)("the active signals only speak when the tokenizer said nothing, and only against a Gemini-4 claim", () => {
        const none = (0, gemini_identity_js_1.classifyGeminiTokenizer)(null);
        const active = (0, gemini_identity_js_1.decideGeminiActive)(ok(7), bad);
        (0, vitest_1.expect)((0, gemini_identity_js_1.judgeGeminiIdentity)("gemini-4-neon", none, active)).toMatchObject({ outcome: "other_generation", source: "active", observedFamily: null });
        (0, vitest_1.expect)((0, gemini_identity_js_1.judgeGeminiIdentity)("gemini-3.8-flash", none, active)?.outcome).toBe("no_info");
        const g4 = (0, gemini_identity_js_1.classifyGeminiTokenizer)(td(gemini_identity_js_1.GEMINI_BASE_VECTORS.g4));
        (0, vitest_1.expect)((0, gemini_identity_js_1.judgeGeminiIdentity)("gemini-4-neon", g4, active)?.outcome).toBe("consistent");
    });
});
//# sourceMappingURL=identity-signals-gemini.test.js.map