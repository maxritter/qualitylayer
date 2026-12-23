import { describe, expect, test } from "bun:test"
import { verifyCmd } from "../../src/cli/commands/verify.ts"
import { emit } from "../../src/cli/output.ts"
import { writeConfig } from "../../src/core/config.ts"
import { open, record } from "../../src/core/gate/gate.ts"
import { HOOKS } from "../../src/core/install/agent-settings-hooks.ts"
import { commitBriefMarker, hasBriefBeenSeen, onceText } from "../../src/core/next-once.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { verifyModeOf } from "../../src/core/task/stages.ts"
import { appendEvent, createTask, patchReadme, readEvents } from "../../src/core/task/store.ts"
import { readVerifyMode } from "../../src/core/task/verify-mode.ts"
import { withoutIndependentJudge } from "../../src/core/verification.ts"
import { ok } from "../../src/ctx.ts"
import { memCtx } from "../helpers/memCtx.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"

describe("15.0.0-beta.2 optimizations", () => {
  test("CLI --json output is compact single-line JSON without pretty-print whitespace", () => {
    let written = ""
    const orig = process.stdout.write.bind(process.stdout)
    process.stdout.write = ((chunk: string | Uint8Array) => {
      written += typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8")
      return true
    }) as typeof process.stdout.write
    try {
      const code = emit(ok({ task: "demo", step: "plan", moves: [{ command: "ql next" }] }), true)
      expect(code).toBe(0)
    } finally {
      process.stdout.write = orig
    }
    expect(written.trim()).toBe(
      '{"ok":true,"task":"demo","step":"plan","moves":[{"command":"ql next"}]}',
    )
    expect(written.split("\n")).toHaveLength(2)
  })

  test("observational hooks are async while safety/stop/prompt hooks remain synchronous", () => {
    expect(HOOKS.activity.async).toBe(true)
    expect(HOOKS.liveFailure.async).toBe(true)
    expect(HOOKS.liveSubagentStart.async).toBe(true)
    expect(HOOKS.liveSessionStart.async).toBe(true)
    expect(HOOKS.liveSessionEnd.async).toBe(true)
    expect(HOOKS.liveNotification.async).toBe(true)
    expect(HOOKS.livePermission.async).toBe(true)
    expect(HOOKS.compactMark.async).toBe(true)
    // Blocking safety, stop, and prompt hooks stay synchronous.
    expect("async" in HOOKS.prompt).toBe(false)
    expect("async" in HOOKS.ask).toBe(false)
    expect("async" in HOOKS.approve).toBe(false)
    expect("async" in HOOKS.livePre).toBe(false)
    expect("async" in HOOKS.liveStop).toBe(false)
    expect("async" in HOOKS.liveSubagentStop).toBe(false)
  })

  test("onceText deduplicates brief calls via baseText and marks brief_seen", async () => {
    const mem = memCtx()
    const repo = await resolveRepo(mem.ctx)
    if (!repo.ok) throw new Error(repo.error.message)
    const task = await createTask(mem.ctx, repo.data, "add slugify helper", { type: "feature" })

    const baseBody = "# Implement\nBuild the approved Plan."
    const first = await onceText(
      mem.ctx,
      task,
      "implement",
      { phase: "implement", instructions: `${baseBody}\n\nExtra context.` },
      { setAlready: false, baseText: baseBody },
    )
    expect(first.brief_seen).toBeUndefined()
    await commitBriefMarker(mem.ctx, task, first)
    expect(await hasBriefBeenSeen(mem.ctx, task, "implement")).toBe(true)

    const second = await onceText(
      mem.ctx,
      task,
      "implement",
      { phase: "implement", instructions: baseBody },
      { baseText: baseBody },
    )
    expect(second.brief_seen).toBe(true)
    expect(second.instructions_once).toBe(true)
    expect(typeof second.instructions_ref).toBe("string")

    const withNewContext = await onceText(
      mem.ctx,
      task,
      "implement",
      { phase: "implement", instructions: `New dynamic note.\n\n${baseBody}` },
      { baseText: baseBody },
    )
    expect(withNewContext.brief_seen).toBeUndefined()
    expect(withNewContext.instructions).toContain("New dynamic note.")
  })

  for (const mode of ["always", "auto"] as const) {
    test(`a small deterministic pass preserves required review in ${mode} mode`, async () => {
      const repo = await tmpRepo()
      try {
        const { realCtx } = await import("../../src/ctx.ts")
        const ctx = realCtx({ cwd: repo.repo, env: { ...process.env, ...repo.env } })
        await writeConfig(ctx, { independentReview: { enabled: true, mode } })
        const bound = await resolveRepo(ctx)
        if (!bound.ok) throw new Error(bound.error.message)
        const task = await createTask(ctx, bound.data, "small input parser", { type: "feature" })
        await patchReadme(ctx, task, {
          stage: "verify",
          profile: "small",
          overrides: mode === "auto" ? ["+security"] : [],
        })
        await appendEvent(ctx, task, { event: "tasks_complete", from: "implement", to: "verify" })
        const result = await verifyCmd(ctx, ["--no-formal"])
        expect(result).toMatchObject({
          ok: true,
          data: { ok: true, next: "qualitylayer verify judge --json" },
        })
        const events = await readEvents(ctx, task)
        expect(events.some((row) => row.event === "verify_result")).toBeFalse()
        expect(verifyModeOf(events, false)).not.toBe("yours")
      } finally {
        await repo.cleanup()
      }
    })
  }

  test("profile=small deterministic verify unlocks final gate directly on green pass", async () => {
    const repo = await tmpRepo()
    try {
      const { realCtx } = await import("../../src/ctx.ts")
      const ctx = realCtx({ cwd: repo.repo, env: { ...process.env, ...repo.env } })
      const bound = await resolveRepo(ctx)
      if (!bound.ok) throw new Error(bound.error.message)
      const task = await createTask(ctx, bound.data, "small helper tweak", { type: "feature" })
      const base = (await repo.git(["rev-parse", "HEAD"])).trim()
      await patchReadme(ctx, task, { stage: "verify", profile: "small", base })
      await appendEvent(ctx, task, { event: "tasks_complete", from: "implement", to: "verify" })

      const res = await verifyCmd(ctx, ["--no-formal"])
      expect(res.ok).toBe(true)
      if (res.ok && "fast_path" in res.data) {
        expect(res.data.fast_path).toBe("small")
        expect(res.data.next).toBe("qualitylayer gate open final")
        // The checks passed, so the page tells what is true; it comes before the hand-over.
        expect(res.data).toMatchObject({ page: { file: "artifacts/page-verify.html" } })
        expect(String(res.data.note)).toMatch(
          /Draw the result page while `page` asks .* Then run qualitylayer gate/,
        )
      }
      const events = await readEvents(ctx, task)
      expect(verifyModeOf(events, false)).toBe("yours")
      // The pass stands for this change, with its reason, until the change moves.
      expect(await withoutIndependentJudge(ctx, task)).toBe("small")
      // Sent back: the same checks on the same change do not make it the person's again.
      const verifying = { ...task, stage: "verify" as const }
      expect(await open(ctx, verifying, "final")).toMatchObject({ ok: true })
      const asked = { remark: "Say it shorter" }
      expect(await record(ctx, verifying, "changes", asked)).toMatchObject({ ok: true })
      const again = await verifyCmd(ctx, ["--no-formal"])
      expect(JSON.stringify(again)).toContain("Say it shorter")
      expect(await readVerifyMode(ctx, verifying)).not.toBe("yours")
      await ctx.fs.writeFile(`${repo.repo}/later.txt`, "one more\n")
      expect(await withoutIndependentJudge(ctx, task)).toBeNull()
    } finally {
      await repo.cleanup()
    }
  })
})
