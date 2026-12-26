// A command that waits for another process holds its own: Bun ends a process whose only work left is
// an unref'd timer and a non-persistent watcher with code 0 and no output. A top-level await hides
// that, and the binary has none (main.ts), so these programs run inside a function too.
import { expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { type ReviewRun, writeRun } from "../../src/core/review/cross-runs.ts"
import { writeShipRecord } from "../../src/core/ship/choice.ts"
import { shipStatePath } from "../../src/core/ship/closing-record.ts"
import { patchReadme } from "../../src/core/task/store.ts"
import { world } from "../helpers/lastingWorld.ts"

const SRC = join(import.meta.dirname, "../../src")

/** Runs `code` as a program of its own, answers it once it says it is waiting, and gives its output. */
async function outputOf(code: string, answer: () => Promise<void> = async () => {}) {
  const child = Bun.spawn([process.execPath, "-e", `void (async () => {${code}})()`], {
    env: { ...process.env, QUALITYLAYER_NO_BROWSER: "1" },
    stdout: "pipe",
    stderr: "inherit",
  })
  let said = ""
  const decoder = new TextDecoder()
  let answered = false
  for await (const chunk of child.stdout) {
    said += decoder.decode(chunk, { stream: true })
    if (!answered && said.includes("waiting\n")) {
      answered = true
      await answer()
    }
  }
  expect(await child.exited).toBe(0)
  return said.replace("waiting\n", "").trim()
}

/** The program's `ctx`; with `record`, it says it is waiting once it has read that record. */
const contextOf = (dir: string, home: string, record = "") => `
  const { realCtx } = await import(${JSON.stringify(join(SRC, "ctx.ts"))})
  const home = ${JSON.stringify(home)}
  const ctx = realCtx({
    cwd: ${JSON.stringify(dir)},
    env: { HOME: home, QUALITYLAYER_HOME: home, PATH: process.env.PATH ?? "" },
  })
  const readFile = ctx.fs.readFile
  let waits = false
  ctx.fs.readFile = async (path) => {
    const text = await readFile(path)
    if (!waits && path.endsWith(${JSON.stringify(`/${record}`)})) {
      waits = true
      console.log("waiting")
    }
    return text
  }
`

test.each([
  ["a folder that is there", ""],
  ["a path that does not exist", "gone/file"],
])("the wait for %s runs to its end", async (_, inside) => {
  const dir = await mkdtemp(join(tmpdir(), "ql-fs-watch-"))
  try {
    const said = await outputOf(`
      const { waitForPathChange } = await import(${JSON.stringify(join(SRC, "core/fs-watch.ts"))})
      console.log(await waitForPathChange(${JSON.stringify(join(dir, inside))}, 50))
    `)
    expect(said).toBe("timeout")
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("ship waits until the App has opened the pull request, and names it", async () => {
  const w = await world()
  try {
    const project = await w.repo("ship-wait")
    const task = await project.task("owned change")
    await patchReadme(project.ctx, task, { stage: "shipped" })
    await writeShipRecord(project.ctx, task, { choice: "pull-request", state: "opening" })
    await project.ctx.fs.writeFile(shipStatePath(task), JSON.stringify({ announced: false }))
    const url = "https://github.com/acme/shop/pull/7"
    const said = await outputOf(
      `
      ${contextOf(project.dir, w.home, "ship-choice.json")}
      const { pendingShip } = await import(${JSON.stringify(join(SRC, "core/next/ship.ts"))})
      const reply = await pendingShip(ctx, ${JSON.stringify(project.ref)}, ${JSON.stringify(task.slug)})
      console.log(reply.pull_request)
    `,
      () => writeShipRecord(project.ctx, task, { choice: "pull-request", state: "open", url }),
    )
    expect(said).toBe(url)
  } finally {
    await w.cleanup()
  }
})

test("the wait for a review ends with the review", async () => {
  const w = await world()
  try {
    const project = await w.repo("review-wait")
    const task = await project.task("reviewed change")
    const running = {
      point: "plan",
      by: "codex",
      name: "Codex",
      model: "",
      state: "running",
      started: Date.now(),
      pid: process.pid,
    } satisfies ReviewRun
    await writeRun(project.ctx, task, running)
    const said = await outputOf(
      `
      ${contextOf(project.dir, w.home, "review-plan.json")}
      const { waitForReview } = await import(${JSON.stringify(join(SRC, "core/review/cross-runs.ts"))})
      console.log((await waitForReview(ctx, ${JSON.stringify({ runtimeDir: task.runtimeDir })}, "plan")).state)
    `,
      () => writeRun(project.ctx, task, { ...running, state: "done", ended: Date.now() }),
    )
    expect(said).toBe("done")
  } finally {
    await w.cleanup()
  }
})

test("the answer worker ends on its own once no question waits", async () => {
  const w = await world()
  try {
    const project = await w.repo("answer-wait")
    const task = await project.task("asked change")
    const said = await outputOf(`
      ${contextOf(project.dir, w.home)}
      const { runAnswers } = await import(${JSON.stringify(join(SRC, "core/review/answers.ts"))})
      const began = Date.now()
      ctx.clock.now = () => began + 3 * (Date.now() - began)
      console.log(JSON.stringify(await runAnswers(ctx, ${JSON.stringify(task)})))
    `)
    expect(said).toBe('{"answered":0}')
  } finally {
    await w.cleanup()
  }
})
