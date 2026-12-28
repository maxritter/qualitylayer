// The approval store behind the Conversation view: viewing, pending requests, answers, and the hook's
// wait. An in-memory Ctx with a fake clock, so nothing waits for real time.

import { describe, expect, test } from "bun:test"
import {
  addPending,
  allowSuggestions,
  approvalRequest,
  beatPending,
  CUT_WAIT_MS,
  callHash,
  clearCall,
  clearPending,
  clearSession,
  decide,
  HOOK_BEAT_MS,
  hookOutput,
  isOpen,
  isViewed,
  listPending,
  markViewing,
  newApprovalId,
  PENDING_MAX_MS,
  readViewing,
  stopAllViewing,
  stopViewing,
  takeDecision,
  toolKindAndTarget,
  VIEW_CONFIRM_MS,
  VIEW_LEASE_MS,
  VIEW_MAX_MS,
  WAIT_MAX_MS,
} from "../../src/core/conversation/approvals.ts"
import { awaitApproval } from "../../src/core/conversation/approvals-wait.ts"
import { approvalCut, type PendingApproval } from "../../src/core/conversation/types.ts"
import { procStartChecked } from "../../src/core/process-info.ts"
import { keyOf } from "../../src/core/task/binding.ts"
import { memCtx } from "../helpers/memCtx.ts"

const SESSION = "11111111-aaaa-4bbb-8ccc-000000000001"

const request = (
  over: Partial<PendingApproval & { session: string }> = {},
): PendingApproval & { session: string } => ({
  id: newApprovalId(),
  agent: "claude-code",
  name: "Bash",
  tool: "shell",
  target: "bun test",
  input: '{"command":"bun test"}',
  canAllowSession: true,
  unanswered: "asks",
  remembers: ["bun test:*"],
  createdAt: new Date(1_758_000_000_000).toISOString(),
  session: SESSION,
  ...over,
})

const SUGGESTION = {
  type: "addRules",
  rules: [{ toolName: "Bash", ruleContent: "bun test:*" }],
  behavior: "allow",
  destination: "localSettings",
}

describe("viewing", () => {
  test("a view is a short lease: open while renewed, gone a few seconds after the last renewal", async () => {
    const { ctx, clock } = memCtx()
    expect(VIEW_LEASE_MS).toBeLessThanOrEqual(15_000)
    expect(VIEW_CONFIRM_MS).toBeLessThanOrEqual(5_000)
    expect(HOOK_BEAT_MS).toBeLessThan(VIEW_LEASE_MS)
    expect(await isViewed(ctx, "claude-code", SESSION)).toBe(false)
    await markViewing(ctx, "claude-code", SESSION)
    expect(await isViewed(ctx, "claude-code", SESSION)).toBe(true)
    // Another agent or session is not the one looked at.
    expect(await isViewed(ctx, "codex", SESSION)).toBe(false)
    expect(await isViewed(ctx, "claude-code", "other")).toBe(false)
    // Renewed within the lease, it stays open; the lease counts from the last renewal.
    await clock.sleep(VIEW_LEASE_MS - 1_000)
    expect(await isViewed(ctx, "claude-code", SESSION)).toBe(true)
    await markViewing(ctx, "claude-code", SESSION)
    await clock.sleep(VIEW_LEASE_MS - 1_000)
    expect(await isViewed(ctx, "claude-code", SESSION)).toBe(true)
    // Nothing renews it (a crash, a closed laptop): the view is no longer trusted.
    await clock.sleep(2_000)
    expect(await isViewed(ctx, "claude-code", SESSION)).toBe(false)
    await markViewing(ctx, "claude-code", SESSION)
    expect(await isViewed(ctx, "claude-code", SESSION)).toBe(true)
  })

  test("open is not alive: the view stays open after its lease ran out, until it closes", async () => {
    const { ctx, clock } = memCtx()
    expect(await isOpen(ctx, "claude-code", SESSION)).toBe(false)
    const first = clock.now()
    await markViewing(ctx, "claude-code", SESSION)
    await clock.sleep(10_000)
    await markViewing(ctx, "claude-code", SESSION)
    // The first open is kept; the last read moves.
    expect(await readViewing(ctx, "claude-code", SESSION)).toEqual({
      openedAt: first,
      at: first + 10_000,
    })
    await clock.sleep(VIEW_LEASE_MS + 1_000)
    expect(await isViewed(ctx, "claude-code", SESSION)).toBe(false)
    expect(await isOpen(ctx, "claude-code", SESSION)).toBe(true)
    // Closing ends both, and opening again starts over.
    await stopViewing(ctx, "claude-code", SESSION)
    expect(await isOpen(ctx, "claude-code", SESSION)).toBe(false)
    await markViewing(ctx, "claude-code", SESSION)
    expect((await readViewing(ctx, "claude-code", SESSION))?.openedAt).toBe(clock.now())
  })

  test("a marker nobody renewed for twelve hours is no longer open", async () => {
    const { ctx, clock } = memCtx()
    await markViewing(ctx, "claude-code", SESSION)
    await clock.sleep(VIEW_MAX_MS - 1_000)
    expect(await isOpen(ctx, "claude-code", SESSION)).toBe(true)
    await clock.sleep(2_000)
    expect(await isOpen(ctx, "claude-code", SESSION)).toBe(false)
    // A read after that opens it as new.
    await markViewing(ctx, "claude-code", SESSION)
    expect((await readViewing(ctx, "claude-code", SESSION))?.openedAt).toBe(clock.now())
  })

  test("stopping the view closes it for that session only", async () => {
    const { ctx } = memCtx()
    await markViewing(ctx, "claude-code", SESSION)
    await markViewing(ctx, "claude-code", "other")
    await stopViewing(ctx, "codex", SESSION)
    expect(await isViewed(ctx, "claude-code", SESSION)).toBe(true)
    await stopViewing(ctx, "claude-code", SESSION)
    expect(await isViewed(ctx, "claude-code", SESSION)).toBe(false)
    expect(await isViewed(ctx, "claude-code", "other")).toBe(true)
    // Closing what is not open, or what is not a session, is nothing.
    await stopViewing(ctx, "claude-code", SESSION)
    await stopViewing(ctx, "claude-code", "../escape")
    // A view that opens again is open again.
    await markViewing(ctx, "claude-code", SESSION)
    expect(await isViewed(ctx, "claude-code", SESSION)).toBe(true)
  })

  test("a server start closes every view, and leaves the requests alone", async () => {
    const { ctx } = memCtx()
    await markViewing(ctx, "claude-code", SESSION)
    await markViewing(ctx, "codex", "other")
    expect(await addPending(ctx, request())).toBe(true)
    await stopAllViewing(ctx)
    expect(await isViewed(ctx, "claude-code", SESSION)).toBe(false)
    expect(await isViewed(ctx, "codex", "other")).toBe(false)
    expect(await listPending(ctx, "claude-code", SESSION)).toHaveLength(1)
    // Nothing to close is fine too.
    await stopAllViewing(memCtx().ctx)
  })

  test("the folder is named by agent and the session's key, never the raw id", async () => {
    const { ctx, fs } = memCtx()
    await markViewing(ctx, "codex", SESSION)
    const paths = [...fs.files.keys()]
    expect(paths).toEqual([`${ctx.home}/approvals/codex-${keyOf(SESSION)}/viewing.json`])
    expect(paths[0]).not.toContain(SESSION)
  })

  test("a session id that is not a plain name is refused", async () => {
    const { ctx, fs } = memCtx()
    await markViewing(ctx, "claude-code", "../escape")
    await markViewing(ctx, "claude-code", "")
    expect(fs.files.size).toBe(0)
  })

  test("sessions nobody viewed for a day are forgotten when a new one starts", async () => {
    const { ctx, fs, clock } = memCtx()
    await markViewing(ctx, "claude-code", "old")
    await clock.sleep(25 * 60 * 60_000)
    await markViewing(ctx, "claude-code", "new")
    expect([...fs.files.keys()].some((path) => path.includes(keyOf("old")))).toBe(false)
    expect(await isViewed(ctx, "claude-code", "new")).toBe(true)
  })
})

