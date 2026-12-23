import { expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { artifactCmd } from "../../src/cli/commands/artifact.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { realCtx } from "../../src/ctx.ts"
import { entitleState, licensedSource } from "../helpers/entitled.ts"

const main = join(import.meta.dir, "../../src/main.ts")
const licensed = licensedSource()

test("the CLI enforces the canvas request, exact revisions and image reference boundary", async () => {
  const { recordRunHook } = await import("../../src/core/run/bind.ts")
  const { createRun, processIdentity, readRun, updateRun } = await import(
    "../../src/core/run/registry.ts"
  )
  const { resolveArtifactAgentContext } = await import("../../src/server/artifact-agent.ts")
  const { prepareCanvasDelivery } = await import("../../src/server/canvas-delivery.ts")
  const { projectHome } = await import("../../src/cli/commands/artifact-shared.ts")
  const { runCanvas } = await import("../../src/core/artifact/canvas.ts")
  const { registerProject } = await import("../../src/core/task/store.ts")
  const { sourceRevision } = await import("../../src/core/artifact/workspace.ts")
  const tmp = await mkdtemp(join(tmpdir(), "ql-canvas-cli-"))
  const root = await import("node:fs/promises").then(({ realpath }) => realpath(tmp))
  const env = {
    HOME: root,
    QUALITYLAYER_HOME: join(root, "state"),
    PATH: process.env.PATH ?? "",
    QUALITYLAYER_API_BASE: "http://127.0.0.1:9",
    POLAR_API_BASE: "http://127.0.0.1:9",
    ...licensed.env,
  }
  entitleState(env.QUALITYLAYER_HOME)
  const path = "docs/artifacts/visits.html"
  const source =
    '<!doctype html><html><title>Visits</title><body><main><button id="next">Next</button><button id="back">Back</button></main></body></html>'
  const words = "Make a variation of Next and call it Continue"
  try {
    const base = realCtx({ cwd: root, env })
    await base.git.run(root, ["init", "-q"])
    await Bun.write(join(root, path), source)
    const repo = await resolveRepo(base)
    if (!repo.ok) throw Error(repo.error.message)
    await registerProject(base, repo.data)
    const revision = sourceRevision(source)
    const address = { scope: "project" as const, id: repo.data.id, file: path }
    const context = await resolveArtifactAgentContext(base, { ...address, request: words })
    if (!context.ok) throw Error(context.error.message)
    const run = createRun(base.home, {
      agent: "claude-code",
      cwd: root,
      purpose: { kind: "artifact", ...address, revision: context.data.revision, request: words },
      idempotencyKey: "canvas-wire",
    })
    const lead = processIdentity(process.pid, "descendant")
    if (!lead) throw Error("Current process is not live")
    const nativeSession = "canvas-native-test"
    updateRun(base.home, run.id, run.generation, {
      status: "running",
      nativeSession,
      lead,
      artifactBinding: context.data.binding,
    })
    const wire = { ...env, QUALITYLAYER_RUN: run.id }
    const ctx = realCtx({ cwd: root, env: wire })
    const pixels =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg=="
    const png = `data:image/png;base64,${pixels}`
    const seeded = await runCanvas(ctx, projectHome(repo.data), path, {
      kind: "note",
      expected: "0",
      text: "Selected design reference",
      image: png,
    })
    if (!seeded.ok) throw Error(seeded.error.message)
    const note = seeded.data.frames.find((frame) => frame.image)
    if (!note) throw Error("No image reference")
    const found = seeded.data.screens.flatMap(({ elements }) => elements)
    const next = found.find(({ text }) => text === "Next")?.id
    const back = found.find(({ text }) => text === "Back")?.id
    if (!next || !back) throw Error("No editable controls")
    const cli = async (operation?: Record<string, unknown>) => {
      const cp = Bun.spawn(
        [
          process.execPath,
          ...licensed.args,
          main,
          "artifact",
          "canvas",
          "visits",
          "--project",
          ...(operation ? ["--operation", JSON.stringify(operation)] : []),
          "--json",
        ],
        { cwd: root, env: wire, stdout: "pipe", stderr: "pipe" },
      )
      const [exit, out, error] = await Promise.all([
        cp.exited,
        new Response(cp.stdout).text(),
        new Response(cp.stderr).text(),
      ])
      return { exit, out: JSON.parse(out || error) }
    }
    const fork = {
      kind: "fork",
      expected: seeded.data.revision,
      sourceRevision: revision,
      from: "main",
    }
    const hashInput = {
      request: {
        scope: "project",
        owner: repo.data.id,
        file: path,
        layoutRevision: seeded.data.revision,
        targets: [{ frame: "main", source: "original", sourceRevision: revision, element: next }],
        references: [{ frame: note.id }],
      },
      words,
      generation: run.generation,
    }
    const prompt = async (input: string) => {
      const payload = JSON.stringify({
        cwd: root,
        session_id: nativeSession,
        hook_event_name: "UserPromptSubmit",
        prompt: input,
      })
      const child = Bun.spawn(
        [
          process.execPath,
          ...licensed.args,
          main,
          "hook",
          "prompt",
          "--launch",
          "--agent",
          "claude-code",
        ],
        { cwd: root, env: wire, stdin: Buffer.from(payload), stdout: "ignore", stderr: "inherit" },
      )
      expect(await child.exited).toBe(0)
    }
    expect((await cli(fork)).exit).not.toBe(0)
    expect(prepareCanvasDelivery(ctx, run.id, hashInput).ok).toBe(true)
    expect((await cli(fork)).exit).not.toBe(0)
    // Words with nothing selected let this agent add a variation, never touch what the person arranged.
    await prompt("An ordinary unrelated discussion")
    expect(readRun(ctx.home, run.id)?.canvasAssignment).toMatchObject({ own: true, targets: [] })
    const untouched = { kind: "edit", element: next, text: "No", expected: seeded.data.revision }
    expect((await cli({ ...untouched, frame: "main", sourceRevision: revision })).exit).not.toBe(0)
    expect((await cli({ kind: "undo", expected: seeded.data.revision })).exit).not.toBe(0)
    expect(prepareCanvasDelivery(ctx, run.id, hashInput).ok).toBe(true)
    await prompt(words)
    expect(readRun(ctx.home, run.id)?.canvasAssignment).toMatchObject({
      targets: hashInput.request.targets,
      references: hashInput.request.references,
    })
    const snapshot = await cli()
    expect(snapshot.exit).toBe(0)
    expect(snapshot.out.revision).toBe(seeded.data.revision)
    expect(JSON.stringify(snapshot.out)).not.toContain("iVBOR")
    const reference = { kind: "reference", frame: note.id, expected: seeded.data.revision }
    const picture = await cli(reference)
    expect(picture.exit).toBe(0)
    expect(picture.out.mimeType).toBe("image/png")
    expect(Buffer.from(await Bun.file(picture.out.path).arrayBuffer()).toString("base64")).toBe(
      pixels,
    )
    expect((await cli({ ...fork, from: note.id })).exit).not.toBe(0)
    expect(
      (
        await cli({
          kind: "edit",
          frame: "main",
          element: back,
          expected: seeded.data.revision,
          sourceRevision: revision,
          text: "No",
        })
      ).exit,
    ).not.toBe(0)
    const idle = (milliseconds: number) =>
      updateRun(ctx.home, run.id, run.generation, (current) => {
        if (!current.canvasAssignment) throw Error("No current assignment")
        return { canvasAssignment: { ...current.canvasAssignment, at: Date.now() - milliseconds } }
      })
    idle(14 * 60 * 1000)
    expect((await cli({ ...fork, reference: "unselected-reference" })).exit).not.toBe(0)
    const made = await cli(fork)
    expect(made.exit).toBe(0)
    const canvas = made.out
    const derived = canvas.frames.find(({ id }: { id: string }) => id !== "main" && id !== note.id)
    expect(derived).toBeDefined()
    expect(derived.reference).toBe(note.id)
    expect((await cli(reference)).exit).not.toBe(0)
    expect((await cli({ ...reference, expected: canvas.revision })).out.path).toBe(picture.out.path)
    const edit = {
      kind: "edit",
      frame: derived.id,
      element: next,
      expected: canvas.revision,
      sourceRevision: revision,
      text: "Continue",
    }
    expect((await cli({ ...edit, expected: seeded.data.revision })).exit).not.toBe(0)
    const edited = await cli(edit)
    if (edited.exit !== 0)
      throw Error(
        JSON.stringify({
          edited,
          grant: readRun(ctx.home, run.id)?.canvasAssignment,
          edit,
          derived,
        }),
      )
    expect((await cli(edit)).exit).not.toBe(0)
    expect(Date.now() - (readRun(ctx.home, run.id)?.canvasAssignment?.at ?? 0)).toBeLessThan(60_000)

    const editResult = edited.out as {
      revision: string
      variations: Array<{ id: string; revision: string }>
    }
    expect(readRun(ctx.home, run.id)?.canvasPoint?.frame).toBe(derived.id)
    // A point's reply names the frame the App accepted for Follow, and nothing about the person's view.
    const pointedMain = await cli({ kind: "point", frame: "main", sourceRevision: revision })
    expect(pointedMain.exit).toBe(0)
    expect(pointedMain.out.pointed).toEqual({ frame: "main", name: expect.any(String) })
    expect(readRun(ctx.home, run.id)?.canvasPoint?.frame).toBe("main")
    const missed = await cli({ kind: "point", frame: "no-frame", sourceRevision: revision })
    expect(missed.exit).not.toBe(0)
    expect(readRun(ctx.home, run.id)?.canvasPoint?.frame).toBe("main")
    expect(await Bun.file(join(root, path)).text()).toBe(source)
    const undo = await cli({
      kind: "undoEdit",
      expected: editResult.revision,
      frame: derived.id,
      sourceRevision: editResult.variations[0]?.revision,
    })
    expect(undo.exit).toBe(0)
    expect(undo.out.variations[0].revision).toBe(revision)
    const secondFork = { ...fork, expected: editResult.revision }
    idle(15 * 60 * 1000)
    expect((await cli(secondFork)).exit).not.toBe(0)
    const news = {
      ...hashInput,
      request: { ...hashInput.request, layoutRevision: editResult.revision },
    }
    expect(prepareCanvasDelivery(ctx, run.id, news).ok).toBe(true)
    expect((await cli(secondFork)).exit).not.toBe(0)
    expect(readRun(ctx.home, run.id)?.canvasPending).toBeDefined()
    await prompt(words)
    const another = await cli(secondFork)
    expect(another.exit).toBe(0)
    const second = another.out
    expect(second.variations).toHaveLength(2)
    const text = "Two ways to say it"
    const noted = await cli({ kind: "note", expected: second.revision, text })
    expect(noted.exit).toBe(0)
    expect(noted.out.frames.at(-1)).toMatchObject({ source: "note", note: text })
    await recordRunHook(ctx, { cwd: root, session_id: nativeSession }, "Stop")
    expect(
      (
        await cli({
          ...edit,
          expected: second.revision,
          sourceRevision: editResult.variations.find(({ id }) => id === derived.source)?.revision,
          text: "After stop",
        })
      ).exit,
    ).not.toBe(0)
    expect((await cli()).exit).toBe(0)
    expect((await cli({ ...reference, expected: second.revision })).exit).not.toBe(0)
  } finally {
    await rm(root, { force: true, recursive: true })
  }
}, 90_000)

test("an agent in the person's own terminal edits the variations of its own task only", async () => {
  const { createTask } = await import("../../src/core/task/store.ts")
  const { bindSession } = await import("../../src/core/task/binding.ts")
  const root = await mkdtemp(join(tmpdir(), "ql-bound-canvas-"))
  try {
    const env = {
      HOME: root,
      QUALITYLAYER_HOME: join(root, "state"),
      PATH: process.env.PATH,
      QUALITYLAYER_SESSION: "terminal-canvas",
    }
    const ctx = realCtx({ env, cwd: root })
    await ctx.git.run(root, ["init", "-q"])
    const repo = await resolveRepo(ctx)
    if (!repo.ok) throw Error(repo.error.message)
    const own = await createTask(ctx, repo.data, "Book a visit", { type: "chat" })
    const other = await createTask(ctx, repo.data, "Update payment", { type: "chat" })
    await bindSession(ctx, own)
    for (const task of [own, other]) {
      const artifact = await artifactCmd(
        realCtx({ cwd: root, env: { ...env, QUALITYLAYER_TASK: task.slug } }),
        ["new", "visits"],
      )
      if (!artifact.ok) throw Error(artifact.error.message)
    }
    const read = await artifactCmd(ctx, ["canvas", "visits"])
    if (!read.ok) throw Error(read.error.message)
    const doc = read.data as { revision: string; sourceRevision: string }
    const operation = {
      kind: "fork",
      from: "main",
      expected: doc.revision,
      sourceRevision: doc.sourceRevision,
    }
    const cli = (scope = ctx, op = operation) =>
      artifactCmd(scope, ["canvas", "visits", "--operation", JSON.stringify(op)])
    expect((await cli(ctx, { ...operation, sourceRevision: "stale" })).ok).toBe(false)
    expect(
      (await cli(realCtx({ cwd: root, env: { ...env, QUALITYLAYER_TASK: other.slug } }))).ok,
    ).toBe(false)
    const made = await cli()
    if (!made.ok) throw Error(made.error.message)
    const forked = made.data as {
      revision: string
      variations: { id: string; revision: string }[]
      edit: { frame: string; file: string }
    }
    expect(forked.variations).toHaveLength(1)
    // Restyled in its own file and taken in, then picked by the person and taken back again.
    const styled = "<!doctype html><html><title>Visits</title><body><main>Tabs</main></body></html>"
    await Bun.write(forked.edit.file, styled)
    const op = (value: Record<string, unknown>) => cli(ctx, value as typeof operation)
    const saved = await op({
      kind: "save",
      frame: forked.edit.frame,
      expected: forked.revision,
      sourceRevision: forked.variations[0]?.revision,
    })
    if (!saved.ok) throw Error(saved.error.message)
    const after = saved.data as typeof forked
    const adopted = await op({
      kind: "adopt",
      frame: forked.edit.frame,
      expected: after.revision,
      sourceRevision: after.variations[0]?.revision,
    })
    if (!adopted.ok) throw Error(adopted.error.message)
    const now = adopted.data as { revision: string; sourceRevision: string }
    expect(now.sourceRevision).toBe(after.variations[0]?.revision as string)
    const again = await op({
      kind: "adopt",
      frame: forked.edit.frame,
      expected: now.revision,
      sourceRevision: after.variations[0]?.revision,
    })
    expect(again.ok).toBe(false)
    const back = await op({ kind: "undoLast", expected: now.revision })
    if (!back.ok) throw Error(back.error.message)
    expect((back.data as typeof now).sourceRevision).toBe(doc.sourceRevision)
  } finally {
    await rm(root, { force: true, recursive: true })
  }
})
