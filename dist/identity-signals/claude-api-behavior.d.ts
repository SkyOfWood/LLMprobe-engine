import { type CallLike, type Protocol } from "./common.js";
export declare const CLAUDE_API_BEHAVIOR_VERSION = 1;
/** Each request gets its own deadline; they are tiny ("Reply with the single word OK.", max_tokens 16). */
export declare const CLAUDE_API_BEHAVIOR_CALL_TIMEOUT_MS = 15000;
/** The whole stage, all requests together (a slow relay must not hold the run). */
export declare const CLAUDE_API_BEHAVIOR_STAGE_BUDGET_MS = 15000;
export declare const STAGE1_PROBES: readonly ["between_tools", "forced_tool"];
export declare const STAGE2_PROBES: readonly ["temperature", "computer_tool", "speed_fast"];
export type BehaviorProbeId = (typeof STAGE1_PROBES)[number] | (typeof STAGE2_PROBES)[number];
export type BehaviorCode = {
    kind: "accepted";
} | {
    kind: "named";
    model: string;
} | {
    kind: "generic";
} | {
    kind: "generic_v1";
} | {
    kind: "masked";
} | {
    kind: "rejected_other";
} | {
    kind: "unavailable";
} | {
    kind: "refused";
} | {
    kind: "error";
};
export declare function isClaudeApiBehaviorEligible(protocol: Protocol, modelId: string): boolean;
export declare function buildBehaviorRequest(modelId: string, probe: BehaviorProbeId): {
    body: Record<string, unknown>;
    headers: Record<string, string>;
};
export declare function classifyBehaviorResponse(_probe: BehaviorProbeId, res: CallLike | null): BehaviorCode;
type Expect = "accepted" | "generic" | "generic_v1" | "self";
type Row = Record<"between_tools" | "forced_tool" | "temperature", readonly Expect[]>;
/** Measured outcome per model (≥ 3 keys agreeing). "self" = a 400 that names this model. The 5.0 and older generations answer stage 1
 *  identically; the signature header and the tokenizer separate them. */
export declare const BEHAVIOR_TABLE: Readonly<Record<string, Row>>;
export interface ClaudeApiBehaviorDecision {
    v: number;
    /** probe → kind, or "named:<canonical id>". */
    codes: Partial<Record<BehaviorProbeId, string>>;
    /** Observations that carried information (not error / unavailable / refused; platform-dependent probes only when they named a model). */
    informative: number;
    candidates: string[];
    decided: string | null;
    strength: "named" | "pattern" | null;
    conflict: boolean;
    /** Not one request was rejected: the relay drops unsupported parameters (seen on a gateway serving a genuine opus-5.5), so "accepted"
     *  carries no information. */
    sanitized: boolean;
}
export interface ClaudeApiBehaviorSignal extends ClaudeApiBehaviorDecision {
    status: "ok" | "refused" | "endpoint_error";
    stage2: boolean;
    calls: number;
    /** Why the probe stopped early: both stage-1 requests accepted (parameter-dropping relay), or the time budget ran out. */
    stop?: "both_accepted" | "budget";
}
export declare function decideClaudeApiBehavior(obs: Partial<Record<BehaviorProbeId, BehaviorCode>>): ClaudeApiBehaviorDecision;
/** Sends stage 1 (two requests) and, only when it did not decide, stage 2 (three). Strictly one request at a time, never retried.
 *  `call` gets the milliseconds left of the stage budget and must not wait longer. Stops early when stage 1 decided, both stage-1 requests
 *  were accepted (no table model accepts both, so the relay drops parameters and stage 2 cannot tell anything either), the budget is
 *  spent, a refusal comes back (the caller stops every other identity request), or the very first request fails outright. */
export declare function collectClaudeApiBehavior(call: (probe: BehaviorProbeId, remainingMs: number) => Promise<CallLike>, opts?: {
    budgetMs?: number;
    now?: () => number;
}): Promise<ClaudeApiBehaviorSignal>;
/** What the API-identity signals say about the claim and about the answer-based fingerprint's pick.
 *  apiModel: the model the API names (error text / signature header) or the behaviour pattern decides; null = nothing decided.
 *  wouldWithdraw: the fingerprint accused a model the API contradicts. wouldAccuse: the API names a model that is not the claim. */
export interface ApiIdentityReading {
    v: 1;
    apiModel: string | null;
    strength: "named" | "pattern" | null;
    claimMatch: boolean | null;
    fingerprintMatch: boolean | null;
    wouldWithdraw: boolean;
    wouldAccuse: boolean;
}
export declare function apiIdentityReading(s: {
    claudeApiBehavior?: ClaudeApiBehaviorSignal | null;
    claudeSignatureHeader?: {
        models: string[];
    } | null;
} | null | undefined, claimedModel: string | null | undefined, fingerprintTop: string | null | undefined): ApiIdentityReading | null;
export {};
//# sourceMappingURL=claude-api-behavior.d.ts.map