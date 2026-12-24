import { type CallLike } from "./common.js";
import { type GeminiClaim } from "./gemini-identity.js";
export declare const GEMINI_NATIVE_VERSION = 1;
export declare const GEMINI_NATIVE_CALL_TIMEOUT_MS = 75000;
export type GeminiThinkingLevel = "MINIMAL" | "LOW" | "MEDIUM" | "HIGH" | "XHIGH";
export interface Gemini4ModelSpec {
    id: string;
    sub: NonNullable<GeminiClaim["sub"]>;
    defaultThinkingLevel: GeminiThinkingLevel;
    supportedThinkingLevels: ReadonlyArray<GeminiThinkingLevel>;
    syncMaxOutputTokens: number;
    streamMaxOutputTokens: number;
    supportsExplicitCaching: boolean;
    deprecated?: boolean;
    routesTo?: string;
}
export declare const GEMINI_4_MODEL_SPECS: Readonly<Record<NonNullable<GeminiClaim["sub"]>, Gemini4ModelSpec>>;
export type GeminiNativeProbeId = "thinking_budget_reject" | "thinking_level_xhigh" | "thinking_level_minimal" | "thinking_level_low" | "thinking_level_high" | "sync_output_cap" | "thought_sig_turn1" | "thought_sig_tamper";
export interface GeminiUsageMetadataCheck {
    valid: boolean | null;
    hasPromptTokensDetails: boolean;
    hasCandidatesTokensDetails: boolean;
    hasThoughtsTokenCount: boolean;
    equationHolds: boolean | null;
    promptTokenCount: number | null;
    candidatesTokenCount: number | null;
    thoughtsTokenCount: number | null;
    totalTokenCount: number | null;
}
export interface GeminiNativeCallCapture {
    probeId: GeminiNativeProbeId;
    status: number | null;
    headers?: Record<string, string>;
    rawBody?: string;
    json?: unknown | null;
}
export interface GeminiNativeSignal {
    v: number;
    status: "ok" | "refused" | "endpoint_error";
    claimedSub: GeminiClaim["sub"];
    /** True when legacy thinkingBudget was rejected with 400 (expected on Gemini 4). */
    thinkingBudgetRejected: boolean | null;
    thinkingLevels: {
        xhigh: "accepted" | "rejected" | null;
        minimal: "accepted" | "rejected" | null;
        lowThoughts: number | null;
        highThoughts: number | null;
        lowLatencyMs: number | null;
        highLatencyMs: number | null;
        stepDetected: boolean | null;
    };
    thoughtSignature: {
        presentInText: boolean | null;
        includeThoughtsObserved: boolean | null;
        presentInFunctionCall: boolean | null;
        parallelFirstOnly: boolean | null;
        tamperRejected: boolean | null;
    };
    usageMetadata: GeminiUsageMetadataCheck;
    /** Non-streaming maxOutputTokens=40000: accepted (neon/hydrogen/helium) vs rejected (carbon/3.x). */
    syncOutputCap40k: "accepted" | "rejected" | null;
    /** Gemini 4 sub-models consistent with the observed native protocol boundaries. */
    inferredModels: string[];
    /** Explicit contradictions against the claimed Gemini 4 model. */
    contradictions: string[];
    /** Human-readable evidence strings for reports & UI. */
    evidence: string[];
    /** Captured raw HTTP responses for downstream upstream-source analysis. */
    capturedCalls?: GeminiNativeCallCapture[];
}
/** Build native Gemini generateContent request body for each probe. */
export declare function buildGeminiNativeBody(probe: GeminiNativeProbeId, turn1FunctionCall?: {
    name: string;
    args: Record<string, unknown>;
}): Record<string, unknown>;
/** Inspect usageMetadata for Gemini 4 structure & arithmetic identity. */
export declare function inspectGeminiUsageMetadata(json: unknown): GeminiUsageMetadataCheck;
export interface GeminiNativeProbeResponses {
    thinking_budget_reject?: CallLike | null;
    thinking_level_xhigh?: CallLike | null;
    thinking_level_minimal?: CallLike | null;
    thinking_level_low?: CallLike | null;
    thinking_level_high?: CallLike | null;
    sync_output_cap?: CallLike | null;
    thought_sig_turn1?: CallLike | null;
    thought_sig_tamper?: CallLike | null;
}
/** Pure decision function over collected native Gemini probe responses. */
export declare function decideGeminiNative(claimedModel: string | null | undefined, responses: GeminiNativeProbeResponses): GeminiNativeSignal;
/**
 * Execute the Gemini 4 native protocol probe sequence one request at a time.
 * Stops early on refusal or dead endpoint. Never throws.
 */
export declare function collectGeminiNative(claimedModel: string | null | undefined, call: (probe: GeminiNativeProbeId, body: Record<string, unknown>) => Promise<CallLike>, onStep?: (stepIndex: number, totalSteps: number, probe: GeminiNativeProbeId, label: string, res: CallLike | null) => void): Promise<GeminiNativeSignal>;
//# sourceMappingURL=gemini-native.d.ts.map