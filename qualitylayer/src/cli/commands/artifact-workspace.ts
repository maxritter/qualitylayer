// Workspace subcommands (`inspect`, `push`, `pull`, `import`, `export`, `copy`, `rename`,
// `delete`, `retire`, `history`, `compare`, `join`, `restore`, `metadata`) for `qualitylayer artifact`.

import { deletedDrafts } from "../../core/artifact/deleted-drafts.ts"
import type { LastingRead } from "../../core/artifact/lasting.ts"
import { folderHistory } from "../../core/artifact/lasting-history.ts"
import type { ArtifactFile, ArtifactHome } from "../../core/artifact/store.ts"
import {
  artifactHistory,
  failure,
  siblingPage,
  workspaceFile,
} from "../../core/artifact/workspace.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import {
  type ArtifactFlags,
  badArgs,
  locateArtifact,
  pageOf,
  projectHome,
  taskHome,
  type Where,
} from "./artifact-shared.ts"
import { compareVersions, joinCmd } from "./artifact-versions.ts"
import { mutateWorkspace } from "./artifact-workspace-mutate.ts"
import {
  READS,
  readLastingPage,
  readWorkspacePage,
  type WorkspaceInput,
} from "./artifact-workspace-read.ts"

/** Its commits, and the revisions this computer kept of the page (the ones `restore --revision` takes). */
async function lastingHistory(
  ctx: Ctx,
  at: Where,
  found: { home: ArtifactHome; lasting: LastingRead },
  file: string,
): Promise<Result<unknown>> {
  const commits = await folderHistory(ctx, at.repo.root, found.lasting.folder, () => undefined)
  const kept = await artifactHistory(ctx, found.home, file)
  return kept.ok ? ok({ ...commits, ...kept.data }) : kept
}

async function handleLastingWorkspace(
  ctx: Ctx,
  at: Where,
  found: { home: ArtifactHome; entry: ArtifactFile; lasting: LastingRead },
  input: WorkspaceInput,
): Promise<Result<unknown>> {
  const selected = pageOf(found.entry, input.flags.page)
  if (!selected.ok) return selected
  const { file } = selected.data
  if (input.sub === "history" || input.sub === "compare")
    return input.sub === "history"
      ? lastingHistory(ctx, at, found, file)
      : compareVersions(ctx, found.home, file, input.flags)
  // Outside a task its own pages take a new text, as they do from its agent; a task drafts and folds.
  if (at.task === null && ["push", "restore"].includes(input.sub))
    return mutateWorkspace(ctx, at, found.home, file, input)
  if (!READS.has(input.sub))
    return badArgs(
      "A lasting artifact changes through a task: draft on it, then fold it in at Verify.",
    )
  return readLastingPage(ctx, at, found.lasting, selected.data, input)
}

function dispatchLocalWorkspace(
  ctx: Ctx,
  at: Where,
  home: ArtifactHome,
  file: string,
  input: WorkspaceInput,
): Promise<Result<unknown>> {
  if (input.sub === "history") return artifactHistory(ctx, home, file)
  if (input.sub === "compare") return compareVersions(ctx, home, file, input.flags)
  if (input.sub === "join") return joinCmd(ctx, at, home, file, input)
  if (READS.has(input.sub)) return readWorkspacePage(ctx, at, home, file, input)
  return mutateWorkspace(ctx, at, home, file, input)
}

/** `restore` without a revision or a page brings the newest deleted draft of that name back. */
async function restoreDeleted(
  ctx: Ctx,
  at: Where,
  name: string,
  flags: ArtifactFlags,
): Promise<Result<unknown>> {
  const asked = flags["if-match"]
  const homes = [
    ...(at.task ? [taskHome(at.task)] : []),
    ...(ctx.invocationTask ? [] : [projectHome(at.repo)]),
  ]
  for (const home of homes) {
    const deleted = (await deletedDrafts(ctx, home)).find(
      (row) =>
        row.name === name.replace(/\.html$/, "") && (!asked || row.managerRevision === asked),
    )
    if (deleted)
      return mutateWorkspace(ctx, at, home, deleted.file, {
        sub: "restore",
        flags: { ...flags, "if-match": deleted.managerRevision },
      })
  }
  return badArgs(
    "No matching draft in Recently deleted. To restore a page revision, use --revision and --if-match.",
  )
}

type PickedPage = { file: string; foundEntry?: ArtifactFile }

/** The page the command is about, also one that is not there yet. */
function pickPage(home: ArtifactHome, input: WorkspaceInput): Result<PickedPage> {
  const { sub, name, flags, foundEntry } = input
  // History names a file even after it has left the page picker, including the last page.
  if ((sub === "history" || sub === "restore") && typeof flags.page === "string") {
    const entry = foundEntry?.file ?? workspaceFile(home, name)?.replace(/\.html$/, "/index.html")
    const page = entry && siblingPage(entry, flags.page)
    return page ? ok({ file: page }) : badArgs("Use --page <file.html> with a folder artifact.")
  }
  if (foundEntry) {
    const picked = flags.page === undefined ? ok(foundEntry) : pageOf(foundEntry, flags.page)
    return picked.ok ? ok({ file: picked.data.file, foundEntry: picked.data }) : picked
  }
  const file = workspaceFile(home, name)
  return file === null
    ? err({
        code: "bad_args",
        message: "Use a lower-case artifact name with letters, digits and dashes",
      })
    : ok({ file })
}

async function localAction(
  ctx: Ctx,
  at: Where,
  home: ArtifactHome,
  input: WorkspaceInput,
): Promise<Result<unknown>> {
  const picked = pickPage(home, input)
  if (!picked.ok) return picked
  const { file, foundEntry } = picked.data
  return dispatchLocalWorkspace(ctx, at, home, file, { ...input, foundEntry })
}

const NEEDS_ARTIFACT: ReadonlySet<string> = new Set([
  ...READS,
  "delete",
  "retire",
  "compare",
  "join",
])
const CHANGES_DRAFT: ReadonlySet<string> = new Set(["delete", "retire", "copy"])

async function workspaceAction(
  ctx: Ctx,
  at: Where,
  input: WorkspaceInput,
): Promise<Result<unknown>> {
  const { sub, name, flags } = input
  const draft = !flags.revision && !flags.page && !flags.undo
  if (sub === "restore" && draft) return restoreDeleted(ctx, at, name, flags)
  const found = await locateArtifact(ctx, at, name, flags.project === true)
  if (!found.ok) {
    if (NEEDS_ARTIFACT.has(sub)) return found
    const absentHome =
      flags.project === true || at.task === null ? projectHome(at.repo) : taskHome(at.task)
    return localAction(ctx, at, absentHome, input)
  }
  const { home, entry, lasting } = found.data
  const namesTask = Boolean(at.task && ctx.invocationTask)
  if (namesTask && home.scope !== "task" && CHANGES_DRAFT.has(sub))
    return badArgs("This task has no such draft. Use --project to change a project draft.")
  return lasting
    ? handleLastingWorkspace(ctx, at, { home, entry, lasting }, input)
    : localAction(ctx, at, home, { ...input, foundEntry: entry })
}

export async function workspaceCmd(
  ...args: Parameters<typeof workspaceAction>
): Promise<Result<unknown>> {
  try {
    return await workspaceAction(...args)
  } catch (cause) {
    return failure(cause)
  }
}
