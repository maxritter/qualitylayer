// Who reads a change before the person does: nobody for a small one, a fresh reviewer for a risky or big
// one, and whoever the person's settings name.

import { afterAll, expect, test } from "bun:test"
import { doneCmd } from "../../src/cli/commands/done.ts"
import { evidenceCmd } from "../../src/cli/commands/evidence.ts"
import { verdictCmd } from "../../src/cli/commands/verdict.ts"
import { writeConfig } from "../../src/core/config.ts"
import { reviewersDue } from "../../src/core/done/reviewers.ts"
import { readEvents } from "../../src/core/task/store.ts"
import { agentChat } from "../helpers/agentChat.ts"
import { approve, cleanWorlds, planned, unwrap, world } from "../helpers/stopWorld.ts"
import { TASK_PLAN } from "../helpers/taskDocs.ts"

afterAll(cleanWorlds)

const files = (count: number, path = (n: number) => `src/part-${n}.ts`) =>
  Array.from({ length: count }, (_, n) => path(n))

type Given = { plan?: string; text?: string; mode?: "off" | "auto" | "always"; words?: string[] }

async function seats(changed: string[], given: Given = {}) {
  const { plan, text = "x()\n", mode = "auto", words = [] } = given
  const w = await world()
  await writeConfig(w.ctx, { independentReview: { enabled: mode !== "off", mode } })
  const task = await approve(w, (await planned(w, plan)).task.slug)
  for (const path of changed) await Bun.write(`${w.cwd}/${path}`, text)
  return (await reviewersDue(w.ctx, { ...task, overrides: words })).seats
}

test("a small change has no reviewer; a sensitive place, a trust boundary, many files or many lines bring one", async () => {
  expect(await seats(["src/main.ts"])).toEqual([])
  expect(await seats(files(8))).toEqual([])
  expect(await seats(files(9))).toEqual(["independent"])
  // Tests, docs and lockfiles do not make a change big.
  const beside = files(12, (n) => `tests/part-${n}.test.ts`)
  expect(await seats([...beside, ...files(9, (n) => `docs/${n}.png`), "bun.lock"])).toEqual([])
  // What runs or is installed is code, wherever it stands and whatever it is called.
  const code = ["requirements.txt", "docs/requirements.txt", "native/CMakeLists.txt"]
  expect(await seats([...files(6, (n) => `docs/site/${n}.ts`), ...code])).toEqual(["independent"])
  expect(await seats(["src/main.ts"], { text: "x()\n".repeat(401) })).toEqual(["independent"])
  const both: Awaited<ReturnType<typeof seats>> = ["independent", "security"]
  expect(await seats(["src/auth/session.ts"])).toEqual(both)
  expect(await seats([".github/workflows/ci.yml"])).toEqual(both)
  for (const place of ["docs/site/api/billing/webhook.ts", "test/auth/login.ts", "spec/token.rb"])
    expect([place, await seats([place])]).toEqual([place, both])
  const plan = TASK_PLAN.replace("**Trust boundary:** none", "**Trust boundary:** a webhook")
  expect(await seats(["src/main.ts"], { plan })).toEqual(both)
})

test("the person's setting and words count over the size of a change", async () => {
  const sensitive = ["src/auth/session.ts"]
  expect(await seats(sensitive, { mode: "off" })).toEqual(["security"])
  expect(await seats(sensitive, { mode: "off", words: ["-security"] })).toEqual([])
  expect(await seats(["src/main.ts"], { mode: "always" })).toEqual(["independent"])
})

test("with helpers set to this session its own reading proves nothing and is never called fresh", async () => {
  const w = await world()
  await writeConfig(w.ctx, {
    independentReview: { enabled: true, mode: "always" },
    models: { "claude-code": { helpers: "session" } },
  })
  const plan = TASK_PLAN.replace("`bun test`", "`true`")
  const { slug, dir } = await approve(w, (await planned(w, plan)).task.slug)
  await Bun.write(`${w.cwd}/src/main.ts`, "x()\n")
  const chat = await agentChat(w.root, w.cwd, [], {
    QUALITYLAYER_HOME: w.ctx.home,
    QUALITYLAYER_TASK: slug,
  })
  const done = async () =>
    unwrap(await doneCmd(chat, [])) as {
      kind: string
      start?: { brief_file: string }[]
      missing?: { id: string }[]
    }
  const answer = async (words: string) => {
    const brief = await Bun.file((await done()).start?.[0]?.brief_file ?? "").text()
    const [, id = "", judge = ""] = / verdict (\S+) .*--judge "([^"]+)"/.exec(brief) ?? []
    await Bun.write(`${w.root}/answer.txt`, words)
    unwrap(await verdictCmd(chat, [id, "--file", `${w.root}/answer.txt`, "--judge", judge]))
  }
  await answer("1 pass: read it\n2 pass: read it\nbugs: none\n")
  expect(await done()).toMatchObject({
    kind: "missing",
    missing: [{ id: "point:1" }, { id: "point:2" }],
  })
  for (const point of ["1", "2"])
    unwrap(await evidenceCmd(chat, ["add", "--point", point, "--", "true"]))
  expect((await done()).kind).toBe("ready")
  const [result] = (await readEvents(w.ctx, await w.load(slug))).filter(
    ({ event }) => event === "verify_result",
  )
  expect(result).toMatchObject({ independent: false, judge: "the session that built it" })
  const page = await Bun.file(`${dir}/03-verify.md`).text()
  expect(page).toContain("Read by the session that built it")
  expect(page).not.toMatch(/Fresh reviewer:|passed the independent review/)
})
