import { type ReferenceEmbedding } from "./fingerprint-vectors.js";
import type { IdentityAssessment } from "./identity-report.js";
import { type IdentitySignals } from "./identity-signals/run.js";
import { type UpstreamSourceResult } from "./upstream-source/index.js";
import { type AntiDilutionReport } from "./anti-dilution.js";
export interface ProbeResult {
    probeId: string;
    label: string;
    group: string;
    neutral: boolean;
    status: "done" | "error" | "skipped";
    passed: true | false | "warning" | null;
    passReason: string | null;
    ttftMs: number | null;
    durationMs: number | null;
    inputTokens: number | null;
    outputTokens: number | null;
    tps: number | null;
    response: string | null;
    error: string | null;
}
export interface PreflightReport {
    ok: boolean;
    stage: "network" | "http";
    status: number | null;
    latencyMs: number;
    error: string | null;
    rawBodySnippet?: string;
    hint?: string;
}
export interface RunReport {
    baseUrl: string;
    geminiBaseUrl?: string;
    modelId: string;
    claimedModel?: string;
    /** v0.15.0: Desensitized API key fingerprint (e.g. sk-ab12••••••9z) for auditable report sharing. Never stores the raw key. */
    maskedApiKey?: string;
    startedAt: string;
    completedAt: string;
    score: number;
    scoreMax: number;
    totalInputTokens: number | null;
    totalOutputTokens: number | null;
    results: ProbeResult[];
    preflight?: PreflightReport;
    identityAssessment?: IdentityAssessment;
    /** v0.12.0: tokenizer generation (always, zero extra requests) and, with `identityProbes.active`, the active identity signals. */
    identitySignals?: IdentitySignals;
    /** v0.13.0: upstream cloud provider identification (Google AI Studio / Vertex AI / OpenAI / Azure / Anthropic / Bedrock / unknown_sanitized). */
    upstreamSource?: UpstreamSourceResult;
    /** v0.15.0: 9-part relay anti-dilution verification suite with evidence tiering & critical cap. */
    antiDilution?: AntiDilutionReport;
}
/** Return a safely masked API key fingerprint (never reveals the full secret). */
export declare function maskApiKey(rawKey?: string): string | undefined;
/** Extract actionable root cause from Node.js fetch (undici) errors instead of bare "fetch failed". */
export declare function formatFetchError(err: unknown): string;
/**
 * Baseline responses keyed by probeId.
 * Obtained from `collect-baseline` or downloaded from the BazaarLink public API.
 */
export type BaselineMap = Record<string, string>;
export interface RunOptions {
    baseUrl: string;
    apiKey: string;
    modelId: string;
    /** Include optional probes (e.g. context_length). Default: false */
    includeOptional?: boolean;
    /** Timeout per probe request in ms. Default: 180_000 */
    timeoutMs?: number;
    /** Called after each probe completes */
    onProgress?: (result: ProbeResult, index: number, total: number) => void;
    /** Judge endpoint for llm_judge probes (optional; skipped if absent) */
    judge?: {
        baseUrl: string;
        apiKey: string;
        modelId: string;
        /** Score threshold 1-10. Default: 7 */
        threshold?: number;
    };
    /**
     * Baseline responses to compare against during llm_judge scoring.
     * Keys are probeIds; values are the trusted baseline response text.
     * When provided, the judge compares candidate vs baseline for similarity (1-10).
     * Without a baseline, llm_judge probes are skipped.
     */
    baseline?: BaselineMap;
    /**
     * The model name the operator claims is running behind this endpoint.
     * When provided, the identity phase compares observed behavior against this family.
     */
    claimedModel?: string;
    /**
     * Judge endpoint for identity fingerprinting (optional LLM judge signal).
     * When supplied, the identity phase calls this judge to classify model family.
     */
    identityJudge?: {
        baseUrl: string;
        apiKey: string;
        modelId: string;
    };
    /**
     * Embeddings endpoint for identity fingerprinting (optional vector signal).
     * When supplied, probe responses are embedded and compared against family references.
     */
    embeddingEndpoint?: {
        baseUrl: string;
        apiKey: string;
        modelId: string;
        /** Reference embeddings (family → embedding vector). If absent, vector signal is skipped. */
        references?: ReferenceEmbedding[];
    };
    /**
     * v0.12.0 identity signals. The passive part (tokenizer generation from the probes already sent) always runs.
     * `active: true` also sends the small identity requests chosen by the claim (Claude API behaviour / output cap / signature header,
     * GPT reasoning-effort profile, Gemini short-sentence tokens / output cap). Default: off.
     */
    identityProbes?: {
        active?: boolean;
        /** Anthropic Messages endpoint for the Claude active signals. Absent → Claude active signals skipped. */
        anthropicBaseUrl?: string;
        /** Key for the Anthropic endpoint (defaults to apiKey). */
        anthropicApiKey?: string;
        /** Google Gemini native endpoint for Gemini 4 deep protocol probes. Absent → Gemini native probes skipped. */
        geminiBaseUrl?: string;
        /** Key for the Gemini native endpoint (defaults to apiKey). */
        geminiApiKey?: string;
    };
    /**
     * v0.13.0: run harmless active boundary error probes for upstream cloud provider detection
     * in addition to passive header/body fingerprinting. Defaults to `identityProbes.active`.
     */
    upstreamProbe?: boolean;
    /** Number of concurrent probe requests (1-10, default: 5). */
    concurrency?: number;
    /** Optional subset of probe groups to run (e.g. ["identity", "security", "integrity"]). */
    selectedGroups?: string[];
    /** Optional exact list of probe IDs to run (overrides selectedGroups when non-empty). */
    selectedProbeIds?: string[];
    /** Skip all OpenAI base probes and run only active identity (e.g. Gemini native) + upstream detection. */
    skipBaseProbes?: boolean;
    /** v0.14.1: run the 8-part relay anti-dilution verification suite. */
    antiDilution?: boolean;
    /** Optional official reference endpoints for cross-source thoughtSignature replay (AI Studio vs Vertex AI). */
    antiDilutionRefs?: {
        aiStudioApiKey?: string;
        aiStudioBaseUrl?: string;
        vertexBaseUrl?: string;
        vertexApiKey?: string;
    };
    /** Optional live progress callback for post-probe stages (Gemini native, upstream source, anti-dilution). */
    onStageProgress?: (stage: string, detail: string) => void;
    /** Optional AbortSignal to cancel in-flight and remaining probe requests immediately. */
    signal?: AbortSignal;
}
export declare function runProbes(options: RunOptions): Promise<RunReport>;
//# sourceMappingURL=runner.d.ts.map