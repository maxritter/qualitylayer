// Versions by command: what `show` keeps as one, `compare`, `join`, and `new --after`.

import { type ArtifactFile, type ArtifactHome, showArtifact } from "../../core/artifact/store.ts"
import { changeWords, pairSections } from "../../core/artifact/version-changes.ts"
import { artifactVersions, findVersion, versionOf } from "../../core/artifact/versions.ts"
import { joinLater } from "../../core/artifact/versions-join.ts"
import { sameLook } from "../../core/artifact/versions-keep.ts"
import { showVersion } from "../../core/artifact/versions-show.ts"
import {
  artifactHistory,
  failure,
  mutateArtifact,
  readArtifactSource,
} from "../../core/artifact/workspace.ts"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import {
  type ArtifactFlags,
  afterWrite,
  badArgs,
  locateArtifact,
  registeredSource,
  type Where,
} from "./artifact-shared.ts"
import type { WorkspaceInput } from "./artifact-workspace-read.ts"

/** `new --after`: where the artifact it follows is; nothing where none is named. */
export async function followedBy(
  ctx: Ctx,
  at: Where,
  home: ArtifactHome,
  { after }: ArtifactFlags,
): Promise<Result<string | null>> {
  if (typeof after !== "string") return ok(null)
  const found = await locateArtifact(ctx, at, after, home.scope === "project")
  if (!found.ok) return found
  return found.data.home.scope === home.scope
    ? ok(found.data.entry.file)
    : badArgs(
        "--after names an artifact in the same place: both of the task, or both of the project",
      )
}

/** A new artifact that cannot follow the one it names is taken back. */
export async function follow(
  ctx: Ctx,
  home: ArtifactHome,
  made: { file: string; made: string },
  older: string | null,
): Promise<Result<unknown>> {
  if (older === null) return ok(null)
  try {
    await joinLater(ctx, home, made.file, older)
    return ok(null)
  } catch (cause) {
    await ctx.fs.remove(made.made)
    return failure(cause)
  }
}

/**
 * Marks the artifact as shown and keeps what it shows. The Library's page is a file nobody touches here, and
 * a closed task's (`closed`) is only looked at.
 */
export async function keepShown(
  ctx: Ctx,
  home: ArtifactHome,
  entry: ArtifactFile,
  { changed, lasting, closed }: { changed?: string; lasting: boolean; closed?: boolean },
): Promise<Result<Shown>> {
  let updated = 0
  const touch = async () => {
    if (!lasting) updated = (await showArtifact(ctx, entry, changed)).updated
  }
  try {
    if (closed) return await lookedAt(ctx, home, entry)
    if (entry.file.endsWith(".html")) {
      const kept = await showVersion(ctx, home, entry.file, { note: changed?.trim(), touch })
      if (!kept.ok) return kept
      const { revision, ...version } = kept.data
      return ok({ updated, revision, version })
    }
    await touch()
    const read = await registeredSource(ctx, entry)
    return read.ok ? ok({ updated, revision: read.data.revision, version: {} }) : read
  } catch (cause) {
    return failure(cause)
  }
}

async function lookedAt(ctx: Ctx, home: ArtifactHome, entry: ArtifactFile): Promise<Result<Shown>> {
  const updated = (await ctx.fs.stat?.(entry.path))?.mtimeMs ?? 0
  const read = await registeredSource(ctx, entry)
  if (!read.ok) return read
  const { version } = await versionOf(ctx, home, entry.file)
  return ok({ updated, revision: read.data.revision, version: version ? { version } : {} })
}

type Shown = {
  updated: number
  revision: string
  version: { version?: number; earlier?: string[] }
}

/** The sections that differ, in words: by default between the version before and the newest. */
export async function compareVersions(
  ctx: Ctx,
  home: ArtifactHome,
  file: string,
  { from, to }: ArtifactFlags,
): Promise<Result<unknown>> {
  const [newest, before] = await artifactVersions(ctx, home, file)
  const pick = (asked: string | true | undefined, otherwise: { version: number } | undefined) =>
    findVersion(ctx, home, file, typeof asked === "string" ? asked : `v${otherwise?.version ?? 0}`)
  const [a, b] = [await pick(from, before), await pick(to, newest)]
  if (!a || !b) return badArgs("Name two versions artifact history lists: --from v1 --to v2")
  const changes = pairSections(a.html, b.html).filter(({ changed }) => changed)
  const same = sameLook(a, b) ? "These two are the same page." : "Only styles or scripts differ."
  return ok({
    ...{ file, from: a.version, to: b.version },
    changes: changes.map((pair) => changeWords(pair, b.version)),
    ...(changes.length === 0 ? { message: same } : {}),
  })
}

/** `join` and `join --undo`: older artifacts as earlier versions of this one. */
export async function joinCmd(
  ctx: Ctx,
  at: Where,
  home: ArtifactHome,
  file: string,
  { flags, rest = [] }: WorkspaceInput,
): Promise<Result<unknown>> {
  const older: string[] = []
  for (const name of rest) {
    const found = await locateArtifact(ctx, at, name, home.scope === "project")
    if (!found.ok) return found
    older.push(found.data.entry.file)
  }
  const source = await readArtifactSource(ctx, home, file)
  if (!source.ok) return source
  const expected = source.data.revision
  const change = flags.undo
    ? { action: "part" as const, expected }
    : { action: "join" as const, older, expected }
  const done = await mutateArtifact(ctx, home, file, change)
  if (!done.ok) return done
  await afterWrite(ctx, at, home, file)
  return artifactHistory(ctx, home, file)
}