describe("pending requests", () => {
  test("a request round-trips, oldest first", async () => {
    const { ctx, clock } = memCtx()
    const second = request({
      id: newApprovalId(),
      createdAt: new Date(clock.now() + 5).toISOString(),
    })
    const first = request()
    expect(await addPending(ctx, second)).toBe(true)
    expect(await addPending(ctx, first)).toBe(true)
    const { session: _s, ...expected } = first
    expect((await listPending(ctx, "claude-code", SESSION)).map((a) => a.id)).toEqual([
      first.id,
      second.id,
    ])
    expect((await listPending(ctx, "claude-code", SESSION))[0]).toEqual({
      ...expected,
      cut: false,
    })
    expect(await listPending(ctx, "codex", SESSION)).toEqual([])
  })

  test("text and input stay bounded", async () => {
    const { ctx } = memCtx()
    await addPending(ctx, request({ target: "x".repeat(50_000), input: "y".repeat(50_000) }))
    const [row] = await listPending(ctx, "claude-code", SESSION)
    expect(row?.target?.length).toBe(20_000)
    expect(row?.cut).toBe(true)
    expect((row?.input?.length ?? 0) < 4_200).toBe(true)
  })

  test("a request says whether it was cut; one from an older version is cut at the length that version cut at", async () => {
    const { ctx, fs } = memCtx()
    const listed = async (target: string, over: Partial<PendingApproval> = {}, old = false) => {
      const one = request({ target, ...over })
      await addPending(ctx, one)
      const path = `${ctx.home}/approvals/claude-code-${keyOf(SESSION)}/pending/${one.id}.json`
      if (old) {
        const stored = JSON.parse(await fs.readFile(path))
        delete stored.approval.cut
        await fs.writeFile(path, JSON.stringify(stored))
      }
      const row = (await listPending(ctx, "claude-code", SESSION)).find(({ id }) => id === one.id)
      await clearPending(ctx, "claude-code", SESSION, one.id)
      return row === undefined ? null : approvalCut(row)
    }
    expect(await listed("x".repeat(20_000))).toBe(false)
    expect(await listed("x".repeat(20_001))).toBe(true)
    expect(await listed("x".repeat(2_000))).toBe(false)
    expect(await listed("x".repeat(2_000), {}, true)).toBe(true)
    expect(await listed("x".repeat(1_999), {}, true)).toBe(false)
    expect(await listed("x".repeat(200), { tool: "subagent" }, true)).toBe(true)
    expect(await listed("x".repeat(200), {}, true)).toBe(false)
  })

  test("what was cut can be denied or handed to the terminal, for every agent, and never allowed", async () => {
    for (const [agent, name, input] of [
      ["claude-code", "Bash", { command: "x".repeat(20_001) }],
      ["codex", "exec_command", { cmd: ["bash", "-lc", "x".repeat(20_001)] }],
      ["opencode", "bash", { resources: ["x".repeat(20_001)] }],
      ["claude-code", "Task", { prompt: "x".repeat(20_001) }],
      ["claude-code", `mcp__${"x".repeat(20_001)}`, {}],
    ] as const) {
      const { ctx } = memCtx()
      const asked = approvalRequest(agent, {
        session_id: SESSION,
        tool_name: name,
        tool_input: input,
      })
      if (asked === null) throw new Error("no request")
      asked.approval.unanswered = "asks"
      const { id } = asked.approval
      const wait = () => addPending(ctx, { ...asked.approval, session: SESSION })
      const answer = (behavior: "allow" | "deny" | "terminal") =>
        decide(ctx, agent, SESSION, id, { behavior })
      expect(await wait()).toBe(true)
      expect(await answer("allow")).toBe(false)
      expect(await answer("deny")).toBe(true)
      expect(await takeDecision(ctx, agent, SESSION, id)).toEqual({ behavior: "deny" })
      expect(await answer("terminal")).toBe(true)
      expect(await listPending(ctx, agent, SESSION)).toEqual([])
      expect(await answer("terminal")).toBe(false)
    }
  })

  test("an allow that an older App wrote for a cut request is not handed to the agent", async () => {
    const { ctx, fs } = memCtx()
    const one = request({ target: "x".repeat(20_001) })
    await addPending(ctx, one)
    const dir = `${ctx.home}/approvals/claude-code-${keyOf(SESSION)}/decisions`
    await fs.writeFile(`${dir}/${one.id}.json`, JSON.stringify({ behavior: "allow", at: 1 }))
    expect(await takeDecision(ctx, "claude-code", SESSION, one.id)).toBeNull()
  })

  test("no more than eight wait at once", async () => {
    const { ctx } = memCtx()
    for (let i = 0; i < 8; i++) expect(await addPending(ctx, request())).toBe(true)
    expect(await addPending(ctx, request())).toBe(false)
    expect(await listPending(ctx, "claude-code", SESSION)).toHaveLength(8)
  })

  test("an old request is dropped and its file removed", async () => {
    const { ctx, fs, clock } = memCtx()
    await addPending(ctx, request())
    await clock.sleep(PENDING_MAX_MS + 1)
    expect(await listPending(ctx, "claude-code", SESSION)).toEqual([])
    expect([...fs.files.keys()].some((path) => path.includes("/pending/"))).toBe(false)
  })

  test("a request whose hook process is gone is dropped, not listed and not answerable", async () => {
    const { ctx } = memCtx()
    const live = request()
    const gone = request()
    await addPending(ctx, live, { pid: process.pid })
    await addPending(ctx, gone, { pid: 2_000_000_000 })
    expect(await decide(ctx, "claude-code", SESSION, gone.id, { behavior: "allow" })).toBe(false)
    expect((await listPending(ctx, "claude-code", SESSION)).map((a) => a.id)).toEqual([live.id])
    expect(await takeDecision(ctx, "claude-code", SESSION, gone.id)).toBeNull()
  })

  test("a reused process id does not keep a card alive: its start time must match", async () => {
    const { ctx } = memCtx()
    const [start] = procStartChecked(process.pid)
    const mine = request()
    const reused = request()
    await addPending(ctx, mine, { pid: process.pid, ...(start ? { start } : {}) })
    await addPending(ctx, reused, { pid: process.pid, start: "Thu Jan  1 00:00:00 1970" })
    // Where `ps` cannot be read nothing tells the two apart, and both stay.
    const expected = start ? [mine.id] : [mine.id, reused.id].sort()
    expect((await listPending(ctx, "claude-code", SESSION)).map((a) => a.id).sort()).toEqual(
      expected,
    )
    if (start)
      expect(await decide(ctx, "claude-code", SESSION, reused.id, { behavior: "allow" })).toBe(
        false,
      )
  })

  test("the hook files its own process id with the request", async () => {
    const { ctx, clock, fs } = memCtx()
    await markViewing(ctx, "claude-code", SESSION)
    const asked = approvalRequest("claude-code", {
      session_id: SESSION,
      tool_name: "Bash",
      tool_input: { command: "bun test" },
    })
    expect(asked?.options.pid).toBe(process.pid)
    if (asked === null) throw new Error("fixture request")
    let filed: { pid?: number; start?: string } | undefined
    clock.at(clock.now() + 300, async () => {
      for (const [path, text] of fs.files) if (path.includes("/pending/")) filed = JSON.parse(text)
      const [row] = await listPending(ctx, "claude-code", SESSION)
      await decide(ctx, "claude-code", SESSION, row?.id as string, { behavior: "allow" })
    })
    await awaitApproval(ctx, asked)
    expect(filed?.pid).toBe(process.pid)
    const [start] = procStartChecked(process.pid)
    if (start) expect(filed?.start).toBe(start)
  })

  test("corrupt, foreign and misnamed files are dropped", async () => {
    const { ctx, fs } = memCtx()
    const good = request()
    await addPending(ctx, good)
    const dir = `${ctx.home}/approvals/claude-code-${keyOf(SESSION)}/pending`
    await fs.writeFile(`${dir}/${newApprovalId()}.json`, "{ not json")
    await fs.writeFile(`${dir}/${newApprovalId()}.json`, JSON.stringify({ approval: { id: 1 } }))
    // A valid request filed under another id, and one that names another agent.
    const stored = JSON.parse(await fs.readFile(`${dir}/${good.id}.json`))
    await fs.writeFile(`${dir}/${newApprovalId()}.json`, JSON.stringify(stored))
    const other = newApprovalId()
    await fs.writeFile(
      `${dir}/${other}.json`,
      JSON.stringify({ ...stored, approval: { ...stored.approval, id: other, agent: "codex" } }),
    )
    await fs.writeFile(
      `${dir}/${newApprovalId()}.json`,
      JSON.stringify({ ...stored, approval: { ...stored.approval, tool: "rm -rf" } }),
    )
    expect((await listPending(ctx, "claude-code", SESSION)).map((a) => a.id)).toEqual([good.id])
    expect((await fs.readdir(dir)).sort()).toEqual([`${good.id}.json`])
  })

  test("a request that names no valid id or session is refused", async () => {
    const { ctx, fs } = memCtx()
    expect(await addPending(ctx, request({ id: "../../x" }))).toBe(false)
    expect(await addPending(ctx, request({ session: "a/b" }))).toBe(false)
    expect(fs.files.size).toBe(0)
  })
})

