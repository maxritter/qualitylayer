import { expect, spyOn, test } from "bun:test"
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { checkoutIdOf } from "../../src/core/factory-runtime/paths.ts"
import type { GateFile } from "../../src/core/gate/gate.ts"
import type { ProcessIdentity, RunRecord } from "../../src/core/run/contracts.ts"
import type { HostFrame } from "../../src/core/run/protocol.ts"
import * as runRegistry from "../../src/core/run/registry.ts"
import {
  identityState,
  listRuns,
  readHost,
  readLaunch,
  readRun,
  updateRun,
} from "../../src/core/run/registry.ts"
import { resolveTaskLaunch } from "../../src/core/task/factory-start.ts"
import type { Question } from "../../src/core/task/question.ts"
import { realCtx } from "../../src/ctx.ts"
import type { ResolvedFactoryRun, StageAttemptRecord } from "../../src/factory-contracts.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"
import { fixtureHookArguments } from "../helpers/ptyAgent.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"
import {
  askedApprovals,
  factoryChoice,
  factoryProblems,
  factoryWalk,
  factoryWords,
  placeFactory,
  stageGateResponder,
} from "./factory-run.ts"
import { AccessOnlyAdmissionError } from "./native-profile.ts"
import {
  accessOnlyBinding,
  accessOnlyRefusal,
  agentExecutable,
  agentProductEnv,
  appGateBuild,
  appGateRequest,
  approvedPlanHandoff,
  assertFixtureApiApproval,
  buildStart,
  DEFAULT_PLAN_READ_SECONDS,
  fixtureApiApproval,
  fixtureQuestionResponder,
  installedQualityLayerHooks,
  nativeAccessAuthFailure,
  nativeApprovalAdvice,
  nativeLoginProblem,
  nativeSetupInput,
  pairGateApi,
  planApprovedByPerson,
  planReadSeconds,
  qualificationAfterAuth,
  referenceTests,
  stopGateRun,
  terminalFinalApprovalState,
  trustDialogInput,
  workflowAccess,
} from "./run-agent.ts"
import { type TerminalFixtureState, terminalFixtureReply } from "./terminal-actor.ts"

function fixtureApiGateState(target: "01-plan.md" | "final" = "final") {
  const gate: GateFile = {
    id: "current-gate",
    revision: "reviewed-revision",
    target,
    opened: 500,
    decision: "pending",
    settled: false,
    ...(target === "final" ? { finalReview: { schema: 1 as const } } : {}),
  }
  const task: Parameters<typeof fixtureApiApproval>[1] & {
    gate: GateFile & { locked?: string | null }
  } = {
    id: "owned~task",
    slug: "task",
    stage: target === "final" ? "verify" : "plan",
    action: target === "final" ? "final" : "review",
    gate: { ...gate },
  }
  return { task, gate }
}

test("fixture API approval binds current Plan and final request identities without browser proof", () => {
  const plan = fixtureApiGateState("01-plan.md")
  expect(fixtureApiApproval("owned", plan.task, plan.gate, 1000).body).toEqual({
    decision: "approved",
    gateId: "current-gate",
  })
  const final = fixtureApiGateState()
  expect(fixtureApiApproval("owned", final.task, final.gate, 1000).body).toEqual({
    decision: "approved",
    gateId: "current-gate",
    revision: "reviewed-revision",
    ship: "only",
  })
})

test("fixture API approval rejects foreign, stale, settled and locked gate snapshots", () => {
  for (const change of [
    (f: ReturnType<typeof fixtureApiGateState>) => {
      f.task.id = "foreign~task"
    },
    (f: ReturnType<typeof fixtureApiGateState>) => {
      f.task.gate.revision = "stale"
    },
    (f: ReturnType<typeof fixtureApiGateState>) => {
      f.task.gate.id = "stale-gate"
    },
    (f: ReturnType<typeof fixtureApiGateState>) => {
      f.task.gate.locked = "review is running"
    },
    (f: ReturnType<typeof fixtureApiGateState>) => {
      f.gate.settled = true
    },
    (f: ReturnType<typeof fixtureApiGateState>) => {
      f.gate.finalReview = undefined
    },
  ]) {
    const fixture = fixtureApiGateState()
    change(fixture)
    expect(() => fixtureApiApproval("owned", fixture.task, fixture.gate, 1000)).toThrow()
  }
})

test("fixture API approval requires actual successful response and exact durable owner outcome", () => {
  for (const target of ["01-plan.md", "final"] as const) {
    const before = fixtureApiGateState(target)
    const expected = fixtureApiApproval("owned", before.task, before.gate, 1000)
    const after = () => {
      const fixture = fixtureApiGateState(target)
      Object.assign(fixture.gate, {
        decision: "approved",
        decided: 1100,
        by: "cockpit",
        settled: true,
      })
      fixture.task.gate = { ...fixture.gate }
      fixture.task.stage = target === "final" ? "shipped" : "implement"
      return fixture
    }
    const response = { status: 200, body: { ok: true, target, decision: "approved" }, at: 1200 }
    const positive = after()
    expect(
      assertFixtureApiApproval(expected, response, positive.task, positive.gate),
    ).toMatchObject({
      mode: "fixture-api",
      target,
      gateId: "current-gate",
      revision: "reviewed-revision",
      status: 200,
    })
    for (const reply of [
      { ...response, status: 422 },
      { ...response, body: { ok: false, target, decision: "approved" } },
      { ...response, body: { ok: true, target: "other", decision: "approved" } },
      { ...response, body: { ok: true, target, decision: "changes" } },
    ])
      expect(() =>
        assertFixtureApiApproval(expected, reply, positive.task, positive.gate),
      ).toThrow()
    for (const change of [
      (f: ReturnType<typeof fixtureApiGateState>) => {
        f.task.id = "foreign~task"
      },
      (f: ReturnType<typeof fixtureApiGateState>) => {
        f.task.gate.revision = "stale"
      },
      (f: ReturnType<typeof fixtureApiGateState>) => {
        f.gate.revision = "stale"
      },
      (f: ReturnType<typeof fixtureApiGateState>) => {
        f.gate.by = "chat"
      },
      (f: ReturnType<typeof fixtureApiGateState>) => {
        f.gate.decided = 900
      },
      (f: ReturnType<typeof fixtureApiGateState>) => {
        f.gate.decided = 1300
      },
    ]) {
      const invalid = after()
      change(invalid)
      expect(() =>
        assertFixtureApiApproval(expected, response, invalid.task, invalid.gate),
      ).toThrow()
    }
    if (target === "final") {
      const unshipped = after()
      unshipped.task.stage = "verify"
      expect(() =>
        assertFixtureApiApproval(expected, response, unshipped.task, unshipped.gate),
      ).toThrow()
      const unsettled = after()
      unsettled.gate.settled = false
      expect(() =>
        assertFixtureApiApproval(expected, response, unsettled.task, unsettled.gate),
      ).toThrow()
    }
  }
})

test("access-only opt-in requires every reviewed binding and never activates from a partial environment", () => {
  const env = {
    QUALITYLAYER_RELEASE_ACCESS_ONLY_FILE: "/private/fixture/capsule.json",
    QUALITYLAYER_RELEASE_ACCESS_ONLY_SHA256: "a".repeat(64),
    QUALITYLAYER_RELEASE_ACCESS_ONLY_ACCOUNT_SHA256: "b".repeat(64),
    QUALITYLAYER_RELEASE_ACCESS_ONLY_DEADLINE_MS: "90000",
  }
  expect(accessOnlyBinding({}, 1000, 1000)).toBeUndefined()
  expect(accessOnlyBinding(env, 1000, 1000)).toEqual({
    file: env.QUALITYLAYER_RELEASE_ACCESS_ONLY_FILE,
    sha256: env.QUALITYLAYER_RELEASE_ACCESS_ONLY_SHA256,
    accountSha256: env.QUALITYLAYER_RELEASE_ACCESS_ONLY_ACCOUNT_SHA256,
    deadline: 90000,
  })
  for (const key of Object.keys(env)) {
    const partial = { ...env } as Record<string, string>
    delete partial[key]
    expect(() => accessOnlyBinding(partial, 1000, 1000)).toThrow("explicit capsule")
  }
  expect(() =>
    accessOnlyBinding(
      { ...env, QUALITYLAYER_RELEASE_ACCESS_ONLY_DEADLINE_MS: "Infinity" },
      1000,
      1000,
    ),
  ).toThrow("bounded job deadline")
})

test("access-only typed lifetime receipts cannot be synthesized from model prose or malformed errors", () => {
  const binding = {
    file: "/private/fixture/capsule.json",
    sha256: "a".repeat(64),
    accountSha256: "b".repeat(64),
    deadline: 10000,
  }
  expect(
    accessOnlyRefusal(new AccessOnlyAdmissionError("expired", binding), "codex", "binary"),
  ).toEqual({
    ok: false,
    source: "native-profile-preflight",
    code: "expired",
    agent: "codex",
    binarySha256: "binary",
    capsuleSha256: binding.sha256,
    accountSha256: binding.accountSha256,
  })
  for (const error of [
    new Error("401 expired insufficient_lifetime"),
    { code: "expired", binding },
    "expired",
  ])
    expect(accessOnlyRefusal(error, "codex", "binary")).toBeNull()
})

test("access-only live auth stops require actual structured client error envelopes", () => {
  expect(
    nativeAccessAuthFailure(
      "claude-code",
      '{"type":"result","is_error":true,"api_error_status":401}',
    ),
  ).toBe(true)
  expect(
    nativeAccessAuthFailure(
      "codex",
      '{"type":"turn.failed","error":{"code":"authentication_error"}}',
    ),
  ).toBe(true)
  for (const line of [
    '{"type":"assistant","content":"401 authentication_error"}',
    '{"type":"result","api_error_status":401}',
    '{"type":"error","message":"expired token"}',
    '{"type":"turn.failed","error":{"code":"test_failed"}}',
    "HTTP 401",
  ]) {
    expect(nativeAccessAuthFailure("claude-code", line)).toBe(false)
    expect(nativeAccessAuthFailure("codex", line)).toBe(false)
  }
  const missingLogin = "Not logged in · Please run /login"
  expect(nativeLoginProblem(missingLogin)).not.toBeNull()
  expect(nativeAccessAuthFailure("claude-code", missingLogin)).toBe(false)
})

