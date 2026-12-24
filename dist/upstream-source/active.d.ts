import type { CallLike } from "../identity-signals/common.js";
import type { UpstreamObservation } from "./types.js";
export declare const UPSTREAM_ACTIVE_TIMEOUT_MS = 15000;
export type UpstreamActiveProbeId = "openai_invalid_param" | "gemini_gcs_uri" | "anthropic_invalid_param";
export interface UpstreamActiveSenders {
    openai?: (body: Record<string, unknown>, timeoutMs: number) => Promise<CallLike>;
    gemini?: (modelId: string, body: Record<string, unknown>, timeoutMs: number) => Promise<CallLike>;
    anthropic?: (body: Record<string, unknown>, headers: Record<string, string>, timeoutMs: number) => Promise<CallLike>;
}
export declare function buildOpenaiErrorProbeBody(modelId: string): Record<string, unknown>;
export declare function buildGeminiGcsUriProbeBody(): Record<string, unknown>;
export declare function buildAnthropicErrorProbeBody(modelId: string): Record<string, unknown>;
export declare function runActiveUpstreamProbes(modelId: string, senders: UpstreamActiveSenders, timeoutMs?: number): Promise<{
    observations: UpstreamObservation[];
    probesRun: UpstreamActiveProbeId[];
}>;
//# sourceMappingURL=active.d.ts.map