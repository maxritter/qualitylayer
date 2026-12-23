import { afterEach, expect, test } from "bun:test"
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { boardCmd } from "../../src/cli/commands/board.ts"
import { changeBoard } from "../../src/core/board/actions.ts"
import { readRemoteCheckouts } from "../../src/core/board/repo-match.ts"
import { readLedger } from "../../src/core/board/store.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import type { RunRecord, StartRequest } from "../../src/core/run/contracts.ts"
import { markMerged, recordApproval } from "../../src/core/ship/landing.ts"
import { loadTask, registerProject, saveStage } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import { writeLock } from "../../src/server/lock.ts"
import { createMachines, type Link } from "../../src/server/machines/manager.ts"
import { addMachine, removeMachine } from "../../src/server/machines/store.ts"
import type { RunAttachments } from "../../src/server/runs.ts"
import { createHandler } from "../../src/server/serve.ts"
import { Sessions } from "../../src/server/sessions.ts"
import { Hub } from "../../src/server/watch.ts"
import { admitted } from "../helpers/admission.ts"
import { atTerminal, underItsAgent } from "../helpers/processesAbove.ts"

const MAC_TOKEN = "mac-controlling-token"
const REMOTE_TOKEN = "remote-gpu-box-token"
const cleanups: (() => Promise<void> | void)[] = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

async function git(cwd: string, ...args: string[]) {
  const proc = Bun.spawn(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" })
  const [out, err, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ])
  if (code !== 0) throw new Error(`git ${args.join(" ")} failed: ${err || out}`)
  return out.trim()
}

