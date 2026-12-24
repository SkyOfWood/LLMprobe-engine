"use strict";
// src/response-reader.ts — read a non-streaming chat answer even when the upstream streams anyway (v0.12.0).
//
// Some upstreams ignore `stream: false` and answer 200 with an SSE body. `await res.json()` then throws and the probe was counted as a
// failed call. readChatJson() reads the text once: valid JSON is returned as is; an SSE body is collapsed into the non-streaming shape
// { choices: [{ message: { content } }], usage } so the existing logic keeps working. Three stream formats are understood:
//   · OpenAI chat completions   choices[0].delta.content, usage from the last chunk that carries one;
//   · Anthropic Messages        content_block_delta → delta.text, usage from message_start / message_delta;
//   · OpenAI Responses          response.output_text.delta → delta, usage from response.completed.
// Anything else throws ResponseReadError("response could not be read") — the body itself is never echoed into an error message.
Object.defineProperty(exports, "__esModule", { value: true });
exports.ResponseReadError = void 0;
exports.collapseSseBody = collapseSseBody;
exports.parseChatBody = parseChatBody;
exports.readChatJson = readChatJson;
class ResponseReadError extends Error {
    constructor() {
        super("response could not be read");
        this.name = "ResponseReadError";
    }
}
exports.ResponseReadError = ResponseReadError;
const isRecord = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
/** Collapse an SSE body into the non-streaming chat shape; null when the text holds no readable stream. Pure. */
function collapseSseBody(text) {
    const lines = text.split(/\r?\n/).filter((l) => l.startsWith("data:"));
    if (lines.length === 0)
        return null;
    let content = "";
    let usage;
    let anthropicUsage;
    let parsed = 0;
    for (const line of lines) {
        const payload = line.slice(5).trim();
        if (payload === "" || payload === "[DONE]")
            continue;
        let chunk;
        try {
            chunk = JSON.parse(payload);
        }
        catch {
            continue;
        }
        if (!isRecord(chunk))
            continue;
        parsed++;
        // OpenAI chat completions
        if (Array.isArray(chunk.choices)) {
            const c0 = chunk.choices[0];
            if (isRecord(c0) && isRecord(c0.delta) && typeof c0.delta.content === "string")
                content += c0.delta.content;
            else if (isRecord(c0) && isRecord(c0.message) && typeof c0.message.content === "string")
                content += c0.message.content;
        }
        if (isRecord(chunk.usage) && !("type" in chunk))
            usage = chunk.usage;
        // Anthropic Messages
        if (chunk.type === "content_block_delta" && isRecord(chunk.delta) && typeof chunk.delta.text === "string")
            content += chunk.delta.text;
        if (chunk.type === "message_start" && isRecord(chunk.message) && isRecord(chunk.message.usage))
            anthropicUsage = { ...chunk.message.usage };
        if (chunk.type === "message_delta" && isRecord(chunk.usage))
            anthropicUsage = { ...(anthropicUsage ?? {}), ...chunk.usage };
        // OpenAI Responses
        if (chunk.type === "response.output_text.delta" && typeof chunk.delta === "string")
            content += chunk.delta;
        if (chunk.type === "response.completed" && isRecord(chunk.response) && isRecord(chunk.response.usage))
            usage = chunk.response.usage;
    }
    if (parsed === 0)
        return null;
    if (!usage && anthropicUsage) {
        const input = typeof anthropicUsage.input_tokens === "number" ? anthropicUsage.input_tokens : undefined;
        const output = typeof anthropicUsage.output_tokens === "number" ? anthropicUsage.output_tokens : undefined;
        usage = { ...anthropicUsage, ...(input !== undefined ? { prompt_tokens: input } : {}), ...(output !== undefined ? { completion_tokens: output } : {}) };
    }
    else if (usage && typeof usage.prompt_tokens !== "number" && typeof usage.input_tokens === "number") {
        // Responses-format usage names
        usage = { ...usage, prompt_tokens: usage.input_tokens, ...(typeof usage.output_tokens === "number" ? { completion_tokens: usage.output_tokens } : {}) };
    }
    return { choices: [{ message: { content } }], ...(usage ? { usage } : {}) };
}
/** Parse a response body text: JSON first, then a collapsed SSE stream. Throws ResponseReadError when neither works. */
function parseChatBody(text) {
    try {
        return JSON.parse(text);
    }
    catch {
        const collapsed = collapseSseBody(text);
        if (collapsed)
            return collapsed;
        throw new ResponseReadError();
    }
}
/** Read a fetch Response as a chat answer (see the header). */
async function readChatJson(res) {
    const text = await res.text();
    return parseChatBody(text);
}
//# sourceMappingURL=response-reader.js.map