// A need of the build: recorded without stopping anything, set by the person (never with a key in
// the note), checked by the agent, resolved or reopened; `need wait` blocks in slices with a
// heartbeat and hands the person's note over once.

import { describe, expect, test } from "bun:test"
import { needCmd } from "../../src/cli/commands/need.ts"
import {
  KEY_REFUSED,
  looksLikeKey,
  markReopened,
  markResolved,
  markSet,
  neededTasks,
  needThenDo,
  readNeeds,
  recordNeed,
  takeSetNeeds,
} from "../../src/core/need/need.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { createTask } from "../../src/core/task/store.ts"
import { memCtx } from "../helpers/memCtx.ts"

// A task in Verify whose judgement passed: the review is the person's, so a need is theirs to set.
const task = {
  runtimeDir: "/home/test/.qualitylayer/projects/p/tasks/t",
  repoRoot: "/repo",
  stage: "verify" as const,
}
const WORDS =
  "A Stripe test key for slice 4. Slice 4 charges a test card in Stripe's test mode; Codex has no Stripe account and cannot make one."

function setup(ignored = true) {
  const mem = memCtx({
    gitRun: (args) =>
      args[0] === "check-ignore" ? { code: ignored ? 0 : 1, stdout: "", stderr: "" } : undefined,
  })
  mem.fs.files.set(
    `${task.runtimeDir}/events.ndjson`,
    `${JSON.stringify({ ts: 1, event: "verify_result", passed: true, iteration: 1 })}\n`,
  )
  return mem
}

