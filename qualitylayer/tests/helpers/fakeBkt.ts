// A scripted `bkt` that answers as Bitbucket Data Center does, from one state file a test changes between
// two reads: the requests with their builds, comments, verdicts and vetoes. It keeps every call. Nothing
// reaches a server, the network or the real home.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { fakeExecutable } from "./fakeExecutable.ts"

export const BITBUCKET = "https://git.acme.example"

type Verdict = "APPROVED" | "NEEDS_WORK" | "UNAPPROVED"
export type FakeRequest = {
  /** `KEY/name#7`. */
  state?: "OPEN" | "MERGED" | "DECLINED"
  head: string
  builds?: Record<string, "SUCCESSFUL" | "FAILED" | "INPROGRESS">
  reviewers?: Record<string, Verdict>
  /** The commit each verdict was given for. */
  reviewedAt?: Record<string, string>
  comments?: { id: number; by: string; text: string; at: number; file?: string; line?: number }[]
  vetoes?: string[]
  conflicted?: boolean
  mergeCommit?: string
}
type State = {
  requests: Record<string, FakeRequest>
  writers: string[]
  signedOut?: boolean
  server: string
}

const SOURCE = (file: string, calls: string) => `
import { appendFileSync, readFileSync } from "node:fs"
const args = process.argv.slice(2)
appendFileSync(${JSON.stringify(calls)}, JSON.stringify(args) + "\\n")
const state = JSON.parse(readFileSync(${JSON.stringify(file)}, "utf8"))
const say = (value) => { console.log(JSON.stringify(value)); process.exit(0) }
const fail = (why) => { console.error(why); process.exit(1) }
if (state.signedOut) fail("401 Unauthorized: sign in with bkt auth login")
if (args.join(" ") === "auth status --json")
  say({ hosts: [{ key: "git.acme.example", kind: "dc", username: "max" }], contexts: [] })
if (args[0] === "pr" && args[1] === "comment") say({ id: 900 })
const path = args[1] ?? ""
const page = (values) => say({ values, isLastPage: true })
if (path.endsWith("/users")) {
  const name = args.find((arg) => arg.startsWith("filter="))?.slice(7)
  page(state.writers.includes(name) ? [{ name }] : [])
}
const build = /build-status\\/1\\.0\\/commits\\/(.+)$/.exec(path)
if (build) {
  const request = Object.values(state.requests).find(({ head }) => head === build[1])
  page(Object.entries(request?.builds ?? {}).map(([key, state]) => ({ key, name: key, state, url: "https://ci.acme.example/" + key })))
}
const place = /projects\\/([^/]+)\\/repos\\/([^/]+)\\/pull-requests\\/(\\d+)(\\/\\w+)?$/.exec(path)
const request = place && state.requests[place[1] + "/" + place[2] + "#" + place[3]]
if (!request) fail("404 No such pull request")
const user = (name) => ({ name })
if (place[4] === "/merge")
  say({
    canMerge: !request.vetoes?.length && !request.conflicted,
    conflicted: request.conflicted === true,
    vetoes: (request.vetoes ?? []).map((summaryMessage) => ({ summaryMessage, detailedMessage: summaryMessage })),
  })
if (place[4] === "/activities")
  page((request.comments ?? []).map(({ id, by, text, at, file, line }) => ({
    action: "COMMENTED",
    comment: { id, text, author: user(by), createdDate: at, comments: [], state: "OPEN" },
    ...(file ? { commentAnchor: { path: file, line } } : {}),
  })))
const repository = { slug: place[2], project: { key: place[1] } }
say({
  title: "A change",
  description: "What it does.",
  version: 1,
  state: request.state ?? "OPEN",
  author: { user: user("max") },
  fromRef: { displayId: "ql/change", latestCommit: request.head, repository },
  toRef: { displayId: "main", latestCommit: "b".repeat(40), repository },
  reviewers: Object.entries(request.reviewers ?? {}).map(([name, status]) => ({ user: user(name), status, lastReviewedCommit: request.reviewedAt?.[name] })),
  participants: [],
  links: { self: [{ href: state.server + "/projects/" + place[1] + "/repos/" + place[2] + "/pull-requests/" + place[3] }] },
  ...(request.mergeCommit ? { properties: { mergeCommit: { id: request.mergeCommit } } } : {}),
})
`

export function installFakeBkt(dir: string) {
  const bin = join(dir, "bkt-bin")
  mkdirSync(bin, { recursive: true })
  const file = join(dir, "bkt.json")
  const calls = join(dir, "bkt-calls.jsonl")
  const state: State = { requests: {}, writers: ["anna"], server: BITBUCKET }
  const keep = () => writeFileSync(file, JSON.stringify(state))
  keep()
  fakeExecutable(bin, "bkt", SOURCE(file, calls))
  return {
    bin,
    url: (request: string) => {
      const [, key, name, number] = /^(.+)\/(.+)#(\d+)$/.exec(request) ?? []
      return `${BITBUCKET}/projects/${key}/repos/${name}/pull-requests/${number}`
    },
    /** What Bitbucket says of a request from now on. */
    says(request: string, change: Partial<FakeRequest>) {
      state.requests[request] = { head: "", ...state.requests[request], ...change }
      keep()
    },
    signedOut(out: boolean) {
      state.signedOut = out
      keep()
    },
    /** Which server `bkt` is set to from now on; another one has a request of the same name. */
    setTo(server: string) {
      state.server = server
      keep()
    },
    calls: () =>
      existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n").filter(Boolean) : [],
  }
}
