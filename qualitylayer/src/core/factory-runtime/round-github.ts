// GitHub in a round, through the person's own `gh`.

import type { Ctx } from "../../ctx.ts"
import { accessFor } from "../ship/pr-access.ts"
import { checkOf, type GhCheck } from "../ship/pr-record.ts"
import { replyToPullRequestThread } from "../ship/pr-reply.ts"
import { readConversation } from "../ship/pr-threads.ts"
import { tailOf } from "../ship/pr-watch-github.ts"
import { run } from "../ship/pull-request-run.ts"
import type { Task } from "../task/store.ts"
import { asker, askJson, type Forge, lower, type PullRequest, Refusal } from "./round-forge.ts"

type GhPull = {
  title: string
  body: string
  url: string
  state: string
  isDraft: boolean
  author: { login: string; is_bot?: boolean } | null
  headRefName: string
  headRefOid: string
  baseRefName: string
  baseRefOid: string
  isCrossRepository: boolean
  reviews: { author: { login: string } | null; state: string; commit?: { oid?: string } }[]
  statusCheckRollup: GhCheck[] | null
  commits: { authors?: { login?: string; email?: string }[] }[]
}
const GH_FIELDS =
  "title,body,url,state,isDraft,author,headRefName,headRefOid,baseRefName,baseRefOid,isCrossRepository,reviews,statusCheckRollup,commits"
const GREEN = ["SUCCESS", "NEUTRAL", "SKIPPED"]

/** Each reviewer's last verdict: a comment changes none, and a dismissed one is gone. */
function verdicts(reviews: GhPull["reviews"]): Pick<PullRequest, "approvals" | "objections"> {
  const last = new Map<string, { state: string; commit: string }>()
  for (const { author, state, commit } of reviews)
    if (state !== "COMMENTED" && state !== "PENDING")
      last.set(author?.login ?? "", { state, commit: commit?.oid ?? "" })
  const by = (state: string) => [...last].filter(([, said]) => said.state === state)
  return {
    approvals: by("APPROVED").map(([login, { commit }]) => ({ by: login, commit })),
    objections: by("CHANGES_REQUESTED").map(([login]) => login),
  }
}

function pullOf(repo: string, number: number, pull: GhPull): PullRequest {
  return {
    repo,
    number,
    title: pull.title,
    body: pull.body,
    url: pull.url,
    open: pull.state === "OPEN",
    draft: pull.isDraft,
    author: pull.author?.login ?? "",
    bot: pull.author?.is_bot === true,
    branch: pull.headRefName,
    head: pull.headRefOid,
    base: pull.baseRefName,
    baseHead: pull.baseRefOid,
    fork: pull.isCrossRepository !== false,
    checks: (pull.statusCheckRollup ?? []).map((check) => ({
      ...checkOf(check),
      green: GREEN.includes(check.conclusion || check.state || ""),
    })),
    ...verdicts(pull.reviews),
    writers: lower(
      pull.commits.flatMap(({ authors = [] }) => authors.flatMap((a) => [a.login, a.email])),
    ),
    version: 0,
  }
}

async function logsOf(ctx: Ctx, root: string, pr: PullRequest): Promise<string> {
  const runs = pr.checks
    .filter(({ result }) => result === "failed")
    .flatMap(({ detail }) => /\/actions\/runs\/(\d+)/.exec(detail)?.[1] ?? [])
  const texts: string[] = []
  for (const id of [...new Set(runs)].slice(0, 3)) {
    const log = await run(ctx, root, ["gh", "run", "view", id, "--repo", pr.repo, "--log-failed"])
    if (log?.code === 0) texts.push(tailOf(log.stdout))
  }
  return texts.join("\n\n")
}

export function github(ctx: Ctx, root: string): Forge {
  const ask = asker(ctx, root)
  // The two modules below read a task's checkout and nothing else of it.
  const place = { repoRoot: root } as Task
  // `-f` sends a value as it is; `-F` would read a file for one that starts with `@`.
  const atCommit = (pr: PullRequest, what: string, fields: string[], line?: number) =>
    ask([
      "gh",
      "api",
      `repos/${pr.repo}/pulls/${pr.number}/${what}`,
      ...[`commit_id=${pr.head}`, ...fields].flatMap((field) => ["-f", field]),
      ...(line === undefined ? [] : ["-F", `line=${line}`]),
    ])
  return {
    async me() {
      const [login, status] = await Promise.all([
        ask(["gh", "api", "user", "--jq", ".login"]),
        run(ctx, root, ["gh", "auth", "status"]),
      ])
      if (login.trim() === "") throw new Refusal("gh does not say who is signed in.")
      const listed = `${status?.stdout}\n${status?.stderr}`.matchAll(
        /Logged in to \S+ account (\S+)/g,
      )
      return {
        login: login.trim(),
        accounts: [login.trim(), ...[...listed].map(([, name]) => name as string)],
      }
    },
    async read(repo, number) {
      const pull = await askJson<GhPull>(ask, [
        "gh",
        "pr",
        "view",
        String(number),
        "--repo",
        repo,
        "--json",
        GH_FIELDS,
      ])
      return pullOf(repo, number, pull)
    },
    ref: (number) => `refs/pull/${number}/head`,
    async conversation(pr) {
      const said = await readConversation(ctx, place, pr.url)
      if (said === null) throw new Refusal("gh could not read the comments.")
      return said
    },
    access: (pr, said) => accessFor(ctx, place, pr.url, said, {}),
    logs: (pr) => logsOf(ctx, root, pr),
    async reply(pr, text, thread) {
      if (thread === undefined) {
        await ask(["gh", "pr", "comment", String(pr.number), "--repo", pr.repo, "--body", text])
        return
      }
      const said = await replyToPullRequestThread(ctx, place, thread, text)
      if (!said.ok) throw new Refusal(said.error.message)
    },
    async review(pr, text, at) {
      if (at === undefined) await atCommit(pr, "reviews", ["event=COMMENT", `body=${text}`])
      else {
        const place = [`path=${at.file}`, "side=RIGHT", `body=${text}`]
        await atCommit(pr, "comments", place, at.line)
      }
    },
    async approve(pr) {
      await atCommit(pr, "reviews", ["event=APPROVE"])
    },
    async merge(pr) {
      const said = await askJson<{ viewerDefaultMergeMethod?: string }>(ask, [
        ...["gh", "repo", "view", pr.repo, "--json", "viewerDefaultMergeMethod"],
      ])
      const method = said.viewerDefaultMergeMethod?.toLowerCase() ?? "merge"
      if (!["merge", "squash", "rebase"].includes(method))
        throw new Refusal("GitHub does not say how this repository merges.")
      const target = [String(pr.number), "--repo", pr.repo]
      await ask(["gh", "pr", "merge", ...target, `--${method}`, "--match-head-commit", pr.head])
    },
  }
}
