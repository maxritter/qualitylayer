// A fake `gh` for the Pull request button, answering with gh's own JSON shapes, over a bare repository
// that stands in for GitHub: `create(branch)` is the person creating the pull request on GitHub's
// compare page, `pr list --head` finds it beside a stranger's fork, `api graphql` answers the pull request query from the
// reviews a test puts on it, `pr close` closes it, `api user` is sam-rivera, and only
// klee and ana can write. Every call is logged in `calls.log`.

import { mkdirSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { fakeExecutable } from "./fakeExecutable.ts"

export type FakeGitHub = {
  /** The folder to put first on PATH. */
  bin: string
  state: string
  /** The reviews on the pull request (`commit: "head"` reads the branch's tip). */
  setPr(reviews: unknown[]): void
  /** Whose permission gh cannot look up for now, as in a rate limit; null for nobody. */
  unanswered(login: string | null): void
  /** The person creates the pull request for `branch` on GitHub's page; `url` names it. */
  create(branch: string, url?: string): void
}

export function fakeGitHub(root: string, bare: string, firstUrl: string): FakeGitHub {
  const bin = join(root, "fake-gh")
  const state = join(root, "fake-gh-state")
  mkdirSync(bin, { recursive: true })
  mkdirSync(state, { recursive: true })
  const setPr = (reviews: unknown[]) =>
    writeFileSync(join(state, "pr.json"), JSON.stringify({ reviews }))
  setPr([])
  const unanswered = (login: string | null) => writeFileSync(join(state, "unanswered"), login ?? "")
  unanswered(null)
  fakeExecutable(
    bin,
    "gh",
    `const fs = require("node:fs"), path = require("node:path")
const state = ${JSON.stringify(state)}, bare = ${JSON.stringify(bare)}
const args = process.argv.slice(2)
fs.appendFileSync(path.join(state, "calls.log"), JSON.stringify(args) + "\\n")
const head = () => {
  const branch = fs.readFileSync(path.join(state, "branch"), "utf8")
  return Bun.spawnSync(["git", "--git-dir", bare, "rev-parse", "refs/heads/" + branch]).stdout.toString().trim()
}
if (args[0] === "api" && args[1] === "user") { console.log("sam-rivera"); process.exit(0) }
if (args[0] === "api" && /collaborators\\/(\\w[\\w-]*)\\/permission/.test(args[1])) {
  if (args[1].split("/")[4] === fs.readFileSync(path.join(state, "unanswered"), "utf8")) {
    console.error("gh: API rate limit exceeded (HTTP 403)"); process.exit(1)
  }
  console.log(/collaborators\\/(?:klee|ana)\\//.test(args[1]) ? "write" : "read"); process.exit(0)
}
// The pull request's state (OPEN, or CLOSED once closed) and the link the next create gives.
const prState = () => { try { return fs.readFileSync(path.join(state, "state"), "utf8") } catch { return "OPEN" } }
const prUrl = () => { try { return fs.readFileSync(path.join(state, "url"), "utf8") } catch { return ${JSON.stringify(firstUrl)} } }
if (args[0] === "pr" && args[1] === "create") {
  fs.writeFileSync(path.join(state, "branch"), args[args.indexOf("--head") + 1])
  const file = args.includes("--body-file") ? args[args.indexOf("--body-file") + 1] : null
  fs.writeFileSync(path.join(state, "created.json"), JSON.stringify({ args, body: file ? fs.readFileSync(file, "utf8") : "" }))
  fs.writeFileSync(path.join(state, "state"), "OPEN")
  console.log(prUrl()); process.exit(0)
}
if (args[0] === "pr" && args[1] === "view" && args.includes("state")) { console.log(prState()); process.exit(0) }
// The open pull request for a branch: the one the person created on GitHub's compare page.
if (args[0] === "pr" && args[1] === "list") {
  const asked = args[args.indexOf("--head") + 1]
  let made = null
  try { made = fs.readFileSync(path.join(state, "branch"), "utf8") } catch {}
  const open = made === asked && prState() === "OPEN" && fs.existsSync(path.join(state, "created.json"))
  const url = prUrl()
  // gh filters by the branch's name alone: a stranger's fork with a branch of that name is listed too,
  // the newest first, and each row has only the fields asked for.
  const rows = [
    { number: 43, url: "https://github.com/acme/web/pull/43", isCrossRepository: true },
    ...(open ? [{ number: Number(url.split("/").at(-1)), url, isCrossRepository: false }] : []),
  ].slice(0, Number(args[args.indexOf("--limit") + 1]))
  const fields = args[args.indexOf("--json") + 1].split(",")
  console.log(JSON.stringify(rows.map((row) => Object.fromEntries(fields.map((f) => [f, row[f]])))))
  process.exit(0)
}
if (args[0] === "pr" && args[1] === "edit") {
  const file = args.includes("--body-file") ? args[args.indexOf("--body-file") + 1] : null
  fs.writeFileSync(path.join(state, "edited.json"), JSON.stringify({ args, body: file ? fs.readFileSync(file, "utf8") : "" })); process.exit(0)
}
if (args[0] === "pr" && args[1] === "close") {
  fs.writeFileSync(path.join(state, "closed.json"), JSON.stringify(args))
  fs.writeFileSync(path.join(state, "state"), "CLOSED"); process.exit(0)
}
if (args[0] === "api" && args[1] === "graphql") {
  // GitHub's answer to the pull request query: the newest page of reviews, or the one before a cursor.
  const pr = JSON.parse(fs.readFileSync(path.join(state, "pr.json"), "utf8"))
  const oid = head()
  const who = (a) => ({ login: a.login })
  const before = args.find((a) => a.startsWith("before="))?.slice(7)
  const end = before === undefined ? pr.reviews.length : Number(before)
  const start = Math.max(0, end - 100)
  const reviews = pr.reviews.slice(start, end).map((r) => ({
    id: r.id, state: r.state, url: prUrl() + "#pullrequestreview-" + r.id,
    commit: { oid: r.commit === "head" ? oid : r.commit }, author: who(r.author),
  }))
  console.log(JSON.stringify({ data: { repository: { pullRequest: { state: prState(), headRefOid: oid, reviews: { nodes: reviews, pageInfo: { hasPreviousPage: start > 0, startCursor: String(start) } } } } } }))
  process.exit(0)
}
console.error("unknown command: " + args.join(" ")); process.exit(1)
`,
  )
  const create = (branch: string, url?: string) => {
    writeFileSync(join(state, "branch"), branch)
    if (url !== undefined) writeFileSync(join(state, "url"), url)
    writeFileSync(join(state, "state"), "OPEN")
    writeFileSync(join(state, "created.json"), JSON.stringify({ branch }))
    rmSync(join(state, "closed.json"), { force: true })
  }
  return { bin, state, setPr, unanswered, create }
}
