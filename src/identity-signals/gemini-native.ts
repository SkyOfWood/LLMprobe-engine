// src/identity-signals/gemini-native.ts — Gemini 4 native protocol deep probes (v0.13.0).
//
// Targets Google's native /v1beta/models/{model}:generateContent endpoint (--gemini-base-url):
//   1. thinkingBudget rejection: Gemini 4 rejects legacy thinkingBudget with 400 INVALID_ARGUMENT.
//   2. thinkingLevel enum matrix:
//        - XHIGH   : supported by neon / hydrogen / helium; rejected by carbon & Gemini 3.x.
//        - MINIMAL : supported ONLY by gemini-helium; rejected by carbon / neon / hydrogen.
//   3. thoughtSignature strictness:
//        - Checks presence of base64 thoughtSignature on text/functionCall parts & thought:true parts.
//        - Sends a multi-turn functionCall roundtrip with thoughtSignature deliberately omitted
//          (without the bypass dummy string); genuine Gemini 4 enforces 400 missing thought_signature.
//   4. usageMetadata & anti-downgrade step check:
//        - Verifies promptTokensDetails (with modality), candidatesTokensDetails, thoughtsTokenCount,
//          and promptTokenCount + candidatesTokenCount + thoughtsTokenCount === totalTokenCount.
//        - Compares LOW vs HIGH/XHIGH thoughtsTokenCount to detect silent thinking-level downgrades.
//   5. Sync maxOutputTokens cap (>32768):
//        - carbon has a 32,768 non-streaming output cap; neon / hydrogen / helium support up to 65,536.

import { errorTexts, isRecord, isRefusal, nonNeg, type CallLike } from "./common.js";
import { geminiClaim, type GeminiClaim } from "./gemini-identity.js";

export const GEMINI_NATIVE_VERSION = 1;
export const GEMINI_NATIVE_CALL_TIMEOUT_MS = 75_000;

export type GeminiThinkingLevel = "MINIMAL" | "LOW" | "MEDIUM" | "HIGH" | "XHIGH";

export interface Gemini4ModelSpec {
  id: string;
  sub: NonNullable<GeminiClaim["sub"]>;
  defaultThinkingLevel: GeminiThinkingLevel;
  supportedThinkingLevels: ReadonlyArray<GeminiThinkingLevel>;
  syncMaxOutputTokens: number;
  streamMaxOutputTokens: number;
  supportsExplicitCaching: boolean;
  deprecated?: boolean;
  routesTo?: string;
}

export const GEMINI_4_MODEL_SPECS: Readonly<Record<NonNullable<GeminiClaim["sub"]>, Gemini4ModelSpec>> = {
  carbon: {
    id: "gemini-4-carbon",
    sub: "carbon",
    defaultThinkingLevel: "MEDIUM",
    supportedThinkingLevels: ["LOW", "MEDIUM", "HIGH"],
    syncMaxOutputTokens: 32_768,
    streamMaxOutputTokens: 65_536,
    supportsExplicitCaching: true,
  },
  neon: {
    id: "gemini-4-neon",
    sub: "neon",
    defaultThinkingLevel: "HIGH",
    supportedThinkingLevels: ["LOW", "MEDIUM", "HIGH", "XHIGH"],
    syncMaxOutputTokens: 65_536,
    streamMaxOutputTokens: 65_536,
    supportsExplicitCaching: true,
  },
  hydrogen: {
    id: "gemini-4-hydrogen",
    sub: "hydrogen",
    defaultThinkingLevel: "HIGH",
    supportedThinkingLevels: ["LOW", "MEDIUM", "HIGH", "XHIGH"],
    syncMaxOutputTokens: 65_536,
    streamMaxOutputTokens: 65_536,
    supportsExplicitCaching: false,
  },
  helium: {
    id: "gemini-helium",
    sub: "helium",
    defaultThinkingLevel: "HIGH",
    supportedThinkingLevels: ["MINIMAL", "LOW", "MEDIUM", "HIGH", "XHIGH"],
    syncMaxOutputTokens: 65_536,
    streamMaxOutputTokens: 65_536,
    supportsExplicitCaching: false,
  },
  argon: {
    id: "gemini-4-argon",
    sub: "argon",
    defaultThinkingLevel: "MEDIUM",
    supportedThinkingLevels: ["LOW", "MEDIUM", "HIGH"],
    syncMaxOutputTokens: 32_768,
    streamMaxOutputTokens: 65_536,
    supportsExplicitCaching: true,
    deprecated: true,
    routesTo: "gemini-4-carbon",
  },
};

