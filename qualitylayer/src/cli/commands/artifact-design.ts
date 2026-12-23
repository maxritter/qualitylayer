// `artifact check` and `artifact shot` on a structured design (`design.json`): the page they read is the
// design's own inert export, so an agent looks at what it drew with the commands it uses for a page.

import { basename, dirname } from "node:path"
import type { ArtifactFile } from "../../core/artifact/store.ts"
import { checkDesignModel } from "../../core/design/checks.ts"
import { orderedScreens, screenAddress } from "../../core/design/screens.ts"
import { type LoadedDesign, readDesignDir } from "../../core/design/store.ts"
import type { ExportPage } from "../../core/export/types.ts"
import { ok, type Result } from "../../ctx.ts"
import { badArgs } from "./artifact-shared.ts"

export const isDesign = (entry: ArtifactFile): boolean => basename(entry.path) === "design.json"

/** `<repository>/.qualitylayer/artifacts/<name>/design.json`: the repository the store reads within. */
function loadDesign(entry: ArtifactFile): Promise<Result<LoadedDesign>> {
  const dir = dirname(entry.path)
  return readDesignDir(dir, dirname(dirname(dirname(dir))))
}

/** The design as one page, every screen a section by its id; one screen or variant by its address. */
export async function designHtml(entry: ArtifactFile, section?: string): Promise<Result<string>> {
  const loaded = await loadDesign(entry)
  if (!loaded.ok) return loaded
  const address = section === undefined ? null : screenAddress(section)
  // It brings the App's components along, so only a command that draws a design loads it.
  const { exportDesignInertHtml } = await import("../../core/design/export-html.ts")
  try {
    return ok(
      exportDesignInertHtml(
        entry.name,
        loaded.data.model,
        address ? { ...address, fidelity: "high" } : undefined,
      ),
    )
  } catch (cause) {
    return badArgs(cause instanceof Error ? cause.message : String(cause))
  }
}

/** The screens an export holds, each a page: every one, the one `section` names, or the first. */
export async function designPages(
  entry: ArtifactFile,
  title: string,
  asked: { all: boolean; section?: string },
): Promise<Result<ExportPage[]>> {
  const loaded = await loadDesign(entry)
  if (!loaded.ok) return loaded
  const { model } = loaded.data
  const screens = orderedScreens(model).map(({ id }) => ({ screenId: id }))
  const { section } = asked
  const named = section && (screenAddress(section) ?? { screenId: section })
  const chosen = asked.all ? screens : named ? [named] : screens.slice(0, 1)
  const { designExportPages } = await import("../../core/design/export-html.ts")
  try {
    const states = chosen.map((screen) => ({
      ...screen,
      fidelity: "high" as const,
      playHotspots: false,
    }))
    return ok(designExportPages(title, model, states))
  } catch (cause) {
    return badArgs(cause instanceof Error ? cause.message : String(cause))
  }
}

/** The design rules as a page check reports them; an idea is a note, not a finding. */
export async function designCheck(entry: ArtifactFile) {
  const loaded = await loadDesign(entry)
  if (!loaded.ok) return loaded
  const html = await designHtml(entry)
  if (!html.ok) return html
  const report = checkDesignModel(loaded.data.model)
  const said = (finding: (typeof report.findings)[number]) =>
    [finding.message, finding.suggestedFix].filter(Boolean).join(" Fix: ")
  return ok({
    html: html.data,
    source: {
      valid: report.ok,
      findings: report.findings
        .filter((finding) => finding.severity !== "idea")
        .map((finding) => ({ rule: finding.rule, message: said(finding) })),
      notes: report.findings.filter((finding) => finding.severity === "idea").map(said),
      revision: loaded.data.revision,
      screens: report.checkedScreens,
      verification: "design rules",
      next: `Look at it with \`qualitylayer artifact shot ${entry.name}\`; --section <screen-id> or screen:<id>:<variant> draws one.`,
    },
  })
}
