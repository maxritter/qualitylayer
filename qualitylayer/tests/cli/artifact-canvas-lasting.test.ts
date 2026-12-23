// A person asks the agent of an artifact made in the App for a variation: it lands on that artifact's own
// canvas, the agent restyles it in its own file, and a later message goes on with it.

import { afterAll, expect, test } from "bun:test"
import { artifactCmd } from "../../src/cli/commands/artifact.ts"
import { newLastingArtifact } from "../../src/core/artifact/lasting-new.ts"
import { recordRunHook } from "../../src/core/run/bind.ts"
import { createRun, processIdentity, readRun, updateRun } from "../../src/core/run/registry.ts"
import { realCtx } from "../../src/ctx.ts"
import { resolveArtifactAgentContext } from "../../src/server/artifact-agent.ts"
import { artifactWorkspaceRead } from "../../src/server/artifacts.ts"
import { prepareCanvasDelivery } from "../../src/server/canvas-delivery.ts"
import { type Repo, world } from "../helpers/lastingWorld.ts"

const w = await world()
// The hook an agent runs is a child process of the agent, which is this test.
const child = Bun.spawn(["sleep", "120"])
afterAll(async () => {
  child.kill()
  await w.cleanup()
})
const file = ".qualitylayer/artifacts/tasks/index.html"
const session = "tasks-session"

async function agentOf(repo: Repo, key: string) {
  const address = { scope: "project" as const, id: repo.ref.id, file }
  const context = await resolveArtifactAgentContext(repo.ctx, { ...address, request: "Draw it" })
  if (!context.ok) throw Error(context.error.message)
  const { binding, revision } = context.data
  const run = createRun(repo.ctx.home, {
    agent: "claude-code",
    cwd: repo.dir,
    purpose: { kind: "artifact", ...address, revision, request: "Draw it" },
    idempotencyKey: key,
  })
  const lead = processIdentity(process.pid, "descendant")
  if (!lead) throw Error("Current process is not live")
  updateRun(repo.ctx.home, run.id, run.generation, {
    status: "running",
    nativeSession: session,
    lead,
    artifactBinding: binding,
  })
  const env = Object.fromEntries(
    ["HOME", "QUALITYLAYER_HOME", "PATH"].map((name) => [name, repo.ctx.env.get(name) ?? ""]),
  )
  const ctx = realCtx({ cwd: repo.dir, env: { ...env, QUALITYLAYER_RUN: run.id } })
  const hook = (event: string, prompt?: string) =>
    recordRunHook(
      ctx,
      { cwd: repo.dir, session_id: session, ...(prompt ? { prompt } : {}) },
      event,
      child.pid,
    )
  const operate = async (operation?: Record<string, unknown>) => {
    const args = ["canvas", "tasks"]
    if (operation) args.push("--operation", JSON.stringify(operation))
    // biome-ignore lint/suspicious/noExplicitAny: the command's JSON
    return (await artifactCmd(ctx, args)) as any
  }
  return { ctx, run, hook, operate }
}