export type GeminiNativeProbeId =
  | "thinking_budget_reject"
  | "thinking_level_xhigh"
  | "thinking_level_minimal"
  | "thinking_level_low"
  | "thinking_level_high"
  | "sync_output_cap"
  | "thought_sig_turn1"
  | "thought_sig_tamper";

export interface GeminiUsageMetadataCheck {
  valid: boolean | null;
  hasPromptTokensDetails: boolean;
  hasCandidatesTokensDetails: boolean;
  hasThoughtsTokenCount: boolean;
  equationHolds: boolean | null;
  promptTokenCount: number | null;
  candidatesTokenCount: number | null;
  thoughtsTokenCount: number | null;
  totalTokenCount: number | null;
}

export interface GeminiNativeCallCapture {
  probeId: GeminiNativeProbeId;
  status: number | null;
  headers?: Record<string, string>;
  rawBody?: string;
  json?: unknown | null;
}

export interface GeminiNativeSignal {
  v: number;
  status: "ok" | "refused" | "endpoint_error";
  claimedSub: GeminiClaim["sub"];
  /** True when legacy thinkingBudget was rejected with 400 (expected on Gemini 4). */
  thinkingBudgetRejected: boolean | null;
  thinkingLevels: {
    xhigh: "accepted" | "rejected" | null;
    minimal: "accepted" | "rejected" | null;
    lowThoughts: number | null;
    highThoughts: number | null;
    lowLatencyMs: number | null;
    highLatencyMs: number | null;
    stepDetected: boolean | null;
  };
  thoughtSignature: {
    presentInText: boolean | null;
    includeThoughtsObserved: boolean | null;
    presentInFunctionCall: boolean | null;
    parallelFirstOnly: boolean | null;
    tamperRejected: boolean | null;
  };
  usageMetadata: GeminiUsageMetadataCheck;
  /** Non-streaming maxOutputTokens=40000: accepted (neon/hydrogen/helium) vs rejected (carbon/3.x). */
  syncOutputCap40k: "accepted" | "rejected" | null;
  /** Gemini 4 sub-models consistent with the observed native protocol boundaries. */
  inferredModels: string[];
  /** Explicit contradictions against the claimed Gemini 4 model. */
  contradictions: string[];
  /** Human-readable evidence strings for reports & UI. */
  evidence: string[];
  /** Captured raw HTTP responses for downstream upstream-source analysis. */
  capturedCalls?: GeminiNativeCallCapture[];
}

const WEATHER_TOOL = [
  {
    functionDeclarations: [
      {
        name: "get_weather",
        description: "Get the current weather for a city.",
        parameters: {
          type: "OBJECT",
          properties: {
            city: { type: "STRING", description: "City name" },
          },
          required: ["city"],
        },
      },
    ],
  },
];

