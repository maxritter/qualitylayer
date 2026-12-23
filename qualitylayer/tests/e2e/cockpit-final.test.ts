// The second half of a task, followed from the App alone: the Implement
// prompt it offers is the CLI's, the changes are reviewed there, and the final
// approval made there ships the task.

import { afterEach, beforeAll, describe, expect, test } from "bun:test"
import { appendToSection } from "../../src/core/docs/build-log.ts"
import { type Cockpit, startCockpit } from "../helpers/cockpit.ts"
import { readDisplayedGate } from "../helpers/gateSnapshot.ts"
import type { AgentTrace, ScriptedAgentOptions } from "../helpers/scriptedAgent.ts"
import { ensureBuilt, type TmpRepo } from "../helpers/tmpRepo.ts"
import { carryOn, ladder } from "../helpers/walkedRepo.ts"
import { budget } from "../helpers/windowsBudget.ts"

const PROBLEM = "add a --version flag to the cli"

let repo: TmpRepo
let cockpit: Cockpit | null = null

beforeAll(async () => {
  await ensureBuilt()
})

afterEach(async () => {
  await cockpit?.kill()
  cockpit = null
  repo?.cleanup()
})

// One scripted walk for the file, to the final approval. The first test starts from the planning
// stop; every other test carries the build from the final approval on, with the App deciding the
// final gate, so the walk there is paid for once.
const walk = ladder({ problem: PROBLEM, rungs: ["planned", "final"] })

/** The task at its final approval, with the Cockpit serving it, and the walk that got it there. */
async function atReview(): Promise<{ trace: AgentTrace; server: Cockpit }> {
  const walked = await walk.at("final")
  repo = walked.repo
  cockpit = await startCockpit(repo)
  return { trace: walked.trace, server: cockpit }
}

/** The build carried on from the final approval with the final gate in the App's hands. */
const fromReview = (trace: AgentTrace, options: ScriptedAgentOptions) =>
  carryOn(repo, trace, { build: true, ...options })

type Row = Record<string, unknown> & { id: string }

async function task(server: Cockpit): Promise<Row> {
  const listed = await server.json("/api/tasks")
  return (listed.tasks as Row[])[0] as Row
}

async function until(server: Cockpit, action: string): Promise<Row> {
  for (let i = 0; i < 200; i++) {
    const row = await task(server)
    if (row?.action === action) return row
    await Bun.sleep(50)
  }
  throw new Error(`the task never needed "${action}"`)
}

const post = async (server: Cockpit, id: string, path: string, method: string, body: unknown) =>
  server.api(`/api/tasks/${encodeURIComponent(id)}/${path}`, {
    method,
    body: JSON.stringify(
      path === "gate"
        ? {
            ...(await readDisplayedGate((url) => server.json(url), id)),
            ...(body as Record<string, unknown>),
          }
        : body,
    ),
  })

