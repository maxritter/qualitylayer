// The running product of a task: which commands may run, what is stopped, and what a review says when it
// does not start. Real processes on this computer, in a temporary home and repository.

import { afterAll, expect, test } from "bun:test"
import { mkdir, symlink, unlink, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { doneCmd } from "../../src/cli/commands/done.ts"
import { environmentCmd } from "../../src/cli/commands/environment.ts"
import { startTaskCmd } from "../../src/cli/commands/task-start.ts"
import { verdictCmd } from "../../src/cli/commands/verdict.ts"
import { runs } from "../../src/core/environment/process.ts"
import {
  type EnvironmentState,
  readEnvironment,
  writeEnvironment,
} from "../../src/core/environment/state.ts"
import { loadFactoryForCheckout } from "../../src/core/factory/discovery.ts"
import { readTaskFactoryRun } from "../../src/core/factory-runtime/pin-store.ts"
import { pidDomain } from "../../src/core/process-info.ts"
import { nativeProcess } from "../../src/core/run/processes.ts"
import { deleteTask, setArchived } from "../../src/core/task/archive.ts"
import { loadTask } from "../../src/core/task/store.ts"
import { environmentRuns, startEnvironmentWatch } from "../../src/server/environment-watch.ts"
import { Hub } from "../../src/server/watch.ts"
import { cleanWorlds, unwrap, type World, world } from "../helpers/stopWorld.ts"

afterAll(cleanWorlds)

const SERVE = (says: string) =>
  `bun -e 'Bun.serve({hostname:"127.0.0.1",port:Number(process.env.PORT),fetch:()=>new Response("${says}")})'`

const FACTORY = (parts: string) => `schemaVersion: "0.2.0"
name: Live
repositories: []
workerDefaults: { model: ql/role }
x-qualitylayer:
  profile: 1
  kind: review
  environment:
    copy: [.env]
    parts:
${parts.replace(/^/gm, "      ")}
  reviews:
    uses-it: { kind: code, label: Uses it, required: true, needs: environment }
blueprint:
  worker: lead
  start: { to: reviews }
  stages:
    reviews:
      displayName: Reviews
      worker: lead
      prompt: Hand it over.
      to: close
      x-qualitylayer: { surface: reviews, parallel: [uses-it] }
    close:
      displayName: Close
      worker: lead
      prompt: Say what was done.
      gates:
        final:
          prompt: Read what was done.
          outputs: Close it.
          x-qualitylayer: { kind: approve, final: true }
      to:
        - { stage: reviews, when: Changes., x-qualitylayer: { fact: gate.changes-requested, gate: final } }
        - { stage: end, when: Closed., x-qualitylayer: { fact: gate.approved, gate: final } }
      x-qualitylayer: { surface: stage, page: none }
`

const PANEL = (run: string) =>
  `panel:\n  run: ${JSON.stringify(run)}\n  ready: "http://127.0.0.1:{port}/"\n  timeout: 20s`

async function put(w: World, parts: string) {
  const folder = join(w.cwd, ".qualitylayer/factories/live")
  await mkdir(join(folder, "workers/lead"), { recursive: true })
  await writeFile(join(folder, "factory.yaml"), FACTORY(parts))
  await writeFile(
    join(folder, "workers/lead/worker.md"),
    "---\nworkerRole: foreman\ndescription: Works.\nx-qualitylayer: { uses: ql/builder }\n---\n\nWork.\n",
  )
}

async function started(parts: string) {
  const w = await world()
  await put(w, parts)
  const { task: slug } = unwrap(
    await startTaskCmd(w.ctx, ["Greet people", "--factory", "local/live"]),
  ) as { task: string }
  const task = await w.load(slug)
  const state = async () => (await readEnvironment(w.ctx, task.runtimeDir)) as EnvironmentState
  const part = async (id: string) => (await state()).parts.find((each) => each.id === id)
  const attempt = async (id: string) =>
    (await readTaskFactoryRun(w.ctx, task.runtimeDir))?.attempts.findLast(
      ({ stageId }) => stageId === id,
    )
  return { w, task, state, part, attempt }
}

/** Waits for the end of a process; the test's own time limit ends a wait for one that stays. */
async function ended(part: Parameters<typeof runs>[0] | undefined) {
  while (runs(part ?? {})) await Bun.sleep(50)
}

const up = (w: World) => environmentCmd(w.ctx, ["up"])
const seen = async (address: string | undefined) => (await fetch(address ?? "")).text()

test("only the commands the person started the task with run, and a changed tree starts them again", async () => {
  const { w, part } = await started(PANEL(SERVE("started with")))
  const written = join(w.root, "never")
  await put(w, PANEL(`touch ${written}; ${SERVE("changed since")}`))
  unwrap(await up(w))
  const first = await part("panel")
  expect(await seen(first?.open)).toBe("started with")

  // The same code keeps it; a fix gets a new process at the same address.
  unwrap(await up(w))
  expect((await part("panel"))?.process).toEqual(first?.process)
  await writeFile(join(w.cwd, "app.ts"), "export const one = 2\n")
  unwrap(await up(w))
  const second = await part("panel")
  expect(second).toMatchObject({ open: first?.open, state: "running" })
  expect(second?.process?.pid).not.toBe(first?.process?.pid)
  expect(second?.tree?.words).not.toBe(first?.tree?.words)
  expect(await Bun.file(written).exists()).toBe(false)
  // The same commit in another folder is other code to look at.
  const fix = join(w.root, "fix")
  await w.ctx.git.run(w.cwd, ["worktree", "add", "--detach", fix])
  const upThere = () => environmentCmd(w.ctx, ["up", "--folder", `panel=${fix}`])
  await writeFile(join(w.cwd, ".git/info/exclude"), ".env\n")
  await symlink(written, join(w.cwd, ".env"))
  expect(JSON.stringify(await upThere())).toContain(
    ".env is a link, and only a real file is copied",
  )
  await unlink(join(w.cwd, ".env"))
  await writeFile(join(w.cwd, ".env"), "")
  // The copy goes with the product, as it came; one that somebody wrote in stays, and so does the original.
  const copy = join(fix, ".env")
  expect(JSON.stringify(unwrap(await upThere()))).toContain(copy)
  expect((await part("panel"))?.process?.pid).not.toBe(second?.process?.pid)
  unwrap(await environmentCmd(w.ctx, ["down"]))
  const left = () => Promise.all([copy, join(w.cwd, ".env")].map((path) => Bun.file(path).exists()))
  expect(await left()).toEqual([false, true])
  unwrap(await upThere())
  await writeFile(copy, "MINE=1\n")
  unwrap(await environmentCmd(w.ctx, ["down"]))
  expect(await left()).toEqual([true, true])
  await expect(seen(first?.open)).rejects.toThrow()

  // Somebody else took its port in the meantime, on every address of this computer.
  const other = Bun.serve({ hostname: "0.0.0.0", port: first?.port, fetch: () => new Response("") })
  unwrap(await up(w))
  expect(await seen((await part("panel"))?.open)).toBe("started with")
  await other.stop(true)
  unwrap(await environmentCmd(w.ctx, ["down"]))
})

test.skipIf(process.platform === "win32")(
  "a part in `../` runs the code of this task's checkouts, and says which folder it took",
  async () => {
    const says = `bun -e 'const says=await Bun.file("says").text();Bun.serve({hostname:"127.0.0.1",port:Number(process.env.PORT),fetch:()=>new Response(says)})'`
    const inFolder = (id: string, folder: string) =>
      `${id}:\n  folder: ${folder}\n  run: ${JSON.stringify(says)}\n  ready: "http://127.0.0.1:{port}/"\n  timeout: 20s`
    const w = await world()
    const panel = join(w.root, "panel")
    await mkdir(join(w.cwd, "web"))
    await writeFile(join(w.cwd, "web/says"), "main checkout")
    await put(w, [inFolder("own", "../linked/web"), inFolder("panel", "../panel")].join("\n"))
    await w.git("add", "-A")
    await w.git("commit", "-qm", "product")
    await writeFile(join(w.cwd, ".git/info/exclude"), ".env\n")
    await writeFile(join(w.cwd, ".env"), "")
    await symlink(w.cwd, join(w.root, "linked"))
    await w.git("clone", "-q", w.cwd, panel)
    await writeFile(join(panel, "says"), "panel's main checkout")

    // The task works in a worktree of its own repository and in one of the other.
    const [mine, theirs, fix] = ["mine", "theirs", "fix"].map((name) => join(w.root, name)) as [
      string,
      string,
      string,
    ]
    await w.git("worktree", "add", "-q", "--detach", mine)
    for (const folder of [theirs, fix])
      await w.ctx.git.run(panel, ["worktree", "add", "-q", "--detach", folder])
    await writeFile(join(mine, "web/says"), "this task")
    await writeFile(join(theirs, "says"), "this task's panel")
    await writeFile(join(fix, "says"), "another panel")
    const there: World["ctx"] = { ...w.ctx, env: { ...w.ctx.env, cwd: () => mine } }
    const { task: slug } = unwrap(
      await startTaskCmd(there, ["Greet people", "--factory", "local/live"]),
    ) as { task: string }
    const task = await loadTask(there, { ...w.repo, root: mine }, slug)
    await writeFile(
      join(task?.runtimeDir ?? "", "checkouts.json"),
      JSON.stringify({ [panel]: theirs }),
    )
    const run = async (...args: string[]) => {
      const { parts, message } = unwrap(await environmentCmd(there, args)) as {
        parts: { open: string }[]
        message: string
      }
      return { pages: await Promise.all(parts.map(({ open }) => seen(open))), message }
    }

    const first = await run("up")
    expect(first.pages).toEqual(["this task", "this task's panel"])
    expect(first.message).toContain(`in ${join(mine, "web")})`)
    expect(first.message).toContain(`in ${theirs})`)
    // Both named in one call; a wrong one among them starts nothing.
    const named = (own: string) => ["up", "--folder", `own=${own}`, "--folder", `panel=${fix}`]
    expect(await environmentCmd(there, named(panel))).toMatchObject({ ok: false })
    expect((await run("status")).pages).toEqual(first.pages)
    expect((await run(...named(join(w.cwd, "web")))).pages).toEqual([
      "main checkout",
      "another panel",
    ])
    unwrap(await environmentCmd(there, ["down"]))
  },
  60_000,
)

test("the end of a task and a start cut off stop what it started, and never a process of somebody else", async () => {
  const { w, task, state, part } = await started(PANEL(`sleep 300 & ${SERVE("mine")}`))
  unwrap(await up(w))
  const mine = await part("panel")
  const stranger = Bun.spawn(["sleep", "300"], { detached: true })
  try {
    // A file that names the stranger by the number of a process that is long gone.
    const native = nativeProcess(stranger.pid)
    const before = await state()
    before.parts.push({
      id: "old",
      state: "running",
      owner: "0".repeat(64),
      process: {
        pid: stranger.pid,
        pgid: stranger.pid,
        processStart: native?.processStart ?? "",
        nativeStart: "darwin:1:1",
        pidDomain: pidDomain(),
        knownBy: "lead",
      },
    })
    // Whoever started it is gone in the middle of it.
    const gone = Bun.spawn(["true"])
    await gone.exited
    await writeEnvironment(w.ctx, task.runtimeDir, { ...before, starting: gone.pid })
    const cutOff = startEnvironmentWatch(w.ctx, new Hub())
    await ended(mine)
    cutOff()

    // While the task goes on it stays; the end of the task ends it.
    const hub = new Hub()
    const watch = startEnvironmentWatch(w.ctx, hub)
    unwrap(await up(w))
    const again = await part("panel")
    hub.publish({ type: "task-changed", path: join(task.runtimeDir, "environment.json") })
    while (!environmentRuns()) await Bun.sleep(5)
    expect(runs(again ?? {})).toBe(true)
    await setArchived(w.ctx, task, true)
    hub.publish({ type: "task-changed", path: join(task.runtimeDir, "archived.json") })
    await ended(again)
    watch()

    // A task deleted for good leaves nothing running that nobody knows of.
    await setArchived(w.ctx, task, false)
    unwrap(await up(w))
    const last = await part("panel")
    await setArchived(w.ctx, task, true)
    unwrap(await deleteTask(w.ctx, task))
    expect(runs(last ?? {})).toBe(false)
    expect(stranger.exitCode).toBeNull()
  } finally {
    stranger.kill()
  }
})

test("a product that does not start leaves its review not run, with its last words, until it runs", async () => {
  // Made up here, so that no scanner takes it for a real one in this file.
  const piece = (words: object) => Buffer.from(JSON.stringify(words)).toString("base64url")
  const token = `${piece({ alg: "none" })}.${piece({ sub: "tester" })}.sig`
  const words = `${token} pg://ana:short@db JWT_SECRET=abc correct-horse`
  const { w, attempt } = await started(
    PANEL(`test -f ready || { echo "no database ${words}"; exit 3; }; ${SERVE("hello")}`),
  )
  await writeFile(join(w.cwd, ".env"), 'PLAIN="correct-horse"\n')
  const said = JSON.stringify(unwrap(await doneCmd(w.ctx, [])))
  expect(said).toContain("exit code 3")
  const review = async () => (await attempt("reviews"))?.checkRecords?.[0]
  expect(await review()).toMatchObject({ outcome: "unavailable", waitsFor: "environment" })
  expect((await review())?.reason).toContain(
    "no database [REDACTED] pg://ana:[REDACTED]@db JWT_SECRET=[REDACTED] [REDACTED]",
  )
  expect((await attempt("reviews"))?.status).toBe("running")

  await writeFile(join(w.cwd, "ready"), "")
  unwrap(await up(w))
  expect(unwrap(await doneCmd(w.ctx, []))).toMatchObject({ kind: "review" })
  const assignment = (await attempt("reviews"))?.reviewAssignments?.at(-1)
  const brief = await Bun.file(assignment?.briefFile ?? "").text()
  const address = /^- panel: (\S+)/m.exec(brief)?.[1]
  expect(await seen(address)).toBe("hello")
  const answer = join(w.root, "answer")
  await writeFile(answer, "bugs: none\n")
  unwrap(await verdictCmd(w.ctx, [assignment?.id ?? "", "--file", answer]))
  expect(await review()).toMatchObject({ outcome: "passed" })
  expect((await review())?.reason).toContain(`The product ran on ${assignment?.ranOn}.`)
  unwrap(await environmentCmd(w.ctx, ["down"]))

  // A fixed port would meet another task's, and a review cannot need what nobody declares.
  await put(w, `${PANEL("true")}\n  port: 4000`)
  const ref = { projectId: "here", checkoutId: "here", factoryId: "live" }
  const { spec } = await loadFactoryForCheckout(w.ctx, w.cwd, ref)
  expect(spec.diagnostics.map(({ code }) => code)).toEqual(["ql.environment"])
})
