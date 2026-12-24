// v0.13.0 — Unit tests for the lightweight local Web UI server & fetch error diagnostics.

import * as http from "http";
import { afterEach, describe, expect, it } from "vitest";
import { startWebServer } from "../web-server.js";
import { formatFetchError, type RunReport } from "../runner.js";

function requestLocal(port: number, method: string, path: string, body?: unknown): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const payload = body !== undefined ? JSON.stringify(body) : undefined;
    const req = http.request(
      {
        host: "127.0.0.1",
        port,
        path,
        method,
        headers: payload ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) } : {},
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString("utf-8") }));
      },
    );
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

describe("formatFetchError", () => {
  it("extracts nested undici cause code and host instead of bare 'fetch failed'", () => {
    const cause = Object.assign(new Error("getaddrinfo ENOTFOUND api.example.invalid"), {
      code: "ENOTFOUND",
      hostname: "api.example.invalid",
    });
    const err = Object.assign(new TypeError("fetch failed"), { cause });
    const msg = formatFetchError(err);
    expect(msg).toContain("fetch failed");
    expect(msg).toContain("ENOTFOUND");
    expect(msg).toContain("api.example.invalid");
  });
});

describe("Lightweight local Web UI server", () => {
  let activeServer: http.Server | null = null;

  afterEach(async () => {
    if (activeServer) {
      await new Promise<void>((r) => activeServer!.close(() => r()));
      activeServer = null;
    }
  });

  it("serves healthcheck, HTML dashboard, preflight check, and executes mocked runProbes without echoing apiKey", async () => {
    const fakeReport: RunReport = {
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
    const { server, port } = await startWebServer({
      port: 0,
      historyDir: null,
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
        opts.onProgress?.(
          {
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
          },
          1,
          1,
        );
        return fakeReport;
      },
    });
    activeServer = server;

    const health = await requestLocal(port, "GET", "/api/health");
    expect(health.status).toBe(200);
    expect(JSON.parse(health.text)).toMatchObject({ status: "ok" });

    const html = await requestLocal(port, "GET", "/");
    expect(html.status).toBe(200);
    expect(html.text).toContain("测试连通性");
    expect(html.text).toContain("历史检测记录");
    const scriptMatch = html.text.match(/<script>([\s\S]*?)<\/script>/);
    expect(scriptMatch).toBeTruthy();
    expect(() => new Function(scriptMatch![1]!)).not.toThrow();

    const bad = await requestLocal(port, "POST", "/api/probe", { baseUrl: "relay.local/v1" });
    expect(bad.status).toBe(400);

    // Preflight endpoint works independently
    const pfDead = await requestLocal(port, "POST", "/api/preflight", {
      baseUrl: "dead.local/v1",
      apiKey: "sk-test",
      modelId: "gemini-4-neon",
    });
    expect(pfDead.status).toBe(200);
    expect(JSON.parse(pfDead.text)).toMatchObject({ ok: false });

    // Stream aborts immediately when preflight fails (does NOT call runner)
    const streamAbort = await requestLocal(port, "POST", "/api/probe/stream", {
      baseUrl: "dead.local/v1",
      apiKey: "sk-test",
      modelId: "gemini-4-neon",
    });
    expect(streamAbort.status).toBe(200);
    expect(streamAbort.text).toContain('"type":"preflight_failed"');
    expect(runnerCalls).toBe(0);

    // Stream proceeds when preflight succeeds and never echoes apiKey
    const secretKey = "sk-super-secret-in-memory-only";
    const streamOk = await requestLocal(port, "POST", "/api/probe/stream", {
      baseUrl: "relay.local/v1",
      apiKey: secretKey,
      modelId: "gemini-4-neon",
    });
    expect(streamOk.status).toBe(200);
    expect(streamOk.text).toContain('"type":"preflight"');
    expect(streamOk.text).toContain('"type":"progress"');
    expect(streamOk.text).toContain('"type":"done"');
    expect(streamOk.text).not.toContain(secretKey);
    expect(runnerCalls).toBe(1);

    // History records: saved automatically, never leaks secretKey, supports get/delete & blocks path traversal
    const histList = await requestLocal(port, "GET", "/api/history");
    expect(histList.status).toBe(200);
    const items = JSON.parse(histList.text).items as Array<{ id: string; modelId: string; baseUrl: string }>;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ modelId: "gemini-4-neon", baseUrl: "relay.local/v1" });

    const histGet = await requestLocal(port, "GET", `/api/history/${items[0]!.id}`);
    expect(histGet.status).toBe(200);
    expect(histGet.text).not.toContain(secretKey);
    expect(JSON.parse(histGet.text).payload.report.modelId).toBe("gemini-4-neon");

    const traversal = await requestLocal(port, "GET", "/api/history/..%2Fpackage.json");
    expect(traversal.status).toBe(400);

    const histDel = await requestLocal(port, "DELETE", `/api/history/${items[0]!.id}`);
    expect(histDel.status).toBe(200);
    const histAfter = await requestLocal(port, "GET", "/api/history");
    expect(JSON.parse(histAfter.text).items).toHaveLength(0);
  });
});