async function setupTwoMachines(opts?: {
  macAgents?: ("claude" | "codex")[]
  remoteAgents?: ("claude" | "codex")[]
  delayRemoteDispatchMs?: number
  dispatchTimeoutMs?: number
}) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "ql-multi-machine-")))
  cleanups.push(() => rm(root, { recursive: true, force: true }))

  // Shared bare origin repo
  const bare = join(root, "origin.git")
  await mkdir(bare, { recursive: true })
  await git(bare, "init", "--bare", "-b", "main")

  // Controlling Mac checkout
  const macHome = join(root, "mac-home", ".qualitylayer")
  const macBin = join(root, "mac-bin")
  const macRepoDir = join(root, "mac-repo")
  await mkdir(macHome, { recursive: true })
  await mkdir(macBin, { recursive: true })
  await mkdir(macRepoDir, { recursive: true })
  await git(macRepoDir, "init", "-b", "main")
  await git(macRepoDir, "config", "user.email", "max@example.com")
  await git(macRepoDir, "config", "user.name", "Max")
  await writeFile(join(macRepoDir, "README.md"), "shared\n")
  await git(macRepoDir, "add", "README.md")
  await git(macRepoDir, "commit", "-m", "initial")
  await git(macRepoDir, "remote", "add", "origin", bare)
  await git(macRepoDir, "push", "-u", "origin", "main")
  await git(macRepoDir, "checkout", "-b", "dev")
  await writeFile(join(macRepoDir, "dev.txt"), "origin-dev-v1\n")
  await git(macRepoDir, "add", "dev.txt")
  await git(macRepoDir, "commit", "-m", "dev branch")
  const devSha = await git(macRepoDir, "rev-parse", "HEAD")
  await git(macRepoDir, "push", "-u", "origin", "dev")

  // Remote Machine B clone (different path, dirty main checkout)
  const remoteHome = join(root, "remote-home", ".qualitylayer")
  const remoteBin = join(root, "remote-bin")
  const remoteRepoDir = join(root, "gpu-box-checkout")
  await mkdir(remoteHome, { recursive: true })
  await mkdir(remoteBin, { recursive: true })
  await git(root, "clone", bare, remoteRepoDir)
  await git(remoteRepoDir, "config", "user.email", "gpu@example.com")
  await git(remoteRepoDir, "config", "user.name", "GPU")
  await git(remoteRepoDir, "checkout", "main")
  await writeFile(join(remoteRepoDir, "README.md"), "remote-dirty-wip\n")

  // Install fake agent binaries per machine
  const macEnv: Record<string, string> = {
    HOME: join(root, "mac-home"),
    QUALITYLAYER_HOME: macHome,
    PATH: `${macBin}:${process.env.PATH ?? ""}`,
  }
  const remoteEnv: Record<string, string> = {
    HOME: join(root, "remote-home"),
    QUALITYLAYER_HOME: remoteHome,
    PATH: `${remoteBin}:${process.env.PATH ?? ""}`,
  }

  const fakeAgent = async (dir: string, kind: "claude" | "codex") => {
    const file = join(dir, kind)
    const ver = kind === "claude" ? "2.0.0 (Claude Code)" : "codex-cli 0.50.0"
    await writeFile(file, `#!/bin/sh\necho "${ver}"\n`, { mode: 0o755 })
    return file
  }

  for (const a of opts?.macAgents ?? ["claude"]) {
    const p = await fakeAgent(macBin, a)
    macEnv[a === "claude" ? "QUALITYLAYER_CLAUDE_BIN" : "QUALITYLAYER_CODEX_BIN"] = p
  }
  // Explicitly point unconfigured agents at a nonexistent binary so host PATH doesn't leak in
  if (!(opts?.macAgents ?? ["claude"]).includes("codex")) {
    macEnv.QUALITYLAYER_CODEX_BIN = join(macBin, "missing-codex")
  }
  if (!(opts?.macAgents ?? ["claude"]).includes("claude")) {
    macEnv.QUALITYLAYER_CLAUDE_BIN = join(macBin, "missing-claude")
  }

  for (const a of opts?.remoteAgents ?? ["claude", "codex"]) {
    const p = await fakeAgent(remoteBin, a)
    remoteEnv[a === "claude" ? "QUALITYLAYER_CLAUDE_BIN" : "QUALITYLAYER_CODEX_BIN"] = p
  }
  if (!(opts?.remoteAgents ?? ["claude", "codex"]).includes("codex")) {
    remoteEnv.QUALITYLAYER_CODEX_BIN = join(remoteBin, "missing-codex")
  }
  if (!(opts?.remoteAgents ?? ["claude", "codex"]).includes("claude")) {
    remoteEnv.QUALITYLAYER_CLAUDE_BIN = join(remoteBin, "missing-claude")
  }

  const macCtx = realCtx({ cwd: macRepoDir, env: macEnv })
  const remoteCtx = realCtx({ cwd: remoteRepoDir, env: remoteEnv })

  const macRepoRes = await resolveRepo(macCtx)
  const remoteRepoRes = await resolveRepo(remoteCtx)
  if (!macRepoRes.ok || !remoteRepoRes.ok) throw new Error("repo resolve failed")
  await registerProject(macCtx, macRepoRes.data)
  await registerProject(remoteCtx, remoteRepoRes.data)

  // Start real Remote Machine B HTTP server
  const remoteRuns: { req: StartRequest; attachments: { name: string; bytes: Uint8Array }[] }[] = []
  const remoteHub = new Hub()
  const fakeRemoteRuns = {
    route: async () => new Response(null, { status: 404 }),
    startScheduled: async (
      req: StartRequest,
      attachments: { name: string; bytes: Uint8Array }[] = [],
    ) => {
      remoteRuns.push({ req, attachments })
      return {
        id: `remote-run-${remoteRuns.length}`,
        status: "running",
        task: req.purpose.kind === "task" ? req.purpose.task : undefined,
      } as Pick<RunRecord, "id" | "status" | "error" | "task"> as RunRecord
    },
    dispose: () => {},
    stop: async () => {},
  } as unknown as RunAttachments

  const remotePortHolder = { port: 0 }
  let remoteHandler!: (req: Request) => Promise<Response>
  const remoteServer = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: async (req) => {
      const url = new URL(req.url)
      if (
        opts?.delayRemoteDispatchMs &&
        url.pathname === "/api/board/remote-dispatch" &&
        req.method === "POST"
      ) {
        // Trigger the actual remote dispatch first, then delay the HTTP response past client timeout
        const response = await remoteHandler(req)
        await Bun.sleep(opts.delayRemoteDispatchMs)
        return response
      }
      return remoteHandler(req)
    },
  })
  remotePortHolder.port = remoteServer.port as number
  remoteHandler = createHandler(
    admitted(remoteCtx),
    { port: remotePortHolder.port, token: REMOTE_TOKEN, sessions: new Sessions(remoteCtx) },
    remoteHub,
    { runs: fakeRemoteRuns },
  )
  cleanups.push(() => remoteServer.stop(true))

  // Pair Machine B on Controlling Mac
  const added = await addMachine(macCtx, { name: "gpu-box", target: "max@gpu-box" })
  if (typeof added === "string") throw new Error(added)

  let dropLink: (() => void) | null = null
  let allowConnect = true
  const macHub = new Hub()
  const machines = createMachines(
    macCtx,
    { port: 49350, token: MAC_TOKEN, sessions: new Sessions(macCtx) },
    () => {
      macHub.publish({ type: "machines-changed" })
    },
    async (): Promise<Link> => {
      if (!allowConnect) throw new Error("machine offline")
      let resolveEnded!: () => void
      const ended = new Promise<void>((r) => {
        resolveEnded = r
      })
      dropLink = resolveEnded
      return {
        end: { host: "127.0.0.1", port: remotePortHolder.port },
        machineHost: `127.0.0.1:${remotePortHolder.port}`,
        key: REMOTE_TOKEN,
        listenPort: 0,
        ended,
        close: () => {},
      }
    },
    () => () => {},
  )
  cleanups.push(() => machines.stop())
  await machines.start()

  // Start Controlling Mac handler with watchBoards + board-mirror wired in
  const macRuns: { req: StartRequest; attachments: { name: string; bytes: Uint8Array }[] }[] = []
  const fakeMacRuns = {
    route: async () => new Response(null, { status: 404 }),
    startScheduled: async (
      req: StartRequest,
      attachments: { name: string; bytes: Uint8Array }[] = [],
    ) => {
      macRuns.push({ req, attachments })
      return {
        id: `mac-run-${macRuns.length}`,
        status: "running",
        task: req.purpose.kind === "task" ? req.purpose.task : undefined,
      } as Pick<RunRecord, "id" | "status" | "error" | "task"> as RunRecord
    },
    dispose: () => {},
    stop: async () => {},
  } as unknown as RunAttachments

  const macGuard = { port: 49350, token: MAC_TOKEN, sessions: new Sessions(macCtx) }
  const macHandler = createHandler(admitted(macCtx), macGuard, macHub, {
    machines,
    runs: fakeMacRuns,
    boardRemoteTimeoutMs: opts?.dispatchTimeoutMs,
  })
  cleanups.push(() => macHandler.close?.())

  const macReq = (path: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers)
    headers.set("host", "127.0.0.1:49350")
    headers.set("x-qualitylayer-token", MAC_TOKEN)
    return macHandler(new Request(`http://127.0.0.1:49350${path}`, { ...init, headers }))
  }

  const waitForCard = async (
    cardId: string,
    pred: (c: ReturnType<typeof Object.values>[number]) => boolean,
    maxWaitMs = 20_000,
  ) => {
    const deadline = Date.now() + maxWaitMs
    while (Date.now() < deadline) {
      const db = await readLedger(macCtx, macRepoRes.data)
      const card = db.cards.find((c) => c.id === cardId)
      if (card && pred(card)) return card
      await Bun.sleep(40)
    }
    const db = await readLedger(macCtx, macRepoRes.data)
    throw new Error(
      `Timed out waiting for ${cardId}; current: ${JSON.stringify(db.cards.find((c) => c.id === cardId))}`,
    )
  }

  return {
    macCtx,
    remoteCtx,
    macRepo: macRepoRes.data,
    remoteRepo: remoteRepoRes.data,
    remoteRepoDir,
    devSha,
    machineId: added.id,
    machines,
    macHub,
    remoteHub,
    macRuns,
    remoteRuns,
    macReq,
    waitForCard,
    disconnectRemote: () => {
      allowConnect = false
      dropLink?.()
    },
    reconnectRemote: () => {
      allowConnect = true
      machines.retry(added.id)
    },
  }
}