test("credential conflicts fail qualification and retain the original failure reason", () => {
  const original = { ok: true, reason: "workflow passed" }
  expect(qualificationAfterAuth(original, { failed: 0, conflicts: 0 }, "/private/fixture")).toBe(
    original,
  )
  for (const auth of [
    { failed: 1, conflicts: 0 },
    { failed: 0, conflicts: 1 },
  ]) {
    const result = qualificationAfterAuth(original, auth, "/private/fixture")
    expect(result.ok).toBe(false)
    expect(result.reason).toContain("workflow passed")
    expect(result.reason).toContain("private home retained")
  }
  expect(original.ok).toBe(true)
  expect(
    qualificationAfterAuth(
      { ok: false, reason: "original project failure" },
      { failed: 0, conflicts: 1 },
      "/private/fixture",
    ).reason,
  ).toContain("original project failure")
})

test("approval guidance does not recommend reselecting the active fewer profile", () => {
  expect(nativeApprovalAdvice("fewer")).toContain("already uses --app-permission fewer")
  expect(nativeApprovalAdvice("fewer")).not.toContain("rerun")
  expect(nativeApprovalAdvice("own")).toContain("rerun automated qualification")
})

// Each scenario starts its own server, terminal and hooks. Limit simultaneous native
// launches on macOS runners. The process-wide cleanup spy still runs on its own.
const GATE_LANES = process.platform === "darwin" ? 2 : 4
let busyGateLanes = 0
const waitingForGateLane: (() => void)[] = []
async function inGateLane(work: () => Promise<void>): Promise<void> {
  while (busyGateLanes >= GATE_LANES)
    await new Promise<void>((resolve) => waitingForGateLane.push(resolve))
  busyGateLanes++
  try {
    await work()
  } finally {
    busyGateLanes--
    waitingForGateLane.shift()?.()
  }
}