describe("need", () => {
  test("a distinct active need for the same card is refused without losing the first need", async () => {
    const { ctx } = setup()
    const first = await recordNeed(ctx, task, {
      words: "A Pi login. Pi cannot authenticate.",
      for: "T25",
      kind: "login",
    })
    expect(first.ok).toBe(true)
    const before = await ctx.fs.readFile(`${task.runtimeDir}/needs.json`)
    const second = await recordNeed(ctx, task, {
      words: "OpenCode quota. The account has reached its usage limit.",
      for: "T25",
      kind: "service",
    })
    expect(second.ok).toBe(false)
    expect(!second.ok && second.error.message).toContain("A Pi login")
    expect(!second.ok && second.error.message).toContain("need resolved T25")
    expect(await ctx.fs.readFile(`${task.runtimeDir}/needs.json`)).toBe(before)
  })

  test("set need identity cannot change, while its explanation and steps can be updated", async () => {
    const { ctx } = setup()
    const input = {
      words: "A Pi login. Pi cannot authenticate.",
      for: "T25",
      kind: "login",
      check: "pi-auth.json",
    }
    await recordNeed(ctx, task, input)
    await markSet(ctx, task, "T25", "Signed in with the work account")
    await takeSetNeeds(ctx, task)
    const before = await ctx.fs.readFile(`${task.runtimeDir}/needs.json`)
    expect((await recordNeed(ctx, task, input)).ok).toBe(true)
    expect(await ctx.fs.readFile(`${task.runtimeDir}/needs.json`)).toBe(before)
    for (const changed of [
      { words: "An OpenCode login. OpenCode cannot authenticate." },
      { kind: "service" },
      { check: "other-auth.json" },
    ]) {
      const refused = await recordNeed(ctx, task, { ...input, ...changed })
      expect(refused.ok).toBe(false)
      expect(await ctx.fs.readFile(`${task.runtimeDir}/needs.json`)).toBe(before)
    }
    const updated = await recordNeed(ctx, task, {
      ...input,
      words: "A Pi login. The agent still needs access in its own terminal.",
      steps: ["Sign in to Pi in the work terminal."],
    })
    const original = JSON.parse(before).needs[0]
    expect(updated.ok && updated.data).toMatchObject({
      state: "set",
      set: original.set,
      opened: original.opened,
      told: true,
      why: "The agent still needs access in its own terminal.",
    })
    expect(updated.ok && updated.data.steps[0]).toBe("Sign in to Pi in the work terminal.")
    expect(await readNeeds(ctx, task)).toHaveLength(1)
  })

  test("resolved history stays intact when a new need is recorded and explicitly reopened", async () => {
    const { ctx } = setup()
    await recordNeed(ctx, task, { words: "A Pi login", for: "T25", kind: "login" })
    await markResolved(ctx, task, "T25")
    const history = (await readNeeds(ctx, task))[0]
    const next = await recordNeed(ctx, task, {
      words: "OpenCode quota",
      for: "T25",
      kind: "service",
    })
    expect(next.ok).toBe(true)
    expect(await readNeeds(ctx, task)).toHaveLength(2)
    expect((await readNeeds(ctx, task))[0]).toEqual(history)
    await markResolved(ctx, task, "T25")
    const reopened = await markReopened(ctx, task, "T25", "The quota is still exhausted")
    expect(reopened.ok && reopened.data).toMatchObject({
      what: "OpenCode quota",
      state: "open",
      set: null,
    })
    expect((await readNeeds(ctx, task))[0]).toEqual(history)
    const refused = await recordNeed(ctx, task, { words: "A Pi login", for: "T25", kind: "login" })
    expect(refused.ok).toBe(false)
  })

  test("the source CLI reports a collision instead of Recorded and list retains the original need", async () => {
    const { ctx } = setup()
    const repo = await resolveRepo(ctx)
    if (!repo.ok) throw new Error(repo.error.message)
    await createTask(ctx, repo.data, "Need collision")
    const first = await needCmd(ctx, [
      "A Pi login. Pi cannot authenticate.",
      "--for",
      "T25",
      "--kind",
      "login",
    ])
    expect(first.ok).toBe(true)
    const second = await needCmd(ctx, [
      "OpenCode quota. The account has reached its usage limit.",
      "--for",
      "T25",
      "--kind",
      "service",
    ])
    expect(second.ok).toBe(false)
    expect(!second.ok && second.error.code).toBe("bad_args")
    const listed = await needCmd(ctx, ["list"])
    expect(listed.ok && listed.data).toMatchObject({
      needs: [{ for: "T25", kind: "login", what: "A Pi login" }],
    })
  })

  test("recorded: what, why, the place for the secret and two steps at most", async () => {
    const { ctx } = setup()
    const recorded = await recordNeed(ctx, task, {
      words: WORDS,
      for: "t14",
      check: "STRIPE_TEST_SECRET_KEY",
      steps: [
        "In Stripe's dashboard, switch to test mode and copy Developers › API keys › Secret key.",
      ],
    })
    expect(recorded.ok).toBe(true)
    const need = recorded.ok ? recorded.data : null
    expect(need).toMatchObject({
      for: "T14",
      what: "A Stripe test key for slice 4",
      kind: "secret",
      place: ".env.local",
      ignored: true,
      state: "open",
    })
    expect(need?.why).toContain("Codex has no Stripe account")
    expect(need?.steps).toEqual([
      "In Stripe's dashboard, switch to test mode and copy Developers › API keys › Secret key.",
      "Add it to `.env.local` in this worktree as `STRIPE_TEST_SECRET_KEY=…`. Git ignores that file.",
    ])
    expect(neededTasks(await readNeeds(ctx, task))).toEqual(new Set(["T14"]))
  })

  test("the project's own place for secrets wins over .env.local", async () => {
    const { ctx, fs } = setup(false)
    await fs.writeFile("/repo/.envrc", "export A=1\n")
    const recorded = await recordNeed(ctx, task, { words: WORDS, for: "T2", check: "A" })
    expect(recorded.ok && recorded.data.place).toBe(".envrc")
    expect(recorded.ok && recorded.data.steps.at(-1)).not.toContain("Git ignores")
  })

  test("a note that looks like a key is refused, and so is a need that carries one", async () => {
    const { ctx } = setup()
    await recordNeed(ctx, task, { words: WORDS, for: "T14", check: "STRIPE_TEST_SECRET_KEY" })
    for (const key of [
      "sk_test_51HqLyjGswQhJ2u4fakefakefake",
      "ghp_abcdefghijklmnopqrstuvwxyz0123456789",
      "xoxb-1234567890-abcdefghij",
      "here: 8f3Kq9ZpL2mXv7RtY4wB1nC6hJ0sD5aE",
    ]) {
      expect(looksLikeKey(key)).toBe(true)
      const refused = await markSet(ctx, task, "T14", key)
      expect(refused.ok).toBe(false)
      expect(!refused.ok && refused.error.message).toBe(KEY_REFUSED)
    }
    for (const note of [
      "In .env.local, the test-mode key of the qualitylayer-dev account",
      "see https://dashboard.stripe.com/test/apikeys",
      "STRIPE_TEST_SECRET_KEY in .env.local",
    ])
      expect(looksLikeKey(note)).toBe(false)
    const carried = await recordNeed(ctx, task, {
      words: `Use sk_live_${"a1".repeat(12)}`,
      for: "T3",
    })
    expect(carried.ok).toBe(false)
  })

  test("set, then told once; reopened with why; resolved", async () => {
    const { ctx } = setup()
    await recordNeed(ctx, task, { words: WORDS, for: "T14", check: "STRIPE_TEST_SECRET_KEY" })
    const set = await markSet(ctx, task, "T14", "In .env.local, the test-mode key")
    expect(set.ok && set.data.state).toBe("set")
    const told = await takeSetNeeds(ctx, task)
    expect(told.map((n) => n.for)).toEqual(["T14"])
    expect(await takeSetNeeds(ctx, task)).toEqual([])
    expect(needThenDo(told[0] as (typeof told)[number])).toContain(
      "Check that STRIPE_TEST_SECRET_KEY exists without printing its value",
    )
    const back = await markReopened(ctx, task, "T14", "STRIPE_TEST_SECRET_KEY is not in .env.local")
    expect(back.ok && back.data).toMatchObject({ state: "open", set: null })
    expect(back.ok && back.data.reopened?.why).toBe("STRIPE_TEST_SECRET_KEY is not in .env.local")
    const done = await markResolved(ctx, task, "T14")
    expect(done.ok && done.data.state).toBe("resolved")
    expect(neededTasks(await readNeeds(ctx, task)).size).toBe(0)
  })
})
