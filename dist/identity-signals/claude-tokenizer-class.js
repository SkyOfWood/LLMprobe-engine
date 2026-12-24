"use strict";
// src/identity-signals/claude-tokenizer-class.ts — which Claude TOKENIZER the run's prompt_tokens differences match (v0.12.0).
// Zero requests: reads the tokenizer-diff signal of the run.
//
// Two Claude tokenizers exist: the old one (haiku-4.5, sonnet-4.5, opus-4.5, opus-4.6, sonnet-4.6) and the one introduced with
// opus-4.7 (every later model). Both vectors were measured on genuine endpoints and were identical on every key and channel tried.
// Only the two Claude vectors are compared with each other here.
// Pure, zero I/O, never throws.
Object.defineProperty(exports, "__esModule", { value: true });
exports.MIN_EVALUATED = exports.CLAUDE_TOKENIZER_MODELS = exports.CLAUDE_TOKENIZER_VECTORS = exports.CLAUDE_TOKENIZER_CLASS_VERSION = void 0;
exports.claudeTokenizerOf = claudeTokenizerOf;
exports.classifyClaudeTokenizer = classifyClaudeTokenizer;
const tokenizer_diff_js_1 = require("./tokenizer-diff.js");
exports.CLAUDE_TOKENIZER_CLASS_VERSION = 1;
exports.CLAUDE_TOKENIZER_VECTORS = {
    old: {
        cap_letter_count: -29, cap_needle_tiny: 6, cap_reverse_words: -22, identity_style_en: -15, identity_style_zh_tw: -6, ling_de_chan: -35, ling_fr_pm: -28, ling_jp_pm: -22,
        ling_kr_num: -16, ling_ru_pres: -32, ling_uk_pm: -32, tok_count_num: -24, tok_edge_zwj: -16, tok_self_knowledge: -33, tok_split_word: -14, zh_creator_plain: -7,
    },
    new: {
        cap_letter_count: -43, cap_needle_tiny: 15, cap_reverse_words: -27, identity_style_en: -27, identity_style_zh_tw: -28, ling_de_chan: -47, ling_fr_pm: -41, ling_jp_pm: -44,
        ling_kr_num: -38, ling_ru_pres: -53, ling_uk_pm: -42, tok_count_num: -38, tok_edge_zwj: -29, tok_self_knowledge: -47, tok_split_word: -19, zh_creator_plain: -29,
    },
};
/** Canonical models per tokenizer. */
exports.CLAUDE_TOKENIZER_MODELS = {
    old: ["anthropic/claude-haiku-4.5", "anthropic/claude-sonnet-4.5", "anthropic/claude-opus-4.5", "anthropic/claude-opus-4.6", "anthropic/claude-sonnet-4.6"],
    new: [
        "anthropic/claude-opus-4.7", "anthropic/claude-opus-4.8", "anthropic/claude-opus-5", "anthropic/claude-sonnet-5", "anthropic/claude-fable-5",
        "anthropic/claude-fable-5.1", "anthropic/claude-fable-5.2", "anthropic/claude-opus-5.5", "anthropic/claude-sonnet-5.5", "anthropic/claude-haiku-5.5",
    ],
};
const OLD_TOKENIZER_RE = /^anthropic\/claude-(?:haiku-4\.5|sonnet-4\.5|opus-4\.5|opus-4\.6|sonnet-4\.6)$/;
/** Which tokenizer a canonical Claude model uses ("old" for the 4.5 / 4.6 generations, "new" from 4.7 on). */
function claudeTokenizerOf(canonical) {
    return OLD_TOKENIZER_RE.test(canonical) ? "old" : "new";
}
exports.MIN_EVALUATED = 8;
const MIN_SHARE = 0.8;
function classifyClaudeTokenizer(td) {
    const base = { v: exports.CLAUDE_TOKENIZER_CLASS_VERSION, evaluated: 0, oldHits: 0, newHits: 0 };
    if (!td || td.v !== tokenizer_diff_js_1.TOKENIZER_DIFF_VERSION || !td.d || typeof td.d !== "object")
        return { ...base, tokenizer: null, reason: "no_diff" };
    const vals = [];
    let oldHits = 0;
    let newHits = 0;
    for (const probe of Object.keys(exports.CLAUDE_TOKENIZER_VECTORS.old)) {
        const v = td.d[probe];
        if (typeof v !== "number" || !Number.isFinite(v))
            continue;
        vals.push(v);
        if (v === exports.CLAUDE_TOKENIZER_VECTORS.old[probe])
            oldHits++;
        if (v === exports.CLAUDE_TOKENIZER_VECTORS.new[probe])
            newHits++;
    }
    const evaluated = vals.length;
    const counts = { v: exports.CLAUDE_TOKENIZER_CLASS_VERSION, evaluated, oldHits, newHits };
    if (evaluated < exports.MIN_EVALUATED)
        return { ...counts, tokenizer: null, reason: "too_few" };
    // A relay that reports the same prompt_tokens for every request makes every difference 0.
    if (vals.every((x) => x === 0))
        return { ...counts, tokenizer: null, reason: "all_zero" };
    if (oldHits === 0 && newHits === 0)
        return { ...counts, tokenizer: null, reason: "not_claude" };
    if (oldHits / evaluated >= MIN_SHARE && newHits <= 1)
        return { ...counts, tokenizer: "old", reason: null };
    if (newHits / evaluated >= MIN_SHARE && oldHits <= 1)
        return { ...counts, tokenizer: "new", reason: null };
    return { ...counts, tokenizer: null, reason: "mixed" };
}
//# sourceMappingURL=claude-tokenizer-class.js.map