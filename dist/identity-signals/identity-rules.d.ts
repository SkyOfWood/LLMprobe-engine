import type { ClaudeApiBehaviorSignal } from "./claude-api-behavior.js";
import type { OpenaiIdentityDecision } from "./openai-identity.js";
import type { GeminiIdentityJudgement } from "./gemini-identity.js";
import type { VerdictResult } from "../identity-verdict.js";
export type IdentityRuleMode = "legacy" | "shadow" | "new";
export type IdentityRuleId = "claude_identity_rule" | "claude_api_identity_rule" | "openai_identity_rule" | "gemini_identity_rule";
/** legacy | shadow | new (case and surrounding spaces ignored); anything else, including undefined → legacy. */
export declare function parseIdentityRuleMode(raw: string | null | undefined): IdentityRuleMode;
export interface IdentityRuleModes {
    claude?: IdentityRuleMode;
    claudeApi?: IdentityRuleMode;
    openai?: IdentityRuleMode;
    gemini?: IdentityRuleMode;
}
export interface IdentityRuleInput {
    verdict: VerdictResult | null | undefined;
    claimedModel: string | null | undefined;
    /** claude_identity_rule: the model the V3H fingerprint accused, and the run's Claude tokenizer (null = no reading). */
    claudeIdentity?: {
        accusedModel: string | null;
        tokenizer: "old" | "new" | null;
    } | null;
    /** claude_identity_rule: the claimed model's own V3H cluster fit (average log-likelihood). */
    claimClusterFit?: {
        fit: number;
    } | null;
    /** claude_api_identity_rule: the Claude API-behaviour probe (absent = not sent → no evidence). */
    claudeApiIdentity?: {
        signal: Pick<ClaudeApiBehaviorSignal, "status" | "codes" | "decided" | "strength" | "conflict"> | null;
    } | null;
    /** openai_identity_rule: absent = the GPT probe was not enabled → the rule stands down; `{ signal: null }` = enabled but no result. */
    openaiIdentity?: {
        signal: Pick<OpenaiIdentityDecision, "outcome" | "namedModel" | "candidates"> | null;
    } | null;
    /** gemini_identity_rule: what the Gemini readings say about the claim (null = not a Gemini claim / no reading). */
    geminiIdentity?: GeminiIdentityJudgement | null;
}
export interface IdentityRuleHit {
    rule: IdentityRuleId;
    verdict: VerdictResult;
}
export interface IdentityRuleTraceEntry {
    rule: IdentityRuleId;
    mode: "shadow" | "new";
    applied: boolean;
    from: string;
    to: string;
}
/** Marker every V3H-sourced verdict carries in its reasoning (identity-verdict.ts recomputeVerdictAfterV3HOverride). */
export declare const V3H_OVERRIDE_MARKER = "v3h override";
export declare function isV3hSourcedVerdict(v: {
    reasoning: readonly string[];
} | null | undefined): boolean;
/** Withdraw a substitution claim, keeping the family finding. Returns the SAME object when there is nothing to withdraw. */
export declare function withdrawAccusation(verdict: VerdictResult, reason: string): VerdictResult;
export declare const CLAUDE_IDENTITY_FIT_FLOOR = -2.2;
export declare function claudeIdentityRule(input: IdentityRuleInput): IdentityRuleHit | null;
export declare function claudeApiIdentityRule(input: IdentityRuleInput): IdentityRuleHit | null;
export declare function openaiIdentityRule(input: IdentityRuleInput): IdentityRuleHit | null;
export declare function geminiIdentityRule(input: IdentityRuleInput): IdentityRuleHit | null;
/** Runs every rule whose mode is not legacy. Shadow rules are traced only; the first "new" rule that fires changes the verdict.
 *  With every mode legacy (the default) the input verdict comes back unchanged and the trace is empty. */
export declare function applyIdentityRules(input: IdentityRuleInput, modes?: IdentityRuleModes): {
    verdict: VerdictResult | null;
    trace: IdentityRuleTraceEntry[];
};
//# sourceMappingURL=identity-rules.d.ts.map