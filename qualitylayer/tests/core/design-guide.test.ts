// What an agent needs to draw a structured design without reading source: the operations, an example
// that applies as printed, the order of the screens and starter parts that say nothing invented.

import { expect, test } from "bun:test"
import { mkdtemp, realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { CORE_COMPONENT_CATALOG } from "../../src/core/design/catalog.ts"
import { DESIGN_OPS, opsGuide } from "../../src/core/design/op-guide.ts"
import { applyDesignOps } from "../../src/core/design/ops.ts"
import type { DesignModel } from "../../src/core/design/schema.ts"
import { orderedScreens, screenAddress } from "../../src/core/design/screens.ts"
import { initDesignArtifact } from "../../src/core/design/store.ts"

const starter = async (): Promise<DesignModel> => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "ql-design-guide-")))
  try {
    const made = await initDesignArtifact(root, "flow", { title: "Flow" })
    if (!made.ok) throw Error(made.error.message)
    return made.data.model
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

test("the guide's example applies to a new design, and its screens follow the flow", async () => {
  const model = await starter()
  const example = JSON.parse(opsGuide().split("\n").at(-1) ?? "")
  const applied = applyDesignOps(model, example)
  if (!applied.ok) throw Error(applied.error.message)
  expect(orderedScreens(applied.data).map((s) => s.id)).toEqual(["scr_home", "scr_pay"])
})

test("screens outside the main flow follow it; masters are never listed", async () => {
  const model = await starter()
  const screen = (id: string) => ({ id, name: id, root: { id: `${id}_root` } })
  const { scr_master, scr_home } = model.screens
  if (!scr_master || !scr_home) throw Error("starter screens")
  model.screens = {
    a_extra: screen("a_extra"),
    b_error: screen("b_error"),
    scr_home,
    scr_master,
  }
  model.flows.a_flow = {
    id: "a_flow",
    name: "Error",
    type: "error",
    steps: [{ id: "s", screenId: "b_error" }],
  }
  expect(orderedScreens(model).map((s) => s.id)).toEqual(["scr_home", "b_error", "a_extra"])
})

test("an unknown operation names the ones there are", async () => {
  const refused = applyDesignOps(await starter(), [{ op: "nope" } as never])
  expect(refused.ok).toBe(false)
  if (!refused.ok) for (const op of DESIGN_OPS) expect(refused.error.message).toContain(op)
})

test("a screen address reads as the App writes it", () => {
  expect(screenAddress("screen:scr_pay:var_err")).toEqual({
    screenId: "scr_pay",
    variantId: "var_err",
  })
  expect(screenAddress("scr_pay")).toBeNull()
})

test("starter parts carry neutral words, never a person, a price or a product", () => {
  const defaults = CORE_COMPONENT_CATALOG.flatMap((part) =>
    Object.values(part.props).map((prop) => String(prop.default ?? "")),
  ).join("\n")
  expect(defaults).not.toMatch(/[€$£]\s?\d|Maya|Trips|Reserve/)
})
