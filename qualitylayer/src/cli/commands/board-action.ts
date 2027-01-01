// The flags of `qualitylayer board` as one Board action, and what a change answers with.

import type { BoardAction, BoardState } from "../../core/board/types.ts"

export type Flags = Record<string, string | true>

const nullWhen = (value: string, ...words: string[]) => (words.includes(value) ? null : value)

export function applyActionFlags(action: BoardAction, f: Record<string, string>, flags: Flags) {
  if (f.confirm) action.confirm = f.confirm
  if (f.label !== undefined) action.label = nullWhen(f.label, "none")
  for (const key of ["agent", "priority", "title"] as const) if (f[key]) action[key] = f[key]
  if (f.branch) action.branch = nullWhen(f.branch, "default", "none")
  if (flags["allow-origin-behind"] === true) action.allowOriginBehind = true
  if (f["if-match"]) action.revision = Number(f["if-match"])
  if (f["request-id"]) action.requestId = f["request-id"]
  if (f.note) action.context = [{ kind: "note", text: f.note }]
  if (f["depends-on"]) action.dependsOn = nullWhen(f["depends-on"], "none")
  if (f.index) action.index = Number(f.index)
}

/** What sorting an idea says, and the switch for sorting new ones. */
export function applySortFlags(action: BoardAction, f: Record<string, string>, flags: Flags) {
  for (const key of ["question", "overlaps", "answer"] as const) if (f[key]) action[key] = f[key]
  if (f.why) action.factoryWhy = f.why
  if (flags.ready === true) action.ready = true
  if (f.new === undefined) return
  if (f.new !== "on" && f.new !== "off") throw Error("--new is on or off.")
  action.sortNew = f.new === "on"
}

/** A change answers with the one card it changed; the events stay with `board activity`. */
export function oneCard(board: BoardState, action: BoardAction) {
  const { revision, paused, sortNew, issueLabel, cards, activity } = board
  if (action.op === "pause" || action.op === "resume") return { revision, paused }
  if (action.op === "sort-new") return { revision, sort_new: sortNew === true }
  if (action.op === "issue-label") return { revision, label: issueLabel ?? null }
  if (action.op === "delete-idea") return { revision, deleted: action.id }
  const id =
    action.id ??
    (action.op === "link-task"
      ? cards.find((card) => card.task === action.ref)?.id
      : action.op === "create"
        ? activity.find(({ text }) => text.endsWith(` · ${action.title?.trim()}`))?.card
        : activity[0]?.card)
  return { revision, card: cards.find((card) => card.id === id) }
}
