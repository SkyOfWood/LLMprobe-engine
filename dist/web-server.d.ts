import * as http from "http";
import { type RunOptions, type RunReport } from "./runner.js";
export interface EndpointCheckResult {
    name: "openai" | "gemini" | "anthropic";
    target: string;
    ok: boolean;
    abort: boolean;
    status: number | null;
    latencyMs: number;
    error: string | null;
    rawBodySnippet?: string;
    hint?: string;
    /** Auto-sniffed protocol or translation hint (e.g. "OpenAI → Gemini" or "实际为 Gemini 原生协议"). */
    detectedProtocol?: string;
}
export interface PreflightCheckSummary {
    ok: boolean;
    checks: EndpointCheckResult[];
}
export interface WebServerOptions {
    port?: number;
    host?: string;
    /** Optional runner override for unit testing. */
    runner?: (opts: RunOptions) => Promise<RunReport>;
    /** Optional connectivity checker override for unit testing. */
    preflightChecker?: (opts: RunOptions) => Promise<PreflightCheckSummary>;
}
export interface ProbeRequestBody {
    baseUrl?: string;
    apiKey?: string;
    modelId?: string;
    claimedModel?: string;
    identityProbes?: boolean;
    geminiBaseUrl?: string;
    geminiApiKey?: string;
    anthropicBaseUrl?: string;
    anthropicApiKey?: string;
    upstreamProbe?: boolean;
    includeOptional?: boolean;
    timeoutMs?: number;
    concurrency?: number;
    selectedGroups?: string[];
    selectedProbeIds?: string[];
    skipBaseProbes?: boolean;
    antiDilution?: boolean;
    refAiStudioApiKey?: string;
    refVertexBaseUrl?: string;
    refVertexApiKey?: string;
}
export declare function toZhCN(input: string | null | undefined): string;
export declare function checkConnectivity(opts: RunOptions): Promise<PreflightCheckSummary>;
export declare function renderDashboardHtml(): string;
export declare function createWebServer(options?: WebServerOptions): http.Server;
export declare function startWebServer(options?: WebServerOptions): Promise<{
    server: http.Server;
    host: string;
    port: number;
}>;
//# sourceMappingURL=web-server.d.ts.map