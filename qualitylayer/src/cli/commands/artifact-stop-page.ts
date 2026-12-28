// A stop's page by command: drawn, checked and exported with its recorded pictures and its proof
// rows filled in, as the person sees it in the App.

import type { ArtifactFile, ArtifactHome } from "../../core/artifact/store.ts"
import { codeNamed } from "../../core/stop/code-marks.ts"
import { fillArtifactPage, unrecordedPictures } from "../../core/stop/fill.ts"
import type { Task } from "../../core/task/store.ts"
import type { Ctx } from "../../ctx.ts"
import { codePaths } from "../../server/api-changes.ts"
import { withDiagrams } from "../../server/page-diagrams.ts"

/** The task an artifact belongs to; null for a project's. */
export const taskOfHome = (at: { task: Task | null }, home: ArtifactHome): Task | null =>
  home.scope === "task" ? at.task : null

/** The page as the person reads it. Any artifact that is not a stop's page comes back as it is. */
export const shownPage = async (
  ctx: Ctx,
  task: Task | null,
  entry: Pick<ArtifactFile, "file">,
  html: string,
): Promise<string> => (await drawnPage(ctx, task, entry, html)).html

/** The same with what Mermaid could not read of its diagrams. */
export async function drawnPage(
  ctx: Ctx,
  task: Task | null,
  entry: Pick<ArtifactFile, "file">,
  html: string,
): Promise<{ html: string; findings: { rule: string; message: string }[] }> {
  const filled = task === null ? html : await fillArtifactPage(ctx, task, entry.file, html)
  const { html: shown, problems } = await withDiagrams(ctx, filled)
  const findings = problems.map((problem) => ({
    rule: "diagram-error",
    message: `A diagram could not be drawn, so the page shows its text. ${problem}`,
  }))
  return { html: shown, findings }
}

/** Pictures a page names as recorded that QualityLayer does not hold, or that changed since. */
export async function pictureFindings(
  ctx: Ctx,
  task: Task | null,
  html: string,
): Promise<{ rule: string; message: string }[]> {
  if (task === null) return []
  return (await unrecordedPictures(ctx, task, html)).map((file) => ({
    rule: "unrecorded-picture",
    message: `${file || "An empty data-ql-evidence"} is no picture QualityLayer recorded for this task, or it changed since, so the page shows none. Take it with qualitylayer evidence shot or evidence add, and name the file its reply gives.`,
  }))
}

/** Files a page names as the code behind a part of it that the App's Code does not hold. */
export async function codeFindings(
  ctx: Ctx,
  task: Task | null,
  html: string,
): Promise<{ rule: string; message: string }[]> {
  const named = codeNamed(html)
  const paths = task === null || named.length === 0 ? null : await codePaths(ctx, task)
  if (paths === null) return []
  return named
    .filter((file) => !paths.includes(file))
    .map((file) => ({
      rule: "unknown-code",
      message: `data-ql-code="${file}" is no file this task changed, so a click on it does nothing. Name a changed file by its path from the repository's root, or leave the attribute out.`,
    }))
}