for (const agent of ["codex", "claude-code"] as const) {
  for (const scenario of [
    "ship",
    "terminal-only-shipped",
    "timeout",
    "server-lost",
    "interrupted",
    "lost-start-response",
    "hooks-review",
    "login-expired",
    "command-approval",
    "transient-permission",
  ] as const) {
    const alone = agent === "codex" && scenario === "interrupted"
    const register = process.platform === "win32" ? test.skip : alone ? test : test.concurrent
    register(
      `App gate ${agent} ${scenario}: paired Start, task state and owned cleanup`,
      () =>
        inGateLane(async () => {
          if (!process.env.QUALITYLAYER_TEST_BINARY)
            throw new Error(
              "This binary-backed gate test requires an immutable QUALITYLAYER_TEST_BINARY",
            )
          const fixture = await tmpRepo()
          const home = fixture.env.QUALITYLAYER_HOME as string
          const project = join(home, "projects", "gate-project"),
            folder = join(fixture.repo, "docs", "plans", "prepared")
          mkdirSync(project, { recursive: true })
          mkdirSync(folder, { recursive: true })
          writeFileSync(
            join(project, "project.json"),
            JSON.stringify({ name: "Gate", paths: [fixture.repo], lastSeen: Date.now() }),
          )
          writeFileSync(
            join(folder, "01-plan.md"),
            "---\nlayout: three\nstage: implement\ntype: feature\n---\n# Gate\n\n## Done means\n\n1. Fake gate test.\n",
          )
          const falseShipment = "stage shipped (terminal text is deliberately false)"
          const fake = fakeExecutable(
            fixture.root,
            agent === "codex" ? "codex" : "claude",
            `
import { readFileSync, writeFileSync } from "node:fs";
const hookArguments=(${fixtureHookArguments.toString()});
const permissionEvent=${JSON.stringify(agent === "claude-code" ? "Notification" : "PermissionRequest")};
if (process.argv.includes("--version")) { console.log(${JSON.stringify(agent === "codex" ? "codex-cli 0.162.1" : "Claude Code 2.1.296")}); process.exit(0); }
// The server's own print-mode probe (claude -p /usage) is not the interactive session: like the real
// agent it answers and ends, so stopping the server never waits out the probe's twenty-second bound.
if (process.argv.includes("-p")) process.exit(0);
process.stdin.setRawMode?.(true);
if (${JSON.stringify(scenario === "login-expired")}) console.log("Please run /login · API Error: 401 OAuth access token has expired. Re-authenticate to continue.");
console.log(${JSON.stringify(falseShipment)});
const stagedHooks = ${JSON.stringify(scenario === "hooks-review" && agent === "codex")};
if (stagedHooks) console.log("Lifecycle hooks from config and enabled plugins.\\n9 hooks need review before they can run.\\nt trust all · enter review · esc close");
else {
console.log(${JSON.stringify(agent === "codex" ? "Trust this folder?" : "Quick safety check")} + " " + process.cwd());
console.log(${JSON.stringify(agent === "codex" ? "› 1. Trust and continue" : "❯ No, exit\nYes, I trust this folder")});
}
let answered = false;
let reviewed = !stagedHooks;
let hookSelection = false;
process.stdin.on("data", async data => {
if (!reviewed) { if (data.toString() !== "t") return; reviewed = true; console.log("Hooks need review\\n9 hooks are new or changed.\\n› 1. Review hooks\\n2. Trust all and continue\\n3. Continue without trusting (hooks won't run)"); return; }
if (stagedHooks && !hookSelection && data.toString() === "\\x1b[B") { hookSelection = true; console.log("Hooks need review\\n9 hooks are new or changed.\\n1. Review hooks\\n› 2. Trust all and continue\\n3. Continue without trusting (hooks won't run)"); return; }
if (answered || !data.toString().includes("\\r")) return; answered = true;
if (${JSON.stringify(scenario === "terminal-only-shipped")}) return;
const chosen = process.argv.indexOf("--session-id"), session = chosen >= 0 ? process.argv[chosen+1] : "gate-native-codex";
Bun.spawnSync([process.env.GATE_HOOK_BIN, ...hookArguments("prompt", "UserPromptSubmit")], { env: process.env, stdin: Buffer.from(JSON.stringify({ hook_event_name: "UserPromptSubmit", session_id: session, cwd: process.cwd(), prompt: "$ql implement prepared", permission_mode: "auto" })), stdout: "ignore", stderr: "ignore" });
writeFileSync(process.env.GATE_PROBE, JSON.stringify({ home: process.env.HOME, state: process.env.QUALITYLAYER_HOME, run: process.env.QUALITYLAYER_RUN, codex: process.env.CODEX_HOME, input: data.toString(), hookSelection }));
if (${JSON.stringify(scenario === "command-approval")}) {
  Bun.spawnSync([process.env.GATE_HOOK_BIN, ...hookArguments("live", permissionEvent)], { env: process.env, stdin: Buffer.from(JSON.stringify({ hook_event_name: permissionEvent, notification_type: "permission_prompt", session_id: session, cwd: process.cwd() })), stdout: "ignore", stderr: "ignore" });
  if (${JSON.stringify(agent === "codex")}) {
    console.log("Would you like to run the following command?\\nEnvironment: local\\nReason: Allow this owned fixture command?\\n$ qualitylayer next --task prepared\\n› 1. Yes, proceed (y)\\n2. Yes, and don't ask again (p)\\n3. No, and tell Codex what to do differently (esc)\\nPress enter to confirm or esc to cancel");
  } else console.log("Native Claude permission prompt pending");
  process.stdin.on("data", extra=>writeFileSync(process.env.GATE_PROBE+".unexpected",extra));
  return;
}
if (${JSON.stringify(scenario === "transient-permission")}) {
  Bun.spawnSync([process.env.GATE_HOOK_BIN, ...hookArguments("live", permissionEvent)], { env: process.env, stdin: Buffer.from(JSON.stringify({ hook_event_name: permissionEvent, notification_type: "permission_prompt", session_id: session, cwd: process.cwd() })), stdout: "ignore", stderr: "ignore" });
  await Bun.sleep(750);
  Bun.spawnSync([process.env.GATE_HOOK_BIN, ...hookArguments("live", "PreToolUse")], { env: process.env, stdin: Buffer.from(JSON.stringify({ hook_event_name: "PreToolUse", session_id: session, cwd: process.cwd() })), stdout: "ignore", stderr: "ignore" });
}
const file = ${JSON.stringify(join(folder, "01-plan.md"))};
writeFileSync(file, readFileSync(file, "utf8").replace("stage: implement", "stage: shipped"));
}); setInterval(() => {}, 1000);
`,
          )
          fixture.env.SHELL = "/bin/sh"
          fixture.env[agent === "codex" ? "QUALITYLAYER_CODEX_BIN" : "QUALITYLAYER_CLAUDE_BIN"] =
            fake
          fixture.env.CODEX_HOME = join(fixture.root, "codex-home")
          fixture.env.GATE_PROBE = join(fixture.root, "probe.json")
          fixture.env.GATE_HOOK_BIN = process.env.QUALITYLAYER_TEST_BINARY
          const server = await startCockpit(fixture)
          let id: string | undefined
          let lastScreen = ""
          const messages: string[] = []
          const terminalFrames: HostFrame[] = []
          let approvalEvidence: { elapsedMs: number; source: string; kind: string }[] | undefined
          const forceFallback = agent === "codex" && scenario === "interrupted"
          const actualCleanup = runRegistry.cleanupOwned
          const cleanupSpy = forceFallback
            ? spyOn(runRegistry, "cleanupOwned").mockImplementation(actualCleanup)
            : null
          let firstCleanup: RunRecord["cleanup"]
          try {
            const paired = await fixture.run(["app", "pair", "--no-open", "--json"])
            expect(paired.code).toBe(0)
            const pairedApi = await pairGateApi(paired.json.url as string, server.base)
            const api = async (path: string, init?: RequestInit) => {
              const response = await pairedApi(path, init)
              if (forceFallback && path.endsWith("/control") && response.ok) {
                const run = readRun(home, id as string)
                if (!run?.host) throw new Error("Missing owned cleanup fixture host")
                const deadline = Date.now() + 60_000 // only a hang reaches it
                while (identityState(run.host) === "live" && Date.now() < deadline)
                  await Bun.sleep(25)
                expect(identityState(run.host)).toBe("dead")
                firstCleanup = {
                  complete: false,
                  remaining: [],
                  unverified: [],
                  errors: ["Fixture first host inspection failed"],
                  at: new Date().toISOString(),
                }
                // The actual host is gone; its failed receipt still requires a fresh owned proof.
                writeFileSync(
                  join(fixture.root, "first-host-cleanup.json"),
                  JSON.stringify({
                    observed: readRun(home, run.id)?.cleanup,
                    injected: firstCleanup,
                  }),
                )
                updateRun(home, run.id, run.generation, {
                  status: "stopping",
                  cleanup: firstCleanup,
                })
              }
              if (
                scenario === "lost-start-response" &&
                path === "/api/agent-runs" &&
                init?.method === "POST" &&
                response.ok
              )
                throw new Error("Fixture Start response lost")
              return response
            }
            let stateReads = 0
            const hangLimit = Date.now() + 120_000
            const building = appGateBuild({
              request: appGateRequest(
                agent,
                "gate-project~prepared",
                scenario === "command-approval" ? "own" : "fewer",
                `gate-${agent}`,
              ),
              home,
              repo: fixture.repo,
              get deadline() {
                if (scenario === "timeout") return 0
                // Let the real terminal deliver the false claim before expiring this gate.
                if (scenario === "terminal-only-shipped" && lastScreen.includes(falseShipment))
                  return 0
                return hangLimit
              },
              api,
              task: async () => {
                stateReads++
                if (scenario === "server-lost") {
                  await server.stop()
                  throw new Error("Fixture server lost")
                }
                const response = await api("/api/tasks")
                const rows = (await response.json()) as {
                  tasks: { id: string; stage: string; action: string | null }[]
                }
                return rows.tasks.find((row) => row.id === "gate-project~prepared") ?? null
              },
              log: (message) => {
                messages.push(message)
              },
              onRun: (run) => {
                id = run.id
                approvalEvidence = run.approvalWaits
              },
              onScreen: (screen) => {
                lastScreen = screen
              },
              onTerminalFrame: (frame) => terminalFrames.push(frame),
              aborted: () => scenario === "interrupted",
              approvalWaitMs: scenario === "command-approval" ? 500 : undefined,
              // The injected incomplete receipt can never complete: the fallback is what is tested.
              stopSettleMs: forceFallback ? 500 : undefined,
            })
            if (
              scenario !== "ship" &&
              scenario !== "hooks-review" &&
              scenario !== "transient-permission"
            ) {
              await expect(building).rejects.toThrow(
                scenario === "timeout" || scenario === "terminal-only-shipped"
                  ? "timed out"
                  : scenario === "interrupted"
                    ? "interrupted"
                    : scenario === "login-expired"
                      ? "OAuth login expired"
                      : scenario === "command-approval"
                        ? "requires an explicit tester action"
                        : scenario === "lost-start-response"
                          ? "Fixture Start response lost"
                          : "Fixture server lost",
              )
              id ??= listRuns(home).find((run) => run.idempotencyKey === `gate-${agent}`)?.id
              expect(readRun(home, id as string)?.cleanup?.complete).toBe(true)
              expect(readRun(home, id as string)?.cleanup?.remaining).toEqual([])
              expect(readRun(home, id as string)?.cleanup?.unverified).toEqual([])
              expect(identityState(readRun(home, id as string)?.host as ProcessIdentity)).toBe(
                "dead",
              )
              if (forceFallback && cleanupSpy) {
                expect(cleanupSpy).toHaveBeenCalledTimes(1)
                expect(firstCleanup?.complete).toBe(false)
                expect(readRun(home, id as string)?.status).toBe("stopped")
                const run = readRun(home, id as string)
                if (!run || !firstCleanup) throw new Error("Missing failed cleanup fixture receipt")
                updateRun(home, run.id, run.generation, {
                  status: "stopping",
                  cleanup: firstCleanup,
                })
                cleanupSpy.mockImplementation(async (...args) => {
                  const actual = await actualCleanup(...args)
                  return {
                    ...actual,
                    complete: false,
                    errors: [...actual.errors, "Fixture fallback remains incomplete"],
                  }
                })
                await expect(
                  stopGateRun(home, run.id, async () => new Response(null, { status: 200 }), 500),
                ).rejects.toThrow("Gate cleanup incomplete")
                expect(readRun(home, run.id)?.cleanup).toEqual(firstCleanup)
                expect(readRun(home, run.id)?.status).toBe("stopping")
              }
              if (scenario === "terminal-only-shipped") {
                expect(lastScreen).toContain(falseShipment)
                expect(readRun(home, id as string)?.firstPromptAt).toBeUndefined()
                expect(readFileSync(join(folder, "01-plan.md"), "utf8")).toContain(
                  "stage: implement",
                )
              }
              if (scenario === "command-approval") {
                expect(existsSync(`${fixture.env.GATE_PROBE}.unexpected`)).toBe(false)
                expect(readRun(home, id as string)?.settings?.perm).toBe("own")
                expect(readLaunch(home, id as string).argv.join(" ")).not.toMatch(
                  /bypass|approve-for-me/,
                )
                expect(messages.some((message) => message.includes("requires the tester"))).toBe(
                  agent === "codex",
                )
                expect(approvalEvidence?.at(-1)).toMatchObject({
                  kind: agent === "codex" ? "command" : "native-permission",
                  source: "hook",
                })
                expect(approvalEvidence?.at(-1)?.elapsedMs).toBeGreaterThanOrEqual(500)
              }
              return
            }
            const result = await building
            expect(result?.stage).toBe("shipped")
            expect(
              terminalFrames.some(
                (frame) => frame.type === "replay-begin" && frame.cols === 100 && frame.rows === 30,
              ),
            ).toBe(true)
            expect(
              terminalFrames.some(
                (frame) => frame.type === "replay-chunk" && frame.data.length > 0,
              ),
            ).toBe(true)
            // Startup may arrive wholly in replay before attach; the prompt hook and task file prove progress.
            if (scenario === "transient-permission") {
              expect(approvalEvidence?.some((wait) => wait.source === "hook")).toBe(true)
              expect(messages.some((message) => message.includes("requires the tester"))).toBe(
                false,
              )
            }
            expect(stateReads).toBeGreaterThan(1)
            expect(readRun(home, id as string)?.cleanup?.complete).toBe(true)
            expect(readRun(home, id as string)?.firstPromptAt).toBeDefined()
            expect(readRun(home, id as string)?.permissionMode).toBe("auto")
            expect(readRun(home, id as string)?.binary?.path).toBe(fake)
            expect(readLaunch(home, id as string).argv).toContain(
              agent === "codex" ? "--approve-for-me" : "auto",
            )
            const argv = readLaunch(home, id as string).argv
            expect(argv.join(" ")).not.toMatch(/bypass|--dangerously-bypass-hook-trust/)
            const expectedBriefs = realpathSync(join(project, "tasks", "prepared", "briefs"))
            if (agent === "claude-code") {
              const settingsIdx = argv.indexOf("--settings")
              const rawSettings = settingsIdx >= 0 ? (argv[settingsIdx + 1] ?? "") : ""
              const parsed = JSON.parse(
                rawSettings.startsWith("{") ? rawSettings : readFileSync(rawSettings, "utf8"),
              ) as { permissions?: { additionalDirectories?: string[] } }
              expect(argv).not.toContain("--add-dir")
              expect(parsed.permissions?.additionalDirectories).toEqual([expectedBriefs])
            } else {
              expect(
                argv.flatMap((arg, index) =>
                  arg.startsWith("--add-dir") ? [[arg, argv[index + 1]]] : [],
                ),
              ).toEqual([["--add-dir", expectedBriefs]])
            }
            expect(identityState(readRun(home, id as string)?.host as ProcessIdentity)).toBe("dead")
            const probe = JSON.parse(readFileSync(fixture.env.GATE_PROBE as string, "utf8"))
            expect(probe).toMatchObject({
              home: fixture.home,
              state: home,
              codex: fixture.env.CODEX_HOME,
              run: id,
            })
            expect(probe.input).toContain(agent === "codex" ? "\r" : "\x1b[B\r")
            if (scenario === "hooks-review" && agent === "codex")
              expect(probe.hookSelection).toBe(true)
          } catch (cause) {
            id ??= listRuns(home).find((run) => run.idempotencyKey === `gate-${agent}`)?.id
            console.error(
              JSON.stringify(
                {
                  agent,
                  scenario,
                  reason: String(cause),
                  screen: lastScreen,
                  run: id ? readRun(home, id) : null,
                  host: id ? readHost(home, id) : null,
                },
                null,
                2,
              ),
            )
            throw cause
          } finally {
            cleanupSpy?.mockRestore()
            await server.stop()
            fixture.cleanup()
          }
        }),
      // A case's limit runs while it waits for one of the GATE_LANES. The limit
      // only catches a hang, so it covers the queue as well as the case.
      240_000,
    )
  }
}

