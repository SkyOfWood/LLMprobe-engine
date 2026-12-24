export declare const TOKENIZER_DIFF_VERSION = 1;
/** The reference probe every difference is taken against. */
export declare const TOKENIZER_DIFF_REF = "symbol_exact";
/** The fixed-prompt probes whose differences the classifiers read. */
export declare const TOKENIZER_DIFF_PROBES: readonly string[];
export interface TokenizerDiffSignal {
    v: number;
    ref: string;
    /** prompt_tokens of the reference probe (template + relay padding + its own text); null when unavailable. */
    refTokens: number | null;
    /** refTokens > 1000: the relay padded every request of the run. */
    inflated: boolean | null;
    /** Number of probes with a difference. */
    n: number;
    /** probeId → prompt_tokens(probe) − refTokens. */
    d: Record<string, number>;
}
/** Anything with a probe id, a status and the prompt tokens the endpoint reported (`ProbeResult` fits). */
export interface UsageItem {
    probeId?: unknown;
    status?: unknown;
    inputTokens?: unknown;
}
export declare function analyzeTokenizerDiff(items: ReadonlyArray<UsageItem | null | undefined> | null | undefined): TokenizerDiffSignal;
//# sourceMappingURL=tokenizer-diff.d.ts.map