describe("the App from the Implement stop to shipped", () => {
  test("the Implement start the App offers is the prompt the CLI stopped with", async () => {
    const walked = await walk.at("planned")
    repo = walked.repo
    cockpit = await startCockpit(repo)
    const trace = walked.trace
    expect(trace.final.json.stop).toBe("implement")

    const row = await until(cockpit, "implement")
    const detail = await cockpit.json(`/api/tasks/${encodeURIComponent(row.id)}`)
    const start = (
      detail.task as {
        implementStart: { slices: number; agents: { agent: string; prompt: string }[] }
      }
    ).implementStart
    expect(start.agents.find((a) => a.agent === "other")?.prompt).toContain(trace.taskSlug)
    // The cards do not exist yet: the start card shows the Plan's own size.
    expect(start.slices).toBe(2)
    // The walk to the planning stop is part of this test: the nightly stopped it at 60 s once.
  })

  test("the final approval made in the Cockpit ships the task", async () => {
    const start = await atReview()
    const server = start.server
    let reviewed: Record<string, unknown> | null = null

    const trace = await fromReview(start.trace, {
      gate: (target) => (target === "final" ? "external" : "approve"),
      onExternalGate: async () => {
        const row = await until(server, "final")
        // Load a file from the workflow inventory, as the App's lazy diff viewer does.
        const changes = await server.json(`/api/tasks/${encodeURIComponent(row.id)}/changes`)
        const file = await server.json(
          `/api/tasks/${encodeURIComponent(row.id)}/changes/file?path=src%2Fbuilt-1.ts`,
        )
        reviewed = { ...(changes.changes as Record<string, unknown>), diff: file.diff }
        const reply = await post(server, row.id, "gate", "POST", { decision: "approved" })
        expect(reply.status).toBe(200)
      },
    })

    expect(trace.final.json.done).toBe(true)
    const changes = reviewed as unknown as {
      files: { path: string }[]
      commits: unknown[]
      diff: string
    }
    expect(changes.files.map((f) => f.path)).toContain("src/built-1.ts")
    expect(changes.commits.length).toBeGreaterThan(0)
    expect(changes.diff).toContain("+export const built = 1")

    const shipped = await task(server)
    expect(shipped.stage).toBe("shipped")
    expect(shipped.action).toBeNull()
    expect((shipped.closing as { firstPass: boolean }).firstPass).toBe(true)

    const detail = await server.json(`/api/tasks/${encodeURIComponent(shipped.id)}`)
    const full = detail.task as {
      prDescription: string | null
      verification: { result: string }[]
    }
    expect(full.prDescription).toStartWith("## Why\n")
    expect(full.prDescription).not.toContain("<!--")
    expect(full.verification.at(-1)?.result).toBe("pass")
  })

  test("comments on the changes send the task back to the build, then it ships", async () => {
    const start = await atReview()
    const server = start.server

    const trace = await fromReview(start.trace, {
      gate: (target, nth) => (target === "final" && nth === 0 ? "external" : "approve"),
      onExternalGate: async () => {
        const row = await until(server, "final")
        await post(server, row.id, "comments", "PUT", {
          doc: "final",
          comments: [{ quote: "src/main.ts", remark: "rename the constant" }],
        })
        const reply = await post(server, row.id, "gate", "POST", { decision: "changes" })
        expect(reply.status).toBe(200)
      },
    })

    expect(trace.final.json.done, JSON.stringify(trace.final.json)).toBe(true)
    // The comment reaches the build session, which fixes it and rechecks before shipping.
    const delivered = trace.steps.find(
      (s) =>
        Array.isArray(s.result.json.comments) &&
        JSON.stringify(s.result.json.comments).includes("rename the constant"),
    )
    expect(delivered).toBeDefined()
    const payload = delivered?.result.json as Record<string, unknown>
    expect(payload.helper).toBeUndefined()
    expect(JSON.stringify(payload.comments)).toContain("rename the constant")
    expect(trace.final.json.done).toBe(true)
    expect((await task(server)).stage).toBe("shipped")
  })
})

type ItemRow = { id: string; kind: string; step: string }

/**
 * The judge's note and the agent's own decision, written into the Verify and Implement files as the
 * build would. A decision noted after the pass changes what the pass judged (the Plan's context), so
 * the agents recheck it before approval: `decision: false` adds the judge's note alone.
 */
async function addReviewItems(
  server: Cockpit,
  id: string,
  { decision = true }: { decision?: boolean } = {},
): Promise<ItemRow[]> {
  const detail = await server.json(`/api/tasks/${encodeURIComponent(id)}`)
  const dir = (detail.task as { dir: string }).dir
  const verify = `${dir}/agents/03-verify.md`
  await Bun.write(
    verify,
    (await Bun.file(verify).text()).replace(
      "- [PASS] review:",
      "- [NOTE] review: The usage line stays out of the help text\n- [PASS] review:",
    ),
  )
  const implement = `${dir}/agents/02-implement.md`
  if (decision)
    await Bun.write(
      implement,
      appendToSection(
        await Bun.file(implement).text(),
        "Notes",
        "- T2 (tactical): wrote through the existing printer",
      ),
    )
  const again = await server.json(`/api/tasks/${encodeURIComponent(id)}`)
  return (again.task as { items: ItemRow[] }).items.filter((i) => i.step === "verify")
}