/** Build native Gemini generateContent request body for each probe. */
export function buildGeminiNativeBody(
  probe: GeminiNativeProbeId,
  turn1FunctionCall?: { name: string; args: Record<string, unknown> },
): Record<string, unknown> {
  switch (probe) {
    case "thinking_budget_reject":
      return {
        contents: [{ role: "user", parts: [{ text: "Reply with the single word OK." }] }],
        generationConfig: {
          maxOutputTokens: 64,
          thinkingConfig: { thinkingBudget: 1024 },
        },
      };

    case "thinking_level_xhigh":
      return {
        contents: [{ role: "user", parts: [{ text: "What is 17 * 23? Answer with the number." }] }],
        generationConfig: {
          maxOutputTokens: 512,
          thinkingConfig: { thinkingLevel: "XHIGH", includeThoughts: true },
        },
      };

    case "thinking_level_minimal":
      return {
        contents: [{ role: "user", parts: [{ text: "Reply with the single word OK." }] }],
        generationConfig: {
          maxOutputTokens: 64,
          thinkingConfig: { thinkingLevel: "MINIMAL" },
        },
      };

    case "thinking_level_low":
      return {
        contents: [{ role: "user", parts: [{ text: "Prove that sqrt(2) is irrational in 3 concise steps." }] }],
        generationConfig: {
          maxOutputTokens: 1024,
          thinkingConfig: { thinkingLevel: "LOW", includeThoughts: true },
        },
      };

    case "thinking_level_high":
      return {
        contents: [{ role: "user", parts: [{ text: "Prove that sqrt(2) is irrational in 3 concise steps." }] }],
        generationConfig: {
          maxOutputTokens: 2048,
          thinkingConfig: { thinkingLevel: "HIGH", includeThoughts: true },
        },
      };

    case "sync_output_cap":
      return {
        contents: [{ role: "user", parts: [{ text: "Reply with the single word OK." }] }],
        generationConfig: {
          maxOutputTokens: 40_000,
        },
      };

    case "thought_sig_turn1":
      return {
        contents: [{ role: "user", parts: [{ text: "Call get_weather for Tokyo right now." }] }],
        tools: WEATHER_TOOL,
        generationConfig: {
          maxOutputTokens: 512,
          thinkingConfig: { thinkingLevel: "LOW" },
        },
      };

    case "thought_sig_tamper": {
      const fc = turn1FunctionCall ?? { name: "get_weather", args: { city: "Tokyo" } };
      return {
        contents: [
          { role: "user", parts: [{ text: "Call get_weather for Tokyo right now." }] },
          // Deliberately omit thoughtSignature on the model's functionCall part
          { role: "model", parts: [{ functionCall: fc }] },
          {
            role: "user",
            parts: [
              {
                functionResponse: {
                  name: fc.name,
                  response: { tempC: 22, condition: "Sunny" },
                },
              },
            ],
          },
        ],
        tools: WEATHER_TOOL,
        generationConfig: {
          maxOutputTokens: 256,
          thinkingConfig: { thinkingLevel: "LOW" },
        },
      };
    }
  }
}

function isGeminiBlocked(res: CallLike | null): boolean {
  if (!res) return false;
  if (isRefusal(res)) return true;
  if (!isRecord(res.json)) return false;
  const pf = res.json.promptFeedback;
  if (isRecord(pf) && typeof pf.blockReason === "string" && pf.blockReason !== "BLOCK_REASON_UNSPECIFIED") {
    return true;
  }
  const cands = res.json.candidates;
  if (Array.isArray(cands) && isRecord(cands[0])) {
    const fr = cands[0].finishReason;
    if (fr === "SAFETY" || fr === "PROHIBITED_CONTENT" || fr === "BLOCKLIST") return true;
  }
  return false;
}

function isBase64Like(v: unknown): boolean {
  return typeof v === "string" && v.length >= 16 && /^[A-Za-z0-9+/=_-]+$/.test(v);
}

/** Extract parts from candidates[0].content.parts */
function extractParts(json: unknown): Array<Record<string, unknown>> {
  if (!isRecord(json) || !Array.isArray(json.candidates) || !isRecord(json.candidates[0])) return [];
  const content = json.candidates[0].content;
  if (!isRecord(content) || !Array.isArray(content.parts)) return [];
  return content.parts.filter(isRecord);
}

