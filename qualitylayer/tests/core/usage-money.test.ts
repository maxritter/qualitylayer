import { describe, expect, test } from "bun:test"
import { emptyAccounting } from "../../src/core/cost/accounting.ts"
import { moneyAmount } from "../../src/core/cost/display.ts"
import { STRIDE, widened } from "../../src/core/cost/usage-count.ts"
import { cursorExportCalls } from "../../src/core/cost/usage-cursor.ts"
import { zeroSpend } from "../../src/core/cost/usage-spend.ts"
import { present } from "../helpers/present.ts"

describe("separate usage money bases", () => {
  test("uses reported metered USD for spend and token prices for value", () => {
    const spend = {
      ...zeroSpend(),
      calls: 1,
      costUsd: 1.15,
      accounting: {
        ...emptyAccounting(),
        spendUsd: 0.84,
        spendCalls: 1,
        nativeUsd: 0.84,
        nativeCalls: 1,
      },
    }
    expect(moneyAmount(spend, "key", "spend")).toEqual({
      usd: 0.84,
      partial: false,
      reported: true,
    })
    expect(moneyAmount(spend, "key", "value")).toEqual({
      usd: 1.15,
      partial: false,
      reported: false,
    })
  })
  test("subscription value is not spend and missing rates are not a free call", () => {
    expect(
      moneyAmount({ ...zeroSpend(), calls: 1, costUsd: 18.42 }, "plan", "spend").usd,
    ).toBeNull()
    expect(moneyAmount({ ...zeroSpend(), calls: 1, unpricedTokens: 400 }, "plan", "value")).toEqual(
      { usd: null, partial: true, reported: false },
    )
  })
  test("widens both persisted index generations without inventing native money", () => {
    for (const stride of [9, 10]) {
      const previous = { mtimeMs: 1, size: 1, models: ["m"], calls: Array(stride).fill(0), stride }
      const next = present(widened(previous), "widened(previous)")
      expect(next.stride).toBe(STRIDE)
      expect(next.calls.slice(10)).toEqual([-1, 0, 0])
    }
  })
  test("Cursor exports retain units and deduplicate repeated rows", () => {
    const header =
      "Date,Model,Input (w/o Cache Write),Input (w/ Cache Write),Cache Read,Output Tokens,Cost,Request ID"
    const row = "2026-11-02T08:00:00Z,gpt-6.1-sol,100,0,50,20,$0.12,one"
    const calls = cursorExportCalls(
      [header, row, row, "2026-11-02T08:01:00Z,gpt-6.1-sol,100,0,50,20,Included"].join("\n"),
      "local",
    )
    expect(calls).toHaveLength(2)
    expect(calls[0]?.reportedUsd).toBe(0.12)
    expect(calls[0]?.billing).toBe("key")
    expect(calls[1]?.reportedUsd).toBeUndefined()
    expect(calls[1]?.billing).toBe("plan")
    expect(calls[0]?.tokens.input).toBe(100)
    expect(calls[0]?.tokens.cacheRead).toBe(50)
  })
  test("Cursor kind controls billing and token totals validate cache semantics", () => {
    const header =
      "Date,Kind,Model,Input (w/o Cache Write),Input (w/ Cache Write),Cache Read,Output Tokens,Total Tokens,Cost"
    const row = "2026-11-02T08:00:00Z,Included,gpt-6.1-sol,100,20,50,30,200,0.12"
    const calls = cursorExportCalls([header, row, row].join("\n"), "local")
    expect(calls).toHaveLength(2)
    expect(calls[0]?.billing).toBe("plan")
    expect(calls[0]?.reportedUsd).toBeUndefined()
    expect(calls[0]?.tokens.cacheWrite5m).toBe(20)
    expect(() =>
      cursorExportCalls([header, row.replace(",200,", ",180,")].join("\n"), "local"),
    ).toThrow("total tokens")
    expect(
      cursorExportCalls([header, row.replace("Included", "On-demand")].join("\n"), "local")[0]
        ?.reportedUsd,
    ).toBe(0.12)
  })
})
