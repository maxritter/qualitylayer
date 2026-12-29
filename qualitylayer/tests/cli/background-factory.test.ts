// A factory is supervised, so its runs stand in the App and wait for the person, or it runs in the
// background: an agent works through it alone, and only the factory's Runs know of it.

import { afterAll, expect, test } from "bun:test"
import { mkdir, readdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { factoryCmd } from "../../src/cli/commands/factory.ts"
import { nextCmd } from "../../src/cli/commands/next.ts"
import { questionCmd } from "../../src/cli/commands/question.ts"
import { startTaskCmd } from "../../src/cli/commands/task-start.ts"
import { readTaskFactoryRun } from "../../src/core/factory-runtime/pin-store.ts"
import { listInbox } from "../../src/core/inbox/inbox.ts"
import { setArchived } from "../../src/core/task/archive.ts"
import { openQuestion } from "../../src/core/task/question.ts"
import { listAllTasks } from "../../src/server/api.ts"
import { cleanWorlds, unwrap, type World, world } from "../helpers/stopWorld.ts"

afterAll(cleanWorlds)

const ROUND = `schemaVersion: "0.2.0"
name: Round
description: Looks after the open pull requests.
repositories: []
workerDefaults: { model: ql/role }
x-qualitylayer:
  profile: 1
  kind: review
  runs: MODE
  triggers: { from: [new-task], localActivation: required }
blueprint:
  worker: lead
  start: { to: report }
  stages:
    report:
      displayName: Report
      worker: lead
      prompt: { file: stages/report.md }
      outputs: What was done.
      gates:
        final:
          prompt: Read what was done.
          outputs: Close the round, or say what is missing.
          x-qualitylayer: { kind: approve, final: true }
      to:
        - { stage: report, when: Changes., x-qualitylayer: { fact: gate.changes-requested, gate: final } }
        - { stage: end, when: Closed., x-qualitylayer: { fact: gate.approved, gate: final } }
      x-qualitylayer: { surface: stage, page: none }
`

const factory = async (w: World, name: string, runs: string) => {
  const folder = join(w.cwd, ".qualitylayer/factories", name)
  await mkdir(join(folder, "stages"), { recursive: true })
  await mkdir(join(folder, "workers/lead"), { recursive: true })
  await writeFile(join(folder, "factory.yaml"), ROUND.replace("MODE", runs))
  await writeFile(join(folder, "stages/report.md"), "Say what was done.\n")
  await writeFile(
    join(folder, "workers/lead/worker.md"),
    "---\nworkerRole: foreman\ndescription: Works.\nx-qualitylayer: { uses: ql/builder }\n---\n\nWork.\n",
  )
}

test("a background run asks nobody, ends by itself and stays out of the App's lists", async () => {
  const w = await world()
  await factory(w, "alone", "background")
  await factory(w, "watched", "supervised")

  const round = async (name: string) => {
    const started = await startTaskCmd(w.ctx, [`Round of ${name}`, "--factory", `local/${name}`])
    const { task: slug } = unwrap(started) as { task: string }
    const task = await w.load(slug)
    const said = JSON.stringify(unwrap(await nextCmd(w.ctx, [])))
    const asked = await questionCmd(w.ctx, ["ask", "Which one?", "A", "B"])
    const run = await readTaskFactoryRun(w.ctx, task.runtimeDir)
    const listed = async () => (await listAllTasks(w.ctx)).some((each) => each.slug === slug)
    const running = await listed()
    const attempt = run?.executingAttemptId ?? ""
    const done = unwrap(await factoryCmd(w.ctx, ["complete", "--attempt", attempt]))
    return {
      slug,
      said,
      asks: asked.ok,
      listed: [running, await listed()],
      question: await openQuestion(w.ctx, task),
      inbox: unwrap(await listInbox(w.ctx)).items.some((item) => item.slug === slug),
      stage: (await w.load(slug)).stage,
      status: (await readTaskFactoryRun(w.ctx, task.runtimeDir))?.status,
      left: await readdir(join(w.cwd, "docs/plans")),
      done: JSON.stringify(done),
    }
  }

  const alone = await round("alone")
  expect(alone).toMatchObject({
    asks: false,
    listed: [false, false],
    question: null,
    inbox: false,
    stage: "shipped",
    status: "completed",
    // Nor does its folder stay in the repository, and it still opens from the factory's Runs.
    left: [],
  })
  expect(alone.said).not.toContain("page-report")
  expect(alone.done).toContain("The run is over")
  expect(unwrap(await factoryCmd(w.ctx, ["runs", "alone", "--json"]))).toMatchObject({
    runs: [{ status: "completed", title: "Round of alone" }],
  })
  // It starts only when it is named: a person's new tasks are never sent there.
  expect((await factoryCmd(w.ctx, ["default-for", "project", "alone"])).ok).toBe(false)

  expect(await w.git("status", "--short", "docs")).toBe("")

  const watched = await round("watched")
  expect(watched).toMatchObject({ listed: [true, true], inbox: true, status: "waiting-human" })
  expect(watched.said).toContain("no page is drawn")
  expect(watched.done).not.toContain("page-report")
  // Archived, it waits for nobody, in the command as in the App.
  await setArchived(w.ctx, await w.load(watched.slug), true)
  const runs = unwrap(await factoryCmd(w.ctx, ["runs", "watched", "--json"]))
  expect(runs).toMatchObject({ runs: [{ archived: true, waitingOnHuman: false }] })
})
