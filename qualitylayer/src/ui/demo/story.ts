// Small pieces every fixture of the demo uses.

import { defaultAnswers, FAMILY_OF, type Item, KIND_LABEL } from "../../core/items.ts"

export const MIN = 60_000
export const AT = (minutes: number) => Date.now() - minutes * MIN

export const item = (
  id: string,
  step: Item["step"],
  kind: Item["kind"],
  what: string,
  patch: Partial<Item> = {},
): Item => ({
  id,
  step,
  family: patch.family ?? FAMILY_OF[kind],
  kind,
  kindLabel: KIND_LABEL[kind],
  what,
  answers: defaultAnswers(kind),
  blocking: false,
  state: "open",
  ...patch,
})