test("A2 & A5: remote dispatch builds off origin/dev without touching dirty checkout, mirrors live SSE progress, and survives offline/reconnect", async () => {
  const world = await setupTwoMachines()

  // Targets API reports local + connected gpu-box with matched repo and branches
  const targetsRes = await world.macReq(`/api/projects/${world.macRepo.id}/board/targets`)
  if (targetsRes.status !== 200)
    throw new Error(`targets ${targetsRes.status}: ${await targetsRes.text()}`)
  expect(targetsRes.status).toBe(200)
  const targets = (await targetsRes.json()) as {
    ok: boolean
    machines: {
      id: string
      connected: boolean
      agents: string[]
      selected: { root: string } | null
    }[]
  }
  expect(targets.ok).toBe(true)
  expect(targets.machines).toHaveLength(1)
  expect(targets.machines[0]?.connected).toBe(true)
  expect(targets.machines[0]?.selected?.root).toBe(world.remoteRepo.root)

  // Start a card targeting gpu-box on branch dev
  const startRes = await world.macReq(`/api/projects/${world.macRepo.id}/board`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      op: "start",
      revision: 0,
      title: "Build GPU inference worker",
      agent: "claude-code",
      machine: world.machineId,
      branch: "dev",
    }),
  })
  expect(startRes.status).toBe(200)

  // Wait for Mac board to reflect active remote task
  const active = await world.waitForCard("B-1", (c) => c.state === "active" && !!c.remote?.task)
  expect(active.remote?.machine).toBe(world.machineId)
  expect(active.remote?.branch).toBe("dev")
  expect(world.remoteRuns).toHaveLength(1)
  expect(world.macRuns).toHaveLength(0)

  // Remote main checkout stayed dirty on main; worktree is at origin/dev
  const activeRemote = active.remote
  if (!activeRemote?.worktreePath) throw new Error("expected remote worktreePath")
  expect(await git(world.remoteRepoDir, "branch", "--show-current")).toBe("main")
  expect(await readFile(join(world.remoteRepoDir, "README.md"), "utf8")).toBe("remote-dirty-wip\n")
  expect(await git(activeRemote.worktreePath, "rev-parse", "HEAD")).toBe(world.devSha)

  // Live SSE mirror: advance remote task to implement -> Mac Board updates automatically
  const [, slug] = activeRemote.task.split("~")
  if (!slug) throw new Error("expected slug")
  const wtRepo = await resolveRepo({
    ...world.remoteCtx,
    env: { ...world.remoteCtx.env, cwd: () => activeRemote.worktreePath ?? "" },
  })
  if (!wtRepo.ok) throw new Error(wtRepo.error.message)
  const remoteTask = await loadTask(world.remoteCtx, wtRepo.data, slug)
  if (!remoteTask) throw new Error("remote task missing")
  await saveStage(world.remoteCtx, remoteTask, "implement")
  world.remoteHub.publish({ type: "task-changed", path: remoteTask.dir })

  const building = await world.waitForCard("B-1", (c) => c.stage === "implement")
  expect(building.state).toBe("active")
  expect(building.status).toBe("Building")

  // Disconnect Machine B: status stays preserved (never "Workflow unavailable"), offline archive refused
  world.disconnectRemote()
  for (let i = 0; i < 40 && world.machines.list()[0]?.state === "connected"; i++)
    await Bun.sleep(20)
  const boardOffline = (await (
    await world.macReq(`/api/projects/${world.macRepo.id}/board`)
  ).json()) as { revision: number; cards: { id: string; state: string; status: string }[] }
  expect(boardOffline.cards[0]?.state).toBe("active")
  expect(boardOffline.cards[0]?.status).toBe("Building")

  const archiveOffline = await world.macReq(`/api/projects/${world.macRepo.id}/board`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      op: "archive-task",
      id: "B-1",
      ref: activeRemote.task,
      revision: boardOffline.revision,
    }),
  })
  const archiveOfflineBody = (await archiveOffline.json()) as {
    ok: boolean
    error?: { message: string }
  }
  expect(archiveOfflineBody.ok).toBe(false)
  expect(archiveOfflineBody.error?.message).toMatch(/offline/i)

  // Reconnect Machine B after task moves to verify -> catches up automatically
  const refreshed = await loadTask(world.remoteCtx, wtRepo.data, slug)
  if (!refreshed) throw new Error("expected refreshed task")
  await saveStage(world.remoteCtx, refreshed, "verify")
  world.reconnectRemote()

  const verifying = await world.waitForCard("B-1", (c) => c.stage === "verify")
  expect(verifying.status).toBe("Verifying")
})

