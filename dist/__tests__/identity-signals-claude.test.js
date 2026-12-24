"use strict";
// v0.12.0 — Claude identity signals: tokenizer generation, signature header, API behaviour, output cap.
Object.defineProperty(exports, "__esModule", { value: true });
const vitest_1 = require("vitest");
const tokenizer_diff_js_1 = require("../identity-signals/tokenizer-diff.js");
const claude_tokenizer_class_js_1 = require("../identity-signals/claude-tokenizer-class.js");
const claude_signature_header_js_1 = require("../identity-signals/claude-signature-header.js");
const claude_api_behavior_js_1 = require("../identity-signals/claude-api-behavior.js");
const claude_output_cap_js_1 = require("../identity-signals/claude-output-cap.js");
/** Build probe results whose prompt_tokens reproduce `vector` on top of a reference of `ref` tokens. */
function itemsFor(vector, ref = 100) {
    return [
        { probeId: tokenizer_diff_js_1.TOKENIZER_DIFF_REF, status: "done", inputTokens: ref },
        ...Object.entries(vector).map(([probeId, d]) => ({ probeId, status: "done", inputTokens: ref + d })),
    ];
}
const err400 = (message) => ({ ok: false, status: 400, json: { type: "error", error: { type: "invalid_request_error", message } } });
const ok200 = { ok: true, status: 200, json: { content: [{ type: "text", text: "OK" }], stop_reason: "end_turn" } };
(0, vitest_1.describe)("tokenizer diff + Claude tokenizer class", () => {
    (0, vitest_1.it)("differences cancel a constant relay padding", () => {
        const padded = (0, tokenizer_diff_js_1.analyzeTokenizerDiff)(itemsFor(claude_tokenizer_class_js_1.CLAUDE_TOKENIZER_VECTORS.new, 2400));
        (0, vitest_1.expect)(padded.inflated).toBe(true);
        (0, vitest_1.expect)((0, claude_tokenizer_class_js_1.classifyClaudeTokenizer)(padded).tokenizer).toBe("new");
    });
    (0, vitest_1.it)("reads the old and new tokenizer exactly", () => {
        (0, vitest_1.expect)((0, claude_tokenizer_class_js_1.classifyClaudeTokenizer)((0, tokenizer_diff_js_1.analyzeTokenizerDiff)(itemsFor(claude_tokenizer_class_js_1.CLAUDE_TOKENIZER_VECTORS.old))).tokenizer).toBe("old");
        const c = (0, claude_tokenizer_class_js_1.classifyClaudeTokenizer)((0, tokenizer_diff_js_1.analyzeTokenizerDiff)(itemsFor(claude_tokenizer_class_js_1.CLAUDE_TOKENIZER_VECTORS.new)));
        (0, vitest_1.expect)(c).toMatchObject({ tokenizer: "new", evaluated: 16, newHits: 16 });
    });
    (0, vitest_1.it)("abstains on constant usage, too few items, no reference or a non-Claude vector", () => {
        const zero = Object.fromEntries(Object.keys(claude_tokenizer_class_js_1.CLAUDE_TOKENIZER_VECTORS.new).map((k) => [k, 0]));
        (0, vitest_1.expect)((0, claude_tokenizer_class_js_1.classifyClaudeTokenizer)((0, tokenizer_diff_js_1.analyzeTokenizerDiff)(itemsFor(zero))).reason).toBe("all_zero");
        const few = Object.fromEntries(Object.entries(claude_tokenizer_class_js_1.CLAUDE_TOKENIZER_VECTORS.new).slice(0, 5));
        (0, vitest_1.expect)((0, claude_tokenizer_class_js_1.classifyClaudeTokenizer)((0, tokenizer_diff_js_1.analyzeTokenizerDiff)(itemsFor(few))).reason).toBe("too_few");
        (0, vitest_1.expect)((0, claude_tokenizer_class_js_1.classifyClaudeTokenizer)((0, tokenizer_diff_js_1.analyzeTokenizerDiff)([{ probeId: "tok_count_num", status: "done", inputTokens: 9 }])).reason).toBe("too_few");
        const other = Object.fromEntries(Object.keys(claude_tokenizer_class_js_1.CLAUDE_TOKENIZER_VECTORS.new).map((k, i) => [k, 100 + i]));
        (0, vitest_1.expect)((0, claude_tokenizer_class_js_1.classifyClaudeTokenizer)((0, tokenizer_diff_js_1.analyzeTokenizerDiff)(itemsFor(other))).reason).toBe("not_claude");
        (0, vitest_1.expect)((0, claude_tokenizer_class_js_1.classifyClaudeTokenizer)(null).reason).toBe("no_diff");
    });
    (0, vitest_1.it)("ignores failed probes", () => {
        const items = itemsFor(claude_tokenizer_class_js_1.CLAUDE_TOKENIZER_VECTORS.new).map((it) => (it.probeId === tokenizer_diff_js_1.TOKENIZER_DIFF_REF ? { ...it, status: "error" } : it));
        (0, vitest_1.expect)((0, tokenizer_diff_js_1.analyzeTokenizerDiff)(items).refTokens).toBeNull();
    });
    (0, vitest_1.it)("maps models to their tokenizer", () => {
        (0, vitest_1.expect)((0, claude_tokenizer_class_js_1.claudeTokenizerOf)("anthropic/claude-opus-4.6")).toBe("old");
        (0, vitest_1.expect)((0, claude_tokenizer_class_js_1.claudeTokenizerOf)("anthropic/claude-opus-4.7")).toBe("new");
    });
});
// ── a minimal protobuf writer for synthetic signatures ──
const varint = (n) => { const out = []; do {
    let b = n & 0x7f;
    n = Math.floor(n / 128);
    if (n)
        b |= 0x80;
    out.push(b);
} while (n); return out; };
const fBytes = (f, bytes) => [...varint(f * 8 + 2), ...varint(bytes.length), ...bytes];
const fInt = (f, v) => [...varint(f * 8), ...varint(v)];
const ascii = (s) => [...Buffer.from(s, "latin1")];
function signature(model, envelope = 2) {
    const header = [...fBytes(8, ascii("thinking")), ...(model ? fBytes(6, ascii(model)) : []), ...fBytes(3, ascii("account-and-uuid-not-returned"))];
    const body = [...fBytes(1, header), ...fBytes(2, ascii("sealed-ciphertext"))];
    const top = [...(envelope !== null ? fInt(1, envelope) : []), ...fBytes(2, body)];
    return Buffer.from(top).toString("base64");
}
(0, vitest_1.describe)("signature header", () => {
    (0, vitest_1.it)("reads the model id of the 4.5 – 5.0 generations", () => {
        (0, vitest_1.expect)((0, claude_signature_header_js_1.decodeSignatureHeader)(signature("claude-opus-4-5-20251101", null))).toEqual({ envelope: null, model: "claude-opus-4-5-20251101", compact: false });
        (0, vitest_1.expect)((0, claude_signature_header_js_1.decodeSignatureHeader)(signature("claude-fable-5", 4))).toEqual({ envelope: 4, model: "claude-fable-5", compact: false });
    });
    (0, vitest_1.it)("recognises the compact header of the newest generation", () => {
        (0, vitest_1.expect)((0, claude_signature_header_js_1.decodeSignatureHeader)(signature(null))).toEqual({ envelope: 2, model: null, compact: true });
    });
    (0, vitest_1.it)("never returns anything but the three fields and rejects junk", () => {
        const h = (0, claude_signature_header_js_1.decodeSignatureHeader)(signature("claude-opus-4-6"));
        (0, vitest_1.expect)(Object.keys(h).sort()).toEqual(["compact", "envelope", "model"]);
        (0, vitest_1.expect)((0, claude_signature_header_js_1.decodeSignatureHeader)("not a signature")).toBeNull();
        (0, vitest_1.expect)((0, claude_signature_header_js_1.decodeSignatureHeader)(Buffer.from("hello world, this is text").toString("base64"))).toBeNull();
        (0, vitest_1.expect)((0, claude_signature_header_js_1.decodeSignatureHeader)(signature("../etc/passwd"))?.model).toBeNull();
    });
    (0, vitest_1.it)("summarises canonical ids", () => {
        const s = (0, claude_signature_header_js_1.summarizeSignatureHeaders)([signature("claude-opus-4-5-20251101"), signature(null), "garbage!!"]);
        (0, vitest_1.expect)(s).toMatchObject({ n: 3, unreadable: 1, compact: 1, models: ["anthropic/claude-opus-4.5"] });
        (0, vitest_1.expect)((0, claude_signature_header_js_1.summarizeSignatureHeaders)([])).toBeNull();
    });
});
(0, vitest_1.describe)("Claude API behaviour", () => {
    (0, vitest_1.it)("classifies named, generic, masked, accepted, unavailable and refused answers", () => {
        (0, vitest_1.expect)((0, claude_api_behavior_js_1.classifyBehaviorResponse)("forced_tool", err400("claude-opus-5-5 does not support forced tool_choice"))).toEqual({ kind: "named", model: "anthropic/claude-opus-5.5" });
        (0, vitest_1.expect)((0, claude_api_behavior_js_1.classifyBehaviorResponse)("forced_tool", err400("'claude-haiku-4-5-20251001' does not support x"))).toEqual({ kind: "named", model: "anthropic/claude-haiku-4.5" });
        (0, vitest_1.expect)((0, claude_api_behavior_js_1.classifyBehaviorResponse)("forced_tool", err400("tool_choice is not supported on anthropic/claude-opus-5.5-20260921."))).toEqual({ kind: "named", model: "anthropic/claude-opus-5.5" });
        (0, vitest_1.expect)((0, claude_api_behavior_js_1.classifyBehaviorResponse)("between_tools", err400("thinking.type: is not supported for this model")).kind).toBe("generic");
        (0, vitest_1.expect)((0, claude_api_behavior_js_1.classifyBehaviorResponse)("forced_tool", err400('tool_choice type "tool" and "any" are not supported for this model')).kind).toBe("generic_v1");
        (0, vitest_1.expect)((0, claude_api_behavior_js_1.classifyBehaviorResponse)("forced_tool", err400("Upstream request failed (request id: 1)")).kind).toBe("masked");
        (0, vitest_1.expect)((0, claude_api_behavior_js_1.classifyBehaviorResponse)("forced_tool", ok200).kind).toBe("accepted");
        (0, vitest_1.expect)((0, claude_api_behavior_js_1.classifyBehaviorResponse)("forced_tool", { ok: false, status: 404, json: null }).kind).toBe("unavailable");
        (0, vitest_1.expect)((0, claude_api_behavior_js_1.classifyBehaviorResponse)("forced_tool", { ok: true, status: 200, json: { stop_reason: "refusal" } }).kind).toBe("refused");
        (0, vitest_1.expect)((0, claude_api_behavior_js_1.classifyBehaviorResponse)("forced_tool", null).kind).toBe("error");
    });
    (0, vitest_1.it)("a relay routing error that echoes the requested name is not a named answer", () => {
        (0, vitest_1.expect)((0, claude_api_behavior_js_1.classifyBehaviorResponse)("forced_tool", err400('Model "claude-sonnet-4-5" is not supported by any configured account')).kind).toBe("rejected_other");
    });
    (0, vitest_1.it)("decides each of the five newest models from their stage-1 pattern or names", () => {
        (0, vitest_1.expect)((0, claude_api_behavior_js_1.decideClaudeApiBehavior)({ between_tools: { kind: "generic" }, forced_tool: { kind: "generic_v1" } }).decided).toBe("anthropic/claude-fable-5.1");
        // The 5.0-and-older generations answer stage 1 identically: the pattern narrows, it does not decide.
        const older = (0, claude_api_behavior_js_1.decideClaudeApiBehavior)({ between_tools: { kind: "generic" }, forced_tool: { kind: "accepted" } });
        (0, vitest_1.expect)(older.decided).toBeNull();
        (0, vitest_1.expect)(older.candidates).toContain("anthropic/claude-opus-4.6");
        const fable51 = (0, claude_api_behavior_js_1.decideClaudeApiBehavior)({ between_tools: { kind: "generic" }, forced_tool: { kind: "generic_v1" }, temperature: { kind: "accepted" } });
        (0, vitest_1.expect)(fable51.candidates).toContain("anthropic/claude-fable-5.1");
        const sonnet = (0, claude_api_behavior_js_1.decideClaudeApiBehavior)({ between_tools: { kind: "accepted" }, forced_tool: { kind: "masked" } });
        (0, vitest_1.expect)(sonnet).toMatchObject({ decided: "anthropic/claude-sonnet-5.5", strength: "pattern" });
        const haiku = (0, claude_api_behavior_js_1.decideClaudeApiBehavior)({ between_tools: { kind: "masked" }, forced_tool: { kind: "accepted" }, temperature: { kind: "masked" } });
        (0, vitest_1.expect)(haiku.decided).toBe("anthropic/claude-haiku-5.5");
        const named = (0, claude_api_behavior_js_1.decideClaudeApiBehavior)({ between_tools: { kind: "named", model: "anthropic/claude-fable-5.2" } });
        (0, vitest_1.expect)(named).toMatchObject({ decided: "anthropic/claude-fable-5.2", strength: "named", conflict: false });
    });
    (0, vitest_1.it)("two different names are a conflict; nothing rejected means the relay drops parameters", () => {
        (0, vitest_1.expect)((0, claude_api_behavior_js_1.decideClaudeApiBehavior)({ between_tools: { kind: "named", model: "anthropic/claude-opus-5.5" }, forced_tool: { kind: "named", model: "anthropic/claude-fable-5.2" } }).conflict).toBe(true);
        const s = (0, claude_api_behavior_js_1.decideClaudeApiBehavior)({ between_tools: { kind: "accepted" }, forced_tool: { kind: "accepted" } });
        (0, vitest_1.expect)(s).toMatchObject({ sanitized: true, decided: null, informative: 0 });
    });
    (0, vitest_1.it)("no table model accepts both stage-1 requests (the both_accepted early stop relies on it)", () => {
        for (const row of Object.values(claude_api_behavior_js_1.BEHAVIOR_TABLE)) {
            (0, vitest_1.expect)(claude_api_behavior_js_1.STAGE1_PROBES.every((p) => row[p].includes("accepted"))).toBe(false);
        }
    });
    (0, vitest_1.it)("collect: stops after stage 1 when it decides, when both are accepted, on refusal and on a dead endpoint", async () => {
        const run = (answers) => {
            const sent = [];
            return (0, claude_api_behavior_js_1.collectClaudeApiBehavior)(async (p) => { sent.push(p); return answers[p] ?? ok200; }).then((s) => ({ s, sent }));
        };
        const named = await run({ between_tools: err400("claude-opus-5-5 does not support between_tools") });
        (0, vitest_1.expect)(named.sent).toEqual(["between_tools", "forced_tool"]);
        (0, vitest_1.expect)(named.s.decided).toBe("anthropic/claude-opus-5.5");
        const both = await run({});
        (0, vitest_1.expect)(both.s.stop).toBe("both_accepted");
        (0, vitest_1.expect)(both.sent).toHaveLength(2);
        const refused = await run({ between_tools: { ok: true, status: 200, json: { stop_reason: "refusal" } } });
        (0, vitest_1.expect)(refused.s.status).toBe("refused");
        (0, vitest_1.expect)(refused.sent).toHaveLength(1);
        const dead = await run({ between_tools: { ok: false, status: 503, json: null } });
        (0, vitest_1.expect)(dead.s.status).toBe("endpoint_error");
        const stage2 = await run({ between_tools: err400("thinking.type: is not supported for this model") });
        (0, vitest_1.expect)(stage2.s.stage2).toBe(true);
        (0, vitest_1.expect)(stage2.sent).toHaveLength(5);
    });
    (0, vitest_1.it)("collect: respects the stage budget", async () => {
        let t = 0;
        const s = await (0, claude_api_behavior_js_1.collectClaudeApiBehavior)(async () => { t += 14500; return err400("thinking.type: is not supported for this model"); }, { now: () => t });
        (0, vitest_1.expect)(s.stop).toBe("budget");
        (0, vitest_1.expect)(s.calls).toBe(1);
    });
    (0, vitest_1.it)("apiIdentityReading: withdraw when the API contradicts the fingerprint, accuse only on a name", () => {
        const signal = { ...(0, claude_api_behavior_js_1.decideClaudeApiBehavior)({ forced_tool: { kind: "named", model: "anthropic/claude-fable-5.2" } }), status: "ok", stage2: false, calls: 2 };
        const r = (0, claude_api_behavior_js_1.apiIdentityReading)({ claudeApiBehavior: signal }, "claude-fable-5-2", "anthropic/claude-opus-5.5");
        (0, vitest_1.expect)(r).toMatchObject({ apiModel: "anthropic/claude-fable-5.2", claimMatch: true, fingerprintMatch: false, wouldWithdraw: true, wouldAccuse: false });
        const other = (0, claude_api_behavior_js_1.apiIdentityReading)({ claudeApiBehavior: signal }, "claude-opus-5-5", null);
        (0, vitest_1.expect)(other?.wouldAccuse).toBe(true);
    });
});
(0, vitest_1.describe)("Claude output cap", () => {
    (0, vitest_1.it)("reads the limit and the dated name", () => {
        const s = (0, claude_output_cap_js_1.classifyOutputCapResponse)(err400("max_tokens: 10000000 > 64000, which is the maximum allowed number of output tokens for claude-haiku-4-5-20251001"));
        (0, vitest_1.expect)(s).toMatchObject({ kind: "cap", cap: 64000, namedModel: "anthropic/claude-haiku-4.5", candidates: ["anthropic/claude-haiku-4.5"] });
        (0, vitest_1.expect)((0, claude_output_cap_js_1.outputCapContradictsClaim)(s, "anthropic/claude-sonnet-5.5")).toBe(true);
        (0, vitest_1.expect)((0, claude_output_cap_js_1.outputCapContradictsClaim)(s, "anthropic/claude-haiku-4.5")).toBe(false);
    });
    (0, vitest_1.it)("a masked model name keeps the limit; a masked error carries nothing", () => {
        const s = (0, claude_output_cap_js_1.classifyOutputCapResponse)(err400("ValidationException: max_tokens: 10000000 > 128000, which is the maximum allowed number of output tokens for ***.claude"));
        (0, vitest_1.expect)(s).toMatchObject({ kind: "cap", cap: 128000, namedModel: null });
        (0, vitest_1.expect)(s.candidates).toContain("anthropic/claude-opus-4.6");
        (0, vitest_1.expect)((0, claude_output_cap_js_1.outputCapContradictsClaim)(s, "anthropic/claude-opus-4.5")).toBe(true);
        const masked = (0, claude_output_cap_js_1.classifyOutputCapResponse)(err400("Upstream request failed"));
        (0, vitest_1.expect)(masked.kind).toBe("masked");
        (0, vitest_1.expect)((0, claude_output_cap_js_1.outputCapContradictsClaim)(masked, "anthropic/claude-opus-4.5")).toBeNull();
    });
    (0, vitest_1.it)("acceptance means the 5.x generation", () => {
        const s = (0, claude_output_cap_js_1.classifyOutputCapResponse)(ok200);
        (0, vitest_1.expect)(s.kind).toBe("accepted");
        (0, vitest_1.expect)((0, claude_output_cap_js_1.outputCapContradictsClaim)(s, "anthropic/claude-opus-4.5")).toBe(true);
        (0, vitest_1.expect)((0, claude_output_cap_js_1.outputCapContradictsClaim)(s, "anthropic/claude-opus-5.5")).toBe(false);
    });
});
//# sourceMappingURL=identity-signals-claude.test.js.map