export declare class ResponseReadError extends Error {
    constructor();
}
export interface CollapsedChat {
    choices: Array<{
        message: {
            content: string;
        };
    }>;
    usage?: Record<string, unknown>;
}
/** Collapse an SSE body into the non-streaming chat shape; null when the text holds no readable stream. Pure. */
export declare function collapseSseBody(text: string): CollapsedChat | null;
/** Parse a response body text: JSON first, then a collapsed SSE stream. Throws ResponseReadError when neither works. */
export declare function parseChatBody(text: string): unknown;
/** Read a fetch Response as a chat answer (see the header). */
export declare function readChatJson<T = unknown>(res: {
    text(): Promise<string>;
}): Promise<T>;
//# sourceMappingURL=response-reader.d.ts.map