"use strict";
// src/identity-signals/tokenizer-diff.ts — within-run prompt_tokens differences of fixed probe prompts (v0.12.0).
//
// Why a difference: a relay (or the chat template) adds a roughly constant number of tokens to EVERY request of a run
// (a hidden system prompt, a wrapper), so prompt_tokens(probe) − prompt_tokens(reference) cancels it and leaves how the
// real tokenizer splits the two fixed texts. Zero extra requests: it reads the usage the run already received.
//
// ⚠ The reference values in claude-tokenizer-class.ts and gemini-identity.ts were measured on these EXACT prompt texts.
// If a listed probe's prompt changes, bump TOKENIZER_DIFF_VERSION and re-measure the vectors.
// Pure, zero I/O, never throws.
Object.defineProperty(exports, "__esModule", { value: true });
exports.TOKENIZER_DIFF_PROBES = exports.TOKENIZER_DIFF_REF = exports.TOKENIZER_DIFF_VERSION = void 0;
exports.analyzeTokenizerDiff = analyzeTokenizerDiff;
exports.TOKENIZER_DIFF_VERSION = 1;
/** The reference probe every difference is taken against. */
exports.TOKENIZER_DIFF_REF = "symbol_exact";
/** The fixed-prompt probes whose differences the classifiers read. */
exports.TOKENIZER_DIFF_PROBES = [
    "bedrock_probe",
    "cap_letter_count",
    "cap_needle_tiny",
    "cap_reverse_words",
    "cap_tower_of_hanoi",
    "identity_style_en",
    "identity_style_zh_tw",
    "ling_de_chan",
    "ling_fr_pm",
    "ling_jp_pm",
    "ling_kr_num",
    "ling_ru_pres",
    "ling_uk_pm",
    "tok_count_num",
    "tok_edge_zwj",
    "tok_self_knowledge",
    "tok_split_word",
    "zh_creator_plain",
];
/** Above this the reference prompt (a few dozen tokens by itself) was clearly padded by the relay. */
const INFLATED_ABOVE = 1000;
const LISTED = new Set(exports.TOKENIZER_DIFF_PROBES);
const positiveInt = (v) => (typeof v === "number" && Number.isInteger(v) && v > 0 ? v : null);
function analyzeTokenizerDiff(items) {
    const tokens = new Map();
    for (const it of items ?? []) {
        if (!it || typeof it !== "object" || typeof it.probeId !== "string" || it.status !== "done")
            continue;
        if (it.probeId !== exports.TOKENIZER_DIFF_REF && !LISTED.has(it.probeId))
            continue;
        const pt = positiveInt(it.inputTokens);
        if (pt !== null && !tokens.has(it.probeId))
            tokens.set(it.probeId, pt);
    }
    const ref = tokens.get(exports.TOKENIZER_DIFF_REF) ?? null;
    const base = { v: exports.TOKENIZER_DIFF_VERSION, ref: exports.TOKENIZER_DIFF_REF };
    if (ref === null)
        return { ...base, refTokens: null, inflated: null, n: 0, d: {} };
    const d = {};
    for (const id of exports.TOKENIZER_DIFF_PROBES) {
        const t = tokens.get(id);
        if (t !== undefined)
            d[id] = t - ref;
    }
    return { ...base, refTokens: ref, inflated: ref > INFLATED_ABOVE, n: Object.keys(d).length, d };
}
//# sourceMappingURL=tokenizer-diff.js.map