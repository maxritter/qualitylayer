/**
 * The pages a seller in Germany links from every page: the imprint (§ 5 DDG), the privacy policy
 * (Art. 13 GDPR) and the terms. Max approved the imprint on 19 October 2026 and the terms and privacy
 * policy of the paid version 16 on 22 December 2026, and the points about shared links and security scans
 * on 26 December 2026.
 */
export const LEGAL_PATHS = ["/imprint", "/privacy", "/terms"] as const;

/** When each page last changed; the page shows it. */
export const PRIVACY_UPDATED = { iso: "2026-12-26", label: "26 December 2026" } as const;
export const TERMS_UPDATED = { iso: "2026-12-22", label: "22 December 2026" } as const;

export const SELLER = {
  name: "Maximilian Ritter",
  street: "An der kalten Quelle 11",
  city: "86825 Bad Wörishofen",
  country: "Germany",
  vatId: "DE349034459",
} as const;
