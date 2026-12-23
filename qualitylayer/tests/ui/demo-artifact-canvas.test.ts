import { expect, test } from "bun:test"
import { demoCanvas } from "../../src/ui/demo/asset-canvas.ts"

test("demo shares layout behavior, keeps each tab private and never writes a project", async () => {
  const route = demoCanvas()
  const url = new URL(
    "https://example.invalid/api/tasks/queue/artifacts/artifacts%2Fqueue-sketch.html/canvas",
  )
  const first = await route(url, {})
  expect(first).toMatchObject({ revision: "0", frames: [{ id: "main" }] })
  const second = await route(url, { kind: "place", from: "main", expected: "0" })
  expect(second?.frames).toHaveLength(2)
  expect((await demoCanvas()(url, {}))?.frames).toHaveLength(1)
  expect(second.canUndo).toBe(true)
  const undone = await route(url, { kind: "undoLast", expected: second.revision })
  expect(undone).toMatchObject({ frames: [{ id: "main" }], canUndo: false, canRedo: true })
})
