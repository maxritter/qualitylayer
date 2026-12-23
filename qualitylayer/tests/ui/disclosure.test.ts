// Every fold in the App opens with the App's own chevron. The shared disclosure (`kit/Fold.tsx`) is
// the one place that draws a `<summary>`, and a global rule hides the browser's own ▶ marker, so a
// native triangle never shows in any theme. A summary drawn anywhere else is refused here unless it is
// on the reviewed list below, with the reason it keeps its own row. The list only shrinks: a new raw
// `<summary>` fails with its file and line.

import { expect, test } from "bun:test"
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative } from "node:path"

const ui = join(import.meta.dir, "../../src/ui")
const SHARED = "kit/Fold.tsx"

const OWN_CHEVRON =
  "draws its own chevron in the row; moves onto the shared disclosure with its surface"

/**
 * How many raw summaries a file may hold, and why it keeps them (reviewed 4 November 2026). Every
 * other fold of the App uses the shared disclosure; this list only shrinks.
 */
const ALLOWED: Record<string, { count: number; reason: string }> = {
  "design/project-component-collections.tsx": {
    count: 1,
    reason: "the person's own accordion, drawn from their design system and not from the App's",
  },
  "docs/FilesTabSections.tsx": { count: 1, reason: OWN_CHEVRON },
  "FeedbackSheet.tsx": { count: 1, reason: OWN_CHEVRON },
  "implement-start-explain.tsx": { count: 1, reason: OWN_CHEVRON },
  "kit/LimitsPanel.tsx": { count: 1, reason: OWN_CHEVRON },
  "settings/Rows.tsx": { count: 1, reason: OWN_CHEVRON },
  "shell/StatusPanelSections.tsx": { count: 1, reason: OWN_CHEVRON },
  "step-page/OriginalRequest.tsx": { count: 1, reason: OWN_CHEVRON },
  "timeline/Walkthrough.tsx": { count: 1, reason: `${OWN_CHEVRON} (the walkthrough matrix)` },
}

const sources = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? sources(path) : path.endsWith(".tsx") ? [path] : []
  })

/** Every `<summary` in the App's components: file (relative to src/ui) and line. */
function rawSummaries(): { file: string; line: number }[] {
  const found: { file: string; line: number }[] = []
  for (const path of sources(ui)) {
    const file = relative(ui, path)
    if (file === SHARED) continue
    readFileSync(path, "utf8")
      .split("\n")
      .forEach((text, index) => {
        if (/<summary(?![\w-])/.test(text)) found.push({ file, line: index + 1 })
      })
  }
  return found
}

test("a fold is drawn by the shared disclosure; a raw <summary> is refused with its file and line", () => {
  const byFile = new Map<string, number[]>()
  for (const { file, line } of rawSummaries()) byFile.set(file, [...(byFile.get(file) ?? []), line])
  const refused = [...byFile].flatMap(([file, lines]) =>
    lines.slice(ALLOWED[file]?.count ?? 0).map((line) => `${file}:${line}`),
  )
  expect(refused).toEqual([])
})

test("the reviewed list holds only files that still draw a raw <summary>, each with a reason", () => {
  const counts = new Map<string, number>()
  for (const { file } of rawSummaries()) counts.set(file, (counts.get(file) ?? 0) + 1)
  const stale = Object.entries(ALLOWED)
    .filter(([file, { count }]) => (counts.get(file) ?? 0) !== count)
    .map(([file]) => file)
  expect(stale).toEqual([])
  expect(Object.values(ALLOWED).filter(({ reason }) => reason.trim() === "")).toEqual([])
})

test("the global stylesheet hides the browser's disclosure marker, so no ▶ shows in any theme", () => {
  const css = readFileSync(join(ui, "globals.css"), "utf8")
  expect(css).toContain("summary::-webkit-details-marker")
  expect(css).toContain("summary::marker")
})
