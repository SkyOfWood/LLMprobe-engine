export type OpenaiErrorSource = 
/** The upstream itself rejected and named the served model (dated snapshot). */
{
    kind: "upstream_named";
    model: string;
}
/** A relay validated against the claimed name; the request never reached the upstream. */
 | {
    kind: "relay_precheck";
}
/** A validator rejected the value itself (an unknown enum value) — no model information. */
 | {
    kind: "invalid_value";
}
/** A gateway's own capability check ("Reasoning is mandatory …"): a rejection that follows the model, without a name. */
 | {
    kind: "rejected_generic";
}
/** The relay replaced the upstream error with a fixed sentence. */
 | {
    kind: "masked";
} | {
    kind: "rejected_other";
};
/** "gpt-5.4-2026-03-05" → "openai/gpt-5.4". */
export declare function canonicalFromSnapshot(snapshot: string): string;
/** Classify a rejected call's error body. The upstream name wins wherever it appears (a gateway may wrap it in metadata.raw). */
export declare function classifyOpenaiErrorSource(json: unknown): OpenaiErrorSource;
//# sourceMappingURL=openai-error-source.d.ts.map