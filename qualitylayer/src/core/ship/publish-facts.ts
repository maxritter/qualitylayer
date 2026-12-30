// What the Create pull request sheet shows before anything happens: the files its click commits, the
// ones it leaves alone, the commits already there, and whether the App can open the request itself.

import { type Ctx, ok, type Result } from "../../ctx.ts"
import { readTaskFactoryRun } from "../factory-runtime/pin-store.ts"
import { secretsCommitted } from "../git/task-change.ts"
import { senderOf } from "../integrations/approval-git.ts"
import type { ReviewDestination } from "../integrations/review-destination.ts"
import { secretWords } from "../stop/facts-words.ts"
import type { Task } from "../task/store.ts"
import { notApprovedWords } from "./approved-change.ts"
import { dirtyPaths } from "./change-paths.ts"
import { askingGit, personGit } from "./person-git.ts"
import { describePictured, type PicturedText } from "./pr-body.ts"
import { pictureLink } from "./pr-pictures.ts"
import {
  type Blocked,
  blockedBy,
  freeBranch,
  laterThan,
  needsBranch,
  revisionOf,
  type SinceApproval,
  type Subject,
  subjectOf,
  uncommitted,
} from "./publish-subject.ts"
import { commitMessage } from "./publish-text.ts"
import { ghInstalled } from "./pull-request-run.ts"
import { branchAt, type PushTarget, pushTarget, type There, wasPushed } from "./push-target.ts"

export type PublishFacts = {
  /** What the sheet shows, as one value: a step taken for anything else is refused. */
  revision: string
  /** The repository the pull request is opened in. */
  destination: ReviewDestination
  /** Every place the push goes to, and all of it as one value: another one is refused. */
  pushTo: string[]
  to: string
  /** `create` when the App can open the request itself, else `copy`: the person opens it on their host. */
  how: "create" | "copy"
  /** What keeps the App from it, where that is not simply another host. */
  why?: string
  branch: string
  base: string
  /** The checkout is on the base: `branch` is only the name offered for the one to create. */
  newBranch: boolean
  /** There is a remote to push to, and whether it holds the approved commit on this branch already. */
  remote: boolean
  pushed: boolean
  /** Where the branch is there instead, when it was asked and is not at the approved commit. */
  there?: There
  commits: { sha: string; subject: string }[]
  /** The approved files the click commits. */
  files: { path: string; status: "added" | "changed" | "deleted" }[]
  /** The ones among them that may hold more than this task's work. */
  unsure?: string[]
  /** What the checkout holds beside the approved files, and why it stays there. */
  left?: string
  /** That its commits hold a file with a secret's name, in words. */
  secrets?: string
  /** Other changed files in the checkout: they stay as they are. */
  others: string[]
  message: string
  /** The description with the result page's screenshots, where this host can show them. */
  pictured?: PicturedText
  blocked?: Blocked
  /** Commits made after the approval that stay out of this request until the person approves them. */
  later?: SinceApproval
}

/** Why the request cannot be opened on GitHub from where the push goes, or null when it can. */
function notOnGitHub({ request: destination, to }: PushTarget): string | null {
  if (destination.host === "")
    return "Its remote is not a website. Open the request where you do it."
  if (!to.some((place) => place.startsWith("github.com/")))
    return `The push goes to ${to.join(" and ")}, not to GitHub. Open the pull request where you do it.`
  return null
}

/** Why the GitHub CLI cannot open the request for the person, or null when it can. */
async function ghNotReady(ctx: Ctx, task: Task): Promise<string | null> {
  if (!ghInstalled(ctx))
    return "The GitHub CLI (gh) is not installed. Install it, or create the request on GitHub yourself."
  if ((await senderOf(ctx, task.repoRoot).catch(() => null)) === null)
    return "gh is not signed in. Run gh auth login, or create the request on GitHub yourself."
  return null
}

const forgeOf = async (ctx: Ctx, task: Task) =>
  (await readTaskFactoryRun(ctx, task.runtimeDir).catch(() => null))?.pinnedSpec.pr?.forge ??
  "github"

/** The host the push goes to where the App opens no request itself; null for GitHub or no host. */
const otherHost = ({ request, to }: PushTarget, forge: string): ReviewDestination | null =>
  forge === "bitbucket" || to.length === 0 || ["", "github.com"].includes(request.host)
    ? null
    : request

/** The host on which this task's request is opened by hand, read from Git alone. */
export async function openedByHand(ctx: Ctx, task: Task): Promise<ReviewDestination | null> {
  return otherHost(await pushTarget(ctx, task.repoRoot), await forgeOf(ctx, task))
}

/** Whether the App opens the request itself, and what keeps it from that. */
async function howTo(
  ctx: Ctx,
  task: Task,
  target: PushTarget,
  forge: string,
): Promise<Pick<PublishFacts, "how" | "why">> {
  if (target.to.length === 0)
    return {
      how: "copy",
      why: "This repository has no remote, so there is nowhere to open a pull request.",
    }
  if (forge === "bitbucket") return { how: "create" }
  // The two steps name another host, so there is nothing to explain.
  if (otherHost(target, forge) !== null) return { how: "copy" }
  const why = notOnGitHub(target) ?? (await ghNotReady(ctx, task))
  return why === null ? { how: "create" } : { how: "copy", why }
}

