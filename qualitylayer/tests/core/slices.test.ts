// The slices an agent keeps in 02-implement.md: read however it writes them, kept word for word when
// QualityLayer adds its own part, and never a condition of anything.

import { afterAll, expect, test } from "bun:test"
import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import { doneCmd } from "../../src/cli/commands/done.ts"
import { asHookSession } from "../../src/cli/commands/hook-shared.ts"
import { slicesOf } from "../../src/core/docs/slices.ts"
import { noteBuilder } from "../../src/core/done/build.ts"
import { noteSlices } from "../../src/core/done/slice-log.ts"
import { compass } from "../../src/core/next/compass.ts"
import { writeStepFiles } from "../../src/core/stop/step-files.ts"
import { readEvents } from "../../src/core/task/store.ts"
import { stepPages } from "../../src/server/step-pages.ts"
import { approve, cleanWorlds, planned, unwrap, world } from "../helpers/stopWorld.ts"

afterAll(cleanWorlds)

const short = (text: string) =>
  slicesOf(text).map(({ n, title, tasks }) => [
    n,
    title,
    tasks.map((task) => `${task.done ? "x" : "-"} ${task.title}`),
  ])

test("slices are read however the agent writes them, and stay its own when QualityLayer writes below them", async () => {
  expect(
    short(
      [
        "- [ ] Before any heading",
        "# The build",
        "Some words, and a list that is no task:",
        "- a note",
        "## 1. Find the road",
        "- [x] Search `the map`",
        "  - [ ] a detail of it",
        "* [X] Roads that are closed",
        "```md",
        "## 9. An example",
        "- [ ] not a task",
        "```",
        "### Slice 4: In the terminal ###",
        "1. [ ] T7 Print the route",
        "## 3 small fixes",
        "- [ ] One",
        "## Notes",
      ].join("\r\n"),
    ),
  ).toEqual([
    [1, "", ["- Before any heading"]],
    [1, "Find the road", ["x Search `the map`", "x Roads that are closed"]],
    [4, "In the terminal", ["- Print the route"]],
    [4, "3 small fixes", ["- One"]],
  ])
  const absurd = slicesOf(`## 1. ${"long ".repeat(9_000)}\n${"- [ ] a\n".repeat(9_000)}`)
  expect([absurd[0]?.title.length, absurd[0]?.tasks.length]).toEqual([297, 100])

  const w = await world()
  const { task } = await planned(w)
  await approve(w, task.slug)
  const file = join(task.dir, "02-implement.md")
  const read = () => Bun.file(file).text()
  const slices = "## 1. The flag\n\nIt prints  the version.\n\n- [x] Read it\n- [ ] Print it"
  await writeFile(file, slices)
  await writeFile(join(w.cwd, "app.ts"), "export const version = '1.2.3'\n")
  // `next` says where the list stands, for an agent whose conversation was shortened.
  await noteBuilder(w.ctx, await w.load(task.slug))
  const { message, moves } = unwrap(await compass(w.ctx))
  expect(message).toEndWith(
    `1 of 2 tasks in \`docs/plans/${task.slug}/02-implement.md\` are not ticked, the first: "Print it" (1. The flag).`,
  )
  expect(moves.map(({ command }) => command)).toContain("qualitylayer done")
  // `done` runs with a task still open, says nothing of it and keeps the text.
  const reply = JSON.stringify(unwrap(await doneCmd(w.ctx, [])))
  expect(reply).not.toMatch(/slice|02-implement|Print it/i)
  const first = await read()
  expect(first.startsWith(`${slices}\n\n<!-- QualityLayer`)).toBe(true)
  // The files are the Code tab's.
  expect(first).not.toContain("app.ts")
  // The agent goes on in the file, also below QualityLayer's part.
  const later = `${first.replace("- [ ] Print it", "- [x] Print it")}\n## 2. The help\n- [ ] Name it\n`
  await writeFile(file, later)
  await writeStepFiles(w.ctx, await w.load(task.slug))
  const second = await read()
  expect(second.match(/<!-- QualityLayer/g)).toHaveLength(1)
  expect(second.indexOf("## 2. The help")).toBeLessThan(second.indexOf("<!-- QualityLayer"))
  await writeStepFiles(w.ctx, await w.load(task.slug))
  expect(await read()).toBe(second)
  const kept = [
    [1, "The flag", ["x Read it", "x Print it"]],
    [2, "The help", ["- Name it"]],
  ]
  expect(short(second)).toEqual(kept)
  // A build of 16.0 kept its tasks in the agents' file.
  const fixture = join(import.meta.dir, "../fixtures/standard-16/task/agents/02-implement.md")
  await writeFile(file, "## Slices\n\n<!-- ql:slices live -->\n| 1 |\n<!-- /ql:slices -->\n")
  await Bun.write(join(task.dir, "agents/02-implement.md"), Bun.file(fixture))
  const page = (await stepPages(w.ctx, await w.load(task.slug)))[1]
  expect(page?.slices?.map(({ n, title, tasks }) => [n, title, tasks[0]?.title])).toEqual([
    [1, "The binary prints its version", "Embed the version at build time"],
    [2, "The help text lists the flag", "Document the flag"],
  ])
})

test("a slice ready on its own has its files and time; two ready at once have none", async () => {
  const w = await world()
  const { task } = await planned(w)
  await approve(w, task.slug)
  const list = (ticks: string) =>
    [...ticks].map((tick, at) => `## ${at + 1}. Slice ${at + 1}\n- [${tick}] Do it\n`).join("\n")
  let now = Date.now()
  w.ctx.clock.now = () => now
  /** The agent wrote these files and ticked so far, `minutes` after the last look. */
  const after = async (minutes: number, ticks: string, files: Record<string, string> = {}) => {
    now += minutes * 60_000
    for (const [name, text] of Object.entries(files)) await writeFile(join(w.cwd, name), text)
    await writeFile(join(task.dir, "02-implement.md"), list(ticks))
    // New or further slices are the sign that a build goes on, however the agent writes its files.
    expect(await noteSlices(w.ctx, await w.load(task.slug))).toBe(true)
    expect(await noteSlices(w.ctx, await w.load(task.slug))).toBe(false)
  }
  const took = async () =>
    (await stepPages(w.ctx, await w.load(task.slug)))[1]?.slices?.map(({ files, ms }) => [
      files,
      ms === undefined ? ms : ms / 60_000,
    ])
  await after(0, "    ")
  await after(3, "x   ", { "one.ts": "1", "both.ts": "1" })
  await after(5, "xx  ", { "two.ts": "2", "both.ts": "2" })
  const first = [
    [["both.ts", "one.ts"], 3],
    [["both.ts", "two.ts"], 5],
  ]
  const none = [undefined, undefined]
  expect(await took()).toEqual([...first, none, none])
  // Codex names its session to its commands by a variable and to its hooks in the payload alone.
  const hooked = asHookSession(w.ctx, { session_id: "thread-1", turn_id: "1" })
  await noteBuilder(hooked as typeof w.ctx, await w.load(task.slug))
  expect(await readEvents(w.ctx, task)).toContainEqual(
    expect.objectContaining({ event: "implement_started", agent: "codex" }),
  )
  await after(4, "xxxx", { "three.ts": "3" })
  expect(await took()).toEqual([...first, none, none])
})