test("words alone give a restyled variation on the artifact's own canvas, and the next message goes on", async () => {
  const repo = await w.repo("tasks")
  await repo.task("Known project")
  const made = await newLastingArtifact(repo.ctx, repo.dir, {
    name: "tasks",
    title: "Task list",
    purpose: "A list",
  })
  expect(made.ok).toBe(true)
  const { hook, operate } = await agentOf(repo, "words")
  const original = await Bun.file(`${repo.dir}/${file}`).text()
  const blank = await operate()
  const fork = {
    kind: "fork",
    from: "main",
    expected: blank.data.revision,
    sourceRevision: blank.data.sourceRevision,
  }
  const early = await operate(fork)
  expect(early.ok).toBe(false)
  expect(early.error.message).toContain("Do not make a second draft")

  await hook("UserPromptSubmit", "Make one variation next to it: the filters as tabs")
  const forked = await operate(fork)
  expect(forked.error).toBeUndefined()
  const { edit } = forked.data
  expect(edit.file.startsWith(`${repo.dir}/docs/artifacts/`)).toBe(true)
  expect((await operate(edit.save)).error.message).toContain("Nothing changed in")
  await Bun.write(edit.file, original.replace("</body>", "<nav>Tabs</nav></body>"))
  const saved = await operate(edit.save)
  expect(saved.error).toBeUndefined()
  expect(saved.data.frames).toHaveLength(2)
  expect(saved.data.variations[0].revision).not.toBe(blank.data.sourceRevision)
  // An older revision, and the view the person did not name, stay out of reach.
  expect((await operate(edit.save)).ok).toBe(false)
  expect(
    (await operate({ kind: "rename", frame: "main", value: "x", expected: blank.data.revision }))
      .ok,
  ).toBe(false)
  await hook("Stop")
  expect((await operate(saved.data.edit.save)).ok).toBe(false)

  await hook("UserPromptSubmit", "Now make the tabs blue")
  const again = (await operate()).data
  expect(again.request).toEqual({ edit: [{ frame: edit.frame }], fork: "any view" })
  expect(again.variations[0].file).toBe(edit.file)
  await Bun.write(
    edit.file,
    original.replace("</body>", '<nav style="color:blue">Tabs</nav></body>'),
  )
  expect((await operate(saved.data.edit.save)).error).toBeUndefined()
  expect(await Bun.file(`${repo.dir}/${file}`).text()).toBe(original)
  const listed = (await artifactCmd(repo.ctx, ["list", "--project", "--compact"])) as {
    data: unknown
  }
  expect(JSON.stringify(listed.data)).not.toContain("docs/artifacts/")
})

test("a view selected on the canvas is the request; a reference alone is only to look at", async () => {
  const repo = await w.repo("selected")
  await repo.task("Known project")
  await newLastingArtifact(repo.ctx, repo.dir, { name: "tasks", title: "Tasks", purpose: "" })
  const { ctx, run, hook, operate } = await agentOf(repo, "selected")
  const doc = (await operate()).data
  const target = { frame: "main", source: "original", sourceRevision: doc.sourceRevision }
  const send = async (
    words: string,
    request: Record<string, unknown>,
    reported = (text: string) => text,
  ) => {
    const prepared = prepareCanvasDelivery(ctx, run.id, {
      request: {
        scope: "project",
        owner: repo.ref.id,
        file,
        layoutRevision: doc.revision,
        ...request,
      },
      words,
      generation: run.generation,
    })
    expect(prepared.ok).toBe(true)
    await hook("UserPromptSubmit", reported(words))
  }
  const fork = {
    kind: "fork",
    from: "main",
    expected: doc.revision,
    sourceRevision: doc.sourceRevision,
  }
  await send("What do you think of this?", { targets: [], references: [{ frame: "note" }] })
  expect((await operate(fork)).ok).toBe(false)
  // Claude Code reports a long message typed into its terminal inside its own paste mark.
  await send(
    "Make a variation of it",
    { targets: [target] },
    (words) => `\n\n<pasted_content id="f486">\n${words}\n</pasted_content id="f486">\n`,
  )
  expect(readRun(ctx.home, run.id)?.canvasAssignment?.own).toBeUndefined()
  expect((await operate(fork)).error).toBeUndefined()
  expect(readRun(ctx.home, run.id)?.canvasAssignment?.targets).toHaveLength(2)
})

test("each turn of the artifact's agent leaves its page in the history, with who changed it", async () => {
  const repo = await w.repo("turns")
  await repo.task("Known project")
  await newLastingArtifact(repo.ctx, repo.dir, { name: "tasks", title: "Tasks", purpose: "" })
  const { hook } = await agentOf(repo, "turns")
  for (const words of ["First", "Second"]) {
    await hook("UserPromptSubmit", words)
    const html = await Bun.file(`${repo.dir}/${file}`).text()
    await Bun.write(`${repo.dir}/${file}`, html.replace("</body>", `<p>${words}</p></body>`))
    await hook("Stop")
  }
  const read = await artifactWorkspaceRead(repo.ctx, "project", repo.ref.id, file, "history")
  const { revisions } = (read.ok ? read.data : {}) as {
    revisions: { recordedBy?: { session?: unknown } }[]
  }
  expect(revisions).toHaveLength(3)
  expect(revisions[0]?.recordedBy?.session).toEqual({ id: session, agent: "claude-code" })
  expect(revisions[2]?.recordedBy).toBeUndefined()
})