/** An earlier click pushed the approved commit to this very place, and the branch is still at it. */
async function isPushed(ctx: Ctx, task: Task, subject: Subject, to: string): Promise<boolean> {
  if (subject.branch === null || uncommitted(subject).length > 0) return false
  const ref = `refs/remotes/origin/${subject.branch}`
  const seen = await ctx.git.run(task.repoRoot, ["rev-parse", "--verify", "--quiet", ref], {
    fresh: true,
  })
  const there = seen.code === 0 && seen.stdout.trim() === subject.head
  return there && (await wasPushed(ctx, task, { commit: subject.head, to }))
}

/** Whether the approved commit is there; `ask` also asks the remote itself, for a push made elsewhere. */
async function pushedNow(
  ctx: Ctx,
  task: Task,
  subject: Subject,
  target: PushTarget,
  ask: boolean,
): Promise<Pick<PublishFacts, "pushed" | "there">> {
  if (await isPushed(ctx, task, subject, target.id)) return { pushed: true }
  const { branch, head } = subject
  if (!ask || branch === null || target.to.length === 0 || uncommitted(subject).length > 0)
    return { pushed: false }
  const there = await branchAt(ctx, task.repoRoot, target, branch, head)
  return "commit" in there && there.commit === head ? { pushed: true } : { pushed: false, there }
}

/** Changed files that are not in the commit; a task's own documents show as their folder. */
async function otherFiles(ctx: Ctx, task: Task, own: string[]): Promise<string[]> {
  const mine = new Set(own)
  const rest = (await dirtyPaths(ctx, task.repoRoot, ["."]))
    .filter((path) => !mine.has(path))
    .map((path) => /^docs\/plans\/[^/]+\//.exec(path)?.[0] ?? path)
  return [...new Set(rest)].sort((a, b) => a.localeCompare(b))
}

async function filesOf(ctx: Ctx, task: Task, subject: Subject): Promise<PublishFacts["files"]> {
  const paths = uncommitted(subject).sort((a, b) => a.localeCompare(b))
  if (paths.length === 0) return []
  const run = await personGit(ctx, task.repoRoot, [
    "ls-tree",
    "-z",
    "--name-only",
    "--full-tree",
    subject.head,
    "--",
    ...paths,
  ])
  const before = new Set(run.out.split("\0"))
  return paths.map((path) => ({
    path,
    status: subject.change.open[path] === null ? "deleted" : before.has(path) ? "changed" : "added",
  }))
}

/**
 * The commits that go out with the branch: what the remote's base lacks, also when they stand on the
 * base here. Without a remote base, what the base here lacks.
 */
export async function commitsOf(
  ctx: Ctx,
  task: Task,
  subject: Pick<Subject, "head" | "base">,
): Promise<PublishFacts["commits"]> {
  let not: string | null = null
  for (const ref of [`refs/heads/${subject.base}`, `refs/remotes/origin/${subject.base}`]) {
    const known = await ctx.git.run(task.repoRoot, ["rev-parse", "--verify", "--quiet", ref])
    if (known.code === 0) not = ref
  }
  if (not === null) return []
  const log = await ctx.git.run(
    task.repoRoot,
    ["log", "--max-count=50", "--format=%H%x1f%s", subject.head, "--not", not],
    { fresh: true },
  )
  if (log.code !== 0) return []
  return log.stdout
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [sha = "", subject = ""] = line.split("\x1f")
      return { sha, subject }
    })
}

export async function publishFacts(
  served: Ctx,
  task: Task,
  { ask = false }: { ask?: boolean } = {},
): Promise<Result<PublishFacts>> {
  const ctx = askingGit(served)
  const found = await subjectOf(ctx, task)
  if (!found.ok) return found
  const subject = found.data
  const target = await pushTarget(ctx, task.repoRoot)
  const way = await howTo(ctx, task, target, await forgeOf(ctx, task))
  const newBranch = needsBranch(subject)
  const pictured =
    way.how === "create" && pictureLink(target) !== null ? await describePictured(ctx, task) : null
  const blocked = await blockedBy(ctx, task, subject)
  const later = await laterThan(ctx, task, subject)
  const left = await notApprovedWords(ctx, task, subject.change.open)
  const secrets = secretWords(await secretsCommitted(ctx, task))
  // A commit goes to the branch that is checked out; one that is made already stays on its own.
  const goesTo = uncommitted(subject).length > 0 ? subject.here : subject.branch
  return ok({
    revision: revisionOf(subject),
    destination: target.request,
    pushTo: target.to,
    to: target.id,
    ...way,
    branch: newBranch ? await freeBranch(ctx, task) : (goesTo ?? ""),
    base: subject.base,
    newBranch,
    remote: target.to.length > 0,
    ...(await pushedNow(ctx, task, subject, target, ask)),
    commits: await commitsOf(ctx, task, subject),
    files: await filesOf(ctx, task, subject),
    ...(subject.change.unsure ? { unsure: subject.change.unsure } : {}),
    ...(left === "" ? {} : { left }),
    ...(secrets === "" ? {} : { secrets }),
    others: await otherFiles(ctx, task, uncommitted(subject)),
    message: await commitMessage(ctx, task),
    ...(pictured === null ? {} : { pictured }),
    ...(blocked === null ? {} : { blocked }),
    ...(later === null ? {} : { later }),
  })
}
