import { describe, expect, test } from "bun:test"
import { readConfig, refuseSettingsPatch, writeConfig } from "../../src/core/config.ts"
import {
  percentage,
  readingId,
  usageDisplayOf,
  validReading,
} from "../../src/core/usage-display.ts"
import { memCtx } from "../helpers/memCtx.ts"
import { present } from "../helpers/present.ts"

describe("usage display preferences", () => {
  test("persists partial updates and rejects invalid display preferences", async () => {
    const { ctx } = memCtx()
    await writeConfig(ctx, { usage: { percent: "remaining", readings: [] } })
    await writeConfig(ctx, { usage: { total: true, money: "value" } })
    expect((await readConfig(ctx)).usage).toEqual({
      percent: "remaining",
      readings: [],
      menuBar: true,
      total: true,
      money: "value",
    })
    expect(refuseSettingsPatch({ usage: { readings: ["codex:limit:%00"] } })).not.toBeNull()
    expect(refuseSettingsPatch({ usage: { percent: "left" } })).not.toBeNull()
    expect(refuseSettingsPatch({ usage: { menuBar: "on" } })).not.toBeNull()
  })
  test("defaults to used percentages and enabled menu bar, preserving an explicit empty selection", () => {
    expect(usageDisplayOf(undefined)).toEqual({
      percent: "used",
      menuBar: true,
      total: false,
      money: "spend",
      readings: ["auto"],
    })
    expect(usageDisplayOf({ readings: [], menuBar: false, total: true, money: "value" })).toEqual({
      percent: "used",
      menuBar: false,
      total: true,
      money: "value",
      readings: [],
    })
  })
  test("window identity survives spaces and model-specific punctuation", () => {
    const id = readingId("claude-code", "limit", "This week · Fable")
    expect(validReading(id)).toBe(true)
    expect(decodeURIComponent(present(id.split(":")[2], 'id.split(":")[2]'))).toBe(
      "This week · Fable",
    )
    for (const invalid of ["unknown:cost", "codex:limit:%", "codex:cost:extra", "codex:limit:%00"])
      expect(validReading(invalid)).toBe(false)
  })
  test("keeps percentages bounded and preserves unknown readings", () => {
    expect(percentage(6, "remaining")).toBe(94)
    expect(percentage(106, "used")).toBe(100)
    expect(percentage(-2, "used")).toBe(0)
    expect(percentage(null, "remaining")).toBeNull()
    expect(percentage(Number.NaN, "used")).toBeNull()
  })
})
