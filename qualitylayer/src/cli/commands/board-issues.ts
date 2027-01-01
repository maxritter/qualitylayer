// `qualitylayer board issues`: which label's issues become ideas, and reading them now.

import { importIssues, readIssues } from "../../core/board/issues.ts"
import { readLedger } from "../../core/board/store.ts"
import { ok, type Result } from "../../ctx.ts"
import { actorHere, type CardCall, changeCard } from "./board-change.ts"

const NOTHING = { added: 0, updated: 0, skipped: 0 }

export async function boardIssues(call: CardCall): Promise<Result<unknown>> {
  const { ctx, repo, id, flags } = call
  if (id) throw Error("board issues takes no card.")
  if (typeof flags.label === "string") {
    const { label, ...rest } = flags
    const set = await changeCard({ ...call, op: "issue-label", flags: { ...rest, label } })
    if (!set.ok) return set
  }
  const board = await readLedger(ctx, repo)
  const label = board.issueLabel
  let found = { repository: board.cards.find((card) => card.issue)?.issue?.repository, ...NOTHING }
  if (flags.sync) {
    if (!label) throw Error("Choose the label first: qualitylayer board issues --label <name>.")
    const read = await readIssues(ctx, repo.root, label)
    const added = await importIssues(ctx, repo, read, (await actorHere(ctx, repo, false)).name)
    if (!added.ok) return added
    found = { repository: read.repository, ...added.data }
  }
  const { issuesReadAt } = await readLedger(ctx, repo)
  return ok({
    label: label ?? null,
    repository: found.repository ?? null,
    added: found.added,
    updated: found.updated,
    skipped: found.skipped,
    last_read: issuesReadAt ? new Date(issuesReadAt).toISOString() : null,
  })
}
