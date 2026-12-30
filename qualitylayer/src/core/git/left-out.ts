// Uncommitted files that are not taken into a task's change although nobody else's task owns them: what
// came after the review, what has a secret's name, a repository of its own, and what the agent left out.

import type { Ctx } from "../../ctx.ts"
import { gitRows, literal } from "../ship/change-paths.ts"
import { names } from "../ship/commit-stopped.ts"
import { readReviewed } from "../ship/reviewed.ts"
import { verifyModeOf } from "../task/stages.ts"
import { readEvents, type Task } from "../task/store.ts"

export type LeftOut = { path: string; as: "late" | "secret" | "left" | "repository"; why?: string }

/** Files made to hold a key, a password or a token, by the names their tools give them. */
const SECRET_NAMES: readonly RegExp[] = [
  /^(?:\.env(?:\..+)?|.+\.env|\.envrc|\.dev\.vars)$/i,
  /^(?:\.npmrc|\.pypirc|[._]netrc|\.git-credentials|id_(?:rsa|dsa|ecdsa|ed25519))$/i,
  /^(?:secrets?\.(?:ya?ml|json|toml)|credentials\.json|.*(?:service[-_]?account|client[-_]?secret).*\.json)$/i,
  /\.(?:pem|key|p12|pfx|jks|keystore|ppk|tfstate)$/i,
]
const TEMPLATE = /(?:^|[._-])(?:example|sample|template|dist)(?:[._-]|$)/i

/** `.env.local`, `prod.env`, `server.pem`, `id_rsa`; `.env.example` is a template and none. */
export function secretName(path: string): boolean {
  const name = path.split("/").at(-1) ?? ""
  const secret =
    SECRET_NAMES.some((each) => each.test(name)) || /(?:^|\/)\.aws\/credentials$/.test(path)
  return secret && !TEMPLATE.test(name)
}

/** Of `paths`, the ones the checkout's commit does not hold, staged or not. */
export async function notInHead(ctx: Ctx, cwd: string, paths: string[]): Promise<string[]> {
  if (paths.length === 0) return []
  const held = await gitRows(ctx, cwd, [
    ...["ls-tree", "-r", "-z", "--name-only", "--full-tree", "HEAD", "--"],
    ...literal(paths),
  ])
  const known = new Set(held ?? [])
  return paths.filter((path) => !known.has(path))
}

export const FILE_LEFT = "file:"

/** The files the agent left out and has not come to use since, each with its reason. */
function leftFiles(events: Awaited<ReturnType<typeof readEvents>>): Map<string, string> {
  const left = new Map<string, string>()
  for (const { event, id, why } of events) {
    if (!String(id).startsWith(FILE_LEFT)) continue
    const path = String(id).slice(FILE_LEFT.length)
    if (event === "point_left") left.set(path, String(why))
    if (event === "left_over") left.delete(path)
  }
  return left
}

/**
 * Which of `paths`, all uncommitted and not another's, stay out. `edited` are the ones the task's own
 * sessions wrote: one of those that came after the review is the agent's to finish, and stays in.
 */
export async function leftOutOf(
  ctx: Ctx,
  task: Task,
  paths: string[],
  edited: ReadonlySet<string>,
): Promise<LeftOut[]> {
  if (paths.length === 0) return []
  const root = task.repoRoot
  const secret = new Set(await notInHead(ctx, root, paths.filter(secretName)))
  const events = await readEvents(ctx, task)
  const left = leftFiles(events)
  const standing =
    task.stage === "shipped" || (task.stage === "verify" && verifyModeOf(events) === "yours")
  const reviewed = standing ? await readReviewed(ctx, task) : null
  const seen = reviewed === null ? null : new Set(reviewed.files)
  return paths.flatMap((path): LeftOut[] => {
    if (secret.has(path)) return [{ path, as: "secret" }]
    const why = left.get(path)
    if (why !== undefined) return [{ path, as: "left", why }]
    return seen !== null && !seen.has(path) && !edited.has(path) ? [{ path, as: "late" }] : []
  })
}

const pathsAs = (out: readonly LeftOut[], as: LeftOut["as"]) =>
  out.filter((each) => each.as === as).map(({ path }) => path)

/** What is not in the change, each kind in one sentence; empty when nothing was left out. */
export function leftOutWords(out: readonly LeftOut[]): string {
  const late = pathsAs(out, "late")
  const secret = pathsAs(out, "secret")
  const nested = pathsAs(out, "repository")
  const left = out.filter(({ as }) => as === "left").map(({ path, why }) => `${path} (${why})`)
  return [
    late.length > 0
      ? `Not in this change, ${late.length === 1 ? "it" : "they"} came after the review: ${names(late)}.`
      : "",
    secret.length > 0 ? `Not in this change because the name is a secret's: ${names(secret)}.` : "",
    nested.length > 0 ? `Not in this change, a Git repository of its own: ${names(nested)}.` : "",
    left.length > 0 ? `Left out of this change by the agent: ${names(left)}.` : "",
  ]
    .filter(Boolean)
    .join(" ")
}

/** Why one file is not shown among the change. */
export const leftOutReason = ({ as, why }: LeftOut): string =>
  ({
    late: "Not in this change: it came after the review.",
    secret: "Not in this change: the name is a secret's.",
    repository: "Not in this change: it is a Git repository of its own.",
    left: `Left out of this change by the agent: ${why}`,
  })[as]

/**
 * Said to the agent once the change passed: what stays out of it, and the new files no edit record of its
 * sessions names, which can be somebody else's.
 */
export async function newFilesWords(
  ctx: Ctx,
  task: Task,
  { own, out }: { own: string[]; out: readonly LeftOut[] },
  edited: readonly string[],
): Promise<string[]> {
  const known = new Set(edited)
  const fresh = await notInHead(
    ctx,
    task.repoRoot,
    own.filter((path) => !known.has(path)),
  )
  const left = leftOutWords(out)
  return [
    ...(left === "" ? [] : [left]),
    ...(fresh.length === 0
      ? []
      : [
          `New files in the change that no edit record names: ${names(fresh)}. If one is not yours, leave it out: \`qualitylayer done --leave "${FILE_LEFT}<path>" --why "<why>"\`.`,
        ]),
  ]
}
