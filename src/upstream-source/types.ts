// src/upstream-source/types.ts — Upstream cloud provider source identification types (v0.13.0).

import type { Protocol } from "../identity-signals/common.js";

export const UPSTREAM_SOURCE_VERSION = 1;

export type UpstreamProvider =
  | "google_ai_studio"
  | "google_vertex_ai"
  | "openai_direct"
  | "azure_openai"
  | "anthropic_direct"
  | "aws_bedrock"
  | "anthropic_vertex_ai"
  | "unknown_sanitized"
  | "unknown";

export interface UpstreamObservation {
  protocol: Protocol;
  status: number | null;
  /** Lower-cased raw HTTP response headers. */
  headers?: Record<string, string>;
  /** Untruncated raw HTTP response body text. */
  rawBody?: string;
  /** Parsed JSON body if available. */
  json?: unknown | null;
  /** Optional label identifying which probe produced this observation. */
  source?: string;
}

export interface UpstreamEvidenceItem {
  signal: string;
  provider: Exclude<UpstreamProvider, "unknown" | "unknown_sanitized">;
  weight: number;
  detail: string;
}

export interface UpstreamSourceResult {
  v: number;
  provider: UpstreamProvider;
  /** 0..1 calibrated confidence. Low/0 when gateway strips headers and errors. */
  confidence: number;
  /** True when responses were received but contained no upstream-identifying headers or error signatures. */
  sanitized: boolean;
  /** Ordered list of matched evidence signals. */
  evidence: UpstreamEvidenceItem[];
  /** Active boundary probes executed during this detection pass. */
  activeProbesRun: string[];
  /** Number of HTTP observations inspected. */
  observationsCount: number;
}
