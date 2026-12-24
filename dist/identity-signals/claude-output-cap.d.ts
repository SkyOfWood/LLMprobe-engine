import { type CallLike } from "./common.js";
export declare const CLAUDE_OUTPUT_CAP_VERSION = 1;
export declare const CLAUDE_OUTPUT_CAP_MAX_TOKENS = 10000000;
export declare function buildOutputCapRequest(modelId: string): Record<string, unknown>;
/** Models per observed reaction. */
export declare const OUTPUT_CAP_MODELS: Readonly<Record<"64000" | "128000" | "accepted", readonly string[]>>;
export interface ClaudeOutputCapSignal {
    v: number;
    /** cap = a 400 naming the limit; accepted = 2xx; masked / rejected_other = a 4xx without a readable limit; refused / error = no reading. */
    kind: "cap" | "accepted" | "masked" | "rejected_other" | "unavailable" | "refused" | "error";
    /** The limit the error states (only for kind "cap"). */
    cap: number | null;
    /** Canonical model the error names (only when the full id is in the text). */
    namedModel: string | null;
    /** Table models compatible with the reading (empty when it carries no information). */
    candidates: string[];
}
export declare function classifyOutputCapResponse(res: CallLike | null): ClaudeOutputCapSignal;
/** Does the reading contradict the claim? null = no information (masked, error, unknown model). */
export declare function outputCapContradictsClaim(sig: ClaudeOutputCapSignal | null | undefined, claimCanonical: string | null): boolean | null;
//# sourceMappingURL=claude-output-cap.d.ts.map