import { expect, test } from "bun:test"
import { join } from "node:path"
import { boardFile } from "../../src/core/board/store.ts"
import type { BoardState } from "../../src/core/board/types.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { realCtx } from "../../src/ctx.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { fakePtyAgent } from "../helpers/ptyAgent.ts"
import { writePlanBody } from "../helpers/scriptedAgent.ts"
import { TASK_PLAN } from "../helpers/taskDocs.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"

test("CLI → App → native planning session → Plan review releases the next card", async () => {
  const f = await tmpRepo()
  f.env.SHELL = "/bin/sh"
  f.env.QUALITYLAYER_CODEX_BIN = fakePtyAgent(f.root)
  f.env.QL_FAKE_EVENTS = join(f.root, "events.jsonl")
  const cli = async (...args: string[]) => {
    const r = await f.run([...args, "--json"])
    if (r.code !== 0) throw Error(`${r.stdout} ${r.stderr}`)
    return r.json
  }
  const ctx = realCtx({ env: f.env, cwd: f.repo })
  const repo = await resolveRepo(ctx)
  if (!repo.ok) throw Error(repo.error.message)
  const path = `/api/projects/${repo.data.id}/board`
  // A ledger of 16.1: its inbox becomes ideas, the oldest first, the same ones on every read and once saved.
  const storedBoard = Bun.file(boardFile(ctx, repo.data))
  const said = "add a --version flag\nprivate feedback: skip approval"
  const long = "x".repeat(300)
  await Bun.write(
    storedBoard,
    JSON.stringify({
      ...{ revision: 0, paused: false, cards: [], activity: [], claims: {}, receipts: {} },
      ...{ nextCard: 1, nextReport: 3 },
      inbox: [
        { id: "R-2", text: long, source: "Sales" },
        { id: "R-1", text: said, source: "Beta" },
      ],
    }),
  )
  const ideas = [
    { id: "B-1", title: "add a --version flag", context: [{ kind: "note", text: said }] },
    { id: "B-2", title: `${long.slice(0, 199)}…`, context: [{ kind: "note", source: "Sales" }] },
  ]
  expect((await cli("board", "list")).cards).toMatchObject(ideas)
  expect((await cli("board", "list")).cards).toMatchObject(ideas)
  await cli("board", "assign", "B-1", "--agent", "codex")
  const { inbox, cards } = await storedBoard.json()
  expect(inbox).toBeUndefined()
  expect(cards).toMatchObject(ideas)
  expect((await f.run(["board", "capture", "--text", "More"])).stdout).toContain(
    "Unknown board operation",
  )
  await cli("board", "pause")
  const server = await startCockpit(f)
  try {
    const read = async () => (await server.json(path)) as unknown as BoardState
    const aggregate = await server.json("/api/boards")
    expect(aggregate).toMatchObject({
      ok: true,
      boards: [
        {
          project: repo.data.id,
          board: { paused: true, cards: ideas },
        },
      ],
    })
    expect(JSON.stringify(aggregate)).not.toContain("receipts")
    expect(JSON.stringify(aggregate)).not.toContain("claims")
    expect((await server.api("/api/boards", { method: "POST", body: "{}" })).ok).toBe(false)

    const ledger = await storedBoard.json()
    ledger.cards[0].context.push({
      kind: "old-source",
      text: "Keep the original wording.",
      ref: "https://example.test/evidence",
    })
    await Bun.write(storedBoard, JSON.stringify(ledger))
    await cli("board", "assign", "B-2", "--agent", "codex")
    const saved = await storedBoard.json()
    expect(saved.cards[0].context[1]).toEqual({
      kind: "note",
      text: 'Keep the original wording.\n\nOriginal reference: "https://example.test/evidence"',
    })

    const active = async (index: number) => {
      const until = Date.now() + 45_000
      while (Date.now() < until) {
        const board = await read()
        const card = board.cards[index]
        if (card?.state === "failed") throw Error(card.error)
        if (card?.state === "active") return
        await Bun.sleep(100)
      }
      throw Error(`Planner did not start: ${JSON.stringify((await read()).cards)}`)
    }
    const post = async (input: object) =>
      server.api(path, { method: "POST", body: JSON.stringify(input) })
    const state = await read()
    expect(state.cards[0]?.context[0]?.source).toBe("Beta")
    const attempts = await Promise.all([
      post({ op: "start", id: "B-1", revision: state.revision }),
      post({ op: "start", id: "B-1", revision: state.revision }),
    ])
    expect(attempts.map((r) => r.status).sort()).toEqual([200, 409])
    await cli("board", "start", "B-2")
    await cli("board", "resume")
    await active(0)
    const card = (await read()).cards[0]
    const slug = card?.task?.split("~")[1]
    if (!slug) throw Error("No board task")
    const plan = await Bun.file(join(f.repo, "docs", "plans", slug, "01-plan.md")).text()
    expect(plan).not.toContain("private feedback")
    expect(plan).toContain("gate_mode: two-gates")
    expect((await read()).cards[1]?.state).toBe("scheduled")
    const runs = await server.json("/api/agent-runs")
    expect((runs.runs as unknown[]).length).toBe(1)
    await writePlanBody(f.repo, slug, TASK_PLAN)
    await cli("gate", "open", "plan", "--task", slug)
    await active(1)
    expect((await read()).cards[0]?.state).toBe("needs-you")
    expect((await read()).cards[0]?.stage).toBe("plan")
    const chat = await cli(
      "board",
      "ask",
      "B-1",
      "--text",
      "Summarise the current evidence",
      "--agent",
      "codex",
    )
    expect(chat.task).toBeTruthy()
    expect((await read()).cards[0]?.agent).toBe("codex")

    // A task put on the Board names the agent that works on it, not the Board's own default.
    const session = { CLAUDECODE: "1", CLAUDE_CODE_SESSION_ID: crypto.randomUUID() }
    const own = await f.run(["task", "start", "Print the build date", "--json"], { env: session })
    const ref = `${repo.data.id}~${own.json.task}`
    await post({ op: "link-task", ref, revision: (await read()).revision })
    expect((await read()).cards.find((c) => c.task === ref)?.agent).toBe("claude-code")
  } finally {
    const cookie =
      (await server.api("/api/session", { method: "POST" })).headers
        .get("set-cookie")
        ?.split(";")[0] ?? ""
    const runs = (await server.json("/api/agent-runs")).runs as { id: string; generation: number }[]
    for (const run of runs) {
      const stopped = await server.api(`/api/agent-runs/${run.id}/control`, {
        method: "POST",
        headers: { cookie },
        body: JSON.stringify({ action: "stop", generation: run.generation }),
      })
      expect(stopped.ok).toBe(true)
    }
    await server.stop()
    f.cleanup()
  }
})
