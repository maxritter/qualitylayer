// A stop's page as the person gets it, in the App, a file or a kept copy: packed into one page, its
// recorded pictures and its proof rows filled in. The agent's file is never written.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { withPageFont } from "../../server/page-font.ts"
import { screenRows } from "../review/screens-store.ts"
import type { Task } from "../task/store.ts"
import { evidenceNamed, fillEvidencePictures } from "./evidence-pictures.ts"
import { resultFallback } from "./fallback.ts"
import { packed, readStopPage } from "./page.ts"
import { stopProof } from "./proof.ts"
import { fillProofSection, withoutProofGap } from "./proof-section.ts"
import { type Stop, stopOfFile } from "./stops.ts"

/** The recorded pictures of these files; one that is unknown or changed is left out. */
export async function recordedPictures(
  ctx: Ctx,
  task: Task,
  named: readonly string[],
): Promise<Map<string, Uint8Array>> {
  const pictures = new Map<string, Uint8Array>()
  if (named.length === 0 || !ctx.fs.readBytes) return pictures
  for (const row of await screenRows(ctx, task).catch(() => [])) {
    if (row.kind !== "picture" || !row.file || !named.includes(row.file)) continue
    const bytes = await ctx.fs.readBytes(join(task.dir, row.file)).catch(() => null)
    if (bytes !== null) pictures.set(row.file, bytes)
  }
  return pictures
}

/** The recorded pictures a page names, as `data:` URLs. */
export async function pictureUrls(
  ctx: Ctx,
  task: Task,
  html: string,
): Promise<Map<string, string>> {
  const pictures = await recordedPictures(ctx, task, evidenceNamed(html))
  return new Map([...pictures].map(([file, bytes]) => [file, dataUrl(bytes)]))
}

const dataUrl = (bytes: Uint8Array) =>
  `data:image/png;base64,${Buffer.from(bytes).toString("base64")}`

/** The pictures a page names as recorded that no record holds, or whose file changed since. */
export async function unrecordedPictures(ctx: Ctx, task: Task, html: string): Promise<string[]> {
  const named = evidenceNamed(html)
  const recorded = await recordedPictures(ctx, task, named)
  return named.filter((file) => !recorded.has(file))
}

/** A packed page with its recorded pictures, its proof rows and the facts over them, as they stand now. */
export async function filled(ctx: Ctx, task: Task, stop: Stop, html: string): Promise<string> {
  const { rows, facts } = await stopProof(ctx, task, stop)
  if (rows.length === 0) return pageForFrame(ctx, task, html)
  const pictures = await pictureUrls(ctx, task, html)
  return withPageFont(fillProofSection(fillEvidencePictures(html, pictures), rows, facts?.words))
}

/**
 * A stop's page for the App's frame: recorded pictures filled in, the proof section empty. The App
 * draws the rows itself under the frame, where no script of the page can repaint them.
 */
export async function pageForFrame(ctx: Ctx, task: Task, html: string): Promise<string> {
  const pictures = await pictureUrls(ctx, task, html)
  return withPageFont(withoutProofGap(fillProofSection(fillEvidencePictures(html, pictures), [])))
}

/** An artifact's packed page, filled in when it is a stop's page; any other comes back as it is. */
export async function fillArtifactPage(
  ctx: Ctx,
  task: Task,
  file: string,
  html: string,
): Promise<string> {
  const stop = await stopOfFile(ctx, task, file)
  return stop === null ? html : filled(ctx, task, stop, html)
}

/**
 * The stop's page, packed and filled in; for a result without one the approved page with the pictures of
 * the running product. Null while there is none that can be shown: the plain document stands for it.
 */
export async function filledStopPage(ctx: Ctx, task: Task, stop: Stop): Promise<string | null> {
  const page = await readStopPage(ctx, task, stop.id)
  const html =
    page === null
      ? ((await resultFallback(ctx, task, stop))?.html ?? null)
      : await packed(ctx, page).catch(() => null)
  return html === null ? null : filled(ctx, task, stop, html)
}
