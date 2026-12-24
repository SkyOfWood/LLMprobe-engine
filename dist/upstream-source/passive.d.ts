import { type UpstreamObservation, type UpstreamSourceResult } from "./types.js";
/**
 * Classify upstream cloud provider from one or more passive/active HTTP observations.
 * Deduplicates signals by `(provider, signal)` and computes a bounded confidence score.
 * Returns `unknown_sanitized` when observations were received but no upstream markers survived.
 */
export declare function classifyUpstreamSource(observations: ReadonlyArray<UpstreamObservation>, activeProbesRun?: string[]): UpstreamSourceResult;
//# sourceMappingURL=passive.d.ts.map