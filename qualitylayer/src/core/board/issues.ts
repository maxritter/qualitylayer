// Open GitHub issues with the Board's label as ideas, read with the person's own `gh`. What an issue
// says is a stranger's text: it is quoted as data, never read as an instruction.

import { createHash } from "node:crypto"
import type { Ctx, Result } from "../../ctx.ts"
import { wrapUntrustedInboundEvent } from "../factory-runtime/untrusted-event.ts"
import { signedOutWords } from "../integrations/tickets.ts"
import type { RepoRef } from "../paths.ts"
import { run } from "../ship/pull-request-run.ts"
import { clipText } from "../task/items-helpers.ts"
import { registerProject } from "../task/store.ts"
import { newCard } from "./ledger-actions.ts"
import { newCardAgent } from "./planners.ts"
import { type Ledger, record, transact } from "./store.ts"
import type { BoardCard } from "./types.ts"

export type Issue = { number: number; title: string; body: string; url: string }
export type IssueCounts = { added: number; updated: number; skipped: number }

const LIMIT = 200
const BODY_MAX = 20_000

async function gh(ctx: Ctx, root: string, args: string[]): Promise<unknown> {
  const done = await run(ctx, root, ["gh", ...args])
  if (!done)
    throw Error("gh is not installed. Install it (https://cli.github.com), then gh auth login.")
  if (done.code !== 0) {
    const said = done.stderr.trim().split("\n")[0]?.slice(0, 300) ?? ""
    throw Error(signedOutWords("gh", said, "issues") ?? `gh could not read the issues: ${said}`)
  }
  return JSON.parse(done.stdout)
}

export async function readIssues(ctx: Ctx, root: string, label: string) {
  const view = (await gh(ctx, root, ["repo", "view", "--json", "nameWithOwner"])) as {
    nameWithOwner: string
  }
  const repository = view.nameWithOwner
  const issues = (await gh(ctx, root, [
    ...["issue", "list", "--repo", repository, "--label", label, "--state", "open"],
    ...["--limit", String(LIMIT), "--json", "number,title,body,url"],
  ])) as Issue[]
  return { repository, issues }
}

const source = (issue: Issue) => `GitHub #${issue.number}`

function contextOf(issue: Issue): BoardCard["context"] {
  const quoted = { number: issue.number, title: issue.title, body: clipText(issue.body, BODY_MAX) }
  // The same words give the same envelope, so a second read sees that nothing changed.
  const nonce = createHash("sha256").update(JSON.stringify(quoted)).digest("hex").slice(0, 32)
  return [
    { kind: "note", text: wrapUntrustedInboundEvent(quoted, nonce), source: source(issue) },
    { kind: "link", text: issue.url, source: source(issue) },
  ]
}

const titleOf = (issue: Issue) =>
  clipText(issue.title.replace(/\s+/g, " ").trim(), 200) || `Issue #${issue.number}`

/** Only an idea follows its issue: a card at work or put away keeps what it had. */
function follow(card: BoardCard, issue: Issue): boolean {
  if (card.state !== "idea") return false
  const [note] = contextOf(issue)
  const own = card.context.findIndex(
    (item) => item.kind === "note" && item.source === source(issue),
  )
  if (!note || own < 0 || card.context[own]?.text === note.text) return false
  card.context[own] = note
  card.title = titleOf(issue)
  return true
}

function addIssue(db: Ledger, issue: Issue, repository: string, agent: string, at: number) {
  const card = newCard(db, { op: "create", title: titleOf(issue) }, at)
  card.agent = agent
  card.issue = { url: issue.url, number: issue.number, repository }
  card.context = contextOf(issue)
  db.cards.push(card)
}

export function importIssues(
  ctx: Ctx,
  repo: RepoRef,
  { repository, issues }: { repository: string; issues: Issue[] },
  by: string,
): Promise<Result<IssueCounts>> {
  return transact(ctx, repo, async (db) => {
    const agent = await newCardAgent(ctx)
    const at = ctx.clock.now()
    const counts = { added: 0, updated: 0, skipped: 0 }
    for (const issue of issues) {
      const card = db.cards.find((each) => each.issue?.url === issue.url)
      if (!card) addIssue(db, issue, repository, agent, at)
      counts[!card ? "added" : follow(card, issue) ? "updated" : "skipped"] += 1
    }
    db.issuesReadAt = at
    record(db, by, `Read issues: ${counts.added} added, ${counts.updated} updated`, at)
    if (db.revision === 1) await registerProject(ctx, repo)
    return counts
  })
}
