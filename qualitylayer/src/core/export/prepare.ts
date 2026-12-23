// How an artifact's pages become an export: the App's Export and `artifact export` prepare them alike.

import type { ExportFormat, ExportInput, ExportPage } from "./types.ts"

export const exportName = (title: string) =>
  title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80) || "qualitylayer-export"

export async function exportRevision(source: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(source))
  return [...new Uint8Array(digest)].map((n) => n.toString(16).padStart(2, "0")).join("")
}

/** Reads each selected page in turn, so a cancelled export stops before the next one. */
export async function preparePages(
  selected: readonly { file: string; title: string }[],
  sourceOf: (file: string) => Promise<string | undefined>,
  view: Pick<ExportPage, "width" | "section" | "state">,
  signal?: AbortSignal,
): Promise<ExportPage[]> {
  const prepared: ExportPage[] = []
  for (const page of selected) {
    if (signal?.aborted) throw new DOMException("Export cancelled", "AbortError")
    const html = await sourceOf(page.file)
    if (!html) throw new Error(`Could not include “${page.title}”. Open the page and try again.`)
    const file = /[\w.-]{1,160}\.html?$/i.exec(page.file)?.[0]
    prepared.push({ title: page.title, html, ...(file ? { file } : {}), ...view })
  }
  return prepared
}

/** A Plan or a Review as an export names it, and the decision its last page records. */
export const documentTitle = (task: string, step: "plan" | "verify") =>
  `${task} · ${step === "plan" ? "Plan" : "Review"}`
export const recordedDecision = (gate: { target: string; decision: string } | null | undefined) =>
  `Recorded ${gate?.target || "workflow"} decision: ${gate?.decision || "not recorded"}`

export async function artifactExportInput(
  title: string,
  format: ExportFormat,
  pages: ExportPage[],
): Promise<ExportInput> {
  return {
    format,
    title,
    name: exportName(title),
    pages,
    revision: await exportRevision(JSON.stringify(pages)),
  }
}
