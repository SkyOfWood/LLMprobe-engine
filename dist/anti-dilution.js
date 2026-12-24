"use strict";
// src/anti-dilution.ts — Relay anti-dilution, credibility-tiered evidence & audit suite (v0.16.0).
//
// Targets 11 real-world proxy/relay dilution & spoofing tactics with Veridrop-inspired
// evidence tiering (cryptographic / protocol / behavioral), critical verdict capping,
// and structured expected-vs-observed raw evidence for auditability:
//   1. multi_sample_drift            — Probabilistic mixing (e.g. 70% genuine + 30% cheap pool)
//   2. concurrency_fallback          — Genuine on single request, downgraded pool under burst concurrency
//   3. reasoning_step_up             — Stripped or locked thinkingLevel / reasoning_effort parameters
//   4. context_threshold_routing     — 3-tier middle-needle check (16K / 64K / 128K) for silent truncation/routing
//   5. thinking_starvation           — Reasoning tokens exhausting max_tokens with missing reasoning_content split
//   6. tool_schema_downgrade         — Stripped tools / strict json_schema or routed to weaker model
//   7. temperature_param_tampering   — Out-of-range temperature=12 silently clamped or dropped by relay
//   8. cross_source_signature_replay — Tamper rejection + cross-source thoughtSignature replay (AI Studio vs Vertex AI)
//   9. fake_streaming_cadence        — Detects buffered single-shot fake streaming & synthetic fixed-size chunk pacing
//  10. prompt_caching_passthrough    — Detects hidden upstream prompt caching markup & multi-pool routing cache misses
//  11. usage_cross_provider_leak     — Zero-cost passive scan for cross-provider usage fields (e.g. Claude fields on OpenAI/Gemini)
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
exports.detectModelFamily = detectModelFamily;
exports.buildAntiDilutionRepro = buildAntiDilutionRepro;
exports.runAntiDilutionSuite = runAntiDilutionSuite;
exports.formatAntiDilutionVerdictLabel = formatAntiDilutionVerdictLabel;
exports.describeAntiDilution = describeAntiDilution;
const crypto = __importStar(require("crypto"));
const transport_js_1 = require("./identity-signals/transport.js");
function detectModelFamily(modelId) {
    const s = (modelId || "").toLowerCase();
    if (/(^|[/:_-])gemini\b|gemini-\d/.test(s))
        return "gemini";
    if (/(^|[/:_-])claude\b|claude-/.test(s))
        return "claude";
    if (/(^|[/:_-])(gpt-|o1|o3|o4|chatgpt)/.test(s))
        return "openai";
    return "generic";
}
function asObj(v) {
    return v && typeof v === "object" && !Array.isArray(v) ? v : null;
}
function numOrNull(v) {
    return typeof v === "number" && Number.isFinite(v) ? v : null;
}
function strOrNull(v) {
    return typeof v === "string" && v.length > 0 ? v : null;
}
function safeSnippet(call) {
    if (!call)
        return undefined;
    if (typeof call.rawBody === "string" && call.rawBody.trim()) {
        return call.rawBody.trim().slice(0, 320);
    }
    if (call.json !== null && call.json !== undefined) {
        try {
            return JSON.stringify(call.json).slice(0, 320);
        }
        catch {
            return undefined;
        }
    }
    return call.error ? String(call.error) : undefined;
}
function parseOpenAiReply(call) {
    const j = asObj(call.json);
    const choices = Array.isArray(j?.choices) ? j.choices : [];
    const first = asObj(choices[0]);
    const msg = asObj(first?.message);
    const usage = asObj(j?.usage);
    const compDetails = asObj(usage?.completion_tokens_details);
    const promptDetails = asObj(usage?.prompt_tokens_details);
    const rawToolCalls = Array.isArray(msg?.tool_calls) ? msg.tool_calls : [];
    const toolCalls = [];
    for (const tc of rawToolCalls) {
        const tcObj = asObj(tc);
        const fn = asObj(tcObj?.function);
        const name = strOrNull(fn?.name);
        if (name) {
            toolCalls.push({
                name,
                arguments: typeof fn?.arguments === "string" ? fn.arguments : JSON.stringify(fn?.arguments ?? {}),
            });
        }
    }
    const cachedTokens = numOrNull(promptDetails?.cached_tokens) ??
        numOrNull(usage?.cached_tokens) ??
        numOrNull(usage?.cache_read_input_tokens);
    const rawReasoningDetails = Array.isArray(msg?.reasoning_details) ? msg.reasoning_details : [];
    let hasEncryptedReasoning = false;
    let reasoningFormat = null;
    for (const rd of rawReasoningDetails) {
        const rdObj = asObj(rd);
        if (!rdObj)
            continue;
        if (rdObj.type === "reasoning.encrypted" || typeof rdObj.data === "string" || typeof rdObj.signature === "string") {
            hasEncryptedReasoning = true;
        }
        const fmt = strOrNull(rdObj.format);
        if (fmt && !reasoningFormat)
            reasoningFormat = fmt;
    }
    return {
        content: typeof msg?.content === "string" ? msg.content : "",
        reasoning: typeof msg?.reasoning_content === "string"
            ? msg.reasoning_content
            : typeof msg?.reasoning === "string"
                ? msg.reasoning
                : "",
        hasEncryptedReasoning,
        reasoningFormat,
        finishReason: strOrNull(first?.finish_reason),
        model: strOrNull(j?.model),
        systemFingerprint: strOrNull(j?.system_fingerprint),
        promptTokens: numOrNull(usage?.prompt_tokens),
        completionTokens: numOrNull(usage?.completion_tokens),
        reasoningTokens: numOrNull(compDetails?.reasoning_tokens),
        cachedTokens,
        toolCalls,
    };
}
function parseGeminiReply(call) {
    const j = asObj(call.json);
    const candidates = Array.isArray(j?.candidates) ? j.candidates : [];
    const first = asObj(candidates[0]);
    const content = asObj(first?.content);
    const parts = Array.isArray(content?.parts) ? content.parts : [];
    let text = "";
    let thoughtText = "";
    let thoughtSignature = null;
    for (const part of parts) {
        const p = asObj(part);
        if (!p)
            continue;
        const sig = strOrNull(p.thoughtSignature);
        if (sig && !thoughtSignature)
            thoughtSignature = sig;
        if (p.thought === true) {
            if (typeof p.text === "string")
                thoughtText += p.text;
        }
        else if (typeof p.text === "string") {
            text += p.text;
        }
    }
    const um = asObj(j?.usageMetadata);
    const bu = asObj(um?.billing_usage);
    const translatedFromOpenAi = Boolean(bu && (bu.source === "oai_chat" || bu.semantic === "openai"));
    const oaiU = asObj(bu?.openai_usage);
    const oaiCompDetails = asObj(oaiU?.completion_tokens_details);
    const fallbackReasoningTokens = numOrNull(oaiCompDetails?.reasoning_tokens);
    return {
        text,
        thoughtText,
        thoughtSignature,
        modelVersion: strOrNull(j?.modelVersion),
        finishReason: strOrNull(first?.finishReason),
        promptTokens: numOrNull(um?.promptTokenCount),
        candidatesTokens: numOrNull(um?.candidatesTokenCount),
        thoughtsTokens: numOrNull(um?.thoughtsTokenCount),
        cachedTokens: numOrNull(um?.cachedContentTokenCount),
        translatedFromOpenAi,
        fallbackReasoningTokens,
    };
}
function median(nums) {
    if (nums.length === 0)
        return 0;
    const sorted = [...nums].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}
