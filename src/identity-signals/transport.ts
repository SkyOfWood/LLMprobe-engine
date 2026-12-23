// src/identity-signals/transport.ts — sends one identity request and returns a CallLike (v0.13.0).
// Never throws, never retries. Captures raw lower-cased headers and untruncated rawBody for
// upstream cloud provider identification and native Gemini protocol checks.

import type { CallLike } from "./common.js";
import { parseChatBody } from "../response-reader.js";

export interface Endpoint {
  baseUrl: string;
  apiKey: string;
}

function combineAbortSignal(timeoutMs: number, signal?: AbortSignal): AbortSignal {
  const timer = AbortSignal.timeout(Math.max(1, Math.floor(timeoutMs)));
  return signal ? AbortSignal.any([timer, signal]) : timer;
}

async function send(url: string, headers: Record<string, string>, body: Record<string, unknown>, timeoutMs: number, signal?: AbortSignal): Promise<CallLike> {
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
    const rawHeaders: Record<string, string> = {};
    res.headers.forEach((val, key) => {
      rawHeaders[key.toLowerCase()] = val;
    });
    let json: unknown | null = null;
    try { json = parseChatBody(text); } catch { json = null; }
    return { ok: res.ok, status: res.status, json, headers: rawHeaders, rawBody: text, durationMs };
  } catch (e) {
    const errName = (e as Error)?.name;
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
export function sendOpenaiChat(ep: Endpoint, body: Record<string, unknown>, timeoutMs: number, signal?: AbortSignal): Promise<CallLike> {
  return send(`${ep.baseUrl.replace(/\/$/, "")}/chat/completions`, { Authorization: `Bearer ${ep.apiKey}` }, body, timeoutMs, signal);
}

/** POST {baseUrl}/messages with an x-api-key (Anthropic Messages API; baseUrl usually ends with /v1). */
export function sendAnthropicMessages(ep: Endpoint, body: Record<string, unknown>, headers: Record<string, string>, timeoutMs: number, signal?: AbortSignal): Promise<CallLike> {
  return send(
    `${ep.baseUrl.replace(/\/$/, "")}/messages`,
    { "x-api-key": ep.apiKey, "anthropic-version": "2023-06-01", ...headers },
    body,
    timeoutMs,
    signal,
  );
}

/**
 * Resolve a Google Gemini native generateContent URL from baseUrl + modelId.
 * Normalizes trailing slashes, optional /v1beta or /v1 suffix, or /models suffix.
 */
export function buildGeminiGenerateContentUrl(baseUrl: string, modelId: string): string {
  const cleanBase = baseUrl.replace(/\/+$/, "");
  const cleanModel = modelId.trim().replace(/^(?:google\/|models\/)+/i, "");
  const encodedModel = encodeURIComponent(cleanModel);
  if (cleanBase.endsWith(":generateContent")) return cleanBase;
  if (/\/models$/i.test(cleanBase)) return `${cleanBase}/${encodedModel}:generateContent`;
  if (/\/v1(?:beta|alpha)?$/i.test(cleanBase)) return `${cleanBase}/models/${encodedModel}:generateContent`;
  return `${cleanBase}/v1beta/models/${encodedModel}:generateContent`;
}

/** POST {baseUrl}/v1beta/models/{model}:generateContent with x-goog-api-key (Google Gemini native API). */
export function sendGeminiGenerateContent(
  ep: Endpoint,
  modelId: string,
  body: Record<string, unknown>,
  timeoutMs: number,
  extraHeaders: Record<string, string> = {},
  signal?: AbortSignal,
): Promise<CallLike> {
  const url = buildGeminiGenerateContentUrl(ep.baseUrl, modelId);
  const headers: Record<string, string> = { ...extraHeaders };
  if (ep.apiKey) {
    headers["x-goog-api-key"] = ep.apiKey;
  }
  return send(url, headers, body, timeoutMs, signal);
}