test("A3: mid-flight HTTP timeout on remote-dispatch reconciles by sticky key without double launch", async () => {
  const world = await setupTwoMachines({
    delayRemoteDispatchMs: 350,
    dispatchTimeoutMs: 60,
  })

  await world.macReq(`/api/projects/${world.macRepo.id}/board`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      op: "start",
      revision: 0,
      title: "Timeout reconciliation test",
      agent: "claude-code",
      machine: world.machineId,
      branch: "dev",
    }),
  })

  // Despite POST timing out at 60ms, sticky key reconciliation recovers the single started run
  const recovered = await world.waitForCard(
    "B-1",
    (c) => c.state === "active" && !!c.remote?.task,
    5000,
  )
  expect(recovered.remote?.machine).toBe(world.machineId)
  expect(world.remoteRuns).toHaveLength(1)
})

test("A4: Machine-B-only agent dispatches, parallel slots run independently, and cross-machine dependsOn waits for landing", async () => {
  const world = await setupTwoMachines({
    macAgents: ["claude"],
    remoteAgents: ["codex"], // codex ONLY on Machine B, NOT on Mac!
  })

  // Start B-1 on Mac (claude-code) AND B-2 on Machine B (codex — not installed on Mac!)
  await changeBoard(
    world.macCtx,
    world.macRepo,
    { op: "start", title: "Local Mac task", agent: "claude-code" },
    "You",
  )
  await changeBoard(
    world.macCtx,
    world.macRepo,
    {
      op: "start",
      title: "Remote Codex-only task",
      agent: "codex",
      machine: world.machineId,
      branch: "dev",
    },
    "You",
  )
  // B-3 depends on B-1 (cross-machine: B-1 is local, B-3 is on Machine B)
  await changeBoard(
    world.macCtx,
    world.macRepo,
    {
      op: "start",
      title: "Dependent remote task",
      agent: "codex",
      machine: world.machineId,
      branch: "dev",
      dependsOn: "B-1",
    },
    "You",
  )
  world.macHub.publish({ type: "task-changed", path: `${world.macRepo.id}/board.json` })
  // Publish exact board path to wake watchBoards
  const { boardFile } = await import("../../src/core/board/store.ts")
  world.macHub.publish({ type: "task-changed", path: boardFile(world.macCtx, world.macRepo) })

  // Both B-1 (Mac) and B-2 (Machine B, codex-only) become active in parallel!
  const b1 = await world.waitForCard("B-1", (c) => c.state === "active")
  const b2 = await world.waitForCard("B-2", (c) => c.state === "active" && !!c.remote?.task)
  expect(world.macRuns).toHaveLength(1)
  expect(world.remoteRuns).toHaveLength(1)
  expect(b2.agent).toBe("codex")

  // Free Machine B's planning slot by moving B-2 to implement
  const b2Remote = b2.remote
  if (!b2Remote?.worktreePath) throw new Error("expected b2 remote")
  const [, b2Slug] = b2Remote.task.split("~")
  if (!b2Slug) throw new Error("expected b2 slug")
  const b2WtRepo = await resolveRepo({
    ...world.remoteCtx,
    env: { ...world.remoteCtx.env, cwd: () => b2Remote.worktreePath ?? "" },
  })
  if (!b2WtRepo.ok) throw new Error(b2WtRepo.error.message)
  const b2Task = await loadTask(world.remoteCtx, b2WtRepo.data, b2Slug)
  if (!b2Task) throw new Error("expected b2 task")
  await saveStage(world.remoteCtx, b2Task, "implement")
  world.remoteHub.publish({ type: "task-changed", path: b2Task.dir })
  await world.waitForCard("B-2", (c) => c.stage === "implement")

  // Ship B-1 on a feature branch WITHOUT landing/merging it yet
  await git(world.macRepo.root, "checkout", "-b", "feat/b1-unmerged")
  await writeFile(join(world.macRepo.root, "b1.txt"), "unmerged\n")
  await git(world.macRepo.root, "add", "b1.txt")
  await git(world.macRepo.root, "commit", "-m", "b1 work")
  const [, b1Slug] = (b1.task ?? "").split("~")
  if (!b1Slug) throw new Error("expected b1 slug")
  const b1Task = await loadTask(world.macCtx, world.macRepo, b1Slug)
  if (!b1Task) throw new Error("expected b1 task")
  await recordApproval(world.macCtx, b1Task, "feat/b1-unmerged")
  await saveStage(world.macCtx, b1Task, "shipped")
  world.macHub.publish({ type: "task-changed", path: boardFile(world.macCtx, world.macRepo) })

  await world.waitForCard("B-1", (c) => c.state === "shipped")
  // Give scheduler a moment — B-3 MUST STILL BE SCHEDULED because B-1 is not landed yet!
  await Bun.sleep(250)
  const ledgerBeforeLand = await readLedger(world.macCtx, world.macRepo)
  expect(ledgerBeforeLand.cards.find((c) => c.id === "B-3")?.state).toBe("scheduled")

  // Now mark B-1 as merged (landed) -> B-3 automatically starts on Machine B!
  const reloadedB1 = await loadTask(world.macCtx, world.macRepo, b1Slug)
  if (!reloadedB1) throw new Error("expected reloaded b1")
  await markMerged(world.macCtx, reloadedB1)
  world.macHub.publish({ type: "task-changed", path: boardFile(world.macCtx, world.macRepo) })

  const b3 = await world.waitForCard("B-3", (c) => c.state === "active" && !!c.remote?.task)
  expect(b3.remote?.machine).toBe(world.machineId)
  expect(world.remoteRuns).toHaveLength(2)

  // Also test: Machine C with a failed+attempted claim does NOT block Mac or Machine B,
  // AND a remote parent (B-2 on Machine B) with a local dependent (B-4 on Mac) waits until B-2 lands!
  const { transact } = await import("../../src/core/board/store.ts")
  await transact(world.macCtx, world.macRepo, async (db) => {
    db.cards.push({
      id: "B-99",
      title: "Stuck on Machine C",
      priority: "normal",
      agent: "codex",
      machine: "machine-c",
      context: [],
      state: "failed",
      error: "Start confirmation was lost.",
      updated: Date.now(),
    })
    db.claims["B-99"] = {
      root: world.macRepo.root,
      key: "board:stuck-c",
      agent: "codex",
      machine: "machine-c",
      attempted: true,
    }
    db.revision++
  })

  // Ship B-2 on Machine B (unmerged) and schedule local B-4 depending on B-2
  const b2ForShip = await loadTask(world.remoteCtx, b2WtRepo.data, b2Slug)
  if (!b2ForShip) throw new Error("expected b2 task for ship")
  await writeFile(join(b2Remote.worktreePath, "b2.txt"), "b2-remote-work\n")
  await git(b2Remote.worktreePath, "add", "b2.txt")
  await git(b2Remote.worktreePath, "commit", "-m", "b2 remote work")
  await recordApproval(
    world.remoteCtx,
    b2ForShip,
    await git(b2Remote.worktreePath, "branch", "--show-current"),
  )
  await saveStage(world.remoteCtx, b2ForShip, "shipped")
  world.remoteHub.publish({ type: "task-changed", path: b2ForShip.dir })
  await world.waitForCard("B-2", (c) => c.state === "shipped")

  await changeBoard(
    world.macCtx,
    world.macRepo,
    { op: "start", title: "Local child of remote B-2", agent: "claude-code", dependsOn: "B-2" },
    "You",
  )
  world.macHub.publish({ type: "task-changed", path: boardFile(world.macCtx, world.macRepo) })

  // B-4 MUST stay scheduled while remote B-2 is shipped-but-unmerged
  await Bun.sleep(250)
  const beforeRemoteLand = await readLedger(world.macCtx, world.macRepo)
  expect(beforeRemoteLand.cards.find((c) => c.id === "B-4")?.state).toBe("scheduled")

  // Mark remote B-2 merged -> SSE wakes Mac -> B-4 launches locally (unaffected by Machine C's failed claim!)
  const b2Reload = await loadTask(world.remoteCtx, b2WtRepo.data, b2Slug)
  if (!b2Reload) throw new Error("expected b2Reload")
  await markMerged(world.remoteCtx, b2Reload)
  world.remoteHub.publish({ type: "task-changed", path: b2Reload.dir })

  const b4 = await world.waitForCard("B-4", (c) => c.state === "active")
  expect(b4.machine).toBeUndefined()
  expect(world.macRuns).toHaveLength(2)
})

