import { type TokenizerDiffSignal } from "./tokenizer-diff.js";
export declare const CLAUDE_TOKENIZER_CLASS_VERSION = 1;
export declare const CLAUDE_TOKENIZER_VECTORS: Readonly<Record<"old" | "new", Readonly<Record<string, number>>>>;
/** Canonical models per tokenizer. */
export declare const CLAUDE_TOKENIZER_MODELS: Readonly<Record<"old" | "new", readonly string[]>>;
/** Which tokenizer a canonical Claude model uses ("old" for the 4.5 / 4.6 generations, "new" from 4.7 on). */
export declare function claudeTokenizerOf(canonical: string): "old" | "new";
export declare const MIN_EVALUATED = 8;
export interface ClaudeTokenizerClass {
    v: number;
    tokenizer: "old" | "new" | null;
    evaluated: number;
    oldHits: number;
    newHits: number;
    /** Why no class: too_few, all_zero (fake / constant usage), mixed (neither vector clearly), not_claude (no exact hit at all), no_diff. */
    reason: "too_few" | "all_zero" | "mixed" | "not_claude" | "no_diff" | null;
}
export declare function classifyClaudeTokenizer(td: TokenizerDiffSignal | null | undefined): ClaudeTokenizerClass;
//# sourceMappingURL=claude-tokenizer-class.d.ts.map