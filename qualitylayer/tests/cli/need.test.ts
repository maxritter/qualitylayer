// `qualitylayer need`: a build at Implement records what only the person can give, and nothing
// stops. Available work continues and blocked work stays unverified for Verify. If the person
// supplies it meanwhile, the agent is told to check it without printing it. The built binary
// runs against a temp repository and a temp HOME.

import { afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test"
import { join } from "node:path"
import { cachedRepo } from "../helpers/fixtureCache.ts"
import { cardsOfSlices } from "../helpers/fixtures.ts"
import { runAgent } from "../helpers/scriptedAgent.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

beforeAll(async () => {
  await ensureBuilt()
})

let repo: TmpRepo
beforeEach(async () => {
  repo = await tmpRepo()
})
afterEach(async () => {
  repo.cleanup()
})

/**
 * A build at Implement with two slices, the session building them itself one task at a time. Walked
 * once for the file and restored for every test that asks, in place of the test's own folder.
 */
let walked: Awaited<ReturnType<typeof runAgent>> | undefined
async function building() {
  repo.cleanup()
  repo = await cachedRepo("two-slice-build", async (fresh) => {
    walked = await runAgent(fresh, "add a --version flag", {
      build: true,
      stopAt: "implement",
      cards: cardsOfSlices([{}, {}]),
    })
  })
  return walked as Awaited<ReturnType<typeof runAgent>>
}

async function needsFile(): Promise<string> {
  const [path] = await Array.fromAsync(
    new Bun.Glob("projects/*/tasks/*/needs.json").scan({
      cwd: join(repo.home, ".qualitylayer"),
      absolute: true,
    }),
  )
  return path as string
}

/** What the App's "Done, it's set" leaves: the need set with the person's note. */
async function setInApp(note: string): Promise<void> {
  const path = await needsFile()
  const file = (await Bun.file(path).json()) as { needs: Record<string, unknown>[] }
  file.needs = file.needs.map((n) => ({
    ...n,
    state: "set",
    set: { at: Date.now(), note },
    told: false,
  }))
  await Bun.write(path, JSON.stringify(file))
}

const nextTask = (json: Record<string, unknown>) => (json.next_task as { id?: string } | null)?.id

describe("need", () => {
  test("the build goes on without the slice that waits, and the set reaches the agent once", async () => {
    await building()
    expect(nextTask((await repo.run(["brief", "implement", "--json"])).json)).toBe("T1")
    const recorded = await repo.run([
      "need",
      "A Stripe test key for slice 1. Slice 1 charges a test card; the agent has no Stripe account.",
      "--for",
      "T1",
      "--check",
      "STRIPE_TEST_SECRET_KEY",
      "--json",
    ])
    expect(recorded.json).toMatchObject({
      ok: true,
      need: "T1",
      state: "open",
      place: ".env.local",
      deferred_until: "verify",
    })
    expect(recorded.json.wait).toBeUndefined()
    // An open need keeps Verify from turning to the person: the reply says how it is closed.
    expect(String(recorded.json.instructions)).toContain("qualitylayer need resolved T1")

    const next = await repo.run(["brief", "implement", "--json"])
    expect(next.json.ok).toBe(true)
    // T1 waits for the person: the build goes on with T2.
    expect(nextTask(next.json)).toBe("T2")
    expect(next.json.needs_open).toEqual([
      { for: "T1", what: "A Stripe test key for slice 1", state: "open" },
    ])
    expect(next.json.deferred_until).toBe("verify")

    // Set in the App while the agent builds on: its next call carries it once.
    await setInApp("In .env.local, the test-mode key of the dev account")
    const first = await repo.run(["progress", "--for", "T2", "writing the test", "--json"])
    expect(first.json.needs_set).toEqual([
      {
        for: "T1",
        note: "In .env.local, the test-mode key of the dev account",
        check: "STRIPE_TEST_SECRET_KEY",
      },
    ])
    const after = await repo.run(["progress", "--for", "T2", "still writing", "--json"])
    expect(after.json.needs_set).toBeUndefined()

    const reopened = await repo.run([
      "need",
      "reopen",
      "T1",
      "STRIPE_TEST_SECRET_KEY is not in .env.local",
      "--json",
    ])
    expect(reopened.json).toMatchObject({ ok: true, state: "open" })
    // Set again in the App while the agent builds on: its next call carries it.
    await setInApp("now in .env.local")
    const told = await repo.run(["progress", "--for", "T2", "the test passes", "--json"])
    expect(told.json.needs_set).toEqual([
      { for: "T1", note: "now in .env.local", check: "STRIPE_TEST_SECRET_KEY" },
    ])

    const resolved = await repo.run(["need", "resolved", "T1", "--json"])
    expect(resolved.json).toMatchObject({ ok: true, state: "resolved" })
    const list = await repo.run(["need", "list", "--json"])
    expect((list.json.needs as { state: string }[])[0]?.state).toBe("resolved")
    expect(nextTask((await repo.run(["brief", "implement", "--json"])).json)).toBe("T1")
  })

  test("when every task needs human input, build done moves to Verify with work still unverified", async () => {
    const trace = await building()
    for (const id of ["T1", "T2"])
      await repo.run([
        "need",
        `A GitHub login for ${id}. gh is not signed in.`,
        "--for",
        id,
        "--kind",
        "login",
      ])
    // The build proves the Plan's Done means steps once itself; the cards that wait stay open.
    for (const step of ["A1", "A2"])
      expect((await repo.run(["check", "step", step, "--", "true"])).json.ok).toBe(true)
    const next = await repo.run(["build", "done", "--json"])
    expect(next.json.ok).toBe(true)
    expect(next.json.phase).toBe("verify")
    expect(next.json.next_task ?? null).toBeNull()
    expect(next.json.waiting_for_need).toBeUndefined()
    expect(String(next.json.instructions)).not.toContain("qualitylayer need wait")
    const listed = await repo.run(["need", "list", "--json"])
    expect((listed.json.needs as { state: string }[]).map((need) => need.state)).toEqual([
      "open",
      "open",
    ])
    const outline = await Bun.file(
      join(repo.repo, "docs", "plans", trace.taskSlug, "agents", "02-implement.md"),
    ).text()
    expect(outline).toContain("- [ ] T1")
    expect(outline).toContain("- [ ] T2")
    expect(outline).not.toContain("- [x] T")
  })

  test("a need without a task or with a key in it is refused", async () => {
    await building()
    const noTask = await repo.run(["need", "A login. gh is not signed in.", "--json"])
    expect(noTask.json.ok).toBe(false)
    const key = await repo.run([
      "need",
      // Joined here: written whole, a made-up key sets off secret scanners.
      `Use ${["sk", "live", "51HqLyjGswQhJ2u4abcdefgh"].join("_")}. It is the key.`,
      "--for",
      "T2",
      "--json",
    ])
    expect(key.json.ok).toBe(false)
  })

  test("a permission need that names QualityLayer's own work is refused with the session's own fix", async () => {
    await building()
    for (const words of [
      "Allow `qualitylayer check slice 1`. It refuses a file.",
      "Allow check of slice 1. The hooks refuse it.",
      "Allow check slice 2 to run. The sandbox refuses it.",
    ]) {
      const refused = await repo.run([
        "need",
        words,
        "--for",
        "T1",
        "--kind",
        "permission",
        "--json",
      ])
      expect(refused.json.ok, words).toBe(false)
      expect(refused.json.error).toBeDefined()
    }
    expect(JSON.stringify((await repo.run(["need", "list", "--json"])).json.needs)).toBe("[]")
    // A permission only the person can give is still recorded, and so is any other kind that
    // mentions a slice.
    const allowed = await repo.run([
      "need",
      "Allow network access to the registry. The sandbox refuses the install.",
      "--for",
      "T1",
      "--kind",
      "permission",
      "--json",
    ])
    expect(allowed.json.ok).toBe(true)
    const login = await repo.run([
      "need",
      "A GitHub login for slice 2. gh is not signed in.",
      "--for",
      "T2",
      "--kind",
      "login",
      "--json",
    ])
    expect(login.json.ok).toBe(true)
  })
})
