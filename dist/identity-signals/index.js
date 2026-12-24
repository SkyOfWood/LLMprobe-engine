"use strict";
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
var __exportStar = (this && this.__exportStar) || function(m, exports) {
    for (var p in m) if (p !== "default" && !Object.prototype.hasOwnProperty.call(exports, p)) __createBinding(exports, m, p);
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.collectGeminiActive = exports.decideGeminiActive = exports.buildGeminiActiveBody = exports.GEMINI_CAP_PROBE_MAX_TOKENS = exports.SHORT_G3_MAX = exports.GEMINI_SHORT_PROMPT = exports.GEMINI_ACTIVE_VERSION = exports.judgeGeminiIdentity = exports.geminiClaim = exports.classifyGeminiTokenizer = exports.GEMINI_BASE_VECTORS = exports.GEMINI_TOKENIZER_CLASS_VERSION = void 0;
// src/identity-signals/index.ts — public surface of the identity signals (v0.12.0).
__exportStar(require("./common.js"), exports);
__exportStar(require("./tokenizer-diff.js"), exports);
__exportStar(require("./claude-tokenizer-class.js"), exports);
__exportStar(require("./claude-signature-header.js"), exports);
__exportStar(require("./claude-api-behavior.js"), exports);
__exportStar(require("./claude-output-cap.js"), exports);
__exportStar(require("./openai-error-source.js"), exports);
__exportStar(require("./openai-identity-table.js"), exports);
__exportStar(require("./openai-identity.js"), exports);
var gemini_identity_js_1 = require("./gemini-identity.js");
Object.defineProperty(exports, "GEMINI_TOKENIZER_CLASS_VERSION", { enumerable: true, get: function () { return gemini_identity_js_1.GEMINI_TOKENIZER_CLASS_VERSION; } });
Object.defineProperty(exports, "GEMINI_BASE_VECTORS", { enumerable: true, get: function () { return gemini_identity_js_1.GEMINI_BASE_VECTORS; } });
Object.defineProperty(exports, "classifyGeminiTokenizer", { enumerable: true, get: function () { return gemini_identity_js_1.classifyGeminiTokenizer; } });
Object.defineProperty(exports, "geminiClaim", { enumerable: true, get: function () { return gemini_identity_js_1.geminiClaim; } });
Object.defineProperty(exports, "judgeGeminiIdentity", { enumerable: true, get: function () { return gemini_identity_js_1.judgeGeminiIdentity; } });
Object.defineProperty(exports, "GEMINI_ACTIVE_VERSION", { enumerable: true, get: function () { return gemini_identity_js_1.GEMINI_ACTIVE_VERSION; } });
Object.defineProperty(exports, "GEMINI_SHORT_PROMPT", { enumerable: true, get: function () { return gemini_identity_js_1.GEMINI_SHORT_PROMPT; } });
Object.defineProperty(exports, "SHORT_G3_MAX", { enumerable: true, get: function () { return gemini_identity_js_1.SHORT_G3_MAX; } });
Object.defineProperty(exports, "GEMINI_CAP_PROBE_MAX_TOKENS", { enumerable: true, get: function () { return gemini_identity_js_1.GEMINI_CAP_PROBE_MAX_TOKENS; } });
Object.defineProperty(exports, "buildGeminiActiveBody", { enumerable: true, get: function () { return gemini_identity_js_1.buildGeminiActiveBody; } });
Object.defineProperty(exports, "decideGeminiActive", { enumerable: true, get: function () { return gemini_identity_js_1.decideGeminiActive; } });
Object.defineProperty(exports, "collectGeminiActive", { enumerable: true, get: function () { return gemini_identity_js_1.collectGeminiActive; } });
__exportStar(require("./gemini-native.js"), exports);
__exportStar(require("./identity-rules.js"), exports);
__exportStar(require("./transport.js"), exports);
__exportStar(require("./run.js"), exports);
__exportStar(require("./describe.js"), exports);
//# sourceMappingURL=index.js.map