test("Verify fix: retry after remote failure mints a fresh key and withdraw releases a remote claim", async () => {
  const world = await setupTwoMachines()

  // Start B-1 on a branch that does NOT exist on origin yet -> fails cleanly on remote
  await world.macReq(`/api/projects/${world.macRepo.id}/board`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      op: "start",
      revision: 0,
      title: "Retry missing branch",
      agent: "claude-code",
      machine: world.machineId,
      branch: "feature-late",
    }),
  })
  const failed = await world.waitForCard("B-1", (c) => c.state === "failed")
  expect(failed.error).toContain("origin/feature-late")

  // Now push feature-late to origin, then call op: "retry" (must NOT replay cached failed receipt!)
  await git(world.macRepo.root, "checkout", "-b", "feature-late")
  await writeFile(join(world.macRepo.root, "late.txt"), "pushed\n")
  await git(world.macRepo.root, "add", "late.txt")
  await git(world.macRepo.root, "commit", "-m", "late branch")
  await git(world.macRepo.root, "push", "-u", "origin", "feature-late")

  const ledgerBeforeRetry = await readLedger(world.macCtx, world.macRepo)
  const retryRes = await world.macReq(`/api/projects/${world.macRepo.id}/board`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ op: "retry", id: "B-1", revision: ledgerBeforeRetry.revision }),
  })
  expect(retryRes.status).toBe(200)

  const started = await world.waitForCard("B-1", (c) => c.state === "active" && !!c.remote?.task)
  expect(started.remote?.branch).toBe("feature-late")
  expect(world.remoteRuns).toHaveLength(1)

  // Verify withdraw releases a scheduled card with an in-flight remote claim
  const { transact } = await import("../../src/core/board/store.ts")
  await transact(world.macCtx, world.macRepo, async (db) => {
    db.cards.push({
      id: "B-2",
      title: "Cancelable remote card",
      priority: "normal",
      agent: "claude-code",
      machine: world.machineId,
      context: [],
      state: "scheduled",
      updated: Date.now(),
    })
    db.claims["B-2"] = {
      root: world.macRepo.root,
      key: "board:in-flight-cancel",
      agent: "claude-code",
      machine: world.machineId,
      attempted: true,
    }
    db.revision++
  })
  const withdrawn = await changeBoard(
    world.macCtx,
    world.macRepo,
    { op: "withdraw", id: "B-2" },
    "You",
  )
  expect(withdrawn.ok).toBe(true)
  const afterWithdraw = await readLedger(world.macCtx, world.macRepo)
  expect(afterWithdraw.cards.find((c) => c.id === "B-2")?.state).toBe("idea")
  expect(afterWithdraw.claims["B-2"]).toBeUndefined()
})

