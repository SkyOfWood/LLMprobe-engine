// src/upstream-source/index.ts — Unified entry point for upstream cloud provider source identification (v0.13.0).

import {
  sendAnthropicMessages,
  sendGeminiGenerateContent,
  sendOpenaiChat,
  type Endpoint,
} from "../identity-signals/transport.js";
import { classifyUpstreamSource } from "./passive.js";
import { runActiveUpstreamProbes, type UpstreamActiveSenders } from "./active.js";
import type { UpstreamObservation, UpstreamProvider, UpstreamSourceResult } from "./types.js";

export * from "./types.js";
export { classifyUpstreamSource } from "./passive.js";
export {
  UPSTREAM_ACTIVE_TIMEOUT_MS,
  buildOpenaiErrorProbeBody,
  buildGeminiGcsUriProbeBody,
  buildAnthropicErrorProbeBody,
  runActiveUpstreamProbes,
  type UpstreamActiveProbeId,
  type UpstreamActiveSenders,
} from "./active.js";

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

export async function detectUpstreamSource(opts: DetectUpstreamOptions): Promise<UpstreamSourceResult> {
  const allObs: UpstreamObservation[] = [...opts.observations];
  let activeProbesRun: string[] = [];

  if (opts.active && opts.modelId) {
    const senders: UpstreamActiveSenders = {
      openai: opts.send?.openai ?? (opts.openai ? (b, t) => sendOpenaiChat(opts.openai!, b, t) : undefined),
      gemini: opts.send?.gemini ?? (opts.gemini ? (m, b, t) => sendGeminiGenerateContent(opts.gemini!, m, b, t) : undefined),
      anthropic: opts.send?.anthropic ?? (opts.anthropic ? (b, h, t) => sendAnthropicMessages(opts.anthropic!, b, h, t) : undefined),
    };
    const activeRes = await runActiveUpstreamProbes(opts.modelId, senders, opts.timeoutMs);
    allObs.push(...activeRes.observations);
    activeProbesRun = activeRes.probesRun;
  }

  return classifyUpstreamSource(allObs, activeProbesRun);
}

const PROVIDER_LABELS: Record<UpstreamProvider, string> = {
  google_ai_studio: "Google AI Studio",
  google_vertex_ai: "Google Vertex AI",
  openai_direct: "OpenAI Direct",
  azure_openai: "Azure OpenAI",
  anthropic_direct: "Anthropic Direct",
  aws_bedrock: "AWS Bedrock",
  anthropic_vertex_ai: "Google Vertex AI (Claude)",
  unknown_sanitized: "Unknown (sanitized gateway)",
  unknown: "Unknown",
};

export function formatUpstreamProviderLabel(provider: UpstreamProvider): string {
  return PROVIDER_LABELS[provider] ?? provider;
}

export function describeUpstreamSource(res: UpstreamSourceResult | null | undefined): string[] {
  if (!res) return [];
  const label = formatUpstreamProviderLabel(res.provider);
  const lines = [
    "Upstream source:",
    `  Provider   : ${label} (confidence: ${(res.confidence * 100).toFixed(0)}%)${res.sanitized ? " [headers/errors sanitized]" : ""}`,
  ];
  if (res.evidence.length > 0) {
    lines.push("  Evidence   :");
    for (const e of res.evidence.slice(0, 6)) {
      lines.push(`    • [${e.signal}] ${e.detail}`);
    }
  }
  return lines;
}
