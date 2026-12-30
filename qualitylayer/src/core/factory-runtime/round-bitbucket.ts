// Bitbucket Data Center through the person's own `bkt`: for a round, and for a task's own pull request.

import type { Ctx } from "../../ctx.ts"
import {
  cleanCheckName,
  type PrAccess,
  type PrCheckResult,
  type PrReviewer,
} from "../ship/pr-record.ts"
import type { PrComment, PrConversation, PrThread } from "../ship/pr-threads.ts"
import {
  asker,
  askJson,
  type Forge,
  lower,
  type Me,
  type PullRequest,
  Refusal,
  sameName,
} from "./round-forge.ts"

type BbUser = { name: string; slug?: string }
type BbRef = {
  displayId: string
  latestCommit: string
  repository: { slug: string; project: { key: string } }
}
type BbReviewer = { user: BbUser; status?: string; lastReviewedCommit?: string }
type BbPull = {
  title: string
  description?: string
  version: number
  state: string
  draft?: boolean
  author: { user: BbUser }
  fromRef: BbRef
  toRef: BbRef
  reviewers?: BbReviewer[]
  participants?: BbReviewer[]
  links?: { self?: { href: string }[] }
  properties?: { mergeCommit?: { id: string } }
}
type BbMerge = {
  conflicted?: boolean
  vetoes?: { summaryMessage?: string; detailedMessage?: string }[]
}
type BbComment = {
  id: number
  text: string
  author: BbUser
  createdDate?: number
  threadResolved?: boolean
  state?: string
  comments?: BbComment[]
}
type BbActivity = {
  action: string
  comment?: BbComment
  commentAnchor?: { path?: string; line?: number }
}
type BbPage<T> = { values: T[]; isLastPage?: boolean }
type BbBuild = { key: string; name?: string; state: string; url?: string }
type BbCommit = { author?: { name?: string; emailAddress?: string } }
type BbHosts = {
  hosts: { key: string; kind: string; username?: string }[]
  contexts: { host: string; active?: boolean }[]
}

const bbPlace = ({ repository }: BbRef) => `${repository.project.key}/${repository.slug}`

function bbThread({ comment, commentAnchor }: BbActivity, me: string): PrThread[] {
  if (comment === undefined || comment.threadResolved || comment.state === "RESOLVED") return []
  const all = (c: BbComment): PrComment[] => [
    {
      id: String(c.id),
      by: c.author.name,
      text: c.text,
      at: c.createdDate ?? 0,
      url: "",
      mine: sameName(c.author.name, me),
      bot: false,
    },
    ...(c.comments ?? []).flatMap(all),
  ]
  const { path = "", line = null } = commentAnchor ?? {}
  return [{ id: String(comment.id), path, line, comments: all(comment) }]
}

const RESULTS: Record<string, PrCheckResult> = { SUCCESSFUL: "passed", INPROGRESS: "running" }

/** Builds beyond the page read count as one that is not green. */
const buildsOf = ({ values, isLastPage }: BbPage<BbBuild>): PullRequest["checks"] => [
  ...values.map(({ key, name, state, url = "" }) => ({
    name: cleanCheckName(name || key),
    result: RESULTS[state] ?? "failed",
    green: state === "SUCCESSFUL",
    detail: url,
  })),
  ...(isLastPage === false
    ? [{ name: "more builds", result: "running" as const, green: false, detail: "" }]
    : []),
]

const addressOf = ({ links }: BbPull): string => links?.self?.[0]?.href ?? ""

function pullOf(
  place: { repo: string; number: number },
  pull: BbPull,
  builds: BbPage<BbBuild>,
  commits: BbCommit[],
): PullRequest {
  const people = [...(pull.reviewers ?? []), ...(pull.participants ?? [])]
  const by = (status: string) => people.filter((each) => each.status === status)
  return {
    ...place,
    title: pull.title,
    body: pull.description ?? "",
    url: addressOf(pull),
    open: pull.state === "OPEN",
    draft: pull.draft === true,
    author: pull.author.user.name,
    bot: false,
    branch: pull.fromRef.displayId,
    head: pull.fromRef.latestCommit,
    base: pull.toRef.displayId,
    baseHead: pull.toRef.latestCommit,
    fork: bbPlace(pull.fromRef) !== bbPlace(pull.toRef),
    checks: buildsOf(builds),
    approvals: by("APPROVED").map(({ user, lastReviewedCommit = "" }) => ({
      by: user.name,
      commit: lastReviewedCommit,
    })),
    objections: by("NEEDS_WORK").map(({ user }) => user.name),
    writers: lower(commits.flatMap(({ author }) => [author?.name, author?.emailAddress])),
    version: pull.version,
  }
}

const REVIEWS: Record<string, PrReviewer["state"]> = { APPROVED: "approved", NEEDS_WORK: "changes" }

/** Everyone asked to review, and whoever else gave a verdict. */
const reviewersIn = ({ reviewers = [], participants = [] }: BbPull): Reviewed[] => [
  ...reviewers.map(({ user, status = "", lastReviewedCommit: commit = "" }) => ({
    name: user.name,
    state: REVIEWS[status] ?? ("asked" as const),
    commit,
  })),
  ...participants.flatMap(({ user, status = "", lastReviewedCommit: commit = "" }) => {
    const state = REVIEWS[status]
    return state === undefined ? [] : [{ name: user.name, state, commit }]
  }),
]

/** With the commit the verdict was given for. */
type Reviewed = PrReviewer & { commit: string }

type Place = Pick<PullRequest, "repo" | "number">

