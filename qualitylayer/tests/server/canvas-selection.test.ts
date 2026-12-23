import { expect, test } from "bun:test"
import { mkdtemp, realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { runCanvas } from "../../src/core/artifact/canvas.ts"
import { sourceRevision } from "../../src/core/artifact/workspace.ts"
import { realCtx } from "../../src/ctx.ts"
import { freezeSelection, keepSelection } from "../../src/server/canvas-selection.ts"

test("a selection is refused before any capture when its frame, revision or evidence is stale", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "ql-selection-")))
  try {
    const home = { scope: "project" as const, root, repoId: "example" }
    const ctx = realCtx({
      env: { HOME: root, QUALITYLAYER_HOME: join(root, ".qualitylayer") },
      cwd: root,
    })
    await ctx.git.run(root, ["init", "-q"])
    const file = "docs/artifacts/booking.html"
    await Bun.write(
      join(root, file),
      '<html><title>Booking</title><body><main id="first"><h1>Book</h1></main></body></html>',
    )
    const doc = await runCanvas(ctx, home, file)
    if (!doc.ok) throw Error(doc.error.message)
    const frame = doc.data.frames[0]?.id
    const fresh = {
      frame,
      expected: doc.data.revision,
      revision: doc.data.sourceRevision,
      evidence: [],
    }
    const refusal = async (input: Record<string, unknown>) => {
      const result = await keepSelection(ctx, home, "example", file, input)
      return result.ok ? "kept" : result.error.message
    }
    expect(await refusal({ ...fresh, frame: "nowhere" })).toBe(
      "The view changed. Choose a design again.",
    )
    expect(await refusal({ ...fresh, expected: "old" })).toBe(
      "The view changed. Choose a design again.",
    )
    expect(await refusal({ ...fresh, revision: "old" })).toBe(
      "Refresh the design before including it in a Plan.",
    )
    const pin = { ref: "product:story:S1", revision: "r", query: "q" }
    for (const evidence of [
      "pins",
      Array.from({ length: 9 }, () => pin),
      [null],
      [{ ...pin, ref: 1 }],
      [{ ...pin, ref: "r".repeat(513) }],
      [{ ...pin, revision: 2 }],
      [{ ...pin, query: "q".repeat(501) }],
    ])
      expect(await refusal({ ...fresh, evidence })).toBe("Choose up to eight Product references.")
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("a Plan selection records only its exact revision, frame and directly pinned evidence", () => {
  const capture = { image: "data:image/png;base64,abc", digest: "digest", packedRevision: "packed" }
  const proof = {
    frame: "main",
    name: "Confirmed",
    revision: "source",
    width: 800,
    state: "Confirmed",
    theme: "light" as const,
    section: "receipt",
    source: "original",
  }
  const evidence = [
    {
      ref: "product:sample",
      title: "Bound <claim>",
      text: "Keep the family together",
      role: "claim",
    },
  ]
  const frozen = freezeSelection(proof, capture, evidence)
  expect(frozen.html).toContain("Bound &lt;claim&gt;")
  expect(frozen.html).toContain('id="receipt"')
  expect(frozen.html).toContain("Keep the family together")
  expect(frozen.html).not.toContain("<script")
  expect(frozen.html).toContain(sourceRevision(evidence[0]?.text ?? ""))
  expect(frozen.name).not.toBe(
    freezeSelection({ ...proof, state: "Different" }, capture, evidence).name,
  )
  expect(frozen.name).not.toBe(freezeSelection(proof, capture, []).name)
  const linked = (target: string) =>
    freezeSelection(
      {
        ...proof,
        transitions: [
          {
            kind: "prototype",
            element: "pay",
            target,
            revision: "same",
            state: undefined,
            section: undefined,
          },
        ],
      },
      capture,
      evidence,
    )
  expect(linked("receipt").name).not.toBe(linked("refund").name)
})

test("a cancelled preview keeps its worker until cleanup, and a cancelled queued page never starts", async () => {
  const { captureSlot } = await import("../../src/server/canvas-picture.ts")
  let active = 0,
    peak = 0,
    entered = 0
  let finish = () => {}
  const stopped = new Promise<void>((resolve) => {
    finish = resolve
  })
  const work = async () => {
    entered++
    peak = Math.max(peak, ++active)
    await stopped
    active--
  }
  const closing = new AbortController(),
    queued = new AbortController()
  const first = captureSlot(work, closing.signal),
    second = captureSlot(work)
  closing.abort()
  const third = captureSlot(work, queued.signal)
  const fourth = captureSlot(work)
  queued.abort()
  await expect(third).rejects.toThrow("cancelled")
  expect(entered).toBe(2)
  finish()
  await Promise.all([first, second, fourth])
  expect(peak).toBe(2)
  expect(entered).toBe(3)
  expect(active).toBe(0)
})
