import type { CallLike } from "./identity-signals/common.js";
import { type Endpoint } from "./identity-signals/transport.js";
export type AntiDilutionCheckId = "multi_sample_drift" | "concurrency_fallback" | "reasoning_step_up" | "context_threshold_routing" | "thinking_starvation" | "tool_schema_downgrade" | "temperature_param_tampering" | "cross_source_signature_replay" | "fake_streaming_cadence" | "prompt_caching_passthrough" | "usage_cross_provider_leak";
export type AntiDilutionVerdict = "pass" | "warning" | "fail" | "skipped";
export type EvidenceTier = "cryptographic" | "protocol" | "behavioral";
export type CheckSeverity = "critical" | "major" | "info";
export type ModelFamily = "gemini" | "openai" | "claude" | "generic";
export declare function detectModelFamily(modelId: string): ModelFamily;
export interface HttpExchangeTrace {
    /** Human-readable label for this exchange (e.g. "Gemini 原生请求" or "OpenAI 流式请求"). */
    label?: string;
    protocol: "openai" | "gemini" | "openai_stream";
    method: "POST";
    url: string;
    /** Sanitized request headers (API keys always masked). */
    requestHeaders: Record<string, string>;
    /** Sanitized & bounded request JSON body. */
    requestBody: unknown;
    /** Observed HTTP status code (null on timeout / network error). */
    responseStatus: number | null;
    responseOk: boolean;
    durationMs: number;
    /** Sanitized response headers (sensitive headers stripped). */
    responseHeaders?: Record<string, string>;
    /** Sanitized & bounded parsed JSON response body. */
    responseBody?: unknown;
    /** Raw response text excerpt when body is non-JSON or SSE stream. */
    responseRaw?: string;
    /** Transport error message if no HTTP response was received. */
    error?: string;
}
export interface AuditableEvidence {
    /** Official specification or expected genuine behavior. */
    expected: string;
    /** Actual observed behavior from the target relay. */
    observed: string;
    /** Concise summary of the probe request sent (no secrets). */
    requestSummary?: string;
    /** Observed HTTP status code if applicable. */
    httpStatus?: number | null;
    /** Sanitized response excerpt (truncated, no secrets). */
    rawSnippet?: string;
    /** Sanitized, directly runnable curl example for manual reproduction (never includes real API key). */
    reproCurl?: string;
    /** Plain-language guide explaining what to look for when re-running the curl command. */
    reproGuide?: string;
    /** Sanitized request/response traces captured during this check for drawer inspection. */
    exchanges?: HttpExchangeTrace[];
}
export interface AntiDilutionCheckResult {
    id: AntiDilutionCheckId;
    label: string;
    protocol: "gemini" | "openai" | "hybrid";
    evidenceTier: EvidenceTier;
    severity: CheckSeverity;
    verdict: AntiDilutionVerdict;
    summary: string;
    durationMs: number;
    evidence: AuditableEvidence;
    metrics: Record<string, unknown>;
}
export type ProtocolTranslationDirection = "none" | "gemini_to_openai" | "openai_to_gemini" | "bidirectional" | "openai_to_anthropic";
export interface ProtocolTranslationAnalysis {
    direction: ProtocolTranslationDirection;
    entryProtocols: Array<"openai" | "gemini">;
    inferredUpstreamProtocol: "openai" | "gemini" | "anthropic" | "unknown";
    isExpectedForModel: boolean;
    label: string;
    summary: string;
    signals: string[];
}
export interface AntiDilutionReport {
    v: 2;
    modelFamily: ModelFamily;
    verdict: "clean" | "suspicious" | "diluted" | "insufficient";
    confidenceLevel: "high" | "medium" | "low";
    /** True when at least one critical-severity hard check failed (locks verdict to diluted). */
    cappedByCritical: boolean;
    criticalFailedCount: number;
    passedCount: number;
    warningCount: number;
    failedCount: number;
    skippedCount: number;
    /** Detected relay gateway software from passive HTTP response headers (e.g. New-API v1.0.36). */
    gatewayDetected?: string;
    /** True when native /v1beta endpoint was observed translating to OpenAI chat internally. */
    protocolTranslated?: boolean;
    /** Observed encrypted reasoning format (e.g. "google-gemini-v1") in OpenAI reasoning_details. */
    encryptedReasoningFormat?: string;
    /** Detailed bidirectional protocol-translation analysis (OpenAI->Gemini, Gemini->OpenAI, etc.). */
    protocolAnalysis?: ProtocolTranslationAnalysis;
    checks: AntiDilutionCheckResult[];
}
export interface StreamChunkSample {
    tMs: number;
    len: number;
}
export interface OpenAiStreamCallLike {
    ok: boolean;
    status: number | null;
    durationMs: number;
    isSse: boolean;
    contentChunks: StreamChunkSample[];
    reasoningChunks: StreamChunkSample[];
    totalContentLen: number;
    totalReasoningLen: number;
    error?: string;
    rawSnippet?: string;
    headers?: Record<string, string>;
    rawBody?: string;
}
export interface AntiDilutionOptions {
    modelId: string;
    openai: Endpoint;
    gemini?: Endpoint | null;
    timeoutMs?: number;
    /** Number of samples for multi-sample drift (default: 4). */
    driftSamples?: number;
    /** Number of parallel requests for concurrency fallback (default: 5). */
    burstSize?: number;
    /** Character lengths for 3-tier context threshold needle check (default: [16000, 64000, 128000]). */
    contextTiers?: number[];
    /** Delay between round 1 and round 2 of prompt caching test in ms (default: 1200). */
    cacheDelayMs?: number;
    /** Optional official Google AI Studio reference endpoint for cross-source thoughtSignature replay. */
    refAiStudio?: Endpoint | null;
    /** Optional official Vertex AI reference endpoint for cross-source thoughtSignature replay. */
    refVertex?: Endpoint | null;
    /** Optional stage progress callback. */
    onStageProgress?: (stage: string, detail: string) => void;
    /** Optional AbortSignal to stop in-flight and remaining anti-dilution steps immediately. */
    signal?: AbortSignal;
    /** Optional transport overrides for deterministic unit testing. */
    sendOpenai?: (body: Record<string, unknown>, timeoutMs: number) => Promise<CallLike>;
    sendOpenaiStream?: (body: Record<string, unknown>, timeoutMs: number) => Promise<OpenAiStreamCallLike>;
    sendGemini?: (body: Record<string, unknown>, timeoutMs: number) => Promise<CallLike>;
    sendRefAiStudio?: (body: Record<string, unknown>, timeoutMs: number) => Promise<CallLike>;
    sendRefVertex?: (body: Record<string, unknown>, timeoutMs: number) => Promise<CallLike>;
}
export declare function buildAntiDilutionRepro(check: AntiDilutionCheckResult, ctx: {
    modelId: string;
    openaiBaseUrl: string;
    geminiBaseUrl?: string | null;
}): {
    reproCurl: string;
    reproGuide: string;
};
export declare function runAntiDilutionSuite(options: AntiDilutionOptions): Promise<AntiDilutionReport>;
export declare function formatAntiDilutionVerdictLabel(v: AntiDilutionReport["verdict"]): string;
export declare function describeAntiDilution(report: AntiDilutionReport): string;
//# sourceMappingURL=anti-dilution.d.ts.map