test("App gate parser refuses missing immutable candidate or invalid permission before any login/provider work", () => {
  const home = mkdtempSync(join(tmpdir(), "ql-app-gate-parser-"))
  try {
    for (const args of [
      ["--benchmark-policy"],
      ["--benchmark-baseline", "589ff0eaefdbb2d3c9dde8e63b0946a4608c6378"],
      ["--start-in-app", "--agent", "codex"],
      ["--start-in-app", "--app-permission", "invalid"],
      ["--continuation-proof"],
      [
        "--start-in-app",
        "--continuation-proof",
        "--app-approves",
        "--binary",
        "/missing/candidate",
      ],
    ]) {
      const result = Bun.spawnSync(
        [process.execPath, join(import.meta.dir, "run-agent.ts"), ...args],
        {
          env: { HOME: home, QUALITYLAYER_HOME: join(home, ".qualitylayer"), PATH: "" },
          stdout: "pipe",
          stderr: "pipe",
        },
      )
      expect(result.exitCode).toBe(2)
      expect(result.stderr.toString()).toMatch(/App-start gates need|usage:/)
    }
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test("the native final approval joins its exact saved question when the actual API hides it", () => {
  const gateId = "b82a32b6-efb7-4027-8cf1-e865a3b7271a"
  const task: TerminalFixtureState = {
    id: "wordcount-33dfc0dbc393~2026-11-14-add-line-counting-flag",
    answers: "terminal",
    stage: "verify",
    gate: { id: gateId, target: "final", decision: "pending", locked: null },
    question: null,
    items: [{ id: "plan:question:2", kind: "question", state: "open", blocking: true }],
  }
  const question = {
    id: `review-approve-checked-${gateId}`,
    question: "Approve the change?",
    number: 2,
    asked: 1794648626985,
    gate: "final",
    gateId,
    choices: [{ label: "Approve" }, { label: "Request changes" }],
    recommended: 0,
  }
  const before = JSON.stringify({ task, question })
  expect(terminalFixtureReply(task)).toBeNull()
  expect(terminalFixtureReply(terminalFinalApprovalState(task, task.id, question))).toEqual({
    kind: "approval",
    text: "Approve",
    task: task.id,
    stage: "verify",
    gate: "final",
    revision: gateId,
  })
  for (const changed of [
    { ...question, gateId: "another-gate" },
    { ...question, gateId: undefined },
    { ...question, gate: "01-plan.md" },
    { ...question, number: 1 },
    { ...question, number: 0 },
    { ...question, number: 2.5 },
  ])
    expect(terminalFixtureReply(terminalFinalApprovalState(task, task.id, changed))).toBeNull()
  expect(terminalFinalApprovalState(task, "another-task", question)).toBe(task)
  for (const change of [
    { gate: { ...task.gate, id: "" } },
    { gate: { ...task.gate, id: undefined } },
    { gate: { ...task.gate, locked: "Review pending" } },
    { gate: { ...task.gate, decision: "changes" } },
    { stage: "plan" },
    { answers: "app" },
    { items: [{ id: "plan:question:2", kind: "confirm", state: "open", blocking: true }] },
  ]) {
    const changed = { ...task, ...change }
    expect(terminalFinalApprovalState(changed, task.id, question)).toBe(changed)
  }
  for (const blocker of [
    { id: "other", kind: "question", state: "open", blocking: true },
    { id: "confirmation", kind: "confirm", state: "open" },
    { id: "change", kind: "note", state: "answered", answer: { kind: "change" } },
    { id: "fix", kind: "note", state: "answered", answer: { kind: "fix" } },
  ]) {
    const changed = { ...task, items: [...(task.items ?? []), blocker] }
    expect(terminalFixtureReply(terminalFinalApprovalState(changed, task.id, question))).toBeNull()
  }
  expect(JSON.stringify({ task, question })).toBe(before)
})

test("a recorded Plan approval hands off to the explicit fresh build request before Implement starts", () => {
  // d860 run-001 approved through native chat, then next left the task in Plan. The build
  // request, not another planning answer, must call build start to apply that decision.
  const row = {
    stage: "plan",
    action: null,
    gate: {
      id: "2045ffd8-db4c-48e0-bcc2-59a6a9e82647",
      target: "01-plan.md",
      decision: "approved",
      settled: false,
      locked: null,
    },
  }
  expect(approvedPlanHandoff(row)).toBe(true)
  const fresh = "Using QualityLayer in the terminal, implement the approved plan for task fixture."
  expect(buildStart({ resumePlanner: false, plannerSession: "planner-1", fresh })).toEqual({
    prompt: fresh,
    resume: null,
  })
  for (const gate of [
    null,
    { ...row.gate, decision: "pending" },
    { ...row.gate, decision: "changes" },
    { ...row.gate, target: "final" },
    { ...row.gate, id: "" },
    { ...row.gate, id: undefined },
    { ...row.gate, settled: true },
    { ...row.gate, locked: "Review still running" },
  ])
    expect(approvedPlanHandoff({ ...row, gate })).toBe(false)
  expect(approvedPlanHandoff({ ...row, stage: "verify" })).toBe(false)
  expect(approvedPlanHandoff({ stage: "implement", action: "implement" })).toBe(true)
  expect(approvedPlanHandoff({ stage: "implement", action: null })).toBe(false)
})

test("the build's first turn is a fresh session unless --resume-planner continues the planner's own conversation", () => {
  const fresh = "Using QualityLayer, implement the approved plan for task demo."
  // Default behaviour is unchanged: the harness's prompt, no conversation to resume.
  expect(buildStart({ resumePlanner: false, plannerSession: "planner-1", fresh })).toEqual({
    prompt: fresh,
    resume: null,
  })
  // The flag continues that session with the person's words at the stop, as on 9 Nov.
  expect(buildStart({ resumePlanner: true, plannerSession: "planner-1", fresh })).toEqual({
    prompt: "build here",
    resume: "planner-1",
  })
  // A planner without a resumable conversation is an error, never a silent fresh session.
  expect(() => buildStart({ resumePlanner: true, plannerSession: null, fresh })).toThrow(
    /--resume-planner/,
  )
})

test("--resume-planner is a known flag that needs a full run in a session of the harness, before any provider work", () => {
  const home = mkdtempSync(join(tmpdir(), "ql-resume-planner-parser-"))
  try {
    for (const args of [
      ["--resume-planner", "--plan-only"],
      ["--resume-planner", "--start-in-app", "--binary", "/missing/candidate"],
      ["--resume-planner", "--new-task-in-app", "--binary", "/missing/candidate"],
    ]) {
      const result = Bun.spawnSync(
        [process.execPath, join(import.meta.dir, "run-agent.ts"), ...args],
        {
          env: { HOME: home, QUALITYLAYER_HOME: join(home, ".qualitylayer"), PATH: "" },
          stdout: "pipe",
          stderr: "pipe",
        },
      )
      expect(result.exitCode).toBe(2)
      // Its own message, not the usage line an unknown flag prints.
      expect(result.stderr.toString()).toContain("--resume-planner continues")
    }
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test("App gate starts the prepared task with an explicit permission profile and confirmation", () => {
  for (const agent of ["codex", "claude-code"] as const) {
    expect(appGateRequest(agent, "fixture~prepared", "fewer", "gate-1", "model-x")).toEqual({
      agent,
      purpose: { kind: "task", task: "fixture~prepared" },
      idempotencyKey: "gate-1",
      works: "checkout",
      mode: "plain",
      settings: { perm: "fewer", model: "model-x", effort: "high", windowMode: "open" },
      cols: 100,
      rows: 30,
    })
    expect(appGateRequest(agent, "fixture~prepared", "bypass", "gate-2").confirmBypass).toBe(true)
    expect(appGateRequest(agent, "fixture~prepared", "own", "gate-3").confirmBypass).toBeUndefined()
  }
})

test("App gate redeems the CLI pair link and starts with its cookie, never the launch key", async () => {
  const calls: { url: string; init?: RequestInit }[] = []
  const base = "http://127.0.0.1:29991"
  const api = await pairGateApi(`${base}/pair/one-time#/task/fixture`, base, async (url, init) => {
    calls.push({ url: String(url), init })
    return calls.length === 1
      ? new Response(null, {
          status: 302,
          headers: { "set-cookie": "ql-session=paired; HttpOnly" },
        })
      : Response.json({ runs: [] })
  })
  await api("/api/agent-runs", { method: "POST", body: "{}" })
  expect(calls[0]?.init?.redirect).toBe("manual")
  expect(new Headers(calls[1]?.init?.headers).get("cookie")).toBe("ql-session=paired")
  expect(new Headers(calls[1]?.init?.headers).get("x-qualitylayer-token")).toBeNull()
  const browserApi = await pairGateApi(
    `${base}/pair/browser-code?in=browser`,
    base,
    async () =>
      new Response(null, { status: 302, headers: { "set-cookie": "ql-session=paired; HttpOnly" } }),
  )
  expect(typeof browserApi).toBe("function")
  await expect(pairGateApi("https://foreign.invalid/pair/code", base, fetch)).rejects.toThrow(
    "pair link",
  )
  await expect(pairGateApi(`${base}/?token=secret`, base, fetch)).rejects.toThrow("pair link")
  try {
    await pairGateApi(`${base}/?token=do-not-print`, base, fetch)
    throw new Error("An unpaired address was accepted")
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause)
    expect(message).toContain("path other; query true")
    expect(message).not.toContain("do-not-print")
  }
})

test("App gate accepts only measured trust prompts naming its disposable folder", () => {
  const repo = "/private/tmp/gate/wordcount"
  expect(
    trustDialogInput("codex", `Trust this folder? ${repo}\n› 1. Trust and continue`, repo),
  ).toEqual({ dialog: "folder", input: "\r" })
  expect(
    trustDialogInput(
      "codex",
      `Trust this folder? ${repo.slice(0, 20)}\n${repo.slice(20)}\n› 1. Trust and continue`,
      repo,
    ),
  ).toEqual({ dialog: "folder", input: "\r" })
  expect(
    trustDialogInput(
      "claude-code",
      `Quick safety check ${repo}\n❯ No, exit\nYes, I trust this folder`,
      repo,
    ),
  ).toEqual({ dialog: "folder", input: "\x1b[B\r" })
  expect(
    trustDialogInput(
      "claude-code",
      `Trust this folder?\n │ ${repo.slice(0, 12)}\n │ ${repo.slice(12)}\nFiles here can run code without asking.\n❯ No, exit\n  Yes, I trust this folder`,
      repo,
    ),
  ).toEqual({ dialog: "folder", input: "\x1b[B\r" })
  expect(
    trustDialogInput("codex", "4 hooks are new or changed\n› Trust all and continue", repo),
  ).toEqual({ dialog: "hooks", input: "\r" })
  expect(
    trustDialogInput(
      "codex",
      "4 hooks are new or changed\n› Review hooks\nTrust all and continue",
      repo,
    ),
  ).toEqual({ dialog: "hooks", input: "\x1b[B" })
  expect(
    trustDialogInput("codex", "4 hooks are new or changed\nTrust all and continue", repo),
  ).toBeNull()
  expect(
    trustDialogInput(
      "codex",
      "Lifecycle hooks from config and enabled plugins.\n12 hooks need review before they can run.\nt trust all · enter review · esc close",
      repo,
    ),
  ).toEqual({ dialog: "hooks-overview", input: "t" })
  expect(
    trustDialogInput(
      "codex",
      "12 hooks need review before they can run.\nt trust all · enter review · esc close",
      repo,
    ),
  ).toBeNull()
  expect(
    trustDialogInput("codex", "Trust this folder? /real/project\n1. Trust and continue", repo),
  ).toBeNull()
  expect(
    trustDialogInput("codex", "Would you like to run the following command?\nYes", repo),
  ).toBeNull()
  expect(trustDialogInput("claude-code", "Consent to auto mode?", repo)).toBeNull()
  expect(
    trustDialogInput(
      "claude-code",
      `Quick safety check ${repo}\n❯ Yes, I trust this folder\nNo, exit`,
      repo,
    ),
  ).toEqual({ dialog: "folder", input: "\r" })
})

test("Copilot folder trust accepts only the exact boxed owned path and selected session-only Yes", () => {
  const repo = "/private/tmp/owned gate/wordcount"
  const screen = [
    "╭────────────────────────────────────────────────────────────────────╮",
    "│ Confirm folder trust                                               │",
    "│ ────────────────────────────────────────────────────────────────── │",
    "│ ╭────────────────────────────────────────────────────────────────╮ │",
    "│ │ /private/tmp/owned gate/word                                    │ │",
    "│ │ count                                                          │ │",
    "│ ╰────────────────────────────────────────────────────────────────╯ │",
    "│ Do you trust the files in this folder?                             │",
    "│ ❯ 1. Yes                                                          │",
    "│   2. Yes, and remember this folder for future sessions              │",
    "│   3. No (Esc)                                                     │",
    "│ ↑/↓ to navigate · enter to select · esc to cancel                   │",
    "╰────────────────────────────────────────────────────────────────────╯",
  ].join("\n")
  expect(trustDialogInput("copilot", screen, repo)).toEqual({ dialog: "folder", input: "\r" })
  for (const changed of [
    screen.replace("owned gate", "foreign"),
    screen.replace("count ", "count-other "),
    screen.replace("❯ 1. Yes", "  1. Yes").replace("  2. Yes,", "❯ 2. Yes,"),
    screen.replace("Confirm folder trust", "Run shell command"),
    screen.replace("Do you trust the files in this folder?", "Allow this command?"),
    screen.replace("3. No (Esc)", "3. Allow all commands"),
    screen.replace("↑/↓ to navigate · enter to select · esc to cancel", ""),
  ])
    expect(trustDialogInput("copilot", changed, repo)).toBeNull()
  expect(trustDialogInput("copilot", screen, "/private/tmp/ownedgate/wordcount")).toBeNull()
})

test("Claude trust reads the exact workspace through display wrapping and preserves literal spaces", () => {
  const repo = "/tmp/owned gate/wordcount"
  const screen =
    "Accessing workspace:\n\n /tmp/owned gate/word\n count\n\nQuick safety check\n❯ No, exit\nYes, I trust this folder"
  expect(trustDialogInput("claude-code", screen, repo)).toEqual({
    dialog: "folder",
    input: "\x1b[B\r",
  })
  expect(trustDialogInput("claude-code", screen, "/tmp/ownedgate/wordcount")).toBeNull()
  expect(
    trustDialogInput("claude-code", screen.replace("count\n", "count-other\n"), repo),
  ).toBeNull()
  expect(
    trustDialogInput("claude-code", screen.replace("/tmp/owned", "/tmp/foreign"), repo),
  ).toBeNull()
})

test("Codex folder access reads its exact wrapped workspace without trusting another path", () => {
  const repo = "/private/tmp/owned gate/wordcount"
  const screen =
    "Folder access\n\n  /private/tmp/owned gate/word\n  count                                   \n \nTrust this folder? Codex can read, edit, and run files here.\n› 1. Trust and continue\n  2. Quit"
  expect(trustDialogInput("codex", screen, repo)).toEqual({ dialog: "folder", input: "\r" })
  expect(trustDialogInput("codex", screen, "/private/tmp/ownedgate/wordcount")).toBeNull()
  expect(trustDialogInput("codex", screen.replace("count ", "count-other "), repo)).toBeNull()
  expect(trustDialogInput("codex", screen.replace("/tmp/owned", "/tmp/foreign"), repo)).toBeNull()
  expect(
    trustDialogInput(
      "codex",
      screen
        .replace("› 1. Trust and continue", "  1. Trust and continue")
        .replace("  2. Quit", "› 2. Quit"),
      repo,
    ),
  ).toBeNull()
})

test("Pi trust keeps exact owned path matching through wrapped padded terminal rows", () => {
  const repo = "/private/tmp/owned gate/wordcount"
  const screen =
    "Trust project folder?\n /private/tmp/owned gate/word \n count                 \n \nThis allows pi to load project resources.\n → Trust                     \n   Trust parent folder\n"
  expect(trustDialogInput("pi", screen, repo)).toEqual({ dialog: "folder", input: "\r" })
  expect(trustDialogInput("pi", screen, "/private/tmp/ownedgate/wordcount")).toBeNull()
  expect(trustDialogInput("pi", screen.replace("count ", "count-other "), repo)).toBeNull()
  expect(trustDialogInput("pi", screen.replace("/tmp/owned", "/tmp/foreign"), repo)).toBeNull()
})

test("Claude refuses the retained clipped trust footer without workspace and affirmative choice", () => {
  expect(
    trustDialogInput(
      "claude-code",
      "\n Claude Code'll be able to read, edit, and execute files here.\n\n Security guide\n\n ❯ No, exit\n\n Enter to confirm · Esc to cancel",
      "/private/tmp/owned-gate/wordcount",
    ),
  ).toBeNull()
})

test("isolated App gate loads installed product hooks without personal plugin hooks", () => {
  const settings = {
    hooks: {
      Stop: [
        {
          matcher: "*",
          hooks: [
            { command: "qualitylayer hook stop", timeout: 5 },
            { command: "private-notifier" },
          ],
        },
      ],
      UserPromptSubmit: [{ hooks: [{ command: "/app/qualitylayer hook prompt" }] }],
      PostToolUse: [{ hooks: [{ command: "unrelated-plugin" }] }],
    },
  }
  expect(installedQualityLayerHooks(settings)).toEqual({
    Stop: [{ matcher: "*", hooks: [{ command: "qualitylayer hook stop", timeout: 5 }] }],
    UserPromptSubmit: [{ hooks: [{ command: "/app/qualitylayer hook prompt" }] }],
  })
  expect(settings.hooks.Stop[0]?.hooks).toHaveLength(2)
})

test("Claude login failure explains why the isolated App-start test never ran", () => {
  expect(nativeLoginProblem('{"result":"Not logged in · Please run /login"}')).toContain(
    "App Start was not tested",
  )
  expect(nativeLoginProblem("No task was created")).toBeNull()
  expect(nativeLoginProblem("Logged in")).toBeNull()
})

test("a Codex model the account does not offer to the CLI names the model and the way out", () => {
  const problem = nativeLoginProblem(
    "ERROR: The 'gpt-6.1-terra' model is not supported when using Codex with a ChatGPT account.",
  )
  expect(problem).toContain("gpt-6.1-terra")
  expect(problem).toContain("--model")
})

test("the measured native expired-token rejection stops the gate without matching authentication discussion", () => {
  const error = "Error: Your authentication token has expired. Please try refreshing it."
  expect(nativeLoginProblem(error)).toContain("rejected its authentication token")
  expect(nativeLoginProblem(`Welcome to Pi\n${error}\n`)).not.toBeNull()
  expect(nativeLoginProblem(`Explain this error: ${error}`)).toBeNull()
  expect(nativeLoginProblem("A token may expire; refresh it when needed.")).toBeNull()
})

test("Pi's active OAuth invalidation stops qualification without treating arbitrary 401 text as login failure", () => {
  const failure = `Error: OAuth refresh failed for openai-codex: OpenAI Codex token refresh failed (401): {
   "error": {
     "message": "Your refresh token has been invalidated. Please try signing in again.",
     "type": "invalid_request_error",
     "param": null,
     "code": "refresh_token_invalidated"
   }
 }
 If this looks like a pi bug, /bug sends a report to the developers.`
  expect(nativeLoginProblem(failure)).toContain("Pi")
  expect(nativeLoginProblem(failure)).toContain("/login openai-codex")
  for (const text of [
    "HTTP401 refresh_token_invalidated",
    'Handle a response with code "refresh_token_invalidated" in the app.',
    `Explain this logged error: ${failure}`,
    failure.replace("openai-codex:", "other-provider:"),
    failure.replace("(401)", "(500)"),
    failure.replace('"refresh_token_invalidated"', '"rate_limit_exceeded"'),
    failure.slice(0, failure.indexOf('"code"')),
    failure.replace('"code"', `${"x".repeat(1025)}"code"`),
  ])
    expect(nativeLoginProblem(text)).toBeNull()
})

test("the measured OpenCode ChatGPT usage-limit error stops qualification without matching ordinary quota discussion", () => {
  const failure = "Error: ChatGPT usage limit reached. Check ChatGPT Settings → Usage for details."
  expect(nativeLoginProblem(failure)).toContain("usage limit")
  expect(nativeLoginProblem(`\n  ${failure}\n`)).toContain("usage limit")
  for (const text of [
    "ChatGPT usage limit reached",
    "Error: usage limit reached",
    `Explain this logged error: ${failure}`,
    `> ${failure}`,
    failure.replace("ChatGPT", "Another provider"),
    failure.replace("usage limit reached", "usage available"),
    failure.replace("Check ChatGPT Settings → Usage for details.", "Retry the request."),
  ])
    expect(nativeLoginProblem(text)).toBeNull()
})

test("Claude first-run theme accepts only the measured selected text-style screen", () => {
  const screen =
    "Let's get started.\nChoose the text style that looks best with your terminal\nTo change this later, run /theme\n❯ ✔ Dark mode\nLight mode"
  expect(nativeSetupInput("claude-code", screen)).toEqual({ dialog: "theme", input: "\r" })
  expect(nativeSetupInput("codex", screen)).toBeNull()
  expect(nativeSetupInput("claude-code", screen.replace("❯ ✔", ""))).toBeNull()
  expect(nativeSetupInput("claude-code", "Consent to auto mode?\n❯ Yes")).toBeNull()
  expect(nativeSetupInput("claude-code", "Trust this folder?\n❯ Yes")).toBeNull()
})

test("Claude first-run security notice is distinct from trust, login and consent", () => {
  const screen =
    "Welcome to Claude Code v2.1.296\nSecurity notes:\nYou're responsible for Claude's actions\nonly use it with code you trust\nPress Enter to continue…"
  expect(nativeSetupInput("claude-code", screen)).toEqual({
    dialog: "security-notice",
    input: "\r",
  })
  expect(nativeSetupInput("codex", screen)).toBeNull()
  expect(nativeSetupInput("claude-code", screen.replace("Security notes:", "Sign in:"))).toBeNull()
  expect(nativeSetupInput("claude-code", "Trust this folder?\nPress Enter to continue…")).toBeNull()
  expect(
    nativeSetupInput("claude-code", "Consent to auto mode?\nPress Enter to continue…"),
  ).toBeNull()
  expect(
    nativeSetupInput("claude-code", "Accept terms of service\nPress Enter to continue…"),
  ).toBeNull()
})

test("a person reads the Plan for three minutes by default before starting the build", () => {
  expect(DEFAULT_PLAN_READ_SECONDS).toBe(180)
  expect(planReadSeconds(undefined)).toBe(180)
  // The flag stays.
  expect(planReadSeconds("30")).toBe(30)
  expect(planReadSeconds("0")).toBe(0)
})

test("the product is told which agent executable the gate runs, so no launcher on PATH stands in for it", () => {
  const native = "/opt/codex/bin/codex"
  expect(agentProductEnv("codex", { QUALITYLAYER_RELEASE_CODEX: native })).toEqual({
    QUALITYLAYER_CODEX_BIN: native,
  })
  // Without an explicit executable the agent is whatever PATH names: nothing to pass.
  expect(agentProductEnv("codex", {})).toEqual({})
  expect(agentProductEnv("claude-code", { QUALITYLAYER_RELEASE_CODEX: native })).toEqual({})
})

function questionApi() {
  let current: { stage: string; question: Question | null } = { stage: "discuss", question: null }
  let answerStatus = 200
  const calls: { path: string; method: string; body?: unknown }[] = []
  return {
    calls,
    show: (question: Question | null, stage = "discuss") => {
      current = { stage, question }
    },
    refuse: (status: number) => {
      answerStatus = status
    },
    api: async (path: string, init?: RequestInit) => {
      calls.push({
        path,
        method: init?.method ?? "GET",
        ...(typeof init?.body === "string" ? { body: JSON.parse(init.body) } : {}),
      })
      return init?.method === "POST"
        ? Response.json({ answered: answerStatus === 200 }, { status: answerStatus })
        : Response.json({ task: current })
    },
  }
}

const fixtureQuestion = (patch: Partial<Question> = {}): Question => ({
  id: "q1",
  number: 1,
  asked: 100,
  question: "Which behavior should the fixture use?",
  choices: [{ label: "Keep the old behavior" }, { label: "Use the proposed behavior" }],
  recommended: 1,
  ...patch,
})

test("the fixture watcher answers the normalized App focus once and follows the next batch focus", async () => {
  const fake = questionApi()
  const answer = fixtureQuestionResponder("fixture", fake.api)
  expect(await answer("real-project~human-task")).toBeNull()
  expect(fake.calls).toHaveLength(0)
  expect(await answer("fixture~reference task")).toBeNull()
  fake.show(fixtureQuestion())
  expect(await answer("fixture~reference task")).toEqual({
    taskId: "fixture~reference task",
    id: "q1",
    number: 1,
    asked: 100,
    choice: 1,
  })
  expect(await answer("fixture~reference task")).toBeNull()
  expect(fake.calls.filter((call) => call.method === "POST")).toEqual([
    {
      path: "/api/tasks/fixture~reference%20task/question/answer",
      method: "POST",
      body: { id: "q1", choice: 1 },
    },
  ])
  // Detail.question is the next batch focus; the watcher never answers a hidden batch list.
  fake.show(fixtureQuestion({ id: "batch-q2", number: 2, recommended: 0 }))
  expect(await answer("fixture~reference task")).toMatchObject({ number: 2, choice: 0 })
  fake.show(fixtureQuestion({ asked: 200 }))
  expect(await answer("fixture~reference task")).toMatchObject({ number: 1, asked: 200, choice: 1 })
  fake.show(fixtureQuestion({ number: 3, asked: 200 }))
  expect(await answer("fixture~reference task")).toMatchObject({ number: 3, choice: 1 })
  expect(fake.calls.filter((call) => call.method === "POST")).toHaveLength(4)
})

test("fixture question answering leaves whole gates and closed tasks to their existing paths", async () => {
  const fake = questionApi()
  const answer = fixtureQuestionResponder("fixture", fake.api)
  for (const gate of ["01-plan.md", "final"]) {
    fake.show(fixtureQuestion({ gate }), gate === "final" ? "verify" : "plan")
    expect(await answer("fixture~reference")).toBeNull()
  }
  for (const stage of ["shipped", "abandoned"]) {
    fake.show(fixtureQuestion(), stage)
    expect(await answer("fixture~reference")).toBeNull()
  }
  expect(fake.calls.some((call) => call.method === "POST")).toBe(false)
})

test("ordinary Implement and Verify questions are answered", async () => {
  const fake = questionApi()
  const answer = fixtureQuestionResponder("fixture", fake.api)
  for (const [index, stage] of ["implement", "verify"].entries()) {
    fake.show(fixtureQuestion({ number: index + 1, id: `ordinary-${stage}` }), stage)
    expect(await answer("fixture~reference")).toMatchObject({ number: index + 1, choice: 1 })
  }
  expect(fake.calls.filter((call) => call.method === "POST")).toHaveLength(2)
})

test("a task's Plan asks are answered; its Plan gate's own approval question is not", async () => {
  const fake = questionApi()
  const answer = fixtureQuestionResponder("fixture", fake.api)
  // A choice that appeared while the Plan was written (`late`) has no gate: the person answers it.
  fake.show(fixtureQuestion({ id: "plan-late", number: 4, late: true }), "plan")
  expect(await answer("fixture~task")).toMatchObject({ number: 4, choice: 1 })
  // The Plan review's own question on an item is answered; the gate's approval is the header's.
  fake.show(
    fixtureQuestion({ id: "plan-item", number: 5, gate: "01-plan.md", item: "plan:finding:1" }),
    "plan",
  )
  expect(await answer("fixture~task")).toMatchObject({ number: 5 })
  fake.show(fixtureQuestion({ id: "plan-approve", number: 6, gate: "01-plan.md" }), "plan")
  expect(await answer("fixture~task")).toBeNull()
  // The Implement stage asks nothing, so there is nothing to answer there either.
  fake.show(null, "implement")
  expect(await answer("fixture~task")).toBeNull()
  expect(fake.calls.filter((call) => call.method === "POST")).toHaveLength(2)
})

test("an unsuccessful App answer is surfaced and is not recorded as delivered", async () => {
  const fake = questionApi()
  const answer = fixtureQuestionResponder("fixture", fake.api)
  fake.show(fixtureQuestion())
  fake.refuse(422)
  await expect(answer("fixture~reference")).rejects.toThrow("HTTP 422")
  fake.refuse(200)
  expect(await answer("fixture~reference")).toMatchObject({ number: 1, choice: 1 })
  expect(await answer("fixture~reference")).toBeNull()
})

test.skipIf(process.platform === "win32")(
  "an isolated gate selects the explicit native Codex executable",
  () => {
    const home = mkdtempSync(join(tmpdir(), "ql-native-codex-"))
    try {
      const native = join(home, "native-codex")
      writeFileSync(native, '#!/bin/sh\nprintf "%s\\n" "$HOME"\n')
      chmodSync(native, 0o755)
      const env = { HOME: home, PATH: "", QUALITYLAYER_RELEASE_CODEX: native }
      const child = Bun.spawnSync([agentExecutable("codex", env)], { env })
      expect(child.exitCode).toBe(0)
      expect(child.stdout.toString().trim()).toBe(home)
      expect(agentExecutable("codex", {})).toBe("codex")
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  },
)

test("the final reference check resolves the browser cache installed in the agent's temporary HOME", async () => {
  const root = mkdtempSync(join(tmpdir(), "ql-final-reference-home-"))
  try {
    const repo = join(root, "repo")
    const coordinatorHome = join(root, "coordinator-home")
    const agentHome = join(root, "agent-home")
    for (const dir of [repo, coordinatorHome, agentHome]) mkdirSync(dir, { recursive: true })
    const inherited = { ...process.env } as Record<string, string>
    for (const key of ["PLAYWRIGHT_BROWSERS_PATH", "XDG_CACHE_HOME", "PWTEST_SERVER_REGISTRY"])
      delete inherited[key]
    const env = {
      ...inherited,
      HOME: coordinatorHome,
      USERPROFILE: coordinatorHome,
      LOCALAPPDATA: join(coordinatorHome, "AppData", "Local"),
      EXPECTED_AGENT_HOME: agentHome,
    }
    const agentEnv = {
      ...env,
      HOME: agentHome,
      USERPROFILE: agentHome,
      LOCALAPPDATA: join(agentHome, "AppData", "Local"),
      CODEX_HOME: join(root, "agent-codex"),
    }
    const playwright = JSON.stringify(import.meta.resolve("playwright-core"))
    const setup = Bun.spawnSync(
      [
        process.execPath,
        "-e",
        `import {chromium} from ${playwright};import {mkdirSync,writeFileSync} from "node:fs";import {dirname} from "node:path";const executable=chromium.executablePath();mkdirSync(dirname(executable),{recursive:true});writeFileSync(executable,"local browser-resolution fixture");console.log(executable)`,
      ],
      { cwd: repo, env: agentEnv },
    )
    expect(setup.exitCode).toBe(0)
    expect(setup.stdout.toString()).toContain(agentHome)
    writeFileSync(
      join(repo, "reference.test.ts"),
      `import {expect,test} from "bun:test";import {existsSync} from "node:fs";import {chromium} from ${playwright};test("reference browser installed by agent",()=>{expect(process.env.HOME).toBe(process.env.EXPECTED_AGENT_HOME);expect(existsSync(chromium.executablePath())).toBe(true);console.log("REFERENCE_HOME="+process.env.HOME);console.log("REFERENCE_BROWSER="+chromium.executablePath())})`,
    )
    const result = await referenceTests({ repo, env, agentEnv })
    expect(result.code).toBe(0)
    expect(result.out).toContain(`REFERENCE_HOME=${agentHome}`)
    expect(result.out).toContain(`REFERENCE_BROWSER=${setup.stdout.toString().trim()}`)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("the final reference check runs what the task shipped: no forced colour, no test another writer left untracked", async () => {
  const root = mkdtempSync(join(tmpdir(), "ql-final-reference-own-"))
  try {
    const repo = join(root, "repo")
    mkdirSync(repo, { recursive: true })
    const git = (...args: string[]) =>
      Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], {
        cwd: repo,
      })
    git("init", "-q")
    writeFileSync(
      join(repo, "shipped.test.ts"),
      `import {expect,test} from "bun:test";test("the shell's forced colour does not reach the project",()=>{expect(process.env.FORCE_COLOR).toBeUndefined()})`,
    )
    git("add", "shipped.test.ts")
    git("commit", "-qm", "the task's test")
    writeFileSync(
      join(repo, "stray.test.ts"),
      `import {expect,test} from "bun:test";test("another writer is mid-change",()=>{expect(1).toBe(2)})`,
    )
    const env = { ...(process.env as Record<string, string>), FORCE_COLOR: "3" }
    const result = await referenceTests({ repo, env, agentEnv: env })
    expect(result.code).toBe(0)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("the final reference check runs a Python project's own tests", async () => {
  const root = mkdtempSync(join(tmpdir(), "ql-final-reference-python-"))
  try {
    mkdirSync(join(root, "tests"))
    const file = join(root, "tests/test_sum.py")
    const env = process.env as Record<string, string>
    const check = (sum: number) => {
      writeFileSync(
        file,
        `import unittest\nclass Sum(unittest.TestCase):\n    def test_sum(self):\n        self.assertEqual(1 + 1, ${sum})\n`,
      )
      return referenceTests({ repo: root, env, agentEnv: env })
    }
    expect((await check(2)).code).toBe(0)
    expect((await check(3)).code).not.toBe(0)
    // Its own environment holds the packages its tests import.
    mkdirSync(join(root, ".venv/bin"), { recursive: true })
    writeFileSync(join(root, ".venv/bin/python"), "#!/bin/sh\nexit 0\n", { mode: 0o755 })
    expect((await check(3)).code).toBe(0)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("workflow preflight explains a trial the candidate does not trust", async () => {
  const root = mkdtempSync(join(tmpdir(), "ql-gate-key-preflight-"))
  try {
    const binary = fakeExecutable(
      root,
      "qualitylayer",
      `console.log(JSON.stringify({ok:false,error:{code:"licence_required",message:"Trial signature refused"}})); process.exit(1)`,
    )
    const result = await workflowAccess({
      binary,
      repo: root,
      env: { ...process.env } as Record<string, string>,
    })
    expect(result.code).toBe("licence_required")
    for (const way of ["QUALITYLAYER_TEST_TRIAL_KEY_FILE", "--state", "--trust-test-key"])
      expect(result.message).toContain(way)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("workflow preflight records the checked candidate and its refusal", async () => {
  const root = mkdtempSync(join(tmpdir(), "ql-gate-key-preflight-"))
  try {
    const binary = fakeExecutable(
      root,
      "qualitylayer",
      `console.log(JSON.stringify({ok:false,error:{code:"workflow_unavailable",message:"workflow texts unavailable"}})); process.exit(1)`,
    )
    const result = await workflowAccess({
      binary,
      repo: root,
      env: { ...process.env } as Record<string, string>,
    })
    expect(result.ok).toBe(false)
    expect(result.code).toBe("workflow_unavailable")
    expect(result.message).toContain("before any agent turn")
    expect(result.provenance.binary).toBe(binary)
    expect(result.provenance.binarySha256).toMatch(/^[a-f0-9]{64}$/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

for (const { available, replaceTool } of [
  { available: false, replaceTool: false },
  { available: true, replaceTool: false },
  { available: true, replaceTool: true },
]) {
  test.skipIf(process.platform === "win32")(
    `release gate ${available ? "starts the native agent after" : "never starts the native agent without"} workflow access${replaceTool ? " refuses a changed native tool before spawn" : ""}`,
    async () => {
      const root = mkdtempSync(join(tmpdir(), "ql-gate-workflow-preflight-"))
      let gateRoot: string | undefined
      try {
        const state = join(root, "state"),
          home = join(root, "home"),
          codex = join(root, "codex")
        for (const path of [state, home, codex]) mkdirSync(path, { recursive: true })
        writeFileSync(join(codex, "auth.json"), "{}")
        const claude = join(home, ".claude")
        mkdirSync(claude)
        writeFileSync(
          join(claude, "settings.json"),
          JSON.stringify({
            apiKeyHelper: "owned-fixture-helper",
            permissions: { defaultMode: "default" },
          }),
        )
        const events = join(root, "events.jsonl")
        const binary = fakeExecutable(
          root,
          "fixture-qualitylayer",
          `
import { appendFileSync, cpSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const args = process.argv.slice(2);
if (args[0] === "serve") {
  const ready=existsSync(join(process.env.HOME,".agents","skills","ql-workflow","SKILL.md")) && existsSync(join(process.env.CODEX_HOME,"auth.json"));
  mkdirSync(process.env.CODEX_HOME,{recursive:true});
  appendFileSync(process.env.PREFLIGHT_EVENTS,JSON.stringify({kind:"server",profileReady:ready})+"\\n");
  if (${replaceTool}) writeFileSync(process.env.QUALITYLAYER_RELEASE_CLAUDE,"changed native fixture");
  const server = Bun.serve({hostname:"127.0.0.1",port:Number(args[args.indexOf("--port")+1]),fetch() { return Response.json({tasks:[]}); }});
  writeFileSync(join(process.env.QUALITYLAYER_HOME,"cockpit.lock"),JSON.stringify({pid:process.pid,port:server.port,token:"fixture-token"}));
} else if (args[0] === "install") {
  const state=process.env.QUALITYLAYER_HOME, home=process.env.HOME;
  const launcher=join(state,"bin","qualitylayer");
  mkdirSync(join(state,"bin"),{recursive:true}); cpSync(process.argv[1],launcher);
  for (const name of ["ql-workflow","ql-artifact","ql-quality","ql-manage"]) {
    const skill=join(home,".agents","skills",name); mkdirSync(join(skill,"agents"),{recursive:true});
    writeFileSync(join(skill,"SKILL.md"),"Side fixture "+launcher);
    writeFileSync(join(skill,"agents","openai.yaml"),"policy:\\n  allow_implicit_invocation: true\\n");
    const otherSkill=join(home,".claude","skills",name);mkdirSync(otherSkill,{recursive:true});writeFileSync(join(otherSkill,"SKILL.md"),"Side fixture "+launcher);
  }
  appendFileSync(process.env.PREFLIGHT_EVENTS,JSON.stringify({kind:"install"})+"\\n");
  console.log(JSON.stringify({ok:true}));
} else if (args.join(" ") === "artifact guide --json") {
  appendFileSync(process.env.PREFLIGHT_EVENTS,JSON.stringify({kind:"workflow",state:process.env.QUALITYLAYER_HOME,home:process.env.HOME})+"\\n");
  console.log(JSON.stringify(${JSON.stringify(
    available
      ? { ok: true, instructions: "Licensed fixture authoring guide" }
      : {
          ok: false,
          error: { code: "workflow_unavailable", message: "workflow texts unavailable" },
        },
  )}));
  process.exit(${available ? 0 : 1});
} else { console.error("Unexpected fixture command: "+args.join(" ")); process.exit(2); }
`,
        )
        // A direct native executable records argv without invoking a provider.
        const agent = "/bin/echo"
        const secondary = join(root, "unlaunched-native-secondary")
        // Where /bin/echo is a symlink (a multi-call coreutils), a plain copy is a symlink too and
        // chmod would reach the root-owned target.
        cpSync("/bin/echo", secondary, { dereference: true })
        chmodSync(secondary, 0o755)
        const report = join(root, "report.json")
        const child = Bun.spawn(
          [
            process.execPath,
            join(import.meta.dir, "run-agent.ts"),
            "--agent",
            "codex",
            "--binary",
            binary,
            "--state",
            state,
            "--report",
            report,
            "--keep",
            "--problem",
            '{"result":"Fixture usage limit reached"}',
          ],
          {
            env: {
              ...process.env,
              HOME: home,
              CODEX_HOME: codex,
              CLAUDE_CONFIG_DIR: claude,
              QUALITYLAYER_RELEASE_CODEX: agent,
              QUALITYLAYER_RELEASE_CLAUDE: secondary,
              PREFLIGHT_EVENTS: events,
            },
            stdout: "pipe",
            stderr: "pipe",
          },
        )
        const [out, err, code] = await Promise.all([
          new Response(child.stdout).text(),
          new Response(child.stderr).text(),
          child.exited,
        ])
        expect(code, out + err).toBe(1)
        expect(existsSync(report), out + err).toBe(true)
        const result = JSON.parse(readFileSync(report, "utf8"))
        gateRoot = dirname(result.repo)
        expect(result.workflowPreflight.ok).toBe(available)
        const observed = readFileSync(events, "utf8")
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line))
        expect(observed.map((row) => row.kind)).toEqual(
          available ? ["workflow", "install", "server"] : ["workflow"],
        )
        expect(observed[0]).toMatchObject({
          state,
          home: join(gateRoot as string, "home"),
        })
        expect(result.sessions).toHaveLength(available && !replaceTool ? 1 : 0)
        if (replaceTool) expect(result.reason).toContain("changed after profile preparation")
        else if (available) {
          expect(observed.find((row) => row.kind === "server")?.profileReady).toBe(true)
          expect(result.reason).toContain("Fixture usage limit reached")
          expect(readFileSync(join(result.logs, "plan-1.jsonl"), "utf8")).toContain("exec --json")
          expect(result.nativeProfile.executable).toBe(realpathSync(agent))
        } else {
          expect(result.reason).toContain("before any agent turn")
          expect(result.workflowPreflight.code).toBe("workflow_unavailable")
        }
      } finally {
        if (gateRoot) rmSync(gateRoot, { recursive: true, force: true })
        rmSync(root, { recursive: true, force: true })
      }
    },
  )
}

test("Claude first-run prompts accept only directories this fixture launched with", () => {
  const repo = "/tmp/ql-fixture/repo"
  const dir = "/tmp/ql-fixture/state/runs/planner/briefs"
  const prompt = (path: string) =>
    `Adding a new directory:\n\n${path}\n\nThis session hasn't worked here before.\n❯ No, exit\n  Yes, add it`
  expect(trustDialogInput("claude-code", prompt(dir), repo, [dir])).toEqual({
    dialog: "fixture-folder-0",
    input: "\x1b[B",
  })
  const selected = prompt(dir)
    .replace("❯ No, exit", "  No, exit")
    .replace("  Yes, add it", "❯ Yes, add it")
  expect(trustDialogInput("claude-code", selected, repo, [dir])?.input).toBe("\r")
  expect(trustDialogInput("claude-code", prompt(dir), repo, [])).toBeNull()
  expect(trustDialogInput("claude-code", prompt("/elsewhere"), repo, ["/elsewhere"])).toBeNull()
  expect(nativeLoginProblem("Your apiKeyHelper script is failing")).toContain("authenticate")
})

test("the run expects a Plan approval only when the gate mode asks the person for one", () => {
  expect(planApprovedByPerson(undefined)).toBe(true)
  expect(planApprovedByPerson('{"gateMode":"two-gates"}')).toBe(true)
  expect(planApprovedByPerson('{"gateMode":"verify-only"}')).toBe(false)
  expect(planApprovedByPerson('{"gateMode":"autonomous"}')).toBe(false)
})

const GALLERY = join(import.meta.dir, "../../../factory")

/** A run as a task pins it, on a real factory in a repository that `placeFactory` filled. */
async function pinnedFactory(factoryId: string, pages?: string) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "ql-gate-factory-")))
  try {
    placeFactory(root, null, pages)
    const ctx = realCtx({
      cwd: root,
      env: { HOME: root, QUALITYLAYER_HOME: join(root, "home"), PATH: process.env.PATH },
    })
    const repo = { id: `repo-${checkoutIdOf(root)}`, root }
    return (await resolveTaskLaunch(ctx, repo, { factoryId })).factoryRun
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

const round = (
  run: ResolvedFactoryRun,
  stageId: string,
  visit: number,
  over: Partial<StageAttemptRecord> = {},
) =>
  ({
    ...run.attempts[0],
    attemptId: `${stageId}-${visit}`,
    stageId,
    stageLabel: stageId,
    surface: run.pinnedSpec.blueprint.stages[stageId]?.surface ?? "stage",
    visit,
    status: "passed",
    startedAt: 0,
    endedAt: 90_000,
    gates: [],
    checkRecords: [],
    ...over,
  }) as StageAttemptRecord

test("--factory takes a built-in id or a folder, and a person names it by its title", () => {
  expect(factoryChoice("bugfix")).toEqual({ id: "ql/bugfix", name: "Bugfix" })
  expect(factoryChoice("ql/delivery").id).toBe("ql/delivery")
  expect(factoryWords(factoryChoice("ql/bugfix"))).toBe(" with the Bugfix factory")
  expect(factoryWords(null)).toBe("")
  const own = factoryChoice(join(GALLERY, "blueprints/hotfix"))
  expect(own.id).toBe("hotfix")
  expect(own.folder).toBe(join(GALLERY, "blueprints/hotfix"))
  expect(() => factoryChoice("no-such-factory")).toThrow(/neither/)

  const repo = mkdtempSync(join(tmpdir(), "ql-gate-place-"))
  try {
    placeFactory(repo, own, join(GALLERY, "examples/pages"))
    expect(existsSync(join(repo, ".qualitylayer/factories/hotfix/factory.yaml"))).toBe(true)
    expect(existsSync(join(repo, ".qualitylayer/pages/plan.md"))).toBe(true)
  } finally {
    rmSync(repo, { recursive: true, force: true })
  }
})

test("an unknown factory stops the gate before any provider work", () => {
  const result = Bun.spawnSync(
    [process.execPath, join(import.meta.dir, "run-agent.ts"), "--factory", "no-such-factory"],
    { env: { PATH: "" }, stdout: "pipe", stderr: "pipe" },
  )
  expect(result.exitCode).toBe(2)
  expect(result.stderr.toString()).toContain("no-such-factory")
})

test("the person approves a factory's own stage once they have read it, and gives one more fix round", async () => {
  const run = await pinnedFactory("ql/bugfix")
  const sent: { path: string; body: Record<string, unknown> }[] = []
  const decide = stageGateResponder(async (path, init) => {
    sent.push({ path, body: JSON.parse(String(init?.body)) })
    return new Response("{}")
  }, 1000)
  const gate = { gateId: "repro", kind: "approve", state: "pending", revisionDigest: "r1" } as const
  const waiting: ResolvedFactoryRun = {
    ...run,
    status: "waiting-human",
    executingAttemptId: "reproduce-1",
    attempts: [round(run, "reproduce", 1, { status: "waiting-human", gates: [gate] })],
  }
  expect(await decide("p~t", { ...waiting, status: "running" }, 0)).toBeNull()
  expect(await decide("p~t", waiting, 0)).toBeNull()
  expect(sent).toEqual([])
  expect(await decide("p~t", waiting, 1000)).toMatchObject({
    stage: "reproduce",
    gate: "repro",
    decision: "approved",
  })
  expect(sent[0]?.path).toBe("/api/tasks/p~t/factory-gate")
  expect(sent[0]?.body).toMatchObject({
    decision: "approved",
    gateKey: { attemptId: "reproduce-1", gateId: "repro", revisionDigest: "r1" },
  })

  const picky = stageGateResponder(
    async (path, init) => {
      sent.push({ path, body: JSON.parse(String(init?.body)) })
      return new Response("{}")
    },
    0,
    async () => ({ pageDigest: "seen", changes: true }),
  )
  expect((await picky("p~t", waiting, 0))?.decision).toBe("sent back")
  expect(sent.at(-1)?.body).toMatchObject({
    decision: "changes-requested",
    pageDigest: "seen",
  })

  const delivery = await pinnedFactory("ql/delivery")
  const outOfRounds = (visit: number): ResolvedFactoryRun => ({
    ...delivery,
    status: "blocked-recovery",
    executingAttemptId: `checks-${visit}`,
    attempts: [
      round(delivery, "checks", visit, {
        status: "blocked-recovery",
        checkRecords: [{ point: "suite", outcome: "failed" }] as never,
      }),
    ],
  })
  await decide("p~t", outOfRounds(5), 2000)
  expect(await decide("p~t", outOfRounds(5), 3000)).toMatchObject({ decision: "fix once more" })
  expect(sent.at(-1)).toMatchObject({
    path: "/api/tasks/p~t/factory-recover",
    body: { attemptId: "checks-5", action: "back" },
  })
  await decide("p~t", outOfRounds(6), 4000)
  await expect(decide("p~t", outOfRounds(6), 5000)).rejects.toThrow(/fix rounds again/)
})

test("the report walks a factory's stages with the ways back and each approval", async () => {
  const run = await pinnedFactory("ql/delivery")
  const approved = { gateId: "plan", kind: "approve", state: "approved", revisionDigest: "r" }
  const walked: ResolvedFactoryRun = {
    ...run,
    status: "completed",
    attempts: [
      round(run, "plan", 1, {
        gates: [{ ...approved, decidedBy: "app", decidedAt: 0 }] as never,
        transitionTaken: { to: "implement", fact: "gate.approved", reason: "" },
      }),
      round(run, "implement", 1, { transitionTaken: { to: "checks", reason: "always" } }),
      round(run, "checks", 1, {
        transitionTaken: { to: "implement", fact: "suite.failed", reason: "" },
      }),
      round(run, "implement", 2, { transitionTaken: { to: "checks", reason: "always" } }),
    ],
  }
  const walk = factoryWalk(walked)
  expect(walk.stages.map(({ stage, visit }) => `${stage}#${visit}`)).toEqual([
    "plan#1",
    "implement#1",
    "checks#1",
    "implement#2",
  ])
  expect(walk.stages[0]?.minutes).toBe(1.5)
  expect(walk.loops).toEqual([{ from: "checks", to: "implement", because: "suite.failed" }])
  expect(walk.approvals).toEqual([
    {
      stage: "plan",
      visit: 1,
      gate: "plan",
      state: "approved",
      by: "app",
      at: new Date(0).toISOString(),
    },
  ])
  expect(askedApprovals(walked, ["01-plan.md", "final"])).toEqual(["01-plan.md", "final"])
  expect(askedApprovals({ ...walked, attempts: [] }, ["01-plan.md", "final"])).toEqual(["final"])
  expect(factoryProblems({ id: "ql/delivery", name: "" }, walked)).toEqual([])
  expect(factoryProblems({ id: "ql/bugfix", name: "" }, run)).toHaveLength(2)
})
