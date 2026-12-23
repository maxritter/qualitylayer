// The 21 December 2026 Verify run, with the built binary in a real repository and a temp home: a
// round fails, the fix lands, a recheck fails again, the next fix lands, and the recheck after it
// follows the last counted round even when that count left the runtime folder behind. Every judge
// records through `verdict` and `verdict finish`; the last one re-records its review pass,
// validates, and the checkout moves under its finished recheck before `verify judge` reads it.

import { afterEach, beforeAll, expect, test } from "bun:test"
import { readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { runtimeDir } from "../helpers/buildSuite.ts"
import { CHECK_COMMANDS } from "../helpers/scriptedAgent.ts"
import { ensureBuilt, type TmpRepo } from "../helpers/tmpRepo.ts"
import { ladder } from "../helpers/walkedRepo.ts"

let repo: TmpRepo
beforeAll(ensureBuilt)
afterEach(async () => {
  await repo?.cleanup()
})

const walk = ladder({ rungs: ["verify"] })

type Reply = Record<string, unknown>

/** `verify <verb>`, running `check all` first when the reply asks for it. */
async function verify(verb: string, slug: string): Promise<Reply> {
  let reply = (await repo.run(["verify", verb, "--task", slug])).json
  if (CHECK_COMMANDS.includes(String(reply.command))) {
    await repo.run(["check", "all", "--task", slug])
    reply = (await repo.run(["verify", verb, "--task", slug])).json
  }
  return reply
}

/** A commit of the build session's fix, or another session's unrelated commit. */
async function commit(name: string, text: string): Promise<void> {
  await Bun.write(join(repo.repo, name), text)
  await repo.git(["add", name])
  await repo.git(["commit", "--quiet", "-m", `commit ${name}`])
}

/**
 * A judge's round through the CLI: each `[item, verdict, words]` with the round's evidence on a
 * step's pass, then `verdict finish` and `progress done`. Returns what finish said.
 */
async function judgeRound(slug: string, assigned: Reply, lines: string[][]): Promise<Reply> {
  const id = String(assigned.assignment)
  const proof = `evidence/it${String(assigned.iteration)}-runtime.txt`
  await Bun.write(join(String(assigned.evidence), "..", proof), "app --version → 1.4.0\n")
  for (const [item, verdict, words] of lines) {
    const cite = item?.startsWith("acceptance") && verdict === "pass" ? ["--evidence", proof] : []
    const said = (
      await repo.run([
        "verdict",
        id,
        String(item),
        String(verdict),
        String(words),
        ...cite,
        "--task",
        slug,
      ])
    ).json
    expect(said.ok, JSON.stringify(said)).toBe(true)
  }
  const finished = (await repo.run(["verdict", "finish", id, "--task", slug])).json
  await repo.run(["progress", "done", "--agent", String((assigned.helper as { id: string }).id)])
  return finished
}

/** Round 1 and its rechecks: A2 fails each time until the last fix. */
const A2_FAILS = [
  ["acceptance A2", "fail", "the unknown flag exits 0"],
  ["review", "pass", "Nothing else found; docs: no doc impact"],
]

test("a recheck follows the last counted round, and the moved checkout does not turn it into a full round", async () => {
  const walked = await walk.at("verify")
  repo = walked.repo
  const slug = walked.trace.taskSlug
  const runtime = await runtimeDir(repo, slug)
  const receipt = join(runtime, "verification.json")
  const events = join(runtime, "events.ndjson")

  // Round 1 fails on A2.
  const first = await verify("judge", slug)
  expect(first.iteration).toBe(1)
  const one = await judgeRound(slug, first, [
    ["acceptance A1", "pass", "prints the version and exits 0"],
    ...A2_FAILS,
  ])
  expect(one).toMatchObject({ result: "fail", errors: [] })
  expect((await verify("judge", slug)).mode).toBe("fixing")

  // The fix, then the recheck: round 2 follows round 1, records A2 alone, and fails again.
  await repo.run(["verify", "fix", "--task", slug])
  await commit("src/fix-1.ts", "export const fixed = 1\n")
  const second = await verify("recheck", slug)
  expect(second.iteration).toBe(2)
  expect(JSON.parse(await readFile(receipt, "utf8")).after.iteration).toBe(1)
  expect(await judgeRound(slug, second, A2_FAILS)).toMatchObject({ result: "fail", errors: [] })
  expect((await verify("judge", slug)).mode).toBe("fixing")

  // The 21 December state: the Plan counts round 2; the runtime folder kept no result of it.
  const {
    result: _r,
    proof: _p,
    counted: _c,
    ...uncounted
  } = JSON.parse(await readFile(receipt, "utf8")) as Reply
  expect(uncounted.iteration).toBe(2)
  await writeFile(receipt, `${JSON.stringify(uncounted)}\n`)
  const lines = (await readFile(events, "utf8")).split("\n")
  await writeFile(
    events,
    lines
      .filter((line) => !/"(verify_result|round_started)".*"(iteration|n)":2\b/.test(line))
      .join("\n"),
  )

  // The next fix, and the recheck after it follows round 2, carrying round 1's A1.
  await commit("src/fix-2.ts", "export const fixed = 2\n")
  const third = await verify("recheck", slug)
  expect(third.iteration).toBe(3)
  expect(JSON.parse(await readFile(receipt, "utf8")).after.iteration).toBe(2)
  const brief = await readFile(String((third.helper as { brief_file: string }).brief_file), "utf8")
  expect(brief).toContain("The **Independent review** ruled on iteration 2")
  expect(brief).toMatch(/- `acceptance A2` — it did not pass in iteration 2/)
  expect(brief).toMatch(/Carried by QualityLayer[^\n]*A1 \(iteration 1\)/)

  // Its judge passes A2, records the review pass twice, and finishes: one review line, and
  // `validate` reads the round as the recheck it is.
  const finished = await judgeRound(slug, third, [
    ["acceptance A2", "pass", "the unknown flag exits 1"],
    ["review", "pass", "The fix holds up; docs: no doc impact"],
    ["review", "pass", "The fix holds up, read again; docs: no doc impact"],
  ])
  expect(finished).toMatchObject({ result: "pass", errors: [] })
  const record = await readFile(String(third.record_in), "utf8")
  const from = record.indexOf("### Iteration 3")
  const block = record.slice(from, record.indexOf("**Result:**", from))
  expect(block.match(/- \[PASS\] review:/g)).toHaveLength(1)
  expect(block).toContain("read again")
  const validated = (await repo.run(["validate", "agents/03-verify.md", "--task", slug])).json
  expect(validated.ok, JSON.stringify(validated)).toBe(true)

  // Another session's commit moves the checkout before `verify judge` reads the verdicts: they are
  // read and counted on the code as it is, and the review turns to the person.
  await commit("docs/elsewhere.md", "another session's work\n")
  await repo.run(["check", "all", "--task", slug])
  const read = await verify("judge", slug)
  expect(read.assignment, JSON.stringify(read).slice(0, 600)).toBeUndefined()
  expect((await repo.run(["next", "--task", slug])).json.mode).toBe("yours")
  const results = (await readFile(events, "utf8"))
    .split("\n")
    .filter((line) => line.includes('"verify_result"'))
  expect(results.at(-1)).toContain('"iteration":3')
  expect(results.at(-1)).toContain('"passed":true')
}, 300_000)
