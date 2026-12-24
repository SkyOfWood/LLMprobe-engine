/** How the upstream answers a reasoning effort value. Only an UNEXPECTED REJECTION is evidence: gateways map unsupported values to
 *  supported ones (both gateways answered 200 to `max` on gpt-5.4), so an unexpected acceptance carries no information. */
export type EffortExpect = "accept" | "reject";
/** Reasoning tokens on a fixed question at a fixed effort: "zero" = always ≤ ZERO_MAX, "pos" = always ≥ POS_MIN in every measurement. */
export type ProfileExpect = "zero" | "pos" | null;
export declare const ZERO_MAX = 2;
export declare const POS_MIN = 8;
export interface OpenaiModelExpect {
    effort: {
        none: EffortExpect;
        max: EffortExpect;
    };
    /** Profile group label (documentation + stored signal). */
    group: "G1" | "G1L" | "G2" | "G2b" | "G3" | "G4" | "G5";
    profile: {
        trivMedium: ProfileExpect;
        trivHigh: ProfileExpect;
        trivMax: ProfileExpect;
        primeLow: ProfileExpect;
    };
}
/** Keyed by normalizeClaimedModel() ids ("gpt-5-4-mini"). Models not listed get only the upstream-name check. */
export declare const OPENAI_MODEL_TABLE: Readonly<Record<string, OpenaiModelExpect>>;
//# sourceMappingURL=openai-identity-table.d.ts.map