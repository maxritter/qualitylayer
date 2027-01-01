// What a person calls the building blocks QualityLayer ships, where the id says less than what the
// block looks at. Free of imports, so the App and the server name a check the same way.

export const BLOCK_NAMES: Readonly<Record<string, string>> = {
  "project-checks": "Project checks",
  betterleaks: "Secrets",
  "osv-scanner": "Dependencies",
  zizmor: "Workflows",
  opengrep: "Risky code",
  qlty: "Code health",
  "tla-ts": "State model",
  "openapi-breaking-diff": "API compatibility",
  "compare-with-base": "Old against new",
  "flake-soak": "Repeated test runs",
  "bundle-budget": "Bundle size",
  "docs-links": "Links in the docs",
  "a11y-contrast": "Contrast",
  "dead-code-check": "Dead code",
  "i18n-key-parity": "Translations",
  "license-compliance": "Licences",
  code: "Code review",
  independent: "Independent review",
  security: "Security review",
  "sql-query-plan": "SQL queries",
  sql: "Database queries",
  races: "Timing conflicts",
}

/** `ql/check/betterleaks` → `betterleaks`. */
export const blockId = (ref: string): string =>
  ref.slice(Math.max(ref.lastIndexOf("/"), ref.lastIndexOf(":")) + 1)