describe("answers", () => {
  test("an answer is written for a waiting request and read once", async () => {
    const { ctx } = memCtx()
    const a = request()
    await addPending(ctx, a)
    expect(await takeDecision(ctx, "claude-code", SESSION, a.id)).toBeNull()
    expect(
      await decide(ctx, "claude-code", SESSION, a.id, { behavior: "allow", scope: "session" }),
    ).toBe(true)
    expect(await takeDecision(ctx, "claude-code", SESSION, a.id)).toEqual({
      behavior: "allow",
      scope: "session",
    })
    expect(await takeDecision(ctx, "claude-code", SESSION, a.id)).toBeNull()
  })

  test("an id nothing waits on, or one already answered, is refused", async () => {
    const { ctx } = memCtx()
    const a = request()
    expect(await decide(ctx, "claude-code", SESSION, a.id, { behavior: "allow" })).toBe(false)
    expect(await decide(ctx, "claude-code", SESSION, "../nope", { behavior: "allow" })).toBe(false)
    await addPending(ctx, a)
    expect(
      await decide(ctx, "claude-code", SESSION, a.id, { behavior: "deny", message: "no" }),
    ).toBe(true)
    expect(await decide(ctx, "claude-code", SESSION, a.id, { behavior: "allow" })).toBe(false)
    expect(await takeDecision(ctx, "claude-code", SESSION, a.id)).toEqual({
      behavior: "deny",
      message: "no",
    })
  })

  test("two answers at once: exactly one wins and the other is refused", async () => {
    const { ctx } = memCtx()
    const a = request()
    await addPending(ctx, a)
    const results = await Promise.all([
      decide(ctx, "claude-code", SESSION, a.id, { behavior: "allow" }),
      decide(ctx, "claude-code", SESSION, a.id, { behavior: "deny", message: "no" }),
      decide(ctx, "claude-code", SESSION, a.id, { behavior: "allow", scope: "session" }),
    ])
    expect(results.filter(Boolean)).toHaveLength(1)
    // The hook reads the winner once.
    expect(await takeDecision(ctx, "claude-code", SESSION, a.id)).not.toBeNull()
    expect(await takeDecision(ctx, "claude-code", SESSION, a.id)).toBeNull()
  })

  test("a session scope the agent cannot remember becomes a single allow", async () => {
    const { ctx } = memCtx()
    const a = request({ canAllowSession: false })
    await addPending(ctx, a)
    await decide(ctx, "claude-code", SESSION, a.id, { behavior: "allow", scope: "session" })
    expect(await takeDecision(ctx, "claude-code", SESSION, a.id)).toEqual({
      behavior: "allow",
      scope: "once",
    })
  })

  test("a session scope whose rule nobody knows becomes a single allow", async () => {
    const { ctx } = memCtx()
    const { remembers: _unsaid, ...one } = request()
    await addPending(ctx, one)
    const { id } = one
    await decide(ctx, "claude-code", SESSION, id, { behavior: "allow", scope: "session" })
    expect(await takeDecision(ctx, "claude-code", SESSION, id)).toEqual({
      behavior: "allow",
      scope: "once",
    })
  })

  test("a deny keeps a trimmed, bounded reason", async () => {
    const { ctx } = memCtx()
    const a = request()
    await addPending(ctx, a)
    await decide(ctx, "claude-code", SESSION, a.id, {
      behavior: "deny",
      message: `  ${"r".repeat(5_000)}  `,
    })
    const taken = await takeDecision(ctx, "claude-code", SESSION, a.id)
    expect(taken?.behavior).toBe("deny")
    expect(taken?.message?.length).toBe(2_000)
  })

  test("a bad decision is refused and nothing is written", async () => {
    const { ctx } = memCtx()
    const a = request()
    await addPending(ctx, a)
    const bad = { behavior: "maybe" } as unknown as { behavior: "allow" }
    expect(await decide(ctx, "claude-code", SESSION, a.id, bad)).toBe(false)
    expect(await takeDecision(ctx, "claude-code", SESSION, a.id)).toBeNull()
  })
})

