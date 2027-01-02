// Until version 18: what 16.3 and earlier kept of a page becomes its versions, once per project or task,
// before anything else touches them.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { ARTIFACT_SOURCE_MAX_BYTES } from "../home-caps.ts"
import { deletedFolder } from "./deleted-draft-receipt.ts"
import { artifactMeta, folderArtifactOf } from "./format.ts"
import type { ArtifactHome } from "./store.ts"
import { holdersOf, homesOf, type Receipt, receiptOf, receiptsOf } from "./versions-older-places.ts"
import {
  emptyHistory,
  type History,
  type Index,
  keepTexts,
  look,
  nameOf,
  type Row,
  writeHistory,
  writeIndex,
} from "./versions-store.ts"
import { artifactAnchor, boundedRead, safeArtifactPath, sourceRevision } from "./workspace.ts"
import { historyDir } from "./workspace-history.ts"

type Older = { id: string; file: string; html: string; at: number; action: string } & Pick<
  Row,
  "recordedBy"
>
/** What one artifact of that name was: until it was deleted (`receipt`), or to this day. */
type Life = { id: string; file: string; receipt?: Receipt; history: History; action: string }

/** The template's own words, both still there: nobody drew on it yet. */
export const isTemplate = (html: string) =>
  html.includes("<!-- draw it here, in the project's own design system -->") &&
  html.includes("One sentence on what this part shows.")

export async function bringOlder(ctx: Ctx, home: ArtifactHome, index: Index) {
  const from = historyDir(ctx, home)
  await writeIndex(ctx, home, index)
  const homes = await homesOf(ctx, home)
  const receipts = await receiptsOf(ctx, homes)
  const lives = new Map<string, Life>()
  const names = ((await ctx.fs.exists(from)) ? await ctx.fs.readdir(from) : [])
    .filter((name) => /^\d{13}-[0-9a-f]{64}\.json$/.test(name))
    .sort((a, b) => a.localeCompare(b))
  for (const name of names) {
    const path = join(from, name)
    await safeArtifactPath(ctx, ctx.home, path)
    const old = parsed(await boundedRead(ctx, path, ARTIFACT_SOURCE_MAX_BYTES * 6 + 4096))
    if (!old) continue
    const { file, at } = old
    const holders = await holdersOf(ctx, homes, file)
    const receipt = receiptOf(receipts, holders, { file, at })
    // The id comes from the name, so a second attempt writes the same histories again.
    const id = sourceRevision(`older\n${file}\n${receipt?.id}`).slice(0, 32)
    const life = lives.get(id) ?? { id, file, history: emptyHistory(), action: "" }
    await bringOne(ctx, home, { ...life, ...(receipt ? { receipt } : {}) }, old)
    lives.set(id, { ...life, ...(receipt ? { receipt } : {}), action: old.action })
  }
  for (const life of lives.values())
    if (life.history.rows.length > 0) await nameLife(ctx, home, { index, homes }, life)
  await writeIndex(ctx, home, { ...index, ready: true })
}

/** Its history under the name it has: in Recently deleted, or in the checkout whose page it is. */
async function nameLife(
  ctx: Ctx,
  home: ArtifactHome,
  { index, homes }: { index: Index; homes: ArtifactHome[] },
  { id, file, receipt, history, action }: Life,
) {
  await writeHistory(ctx, home, id, history)
  if (receipt) {
    const payload = join(artifactAnchor(receipt.home), deletedFolder(receipt.home), receipt.id)
    index.deleted[receipt.id] ??= { payload: join(payload, "payload"), names: {}, gone: {} }
    const names = index.deleted[receipt.id]?.names ?? {}
    names[await nameOf(ctx, receipt.home, file)] = id
    return
  }
  const holders = await holdersOf(ctx, homes, file)
  let owner = holders[0]
  if (holders.length > 1)
    for (const each of holders)
      if (sourceRevision(await boundedRead(ctx, each.path)) === history.rows.at(-1)?.revision)
        owner = each
  const names = !owner && action === "delete" ? index.gone : index.names
  names[await nameOf(ctx, owner?.home ?? homes[0] ?? home, file)] = id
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
async function bringOne(ctx: Ctx, home: ArtifactHome, life: Life, old: Older) {
  const { html, id, at, action, recordedBy } = old
  const { rows } = life.history
  if (!["shown", "saved", "restored"].includes(action)) return
  if (life.action === "" && isTemplate(html)) return
  const { title, changed } = artifactMeta(html)
  const last = rows.at(-1)
  const note = action === "shown" ? changed : null
  const kept = { revision: sourceRevision(html), ...(note ? { note } : {}) }
  const same = last?.look === look(html) ? last : undefined
  if (same && (!note || note === same.note)) return
  const texts = await keepTexts(ctx, home, life.id, html)
  if (same) rows[rows.length - 1] = { ...same, ...kept, ...texts }
  else {
    if (last && life.action === "saved" && action === "saved") rows.pop()
    rows.push({
      ...{ id, at, title, look: look(html), ...kept, ...texts },
      ...(recordedBy ? { recordedBy } : {}),
      ...(folderArtifactOf(old.file) ? { bare: true as const } : {}),
    })
  }
}
