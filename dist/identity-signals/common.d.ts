/** The outcome of one raw request, as every identity probe sees it. */
export interface CallLike {
    ok: boolean;
    /** HTTP status, null when no response came back (timeout, network error). */
    status: number | null;
    /** Parsed JSON body, null when the body was not JSON. */
    json: unknown | null;
    /** Transport error of a call that got no HTTP answer (read only to recognise a timeout). */
    error?: string | null;
    /** Lower-cased raw HTTP response headers (optional, used by upstream-source detection). */
    headers?: Record<string, string>;
    /** Untruncated raw HTTP response body text (optional, used by upstream-source and native error checks). */
    rawBody?: string;
    /** Round-trip duration in milliseconds (optional). */
    durationMs?: number;
}
/** The protocol an endpoint is addressed with. */
export type Protocol = "openai" | "anthropic" | "gemini";
/** Lower-case, provider prefix and `-latest` / `-YYYYMMDD` suffix dropped, dots → dashes
 *  ("anthropic/claude-opus-5.5" → "claude-opus-5-5"). */
export declare function normalizeClaimedModel(modelId: string): string;
/** "claude-opus-5-5", "anthropic/claude-opus-4.5", "claude-haiku-4-5-20251001", "claude-opus-5-some-suffix"
 *  → "anthropic/claude-<line>-<major>[.<minor>]"; null when not a Claude id. */
export declare function canonicalClaudeId(id: string | null | undefined): string | null;
/** "claude-opus-4-5-20251101" → "anthropic/claude-opus-4.5"; "claude-sonnet-5" → "anthropic/claude-sonnet-5". Strict: the whole string must be a model id. */
export declare function headerModelToCanonical(model: string | null | undefined): string | null;
declare const isRecord: (v: unknown) => v is Record<string, unknown>;
/** Did the MODEL (or a moderation layer) refuse? A refusal stops every further identity request of the run.
 *  A relay's own 4xx / 5xx for a parameter is NOT a refusal — it is the very signal these probes read. */
export declare function isRefusal(res: CallLike | null): boolean;
/** Every message string an error body carries: `error.message` and, when a gateway wraps the upstream body, `error.metadata.raw`. */
export declare function errorTexts(json: unknown): string[];
/** Non-negative integer or null. */
export declare function nonNeg(v: unknown): number | null;
/** `usage` of an OpenAI- or Anthropic-shaped body: completion / reasoning / prompt tokens (null when missing). */
export declare function readUsage(json: unknown): {
    completion: number | null;
    reasoning: number | null;
    prompt: number | null;
};
export { isRecord };
//# sourceMappingURL=common.d.ts.map