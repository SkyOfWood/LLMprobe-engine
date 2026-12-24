"use strict";
// v0.12.0 — a 200 answer that streams although stream:false was requested is still read.
Object.defineProperty(exports, "__esModule", { value: true });
const vitest_1 = require("vitest");
const response_reader_js_1 = require("../response-reader.js");
const sse = (...chunks) => chunks.map((c) => `data: ${typeof c === "string" ? c : JSON.stringify(c)}`).join("\n\n") + "\n\n";
(0, vitest_1.describe)("response reader", () => {
    (0, vitest_1.it)("passes plain JSON through", () => {
        (0, vitest_1.expect)((0, response_reader_js_1.parseChatBody)('{"choices":[{"message":{"content":"hi"}}]}')).toEqual({ choices: [{ message: { content: "hi" } }] });
    });
    (0, vitest_1.it)("collapses an OpenAI chat stream; usage from the last chunk that has one", () => {
        const body = sse({ choices: [{ delta: { role: "assistant" } }] }, { choices: [{ delta: { content: "Hel" } }] }, { choices: [{ delta: { content: "lo" } }] }, { choices: [], usage: { prompt_tokens: 12, completion_tokens: 2 } }, "[DONE]");
        (0, vitest_1.expect)((0, response_reader_js_1.parseChatBody)(body)).toEqual({ choices: [{ message: { content: "Hello" } }], usage: { prompt_tokens: 12, completion_tokens: 2 } });
    });
    (0, vitest_1.it)("collapses an Anthropic Messages stream", () => {
        const body = [
            "event: message_start", `data: ${JSON.stringify({ type: "message_start", message: { usage: { input_tokens: 30, output_tokens: 1 } } })}`,
            "event: content_block_delta", `data: ${JSON.stringify({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "O" } })}`,
            `data: ${JSON.stringify({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "K" } })}`,
            `data: ${JSON.stringify({ type: "message_delta", usage: { output_tokens: 2 } })}`,
        ].join("\n");
        const out = (0, response_reader_js_1.collapseSseBody)(body);
        (0, vitest_1.expect)(out?.choices[0].message.content).toBe("OK");
        (0, vitest_1.expect)(out?.usage).toMatchObject({ prompt_tokens: 30, completion_tokens: 2 });
    });
    (0, vitest_1.it)("collapses an OpenAI Responses stream", () => {
        const body = sse({ type: "response.output_text.delta", delta: "Pa" }, { type: "response.output_text.delta", delta: "ris" }, { type: "response.completed", response: { usage: { input_tokens: 9, output_tokens: 3 } } });
        const out = (0, response_reader_js_1.collapseSseBody)(body);
        (0, vitest_1.expect)(out?.choices[0].message.content).toBe("Paris");
        (0, vitest_1.expect)(out?.usage).toMatchObject({ prompt_tokens: 9, completion_tokens: 3 });
    });
    (0, vitest_1.it)("unreadable bodies throw a fixed message that never echoes the body", async () => {
        const secretish = "<html>gateway error for account 12345</html>";
        (0, vitest_1.expect)(() => (0, response_reader_js_1.parseChatBody)(secretish)).toThrow(response_reader_js_1.ResponseReadError);
        await (0, vitest_1.expect)((0, response_reader_js_1.readChatJson)({ text: async () => secretish })).rejects.toThrow("response could not be read");
        try {
            (0, response_reader_js_1.parseChatBody)(secretish);
        }
        catch (e) {
            (0, vitest_1.expect)(e.message).not.toContain("12345");
        }
        (0, vitest_1.expect)((0, response_reader_js_1.collapseSseBody)("data: not json\n\n")).toBeNull();
    });
});
//# sourceMappingURL=response-reader.test.js.map