test("a card whose machine was removed offers Return to Ideas instead of waiting for it forever", async () => {
  const world = await setupTwoMachines()
  const startRes = await world.macReq(`/api/projects/${world.macRepo.id}/board`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      op: "start",
      revision: 0,
      title: "Built on a machine that goes away",
      agent: "claude-code",
      machine: world.machineId,
      branch: "dev",
    }),
  })
  expect(startRes.status).toBe(200)
  await world.waitForCard("B-1", (c) => c.state === "active" && !!c.remote?.task)

  // Settings › Machines › Remove: the machine leaves the store and the manager.
  expect(await removeMachine(world.macCtx, world.machineId)).not.toBeNull()
  await world.machines.reload()
  const unavailable = await world.waitForCard("B-1", (c) => c.status === "Workflow unavailable")
  expect(unavailable.state).toBe("needs-you")

  const ledger = await readLedger(world.macCtx, world.macRepo)
  const recovered = await changeBoard(
    world.macCtx,
    world.macRepo,
    { op: "recover", id: "B-1", ref: unavailable.task, revision: ledger.revision },
    "You",
  )
  expect(recovered.ok).toBe(true)
  const idea = (await readLedger(world.macCtx, world.macRepo)).cards.find((c) => c.id === "B-1")
  expect(idea?.state).toBe("idea")
  expect(idea?.remote).toBeUndefined()
})

