// What a model check reports. An error is real drift between a lasting model and the code; a planned
// item is a known gap the model lists on purpose (reported, never failed); a warning is worth
// knowing but blocks nothing.

export type ModelName = "app" | "workflow"

export type Finding = {
  model: ModelName
  level: "error" | "warn" | "planned"
  /** Stable id, so a known Workflow difference can be listed and recognised. */
  id: string
  message: string
  /** The exact change that clears it. */
  fix?: string
}

export const MODEL_TITLE: Record<ModelName, string> = {
  app: "App Model",
  workflow: "Workflow",
}

function modelStatus(errorCount: number, warnCount: number): string {
  if (errorCount) return `✖ ${errorCount} mismatch${errorCount === 1 ? "" : "es"}`
  if (warnCount) return `⚠ ${warnCount} warning${warnCount === 1 ? "" : "s"}`
  return "✔ in sync"
}

function formatModelLines(model: ModelName, own: Finding[]): string[] {
  const errors = own.filter((finding) => finding.level === "error")
  const warns = own.filter((finding) => finding.level === "warn")
  const planned = own.filter((finding) => finding.level === "planned")
  const extra = planned.length ? ` · ${planned.length} planned` : ""
  const lines = [`${MODEL_TITLE[model]}: ${modelStatus(errors.length, warns.length)}${extra}`]
  // A fix shared by consecutive findings is printed once, after the last of them.
  const shown = [...errors, ...warns]
  for (let i = 0; i < shown.length; i++) {
    const finding = shown[i] as Finding
    lines.push(`  ${finding.level === "error" ? "✖" : "⚠"} ${finding.message}`)
    if (finding.fix && shown[i + 1]?.fix !== finding.fix) lines.push(`    fix: ${finding.fix}`)
  }
  for (const finding of planned) lines.push(`  · ${finding.message}`)
  return lines
}

/** A short report: errors and warnings with their fix, then the planned items in one block. */
export function formatReport(findings: Finding[], scope: ModelName[]): string {
  return scope
    .flatMap((model) =>
      formatModelLines(
        model,
        findings.filter((finding) => finding.model === model),
      ),
    )
    .join("\n")
}
