// `qualitylayer board create`: one idea from its flags, or several from a file, with what the reply says of them.

import { readFile } from "node:fs/promises"
import { resolve } from "node:path"
import { sortRequest } from "../../core/board/ask.ts"
import { addIdeas, readIdeas } from "../../core/board/ideas-file.ts"
import { similarIdeas } from "../../core/board/search.ts"
import { readLedger } from "../../core/board/store.ts"
import type { BoardCard, BoardState } from "../../core/board/types.ts"
import type { Ctx, Result } from "../../ctx.ts"
import { createdLines } from "../plain-lines.ts"
import { askFromCli } from "./board-ask.ts"
import { actorHere, type CardCall, changeCard } from "./board-change.ts"
import { stdinBytes } from "./next.ts"

/** Ideas that say nearly the same as a new one, so the agent can keep one of them. */
function similarWords(board: BoardState, created: readonly BoardCard[]): string[] {
  const own = new Set(created.map(({ id }) => id))
  const before = { ...board, cards: board.cards.filter(({ id }) => !own.has(id)) }
  return created.flatMap((card) => {
    const found = similarIdeas(before, card)
    if (found.length === 0) return []
    const names = found.map(({ id, title }) => `${id} "${title}"`).join(", ")
    return [
      `${card.id} says nearly the same as ${names}. If it is the same idea, add your note there with qualitylayer board link ${found[0]?.id} --kind note --text "<note>" and run qualitylayer board archive ${card.id}.`,
    ]
  })
}

function reply(board: BoardState, created: readonly BoardCard[], data: object): Result<unknown> {
  const similar = similarWords(board, created)
  return {
    ok: true,
    data: {
      ...data,
      ...(similar.length > 0 ? { similar } : {}),
    },
    terminalText: createdLines(created, similar),
  }
}

/** The file's text; `-` reads what the command is given. */
async function ideasText(ctx: Ctx, from: string): Promise<string> {
  if (from === "-") return new TextDecoder().decode(await stdinBytes())
  return readFile(resolve(ctx.env.cwd(), from), "utf8").catch(() => {
    throw Error(`${from} could not be read. Nothing was saved.`)
  })
}

async function createFrom({ ctx, repo, id, flags, params }: CardCall): Promise<Result<unknown>> {
  if (id || params.length > 0 || Object.keys(flags).length > 1)
    throw Error("--from takes everything from the file: leave out the other words.")
  const text = await ideasText(ctx, String(flags.from))
  const added = await addIdeas(ctx, repo, readIdeas(text), await actorHere(ctx, repo))
  if (!added.ok) return added
  const { board, created } = added.data
  return reply(board, created, {
    revision: board.revision,
    created: created.map(({ id, title }) => ({ id, title })),
  })
}

/** With sorting on: the agent that added the idea sorts it; the person's goes to an agent. */
async function handOver({ ctx, repo }: CardCall, card: BoardCard): Promise<object> {
  if (!(await readLedger(ctx, repo)).sortNew) return {}
  if ((await actorHere(ctx, repo, false)).name !== "CLI")
    return { next: `qualitylayer board sort ${card.id}` }
  const scope = `Board · ${card.id}`
  const asked = await askFromCli(ctx, repo, scope, sortRequest(card.id), card.agent)
  // The idea is saved; with no App to start an agent it waits for `board sort`.
  return asked.ok ? { sorting: asked.data } : {}
}

export async function createCards(call: CardCall): Promise<Result<unknown>> {
  if (call.flags.from !== undefined) return createFrom(call)
  const changed = await changeCard(call)
  if (!changed.ok) return changed
  const { card, revision } = changed.data as { card?: BoardCard; revision: number }
  if (!card) return changed
  const data = { revision, card, ...(await handOver(call, card)) }
  return reply(await readLedger(call.ctx, call.repo), [card], data)
}
