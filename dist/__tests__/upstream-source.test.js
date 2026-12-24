"use strict";
// v0.13.0 — Unit tests for upstream cloud provider source identification (src/upstream-source/).
Object.defineProperty(exports, "__esModule", { value: true });
const vitest_1 = require("vitest");
const index_js_1 = require("../upstream-source/index.js");
(0, vitest_1.describe)("Upstream cloud provider passive classification", () => {
    (0, vitest_1.it)("identifies Google AI Studio from error body and gs:// rejection", () => {
        const obs = [
            {
                protocol: "gemini",
                status: 400,
                headers: { "content-type": "application/json" },
                rawBody: '{"error":{"code":400,"message":"Invalid value at GenerateContentRequest: gs:// URI is not supported on generativelanguage.googleapis.com","status":"INVALID_ARGUMENT"}}',
            },
        ];
        const res = (0, index_js_1.classifyUpstreamSource)(obs);
        (0, vitest_1.expect)(res.provider).toBe("google_ai_studio");
        (0, vitest_1.expect)(res.confidence).toBe(1.0);
        (0, vitest_1.expect)(res.sanitized).toBe(false);
        (0, vitest_1.expect)(res.evidence.some((e) => e.signal === "body:generativelanguage_endpoint")).toBe(true);
    });
    (0, vitest_1.it)("identifies Google Vertex AI from aiplatform resource path and GCS error", () => {
        const obs = [
            {
                protocol: "gemini",
                status: 403,
                headers: { "x-vertex-trace": "abc" },
                rawBody: '{"error":{"code":403,"message":"Permission denied on aiplatform.googleapis.com projects/my-proj/locations/us-central1/publishers/google/models/gemini-4-neon","status":"PERMISSION_DENIED"}}',
            },
        ];
        const res = (0, index_js_1.classifyUpstreamSource)(obs);
        (0, vitest_1.expect)(res.provider).toBe("google_vertex_ai");
        (0, vitest_1.expect)(res.confidence).toBe(1.0);
        (0, vitest_1.expect)(res.sanitized).toBe(false);
    });
    (0, vitest_1.it)("distinguishes Azure OpenAI from OpenAI Direct", () => {
        const azure = (0, index_js_1.classifyUpstreamSource)([
            {
                protocol: "openai",
                status: 200,
                headers: { "apim-request-id": "1234", "x-ms-region": "East US 2" },
                json: {
                    choices: [{ finish_reason: "stop", content_filter_results: { hate: { filtered: false } } }],
                    prompt_filter_results: [{ prompt_index: 0 }],
                },
            },
        ]);
        (0, vitest_1.expect)(azure.provider).toBe("azure_openai");
        (0, vitest_1.expect)(azure.confidence).toBe(1.0);
        const openai = (0, index_js_1.classifyUpstreamSource)([
            {
                protocol: "openai",
                status: 200,
                headers: { "openai-organization": "org-abc", "openai-processing-ms": "412", "x-request-id": "req_9a8b7c" },
                rawBody: '{"id":"chatcmpl-123"}',
            },
        ]);
        (0, vitest_1.expect)(openai.provider).toBe("openai_direct");
        (0, vitest_1.expect)(openai.confidence).toBeGreaterThanOrEqual(0.95);
    });
    (0, vitest_1.it)("distinguishes Anthropic Direct vs AWS Bedrock vs Vertex AI (Claude)", () => {
        const bedrock = (0, index_js_1.classifyUpstreamSource)([
            {
                protocol: "anthropic",
                status: 400,
                headers: { "x-amzn-errortype": "ValidationException", "x-amzn-requestid": "req-aws-1" },
                json: { id: "msg_bdrk_01XYZ" },
            },
        ]);
        (0, vitest_1.expect)(bedrock.provider).toBe("aws_bedrock");
        (0, vitest_1.expect)(bedrock.confidence).toBe(1.0);
        const vertexClaude = (0, index_js_1.classifyUpstreamSource)([
            {
                protocol: "anthropic",
                status: 200,
                headers: {},
                json: { id: "msg_vrtx_01ABC" },
            },
        ]);
        (0, vitest_1.expect)(vertexClaude.provider).toBe("anthropic_vertex_ai");
        (0, vitest_1.expect)(vertexClaude.confidence).toBe(1.0);
        const directClaude = (0, index_js_1.classifyUpstreamSource)([
            {
                protocol: "anthropic",
                status: 200,
                headers: { "anthropic-ratelimit-requests-limit": "1000" },
                json: { id: "msg_01DirectXYZ" },
            },
        ]);
        (0, vitest_1.expect)(directClaude.provider).toBe("anthropic_direct");
        (0, vitest_1.expect)(directClaude.confidence).toBeGreaterThanOrEqual(0.95);
    });
    (0, vitest_1.it)("honestly reports unknown_sanitized when a relay strips all headers and rewrites errors", () => {
        const res = (0, index_js_1.classifyUpstreamSource)([
            {
                protocol: "openai",
                status: 200,
                headers: { "content-type": "application/json", server: "nginx" },
                rawBody: '{"id":"chatcmpl-generic","choices":[{"message":{"content":"OK"}}]}',
            },
            {
                protocol: "openai",
                status: 400,
                headers: { "content-type": "application/json" },
                rawBody: '{"error":{"message":"bad request"}}',
            },
        ]);
        (0, vitest_1.expect)(res.provider).toBe("unknown_sanitized");
        (0, vitest_1.expect)(res.sanitized).toBe(true);
        (0, vitest_1.expect)(res.confidence).toBe(0);
        (0, vitest_1.expect)(res.evidence).toEqual([]);
        (0, vitest_1.expect)((0, index_js_1.describeUpstreamSource)(res).join("\n")).toContain("Unknown (sanitized gateway)");
    });
    (0, vitest_1.it)("does not misclassify new-api forged x-request-id (req_...) as openai_direct", () => {
        const res = (0, index_js_1.classifyUpstreamSource)([
            {
                protocol: "openai",
                status: 200,
                headers: { "x-new-api-version": "v1.0.36-rc.47", "x-request-id": "req_1234567890abcdef" },
                rawBody: '{"id":"chatcmpl-123"}',
            },
        ]);
        (0, vitest_1.expect)(res.provider).toBe("unknown_sanitized");
        (0, vitest_1.expect)(res.sanitized).toBe(true);
        (0, vitest_1.expect)(res.confidence).toBe(0);
    });
});
(0, vitest_1.describe)("detectUpstreamSource with active boundary probes", () => {
    (0, vitest_1.it)("runs active probes and upgrades classification when passive headers were stripped", async () => {
        const res = await (0, index_js_1.detectUpstreamSource)({
            observations: [
                { protocol: "openai", status: 200, headers: { server: "nginx" }, rawBody: '{"ok":true}' },
            ],
            active: true,
            modelId: "gemini-4-neon",
            send: {
                openai: async () => ({
                    ok: false,
                    status: 400,
                    headers: {},
                    rawBody: '{"error":{"message":"invalid max_tokens"}}',
                    json: { error: { message: "invalid max_tokens" } },
                }),
                gemini: async () => ({
                    ok: false,
                    status: 400,
                    headers: {},
                    rawBody: '{"error":{"message":"gs://bazaarlink-probe-nonexistent-bucket-check/sample.txt: Cloud Storage bucket not found on aiplatform.googleapis.com"}}',
                    json: null,
                }),
            },
        });
        (0, vitest_1.expect)(res.activeProbesRun).toEqual(["openai_invalid_param", "gemini_gcs_uri"]);
        (0, vitest_1.expect)(res.provider).toBe("google_vertex_ai");
        (0, vitest_1.expect)(res.confidence).toBe(1.0);
    });
});
//# sourceMappingURL=upstream-source.test.js.map