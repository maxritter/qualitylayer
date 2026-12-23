// Opening a pull request with `gh` for a branch that is pushed, and the one check before any push of a
// change: a commit the base already holds has nothing to review, so it never goes out.

import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import type { Task } from "../task/store.ts"
import { bodyFilePath, writeBodyFile } from "./pr-body.ts"
import { run } from "./pull-request-run.ts"

const PULL = /https:\/\/\S+\/pull\/\d+/

export type RequestInput = {
  title: string
  body: string
  branch: string
  base?: string
  draft?: boolean
  reviewers?: readonly string[]
  /** The repository to open it in (`github.com/acme/web`); gh picks one from the remotes without it. */
  repository?: string
}

/** The base, here or on the remote, holds this commit already: pushing it would open an empty review. */
export async function nothingToPush(
  ctx: Ctx,
  task: Pick<Task, "repoRoot">,
  commit: string,
  base: string,
): Promise<boolean> {
  for (const ref of [`refs/heads/${base}`, `refs/remotes/origin/${base}`]) {
    const ahead = await ctx.git.run(
      task.repoRoot,
      ["rev-list", "--count", `${ref}..${commit}`, "--"],
      { fresh: true },
    )
    if (ahead.code === 0 && ahead.stdout.trim() === "0") return true
  }
  return false
}

/**
 * `gh pr create` for the pushed branch. A request that is open already is that branch's: its address.
 * gh prints the address as soon as GitHub made the request, also when what follows fails (asking a
 * reviewer) and it exits with an error: that is a request with a note, never one that was not made.
 */
export async function openRequest(
  ctx: Ctx,
  task: Task,
  input: RequestInput,
): Promise<Result<{ url: string | null; existing: boolean; note?: string }>> {
  await writeBodyFile(ctx, task, input.body)
  const made = await run(ctx, task.repoRoot, [
    "gh",
    "pr",
    "create",
    ...(input.repository ? ["--repo", input.repository] : []),
    "--title",
    input.title,
    "--body-file",
    bodyFilePath(task),
    "--head",
    input.branch,
    ...(input.base ? ["--base", input.base] : []),
    ...(input.draft ? ["--draft"] : []),
    ...(input.reviewers ?? []).flatMap((login) => ["--reviewer", login]),
  ])
  const failed = (message: string) => err({ code: "bad_args" as const, message })
  if (made === null) return failed("gh is not installed here.")
  const url = made.stdout.match(PULL)?.[0] ?? null
  if (made.code === 0) return ok({ url, existing: false })
  if (url !== null)
    return ok({
      url,
      existing: false,
      note: `Not everything was set on it: ${made.stderr.trim().replace(/^pull request create failed: /, "") || "gh gave no reason."}`,
    })
  const open = /already exists/i.test(made.stderr) ? made.stderr.match(PULL)?.[0] : undefined
  if (open) return ok({ url: open, existing: true })
  return failed(made.stderr.trim() || "gh gave no answer.")
}