describe("collect and send at the final review", () => {
  test("only an Accept answer: approval ships the task and its saved note remains readable", async () => {
    const start = await atReview()
    const server = start.server
    let acceptedItem = ""
    let approval: Record<string, unknown> = {}

    const trace = await fromReview(start.trace, {
      gate: (target) => (target === "final" ? "external" : "approve"),
      onExternalGate: async () => {
        const row = await until(server, "final")
        const review = await addReviewItems(server, row.id, { decision: false })
        const found = review.find((i) => i.kind === "found")
        expect(found).toBeDefined()
        if (!found) throw new Error("The scripted review has no finding to accept")
        acceptedItem = found.id
        await post(server, row.id, "comments", "PUT", {
          doc: "final",
          comments: [{ remark: "", item: found?.id, kind: "accept" }],
        })
        const reply = await post(server, row.id, "gate", "POST", { decision: "approved" })
        expect(reply.status).toBe(200)
        approval = (await reply.json()) as Record<string, unknown>
      },
    })

    expect(approval).toMatchObject({ target: "final", decision: "approved", sent: 1 })
    const shipped = await task(server)
    const detail = await server.json(`/api/tasks/${encodeURIComponent(shipped.id)}`)
    const notes = (
      detail.task as {
        comments: { item?: string; kind?: string; quote: string; delivered?: boolean }[]
      }
    ).comments.filter((comment) => comment.item === acceptedItem)
    expect(notes.map((c) => c.kind)).toEqual(["accept"])
    expect(notes.map((c) => c.quote)).toEqual(["The usage line stays out of the help text"])
    expect(notes.every((c) => c.delivered === true)).toBe(true)
    expect(trace.final.json.done).toBe(true)
    expect((await task(server)).stage).toBe("shipped")
  })
})

describe("Explicit feedback at the final review, then Approve only", () => {
  test(
    "the App sends one Fix it, the agent's own decision is no item to answer; after the fix the person approves the updated review once",
    async () => {
      const start = await atReview()
      const server = start.server
      let opened = 0
      let first: Record<string, unknown> = {}
      const trace = await fromReview(start.trace, {
        gate: (target) => (target === "final" ? "external" : "approve"),
        onExternalGate: async (target) => {
          if (target !== "final") return
          const row = await until(server, "final")
          opened++
          if (opened === 1) {
            const review = await addReviewItems(server, row.id)
            const found = review.find((i) => i.kind === "found")
            expect(found).toBeDefined()
            // The agent's own decision, noted in the build, is no item for the person to answer.
            expect(review.some((i) => i.kind === "deviation")).toBe(false)
            const put = await post(server, row.id, "comments", "PUT", {
              doc: "final",
              comments: [{ remark: "", item: found?.id, kind: "fix" }],
            })
            expect(put.status).toBe(200)
            first = (await (
              await post(server, row.id, "gate", "POST", { decision: "changes" })
            ).json()) as Record<string, unknown>
            return
          }
          // The review is back: nothing asks for a change any more, and the person ships without a pull request.
          const reply = await post(server, row.id, "gate", "POST", {
            decision: "approved",
            ship: "only",
          })
          expect(((await reply.json()) as { decision: string }).decision).toBe("approved")
        },
      })

      expect(first).toMatchObject({ target: "final", decision: "changes", sent: 1 })
      const delivered = trace.steps.find(
        (s) => Array.isArray(s.result.json.comments) && s.result.json.comments.length > 0,
      )
      const notes = delivered?.result.json.comments as {
        item?: string
        kind?: string
        quote: string
      }[]
      expect(notes.map((n) => [n.item?.split(":").slice(0, 2).join(":"), n.kind, n.quote])).toEqual(
        [["verify:found", "fix", "The usage line stays out of the help text"]],
      )
      // The build session is told what to fix in the words of the item, not an empty remark.
      expect(JSON.stringify(delivered?.result.json)).toContain("The usage line")
      expect(delivered?.result.json.helper).toBeUndefined()
      expect(trace.final.json.done, JSON.stringify(trace.final.json)).toBe(true)
      expect(opened).toBe(2)
      expect(trace.final.json.done).toBe(true)
      expect((await task(server)).stage).toBe("shipped")
      const ship = (await repo.run(["ship", "--task", trace.taskSlug])).json
      expect(ship).toMatchObject({ ship_choice: "only" })
      expect(ship.pull_request).toBeUndefined()
    },
    budget(180_000),
  )
})
