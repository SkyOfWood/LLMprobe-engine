import { type Endpoint } from "../identity-signals/transport.js";
import { type UpstreamActiveSenders } from "./active.js";
import type { UpstreamObservation, UpstreamProvider, UpstreamSourceResult } from "./types.js";
export * from "./types.js";
export { classifyUpstreamSource } from "./passive.js";
export { UPSTREAM_ACTIVE_TIMEOUT_MS, buildOpenaiErrorProbeBody, buildGeminiGcsUriProbeBody, buildAnthropicErrorProbeBody, runActiveUpstreamProbes, type UpstreamActiveProbeId, type UpstreamActiveSenders, } from "./active.js";
export interface DetectUpstreamOptions {
    /** Passive HTTP observations already captured during the probe run. */
    observations: ReadonlyArray<UpstreamObservation>;
    /** When true, also run harmless boundary error probes to elicit native upstream error formats. */
    active?: boolean;
    modelId?: string;
    openai?: Endpoint | null;
    gemini?: Endpoint | null;
    anthropic?: Endpoint | null;
    timeoutMs?: number;
    /** Optional sender overrides for unit testing. */
    send?: UpstreamActiveSenders;
}
export declare function detectUpstreamSource(opts: DetectUpstreamOptions): Promise<UpstreamSourceResult>;
export declare function formatUpstreamProviderLabel(provider: UpstreamProvider): string;
export declare function describeUpstreamSource(res: UpstreamSourceResult | null | undefined): string[];
//# sourceMappingURL=index.d.ts.map