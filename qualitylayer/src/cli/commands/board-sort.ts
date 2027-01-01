// `qualitylayer board sort`: the next new idea with what it holds, or what sorting says about one.

import { contextFor } from "../../core/board/dispatch-context.ts"
import { priorityFirst } from "../../core/board/order.ts"
import { readLedger } from "../../core/board/store.ts"
import type { BoardCard } from "../../core/board/types.ts"
import { ok, type Result } from "../../ctx.ts"
import { type CardCall, changeCard } from "./board-change.ts"

const SORT = (id: string) =>
  `qualitylayer board sort ${id} --question "<text>" --option "<a>" --option "<b>", or --overlaps <B-n>, or --ready`

function answer(card: BoardCard, next: string) {
  return {
    id: card.id,
    title: card.title,
    state: card.state,
    question: card.question ?? null,
    overlaps: card.overlaps ?? null,
    factory: card.factory?.id ?? null,
    why: card.factoryWhy ?? null,
    next,
  }
}

const sorts = ({ flags, params }: CardCall) =>
  params.length > 0 || Object.keys(flags).some((name) => name !== "asked")

async function showUnsorted({ ctx, repo, id }: CardCall): Promise<Result<unknown>> {
  const { cards } = await readLedger(ctx, repo)
  const card = id
    ? cards.find((each) => each.id === id)
    : cards.filter((each) => each.state === "idea" && !each.sorted).sort(priorityFirst)[0]
  if (id && !card) throw Error("Choose an existing card in this project.")
  if (!card) return ok({ id: null, next: "Every idea is sorted." })
  const context = card.context.length ? await contextFor(ctx, repo, card) : undefined
  return ok({ ...answer(card, SORT(card.id)), ...(context ? { context } : {}) })
}

export async function sortIdea(call: CardCall): Promise<Result<unknown>> {
  const { id, flags } = call
  if (flags.new !== undefined) return changeCard({ ...call, op: "sort-new", id: undefined })
  if (!sorts(call)) return showUnsorted(call)
  if (!id) throw Error("Name the card: qualitylayer board sort B-1 ...")
  if (flags.factory !== undefined && typeof flags.why !== "string")
    throw Error('Say why that factory: --why "<sentence>".')
  const op = flags.answer === undefined ? "sort" : "answer"
  const changed = await changeCard({ ...call, op })
  if (!changed.ok) return changed
  const { card } = changed.data as { card: BoardCard }
  return { ...changed, data: answer(card, "qualitylayer board sort") }
}
