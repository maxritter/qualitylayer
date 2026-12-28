// Verify's Security review on a change that crosses a trust boundary: it runs first and alone, a
// severe finding is fixed and read again, and then the project checks and the reviewer follow. On a
// task without a trust boundary there is no Security review at all.

import { afterEach, beforeAll, describe, expect, test } from "bun:test"
import { join } from "node:path"
import { appendToSection } from "../../src/core/docs/build-log.ts"
import { recordEdits } from "../../src/core/git/session-edits.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { realCtx } from "../../src/ctx.ts"
import { helperBrief } from "../helpers/brief.ts"
import { fixtureOutputPath, SECURITY_SEVERE } from "../helpers/scriptedAgent.ts"
import { ensureBuilt, type TmpRepo } from "../helpers/tmpRepo.ts"
import { ladder } from "../helpers/walkedRepo.ts"

beforeAll(async () => {
  await ensureBuilt()
})

// The scripted walk the Security tests start from, paid for once and restored as a copy: a task
// whose Plan switched the security review on.
const secure = ladder({ options: { overrides: ["+security"] }, rungs: ["implement"] })

let repo: TmpRepo
afterEach(() => repo?.cleanup())

/** What a verify reply asks of the agent, in a word. */
const turn = (json: Record<string, unknown>): string => {
  if (Array.isArray(json.quality_step))
    return String(json.record_as).includes("re-check")
      ? "recheck"
      : (json.quality_step as string[]).join("+")
  if (json.quality_step === "fix") return "fix"
  return typeof json.assignment === "string" ? "judge" : "checks"
}

/** A helper's block, appended under `## Security` as the helper writes it. */
const role = (data: Record<string, unknown>, wanted: string) =>
  ((data.helpers ?? (data.helper ? [data.helper] : [])) as { id: string; role: string }[]).filter(
    (helper) => helper.role === wanted,
  )

async function record(
  path: string,
  block: string,
  completed: { id: string }[] = [],
): Promise<void> {
  await Bun.write(path, appendToSection(await Bun.file(path).text(), "Security", block))
  for (const id of new Set(completed.map((helper) => helper.id)))
    expect((await repo.run(["progress", "done", "--agent", id])).json.ok).toBe(true)
}

/** The task in Verify with the Security review handed out, not yet recorded. */
async function atTheReview() {
  const walked = await secure.derive("security-step", "implement", {
    build: true,
    stopAt: "quality",
  })
  repo = walked.repo
  const trace = walked.trace
  expect(trace.final.json.quality_step).toBeDefined()
  return { trace, path: fixtureOutputPath(repo, trace.final.json.record_in, "quality record_in") }
}

/** The findings to check again, handed over as quoted data. */
const YOUR_FINDINGS =
  /## Your findings[^\n]*\n\nQuoted:[^\n]*\n<qualitylayer-found-[a-f0-9]{16}>\n- S1/

describe("build: the Security review and its re-check", () => {
  test("a severe finding is fixed, then the fixed finding alone is checked again", async () => {
    const { trace, path } = await atTheReview()
    await record(path, SECURITY_SEVERE, role(trace.final.json, "security"))
    const fix = await repo.run(["brief", "verify"])
    expect(turn(fix.json)).toBe("fix")
    expect((fix.json.open_items as { id: string }[]).map((i) => i.id)).toEqual(["S1"])
    await Bun.write(path, (await Bun.file(path).text()).replace("- [ ] S1 ", "- [x] S1 "))
    const source = join(repo.repo, "src/main.ts")
    await Bun.write(source, `${await Bun.file(source).text()}\n// fixed S1\n`)
    const ctx = realCtx({ env: repo.env, cwd: repo.repo })
    const project = await resolveRepo(ctx)
    if (!project.ok) throw new Error("Missing Security-fix fixture repository")
    // The build session fixes the finding itself.
    expect(fix.json.helper).toBeUndefined()
    await recordEdits(ctx, {
      repo: project.data,
      key: "build-session",
      task: trace.taskSlug,
      cwd: repo.repo,
      paths: ["src/main.ts"],
    })
    const again = await repo.run(["brief", "verify"])
    expect(turn(again.json)).toBe("recheck")
    const brief = await helperBrief(again.json.helper)
    // Headings carry an invisible mark in a real brief: match across it.
    expect(brief).toMatch(YOUR_FINDINGS)
    expect(brief).not.toContain("S2")
    // No part of the re-check reads a Polish change: there is none.
    expect(brief).not.toContain("You read the change at commit")
  }, 180_000)
})
