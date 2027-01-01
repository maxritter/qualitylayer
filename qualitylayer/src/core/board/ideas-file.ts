// Several ideas from one file, for `qualitylayer board create --from`: a list in YAML or JSON.

import { parse } from "yaml"
import type { Ctx, Result } from "../../ctx.ts"
import type { RepoRef } from "../paths.ts"
import { registerProject } from "../task/store.ts"
import { dependencyIds, edit } from "./card-edit.ts"
import { newCard } from "./ledger-actions.ts"
import { type Actor, markOrigin } from "./origin.ts"
import { newCardAgent } from "./planners.ts"
import { dependency } from "./search.ts"
import { type Ledger, record, snapshot, transact } from "./store.ts"
import type { BoardCard, BoardState } from "./types.ts"

const FIELDS = [
  "id",
  "title",
  "note",
  "priority",
  "label",
  "agent",
  "after",
  "repository",
  "partOf",
] as const
type Entry = Partial<Record<(typeof FIELDS)[number], string>>

export const IDEAS_MAX = 50
const CARD_ID = /^B-\d+$/

/** A field left empty, also as YAML and JSON write it: as text, like every value here. */
const EMPTY = new Set(["", "~", "null"])

const SHAPE = `Write a list of ideas, each with a title and, where it helps, ${FIELDS.filter((name) => name !== "title").join(", ")}.`

function entryOf(raw: unknown): Entry {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw Error(SHAPE)
  const entry: Entry = {}
  for (const [key, value] of Object.entries(raw)) {
    const name = FIELDS.find((field) => field === key)
    if (!name) throw Error(`"${key}" is no field of an idea. ${SHAPE}`)
    const text = name === "after" && Array.isArray(value) ? value.join(",") : value
    if (typeof text !== "string") throw Error(`${name} takes one text.`)
    if (!EMPTY.has(text.trim())) entry[name] = text.trim()
  }
  if (entry.id && CARD_ID.test(entry.id))
    throw Error(`"${entry.id}" names a card of the Board. Use another id.`)
  return entry
}

/** Runs `check` for each entry; what it throws names the entry it is about. */
function eachEntry<T, R>(entries: readonly T[], check: (entry: T, at: number) => R): R[] {
  return entries.map((entry, at) => {
    try {
      return check(entry, at)
    } catch (cause) {
      throw Error(
        `Idea ${at + 1}: ${cause instanceof Error ? cause.message : cause} Nothing was saved.`,
      )
    }
  })
}

/** Every value stays text, so the label 2.10 is not read as the number 2.1. */
export function readIdeas(text: string): Entry[] {
  let raw: unknown
  try {
    raw = parse(text, { schema: "failsafe" })
  } catch (cause) {
    const [line] = String(cause instanceof Error ? cause.message : cause).split("\n")
    throw Error(`The file could not be read: ${line} Nothing was saved.`)
  }
  if (!Array.isArray(raw) || raw.length === 0) throw Error(`${SHAPE} Nothing was saved.`)
  if (raw.length > IDEAS_MAX)
    throw Error(`One file takes at most ${IDEAS_MAX} ideas, not ${raw.length}. Nothing was saved.`)
  const entries = eachEntry(raw, entryOf)
  const ids = new Set<string>()
  eachEntry(entries, ({ id }) => {
    if (id && ids.has(id)) throw Error(`The id "${id}" is used twice.`)
    if (id) ids.add(id)
  })
  return entries
}

function addIdea(db: Ledger, entry: Entry, agent: string, at: number): BoardCard {
  const { title, note, priority, label } = entry
  const card = newCard(db, { op: "create", title }, at)
  edit(db, card, {
    op: "create",
    title,
    priority,
    label,
    agent: entry.agent ?? agent,
    context: note ? [{ kind: "note", text: note }] : [],
  })
  db.cards.push(card)
  return card
}

/** What an entry says of other cards: by another entry's id, or a card of the Board. */
function link(
  db: Ledger,
  card: BoardCard,
  entries: readonly Entry[],
  created: readonly BoardCard[],
  place: number,
) {
  const { after, partOf, repository } = entries[place] ?? {}
  const idOf = (field: string, name: string) => {
    const named = created[entries.findIndex(({ id }) => id === name)]
    if (!named && !dependency(db, name)) throw Error(`${field}: there is no "${name}".`)
    return named?.id ?? name
  }
  if (repository) card.repository = repository
  if (partOf) card.partOf = idOf("partOf", partOf)
  const dependsOn = dependencyIds(after).map((name) => idOf("after", name))
  if (dependsOn.length) edit(db, card, { op: "edit", dependsOn })
}

/** All of the ideas, in their order and as one change of the Board, or none. */
export async function addIdeas(
  ctx: Ctx,
  repo: RepoRef,
  entries: readonly Entry[],
  by: Actor,
): Promise<Result<{ board: BoardState; created: BoardCard[] }>> {
  return transact(ctx, repo, async (db) => {
    const agent = await newCardAgent(ctx)
    const at = ctx.clock.now()
    const created = eachEntry(entries, (entry) => addIdea(db, entry, agent, at))
    eachEntry(created, (card, place) => {
      markOrigin(db, card, by)
      link(db, card, entries, created, place)
    })
    const [first, last] = [created[0]?.id, created.at(-1)?.id]
    const which = first === last ? `${first} · ${created[0]?.title}` : `${first} to ${last}`
    record(db, by.name, `Created ${which}`, at)
    if (db.revision === 1) await registerProject(ctx, repo)
    return { board: snapshot(db), created }
  })
}