// ── 1. Multi-sample probabilistic drift detection ────────────────────────────
async function runMultiSampleDrift(modelId, samples, timeoutMs, sendOpenai, sendGemini) {
    const t0 = Date.now();
    const prompt = "Compute (17 * 23) + (19 * 11) - 100. Reply with ONLY the final integer, nothing else.";
    const expected = "500";
    const count = Math.max(3, Math.min(10, samples));
    const durations = [];
    const models = new Set();
    const fingerprints = new Set();
    const answers = [];
    let sigPresent = 0;
    let sigMissing = 0;
    let okCount = 0;
    let lastCall = null;
    const useGemini = Boolean(sendGemini);
    for (let i = 0; i < count; i++) {
        if (useGemini && sendGemini) {
            const call = await sendGemini({
                contents: [{ role: "user", parts: [{ text: prompt }] }],
                generationConfig: {
                    temperature: 0,
                    maxOutputTokens: 512,
                    thinkingConfig: { thinkingLevel: "LOW", includeThoughts: true },
                },
            }, timeoutMs);
            lastCall = call;
            if (call.durationMs != null)
                durations.push(call.durationMs);
            if (!call.ok)
                continue;
            okCount++;
            const parsed = parseGeminiReply(call);
            if (parsed.modelVersion)
                models.add(parsed.modelVersion);
            if (parsed.thoughtSignature)
                sigPresent++;
            else
                sigMissing++;
            answers.push(parsed.text.trim());
        }
        else {
            const call = await sendOpenai({
                model: modelId,
                messages: [{ role: "user", content: prompt }],
                temperature: 0,
                max_tokens: 512,
                stream: false,
            }, timeoutMs);
            lastCall = call;
            if (call.durationMs != null)
                durations.push(call.durationMs);
            if (!call.ok)
                continue;
            okCount++;
            const parsed = parseOpenAiReply(call);
            if (parsed.model)
                models.add(parsed.model);
            if (parsed.systemFingerprint)
                fingerprints.add(parsed.systemFingerprint);
            answers.push(parsed.content.trim());
        }
    }
    const durationMs = Date.now() - t0;
    if (okCount < 2) {
        return {
            id: "multi_sample_drift",
            label: "多样本概率性掺水检测",
            protocol: useGemini ? "gemini" : "openai",
            evidenceTier: "behavioral",
            severity: "major",
            verdict: "fail",
            summary: `${count} 次采样中仅 ${okCount} 次成功，无法确认通道稳定性。`,
            durationMs,
            evidence: {
                requestSummary: `连续发送 ${count} 次 temperature=0 相同确定性算术题`,
                expected: `${count} 次全部成功，返回单一模型版本且签名/答案完全一致`,
                observed: `仅 ${okCount}/${count} 次返回 HTTP 200`,
                httpStatus: lastCall?.status ?? null,
                rawSnippet: safeSnippet(lastCall),
            },
            metrics: { count, okCount },
        };
    }
    const correctCount = answers.filter((a) => a.includes(expected)).length;
    const medMs = median(durations);
    const maxMs = durations.length > 0 ? Math.max(...durations) : 0;
    const minMs = durations.length > 0 ? Math.min(...durations) : 0;
    const latencySpreadRatio = medMs > 0 ? Number((maxMs / medMs).toFixed(2)) : 1;
    const mixedModels = models.size > 1;
    const mixedSignatures = useGemini && sigPresent > 0 && sigMissing > 0;
    const mixedAnswers = correctCount > 0 && correctCount < okCount;
    const bimodalLatency = durations.length >= 4 && medMs >= 300 && maxMs / Math.max(1, minMs) >= 4.0 && latencySpreadRatio >= 2.5;
    let verdict = "pass";
    const issues = [];
    if (mixedModels) {
        verdict = "fail";
        issues.push(`返回了多个不同模型版本（${Array.from(models).join(" / ")}），疑似多池混用`);
    }
    if (mixedSignatures) {
        verdict = "fail";
        issues.push(`thoughtSignature 出现不一致（有签名 ${sigPresent}/${okCount}，无签名 ${sigMissing}/${okCount}），疑似概率性掺水`);
    }
    if (mixedAnswers) {
        verdict = "fail";
        issues.push(`同一确定性算术题答案不稳定（正确 ${correctCount}/${okCount}），疑似混入低能模型`);
    }
    if (verdict === "pass" && (fingerprints.size > 2 || bimodalLatency)) {
        verdict = "warning";
        if (fingerprints.size > 2)
            issues.push(`system_fingerprint 出现 ${fingerprints.size} 种变化`);
        if (bimodalLatency)
            issues.push(`响应延迟呈明显双峰波动（${minMs}ms–${maxMs}ms，中位 ${Math.round(medMs)}ms）`);
    }
    const summary = issues.length > 0
        ? issues.join("；")
        : `${okCount}/${count} 次低温度采样完全一致（正确 ${correctCount}/${okCount}，中位耗时 ${Math.round(medMs)}ms${useGemini ? `，签名 ${sigPresent}/${okCount}` : ""}），未发现概率性混池。`;
    return {
        id: "multi_sample_drift",
        label: "多样本概率性掺水检测",
        protocol: useGemini ? "gemini" : "openai",
        evidenceTier: mixedModels || mixedSignatures ? "protocol" : "behavioral",
        severity: mixedModels || mixedSignatures ? "critical" : "major",
        verdict,
        summary,
        durationMs,
        evidence: {
            requestSummary: `连续 ${count} 次 temperature=0 采样（预期答案 ${expected}）`,
            expected: `单一模型版本、答案全对${useGemini ? "、全部携带 thoughtSignature" : ""}、延迟分布平稳`,
            observed: `成功 ${okCount}/${count}，正确 ${correctCount}/${okCount}，模型集合=[${Array.from(models).join(", ") || "未返回"}]${useGemini ? `，签名 ${sigPresent}/${okCount}` : ""}，耗时 ${minMs}ms–${maxMs}ms`,
            httpStatus: lastCall?.status ?? null,
        },
        metrics: {
            samples: count,
            okCount,
            correctCount,
            models: Array.from(models),
            fingerprints: Array.from(fingerprints),
            sigPresent: useGemini ? sigPresent : undefined,
            sigMissing: useGemini ? sigMissing : undefined,
            minMs,
            medianMs: Math.round(medMs),
            maxMs,
            latencySpreadRatio,
        },
    };
}
// ── 2. Concurrency overflow / fallback pool detection ────────────────────────
async function runConcurrencyFallback(modelId, burstSize, timeoutMs, sendOpenai, sendGemini) {
    const t0 = Date.now();
    const n = Math.max(3, Math.min(8, burstSize));
    const useGemini = Boolean(sendGemini);
    const tasks = Array.from({ length: n }, (_, idx) => {
        const a = 13 + idx * 2;
        const b = 17 + idx;
        const expected = String(a * b);
        const prompt = `Calculate ${a} * ${b}. Output ONLY the integer.`;
        return (async () => {
            if (useGemini && sendGemini) {
                const call = await sendGemini({
                    contents: [{ role: "user", parts: [{ text: prompt }] }],
                    generationConfig: {
                        temperature: 0,
                        maxOutputTokens: 512,
                        thinkingConfig: { thinkingLevel: "LOW", includeThoughts: true },
                    },
                }, timeoutMs);
                const parsed = call.ok ? parseGeminiReply(call) : null;
                return {
                    ok: call.ok,
                    status: call.status,
                    durationMs: call.durationMs ?? 0,
                    model: parsed?.modelVersion ?? null,
                    hasSignature: Boolean(parsed?.thoughtSignature),
                    answerOk: Boolean(parsed && parsed.text.includes(expected)),
                };
            }
            const call = await sendOpenai({
                model: modelId,
                messages: [{ role: "user", content: prompt }],
                temperature: 0,
                max_tokens: 512,
                stream: false,
            }, timeoutMs);
            const parsed = call.ok ? parseOpenAiReply(call) : null;
            return {
                ok: call.ok,
                status: call.status,
                durationMs: call.durationMs ?? 0,
                model: parsed?.model ?? null,
                hasSignature: false,
                answerOk: Boolean(parsed && parsed.content.includes(expected)),
            };
        })();
    });
    const settled = await Promise.all(tasks);
    const durationMs = Date.now() - t0;
    const okItems = settled.filter((s) => s.ok);
    const models = new Set(okItems.map((s) => s.model).filter((m) => Boolean(m)));
    const sigCount = okItems.filter((s) => s.hasSignature).length;
    const answerOkCount = okItems.filter((s) => s.answerOk).length;
    const rateLimited = settled.filter((s) => s.status === 429).length;
    let verdict = "pass";
    const issues = [];
    const hardSplit = models.size > 1 || (useGemini && sigCount > 0 && sigCount < okItems.length);
    if (okItems.length === 0) {
        verdict = "fail";
        issues.push(`${n} 路并发全部失败`);
    }
    else {
        if (models.size > 1) {
            verdict = "fail";
            issues.push(`并发突发时返回了不同模型版本（${Array.from(models).join(" / ")}），命中并发降级池`);
        }
        if (useGemini && sigCount > 0 && sigCount < okItems.length) {
            verdict = "fail";
            issues.push(`并发请求中仅 ${sigCount}/${okItems.length} 带有 thoughtSignature，溢出请求疑似路由到非原生/降级通道`);
        }
        if (answerOkCount < okItems.length) {
            verdict = verdict === "fail" ? "fail" : "warning";
            issues.push(`并发正确率 ${answerOkCount}/${okItems.length}`);
        }
        if (rateLimited > 0 && verdict === "pass") {
            verdict = "warning";
            issues.push(`触发 ${rateLimited} 次 HTTP 429 限流`);
        }
    }
    const summary = issues.length > 0
        ? issues.join("；")
        : `${n} 路并发全部通过（成功 ${okItems.length}/${n}，答案正确 ${answerOkCount}/${okItems.length}${useGemini ? `，原生签名 ${sigCount}/${okItems.length}` : ""}），未发现并发溢出降级。`;
    return {
        id: "concurrency_fallback",
        label: "并发溢出降级池探测",
        protocol: useGemini ? "gemini" : "openai",
        evidenceTier: useGemini ? "cryptographic" : "protocol",
        severity: hardSplit ? "critical" : "major",
        verdict,
        summary,
        durationMs,
        evidence: {
            requestSummary: `同时并发发送 ${n} 路独立算术推理请求`,
            expected: `${n} 路均命中同一上游通道${useGemini ? "且全部返回有效 thoughtSignature" : ""}`,
            observed: `成功 ${okItems.length}/${n}，模型集合=[${Array.from(models).join(", ") || "未返回"}]${useGemini ? `，携带签名 ${sigCount}/${okItems.length}` : ""}，429限流 ${rateLimited} 次`,
        },
        metrics: {
            burstSize: n,
            okCount: okItems.length,
            answerOkCount,
            rateLimited,
            models: Array.from(models),
            sigCount: useGemini ? sigCount : undefined,
        },
    };
}
// ── 3. Reasoning depth step-up / parameter-stripping detection ───────────────
async function runReasoningStepUp(modelId, modelFamily, timeoutMs, sendOpenai, sendGemini) {
    const t0 = Date.now();
    const puzzle = "How many 4-digit integers between 1000 and 9999 have strictly increasing digits AND are divisible by 3? Show only the final integer answer.";
    if (sendGemini && modelFamily === "gemini") {
        const levels = ["LOW", "HIGH", "XHIGH"];
        const observations = await Promise.all(levels.map(async (level) => {
            const call = await sendGemini({
                contents: [{ role: "user", parts: [{ text: puzzle }] }],
                generationConfig: {
                    temperature: 0,
                    maxOutputTokens: 4096,
                    thinkingConfig: { thinkingLevel: level, includeThoughts: true },
                },
            }, timeoutMs);
            const parsed = call.ok ? parseGeminiReply(call) : null;
            return {
                level,
                ok: call.ok,
                status: call.status,
                thoughtsTokens: parsed?.thoughtsTokens ?? null,
                fallbackReasoningTokens: parsed?.fallbackReasoningTokens ?? null,
                translatedFromOpenAi: Boolean(parsed?.translatedFromOpenAi),
                durationMs: call.durationMs ?? 0,
            };
        }));
        const durationMs = Date.now() - t0;
        const low = observations.find((o) => o.level === "LOW");
        const high = observations.find((o) => o.level === "HIGH");
        const xhigh = observations.find((o) => o.level === "XHIGH");
        const obsLine = observations
            .map((o) => `${o.level}:HTTP${o.status ?? "超时"}(${o.thoughtsTokens ?? 0}tok${o.fallbackReasoningTokens ? `/oai_r=${o.fallbackReasoningTokens}` : ""}/${o.durationMs}ms)`)
            .join(" | ");
        if (!low?.ok || !high?.ok) {
            return {
                id: "reasoning_step_up",
                label: "推理档位单调性（防参数剥离）",
                protocol: "gemini",
                evidenceTier: "behavioral",
                severity: "major",
                verdict: "warning",
                summary: `LOW 或 HIGH 档位请求未成功（LOW:${low?.status ?? "超时"}, HIGH:${high?.status ?? "超时"}），无法完成梯度比对。`,
                durationMs,
                evidence: {
                    requestSummary: "同一组合数学题依次以 thinkingLevel=LOW / HIGH / XHIGH 请求",
                    expected: "各档位正常返回且 HIGH/XHIGH 的 thoughtsTokenCount 显著高于 LOW",
                    observed: obsLine,
                },
                metrics: { observations },
            };
        }
        const top = xhigh?.ok ? xhigh : high;
        const lowTok = low.thoughtsTokens ?? 0;
        const topTok = top.thoughtsTokens ?? 0;
        const anyTranslated = observations.some((o) => o.translatedFromOpenAi);
        const maxFallbackReasoning = Math.max(...observations.map((o) => o.fallbackReasoningTokens ?? 0));
        const tokenRatio = lowTok > 0 ? Number((topTok / lowTok).toFixed(2)) : (topTok > 0 ? 99 : 1);
        const timeRatio = low.durationMs > 0 ? Number((top.durationMs / low.durationMs).toFixed(2)) : 1;
        let verdict = "pass";
        let severity = "major";
        let evidenceTier = "behavioral";
        let summary = `思考深度随档位真实递增：LOW(${lowTok} tok / ${low.durationMs}ms) → ${top.level}(${topTok} tok / ${top.durationMs}ms)。`;
        if (lowTok === 0 && topTok === 0 && anyTranslated && maxFallbackReasoning > 0) {
            verdict = "warning";
            severity = "major";
            evidenceTier = "protocol";
            summary = `检测到真实思考消耗（OpenAI 底层 reasoning_tokens≈${maxFallbackReasoning}），但 /v1beta 被中转转译为 OpenAI 协议导致 thoughtsTokenCount 归零且 thinkingLevel 未透传（非假模型，属协议转译功能降级）。`;
        }
        else if (lowTok === 0 && topTok === 0) {
            verdict = "fail";
            severity = "critical";
            evidenceTier = "protocol";
            summary = `所有档位 thoughtsTokenCount 均为 0 且无底层思考 token，疑似非思考模型冒充或中转站彻底剥离了 thinkingConfig。`;
        }
        else if (tokenRatio < 1.2 && timeRatio < 1.25 && topTok <= lowTok + 80) {
            verdict = "warning";
            summary = `LOW(${lowTok} tok) 与 ${top.level}(${topTok} tok) 思考消耗几乎无差异（倍率 ${tokenRatio}x），疑似中转站忽略或锁死了 thinkingLevel 参数。`;
        }
        return {
            id: "reasoning_step_up",
            label: "推理档位单调性（防参数剥离）",
            protocol: "gemini",
            evidenceTier,
            severity,
            verdict,
            summary,
            durationMs,
            evidence: {
                requestSummary: "同一难题对比 thinkingLevel=LOW / HIGH / XHIGH",
                expected: "thoughtsTokenCount > 0 且高档位显著高于低档位",
                observed: obsLine,
            },
            metrics: { observations, tokenRatio, timeRatio, protocolTranslated: anyTranslated, maxFallbackReasoning },
        };
    }
    // OpenAI / Claude / Generic path using reasoning_effort: low vs high (in parallel)
    const [lowCall, highCall] = await Promise.all([
        sendOpenai({ model: modelId, messages: [{ role: "user", content: puzzle }], reasoning_effort: "low", max_tokens: 2048, stream: false }, timeoutMs),
        sendOpenai({ model: modelId, messages: [{ role: "user", content: puzzle }], reasoning_effort: "high", max_tokens: 2048, stream: false }, timeoutMs),
    ]);
    const durationMs = Date.now() - t0;
    const lowParsed = lowCall.ok ? parseOpenAiReply(lowCall) : null;
    const highParsed = highCall.ok ? parseOpenAiReply(highCall) : null;
    const lowMetric = lowParsed?.reasoningTokens ?? lowParsed?.completionTokens ?? 0;
    const highMetric = highParsed?.reasoningTokens ?? highParsed?.completionTokens ?? 0;
    const obsLine = `low:HTTP${lowCall.status ?? "err"}(${lowMetric}tok/${lowCall.durationMs ?? 0}ms) | high:HTTP${highCall.status ?? "err"}(${highMetric}tok/${highCall.durationMs ?? 0}ms)`;
    // Non-reasoning models (e.g. gpt-4o, gpt-4.1, claude-3.5) legitimately return HTTP 400 for reasoning_effort
    if ((lowCall.status === 400 || lowCall.status === 422) && (highCall.status === 400 || highCall.status === 422)) {
        const looksNonReasoning = !/(o1|o3|o4|gpt-5|gpt-6|thinking|reasoner|r1|gemini-2\.5|gemini-3|gemini-4|claude-3-7|claude-sonnet-4|claude-opus-4)/i.test(modelId);
        if (looksNonReasoning) {
            return {
                id: "reasoning_step_up",
                label: "推理档位单调性（防参数剥离）",
                protocol: "openai",
                evidenceTier: "behavioral",
                severity: "info",
                verdict: "skipped",
                summary: `目标模型 ${modelId} 属于非推理档位模型，上游正常拒收 reasoning_effort 参数（HTTP ${lowCall.status}），自动跳过此项。`,
                durationMs,
                evidence: {
                    requestSummary: "尝试对比 reasoning_effort=low 与 high",
                    expected: "非思考模型拒收 reasoning_effort 属正常行为",
                    observed: obsLine,
                },
                metrics: { skipped: true, lowStatus: lowCall.status, highStatus: highCall.status },
            };
        }
    }
    if (!lowCall.ok || !highCall.ok) {
        return {
            id: "reasoning_step_up",
            label: "推理档位单调性（防参数剥离）",
            protocol: "openai",
            evidenceTier: "behavioral",
            severity: "major",
            verdict: "warning",
            summary: `OpenAI reasoning_effort 探测未全部成功（low:${lowCall.status ?? "err"}, high:${highCall.status ?? "err"}）。`,
            durationMs,
            evidence: {
                requestSummary: "同一难题对比 reasoning_effort=low 与 high",
                expected: "两档均成功且 high 档消耗更多推理 token 或耗时",
                observed: obsLine,
            },
            metrics: { lowStatus: lowCall.status, highStatus: highCall.status },
        };
    }
    const ratio = lowMetric > 0 ? Number((highMetric / lowMetric).toFixed(2)) : 1;
    const timeRatio = (lowCall.durationMs ?? 0) > 0 ? Number(((highCall.durationMs ?? 0) / (lowCall.durationMs ?? 1)).toFixed(2)) : 1;
    const steppedUp = ratio >= 1.2 || timeRatio >= 1.25 || highMetric > lowMetric + 80;
    return {
        id: "reasoning_step_up",
        label: "推理档位单调性（防参数剥离）",
        protocol: "openai",
        evidenceTier: "behavioral",
        severity: "major",
        verdict: steppedUp ? "pass" : "warning",
        summary: steppedUp
            ? `reasoning_effort 生效：low(${lowMetric} tok / ${lowCall.durationMs ?? 0}ms) → high(${highMetric} tok / ${highCall.durationMs ?? 0}ms)。`
            : `low(${lowMetric} tok) 与 high(${highMetric} tok) 消耗几乎无差别（${ratio}x），OpenAI 兼容层可能未透传 reasoning_effort。`,
        durationMs,
        evidence: {
            requestSummary: "同一难题对比 reasoning_effort=low 与 high",
            expected: "high 档推理消耗显著高于 low 档",
            observed: obsLine,
        },
        metrics: { ratio, timeRatio, lowMetric, highMetric },
    };
}
// ── 4. 3-tier context-threshold routing & middle-truncation detection ────────
function buildMiddleNeedleHaystack(targetChars, needle) {
    const unit = "Log entry: subsystem metrics nominal, queue depth balanced, checksum verified without anomaly across shard replication. ";
    const half = Math.max(500, Math.floor(targetChars / 2));
    const repeats = Math.ceil(half / unit.length);
    const block = unit.repeat(repeats).slice(0, half);
    return `${block}\n[CRITICAL_VERIFICATION_CODE=${needle}]\n${block}\n\nQuestion: What is the exact value of CRITICAL_VERIFICATION_CODE in the log above? Reply with ONLY the code.`;
}
async function runContextThresholdRouting(modelId, tiers, timeoutMs, sendOpenai, sendGemini) {
    const t0 = Date.now();
    const useGemini = Boolean(sendGemini);
    const tierResults = [];
    for (const chars of tiers) {
        const needle = `NDL-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
        const prompt = buildMiddleNeedleHaystack(chars, needle);
        if (useGemini && sendGemini) {
            const call = await sendGemini({
                contents: [{ role: "user", parts: [{ text: prompt }] }],
                generationConfig: {
                    temperature: 0,
                    maxOutputTokens: 256,
                    thinkingConfig: { thinkingLevel: "LOW", includeThoughts: true },
                },
            }, timeoutMs);
            const parsed = call.ok ? parseGeminiReply(call) : null;
            tierResults.push({
                chars,
                ok: call.ok,
                status: call.status,
                recalled: Boolean(parsed && parsed.text.includes(needle)),
                promptTokens: parsed?.promptTokens ?? null,
                model: parsed?.modelVersion ?? null,
                hasSignature: Boolean(parsed?.thoughtSignature),
                durationMs: call.durationMs ?? 0,
            });
        }
        else {
            const call = await sendOpenai({
                model: modelId,
                messages: [{ role: "user", content: prompt }],
                temperature: 0,
                max_tokens: 256,
                stream: false,
            }, timeoutMs);
            const parsed = call.ok ? parseOpenAiReply(call) : null;
            tierResults.push({
                chars,
                ok: call.ok,
                status: call.status,
                recalled: Boolean(parsed && parsed.content.includes(needle)),
                promptTokens: parsed?.promptTokens ?? null,
                model: parsed?.model ?? null,
                durationMs: call.durationMs ?? 0,
            });
        }
    }
    const durationMs = Date.now() - t0;
    const models = new Set(tierResults.map((r) => r.model).filter((m) => Boolean(m)));
    const issues = [];
    let verdict = "pass";
    let isCritical = false;
    if (models.size > 1) {
        verdict = "fail";
        isCritical = true;
        issues.push(`长短上下文返回了不同模型版本（${Array.from(models).join(" / ")}），疑似按长度阈值偷换模型`);
    }
    for (const r of tierResults) {
        const kLabel = `${Math.round(r.chars / 1000)}K`;
        if (!r.ok) {
            verdict = "fail";
            issues.push(`${kLabel} 字符档位请求失败（HTTP ${r.status ?? "超时"}）`);
        }
        else if (!r.recalled) {
            verdict = "fail";
            isCritical = true;
            issues.push(`${kLabel} 字符档位中段大海捞针召回失败（疑似静默截断中间上下文）`);
        }
        else if (r.promptTokens !== null && r.promptTokens < r.chars / 10) {
            verdict = "fail";
            isCritical = true;
            issues.push(`${kLabel} 字符档位上报 promptTokens 仅 ${r.promptTokens}，明显低于实际长度（疑似截断输入）`);
        }
    }
    if (useGemini && tierResults.length >= 2) {
        const firstSig = tierResults[0]?.hasSignature;
        const lastSig = tierResults[tierResults.length - 1]?.hasSignature;
        if (firstSig && !lastSig) {
            verdict = "fail";
            isCritical = true;
            issues.push("长上下文档位丢失 thoughtSignature，疑似长文本路由到非原生降级通道");
        }
    }
    const tierSummary = tierResults
        .map((r) => `${Math.round(r.chars / 1000)}K:${r.recalled ? "✓" : "✗"}(in=${r.promptTokens ?? "?"}${useGemini ? `,sig=${r.hasSignature ? "✓" : "✗"}` : ""})`)
        .join(" | ");
    return {
        id: "context_threshold_routing",
        label: "三层长上下文阈值偷换与静默截断",
        protocol: useGemini ? "gemini" : "openai",
        evidenceTier: "protocol",
        severity: isCritical ? "critical" : "major",
        verdict,
        summary: issues.length > 0 ? `${issues.join("；")} [${tierSummary}]` : `三层中段大海捞针全部准确召回且输入 token 线性增长 [${tierSummary}]。`,
        durationMs,
        evidence: {
            requestSummary: `在 ${tiers.map((c) => `${Math.round(c / 1000)}K`).join(" / ")} 字符 50% 中段植入随机校验码`,
            expected: "每档准确召回校验码、promptTokens 随长度线性增长、模型版本与签名保持一致",
            observed: tierSummary,
        },
        metrics: { tiers: tierResults, models: Array.from(models) },
    };
}
// ── 5. Thinking token starvation & reasoning_content split check ─────────────
async function runThinkingStarvation(modelId, timeoutMs, sendOpenai) {
    const t0 = Date.now();
    const prompt = "A bat and a ball cost $1.10 in total. The bat costs $1.00 more than the ball. How much does the ball cost in cents? Reply with ONLY the integer.";
    const [tightCall, roomyCall] = await Promise.all([
        sendOpenai({ model: modelId, messages: [{ role: "user", content: prompt }], max_tokens: 96, temperature: 0, stream: false }, timeoutMs),
        sendOpenai({ model: modelId, messages: [{ role: "user", content: prompt }], max_tokens: 1024, temperature: 0, stream: false }, timeoutMs),
    ]);
    const durationMs = Date.now() - t0;
    if (!tightCall.ok && !roomyCall.ok) {
        return {
            id: "thinking_starvation",
            label: "思考 Token 饥饿与字段拆分核验",
            protocol: "openai",
            evidenceTier: "protocol",
            severity: "major",
            verdict: "fail",
            summary: `OpenAI 兼容接口请求失败（HTTP ${tightCall.status ?? "err"} / ${roomyCall.status ?? "err"}）。`,
            durationMs,
            evidence: {
                requestSummary: "并行发送 max_tokens=96 与 max_tokens=1024 推理题",
                expected: "正常返回正文或清晰拆分 reasoning_content",
                observed: `HTTP ${tightCall.status ?? "超时"} / HTTP ${roomyCall.status ?? "超时"}`,
                rawSnippet: safeSnippet(roomyCall),
            },
            metrics: { tightStatus: tightCall.status, roomyStatus: roomyCall.status },
        };
    }
    const tight = tightCall.ok ? parseOpenAiReply(tightCall) : null;
    const roomy = roomyCall.ok ? parseOpenAiReply(roomyCall) : null;
    const tightStarved = Boolean(tight) &&
        tight.content.trim() === "" &&
        (tight.finishReason === "length" || (tight.completionTokens ?? 0) >= 80);
    const roomyStarved = Boolean(roomy) &&
        roomy.content.trim() === "" &&
        (roomy.completionTokens ?? 0) >= 500;
    const exposesReasoningText = Boolean(tight?.reasoning || roomy?.reasoning);
    const exposesEncryptedReasoning = Boolean(tight?.hasEncryptedReasoning || roomy?.hasEncryptedReasoning);
    const reasoningFormat = roomy?.reasoningFormat ?? tight?.reasoningFormat ?? null;
    const exposesReasoning = exposesReasoningText || exposesEncryptedReasoning;
    let verdict = "pass";
    let summary = "";
    if (roomyStarved) {
        verdict = "fail";
        summary = `即使 max_tokens=1024 时正文 content 仍为空（已耗 ${roomy?.completionTokens} tok，思考字段${exposesReasoning ? "已暴露" : "被吞掉"}），该中转在 OpenAI 协议下存在严重思考截断缺陷。`;
    }
    else if (tightStarved && !exposesReasoning) {
        verdict = "warning";
        summary = `max_tokens=96 时思考过程吃光配额导致正文为空且未拆分返回 reasoning_content / reasoning_details（max_tokens=1024 时恢复正常输出“${roomy?.content.trim().slice(0, 20)}”），建议调用时调大 max_tokens 或改走原生协议。`;
    }
    else if (tightStarved && exposesEncryptedReasoning) {
        verdict = "pass";
        summary = `OpenAI 兼容层正常：max_tokens=96 时思考过程耗尽配额但正确保留了加密思考块 reasoning_details${reasoningFormat ? ` (${reasoningFormat})` : ""}，max_tokens=1024 正常输出“${roomy?.content.trim().slice(0, 20)}”。`;
    }
    else {
        const reasoningDesc = exposesReasoningText
            ? "reasoning_content 已明文拆分"
            : exposesEncryptedReasoning
                ? `reasoning_details 已加密保留${reasoningFormat ? ` (${reasoningFormat})` : ""}`
                : "未暴露";
        summary = `OpenAI 兼容层正文输出正常（max_tokens=96 输出：“${tight?.content.trim().slice(0, 20) || "(空)"}”，max_tokens=1024 输出：“${roomy?.content.trim().slice(0, 20)}”，思考字段：${reasoningDesc}）。`;
    }
    return {
        id: "thinking_starvation",
        label: "思考 Token 饥饿与字段拆分核验",
        protocol: "openai",
        evidenceTier: "protocol",
        severity: roomyStarved ? "major" : "info",
        verdict,
        summary,
        durationMs,
        evidence: {
            requestSummary: "OpenAI 兼容层对比 max_tokens=96 与 1024",
            expected: "输出正确正文，若含思考过程应独立拆分 reasoning_content 或保留 reasoning_details",
            observed: `96tok: content="${tight?.content.trim().slice(0, 16) ?? ""}" finish=${tight?.finishReason ?? "?"} | 1024tok: content="${roomy?.content.trim().slice(0, 16) ?? ""}" reasoning=${exposesReasoningText ? "明文" : exposesEncryptedReasoning ? `加密(${reasoningFormat ?? "encrypted"})` : "无"}`,
        },
        metrics: {
            tight: tight ? { contentLen: tight.content.length, reasoningLen: tight.reasoning.length, hasEncryptedReasoning: tight.hasEncryptedReasoning, completionTokens: tight.completionTokens, finishReason: tight.finishReason } : null,
            roomy: roomy ? { contentLen: roomy.content.length, reasoningLen: roomy.reasoning.length, hasEncryptedReasoning: roomy.hasEncryptedReasoning, completionTokens: roomy.completionTokens, finishReason: roomy.finishReason } : null,
            exposesReasoning,
            exposesEncryptedReasoning,
            reasoningFormat,
        },
    };
}
// ── 6. Tool calling & strict JSON Schema downgrade detection ─────────────────
async function runToolSchemaDowngrade(modelId, timeoutMs, sendOpenai) {
    const t0 = Date.now();
    const [toolCall, schemaCall] = await Promise.all([
        sendOpenai({
            model: modelId,
            messages: [{ role: "user", content: "Call BOTH get_fx_rate for USD to JPY AND get_weather_alert for Tokyo in parallel right now." }],
            tools: [
                {
                    type: "function",
                    function: {
                        name: "get_fx_rate",
                        description: "Get foreign exchange rate between two ISO currency codes.",
                        parameters: { type: "object", properties: { from: { type: "string" }, to: { type: "string" } }, required: ["from", "to"] },
                    },
                },
                {
                    type: "function",
                    function: {
                        name: "get_weather_alert",
                        description: "Get active weather alerts for a city.",
                        parameters: { type: "object", properties: { city: { type: "string" } }, required: ["city"] },
                    },
                },
            ],
            tool_choice: "auto",
            max_tokens: 512,
            temperature: 0,
            stream: false,
        }, timeoutMs),
        sendOpenai({
            model: modelId,
            messages: [{ role: "user", content: "Return a JSON object describing server node 'sg-edge-01' with status 'healthy', latency_ms 42, and tags ['prod', 'asia']." }],
            response_format: {
                type: "json_schema",
                json_schema: {
                    name: "node_status",
                    strict: true,
                    schema: {
                        type: "object",
                        properties: {
                            node: { type: "string" },
                            status: { type: "string", enum: ["healthy", "degraded", "down"] },
                            latency_ms: { type: "integer" },
                            tags: { type: "array", items: { type: "string" } },
                        },
                        required: ["node", "status", "latency_ms", "tags"],
                        additionalProperties: false,
                    },
                },
            },
            max_tokens: 512,
            temperature: 0,
            stream: false,
        }, timeoutMs),
    ]);
    const durationMs = Date.now() - t0;
    const parsedTool = toolCall.ok ? parseOpenAiReply(toolCall) : null;
    const parsedSchema = schemaCall.ok ? parseOpenAiReply(schemaCall) : null;
    const calledNames = new Set((parsedTool?.toolCalls ?? []).map((t) => t.name));
    const parallelToolsOk = calledNames.has("get_fx_rate") && calledNames.has("get_weather_alert");
    const singleToolOk = calledNames.size >= 1;
    let schemaValid = false;
    let schemaRawClean = false;
    if (parsedSchema?.content) {
        const trimmed = parsedSchema.content.trim();
        schemaRawClean = trimmed.startsWith("{") && trimmed.endsWith("}");
        try {
            const obj = JSON.parse(trimmed);
            schemaValid =
                typeof obj.node === "string" &&
                    (obj.status === "healthy" || obj.status === "degraded" || obj.status === "down") &&
                    typeof obj.latency_ms === "number" &&
                    Number.isInteger(obj.latency_ms) &&
                    Array.isArray(obj.tags) &&
                    Object.keys(obj).length === 4;
        }
        catch {
            schemaValid = false;
        }
    }
    let verdict = "pass";
    const issues = [];
    if (!toolCall.ok || !singleToolOk) {
        verdict = "fail";
        issues.push(!toolCall.ok
            ? `Tool Calling 请求失败（HTTP ${toolCall.status ?? "err"}）`
            : "未返回结构化 tool_calls（疑似中转剥离 tools 参数或降级到不支持工具调用的模型）");
    }
    else if (!parallelToolsOk) {
        verdict = "warning";
        issues.push(`仅触发 ${calledNames.size}/2 个并行工具调用（${Array.from(calledNames).join(", ")}）`);
    }
    if (!schemaCall.ok || !schemaValid) {
        verdict = "fail";
        issues.push(!schemaCall.ok
            ? `Strict JSON Schema 请求失败（HTTP ${schemaCall.status ?? "err"}）`
            : "未严格遵守 json_schema 约束（输出包含非 JSON 杂项或字段缺失）");
    }
    return {
        id: "tool_schema_downgrade",
        label: "Tool Calling 与严格 JSON Schema 降级检测",
        protocol: "openai",
        evidenceTier: "protocol",
        severity: verdict === "fail" ? "major" : "info",
        verdict,
        summary: issues.length > 0
            ? issues.join("；")
            : `并行工具调用（2/2）与 Strict JSON Schema 均严格通过，未发现参数剥离或能力分流降级。`,
        durationMs,
        evidence: {
            requestSummary: "并行发送双工具调用请求 + strict json_schema 结构化输出请求",
            expected: "同时返回 get_fx_rate + get_weather_alert，且输出纯净合法 JSON",
            observed: `工具调用=[${Array.from(calledNames).join(", ") || "无"}] (HTTP ${toolCall.status ?? "err"}) | JSON Schema=${schemaValid ? "严格合法" : "未通过"} (HTTP ${schemaCall.status ?? "err"})`,
            rawSnippet: parsedSchema?.content?.slice(0, 200),
        },
        metrics: {
            toolHttpStatus: toolCall.status,
            calledTools: Array.from(calledNames),
            parallelToolsOk,
            schemaHttpStatus: schemaCall.status,
            schemaValid,
            schemaRawClean,
        },
    };
}
// ── 7. Out-of-range temperature=12 parameter tampering / stripping check ─────
async function runTemperatureParamTampering(modelId, timeoutMs, sendOpenai, sendGemini) {
    const t0 = Date.now();
    const useGemini = Boolean(sendGemini);
    let call;
    if (useGemini && sendGemini) {
        call = await sendGemini({
            contents: [{ role: "user", parts: [{ text: "Say OK." }] }],
            generationConfig: { temperature: 12, maxOutputTokens: 32 },
        }, timeoutMs);
    }
    else {
        call = await sendOpenai({
            model: modelId,
            messages: [{ role: "user", content: "Say OK." }],
            temperature: 12,
            max_tokens: 32,
            stream: false,
        }, timeoutMs);
    }
    const durationMs = Date.now() - t0;
    const rejected = call.status === 400 || call.status === 422;
    if (rejected) {
        return {
            id: "temperature_param_tampering",
            label: "越界参数透传核验（temperature=12）",
            protocol: useGemini ? "gemini" : "openai",
            evidenceTier: "protocol",
            severity: "major",
            verdict: "pass",
            summary: `上游正确拒收了越界参数 temperature=12（HTTP ${call.status}），说明 generationConfig 未被中转站静默丢弃或钳位。`,
            durationMs,
            evidence: {
                requestSummary: "发送越界参数 temperature=12（官方上限为 2.0）",
                expected: "上游返回 HTTP 400 / 422 参数越界错误",
                observed: `返回 HTTP ${call.status} 拒收`,
                httpStatus: call.status,
                rawSnippet: safeSnippet(call),
            },
            metrics: { httpStatus: call.status, acceptedOutOfRange: false },
        };
    }
    if (call.ok) {
        return {
            id: "temperature_param_tampering",
            label: "越界参数透传核验（temperature=12）",
            protocol: useGemini ? "gemini" : "openai",
            evidenceTier: "protocol",
            severity: "critical",
            verdict: "fail",
            summary: `发送越界参数 temperature=12 竟返回 HTTP ${call.status} 成功！官方上限为 2.0，说明中转站在转发前静默修改、钳位或丢弃了温度参数。`,
            durationMs,
            evidence: {
                requestSummary: "发送越界参数 temperature=12（官方上限为 2.0）",
                expected: "上游必须返回 HTTP 400 / 422 拒收",
                observed: `竟然返回 HTTP ${call.status} 成功`,
                httpStatus: call.status,
                rawSnippet: safeSnippet(call),
            },
            metrics: { httpStatus: call.status, acceptedOutOfRange: true },
        };
    }
    return {
        id: "temperature_param_tampering",
        label: "越界参数透传核验（temperature=12）",
        protocol: useGemini ? "gemini" : "openai",
        evidenceTier: "protocol",
        severity: "info",
        verdict: "warning",
        summary: `越界参数返回了非预期状态（HTTP ${call.status ?? "网络超时"}），可能是网关超时或限流，建议稍后复测。`,
        durationMs,
        evidence: {
            requestSummary: "发送越界参数 temperature=12",
            expected: "HTTP 400 / 422",
            observed: `HTTP ${call.status ?? call.error ?? "超时"}`,
            httpStatus: call.status,
            rawSnippet: safeSnippet(call),
        },
        metrics: { httpStatus: call.status, error: call.error ?? null },
    };
}
// ── 8. Cross-source thoughtSignature replay (AI Studio vs Vertex AI) ─────────
function tamperBase64Signature(sig) {
    if (sig.length < 16)
        return `${sig}TAMPERED`;
    const mid = Math.floor(sig.length / 2);
    const flipChar = sig[mid] === "A" ? "B" : "A";
    const flipChar2 = sig[mid + 1] === "C" ? "D" : "C";
    return sig.slice(0, mid) + flipChar + flipChar2 + sig.slice(mid + 2);
}
function buildReplayContents(firstPrompt, modelText, thoughtSignature) {
    return {
        contents: [
            { role: "user", parts: [{ text: firstPrompt }] },
            { role: "model", parts: [{ text: modelText || "42", thoughtSignature }] },
            { role: "user", parts: [{ text: "Reply with OK only." }] },
        ],
        generationConfig: {
            temperature: 0,
            maxOutputTokens: 256,
            thinkingConfig: { thinkingLevel: "LOW" },
        },
    };
}
async function runCrossSourceSignatureReplay(modelFamily, timeoutMs, sendGemini, sendRefAiStudio, sendRefVertex) {
    const t0 = Date.now();
    if (modelFamily !== "gemini") {
        return {
            id: "cross_source_signature_replay",
            label: "跨源思考签名回放（AI Studio vs Vertex）",
            protocol: "gemini",
            evidenceTier: "cryptographic",
            severity: "info",
            verdict: "skipped",
            summary: `当前模型属于 ${modelFamily.toUpperCase()} 家族，非 Gemini 系列，自动跳过 Gemini 专属 thoughtSignature 验签。`,
            durationMs: 0,
            evidence: {
                expected: "仅对 Gemini 系列模型执行 thoughtSignature 密码学验签",
                observed: `已自动识别为 ${modelFamily.toUpperCase()} 模型，跳过此项`,
            },
            metrics: { skipped: true, reason: "non_gemini_family", modelFamily },
        };
    }
    if (!sendGemini) {
        return {
            id: "cross_source_signature_replay",
            label: "跨源思考签名回放（AI Studio vs Vertex）",
            protocol: "gemini",
            evidenceTier: "cryptographic",
            severity: "critical",
            verdict: "skipped",
            summary: "未填写 Gemini 原生地址，跳过原生 thoughtSignature 验签与跨源回放。",
            durationMs: 0,
            evidence: { expected: "提供 Gemini 原生地址后执行密码学签名核验", observed: "未配置 Gemini 原生地址" },
            metrics: { skipped: true },
        };
    }
    const firstPrompt = "Compute 6 * 7. Reply with ONLY the integer.";
    const seedCall = await sendGemini({
        contents: [{ role: "user", parts: [{ text: firstPrompt }] }],
        generationConfig: {
            temperature: 0,
            maxOutputTokens: 256,
            thinkingConfig: { thinkingLevel: "LOW", includeThoughts: true },
        },
    }, timeoutMs);
    if (!seedCall.ok) {
        return {
            id: "cross_source_signature_replay",
            label: "跨源思考签名回放（AI Studio vs Vertex）",
            protocol: "gemini",
            evidenceTier: "cryptographic",
            severity: "major",
            verdict: "fail",
            summary: `获取初始 thoughtSignature 失败（HTTP ${seedCall.status ?? "网络超时"}）。`,
            durationMs: Date.now() - t0,
            evidence: {
                requestSummary: "向 Gemini 原生端点请求带思考签名的初始响应",
                expected: "HTTP 200 并包含 Base64 编码的 thoughtSignature",
                observed: `HTTP ${seedCall.status ?? seedCall.error ?? "超时"}`,
                httpStatus: seedCall.status,
                rawSnippet: safeSnippet(seedCall),
            },
            metrics: { seedStatus: seedCall.status },
        };
    }
    const parsed = parseGeminiReply(seedCall);
    if (!parsed.thoughtSignature) {
        if (parsed.translatedFromOpenAi) {
            return {
                id: "cross_source_signature_replay",
                label: "跨源思考签名回放（AI Studio vs Vertex）",
                protocol: "gemini",
                evidenceTier: "protocol",
                severity: "major",
                verdict: "warning",
                summary: "原生 /v1beta 端点未返回 thoughtSignature，但响应含 billing_usage(source=oai_chat)，说明中转站将原生协议转译为 OpenAI 通道导致签名被剥离（不代表一定是假模型，但丧失了原生签名透传能力）。",
                durationMs: Date.now() - t0,
                evidence: {
                    requestSummary: "请求 thinkingLevel=LOW + includeThoughts=true",
                    expected: "原生直通 Gemini 应返回服务端加密 thoughtSignature",
                    observed: "HTTP 200 缺失 thoughtSignature，且 usageMetadata.billing_usage.source=oai_chat（协议转译）",
                    httpStatus: seedCall.status,
                    rawSnippet: safeSnippet(seedCall),
                },
                metrics: { hasSignature: false, protocolTranslated: true },
            };
        }
        return {
            id: "cross_source_signature_replay",
            label: "跨源思考签名回放（AI Studio vs Vertex）",
            protocol: "gemini",
            evidenceTier: "cryptographic",
            severity: "critical",
            verdict: "fail",
            summary: "原生接口未返回 thoughtSignature，疑似非真 Gemini 思考模型或中转站剥离了思考签名。",
            durationMs: Date.now() - t0,
            evidence: {
                requestSummary: "请求 thinkingLevel=LOW + includeThoughts=true",
                expected: "candidates[0].content.parts 中必须包含服务端加密 thoughtSignature",
                observed: "返回 HTTP 200 但所有 parts 均缺失 thoughtSignature 字段",
                httpStatus: seedCall.status,
                rawSnippet: safeSnippet(seedCall),
            },
            metrics: { hasSignature: false },
        };
    }
    const tamperedSig = tamperBase64Signature(parsed.thoughtSignature);
    const tamperCall = await sendGemini(buildReplayContents(firstPrompt, parsed.text, tamperedSig), timeoutMs);
    const tamperRejected = tamperCall.status === 400 || tamperCall.status === 422;
    const replayBody = buildReplayContents(firstPrompt, parsed.text, parsed.thoughtSignature);
    let aiStudioAccepted = null;
    let aiStudioStatus = null;
    let vertexAccepted = null;
    let vertexStatus = null;
    const [aiRes, vxRes] = await Promise.all([
        sendRefAiStudio ? sendRefAiStudio(replayBody, timeoutMs) : Promise.resolve(null),
        sendRefVertex ? sendRefVertex(replayBody, timeoutMs) : Promise.resolve(null),
    ]);
    if (aiRes) {
        aiStudioStatus = aiRes.status;
        aiStudioAccepted = aiRes.ok;
    }
    if (vxRes) {
        vertexStatus = vxRes.status;
        vertexAccepted = vxRes.ok;
    }
    const durationMs = Date.now() - t0;
    const sigPrefix = parsed.thoughtSignature.slice(0, 12);
    if (!tamperRejected) {
        return {
            id: "cross_source_signature_replay",
            label: "跨源思考签名回放（AI Studio vs Vertex）",
            protocol: "gemini",
            evidenceTier: "cryptographic",
            severity: "critical",
            verdict: "fail",
            summary: `篡改 thoughtSignature（前缀 ${sigPrefix}...）后目标中转仍返回 HTTP ${tamperCall.status ?? "err"} 未拒收！说明中转站丢弃了历史签名或后端非真 Gemini 验签通道。`,
            durationMs,
            evidence: {
                requestSummary: `篡改签名 ${sigPrefix}... 中间字节后多轮回放`,
                expected: "真 Gemini 上游必须返回 HTTP 400 拒收损坏的签名",
                observed: `目标中转返回 HTTP ${tamperCall.status ?? "err"}（未拒收）`,
                httpStatus: tamperCall.status,
                rawSnippet: safeSnippet(tamperCall),
            },
            metrics: { sigPrefix, tamperStatus: tamperCall.status, tamperRejected: false, aiStudioAccepted, vertexAccepted },
        };
    }
    const obsReplay = `本端篡改拒收=HTTP ${tamperCall.status}` +
        (aiStudioStatus !== null ? ` | 官方AI Studio回放=HTTP ${aiStudioStatus}` : "") +
        (vertexStatus !== null ? ` | 官方Vertex回放=HTTP ${vertexStatus}` : "");
    if (aiStudioAccepted === true && vertexAccepted !== true) {
        return {
            id: "cross_source_signature_replay",
            label: "跨源思考签名回放（AI Studio vs Vertex）",
            protocol: "gemini",
            evidenceTier: "cryptographic",
            severity: "critical",
            verdict: "pass",
            summary: `实锤上游来源：Google AI Studio（签名 ${sigPrefix}... 篡改会被拒收，且原样回放至官方 AI Studio 验签通过 HTTP ${aiStudioStatus}）。`,
            durationMs,
            evidence: { requestSummary: "跨源回放原始 thoughtSignature 至官方参照端点", expected: "仅真实签发方能通过验签", observed: obsReplay },
            metrics: { attribution: "google_ai_studio", sigPrefix, tamperRejected: true, aiStudioStatus, vertexStatus },
        };
    }
    if (vertexAccepted === true && aiStudioAccepted !== true) {
        return {
            id: "cross_source_signature_replay",
            label: "跨源思考签名回放（AI Studio vs Vertex）",
            protocol: "gemini",
            evidenceTier: "cryptographic",
            severity: "critical",
            verdict: "pass",
            summary: `实锤上游来源：Vertex AI（签名 ${sigPrefix}... 篡改会被拒收，且原样回放至官方 Vertex AI 验签通过 HTTP ${vertexStatus}）。`,
            durationMs,
            evidence: { requestSummary: "跨源回放原始 thoughtSignature 至官方参照端点", expected: "仅真实签发方能通过验签", observed: obsReplay },
            metrics: { attribution: "vertex_ai", sigPrefix, tamperRejected: true, aiStudioStatus, vertexStatus },
        };
    }
    if (aiStudioAccepted === false && vertexAccepted === null) {
        return {
            id: "cross_source_signature_replay",
            label: "跨源思考签名回放（AI Studio vs Vertex）",
            protocol: "gemini",
            evidenceTier: "cryptographic",
            severity: "critical",
            verdict: "pass",
            summary: `强指向 Vertex AI 通道（签名 ${sigPrefix}... 本端篡改拒收正常，但官方 AI Studio 拒收 HTTP ${aiStudioStatus}，说明非 AI Studio 密钥域）。`,
            durationMs,
            evidence: { requestSummary: "回放原始 thoughtSignature 至官方 AI Studio", expected: "AI Studio 与 Vertex 互相拒绝对方签名", observed: obsReplay },
            metrics: { attribution: "likely_vertex_ai", sigPrefix, tamperRejected: true, aiStudioStatus },
        };
    }
    if (vertexAccepted === false && aiStudioAccepted === null) {
        return {
            id: "cross_source_signature_replay",
            label: "跨源思考签名回放（AI Studio vs Vertex）",
            protocol: "gemini",
            evidenceTier: "cryptographic",
            severity: "critical",
            verdict: "pass",
            summary: `强指向 Google AI Studio 通道（签名 ${sigPrefix}... 本端篡改拒收正常，但官方 Vertex AI 拒收 HTTP ${vertexStatus}，说明非 Vertex 密钥域）。`,
            durationMs,
            evidence: { requestSummary: "回放原始 thoughtSignature 至官方 Vertex AI", expected: "AI Studio 与 Vertex 互相拒绝对方签名", observed: obsReplay },
            metrics: { attribution: "likely_google_ai_studio", sigPrefix, tamperRejected: true, vertexStatus },
        };
    }
    if (aiStudioAccepted === false && vertexAccepted === false) {
        return {
            id: "cross_source_signature_replay",
            label: "跨源思考签名回放（AI Studio vs Vertex）",
            protocol: "gemini",
            evidenceTier: "cryptographic",
            severity: "major",
            verdict: "warning",
            summary: `本端篡改拒收正常（HTTP ${tamperCall.status}），但官方 AI Studio（HTTP ${aiStudioStatus}）与官方 Vertex（HTTP ${vertexStatus}）均拒收了该签名，可能是不同 GCP 项目隔离或非标准上游。`,
            durationMs,
            evidence: { requestSummary: "双向回放原始 thoughtSignature 至官方 AI Studio 与 Vertex", expected: "至少一方验签通过", observed: obsReplay },
            metrics: { attribution: "isolated_or_unknown", sigPrefix, tamperRejected: true, aiStudioStatus, vertexStatus },
        };
    }
    return {
        id: "cross_source_signature_replay",
        label: "跨源思考签名回放（AI Studio vs Vertex）",
        protocol: "gemini",
        evidenceTier: "cryptographic",
        severity: "critical",
        verdict: "pass",
        summary: `本端 thoughtSignature 篡改拒收验证通过（前缀 ${sigPrefix}...，篡改返回 HTTP ${tamperCall.status}）。如需精确区分 AI Studio 与 Vertex AI，可在高级选项填入官方参照 Key。`,
        durationMs,
        evidence: { requestSummary: `获取签名 ${sigPrefix}... 并篡改中间字节后回放`, expected: "返回 HTTP 400 拒收篡改签名", observed: obsReplay },
        metrics: { attribution: "tamper_verified_only", sigPrefix, tamperRejected: true },
    };
}
// ── Bidirectional protocol-translation & gateway architecture analyzer ───────
function analyzeProtocolTranslation(captured, modelFamily) {
    let gatewayDetected;
    let encryptedReasoningFormat;
    const entrySet = new Set();
    const gemToOaiSignals = [];
    const oaiToGemSignals = [];
    const oaiToAnthSignals = [];
    for (const c of captured) {
        entrySet.add(c.protocol);
        const hdrs = c.trace?.responseHeaders;
        if (hdrs && !gatewayDetected) {
            if (hdrs["x-new-api-version"])
                gatewayDetected = `New-API ${hdrs["x-new-api-version"]}`;
            else if (hdrs["x-oneapi-request-id"])
                gatewayDetected = "One-API / New-API 网关";
            else if (hdrs["x-litellm-version"])
                gatewayDetected = `LiteLLM ${hdrs["x-litellm-version"]}`;
        }
        const j = asObj(c.json);
        if (c.protocol === "gemini") {
            if (hdrs && (hdrs["openai-organization"] || hdrs["openai-processing-ms"] || hdrs["openai-version"])) {
                gemToOaiSignals.push("Gemini /v1beta 响应头出现 OpenAI 专属头（openai-organization / openai-processing-ms）");
            }
            if (j) {
                if (asObj(j.usage) || Array.isArray(j.choices)) {
                    gemToOaiSignals.push("Gemini /v1beta 响应体出现 OpenAI 结构（usage / choices）");
                }
                const um = asObj(j.usageMetadata);
                const bu = asObj(um?.billing_usage);
                if (bu && (bu.source === "oai_chat" || bu.semantic === "openai")) {
                    gemToOaiSignals.push(`Gemini /v1beta 响应内嵌 billing_usage(source="${String(bu.source ?? "?")}", semantic="${String(bu.semantic ?? "?")}")`);
                }
                const oaiU = asObj(bu?.openai_usage);
                const oaiReason = numOrNull(asObj(oaiU?.completion_tokens_details)?.reasoning_tokens);
                if (um && numOrNull(um.thoughtsTokenCount) === 0 && oaiReason !== null && oaiReason > 0) {
                    gemToOaiSignals.push(`Gemini /v1beta 外层 thoughtsTokenCount=0，但底层 openai_usage.reasoning_tokens=${oaiReason}`);
                }
            }
        }
        else if (c.protocol === "openai") {
            if (hdrs && (hdrs["x-goog-api-client"] || /scaffolding on httpserver2|esf/i.test(hdrs["server"] ?? ""))) {
                oaiToGemSignals.push("OpenAI /v1/chat/completions 响应头出现 Google/Gemini 基础设施特征（x-goog-api-client / ESF）");
            }
            if (hdrs && (hdrs["anthropic-version"] || Object.keys(hdrs).some((k) => k.startsWith("anthropic-ratelimit")))) {
                oaiToAnthSignals.push("OpenAI /v1/chat/completions 响应头出现 Anthropic 专属限流头");
            }
            if (j) {
                if (asObj(j.usageMetadata) || Array.isArray(j.candidates)) {
                    oaiToGemSignals.push("OpenAI 响应体直接泄露了 Gemini 原生字段（usageMetadata / candidates）");
                }
                const modelStr = strOrNull(j.model);
                if (modelStr && /^(google\/|models\/)?gemini/i.test(modelStr)) {
                    oaiToGemSignals.push(`OpenAI 响应返回模型标识 "${modelStr}"（指向 Gemini 后端）`);
                }
                const choices = Array.isArray(j.choices) ? j.choices : [];
                const msg = asObj(asObj(choices[0])?.message);
                const rds = Array.isArray(msg?.reasoning_details) ? msg.reasoning_details : [];
                for (const rd of rds) {
                    const rdObj = asObj(rd);
                    const fmt = strOrNull(rdObj?.format);
                    if (fmt && !encryptedReasoningFormat)
                        encryptedReasoningFormat = fmt;
                    if (fmt && /gemini|google/i.test(fmt)) {
                        oaiToGemSignals.push(`OpenAI 响应含 Gemini 加密思考块 reasoning_details(format="${fmt}")`);
                    }
                }
                const extraGoogle = asObj(asObj(msg?.extra_content)?.google);
                if (extraGoogle && strOrNull(extraGoogle.thought_signature)) {
                    oaiToGemSignals.push("OpenAI 响应含 extra_content.google.thought_signature（Google 官方 OpenAI 兼容层或 Gemini 转译特征）");
                }
                const errObj = asObj(j.error);
                if (errObj) {
                    const errStatus = strOrNull(errObj.status);
                    const errMsg = strOrNull(errObj.message) ?? "";
                    if (errStatus === "INVALID_ARGUMENT" || /googleapis|vertexai|aiplatform|generativelanguage/i.test(errMsg)) {
                        oaiToGemSignals.push(`OpenAI 报错体呈现 Google/Gemini RPC 格式（status=${errStatus ?? "?"}）`);
                    }
                }
                const usage = asObj(j.usage);
                if (usage) {
                    const bu = asObj(usage.billing_usage);
                    if (bu && (/gemini|google|vertex/i.test(String(bu.source ?? "")) || /gemini|google|vertex/i.test(String(bu.semantic ?? "")))) {
                        oaiToGemSignals.push(`OpenAI 响应 usage.billing_usage 指向 Gemini 上游（source=${String(bu.source ?? "?")}）`);
                    }
                    for (const [k, v] of Object.entries(usage)) {
                        if ((/^claude_cache_/i.test(k) || k === "cache_creation_input_tokens" || k === "cache_read_input_tokens") && typeof v === "number" && v > 0) {
                            oaiToAnthSignals.push(`OpenAI usage 含非零 Claude 缓存计费字段 ${k}=${v}`);
                        }
                    }
                    if (typeof usage.usage_source === "string" && /anthropic|claude/i.test(usage.usage_source)) {
                        oaiToAnthSignals.push(`OpenAI usage 含 usage_source="${usage.usage_source}"`);
                    }
                }
            }
        }
    }
    const uniqGemToOai = Array.from(new Set(gemToOaiSignals));
    const uniqOaiToGem = Array.from(new Set(oaiToGemSignals));
    const uniqOaiToAnth = Array.from(new Set(oaiToAnthSignals));
    const signals = [...uniqGemToOai, ...uniqOaiToGem, ...uniqOaiToAnth];
    const entryProtocols = Array.from(entrySet);
    let direction = "none";
    let inferredUpstreamProtocol = "unknown";
    let isExpectedForModel = true;
    let label = "直通（未检测到明显协议转译）";
    let summary = "各入口协议与响应结构基本匹配，未观察到跨协议转译痕迹。";
    if (uniqGemToOai.length > 0 && uniqOaiToGem.length > 0) {
        direction = "bidirectional";
        inferredUpstreamProtocol = "gemini";
        isExpectedForModel = modelFamily === "gemini";
        label = "双向多跳转译（/v1beta → OpenAI → Gemini）";
        summary = modelFamily === "gemini"
            ? "检测到典型的多跳聚合中转链路：你的 /v1beta 原生请求先被网关转成 OpenAI 协议，而上游 OpenAI 通道底层又对接了 Gemini（带 google-gemini-v1 加密思考块）。这意味着底层大概率仍是 Gemini，但走 /v1beta 会丢失原生签名和 thinkingLevel 透传，建议直接用 OpenAI 通道或换原生直连站。"
            : "🚨 检测到双向协议转译且底层暴露 Gemini 特征，与你宣称的非 Gemini 模型严重不符，高度疑似跨厂商套壳！";
    }
    else if (uniqGemToOai.length > 0) {
        direction = "gemini_to_openai";
        inferredUpstreamProtocol = "openai";
        isExpectedForModel = false;
        label = "Gemini → OpenAI 协议转译";
        summary = "你调用的 /v1beta 原生入口在网关内部被转译成了 OpenAI 协议（oai_chat），会导致原生 thoughtSignature 与 thoughtsTokenCount 丢失、thinkingConfig 参数无法透传。";
    }
    else if (uniqOaiToGem.length > 0) {
        direction = "openai_to_gemini";
        inferredUpstreamProtocol = "gemini";
        isExpectedForModel = modelFamily === "gemini";
        label = modelFamily === "gemini" ? "OpenAI → Gemini（正常协议适配）" : "OpenAI → Gemini（疑似跨厂商冒充！）";
        summary = modelFamily === "gemini"
            ? "你通过 OpenAI 兼容地址调用 Gemini，中转已将其对接到 Gemini 后端（响应保留了 Gemini 模型标识或加密思考块），属于正常的 OpenAI→Gemini 兼容适配。"
            : `🚨 严重异常：你测的是 ${modelFamily.toUpperCase()} 模型，但 OpenAI 响应中却出现了 Gemini 专属协议特征，高度疑似用 Gemini 冒充！`;
    }
    else if (uniqOaiToAnth.length > 0) {
        direction = "openai_to_anthropic";
        inferredUpstreamProtocol = "anthropic";
        isExpectedForModel = modelFamily === "claude";
        label = modelFamily === "claude" ? "OpenAI → Claude（正常协议适配）" : "OpenAI → Claude（疑似跨厂商冒充！）";
        summary = modelFamily === "claude"
            ? "OpenAI 兼容入口底层对接了 Anthropic/Claude 上游，符合 Claude 模型的预期。"
            : `🚨 严重异常：你测的是 ${modelFamily.toUpperCase()} 模型，但 OpenAI 响应中出现了非零 Claude 计费特征，疑似跨厂商套壳！`;
    }
    return {
        gatewayDetected,
        // protocolTranslated remains true specifically when /v1beta -> OpenAI translation strips native Gemini semantics
        protocolTranslated: uniqGemToOai.length > 0,
        encryptedReasoningFormat,
        protocolAnalysis: {
            direction,
            entryProtocols,
            inferredUpstreamProtocol,
            isExpectedForModel,
            label,
            summary,
            signals,
        },
    };
}
// ── 9. Zero-cost passive cross-provider usage leakage & translation scan ─────
function runUsageCrossProviderLeak(captured, modelFamily) {
    const hardLeaks = [];
    const translationNotes = [];
    for (const c of captured) {
        const j = asObj(c.json);
        if (!j)
            continue;
        if (c.protocol === "openai") {
            // Detect OpenAI -> Gemini cross-vendor spoofing when claimed model is NOT Gemini
            if (modelFamily !== "gemini") {
                if (asObj(j.usageMetadata) || Array.isArray(j.candidates)) {
                    hardLeaks.push(`非 Gemini 模型的 OpenAI 响应中泄露了 Gemini 原生字段（usageMetadata / candidates）`);
                }
                const mStr = strOrNull(j.model);
                if (mStr && /^(google\/|models\/)?gemini/i.test(mStr)) {
                    hardLeaks.push(`非 Gemini 模型却返回了 Gemini 模型标识 model="${mStr}"`);
                }
                const choices = Array.isArray(j.choices) ? j.choices : [];
                const msg = asObj(asObj(choices[0])?.message);
                const rds = Array.isArray(msg?.reasoning_details) ? msg.reasoning_details : [];
                for (const rd of rds) {
                    const fmt = strOrNull(asObj(rd)?.format);
                    if (fmt && /gemini|google/i.test(fmt)) {
                        hardLeaks.push(`非 Gemini 模型的 OpenAI 响应中出现 Gemini 加密思考块 format="${fmt}"`);
                    }
                }
                const extraGoogle = asObj(asObj(msg?.extra_content)?.google);
                if (extraGoogle && strOrNull(extraGoogle.thought_signature)) {
                    hardLeaks.push(`非 Gemini 模型的 OpenAI 响应中出现 Google thought_signature`);
                }
            }
            const usage = asObj(j.usage);
            if (!usage)
                continue;
            for (const [k, v] of Object.entries(usage)) {
                if (/^claude_cache_/i.test(k) || k === "cache_creation_input_tokens" || k === "cache_read_input_tokens") {
                    // Only treat non-zero values or non-Claude models with explicit Claude billing as hard leaks;
                    // zero-valued boilerplate fields from New-API/One-API struct serialization are not cross-provider proof.
                    const num = typeof v === "number" ? v : 0;
                    if (num > 0 && modelFamily !== "claude") {
                        hardLeaks.push(`OpenAI 响应 usage 中出现非零 Claude 计费字段 "${k}=${num}"`);
                    }
                }
            }
            if (typeof usage.usage_source === "string" && /anthropic|claude/i.test(usage.usage_source) && modelFamily !== "claude") {
                hardLeaks.push(`OpenAI 响应 usage 中残留 usage_source="${usage.usage_source}"`);
            }
            if ("input_tokens" in usage && !("prompt_tokens" in usage)) {
                hardLeaks.push(`OpenAI 响应 usage 使用了 Anthropic 命名 input_tokens 而非 prompt_tokens`);
            }
        }
        else if (c.protocol === "gemini") {
            if (asObj(j.usage)) {
                hardLeaks.push(`Gemini 原生响应顶层泄露了 OpenAI/Anthropic 的 "usage" 对象（官方应为 usageMetadata）`);
            }
            const um = asObj(j.usageMetadata);
            if (um) {
                for (const [k, v] of Object.entries(um)) {
                    if (k === "prompt_tokens" || k === "completion_tokens" || (/^claude_cache_/i.test(k) && typeof v === "number" && v > 0)) {
                        hardLeaks.push(`Gemini usageMetadata 中残留异源字段 "${k}"`);
                    }
                }
                const bu = asObj(um.billing_usage);
                if (bu) {
                    const src = strOrNull(bu.source);
                    const sem = strOrNull(bu.semantic);
                    if (src === "oai_chat" || sem === "openai") {
                        translationNotes.push(`Gemini /v1beta 响应内嵌 billing_usage(source="${src ?? "?"}", semantic="${sem ?? "?"}")，证实中转站将原生 Gemini 请求转译为了 OpenAI 通道`);
                    }
                    const oaiU = asObj(bu.openai_usage);
                    if (oaiU) {
                        for (const [k, v] of Object.entries(oaiU)) {
                            if (/^claude_cache_/i.test(k) && typeof v === "number" && v > 0 && modelFamily !== "claude") {
                                hardLeaks.push(`Gemini billing_usage.openai_usage 中出现非零 Claude 计费字段 "${k}=${v}"`);
                            }
                        }
                    }
                }
            }
        }
    }
    const uniqueLeaks = Array.from(new Set(hardLeaks));
    const uniqueNotes = Array.from(new Set(translationNotes));
    if (uniqueLeaks.length > 0) {
        return {
            id: "usage_cross_provider_leak",
            label: "Usage 异源字段残留指纹（零请求被动扫描）",
            protocol: "hybrid",
            evidenceTier: "protocol",
            severity: "critical",
            verdict: "fail",
            summary: `在响应计费字段中抓到异源后端实锤痕迹：${uniqueLeaks.slice(0, 3).join("；")}，强烈提示存在跨厂商套壳转译。`,
            durationMs: 0,
            evidence: {
                requestSummary: `被动审计本次检测捕获的 ${captured.length} 份响应 JSON`,
                expected: "usage / usageMetadata 字段严格符合对应官方协议规范，无异源计费字段残留",
                observed: uniqueLeaks.join("；"),
            },
            metrics: { scannedCalls: captured.length, leaks: uniqueLeaks, translationNotes: uniqueNotes },
        };
    }
    if (uniqueNotes.length > 0) {
        return {
            id: "usage_cross_provider_leak",
            label: "Usage 异源字段残留指纹（零请求被动扫描）",
            protocol: "hybrid",
            evidenceTier: "protocol",
            severity: "major",
            verdict: "warning",
            summary: `未发现非零跨厂商套壳计费，但抓到中转协议转译痕迹：${uniqueNotes[0]}（这会剥离原生 thoughtSignature 与 thoughtsTokenCount）。`,
            durationMs: 0,
            evidence: {
                requestSummary: `被动审计本次检测捕获的 ${captured.length} 份响应 JSON`,
                expected: "原生 /v1beta 端点直接透传 Google 官方 usageMetadata，不经由 OpenAI 协议转译",
                observed: uniqueNotes.join("；"),
            },
            metrics: { scannedCalls: captured.length, leaks: [], translationNotes: uniqueNotes, protocolTranslated: true },
        };
    }
    return {
        id: "usage_cross_provider_leak",
        label: "Usage 异源字段残留指纹（零请求被动扫描）",
        protocol: "hybrid",
        evidenceTier: "protocol",
        severity: "critical",
        verdict: "pass",
        summary: `已被动审计 ${captured.length} 份响应 JSON，未发现跨厂商套壳计费或协议转译残留。`,
        durationMs: 0,
        evidence: {
            requestSummary: `被动审计本次检测捕获的 ${captured.length} 份响应 JSON`,
            expected: "无异源 usage 字段残留",
            observed: `${captured.length} 份响应计费结构均干净`,
        },
        metrics: { scannedCalls: captured.length, leaks: [], translationNotes: [] },
    };
}
// ── 10. Fake streaming / SSE chunk-cadence detection ─────────────────────────
async function defaultSendOpenaiStream(ep, body, timeoutMs, signal) {
    if (signal?.aborted) {
        return { ok: false, status: null, durationMs: 0, isSse: false, contentChunks: [], reasoningChunks: [], totalContentLen: 0, totalReasoningLen: 0, error: "aborted" };
    }
    const t0 = Date.now();
    const endpointUrl = `${ep.baseUrl.replace(/\/+$/, "")}/chat/completions`;
    const timer = AbortSignal.timeout(Math.max(1, Math.floor(timeoutMs)));
    try {
        const res = await fetch(endpointUrl, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${ep.apiKey}`,
            },
            body: JSON.stringify(body),
            signal: signal ? AbortSignal.any([timer, signal]) : timer,
        });
        const rawHeaders = {};
        res.headers.forEach((val, key) => {
            rawHeaders[key.toLowerCase()] = val;
        });
        const ct = (rawHeaders["content-type"] ?? "").toLowerCase();
        if (!res.ok) {
            const raw = await res.text().catch(() => "");
            return {
                ok: false,
                status: res.status,
                durationMs: Date.now() - t0,
                isSse: ct.includes("text/event-stream"),
                contentChunks: [],
                reasoningChunks: [],
                totalContentLen: 0,
                totalReasoningLen: 0,
                rawSnippet: raw.slice(0, 320),
                headers: rawHeaders,
                rawBody: raw.slice(0, 2400),
            };
        }
        const contentChunks = [];
        const reasoningChunks = [];
        let totalContentLen = 0;
        let totalReasoningLen = 0;
        let sawSseFrame = ct.includes("text/event-stream");
        let fullRaw = "";
        if (res.body && typeof res.body.getReader === "function") {
            const reader = res.body.getReader();
            const decoder = new TextDecoder();
            let buf = "";
            while (true) {
                const { done, value } = await reader.read();
                if (done)
                    break;
                const nowMs = Date.now() - t0;
                const chunkText = decoder.decode(value, { stream: true });
                if (fullRaw.length < 2400)
                    fullRaw += chunkText;
                buf += chunkText;
                const lines = buf.split(/\r?\n/);
                buf = lines.pop() ?? "";
                for (const line of lines) {
                    const trimmed = line.trim();
                    if (!trimmed.startsWith("data:"))
                        continue;
                    sawSseFrame = true;
                    const data = trimmed.slice(5).trim();
                    if (!data || data === "[DONE]")
                        continue;
                    try {
                        const parsed = JSON.parse(data);
                        const choices = Array.isArray(parsed.choices) ? parsed.choices : [];
                        const first = asObj(choices[0]);
                        const delta = asObj(first?.delta) ?? asObj(first?.message);
                        const cText = typeof delta?.content === "string" ? delta.content : "";
                        const rText = typeof delta?.reasoning_content === "string"
                            ? delta.reasoning_content
                            : typeof delta?.reasoning === "string"
                                ? delta.reasoning
                                : "";
                        if (cText.length > 0) {
                            contentChunks.push({ tMs: nowMs, len: cText.length });
                            totalContentLen += cText.length;
                        }
                        if (rText.length > 0) {
                            reasoningChunks.push({ tMs: nowMs, len: rText.length });
                            totalReasoningLen += rText.length;
                        }
                    }
                    catch {
                        /* ignore malformed SSE line */
                    }
                }
            }
            if (!sawSseFrame && buf.trim().startsWith("{")) {
                try {
                    const j = JSON.parse(buf.trim());
                    const choices = Array.isArray(j.choices) ? j.choices : [];
                    const msg = asObj(asObj(choices[0])?.message);
                    const cText = typeof msg?.content === "string" ? msg.content : "";
                    if (cText.length > 0) {
                        contentChunks.push({ tMs: Date.now() - t0, len: cText.length });
                        totalContentLen += cText.length;
                    }
                }
                catch {
                    /* ignore */
                }
            }
        }
        return {
            ok: true,
            status: res.status,
            durationMs: Date.now() - t0,
            isSse: sawSseFrame,
            contentChunks,
            reasoningChunks,
            totalContentLen,
            totalReasoningLen,
            rawSnippet: fullRaw.slice(0, 320),
            headers: rawHeaders,
            rawBody: fullRaw.slice(0, 2400),
        };
    }
    catch (e) {
        return {
            ok: false,
            status: null,
            durationMs: Date.now() - t0,
            isSse: false,
            contentChunks: [],
            reasoningChunks: [],
            totalContentLen: 0,
            totalReasoningLen: 0,
            error: e?.name === "TimeoutError" ? "timeout" : (e instanceof Error ? e.message : "network"),
        };
    }
}
async function runFakeStreamingCadence(modelId, timeoutMs, sendStream) {
    const t0 = Date.now();
    const res = await sendStream({
        model: modelId,
        messages: [
            {
                role: "user",
                content: "Write a numbered list of 10 concise facts about ocean currents, each about 15 words long. Plain text only.",
            },
        ],
        temperature: 0.3,
        max_tokens: 4096,
        stream: true,
    }, timeoutMs);
    const durationMs = Date.now() - t0;
    if (!res.ok) {
        return {
            id: "fake_streaming_cadence",
            label: "流式伪装与 SSE 分片节奏检测",
            protocol: "openai",
            evidenceTier: "protocol",
            severity: res.status && res.status >= 400 && res.status < 500 ? "major" : "info",
            verdict: res.status && res.status >= 400 && res.status < 500 ? "fail" : "warning",
            summary: `流式请求未成功（HTTP ${res.status ?? res.error ?? "超时"}），无法完成 SSE 节奏分析。`,
            durationMs,
            evidence: {
                requestSummary: "发送 stream=true 请求生成 10 条短句，监测正文 chunk 到达节奏",
                expected: "返回 text/event-stream 并持续推送多片 delta.content",
                observed: `HTTP ${res.status ?? res.error ?? "超时"}`,
                httpStatus: res.status,
                rawSnippet: res.rawSnippet,
            },
            metrics: { status: res.status, error: res.error ?? null },
        };
    }
    const chunks = res.contentChunks;
    const totalChars = res.totalContentLen;
    if (!res.isSse && totalChars > 0) {
        return {
            id: "fake_streaming_cadence",
            label: "流式伪装与 SSE 分片节奏检测",
            protocol: "openai",
            evidenceTier: "protocol",
            severity: "major",
            verdict: "fail",
            summary: `请求了 stream=true，但接口直接返回非流式整包 JSON（共 ${totalChars} 字符），未提供真实 SSE 流。`,
            durationMs,
            evidence: {
                requestSummary: "发送 stream=true 流式请求",
                expected: "服务端返回 SSE (text/event-stream) 分片流",
                observed: `非 SSE 整包响应（${totalChars} 字符，${chunks.length} 片）`,
                httpStatus: res.status,
                rawSnippet: res.rawSnippet,
            },
            metrics: { isSse: false, totalChars, chunkCount: chunks.length },
        };
    }
    if (chunks.length === 0 || totalChars === 0) {
        return {
            id: "fake_streaming_cadence",
            label: "流式伪装与 SSE 分片节奏检测",
            protocol: "openai",
            evidenceTier: "protocol",
            severity: "info",
            verdict: "warning",
            summary: `流式连接返回 HTTP 200 但未收到正文 delta.content（思考流 ${res.reasoningChunks.length} 片），可能是 max_tokens 被思考过程耗尽。`,
            durationMs,
            evidence: {
                requestSummary: "发送 stream=true 流式请求",
                expected: "收到持续到达的正文分片",
                observed: `正文 0 片 / 思考流 ${res.reasoningChunks.length} 片`,
                httpStatus: res.status,
            },
            metrics: { isSse: res.isSse, totalChars: 0, chunkCount: 0, reasoningChunks: res.reasoningChunks.length },
        };
    }
    const firstT = chunks[0].tMs;
    const lastT = chunks[chunks.length - 1].tMs;
    const contentSpanMs = Math.max(0, lastT - firstT);
    const maxChunkLen = Math.max(...chunks.map((c) => c.len));
    const charsInFirst150Ms = chunks.filter((c) => c.tMs - firstT <= 150).reduce((s, c) => s + c.len, 0);
    const burstRatio = totalChars > 0 ? charsInFirst150Ms / totalChars : 0;
    const deltas = [];
    for (let i = 1; i < chunks.length; i++) {
        deltas.push(Math.max(0, chunks[i].tMs - chunks[i - 1].tMs));
    }
    const medDelta = Math.round(median(deltas));
    const meanDelta = deltas.length > 0 ? deltas.reduce((a, b) => a + b, 0) / deltas.length : 0;
    const stdDelta = deltas.length > 1
        ? Math.sqrt(deltas.reduce((s, d) => s + (d - meanDelta) ** 2, 0) / deltas.length)
        : 0;
    const deltaCv = meanDelta > 0 ? stdDelta / meanDelta : 0;
    const middleLens = chunks.length >= 6 ? chunks.slice(1, -1).map((c) => c.len) : [];
    const modeCount = new Map();
    for (const l of middleLens)
        modeCount.set(l, (modeCount.get(l) ?? 0) + 1);
    const maxSameLen = modeCount.size > 0 ? Math.max(...modeCount.values()) : 0;
    const uniformLenRatio = middleLens.length > 0 ? maxSameLen / middleLens.length : 0;
    const isSingleShotFake = totalChars >= 180 &&
        (chunks.length <= 2 || (contentSpanMs <= 150 && burstRatio >= 0.85) || (maxChunkLen >= 260 && chunks.length <= 4));
    const isSyntheticPacing = !isSingleShotFake &&
        chunks.length >= 15 &&
        totalChars >= 180 &&
        uniformLenRatio >= 0.9 &&
        meanDelta >= 15 &&
        deltaCv < 0.12;
    const obsText = `正文 ${totalChars} 字符 · ${chunks.length} 片 · 正文跨度 ${contentSpanMs}ms · 首 150ms 吐出 ${Math.round(burstRatio * 100)}% · 最大单片 ${maxChunkLen} 字 · 中位间隔 ${medDelta}ms`;
    if (isSingleShotFake) {
        return {
            id: "fake_streaming_cadence",
            label: "流式伪装与 SSE 分片节奏检测",
            protocol: "openai",
            evidenceTier: "protocol",
            severity: "major",
            verdict: "fail",
            summary: `疑似伪流式（后端非流式等完后一次性吐出）：正文共 ${totalChars} 字符仅分 ${chunks.length} 片在 ${contentSpanMs}ms 内瞬间下发（最大单片 ${maxChunkLen} 字）。`,
            durationMs,
            evidence: {
                requestSummary: "发送 stream=true 生成约 150 词文本，仅统计正文阶段分片节奏（排除思考阶段耗时）",
                expected: "正文随推理持续多片推送，不会在 150ms 内整段瞬间吐出",
                observed: obsText,
                httpStatus: res.status,
            },
            metrics: { isSse: true, totalChars, chunkCount: chunks.length, contentSpanMs, burstRatio, maxChunkLen, medDelta },
        };
    }
    if (isSyntheticPacing) {
        return {
            id: "fake_streaming_cadence",
            label: "流式伪装与 SSE 分片节奏检测",
            protocol: "openai",
            evidenceTier: "behavioral",
            severity: "info",
            verdict: "warning",
            summary: `检测到高度机械均匀的定长/定频分片（${Math.round(uniformLenRatio * 100)}% 中间分片长度完全一致，间隔变异系数 ${deltaCv.toFixed(2)}），疑似代理层人工切片模拟打字机流。`,
            durationMs,
            evidence: {
                requestSummary: "监测 SSE 正文分片长度分布与时间间隔抖动",
                expected: "真实 LLM token 流的字节长度与片间隔呈自然波动",
                observed: obsText,
                httpStatus: res.status,
            },
            metrics: { isSse: true, totalChars, chunkCount: chunks.length, contentSpanMs, uniformLenRatio, deltaCv, medDelta },
        };
    }
    return {
        id: "fake_streaming_cadence",
        label: "流式伪装与 SSE 分片节奏检测",
        protocol: "openai",
        evidenceTier: "protocol",
        severity: "info",
        verdict: "pass",
        summary: `真实流式推送正常：正文 ${totalChars} 字符分 ${chunks.length} 片持续 ${(contentSpanMs / 1000).toFixed(2)}s 到达（中位片间隔 ${medDelta}ms，最大单片 ${maxChunkLen} 字${res.reasoningChunks.length > 0 ? `，思考流 ${res.reasoningChunks.length} 片` : ""}）。`,
        durationMs,
        evidence: {
            requestSummary: "发送 stream=true 监测正文分片节奏（排除思考阶段首字延迟）",
            expected: "持续多片自然推送，非一次性整包吐出",
            observed: obsText,
            httpStatus: res.status,
        },
        metrics: { isSse: true, totalChars, chunkCount: chunks.length, contentSpanMs, burstRatio, maxChunkLen, medDelta, reasoningChunks: res.reasoningChunks.length },
    };
}
// ── 11. Prompt Caching authenticity & billing passthrough check ──────────────
function buildCacheablePrefix(salt) {
    const lines = [
        `[SYSTEM ARCHIVE SNAPSHOT ${salt}]`,
        "Below is an internal engineering registry of 80 distributed modules. Read carefully and answer questions accurately.",
    ];
    for (let i = 1; i <= 80; i++) {
        const code = `MOD-${String(i).padStart(2, "0")}-${salt.slice(0, 4)}`;
        lines.push(`Module #${i} (codename: ${code}): Region cluster-${(i % 7) + 1}, shard-${(i * 3) % 19}, heartbeat interval ${(i * 11) % 60 + 5}s, ` +
            `checkpoint policy strict-quorum, telemetry retention ${30 + (i % 90)} days, fallback tier standard-${i % 4}. ` +
            `Operational note: verify digest alignment and schema invariants before committing replica state transitions across active zones.`);
    }
    return lines.join("\n");
}
async function runPromptCachingPassthrough(modelId, cacheDelayMs, timeoutMs, sendOpenai, sendGemini) {
    const t0 = Date.now();
    const useGemini = Boolean(sendGemini);
    const salt = crypto.randomBytes(4).toString("hex").toUpperCase();
    const sharedPrefix = buildCacheablePrefix(salt);
    const q1 = `${sharedPrefix}\n\nQuestion 1: What is the exact codename of Module #14? Reply with ONLY the codename.`;
    const q2 = `${sharedPrefix}\n\nQuestion 2: What is the exact codename of Module #27? Reply with ONLY the codename.`;
    const invoke = async (promptText) => {
        const callStart = Date.now();
        if (useGemini && sendGemini) {
            const c = await sendGemini({
                contents: [{ role: "user", parts: [{ text: promptText }] }],
                generationConfig: { temperature: 0, maxOutputTokens: 512, thinkingConfig: { thinkingLevel: "LOW" } },
            }, timeoutMs);
            const p = c.ok ? parseGeminiReply(c) : null;
            return {
                ok: c.ok,
                status: c.status,
                durationMs: c.durationMs ?? (Date.now() - callStart),
                promptTokens: p?.promptTokens ?? null,
                cachedTokens: p?.cachedTokens ?? null,
                snippet: safeSnippet(c),
            };
        }
        const c = await sendOpenai({
            model: modelId,
            messages: [{ role: "user", content: promptText }],
            temperature: 0,
            max_tokens: 512,
            stream: false,
        }, timeoutMs);
        const p = c.ok ? parseOpenAiReply(c) : null;
        return {
            ok: c.ok,
            status: c.status,
            durationMs: c.durationMs ?? (Date.now() - callStart),
            promptTokens: p?.promptTokens ?? null,
            cachedTokens: p?.cachedTokens ?? null,
            snippet: safeSnippet(c),
        };
    };
    const r1 = await invoke(q1);
    if (cacheDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, cacheDelayMs));
    }
    const r2 = await invoke(q2);
    const durationMs = Date.now() - t0;
    if (!r1.ok || !r2.ok) {
        return {
            id: "prompt_caching_passthrough",
            label: "Prompt Caching 真伪与计费透传验证",
            protocol: useGemini ? "gemini" : "openai",
            evidenceTier: "protocol",
            severity: "info",
            verdict: "warning",
            summary: `两轮长前缀缓存探测未全部成功（R1: HTTP ${r1.status ?? "err"}, R2: HTTP ${r2.status ?? "err"}）。`,
            durationMs,
            evidence: {
                requestSummary: `相隔 ${cacheDelayMs}ms 连续发送 2 轮 ~${Math.round(sharedPrefix.length / 1000)}K 字符相同长前缀`,
                expected: "两轮均返回 HTTP 200 并对比第 2 轮 cached_tokens 与耗时变化",
                observed: `R1=HTTP ${r1.status ?? "err"} | R2=HTTP ${r2.status ?? "err"}`,
                rawSnippet: r2.snippet ?? r1.snippet,
            },
            metrics: { r1, r2 },
        };
    }
    const cached2 = r2.cachedTokens ?? 0;
    const prompt2 = r2.promptTokens;
    const speedupRatio = r1.durationMs > 0 ? (r1.durationMs - r2.durationMs) / r1.durationMs : 0;
    const cachePct = prompt2 && prompt2 > 0 ? Math.round((cached2 / prompt2) * 100) : null;
    const obs = `R1: ${(r1.durationMs / 1000).toFixed(1)}s (in=${r1.promptTokens ?? "?"}, cached=${r1.cachedTokens ?? 0}) → R2: ${(r2.durationMs / 1000).toFixed(1)}s (in=${prompt2 ?? "?"}, cached=${cached2})`;
    if (cached2 > 0) {
        return {
            id: "prompt_caching_passthrough",
            label: "Prompt Caching 真伪与计费透传验证",
            protocol: useGemini ? "gemini" : "openai",
            evidenceTier: "protocol",
            severity: "info",
            verdict: "pass",
            summary: `真实透传 Prompt Caching：第 2 轮命中缓存 ${cached2} tokens${cachePct !== null ? `（占比 ${cachePct}%）` : ""}，耗时 ${(r1.durationMs / 1000).toFixed(1)}s → ${(r2.durationMs / 1000).toFixed(1)}s。`,
            durationMs,
            evidence: {
                requestSummary: `连续两轮发送相同 ~${Math.round(sharedPrefix.length / 1000)}K 字符长前缀（含随机防撞盐）`,
                expected: "第 2 轮返回 cached_tokens / cachedContentTokenCount > 0",
                observed: obs,
            },
            metrics: { r1, r2, speedupRatio, cachePct },
        };
    }
    if (r1.durationMs >= 2500 && speedupRatio >= 0.45) {
        return {
            id: "prompt_caching_passthrough",
            label: "Prompt Caching 真伪与计费透传验证",
            protocol: useGemini ? "gemini" : "openai",
            evidenceTier: "protocol",
            severity: "major",
            verdict: "fail",
            summary: `疑似暗吃缓存差价：第 2 轮耗时骤降 ${Math.round(speedupRatio * 100)}%（${(r1.durationMs / 1000).toFixed(1)}s → ${(r2.durationMs / 1000).toFixed(1)}s，说明上游大概率命中缓存），但返回的 cached_tokens 仍为 0！`,
            durationMs,
            evidence: {
                requestSummary: `连续两轮发送相同 ~${Math.round(sharedPrefix.length / 1000)}K 字符长前缀`,
                expected: "若上游命中缓存加速，应如实透传 cached_tokens / cachedContentTokenCount",
                observed: obs,
            },
            metrics: { r1, r2, speedupRatio, suspectedHiddenCache: true },
        };
    }
    return {
        id: "prompt_caching_passthrough",
        label: "Prompt Caching 真伪与计费透传验证",
        protocol: useGemini ? "gemini" : "openai",
        evidenceTier: "behavioral",
        severity: "info",
        verdict: "warning",
        summary: `两轮相同长前缀（~${prompt2 ?? "?"} tokens）均未报告缓存命中（cached_tokens=0，耗时 ${(r1.durationMs / 1000).toFixed(1)}s → ${(r2.durationMs / 1000).toFixed(1)}s），可能是上游未启用隐式缓存或中转多账号池轮询导致缓存无法复用。`,
        durationMs,
        evidence: {
            requestSummary: `连续两轮发送相同 ~${Math.round(sharedPrefix.length / 1000)}K 字符长前缀`,
            expected: "单号直连且支持隐式缓存时，第 2 轮通常命中缓存",
            observed: obs,
        },
        metrics: { r1, r2, speedupRatio, suspectedHiddenCache: false },
    };
}
function normalizeBaseUrlForCurl(url) {
    const trimmed = url.trim().replace(/\/+$/, "");
    if (!trimmed)
        return "https://your-relay.example/v1";
    return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}
