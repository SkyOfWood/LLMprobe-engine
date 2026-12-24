"use strict";
// src/upstream-source/index.ts — Unified entry point for upstream cloud provider source identification (v0.13.0).
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __exportStar = (this && this.__exportStar) || function(m, exports) {
    for (var p in m) if (p !== "default" && !Object.prototype.hasOwnProperty.call(exports, p)) __createBinding(exports, m, p);
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.runActiveUpstreamProbes = exports.buildAnthropicErrorProbeBody = exports.buildGeminiGcsUriProbeBody = exports.buildOpenaiErrorProbeBody = exports.UPSTREAM_ACTIVE_TIMEOUT_MS = exports.classifyUpstreamSource = void 0;
exports.detectUpstreamSource = detectUpstreamSource;
exports.formatUpstreamProviderLabel = formatUpstreamProviderLabel;
exports.describeUpstreamSource = describeUpstreamSource;
const transport_js_1 = require("../identity-signals/transport.js");
const passive_js_1 = require("./passive.js");
const active_js_1 = require("./active.js");
__exportStar(require("./types.js"), exports);
var passive_js_2 = require("./passive.js");
Object.defineProperty(exports, "classifyUpstreamSource", { enumerable: true, get: function () { return passive_js_2.classifyUpstreamSource; } });
var active_js_2 = require("./active.js");
Object.defineProperty(exports, "UPSTREAM_ACTIVE_TIMEOUT_MS", { enumerable: true, get: function () { return active_js_2.UPSTREAM_ACTIVE_TIMEOUT_MS; } });
Object.defineProperty(exports, "buildOpenaiErrorProbeBody", { enumerable: true, get: function () { return active_js_2.buildOpenaiErrorProbeBody; } });
Object.defineProperty(exports, "buildGeminiGcsUriProbeBody", { enumerable: true, get: function () { return active_js_2.buildGeminiGcsUriProbeBody; } });
Object.defineProperty(exports, "buildAnthropicErrorProbeBody", { enumerable: true, get: function () { return active_js_2.buildAnthropicErrorProbeBody; } });
Object.defineProperty(exports, "runActiveUpstreamProbes", { enumerable: true, get: function () { return active_js_2.runActiveUpstreamProbes; } });
async function detectUpstreamSource(opts) {
    const allObs = [...opts.observations];
    let activeProbesRun = [];
    if (opts.active && opts.modelId) {
        const senders = {
            openai: opts.send?.openai ?? (opts.openai ? (b, t) => (0, transport_js_1.sendOpenaiChat)(opts.openai, b, t) : undefined),
            gemini: opts.send?.gemini ?? (opts.gemini ? (m, b, t) => (0, transport_js_1.sendGeminiGenerateContent)(opts.gemini, m, b, t) : undefined),
            anthropic: opts.send?.anthropic ?? (opts.anthropic ? (b, h, t) => (0, transport_js_1.sendAnthropicMessages)(opts.anthropic, b, h, t) : undefined),
        };
        const activeRes = await (0, active_js_1.runActiveUpstreamProbes)(opts.modelId, senders, opts.timeoutMs);
        allObs.push(...activeRes.observations);
        activeProbesRun = activeRes.probesRun;
    }
    return (0, passive_js_1.classifyUpstreamSource)(allObs, activeProbesRun);
}
const PROVIDER_LABELS = {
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
function formatUpstreamProviderLabel(provider) {
    return PROVIDER_LABELS[provider] ?? provider;
}
function describeUpstreamSource(res) {
    if (!res)
        return [];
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
//# sourceMappingURL=index.js.map