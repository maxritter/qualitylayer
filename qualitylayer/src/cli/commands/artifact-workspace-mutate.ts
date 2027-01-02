// Workspace mutation subcommands (`push`, `import`, `metadata`, `copy`, `rename`, `delete`,
// `retire`, `restore`) for `qualitylayer artifact`.

import { basename, resolve } from "node:path"
import { folderRevision } from "../../core/artifact/deleted-drafts.ts"
import { folderArtifactOf } from "../../core/artifact/format.ts"
import type { ArtifactHome } from "../../core/artifact/store.ts"
import {
  type ArtifactMutation,
  mutateArtifact,
  readArtifactSource,
} from "../../core/artifact/workspace.ts"
import { ARTIFACT_SOURCE_MAX_BYTES, ARTIFACT_SOURCE_TOO_LARGE } from "../../core/home-caps.ts"
import { ownValue } from "../../core/own-value.ts"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import {
  type ArtifactFlags,
  afterWrite,
  badArgs,
  closedTask,
  type Where,
  WORKSPACE_USAGE,
} from "./artifact-shared.ts"

type MutateInput = { sub: string; flags: ArtifactFlags }

async function buildWriteMutation(
  ctx: Ctx,
  flags: ArtifactFlags,
  expected: string,
): Promise<Result<ArtifactMutation>> {
  if (typeof flags.from !== "string") return badArgs("--from names the complete local HTML source")
  const source = resolve(ctx.env.cwd(), flags.from)
  if (((await ctx.fs.stat?.(source))?.size ?? 0) > ARTIFACT_SOURCE_MAX_BYTES)
    return badArgs(ARTIFACT_SOURCE_TOO_LARGE)
  return ok({ action: "write", html: await ctx.fs.readFile(source), expected })
}

function buildMetadataMutation(flags: ArtifactFlags, expected: string): Result<ArtifactMutation> {
  if (typeof flags.title !== "string" && typeof flags.purpose !== "string")
    return badArgs("Provide --title or --purpose")
  return ok({
    action: "metadata",
    expected,
    ...(typeof flags.title === "string" ? { title: flags.title } : {}),
    ...(typeof flags.purpose === "string" ? { purpose: flags.purpose } : {}),
  })
}

/** A version or a kept text again, the last of those taken back, or a deleted draft. */
function buildRestore(flags: ArtifactFlags, expected: string): Result<ArtifactMutation> {
  const { undo, revision, page } = flags
  if (undo) return ok({ action: "undoRestore", expected })
  if (typeof revision === "string") return ok({ action: "restore", id: revision, expected })
  return page || revision
    ? badArgs("--revision names an entry from artifact history")
    : ok({ action: "restoreDraft", expected })
}

function buildMutation(
  ctx: Ctx,
  sub: string,
  folder: boolean,
  flags: ArtifactFlags,
  expected: string,
): Promise<Result<ArtifactMutation>> | Result<ArtifactMutation> {
  const builders: Record<
    string,
    () => Promise<Result<ArtifactMutation>> | Result<ArtifactMutation>
  > = {
    push: () => buildWriteMutation(ctx, flags, expected),
    import: () => buildWriteMutation(ctx, flags, expected),
    metadata: () => buildMetadataMutation(flags, expected),
    copy: () =>
      typeof flags.to === "string"
        ? ok({ action: folder ? "copyDraft" : "copy", name: flags.to, expected })
        : badArgs("--to names the new artifact"),
    rename: () =>
      typeof flags.to === "string"
        ? ok({ action: "rename", name: flags.to, expected })
        : badArgs("--to names the new artifact"),
    delete: () => ok({ action: flags.page ? "delete" : "deleteDraft", expected }),
    restore: () => buildRestore(flags, expected),
  }
  const build = ownValue(builders, sub === "retire" ? "delete" : sub)
  return build ? build() : badArgs(WORKSPACE_USAGE)
}

/** The revision a change is held against: the one passed, or for a removal and an old version the one there now. */
async function expectedRevision(
  ctx: Ctx,
  home: ArtifactHome,
  file: string,
  { sub, flags }: MutateInput,
  folder: boolean,
): Promise<Result<string>> {
  const passed = flags["if-match"]
  if (typeof passed === "string") return ok(passed)
  const again = sub === "restore" && (flags.undo || flags.revision)
  if ((again || sub === "retire" || sub === "delete") && passed === undefined) {
    if (folder && !again) return ok(await folderRevision(home, file))
    const read = await readArtifactSource(ctx, home, file)
    return read.ok ? ok(read.data.revision) : read
  }
  return badArgs(
    "Read artifact inspect first, then pass --if-match <revision>; use 0 to create an absent artifact",
  )
}

export async function mutateWorkspace(
  ctx: Ctx,
  at: Where,
  home: ArtifactHome,
  file: string,
  input: MutateInput,
): Promise<Result<unknown>> {
  const { sub, flags } = input
  if (home.scope === "task" && at.task !== null && (await closedTask(ctx, at.task)))
    return badArgs("This task is closed; its artifacts are read-only")
  // An explicit --page selects an individual page. Whole drafts go to Recently deleted.
  const folder = flags.page ? null : folderArtifactOf(file)
  const expected = await expectedRevision(ctx, home, file, input, folder !== null)
  if (!expected.ok) return expected
  const change = await buildMutation(ctx, sub, folder !== null, flags, expected.data)
  if (!change.ok) return change
  const result = await mutateArtifact(ctx, home, file, change.data)
  if (!result.ok) return result
  await afterWrite(ctx, at, home, result.data.file)
  const scope = home.scope === "project" ? "--project" : `--task ${at.task?.slug}`
  const name = folder?.name ?? basename(file, ".html")
  return change.data.action === "deleteDraft"
    ? ok({
        ...result.data,
        message: `Moved to Recently deleted. Restore with qualitylayer artifact restore ${name} ${scope}.`,
      })
    : result
}
