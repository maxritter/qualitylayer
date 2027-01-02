// Until version 18: what 16.3 and earlier kept of a page becomes its versions, once per project or task,
// before anything else touches them.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { ARTIFACT_SOURCE_MAX_BYTES } from "../home-caps.ts"
import { artifactMeta, folderArtifactOf } from "./format.ts"
import { type ArtifactHome, artifactPath } from "./store.ts"
import { type Index, type Kept, look, type Row, writeIndex, writeRow } from "./versions-store.ts"
import { boundedRead, safeArtifactPath, sourceRevision } from "./workspace.ts"
import { historyDir } from "./workspace-history.ts"

type Older = { id: string; file: string; html: string; at: number; action: string } & Pick<
  Kept,
  "recordedBy"
>

/** The template's own words, both still there: nobody drew on it yet. */
export const isTemplate = (html: string) =>
  html.includes("<!-- draw it here, in the project's own design system -->") &&
  html.includes("One sentence on what this part shows.")

/** Each file's id comes from its name, so a second attempt writes the same versions again. */
const olderId = (file: string) => sourceRevision(`older\n${file}`).slice(0, 32)

export async function bringOlder(ctx: Ctx, home: ArtifactHome, index: Index) {
  const from = historyDir(ctx, home)
  await writeIndex(ctx, home, index)
  const names = ((await ctx.fs.exists(from)) ? await ctx.fs.readdir(from) : [])
    .filter((name) => /^\d{13}-[0-9a-f]{64}\.json$/.test(name))
    .sort((a, b) => a.localeCompare(b))
  const rows = new Map<string, Row>()
  const before = new Map<string, string>()
  for (const name of names) {
    const path = join(from, name)
    await safeArtifactPath(ctx, ctx.home, path)
    const old = parsed(await boundedRead(ctx, path, ARTIFACT_SOURCE_MAX_BYTES * 6 + 4096))
    if (!old) continue
    const { file, action } = old
    const was = before.get(file)
    before.set(file, action)
    if (!["shown", "saved", "restored"].includes(action)) continue
    if (was === undefined && isTemplate(old.html)) continue
    rows.set(file, await bringOne(ctx, home, old, rows.get(file), was === "saved"))
  }
  for (const [file, { of }] of rows) {
    const path = before.get(file) === "delete" ? artifactPath(home, file) : null
    const names = path && !(await ctx.fs.exists(path)) ? index.gone : index.files
    names[file] = of
  }
  await writeIndex(ctx, home, { ...index, ready: true })
}

function parsed(text: string): Older | null {
  try {
    const old = JSON.parse(text) as Older
    const whole = [old.html, old.file, old.action, old.id].every((each) => typeof each === "string")
    return whole ? old : null
  } catch {
    return null
  }
}

/** Saves that followed each other were one time of editing. */
async function bringOne(
  ctx: Ctx,
  home: ArtifactHome,
  old: Older,
  last: Row | undefined,
  edited: boolean,
): Promise<Row> {
  const { html, id, at, action, recordedBy } = old
  const { title, changed } = artifactMeta(html)
  const own = (last?.own ?? 0) + (edited && action === "saved" && last ? 0 : 1)
  const note = action === "shown" ? changed : null
  const fresh: Row = {
    ...{ version: own, own, of: olderId(old.file) },
    ...{ id, at, revision: sourceRevision(html), look: look(html), title },
    ...(recordedBy ? { recordedBy } : {}),
    ...(folderArtifactOf(old.file) ? { bare: true as const } : {}),
    ...(note ? { note } : {}),
  }
  const same = last?.look === fresh.look ? last : undefined
  if (same && (!note || note === same.note)) return same
  const row = same ? { ...same, revision: fresh.revision, ...(note ? { note } : {}) } : fresh
  await writeRow(ctx, home, row, html)
  return row
}