describe("clearing", () => {
  test("clearPending drops one request and its answer", async () => {
    const { ctx } = memCtx()
    const a = request()
    const b = request()
    await addPending(ctx, a)
    await addPending(ctx, b)
    await decide(ctx, "claude-code", SESSION, a.id, { behavior: "allow" })
    await clearPending(ctx, "claude-code", SESSION, a.id)
    expect((await listPending(ctx, "claude-code", SESSION)).map((x) => x.id)).toEqual([b.id])
    expect(await takeDecision(ctx, "claude-code", SESSION, a.id)).toBeNull()
  })

  test("clearSession drops every request of the session and no other", async () => {
    const { ctx } = memCtx()
    await addPending(ctx, request())
    await addPending(ctx, request())
    await addPending(ctx, request({ session: "other" }))
    await clearSession(ctx, "claude-code", SESSION)
    expect(await listPending(ctx, "claude-code", SESSION)).toEqual([])
    expect(await listPending(ctx, "claude-code", "other")).toHaveLength(1)
    // A session nobody viewed has nothing to clear and nothing is created for it.
    await clearSession(ctx, "claude-code", "never-viewed")
  })

  test("clearCall drops only the call that went on, by id or by tool and input", async () => {
    const { ctx } = memCtx()
    const input = { command: "bun test" }
    const other = { command: "bun lint" }
    const byId = request()
    const byInput = request()
    const parallel = request({ target: "bun lint" })
    await addPending(ctx, byId, { toolUseId: "toolu_1", input })
    await addPending(ctx, byInput, { input })
    await addPending(ctx, parallel, { toolUseId: "toolu_2", input: other })
    await clearCall(ctx, "claude-code", SESSION, { toolUseId: "toolu_1", name: "Bash", input })
    // The id names the call; a request filed without one is matched by its tool and input.
    expect((await listPending(ctx, "claude-code", SESSION)).map((x) => x.id)).toEqual([parallel.id])
    await addPending(ctx, byInput, { input })
    // No id on either side: the tool and its input name the call.
    await clearCall(ctx, "claude-code", SESSION, { name: "Bash", input })
    expect((await listPending(ctx, "claude-code", SESSION)).map((x) => x.id)).toEqual([parallel.id])
    // The same tool with another input is another call.
    await clearCall(ctx, "claude-code", SESSION, { name: "Bash", input: { command: "ls" } })
    expect(await listPending(ctx, "claude-code", SESSION)).toHaveLength(1)
    expect(callHash(input)).not.toBe(callHash(other))
  })

  const beatFiles = (fs: { files: Map<string, string> }) =>
    [...fs.files.keys()].filter((path) => path.includes("/beats/"))

  test("clearPending, clearCall and clearSession remove the beat with the request", async () => {
    const { ctx, fs } = memCtx()
    const input = { command: "bun test" }
    const a = request()
    const b = request()
    const c = request()
    for (const added of [a, b, c]) await addPending(ctx, added, { toolUseId: added.id, input })
    for (const added of [a, b, c]) await beatPending(ctx, "claude-code", SESSION, added.id)
    expect(beatFiles(fs)).toHaveLength(3)
    await clearPending(ctx, "claude-code", SESSION, a.id)
    expect(beatFiles(fs)).toHaveLength(2)
    await clearCall(ctx, "claude-code", SESSION, { toolUseId: b.id, name: "Bash", input })
    expect(beatFiles(fs).map((path) => path.endsWith(`/${c.id}.json`))).toEqual([true])
    await clearSession(ctx, "claude-code", SESSION)
    expect(beatFiles(fs)).toEqual([])
  })

  test("a beat without its request is no request, and the next look removes it", async () => {
    const { ctx, clock, fs } = memCtx()
    const live = request()
    const other = request()
    await addPending(ctx, live)
    await addPending(ctx, other)
    await beatPending(ctx, "claude-code", SESSION, live.id)
    await beatPending(ctx, "claude-code", SESSION, other.id)
    // A beat that outlived its request, and a stray file in the beats folder.
    const orphan = newApprovalId()
    const dir = beatFiles(fs)[0]?.replace(/[^/]+$/, "") as string
    fs.files.set(`${dir}${orphan}.json`, '{"at":1}\n')
    fs.files.set(`${dir}notes.txt`, "x")
    expect(await beatPending(ctx, "claude-code", SESSION, orphan)).toBe(false)
    expect((await listPending(ctx, "claude-code", SESSION)).map((x) => x.id).sort()).toEqual(
      [live.id, other.id].sort(),
    )
    expect(
      beatFiles(fs)
        .map((path) => path.slice(dir.length))
        .sort(),
    ).toEqual([`${live.id}.json`, `${other.id}.json`].sort())
    // The orphan cannot be answered either.
    expect(await decide(ctx, "claude-code", SESSION, orphan, { behavior: "allow" })).toBe(false)
    // Time passes: the request expires, and its beat goes with it.
    await clock.sleep(PENDING_MAX_MS - 1_000)
    await beatPending(ctx, "claude-code", SESSION, live.id)
    await clock.sleep(2_000)
    expect(await listPending(ctx, "claude-code", SESSION)).toEqual([])
    expect(beatFiles(fs)).toEqual([])
  })
})