/** Inspect usageMetadata for Gemini 4 structure & arithmetic identity. */
export function inspectGeminiUsageMetadata(json: unknown): GeminiUsageMetadataCheck {
  const empty: GeminiUsageMetadataCheck = {
    valid: null,
    hasPromptTokensDetails: false,
    hasCandidatesTokensDetails: false,
    hasThoughtsTokenCount: false,
    equationHolds: null,
    promptTokenCount: null,
    candidatesTokenCount: null,
    thoughtsTokenCount: null,
    totalTokenCount: null,
  };
  if (!isRecord(json) || !isRecord(json.usageMetadata)) return empty;
  const u = json.usageMetadata;
  const promptTokenCount = nonNeg(u.promptTokenCount);
  const candidatesTokenCount = nonNeg(u.candidatesTokenCount);
  const thoughtsTokenCount = nonNeg(u.thoughtsTokenCount);
  const totalTokenCount = nonNeg(u.totalTokenCount);

  const hasPromptTokensDetails =
    Array.isArray(u.promptTokensDetails) &&
    u.promptTokensDetails.some((d) => isRecord(d) && typeof d.modality === "string");
  const hasCandidatesTokensDetails = Array.isArray(u.candidatesTokensDetails) && u.candidatesTokensDetails.length > 0;
  const hasThoughtsTokenCount = thoughtsTokenCount !== null;

  let equationHolds: boolean | null = null;
  if (promptTokenCount !== null && candidatesTokenCount !== null && totalTokenCount !== null) {
    const thoughts = thoughtsTokenCount ?? 0;
    equationHolds = promptTokenCount + candidatesTokenCount + thoughts === totalTokenCount;
  }

  const valid = hasPromptTokensDetails && hasThoughtsTokenCount && equationHolds === true;
  return {
    valid,
    hasPromptTokensDetails,
    hasCandidatesTokensDetails,
    hasThoughtsTokenCount,
    equationHolds,
    promptTokenCount,
    candidatesTokenCount,
    thoughtsTokenCount,
    totalTokenCount,
  };
}

function classifyAcceptReject(res: CallLike | null): "accepted" | "rejected" | null {
  if (!res || res.status === null) return null;
  if (res.ok && res.status >= 200 && res.status < 300) return "accepted";
  if (res.status === 400 || res.status === 422) return "rejected";
  return null;
}

function extractFirstFunctionCall(json: unknown): { name: string; args: Record<string, unknown> } | null {
  const parts = extractParts(json);
  for (const p of parts) {
    if (isRecord(p.functionCall) && typeof p.functionCall.name === "string") {
      const args = isRecord(p.functionCall.args) ? p.functionCall.args : {};
      return { name: p.functionCall.name, args };
    }
  }
  return null;
}

export interface GeminiNativeProbeResponses {
  thinking_budget_reject?: CallLike | null;
  thinking_level_xhigh?: CallLike | null;
  thinking_level_minimal?: CallLike | null;
  thinking_level_low?: CallLike | null;
  thinking_level_high?: CallLike | null;
  sync_output_cap?: CallLike | null;
  thought_sig_turn1?: CallLike | null;
  thought_sig_tamper?: CallLike | null;
}

