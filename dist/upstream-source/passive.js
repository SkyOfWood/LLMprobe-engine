"use strict";
// src/upstream-source/passive.ts — Pure passive classifier for upstream cloud provider source (v0.13.0).
//
// Inspects raw HTTP response headers and untruncated response/error bodies across OpenAI, Anthropic,
// and Google Gemini protocols to distinguish:
//   - Google AI Studio vs Google Vertex AI
//   - OpenAI Direct vs Azure OpenAI
//   - Anthropic Direct vs AWS Bedrock vs Vertex AI (Claude)
//
// Anti-false-positive guarantee:
//   If a relay gateway strips upstream headers and rewrites error payloads, this classifier
//   honestly returns `provider: "unknown_sanitized"` with `sanitized: true` and `confidence: 0`
//   rather than guessing.
Object.defineProperty(exports, "__esModule", { value: true });
exports.classifyUpstreamSource = classifyUpstreamSource;
const common_js_1 = require("../identity-signals/common.js");
const types_js_1 = require("./types.js");
function lowerHeaders(h) {
    const out = {};
    if (!h)
        return out;
    for (const [k, v] of Object.entries(h)) {
        out[k.toLowerCase()] = v;
    }
    return out;
}
function collectEvidenceFromObservation(obs) {
    const ev = [];
    const headers = lowerHeaders(obs.headers);
    const rawBody = obs.rawBody ?? (obs.json != null ? safeStringify(obs.json) : "");
    const json = obs.json;
    // ── 1. Google: AI Studio vs Vertex AI ───────────────────────────────────
    if (/generativelanguage\.googleapis\.com/i.test(rawBody)) {
        ev.push({
            signal: "body:generativelanguage_endpoint",
            provider: "google_ai_studio",
            weight: 1.0,
            detail: "Error/body references generativelanguage.googleapis.com",
        });
    }
    if (/\bAPI_KEY_INVALID\b/.test(rawBody) || /\bGenerateContentRequest\b/.test(rawBody)) {
        const marker = /\bAPI_KEY_INVALID\b/.test(rawBody) ? "API_KEY_INVALID" : "GenerateContentRequest";
        ev.push({
            signal: `body:ai_studio_${marker.toLowerCase()}`,
            provider: "google_ai_studio",
            weight: 0.85,
            detail: `Body contains AI Studio proto/auth marker (${marker})`,
        });
    }
    if (/generativelanguage\.googleapis\.com\/v1beta\/files\//i.test(rawBody)) {
        ev.push({
            signal: "body:ai_studio_files_api",
            provider: "google_ai_studio",
            weight: 0.9,
            detail: "Body references AI Studio Files API URI",
        });
    }
    if (/gs:\/\/.*not\s+supported|unsupported\s+file\s+uri|only\s+files\s+uploaded/i.test(rawBody)) {
        ev.push({
            signal: "body:gs_uri_rejected_ai_studio",
            provider: "google_ai_studio",
            weight: 0.8,
            detail: "Endpoint rejected gs:// Cloud Storage URI (AI Studio behavior)",
        });
    }
    if (/aiplatform\.googleapis\.com/i.test(rawBody)) {
        ev.push({
            signal: "body:aiplatform_endpoint",
            provider: "google_vertex_ai",
            weight: 1.0,
            detail: "Error/body references aiplatform.googleapis.com",
        });
    }
    if (/projects\/[^/\s"']+\/locations\/[^/\s"']+\/publishers\/google\/models\//i.test(rawBody)) {
        ev.push({
            signal: "body:vertex_resource_path",
            provider: "google_vertex_ai",
            weight: 1.0,
            detail: "Body contains Vertex AI resource path (projects/.../locations/.../publishers/google/models/...)",
        });
    }
    if (/aiplatform\.endpoints\.predict|PERMISSION_DENIED.*(?:vertex|aiplatform|iam\.googleapis\.com)/i.test(rawBody)) {
        ev.push({
            signal: "body:vertex_gcp_iam",
            provider: "google_vertex_ai",
            weight: 0.9,
            detail: "Body exposes GCP IAM / Vertex AI permission or quota error",
        });
    }
    if (/(?:storage\.objects\.get|Cloud Storage|bucket.*not\s+found|does\s+not\s+have\s+storage)/i.test(rawBody) && /gs:\/\//i.test(rawBody)) {
        ev.push({
            signal: "body:vertex_gcs_resolution",
            provider: "google_vertex_ai",
            weight: 0.85,
            detail: "Endpoint attempted to resolve gs:// Cloud Storage URI (Vertex AI behavior)",
        });
    }
    for (const k of Object.keys(headers)) {
        if (k.startsWith("x-vertex-")) {
            ev.push({
                signal: `header:${k}`,
                provider: "google_vertex_ai",
                weight: 0.95,
                detail: `Vertex-specific response header (${k})`,
            });
        }
    }
    // ── 2. OpenAI: Direct vs Azure OpenAI ───────────────────────────────────
    if (headers["apim-request-id"]) {
        ev.push({
            signal: "header:apim-request-id",
            provider: "azure_openai",
            weight: 1.0,
            detail: "Azure API Management header (apim-request-id)",
        });
    }
    if (headers["x-ms-region"]) {
        ev.push({
            signal: "header:x-ms-region",
            provider: "azure_openai",
            weight: 0.95,
            detail: `Azure region header (x-ms-region: ${headers["x-ms-region"]})`,
        });
    }
    if (headers["azureml-model-session"]) {
        ev.push({
            signal: "header:azureml-model-session",
            provider: "azure_openai",
            weight: 0.95,
            detail: "Azure ML session header (azureml-model-session)",
        });
    }
    if (/\bDeploymentNotFound\b/.test(rawBody)) {
        ev.push({
            signal: "body:azure_deployment_not_found",
            provider: "azure_openai",
            weight: 1.0,
            detail: "Azure OpenAI error code DeploymentNotFound",
        });
    }
    if (/\bResponsibleAIPolicyViolation\b/.test(rawBody) || hasAzureContentFilterFields(json, rawBody)) {
        ev.push({
            signal: "body:azure_content_filter",
            provider: "azure_openai",
            weight: 0.95,
            detail: "Azure OpenAI prompt_filter_results / content_filter_results / ResponsibleAIPolicyViolation detected",
        });
    }
    if (headers["openai-organization"]) {
        ev.push({
            signal: "header:openai-organization",
            provider: "openai_direct",
            weight: 0.95,
            detail: "OpenAI direct header (openai-organization)",
        });
    }
    if (headers["openai-processing-ms"]) {
        ev.push({
            signal: "header:openai-processing-ms",
            provider: "openai_direct",
            weight: 0.85,
            detail: "OpenAI direct header (openai-processing-ms)",
        });
    }
    if (headers["openai-version"] && !headers["apim-request-id"] && !headers["x-ms-region"]) {
        ev.push({
            signal: "header:openai-version",
            provider: "openai_direct",
            weight: 0.7,
            detail: `OpenAI version header (${headers["openai-version"]})`,
        });
    }
    const isKnownRelayGateway = Boolean(headers["x-new-api-version"] ||
        headers["x-oneapi-request-id"] ||
        Object.keys(headers).some((k) => k.startsWith("x-litellm-") || k.startsWith("cf-aig-") || k.startsWith("helicone-") || k.startsWith("x-portkey-") || k.startsWith("x-kong-")));
    if (headers["x-request-id"] &&
        /^req_[a-zA-Z0-9]+$/.test(headers["x-request-id"]) &&
        obs.protocol === "openai" &&
        !headers["apim-request-id"] &&
        !isKnownRelayGateway) {
        ev.push({
            signal: "header:openai_x-request-id",
            provider: "openai_direct",
            weight: 0.55,
            detail: "OpenAI-style x-request-id (req_...)",
        });
    }
    // ── 3. Anthropic: Direct vs AWS Bedrock vs Vertex AI (Claude) ───────────
    const msgId = extractMessageId(json);
    if (msgId) {
        if (msgId.startsWith("msg_bdrk_")) {
            ev.push({
                signal: "id_prefix:msg_bdrk_",
                provider: "aws_bedrock",
                weight: 1.0,
                detail: "Anthropic message ID has AWS Bedrock prefix (msg_bdrk_)",
            });
        }
        else if (msgId.startsWith("msg_vrtx_")) {
            ev.push({
                signal: "id_prefix:msg_vrtx_",
                provider: "anthropic_vertex_ai",
                weight: 1.0,
                detail: "Anthropic message ID has Google Vertex AI prefix (msg_vrtx_)",
            });
        }
        else if (msgId.startsWith("msg_01")) {
            ev.push({
                signal: "id_prefix:msg_01",
                provider: "anthropic_direct",
                weight: 0.75,
                detail: "Anthropic message ID has direct API prefix (msg_01...)",
            });
        }
    }
    if (headers["x-amzn-errortype"]) {
        ev.push({
            signal: "header:x-amzn-errortype",
            provider: "aws_bedrock",
            weight: 1.0,
            detail: `AWS error type header (x-amzn-errortype: ${headers["x-amzn-errortype"]})`,
        });
    }
    if (headers["x-amzn-requestid"]) {
        ev.push({
            signal: "header:x-amzn-requestid",
            provider: "aws_bedrock",
            weight: 0.95,
            detail: "AWS request ID header (x-amzn-requestid)",
        });
    }
    for (const k of Object.keys(headers)) {
        if (k.startsWith("x-amzn-bedrock-")) {
            ev.push({
                signal: `header:${k}`,
                provider: "aws_bedrock",
                weight: 1.0,
                detail: `AWS Bedrock header (${k})`,
            });
        }
    }
    if (/bedrock-2023-05-31|\bValidationException\b|\bThrottlingException\b/.test(rawBody)) {
        ev.push({
            signal: "body:aws_bedrock_error",
            provider: "aws_bedrock",
            weight: 0.85,
            detail: "Body contains AWS Bedrock version or exception marker",
        });
    }
    if (/vertex-2023-10-16/.test(rawBody) || /publishers\/anthropic\/models\//i.test(rawBody)) {
        ev.push({
            signal: "body:anthropic_vertex_marker",
            provider: "anthropic_vertex_ai",
            weight: 1.0,
            detail: "Body contains Vertex AI Claude marker (vertex-2023-10-16 / publishers/anthropic/models)",
        });
    }
    for (const k of Object.keys(headers)) {
        if (k.startsWith("anthropic-ratelimit-")) {
            ev.push({
                signal: `header:${k}`,
                provider: "anthropic_direct",
                weight: 0.95,
                detail: `Anthropic direct rate-limit header (${k})`,
            });
            break;
        }
    }
    if (headers["anthropic-organization-id"]) {
        ev.push({
            signal: "header:anthropic-organization-id",
            provider: "anthropic_direct",
            weight: 0.95,
            detail: "Anthropic direct organization header",
        });
    }
    if ((0, common_js_1.isRecord)(json) &&
        json.type === "error" &&
        (0, common_js_1.isRecord)(json.error) &&
        typeof json.error.type === "string" &&
        /^(?:invalid_request_error|authentication_error|permission_error|rate_limit_error|overloaded_error)$/.test(json.error.type) &&
        !headers["x-amzn-requestid"] &&
        !headers["x-amzn-errortype"] &&
        !/aiplatform\.googleapis\.com/i.test(rawBody)) {
        ev.push({
            signal: `body:anthropic_error_${json.error.type}`,
            provider: "anthropic_direct",
            weight: 0.6,
            detail: `Native Anthropic JSON error envelope (${json.error.type})`,
        });
    }
    return ev;
}
function hasAzureContentFilterFields(json, rawBody) {
    if (/"prompt_filter_results"\s*:/.test(rawBody) || /"content_filter_results"\s*:/.test(rawBody)) {
        return true;
    }
    if ((0, common_js_1.isRecord)(json)) {
        if (Array.isArray(json.prompt_filter_results))
            return true;
        const c0 = Array.isArray(json.choices) && (0, common_js_1.isRecord)(json.choices[0]) ? json.choices[0] : null;
        if (c0 && (0, common_js_1.isRecord)(c0.content_filter_results))
            return true;
    }
    return false;
}
function extractMessageId(json) {
    if (!(0, common_js_1.isRecord)(json))
        return null;
    if (typeof json.id === "string")
        return json.id;
    return null;
}
function safeStringify(v) {
    try {
        return JSON.stringify(v);
    }
    catch {
        return "";
    }
}
/**
 * Classify upstream cloud provider from one or more passive/active HTTP observations.
 * Deduplicates signals by `(provider, signal)` and computes a bounded confidence score.
 * Returns `unknown_sanitized` when observations were received but no upstream markers survived.
 */
function classifyUpstreamSource(observations, activeProbesRun = []) {
    const validObs = observations.filter((o) => o.status !== null);
    if (validObs.length === 0) {
        return {
            v: types_js_1.UPSTREAM_SOURCE_VERSION,
            provider: "unknown",
            confidence: 0,
            sanitized: false,
            evidence: [],
            activeProbesRun,
            observationsCount: 0,
        };
    }
    // Collect & deduplicate evidence items by provider + signal
    const dedup = new Map();
    for (const obs of validObs) {
        for (const item of collectEvidenceFromObservation(obs)) {
            const key = `${item.provider}::${item.signal}`;
            const existing = dedup.get(key);
            if (!existing || item.weight > existing.weight) {
                dedup.set(key, item);
            }
        }
    }
    const allEvidence = Array.from(dedup.values()).sort((a, b) => b.weight - a.weight);
    if (allEvidence.length === 0) {
        return {
            v: types_js_1.UPSTREAM_SOURCE_VERSION,
            provider: "unknown_sanitized",
            confidence: 0,
            sanitized: true,
            evidence: [],
            activeProbesRun,
            observationsCount: validObs.length,
        };
    }
    // Score each provider: noisy-OR combination of independent evidence weights so multiple
    // corroborating signals raise confidence smoothly toward 1.0 without exceeding 1.0.
    const providerScores = new Map();
    for (const item of allEvidence) {
        const cur = providerScores.get(item.provider) ?? { score: 0, maxWeight: 0, items: [] };
        cur.score = 1 - (1 - cur.score) * (1 - Math.min(0.99, item.weight));
        cur.maxWeight = Math.max(cur.maxWeight, item.weight);
        cur.items.push(item);
        providerScores.set(item.provider, cur);
    }
    const ranked = Array.from(providerScores.entries()).sort((a, b) => b[1].score - a[1].score || b[1].maxWeight - a[1].maxWeight);
    const [topProvider, topData] = ranked[0];
    const secondScore = ranked.length > 1 ? ranked[1][1].score : 0;
    // If two different providers have near-equal conflicting signals, do not over-claim.
    if (ranked.length > 1 && topData.score - secondScore < 0.15 && topData.maxWeight < 0.95) {
        return {
            v: types_js_1.UPSTREAM_SOURCE_VERSION,
            provider: "unknown_sanitized",
            confidence: Math.round(topData.score * 40) / 100,
            sanitized: true,
            evidence: allEvidence,
            activeProbesRun,
            observationsCount: validObs.length,
        };
    }
    const finalConfidence = topData.maxWeight >= 1.0
        ? 1.0
        : Math.round(Math.min(0.99, topData.score) * 100) / 100;
    return {
        v: types_js_1.UPSTREAM_SOURCE_VERSION,
        provider: topProvider,
        confidence: finalConfidence,
        sanitized: false,
        evidence: allEvidence,
        activeProbesRun,
        observationsCount: validObs.length,
    };
}
//# sourceMappingURL=passive.js.map