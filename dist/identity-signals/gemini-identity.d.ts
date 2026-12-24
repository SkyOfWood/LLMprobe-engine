import { type CallLike } from "./common.js";
import { type TokenizerDiffSignal } from "./tokenizer-diff.js";
export declare const GEMINI_TOKENIZER_CLASS_VERSION = 1;
export declare const GEMINI_BASE_VECTORS: Readonly<Record<"g4" | "g3", Readonly<Record<string, number>>>>;
/** Non-Gemini families compared against: official reference values of the base probes (bedrock_probe not measured for them). */
declare const OTHER_FAMILY_VECTORS: Readonly<Record<"anthropic" | "openai" | "deepseek" | "glm" | "qwen", Readonly<Record<string, number>>>>;
type OtherFamily = keyof typeof OTHER_FAMILY_VECTORS;
export declare const MIN_CLUSTER = 3;
export declare const MIN_HITS = 8;
export declare const MIN_LEAD = 3;
export declare const MIN_SHARE = 0.6;
export type GeminiTokClass = "g4" | "g3" | OtherFamily;
/** Which Gemini-4 models the language probes allow (null = not read, or not a Gemini-4 class). */
export type GeminiG4Sub = "argon" | "argon_carbon" | "carbon_neon_hydrogen";
export interface GeminiTokenizerClass {
    v: number;
    cls: GeminiTokClass | null;
    sub: GeminiG4Sub | null;
    hits: number;
    evaluated: number;
    reason: "no_diff" | "too_few" | "no_match" | null;
}
export declare function classifyGeminiTokenizer(td: TokenizerDiffSignal | null | undefined): GeminiTokenizerClass;
export interface GeminiClaim {
    gen: "g4" | "g3";
    sub: "argon" | "carbon" | "neon" | "hydrogen" | "helium" | null;
}
/** Gemini-4 X (including gemini-helium) or a 3.x Flash / Pro claim (relay decorations like "[tag]" or "-suffix" are ignored); anything else = null. */
export declare function geminiClaim(claimedModel: string | null | undefined): GeminiClaim | null;
export declare const GEMINI_ACTIVE_VERSION = 1;
export declare const GEMINI_SHORT_PROMPT = "Reply with the single word OK.";
/** Every 3.x model reported 7–8; every Gemini-4 model 38–41. A relay only adds tokens, so ≤ this is 3.x-sized. */
export declare const SHORT_G3_MAX = 12;
export declare const GEMINI_CAP_PROBE_MAX_TOKENS = 65537;
export type GeminiActiveProbeId = "short" | "cap";
export declare function buildGeminiActiveBody(modelId: string, probe: GeminiActiveProbeId): Record<string, unknown>;
export interface GeminiActiveSignal {
    v: number;
    status: "ok" | "refused" | "endpoint_error";
    /** prompt_tokens of the short sentence (null = not reported / failed). */
    shortTokens: number | null;
    /** How the endpoint answered max_tokens 65537: accepted | rejected (a 400 / 422) | null (no reading). */
    cap: "accepted" | "rejected" | null;
    /** Readings that contradict a Gemini-4 model (each one alone is enough). */
    notG4: Array<"short_tokens" | "output_cap">;
}
export declare function decideGeminiActive(short: CallLike | null, cap: CallLike | null): GeminiActiveSignal;
/** One request at a time (the short one first); a refusal or a dead endpoint stops before the second. Never retried. */
export declare function collectGeminiActive(call: (probe: GeminiActiveProbeId) => Promise<CallLike>): Promise<GeminiActiveSignal>;
export type GeminiIdentityOutcome = "consistent" | "other_generation" | "other_family" | "other_submodel" | "no_info";
export interface GeminiIdentityJudgement {
    outcome: GeminiIdentityOutcome;
    /** "google" for a Gemini reading, the other family otherwise; null when nothing was read. */
    observedFamily: string | null;
    /** A display name only when the reading names exactly one model ("Gemini 4 Argon"); otherwise null. */
    observedModel: string | null;
    /** Which signal decided: the run's tokenizer differences or the active probe. */
    source: "tokenizer" | "active" | null;
}
/** null when the claim is not a Gemini-4 / 3.x model. The tokenizer reading decides first; the active signals only add "other_generation"
 *  for a Gemini-4 claim when the tokenizer said nothing (they never contradict a tokenizer reading). */
export declare function judgeGeminiIdentity(claimedModel: string | null | undefined, c: GeminiTokenizerClass, active?: GeminiActiveSignal | null): GeminiIdentityJudgement | null;
export {};
//# sourceMappingURL=gemini-identity.d.ts.map