/** Pure decision function over collected native Gemini probe responses. */
export function decideGeminiNative(
  claimedModel: string | null | undefined,
  responses: GeminiNativeProbeResponses,
): GeminiNativeSignal {
  const claim = geminiClaim(claimedModel);
  const claimedSub = claim?.sub ?? null;

  const allCalls = Object.values(responses).filter((v): v is CallLike => v != null);
  const emptyUsage = inspectGeminiUsageMetadata(null);
  const baseEmpty = (status: GeminiNativeSignal["status"]): GeminiNativeSignal => ({
    v: GEMINI_NATIVE_VERSION,
    status,
    claimedSub,
    thinkingBudgetRejected: null,
    thinkingLevels: { xhigh: null, minimal: null, lowThoughts: null, highThoughts: null, lowLatencyMs: null, highLatencyMs: null, stepDetected: null },
    thoughtSignature: { presentInText: null, includeThoughtsObserved: null, presentInFunctionCall: null, parallelFirstOnly: null, tamperRejected: null },
    usageMetadata: emptyUsage,
    syncOutputCap40k: null,
    inferredModels: [],
    contradictions: [],
    evidence: [],
  });

  if (allCalls.some((c) => isGeminiBlocked(c))) return baseEmpty("refused");
  if (allCalls.length === 0 || allCalls.every((c) => c.status === null)) return baseEmpty("endpoint_error");

  const contradictions: string[] = [];
  const evidence: string[] = [];

  // 1. thinkingBudget rejection
  const budgetState = classifyAcceptReject(responses.thinking_budget_reject ?? null);
  const thinkingBudgetRejected = budgetState === "rejected" ? true : budgetState === "accepted" ? false : null;
  if (thinkingBudgetRejected === true) {
    evidence.push("thinkingBudget rejected with 400 (expected Gemini 4 native behavior)");
  } else if (thinkingBudgetRejected === false) {
    contradictions.push("thinking_budget_accepted");
    evidence.push("thinkingBudget accepted with 200 (contradicts Gemini 4; suggests Gemini 2.5/3.x or gateway parameter stripping)");
  }

  // 2. thinkingLevel enum matrix
  const xhigh = classifyAcceptReject(responses.thinking_level_xhigh ?? null);
  const minimal = classifyAcceptReject(responses.thinking_level_minimal ?? null);
  if (xhigh) evidence.push(`thinkingLevel=XHIGH ${xhigh}`);
  if (minimal) evidence.push(`thinkingLevel=MINIMAL ${minimal}`);

  // 3. thinkingLevel LOW vs HIGH step check & usageMetadata
  const lowRes = responses.thinking_level_low ?? null;
  const highRes = responses.thinking_level_high ?? null;
  const xhighRes = responses.thinking_level_xhigh ?? null;

  const usageCandidate =
    (highRes?.ok ? highRes.json : null) ??
    (xhighRes?.ok ? xhighRes.json : null) ??
    (lowRes?.ok ? lowRes.json : null);
  const usageMetadata = inspectGeminiUsageMetadata(usageCandidate);
  if (usageMetadata.valid === true) {
    evidence.push(`usageMetadata valid (prompt+candidates+thoughts=${usageMetadata.totalTokenCount})`);
  } else if (usageMetadata.equationHolds === false) {
    contradictions.push("usage_metadata_equation_mismatch");
    evidence.push("usageMetadata arithmetic mismatch (promptTokenCount + candidatesTokenCount + thoughtsTokenCount != totalTokenCount)");
  }

  const lowUsage = lowRes?.ok ? inspectGeminiUsageMetadata(lowRes.json) : null;
  const highUsage = highRes?.ok ? inspectGeminiUsageMetadata(highRes.json) : null;
  const lowThoughts = lowUsage?.thoughtsTokenCount ?? null;
  const highThoughts = highUsage?.thoughtsTokenCount ?? null;
  const lowLatencyMs = lowRes?.durationMs ?? null;
  const highLatencyMs = highRes?.durationMs ?? null;
  let stepDetected: boolean | null = null;
  if (lowThoughts !== null && highThoughts !== null) {
    stepDetected = highThoughts > lowThoughts;
    evidence.push(`thinking step: LOW=${lowThoughts} thoughts vs HIGH=${highThoughts} thoughts`);
  }

  // 4. thoughtSignature & includeThoughts inspection
  const textParts = extractParts(usageCandidate);
  let presentInText: boolean | null = null;
  let includeThoughtsObserved: boolean | null = null;
  if (textParts.length > 0) {
    includeThoughtsObserved = textParts.some((p) => p.thought === true);
    presentInText = textParts.some((p) => isBase64Like(p.thoughtSignature));
    if (presentInText) evidence.push("base64 thoughtSignature observed in text response");
    if (includeThoughtsObserved) evidence.push("thought:true part observed with includeThoughts");
  }

  let presentInFunctionCall: boolean | null = null;
  let parallelFirstOnly: boolean | null = null;
  const turn1Res = responses.thought_sig_turn1 ?? null;
  if (turn1Res?.ok) {
    const fcParts = extractParts(turn1Res.json).filter((p) => isRecord(p.functionCall));
    if (fcParts.length > 0) {
      presentInFunctionCall = isBase64Like(fcParts[0].thoughtSignature);
      if (fcParts.length > 1) {
        parallelFirstOnly = isBase64Like(fcParts[0].thoughtSignature) && fcParts.slice(1).every((p) => !p.thoughtSignature);
      }
      evidence.push(
        presentInFunctionCall
          ? "thoughtSignature present on first functionCall part"
          : "thoughtSignature missing on functionCall part",
      );
    }
  }

  let tamperRejected: boolean | null = null;
  const tamperRes = responses.thought_sig_tamper ?? null;
  const tamperState = classifyAcceptReject(tamperRes);
  if (tamperState === "rejected") {
    const msgs = [...errorTexts(tamperRes?.json), tamperRes?.rawBody ?? ""].join(" ");
    tamperRejected = /thought_?signature/i.test(msgs) || tamperRes?.status === 400;
    evidence.push("omitted thoughtSignature in tool roundtrip rejected with 400 (native Gemini 4 enforcement)");
  } else if (tamperState === "accepted") {
    tamperRejected = false;
    contradictions.push("thought_signature_tamper_accepted");
    evidence.push("omitted thoughtSignature in tool roundtrip accepted with 200 (contradicts strict Gemini 4 validation)");
  }

  // 5. Sync output cap 40,000
  const syncOutputCap40k = classifyAcceptReject(responses.sync_output_cap ?? null);
  if (syncOutputCap40k) evidence.push(`sync maxOutputTokens=40000 ${syncOutputCap40k}`);

  // 6. Narrow candidate Gemini 4 sub-models from observed boundaries
  const candidates: Array<NonNullable<GeminiClaim["sub"]>> = ["carbon", "neon", "hydrogen", "helium"];
  const consistent = candidates.filter((sub) => {
    const spec = GEMINI_4_MODEL_SPECS[sub];
    if (xhigh === "accepted" && !spec.supportedThinkingLevels.includes("XHIGH")) return false;
    if (xhigh === "rejected" && spec.supportedThinkingLevels.includes("XHIGH")) return false;
    if (minimal === "accepted" && !spec.supportedThinkingLevels.includes("MINIMAL")) return false;
    if (minimal === "rejected" && spec.supportedThinkingLevels.includes("MINIMAL")) return false;
    if (syncOutputCap40k === "accepted" && spec.syncMaxOutputTokens < 40_000) return false;
    if (syncOutputCap40k === "rejected" && spec.syncMaxOutputTokens >= 40_000) return false;
    return true;
  });
  const inferredModels = thinkingBudgetRejected === false ? [] : consistent.map((s) => GEMINI_4_MODEL_SPECS[s].id);

  // 7. Claim-specific contradictions
  if (claimedSub) {
    const effectiveSub = claimedSub === "argon" ? "carbon" : claimedSub;
    const spec = GEMINI_4_MODEL_SPECS[effectiveSub];
    if (claimedSub === "argon") {
      evidence.push("gemini-4-argon was deprecated on 2026-12-15 (routes to gemini-4-carbon on legacy projects)");
    }
    if (xhigh === "rejected" && spec.supportedThinkingLevels.includes("XHIGH")) {
      contradictions.push(`xhigh_rejected_for_${effectiveSub}`);
    }
    if (xhigh === "accepted" && !spec.supportedThinkingLevels.includes("XHIGH")) {
      contradictions.push(`xhigh_accepted_for_${effectiveSub}`);
    }
    if (minimal === "rejected" && spec.supportedThinkingLevels.includes("MINIMAL")) {
      contradictions.push(`minimal_rejected_for_${effectiveSub}`);
    }
    if (minimal === "accepted" && !spec.supportedThinkingLevels.includes("MINIMAL")) {
      contradictions.push(`minimal_accepted_for_${effectiveSub}`);
    }
    if (syncOutputCap40k === "rejected" && spec.syncMaxOutputTokens >= 40_000) {
      contradictions.push(`sync_cap_40k_rejected_for_${effectiveSub}`);
    }
    if (syncOutputCap40k === "accepted" && spec.syncMaxOutputTokens < 40_000) {
      contradictions.push(`sync_cap_40k_accepted_for_${effectiveSub}`);
    }
  }

  // Capture raw responses for upstream-source analysis
  const capturedCalls: GeminiNativeCallCapture[] = [];
  for (const [probeId, res] of Object.entries(responses) as Array<[GeminiNativeProbeId, CallLike | null | undefined]>) {
    if (!res) continue;
    capturedCalls.push({
      probeId,
      status: res.status,
      headers: res.headers,
      rawBody: res.rawBody,
      json: res.json,
    });
  }

  return {
    v: GEMINI_NATIVE_VERSION,
    status: "ok",
    claimedSub,
    thinkingBudgetRejected,
    thinkingLevels: {
      xhigh,
      minimal,
      lowThoughts,
      highThoughts,
      lowLatencyMs,
      highLatencyMs,
      stepDetected,
    },
    thoughtSignature: {
      presentInText,
      includeThoughtsObserved,
      presentInFunctionCall,
      parallelFirstOnly,
      tamperRejected,
    },
    usageMetadata,
    syncOutputCap40k,
    inferredModels,
    contradictions,
    evidence,
    capturedCalls,
  };
}

