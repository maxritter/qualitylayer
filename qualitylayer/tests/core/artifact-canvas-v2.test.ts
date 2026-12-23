import { expect, test } from "bun:test"
import { mkdtemp, realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { runCanvas } from "../../src/core/artifact/canvas.ts"
import { realCtx } from "../../src/ctx.ts"

test("layout and content have separate revisions, linked and independent views survive reopening", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "ql-canvas-")))
  try {
    const home = { scope: "project" as const, root, repoId: "example" }
    const ctx = realCtx({
      env: { HOME: root, QUALITYLAYER_HOME: join(root, ".qualitylayer") },
      cwd: root,
    })
    await ctx.git.run(root, ["init", "-q"])
    const file = "docs/artifacts/booking.html"
    const path = join(root, file)
    const html =
      '<html><title>Booking</title><body><main id="first"><h1>Book</h1></main><main id="second" data-ql-state="Confirmed"><button>Return</button></main></body></html>'
    await Bun.write(path, html)
    const run = async (change?: unknown) => {
      const response = await runCanvas(ctx, home, file, change)
      if (!response.ok) throw Error(response.error.message)
      return response.data
    }
    const initial = await run()
    expect(initial.frames).toHaveLength(1)
    const noted = await run({
      kind: "note",
      text: "First step",
      image: "data:image/png;base64,iVBORw0KGgo=",
      expected: initial.revision,
    })
    const ref = noted.frames.at(-1)
    const derived = await run({
      kind: "fork",
      from: "main",
      reference: ref?.id,
      expected: noted.revision,
      sourceRevision: initial.sourceRevision,
    })
    expect(derived.frames.at(-1)?.reference).toBe(ref?.id)
    const unplaced = await run({ kind: "remove", frame: ref?.id, expected: derived.revision })
    expect(unplaced.frames.at(-1)?.reference).toBe(ref?.id)
    const reset = await run({
      kind: "remove",
      frame: derived.frames.at(-1)?.id,
      expected: unplaced.revision,
    })
    const linked = await run({
      kind: "place",
      from: "main",
      section: "second",
      expected: reset.revision,
    })
    expect(linked.frames[1]?.source).toBe("original")
    const fork = await run({
      kind: "fork",
      from: linked.frames[1]?.id,
      expected: linked.revision,
      sourceRevision: initial.sourceRevision,
    })
    expect(fork.frames[2]?.source).not.toBe("original")
    expect(await Bun.file(path).text()).toBe(html)
    expect((await run()).frames).toEqual(fork.frames)
    await expect(run({ kind: "remove", frame: "main", expected: linked.revision })).rejects.toThrow(
      "changed",
    )
    const moved = await run({
      kind: "move",
      frames: ["main"],
      dx: 80,
      dy: 40,
      expected: fork.revision,
    })
    expect(moved.sourceRevision).toBe(initial.sourceRevision)
    const text = initial.screens
      .find((s) => s.id === "second")
      ?.elements.find((e) => e.text === "Return")
    expect(text).toBeDefined()
    const edited = await run({
      kind: "edit",
      frame: fork.frames[2]?.id,
      sourceRevision: initial.sourceRevision,
      element: text?.id,
      text: "Back",
    })
    expect(edited.variations.at(-1)?.html).toContain(">Back<")
    const restored = await run({
      kind: "undoEdit",
      frame: fork.frames[2]?.id,
      sourceRevision: edited.variations.at(-1)?.revision,
    })
    expect(restored.variations.at(-1)?.html).toBe(html)
    const redone = await run({
      kind: "redoEdit",
      frame: fork.frames[2]?.id,
      sourceRevision: initial.sourceRevision,
    })
    expect(redone.variations.at(-1)?.html).toBe(edited.variations.at(-1)?.html)
    expect(redone.revision).toBe(edited.revision)
    expect(await Bun.file(path).text()).toBe(html)
    const removed = await run({
      kind: "remove",
      frame: linked.frames[1]?.id,
      expected: edited.revision,
    })
    expect(removed.frames).toHaveLength(2)
    expect((await run({ kind: "undo", expected: removed.revision })).frames).toHaveLength(3)
    expect((await run({ kind: "redo", expected: (await run()).revision })).frames).toHaveLength(2)
    const changed = await run({
      kind: "edit",
      frame: "main",
      sourceRevision: initial.sourceRevision,
      element: text?.id,
      text: "New",
    })
    const recovered = await run({
      kind: "recover",
      frame: "main",
      expected: changed.revision,
      revision: initial.sourceRevision,
      sourceRevision: changed.sourceRevision,
      element: text?.id,
      text: "Keep mine",
    })
    expect(recovered.variations.at(-1)?.html).toContain(">Keep mine<")
    expect(await Bun.file(path).text()).toBe(html.replace(">Return<", ">New<"))
    await expect(
      run({
        kind: "edit",
        frame: "main",
        sourceRevision: initial.sourceRevision,
        element: text?.id,
        text: "Overwrite",
      }),
    ).rejects.toThrow("changed")
    await expect(
      run({ kind: "move", frames: ["main"], dx: Infinity, dy: 0, expected: removed.revision }),
    ).rejects.toThrow()
  } finally {
    await rm(root, { force: true, recursive: true })
  }
})

