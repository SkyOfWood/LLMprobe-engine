import { type CallLike } from "./common.js";
import { type TokenizerDiffSignal, type UsageItem } from "./tokenizer-diff.js";
import { type ClaudeTokenizerClass } from "./claude-tokenizer-class.js";
import { type ClaudeApiBehaviorSignal } from "./claude-api-behavior.js";
import { type ClaudeOutputCapSignal } from "./claude-output-cap.js";
import { type SignatureHeaderSummary } from "./claude-signature-header.js";
import { type OpenaiIdentitySignal } from "./openai-identity.js";
import { type GeminiActiveSignal, type GeminiIdentityJudgement, type GeminiTokenizerClass } from "./gemini-identity.js";
import { type GeminiNativeSignal } from "./gemini-native.js";
import { type Endpoint } from "./transport.js";
export interface IdentitySignals {
    tokenizerDiff: TokenizerDiffSignal;
    claudeTokenizer: ClaudeTokenizerClass;
    geminiTokenizer: GeminiTokenizerClass;
    claudeApiBehavior?: ClaudeApiBehaviorSignal | null;
    claudeOutputCap?: ClaudeOutputCapSignal | null;
    claudeSignatureHeader?: SignatureHeaderSummary | null;
    openaiIdentity?: OpenaiIdentitySignal | null;
    geminiActive?: GeminiActiveSignal | null;
    /** v0.13.0: Gemini 4 native protocol deep probe signal (populated when --gemini-base-url is supplied). */
    geminiNative?: GeminiNativeSignal | null;
    /** What the Gemini readings say about a Gemini claim (null = not a Gemini claim). */
    geminiJudgement: GeminiIdentityJudgement | null;
}
export interface IdentitySignalOptions {
    /** Send the active identity requests (default false: passive only, zero extra requests). */
    active?: boolean;
    /** The model id sent to the endpoint. */
    modelId: string;
    /** The claim the signals are judged against (defaults to modelId). */
    claimedModel?: string;
    /** OpenAI-compatible endpoint of the run. */
    openai: Endpoint;
    /** Anthropic Messages endpoint (needed for the Claude active signals; absent → they are skipped). */
    anthropic?: Endpoint | null;
    /** Google Gemini native endpoint (--gemini-base-url; enables Gemini 4 native protocol deep probes). */
    gemini?: Endpoint | null;
    /** Optional callback for live stage progress (used by Web UI SSE stream). */
    onStageProgress?: (stage: string, detail: string) => void;
    /** Injection point for tests: replaces senders. */
    send?: {
        openai?: (body: Record<string, unknown>, timeoutMs: number) => Promise<CallLike>;
        anthropic?: (body: Record<string, unknown>, headers: Record<string, string>, timeoutMs: number) => Promise<CallLike>;
        gemini?: (modelId: string, body: Record<string, unknown>, timeoutMs: number) => Promise<CallLike>;
    };
}
export declare function collectIdentitySignals(results: ReadonlyArray<UsageItem>, opts: IdentitySignalOptions): Promise<IdentitySignals>;
//# sourceMappingURL=run.d.ts.map