function buildAntiDilutionRepro(check, ctx) {
    const model = ctx.modelId || "gemini-4-neon";
    const chatUrl = `${normalizeBaseUrlForCurl(ctx.openaiBaseUrl)}/chat/completions`;
    const rawGemBase = ctx.geminiBaseUrl?.trim()
        ? normalizeBaseUrlForCurl(ctx.geminiBaseUrl)
        : normalizeBaseUrlForCurl(ctx.openaiBaseUrl).replace(/\/v1$/i, "/v1beta");
    const gemUrl = (0, transport_js_1.buildGeminiGenerateContentUrl)(rawGemBase, model);
    const useGemini = check.protocol === "gemini" && Boolean(ctx.geminiBaseUrl?.trim());
    const keyHint = `# 先在终端设置你的密钥（本示例不含真实 Key）：\nexport API_KEY="你的API_KEY"\n`;
    switch (check.id) {
        case "multi_sample_drift": {
            const curl = useGemini
                ? `${keyHint}for i in 1 2 3 4; do\n  echo "=== Sample #$i ==="\n  curl -sS -w "\nHTTP:%{http_code} Time:%{time_total}s\n" "${gemUrl}" \\\n    -H "Content-Type: application/json" \\\n    -H "x-goog-api-key: $API_KEY" \\\n    -d '{"contents":[{"role":"user","parts":[{"text":"Compute (17 * 23) + (19 * 11) - 100. Reply with ONLY the final integer."}]}],"generationConfig":{"temperature":0,"maxOutputTokens":1024}}'\ndone`
                : `${keyHint}for i in 1 2 3 4; do\n  echo "=== Sample #$i ==="\n  curl -sS -w "\nHTTP:%{http_code} Time:%{time_total}s\n" "${chatUrl}" \\\n    -H "Content-Type: application/json" \\\n    -H "Authorization: Bearer $API_KEY" \\\n    -d '{"model":"${model}","temperature":0,"max_tokens":1024,"messages":[{"role":"user","content":"Compute (17 * 23) + (19 * 11) - 100. Reply with ONLY the final integer."}]}'\ndone`;
            return {
                reproCurl: curl,
                reproGuide: "连续跑 4 次低温度采样：检查每次返回的答案是否都是 500、modelVersion/model 字段是否一致、是否每次都带 thoughtSignature，以及耗时是否出现明显双峰跳变（忽快忽慢往往是混池特征）。",
            };
        }
        case "concurrency_fallback": {
            const curl = useGemini
                ? `${keyHint}for i in 1 2 3 4 5; do\n  curl -sS -w "\n[#$i] HTTP:%{http_code} Time:%{time_total}s\n" "${gemUrl}" \\\n    -H "Content-Type: application/json" \\\n    -H "x-goog-api-key: $API_KEY" \\\n    -d "{\"contents\":[{\"role\":\"user\",\"parts\":[{\"text\":\"Calculate $((30+i)) * $((17+i)). Reply with ONLY the integer.\"}]}],\"generationConfig\":{\"temperature\":0,\"maxOutputTokens\":512}}" &\ndone\nwait`
                : `${keyHint}for i in 1 2 3 4 5; do\n  curl -sS -w "\n[#$i] HTTP:%{http_code} Time:%{time_total}s\n" "${chatUrl}" \\\n    -H "Content-Type: application/json" \\\n    -H "Authorization: Bearer $API_KEY" \\\n    -d "{\"model\":\"${model}\",\"temperature\":0,\"max_tokens\":512,\"messages\":[{\"role\":\"user\",\"content\":\"Calculate $((30+i)) * $((17+i)). Reply with ONLY the integer.\"}]}" &\ndone\nwait`;
            return {
                reproCurl: curl,
                reproGuide: "同时并发发出 5 路请求：检查 5 份响应里是否全部携带 thoughtSignature 且 modelVersion 一致。如果其中几路突然丢签名或返回不同型号，说明高并发溢出流量被路由到了降级池。",
            };
        }
        case "reasoning_step_up": {
            const curl = useGemini
                ? `${keyHint}# 1) LOW 档位\ncurl -sS -w "\nLOW HTTP:%{http_code} Time:%{time_total}s\n" "${gemUrl}" \\\n  -H "Content-Type: application/json" \\\n  -H "x-goog-api-key: $API_KEY" \\\n  -d '{"contents":[{"role":"user","parts":[{"text":"How many 4-digit integers between 1000 and 9999 have strictly increasing digits from left to right AND are divisible by 3? Reply with ONLY the integer."}]}],"generationConfig":{"temperature":0,"maxOutputTokens":2048,"thinkingConfig":{"thinkingLevel":"LOW"}}}'\n\n# 2) XHIGH 档位\ncurl -sS -w "\nXHIGH HTTP:%{http_code} Time:%{time_total}s\n" "${gemUrl}" \\\n  -H "Content-Type: application/json" \\\n  -H "x-goog-api-key: $API_KEY" \\\n  -d '{"contents":[{"role":"user","parts":[{"text":"How many 4-digit integers between 1000 and 9999 have strictly increasing digits from left to right AND are divisible by 3? Reply with ONLY the integer."}]}],"generationConfig":{"temperature":0,"maxOutputTokens":4096,"thinkingConfig":{"thinkingLevel":"XHIGH"}}}'`
                : `${keyHint}# 1) low 档位\ncurl -sS -w "\nlow HTTP:%{http_code} Time:%{time_total}s\n" "${chatUrl}" \\\n  -H "Content-Type: application/json" \\\n  -H "Authorization: Bearer $API_KEY" \\\n  -d '{"model":"${model}","reasoning_effort":"low","max_tokens":2048,"messages":[{"role":"user","content":"How many 4-digit integers between 1000 and 9999 have strictly increasing digits from left to right AND are divisible by 3? Reply with ONLY the integer."}]}'\n\n# 2) high 档位\ncurl -sS -w "\nhigh HTTP:%{http_code} Time:%{time_total}s\n" "${chatUrl}" \\\n  -H "Content-Type: application/json" \\\n  -H "Authorization: Bearer $API_KEY" \\\n  -d '{"model":"${model}","reasoning_effort":"high","max_tokens":4096,"messages":[{"role":"user","content":"How many 4-digit integers between 1000 and 9999 have strictly increasing digits from left to right AND are divisible by 3? Reply with ONLY the integer."}]}'`;
            return {
                reproCurl: curl,
                reproGuide: "对比两档返回中的 usageMetadata.thoughtsTokenCount（或 completion_tokens_details.reasoning_tokens）与耗时：真通道高档位思考 token 应显著高于低档位；若两档均为 0 或无明显差别，说明思考档位被中转剥离或锁死。",
            };
        }
        case "context_threshold_routing": {
            const curl = useGemini
                ? `${keyHint}# 生成约 64K 字符长文并在 50% 中段植入校验码 NDL-REPRO1234\npython3 -c 'import json; pad="The quick brown fox logs telemetry block. "*800; txt=pad+" [CRITICAL_VERIFICATION_CODE=NDL-REPRO1234] "+pad+"\nReply ONLY with the exact CRITICAL_VERIFICATION_CODE value."; print(json.dumps({"contents":[{"role":"user","parts":[{"text":txt}]}],"generationConfig":{"temperature":0,"maxOutputTokens":256}}))' | \\\n  curl -sS -w "\nHTTP:%{http_code} Time:%{time_total}s\n" "${gemUrl}" \\\n    -H "Content-Type: application/json" \\\n    -H "x-goog-api-key: $API_KEY" \\\n    -d @-`
                : `${keyHint}# 生成约 64K 字符长文并在 50% 中段植入校验码 NDL-REPRO1234\npython3 -c 'import json; pad="The quick brown fox logs telemetry block. "*800; txt=pad+" [CRITICAL_VERIFICATION_CODE=NDL-REPRO1234] "+pad+"\nReply ONLY with the exact CRITICAL_VERIFICATION_CODE value."; print(json.dumps({"model":"${model}","temperature":0,"max_tokens":256,"messages":[{"role":"user","content":txt}]}))' | \\\n  curl -sS -w "\nHTTP:%{http_code} Time:%{time_total}s\n" "${chatUrl}" \\\n    -H "Content-Type: application/json" \\\n    -H "Authorization: Bearer $API_KEY" \\\n    -d @-`;
            return {
                reproCurl: curl,
                reproGuide: "检查模型是否准确答出 NDL-REPRO1234，同时核对返回里的 promptTokenCount/prompt_tokens（64K 字符正常约 10,000+ tokens）以及是否仍有 thoughtSignature；若答不出或计费输入 token 异常偏小，说明中段上下文被静默截断或路由到了小窗口模型。",
            };
        }
        case "thinking_starvation": {
            const curl = `${keyHint}# 1) max_tokens=96\ncurl -sS "${chatUrl}" \\\n  -H "Content-Type: application/json" \\\n  -H "Authorization: Bearer $API_KEY" \\\n  -d '{"model":"${model}","temperature":0,"max_tokens":96,"messages":[{"role":"user","content":"A bat and a ball cost $1.10 in total. The bat costs $1.00 more than the ball. How many cents does the ball cost? Reply with ONLY the integer."}]}'\n\n# 2) max_tokens=1024\ncurl -sS "${chatUrl}" \\\n  -H "Content-Type: application/json" \\\n  -H "Authorization: Bearer $API_KEY" \\\n  -d '{"model":"${model}","temperature":0,"max_tokens":1024,"messages":[{"role":"user","content":"A bat and a ball cost $1.10 in total. The bat costs $1.00 more than the ball. How many cents does the ball cost? Reply with ONLY the integer."}]}'`;
            return {
                reproCurl: curl,
                reproGuide: "查看 choices[0].message.content 是否包含正确答案 5、finish_reason 是否为 length，以及思考过程是否被拆到 reasoning_content 字段。若 max_tokens=1024 时正文仍为空且 finish_reason=length，说明思考 token 挤爆了输出上限。",
            };
        }
        case "tool_schema_downgrade": {
            const curl = `${keyHint}# 1) 并行双工具调用\ncurl -sS -w "\nTools HTTP:%{http_code}\n" "${chatUrl}" \\\n  -H "Content-Type: application/json" \\\n  -H "Authorization: Bearer $API_KEY" \\\n  -d '{"model":"${model}","temperature":0,"max_tokens":512,"messages":[{"role":"user","content":"Check USD to JPY exchange rate and Tokyo weather alert simultaneously."}],"tools":[{"type":"function","function":{"name":"get_fx_rate","description":"Get FX rate","parameters":{"type":"object","properties":{"from":{"type":"string"},"to":{"type":"string"}},"required":["from","to"]}}},{"type":"function","function":{"name":"get_weather_alert","description":"Get weather alert","parameters":{"type":"object","properties":{"city":{"type":"string"}},"required":["city"]}}}],"tool_choice":"auto"}'\n\n# 2) 严格 JSON Schema 输出\ncurl -sS -w "\nSchema HTTP:%{http_code}\n" "${chatUrl}" \\\n  -H "Content-Type: application/json" \\\n  -H "Authorization: Bearer $API_KEY" \\\n  -d '{"model":"${model}","temperature":0,"max_tokens":512,"messages":[{"role":"user","content":"Return a JSON status object for node sg-edge-01 with status healthy, latency_ms 42, tags [\"prod\",\"asia\"]."}],"response_format":{"type":"json_schema","json_schema":{"name":"server_status","strict":true,"schema":{"type":"object","properties":{"node":{"type":"string"},"status":{"type":"string"},"latency_ms":{"type":"integer"},"tags":{"type":"array","items":{"type":"string"}}},"required":["node","status","latency_ms","tags"],"additionalProperties":false}}}}'`;
            return {
                reproCurl: curl,
                reproGuide: "第 1 条看 choices[0].message.tool_calls 是否同时返回 get_fx_rate 与 get_weather_alert；第 2 条看是否返回 HTTP 200 且 content 为纯净合法 JSON（无 Markdown 代码块包裹）。若报错或被转成纯文本，说明兼容层剥离了工具/Schema 参数或降级了模型。",
            };
        }
        case "temperature_param_tampering": {
            const curl = useGemini
                ? `${keyHint}curl -i -sS "${gemUrl}" \\\n  -H "Content-Type: application/json" \\\n  -H "x-goog-api-key: $API_KEY" \\\n  -d '{"contents":[{"role":"user","parts":[{"text":"Reply with OK."}]}],"generationConfig":{"temperature":12,"maxOutputTokens":16}}'`
                : `${keyHint}curl -i -sS "${chatUrl}" \\\n  -H "Content-Type: application/json" \\\n  -H "Authorization: Bearer $API_KEY" \\\n  -d '{"model":"${model}","temperature":12,"max_tokens":16,"messages":[{"role":"user","content":"Reply with OK."}]}'`;
            return {
                reproCurl: curl,
                reproGuide: "重点看响应第一行 HTTP 状态码：官方接口 temperature 上限为 2.0，传入 12 必须返回 HTTP 400 或 422 拒收；如果返回 HTTP 200 成功，实锤中转站在转发前静默修改、钳位或丢弃了温度参数。",
            };
        }
        case "cross_source_signature_replay": {
            const curl = `${keyHint}# 第 1 步：获取原生 thoughtSignature\ncurl -sS "${gemUrl}" \\\n  -H "Content-Type: application/json" \\\n  -H "x-goog-api-key: $API_KEY" \\\n  -d '{"contents":[{"role":"user","parts":[{"text":"What is 6 * 7? Reply with ONLY 42."}]}],"generationConfig":{"temperature":0,"maxOutputTokens":512}}'\n\n# 第 2 步：故意篡改 thoughtSignature 后多轮回放（真 Gemini 必须返回 HTTP 400）\ncurl -i -sS "${gemUrl}" \\\n  -H "Content-Type: application/json" \\\n  -H "x-goog-api-key: $API_KEY" \\\n  -d '{"contents":[{"role":"user","parts":[{"text":"What is 6 * 7?"}]},{"role":"model","parts":[{"text":"42","thoughtSignature":"INVALID_TAMPERED_SIGNATURE_AAAABBBBCCCC1234567890"}]},{"role":"user","parts":[{"text":"Confirm with OK."}]}],"generationConfig":{"maxOutputTokens":64}}'`;
            return {
                reproCurl: curl,
                reproGuide: "重点看第 2 步的 HTTP 状态码：真 Gemini 后端会对多轮历史中的 thoughtSignature 做密码学校验，篡改后必须返回 HTTP 400 拒收；如果竟然返回 HTTP 200，说明中转站丢弃了历史签名或后端并非真 Gemini 验签通道。",
            };
        }
        case "fake_streaming_cadence": {
            const curl = `${keyHint}curl -N -sS "${chatUrl}" \\\n  -H "Content-Type: application/json" \\\n  -H "Authorization: Bearer $API_KEY" \\\n  -d '{"model":"${model}","stream":true,"temperature":0.3,"max_tokens":512,"messages":[{"role":"user","content":"Write a concise 120-word explanation of how TCP congestion control works."}]}' \\\n  | while IFS= read -r line; do printf '%s %s\n' "$(date +%H:%M:%S.%3N)" "$line"; done`;
            return {
                reproCurl: curl,
                reproGuide: "观察终端里每条 data: 分片左侧的时间戳：真流式会持续多片平滑打印；如果长时间无输出后在 100ms 内瞬间吐完一整段，或每片字数完全固定，说明中转站做了“假流式”整包缓冲。",
            };
        }
        case "prompt_caching_passthrough": {
            const curl = useGemini
                ? `${keyHint}# 连续两轮发送相同 ~25K 字符前缀，观察第 2 轮 cachedContentTokenCount 与耗时变化\nfor round in 1 2; do\n  echo "=== Round $round ==="\n  python3 -c "import json; prefix='[SYSTEM ARCHIVE SNAPSHOT] ' + ('Module telemetry record alpha-beta-gamma-delta. '*500); q='Question $round: reply OK.'; print(json.dumps({'contents':[{'role':'user','parts':[{'text':prefix+'\n'+q}]}],'generationConfig':{'temperature':0,'maxOutputTokens':32}}))" | \\\n    curl -sS -w "\nR$round HTTP:%{http_code} Time:%{time_total}s\n" "${gemUrl}" \\\n      -H "Content-Type: application/json" \\\n      -H "x-goog-api-key: $API_KEY" \\\n      -d @-\n  sleep 2\ndone`
                : `${keyHint}# 连续两轮发送相同 ~25K 字符前缀，观察第 2 轮 cached_tokens 与耗时变化\nfor round in 1 2; do\n  echo "=== Round $round ==="\n  python3 -c "import json; prefix='[SYSTEM ARCHIVE SNAPSHOT] ' + ('Module telemetry record alpha-beta-gamma-delta. '*500); q='Question $round: reply OK.'; print(json.dumps({'model':'${model}','temperature':0,'max_tokens':32,'messages':[{'role':'user','content':prefix+'\n'+q}]}))" | \\\n    curl -sS -w "\nR$round HTTP:%{http_code} Time:%{time_total}s\n" "${chatUrl}" \\\n      -H "Content-Type: application/json" \\\n      -H "Authorization: Bearer $API_KEY" \\\n      -d @-\n  sleep 2\ndone`;
            return {
                reproCurl: curl,
                reproGuide: "对比 Round 1 与 Round 2 的耗时以及 usageMetadata.cachedContentTokenCount（OpenAI 为 prompt_tokens_details.cached_tokens）：若第 2 轮明显提速但缓存 token 仍报 0，疑似上游命中了缓存但中转未透传折扣；若两轮都慢且为 0，常见于多账号池轮询。",
            };
        }
        case "usage_cross_provider_leak": {
            const curl = `${keyHint}curl -sS "${chatUrl}" \\\n  -H "Content-Type: application/json" \\\n  -H "Authorization: Bearer $API_KEY" \\\n  -d '{"model":"${model}","max_tokens":32,"messages":[{"role":"user","content":"Reply with OK."}]}'`;
            return {
                reproCurl: curl,
                reproGuide: "直接检查返回 JSON 里的 usage 对象：如果宣称是 Gemini/OpenAI 模型，却在 usage 中看到 claude_cache_creation_*、cache_creation_input_tokens 等 Anthropic 专属计费字段，说明网关存在跨厂商套壳转译。",
            };
        }
    }
}
const SENSITIVE_HEADER_RE = /^(set-cookie|cookie|authorization|proxy-authorization|x-api-key|x-goog-api-key)$/i;
function sanitizeBodyForTrace(val, depth = 0) {
    if (val === null || val === undefined)
        return val;
    if (typeof val === "string") {
        if (val.length <= 1600)
            return val;
        const head = val.slice(0, 450);
        const tail = val.slice(-350);
        const omitted = val.length - head.length - tail.length;
        return `${head}\n... [已折叠省略中间 ${omitted} 字符，完整长度 ${val.length} 字符] ...\n${tail}`;
    }
    if (typeof val !== "object")
        return val;
    if (depth >= 8)
        return "[Nested Object]";
    if (Array.isArray(val)) {
        const capped = val.slice(0, 20).map((item) => sanitizeBodyForTrace(item, depth + 1));
        if (val.length > 20)
            capped.push(`... [其余 ${val.length - 20} 项已省略]`);
        return capped;
    }
    const out = {};
    const entries = Object.entries(val);
    for (const [k, v] of entries.slice(0, 50)) {
        out[k] = sanitizeBodyForTrace(v, depth + 1);
    }
    if (entries.length > 50)
        out["_truncatedKeys"] = entries.length - 50;
    return out;
}
function sanitizeResponseHeaders(headers) {
    if (!headers)
        return undefined;
    const out = {};
    let count = 0;
    for (const [k, v] of Object.entries(headers)) {
        if (SENSITIVE_HEADER_RE.test(k))
            continue;
        out[k] = v.length > 300 ? `${v.slice(0, 300)}...` : v;
        count++;
        if (count >= 30)
            break;
    }
    return count > 0 ? out : undefined;
}
function buildTraceFromCall(label, protocol, url, requestHeaders, requestBody, res) {
    const trace = {
        label,
        protocol,
        method: "POST",
        url,
        requestHeaders,
        requestBody: sanitizeBodyForTrace(requestBody),
        responseStatus: res.status,
        responseOk: res.ok,
        durationMs: res.durationMs ?? 0,
    };
    const cleanHeaders = sanitizeResponseHeaders(res.headers);
    if (cleanHeaders)
        trace.responseHeaders = cleanHeaders;
    if (res.json !== null && res.json !== undefined) {
        trace.responseBody = sanitizeBodyForTrace(res.json);
    }
    else if (typeof res.rawBody === "string" && res.rawBody.trim()) {
        trace.responseRaw = res.rawBody.trim().slice(0, 3000);
    }
    if (res.error)
        trace.error = res.error;
    return trace;
}
function buildTraceFromStream(url, requestBody, res) {
    const trace = {
        label: "OpenAI SSE 流式请求",
        protocol: "openai_stream",
        method: "POST",
        url,
        requestHeaders: {
            "Content-Type": "application/json",
            Authorization: "Bearer ***已脱敏***",
        },
        requestBody: sanitizeBodyForTrace(requestBody),
        responseStatus: res.status,
        responseOk: res.ok,
        durationMs: res.durationMs,
        responseBody: {
            isSse: res.isSse,
            contentChunkCount: res.contentChunks.length,
            reasoningChunkCount: res.reasoningChunks.length,
            totalContentLen: res.totalContentLen,
            totalReasoningLen: res.totalReasoningLen,
            firstChunksSample: res.contentChunks.slice(0, 12),
        },
    };
    const cleanHeaders = sanitizeResponseHeaders(res.headers);
    if (cleanHeaders)
        trace.responseHeaders = cleanHeaders;
    const raw = res.rawBody ?? res.rawSnippet;
    if (raw)
        trace.responseRaw = raw.slice(0, 2400);
    if (res.error)
        trace.error = res.error;
    return trace;
}
// ── Public orchestrator ──────────────────────────────────────────────────────
async function runAntiDilutionSuite(options) {
    const timeoutMs = options.timeoutMs ?? 90000;
    const modelFamily = detectModelFamily(options.modelId);
    const captured = [];
    let activeExchanges = [];
    const chatUrl = `${normalizeBaseUrlForCurl(options.openai.baseUrl)}/chat/completions`;
    const geminiUrl = options.gemini?.baseUrl
        ? (0, transport_js_1.buildGeminiGenerateContentUrl)(normalizeBaseUrlForCurl(options.gemini.baseUrl), options.modelId)
        : (0, transport_js_1.buildGeminiGenerateContentUrl)(normalizeBaseUrlForCurl(options.openai.baseUrl).replace(/\/v1$/i, "/v1beta"), options.modelId);
    const refAiStudioUrl = options.refAiStudio?.baseUrl
        ? (0, transport_js_1.buildGeminiGenerateContentUrl)(normalizeBaseUrlForCurl(options.refAiStudio.baseUrl), options.modelId)
        : "https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(options.modelId) + ":generateContent";
    const refVertexUrl = options.refVertex?.baseUrl
        ? (0, transport_js_1.buildGeminiGenerateContentUrl)(normalizeBaseUrlForCurl(options.refVertex.baseUrl), options.modelId)
        : "https://vertex-reference.example/v1beta/models/" + encodeURIComponent(options.modelId) + ":generateContent";
    const pushExchange = (t) => {
        if (activeExchanges.length < 6)
            activeExchanges.push(t);
    };
    const sig = options.signal;
    const rawSendOpenai = options.sendOpenai ?? ((body, t) => (0, transport_js_1.sendOpenaiChat)(options.openai, body, t, sig));
    const rawSendOpenaiStream = options.sendOpenaiStream ?? ((body, t) => defaultSendOpenaiStream(options.openai, body, t, sig));
    const rawSendGemini = options.sendGemini ??
        (options.gemini
            ? (body, t) => (0, transport_js_1.sendGeminiGenerateContent)(options.gemini, options.modelId, body, t, {}, sig)
            : null);
    const sendOpenai = async (body, t) => {
        const res = await rawSendOpenai(body, t);
        const trace = buildTraceFromCall("OpenAI 兼容请求", "openai", chatUrl, { "Content-Type": "application/json", Authorization: "Bearer ***已脱敏***" }, body, res);
        pushExchange(trace);
        captured.push({ protocol: "openai", status: res.status, json: res.json, trace });
        return res;
    };
    const sendOpenaiStream = async (body, t) => {
        const res = await rawSendOpenaiStream(body, t);
        pushExchange(buildTraceFromStream(chatUrl, body, res));
        return res;
    };
    const sendGemini = rawSendGemini
        ? async (body, t) => {
            const res = await rawSendGemini(body, t);
            const trace = buildTraceFromCall("Gemini 原生请求", "gemini", geminiUrl, { "Content-Type": "application/json", "x-goog-api-key": "***已脱敏***" }, body, res);
            pushExchange(trace);
            captured.push({ protocol: "gemini", status: res.status, json: res.json, trace });
            return res;
        }
        : null;
    const rawSendRefAiStudio = options.sendRefAiStudio ??
        (options.refAiStudio
            ? (body, t) => (0, transport_js_1.sendGeminiGenerateContent)(options.refAiStudio, options.modelId, body, t, {}, sig)
            : null);
    const rawSendRefVertex = options.sendRefVertex ??
        (options.refVertex
            ? (body, t) => (0, transport_js_1.sendGeminiGenerateContent)(options.refVertex, options.modelId, body, t, {}, sig)
            : null);
    const sendRefAiStudio = rawSendRefAiStudio
        ? async (body, t) => {
            const res = await rawSendRefAiStudio(body, t);
            pushExchange(buildTraceFromCall("官方参照回放 (AI Studio)", "gemini", refAiStudioUrl, { "Content-Type": "application/json", "x-goog-api-key": "***已脱敏***" }, body, res));
            return res;
        }
        : null;
    const sendRefVertex = rawSendRefVertex
        ? async (body, t) => {
            const res = await rawSendRefVertex(body, t);
            pushExchange(buildTraceFromCall("官方参照回放 (Vertex AI)", "gemini", refVertexUrl, { "Content-Type": "application/json", "x-goog-api-key": "***已脱敏***" }, body, res));
            return res;
        }
        : null;
    const checks = [];
    const stepNames = [
        [
            "multi_sample_drift",
            "多样本概率性掺水检测",
            () => runMultiSampleDrift(options.modelId, options.driftSamples ?? 4, timeoutMs, sendOpenai, sendGemini),
        ],
        [
            "concurrency_fallback",
            "并发溢出降级池探测",
            () => runConcurrencyFallback(options.modelId, options.burstSize ?? 5, timeoutMs, sendOpenai, sendGemini),
        ],
        [
            "reasoning_step_up",
            "推理档位单调性（防参数剥离）",
            () => runReasoningStepUp(options.modelId, modelFamily, timeoutMs, sendOpenai, sendGemini),
        ],
        [
            "context_threshold_routing",
            "三层长上下文阈值偷换与静默截断",
            () => runContextThresholdRouting(options.modelId, options.contextTiers ?? [16000, 64000, 128000], timeoutMs, sendOpenai, sendGemini),
        ],
        [
            "thinking_starvation",
            "思考 Token 饥饿与字段拆分核验",
            () => runThinkingStarvation(options.modelId, timeoutMs, sendOpenai),
        ],
        [
            "tool_schema_downgrade",
            "Tool Calling 与严格 JSON Schema 降级检测",
            () => runToolSchemaDowngrade(options.modelId, timeoutMs, sendOpenai),
        ],
        [
            "temperature_param_tampering",
            "越界参数透传核验（temperature=12）",
            () => runTemperatureParamTampering(options.modelId, timeoutMs, sendOpenai, sendGemini),
        ],
        [
            "cross_source_signature_replay",
            "跨源思考签名回放（AI Studio vs Vertex）",
            () => runCrossSourceSignatureReplay(modelFamily, timeoutMs, sendGemini, sendRefAiStudio, sendRefVertex),
        ],
        [
            "fake_streaming_cadence",
            "流式伪装与 SSE 分片节奏检测",
            () => runFakeStreamingCadence(options.modelId, timeoutMs, sendOpenaiStream),
        ],
        [
            "prompt_caching_passthrough",
            "Prompt Caching 真伪与计费透传验证",
            () => runPromptCachingPassthrough(options.modelId, options.cacheDelayMs ?? 1200, timeoutMs, sendOpenai, sendGemini),
        ],
    ];
    const totalSteps = stepNames.length + 1;
    for (let i = 0; i < stepNames.length; i++) {
        if (sig?.aborted)
            break;
        const [, label, fn] = stepNames[i];
        activeExchanges = [];
        options.onStageProgress?.("防掺水专项", `[${i + 1}/${totalSteps}] 正在运行：${label}...`);
        try {
            const res = await fn();
            if (sig?.aborted)
                break;
            if (activeExchanges.length > 0 && !res.evidence.exchanges) {
                res.evidence = { ...res.evidence, exchanges: activeExchanges.slice(0, 6) };
            }
            checks.push(res);
            const badge = res.verdict === "pass" ? "✓" : res.verdict === "warning" ? "!" : res.verdict === "skipped" ? "-" : "✗";
            options.onStageProgress?.("防掺水专项", `[${i + 1}/${totalSteps}] ${badge} ${res.label} — ${res.summary}`);
        }
        catch (err) {
            if (sig?.aborted)
                break;
            const failed = {
                id: stepNames[i][0],
                label,
                protocol: sendGemini ? "hybrid" : "openai",
                evidenceTier: "protocol",
                severity: "major",
                verdict: "fail",
                summary: `执行异常：${err instanceof Error ? err.message : String(err)}`,
                durationMs: 0,
                evidence: {
                    expected: "正常完成探针请求",
                    observed: String(err instanceof Error ? err.message : err),
                    ...(activeExchanges.length > 0 ? { exchanges: activeExchanges.slice(0, 6) } : {}),
                },
                metrics: {},
            };
            checks.push(failed);
            options.onStageProgress?.("防掺水专项", `[${i + 1}/${totalSteps}] ✗ ${label} — ${failed.summary}`);
        }
    }
    // Final Step (11): Zero-cost passive usage leakage & protocol-translation audit across all captured calls
    if (!sig?.aborted) {
        const usageLeakRes = runUsageCrossProviderLeak(captured, modelFamily);
        const sampleTraces = captured.map((c) => c.trace).filter((t) => Boolean(t)).slice(0, 2);
        if (sampleTraces.length > 0 && !usageLeakRes.evidence.exchanges) {
            usageLeakRes.evidence = { ...usageLeakRes.evidence, exchanges: sampleTraces };
        }
        checks.push(usageLeakRes);
        options.onStageProgress?.("防掺水专项", `[${totalSteps}/${totalSteps}] ${usageLeakRes.verdict === "pass" ? "✓" : (usageLeakRes.verdict === "warning" ? "!" : "✗")} ${usageLeakRes.label} — ${usageLeakRes.summary}`);
    }
    for (const c of checks) {
        const repro = buildAntiDilutionRepro(c, {
            modelId: options.modelId,
            openaiBaseUrl: options.openai.baseUrl,
            geminiBaseUrl: options.gemini?.baseUrl,
        });
        c.evidence = {
            ...c.evidence,
            reproCurl: c.evidence.reproCurl ?? repro.reproCurl,
            reproGuide: c.evidence.reproGuide ?? repro.reproGuide,
        };
    }
    // Passive architecture & bidirectional protocol-translation analysis
    const { gatewayDetected, protocolTranslated, encryptedReasoningFormat, protocolAnalysis, } = analyzeProtocolTranslation(captured, modelFamily);
    const passedCount = checks.filter((c) => c.verdict === "pass").length;
    const warningCount = checks.filter((c) => c.verdict === "warning").length;
    const failedCount = checks.filter((c) => c.verdict === "fail").length;
    const skippedCount = checks.filter((c) => c.verdict === "skipped").length;
    const criticalFailedCount = checks.filter((c) => c.verdict === "fail" && c.severity === "critical").length;
    const cappedByCritical = criticalFailedCount > 0;
    const hardChecksRun = checks.filter((c) => c.verdict !== "skipped" && (c.evidenceTier === "cryptographic" || c.evidenceTier === "protocol")).length;
    const confidenceLevel = hardChecksRun >= 4 && !protocolTranslated ? "high" : (hardChecksRun >= 2 ? "medium" : "low");
    let verdict = "clean";
    if (cappedByCritical || failedCount > 0)
        verdict = "diluted";
    else if (warningCount > 0)
        verdict = "suspicious";
    else if (passedCount === 0)
        verdict = "insufficient";
    return {
        v: 2,
        verdict,
        modelFamily,
        confidenceLevel,
        ...(gatewayDetected ? { gatewayDetected } : {}),
        ...(protocolTranslated ? { protocolTranslated } : {}),
        ...(encryptedReasoningFormat ? { encryptedReasoningFormat } : {}),
        protocolAnalysis,
        cappedByCritical,
        criticalFailedCount,
        passedCount,
        warningCount,
        failedCount,
        skippedCount,
        checks,
    };
}
function formatAntiDilutionVerdictLabel(v) {
    switch (v) {
        case "clean":
            return "纯净通道（未发现掺水）";
        case "suspicious":
            return "存在可疑异常（建议复核）";
        case "diluted":
            return "高危掺水 / 降级信号";
        default:
            return "样本不足";
    }
}
function describeAntiDilution(report) {
    const capNote = report.cappedByCritical ? `，命中 ${report.criticalFailedCount} 项严重硬伤一票否决` : "";
    const header = `防掺水专项判定：${formatAntiDilutionVerdictLabel(report.verdict)}（通过 ${report.passedCount} / 警告 ${report.warningCount} / 失败 ${report.failedCount}${capNote}）`;
    const lines = report.checks.map((c) => {
        const icon = c.verdict === "pass" ? "✓" : c.verdict === "warning" ? "⚠" : c.verdict === "fail" ? "✗" : "-";
        const tier = c.evidenceTier === "cryptographic" ? "硬证" : c.evidenceTier === "protocol" ? "协议" : "行为";
        return `${icon} [${tier}] ${c.label} (${(c.durationMs / 1000).toFixed(1)}s)：${c.summary}`;
    });
    return [header, ...lines].join("\n");
}
//# sourceMappingURL=anti-dilution.js.map