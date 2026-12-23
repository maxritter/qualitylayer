import { expect, test } from "bun:test"
import { apply } from "../../src/core/board/actions.ts"
import type { Ledger } from "../../src/core/board/store.ts"

const ledger = (): Ledger => ({
  revision: 1,
  paused: false,
  cards: [],
  inbox: [],
  activity: [],
  nextCard: 1,
  nextReport: 1,
  claims: {},
  receipts: {},
})

test("an idea keeps a valid branch and refuses unsafe Git branch names", () => {
  const db = ledger()
  apply(db, { op: "create", title: "Checkout", branch: "  feature/pay  " }, "You", 1)
  expect(db.cards[0]?.branch).toBe("feature/pay")
  apply(db, { op: "edit", id: "B-1", branch: "" }, "You", 2)
  expect(db.cards[0]?.branch).toBeUndefined()
  for (const branch of ["-x", "a..b", "has space", "a~1", "x".repeat(201), "   "])
    expect(() => apply(db, { op: "edit", id: "B-1", branch }, "You", 3)).toThrow(
      "Choose a valid Git branch name.",
    )
})
