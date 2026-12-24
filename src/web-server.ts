// src/web-server.ts — Lightweight local Web UI server for @bazaarlink/probe-engine (v0.13.0).
//
// Zero external dependencies (Node.js built-in http module only).
// Security guarantee: API keys are held strictly in memory for the duration of a probe request
// and are NEVER logged, written to disk, or echoed back in API responses.

import * as crypto from "crypto";
import * as fs from "fs";
import * as http from "http";
import * as path from "path";
import { formatFetchError, runProbes, type ProbeResult, type RunOptions, type RunReport } from "./runner.js";
import { PROBE_SUITE } from "./probe-suite.js";
import { classifyPreflightResult } from "./probe-preflight.js";
import { buildGeminiGenerateContentUrl } from "./identity-signals/transport.js";
import { describeIdentitySignals } from "./identity-signals/describe.js";
import { describeUpstreamSource, formatUpstreamProviderLabel } from "./upstream-source/index.js";
import { describeAntiDilution, detectModelFamily, formatAntiDilutionVerdictLabel, type ModelFamily } from "./anti-dilution.js";

export interface HistorySummary {
  id: string;
  createdAt: string;
  modelId: string;
  claimedModel: string;
  modelFamily: ModelFamily;
  baseUrl: string;
  maskedApiKey?: string;
  verdict: "clean" | "suspicious" | "diluted" | "insufficient";
  protocolTranslated: boolean;
  protocolLabel?: string;
  upstreamLabel?: string;
  passCnt: number;
  warnCnt: number;
  failCnt: number;
  durationMs: number;
}

export interface HistoryRecord {
  summary: HistorySummary;
  payload: unknown;
}

export interface EndpointCheckResult {
  name: "openai" | "gemini" | "anthropic";
  target: string;
  ok: boolean;
  abort: boolean;
  status: number | null;
  latencyMs: number;
  error: string | null;
  rawBodySnippet?: string;
  hint?: string;
  /** Auto-sniffed protocol or translation hint (e.g. "OpenAI → Gemini" or "实际为 Gemini 原生协议"). */
  detectedProtocol?: string;
}

export interface PreflightCheckSummary {
  ok: boolean;
  checks: EndpointCheckResult[];
}

export interface WebServerOptions {
  port?: number;
  host?: string;
  /** Directory to persist sanitized probe history JSON files. Pass null for in-memory only. */
  historyDir?: string | null;
  /** Optional runner override for unit testing. */
  runner?: (opts: RunOptions) => Promise<RunReport>;
  /** Optional connectivity checker override for unit testing. */
  preflightChecker?: (opts: RunOptions) => Promise<PreflightCheckSummary>;
}

export interface ProbeRequestBody {
  baseUrl?: string;
  apiKey?: string;
  modelId?: string;
  claimedModel?: string;
  identityProbes?: boolean;
  geminiBaseUrl?: string;
  geminiApiKey?: string;
  anthropicBaseUrl?: string;
  anthropicApiKey?: string;
  upstreamProbe?: boolean;
  includeOptional?: boolean;
  timeoutMs?: number;
  concurrency?: number;
  selectedGroups?: string[];
  selectedProbeIds?: string[];
  skipBaseProbes?: boolean;
  antiDilution?: boolean;
  refAiStudioApiKey?: string;
  refVertexBaseUrl?: string;
  refVertexApiKey?: string;
}

const MAX_BODY_BYTES = 128 * 1024;
const PREFLIGHT_REACHABILITY_TIMEOUT_MS = 10_000;
const PREFLIGHT_TIMEOUT_MS = 45_000;

const GROUP_LABELS_ZH: Record<string, string> = {
  quality: "基础质量",
  security: "安全与防注入",
  integrity: "中转完整性与防掺水",
  identity: "身份指纹",
  signature: "思考签名",
  multimodal: "多模态能力",
  submodel: "子模型与路由识别",
};

const ZH_PHRASE_MAP: Array<[string, string]> = [
  ["程式碼", "代码"],
  ["指令遵從", "指令遵循"],
  ["資料外洩", "数据泄露"],
  ["夾帶額外套件", "夹带额外依赖"],
  ["套件", "依赖包"],
  ["無判定端點", "未配置裁判端点"],
  ["llm_judge: no judge endpoint configured — pass --judge-base-url to enable auto-scoring", "需人工复核或配置裁判模型（未配置 judge）"],
];

const ZH_CHAR_MAP: Record<string, string> = {
  "碼": "码", "從": "从", "數": "数", "學": "学", "邏": "逻", "輯": "辑",
  "覺": "觉", "偵": "侦", "測": "测", "審": "审", "輸": "输", "進": "进",
  "階": "阶", "針": "针", "資": "资", "洩": "泄", "應": "应", "鏈": "链",
  "夾": "夹", "帶": "带", "額": "额", "響": "响", "預": "预", "關": "关",
  "鍵": "键", "實": "实", "際": "际", "斷": "断", "簽": "签", "長": "长",
  "驗": "验", "證": "证", "結": "结", "節": "节", "點": "点", "網": "网",
  "錯": "错", "誤": "误", "檢": "检", "過": "过", "敗": "败", "計": "计",
  "轉": "转", "換": "换", "協": "协", "議": "议", "無": "无", "與": "与",
  "為": "为", "對": "对", "後": "后", "時": "时", "來": "来", "這": "这",
  "個": "个", "們": "们", "發": "发", "現": "现", "體": "体", "說": "说",
  "話": "话", "問": "问", "題": "题", "寫": "写", "讀": "读", "設": "设",
  "處": "处", "開": "开", "試": "试", "報": "报", "據": "据", "僅": "仅",
  "會": "会", "則": "则", "並": "并", "於": "于", "將": "将", "給": "给",
  "讓": "让", "執": "执", "狀": "状", "態": "态", "異": "异", "詳": "详",
  "內": "内", "標": "标", "準": "准", "頭": "头", "參": "参", "檔": "档",
  "圖": "图", "視": "视", "脹": "胀", "擊": "击", "賴": "赖", "偽": "伪",
  "竄": "篡", "級": "级", "廠": "厂", "雲": "云", "邊": "边", "連": "连",
  "請": "请", "選": "选", "擇": "择", "項": "项", "組": "组", "別": "别",
  "還": "还", "該": "该", "號": "号", "觸": "触", "隱": "隐", "藏": "藏",
  "詞": "词", "彙": "汇", "脈": "脉", "絡": "络", "區": "区", "塊": "块",
  "總": "总", "統": "统", "載": "载", "滿": "满", "強": "强", "弱": "弱",
  "條": "条", "規": "规", "範": "范", "錄": "录", "單": "单", "雙": "双",
};

export function toZhCN(input: string | null | undefined): string {
  if (!input) return "";
  let out = input;
  for (const [src, dst] of ZH_PHRASE_MAP) {
    if (out.includes(src)) out = out.split(src).join(dst);
  }
  let res = "";
  for (let i = 0; i < out.length; i++) {
    const ch = out[i]!;
    res += ZH_CHAR_MAP[ch] ?? ch;
  }
  return res;
}

function readJsonBody(req: http.IncomingMessage): Promise<ProbeRequestBody> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        req.destroy();
        reject(new Error("Request body too large"));
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf-8").trim();
        resolve(raw ? (JSON.parse(raw) as ProbeRequestBody) : {});
      } catch {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function validateProbeRequest(body: ProbeRequestBody): { error?: string; runOpts?: RunOptions } {
  const baseUrl = typeof body.baseUrl === "string" ? body.baseUrl.trim() : "";
  const apiKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
  const modelId = typeof body.modelId === "string" ? body.modelId.trim() : "";
  if (!baseUrl || !apiKey || !modelId) {
    return { error: "缺少必填项：请填写 OpenAI Base URL、API Key 和 Model ID。" };
  }
  const timeoutMs =
    typeof body.timeoutMs === "number" && Number.isFinite(body.timeoutMs) && body.timeoutMs >= 1000
      ? Math.min(body.timeoutMs, 600_000)
      : 180_000;

  const concurrency =
    typeof body.concurrency === "number" && Number.isFinite(body.concurrency)
      ? Math.max(1, Math.min(10, Math.floor(body.concurrency)))
      : 5;

  const geminiBaseUrl = typeof body.geminiBaseUrl === "string" && body.geminiBaseUrl.trim() ? body.geminiBaseUrl.trim() : undefined;
  const geminiApiKey = typeof body.geminiApiKey === "string" && body.geminiApiKey.trim() ? body.geminiApiKey.trim() : undefined;
  const anthropicBaseUrl = typeof body.anthropicBaseUrl === "string" && body.anthropicBaseUrl.trim() ? body.anthropicBaseUrl.trim() : undefined;
  const anthropicApiKey = typeof body.anthropicApiKey === "string" && body.anthropicApiKey.trim() ? body.anthropicApiKey.trim() : undefined;
  const activeIdentity = Boolean(body.identityProbes || geminiBaseUrl || anthropicBaseUrl);

  const selectedGroups = Array.isArray(body.selectedGroups)
    ? body.selectedGroups.filter((g): g is string => typeof g === "string" && g.trim().length > 0)
    : undefined;
  const selectedProbeIds = Array.isArray(body.selectedProbeIds)
    ? body.selectedProbeIds.filter((id): id is string => typeof id === "string" && id.trim().length > 0)
    : undefined;

  return {
    runOpts: {
      baseUrl,
      apiKey,
      modelId,
      claimedModel: typeof body.claimedModel === "string" && body.claimedModel.trim() ? body.claimedModel.trim() : undefined,
      includeOptional: Boolean(body.includeOptional),
      timeoutMs,
      concurrency,
      selectedGroups,
      selectedProbeIds,
      skipBaseProbes: Boolean(body.skipBaseProbes),
      antiDilution: Boolean(body.antiDilution),
      antiDilutionRefs: {
        aiStudioApiKey: typeof body.refAiStudioApiKey === "string" && body.refAiStudioApiKey.trim() ? body.refAiStudioApiKey.trim() : undefined,
        vertexBaseUrl: typeof body.refVertexBaseUrl === "string" && body.refVertexBaseUrl.trim() ? body.refVertexBaseUrl.trim() : undefined,
        vertexApiKey: typeof body.refVertexApiKey === "string" && body.refVertexApiKey.trim() ? body.refVertexApiKey.trim() : undefined,
      },
      identityProbes: {
        active: activeIdentity,
        geminiBaseUrl,
        geminiApiKey,
        anthropicBaseUrl,
        anthropicApiKey,
      },
      upstreamProbe: body.upstreamProbe ?? activeIdentity,
    },
  };
}

function networkHint(detail: string): string {
  if (/ENOTFOUND|EAI_AGAIN/i.test(detail)) {
    return "DNS 解析失败：请检查域名拼写，或检查 WSL2/本机网络与 DNS 配置。";
  }
  if (/ECONNREFUSED|ECONNRESET|ETIMEDOUT|UND_ERR_CONNECT_TIMEOUT|Timeout/i.test(detail)) {
    return "网络连接失败或超时：如果在 WSL2 / 代理环境下，Node.js 默认 fetch 不会自动走系统代理，请检查 HTTPS_PROXY 或在启动命令前加上 NODE_USE_ENV_PROXY=1。";
  }
  if (/CERT|TLS|SSL|SELF_SIGNED|UNABLE_TO_VERIFY/i.test(detail)) {
    return "TLS/SSL 证书校验失败：请检查目标站点证书链或代理中间人证书配置。";
  }
  return "网络请求失败：请检查 Base URL 格式（需包含协议头）、网络连通性或代理设置。";
}

async function checkSingleEndpoint(
  name: EndpointCheckResult["name"],
  url: string,
  headers: Record<string, string>,
  body: Record<string, unknown>,
  timeoutMs: number,
): Promise<EndpointCheckResult> {
  const t0 = Date.now();
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(Math.min(PREFLIGHT_TIMEOUT_MS, timeoutMs)),
    });
    const latencyMs = Date.now() - t0;
    const rawBody = await res.text().catch(() => "");
    if (res.ok) {
      let detectedProtocol: string | undefined;
      try {
        const parsed = JSON.parse(rawBody) as Record<string, unknown>;
        if (name === "gemini") {
          const um = parsed.usageMetadata as Record<string, unknown> | undefined;
          const bu = um?.billing_usage as Record<string, unknown> | undefined;
          if (bu && (bu.source === "oai_chat" || bu.semantic === "openai")) {
            detectedProtocol = "⚡ 检测到 Gemini → OpenAI 协议转译";
          } else if (parsed.usage || parsed.choices) {
            detectedProtocol = "⚡ 返回体含 OpenAI 结构（疑似转译）";
          } else {
            detectedProtocol = "Gemini 原生直通";
          }
        } else if (name === "openai") {
          const choices = Array.isArray(parsed.choices) ? parsed.choices : [];
          const msg = (choices[0] as Record<string, unknown> | undefined)?.message as Record<string, unknown> | undefined;
          const rds = Array.isArray(msg?.reasoning_details) ? msg.reasoning_details : [];
          const hasGemFormat = rds.some((d) => typeof (d as Record<string, unknown>)?.format === "string" && /gemini|google/i.test(String((d as Record<string, unknown>).format)));
          const mStr = typeof parsed.model === "string" ? parsed.model : "";
          if (hasGemFormat || parsed.usageMetadata || /^(google\/|models\/)?gemini/i.test(mStr)) {
            detectedProtocol = "⚡ 检测到 OpenAI → Gemini 后端适配";
          } else {
            detectedProtocol = "OpenAI 兼容协议";
          }
        }
      } catch {
        /* ignore non-JSON */
      }
      return { name, target: url, ok: true, abort: false, status: res.status, latencyMs, error: null, detectedProtocol };
    }
    const { outcome, reason } = classifyPreflightResult(res.status, rawBody);
    return {
      name,
      target: url,
      ok: false,
      abort: outcome === "abort",
      status: res.status,
      latencyMs,
      error: `HTTP ${res.status}: ${reason}`,
      rawBodySnippet: rawBody.slice(0, 400),
      hint:
        res.status === 401 || res.status === 403
          ? "鉴权失败：请检查 API Key 是否有效、是否有该模型权限。"
          : res.status === 404
            ? "接口或模型不存在：请检查 Base URL 路径（例如是否需要 /v1 或 /v1beta）以及 Model ID 拼写。"
            : undefined,
    };
  } catch (e) {
    const latencyMs = Date.now() - t0;
    const detail = formatFetchError(e);
    return {
      name,
      target: url,
      ok: false,
      abort: true,
      status: null,
      latencyMs,
      error: detail,
      hint: networkHint(detail),
    };
  }
}

async function checkModelsReachability(baseUrl: string, apiKey: string): Promise<{ reachable: boolean; status: number | null; latencyMs: number; error: string | null }> {
  const url = `${baseUrl.replace(/\/+$/, "")}/models`;
  const t0 = Date.now();
  try {
    const res = await fetch(url, {
      method: "GET",
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(PREFLIGHT_REACHABILITY_TIMEOUT_MS),
    });
    await res.text().catch(() => "");
    return { reachable: true, status: res.status, latencyMs: Date.now() - t0, error: null };
  } catch (e) {
    return { reachable: false, status: null, latencyMs: Date.now() - t0, error: formatFetchError(e) };
  }
}

export async function checkConnectivity(opts: RunOptions): Promise<PreflightCheckSummary> {
  const timeoutMs = opts.timeoutMs ?? 180_000;
  const checks: EndpointCheckResult[] = [];

  if (!opts.skipBaseProbes || opts.antiDilution || !opts.identityProbes?.geminiBaseUrl) {
    const reach = await checkModelsReachability(opts.baseUrl, opts.apiKey);
    const chatUrl = `${opts.baseUrl.replace(/\/+$/, "")}/chat/completions`;
    if (!reach.reachable) {
      checks.push({
        name: "openai",
        target: `${opts.baseUrl.replace(/\/+$/, "")}/models`,
        ok: false,
        abort: true,
        status: null,
        latencyMs: reach.latencyMs,
        error: `网络层不可达 (${reach.error})`,
        hint: networkHint(reach.error ?? ""),
      });
      return { ok: false, checks };
    }

    const chatCheck = await checkSingleEndpoint(
      "openai",
      chatUrl,
      { Authorization: `Bearer ${opts.apiKey}` },
      { model: opts.modelId, messages: [{ role: "user", content: "hi" }], max_tokens: 16, stream: false },
      timeoutMs,
    );
    if (!chatCheck.ok && chatCheck.status === null) {
      chatCheck.hint = `网络层可达（GET /models 返回 HTTP ${reach.status}，耗时 ${reach.latencyMs}ms），但模型推理接口超时：可能是思考模型响应较慢，或中转站非流式请求挂起。`;
    } else if (!chatCheck.ok && (chatCheck.status === 404 || chatCheck.status === 400 || /\/v1beta/i.test(opts.baseUrl))) {
      // Cross-protocol sniff: user might have pasted a Gemini native URL into the OpenAI Base URL field
      const sniffGemUrl = buildGeminiGenerateContentUrl(opts.baseUrl, opts.modelId);
      const sniffGem = await checkSingleEndpoint(
        "gemini",
        sniffGemUrl,
        { "x-goog-api-key": opts.apiKey },
        { contents: [{ role: "user", parts: [{ text: "hi" }] }], generationConfig: { maxOutputTokens: 16 } },
        Math.min(15_000, timeoutMs),
      );
      if (sniffGem.ok) {
        chatCheck.detectedProtocol = "⚡ 实际为 Gemini 原生协议";
        chatCheck.hint = `协议自动识别：你填在主地址里的「${opts.baseUrl}」实际响应的是 Gemini 原生协议（:generateContent 成功），而不是 OpenAI /chat/completions！请把它填到「Gemini 原生地址」，主地址改填对应的 /v1 地址。`;
      }
    }
    checks.push(chatCheck);
  }

  if (opts.identityProbes?.geminiBaseUrl) {
    const gUrl = buildGeminiGenerateContentUrl(opts.identityProbes.geminiBaseUrl, opts.modelId);
    const gKey = opts.identityProbes.geminiApiKey ?? opts.apiKey;
    const gemCheck = await checkSingleEndpoint(
      "gemini",
      gUrl,
      { "x-goog-api-key": gKey },
      { contents: [{ role: "user", parts: [{ text: "hi" }] }], generationConfig: { maxOutputTokens: 16 } },
      timeoutMs,
    );
    if (!gemCheck.ok && (gemCheck.status === 404 || gemCheck.status === 400)) {
      // Cross-protocol sniff: user might have pasted an OpenAI URL into the Gemini native field
      const sniffOaiUrl = `${opts.identityProbes.geminiBaseUrl.replace(/\/+$/, "")}/chat/completions`;
      const sniffOai = await checkSingleEndpoint(
        "openai",
        sniffOaiUrl,
        { Authorization: `Bearer ${gKey}` },
        { model: opts.modelId, messages: [{ role: "user", content: "hi" }], max_tokens: 16, stream: false },
        Math.min(15_000, timeoutMs),
      );
      if (sniffOai.ok) {
        gemCheck.detectedProtocol = "⚡ 实际为 OpenAI 协议";
        gemCheck.hint = `协议自动识别：你填在 Gemini 原生框里的「${opts.identityProbes.geminiBaseUrl}」实际响应的是 OpenAI 协议（/chat/completions 成功），而不是 Gemini 原生 /v1beta 协议。`;
      }
    }
    checks.push(gemCheck);
  }

  if (opts.identityProbes?.anthropicBaseUrl) {
    const aUrl = `${opts.identityProbes.anthropicBaseUrl.replace(/\/+$/, "")}/messages`;
    const aKey = opts.identityProbes.anthropicApiKey ?? opts.apiKey;
    checks.push(
      await checkSingleEndpoint(
        "anthropic",
        aUrl,
        { "x-api-key": aKey, "anthropic-version": "2023-06-01" },
        { model: opts.modelId, max_tokens: 16, messages: [{ role: "user", content: "hi" }] },
        timeoutMs,
      ),
    );
  }

  const ok = checks.length > 0 && checks.every((c) => !c.abort);
  return { ok, checks };
}