test("the board command reads targets, chooses a folder and archives, restores and deletes a remote task", async () => {
  const world = await setupTwoMachines()
  // The command reaches the controlling machine's server through its lock, with its key.
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (req) => {
      const { pathname, search } = new URL(req.url)
      return world.macReq(pathname + search, { method: req.method, body: req.body })
    },
  })
  cleanups.push(() => server.stop(true))
  await writeLock(world.macCtx, {
    pid: process.pid,
    port: server.port as number,
    token: MAC_TOKEN,
    started: Date.now(),
    version: "test",
    build: "test",
    exe: process.execPath,
  })
  const env = world.macCtx.env
  const ctx = underItsAgent({
    ...world.macCtx,
    env: {
      ...env,
      get: (name: string) => (name === "QUALITYLAYER_NO_COCKPIT" ? "1" : env.get(name)),
    },
  })
  const board = async (...args: string[]) => {
    const done = await atTerminal(() => boardCmd(ctx, args))
    if (!done.ok) throw new Error(done.error.message)
    return done
  }
  const listed = await board("targets")
  expect(listed.terminalText).toContain(`${world.remoteRepo.root}  (used)  branches: dev, main`)
  const folders = await board("targets", "--machine", "gpu-box", "--path", world.remoteRepoDir)
  expect(folders.data).toMatchObject({ path: world.remoteRepoDir, checkout: world.remoteRepoDir })

  await board("create", "--title", "Remote work", "--agent", "claude-code")
  const assign = ["assign", "B-1", "--machine", "gpu-box", "--branch", "dev", "--folder"]
  expect((await boardCmd(ctx, [...assign, "/no/such/folder"])).ok).toBe(false)
  await board(...assign, world.remoteRepoDir)
  expect(await readRemoteCheckouts(world.macCtx, world.macRepo.id)).toEqual({
    [world.machineId]: world.remoteRepo.root,
  })

  await board("start", "B-1")
  world.macHub.publish({ type: "task-changed" })
  await world.waitForCard("B-1", (c) => c.state === "active" && !!c.remote?.task)
  const archived = await board("archive-task", "B-1")
  expect(archived.data).toMatchObject({ cards: [{ state: "archived" }] })
  expect((await board("restore-task", "B-1")).data).toMatchObject({ cards: [{ state: "active" }] })
  const unconfirmed = await atTerminal(() => boardCmd(ctx, ["delete-task", "B-1"]))
  expect(!unconfirmed.ok && unconfirmed.error.message).toContain("--confirm B-1")
  await board("delete-task", "B-1", "--confirm", "B-1")
  const [card] = (await readLedger(world.macCtx, world.macRepo)).cards
  expect(card?.task).toBeUndefined()
})
