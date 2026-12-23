// Workspace subcommands (`inspect`, `push`, `pull`, `import`, `export`, `copy`, `rename`,
// `delete`, `retire`, `history`, `restore`, `metadata`) for `qualitylayer artifact`.

import { resolve } from "node:path"
import { adoptionDetails, adoptionRevision } from "../../core/artifact/adoption.ts"
import { deletedDrafts, folderRevision } from "../../core/artifact/deleted-drafts.ts"
import type { LastingRead } from "../../core/artifact/lasting.ts"
import { folderHistory } from "../../core/artifact/lasting-history.ts"
import type { ArtifactFile, ArtifactHome } from "../../core/artifact/store.ts"
import {
  artifactHistory,
  failure,
  readArtifactSource,
  siblingPage,
  workspaceFile,
} from "../../core/artifact/workspace.ts"
import { injectInteractiveThemeToggle } from "../../core/export/theme-toggle.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { writePullOutput } from "./artifact-revision.ts"
import {
  type ArtifactFlags,
  AUTHORING_GUIDE,
  badArgs,
  locateArtifact,
  pageOf,
  projectHome,
  registeredSource,
  taskHome,
  type Where,
} from "./artifact-shared.ts"
import { inspectTokens } from "./artifact-tokens.ts"
import { mutateWorkspace } from "./artifact-workspace-mutate.ts"

async function readLastingPage(
  ctx: Ctx,
  at: Where,
  lasting: LastingRead,
  selected: ArtifactFile,
  input: { sub: string; name: string; flags: ArtifactFlags },
): Promise<Result<unknown>> {
  const read = await registeredSource(ctx, selected)
  if (!read.ok) return read
  if (input.sub === "inspect")
    return ok({
      ...read.data,
      pages: lasting.pages,
      source: lasting.folder,
      authoring: AUTHORING_GUIDE.trim(),
      ...(await inspectTokens(ctx, at.repo.root, selected, input.name, true)),
    })
  const outputHtml =
    input.sub === "export" ? injectInteractiveThemeToggle(read.data.html) : read.data.html
  const written = await writePullOutput(ctx, input.flags.out, outputHtml)
  return written.ok
    ? ok({
        file: selected.file,
        path: written.data,
        revision: read.data.revision,
        source: lasting.folder,
      })
    : written
}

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
  input: { sub: string; name: string; flags: ArtifactFlags },
): Promise<Result<unknown>> {
  const selected = pageOf(found.entry, input.flags.page)
  if (!selected.ok) return selected
  if (input.sub === "history") return lastingHistory(ctx, at, found, selected.data.file)
  // Outside a task its own pages take a new text, as they do from its agent; a task drafts and folds.
  if (at.task === null && ["push", "restore"].includes(input.sub))
    return mutateWorkspace(ctx, at, found.home, selected.data.file, input)
  if (!["inspect", "pull", "export"].includes(input.sub))
    return badArgs(
      "A lasting artifact changes through a task: draft on it, then fold it in at Verify.",
    )
  return readLastingPage(ctx, at, found.lasting, selected.data, input)
}

async function handleReadWorkspace(
  ctx: Ctx,
  at: Where,
  home: ArtifactHome,
  file: string,
  input: { sub: string; name: string; flags: ArtifactFlags; foundEntry?: ArtifactFile },
): Promise<Result<unknown>> {
  const { sub, name, flags, foundEntry } = input
  const read = await readArtifactSource(ctx, home, file)
  if (!read.ok) return read
  if (sub !== "inspect") {
    const outputHtml =
      sub === "export" ? injectInteractiveThemeToggle(read.data.html) : read.data.html
    const written = await writePullOutput(ctx, flags.out, outputHtml)
    return written.ok
      ? ok({
          file,
          path: written.data,
          revision: read.data.revision,
        })
      : written
  }
  const stamp =
    foundEntry && home.scope === "project"
      ? await adoptionRevision(foundEntry, read.data.html)
      : null
  if (stamp && !stamp.ok) return stamp
  return ok({
    ...read.data,
    ...(foundEntry?.folder && !flags.page
      ? { folderRevision: await folderRevision(home, file) }
      : {}),
    ...(home.scope === "task" ? { path: resolve(home.dir, file) } : {}),
    authoring: AUTHORING_GUIDE.trim(),
    ...(foundEntry
      ? await inspectTokens(ctx, home.root ?? at.repo.root, foundEntry, name, false)
      : {}),
    ...(stamp?.ok
      ? {
          adoption_revision: stamp.data,
          ...(await adoptionDetails(ctx, at.repo, name, stamp.data)),
        }
      : {}),
  })
}

