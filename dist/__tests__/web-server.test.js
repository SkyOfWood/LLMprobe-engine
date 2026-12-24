"use strict";
// v0.13.0 — Unit tests for the lightweight local Web UI server & fetch error diagnostics.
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
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
const http = __importStar(require("http"));
const vitest_1 = require("vitest");
const web_server_js_1 = require("../web-server.js");
const runner_js_1 = require("../runner.js");
function requestLocal(port, method, path, body) {
    return new Promise((resolve, reject) => {
        const payload = body !== undefined ? JSON.stringify(body) : undefined;
        const req = http.request({
            host: "127.0.0.1",
            port,
            path,
            method,
            headers: payload ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) } : {},
        }, (res) => {
            const chunks = [];
            res.on("data", (c) => chunks.push(c));
            res.on("end", () => resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString("utf-8") }));
        });
        req.on("error", reject);
        if (payload)
            req.write(payload);
        req.end();
    });
}
(0, vitest_1.describe)("formatFetchError", () => {
    (0, vitest_1.it)("extracts nested undici cause code and host instead of bare 'fetch failed'", () => {
        const cause = Object.assign(new Error("getaddrinfo ENOTFOUND api.example.invalid"), {
            code: "ENOTFOUND",
            hostname: "api.example.invalid",
        });
        const err = Object.assign(new TypeError("fetch failed"), { cause });
        const msg = (0, runner_js_1.formatFetchError)(err);
        (0, vitest_1.expect)(msg).toContain("fetch failed");
        (0, vitest_1.expect)(msg).toContain("ENOTFOUND");
        (0, vitest_1.expect)(msg).toContain("api.example.invalid");
    });
});
(0, vitest_1.describe)("Lightweight local Web UI server", () => {
    let activeServer = null;
    (0, vitest_1.afterEach)(async () => {
        if (activeServer) {
            await new Promise((r) => activeServer.close(() => r()));
            activeServer = null;
        }
    });
    (0, vitest_1.it)("serves healthcheck, HTML dashboard, preflight check, and executes mocked runProbes without echoing apiKey", async () => {
        const fakeReport = {
            baseUrl: "relay.local/v1",
            modelId: "gemini-4-neon",
            claimedModel: "gemini-4-neon",
            startedAt: "2026-12-23T00:00:00.000Z",
            completedAt: "2026-12-23T00:00:02.000Z",
            score: 95,
            scoreMax: 95,
            totalInputTokens: 120,
            totalOutputTokens: 60,
            results: [],
            upstreamSource: {
                v: 1,
                provider: "google_ai_studio",
                confidence: 1.0,
                sanitized: false,
                evidence: [{ signal: "body:generativelanguage_endpoint", provider: "google_ai_studio", weight: 1, detail: "matched" }],
                activeProbesRun: [],
                observationsCount: 1,
            },
        };
        let runnerCalls = 0;
        const { server, port } = await (0, web_server_js_1.startWebServer)({
            port: 0,
            preflightChecker: async (opts) => ({
                ok: opts.baseUrl !== "dead.local/v1",
                checks: [
                    {
                        name: "openai",
                        target: `${opts.baseUrl}/chat/completions`,
                        ok: opts.baseUrl !== "dead.local/v1",
                        abort: opts.baseUrl === "dead.local/v1",
                        status: opts.baseUrl === "dead.local/v1" ? null : 200,
                        latencyMs: 42,
                        error: opts.baseUrl === "dead.local/v1" ? "fetch failed → ENOTFOUND dead.local" : null,
                    },
                ],
            }),
            runner: async (opts) => {
                runnerCalls++;
                opts.onProgress?.({
                    probeId: "p1",
                    label: "Probe 1",
                    group: "integrity",
                    neutral: false,
                    status: "done",
                    passed: true,
                    passReason: "ok",
                    ttftMs: 100,
                    durationMs: 200,
                    inputTokens: 10,
                    outputTokens: 5,
                    tps: 25,
                    response: "OK",
                    error: null,
                }, 1, 1);
                return fakeReport;
            },
        });
        activeServer = server;
        const health = await requestLocal(port, "GET", "/api/health");
        (0, vitest_1.expect)(health.status).toBe(200);
        (0, vitest_1.expect)(JSON.parse(health.text)).toMatchObject({ status: "ok" });
        const html = await requestLocal(port, "GET", "/");
        (0, vitest_1.expect)(html.status).toBe(200);
        (0, vitest_1.expect)(html.text).toContain("测试连通性");
        const scriptMatch = html.text.match(/<script>([\s\S]*?)<\/script>/);
        (0, vitest_1.expect)(scriptMatch).toBeTruthy();
        (0, vitest_1.expect)(() => new Function(scriptMatch[1])).not.toThrow();
        const bad = await requestLocal(port, "POST", "/api/probe", { baseUrl: "relay.local/v1" });
        (0, vitest_1.expect)(bad.status).toBe(400);
        // Preflight endpoint works independently
        const pfDead = await requestLocal(port, "POST", "/api/preflight", {
            baseUrl: "dead.local/v1",
            apiKey: "sk-test",
            modelId: "gemini-4-neon",
        });
        (0, vitest_1.expect)(pfDead.status).toBe(200);
        (0, vitest_1.expect)(JSON.parse(pfDead.text)).toMatchObject({ ok: false });
        // Stream aborts immediately when preflight fails (does NOT call runner)
        const streamAbort = await requestLocal(port, "POST", "/api/probe/stream", {
            baseUrl: "dead.local/v1",
            apiKey: "sk-test",
            modelId: "gemini-4-neon",
        });
        (0, vitest_1.expect)(streamAbort.status).toBe(200);
        (0, vitest_1.expect)(streamAbort.text).toContain('"type":"preflight_failed"');
        (0, vitest_1.expect)(runnerCalls).toBe(0);
        // Stream proceeds when preflight succeeds and never echoes apiKey
        const secretKey = "sk-super-secret-in-memory-only";
        const streamOk = await requestLocal(port, "POST", "/api/probe/stream", {
            baseUrl: "relay.local/v1",
            apiKey: secretKey,
            modelId: "gemini-4-neon",
        });
        (0, vitest_1.expect)(streamOk.status).toBe(200);
        (0, vitest_1.expect)(streamOk.text).toContain('"type":"preflight"');
        (0, vitest_1.expect)(streamOk.text).toContain('"type":"progress"');
        (0, vitest_1.expect)(streamOk.text).toContain('"type":"done"');
        (0, vitest_1.expect)(streamOk.text).not.toContain(secretKey);
        (0, vitest_1.expect)(runnerCalls).toBe(1);
    });
});
//# sourceMappingURL=web-server.test.js.map