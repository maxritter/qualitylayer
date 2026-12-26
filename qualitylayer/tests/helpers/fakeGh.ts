// A scripted `gh` that answers from files in one state folder, so a test changes what GitHub says
// between two reads: the pull request (`pr view`), its review threads (the GraphQL query), a
// reply, and a failing check's log. It opens a pull request on `pr create`, keeping the remote's
// branches at that moment (`created-remote`), and keeps every call.
// Nothing reaches GitHub, the network or the real HOME.

import { spyOn } from "bun:test"
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join, normalize } from "node:path"
import { fakeExecutable } from "./fakeExecutable.ts"
import { fakeGhCall } from "./fakeGhCall.ts"

export const FAKE_PULL_URL = "https://github.com/acme/web/pull/412"

export type FakeCheck = {
  name: string
  status?: string
  conclusion?: string
  detailsUrl?: string
}

export type FakeComment = {
  id: string
  by: string
  body: string
  /** When it was written, ISO; before the test clock's start (2025-09-16T05:20Z) by default. */
  at?: string
  /** The signed-in person wrote it (GitHub's `viewerDidAuthor`). */
  mine?: boolean
  /** A bot (GitHub app) wrote it. */
  bot?: boolean
}

export type FakeThread = {
  id: string
  path?: string
  line?: number | null
  isResolved?: boolean
  comments: FakeComment[]
}

/** A comment on the pull request, or a review's text, outside the code threads. */
export type FakeRemark = {
  id: string
  by: string
  body: string
  /** The text of a review rather than a comment. */
  review?: boolean
  /** The signed-in person wrote it. */
  mine?: boolean
  /** Hidden on GitHub (a comment or a review). */
  minimized?: boolean
  /** When it was written, ISO; before the test clock's start by default. */
  at?: string
  /** A bot (GitHub app) wrote it. */
  bot?: boolean
}

export type FakeReview = {
  /** GitHub's id of the review; one per person by default. */
  id?: string
  by: string
  state: "APPROVED" | "CHANGES_REQUESTED" | "COMMENTED" | "DISMISSED"
}

export type FakePull = {
  state?: "OPEN" | "MERGED" | "CLOSED"
  /** Its text once someone edited it on GitHub; what `pr create` sent by default. */
  body?: string
  checks?: FakeCheck[]
  reviewDecision?: string
  head?: string
  base?: string
  branch?: string
  number?: number
  /** People asked to review who have not yet. */
  requested?: string[]
  /** The latest review of each person who reviewed. */
  reviews?: FakeReview[]
  /** The header's numbers; leave out to have GitHub say none. */
  stats?: { commits: number; files: number; additions: number; deletions: number }
  /** GitHub's merge verdict; MERGEABLE unless a test says CONFLICTING (or UNKNOWN while it computes). */
  mergeable?: "MERGEABLE" | "CONFLICTING" | "UNKNOWN"
}

/** What `gh api repos/…/check-runs/<id>` says of a check run's output. */
export type FakeCheckRun = { title?: string | null; summary?: string | null }

/** The script on PATH: what one call does is `fakeGhCall`'s, so the process and the test's own process agree. */
const SOURCE = (dir: string, url: string) => `
import { fakeGhCall } from ${JSON.stringify(join(import.meta.dir, "fakeGhCall.ts"))}
const { code, out, err } = fakeGhCall(${JSON.stringify(dir)}, ${JSON.stringify(url)}, process.argv.slice(2))
if (out !== "") console.log(out)
if (err) console.error(err)
process.exit(code)
`

export type FakeGh = {
  /** The folder to put on PATH. */
  bin: string
  /** Where the state lives. */
  state: string
  /** Say what `gh pr view` answers from now on. */
  pull(pr?: FakePull): void
  /** Say which threads the GraphQL query answers from now on. */
  threads(list: FakeThread[]): void
  /** Say which comments and review texts the pull request holds from now on. */
  remarks(list: FakeRemark[]): void
  /** Say who has which permission on the repository ("read", "none", "404" for no such collaborator, "failing" for a lookup gh cannot answer); everyone else writes. */
  permissions(map: Record<string, string>): void
  /** Say what the check run with this id holds as its output; without it the read fails. */
  checkRun(id: number, output: FakeCheckRun): void
  /** Say what `gh run view --log-failed` prints from now on. */
  runLog(text: string): void
  /**
   * GitHub on a bad day: `hidden` cannot show the pull request yet; `create` says nothing about where
   * it was made, or makes it and then fails to ask the reviewers, with `why`. No argument ends it.
   */
  odd(day?: { hidden?: boolean; create?: "silent" | "reviewers-fail"; why?: string }): void
  /** Every call so far, as argument lists. */
  calls(): string[][]
  clear(): void
  /**
   * Answer this `gh`'s calls inside the test's own process, with the same answers and the same
   * call log, until the returned function restores `Bun.spawn`. For a test whose point is how
   * often `gh` is called, where hundreds of real processes would only make it slow.
   */
  inProcess(): () => void
}