function dispatchLocalWorkspace(
  ctx: Ctx,
  at: Where,
  home: ArtifactHome,
  file: string,
  input: {
    sub: string
    name: string
    flags: ArtifactFlags
    foundEntry?: ArtifactFile
  },
): Promise<Result<unknown>> {
  if (input.sub === "history") return artifactHistory(ctx, home, file)
  if (["inspect", "pull", "export"].includes(input.sub))
    return handleReadWorkspace(ctx, at, home, file, input)
  return mutateWorkspace(ctx, at, home, file, {
    sub: input.sub,
    flags: input.flags,
  })
}

async function workspaceAction(
  ctx: Ctx,
  at: Where,
  sub: string,
  name: string,
  flags: ArtifactFlags,
): Promise<Result<unknown>> {
  if (sub === "restore" && !flags.revision && !flags.page) {
    const homes = [
      ...(at.task ? [taskHome(at.task)] : []),
      ...(ctx.invocationTask ? [] : [projectHome(at.repo)]),
    ]
    for (const home of homes) {
      const deleted = (await deletedDrafts(ctx, home)).find(
        (row) =>
          row.name === name.replace(/\.html$/, "") &&
          (!flags["if-match"] || row.managerRevision === flags["if-match"]),
      )
      if (!deleted) continue
      return mutateWorkspace(ctx, at, home, deleted.file, {
        sub,
        flags: { ...flags, "if-match": deleted.managerRevision },
      })
    }
    return badArgs(
      "No matching draft in Recently deleted. To restore a page revision, use --revision and --if-match.",
    )
  }
  const found = await locateArtifact(ctx, at, name, flags.project === true)
  if (
    found.ok &&
    at.task &&
    ctx.invocationTask &&
    found.data.home.scope !== "task" &&
    ["delete", "retire", "copy"].includes(sub)
  )
    return badArgs("This task has no such draft. Use --project to change a project draft.")
  if (!found.ok && ["inspect", "pull", "export", "delete", "retire"].includes(sub)) return found
  if (found.ok && found.data.lasting)
    return handleLastingWorkspace(
      ctx,
      at,
      { home: found.data.home, entry: found.data.entry, lasting: found.data.lasting },
      { sub, name, flags },
    )
  const home = found.ok
    ? found.data.home
    : flags.project === true || at.task === null
      ? projectHome(at.repo)
      : taskHome(at.task)
  let selectedEntry = found.ok ? found.data.entry : undefined
  // History names a file even after it has left the page picker, including the last page.
  if ((sub === "history" || sub === "restore") && typeof flags.page === "string") {
    const single = workspaceFile(home, name)
    const entry = selectedEntry?.file ?? single?.replace(/\.html$/, "/index.html")
    const page = entry && siblingPage(entry, flags.page)
    if (!page) return badArgs("Use --page <file.html> with a folder artifact.")
    return dispatchLocalWorkspace(ctx, at, home, page, { sub, name, flags })
  }
  if (selectedEntry !== undefined && flags.page !== undefined) {
    const picked = pageOf(selectedEntry, flags.page)
    if (!picked.ok) return picked
    selectedEntry = picked.data
  }
  const file = selectedEntry ? selectedEntry.file : workspaceFile(home, name)
  if (file === null)
    return err({
      code: "bad_args",
      message: "Use a lower-case artifact name with letters, digits and dashes",
    })
  return dispatchLocalWorkspace(ctx, at, home, file, {
    sub,
    name,
    flags,
    foundEntry: selectedEntry,
  })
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
