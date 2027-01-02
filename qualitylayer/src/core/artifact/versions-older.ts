// Until version 18: what 16.3 and earlier kept of a page becomes its versions, once per project or task.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { ARTIFACT_SOURCE_MAX_BYTES } from "../home-caps.ts"
import { artifactMeta, folderArtifactOf } from "./format.ts"
import { type ArtifactHome, commentsHolder } from "./store.ts"
import {
  isTemplate,
  type Kept,
  look,
  readKept,
  versionsDir,
  versionsRoot,
  withVersions,
  write,
} from "./versions-store.ts"
import { boundedRead, safeArtifactPath, sourceRevision } from "./workspace.ts"

const BROUGHT = "older-revisions"
type Older = { id: string; file: string; html: string; at: number; action: string } & Pick<
  Kept,
  "recordedBy"
>

export const bringOlderOnce = async (ctx: Ctx, home: ArtifactHome) => {
  const { runtimeDir } = commentsHolder(ctx, home)
  const done = await ctx.fs.exists(join(versionsRoot(ctx, home), BROUGHT))
  if (!done && (await ctx.fs.exists(join(runtimeDir, "revisions"))))
    await withVersions(ctx, home, () => bringOlder(ctx, home))
}

export async function bringOlder(ctx: Ctx, home: ArtifactHome) {
  const root = versionsRoot(ctx, home)
  await safeArtifactPath(ctx, ctx.home, root)
  if (await ctx.fs.exists(join(root, BROUGHT))) return
  await ctx.fs.mkdir(root)
  const from = join(commentsHolder(ctx, home).runtimeDir, "revisions")
  const names = (await ctx.fs.readdir(from).catch(() => []))
    .filter((name) => /^\d{13}-[0-9a-f]{64}\.json$/.test(name))
    .sort((a, b) => a.localeCompare(b))
  const before = new Map<string, string>()
  for (const name of names) {
    const path = join(from, name)
    const text = await boundedRead(ctx, path, ARTIFACT_SOURCE_MAX_BYTES * 6 + 4096).catch(() => "")
    const old = parsed(text)
    const { file = "", action = "" } = old ?? {}
    const was = before.get(file)
    before.set(file, action)
    if (!old || !["shown", "saved", "restored"].includes(action)) continue
    if (was === undefined && isTemplate(old.html)) continue
    await bringOne(ctx, versionsDir(ctx, home, file), old, was === "saved")
  }
  await ctx.fs.atomicWrite(join(root, BROUGHT), "")
}

function parsed(text: string): Older | null {
  try {
    const old = JSON.parse(text) as Older
    const whole = [old.html, old.file, old.action, old.id].every((each) => typeof each === "string")
    return whole && !old.file.includes("..") ? old : null
  } catch {
    return null
  }
}

/** Saves that followed each other were one time of editing. */
async function bringOne(ctx: Ctx, dir: string, old: Older, edited: boolean) {
  const last = (await readKept(ctx, dir)).at(-1)
  const { html, id, at, action, recordedBy } = old
  const row: Kept = {
    version: (last?.version ?? 0) + (edited && action === "saved" && last ? 0 : 1),
    ...{
      id,
      at,
      revision: sourceRevision(html),
      look: look(html),
      title: artifactMeta(html).title,
    },
    ...(recordedBy ? { recordedBy } : {}),
    ...(folderArtifactOf(old.file) ? { bare: true as const } : {}),
  }
  const note = action === "shown" ? artifactMeta(html).changed : null
  if (last?.look !== row.look) await write(ctx, dir, { ...row, ...(note ? { note } : {}) }, html)
  else if (note && note !== last.note)
    await write(ctx, dir, { ...last, revision: row.revision, note }, html)
}
