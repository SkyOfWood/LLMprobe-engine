// src/upstream-source/active.ts — Harmless active boundary probes to surface upstream cloud provider signatures (v0.13.0).
//
// All probes are strictly benign parameter/URI validation probes designed to elicit native error
// envelopes (Google AI Studio vs Vertex AI, OpenAI vs Azure OpenAI, Anthropic vs Bedrock vs Vertex)
// without triggering content moderation or safety refusals.

import type { CallLike } from "../identity-signals/common.js";
import type { UpstreamObservation } from "./types.js";

export const UPSTREAM_ACTIVE_TIMEOUT_MS = 15_000;

export type UpstreamActiveProbeId =
  | "openai_invalid_param"
  | "gemini_gcs_uri"
  | "anthropic_invalid_param";

export interface UpstreamActiveSenders {
  openai?: (body: Record<string, unknown>, timeoutMs: number) => Promise<CallLike>;
  gemini?: (modelId: string, body: Record<string, unknown>, timeoutMs: number) => Promise<CallLike>;
  anthropic?: (body: Record<string, unknown>, headers: Record<string, string>, timeoutMs: number) => Promise<CallLike>;
}

export function buildOpenaiErrorProbeBody(modelId: string): Record<string, unknown> {
  return {
    model: modelId,
    messages: [{ role: "user", content: "hi" }],
    max_tokens: -1,
    stream: false,
  };
}

export function buildGeminiGcsUriProbeBody(): Record<string, unknown> {
  return {
    contents: [
      {
        role: "user",
        parts: [
          { text: "describe" },
          {
            fileData: {
              mimeType: "text/plain",
              fileUri: "gs://bazaarlink-probe-nonexistent-bucket-check/sample.txt",
            },
          },
        ],
      },
    ],
    generationConfig: { maxOutputTokens: 16 },
  };
}

export function buildAnthropicErrorProbeBody(modelId: string): Record<string, unknown> {
  return {
    model: modelId,
    max_tokens: -1,
    messages: [{ role: "user", content: "hi" }],
  };
}

export async function runActiveUpstreamProbes(
  modelId: string,
  senders: UpstreamActiveSenders,
  timeoutMs: number = UPSTREAM_ACTIVE_TIMEOUT_MS,
): Promise<{ observations: UpstreamObservation[]; probesRun: UpstreamActiveProbeId[] }> {
  const observations: UpstreamObservation[] = [];
  const probesRun: UpstreamActiveProbeId[] = [];

  if (senders.openai) {
    probesRun.push("openai_invalid_param");
    const res = await senders.openai(buildOpenaiErrorProbeBody(modelId), timeoutMs).catch(() => null);
    if (res) {
      observations.push({
        protocol: "openai",
        status: res.status,
        headers: res.headers,
        rawBody: res.rawBody,
        json: res.json,
        source: "openai_invalid_param",
      });
    }
  }

  if (senders.gemini) {
    probesRun.push("gemini_gcs_uri");
    const res = await senders.gemini(modelId, buildGeminiGcsUriProbeBody(), timeoutMs).catch(() => null);
    if (res) {
      observations.push({
        protocol: "gemini",
        status: res.status,
        headers: res.headers,
        rawBody: res.rawBody,
        json: res.json,
        source: "gemini_gcs_uri",
      });
    }
  }

  if (senders.anthropic) {
    probesRun.push("anthropic_invalid_param");
    const res = await senders.anthropic(
      buildAnthropicErrorProbeBody(modelId),
      { "anthropic-beta": "probe-nonexistent-beta-2099-01-01" },
      timeoutMs,
    ).catch(() => null);
    if (res) {
      observations.push({
        protocol: "anthropic",
        status: res.status,
        headers: res.headers,
        rawBody: res.rawBody,
        json: res.json,
        source: "anthropic_invalid_param",
      });
    }
  }

  return { observations, probesRun };
}
