import type { CallLike } from "./common.js";
export interface Endpoint {
    baseUrl: string;
    apiKey: string;
}
/** POST {baseUrl}/chat/completions with a Bearer key (OpenAI-compatible). */
export declare function sendOpenaiChat(ep: Endpoint, body: Record<string, unknown>, timeoutMs: number, signal?: AbortSignal): Promise<CallLike>;
/** POST {baseUrl}/messages with an x-api-key (Anthropic Messages API; baseUrl usually ends with /v1). */
export declare function sendAnthropicMessages(ep: Endpoint, body: Record<string, unknown>, headers: Record<string, string>, timeoutMs: number, signal?: AbortSignal): Promise<CallLike>;
/**
 * Resolve a Google Gemini native generateContent URL from baseUrl + modelId.
 * Normalizes trailing slashes, optional /v1beta or /v1 suffix, or /models suffix.
 */
export declare function buildGeminiGenerateContentUrl(baseUrl: string, modelId: string): string;
/** POST {baseUrl}/v1beta/models/{model}:generateContent with x-goog-api-key (Google Gemini native API). */
export declare function sendGeminiGenerateContent(ep: Endpoint, modelId: string, body: Record<string, unknown>, timeoutMs: number, extraHeaders?: Record<string, string>, signal?: AbortSignal): Promise<CallLike>;
//# sourceMappingURL=transport.d.ts.map