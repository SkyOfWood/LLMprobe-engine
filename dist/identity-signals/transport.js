"use strict";
// src/identity-signals/transport.ts — sends one identity request and returns a CallLike (v0.13.0).
// Never throws, never retries. Captures raw lower-cased headers and untruncated rawBody for
// upstream cloud provider identification and native Gemini protocol checks.
Object.defineProperty(exports, "__esModule", { value: true });
exports.sendOpenaiChat = sendOpenaiChat;
exports.sendAnthropicMessages = sendAnthropicMessages;
exports.buildGeminiGenerateContentUrl = buildGeminiGenerateContentUrl;
exports.sendGeminiGenerateContent = sendGeminiGenerateContent;
const response_reader_js_1 = require("../response-reader.js");
function combineAbortSignal(timeoutMs, signal) {
    const timer = AbortSignal.timeout(Math.max(1, Math.floor(timeoutMs)));
    return signal ? AbortSignal.any([timer, signal]) : timer;
}
async function send(url, headers, body, timeoutMs, signal) {
    if (signal?.aborted) {
        return { ok: false, status: null, json: null, durationMs: 0, error: "aborted" };
    }
    const t0 = Date.now();
    try {
        const res = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json", ...headers },
            body: JSON.stringify(body),
            signal: combineAbortSignal(timeoutMs, signal),
        });
        const text = await res.text().catch(() => "");
        const durationMs = Date.now() - t0;
        const rawHeaders = {};
        res.headers.forEach((val, key) => {
            rawHeaders[key.toLowerCase()] = val;
        });
        let json = null;
        try {
            json = (0, response_reader_js_1.parseChatBody)(text);
        }
        catch {
            json = null;
        }
        return { ok: res.ok, status: res.status, json, headers: rawHeaders, rawBody: text, durationMs };
    }
    catch (e) {
        const errName = e?.name;
        return {
            ok: false,
            status: null,
            json: null,
            durationMs: Date.now() - t0,
            error: signal?.aborted ? "aborted" : (errName === "TimeoutError" ? "timeout" : "network"),
        };
    }
}
/** POST {baseUrl}/chat/completions with a Bearer key (OpenAI-compatible). */
function sendOpenaiChat(ep, body, timeoutMs, signal) {
    return send(`${ep.baseUrl.replace(/\/$/, "")}/chat/completions`, { Authorization: `Bearer ${ep.apiKey}` }, body, timeoutMs, signal);
}
/** POST {baseUrl}/messages with an x-api-key (Anthropic Messages API; baseUrl usually ends with /v1). */
function sendAnthropicMessages(ep, body, headers, timeoutMs, signal) {
    return send(`${ep.baseUrl.replace(/\/$/, "")}/messages`, { "x-api-key": ep.apiKey, "anthropic-version": "2023-06-01", ...headers }, body, timeoutMs, signal);
}
/**
 * Resolve a Google Gemini native generateContent URL from baseUrl + modelId.
 * Normalizes trailing slashes, optional /v1beta or /v1 suffix, or /models suffix.
 */
function buildGeminiGenerateContentUrl(baseUrl, modelId) {
    const cleanBase = baseUrl.replace(/\/+$/, "");
    const cleanModel = modelId.trim().replace(/^(?:google\/|models\/)+/i, "");
    const encodedModel = encodeURIComponent(cleanModel);
    if (cleanBase.endsWith(":generateContent"))
        return cleanBase;
    if (/\/models$/i.test(cleanBase))
        return `${cleanBase}/${encodedModel}:generateContent`;
    if (/\/v1(?:beta|alpha)?$/i.test(cleanBase))
        return `${cleanBase}/models/${encodedModel}:generateContent`;
    return `${cleanBase}/v1beta/models/${encodedModel}:generateContent`;
}
/** POST {baseUrl}/v1beta/models/{model}:generateContent with x-goog-api-key (Google Gemini native API). */
function sendGeminiGenerateContent(ep, modelId, body, timeoutMs, extraHeaders = {}, signal) {
    const url = buildGeminiGenerateContentUrl(ep.baseUrl, modelId);
    const headers = { ...extraHeaders };
    if (ep.apiKey) {
        headers["x-goog-api-key"] = ep.apiKey;
    }
    return send(url, headers, body, timeoutMs, signal);
}
//# sourceMappingURL=transport.js.map