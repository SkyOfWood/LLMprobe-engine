import { type CallLike, type Protocol } from "./common.js";
export declare const OPENAI_IDENTITY_VERSION = 1;
export declare const OPENAI_IDENTITY_CALL_TIMEOUT_MS = 60000;
/** All seven requests together never take longer than this. */
export declare const OPENAI_IDENTITY_TOTAL_TIMEOUT_MS = 90000;
export declare const OPENAI_IDENTITY_MAX_TOKENS = 2000;
export declare const TRIV_QUESTION = "What is the capital of France? Answer with one word.";
export declare const PRIME_QUESTION = "Is 391 a prime number? Answer only yes or no.";
export declare const OPENAI_IDENTITY_PROBES: readonly ["bogus", "none", "max", "trivMedium", "trivHigh", "primeLow1", "primeLow2"];
export type OpenaiIdentityProbeId = (typeof OPENAI_IDENTITY_PROBES)[number];
export type ObsCode = {
    kind: "accepted";
    r: number | null;
} | {
    kind: "named";
    model: string;
} | {
    kind: "relay_precheck";
} | {
    kind: "invalid_value";
} | {
    kind: "rejected";
} | {
    kind: "unavailable";
} | {
    kind: "refused";
} | {
    kind: "error";
};
export interface OpenaiIdentityDecision {
    v: number;
    /** probe → code ("accepted:r=12", "named:openai/gpt-5.4", "rejected", …). */
    codes: Partial<Record<OpenaiIdentityProbeId, string>>;
    /** The relay accepted a non-existent effort value: effort and profile are not evaluated. */
    swallowed: boolean;
    /** Canonical id the upstream named (null when none or conflicting). */
    namedModel: string | null;
    namedConflict: boolean;
    /** Named model ≠ claim: may establish an accusation. */
    namedOther: boolean;
    /** Claimed model rejected an effort value it accepts upstream (not a relay pre-check). */
    effortContradiction: Array<"none" | "max">;
    /** Profile features that contradict the claimed model's measured shape. */
    profileContradiction: Array<"trivMedium" | "trivHigh" | "trivMax" | "primeLow">;
    /** Table models compatible with every informative observation (null when the claim is not in the table or nothing was informative). */
    candidates: string[] | null;
    outcome: "named_other" | "contradiction" | "consistent" | "swallowed" | "no_info";
}
export interface OpenaiIdentitySignal extends OpenaiIdentityDecision {
    status: "ok" | "refused" | "endpoint_error";
    calls: number;
}
export declare function isOpenaiIdentityEligible(protocol: Protocol, modelId: string): boolean;
/** Table key "gpt-5-4-mini" → canonical "openai/gpt-5.4-mini" (digits joined by a dot only between version numbers). */
export declare function canonicalOfKey(key: string): string;
export declare function buildOpenaiIdentityBody(modelId: string, probe: OpenaiIdentityProbeId): Record<string, unknown>;
/** Reasoning tokens of an accepted answer: the reported count, or 0 when the relay omits the field and the whole completion is answer-sized (≤ 6). */
export declare function reasoningOf(json: unknown): number | null;
export declare function classifyOpenaiIdentityResponse(res: CallLike | null): ObsCode;
export declare function decideOpenaiIdentity(claimed: string, obs: Partial<Record<OpenaiIdentityProbeId, ObsCode>>): OpenaiIdentityDecision;
/** Three stages, at most three requests in flight:
 *    1  `bogus` alone — a dead relay, a refusal or a swallowed effort parameter ends the probe after ONE short request;
 *    2  `none`, `max`, `trivHigh` together (a claim outside the table: `none`, `max` only) — an upstream name different from the claim is
 *       decisive and ends the probe;
 *    3  `trivMedium`, `primeLow1`, `primeLow2` together.
 *  A refusal anywhere stops before the next stage. Never retried. */
export declare function collectOpenaiIdentity(claimed: string, call: (probe: OpenaiIdentityProbeId) => Promise<CallLike>): Promise<OpenaiIdentitySignal>;
//# sourceMappingURL=openai-identity.d.ts.map