test("an approved linked control cannot change in place and the proposed correction survives as a variation", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "ql-approval-")))
  try {
    const ctx = realCtx({
      env: { HOME: root, QUALITYLAYER_HOME: join(root, ".qualitylayer") },
      cwd: root,
    })
    const home = {
      scope: "task" as const,
      root,
      dir: join(root, "docs/plans/booking"),
      runtimeDir: join(ctx.home, "projects/example/tasks/booking"),
    }
    const file = "artifacts/booking.html"
    const html =
      '<html><title>Bookings</title><body><main id="first"><button>Back to walks</button></main><main id="second" data-ql-state="Confirmed"><button>Back to walks</button></main></body></html>'
    await Bun.write(join(home.dir, file), html)
    await Bun.write(
      join(home.runtimeDir, "plan-approved.md"),
      "<!-- ql:artifact artifacts/booking.html#second -->\n<!-- /ql:artifact -->\n",
    )
    const opened = await runCanvas(ctx, home, file)
    if (!opened.ok) throw Error(opened.error.message)
    const target = opened.data.screens.find((s) => s.id === "second")?.elements[0]
    const edit = {
      kind: "edit",
      frame: "main",
      element: target?.id,
      sourceRevision: opened.data.sourceRevision,
      text: "Back to departures",
      expected: opened.data.revision,
    }
    expect(await runCanvas(ctx, home, file, edit)).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining("amendment") },
    })
    const linked = await runCanvas(ctx, home, file, {
      kind: "link",
      frame: "main",
      element: target?.id,
      target: "main",
      expected: opened.data.revision,
    })
    expect(linked).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining("amendment") },
    })
    const recovered = await runCanvas(ctx, home, file, {
      ...edit,
      kind: "recover",
      revision: edit.sourceRevision,
    })
    if (!recovered.ok) throw Error(recovered.error.message)
    expect(recovered.data.variations[0]?.html).toBe(
      html.replace('Confirmed"><button>Back to walks', 'Confirmed"><button>Back to departures'),
    )
    expect(await Bun.file(join(home.dir, file)).text()).toBe(html)
  } finally {
    await rm(root, { force: true, recursive: true })
  }
})

test("a folder fork keeps its stylesheet and script even when the shared page later changes", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "ql-folder-fork-")))
  try {
    const ctx = realCtx({
      env: { HOME: root, QUALITYLAYER_HOME: join(root, ".qualitylayer") },
      cwd: root,
    })
    const home = { scope: "project" as const, root, repoId: "example" }
    const file = "docs/artifacts/schedule/index.html"
    const style = join(root, "docs/artifacts/schedule/theme.css")
    await Bun.write(
      join(root, file),
      '<html><head><link rel="stylesheet" href="theme.css"></head><body><button>Confirm</button><script src="state.js"></script></body></html>',
    )
    await Bun.write(style, "button{color:rebeccapurple}")
    await Bun.write(join(root, "docs/artifacts/schedule/state.js"), "window.bookingReady=true")
    const opened = await runCanvas(ctx, home, file)
    if (!opened.ok) throw Error(opened.error.message)
    const fork = await runCanvas(ctx, home, file, {
      kind: "fork",
      from: "main",
      sourceRevision: opened.data.sourceRevision,
      expected: "0",
    })
    if (!fork.ok) throw Error(fork.error.message)
    const recovered = await runCanvas(ctx, home, file, {
      kind: "recover",
      frame: "main",
      element: opened.data.screens[0]?.elements[0]?.id,
      expected: fork.data.revision,
      revision: opened.data.sourceRevision,
      sourceRevision: opened.data.sourceRevision,
      text: "Rebook",
    })
    if (!recovered.ok) throw Error(recovered.error.message)
    await Bun.write(style, "button{color:red}")
    const reloaded = await runCanvas(ctx, home, file)
    if (!reloaded.ok) throw Error(reloaded.error.message)
    expect(reloaded.data.variations[0]?.html).toContain("rebeccapurple")
    expect(reloaded.data.variations[0]?.html).toContain("window.bookingReady=true")
    expect(reloaded.data.variations[0]?.html).not.toContain("button{color:red}")
    expect(reloaded.data.variations[1]?.html).toContain("rebeccapurple")
    expect(reloaded.data.variations[1]?.html).toContain("window.bookingReady=true")
    expect(reloaded.data.variations[1]?.html).toContain(">Rebook<")
  } finally {
    await rm(root, { force: true, recursive: true })
  }
})
