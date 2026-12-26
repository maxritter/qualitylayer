// The final review through the built binary and the App: the scripted agent does what each reply says,
// the person reads and decides in the App. They are called when every step is proven on the code as it
// stands, first and again after they sent the change back, whether the agent touched only the page or
// the code too; and Verify's brief reaches the author before that.

import { expect, setDefaultTimeout, test } from "bun:test"
import { appendFile, mkdir } from "node:fs/promises"
import { join } from "node:path"
import type { TaskDetail } from "../../src/server/api.ts"
import { decideInCockpit, startCockpit } from "../helpers/cockpit.ts"
import { runAgent, type ScriptedAgentOptions } from "../helpers/scriptedAgent.ts"
import { type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

setDefaultTimeout(240_000)

type Seen = { at: string; mode: string | null; proven: string; stop: string; gate: string | null }

async function fixture(settings: Record<string, unknown>): Promise<TmpRepo> {
  const repo = await tmpRepo()
  await Bun.write(
    join(repo.home, ".qualitylayer/config.json"),
    JSON.stringify({
      secondOpinion: { enabled: false },
      securityScans: { enabled: false },
      ...settings,
    }),
  )
  return repo
}

/** What the App says of the task now. */
async function inApp(repo: TmpRepo, slug: string, at: string): Promise<Seen> {
  const app = await startCockpit(repo)
  const { tasks } = (await app.json("/api/tasks")) as { tasks: { id: string; slug: string }[] }
  const id = tasks.find((task) => task.slug === slug)?.id ?? ""
  const { task } = (await app.json(`/api/tasks/${encodeURIComponent(id)}`)) as { task: TaskDetail }
  const stop = task.stops?.verify
  return {
    at,
    mode: task.verifyMode,
    proven: stop?.facts?.words ?? "",
    stop: stop?.state ?? "",
    gate: task.gate?.decision ?? null,
  }
}

const drawPage = async (root: string, slug: string, words: string) => {
  const folder = join(root, "docs/plans", slug, "artifacts")
  await mkdir(folder, { recursive: true })
  await Bun.write(
    join(folder, "page-verify.html"),
    `<!doctype html><html><head><title>Result</title></head><body><main><h1>${words}</h1><section data-ql-proof></section></main></body></html>`,
  )
}

/** A whole task whose final review the person sends back once; what the App said at each review. */
async function sentBack(repo: TmpRepo, options: ScriptedAgentOptions) {
  const app = await startCockpit(repo)
  repo.onCleanup(() => app.killSync())
  const seen: Seen[] = []
  const trace = await runAgent(repo, "add a --version flag", {
    build: true,
    startArgs: ["--factory", "ql/standard"],
    gate: (target, nth) => (target === "final" && nth === 0 ? "external" : "approve"),
    onLabel: async (label, { taskSlug }) => {
      if (label === "final") await drawPage(repo.repo, taskSlug, `Result ${seen.length}`)
      if (label === "final" || (label === "verify" && seen.length > 0))
        seen.push(await inApp(repo, taskSlug, label))
    },
    onExternalGate: async () => {
      const sent = await decideInCockpit(repo, "changes", { remark: "Say who is affected" })
      expect(sent.status, JSON.stringify(sent.json)).toBe(200)
    },
    ...options,
  })
  expect(trace.final.json.done === true || trace.final.json.phase === "ship").toBe(true)
  const steps = trace.steps.filter(({ command }) => command[0] === "check" && command[1] === "step")
  return { trace, seen, steps: steps.length }
}

test("a small change sent back: only its page redrawn, no step runs again", async () => {
  const repo = await fixture({ independentReview: { enabled: true, mode: "auto" } })
  try {
    const { seen, steps, trace } = await sentBack(repo, {
      profile: "small",
      onChanges: (root, slug) => drawPage(root, slug, "Who is affected"),
    })
    for (const { mode, proven, stop, gate } of seen.filter(({ at }) => at === "final")) {
      expect({ mode, stop, gate }).toEqual({ mode: "yours", stop: "open", gate: "pending" })
      expect(proven).toStartWith("2 of 2 proven")
    }
    expect(seen.filter(({ at }) => at === "final")).toHaveLength(2)
    expect(steps).toBe(2)
    expect(trace.steps.some(({ result }) => typeof result.json.assignment === "string")).toBe(false)
  } finally {
    repo.cleanup()
  }
})

test("a small change sent back: its code changed, every step is proven again before the call", async () => {
  const repo = await fixture({ independentReview: { enabled: true, mode: "auto" } })
  try {
    const { seen, steps, trace } = await sentBack(repo, {
      profile: "small",
      onChanges: async (root, slug) => {
        await appendFile(join(root, "src/main.ts"), "// who is affected\n")
        await drawPage(root, slug, "Who is affected")
      },
    })
    // While the agent proves it again, the App shows a recheck and no open review.
    const during = seen.filter(({ at }) => at === "verify")
    expect(during.length).toBeGreaterThan(0)
    for (const { mode, stop, gate } of during) {
      expect({ mode, stop }).toEqual({ mode: "rechecking", stop: "working" })
      expect(gate).not.toBe("pending")
    }
    const reviews = seen.filter(({ at }) => at === "final")
    expect(reviews).toHaveLength(2)
    expect(reviews[1]).toMatchObject({ mode: "yours", stop: "open", gate: "pending" })
    expect(reviews[1]?.proven).toStartWith("2 of 2 proven")
    expect(steps).toBe(4)
    // No reply asked for the person while steps were open.
    for (const { result } of trace.steps)
      if (Array.isArray(result.json.unproven))
        expect(JSON.stringify([result.json.next, result.json.then_do])).not.toContain("gate")
  } finally {
    repo.cleanup()
  }
})

test("a judged change sent back: its page alone keeps the pass, its code goes to a fresh reviewer", async () => {
  for (const code of [false, true]) {
    const repo = await fixture({ independentReview: { enabled: true, mode: "always" } })
    try {
      const { seen, trace } = await sentBack(repo, {
        onChanges: async (root, slug) => {
          if (code) await appendFile(join(root, "src/main.ts"), "// who is affected\n")
          await drawPage(root, slug, "Who is affected")
        },
      })
      const reviews = seen.filter(({ at }) => at === "final")
      expect(reviews).toHaveLength(2)
      for (const { mode, proven } of reviews) {
        expect(mode).toBe("yours")
        expect(proven).toStartWith("2 of 2 proven")
      }
      const judges = new Set(trace.steps.flatMap(({ result }) => result.json.assignment ?? []))
      expect(judges.size).toBe(code ? 2 : 1)
    } finally {
      repo.cleanup()
    }
  }
})

test("with the checks green and no reviewer, build done hands Verify to the author before the person", async () => {
  const repo = await fixture({ independentReview: { enabled: false, mode: "off" } })
  try {
    const { run } = repo
    let handed: Record<string, unknown> | undefined
    repo.run = async (args, options) => {
      if (args[0] !== "build" || args[1] !== "done") return run(args, options)
      const checks = await run(["check", "all"], options)
      expect(checks.json.passed, checks.stdout.slice(0, 600)).toBe(true)
      const reply = await run(args, options)
      handed = reply.json
      return reply
    }
    const trace = await runAgent(repo, "add a --version flag", {
      build: true,
      startArgs: ["--factory", "ql/standard"],
    })
    expect(handed).toMatchObject({
      phase: "verify",
      command: "qualitylayer verify --json",
      then_do: "qualitylayer verify judge",
    })
    const text = `${handed?.instructions} ${handed?.instructions_ref ?? ""}`
    const file = /`([^`]+\.md)`/.exec(text)?.[1]
    expect(file === undefined ? text : await Bun.file(file).text()).toContain("Draw the page")
    // The author's work done, the review opens and the walk ends approved.
    expect(trace.phases).toContain("final")
    expect(trace.final.json.done === true || trace.final.json.phase === "ship").toBe(true)
  } finally {
    repo.cleanup()
  }
})