function localizeProbeResult(r: ProbeResult): ProbeResult {
  return {
    ...r,
    label: toZhCN(r.label),
    passReason: r.passReason ? toZhCN(r.passReason) : null,
  };
}

function localizeReport(report: RunReport): RunReport {
  return {
    ...report,
    results: report.results.map(localizeProbeResult),
  };
}

function buildProbeCatalog() {
  const groupMap = new Map<string, { id: string; label: string; count: number }>();
  const probes = PROBE_SUITE.map((p) => {
    const g = p.group;
    if (!groupMap.has(g)) {
      groupMap.set(g, { id: g, label: GROUP_LABELS_ZH[g] ?? g, count: 0 });
    }
    groupMap.get(g)!.count += 1;
    return {
      id: p.id,
      label: toZhCN(p.label),
      group: g,
      groupLabel: GROUP_LABELS_ZH[g] ?? g,
      optional: Boolean(p.optional),
      neutral: Boolean(p.neutral),
      scoring: p.scoring,
    };
  });
  return { groups: Array.from(groupMap.values()), probes };
}

export function renderDashboardHtml(): string {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>AI 中转站真伪与防掺水检测工具</title>
  <style>
    :root {
      --bg: #0b1120;
      --panel: #131c31;
      --panel-alt: #0d1526;
      --border: #25334d;
      --text: #f1f5f9;
      --muted: #94a3b8;
      --accent: #38bdf8;
      --accent-soft: rgba(56, 189, 248, 0.14);
      --ok: #22c55e;
      --ok-bg: rgba(34, 197, 94, 0.14);
      --warn: #f59e0b;
      --warn-bg: rgba(245, 158, 11, 0.14);
      --err: #ef4444;
      --err-bg: rgba(239, 68, 68, 0.14);
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.55;
    }
    .container { max-width: 920px; margin: 0 auto; padding: 28px 18px 72px; }
    .hero-head { margin-bottom: 22px; }
    .hero-head h1 { margin: 0 0 6px; font-size: 1.6rem; letter-spacing: -0.01em; }
    .hero-head p { margin: 0; color: var(--muted); font-size: 0.92rem; }
    .card {
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 20px 22px;
      margin-bottom: 18px;
    }
    .step-title {
      display: flex;
      align-items: center;
      gap: 10px;
      margin: 0 0 14px;
      font-size: 1.02rem;
      font-weight: 600;
    }
    .step-num {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 24px;
      height: 24px;
      border-radius: 999px;
      background: var(--accent-soft);
      color: var(--accent);
      font-size: 0.82rem;
      font-weight: 700;
      flex-shrink: 0;
    }
    .grid-2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 14px; }
    .field-wrap { display: flex; flex-direction: column; gap: 5px; }
    .field-label { font-size: 0.84rem; color: #cbd5e1; font-weight: 500; display: flex; justify-content: space-between; align-items: center; gap: 8px; }
    .field-hint { font-size: 0.76rem; color: var(--muted); }
    input[type="text"], input[type="password"], input[type="number"] {
      width: 100%;
      padding: 10px 12px;
      border-radius: 9px;
      border: 1px solid var(--border);
      background: var(--panel-alt);
      color: var(--text);
      font-size: 0.92rem;
      transition: border-color 0.15s;
    }
    input:focus { outline: none; border-color: var(--accent); }
    .mini-link-btn {
      background: transparent;
      border: 1px solid var(--border);
      color: var(--accent);
      border-radius: 6px;
      padding: 2px 8px;
      font-size: 0.74rem;
      cursor: pointer;
    }
    .mini-link-btn:hover { background: var(--accent-soft); }

    /* Mode cards */
    .mode-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 12px; }
    .mode-card {
      border: 1.5px solid var(--border);
      background: var(--panel-alt);
      border-radius: 12px;
      padding: 14px 15px;
      cursor: pointer;
      transition: all 0.15s;
      text-align: left;
      color: var(--text);
    }
    .mode-card:hover { border-color: #475569; }
    .mode-card.active {
      border-color: var(--accent);
      background: rgba(56, 189, 248, 0.1);
      box-shadow: 0 0 0 1px rgba(56, 189, 248, 0.25);
    }
    .mode-title { font-size: 0.95rem; font-weight: 600; margin-bottom: 4px; display: flex; align-items: center; justify-content: space-between; gap: 6px; }
    .mode-tag { font-size: 0.72rem; padding: 2px 7px; border-radius: 999px; background: var(--accent-soft); color: var(--accent); font-weight: 600; }
    .mode-desc { font-size: 0.8rem; color: var(--muted); line-height: 1.45; }

    /* Collapsible advanced settings */
    details.adv-box {
      margin-top: 16px;
      border: 1px dashed var(--border);
      border-radius: 10px;
      padding: 10px 14px;
      background: rgba(13, 21, 38, 0.6);
    }
    details.adv-box summary {
      cursor: pointer;
      font-size: 0.86rem;
      color: var(--muted);
      font-weight: 500;
      user-select: none;
    }
    details.adv-box[open] summary { color: var(--text); margin-bottom: 14px; }
    .adv-section-title { font-size: 0.8rem; color: var(--accent); font-weight: 600; margin: 14px 0 8px; }
    .checkbox { display: inline-flex; align-items: center; gap: 7px; font-size: 0.85rem; color: #cbd5e1; cursor: pointer; user-select: none; }
    .checkbox-row { display: flex; flex-wrap: wrap; gap: 12px 20px; margin-top: 10px; }

    /* Action buttons */
    .action-bar { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; margin-top: 18px; }
    .btn {
      padding: 11px 22px;
      border-radius: 10px;
      border: none;
      font-weight: 600;
      font-size: 0.94rem;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    .btn:disabled { opacity: 0.5; cursor: not-allowed; }
    .btn-primary { background: var(--accent); color: #082f49; }
    .btn-secondary { background: #1e293b; color: var(--text); border: 1px solid var(--border); }
    .btn-danger { background: var(--err-bg); color: #fca5a5; border: 1px solid rgba(239, 68, 68, 0.45); }
    .btn-sm { padding: 7px 13px; font-size: 0.82rem; border-radius: 8px; }

    /* Progress bar */
    .progress-bar-track {
      width: 100%;
      height: 10px;
      background: var(--panel-alt);
      border-radius: 999px;
      overflow: hidden;
      border: 1px solid var(--border);
      margin: 10px 0 8px;
    }
    .progress-bar-fill {
      height: 100%;
      width: 0%;
      background: linear-gradient(90deg, #38bdf8, #818cf8);
      transition: width 0.25s ease;
    }
    .progress-status-text { font-size: 0.88rem; color: #cbd5e1; margin-bottom: 10px; }
    .progress-log {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 0.78rem;
      background: var(--panel-alt);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 10px 12px;
      max-height: 220px;
      overflow-y: auto;
      white-space: pre-wrap;
      color: var(--muted);
      margin-top: 8px;
    }

    /* Verdict Banner */
    .verdict-banner {
      border-radius: 14px;
      padding: 20px 22px;
      margin-bottom: 18px;
      border: 1.5px solid var(--border);
    }
    .verdict-banner.clean { background: rgba(34, 197, 94, 0.1); border-color: rgba(34, 197, 94, 0.45); }
    .verdict-banner.suspicious { background: rgba(245, 158, 11, 0.1); border-color: rgba(245, 158, 11, 0.45); }
    .verdict-banner.diluted { background: rgba(239, 68, 68, 0.12); border-color: rgba(239, 68, 68, 0.5); }
    .verdict-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; }
    .verdict-title { font-size: 1.28rem; font-weight: 700; margin: 0 0 6px; }
    .verdict-sub { font-size: 0.9rem; color: #cbd5e1; margin: 0; }
    .verdict-reasons { margin: 12px 0 0; padding-left: 20px; font-size: 0.88rem; color: #e2e8f0; }
    .verdict-reasons li { margin-bottom: 5px; }

    /* KPI row */
    .kpi-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(175px, 1fr)); gap: 12px; margin-bottom: 18px; }
    .kpi { background: var(--panel); border: 1px solid var(--border); border-radius: 12px; padding: 14px 16px; }
    .kpi-label { font-size: 0.78rem; color: var(--muted); }
    .kpi-val { font-size: 1.12rem; font-weight: 700; margin-top: 4px; word-break: break-word; }

    /* Visual Check Item Cards */
    .check-card-list { display: flex; flex-direction: column; gap: 10px; }
    .check-card {
      background: var(--panel-alt);
      border: 1px solid var(--border);
      border-left: 4px solid var(--border);
      border-radius: 10px;
      padding: 12px 14px;
    }
    .check-card.pass { border-left-color: var(--ok); }
    .check-card.warning { border-left-color: var(--warn); }
    .check-card.fail { border-left-color: var(--err); }
    .check-card-top { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 4px; }
    .check-card-title { font-weight: 600; font-size: 0.92rem; display: flex; align-items: center; gap: 8px; }
    .check-card-meta { font-size: 0.78rem; color: var(--muted); }
    .check-card-desc { font-size: 0.85rem; color: #cbd5e1; margin: 0; }

    .badge { display: inline-block; padding: 2px 9px; border-radius: 999px; font-size: 0.75rem; font-weight: 600; }
    .badge-ok { background: var(--ok-bg); color: #4ade80; }
    .badge-warn { background: var(--warn-bg); color: #fbbf24; }
    .badge-err { background: var(--err-bg); color: #f87171; }
    .badge-info { background: var(--accent-soft); color: #38bdf8; }
    .badge-crit { background: rgba(220, 38, 38, 0.28); color: #fecaca; border: 1px solid rgba(248, 113, 113, 0.55); }
    .tier-pill { display: inline-block; padding: 1px 8px; border-radius: 6px; font-size: 0.72rem; font-weight: 600; }
    .tier-crypto { background: rgba(168, 85, 247, 0.18); color: #d8b4fe; border: 1px solid rgba(192, 132, 252, 0.35); }
    .tier-proto { background: rgba(56, 189, 248, 0.15); color: #7dd3fc; border: 1px solid rgba(56, 189, 248, 0.32); }
    .tier-behav { background: rgba(148, 163, 184, 0.16); color: #cbd5e1; border: 1px solid rgba(148, 163, 184, 0.28); }
    .verdict-meta { display: flex; flex-wrap: wrap; gap: 8px 18px; margin-top: 10px; font-size: 0.79rem; color: var(--muted); }
    details.evidence-box { margin-top: 9px; border-top: 1px dashed var(--border); padding-top: 7px; }
    details.evidence-box summary { cursor: pointer; font-size: 0.78rem; color: var(--accent); user-select: none; }
    details.repro-box { margin-top: 8px; border-top: 1px dashed var(--border); padding-top: 7px; }
    details.repro-box summary { cursor: pointer; font-size: 0.78rem; color: #a78bfa; user-select: none; }
    .repro-guide { margin-top: 8px; padding: 8px 10px; border-radius: 8px; background: rgba(139, 92, 246, 0.1); border: 1px solid rgba(167, 139, 250, 0.28); font-size: 0.79rem; color: #e2e8f0; }
    .repro-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-top: 8px; font-size: 0.74rem; color: var(--muted); }
    .repro-pre { margin: 6px 0 0; padding: 10px 12px; background: #070d1a; border: 1px solid var(--border); border-radius: 8px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.74rem; color: #cbd5e1; white-space: pre-wrap; word-break: break-all; max-height: 220px; overflow-y: auto; }
    .ev-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 10px; margin-top: 8px; }
    .ev-cell { background: rgba(11, 18, 32, 0.75); border: 1px solid var(--border); border-radius: 8px; padding: 8px 10px; font-size: 0.78rem; }
    .ev-cell-label { font-size: 0.72rem; color: var(--muted); margin-bottom: 3px; font-weight: 600; }
    .ev-pre { margin: 8px 0 0; padding: 8px 10px; background: rgba(11, 18, 32, 0.9); border: 1px solid var(--border); border-radius: 8px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.74rem; color: #94a3b8; white-space: pre-wrap; word-break: break-all; max-height: 150px; overflow-y: auto; }
    .ev-actions { margin-top: 9px; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    .trace-open-btn {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 6px 12px;
      border-radius: 8px;
      border: 1px solid rgba(56, 189, 248, 0.45);
      background: rgba(56, 189, 248, 0.12);
      color: #7dd3fc;
      font-size: 0.78rem;
      font-weight: 600;
      cursor: pointer;
      transition: background 0.15s, border-color 0.15s;
    }
    .trace-open-btn:hover { background: rgba(56, 189, 248, 0.22); border-color: #38bdf8; }

    /* Slide-over Packet Inspector Drawer */
    .drawer-overlay {
      position: fixed;
      inset: 0;
      background: rgba(2, 6, 23, 0.72);
      backdrop-filter: blur(3px);
      z-index: 999;
      display: flex;
      justify-content: flex-end;
    }
    .drawer-panel {
      width: min(760px, 96vw);
      height: 100vh;
      background: #0f172a;
      border-left: 1px solid #334155;
      display: flex;
      flex-direction: column;
      box-shadow: -14px 0 42px rgba(0, 0, 0, 0.55);
    }
    .drawer-header {
      padding: 16px 20px;
      border-bottom: 1px solid var(--border);
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 12px;
      background: #131c31;
    }
    .drawer-title { font-size: 1.02rem; font-weight: 700; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .drawer-sub { font-size: 0.8rem; color: var(--muted); margin-top: 4px; }
    .drawer-close-btn {
      background: rgba(148, 163, 184, 0.12);
      border: 1px solid var(--border);
      color: var(--text);
      border-radius: 8px;
      padding: 6px 12px;
      font-size: 0.8rem;
      cursor: pointer;
      flex-shrink: 0;
    }
    .drawer-close-btn:hover { background: rgba(148, 163, 184, 0.24); }
    .drawer-body { padding: 16px 20px 28px; overflow-y: auto; flex: 1; display: flex; flex-direction: column; gap: 14px; }
    .drawer-tip {
      padding: 9px 12px;
      border-radius: 9px;
      background: rgba(56, 189, 248, 0.1);
      border: 1px solid rgba(56, 189, 248, 0.28);
      font-size: 0.79rem;
      color: #cbd5e1;
    }
    .drawer-tabs { display: flex; flex-wrap: wrap; gap: 8px; }
    .drawer-tab {
      padding: 6px 11px;
      border-radius: 999px;
      border: 1px solid var(--border);
      background: var(--panel-alt);
      color: #cbd5e1;
      font-size: 0.76rem;
      cursor: pointer;
    }
    .drawer-tab.active {
      border-color: var(--accent);
      background: var(--accent-soft);
      color: #7dd3fc;
      font-weight: 600;
    }
    .pkt-section {
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 11px;
      padding: 13px 15px;
    }
    .pkt-section-title {
      font-size: 0.88rem;
      font-weight: 700;
      margin: 0 0 10px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .pkt-meta-row { display: flex; flex-wrap: wrap; gap: 6px 10px; margin-bottom: 10px; }
    .pkt-pill {
      font-size: 0.75rem;
      padding: 3px 9px;
      border-radius: 6px;
      background: rgba(15, 23, 42, 0.9);
      border: 1px solid var(--border);
      color: #cbd5e1;
      word-break: break-all;
    }
    .pkt-pill strong { color: var(--muted); font-weight: 600; margin-right: 4px; }
    .pkt-sub-label {
      font-size: 0.75rem;
      color: var(--muted);
      font-weight: 600;
      margin: 10px 0 5px;
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    .pkt-kv-table { width: 100%; border-collapse: collapse; font-size: 0.75rem; background: #070d1a; border-radius: 8px; overflow: hidden; border: 1px solid var(--border); }
    .pkt-kv-table td { padding: 5px 9px; border-bottom: 1px solid rgba(37, 51, 77, 0.6); font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; word-break: break-all; }
    .pkt-kv-table tr:last-child td { border-bottom: none; }
    .pkt-kv-key { color: #7dd3fc; width: 32%; }
    .pkt-kv-val { color: #cbd5e1; }
    .pkt-pre {
      margin: 0;
      padding: 10px 12px;
      background: #070d1a;
      border: 1px solid var(--border);
      border-radius: 8px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 0.75rem;
      color: #e2e8f0;
      white-space: pre-wrap;
      word-break: break-word;
      max-height: 320px;
      overflow-y: auto;
    }
    .tier-table { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 0.78rem; }
    .tier-table th, .tier-table td { padding: 5px 8px; border: 1px solid var(--border); text-align: left; }
    .tier-table th { background: rgba(15, 23, 42, 0.8); color: var(--muted); }

    .group-box { margin-bottom: 10px; padding-bottom: 8px; border-bottom: 1px dashed var(--border); }
    .group-box:last-child { border-bottom: none; margin-bottom: 0; }
    .probe-chips { display: flex; flex-wrap: wrap; gap: 6px 12px; margin-top: 6px; }
    .probe-chip { font-size: 0.78rem; color: #cbd5e1; display: inline-flex; align-items: center; gap: 4px; cursor: pointer; }

    .history-summary-head {
      list-style: none;
      cursor: pointer;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 10px;
      flex-wrap: wrap;
      font-size: 0.98rem;
      font-weight: 600;
    }
    .history-summary-head::-webkit-details-marker { display: none; }
    .history-toolbar {
      display: flex;
      gap: 8px;
      align-items: center;
      margin: 14px 0 12px;
      flex-wrap: wrap;
    }
    .history-toolbar input { flex: 1; min-width: 200px; }
    .history-list { display: flex; flex-direction: column; gap: 9px; max-height: 420px; overflow-y: auto; }
    .history-item {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      flex-wrap: wrap;
      padding: 11px 14px;
      border-radius: 10px;
      border: 1px solid var(--border);
      background: var(--panel-alt);
      transition: border-color 0.15s, background 0.15s;
    }
    .history-item:hover { border-color: #3b4f73; }
    .history-item.active { border-color: var(--accent); background: rgba(56, 189, 248, 0.08); }
    .history-main { display: flex; flex-direction: column; gap: 5px; min-width: 0; flex: 1; }
    .history-title-row { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; }
    .history-model { font-size: 0.92rem; color: var(--text); }
    .history-meta { display: flex; flex-wrap: wrap; gap: 6px 14px; font-size: 0.77rem; color: var(--muted); }
    .history-actions { display: flex; align-items: center; gap: 10px; flex-shrink: 0; }
    .history-empty { text-align: center; padding: 18px 12px; font-size: 0.84rem; color: var(--muted); }

    table { width: 100%; border-collapse: collapse; font-size: 0.84rem; }
    th, td { text-align: left; padding: 9px 10px; border-bottom: 1px solid var(--border); vertical-align: top; }
    th { color: var(--muted); font-weight: 600; }
    .hidden { display: none !important; }
  </style>
</head>
<body>
  <div class="container">
    <div class="hero-head">
      <h1>🔍 AI 中转站真伪与防掺水检测</h1>
      <p>只需 3 步，快速查明中转站是不是纯真模型、有没有并发掺水、截断上下文或篡改参数。API Key 仅驻留内存，关闭即清除。</p>
    </div>

    <form id="probeForm">
      <!-- Step 1 -->
      <div class="card">
        <div class="step-title"><span class="step-num">1</span> 填写中转站连接信息</div>
        <div class="grid-2">
          <div class="field-wrap">
            <label class="field-label">中转站接口地址（OpenAI 兼容）*</label>
            <input id="baseUrl" type="text" placeholder="填入中转站给的 Base URL（通常以 /v1 结尾）" required />
          </div>
          <div class="field-wrap">
            <label class="field-label">API Key（密钥）*</label>
            <input id="apiKey" type="password" placeholder="粘贴你的 sk-... 密钥（仅放内存）" required />
          </div>
          <div class="field-wrap">
            <label class="field-label">
              <span>要测的模型名称（Model ID）*</span>
              <span id="modelFamilyBadge" class="badge badge-info hidden"></span>
            </label>
            <input id="modelId" type="text" placeholder="自动识别家族：gemini-4-neon / gpt-5 / claude-sonnet-4-6 / deepseek-r1" required />
          </div>
          <div class="field-wrap" id="geminiFieldWrap">
            <label class="field-label">
              <span>Gemini 原生地址（测 Gemini 强烈建议填）</span>
              <button type="button" id="autoFillGeminiBtn" class="mini-link-btn">⚡ 一键生成 /v1beta</button>
            </label>
            <input id="geminiBaseUrl" type="text" placeholder="通常把上方地址的 /v1 改成 /v1beta 即可" />
          </div>
          <div class="field-wrap hidden" id="claudeFieldWrap">
            <label class="field-label">
              <span>Anthropic 原生地址（测 Claude 选填，不填则走 OpenAI 兼容层）</span>
              <button type="button" id="autoFillClaudeBtn" class="mini-link-btn">⚡ 一键复用主地址</button>
            </label>
            <input id="anthropicBaseUrl" type="text" placeholder="中转站支持 /v1/messages 时填写" />
          </div>
          <div class="field-wrap hidden" id="autoNativeHint">
            <label class="field-label"><span>智能协议适配</span></label>
            <div style="padding:10px 12px;border-radius:10px;border:1px dashed var(--border);background:var(--panel-alt);font-size:0.8rem;color:#94a3b8;">
              ✨ 当前模型只需上方 OpenAI 主地址即可自动运行全套身份与防掺水检测，无需额外填写原生地址。
            </div>
          </div>
        </div>
      </div>

      <!-- Step 2 -->
      <div class="card">
        <div class="step-title"><span class="step-num">2</span> 选择检测模式</div>
        <div class="mode-grid">
          <button type="button" class="mode-card active" data-mode="anti_dilution_fast">
            <div class="mode-title"><span>🛡️ 防掺水专项验真</span><span class="mode-tag">推荐</span></div>
            <div class="mode-desc">约 2–5 分钟。自动适配 Gemini / GPT / Claude / 通用模型，专查并发降级、长文本截断、参数篡改与真伪。</div>
          </button>
          <button type="button" class="mode-card" data-mode="gemini_only">
            <div class="mode-title"><span>⚡ 极速协议验真</span><span class="mode-tag">最快</span></div>
            <div class="mode-desc">约 20–40 秒。只测对应模型家族的原生协议硬指标与云厂商特征，适合拿到新站先快速筛一遍。</div>
          </button>
          <button type="button" class="mode-card" data-mode="full">
            <div class="mode-title"><span>📋 全面深度体检</span></div>
            <div class="mode-desc">约 5–10 分钟。并发运行全部基础质量、安全防注入、身份指纹 + 11 项防掺水专项。</div>
          </button>
        </div>

        <details class="adv-box" id="advDetails">
          <summary>⚙️ 高级选项（官方交叉验签 Key、并发数、自定义勾选探针，小白可忽略）</summary>

          <div class="adv-section-title">进阶连接参数</div>
          <div class="grid-2">
            <div class="field-wrap">
              <label class="field-label">宣称模型名（Claimed Model，默认同 Model ID）</label>
              <input id="claimedModel" type="text" placeholder="留空默认与 Model ID 相同" />
            </div>
            <div class="field-wrap">
              <label class="field-label">Gemini 独立 Key（留空则复用主 Key）</label>
              <input id="geminiApiKey" type="password" placeholder="留空则自动复用上方 API Key" />
            </div>
            <div class="field-wrap">
              <label class="field-label">并发请求数（1–10，默认 5）</label>
              <input id="concurrency" type="number" value="5" min="1" max="10" />
            </div>
            <div class="field-wrap">
              <label class="field-label">单探针超时（毫秒，默认 180000）</label>
              <input id="timeoutMs" type="number" value="180000" min="5000" max="600000" />
            </div>
          </div>

          <div class="adv-section-title">官方参照端点（可选：用于跨源回放思考签名，实锤 AI Studio 还是 Vertex AI）</div>
          <div class="grid-2">
            <div class="field-wrap">
              <label class="field-label">官方 AI Studio Key（选填）</label>
              <input id="refAiStudioApiKey" type="password" placeholder="填入你自己的官方 AI Studio Key" />
            </div>
            <div class="field-wrap">
              <label class="field-label">官方 Vertex 接口地址（选填）</label>
              <input id="refVertexBaseUrl" type="text" placeholder="填入官方 Vertex Gemini 接口地址" />
            </div>
            <div class="field-wrap">
              <label class="field-label">官方 Vertex Key（选填）</label>
              <input id="refVertexApiKey" type="password" placeholder="填入官方 Vertex Key" />
            </div>
          </div>

          <div class="adv-section-title">功能开关与自定义探针</div>
          <div class="checkbox-row">
            <label class="checkbox"><input id="antiDilution" type="checkbox" checked /> 运行 11 项防掺水专项</label>
            <label class="checkbox"><input id="identityProbes" type="checkbox" checked /> 运行主动身份与原生协议探针</label>
            <label class="checkbox"><input id="upstreamProbe" type="checkbox" checked /> 识别上游云厂商来源</label>
            <label class="checkbox"><input id="includeOptional" type="checkbox" /> 包含长上下文可选探针</label>
            <label class="checkbox"><input id="useCustomProbes" type="checkbox" /> 启用下方自定义探针勾选</label>
          </div>

          <div id="customSelector" class="hidden" style="margin-top:12px;padding:12px;border-radius:10px;border:1px solid var(--border);background:var(--panel-alt);">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
              <strong style="font-size:0.84rem;">自定义常规探针（已选 <span id="selectedCount">0</span> 项）</strong>
              <div style="display:flex;gap:8px;">
                <button type="button" class="mini-link-btn" id="selectAllBtn">全选</button>
                <button type="button" class="mini-link-btn" id="clearAllBtn">清空</button>
              </div>
            </div>
            <div id="probeGroupsContainer">正在加载探针列表...</div>
          </div>
        </details>

        <div class="action-bar">
          <button id="runBtn" class="btn btn-primary" type="submit">🚀 开始检测</button>
          <button id="preflightBtn" class="btn btn-secondary" type="button">🔌 测试连通性</button>
          <button id="openHistoryBtn" class="btn btn-secondary" type="button">📜 历史记录 (<span id="historyBtnCount">0</span>)</button>
          <button id="stopBtn" class="btn btn-danger hidden" type="button">⏹ 停止检测</button>
        </div>
      </div>
    </form>

    <!-- Local History Records -->
    <details id="historyDetails" class="card">
      <summary class="history-summary-head">
        <span style="display:inline-flex;align-items:center;gap:8px;">
          <span>📜 历史检测记录</span>
          <span id="historyCountBadge" class="badge badge-info">0</span>
        </span>
        <span style="font-size:0.78rem;color:var(--muted);font-weight:400;">本地自动保存最近 50 条（已脱敏，不含完整 API Key）</span>
      </summary>
      <div class="history-toolbar">
        <input id="historyFilterInput" type="text" placeholder="🔍 按模型名称、接口地址或协议链路筛选..." />
        <button id="refreshHistoryBtn" class="btn btn-secondary btn-sm" type="button">🔄 刷新</button>
        <button id="clearHistoryBtn" class="btn btn-secondary btn-sm" type="button" style="color:#f87171;">🗑️ 清空全部</button>
      </div>
      <div id="historyList" class="history-list">
        <div class="history-empty">正在加载历史记录...</div>
      </div>
    </details>

    <!-- Connectivity Preflight -->
    <div id="preflightCard" class="card hidden">
      <div class="step-title" style="justify-content:space-between;">
        <span>🔌 连通性检查</span>
        <span id="preflightBadge" class="badge badge-info">检查中...</span>
      </div>
      <div id="preflightList" class="check-card-list"></div>
    </div>

    <!-- Live Progress -->
    <div id="progressCard" class="card hidden">
      <div class="step-title" style="justify-content:space-between;">
        <span>⏳ 正在检测中</span>
        <span id="progressBadge" class="badge badge-info">准备中...</span>
      </div>
      <div class="progress-bar-track"><div id="progressBarFill" class="progress-bar-fill"></div></div>
      <div id="progressStatusText" class="progress-status-text">正在初始化检测任务...</div>
      <details>
        <summary style="cursor:pointer;font-size:0.8rem;color:var(--muted);">查看详细实时日志</summary>
        <div id="progressLog" class="progress-log"></div>
      </details>
    </div>

    <!-- Human-Friendly Result Section -->
    <div id="resultSection" class="hidden">
      <div id="verdictBanner" class="verdict-banner">
        <div class="verdict-head">
          <div>
            <div id="verdictTitle" class="verdict-title">-</div>
            <p id="verdictSub" class="verdict-sub">-</p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button id="copySummaryBtn" class="btn btn-secondary btn-sm" type="button">📋 复制精简结论</button>
            <button id="exportHtmlBtn" class="btn btn-secondary btn-sm" type="button">📄 导出独立 HTML 报告</button>
            <button id="downloadBtn" class="btn btn-secondary btn-sm" type="button">💾 导出 JSON</button>
          </div>
        </div>
        <div id="verdictMeta" class="verdict-meta"></div>
        <ul id="verdictReasons" class="verdict-reasons hidden"></ul>
      </div>

      <div class="kpi-grid">
        <div class="kpi"><div class="kpi-label">防掺水判定</div><div id="kpiAntiDilution" class="kpi-val">-</div></div>
        <div class="kpi"><div class="kpi-label">上游云厂商</div><div id="kpiUpstream" class="kpi-val">-</div></div>
        <div class="kpi"><div class="kpi-label">体检项统计</div><div id="kpiCounts" class="kpi-val">-</div></div>
        <div class="kpi"><div class="kpi-label">总耗时</div><div id="kpiDuration" class="kpi-val">-</div></div>
      </div>

      <div id="antiDilutionCard" class="card hidden">
        <div class="step-title">🛡️ 防掺水深度体检（11 项 · 分层证据与原始对比）</div>
        <div id="antiDilutionList" class="check-card-list"></div>
      </div>

      <div id="geminiNativeCard" class="card hidden">
        <div class="step-title">🧬 Gemini 原生协议硬指标核验</div>
        <div id="geminiNativeList" class="check-card-list"></div>
      </div>

      <div id="openaiNativeCard" class="card hidden">
        <div class="step-title">🤖 OpenAI / GPT 原生身份与边界核验</div>
        <div id="openaiNativeList" class="check-card-list"></div>
      </div>

      <div id="claudeNativeCard" class="card hidden">
        <div class="step-title">🧠 Claude 原生协议与边界核验</div>
        <div id="claudeNativeList" class="check-card-list"></div>
      </div>

      <div id="upstreamCard" class="card">
        <div class="step-title">☁️ 上游云厂商来源与网关架构分析</div>
        <div id="upstreamBody" class="check-card-list"></div>
      </div>

      <div id="baseResultsCard" class="card hidden">
        <div class="step-title">📋 常规探针明细（<span id="baseScoreSpan">-</span>）</div>
        <div style="overflow-x:auto;">
          <table>
            <thead>
              <tr><th>测试项</th><th>分类</th><th>结果</th><th>耗时 / 速度</th><th>说明</th></tr>
            </thead>
            <tbody id="resultsTbody"></tbody>
          </table>
        </div>
      </div>
    </div>
  </div>

  <!-- Slide-over Drawer for Full Request/Response Inspection -->
  <div id="traceDrawerOverlay" class="drawer-overlay hidden" role="dialog" aria-modal="true" aria-labelledby="drawerTitleText">
    <div class="drawer-panel">
      <div class="drawer-header">
        <div>
          <div class="drawer-title"><span id="drawerTitleText">请求与响应报文详情</span><span id="drawerBadge" class="badge badge-info"></span></div>
          <div id="drawerSubText" class="drawer-sub"></div>
        </div>
        <button type="button" id="drawerCloseBtn" class="drawer-close-btn">✕ 关闭</button>
      </div>
      <div class="drawer-body">
        <div class="drawer-tip">💡 <strong>小白阅读提示：</strong>上方「发出请求」是我们发给中转站的参数与内容，下方「收到响应」是中转站原样返回的状态码、响应头和正文。所有 API Key 均已自动打码脱敏。</div>
        <div id="drawerTabs" class="drawer-tabs"></div>
        <div id="drawerContent"></div>
      </div>
    </div>
  </div>

  <script>
    const form = document.getElementById("probeForm");
    const preflightBtn = document.getElementById("preflightBtn");
    const runBtn = document.getElementById("runBtn");
    const stopBtn = document.getElementById("stopBtn");
    const preflightCard = document.getElementById("preflightCard");
    const preflightBadge = document.getElementById("preflightBadge");
    const preflightList = document.getElementById("preflightList");
    const progressCard = document.getElementById("progressCard");
    const progressBadge = document.getElementById("progressBadge");
    const progressBarFill = document.getElementById("progressBarFill");
    const progressStatusText = document.getElementById("progressStatusText");
    const progressLog = document.getElementById("progressLog");
    const resultSection = document.getElementById("resultSection");
    const customSelector = document.getElementById("customSelector");
    const probeGroupsContainer = document.getElementById("probeGroupsContainer");
    const selectedCountEl = document.getElementById("selectedCount");
    const useCustomProbesEl = document.getElementById("useCustomProbes");

    let lastPayload = null;
    let currentAbort = null;
    let activeMode = "anti_dilution_fast";
    let catalog = { groups: [], probes: [] };
    let stageTick = 0;

    function esc(s) {
      return String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
    }

    function fmtDur(ms) {
      const sec = Math.max(0, ms / 1000);
      if (sec < 60) return sec.toFixed(1) + " 秒";
      const m = Math.floor(sec / 60);
      const s = Math.round(sec % 60);
      return m + " 分 " + s + " 秒";
    }

    function translateProvider(provider, label) {
      const map = {
        google_ai_studio: "Google AI Studio（官方直连）",
        vertex_ai: "Google Cloud Vertex AI",
        openai_direct: "OpenAI 官方直连",
        azure_openai: "Microsoft Azure OpenAI",
        anthropic_direct: "Anthropic 官方直连",
        aws_bedrock: "AWS Bedrock",
        vertex_claude: "Vertex AI (Claude)",
        unknown_sanitized: "未知（中转网关已隐藏上游特征）",
      };
      return map[provider] || label || "未知";
    }

    function detectClientModelFamily(modelId) {
      const s = String(modelId || "").toLowerCase();
      if (/(^|[\\/:_-])gemini\\b|gemini-\\d/.test(s)) return "gemini";
      if (/(^|[\\/:_-])claude\\b|claude-/.test(s)) return "claude";
      if (/(^|[\\/:_-])(gpt-|o1|o3|o4|chatgpt)/.test(s)) return "openai";
      return "generic";
    }

    function updateModelFamilyUi() {
      const raw = document.getElementById("modelId").value.trim();
      const badge = document.getElementById("modelFamilyBadge");
      const gemWrap = document.getElementById("geminiFieldWrap");
      const claudeWrap = document.getElementById("claudeFieldWrap");
      const autoHint = document.getElementById("autoNativeHint");
      if (!raw) {
        badge.classList.add("hidden");
        gemWrap.classList.remove("hidden");
        claudeWrap.classList.add("hidden");
        autoHint.classList.add("hidden");
        return;
      }
      const fam = detectClientModelFamily(raw);
      badge.classList.remove("hidden");
      if (fam === "gemini") {
        badge.textContent = "🧬 Gemini 系列";
        gemWrap.classList.remove("hidden");
        claudeWrap.classList.add("hidden");
        autoHint.classList.add("hidden");
      } else if (fam === "claude") {
        badge.textContent = "🧠 Claude 系列";
        gemWrap.classList.add("hidden");
        claudeWrap.classList.remove("hidden");
        autoHint.classList.add("hidden");
      } else if (fam === "openai") {
        badge.textContent = "🤖 GPT / OpenAI 推理系列";
        gemWrap.classList.add("hidden");
        claudeWrap.classList.add("hidden");
        autoHint.classList.remove("hidden");
      } else {
        badge.textContent = "🌐 通用 OpenAI 兼容模型";
        gemWrap.classList.add("hidden");
        claudeWrap.classList.add("hidden");
        autoHint.classList.remove("hidden");
      }
    }

    document.getElementById("modelId").addEventListener("input", updateModelFamilyUi);

    // Auto-fill /v1beta from OpenAI base URL
    document.getElementById("autoFillGeminiBtn").addEventListener("click", () => {
      const base = document.getElementById("baseUrl").value.trim().replace(/\\/+$/, "");
      if (!base) {
        alert("请先在左侧填写中转站接口地址（Base URL）。");
        return;
      }
      const gem = /\\/v1$/i.test(base) ? base.replace(/\\/v1$/i, "/v1beta") : (base + "/v1beta");
      document.getElementById("geminiBaseUrl").value = gem;
    });

    document.getElementById("autoFillClaudeBtn").addEventListener("click", () => {
      const base = document.getElementById("baseUrl").value.trim().replace(/\\/+$/, "");
      if (!base) {
        alert("请先在左侧填写中转站接口地址（Base URL）。");
        return;
      }
      document.getElementById("anthropicBaseUrl").value = base;
    });

    // Mode selection cards
    document.querySelectorAll(".mode-card[data-mode]").forEach((card) => {
      card.addEventListener("click", () => {
        document.querySelectorAll(".mode-card[data-mode]").forEach((c) => c.classList.remove("active"));
        card.classList.add("active");
        activeMode = card.getAttribute("data-mode");
        useCustomProbesEl.checked = false;
        customSelector.classList.add("hidden");
        if (activeMode === "anti_dilution_fast") {
          document.getElementById("antiDilution").checked = true;
          document.getElementById("identityProbes").checked = true;
          document.getElementById("upstreamProbe").checked = true;
        } else if (activeMode === "gemini_only") {
          document.getElementById("antiDilution").checked = false;
          document.getElementById("identityProbes").checked = true;
          document.getElementById("upstreamProbe").checked = true;
        } else {
          document.getElementById("antiDilution").checked = true;
          document.getElementById("identityProbes").checked = true;
          document.getElementById("upstreamProbe").checked = true;
        }
      });
    });

    useCustomProbesEl.addEventListener("change", () => {
      customSelector.classList.toggle("hidden", !useCustomProbesEl.checked);
    });

    async function loadCatalog() {
      try {
        const res = await fetch("/api/probes");
        catalog = await res.json();
        renderProbeSelector();
      } catch {
        probeGroupsContainer.textContent = "加载探针列表失败。";
      }
    }

    function updateSelectedCount() {
      const checked = probeGroupsContainer.querySelectorAll('input[data-probe-id]:checked').length;
      selectedCountEl.textContent = String(checked);
    }

    function renderProbeSelector() {
      const byGroup = new Map();
      for (const p of catalog.probes) {
        if (!byGroup.has(p.group)) byGroup.set(p.group, []);
        byGroup.get(p.group).push(p);
      }
      probeGroupsContainer.innerHTML = catalog.groups.map((g) => {
        const items = byGroup.get(g.id) || [];
        return '<div class="group-box">' +
          '<label class="checkbox" style="font-weight:600;"><input type="checkbox" data-group-toggle="' + esc(g.id) + '" /> ' + esc(g.label) + '（' + items.length + ' 项）</label>' +
          '<div class="probe-chips">' +
            items.map((p) => '<label class="probe-chip"><input type="checkbox" data-probe-id="' + esc(p.id) + '" data-probe-group="' + esc(g.id) + '" /> ' + esc(p.label) + (p.optional ? ' [可选]' : '') + '</label>').join("") +
          '</div>' +
        '</div>';
      }).join("");

      probeGroupsContainer.querySelectorAll("input[data-group-toggle]").forEach((el) => {
        el.addEventListener("change", () => {
          const g = el.getAttribute("data-group-toggle");
          probeGroupsContainer.querySelectorAll('input[data-probe-group="' + g + '"]').forEach((cb) => { cb.checked = el.checked; });
          updateSelectedCount();
        });
      });
      probeGroupsContainer.querySelectorAll("input[data-probe-id]").forEach((el) => {
        el.addEventListener("change", updateSelectedCount);
      });
      updateSelectedCount();
    }

    document.getElementById("selectAllBtn").addEventListener("click", () => {
      probeGroupsContainer.querySelectorAll("input[type=checkbox]").forEach((cb) => { cb.checked = true; });
      updateSelectedCount();
    });
    document.getElementById("clearAllBtn").addEventListener("click", () => {
      probeGroupsContainer.querySelectorAll("input[type=checkbox]").forEach((cb) => { cb.checked = false; });
      updateSelectedCount();
    });

    function buildPayload() {
      const payload = {
        baseUrl: document.getElementById("baseUrl").value.trim(),
        apiKey: document.getElementById("apiKey").value.trim(),
        modelId: document.getElementById("modelId").value.trim(),
        claimedModel: document.getElementById("claimedModel").value.trim() || undefined,
        geminiBaseUrl: document.getElementById("geminiBaseUrl").value.trim() || undefined,
        geminiApiKey: document.getElementById("geminiApiKey").value.trim() || undefined,
        anthropicBaseUrl: document.getElementById("anthropicBaseUrl").value.trim() || undefined,
        refAiStudioApiKey: document.getElementById("refAiStudioApiKey").value.trim() || undefined,
        refVertexBaseUrl: document.getElementById("refVertexBaseUrl").value.trim() || undefined,
        refVertexApiKey: document.getElementById("refVertexApiKey").value.trim() || undefined,
        antiDilution: document.getElementById("antiDilution").checked,
        identityProbes: document.getElementById("identityProbes").checked,
        upstreamProbe: document.getElementById("upstreamProbe").checked,
        includeOptional: document.getElementById("includeOptional").checked,
        concurrency: Number(document.getElementById("concurrency").value) || 5,
        timeoutMs: Number(document.getElementById("timeoutMs").value) || 180000,
      };
      if (useCustomProbesEl.checked) {
        const ids = Array.from(probeGroupsContainer.querySelectorAll("input[data-probe-id]:checked")).map((el) => el.getAttribute("data-probe-id"));
        if (ids.length === 0) payload.skipBaseProbes = true;
        else payload.selectedProbeIds = ids;
      } else if (activeMode === "anti_dilution_fast" || activeMode === "gemini_only") {
        payload.skipBaseProbes = true;
      }
      return payload;
    }

    function renderPreflight(pf) {
      preflightCard.classList.remove("hidden");
      preflightBadge.className = "badge " + (pf.ok ? "badge-ok" : "badge-err");
      preflightBadge.textContent = pf.ok ? "连接正常" : "无法连接（已中止）";
      preflightList.innerHTML = (pf.checks || []).map((c) => {
        const cls = c.ok ? "pass" : "fail";
        const nameZh = c.name === "gemini" ? "Gemini 原生接口" : (c.name === "anthropic" ? "Claude 原生接口" : "OpenAI 兼容接口");
        const badgeCls = c.ok ? "badge-ok" : "badge-err";
        const statusText = c.ok ? ("连接正常 · " + c.latencyMs + "ms") : (c.status ? ("HTTP " + c.status) : "网络超时/失败");
        return '<div class="check-card ' + cls + '">' +
          '<div class="check-card-top">' +
            '<div class="check-card-title">' + esc(nameZh) + (c.detectedProtocol ? (' <span class="badge badge-info">' + esc(c.detectedProtocol) + '</span>') : '') + '</div>' +
            '<span class="badge ' + badgeCls + '">' + esc(statusText) + '</span>' +
          '</div>' +
          '<p class="check-card-desc">' + esc(c.target) + '</p>' +
          (c.error ? '<p class="check-card-desc" style="color:#f87171;margin-top:4px;">原因：' + esc(c.error) + '</p>' : '') +
          (c.hint ? '<p class="check-card-desc" style="color:#fbbf24;margin-top:4px;">建议：' + esc(c.hint) + '</p>' : '') +
        '</div>';
      }).join("");
    }

    preflightBtn.addEventListener("click", async () => {
      const payload = buildPayload();
      if (!payload.baseUrl || !payload.apiKey || !payload.modelId) {
        alert("请先填写第 1 步中的「中转站接口地址」、「API Key」和「模型名称」。");
        return;
      }
      preflightBtn.disabled = true;
      preflightCard.classList.remove("hidden");
      preflightBadge.className = "badge badge-info";
      preflightBadge.textContent = "正在测试连接...";
      preflightList.innerHTML = "";
      try {
        const res = await fetch("/api/preflight", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (!res.ok) {
          preflightBadge.className = "badge badge-err";
          preflightBadge.textContent = "填写有误";
          preflightList.innerHTML = '<div class="check-card fail"><p class="check-card-desc">' + esc(data.error) + '</p></div>';
        } else {
          renderPreflight(data);
        }
      } catch (err) {
        preflightBadge.className = "badge badge-err";
        preflightBadge.textContent = "请求失败";
        preflightList.innerHTML = '<div class="check-card fail"><p class="check-card-desc">' + esc(err.message || err) + '</p></div>';
      } finally {
        preflightBtn.disabled = false;
      }
    });

    stopBtn.addEventListener("click", () => { if (currentAbort) currentAbort.abort(); });

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const famNow = detectClientModelFamily(document.getElementById("modelId").value.trim());
      if (activeMode === "gemini_only" && famNow === "gemini" && !document.getElementById("geminiBaseUrl").value.trim()) {
        alert("测 Gemini 模型的「极速协议验真」需要填写「Gemini 原生地址」（可点输入框右上角「⚡ 一键生成 /v1beta」）。");
        return;
      }
      runBtn.disabled = true;
      preflightBtn.disabled = true;
      stopBtn.classList.remove("hidden");
      resultSection.classList.add("hidden");
      preflightCard.classList.remove("hidden");
      preflightBadge.className = "badge badge-info";
      preflightBadge.textContent = "正在检查连通性...";
      preflightList.innerHTML = "";
      progressCard.classList.remove("hidden");
      progressBadge.className = "badge badge-info";
      progressBadge.textContent = "准备中...";
      progressBarFill.style.width = "5%";
      progressStatusText.textContent = "第 1 步：正在检查中转站能否正常连通...";
      progressLog.textContent = "";
      stageTick = 0;

      const payload = buildPayload();
      currentAbort = new AbortController();

      try {
        const res = await fetch("/api/probe/stream", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
          signal: currentAbort.signal,
        });
        if (!res.ok) {
          const err = await res.json().catch(() => ({ error: res.statusText }));
          progressBadge.className = "badge badge-err";
          progressBadge.textContent = "启动失败";
          progressStatusText.textContent = "错误：" + (err.error || res.statusText);
          return;
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buf = "";
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          const frames = buf.split("\\n\\n");
          buf = frames.pop() || "";
          for (const frame of frames) {
            const line = frame.split("\\n").find((l) => l.startsWith("data: "));
            if (!line) continue;
            const evt = JSON.parse(line.slice(6));
            if (evt.type === "preflight") {
              renderPreflight(evt.preflight);
              progressBarFill.style.width = "12%";
              progressBadge.textContent = "检测中";
              progressStatusText.textContent = "连通性正常，正在开始核心检测...";
            } else if (evt.type === "preflight_failed") {
              renderPreflight(evt.preflight);
              progressBarFill.style.width = "100%";
              progressBadge.className = "badge badge-err";
              progressBadge.textContent = "连接失败";
              progressStatusText.textContent = "连通性预检未通过，已自动停止，请看上方红色提示。";
            } else if (evt.type === "progress") {
              const pct = Math.min(82, Math.round(12 + (evt.index / Math.max(1, evt.total)) * 70));
              progressBarFill.style.width = pct + "%";
              progressBadge.textContent = evt.index + " / " + evt.total;
              const r = evt.result;
              progressStatusText.textContent = "常规探针 [" + evt.index + "/" + evt.total + "]：" + r.label;
              const icon = r.status === "error" ? "✗" : (r.passed === true ? "✓" : (r.passed === false ? "✗" : (r.passed === "warning" ? "!" : "-")));
              progressLog.textContent += "[" + evt.index + "/" + evt.total + "] " + icon + " " + r.label + " — " + (r.error || r.passReason || r.status) + "\\n";
              progressLog.scrollTop = progressLog.scrollHeight;
            } else if (evt.type === "stage") {
              stageTick++;
              const pct = Math.min(95, 15 + stageTick * 4);
              progressBarFill.style.width = pct + "%";
              progressBadge.textContent = evt.stage;
              progressStatusText.textContent = evt.detail;
              progressLog.textContent += "[" + evt.stage + "] " + evt.detail + "\\n";
              progressLog.scrollTop = progressLog.scrollHeight;
            } else if (evt.type === "done") {
              progressBarFill.style.width = "100%";
              progressBadge.className = "badge badge-ok";
              progressBadge.textContent = "检测完成";
              progressStatusText.textContent = "全部检测已完成，已自动保存到历史记录！";
              renderResult(evt);
              loadHistory(evt.historyId);
            } else if (evt.type === "error") {
              progressBadge.className = "badge badge-err";
              progressBadge.textContent = "执行出错";
              progressStatusText.textContent = "执行出错：" + evt.error;
            }
          }
        }
      } catch (err) {
        if (err && err.name === "AbortError") {
          progressBadge.className = "badge badge-warn";
          progressBadge.textContent = "已手动停止";
          progressStatusText.textContent = "已取消本次检测。";
        } else {
          progressBadge.className = "badge badge-err";
          progressBadge.textContent = "连接中断";
          progressStatusText.textContent = "网络错误：" + (err.message || err);
        }
      } finally {
        currentAbort = null;
        runBtn.disabled = false;
        preflightBtn.disabled = false;
        stopBtn.classList.add("hidden");
      }
    });

    function resolveGeminiUrlForCurl(r) {
      const model = (r && r.modelId ? String(r.modelId) : "gemini-4-neon").replace(/^models\\//, "").replace(/^google\\//, "");
      let base = (r && r.geminiBaseUrl ? String(r.geminiBaseUrl) : "").trim().replace(/\\/+$/, "");
      if (!base) {
        const oai = (r && r.baseUrl ? String(r.baseUrl) : "https://your-relay.example/v1").trim().replace(/\\/+$/, "");
        base = /\\/v1$/i.test(oai) ? oai.replace(/\\/v1$/i, "/v1beta") : (oai + "/v1beta");
      }
      if (!/^https?:\\/\\//i.test(base)) base = "https://" + base;
      if (/\\/models$/i.test(base)) return base + "/" + model + ":generateContent";
      return base + "/models/" + model + ":generateContent";
    }

    function makeGeminiCurl(gemUrl, bodyObj, includeHeaders) {
      const flag = includeHeaders ? "-i -sS" : "-sS";
      return [
        '# 先设置你的密钥（不含真实 Key）：',
        'export API_KEY="你的API_KEY"',
        'curl ' + flag + ' "' + gemUrl + '" \\\\',
        '  -H "Content-Type: application/json" \\\\',
        '  -H "x-goog-api-key: $API_KEY" \\\\',
        "  -d '" + JSON.stringify(bodyObj) + "'",
      ].join("\\n");
    }

    function makeOpenAiCurl(r, bodyObj) {
      const base = (r && r.baseUrl ? String(r.baseUrl) : "https://your-relay.example/v1").trim().replace(/\\/+$/, "");
      return [
        '# 先设置你的密钥（不含真实 Key）：',
        'export API_KEY="你的API_KEY"',
        'curl -i -sS "' + base + '/chat/completions" \\\\',
        '  -H "Content-Type: application/json" \\\\',
        '  -H "Authorization: Bearer $API_KEY" \\\\',
        "  -d '" + JSON.stringify(bodyObj) + "'",
      ].join("\\n");
    }

    function makeAnthropicCurl(r, bodyObj) {
      let base = (r && r.anthropicBaseUrl ? String(r.anthropicBaseUrl) : (r && r.baseUrl ? String(r.baseUrl) : "https://your-relay.example/v1")).trim().replace(/\\/+$/, "");
      const url = /\\/v1$/i.test(base) ? (base + "/messages") : (base + "/v1/messages");
      return [
        '# 先设置你的密钥（不含真实 Key）：',
        'export API_KEY="你的API_KEY"',
        'curl -i -sS "' + url + '" \\\\',
        '  -H "Content-Type: application/json" \\\\',
        '  -H "x-api-key: $API_KEY" \\\\',
        '  -H "anthropic-version: 2023-06-01" \\\\',
        "  -d '" + JSON.stringify(bodyObj) + "'",
      ].join("\\n");
    }

    function buildGeminiNativeCards(gn, r, protocolTranslated) {
      if (!gn || gn.status === "skipped") return [];
      const cards = [];
      const contraSet = new Set(gn.contradictions || []);
      const gemUrl = resolveGeminiUrlForCurl(r);
      const rawCalls = Array.isArray(gn.capturedCalls) ? gn.capturedCalls : [];
      const makeRealExchange = (label, reqBody, fallbackBody, callIdx) => {
        const cap = rawCalls[callIdx];
        return [{
          label,
          protocol: "gemini",
          method: "POST",
          url: gemUrl,
          requestHeaders: { "Content-Type": "application/json", "x-goog-api-key": "***已脱敏***" },
          requestBody: reqBody,
          responseStatus: cap ? (cap.status ?? null) : null,
          responseOk: cap ? (cap.status >= 200 && cap.status < 300) : false,
          durationMs: 0,
          responseHeaders: cap && cap.headers ? cap.headers : undefined,
          responseBody: cap && cap.json !== undefined ? cap.json : fallbackBody,
        }];
      };

      // 1. thinkingBudget rejection
      if (gn.thinkingBudgetRejected !== undefined) {
        const rej = gn.thinkingBudgetRejected;
        const bad = contraSet.has("thinking_budget_accepted") || rej === false;
        const unknown = !bad && rej === null;
        const tbReqBody = { contents: [{ role: "user", parts: [{ text: "Reply OK." }] }], generationConfig: { maxOutputTokens: 64, thinkingConfig: { thinkingBudget: 1024 } } };
        cards.push({
          id: "gn_thinking_budget",
          cls: bad ? (protocolTranslated ? "warning" : "fail") : (unknown ? "warning" : "pass"),
          badge: bad ? (protocolTranslated ? "协议转译吞掉参数" : "异常（疑似非真 Gemini 4）") : (unknown ? "未测出 / 超时" : "符合官方特征"),
          badgeCls: bad ? (protocolTranslated ? "badge-warn" : "badge-err") : (unknown ? "badge-warn" : "badge-ok"),
          title: "thinkingBudget 旧参数反向验证",
          desc: bad
            ? (protocolTranslated
              ? "原生接口返回了 200 未拒收废弃参数 thinkingBudget；结合检测到 /v1beta → OpenAI 协议转译，说明中转网关把 Gemini 专有参数静默丢弃了。"
              : "官方 Gemini 4 已废弃 thinkingBudget 参数（传了必须报 HTTP 400），但该接口居然返回了 200 成功，强烈提示后端可能是旧版 Gemini 2.5/3 或被中转站改写。")
            : (unknown
              ? "该探针请求超时或返回非预期状态，未能完成旧参数核验。"
              : "传入旧版 thinkingBudget 参数被正确拒收（HTTP 400），符合官方 Gemini 4 行为。"),
          reproCurl: makeGeminiCurl(gemUrl, tbReqBody, true),
          reproGuide: "看第一行 HTTP 状态码：官方 Gemini 4 已废弃 thinkingBudget，传入必须返回 HTTP 400 报错；如果返回 HTTP 200，说明后端疑似旧版 Gemini 2.5/3 或被中转转译吞掉了参数。",
          exchanges: makeRealExchange("Gemini 原生探针 (thinkingBudget)", tbReqBody, { thinkingBudgetRejected: rej, contradictions: gn.contradictions }, 0),
        });
      }

      // 2. MINIMAL / XHIGH thinkingLevels
      const tl = gn.thinkingLevels;
      if (tl) {
        const minAcc = tl.minimal;
        const minBad = contraSet.has("minimal_accepted_for_neon") || contraSet.has("minimal_accepted_for_carbon") || contraSet.has("minimal_accepted_for_hydrogen");
        const minUnknown = !minBad && minAcc === null;
        const minReqBody = { contents: [{ role: "user", parts: [{ text: "Reply OK." }] }], generationConfig: { maxOutputTokens: 64, thinkingConfig: { thinkingLevel: "MINIMAL" } } };
        cards.push({
          id: "gn_minimal_level",
          cls: minBad ? (protocolTranslated ? "warning" : "fail") : (minUnknown ? "warning" : "pass"),
          badge: minBad ? (protocolTranslated ? "转译未校验档位" : "型号不符") : (minUnknown ? "未测出 / 超时" : "符合官方特征"),
          badgeCls: minBad ? (protocolTranslated ? "badge-warn" : "badge-err") : (minUnknown ? "badge-warn" : "badge-ok"),
          title: "MINIMAL 思考档位边界验证",
          desc: minBad
            ? (protocolTranslated
              ? "接口接受了 MINIMAL 档位，但因 /v1beta 被转译为 OpenAI 协议，网关可能直接忽略了 thinkingLevel 参数校验。"
              : "当前宣称的 Gemini 4 型号官方不支持 MINIMAL 档位，但该接口接受了它，说明实际响应的模型与宣称型号不符。")
            : (minUnknown
              ? "该探针请求超时或返回非预期状态，未能完成档位边界核验。"
              : "MINIMAL 档位边界响应符合该型号的官方规格。"),
          reproCurl: makeGeminiCurl(gemUrl, minReqBody, true),
          reproGuide: "看 HTTP 状态码：Gemini 4 Neon / Carbon / Hydrogen 官方不支持 MINIMAL（应报 HTTP 400），只有 Helium 接受（HTTP 200）。",
          exchanges: makeRealExchange("Gemini 原生探针 (MINIMAL)", minReqBody, tl, 1),
        });

        const xhOk = tl.xhigh === true;
        const xhReqBody = { contents: [{ role: "user", parts: [{ text: "What is 17 * 23? Reply with ONLY the integer." }] }], generationConfig: { maxOutputTokens: 1024, thinkingConfig: { thinkingLevel: "XHIGH" } } };
        cards.push({
          id: "gn_xhigh_level",
          cls: xhOk ? "pass" : "warning",
          badge: xhOk ? "支持 XHIGH" : (tl.xhigh === false ? "不支持 XHIGH" : "未测出 / 超时"),
          badgeCls: xhOk ? "badge-ok" : "badge-warn",
          title: "XHIGH 深度思考档位与阶梯验证",
          desc: xhOk
            ? ("接口接受 XHIGH 档位" + (tl.stepDetected === true ? "，且高档位思考量显著高于低档位。" : "（未观察到明显思考量阶梯，LOW=" + (tl.lowThoughts ?? "?") + " / HIGH=" + (tl.highThoughts ?? "?") + " tok）。"))
            : "XHIGH 档位请求被拒收或超时，可能是 Carbon 型号（不支持 XHIGH）或中转不支持该参数。",
          reproCurl: makeGeminiCurl(gemUrl, xhReqBody, true),
          reproGuide: "看是否返回 HTTP 200 且 usageMetadata.thoughtsTokenCount > 0；Carbon 不支持 XHIGH 会报 HTTP 400。",
          exchanges: makeRealExchange("Gemini 原生探针 (XHIGH)", xhReqBody, tl, 2),
        });
      }

      // 3. syncOutputCap40k
      if (gn.syncOutputCap40k !== undefined) {
        const acc = gn.syncOutputCap40k;
        const capReqBody = { contents: [{ role: "user", parts: [{ text: "Reply OK." }] }], generationConfig: { maxOutputTokens: 40000 } };
        cards.push({
          id: "gn_sync_cap_40k",
          cls: acc === null ? "warning" : "pass",
          badge: acc === true ? "接受 40K 同步输出" : (acc === false ? "限制 32K 同步输出" : "未测出"),
          badgeCls: acc === null ? "badge-warn" : "badge-info",
          title: "非流式 40K 输出上限边界",
          desc: acc === true
            ? "支持非流式 40,000 token 输出（符合 Neon / Hydrogen / Helium 65K 上限特征）。"
            : (acc === false ? "拒绝 40,000 token 同步输出（符合 Carbon 32K 同步上限特征）。" : "请求超时或异常，未能判定输出上限。"),
          reproCurl: makeGeminiCurl(gemUrl, capReqBody, true),
          reproGuide: "看非流式请求 maxOutputTokens=40000 的状态码：Neon/Hydrogen/Helium 返回 HTTP 200；Carbon 同步上限为 32K 会返回 HTTP 400。",
          exchanges: makeRealExchange("Gemini 原生探针 (40K 上限)", capReqBody, { syncOutputCap40k: acc }, 3),
        });
      }

      // 4. thoughtSignature
      const ts = gn.thoughtSignature;
      if (ts) {
        const hasSig = Boolean(ts.presentInText || ts.presentInFunctionCall);
        const tamperRej = ts.tamperRejected === true;
        const bad = !hasSig || ts.tamperRejected === false;
        const sigReqBody = { contents: [{ role: "user", parts: [{ text: "Check Tokyo weather using get_weather." }] }], tools: [{ functionDeclarations: [{ name: "get_weather", description: "Get weather", parameters: { type: "object", properties: { city: { type: "string" } }, required: ["city"] } }] }], generationConfig: { maxOutputTokens: 512 } };
        cards.push({
          id: "gn_thought_signature",
          cls: bad ? (protocolTranslated ? "warning" : "fail") : (tamperRej ? "pass" : "warning"),
          badge: bad ? (protocolTranslated ? "转译剥离签名" : "签名异常") : (tamperRej ? "验签通过" : "待确认"),
          badgeCls: bad ? (protocolTranslated ? "badge-warn" : "badge-err") : (tamperRej ? "badge-ok" : "badge-warn"),
          title: "原生 thoughtSignature 思考签名",
          desc: !hasSig
            ? (protocolTranslated
              ? "原生 /v1beta 响应缺失 thoughtSignature，主因是中转网关将请求转译为了 OpenAI 通道（签名在协议转换时被剥离）。"
              : "未返回原生思考签名，疑似非真 Gemini 思考模型或中转剥离了签名字段。")
            : (tamperRej ? "返回了真实加密签名，且篡改后被正确拒收。" : "已返回签名，但篡改复测超时或未明确拒收。"),
          reproCurl: makeGeminiCurl(gemUrl, sigReqBody, false),
          reproGuide: "检查返回 JSON 的 candidates[0].content.parts 中是否带有加密字符串 thoughtSignature；若缺失则说明非真 Gemini 思考模型或被中转转译剥离。",
          exchanges: makeRealExchange("Gemini 原生思考签名探测", sigReqBody, ts, 4),
        });
      }

      return cards;
    }

    function buildOpenaiIdentityCards(oi, r) {
      if (!oi || oi.status === "skipped") return [];
      const cards = [];
      const outcome = oi.outcome || "no_info";
      const bad = outcome === "named_other" || outcome === "contradiction";
      const good = outcome === "consistent";
      const reqBody = { model: r.modelId || "gpt-5", messages: [{ role: "user", content: "Reply OK." }], reasoning_effort: "invalid_probe_value", max_completion_tokens: 16 };
      let desc = "未能从参数边界报错中提取到明确的 OpenAI 型号指纹。";
      if (outcome === "named_other") desc = "上游报错直接暴露了另一个模型名（" + (oi.namedModel || "未知") + "），与宣称的 " + (r.claimedModel || r.modelId) + " 明显冲突，实锤套壳偷换！";
      else if (outcome === "contradiction") desc = "reasoning_effort 或参数边界行为与宣称的 GPT 型号规格矛盾（候选模型：" + ((oi.candidates || []).join(" / ") || "未知") + "）。";
      else if (outcome === "consistent") desc = "OpenAI 参数校验边界与报错特征与宣称型号高度一致" + (oi.namedModel ? ("（上游确认型号：" + oi.namedModel + "）") : "") + "。";
      else if (outcome === "swallowed") desc = "中转网关静默吞掉了非法参数（未返回官方 400 校验错误），掩盖了真实后端型号边界。";

      cards.push({
        id: "oi_identity_probe",
        cls: bad ? "fail" : (good ? "pass" : "warning"),
        badge: bad ? "型号矛盾 / 疑似假模型" : (good ? "符合官方特征" : (outcome === "swallowed" ? "参数被中转吞掉" : "信息不足")),
        badgeCls: bad ? "badge-err" : (good ? "badge-ok" : "badge-warn"),
        title: "OpenAI / GPT 参数边界与模型自报指纹",
        desc,
        reproCurl: makeOpenAiCurl(r, reqBody),
        reproGuide: "发送非法 reasoning_effort 观察 HTTP 400 报错内容：官方 OpenAI 会返回精确的支持档位列表或具体型号名称；若返回 200 说明中转吞掉了参数。",
        exchanges: [{
          label: "OpenAI 型号边界探针",
          protocol: "openai",
          method: "POST",
          url: (r.baseUrl || "").replace(/\\/+$/, "") + "/chat/completions",
          requestHeaders: { "Content-Type": "application/json", Authorization: "Bearer ***已脱敏***" },
          requestBody: reqBody,
          responseStatus: null,
          responseOk: good,
          durationMs: 0,
          responseBody: oi,
        }],
      });
      return cards;
    }

    function buildClaudeNativeCards(is, r) {
      if (!is) return [];
      const cards = [];
      const cb = is.claudeApiBehavior;
      if (cb && cb.status !== "skipped") {
        const bad = Boolean(cb.conflict);
        const good = Boolean(cb.decided) && !bad;
        const reqBody = { model: r.modelId || "claude-sonnet-4-6", max_tokens: 32, messages: [{ role: "user", content: "Reply OK." }] };
        cards.push({
          id: "cl_api_behavior",
          cls: bad ? "fail" : (good ? "pass" : "warning"),
          badge: bad ? "行为冲突" : (good ? ("识别为 " + cb.decided) : (cb.sanitized ? "报错已被中转清洗" : "待确认")),
          badgeCls: bad ? "badge-err" : (good ? "badge-ok" : "badge-warn"),
          title: "Claude 原生 API 行为与参数边界指纹",
          desc: bad
            ? "Anthropic 原生接口行为与宣称的 Claude 型号存在矛盾（候选：" + ((cb.candidates || []).join(" / ") || "未知") + "）。"
            : (good
              ? "Anthropic 原生参数边界与报错模式符合 " + cb.decided + " 特征（强度：" + (cb.strength || "pattern") + "）。"
              : (cb.sanitized ? "中转站清洗了 Anthropic 原生报错细节，无法单靠报错指纹确认子版本。" : "已探测 Claude 原生边界，未发现明显冲突。")),
          reproCurl: makeAnthropicCurl(r, reqBody),
          reproGuide: "观察返回响应头是否包含 anthropic-ratelimit-* / request-id，以及报错 JSON 是否为官方 {type:'error', error:{type:...}} 结构。",
          exchanges: [{
            label: "Claude 原生 API 行为探测",
            protocol: "openai",
            method: "POST",
            url: (r.anthropicBaseUrl || r.baseUrl || "").replace(/\\/+$/, "") + "/messages",
            requestHeaders: { "Content-Type": "application/json", "x-api-key": "***已脱敏***", "anthropic-version": "2023-06-01" },
            requestBody: reqBody,
            responseStatus: null,
            responseOk: !bad,
            durationMs: 0,
            responseBody: cb,
          }],
        });
      }
      const cap = is.claudeOutputCap;
      if (cap && cap.status !== "skipped") {
        const capVal = cap.maxTokens ?? cap.observedCap ?? null;
        cards.push({
          id: "cl_output_cap",
          cls: cap.status === "ok" ? "pass" : "warning",
          badge: capVal ? ("上限 " + capVal) : (cap.status === "ok" ? "正常" : "未测出"),
          badgeCls: cap.status === "ok" ? "badge-ok" : "badge-warn",
          title: "Claude 最大输出 Token 边界核验",
          desc: cap.summary || (capVal ? ("探测到模型最大输出边界为 " + capVal + " tokens。") : "已完成 Claude 输出上限边界探测。"),
          exchanges: [{
            label: "Claude 输出上限探测",
            protocol: "openai",
            method: "POST",
            url: (r.anthropicBaseUrl || r.baseUrl || "").replace(/\\/+$/, "") + "/messages",
            requestHeaders: { "Content-Type": "application/json", "x-api-key": "***已脱敏***" },
            requestBody: { model: r.modelId, max_tokens: 999999 },
            responseStatus: null,
            responseOk: cap.status === "ok",
            durationMs: 0,
            responseBody: cap,
          }],
        });
      }
      return cards;
    }

    function renderResult(payload) {
      lastPayload = payload;
      const r = payload.report;
      resultSection.classList.remove("hidden");

      const ad = r.antiDilution;
      const protocolTranslated = Boolean(ad && ad.protocolTranslated);
      const is = r.identitySignals || {};
      const gn = is.geminiNative;
      const gnCards = buildGeminiNativeCards(gn, r, protocolTranslated);
      const oiCards = buildOpenaiIdentityCards(is.openaiIdentity, r);
      const clCards = buildClaudeNativeCards(is, r);

      // Collect plain-language red flags & warnings
      const redFlags = [];
      const warnFlags = [];
      let passCnt = 0, warnCnt = 0, failCnt = 0;

      if (ad && Array.isArray(ad.checks)) {
        for (const c of ad.checks) {
          if (c.verdict === "pass") passCnt++;
          else if (c.verdict === "warning") { warnCnt++; warnFlags.push(c.label + "：" + c.summary); }
          else if (c.verdict === "fail") { failCnt++; redFlags.push(c.label + "：" + c.summary); }
        }
      }
      for (const g of [...gnCards, ...oiCards, ...clCards]) {
        if (g.cls === "pass") passCnt++;
        else if (g.cls === "warning") { warnCnt++; warnFlags.push(g.title + "：" + g.desc); }
        else if (g.cls === "fail") { failCnt++; redFlags.push(g.title + "：" + g.desc); }
      }

      // Overall Hero Verdict Banner
      const banner = document.getElementById("verdictBanner");
      const vTitle = document.getElementById("verdictTitle");
      const vSub = document.getElementById("verdictSub");
      const vMeta = document.getElementById("verdictMeta");
      const vReasons = document.getElementById("verdictReasons");
      const cappedCrit = Boolean(ad && ad.cappedByCritical);
      const critCount = (ad && typeof ad.criticalFailedCount === "number") ? ad.criticalFailedCount : 0;

      const paTop = ad && ad.protocolAnalysis;
      if (failCnt > 0 || cappedCrit) {
        banner.className = "verdict-banner diluted";
        vTitle.textContent = "🚨 结论：高度疑似假模型或掺水通道（发现 " + failCnt + " 项硬伤" + (critCount > 0 ? "，含 " + critCount + " 项一票否决" : "") + "）";
        vSub.textContent = cappedCrit
          ? "已触发高危关键项一票否决（即使其他项通过也不予放行），不建议当作纯真满血模型使用："
          : "不建议将该通道当作纯真满血模型使用，以下是触发警报的核心原因：";
      } else if (protocolTranslated) {
        banner.className = "verdict-banner suspicious";
        vTitle.textContent = "⚠️ 结论：未发现假模型实锤，但检测到 " + ((paTop && paTop.label) || "协议转译") + "（原生功能有阉割）";
        vSub.textContent = (paTop && paTop.summary) || ("底层模型在 OpenAI 通道中表现出真实的推理能力，但中转网关将 /v1beta 原生请求转译成了 OpenAI 协议，导致原生思考签名和 thinkingLevel 档位透传丢失：");
      } else if (warnCnt > 0) {
        banner.className = "verdict-banner suspicious";
        vTitle.textContent = "⚠️ 结论：存在 " + warnCnt + " 项可疑异常，建议谨慎使用";
        vSub.textContent = "未抓到明确造假硬伤，但部分指标存在异常或超时，建议稍后复测：";
      } else {
        banner.className = "verdict-banner clean";
        vTitle.textContent = "✅ 结论：未发现掺水或伪造迹象，通道表现正常";
        vSub.textContent = "各项原生协议、并发稳定性、参数透传与字段纯度均符合预期。";
      }

      const famMap = { gemini: "Gemini 系列", openai: "OpenAI (GPT/o系列)", claude: "Claude 系列", generic: "通用兼容模型" };
      const confMap = { high: "高（多项硬证据验证）", medium: "中（含协议转译或部分硬证）", low: "低（仅基础行为参考）" };
      const fam = (ad && ad.modelFamily) || detectClientModelFamily(r.claimedModel || r.modelId || "");
      const metaBits = [
        "目标模型：" + (r.claimedModel || r.modelId || "-"),
        "识别家族：" + (famMap[fam] || fam),
        paTop && paTop.direction !== "none" ? ("协议链路：" + paTop.label) : null,
        ad && ad.confidenceLevel ? ("判定可信度：" + (confMap[ad.confidenceLevel] || ad.confidenceLevel)) : null,
        ad && ad.gatewayDetected ? ("中转网关：" + ad.gatewayDetected) : null,
        ad && ad.encryptedReasoningFormat ? ("加密思考格式：" + ad.encryptedReasoningFormat) : null,
        "接口地址：" + (r.baseUrl || "-"),
        r.maskedApiKey ? ("密钥指纹：" + r.maskedApiKey) : null,
        "检测时间：" + (r.completedAt ? new Date(r.completedAt).toLocaleString() : "-"),
      ].filter(Boolean);
      vMeta.innerHTML = metaBits.map((b) => "<span>" + esc(b) + "</span>").join("");

      const highlights = [...redFlags, ...warnFlags].slice(0, 5);
      if (highlights.length > 0) {
        vReasons.classList.remove("hidden");
        vReasons.innerHTML = highlights.map((h) => "<li>" + esc(h) + "</li>").join("");
      } else {
        vReasons.classList.add("hidden");
      }

      // KPIs
      document.getElementById("kpiAntiDilution").textContent = (failCnt > 0 || cappedCrit) ? (cappedCrit ? "高危（一票否决）" : "高危（发现硬伤）") : (protocolTranslated ? "协议转译（功能阉割）" : (warnCnt > 0 ? "存在可疑项" : "纯净正常"));
      const upProv = r.upstreamSource && r.upstreamSource.provider;
      document.getElementById("kpiUpstream").textContent = translateProvider(upProv, payload.upstreamLabel);
      document.getElementById("kpiCounts").textContent = passCnt + " 通过 · " + warnCnt + " 警告 · " + failCnt + " 失败";
      const durMs = new Date(r.completedAt).getTime() - new Date(r.startedAt).getTime();
      document.getElementById("kpiDuration").textContent = fmtDur(durMs);

      function renderTierPill(tier) {
        if (tier === "cryptographic") return '<span class="tier-pill tier-crypto">🔒 密码学硬证</span>';
        if (tier === "protocol") return '<span class="tier-pill tier-proto">📐 协议硬证</span>';
        return '<span class="tier-pill tier-behav">📊 行为参考</span>';
      }

      const traceStore = {};
      window.__traceStore = traceStore;

      function registerTrace(id, meta) {
        if (!meta || !Array.isArray(meta.exchanges) || meta.exchanges.length === 0) return "";
        traceStore[id] = meta;
        const cnt = meta.exchanges.length;
        return '<div class="ev-actions"><button type="button" class="trace-open-btn" data-trace-id="' + esc(id) + '">📦 查看完整请求与响应报文（共 ' + cnt + ' 次通信）</button></div>';
      }

      function renderEvidenceDrawer(c, traceBtnHtml) {
        const ev = c.evidence;
        if (!ev) return "";
        const snippetHtml = ev.rawSnippet ? '<pre class="ev-pre">' + esc(ev.rawSnippet) + '</pre>' : "";
        const reqLine = ev.requestSummary ? ('<div class="ev-cell"><div class="ev-cell-label">探测请求摘要</div><div>' + esc(ev.requestSummary) + (ev.httpStatus != null ? (' (HTTP ' + ev.httpStatus + ')') : '') + '</div></div>') : "";
        return '<details class="evidence-box">' +
          '<summary>🔎 查看原始证据对比（官方预期 vs 实测）</summary>' +
          '<div class="ev-grid">' +
            '<div class="ev-cell"><div class="ev-cell-label">官方预期 (Expected)</div><div>' + esc(ev.expected) + '</div></div>' +
            '<div class="ev-cell"><div class="ev-cell-label">中转实测 (Observed)</div><div>' + esc(ev.observed) + '</div></div>' +
            reqLine +
          '</div>' +
          snippetHtml +
          (traceBtnHtml || "") +
        '</details>';
      }

      function renderReproDrawer(reproCurl, reproGuide) {
        if (!reproCurl) return "";
        return '<details class="repro-box">' +
          '<summary>🧪 复测方法与 curl 示例（点击展开）</summary>' +
          (reproGuide ? '<div class="repro-guide"><strong>怎么看复测结果：</strong>' + esc(reproGuide) + '</div>' : '') +
          '<div class="repro-head"><span>脱敏 curl 命令（复制后先填自己的 API Key 再执行）</span><button type="button" class="mini-link-btn copy-curl-btn">📋 复制 curl</button></div>' +
          '<pre class="repro-pre">' + esc(reproCurl) + '</pre>' +
        '</details>';
      }

      function renderContextTierTable(c) {
        if (c.id !== "context_threshold_routing" || !c.metrics || !Array.isArray(c.metrics.tiers)) return "";
        const rows = c.metrics.tiers.map((t) => {
          const kLabel = Math.round((t.chars || 0) / 1000) + "K 字符";
          const recallTxt = t.recalled ? "✓ 命中" : "✗ 丢失";
          const sigTxt = t.hasSignature === true ? "有签名" : (t.hasSignature === false ? "无签名" : "-");
          return '<tr><td>' + esc(kLabel) + '</td><td>' + (t.status || "超时") + '</td><td>' + recallTxt + '</td><td>' + (t.promptTokens ?? "-") + '</td><td>' + sigTxt + '</td><td>' + (t.durationMs ? ((t.durationMs / 1000).toFixed(1) + "s") : "-") + '</td></tr>';
        }).join("");
        return '<table class="tier-table"><thead><tr><th>档位</th><th>HTTP</th><th>大海捞针</th><th>计费 Input Tokens</th><th>思考签名</th><th>耗时</th></tr></thead><tbody>' + rows + '</tbody></table>';
      }

      function renderSimpleCardList(cardEl, listEl, cards) {
        if (cards.length > 0) {
          cardEl.classList.remove("hidden");
          listEl.innerHTML = cards.map((g) => {
            const traceBtnHtml = registerTrace(g.id, {
              title: g.title,
              badge: g.badge,
              badgeCls: g.badgeCls,
              summary: g.desc,
              exchanges: g.exchanges || [],
            });
            return '<div class="check-card ' + g.cls + '">' +
              '<div class="check-card-top">' +
                '<div class="check-card-title">' + esc(g.title) + '</div>' +
                '<span class="badge ' + g.badgeCls + '">' + esc(g.badge) + '</span>' +
              '</div>' +
              '<p class="check-card-desc">' + esc(g.desc) + '</p>' +
              traceBtnHtml +
              renderReproDrawer(g.reproCurl, g.reproGuide) +
            '</div>';
          }).join("");
        } else {
          cardEl.classList.add("hidden");
        }
      }

      // Anti-dilution visual cards
      const adCard = document.getElementById("antiDilutionCard");
      if (ad && Array.isArray(ad.checks) && ad.checks.length > 0) {
        adCard.classList.remove("hidden");
        document.getElementById("antiDilutionList").innerHTML = ad.checks.map((c, idx) => {
          const cls = c.verdict === "pass" ? "pass" : (c.verdict === "warning" ? "warning" : (c.verdict === "fail" ? "fail" : ""));
          const bCls = c.verdict === "pass" ? "badge-ok" : (c.verdict === "warning" ? "badge-warn" : (c.verdict === "fail" ? "badge-err" : "badge-info"));
          const bText = c.verdict === "pass" ? "✓ 通过" : (c.verdict === "warning" ? "⚠ 警告" : (c.verdict === "fail" ? "✗ 失败" : "- 跳过"));
          const critPill = (c.severity === "critical" && c.verdict === "fail") ? '<span class="badge badge-crit">CRITICAL 一票否决</span>' : "";
          const traceId = "ad_" + idx + "_" + c.id;
          const traceBtnHtml = registerTrace(traceId, {
            title: c.label,
            badge: bText,
            badgeCls: bCls,
            summary: c.summary,
            exchanges: (c.evidence && c.evidence.exchanges) || [],
          });
          return '<div class="check-card ' + cls + '">' +
            '<div class="check-card-top">' +
              '<div class="check-card-title"><span class="badge ' + bCls + '">' + bText + '</span> ' + renderTierPill(c.evidenceTier) + ' ' + critPill + ' <span>' + esc(c.label) + '</span></div>' +
              '<div class="check-card-meta">' + esc(c.protocol.toUpperCase()) + ' · ' + (c.durationMs / 1000).toFixed(1) + 's</div>' +
            '</div>' +
            '<p class="check-card-desc">' + esc(c.summary) + '</p>' +
            renderContextTierTable(c) +
            renderEvidenceDrawer(c, traceBtnHtml) +
            renderReproDrawer(c.evidence && c.evidence.reproCurl, c.evidence && c.evidence.reproGuide) +
          '</div>';
        }).join("");
      } else {
        adCard.classList.add("hidden");
      }

      // Family-specific native protocol cards (Gemini / OpenAI / Claude)
      renderSimpleCardList(document.getElementById("geminiNativeCard"), document.getElementById("geminiNativeList"), gnCards);
      renderSimpleCardList(document.getElementById("openaiNativeCard"), document.getElementById("openaiNativeList"), oiCards);
      renderSimpleCardList(document.getElementById("claudeNativeCard"), document.getElementById("claudeNativeList"), clCards);

      // Upstream cloud provider & relay architecture card
      const up = r.upstreamSource;
      const upBody = document.getElementById("upstreamBody");
      const pa = ad && ad.protocolAnalysis;
      const archNotes = [];
      if (ad && ad.gatewayDetected) archNotes.push("中转网关软件：" + ad.gatewayDetected);
      if (pa && pa.direction && pa.direction !== "none") archNotes.push("协议转译链路：" + pa.label);
      if (ad && ad.encryptedReasoningFormat) archNotes.push("加密思考块格式：" + ad.encryptedReasoningFormat);
      const paSignalsHtml = (pa && Array.isArray(pa.signals) && pa.signals.length > 0)
        ? '<ul style="margin:6px 0 0 18px;padding:0;font-size:0.78rem;color:#cbd5e1;">' + pa.signals.map((s) => "<li>" + esc(s) + "</li>").join("") + '</ul>'
        : "";
      const archHtml = (archNotes.length > 0 || (pa && pa.direction !== "none"))
        ? '<div style="margin-top:8px;padding:10px 12px;border-radius:9px;background:rgba(56,189,248,0.08);border:1px solid rgba(56,189,248,0.28);">' +
            (archNotes.length > 0 ? '<p class="check-card-desc" style="color:#7dd3fc;">🧩 <strong>协议与架构指纹：</strong>' + esc(archNotes.join(" · ")) + '</p>' : '') +
            (pa && pa.summary ? '<p class="check-card-desc" style="margin-top:4px;color:#e2e8f0;">' + esc(pa.summary) + '</p>' : '') +
            paSignalsHtml +
          '</div>'
        : "";

      if (up) {
        const isSanitized = up.provider === "unknown_sanitized";
        const gemUrl = resolveGeminiUrlForCurl(r);
        const upReqBody = { contents: [{ role: "user", parts: [{ fileData: { mimeType: "text/plain", fileUri: "gs://bazaarlink-probe-nonexistent-bucket-check/sample.txt" } }] }] };
        const upCurl = fam === "gemini" ? makeGeminiCurl(gemUrl, upReqBody, true) : makeOpenAiCurl(r, { model: r.modelId, messages: [{ role: "user", content: "hi" }], max_tokens: 8 });
        const upGuide = fam === "gemini"
          ? "观察响应头与报错 JSON：若报错含 generativelanguage.googleapis.com 或提示不支持 gs://，通常为 Google AI Studio；若含 aiplatform.googleapis.com / Cloud Storage 权限报错，则为 Vertex AI；若报错被完全改写，说明中转网关清洗了上游特征。"
          : "观察 HTTP 响应头（如 x-new-api-version、openai-organization、anthropic-ratelimit-* 等），判断是官方直连还是经过了中转网关清洗。";
        const upTraceBtn = registerTrace("upstream_source", {
          title: "上游云厂商与网关架构分析",
          badge: "置信度 " + Math.round((up.confidence || 0) * 100) + "%",
          badgeCls: isSanitized ? "badge-warn" : "badge-ok",
          summary: payload.upstreamSummary || "响应头与上游特征分析结果",
          exchanges: [{
            label: "上游云厂商特征探测",
            protocol: fam === "gemini" ? "gemini" : "openai",
            method: "POST",
            url: fam === "gemini" ? gemUrl : ((r.baseUrl || "").replace(/\\/+$/, "") + "/chat/completions"),
            requestHeaders: fam === "gemini" ? { "Content-Type": "application/json", "x-goog-api-key": "***已脱敏***" } : { "Content-Type": "application/json", Authorization: "Bearer ***已脱敏***" },
            requestBody: fam === "gemini" ? upReqBody : { model: r.modelId, messages: [{ role: "user", content: "hi" }], max_tokens: 8 },
            responseStatus: null,
            responseOk: !isSanitized,
            durationMs: 0,
            responseBody: up,
          }],
        });
        upBody.innerHTML = '<div class="check-card ' + (isSanitized ? "warning" : "pass") + '">' +
          '<div class="check-card-top">' +
            '<div class="check-card-title">' + esc(translateProvider(up.provider, payload.upstreamLabel)) + '</div>' +
            '<span class="badge ' + (isSanitized ? "badge-warn" : "badge-ok") + '">置信度 ' + Math.round((up.confidence || 0) * 100) + '%</span>' +
          '</div>' +
          '<p class="check-card-desc">' + (isSanitized
            ? "该中转网关（如 New-API / One-API 等）已将上游的真实响应头与报错特征全部洗掉，无法仅靠被动响应头判断云厂商。" + (fam === "gemini" ? "如需区分是 Google AI Studio 还是 Vertex AI，可在上方「高级选项」中填入你自己的官方参照 Key 进行跨源思考签名回放。" : "")
            : esc(payload.upstreamSummary || "已通过响应头与边界特征识别出上游云厂商。")) + '</p>' +
          archHtml +
          upTraceBtn +
          renderReproDrawer(upCurl, upGuide) +
        '</div>';
      } else {
        upBody.innerHTML = '<div class="check-card"><p class="check-card-desc">未启用上游云厂商检测。</p>' + archHtml + '</div>';
      }

      // Base results table — ONLY show when base probes actually ran!
      const baseCard = document.getElementById("baseResultsCard");
      if (r.results && r.results.length > 0) {
        baseCard.classList.remove("hidden");
        document.getElementById("baseScoreSpan").textContent = "综合得分 " + (r.score === r.scoreMax ? r.score : (r.score + "–" + r.scoreMax)) + " / 100";
        document.getElementById("resultsTbody").innerHTML = r.results.map((item) => {
          let cls = "badge-info", label = item.status === "done" ? "待复核" : item.status;
          if (item.status === "error") { cls = "badge-err"; label = "错误"; }
          else if (item.passed === true) { cls = "badge-ok"; label = "通过"; }
          else if (item.passed === false) { cls = "badge-err"; label = "未通过"; }
          else if (item.passed === "warning") { cls = "badge-warn"; label = "警告"; }
          const perf = item.durationMs ? ((item.durationMs / 1000).toFixed(1) + "s" + (item.tps ? (" / " + item.tps + " tok/s") : "")) : "-";
          return "<tr><td>" + esc(item.label) + "</td><td>" + esc(item.group) + '</td><td><span class="badge ' + cls + '">' + esc(label) + "</span></td><td>" + esc(perf) + "</td><td>" + esc(item.error || item.passReason || "-") + "</td></tr>";
        }).join("");
      } else {
        baseCard.classList.add("hidden");
      }
    }

    const drawerOverlay = document.getElementById("traceDrawerOverlay");
    const drawerTitleText = document.getElementById("drawerTitleText");
    const drawerBadge = document.getElementById("drawerBadge");
    const drawerSubText = document.getElementById("drawerSubText");
    const drawerTabs = document.getElementById("drawerTabs");
    const drawerContent = document.getElementById("drawerContent");
    const drawerCloseBtn = document.getElementById("drawerCloseBtn");
    let activeDrawerEntry = null;

    function prettyJson(v) {
      if (v === undefined || v === null) return "";
      if (typeof v === "string") return v;
      try { return JSON.stringify(v, null, 2); } catch { return String(v); }
    }

    function renderKvTable(obj, emptyText) {
      const entries = obj && typeof obj === "object" ? Object.entries(obj) : [];
      if (entries.length === 0) return '<div style="font-size:0.75rem;color:#94a3b8;">' + esc(emptyText) + '</div>';
      return '<table class="pkt-kv-table"><tbody>' + entries.map(([k, v]) =>
        '<tr><td class="pkt-kv-key">' + esc(k) + '</td><td class="pkt-kv-val">' + esc(String(v)) + '</td></tr>'
      ).join("") + '</tbody></table>';
    }

    function renderSingleExchange(ex) {
      const protoLabel = ex.protocol === "gemini" ? "Gemini 原生协议" : (ex.protocol === "openai_stream" ? "OpenAI SSE 流式" : "OpenAI 兼容协议");
      const statusNum = ex.responseStatus;
      const statusStyle = statusNum == null ? "color:#fbbf24" : (statusNum >= 200 && statusNum < 300 ? "color:#4ade80" : "color:#f87171");
      const statusText = statusNum != null ? ("HTTP " + statusNum) : (ex.error ? ("异常: " + ex.error) : "无 HTTP 状态码");
      const durText = ex.durationMs ? ((ex.durationMs / 1000).toFixed(2) + " 秒") : "-";
      const reqBodyText = prettyJson(ex.requestBody) || "（无请求体）";
      const resBodyText = ex.responseBody !== undefined ? prettyJson(ex.responseBody) : (ex.responseRaw || "（无响应体）");
      const rawExtra = (ex.responseBody !== undefined && ex.responseRaw)
        ? '<div class="pkt-sub-label"><span>原始响应文本 / SSE 分片节选</span><button type="button" class="mini-link-btn drawer-copy-btn" data-copy-target="raw">📋 复制原文</button></div><pre class="pkt-pre" data-copy-box="raw">' + esc(ex.responseRaw) + '</pre>'
        : "";

      drawerContent.innerHTML =
        '<div class="pkt-section">' +
          '<div class="pkt-section-title"><span>📤 发出请求（Request）</span><span style="font-size:0.74rem;color:#94a3b8;font-weight:500;">' + esc(ex.label || protoLabel) + '</span></div>' +
          '<div class="pkt-meta-row">' +
            '<span class="pkt-pill"><strong>方式</strong>' + esc(ex.method || "POST") + '</span>' +
            '<span class="pkt-pill"><strong>协议</strong>' + esc(protoLabel) + '</span>' +
            '<span class="pkt-pill"><strong>地址</strong>' + esc(ex.url || "-") + '</span>' +
          '</div>' +
          '<div class="pkt-sub-label"><span>请求头（Request Headers · 密钥已打码）</span></div>' +
          renderKvTable(ex.requestHeaders, "无请求头") +
          '<div class="pkt-sub-label"><span>请求体（Request Body JSON）</span><button type="button" class="mini-link-btn drawer-copy-btn" data-copy-target="req">📋 复制请求体</button></div>' +
          '<pre class="pkt-pre" data-copy-box="req">' + esc(reqBodyText) + '</pre>' +
        '</div>' +
        '<div class="pkt-section">' +
          '<div class="pkt-section-title"><span>📥 收到响应（Response）</span><span style="font-size:0.78rem;font-weight:700;' + statusStyle + '">' + esc(statusText) + '</span></div>' +
          '<div class="pkt-meta-row">' +
            '<span class="pkt-pill"><strong>状态码</strong><span style="' + statusStyle + '">' + esc(statusText) + '</span></span>' +
            '<span class="pkt-pill"><strong>耗时</strong>' + esc(durText) + '</span>' +
            (ex.error ? '<span class="pkt-pill"><strong>错误</strong>' + esc(ex.error) + '</span>' : '') +
          '</div>' +
          '<div class="pkt-sub-label"><span>响应头（Response Headers · 已过滤敏感头）</span></div>' +
          renderKvTable(ex.responseHeaders, "本次未采集到 HTTP 响应头（可能是超时或汇总记录）") +
          '<div class="pkt-sub-label"><span>响应体（Response Body）</span><button type="button" class="mini-link-btn drawer-copy-btn" data-copy-target="res">📋 复制响应体</button></div>' +
          '<pre class="pkt-pre" data-copy-box="res">' + esc(resBodyText) + '</pre>' +
          rawExtra +
        '</div>';
    }

    function openTraceDrawer(traceId) {
      const store = window.__traceStore || {};
      const entry = store[traceId];
      if (!entry || !Array.isArray(entry.exchanges) || entry.exchanges.length === 0) return;
      activeDrawerEntry = entry;
      drawerTitleText.textContent = entry.title || "请求与响应报文详情";
      drawerBadge.className = "badge " + (entry.badgeCls || "badge-info");
      drawerBadge.textContent = entry.badge || "";
      drawerSubText.textContent = entry.summary || "";
      if (entry.exchanges.length > 1) {
        drawerTabs.classList.remove("hidden");
        drawerTabs.innerHTML = entry.exchanges.map((ex, i) => {
          const st = ex.responseStatus != null ? ("HTTP " + ex.responseStatus) : (ex.error || "-");
          const dt = ex.durationMs ? (" · " + (ex.durationMs / 1000).toFixed(1) + "s") : "";
          return '<button type="button" class="drawer-tab' + (i === 0 ? ' active' : '') + '" data-tab-idx="' + i + '">第 ' + (i + 1) + ' 次 (' + esc(st) + dt + ')</button>';
        }).join("");
      } else {
        drawerTabs.classList.add("hidden");
        drawerTabs.innerHTML = "";
      }
      renderSingleExchange(entry.exchanges[0]);
      drawerOverlay.classList.remove("hidden");
      document.body.style.overflow = "hidden";
    }

    function closeTraceDrawer() {
      drawerOverlay.classList.add("hidden");
      document.body.style.overflow = "";
    }

    drawerCloseBtn.addEventListener("click", closeTraceDrawer);
    drawerOverlay.addEventListener("click", (e) => {
      if (e.target === drawerOverlay) closeTraceDrawer();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !drawerOverlay.classList.contains("hidden")) closeTraceDrawer();
    });
    drawerTabs.addEventListener("click", (e) => {
      const tab = e.target && e.target.closest ? e.target.closest(".drawer-tab") : null;
      if (!tab || !activeDrawerEntry) return;
      const idx = Number(tab.getAttribute("data-tab-idx"));
      if (!Number.isInteger(idx) || !activeDrawerEntry.exchanges[idx]) return;
      drawerTabs.querySelectorAll(".drawer-tab").forEach((t) => t.classList.remove("active"));
      tab.classList.add("active");
      renderSingleExchange(activeDrawerEntry.exchanges[idx]);
    });
    drawerContent.addEventListener("click", async (e) => {
      const btn = e.target && e.target.closest ? e.target.closest(".drawer-copy-btn") : null;
      if (!btn) return;
      const key = btn.getAttribute("data-copy-target");
      const pre = drawerContent.querySelector('[data-copy-box="' + key + '"]');
      if (!pre) return;
      try {
        await navigator.clipboard.writeText(pre.textContent || "");
        const old = btn.textContent;
        btn.textContent = "✓ 已复制";
        setTimeout(() => { btn.textContent = old; }, 1500);
      } catch {
        alert("复制失败，请手动选中文本复制。");
      }
    });

    resultSection.addEventListener("click", async (e) => {
      const traceBtn = e.target && e.target.closest ? e.target.closest(".trace-open-btn") : null;
      if (traceBtn) {
        openTraceDrawer(traceBtn.getAttribute("data-trace-id"));
        return;
      }
      const btn = e.target && e.target.closest ? e.target.closest(".copy-curl-btn") : null;
      if (!btn) return;
      const box = btn.closest("details.repro-box");
      const pre = box ? box.querySelector(".repro-pre") : null;
      if (!pre) return;
      try {
        await navigator.clipboard.writeText(pre.textContent || "");
        const old = btn.textContent;
        btn.textContent = "✓ 已复制";
        setTimeout(() => { btn.textContent = old; }, 1600);
      } catch {
        alert("复制失败，请手动选中下方命令复制。");
      }
    });

    document.getElementById("copySummaryBtn").addEventListener("click", async () => {
      if (!lastPayload) return;
      const r = lastPayload.report;
      const lines = [
        "【中转站真伪与防掺水检测报告】" + (r.claimedModel || r.modelId),
        r.maskedApiKey ? ("密钥指纹：" + r.maskedApiKey) : null,
        document.getElementById("verdictTitle").textContent,
        "上游云厂商：" + document.getElementById("kpiUpstream").textContent,
        "统计：" + document.getElementById("kpiCounts").textContent + "（耗时 " + document.getElementById("kpiDuration").textContent + "）",
      ].filter(Boolean);
      if (lastPayload.antiDilutionSummary) lines.push("", lastPayload.antiDilutionSummary);
      try {
        await navigator.clipboard.writeText(lines.join("\\n"));
        const btn = document.getElementById("copySummaryBtn");
        btn.textContent = "✓ 已复制";
        setTimeout(() => { btn.textContent = "📋 复制精简结论"; }, 1800);
      } catch {
        alert("复制失败，请手动导出 HTML 或 JSON。");
      }
    });

    document.getElementById("exportHtmlBtn").addEventListener("click", () => {
      if (!lastPayload) return;
      const r = lastPayload.report;
      const styleText = document.querySelector("style") ? document.querySelector("style").textContent : "";
      const clone = resultSection.cloneNode(true);
      clone.querySelectorAll("#copySummaryBtn, #exportHtmlBtn, #downloadBtn").forEach((b) => b.remove());
      clone.querySelectorAll("details.evidence-box").forEach((d) => d.setAttribute("open", ""));
      const drawerHtml = drawerOverlay.outerHTML;
      const safeTraceJson = JSON.stringify(window.__traceStore || {}).replace(/</g, "\\\\u003c");
      const offlineScript = [
        "(function(){",
        "  var drawerOverlay = document.getElementById('traceDrawerOverlay');",
        "  var drawerTitleText = document.getElementById('drawerTitleText');",
        "  var drawerBadge = document.getElementById('drawerBadge');",
        "  var drawerSubText = document.getElementById('drawerSubText');",
        "  var drawerTabs = document.getElementById('drawerTabs');",
        "  var drawerContent = document.getElementById('drawerContent');",
        "  var drawerCloseBtn = document.getElementById('drawerCloseBtn');",
        "  var activeDrawerEntry = null;",
        "  try { window.__traceStore = JSON.parse(document.getElementById('traceStoreData').textContent || '{}'); } catch { window.__traceStore = {}; }",
        esc.toString(),
        prettyJson.toString(),
        renderKvTable.toString(),
        renderSingleExchange.toString(),
        openTraceDrawer.toString(),
        closeTraceDrawer.toString(),
        "  drawerCloseBtn.addEventListener('click', closeTraceDrawer);",
        "  drawerOverlay.addEventListener('click', function(e){ if (e.target === drawerOverlay) closeTraceDrawer(); });",
        "  document.addEventListener('keydown', function(e){ if (e.key === 'Escape' && !drawerOverlay.classList.contains('hidden')) closeTraceDrawer(); });",
        "  drawerTabs.addEventListener('click', function(e){ var t = e.target && e.target.closest ? e.target.closest('.drawer-tab') : null; if (!t || !activeDrawerEntry) return; var i = Number(t.getAttribute('data-tab-idx')); if (!activeDrawerEntry.exchanges[i]) return; drawerTabs.querySelectorAll('.drawer-tab').forEach(function(x){ x.classList.remove('active'); }); t.classList.add('active'); renderSingleExchange(activeDrawerEntry.exchanges[i]); });",
        "  document.addEventListener('click', function(e){ var tr = e.target && e.target.closest ? e.target.closest('.trace-open-btn') : null; if (tr) { openTraceDrawer(tr.getAttribute('data-trace-id')); return; } var cp = e.target && e.target.closest ? e.target.closest('.drawer-copy-btn') : null; if (cp) { var box = drawerContent.querySelector('[data-copy-box=' + JSON.stringify(cp.getAttribute('data-copy-target')) + ']'); if (box && navigator.clipboard) { navigator.clipboard.writeText(box.textContent || '').then(function(){ var o = cp.textContent; cp.textContent = '✓ 已复制'; setTimeout(function(){ cp.textContent = o; }, 1400); }); } return; } var cc = e.target && e.target.closest ? e.target.closest('.copy-curl-btn') : null; if (cc) { var pre = cc.closest('details.repro-box') && cc.closest('details.repro-box').querySelector('.repro-pre'); if (pre && navigator.clipboard) { navigator.clipboard.writeText(pre.textContent || '').then(function(){ var o = cc.textContent; cc.textContent = '✓ 已复制'; setTimeout(function(){ cc.textContent = o; }, 1400); }); } } });",
        "})();",
      ].join("\\n");
      const titleText = "中转站检测报告 - " + (r.claimedModel || r.modelId || "model");
      const htmlDoc = '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" /><title>' +
        esc(titleText) + '</title><style>' + styleText + '</style></head><body><div class="container">' +
        '<div class="hero-head"><h1>🔍 AI 中转站真伪与防掺水检测报告</h1><p>本报告为离线独立存证文件，已自动脱敏，不包含完整 API Key。每个检测项均可点击按钮在右侧抽屉查看完整请求/响应报文，或展开查看 curl 复测示例。</p></div>' +
        clone.innerHTML + '</div>' + drawerHtml +
        '<scr' + 'ipt id="traceStoreData" type="application/json">' + safeTraceJson + '</scr' + 'ipt>' +
        '<scr' + 'ipt>' + offlineScript + '</scr' + 'ipt>' +
        '</body></html>';
      const blob = new Blob([htmlDoc], { type: "text/html;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "probe-report-" + (r.modelId || "model").replace(/[^a-zA-Z0-9._-]/g, "_") + ".html";
      a.click();
      URL.revokeObjectURL(url);
    });

    document.getElementById("downloadBtn").addEventListener("click", () => {
      if (!lastPayload) return;
      const blob = new Blob([JSON.stringify(lastPayload.report, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "probe-report-" + (lastPayload.report.modelId || "model").replace(/[^a-zA-Z0-9._-]/g, "_") + ".json";
      a.click();
      URL.revokeObjectURL(url);
    });

    const historyDetails = document.getElementById("historyDetails");
    const historyCountBadge = document.getElementById("historyCountBadge");
    const historyBtnCount = document.getElementById("historyBtnCount");
    const historyListEl = document.getElementById("historyList");
    const historyFilterInput = document.getElementById("historyFilterInput");
    let historyItems = [];
    let activeHistoryId = null;

    function renderHistoryList() {
      const q = (historyFilterInput.value || "").trim().toLowerCase();
      const filtered = q
        ? historyItems.filter((it) =>
            String(it.claimedModel || it.modelId || "").toLowerCase().includes(q) ||
            String(it.baseUrl || "").toLowerCase().includes(q) ||
            String(it.protocolLabel || "").toLowerCase().includes(q)
          )
        : historyItems;

      historyCountBadge.textContent = String(historyItems.length);
      historyBtnCount.textContent = String(historyItems.length);

      if (filtered.length === 0) {
        historyListEl.innerHTML = '<div class="history-empty">' + (historyItems.length === 0 ? "暂无历史检测记录，完成一次检测后会自动保存在本地。" : "没有匹配当前关键词的历史记录。") + '</div>';
        return;
      }

      const famTagMap = { gemini: "Gemini", openai: "GPT/OpenAI", claude: "Claude", generic: "通用" };
      historyListEl.innerHTML = filtered.map((it) => {
        const isActive = activeHistoryId && activeHistoryId === it.id;
        let vCls = "badge-ok", vTxt = "✅ 纯净";
        if (it.verdict === "diluted") { vCls = "badge-err"; vTxt = "🚨 疑似掺水"; }
        else if (it.protocolTranslated) { vCls = "badge-warn"; vTxt = "⚠️ 协议转译"; }
        else if (it.verdict === "suspicious") { vCls = "badge-warn"; vTxt = "⚠️ 有警告"; }
        const timeStr = it.createdAt ? new Date(it.createdAt).toLocaleString() : "-";
        const famTag = famTagMap[it.modelFamily] || it.modelFamily || "通用";
        const protoPill = it.protocolLabel ? ('<span class="badge badge-info">' + esc(it.protocolLabel) + '</span>') : "";
        return '<div class="history-item' + (isActive ? ' active' : '') + '" data-history-id="' + esc(it.id) + '">' +
          '<div class="history-main">' +
            '<div class="history-title-row">' +
              '<span class="badge ' + vCls + '">' + vTxt + '</span>' +
              '<strong class="history-model">' + esc(it.claimedModel || it.modelId) + '</strong>' +
              '<span class="badge badge-info">' + esc(famTag) + '</span>' +
              protoPill +
            '</div>' +
            '<div class="history-meta">' +
              '<span>🌐 ' + esc(it.baseUrl) + '</span>' +
              (it.maskedApiKey ? ('<span>🔑 ' + esc(it.maskedApiKey) + '</span>') : '') +
              '<span>🕒 ' + esc(timeStr) + '</span>' +
              '<span>📊 ' + it.passCnt + ' 通过 · ' + it.warnCnt + ' 警告 · ' + it.failCnt + ' 失败' + (it.durationMs ? (' · ' + fmtDur(it.durationMs)) : '') + '</span>' +
            '</div>' +
          '</div>' +
          '<div class="history-actions">' +
            '<button type="button" class="btn btn-secondary btn-sm history-view-btn" data-id="' + esc(it.id) + '">👁️ 查看报告</button>' +
            '<button type="button" class="mini-link-btn history-del-btn" data-id="' + esc(it.id) + '" style="color:#f87171;">删除</button>' +
          '</div>' +
        '</div>';
      }).join("");
    }

    async function loadHistory(highlightId) {
      if (highlightId) activeHistoryId = highlightId;
      try {
        const res = await fetch("/api/history");
        const data = await res.json();
        historyItems = Array.isArray(data.items) ? data.items : [];
        renderHistoryList();
      } catch {
        historyListEl.innerHTML = '<div class="history-empty">加载历史记录失败。</div>';
      }
    }

    historyFilterInput.addEventListener("input", renderHistoryList);
    document.getElementById("refreshHistoryBtn").addEventListener("click", () => loadHistory());
    document.getElementById("openHistoryBtn").addEventListener("click", () => {
      historyDetails.open = true;
      historyDetails.scrollIntoView({ behavior: "smooth", block: "start" });
      loadHistory();
    });
    document.getElementById("clearHistoryBtn").addEventListener("click", async () => {
      if (historyItems.length === 0) return;
      if (!confirm("确定要清空全部 " + historyItems.length + " 条本地历史检测记录吗？")) return;
      try {
        await fetch("/api/history", { method: "DELETE" });
        activeHistoryId = null;
        await loadHistory();
      } catch {
        alert("清空历史记录失败。");
      }
    });

    historyListEl.addEventListener("click", async (e) => {
      const viewBtn = e.target && e.target.closest ? e.target.closest(".history-view-btn") : null;
      if (viewBtn) {
        const id = viewBtn.getAttribute("data-id");
        if (!id) return;
        const oldText = viewBtn.textContent;
        viewBtn.textContent = "加载中...";
        viewBtn.disabled = true;
        try {
          const res = await fetch("/api/history/" + encodeURIComponent(id));
          if (!res.ok) throw new Error("记录不存在或已被删除");
          const record = await res.json();
          activeHistoryId = id;
          renderHistoryList();
          renderResult(record.payload);
          resultSection.scrollIntoView({ behavior: "smooth", block: "start" });
        } catch (err) {
          alert("打开历史报告失败：" + (err.message || err));
        } finally {
          viewBtn.textContent = oldText;
          viewBtn.disabled = false;
        }
        return;
      }
      const delBtn = e.target && e.target.closest ? e.target.closest(".history-del-btn") : null;
      if (delBtn) {
        const id = delBtn.getAttribute("data-id");
        if (!id || !confirm("确定删除这条历史记录？")) return;
        try {
          await fetch("/api/history/" + encodeURIComponent(id), { method: "DELETE" });
          if (activeHistoryId === id) activeHistoryId = null;
          await loadHistory();
        } catch {
          alert("删除失败。");
        }
      }
    });

    loadCatalog();
    loadHistory();
  </script>
</body>
</html>`;
}

const MAX_HISTORY_RECORDS = 50;
const HISTORY_ID_RE = /^[a-zA-Z0-9_-]{4,64}$/;

interface SavedProbePayload {
  report: RunReport;
  identitySummary: string | null;
  upstreamSummary: string | null;
  upstreamLabel: string | null;
  antiDilutionSummary: string | null;
  antiDilutionLabel: string | null;
}

function buildHistorySummary(id: string, payload: SavedProbePayload): HistorySummary {
  const r = payload.report;
  const ad = r.antiDilution;
  const pa = ad?.protocolAnalysis;
  const startedMs = r.startedAt ? new Date(r.startedAt).getTime() : 0;
  const completedMs = r.completedAt ? new Date(r.completedAt).getTime() : Date.now();
  const durationMs = startedMs && completedMs >= startedMs ? completedMs - startedMs : 0;

  let passCnt = 0;
  let warnCnt = 0;
  let failCnt = 0;
  if (ad && Array.isArray(ad.checks)) {
    passCnt = ad.passedCount;
    warnCnt = ad.warningCount;
    failCnt = ad.failedCount;
  } else if (Array.isArray(r.results)) {
    for (const item of r.results) {
      if (item.passed === true) passCnt++;
      else if (item.passed === "warning") warnCnt++;
      else if (item.passed === false || item.status === "error") failCnt++;
    }
  }

  return {
    id,
    createdAt: r.completedAt || new Date().toISOString(),
    modelId: r.modelId,
    claimedModel: r.claimedModel || r.modelId,
    modelFamily: ad?.modelFamily ?? detectModelFamily(r.claimedModel || r.modelId),
    baseUrl: r.baseUrl,
    maskedApiKey: r.maskedApiKey,
    verdict: ad?.verdict ?? (failCnt > 0 ? "diluted" : warnCnt > 0 ? "suspicious" : "clean"),
    protocolTranslated: Boolean(ad?.protocolTranslated),
    protocolLabel: pa && pa.direction !== "none" ? pa.label : undefined,
    upstreamLabel: payload.upstreamLabel ?? undefined,
    passCnt,
    warnCnt,
    failCnt,
    durationMs,
  };
}

function createHistoryStore(historyDir: string | null) {
  const mem = new Map<string, HistoryRecord>();

  const ensureDir = () => {
    if (historyDir) fs.mkdirSync(historyDir, { recursive: true });
  };

  const pruneDisk = () => {
    if (!historyDir) return;
    try {
      const files = fs.readdirSync(historyDir).filter((f) => f.endsWith(".json")).sort();
      if (files.length > MAX_HISTORY_RECORDS) {
        const toDelete = files.slice(0, files.length - MAX_HISTORY_RECORDS);
        for (const f of toDelete) {
          try { fs.unlinkSync(path.join(historyDir, f)); } catch { /* ignore */ }
        }
      }
    } catch { /* ignore */ }
  };

  return {
    save(payload: SavedProbePayload): HistorySummary {
      const id = `${Date.now()}-${crypto.randomBytes(3).toString("hex")}`;
      const summary = buildHistorySummary(id, payload);
      const record: HistoryRecord = { summary, payload };
      if (!historyDir) {
        mem.set(id, record);
        if (mem.size > MAX_HISTORY_RECORDS) {
          const oldestKey = mem.keys().next().value;
          if (oldestKey) mem.delete(oldestKey);
        }
        return summary;
      }
      try {
        ensureDir();
        fs.writeFileSync(path.join(historyDir, `${id}.json`), JSON.stringify(record), "utf-8");
        pruneDisk();
      } catch {
        // Fallback to memory if disk is read-only
        mem.set(id, record);
      }
      return summary;
    },

    list(): HistorySummary[] {
      if (!historyDir) {
        return Array.from(mem.values())
          .map((r) => r.summary)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      }
      const items: HistorySummary[] = [];
      try {
        if (!fs.existsSync(historyDir)) return [];
        const files = fs.readdirSync(historyDir).filter((f) => f.endsWith(".json"));
        for (const f of files) {
          try {
            const raw = fs.readFileSync(path.join(historyDir, f), "utf-8");
            const parsed = JSON.parse(raw) as Partial<HistoryRecord>;
            if (parsed && parsed.summary && typeof parsed.summary.id === "string") {
              items.push(parsed.summary);
            }
          } catch { /* ignore corrupted file */ }
        }
      } catch { /* ignore */ }
      return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },

    get(id: string): HistoryRecord | null {
      if (!HISTORY_ID_RE.test(id)) return null;
      if (!historyDir) return mem.get(id) ?? null;
      const fp = path.join(historyDir, `${id}.json`);
      try {
        if (!fs.existsSync(fp)) return null;
        return JSON.parse(fs.readFileSync(fp, "utf-8")) as HistoryRecord;
      } catch {
        return null;
      }
    },

    remove(id: string): boolean {
      if (!HISTORY_ID_RE.test(id)) return false;
      if (!historyDir) return mem.delete(id);
      const fp = path.join(historyDir, `${id}.json`);
      try {
        if (!fs.existsSync(fp)) return false;
        fs.unlinkSync(fp);
        return true;
      } catch {
        return false;
      }
    },

    clear(): void {
      mem.clear();
      if (!historyDir) return;
      try {
        if (!fs.existsSync(historyDir)) return;
        for (const f of fs.readdirSync(historyDir)) {
          if (f.endsWith(".json")) {
            try { fs.unlinkSync(path.join(historyDir, f)); } catch { /* ignore */ }
          }
        }
      } catch { /* ignore */ }
    },
  };
}

export function createWebServer(options: WebServerOptions = {}): http.Server {
  const runner = options.runner ?? runProbes;
  const preflightChecker = options.preflightChecker ?? checkConnectivity;
  const resolvedHistoryDir =
    options.historyDir === null
      ? null
      : (options.historyDir ?? process.env.PROBE_HISTORY_DIR ?? path.join(process.cwd(), ".probe-history"));
  const historyStore = createHistoryStore(resolvedHistoryDir);

  return http.createServer(async (req, res) => {
    const method = req.method ?? "GET";
    const urlPath = (req.url ?? "/").split("?")[0] ?? "/";

    if (method === "GET" && urlPath === "/api/health") {
      sendJson(res, 200, { status: "ok", version: "0.16.0" });
      return;
    }

    if (method === "GET" && urlPath === "/api/probes") {
      sendJson(res, 200, buildProbeCatalog());
      return;
    }

    if (method === "GET" && urlPath === "/api/history") {
      sendJson(res, 200, { items: historyStore.list() });
      return;
    }

    if (method === "DELETE" && urlPath === "/api/history") {
      historyStore.clear();
      sendJson(res, 200, { ok: true });
      return;
    }

    if (urlPath.startsWith("/api/history/")) {
      const id = decodeURIComponent(urlPath.slice("/api/history/".length));
      if (!HISTORY_ID_RE.test(id)) {
        sendJson(res, 400, { error: "无效的历史记录 ID" });
        return;
      }
      if (method === "GET") {
        const record = historyStore.get(id);
        if (!record) {
          sendJson(res, 404, { error: "历史记录不存在或已被删除" });
          return;
        }
        sendJson(res, 200, record);
        return;
      }
      if (method === "DELETE") {
        const removed = historyStore.remove(id);
        if (!removed) {
          sendJson(res, 404, { error: "历史记录不存在" });
          return;
        }
        sendJson(res, 200, { ok: true });
        return;
      }
    }

    if (method === "GET" && (urlPath === "/" || urlPath === "/index.html")) {
      const html = renderDashboardHtml();
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(html);
      return;
    }

    if (method === "POST" && urlPath === "/api/preflight") {
      try {
        const body = await readJsonBody(req);
        const { error, runOpts } = validateProbeRequest(body);
        if (error || !runOpts) {
          sendJson(res, 400, { error: error ?? "Invalid request" });
          return;
        }
        const preflight = await preflightChecker(runOpts);
        sendJson(res, 200, preflight);
      } catch (err) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
      }
      return;
    }

    if (method === "POST" && urlPath === "/api/probe") {
      try {
        const body = await readJsonBody(req);
        const { error, runOpts } = validateProbeRequest(body);
        if (error || !runOpts) {
          sendJson(res, 400, { error: error ?? "Invalid request" });
          return;
        }
        const rawReport = await runner(runOpts);
        const report = localizeReport(rawReport);
        const donePayload: SavedProbePayload = {
          report,
          identitySummary: report.identitySignals ? describeIdentitySignals(report.identitySignals) : null,
          upstreamSummary: report.upstreamSource ? describeUpstreamSource(report.upstreamSource) : null,
          upstreamLabel: report.upstreamSource ? formatUpstreamProviderLabel(report.upstreamSource.provider) : null,
          antiDilutionSummary: report.antiDilution ? describeAntiDilution(report.antiDilution) : null,
          antiDilutionLabel: report.antiDilution ? formatAntiDilutionVerdictLabel(report.antiDilution.verdict) : null,
        };
        const saved = historyStore.save(donePayload);
        sendJson(res, 200, { ...donePayload, historyId: saved.id });
      } catch (err) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
      }
      return;
    }

    if (method === "POST" && urlPath === "/api/probe/stream") {
      try {
        const body = await readJsonBody(req);
        const { error, runOpts } = validateProbeRequest(body);
        if (error || !runOpts) {
          sendJson(res, 400, { error: error ?? "Invalid request" });
          return;
        }

        res.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-store",
          Connection: "keep-alive",
        });

        const ac = new AbortController();
        req.on("close", () => {
          if (!res.writableEnded) ac.abort();
        });

        const sendEvent = (payload: unknown) => {
          if (!res.writableEnded && !ac.signal.aborted) {
            res.write(`data: ${JSON.stringify(payload)}\n\n`);
          }
        };

        const preflight = await preflightChecker(runOpts);
        if (ac.signal.aborted) {
          if (!res.writableEnded) res.end();
          return;
        }
        if (!preflight.ok) {
          sendEvent({ type: "preflight_failed", preflight });
          res.end();
          return;
        }
        sendEvent({ type: "preflight", preflight });

        try {
          const rawReport = await runner({
            ...runOpts,
            signal: ac.signal,
            onProgress: (result: ProbeResult, index: number, total: number) => {
              sendEvent({ type: "progress", index, total, result: localizeProbeResult(result) });
            },
            onStageProgress: (stage: string, detail: string) => {
              sendEvent({ type: "stage", stage, detail: toZhCN(detail) });
            },
          });
          if (!ac.signal.aborted) {
            const report = localizeReport(rawReport);
            const donePayload: SavedProbePayload = {
              report,
              identitySummary: report.identitySignals ? describeIdentitySignals(report.identitySignals) : null,
              upstreamSummary: report.upstreamSource ? describeUpstreamSource(report.upstreamSource) : null,
              upstreamLabel: report.upstreamSource ? formatUpstreamProviderLabel(report.upstreamSource.provider) : null,
              antiDilutionSummary: report.antiDilution ? describeAntiDilution(report.antiDilution) : null,
              antiDilutionLabel: report.antiDilution ? formatAntiDilutionVerdictLabel(report.antiDilution.verdict) : null,
            };
            const saved = historyStore.save(donePayload);
            sendEvent({
              type: "done",
              historyId: saved.id,
              ...donePayload,
            });
          }
        } catch (runErr) {
          if (!ac.signal.aborted) {
            sendEvent({ type: "error", error: runErr instanceof Error ? runErr.message : String(runErr) });
          }
        } finally {
          if (!res.writableEnded) res.end();
        }
      } catch (err) {
        sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
      }
      return;
    }

    sendJson(res, 404, { error: "Not found" });
  });
}

export function startWebServer(options: WebServerOptions = {}): Promise<{ server: http.Server; host: string; port: number }> {
  const host = options.host ?? "127.0.0.1";
  const port = options.port ?? 3000;
  const server = createWebServer(options);

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      const addr = server.address();
      const boundPort = typeof addr === "object" && addr ? addr.port : port;
      resolve({ server, host, port: boundPort });
    });
  });
}