describe("what the agent asked", () => {
  test("tool kinds and targets follow the readers' rules", () => {
    expect(toolKindAndTarget("Bash", { command: "bun test" })).toEqual({
      tool: "shell",
      target: "bun test",
    })
    expect(toolKindAndTarget("Bash", { command: "qualitylayer plan validate" }).tool).toBe(
      "qualitylayer",
    )
    expect(toolKindAndTarget("exec_command", { cmd: ["bash", "-lc", "git status"] })).toEqual({
      tool: "shell",
      target: "bash -lc 'git status'",
    })
    expect(toolKindAndTarget("Write", { file_path: "/r/a.ts", content: "x" })).toEqual({
      tool: "write",
      target: "/r/a.ts",
    })
    expect(toolKindAndTarget("Edit", { file_path: "/r/a.ts" })).toEqual({
      tool: "edit",
      target: "/r/a.ts",
    })
    expect(
      toolKindAndTarget("apply_patch", {
        command:
          "*** Begin Patch\n*** Update File: src/a.ts\n+x\n*** Add File: src/b.ts\n+y\n*** End Patch",
      }),
    ).toEqual({ tool: "edit", target: "src/a.ts\nsrc/b.ts" })
    expect(toolKindAndTarget("WebFetch", { url: "https://example.com", prompt: "p" })).toEqual({
      tool: "web",
      target: "https://example.com\nprompt: p",
    })
    expect(toolKindAndTarget("Grep", { pattern: "TODO" })).toEqual({
      tool: "search",
      target: "TODO",
    })
    expect(toolKindAndTarget("mcp__memory__memory_save", {}).tool).toBe("mcp")
    expect(toolKindAndTarget("Task", { description: "look around" }).tool).toBe("subagent")
    expect(toolKindAndTarget("something_new", {}).tool).toBe("other")
    // OpenCode names what it asks about under `resources`.
    expect(toolKindAndTarget("bash", { resources: ["git push *"] })).toEqual({
      tool: "shell",
      target: "git push *",
    })
    expect(toolKindAndTarget("edit", { resources: ["src/a.ts"] })).toEqual({
      tool: "edit",
      target: "src/a.ts",
    })
  })

  test("only allow rules can be remembered for the session; modes and directories never", () => {
    const mode = { type: "setMode", mode: "acceptEdits", destination: "session" }
    const directories = { type: "addDirectories", directories: ["/"], destination: "session" }
    const deny = { ...SUGGESTION, behavior: "deny" }
    const bare = { type: "addRules", behavior: "allow", destination: "session" }
    expect(
      allowSuggestions([SUGGESTION, mode, directories, deny, bare, "x", null, { type: "other" }]),
    ).toEqual([{ ...SUGGESTION, destination: "session" }])
    // Its destination is the session whatever the agent suggested, and nothing else rides along.
    expect(allowSuggestions([{ ...SUGGESTION, destination: "userSettings", extra: "x" }])).toEqual([
      { ...SUGGESTION, destination: "session" },
    ])
    expect(allowSuggestions([mode, directories])).toEqual([])
    expect(allowSuggestions("nope")).toEqual([])
    expect(allowSuggestions(undefined)).toEqual([])
  })

  test("a request carries the session, kind, target and whether the session can remember it", () => {
    const base = { session_id: SESSION, tool_name: "Bash", tool_input: { command: "bun test" } }
    const plain = approvalRequest("claude-code", base)
    expect(plain?.session).toBe(SESSION)
    expect(plain?.approval).toMatchObject({
      agent: "claude-code",
      name: "Bash",
      tool: "shell",
      target: "bun test",
      canAllowSession: false,
    })
    expect(plain?.approval.id).toMatch(/^[a-f0-9]{32}$/)
    const withSuggestion = approvalRequest("codex", {
      ...base,
      permission_suggestions: [SUGGESTION],
    })
    expect(withSuggestion?.approval.canAllowSession).toBe(true)
    expect(withSuggestion?.suggestions).toEqual([{ ...SUGGESTION, destination: "session" }])
    expect(approvalRequest("opencode", base)?.approval.canAllowSession).toBe(false)
    // A mode or directory suggestion is no reason to offer "allow for this session".
    for (const agent of ["claude-code", "codex"] as const)
      expect(
        approvalRequest(agent, {
          ...base,
          permission_suggestions: [
            { type: "setMode", mode: "acceptEdits", destination: "session" },
            { type: "addDirectories", directories: ["/tmp"], destination: "session" },
          ],
        })?.approval.canAllowSession,
      ).toBe(false)
    expect(approvalRequest("claude-code", { tool_name: "Bash" })).toBeNull()
    expect(approvalRequest("claude-code", { session_id: SESSION })).toBeNull()
    expect(approvalRequest("claude-code", { session_id: "a b", tool_name: "Bash" })).toBeNull()
  })
})

describe("the hook's output", () => {
  const LOCAL = { ...SUGGESTION, destination: "localSettings" }
  const MODE = { type: "setMode", mode: "acceptEdits", destination: "userSettings" }

  test("allow once is a plain allow", () => {
    expect(JSON.stringify(hookOutput({ behavior: "allow", scope: "once" }, [LOCAL]))).toBe(
      '{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"allow"}}}',
    )
  })

  test("allow for the session forwards only the allow rules, kept to the session", () => {
    const DIRECTORIES = { type: "addDirectories", directories: ["/"], destination: "userSettings" }
    const DENY = { ...SUGGESTION, behavior: "deny" }
    expect(
      JSON.stringify(
        hookOutput({ behavior: "allow", scope: "session" }, [LOCAL, MODE, DIRECTORIES, DENY]),
      ),
    ).toBe(
      '{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"allow","updatedPermissions":[{"type":"addRules","rules":[{"toolName":"Bash","ruleContent":"bun test:*"}],"behavior":"allow","destination":"session"}]}}}',
    )
    // A mode or a directory alone is nothing to remember: a plain allow.
    expect(hookOutput({ behavior: "allow", scope: "session" }, [MODE, DIRECTORIES])).toEqual({
      hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow" } },
    })
    // Without a suggestion there is nothing to remember: a plain allow.
    expect(hookOutput({ behavior: "allow", scope: "session" }, [])).toEqual({
      hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow" } },
    })
  })

  test("deny carries the person's reason, and never permissions", () => {
    expect(
      JSON.stringify(hookOutput({ behavior: "deny", message: "Not that file" }, [LOCAL])),
    ).toBe(
      '{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"deny","message":"Not that file"}}}',
    )
    expect(JSON.stringify(hookOutput({ behavior: "deny" }, [LOCAL]))).toBe(
      '{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"deny"}}}',
    )
  })
})

