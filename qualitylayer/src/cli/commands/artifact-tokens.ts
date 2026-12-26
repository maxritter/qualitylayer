// Design-token inspection, refresh, and `artifact tokens` subcommand.

import type { LastingRead } from "../../core/artifact/lasting.ts"
import { type ArtifactFile, type ArtifactHome, findArtifact } from "../../core/artifact/store.ts"
import { checkTokens, targetOf, tokenDrift } from "../../core/artifact/token-drift.ts"
import { refreshTokens } from "../../core/artifact/token-refresh.ts"
import { sourceRevision } from "../../core/artifact/workspace.ts"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import {
  type ArtifactFlags,
  afterWrite,
  badArgs,
  checkedFile,
  closedTask,
  locateArtifact,
  pageOf,
  TOKENS_USAGE,
  type Where,
} from "./artifact-shared.ts"

/** What `artifact inspect` says of a page's design tokens: the state, the first changes, and the way on. */
export async function inspectTokens(
  ctx: Ctx,
  root: string,
  entry: ArtifactFile,
  name: string,
  lasting: boolean,
): Promise<{ tokens: Record<string, unknown>; then_do?: string }> {
  const drift = await tokenDrift(ctx, targetOf(root, entry.path, entry.folder))
  const tokens = {
    state: drift.state,
    ...(drift.count !== undefined ? { count: drift.count } : {}),
    ...(drift.reason !== undefined ? { reason: drift.reason } : {}),
    ...(drift.state === "drifted" ? { changed: drift.changed ?? [] } : {}),
  }
  if (drift.state !== "drifted") return { tokens }
  const count = drift.count ?? 0
  return {
    tokens,
    then_do: `${count} token${count === 1 ? "" : "s"} differ${count === 1 ? "s" : ""} from the design file; run qualitylayer artifact tokens ${name} to see them, ${lasting ? "and draft on this artifact in a task to update them" : "or --refresh to update them"}.`,
  }
}

/**
 * A draft just copied from an existing artifact starts on the design file's values: every page of it is
 * refreshed. Anything that cannot be done safely leaves the draft as copied.
 */
export async function startCurrent(
  ctx: Ctx,
  home: ArtifactHome,
  at: Where,
  name: string,
  copied: string,
): Promise<{ revision: string; line?: string }> {
  const draft = await findArtifact(ctx, home, name)
  if (draft === null) return { revision: copied }
  const root = home.root ?? at.repo.root
  let declarations = 0
  try {
    for (const page of draft.folder?.pages ?? [undefined]) {
      const selected = pageOf(draft, page)
      if (!selected.ok) continue
      const revision = sourceRevision(await ctx.fs.readFile(selected.data.path))
      const done = await refreshTokens(ctx, home, root, selected.data, revision)
      if (done.ok) declarations += done.data.declarations
    }
    const revision = sourceRevision(await ctx.fs.readFile(draft.path))
    if (declarations === 0) return { revision }
    return {
      revision,
      line: `updated ${declarations} value${declarations === 1 ? "" : "s"} to the design file`,
    }
  } catch {
    return { revision: copied }
  }
}

async function reportTokenCheck(
  ctx: Ctx,
  found: {
    home: ArtifactHome
    entry: ArtifactFile
    lasting?: LastingRead
  },
  entry: ArtifactFile,
  root: string,
  name: string,
): Promise<Result<unknown>> {
  const check = await checkTokens(ctx, targetOf(root, entry.path, entry.folder))
  const { result } = check
  const count = result.count ?? 0
  return ok({
    artifact: found.entry.name,
    file: checkedFile(found.lasting, entry),
    page: check.page,
    ...(check.designFile !== null ? { design: check.designFile } : {}),
    ...(check.revision !== null ? { revision: check.revision } : {}),
    tokens: {
      state: result.state,
      ...(result.count !== undefined ? { count: result.count } : {}),
      ...(result.reason !== undefined ? { reason: result.reason } : {}),
    },
    changed: result.changed ?? [],
    ...(result.state === "drifted"
      ? {
          then_do: found.lasting
            ? `${count} token${count === 1 ? "" : "s"} differ from the design file. A lasting artifact changes through a task: draft on it (qualitylayer artifact new <draft> --on ${found.entry.name}), then run qualitylayer artifact tokens <draft> --refresh --if-match <revision> there.`
            : `Update them with qualitylayer artifact tokens ${name} --refresh --if-match ${check.revision}: it rewrites exactly these values and nothing else.`,
        }
      : {}),
  })
}

async function applyTokenRefresh(
  ctx: Ctx,
  at: Where,
  found: { home: ArtifactHome; entry: ArtifactFile; lasting?: unknown },
  entry: ArtifactFile,
  input: { root: string; name: string; ifMatch: string | true | undefined },
): Promise<Result<unknown>> {
  if (found.lasting)
    return badArgs(
      `A lasting artifact changes through a task: draft on it (qualitylayer artifact new <draft> --on ${found.entry.name}), then refresh the draft's tokens there.`,
    )
  if (typeof input.ifMatch !== "string")
    return badArgs(
      "Run artifact tokens first, then pass the revision it returns as --if-match <revision>",
    )
  if (found.home.scope === "task" && at.task !== null && (await closedTask(ctx, at.task)))
    return badArgs("This task is closed; its artifacts are read-only")
  const refreshed = await refreshTokens(ctx, found.home, input.root, entry, input.ifMatch)
  if (!refreshed.ok) return refreshed
  if (refreshed.data.declarations > 0) await afterWrite(ctx, at, found.home, entry.file)
  return ok({
    artifact: found.entry.name,
    file: entry.file,
    ...refreshed.data,
    message:
      refreshed.data.declarations === 0
        ? "Nothing to update: no declaration differs from the design file."
        : `Updated ${refreshed.data.declarations} declaration${refreshed.data.declarations === 1 ? "" : "s"} to the design file's values. Run qualitylayer artifact show ${input.name} to mark it updated.`,
  })
}

/** `artifact tokens <name>`: the declarations that differ from the design file, and with --refresh their update. */
export async function tokensCmd(
  ctx: Ctx,
  at: Where,
  name: string,
  flags: ArtifactFlags,
): Promise<Result<unknown>> {
  const allowed = ["project", "page", "refresh", "if-match"]
  if (
    Object.keys(flags).some((key) => !allowed.includes(key)) ||
    (flags["if-match"] !== undefined && flags.refresh !== true)
  )
    return badArgs(`usage: qualitylayer ${TOKENS_USAGE}`)
  const found = await locateArtifact(ctx, at, name, flags.project === true)
  if (!found.ok) return found
  const selected = pageOf(found.data.entry, flags.page)
  if (!selected.ok) return selected
  const root = found.data.home.root ?? at.repo.root
  return flags.refresh === true
    ? applyTokenRefresh(ctx, at, found.data, selected.data, {
        root,
        name,
        ifMatch: flags["if-match"],
      })
    : reportTokenCheck(ctx, found.data, selected.data, root, name)
}