/** The `gh pr view --json` answer for a pull request in a state. */
export function pullJson(pr: FakePull = {}): Record<string, unknown> {
  const state = pr.state ?? "OPEN"
  return {
    number: pr.number ?? 412,
    title: "Add a --version flag",
    ...(pr.body !== undefined ? { body: pr.body } : {}),
    url: FAKE_PULL_URL,
    state,
    isDraft: false,
    headRefName: pr.branch ?? "feature/version",
    headRefOid: pr.head ?? "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2",
    baseRefName: pr.base ?? "main",
    createdAt: "2026-10-09T09:00:00Z",
    reviewDecision: pr.reviewDecision ?? "",
    mergeable: pr.mergeable ?? "MERGEABLE",
    mergedAt: state === "MERGED" ? "2026-10-09T15:00:00Z" : null,
    closedAt: state === "CLOSED" || state === "MERGED" ? "2026-10-09T15:00:00Z" : null,
    statusCheckRollup: (pr.checks ?? []).map((c) => ({
      __typename: "CheckRun",
      name: c.name,
      status: c.status ?? (c.conclusion === undefined ? "IN_PROGRESS" : "COMPLETED"),
      conclusion: c.conclusion ?? "",
      detailsUrl: c.detailsUrl ?? "",
    })),
    reviewRequests: (pr.requested ?? []).map((login) => ({ __typename: "User", login })),
    latestReviews: (pr.reviews ?? []).map((r) => ({
      id: r.id ?? `review-${r.by}`,
      author: { login: r.by },
      state: r.state,
      submittedAt: "2025-09-16T05:10:00Z",
    })),
    ...(pr.stats !== undefined
      ? {
          commits: Array.from({ length: pr.stats.commits }, (_, i) => ({ oid: `c${i}` })),
          changedFiles: pr.stats.files,
          additions: pr.stats.additions,
          deletions: pr.stats.deletions,
        }
      : {}),
  }
}

export function installFakeGh(dir: string, url = FAKE_PULL_URL): FakeGh {
  const state = join(dir, "gh-state")
  const bin = join(dir, "gh-bin")
  mkdirSync(state, { recursive: true })
  mkdirSync(bin, { recursive: true })
  const program = fakeExecutable(bin, "gh", SOURCE(state, url))
  // What `pr create` makes `pr view` answer, until a test says otherwise.
  writeFileSync(join(state, "pr-default.json"), JSON.stringify(pullJson()))
  const file = (name: string) => join(state, name)
  return {
    bin,
    state,
    pull: (pr) => writeFileSync(file("pr.json"), JSON.stringify(pullJson(pr))),
    threads: (list) => writeFileSync(file("threads.json"), JSON.stringify(list)),
    remarks: (list) => writeFileSync(file("remarks.json"), JSON.stringify(list)),
    permissions: (map) => writeFileSync(file("permissions.json"), JSON.stringify(map)),
    checkRun: (id, output) => writeFileSync(file(`check-run-${id}.json`), JSON.stringify(output)),
    runLog: (text) => writeFileSync(file("run-log.txt"), text),
    odd: (day = {}) => writeFileSync(file("odd.json"), JSON.stringify(day)),
    calls: () =>
      existsSync(file("calls.jsonl"))
        ? readFileSync(file("calls.jsonl"), "utf8")
            .trim()
            .split("\n")
            .filter(Boolean)
            .map((line) => JSON.parse(line) as string[])
        : [],
    clear: () => {
      rmSync(file("calls.jsonl"), { force: true })
      rmSync(file("run-log.txt"), { force: true })
    },
    inProcess: () => {
      const same = (path: unknown) =>
        typeof path === "string" &&
        normalize(path).toLowerCase() === normalize(program).toLowerCase()
      const real = Bun.spawn
      const spy = spyOn(Bun, "spawn").mockImplementation(((
        command: string[],
        options?: { cwd?: string },
      ) => {
        if (!Array.isArray(command) || !same(command[0]))
          return (real as (...args: unknown[]) => unknown)(command, options)
        const { code, out, err } = fakeGhCall(state, url, command.slice(1), options?.cwd)
        return {
          stdout: new Blob([out === "" ? "" : `${out}\n`]).stream(),
          stderr: new Blob([err === undefined ? "" : `${err}\n`]).stream(),
          exited: Promise.resolve(code),
          exitCode: code,
          pid: 0,
          kill: () => {},
        }
      }) as unknown as typeof Bun.spawn)
      return () => spy.mockRestore()
    },
  }
}
