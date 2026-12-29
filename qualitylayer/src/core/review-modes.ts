// Unified 3-way `off | auto | always` mode helpers for reviews and security scans.

/** Unified 3-way mode for reviews and security scans: off, auto (deterministic trigger), or always. */
export type ReviewMode = "off" | "auto" | "always"
export const REVIEW_MODES: ReviewMode[] = ["off", "auto", "always"]

/** Settings › Workflow › Reviews › Design review: Off, Auto (substantial UI designs), or Always. */
export type DesignReview = ReviewMode
/** Accepted input values for `designReview`, including legacy `"designs"` (normalized to `"always"`). */
export const DESIGN_REVIEW_INPUTS = ["off", "auto", "always", "designs"] as const

/** Normalize a design review value (including legacy `"designs"` → `"always"`). */
export function designReviewOf(value: unknown): DesignReview {
  if (value === "designs" || value === "always") return "always"
  return value === "auto" ? "auto" : "off"
}

/** Resolve the effective 3-way mode for `independentReview`, keeping backward compatibility with boolean-only configs. */
export function independentReviewModeOf(
  config: { independentReview?: { enabled: boolean; mode?: ReviewMode } } | undefined,
): ReviewMode {
  const ir = config?.independentReview
  if (ir?.mode && REVIEW_MODES.includes(ir.mode)) return ir.mode
  return ir?.enabled ? "always" : "off"
}

/** Resolve the effective 3-way mode for `securityScans`, keeping backward compatibility with boolean-only configs. */
export function securityScansModeOf(
  config: { securityScans?: { enabled: boolean; mode?: ReviewMode } } | undefined,
): ReviewMode {
  const scans = config?.securityScans
  if (scans?.mode && REVIEW_MODES.includes(scans.mode)) return scans.mode
  return scans?.enabled ? "auto" : "off"
}

/** Resolve the effective 3-way mode for `secondOpinion`. */
export function secondOpinionModeOf(
  config: { secondOpinion?: { enabled: boolean; plan: string; change: string } } | undefined,
): ReviewMode {
  const sec = config?.secondOpinion
  if (!sec?.enabled) return "off"
  return sec.plan === "always" || sec.change === "always" ? "always" : "auto"
}

/** Settle a `{ enabled, mode }` review/scan patch against its base mode with boolean backward compatibility. */
export function settleReviewMode(
  rawSection: unknown,
  baseMode: ReviewMode,
  enabledTrueMode: "auto" | "always",
): ReviewMode {
  if (typeof rawSection === "object" && rawSection !== null && !Array.isArray(rawSection)) {
    const rec = rawSection as Record<string, unknown>
    if (REVIEW_MODES.includes(rec.mode as ReviewMode)) return rec.mode as ReviewMode
    if (typeof rec.enabled === "boolean") return rec.enabled ? enabledTrueMode : "off"
  }
  return REVIEW_MODES.includes(baseMode) ? baseMode : "off"
}

/** Valid finite defaultsVersion or fallback to the current version. */
export const defaultsVersionOf = (value: unknown, fallback: number): number =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback

/** Wireframes and tiny drafts, which Design review skips in `auto` mode. */
export function isSketch(html: string): boolean {
  return html.includes("A QualityLayer wireframe:") || html.trim().length < 1200
}

/** Settle `independentReview` against its base mode with boolean backward compatibility. */
export function settleIndependentReviewPatch(
  rawPatch: unknown,
  baseMode: ReviewMode,
): { enabled: boolean; mode: ReviewMode } {
  // Turning it on keeps a mode that is on; from off it is Auto, the default.
  const mode = settleReviewMode(rawPatch, baseMode, baseMode === "off" ? "auto" : baseMode)
  return { enabled: mode !== "off", mode }
}

/** Settle `securityScans` against its base mode with boolean backward compatibility. */
export function settleSecurityScansPatch<T extends string>(
  rawPatch: unknown,
  baseMode: ReviewMode,
  advisories: T,
): { enabled: boolean; mode: ReviewMode; advisories: T } {
  const mode = settleReviewMode(rawPatch, baseMode, baseMode === "always" ? "always" : "auto")
  return { enabled: mode !== "off", mode, advisories }
}

/** Files somebody else always reads before the change goes out. */
export const SENSITIVE_REVIEW_PATH =
  /(^|\/)(auth(?!or)|security|billing|payment|stripe|crypto|session|token|oauth|permission|rbac|acl|middleware|webhook|secret|credential)/i
