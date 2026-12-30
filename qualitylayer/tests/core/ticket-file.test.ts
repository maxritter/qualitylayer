// The ticket a task starts from, read by stand-ins that answer as the person's gh and glab do.

import { afterAll, expect, test } from "bun:test"
import { mkdir } from "node:fs/promises"
import { delimiter, join } from "node:path"
import { doneCmd } from "../../src/cli/commands/done.ts"
import { startTaskCmd } from "../../src/cli/commands/task-start.ts"
import { writeConfig } from "../../src/core/config.ts"
import { ticketSection } from "../../src/core/integrations/ticket-file.ts"
import { readTicket } from "../../src/core/integrations/tickets.ts"
import { briefFor, secondRoundBrief } from "../../src/core/review/cross-brief.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"
import { approve, cleanWorlds, unwrap, world } from "../helpers/stopWorld.ts"
import { replaceBody, TASK_PLAN } from "../helpers/taskDocs.ts"

afterAll(cleanWorlds)

const PLAN = TASK_PLAN.replace("`bun test`", "`true`")
const LINK = "https://github.com/acme/web/issues/7"

test("every reviewer gets the ticket as this stage read it, and a failed read keeps the last copy", async () => {
  const w = await world()
  await writeConfig(w.ctx, { independentReview: { enabled: true, mode: "always" } })
  const bin = join(w.root, "bin")
  await mkdir(bin)
  const said = join(w.root, "said.json")
  const comment = (body: string) => ({ author: { login: "klee" }, body })
  const issue = (...comments: string[]) =>
    Bun.write(
      said,
      JSON.stringify({
        number: 7,
        title: "Version flag",
        body: "It prints the version.",
        url: LINK,
        labels: [],
        comments: comments.map(comment),
      }),
    )
  const calls = join(w.root, "calls")
  await Bun.write(calls, "")
  fakeExecutable(
    bin,
    "gh",
    `const fs = require("node:fs")
if (process.argv[2] !== "issue") process.exit(1)
fs.appendFileSync(${JSON.stringify(calls)}, "x")
const said = fs.readFileSync(${JSON.stringify(said)}, "utf8")
if (said === "") { console.error("gh: API rate limit exceeded (HTTP 403)"); process.exit(1) }
console.log(said)`,
  )
  fakeExecutable(
    bin,
    "glab",
    `if (!process.argv.includes("--comments")) process.exit(1)
console.log(JSON.stringify({ title: "T", description: "D", labels: [], Notes: [
  { system: true, body: "closed", author: { username: "bot" } },
  { system: false, internal: true, body: "The customer is Acme", author: { username: "ana" } },
  { system: false, confidential: true, body: "Not public", author: { username: "ana" } },
  { system: false, body: "Also here", author: { username: "ana" } }] }))`,
  )
  const get = w.ctx.env.get
  const path = [bin, process.env.PATH].join(delimiter)
  w.ctx.env.get = (name) => (name === "PATH" ? path : get(name))
  const reads = async () => (await Bun.file(calls).text()).length

  const gitlab = unwrap(await readTicket(w.ctx, "https://gitlab.com/acme/web/-/issues/3"))
  expect(gitlab.comments).toEqual([{ author: "ana", body: "Also here" }])

  await issue("Short is fine")
  const args = ["--from", LINK, "--factory", "ql/standard", "--app"]
  const { task: slug } = unwrap(await startTaskCmd(w.ctx, args)) as { task: string }
  const task = await w.load(slug)
  const file = join(task.dir, "records/ticket.md")
  const plan = join(task.dir, "01-plan.md")
  expect(await Bun.file(file).text()).toContain("> klee: Short is fine")
  expect(await Bun.file(plan).text()).not.toContain("It prints the version.")
  // A private ticket stays out of Git, also of a `git add -A`.
  const ignored = Bun.spawnSync(["git", "check-ignore", file], { cwd: w.repo.root })
  expect(ignored.exitCode).toBe(0)
  await Bun.write(plan, replaceBody(await Bun.file(plan).text(), PLAN))
  expect(await briefFor(w.ctx, task, "plan")).toContain(file)
  expect(await secondRoundBrief(w.ctx, task, "")).toContain(file)
  expect(await reads()).toBe(1)

  // The build is another stage: what was said since is in the file its reviewers get.
  await issue("Short is fine", "Print the commit too")
  await approve(w, slug)
  await Bun.write(join(w.cwd, "app.ts"), "export const one = 2\n")
  const { start: judges } = unwrap(await doneCmd(w.ctx, [])) as { start: { brief_file: string }[] }
  expect(await Bun.file(judges[0]?.brief_file ?? "").text()).toContain(file)
  expect(await Bun.file(file).text()).toContain("> klee: Print the commit too")

  await Bun.write(said, "")
  await Bun.write(join(task.runtimeDir, "ticket-asked"), "an earlier stage")
  expect(await ticketSection(w.ctx, await w.load(slug))).toContain(file)
  expect(await Bun.file(file).text()).toContain("> klee: Print the commit too")
})
