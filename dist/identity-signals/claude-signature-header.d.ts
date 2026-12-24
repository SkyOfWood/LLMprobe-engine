export interface SignatureHeader {
    /** Field 1 of the outer message; null on the 4.5-generation signatures that start with the sealed body. */
    envelope: number | null;
    /** The model id from the header, or null (compact header, or a value that is not a Claude model id). */
    model: string | null;
    /** The header exists and carries no model id at all (the newest generation's format). */
    compact: boolean;
}
export declare function decodeSignatureHeader(sig: unknown): SignatureHeader | null;
export declare const SIGNATURE_HEADER_VERSION = 1;
/** What the run's signatures say. Canonical model ids and counts only. */
export interface SignatureHeaderSummary {
    v: number;
    /** Signatures examined. */
    n: number;
    /** Signatures whose header could not be read. */
    unreadable: number;
    /** Distinct canonical model ids named by the headers, sorted. */
    models: string[];
    /** Headers in the newest generation's compact format. */
    compact: number;
}
/** `null` when there is no signature at all (nothing to say — never evidence). At most 20 signatures are read. */
export declare function summarizeSignatureHeaders(signatures: ReadonlyArray<string>): SignatureHeaderSummary | null;
//# sourceMappingURL=claude-signature-header.d.ts.map