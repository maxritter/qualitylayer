// Sorting a new idea: one question for the person, the card it may repeat, or nothing to ask.

import { assertReachable } from "./card-edit.ts"
import { getCard, required } from "./card-input.ts"
import type { Ledger } from "./store.ts"
import type { BoardAction, BoardCard, CardQuestion } from "./types.ts"

const line = (value: unknown, label: string) =>
  required(value, label, 300)
    .split(/[\r\n]+/)
    .map((each) => each.trim())
    .join(" ")

function question(text: string, options: string[] = []): CardQuestion {
  if (options.length < 2 || options.length > 6)
    throw Error('A question takes two to six choices: --option "<a>" --option "<b>".')
  return {
    text: line(text, "a question"),
    options: options.map((each) => line(each, "a choice")),
  }
}

function overlap(db: Ledger, card: BoardCard, id: string) {
  const other = getCard(db, id)
  if (other.id === card.id) throw Error("Name the other card the idea repeats.")
  return other.id
}

export function sortCard(db: Ledger, card: BoardCard, a: BoardAction, at: number) {
  if (a.ready) {
    delete card.overlaps
    if (card.question?.answer === undefined) delete card.question
  }
  if (a.question !== undefined) card.question = question(a.question, a.options)
  if (a.overlaps !== undefined) card.overlaps = overlap(db, card, a.overlaps)
  card.sorted = at
}

/** A choice by its number or its words, or words of their own; the planner reads it with the card. */
export function answerCard(card: BoardCard, a: BoardAction) {
  const asked = card.question
  if (!asked) throw Error(`${card.id} asks nothing.`)
  const said = line(a.answer, "an answer")
  const answer = /^\d+$/.test(said) ? asked.options[Number(said) - 1] : said
  if (!answer) throw Error(`${card.id} has ${asked.options.length} choices.`)
  const text = `${asked.text} ${answer}`
  card.context = card.context.filter((item) => item.source !== "Answer on the card")
  card.context.push({ kind: "note", text, source: "Answer on the card" })
  card.question = { ...asked, answer }
}

/** "Same as B-25": what this card holds moves there, and this one is archived. */
export function mergeCard(db: Ledger, card: BoardCard) {
  if (!card.overlaps) throw Error(`${card.id} names no card it repeats.`)
  const kept = getCard(db, card.overlaps)
  if (kept.task || kept.state === "archived")
    throw Error(`${kept.id} is ${kept.task ? "started" : "archived"}. Archive ${card.id} instead.`)
  if (card.task) throw Error("Return the scheduled card to Ideas before merging.")
  const title = { kind: "note", text: card.title, source: `Merged from ${card.id}` } as const
  kept.context = [...kept.context, title, ...card.context].slice(0, 100)
  kept.issue ??= card.issue
  for (const other of db.cards) repoint(other, card.id, kept.id)
  // What waited for this card waits for the other one now, which may itself wait for it.
  assertReachable(db, kept.id, kept.dependsOn ?? [])
  delete card.issue
  delete card.overlaps
  card.state = "archived"
}

function repoint(other: BoardCard, from: string, to: string) {
  if (!other.dependsOn?.includes(from)) return
  const ids = [...new Set(other.dependsOn.map((id) => (id === from ? to : id)))]
  other.dependsOn = ids.filter((id) => id !== other.id)
}
