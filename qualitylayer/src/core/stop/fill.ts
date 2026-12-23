// A stop's page as the person gets it, in the App, a file or a kept copy: packed into one page, its
// recorded pictures and its proof rows filled in. The agent's file is never written.

import { basename, dirname, join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { packFolderPage } from "../../server/artifact-pack.ts"
import { withPageFont } from "../../server/page-font.ts"
import { withoutNotice } from "../../workflow/notice.ts"
import { screenRows } from "../review/screens-store.ts"
import type { ClosingPass } from "../ship/closing-pass.ts"
import type { Task } from "../task/store.ts"
import { evidenceNamed, fillEvidencePictures } from "./evidence-pictures.ts"
import { readStopPage, type StopPageFile } from "./page.ts"
import { proofMode, stopProof } from "./proof.ts"
import { fillProofSection } from "./proof-section.ts"
import { type Stop, stopOfFile } from "./stops.ts"

/** The recorded pictures a page names, as `data:` URLs; one that is unknown or changed is left out. */
async function recordedPictures(
  ctx: Ctx,
  task: Task,
  named: readonly string[],
): Promise<Map<string, string>> {
  const pictures = new Map<string, string>()
  if (named.length === 0 || !ctx.fs.readBytes) return pictures
  for (const row of await screenRows(ctx, task).catch(() => [])) {
    if (row.kind !== "picture" || !row.file || !named.includes(row.file)) continue
    const bytes = await ctx.fs.readBytes(join(task.dir, row.file)).catch(() => null)
    if (bytes !== null)
      pictures.set(row.file, `data:image/png;base64,${Buffer.from(bytes).toString("base64")}`)
  }
  return pictures
}

/** The pictures a page names as recorded that no record holds, or whose file changed since. */
export async function unrecordedPictures(ctx: Ctx, task: Task, html: string): Promise<string[]> {
  const named = evidenceNamed(html)
  const recorded = await recordedPictures(ctx, task, named)
  return named.filter((file) => !recorded.has(file))
}

/** A packed page with its recorded pictures, its proof rows and the facts over them, as they stand now. */
export async function filled(
  ctx: Ctx,
  task: Task,
  stop: Stop,
  html: string,
  closing?: ClosingPass,
): Promise<string> {
  const pictures = await recordedPictures(ctx, task, evidenceNamed(html))
  const { mode, rows, facts } = await stopProof(ctx, task, stop, { closing })
  return withPageFont(
    fillProofSection(fillEvidencePictures(html, pictures), rows, mode, facts?.words),
  )
}

/** An empty section keeps the page's own spacing from showing where no rows stand. */
const NO_ROWS = "<style>[data-ql-proof]:empty{display:none!important}</style>"

/**
 * A stop's page for the App's frame: recorded pictures filled in, the proof section empty. The App
 * draws the rows itself under the frame, where no script of the page can repaint them.
 */
export async function pageForFrame(
  ctx: Ctx,
  task: Task,
  stop: Stop,
  html: string,
): Promise<string> {
  const pictures = await recordedPictures(ctx, task, evidenceNamed(html))
  const shown = fillProofSection(fillEvidencePictures(html, pictures), [], proofMode(task, stop))
  return withPageFont(/\sdata-ql-proof[\s=>]/.test(shown) ? `${shown}${NO_ROWS}` : shown)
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

export async function packed(ctx: Ctx, page: StopPageFile): Promise<string | null> {
  if (!page.folder) return withoutNotice(await ctx.fs.readFile(page.path))
  const whole = await packFolderPage(dirname(page.path), basename(page.path))
  return whole.ok ? whole.data.html : null
}

/** The stop's page, packed and filled in; null while there is none that can be shown. */
export async function filledStopPage(
  ctx: Ctx,
  task: Task,
  stop: Stop,
  closing?: ClosingPass,
): Promise<string | null> {
  const page = await readStopPage(ctx, task, stop.id)
  const html = page === null ? null : await packed(ctx, page).catch(() => null)
  return html === null ? null : filled(ctx, task, stop, html, closing)
}
