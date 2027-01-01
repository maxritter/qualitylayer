import { join } from "node:path"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { readConfig } from "../config.ts"
import { BOARD_ACTIVITY_MAX, BOARD_BYTES_MAX } from "../home-caps.ts"
import { projectRuntimeDir, type RepoRef } from "../paths.ts"
import { clipText } from "../task/items-helpers.ts"
import { type BoardCard, type BoardContext, type BoardState, isContextKind } from "./types.ts"

export type Claim = {
  /** The one run of this start, which also names its Board and card: what goes on after a stop goes on with it. */
  key: string
  root: string
  run?: string
  /** The start is under way: a server that stopped in it goes on with it. */
  attempted?: boolean
  agent: string
  machine?: string
  branch?: string
  checkout?: string
}
/** What an approval of a whole Plan covered: when it was given, and each part as it stood then. */
export type Covered = { approved: number; parts: Record<string, string> }
export type Ledger = BoardState & {
  nextCard: number
  claims: Record<string, Claim>
  /** By the card of the large change. */
  covered?: Record<string, Covered>
  receipts: Record<string, string>
}
export class Conflict extends Error {}
export const boardFile = (ctx: Ctx, repo: Pick<RepoRef, "id">) =>
  join(projectRuntimeDir(ctx, repo.id), "board.json")

// Until version 17: keep retired context kinds from older boards as plain notes.
function savedContext(item: BoardContext | null): BoardContext[] {
  if (!item || typeof item.text !== "string" || !item.text.trim()) return []
  if (isContextKind(item.kind)) return [item]
  const ref = typeof item.ref === "string" && item.ref.trim()
  const text = ref ? `${item.text}\n\nOriginal reference: ${JSON.stringify(item.ref)}` : item.text
  return [{ kind: "note", text }]
}

type InboxLedger = Ledger & { inbox?: { text: string; source: string }[]; nextReport?: number }

// Until version 18: the feedback 16.1 and earlier kept in the Board's inbox. Each entry becomes an idea, the
// oldest first, so every read gives it the same ID until the next change saves it.
async function inboxAsIdeas(ctx: Ctx, db: InboxLedger) {
  const { inbox = [] } = db
  delete db.inbox
  delete db.nextReport
  if (!inbox.length) return
  const { agent } = (await readConfig(ctx)).planning.defaults
  const updated = db.activity[0]?.at ?? 0
  for (const { text, source } of inbox.toReversed())
    db.cards.push({
      id: `B-${db.nextCard++}`,
      title: clipText(text.trim().split(/[\r\n]/)[0] ?? "", 200),
      priority: "normal",
      agent,
      context: [{ kind: "note", text, source }],
      state: "idea",
      updated,
    })
}

export async function readLedger(ctx: Ctx, repo: Pick<RepoRef, "id">): Promise<Ledger> {
  const path = boardFile(ctx, repo)
  if (!(await ctx.fs.exists(path)))
    return {
      revision: 0,
      paused: false,
      cards: [],
      activity: [],
      nextCard: 1,
      claims: {},
      receipts: {},
    }
  const parsed = JSON.parse(await ctx.fs.readFile(path)) as Ledger
  if (!Array.isArray(parsed.cards) || !Number.isSafeInteger(parsed.revision) || !parsed.claims)
    throw Error("Cannot read the project board. The saved file has been preserved.")
  for (const card of parsed.cards) {
    card.context = card.context.flatMap(savedContext)
    // Until version 17: one id
    if (typeof card.dependsOn === "string") card.dependsOn = [card.dependsOn]
  }
  await inboxAsIdeas(ctx, parsed)
  return parsed
}
export function snapshot({ nextCard, claims, covered, receipts, ...board }: Ledger): BoardState {
  return board
}
export function record(db: Ledger, actor: string, text: string, at: number, card?: BoardCard) {
  if (card) card.updated = at
  db.activity.unshift({ actor, text, at, ...(card ? { card: card.id } : {}) })
  db.activity.length = Math.min(BOARD_ACTIVITY_MAX, db.activity.length)
  db.revision++
}
export async function transact<T>(
  ctx: Ctx,
  repo: Pick<RepoRef, "id">,
  fn: (db: Ledger, save: () => Promise<void>) => Promise<T>,
): Promise<Result<T>> {
  const path = boardFile(ctx, repo)
  await ctx.fs.mkdir(projectRuntimeDir(ctx, repo.id))
  try {
    return await ctx.fs.withLock(`${path}.lock`, async () => {
      const db = await readLedger(ctx, repo)
      let previous = db.revision
      const save = async () => {
        if (previous === db.revision) return
        const content = JSON.stringify(db)
        if (Buffer.byteLength(content) > BOARD_BYTES_MAX)
          throw Error("Board storage is full. Shorten attached text before saving.")
        await ctx.fs.atomicWrite(path, `${content}\n`, { mode: 0o600 })
        previous = db.revision
      }
      const result = await fn(db, save)
      await save()
      return ok(result)
    })
  } catch (cause) {
    return err({
      code: cause instanceof Conflict ? "groups_changed" : "bad_args",
      message: cause instanceof Error ? cause.message : "Could not update the board.",
    })
  }
}
