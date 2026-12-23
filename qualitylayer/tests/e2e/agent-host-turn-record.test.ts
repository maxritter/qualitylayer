import { expect, test as nativeTest } from "bun:test"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { cursorProjectSlug } from "../../src/core/conversation/locate.ts"
import { acceptedTurnBoundary } from "../../src/core/run/bind.ts"
import { runAgentHost } from "../../src/core/run/host.ts"
import { createRun, readRun, writeLaunch } from "../../src/core/run/registry.ts"
import { fakeThreeAgent, type ThreeAgent } from "../helpers/threeAgents.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"

const test = nativeTest
const SESSION = "5e0c4b1a-9d2f-4c3e-8a7b-6f1d2c3b4a59"

async function until(check: () => boolean, what: string) {
  const end = Date.now() + 20_000
  while (!check()) {
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`)
    await Bun.sleep(20)
  }
}

/**
 * A managed run of one agent with no hook installed. The agent runs a turn and writes its own record;
 * the host reads that record, writes the turn into the run, and a detached session then goes idle
 * and stops the way one with hooks does.
 */
async function journey(command: ThreeAgent, agent: "cursor" | "grok" | "antigravity") {
  const fixture = await tmpRepo()
  const home = fixture.env.QUALITYLAYER_HOME as string
  const log = join(fixture.root, "agent.jsonl")
  const program = fakeThreeAgent(fixture.root, command)
  const chosen = agent !== "antigravity"
  const run = createRun(home, {
    agent,
    cwd: fixture.repo,
    purpose: { kind: "terminal" },
    idempotencyKey: `turn-record-${agent}`,
    ...(chosen ? { nativeSession: SESSION } : {}),
  })
  const record =
    agent === "cursor"
      ? join(
          fixture.home,
          ".cursor",
          "projects",
          cursorProjectSlug(fixture.repo),
          "agent-transcripts",
          SESSION,
          `${SESSION}.jsonl`,
        )
      : agent === "grok"
        ? join(
            fixture.home,
            ".grok",
            "sessions",
            encodeURIComponent(fixture.repo),
            SESSION,
            "updates.jsonl",
          )
        : null
  if (record !== null) {
    mkdirSync(join(record, ".."), { recursive: true })
    writeFileSync(record, "")
  }
  const argv =
    agent === "cursor"
      ? [program, "--resume", SESSION]
      : agent === "grok"
        ? [program, "-s", SESSION]
        : [program]
  writeLaunch(home, run.id, {
    argv,
    cwd: fixture.repo,
    env: {
      ...fixture.env,
      QL_FAKE_LOG: log,
      QL_FAKE_CONVERSATION: SESSION,
      QL_FAKE_SUMMARY: "1",
      QL_FAKE_DELAY: "150",
      QUALITYLAYER_RUN: run.id,
    },
    cols: 40,
    rows: 10,
    colors: { fg: 0, bg: 0xffffff, cursor: 0 },
  })
  const running = runAgentHost(home, run.id, {
    idleTimeoutMs: 250,
    // The search gives up after 20 tries: 400 ms apart leaves a slow runner 8 s to start the agent.
    turnRecord: { quietMs: 150, searchMs: 400 },
  })
  try {
    await until(
      () => (readRun(home, run.id)?.runEvents ?? []).some((row) => row.event === "Stop"),
      "the turn the record showed",
    )
    const seen = readRun(home, run.id)
    expect(seen?.runEvents?.map((row) => [row.event, row.lead, row.accepted ?? null])).toEqual([
      ["UserPromptSubmit", true, null],
      ["Stop", true, true],
    ])
    expect(seen?.nativeSession).toBe(SESSION)
    expect(JSON.parse(readFileSync(log, "utf8").trim()).session).toBe(SESSION)
    if (seen) expect(acceptedTurnBoundary(seen)).toBe(true)
    expect(await running).toBe(0)
    const stopped = readRun(home, run.id)
    expect(stopped?.status).toBe("stopped")
    expect(stopped?.cleanup?.complete).toBe(true)
    expect(stopped?.nativeSession).toBe(SESSION)
  } finally {
    if (readRun(home, run.id)?.status === "running") {
      const { connectHost } = await import("../../src/core/run/registry.ts")
      const stop = await connectHost(home, run.id)
      stop.send({ type: "control", action: "stop", generation: run.generation })
      await running
      stop.close()
    }
    fixture.cleanup()
  }
}

test("Cursor with no hook: its transcript ends a turn and the idle session stops with its chat kept", () =>
  journey("cursor-agent", "cursor"))
test("Grok with no hook: turn_completed ends a turn and the idle session stops with its id kept", () =>
  journey("grok", "grok"))
test("Antigravity with no hook: its conversation is found and its answer ends a turn", () =>
  journey("agy", "antigravity"))