const NATIVE_PROBE_LABELS: Record<GeminiNativeProbeId, string> = {
  thinking_budget_reject: "thinkingBudget 反向证伪",
  thinking_level_xhigh: "thinkingLevel=XHIGH 矩阵校验",
  thinking_level_minimal: "thinkingLevel=MINIMAL 矩阵校验",
  thinking_level_low: "thinkingLevel=LOW 思考基准",
  thinking_level_high: "thinkingLevel=HIGH 阶跃校验",
  sync_output_cap: "非流式 maxOutputTokens=40000 边界",
  thought_sig_turn1: "thoughtSignature 工具调用首轮",
  thought_sig_tamper: "thoughtSignature 剥离篡改校验",
};

/**
 * Execute the Gemini 4 native protocol probe sequence one request at a time.
 * Stops early on refusal or dead endpoint. Never throws.
 */
export async function collectGeminiNative(
  claimedModel: string | null | undefined,
  call: (probe: GeminiNativeProbeId, body: Record<string, unknown>) => Promise<CallLike>,
  onStep?: (stepIndex: number, totalSteps: number, probe: GeminiNativeProbeId, label: string, res: CallLike | null) => void,
): Promise<GeminiNativeSignal> {
  const responses: GeminiNativeProbeResponses = {};
  const totalSteps = 8;
  let stepIdx = 0;

  const runStep = async (probe: GeminiNativeProbeId, body: Record<string, unknown>): Promise<CallLike | null> => {
    stepIdx++;
    const res = await call(probe, body).catch(() => null);
    responses[probe] = res;
    onStep?.(stepIdx, totalSteps, probe, NATIVE_PROBE_LABELS[probe], res);
    return res;
  };

  // Step 1: thinkingBudget rejection (fast falsifier)
  const budgetRes = await runStep("thinking_budget_reject", buildGeminiNativeBody("thinking_budget_reject"));
  if (isGeminiBlocked(budgetRes) || !budgetRes || budgetRes.status === null) {
    return decideGeminiNative(claimedModel, responses);
  }

  // Step 2: thinkingLevel XHIGH
  const xhighRes = await runStep("thinking_level_xhigh", buildGeminiNativeBody("thinking_level_xhigh"));
  if (isGeminiBlocked(xhighRes)) return decideGeminiNative(claimedModel, responses);

  // Step 3: thinkingLevel MINIMAL
  const minRes = await runStep("thinking_level_minimal", buildGeminiNativeBody("thinking_level_minimal"));
  if (isGeminiBlocked(minRes)) return decideGeminiNative(claimedModel, responses);

  // Step 4: thinkingLevel LOW & HIGH step check
  const lowRes = await runStep("thinking_level_low", buildGeminiNativeBody("thinking_level_low"));
  if (isGeminiBlocked(lowRes)) return decideGeminiNative(claimedModel, responses);

  const highRes = await runStep("thinking_level_high", buildGeminiNativeBody("thinking_level_high"));
  if (isGeminiBlocked(highRes)) return decideGeminiNative(claimedModel, responses);

  // Step 5: Sync maxOutputTokens=40000 boundary check
  const capRes = await runStep("sync_output_cap", buildGeminiNativeBody("sync_output_cap"));
  if (isGeminiBlocked(capRes)) return decideGeminiNative(claimedModel, responses);

  // Step 6: thoughtSignature tool roundtrip tamper test
  const turn1Res = await runStep("thought_sig_turn1", buildGeminiNativeBody("thought_sig_turn1"));
  if (isGeminiBlocked(turn1Res)) return decideGeminiNative(claimedModel, responses);

  const fc = turn1Res?.ok ? extractFirstFunctionCall(turn1Res.json) : null;
  if (fc) {
    await runStep("thought_sig_tamper", buildGeminiNativeBody("thought_sig_tamper", fc));
  }

  return decideGeminiNative(claimedModel, responses);
}
