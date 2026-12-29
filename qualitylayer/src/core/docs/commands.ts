// The commands the approval covers for QualityLayer to run: the Plan's `**Project checks:**` line
// (tests, lint, types, build). Nothing else is ever run by the CLI.

/** Every backticked span of a text, trimmed, in order. */
export function backticked(text: string): string[] {
  return [...text.matchAll(/`([^`]+)`/g)].map((m) => (m[1] ?? "").trim()).filter((c) => c !== "")
}

/**
 * The commands named after `**Project checks:**`: what `done` runs. The line stands in the Plan; a
 * Plan of 16.0 has it in its agents' file, so every such line counts.
 */
export function projectChecks(details: string): string[] {
  const lines = [...details.matchAll(/^\*\*Project checks:\*\*(.*)$/gim)]
  return [...new Set(lines.flatMap((line) => backticked(line[1] ?? "")))]
}