/** A task's own request: what a round reads, and what a person follows it by. */
type Followed = PullRequest & {
  state: string
  reviewers: Reviewed[]
  mergeCommit?: string
  conflicted: boolean
  /** Why the server would refuse the merge, each in its own words. */
  vetoes: string[]
}

/** Only an open request can be asked whether it may merge. */
const mergeOf = async (pull: BbPull, ask: () => Promise<BbMerge>): Promise<BbMerge> =>
  pull.state === "OPEN" ? ask() : {}

function followedOf(pull: BbPull, read: PullRequest, merge: BbMerge): Followed {
  const mergeCommit = pull.properties?.mergeCommit?.id
  return {
    ...read,
    state: pull.state,
    reviewers: reviewersIn(pull),
    ...(mergeCommit === undefined ? {} : { mergeCommit }),
    conflicted: merge.conflicted === true,
    vetoes: (merge.vetoes ?? []).flatMap(
      ({ summaryMessage, detailedMessage }) => summaryMessage || detailedMessage || [],
    ),
  }
}

type Bitbucket = Omit<Forge, "conversation" | "access" | "reply"> & {
  follow(repo: string, number: number): Promise<Followed>
  /** Its address, as the server `bkt` is set to gives it. */
  address(pr: Place): Promise<string>
  conversation(pr: Place): ReturnType<Forge["conversation"]>
  access(pr: Place, said: PrConversation): Promise<PrAccess>
  reply(pr: Place, text: string, thread?: string): Promise<void>
}

export function bitbucket(ctx: Ctx, root: string): Bitbucket {
  const ask = asker(ctx, root)
  const rest = (repo: string, number?: number) => {
    const [project, name] = repo.split("/")
    const request = number === undefined ? "" : `/pull-requests/${number}`
    return `/rest/api/1.0/projects/${project}/repos/${name}${request}`
  }
  const get = <T>(path: string, params: string[] = []) =>
    askJson<T>(ask, ["bkt", "api", path, ...params.flatMap((each) => ["-P", each])])
  const say = ({ repo, number }: Place, text: string, more: string[]) => {
    const [project = "", name = ""] = repo.split("/")
    const target = [String(number), "--project", project, "--repo", name]
    return ask(["bkt", "pr", "comment", ...target, `--text=${text}`, ...more])
  }
  const send = (method: string, path: string, body: object) =>
    ask(["bkt", "api", path, "-X", method, "-d", JSON.stringify(body)])
  const me = async (): Promise<Me> => {
    const { hosts, contexts } = await askJson<BbHosts>(ask, ["bkt", "auth", "status", "--json"])
    const active = contexts?.find((each) => each.active)?.host
    const host = hosts.length === 1 ? hosts[0] : hosts.find(({ key }) => key === active)
    if (host?.kind !== "dc" || !host.username)
      throw new Refusal("bkt does not say who is signed in to a Bitbucket Data Center.")
    return { login: host.username, accounts: hosts.flatMap(({ username }) => username ?? []) }
  }
  const buildsOn = ({ fromRef }: BbPull) =>
    get<BbPage<BbBuild>>(`/rest/build-status/1.0/commits/${fromRef.latestCommit}`, ["limit=100"])
  return {
    me,
    async follow(repo, number) {
      const pull = await get<BbPull>(rest(repo, number))
      const [builds, merge] = await Promise.all([
        buildsOn(pull),
        mergeOf(pull, () => get<BbMerge>(`${rest(repo, number)}/merge`)),
      ])
      return followedOf(pull, pullOf({ repo, number }, pull, builds, []), merge)
    },
    address: async ({ repo, number }) => addressOf(await get<BbPull>(rest(repo, number))),
    async read(repo, number) {
      const pull = await get<BbPull>(rest(repo, number))
      const [builds, commits] = await Promise.all([
        buildsOn(pull),
        get<BbPage<BbCommit>>(`${rest(repo, number)}/commits`, ["limit=100"]),
      ])
      return pullOf({ repo, number }, pull, builds, commits.values)
    },
    ref: (number) => `refs/pull-requests/${number}/from`,
    async conversation(pr) {
      const [{ login }, { values }] = await Promise.all([
        me(),
        get<BbPage<BbActivity>>(`${rest(pr.repo, pr.number)}/activities`, ["limit=500"]),
      ])
      return { threads: values.flatMap((each) => bbThread(each, login)), remarks: [] }
    },
    async access(pr, { threads, remarks }) {
      const [project, name] = pr.repo.split("/")
      const asked = [...threads.flatMap(({ comments }) => comments), ...remarks]
      const access: PrAccess = {}
      for (const by of new Set(asked.map((each) => each.by))) {
        const found = await get<BbPage<BbUser>>("/rest/api/1.0/users", [
          `filter=${by}`,
          "permission.1=REPO_WRITE",
          `permission.1.projectKey=${project}`,
          `permission.1.repositorySlug=${name}`,
          "limit=100",
        ])
        access[by] = found.values.some((user) => user.name === by) ? "write" : "none"
      }
      return access
    },
    logs: async () => "",
    async reply(pr, text, thread) {
      await say(pr, text, thread === undefined ? [] : ["--parent", thread])
    },
    async review(pr, text, at) {
      await say(pr, text, at === undefined ? [] : [`--file=${at.file}`, `--to-line=${at.line}`])
    },
    async approve(pr, { login }) {
      const path = `${rest(pr.repo, pr.number)}/participants/${encodeURIComponent(login)}`
      await send("PUT", path, { status: "APPROVED", lastReviewedCommit: pr.head })
    },
    async merge(pr) {
      await send("POST", `${rest(pr.repo, pr.number)}/merge`, { version: pr.version })
    },
  }
}
