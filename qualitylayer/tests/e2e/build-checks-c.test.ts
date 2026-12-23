// The second session: from `/ql implement <task>` to `shipped`, in the terminal, from any checkout
// of the repository. No test pushes or calls `gh` for real.
// The suite is split across build*.test.ts files so the runner can run the parts side by side;
// their shared helpers are in tests/helpers/buildSuite.ts.

import { afterEach, beforeAll, describe, expect, test } from "bun:test"
import { join } from "node:path"
import { realCtx } from "../../src/ctx.ts"
import { listProjects, taskDetail } from "../../src/server/api.ts"
import { helperBrief } from "../helpers/brief.ts"
import { runtimeDir } from "../helpers/buildSuite.ts"
import { fillVerify, taskFolder } from "../helpers/scriptedAgent.ts"
import { TASK_PLAN_AGENTS } from "../helpers/taskDocs.ts"
import { ensureBuilt, type TmpRepo } from "../helpers/tmpRepo.ts"
import { carryOn, ladder } from "../helpers/walkedRepo.ts"

beforeAll(async () => {
  await ensureBuilt()
})

// One scripted walk to shipped for the tests that read a finished build or start from Review's
// stop; each works on a copy of its own.
const walk = ladder({ rungs: ["plan", "final", "shipped"] })

let repo: TmpRepo
afterEach(() => repo.cleanup())

/** The task as the scripted agent left it at `rung`, in a repository of this test's own. */
async function at(rung: "final" | "shipped") {
  const walked = await walk.at(rung)
  repo = walked.repo
  return walked.trace
}

describe("build: checks, the judge and the build log", () => {
  test("the Verify reply after the session's fix round for a failed project check asks for `verify --json` and names the home once before `check all`", async () => {
    // The first judge fails, the session's fix round changes the approved src/main.ts, which turns the
    // project check red; the build ends with `verify judge`, which hands out the judgement in Verify.
    // The Plan is this test's own, so the shared walk is taken as far as the stop where it is asked for.
    const planning = await walk.at("plan")
    repo = planning.repo
    const trace = await carryOn(repo, planning.trace, {
      build: true,
      verify: [false, true],
      afterBuild: ["verify", "judge"],
      maxSteps: 70,
      planAgents: TASK_PLAN_AGENTS.replace(
        "**Project checks:** `bun test`",
        "**Project checks:** `sh -c '! grep -q \"built 2\" src/main.ts'`",
      ),
    })
    const replies = trace.steps.map((step) => step.result.json)
    const checked = replies.filter(
      (json, i) =>
        json.phase === "verify" &&
        json.command === "qualitylayer verify --json" &&
        replies.slice(0, i).some((earlier) => Array.isArray(earlier.gaps)),
    )
    expect(checked.length).toBeGreaterThan(0)
    for (const json of replies) {
      const text = String(json.instructions)
      expect(text).not.toMatch(/QUALITYLAYER_HOME=\S+ QUALITYLAYER_HOME=/)
      for (const [command] of text.matchAll(
        /(?:QUALITYLAYER_HOME='[^']+' )?qualitylayer check all/g,
      ))
        expect(command).toMatch(/^QUALITYLAYER_HOME='[^']+' qualitylayer check all$/)
    }
  }, 180_000)

  test("the judge's brief says the helper never runs next", async () => {
    const trace = await at("shipped")
    const briefs = trace.steps.flatMap(
      (s) =>
        (s.result.json.helpers ?? (s.result.json.helper ? [s.result.json.helper] : [])) as {
          role: string
          brief_file: string
        }[],
    )
    const roles = new Set(briefs.map((helper) => helper.role))
    expect(roles).toContain("judge")
    for (const helper of briefs.filter((h) => h.role === "judge"))
      expect(await helperBrief(helper)).toContain("never run `qualitylayer next`")
  })

  test("build progress remains in its document and replies omit the retired native task checklist", async () => {
    const trace = await at("shipped")
    const implement = trace.steps.find((s) => s.result.json.phase === "implement")
    expect(implement).toBeDefined()
    const outline = await Bun.file(
      join(taskFolder(repo.repo, trace.taskSlug), "agents/02-implement.md"),
    ).text()
    for (const title of [
      "T1 Embed the version at build time",
      "T2 Print it on --version",
      "T3 Document the flag",
    ])
      expect(outline).toContain(`- [x] ${title}`)
    for (const step of trace.steps) {
      expect(step.result.json.steps).toBeUndefined()
      expect(step.result.json.task_steps).toBeUndefined()
    }
    expect(trace.final.json.done).toBe(true)
  })

  test("the App's view of a shipped build reads the slices from the real build", async () => {
    const trace = await at("shipped")
    expect(trace.final.json.done).toBe(true)
    const ctx = realCtx({ cwd: repo.repo, env: repo.env })
    const project = (await listProjects(ctx))[0]
    if (!project) throw new Error("no project")
    const detail = await taskDetail(ctx, `${project.id}~${trace.taskSlug}`)
    expect(
      detail.ok &&
        detail.data.slices.map((slice) => [slice.n, slice.tasks.every((task) => task.checked)]),
    ).toEqual([
      [1, true],
      [2, true],
    ])
    const timeline = detail.ok ? detail.data.timeline : null
    expect(timeline?.slices[0]?.tasks[1]?.proof).toBe("bun test tests/cli.test.ts")
    // No commit carries the Plan since 12.9 (098a48754): records are committed by the person's choice.
    expect(timeline?.plan.commit).toBeNull()
  })

  test("the review keeps an open teammate thread visible without locking the final decision", async () => {
    const trace = await at("final")
    const { toWire } = await import("../../src/core/review/threads.ts")
    const runtime = await runtimeDir(repo, trace.taskSlug)
    const thread = {
      t: "thread",
      thread: "tone",
      anchor: { kind: "doneMeans", id: "1" },
      text: "Does --version work from a subdirectory?",
      id: "e1",
      by: "Ben Ortiz",
      at: 1_001,
      src: "team",
    } as Parameters<typeof toWire>[0]
    await Bun.write(
      join(runtime, "team-comments.json"),
      JSON.stringify([
        {
          id: "team-1",
          remote_id: "1",
          author: "Ben Ortiz",
          source: "team",
          created: 1_001,
          ...toWire(thread),
        },
      ]),
    )
    await fillVerify(trace.final.json)
    expect((await repo.run(["gate", "open", "final"])).json.ok).toBe(true)
    const ctx = realCtx({ cwd: repo.repo, env: repo.env })
    const listed = (await listProjects(ctx))[0]
    if (!listed) throw new Error("no project")
    const detail = await taskDetail(ctx, `${listed.id}~${trace.taskSlug}`)
    expect(detail.ok).toBe(true)
    if (!detail.ok) throw new Error(detail.error.message)
    expect(detail.data.gate?.locked).toBeNull()
    expect(detail.data.gate?.decision).toBe("pending")
    expect(detail.data.review?.threads).toContainEqual(
      expect.objectContaining({
        id: "tone",
        by: "Ben Ortiz",
        state: "open",
        messages: expect.arrayContaining([
          expect.objectContaining({ text: "Does --version work from a subdirectory?" }),
        ]),
      }),
    )
    expect(detail.data.review?.reviewers).toContainEqual(
      expect.objectContaining({ name: "Ben Ortiz", role: "team", state: "commented" }),
    )
  })
})