describe("waiting for the person", () => {
  const ask = (agent: "claude-code" | "codex" = "claude-code") => {
    const asked = approvalRequest(agent, {
      session_id: SESSION,
      tool_name: "Bash",
      tool_use_id: "toolu_9",
      tool_input: { command: "bun test" },
      permission_suggestions: [SUGGESTION],
    })
    if (asked === null) throw new Error("fixture request")
    asked.approval.unanswered = "asks"
    return asked
  }

  test("a session nobody looks at returns at once and leaves nothing behind", async () => {
    const { ctx, fs, clock } = memCtx()
    const before = clock.now()
    expect(await awaitApproval(ctx, ask())).toBeNull()
    expect(clock.now()).toBe(before)
    expect(fs.files.size).toBe(0)
  })

  test("the person's answer comes back and the request is gone", async () => {
    const { ctx, clock } = memCtx()
    await markViewing(ctx, "claude-code", SESSION)
    const seen: PendingApproval[][] = []
    // The App keeps reading the session, then answers 1.6 seconds in.
    for (const at of [500, 1_000, 1_500])
      clock.at(clock.now() + at, () => markViewing(ctx, "claude-code", SESSION))
    clock.at(clock.now() + 1_600, async () => {
      seen.push(await listPending(ctx, "claude-code", SESSION))
      await decide(ctx, "claude-code", SESSION, seen[0]?.[0]?.id as string, {
        behavior: "allow",
        scope: "session",
      })
    })
    const answered = await awaitApproval(ctx, ask())
    expect(answered).toEqual({ behavior: "allow", scope: "session" })
    expect(seen[0]).toHaveLength(1)
    expect(seen[0]?.[0]).toMatchObject({
      name: "Bash",
      tool: "shell",
      target: "bun test",
      canAllowSession: true,
    })
    expect(await listPending(ctx, "claude-code", SESSION)).toEqual([])
  })

  test("a cut request, which the App cannot allow, holds the agent for a minute at most", async () => {
    const { ctx, clock } = memCtx()
    const start = clock.now()
    await markViewing(ctx, "claude-code", SESSION)
    for (let at = 1_000; at < 300_000; at += 1_000)
      clock.at(start + at, () => markViewing(ctx, "claude-code", SESSION))
    const cut = ask()
    cut.approval.target = "x".repeat(20_001)
    expect(await awaitApproval(ctx, cut)).toBeNull()
    expect(clock.now() - start).toBeGreaterThanOrEqual(CUT_WAIT_MS)
    expect(clock.now() - start).toBeLessThan(CUT_WAIT_MS + 2_000)
    expect(await listPending(ctx, "claude-code", SESSION)).toEqual([])
  })

  test("a request that could not be dropped is not said to be handed over", async () => {
    const { ctx, fs } = memCtx()
    const one = request({ target: "x".repeat(20_001) })
    await addPending(ctx, one)
    const remove = fs.remove
    fs.remove = async () => {
      throw new Error("read-only")
    }
    const hand = () => decide(ctx, "claude-code", SESSION, one.id, { behavior: "terminal" })
    expect(await hand()).toBe(false)
    fs.remove = remove
    expect(await hand()).toBe(true)
  })

  test("a request handed to the terminal ends the wait at once, so the agent's own dialog asks", async () => {
    const { ctx, clock } = memCtx()
    const start = clock.now()
    for (let at = 0; at < 60_000; at += 1_000)
      clock.at(start + at, () => markViewing(ctx, "claude-code", SESSION))
    clock.at(start + 1_600, async () => {
      const [row] = await listPending(ctx, "claude-code", SESSION)
      await decide(ctx, "claude-code", SESSION, row?.id as string, { behavior: "terminal" })
    })
    expect(await awaitApproval(ctx, ask())).toBeNull()
    expect(clock.now() - start).toBeLessThan(4_000)
  })

  test("a deny comes back with its reason", async () => {
    const { ctx, clock } = memCtx()
    await markViewing(ctx, "claude-code", SESSION)
    clock.at(clock.now() + 300, () => markViewing(ctx, "claude-code", SESSION))
    clock.at(clock.now() + 400, async () => {
      const [row] = await listPending(ctx, "claude-code", SESSION)
      await decide(ctx, "claude-code", SESSION, row?.id as string, {
        behavior: "deny",
        message: "Use the test script",
      })
    })
    expect(await awaitApproval(ctx, ask())).toEqual({
      behavior: "deny",
      message: "Use the test script",
    })
  })

  test("a view that closes hands the prompt back to the agent", async () => {
    const { ctx, clock, fs } = memCtx()
    await markViewing(ctx, "claude-code", SESSION)
    const start = clock.now()
    clock.at(start + 500, () => markViewing(ctx, "claude-code", SESSION))
    clock.at(start + 3_000, () => stopViewing(ctx, "claude-code", SESSION))
    expect(await awaitApproval(ctx, ask())).toBeNull()
    const waited = clock.now() - start
    expect(waited >= 3_000).toBe(true)
    expect(waited <= 3_500).toBe(true)
    expect(await listPending(ctx, "claude-code", SESSION)).toEqual([])
    expect([...fs.files.keys()].some((path) => path.includes("/decisions/"))).toBe(false)
  })

  // The view is open, but nothing there reads: a hidden page, a suspended or crashed browser.
  test("an open view that does not read hands the prompt back within the confirm window", async () => {
    const { ctx, clock, fs } = memCtx()
    await markViewing(ctx, "claude-code", SESSION)
    // Read a moment before the hook, which is not a read after its request.
    await clock.sleep(2_000)
    const start = clock.now()
    expect(await isOpen(ctx, "claude-code", SESSION)).toBe(true)
    expect(await awaitApproval(ctx, ask())).toBeNull()
    const waited = clock.now() - start
    expect(waited).toBeGreaterThanOrEqual(VIEW_CONFIRM_MS)
    expect(waited).toBeLessThanOrEqual(VIEW_CONFIRM_MS + 500)
    expect(await listPending(ctx, "claude-code", SESSION)).toEqual([])
    expect([...fs.files.keys()].some((path) => path.includes("/pending/"))).toBe(false)
    // Nothing closed the view; a later request tries again and hands back the same way.
    expect(await isOpen(ctx, "claude-code", SESSION)).toBe(true)
  })

  test("the request is filed before the wait, so a live view hears of it", async () => {
    const { ctx, clock, fs } = memCtx()
    await markViewing(ctx, "claude-code", SESSION)
    const start = clock.now()
    let first: number | undefined
    // The view's read, triggered by the file event right after the hook wrote its request.
    clock.at(start + 1, async () => {
      first = [...fs.files.keys()].filter((path) => path.includes("/pending/")).length
      await markViewing(ctx, "claude-code", SESSION)
    })
    clock.at(start + 600, async () => {
      const [row] = await listPending(ctx, "claude-code", SESSION)
      await decide(ctx, "claude-code", SESSION, row?.id as string, { behavior: "allow" })
    })
    expect(await awaitApproval(ctx, ask())).toEqual({ behavior: "allow", scope: "once" })
    expect(first).toBe(1)
  })

  test("an idle but live view keeps the prompt: the hook's beat makes it read, and the answer comes late", async () => {
    const { ctx, clock, fs } = memCtx()
    await markViewing(ctx, "claude-code", SESSION)
    const start = clock.now()
    const beats: number[] = []
    // Nothing reads except in answer to the hook's beat: the view hears the file change and reads.
    let seen = ""
    const watch = async () => {
      const files = [...fs.files.entries()].filter(
        ([path]) => path.includes("/pending/") || path.includes("/beats/"),
      )
      const state = files.map(([path, text]) => `${path}${text}`).join("|")
      if (files.length > 0 && state !== seen) {
        seen = state
        const beat = files.find(([path]) => path.includes("/beats/"))
        if (beat !== undefined) beats.push((JSON.parse(beat[1]) as { at: number }).at)
        await markViewing(ctx, "claude-code", SESSION)
      }
    }
    for (let at = 100; at < 62_000; at += 250) clock.at(start + at, watch)
    clock.at(start + 61_000, async () => {
      const [row] = await listPending(ctx, "claude-code", SESSION)
      await decide(ctx, "claude-code", SESSION, row?.id as string, { behavior: "deny" })
    })
    expect(await awaitApproval(ctx, ask())).toEqual({ behavior: "deny" })
    expect(clock.now() - start).toBeGreaterThanOrEqual(61_000)
    // The beat file moved about every HOOK_BEAT_MS, and each one renewed the lease.
    expect(beats.length).toBeGreaterThanOrEqual(Math.floor(61_000 / HOOK_BEAT_MS) - 1)
    for (let i = 1; i < beats.length; i++)
      expect((beats[i] as number) - (beats[i - 1] as number)).toBeLessThanOrEqual(
        HOOK_BEAT_MS + 500,
      )
  })

  test("renewals that stop mid-wait hand the prompt back once the lease has run out", async () => {
    const { ctx, clock, fs } = memCtx()
    const start = clock.now()
    await markViewing(ctx, "claude-code", SESSION)
    // The browser reads three times, then is suspended.
    const last = start + 2 * HOOK_BEAT_MS
    for (const at of [500, HOOK_BEAT_MS, 2 * HOOK_BEAT_MS])
      clock.at(start + at, () => markViewing(ctx, "claude-code", SESSION))
    expect(await awaitApproval(ctx, ask())).toBeNull()
    const gone = clock.now() - last
    expect(gone).toBeGreaterThanOrEqual(VIEW_LEASE_MS)
    expect(gone).toBeLessThanOrEqual(VIEW_LEASE_MS + 500)
    expect(await listPending(ctx, "claude-code", SESSION)).toEqual([])
    expect([...fs.files.keys()].some((path) => path.includes("/pending/"))).toBe(false)
  })

  test("the hook's own beat does not renew the lease", async () => {
    const { ctx, clock } = memCtx()
    const start = clock.now()
    await markViewing(ctx, "claude-code", SESSION)
    clock.at(start + 500, () => markViewing(ctx, "claude-code", SESSION))
    await awaitApproval(ctx, ask())
    expect((await readViewing(ctx, "claude-code", SESSION))?.at).toBe(start + 500)
  })

  test("a lease renewed every few seconds keeps the prompt until the time limit", async () => {
    const { ctx, clock } = memCtx()
    const start = clock.now()
    await markViewing(ctx, "claude-code", SESSION)
    // The view's reads, one for each beat of the hook.
    for (let at = 500; at < 60_000; at += HOOK_BEAT_MS)
      clock.at(start + at, () => markViewing(ctx, "claude-code", SESSION))
    expect(await awaitApproval(ctx, ask(), { maxMs: 60_000 })).toBeNull()
    expect(clock.now() - start).toBeGreaterThanOrEqual(60_000)
    expect(clock.now() - start).toBeLessThan(61_000)
    expect(await listPending(ctx, "claude-code", SESSION)).toEqual([])
  })

  test("the wait ends by itself after about nine minutes", async () => {
    const { ctx, clock } = memCtx()
    const start = clock.now()
    await markViewing(ctx, "claude-code", SESSION)
    for (let at = 500; at < WAIT_MAX_MS + 5_000; at += HOOK_BEAT_MS)
      clock.at(start + at, () => markViewing(ctx, "claude-code", SESSION))
    expect(await awaitApproval(ctx, ask())).toBeNull()
    expect(clock.now() - start).toBeGreaterThanOrEqual(WAIT_MAX_MS)
    expect(clock.now() - start).toBeLessThan(WAIT_MAX_MS + 1_000)
  })

  test("a request cleared elsewhere (answered in the terminal) ends the wait", async () => {
    const { ctx, clock } = memCtx()
    const start = clock.now()
    await markViewing(ctx, "claude-code", SESSION)
    clock.at(start + 500, () => markViewing(ctx, "claude-code", SESSION))
    clock.at(start + 3_000, () =>
      clearCall(ctx, "claude-code", SESSION, {
        toolUseId: "toolu_9",
        name: "Bash",
        input: { command: "bun test" },
      }),
    )
    expect(await awaitApproval(ctx, ask())).toBeNull()
    expect(clock.now() - start).toBeLessThan(5_000)
  })

  // The clear (PostToolUse, Stop...) lands inside a beat, once, at the named moment.
  for (const when of ["before", "after"] as const) {
    test(`a clear ${when} the beat's write ends the wait and brings nothing back`, async () => {
      const { ctx, clock, fs } = memCtx()
      await markViewing(ctx, "claude-code", SESSION)
      const start = clock.now()
      clock.at(start + 500, () => markViewing(ctx, "claude-code", SESSION))
      clock.at(start + 3_500, () => markViewing(ctx, "claude-code", SESSION))
      const asked = ask()
      const write = fs.atomicWrite
      let cleared = false
      fs.atomicWrite = async (path, content) => {
        const isBeat = path.includes("/beats/")
        if (isBeat && when === "before" && !cleared) {
          cleared = true
          await clearPending(ctx, "claude-code", SESSION, asked.approval.id)
        }
        await write(path, content)
        if (isBeat && when === "after" && !cleared) {
          cleared = true
          await clearPending(ctx, "claude-code", SESSION, asked.approval.id)
        }
      }
      expect(await awaitApproval(ctx, asked)).toBeNull()
      expect(cleared).toBe(true)
      // The beat that met the clear ended the wait; the next poll would have been too late.
      expect(clock.now() - start).toBeLessThanOrEqual(HOOK_BEAT_MS + 250)
      expect(await listPending(ctx, "claude-code", SESSION)).toEqual([])
      expect(
        await decide(ctx, "claude-code", SESSION, asked.approval.id, { behavior: "allow" }),
      ).toBe(false)
      expect(
        [...fs.files.keys()].filter((path) => /\/(pending|beats|decisions)\//.test(path)),
      ).toEqual([])
    })
  }

  test("a beat writes only its own file: the request keeps its bytes, and a cleared one stays gone", async () => {
    const { ctx, clock, fs } = memCtx()
    const added = request()
    await addPending(ctx, added)
    const file = [...fs.files.keys()].find((path) => path.includes("/pending/")) as string
    const before = fs.files.get(file)
    await clock.sleep(HOOK_BEAT_MS)
    expect(await beatPending(ctx, "claude-code", SESSION, added.id)).toBe(true)
    expect(fs.files.get(file)).toBe(before)
    const beats = [...fs.files.entries()].filter(([path]) => path.includes("/beats/"))
    expect(beats.map(([path]) => path.endsWith(`/beats/${added.id}.json`))).toEqual([true])
    expect(JSON.parse(beats[0]?.[1] as string)).toEqual({ at: clock.now() })
    // A beat is not a request: listing, deciding and the request count see the one request only.
    expect((await listPending(ctx, "claude-code", SESSION)).map((x) => x.id)).toEqual([added.id])
    await clearPending(ctx, "claude-code", SESSION, added.id)
    expect(await beatPending(ctx, "claude-code", SESSION, added.id)).toBe(false)
    expect(fs.files.has(file)).toBe(false)
    expect([...fs.files.keys()].some((path) => path.includes("/beats/"))).toBe(false)
    expect(await beatPending(ctx, "claude-code", SESSION, "not an id")).toBe(false)
  })

  test("another session's view does not open this one", async () => {
    const { ctx } = memCtx()
    await markViewing(ctx, "claude-code", "other")
    await markViewing(ctx, "codex", SESSION)
    expect(await awaitApproval(ctx, ask())).toBeNull()
  })
})

// Codex takes a hook without an answer to its reviewer, which may let the call through by itself.
describe("a request whose agent would not ask the person itself", () => {
  const codex = (over: Partial<PendingApproval> = {}) => {
    const asked = approvalRequest("codex", {
      session_id: SESSION,
      tool_name: "Bash",
      tool_input: { command: "rm x" },
    })
    if (asked === null) throw new Error("fixture request")
    Object.assign(asked.approval, { unanswered: "denied", ...over })
    return asked
  }
  /** The App reads every second from the moment the hook asks, until `until`. */
  const viewed = async (until: number, act?: (world: ReturnType<typeof memCtx>) => void) => {
    const world = memCtx()
    const { ctx, clock } = world
    const start = clock.now()
    await markViewing(ctx, "codex", SESSION)
    for (let at = 1_000; at <= until; at += 1_000)
      clock.at(start + at, () => markViewing(ctx, "codex", SESSION))
    act?.(world)
    return world
  }
  const denied = expect.objectContaining({ behavior: "deny" })

  test("is not handed to the terminal: it stays, and can still be answered", async () => {
    for (const unanswered of ["denied", "reviewer", undefined] as const) {
      const { ctx } = memCtx()
      const { approval } = codex({ unanswered })
      await addPending(ctx, { ...approval, session: SESSION })
      const answer = (behavior: "terminal" | "allow") =>
        decide(ctx, "codex", SESSION, approval.id, { behavior })
      expect(await answer("terminal")).toBe(false)
      expect(await listPending(ctx, "codex", SESSION)).toHaveLength(1)
      expect(await answer("allow")).toBe(true)
    }
  })

  test("is refused with words the agent reads when the person saw it and did not allow it", async () => {
    // The view closed for good, the time ran out, the record went, and a failure in between.
    const ends = [
      await viewed(5_000, ({ ctx, clock }) => {
        clock.at(clock.now() + 5_100, () => stopViewing(ctx, "codex", SESSION))
      }),
      await viewed(WAIT_MAX_MS + 5_000),
      await viewed(20_000, ({ ctx, clock }) => {
        clock.at(clock.now() + 5_100, () => clearSession(ctx, "codex", SESSION))
      }),
      await viewed(20_000, ({ ctx, clock }) => {
        clock.at(clock.now() + 5_100, () => {
          ctx.fs.exists = async () => {
            throw new Error("disk")
          }
        })
      }),
    ]
    for (const { ctx } of ends) {
      const answer = await awaitApproval(ctx, codex())
      expect(answer).toEqual(denied)
      expect(answer?.message).toContain("nobody allowed it in QualityLayer")
    }
  })

  test("is refused after a minute when it is too long to be read here", async () => {
    const { ctx, clock } = await viewed(300_000)
    const start = clock.now()
    const answer = await awaitApproval(ctx, codex({ target: "x".repeat(20_001) }))
    expect(answer).toEqual(denied)
    expect(answer?.message).toContain("too long for the person to read")
    expect(clock.now() - start).toBeLessThan(CUT_WAIT_MS + 2_000)
  })

  test("a page that closes does not end it while another one still shows it", async () => {
    const { ctx } = await viewed(20_000, ({ ctx, clock }) => {
      const start = clock.now()
      clock.at(start + 3_100, () => stopViewing(ctx, "codex", SESSION))
      clock.at(start + 9_100, async () => {
        const [row] = await listPending(ctx, "codex", SESSION)
        await decide(ctx, "codex", SESSION, row?.id as string, { behavior: "allow" })
      })
    })
    expect(await awaitApproval(ctx, codex())).toEqual({ behavior: "allow", scope: "once" })
  })

  test("is refused when the page closes before the first look for an answer", async () => {
    const { ctx, clock } = memCtx()
    await markViewing(ctx, "codex", SESSION)
    clock.at(clock.now() + 50, () => markViewing(ctx, "codex", SESSION))
    clock.at(clock.now() + 100, () => stopViewing(ctx, "codex", SESSION))
    expect(await awaitApproval(ctx, codex())).toEqual(denied)
    // Closed means closed: the next call is the agent's own matter again.
    expect(await awaitApproval(ctx, codex())).toBeNull()
  })

  test("is refused when only a task's row showed it, which renews no view", async () => {
    const { ctx, clock } = memCtx()
    await markViewing(ctx, "codex", SESSION)
    await clock.sleep(60_000)
    let shown = 0
    clock.at(clock.now() + 1_000, async () => {
      shown = (await listPending(ctx, "codex", SESSION)).length
    })
    expect(await awaitApproval(ctx, codex())).toEqual(denied)
    expect(shown).toBe(1)
  })

  test("a page that crashed costs one refusal, not every later call", async () => {
    const { ctx, clock } = memCtx()
    await markViewing(ctx, "codex", SESSION)
    await clock.sleep(VIEW_LEASE_MS + 1_000)
    const start = clock.now()
    expect(await awaitApproval(ctx, codex())).toEqual(denied)
    expect(clock.now() - start).toBeLessThanOrEqual(VIEW_CONFIRM_MS + 500)
    const asked = clock.now()
    expect(await awaitApproval(ctx, codex())).toBeNull()
    expect(clock.now()).toBe(asked)
    // A page that is still there says so with its next read.
    await markViewing(ctx, "codex", SESSION)
    expect(await isOpen(ctx, "codex", SESSION)).toBe(true)
  })

  test("goes on as without QualityLayer where no view was open, or the person chose the reviewer", async () => {
    const { ctx, fs } = memCtx()
    expect(await awaitApproval(ctx, codex())).toBeNull()
    expect(fs.files.size).toBe(0)
    const chosen = await viewed(5_000, ({ ctx, clock }) => {
      clock.at(clock.now() + 5_100, () => stopViewing(ctx, "codex", SESSION))
    })
    expect(await awaitApproval(chosen.ctx, codex({ unanswered: "reviewer" }))).toBeNull()
  })
})
