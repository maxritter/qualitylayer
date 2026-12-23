// The canvas's Undo and Redo reverse the last thing the person did, a layout change or a text, on the
// original as well as on a variation; an assigned agent's undo stays with the layout.

import { afterEach, beforeEach, expect, test } from "bun:test"
import { mkdtemp, realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { runCanvas } from "../../src/core/artifact/canvas.ts"
import { checkCanvasOperation } from "../../src/core/artifact/canvas-assignment.ts"
import type { CanvasDocument } from "../../src/core/artifact/canvas-types.ts"
import { realCtx } from "../../src/ctx.ts"

const FILE = "docs/artifacts/booking.html"
const HTML =
  '<html><title>Booking</title><body><main id="first"><h1>Book</h1><button>Pay</button></main></body></html>'
let root = ""
let run: (change?: Record<string, unknown>) => Promise<CanvasDocument>
const page = () => Bun.file(join(root, FILE)).text()

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "ql-canvas-undo-")))
  const ctx = realCtx({
    env: { HOME: root, QUALITYLAYER_HOME: join(root, ".qualitylayer") },
    cwd: root,
  })
  await ctx.git.run(root, ["init", "-q"])
  await Bun.write(join(root, FILE), HTML)
  const home = { scope: "project" as const, root, repoId: "example" }
  run = async (change) => {
    const result = await runCanvas(ctx, home, FILE, change)
    if (!result.ok) throw Error(result.error.message)
    return result.data
  }
})
afterEach(() => rm(root, { recursive: true, force: true }))

const element = (doc: CanvasDocument, text: string) =>
  doc.screens.flatMap((s) => s.elements).find((e) => e.text === text)?.id
const last = (doc: CanvasDocument, kind: "undoLast" | "redoLast") =>
  run({ kind, expected: doc.revision })
const editText = (doc: CanvasDocument, from: string, text: string) =>
  run({
    kind: "edit",
    frame: "main",
    sourceRevision: doc.sourceRevision,
    element: element(doc, from),
    text,
  })

test("nothing done yet offers neither undo nor redo", async () => {
  const doc = await run()
  expect([doc.canUndo, doc.canRedo]).toEqual([false, false])
  await expect(last(doc, "undoLast")).rejects.toThrow("nothing to undo")
})

test("a text edit of the original and a layout change undo in the order they were made", async () => {
  const edited = await editText(await run(), "Pay", "Pay now")
  expect(edited.canUndo).toBe(true)
  const renamed = await run({
    kind: "rename",
    frame: "main",
    value: "Checkout",
    expected: edited.revision,
  })
  const layoutBack = await last(renamed, "undoLast")
  expect(layoutBack.frames[0]?.name).toBe("Booking")
  expect(await page()).toContain("Pay now")
  const textBack = await last(layoutBack, "undoLast")
  expect(await page()).toBe(HTML)
  expect([textBack.canUndo, textBack.canRedo]).toEqual([false, true])
  await last(textBack, "redoLast")
  expect(await page()).toContain("Pay now")
  const again = await last(await run(), "redoLast")
  expect(again.frames[0]?.name).toBe("Checkout")
  expect(again.canRedo).toBe(false)
})

test("a page the agent changed since is not overwritten; the earlier layout change still undoes", async () => {
  const renamed = await run({
    kind: "rename",
    frame: "main",
    value: "Checkout",
    expected: (await run()).revision,
  })
  await editText(renamed, "Pay", "Pay now")
  const theirs = HTML.replace("Book<", "Reserve<")
  await Bun.write(join(root, FILE), theirs)
  const undone = await last(await run(), "undoLast")
  expect(undone.frames[0]?.name).toBe("Booking")
  expect(undone.canUndo).toBe(false)
  expect(await page()).toBe(theirs)
})

test("a variation's text joins the same order, and its own Undo edit stays in step", async () => {
  const start = await run()
  const forked = await run({
    kind: "fork",
    from: "main",
    expected: start.revision,
    sourceRevision: start.sourceRevision,
  })
  const frame = forked.frames.at(-1)?.id
  const edited = await run({
    kind: "edit",
    frame,
    element: element(start, "Pay"),
    text: "Pay now",
    sourceRevision: start.sourceRevision,
  })
  await run({ kind: "undoEdit", frame, sourceRevision: edited.variations[0]?.revision })
  const unforked = await last(await run(), "undoLast")
  expect(unforked.frames).toHaveLength(1)
  const back = await last(unforked, "redoLast")
  expect(back.frames).toHaveLength(2)
})

test("the layout's own undo never reaches a text, and an assigned agent has no other", async () => {
  const edited = await editText(await run(), "Pay", "Pay now")
  await expect(run({ kind: "undo", expected: edited.revision })).rejects.toThrow("no more layout")
  expect(await page()).toContain("Pay now")
  const assignment = {
    scope: "project" as const,
    owner: "example",
    file: FILE,
    layoutRevision: edited.revision,
    targets: [{ frame: "main", source: "original", sourceRevision: edited.sourceRevision }],
    layoutUndo: 3,
    generation: 1,
    session: "s",
    sequence: 1,
    at: 0,
  } as unknown as Parameters<typeof checkCanvasOperation>[0]
  expect(() =>
    checkCanvasOperation(assignment, edited, { kind: "undoLast", expected: edited.revision }),
  ).toThrow("does not cover that view")
})
