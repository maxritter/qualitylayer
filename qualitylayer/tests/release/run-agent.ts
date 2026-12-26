// The release gate: a real agent carries the reference task from problem to
// shipped, the way a user would: the App approves the Plan, the harness starts
// Implement in a fresh session with a natural-language QualityLayer request on the qualification model
// (the user's move at the Implement stop), and the App makes the final approval;
// the checks and the independent review run by themselves.
//
//   bun run release-gate --agent claude-code|codex|antigravity [--model <m>] [--keep]
//   QUALITYLAYER_RELEASE_CODEX=/absolute/native/codex selects a native Codex under the empty HOME.
//                        [--plan-only] [--fixture ui|backend|bug|migration|review|wiring] [--problem "<text>"] [--report <folder|file.json>]
//                        [--strict-stop] [--plan-read-seconds <n>]
//                        [--resume-planner] [--factory <built-in id | folder>] [--pages <folder>]
//
// --factory: the person names this factory when they ask for the task, and approves its own stages as
// they approve the Plan. A folder is copied to `.qualitylayer/factories/<id>/`. --pages: the folder is
// the repository's `.qualitylayer/pages/`. The report then holds `factory` (the stages walked, the ways
// back, each approval) and `pages` (one reading per stop and visit).
// --send-back [words]: request changes once on the final page and a code line, then verify the return.
//
// --resume-planner: at the Implement stop the build continues the planner's own conversation with "build here"
// (its session is resumed), as the 9 Nov task did, instead of the default fresh session with the harness's
// request. The build then carries the planning conversation.
//
// A new task has the three steps (Plan, Implement, Verify): the person here answers the Plan's
// batch of questions, a Your call of the Plan with the agent's recommendation, and approves the
// Plan after reading it for --plan-read-seconds (180 by default; an Approve that is locked is
// waited for) and the final approval. The report records `taskFiles` (the folder holds exactly the
// three Markdown files plus agents/, research/, artifacts/, reviews/, records/ and evidence/; a
// failed oracle fails a run), and per-step timestamps (`stageTimes`, `stageMinutes`, `milestones`)
// from the task's own events. --strict-stop also fails a planner session that ends before the
// person decided the Plan. --remote <owner/name> pushes the fixture's main to that (disposable) GitHub
// repository, works on a branch of its own, and approves the final review with "Approve and open
// a pull request": the run ends at a real pull request. The repository must be empty, one per run.
// It reads the token `gh auth token` holds.
//
// The agent uses its own login. QualityLayer state lives in a temporary QUALITYLAYER_HOME.
// Antigravity prompt runs keep settings and history in a disposable HOME and load the
// candidate's skills and hooks from the fixture repository alone.
//
// The beta smoke run (beta-smoke.ts) drives the same flow on a published release:
//   --binary <file>       a published release binary, instead of the development build
//   --state <dir>         a prepared QUALITYLAYER_HOME, instead of a fresh one

import { spawn } from "node:child_process"
import {
  appendFileSync,
  closeSync,
  cpSync,
  existsSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { mkdir } from "node:fs/promises"
import { tmpdir, userInfo } from "node:os"
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path"
import { createHeadlessTerminal } from "restty/headless"
import { collect, summarize } from "../../scripts/transcript-cost.ts"
import { BINARY_VARIABLES } from "../../src/core/agents/binary.ts"
import { BINARIES, NATIVE_AGENTS, type NativeAgent } from "../../src/core/agents/ids.ts"
import { readConfig, writeConfig } from "../../src/core/config.ts"
import { reviewerOf } from "../../src/core/config-values.ts"
import { type GateFile, readGate } from "../../src/core/gate/gate.ts"
import { renderSkills } from "../../src/core/install/skills.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { acceptedStopSequence } from "../../src/core/run/bind.ts"
import type {
  ProcessIdentity,
  RunRecord,
  RunSettings,
  StartRequest,
} from "../../src/core/run/contracts.ts"
import { intentHelperRunning } from "../../src/core/run/intent.ts"
import { AGENT_CAPABILITIES, resolvePermission } from "../../src/core/run/launch-spec.ts"
import type { HostFrame } from "../../src/core/run/protocol.ts"
import {
  cleanupOwned,
  connectHost,
  identityState,
  listRuns,
  readHost,
  readLaunch,
  readRun,
  signalOwned,
  updateRun,
} from "../../src/core/run/registry.ts"
import { screenText } from "../../src/core/run/restore.ts"
import { openQuestion, type Question } from "../../src/core/task/question.ts"
import { loadTask } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import { locate } from "../../src/server/api.ts"
import { TerminalReceiver } from "../../src/ui/agent-window/transport.ts"
import { browserCookie } from "../helpers/cockpit.ts"
import { entitleState } from "../helpers/entitled.ts"
import { BINARY, ensureBuilt } from "../helpers/tmpRepo.ts"
import { placeAntigravityIntegration } from "./antigravity-prompt.ts"
import { preflightCopilotReviewer } from "./copilot-preflight.ts"
import { EvalDocuments } from "./eval-documents.ts"
import { fileSha256 } from "./native-file.ts"
import {
  AccessOnlyAdmissionError,
  type AccessOnlyBinding,
  assertAccessOnly,
  assertPinnedTools,
  type ProfilePolicy,
  prepareProfile,
  profileCommand,
  profileEffort,
  profileEnvironment,
  QUALIFICATION_EFFORT,
  WORKFLOW_TEST_CONFIG,
  workflowTestModel,
} from "./native-profile.ts"
import {
  assertNativeProfileSetConfig,
  prepareNativeProfileSet,
  readNativeProfileSetAdmission,
} from "./native-profile-set.ts"
import {
  installTerminalDesktopWitness,
  nativeConversationId,
  type TerminalFixtureReply,
  type TerminalFixtureState,
  terminalFixtureReply,
  terminalReplyKey,
} from "./terminal-actor.ts"

export { codexConfig } from "./native-profile.ts"

import { pinnedRunOf } from "../../src/core/factory-runtime/stage-text.ts"
import { beforeCall } from "../../src/core/stop/drawing.ts"
import type { TaskDetail, TaskSummary } from "../../src/server/api-types.ts"
import {
  admitExtraApp,
  extraAppAgent,
  extraNativeContinuity,
  prepareExtraNativeProfile,
} from "./extra-native-profile.ts"
import {
  admitExtraTerminal,
  type ExtraTerminalInput,
  prepareExtraTerminalTurn,
  proveExtraTerminalTurn,
  waitNativeExit,
} from "./extra-native-terminal.ts"
import {
  askedApprovals,
  factoryChoice,
  factoryProblems,
  factoryWalk,
  factoryWords,
  placeFactory,
  recordedOutput,
  type StageDecision,
  stageGateResponder,
} from "./factory-run.ts"
import {
  answerAll,
  buildProgressProblems,
  type FinalRefusal,
  finalGateTurn,
  LockWatch,
  planApprovalDue,
  planBeingRead,
  plannerStopProblem,
  type TaskEventRow,
  taskVerdict,
  yourCallResponder,
} from "./gate-flow.ts"
import { keepRun } from "./kept-run.ts"
import {
  configuredBypassStartupInput,
  NATIVE_APPROVAL_WAIT_MS,
  NativeApprovalObserver,
  type NativeApprovalWait,
} from "./native-approval.ts"
import { prepareNativeAuth, reconcileNativeAuth } from "./native-auth.ts"
import { prepareNativeScanners } from "./native-scanners.ts"
import { pageCosts } from "./page-cost.ts"
import { observeJudge, reportLocation } from "./page-evidence.ts"
import {
  makeReviewBranch,
  migrationFactory,
  prepareSmallProject,
  proposedShipping,
  reviewFoundBoundary,
} from "./page-fixtures.ts"
import { PageJourney } from "./page-journey.ts"
import { prepareClaudeAccount } from "./person-login.ts"
import { lineCountOracle, releaseTaskFixture, reproducedLineBug } from "./task-fixture.ts"

/** Every supported native agent has a release adapter for the App and outside workflow. */
export type AgentName = NativeAgent

export function accessOnlyBinding(
  env: Record<string, string | undefined>,
  sessionMs: number,
  now = Date.now(),
): AccessOnlyBinding | undefined {
  const file = env.QUALITYLAYER_RELEASE_ACCESS_ONLY_FILE
  const digest = env.QUALITYLAYER_RELEASE_ACCESS_ONLY_SHA256
  const until = env.QUALITYLAYER_RELEASE_ACCESS_ONLY_DEADLINE_MS
  const accountSha256 = env.QUALITYLAYER_RELEASE_ACCESS_ONLY_ACCOUNT_SHA256
  if (
    file === undefined &&
    digest === undefined &&
    until === undefined &&
    accountSha256 === undefined
  )
    return undefined
  const deadline = Number(until)
  if (
    !file ||
    !isAbsolute(file) ||
    !digest ||
    !/^[a-f0-9]{64}$/.test(digest) ||
    !accountSha256 ||
    !/^[a-f0-9]{64}$/.test(accountSha256) ||
    !Number.isSafeInteger(deadline) ||
    !Number.isFinite(sessionMs) ||
    sessionMs <= 0 ||
    deadline <= 0 ||
    deadline - now > 2_147_483_647
  )
    throw new Error(
      "Access-only mode requires an explicit capsule, reviewed digest and bounded job deadline",
    )
  return { file, sha256: digest, accountSha256, deadline }
}

export function nativeAccessAuthFailure(agent: string, line: string): boolean {
  try {
    const event = JSON.parse(line)
    if (!event || typeof event !== "object") return false
    if (agent === "claude-code")
      return event.type === "result" && event.is_error === true && event.api_error_status === 401
    return (
      agent === "codex" &&
      ["error", "turn.failed"].includes(event.type) &&
      ((event.error?.status ?? event.status) === 401 ||
        ["invalid_api_key", "authentication_error"].includes(event.error?.code ?? event.code))
    )
  } catch {
    return false
  }
}

export function qualificationAfterAuth(
  result: { ok: boolean; reason: string },
  auth: { failed: number; conflicts: number },
  home: string,
) {
  return auth.failed || auth.conflicts
    ? {
        ok: false,
        reason: `${result.reason}; native auth recovery failed or conflicted; private home retained at ${home}`,
      }
    : result
}

export function accessOnlyRefusal(cause: unknown, agent: string, binarySha256: string) {
  return cause instanceof AccessOnlyAdmissionError
    ? {
        ok: false as const,
        source: "native-profile-preflight" as const,
        code: cause.code,
        agent,
        binarySha256,
        capsuleSha256: cause.binding.sha256,
        accountSha256: cause.binding.accountSha256,
      }
    : null
}

/** Whether the run expects a person's Plan approval: `verify-only` and `autonomous` approve the Plan themselves. */
export function planApprovedByPerson(configPatch: string | undefined): boolean {
  if (configPatch === undefined) return true
  try {
    const mode = (JSON.parse(configPatch) as { gateMode?: unknown }).gateMode
    return mode !== "verify-only" && mode !== "autonomous"
  } catch {
    return true
  }
}

export function appGateRequest(
  agent: AgentName,
  task: string,
  perm: RunSettings["perm"],
  key: string,
  model?: string,
  policy: ProfilePolicy = "qualification",
): StartRequest {
  return {
    agent,
    purpose: { kind: "task", task },
    idempotencyKey: key,
    works: "checkout",
    mode: "plain",
    settings: {
      perm,
      ...(model ? { model } : {}),
      effort:
        agent === "codex" || agent === "claude-code" ? profileEffort(policy) : QUALIFICATION_EFFORT,
      windowMode: "open",
    },
    cols: 100,
    rows: 30,
    ...(perm === "bypass" ? { confirmBypass: true } : {}),
  }
}

export async function pairGateApi(
  link: string,
  base: string,
  request: (url: string, init?: RequestInit) => Promise<Response> = fetch,
) {
  const url = new URL(link)
  if (
    url.origin !== base ||
    !/^\/pair\/[A-Za-z0-9_-]+$/.test(url.pathname) ||
    (url.search !== "" && url.search !== "?in=browser")
  )
    throw new Error(
      `The gate needs the isolated server's CLI pair link (expected origin ${base}; actual origin ${url.origin}; path ${url.pathname.startsWith("/pair/") ? "pair" : "other"}; query ${url.search !== ""})`,
    )
  const response = await request(url.href, {
    redirect: "manual",
    signal: AbortSignal.timeout(5000),
  })
  const cookie = response.headers.get("set-cookie")?.split(";")[0]
  if (response.status !== 302 || !cookie) throw new Error("The gate's CLI pairing was not redeemed")
  return (path: string, init: RequestInit = {}) =>
    request(`${base}${path}`, {
      ...init,
      signal: init.signal ?? AbortSignal.timeout(15000),
      headers: {
        ...Object.fromEntries(new Headers(init.headers)),
        cookie,
        origin: base,
        "content-type": "application/json",
      },
    })
}

export function trustDialogInput(
  agent: AgentName,
  screen: string,
  repo: string,
  fixtureDirectories: readonly string[] = [],
): {
  dialog: "folder" | `fixture-folder-${number}` | "hooks" | "hooks-overview"
  input: string
} | null {
  if (agent === "copilot") {
    const rows = screen
      .split(/\r?\n/)
      .map((row) => row.trim().replace(/^│\s?/, "").replace(/\s*│$/, "").trim())
    const heading = rows.lastIndexOf("Confirm folder trust")
    if (heading < 0) return null
    const dialog = rows.slice(heading)
    const start = dialog.findIndex((row) => /^╭─+╮$/.test(row))
    const end = dialog.findIndex((row, at) => at > start && /^╰─+╯$/.test(row))
    if (start < 0 || end <= start + 1) return null
    const pathRows = dialog.slice(start + 1, end).map((row) => /^│\s*(.*?)\s*│$/.exec(row)?.[1])
    if (pathRows.some((row) => row === undefined) || pathRows.join("") !== repo) return null
    return dialog.includes("Do you trust the files in this folder?") &&
      dialog.some((row) => /^❯\s*1\. Yes$/.test(row)) &&
      dialog.includes("2. Yes, and remember this folder for future sessions") &&
      dialog.includes("3. No (Esc)") &&
      dialog.includes("↑/↓ to navigate · enter to select · esc to cancel")
      ? { dialog: "folder", input: "\r" }
      : null
  }
  if (
    agent === "codex" &&
    /\d+ hooks are new or changed/.test(screen) &&
    /Trust all and continue/.test(screen)
  ) {
    const review = [...screen.matchAll(/\d+ hooks are new or changed/g)].at(-1)?.index ?? 0
    const choices = screen
      .slice(review)
      .split("\n")
      .filter((line) => /Trust all and continue|Review.*hooks|Continue without.*hooks/.test(line))
    const chosen = choices.findIndex((line) => /^[\s]*[❯›>]\s*/.test(line))
    const trust = choices.findIndex((line) => /Trust all and continue/.test(line))
    if (chosen < 0 || trust < 0) return null
    const direction = trust > chosen ? "\x1b[B" : "\x1b[A"
    return {
      dialog: "hooks",
      input: chosen === trust ? "\r" : direction.repeat(Math.abs(trust - chosen)),
    }
  }
  if (
    agent === "codex" &&
    /Lifecycle hooks from config and enabled plugins/.test(screen) &&
    /\d+ hooks need review before they can run/.test(screen) &&
    /t trust all\s*·\s*enter review\s*·\s*esc close/.test(screen)
  )
    return { dialog: "hooks-overview", input: "t" }
  if (agent === "claude-code" && screen.includes("Adding a new directory:")) {
    const shown = /Adding a new directory:\s*([\s\S]*?)This session hasn.t worked here before/.exec(
      screen,
    )?.[1]
    const path = shown
      ?.split(/\r?\n/)
      .map((row) => row.trim())
      .join("")
    const index = path ? fixtureDirectories.indexOf(path) : -1
    if (index < 0 || !path?.startsWith(dirname(repo) + sep)) return null
    const dialog = `fixture-folder-${index}` as const
    if (/[❯›>]\s*No, exit/.test(screen) && /Yes, add it/.test(screen))
      return { dialog, input: "\x1b[B" }
    if (/[❯›>]\s*Yes, add it/.test(screen)) return { dialog, input: "\r" }
    return null
  }
  const workspace =
    /(?:Accessing workspace:|Folder access|Trust project folder\?)\s*\n([\s\S]*?)\n\s*\n/.exec(
      screen,
    )?.[1]
  if (workspace !== undefined) {
    const rows = workspace.split(/\r?\n/)
    const padding = /^[ \t]*/.exec(rows[0] ?? "")?.[0] ?? ""
    const path = rows
      .map((row) => (row.startsWith(padding) ? row.slice(padding.length) : row).trimEnd())
      .join("")
    if (path !== repo) return null
  } else {
    // A long path wraps onto the next row; Claude Code 2.1.353 draws a `│` gutter before each.
    const joined = screen
      .split(/\r?\n/)
      .map((row) => row.replace(/^\s*│\s?/, "").trim())
      .join("")
    if (!screen.replace(/\r?\n/g, "").includes(repo) && !joined.includes(repo)) return null
  }
  if (agent === "pi" && /Trust project folder\?/.test(screen) && /→\s*Trust\s*\n/.test(screen))
    return { dialog: "folder", input: "\r" }
  if (
    agent === "codex" &&
    /Trust this (?:folder|directory)\?/.test(screen) &&
    /[›❯>]\s*1\. Trust and continue/.test(screen)
  )
    return { dialog: "folder", input: "\r" }
  if (
    agent === "claude-code" &&
    // Claude Code 2.1.353 titles it "Trust this folder?"; earlier versions "Quick safety check".
    /Quick safety check|Trust this folder\?/.test(screen) &&
    /No, exit/.test(screen) &&
    /Yes, I trust this folder/.test(screen)
  ) {
    if (/[❯›>]\s*Yes, I trust this folder/.test(screen)) return { dialog: "folder", input: "\r" }
    if (/[❯›>]\s*No, exit/.test(screen)) return { dialog: "folder", input: "\x1b[B\r" }
  }
  return null
}

export function nativeSetupInput(agent: AgentName, screen: string) {
  if (
    agent === "claude-code" &&
    /Welcome to Claude Code v[\d.]+/.test(screen) &&
    /Security notes:/.test(screen) &&
    /You're responsible for Claude's actions/.test(screen) &&
    /only use it with code\s+you trust/.test(screen) &&
    /Press Enter to continue(?:…|\.{3})?/.test(screen)
  )
    return { dialog: "security-notice", input: "\r" }
  if (
    agent === "claude-code" &&
    /Let's get started\./.test(screen) &&
    /Choose the text style that looks best with your terminal/.test(screen) &&
    /To change this later, run \/theme/.test(screen) &&
    /^\s*[❯›>]\s*✔?\s*(?:Dark mode|Light mode|Auto \(match terminal\))/m.test(screen)
  )
    return { dialog: "theme", input: "\r" }
  return null
}

export type NativeStartupFixture = { fixtureRoot: string; profileConfig: string }

export function nativeConfiguredStartupInput(
  agent: AgentName,
  screen: string,
  observation: {
    fixture?: NativeStartupFixture
    home: string
    expectedRun: { id: string; generation: number; cwd: string }
  },
  run?: RunRecord | null,
) {
  if (
    !run ||
    !observation.fixture ||
    agent !== "claude-code" ||
    !screen.includes("WARNING: Claude Code running in Bypass Permissions mode")
  )
    return null
  try {
    const fixtureRoot = realpathSync(observation.fixture.fixtureRoot)
    const profileConfig = realpathSync(observation.fixture.profileConfig)
    const profilePath = relative(fixtureRoot, profileConfig)
    if (!profilePath || profilePath.split(/[\\/]/)[0] === ".." || isAbsolute(profilePath))
      return null
    const profile = JSON.parse(readFileSync(profileConfig, "utf8"))
    return configuredBypassStartupInput(agent, screen, {
      fixtureRoot,
      stateHome: realpathSync(observation.home),
      profileConfig,
      profileDefaultMode: profile.permissions?.defaultMode,
      expectedRun: observation.expectedRun,
      run,
      nativeIdentity: {
        host: run.host ? identityState(run.host) : "unverified",
        lead: run.lead ? identityState(run.lead) : "unverified",
      },
      argv: readLaunch(observation.home, run.id).argv,
    })
  } catch {
    return null
  }
}

type AppGateRun = {
  id: string
  generation: number
  chosenPermission: RunSettings["perm"]
  reportedPermission?: string
  binary?: RunRecord["binary"]
  nativeSession?: string
  argv: string[]
  trustDialogs: string[]
  setupDialogs: string[]
  approvalWaits: NativeApprovalWait[]
  stages: { stage: string; at: string }[]
  cleanup?: RunRecord["cleanup"]
  exitCode?: number
  stoppedStatus?: RunRecord["status"]
  continuationNudges: number
  continuations: { generation: number; sequence: number; stage: string }[]
  intent?: RunRecord["intent"]
  humanReviewReady?: boolean
}

/** Stops through the same registry even if the server was lost. No PID alone is enough. */
export async function stopGateRun(
  home: string,
  id: string,
  api: (path: string, init?: RequestInit) => Promise<Response>,
  /** How long the host may take to report a complete cleanup before the owned fallback runs. */
  settleMs = 20_000,
): Promise<NonNullable<RunRecord["cleanup"]>> {
  const run = readRun(home, id)
  if (!run) throw new Error("Gate run disappeared before cleanup")
  try {
    const response = await api(`/api/agent-runs/${encodeURIComponent(id)}/control`, {
      method: "POST",
      body: JSON.stringify({ action: "stop", generation: run.generation }),
      signal: AbortSignal.timeout(12000),
    })
    if (!response.ok) throw new Error(`Stop returned HTTP ${response.status}`)
  } catch {
    // The run's authenticated host survives its HTTP server.
    try {
      const connection = await connectHost(home, id)
      connection.send({ type: "control", action: "stop", generation: run.generation })
      await Bun.sleep(100)
      connection.close()
    } catch {
      /* The exact process witnesses below remain usable after a dead host. */
    }
  }
  const deadline = Date.now() + settleMs
  while (Date.now() < deadline) {
    const current = readRun(home, id),
      host = readHost(home, id)
    if (!current || current.generation !== run.generation)
      throw new Error("Gate cleanup run generation changed")
    if (
      current?.cleanup?.complete &&
      (!host ||
        identityState({
          pid: host.pid,
          processStart: host.processStart,
          pidDomain: host.pidDomain,
          knownBy: "host",
        }) === "dead")
    )
      return current.cleanup
    await Bun.sleep(50)
  }
  const host = readHost(home, id),
    current = readRun(home, id)
  if (
    !current ||
    current.generation !== run.generation ||
    (host && (host.run !== id || host.generation !== run.generation))
  )
    throw new Error("Gate cleanup run generation changed")
  const cleanup = await cleanupOwned(
    host?.lead ?? current?.lead,
    [
      ...(host?.descendants ?? []),
      ...(host?.cleanup?.remaining ?? []),
      ...(host?.cleanup?.unverified ?? []),
      ...(current?.cleanup?.remaining ?? []),
      ...(current?.cleanup?.unverified ?? []),
    ],
    undefined,
    host?.ownerHash,
  )
  const identity =
    current.host ??
    (host
      ? {
          pid: host.pid,
          processStart: host.processStart,
          pidDomain: host.pidDomain,
          knownBy: "host" as const,
        }
      : undefined)
  if (identity) {
    signalOwned(identity, "SIGTERM")
    const hostDeadline = Date.now() + 5000
    while (Date.now() < hostDeadline && identityState(identity) === "live") await Bun.sleep(25)
    if (identityState(identity) === "live") signalOwned(identity, "SIGKILL")
    const reapedDeadline = Date.now() + 45_000
    while (Date.now() < reapedDeadline && identityState(identity) === "live") await Bun.sleep(25)
    if (identityState(identity) !== "dead") throw new Error("Gate host exit could not be verified")
  }
  if (!cleanup.complete)
    throw new Error(
      `Gate cleanup incomplete: ${cleanup.remaining.length} live, ${cleanup.unverified.length} unverified; ${cleanup.errors.join("; ")}`,
    )
  updateRun(home, id, run.generation, (latest) => {
    if (JSON.stringify(latest.host) !== JSON.stringify(current.host))
      throw new Error("Gate cleanup host identity changed")
    const witnesses = (rows: ProcessIdentity[]) =>
      rows.slice(0, 128).map(({ pid, processStart, nativeStart, pidDomain, knownBy }) => ({
        pid,
        processStart,
        nativeStart,
        pidDomain,
        knownBy,
      }))
    if (latest.cleanup && !latest.cleanup.complete)
      console.error(
        JSON.stringify({
          kind: "gate-cleanup-fallback",
          run: id,
          generation: run.generation,
          firstCleanup: {
            complete: latest.cleanup.complete,
            remaining: witnesses(latest.cleanup.remaining),
            unverified: witnesses(latest.cleanup.unverified),
            errors: latest.cleanup.errors.slice(0, 32).map((error) => error.slice(0, 1024)),
            at: latest.cleanup.at,
          },
        }),
      )
    return { cleanup, status: "stopped", stoppedAt: new Date().toISOString() }
  })
  return cleanup
}

type AppGateOptions = {
  request: StartRequest
  home: string
  repo: string
  deadline: number
  api: (path: string, init?: RequestInit) => Promise<Response>
  task: () => Promise<{ id: string; stage: string; action: string | null } | null>
  log: (message: string) => void
  onRun: (run: AppGateRun) => void
  onScreen?: (screen: string) => void
  onTerminalFrame?: (frame: HostFrame) => void
  aborted?: () => boolean
  approvalWaitMs?: number
  /** The wait for the host's own cleanup receipt before the owned fallback runs (default 7000). */
  stopSettleMs?: number
  nativeStartup?: NativeStartupFixture
  continuationProof?: boolean
  assertProfile?: () => void
}

export function nativeApprovalAdvice(permission: RunSettings["perm"] | undefined): string {
  return (
    "Approve only the observed command manually in this owned qualification session" +
    (permission === "fewer"
      ? "; this run already uses --app-permission fewer."
      : ", or rerun automated qualification with --app-permission fewer.") +
    " The gate did not send an approval or finish the task."
  )
}

export async function appGateBuild(options: AppGateOptions) {
  try {
    return await performAppGateBuild(options)
  } finally {
    // A Start response can be lost after ready; the idempotency key still names our owned run.
    const run = listRuns(options.home).find(
      (row) => row.idempotencyKey === options.request.idempotencyKey,
    )
    if (run && !run.cleanup?.complete && (run.lead || readHost(options.home, run.id)))
      await stopGateRun(options.home, run.id, options.api, options.stopSettleMs)
  }
}

async function waitForGateHost(
  home: string,
  id: string,
  deadline: number,
): Promise<Awaited<ReturnType<typeof connectHost>>> {
  let last: unknown
  while (Date.now() < deadline) {
    try {
      return await connectHost(home, id, Math.min(500, Math.max(1, deadline - Date.now())))
    } catch (cause) {
      last = cause
      const run = readRun(home, id)
      if (run?.status === "failed" && run.error) throw new Error(run.error)
      await Bun.sleep(Math.min(25, Math.max(1, deadline - Date.now())))
    }
  }
  throw new Error(`Agent host did not become ready within 10 seconds: ${String(last)}`)
}

async function performAppGateBuild(options: AppGateOptions) {
  options.assertProfile?.()
  const response = await options.api("/api/agent-runs", {
    method: "POST",
    body: JSON.stringify(options.request),
  })
  const started = (await response.json()) as RunRecord & { error?: string }
  if (!response.ok || typeof started.id !== "string")
    throw new Error(`App Start returned HTTP ${response.status}: ${started.error ?? "no run id"}`)
  const run = readRun(options.home, started.id)
  if (
    !run ||
    run.agent !== options.request.agent ||
    run.purpose.kind !== "task" ||
    options.request.purpose.kind !== "task" ||
    run.purpose.task.split("~").at(-1) !== options.request.purpose.task.split("~").at(-1) ||
    run.settings?.perm !== options.request.settings?.perm
  )
    throw new Error("App Start did not record the prepared task and chosen profile")
  const approvals = new NativeApprovalObserver()
  const evidence: AppGateRun = {
    id: run.id,
    generation: run.generation,
    chosenPermission: run.settings?.perm ?? "own",
    binary: run.binary,
    argv: readLaunch(options.home, run.id).argv,
    trustDialogs: [],
    setupDialogs: [],
    approvalWaits: approvals.waits,
    stages: [],
    continuationNudges: 0,
    continuations: [],
  }
  options.onRun(evidence)
  const terminal = await createHeadlessTerminal({ cols: 100, rows: 30 })
  const startupDeadline = Math.min(options.deadline, Date.now() + 60000)
  const approvalWaitMs = options.approvalWaitMs ?? NATIVE_APPROVAL_WAIT_MS
  let connection: Awaited<ReturnType<typeof connectHost>> | undefined
  try {
    const hostReadyDeadline =
      options.deadline > 0 ? Math.min(startupDeadline, Date.now() + 30_000) : Date.now() + 30_000
    connection = await waitForGateHost(options.home, run.id, hostReadyDeadline)
    let failure: Error | undefined,
      replayed = false
    const receiver = new TerminalReceiver(
      {
        write: (text) => terminal.write(text),
        resize: (cols, rows) => terminal.resize(cols, rows),
      },
      (frame) => {
        if (frame.type === "replay-end") replayed = true
      },
    )
    connection.onFrame((frame) => {
      try {
        options.onTerminalFrame?.(frame)
        receiver.receive(frame)
      } catch (cause) {
        failure = cause as Error
      }
    })
    connection.send({ type: "attach", generation: run.generation })
    const answered = new Set<string>(),
      continued = new Set<number>()
    let pendingHookSelection = ""
    while (Date.now() < options.deadline) {
      if (options.aborted?.()) throw new Error("App gate interrupted")
      if (failure) throw failure
      const row = await options.task(),
        current = readRun(options.home, run.id)
      if (Date.now() >= options.deadline) break
      if (!current?.firstPromptAt && Date.now() >= startupDeadline)
        throw new Error(
          "App agent did not reach its installed prompt hook within 60 seconds; trust, login or consent remains unverified",
        )
      if (
        row &&
        row.id === options.request.purpose.task &&
        evidence.stages.at(-1)?.stage !== row.stage
      ) {
        evidence.stages.push({ stage: row.stage, at: new Date().toISOString() })
        options.log(`App run ${run.id}: task at ${row.stage}`)
      }
      evidence.nativeSession = current?.nativeSession
      evidence.reportedPermission = current?.permissionMode
      evidence.intent = current?.intent
      const continuation = current?.intent?.continuation
      if (
        continuation &&
        !evidence.continuations.some(
          (item) =>
            item.generation === continuation.generation && item.sequence === continuation.sequence,
        )
      ) {
        evidence.continuations.push(continuation)
        if (evidence.continuations.length > 64) evidence.continuations.shift()
      }
      if (
        options.continuationProof &&
        row?.stage === "verify" &&
        row.action === "final" &&
        current?.intent?.state === "complete"
      ) {
        evidence.humanReviewReady = true
        return row
      }
      if (
        row?.id === options.request.purpose.task &&
        ["shipped", "abandoned"].includes(row.stage)
      ) {
        if (!current?.nativeSession || !current.firstPromptAt)
          throw new Error(
            "App task ended without its installed lead prompt hook and native session",
          )
        return row
      }
      if (current?.status === "failed" || current?.status === "stopped")
        throw new Error(
          `App agent ended at ${row?.stage ?? "unknown"}: ${current.error ?? current.status}`,
        )
      if (replayed) {
        terminal.renderUpdate()
        const screen = screenText(terminal)
        options.onScreen?.(screen)
        const loginProblem = nativeLoginProblem(screen)
        if (loginProblem) throw new Error(loginProblem)
        const trust =
          run.agent !== "copilot" || !current?.firstPromptAt
            ? trustDialogInput(run.agent as AgentName, screen, options.repo)
            : null
        const setup = nativeSetupInput(run.agent as AgentName, screen)
        const configured = nativeConfiguredStartupInput(
          run.agent as AgentName,
          screen,
          {
            fixture: options.nativeStartup,
            home: options.home,
            expectedRun: { id: run.id, generation: run.generation, cwd: options.repo },
          },
          current,
        )
        const choice = trust ?? setup ?? configured
        const movingHooks = choice?.dialog === "hooks" && choice.input !== "\r"
        const choosing =
          choice &&
          !answered.has(choice.dialog) &&
          (!movingHooks || pendingHookSelection !== choice.input)
        if (choice && choosing) {
          if (movingHooks) pendingHookSelection = choice.input
          else {
            answered.add(choice.dialog)
            if (trust) evidence.trustDialogs.push(choice.dialog)
            else evidence.setupDialogs.push(choice.dialog)
          }
          options.assertProfile?.()
          connection.send({ type: "input", data: new TextEncoder().encode(choice.input) })
        }
        const wait = approvals.observe(
          run.agent,
          current?.firstPromptAt && !choosing ? screen : "",
          current?.firstPromptAt && !choosing ? current.waitSince : undefined,
          Date.now(),
        )
        if (wait) {
          if (wait.elapsedMs === 0)
            options.log(
              wait.kind === "command"
                ? `App run ${run.id}: native command approval requires the tester; no approval is sent by the gate`
                : `App run ${run.id}: native permission request pending; waiting for the native client to resolve it or show a sustained approval wait; no approval is sent by the gate`,
            )
          if (wait.elapsedMs >= approvalWaitMs)
            throw new Error(
              `Native ${wait.kind} approval requires an explicit tester action (${Math.round(wait.elapsedMs / 1000)} seconds waiting). ` +
                nativeApprovalAdvice(run.settings?.perm),
            )
        }
      }
      const boundary = current ? acceptedStopSequence(current) : undefined
      if (
        options.continuationProof &&
        row &&
        boundary !== undefined &&
        !continued.has(boundary) &&
        row.action !== "final"
      ) {
        continued.add(boundary)
        const proofCtx = realCtx({ env: { QUALITYLAYER_HOME: options.home }, cwd: options.repo })
        const awaiting =
          current?.taskRuntimeDir && current.nativeSession
            ? await intentHelperRunning(proofCtx, { runtimeDir: current.taskRuntimeDir }, current)
            : false
        if (!awaiting)
          throw new Error(
            `Native lead ended at ${row.stage} without an active await tool: ${current?.intent?.reason ?? "no saved continuation intent"}; no nudge was sent`,
          )
      }
      if (
        !options.continuationProof &&
        row &&
        boundary !== undefined &&
        !continued.has(boundary) &&
        row.action !== "final"
      ) {
        continued.add(boundary)
        evidence.continuationNudges++
        options.assertProfile?.()
        connection.send({
          type: "input",
          data: new TextEncoder().encode(
            "Continue the QualityLayer workflow with the App's recorded answers.\r",
          ),
        })
      }
      await Bun.sleep(Math.min(250, Math.max(0, options.deadline - Date.now())))
    }
    throw new Error("App gate timed out before the task shipped")
  } finally {
    connection?.close()
    try {
      evidence.cleanup = await stopGateRun(options.home, run.id, options.api, options.stopSettleMs)
    } finally {
      evidence.exitCode = readHost(options.home, run.id)?.exitCode
      evidence.stoppedStatus = readRun(options.home, run.id)?.status
      terminal.dispose()
    }
  }
}

/** The executable invoked by an isolated release gate. */
export function agentExecutable(agent: AgentName, env: NodeJS.ProcessEnv = process.env): string {
  const variable = {
    "claude-code": "QUALITYLAYER_RELEASE_CLAUDE",
    codex: "QUALITYLAYER_RELEASE_CODEX",
    pi: "QUALITYLAYER_RELEASE_PI",
    "oh-my-pi": "QUALITYLAYER_RELEASE_OMP",
    opencode: "QUALITYLAYER_RELEASE_OPENCODE",
    cursor: "QUALITYLAYER_RELEASE_CURSOR",
    grok: "QUALITYLAYER_RELEASE_GROK",
    antigravity: "QUALITYLAYER_RELEASE_ANTIGRAVITY",
    copilot: "QUALITYLAYER_RELEASE_COPILOT",
  }[agent]
  if (extraAppAgent(agent) && (!env[variable] || !isAbsolute(env[variable] as string)))
    throw new Error(`Extra ${agent} qualification requires an explicit absolute executable pin`)
  return env[variable]?.trim() || BINARIES[agent]
}

/**
 * What the agent's commands tell the product about the agent's executable: its shell puts the real
 * HOME's launcher first on PATH, which refuses under the gate's empty HOME, so a review the gate's
 * planner starts must run the executable named here (QUALITYLAYER_CODEX_BIN, documented in
 * core/agents/binary.ts). The product also finds the session's own executable by itself; this is
 * the explicit second way.
 */
export function agentProductEnv(
  agent: AgentName,
  env: NodeJS.ProcessEnv = process.env,
): Record<string, string> {
  const executable = agentExecutable(agent, env)
  return isAbsolute(executable) ? { [BINARY_VARIABLES[agent]]: executable } : {}
}

/** The observer must read the same admitted native profile as the selected extra-agent lead. */
export function observerEnvironment(
  agent: AgentName,
  startInApp: boolean,
  agentEnv: Record<string, string>,
  env: Record<string, string>,
): Record<string, string> {
  return startInApp || extraAppAgent(agent) || agent === "claude-code" || agent === "codex"
    ? agentEnv
    : env
}

export function installedQualityLayerHooks(settings: {
  hooks?: Record<string, { hooks?: { command?: string }[] }[]>
}) {
  return Object.fromEntries(
    Object.entries(settings.hooks ?? {})
      .map(([event, entries]) => [
        event,
        entries.flatMap((entry) => {
          const kept =
            entry.hooks?.filter(
              (hook) => typeof hook.command === "string" && hook.command.includes("qualitylayer"),
            ) ?? []
          return kept.length ? [{ ...entry, hooks: kept }] : []
        }),
      ])
      .filter(([, entries]) => (entries as unknown[]).length > 0),
  )
}

export function nativeLoginProblem(text: string): string | null {
  if (/Your apiKeyHelper script is failing/i.test(text.replace(/\s+/g, " ")))
    return "Claude Code could not authenticate using its configured apiKeyHelper in the isolated profile."

  if (
    /^\s*Error: Your authentication token has expired\. Please try refreshing it\.\s*$/m.test(text)
  )
    return "The configured native provider rejected its authentication token; reconnect the intended account in the native client before another qualification attempt"
  if (
    /^\s*Error: ChatGPT usage limit reached\. Check ChatGPT Settings\s*→\s*Usage for details\./m.test(
      text,
    )
  )
    return "The configured OpenCode provider has reached its ChatGPT usage limit; qualification cannot continue until that account has available usage"
  if (
    /^\s*Error: OAuth refresh failed for openai-codex: OpenAI Codex token refresh failed \(401\):\s*\{[\s\S]{0,1024}?"code"\s*:\s*"refresh_token_invalidated"/m.test(
      text,
    )
  )
    return "The isolated Pi gate's OpenAI OAuth refresh token was invalidated; reconnect the intended account with /login openai-codex in native Pi before a new qualification attempt"
  const unoffered =
    /The '([^']+)' model is not supported when using Codex with a ChatGPT account/.exec(text)
  if (unoffered)
    return `The ChatGPT account does not offer ${unoffered[1]} to the Codex CLI (the desktop app has its own list); rerun with --model set to one the CLI offers, as listed in the isolated profile's models_cache.json`
  if (/API Error: 401 OAuth access token has expired/.test(text))
    return "The isolated Claude gate's OAuth login expired; refresh its private credential copy before retrying"
  return /Not logged in\s*·\s*Please run \/login/.test(text)
    ? "The isolated Claude gate could not use the installed account login; App Start was not tested"
    : null
}

/** Why a --binary run without --state answers 402: the gate's trial is signed with the development key. */
export const UNTRUSTED_TRIAL =
  "this --binary does not trust the development key the gate's trial is signed with; pass --state <a QUALITYLAYER_HOME with a real licence>, set QUALITYLAYER_TEST_TRIAL_KEY_FILE to the key the candidate trusts, or build the candidate with `bun run build --release --trust-test-key`"

/** A person reads the Plan this long (seconds) before the gate approves it. */
export const DEFAULT_PLAN_READ_SECONDS = 180

export function planReadSeconds(flag: string | undefined): number {
  return Number(flag ?? DEFAULT_PLAN_READ_SECONDS)
}

/**
 * The build's first turn at the Implement stop. By default the harness starts a fresh session with its
 * own request. With `--resume-planner` it continues the planner's own conversation with the person's
 * words, "build here", as the 9 Nov task did: the way to measure what a build costs when it carries the
 * planning talk. A planner without a resumable conversation is an error, never a silent fresh session.
 */
export function buildStart(options: {
  resumePlanner: boolean
  plannerSession: string | null
  fresh: string
}): { prompt: string; resume: string | null } {
  if (!options.resumePlanner) return { prompt: options.fresh, resume: null }
  if (options.plannerSession === null)
    throw new Error(
      "--resume-planner needs the planner's conversation id, and the planning session reported none",
    )
  return { prompt: "build here", resume: options.plannerSession }
}

/** The person approved the Plan; the harness can now send its explicit build request. */
export function approvedPlanHandoff(row: {
  stage: string
  action: string | null
  gate?: {
    id?: string
    target?: string
    decision?: string
    settled?: boolean
    locked?: string | null
  } | null
}): boolean {
  if (row.stage === "implement" && row.action === "implement") return true
  return (
    row.stage === "plan" &&
    typeof row.gate?.id === "string" &&
    row.gate.id.trim() !== "" &&
    row.gate.target === "01-plan.md" &&
    row.gate.decision === "approved" &&
    row.gate.settled !== true &&
    !row.gate.locked
  )
}

/** Final Review hides its approval question in the App projection; bind its saved native ask. */
export function terminalFinalApprovalState(
  task: TerminalFixtureState,
  sourceTaskId: string,
  question: TerminalFixtureState["question"],
): TerminalFixtureState {
  const gate = task.gate
  if (
    sourceTaskId.trim() === "" ||
    task.id !== sourceTaskId ||
    task.answers !== "terminal" ||
    task.stage !== "verify" ||
    task.question !== null ||
    gate?.target !== "final" ||
    gate.decision !== "pending" ||
    gate.locked ||
    typeof gate.id !== "string" ||
    gate.id.trim() === "" ||
    !question ||
    question.gate !== gate.target ||
    question.gateId !== gate.id ||
    !Number.isSafeInteger(question.number) ||
    question.number <= 0 ||
    !task.items?.some(
      (item) =>
        item.id === `plan:question:${question.number}` &&
        item.kind === "question" &&
        item.state === "open" &&
        item.blocking,
    )
  )
    return task
  return { ...task, question }
}

function isJsonObject(text: string): boolean {
  try {
    const value = JSON.parse(text) as unknown
    return typeof value === "object" && value !== null && !Array.isArray(value)
  } catch {
    return false
  }
}

async function sh(cmd: string[], cwd: string, env: Record<string, string>) {
  const proc = Bun.spawn(cmd, { cwd, env, stdout: "pipe", stderr: "pipe" })
  const [out, err, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ])
  return { code, out, err }
}

export async function workflowAccess(run: {
  binary: string
  repo: string
  env: Record<string, string>
  timeoutMs?: number
}) {
  const timeoutMs = run.timeoutMs ?? 15_000
  const started = Date.now()
  const child = Bun.spawn([run.binary, "artifact", "guide", "--json"], {
    cwd: run.repo,
    env: run.env,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  })
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    child.kill("SIGKILL")
  }, timeoutMs)
  let result: { out: string; err: string; code: number }
  try {
    const [out, err, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ])
    result = { out, err, code }
  } finally {
    clearTimeout(timer)
  }
  let body: { ok?: boolean; instructions?: string; error?: { code?: string; message?: string } } =
    {}
  try {
    const parsed = JSON.parse(result.out)
    if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) body = parsed
  } catch {
    // A failed executable need not have reached the CLI's structured error handler.
  }
  const ok =
    !timedOut &&
    result.code === 0 &&
    body.ok === true &&
    typeof body.instructions === "string" &&
    body.instructions.trim() !== ""
  return {
    ok,
    exit: result.code,
    code: timedOut ? "workflow_preflight_timeout" : (body.error?.code ?? null),
    elapsedMs: Date.now() - started,
    timeoutMs,
    provenance: {
      binary: run.binary,
      binarySha256: fileSha256(run.binary),
    },
    message: ok
      ? "Workflow texts are available"
      : `Workflow preflight failed before any agent turn: ${timedOut ? `artifact guide exceeded ${timeoutMs}ms` : (body.error?.message ?? (result.err.trim() || "artifact guide returned no instructions"))}.${body.error?.code === "licence_required" ? ` A trial of the gate is refused when ${UNTRUSTED_TRIAL}.` : ""}`,
  }
}

/** The reference project's final check must resolve tools in the same environment as its agent. */
export function referenceTests(run: {
  repo: string
  env: Record<string, string>
  agentEnv: Record<string, string>
}) {
  // A project with its own test script (a --fixture-dir project on npm, vitest) runs it; the
  // reference fixtures run bun's.
  try {
    const pkg = JSON.parse(readFileSync(join(run.repo, "package.json"), "utf8")) as {
      scripts?: Record<string, string>
    }
    const script = pkg.scripts?.test
    if (script !== undefined && script !== "bun test" && existsSync(join(run.repo, "node_modules")))
      return sh(["npm", "test", "--silent"], run.repo, run.agentEnv)
  } catch {
    // no package.json: bun's runner below
  }
  // A Python project (tests/test_*.py, no package.json) has no bun tests to run.
  if (
    !existsSync(join(run.repo, "package.json")) &&
    existsSync(join(run.repo, "tests")) &&
    readdirSync(join(run.repo, "tests")).some((name) => /^test_.*\.py$/.test(name))
  ) {
    // Its own environment, when it has one, holds the packages its tests import.
    const own = join(run.repo, ".venv/bin/python")
    const python = existsSync(own) ? own : "python3"
    return sh([python, "-B", "-m", "unittest", "discover", "-s", "tests"], run.repo, run.agentEnv)
  }
  // The check is of what the task shipped. A forced colour in the caller's shell changes what a
  // command under test prints, and a test file another writer left untracked in the checkout is
  // not the task's (a real run of 11 November 2026 failed here on both, with the task shipped
  // and its own tests green).
  const env = Object.fromEntries(
    Object.entries(run.agentEnv).filter(([name]) => name !== "FORCE_COLOR"),
  )
  const git = (args: string[]) =>
    Bun.spawnSync(["git", ...args], { cwd: run.repo, stdout: "pipe", stderr: "ignore" })
  const isTest = (path: string) => /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(path)
  const lines = (out: Uint8Array) =>
    new TextDecoder()
      .decode(out)
      .split("\n")
      .filter((line) => line !== "")
  const untracked = git(["ls-files", "--others", "--exclude-standard"])
  if (untracked.exitCode === 0 && lines(untracked.stdout).some(isTest)) {
    const tracked = git(["ls-files"])
    const own = tracked.exitCode === 0 ? lines(tracked.stdout).filter(isTest) : []
    if (own.length > 0) return sh(["bun", "test", ...own.map((path) => `./${path}`)], run.repo, env)
  }
  return sh(["bun", "test"], run.repo, env)
}

/** The simulated person answers only this disposable fixture's currently focused App question. */
type FixtureQuestionAnswer = {
  taskId: string
  id: string
  number: number
  asked: number
  choice: number
}

export function fixtureQuestionResponder(
  project: string,
  api: (path: string, init?: RequestInit) => Promise<Response>,
) {
  const answered = new Set<string>()
  return async (taskId: string): Promise<FixtureQuestionAnswer | null> => {
    if (!taskId.startsWith(`${project}~`)) return null
    const detail = (await (await api(`/api/tasks/${encodeURIComponent(taskId)}`)).json()) as {
      task: { stage: string; question: Question | null }
    }
    const question = detail.task.question
    if (
      question === null ||
      ["shipped", "abandoned"].includes(detail.task.stage) ||
      (question.gate !== undefined && question.item === undefined)
    )
      return null
    const key = JSON.stringify([taskId, question.id, question.number, question.asked])
    if (answered.has(key)) return null
    const choice = question.recommended
    if (!Number.isInteger(choice) || question.choices[choice] === undefined)
      throw new Error(`Fixture question ${question.number} has no valid recommendation`)
    const reply = await api(`/api/tasks/${encodeURIComponent(taskId)}/question/answer`, {
      method: "POST",
      body: JSON.stringify({ id: question.id, choice }),
    })
    if (!reply.ok)
      throw new Error(`Fixture question ${question.number} answer returned HTTP ${reply.status}`)
    answered.add(key)
    return { taskId, id: question.id, number: question.number, asked: question.asked, choice }
  }
}

type FixtureApprovalTask = {
  id: string
  slug: string
  stage: string
  action: string | null
  gate?:
    | (Pick<GateFile, "id" | "revision" | "target" | "opened" | "settled"> & {
        decision: string
        locked?: string | null
      })
    | null
}

/** The simulated owner approves only the current gate of its disposable fixture. */
export function fixtureApiApproval(
  project: string,
  task: FixtureApprovalTask,
  gate: GateFile | null,
  startedAt: number,
  ship: "only" | "pull-request" = "only",
) {
  const final = gate?.target === "final"
  const target = final ? "final" : "01-plan.md"
  if (
    !project ||
    !task.slug ||
    task.id !== `${project}~${task.slug}` ||
    task.stage !== (final ? "verify" : "plan") ||
    task.action !== (final ? "final" : "review") ||
    !gate?.id ||
    !gate.revision ||
    !Number.isFinite(gate.opened) ||
    !Number.isFinite(startedAt) ||
    gate.target !== target ||
    gate.decision !== "pending" ||
    gate.settled === true ||
    (final && gate.finalReview?.schema !== 1) ||
    task.gate?.id !== gate.id ||
    task.gate.revision !== gate.revision ||
    task.gate.opened !== gate.opened ||
    task.gate.target !== target ||
    task.gate.decision !== "pending" ||
    task.gate.settled === true ||
    task.gate.locked
  )
    throw new Error("Fixture API approval needs its exact current owned pending gate")
  return {
    task: task.id,
    slug: task.slug,
    gateId: gate.id,
    revision: gate.revision,
    target,
    opened: gate.opened,
    startedAt,
    body: {
      decision: "approved" as const,
      gateId: gate.id,
      ...(final ? { revision: gate.revision, ship } : {}),
    },
  }
}

/** API transport and durable owner state are evidence; they do not prove a browser click. */
export function assertFixtureApiApproval(
  expected: ReturnType<typeof fixtureApiApproval>,
  reply: { status: number; body: unknown; at: number },
  task: FixtureApprovalTask,
  gate: GateFile | null,
) {
  const body = reply.body as { ok?: unknown; target?: unknown; decision?: unknown } | null
  if (
    reply.status !== 200 ||
    body?.ok !== true ||
    body.target !== expected.target ||
    body.decision !== "approved" ||
    !Number.isFinite(reply.at) ||
    reply.at < expected.startedAt ||
    task.id !== expected.task ||
    task.slug !== expected.slug ||
    task.gate?.id !== expected.gateId ||
    task.gate.revision !== expected.revision ||
    task.gate.opened !== expected.opened ||
    task.gate.target !== expected.target ||
    task.gate.decision !== "approved" ||
    gate?.id !== expected.gateId ||
    gate.revision !== expected.revision ||
    gate.opened !== expected.opened ||
    gate.target !== expected.target ||
    gate.decision !== "approved" ||
    gate.by !== "cockpit" ||
    !Number.isFinite(gate.decided) ||
    (gate.decided ?? 0) < expected.startedAt ||
    (gate.decided ?? 0) > reply.at ||
    (expected.target === "final" &&
      (!gate.settled || task.stage !== "shipped" || gate.finalReview?.schema !== 1))
  )
    throw new Error("Fixture API approval lacks its exact response and durable owned outcome")
  return {
    mode: "fixture-api" as const,
    task: expected.task,
    target: expected.target,
    gateId: expected.gateId,
    revision: expected.revision,
    opened: expected.opened,
    startedAt: expected.startedAt,
    responseAt: reply.at,
    status: reply.status,
    decision: "approved" as const,
    by: gate.by,
    settled: gate.settled === true,
    stage: task.stage,
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  const sendAt = args.indexOf("--send-back")
  if (sendAt >= 0 && (!args[sendAt + 1] || args[sendAt + 1]?.startsWith("--")))
    args.splice(
      sendAt + 1,
      0,
      "Please add a one-sentence summary near the top explaining who is affected and who is unaffected.",
    )
  const flag = (name: string) => {
    const i = args.indexOf(`--${name}`)
    return i === -1 ? undefined : args[i + 1]
  }
  // A run costs real agent time: anything unknown (--help included) prints the usage and spends nothing.
  const VALUED = [
    "agent",
    "model",
    "fixture",
    "fixture-dir",
    "problem",
    "report",
    "timeout-minutes",
    "binary",
    "state",
    "plan-read-seconds",
    "remote",
    "config",
    "instructions",
    "app-permission",
    "build-session",
    "task-kind",
    "factory",
    "pages",
    "send-back",
  ]
  const SWITCHES = [
    "keep",
    "plan-only",
    "handback",
    "correction",
    "interview",
    "mixed-ownership",
    "probe-stale-review",
    "strict-stop",
    "app-approves",
    "start-in-app",
    "new-task-in-app",
    "continuation-proof",
    "terminal-mode",
    "resume-planner",
  ]
  for (let i = 0; i < args.length; i++) {
    const name = args[i]?.replace(/^--/, "") ?? ""
    if (args[i]?.startsWith("--") && SWITCHES.includes(name)) continue
    if (
      args[i]?.startsWith("--") &&
      VALUED.includes(name) &&
      args[i + 1] !== undefined &&
      (name !== "plan-read-seconds" || Number.isFinite(Number(args[i + 1]))) &&
      (name !== "remote" || /^[\w.-]+\/[\w.-]+$/.test(args[i + 1] ?? "")) &&
      (name !== "config" || isJsonObject(args[i + 1] ?? "")) &&
      (name !== "app-permission" || ["own", "fewer", "bypass"].includes(args[i + 1] ?? "")) &&
      (name !== "task-kind" || ["feature", "bugfix"].includes(args[i + 1] ?? ""))
    ) {
      i++
      continue
    }
    console.error(
      "usage: bun run release-gate --agent claude-code|codex|antigravity|pi|opencode [--model <m>] [--keep] [--plan-only]\n" +
        '       [--fixture ui|backend|bug|migration|review|wiring] [--fixture-dir <folder>] [--problem "<text>"] [--report <folder|file.json>]\n' +
        "       [--timeout-minutes <n>]\n" +
        "       [--binary <file>] [--state <dir>]\n" +
        "       [--strict-stop] [--plan-read-seconds <n>] [--app-approves]\n" +
        "       [--remote <owner/name>] [--config '<partial config JSON>']\n" +
        "       [--instructions <file>]   (the person's instructions, written to the run's home before the first task)\n" +
        "       [--start-in-app --binary <immutable candidate> --app-permission own|fewer|bypass] [--continuation-proof]\n" +
        "       [--new-task-in-app --build-session existing|fresh --binary <immutable candidate>]\n" +
        "       [--terminal-mode --interview] (native conversation answers; no App answer or gate writes)\n" +
        '       [--resume-planner]   (at the Implement stop, continue the planner\'s own conversation with "build here"\n' +
        "                            instead of starting a fresh session; default: a fresh session)\n" +
        "       [--factory <built-in id | folder>] [--pages <folder>] [--send-back [words]]\n" +
        "       (a factory for the task; pages for the repository; request changes at the last stop with page and line comments)",
    )
    process.exit(2)
  }
  const agent = (flag("agent") ?? "claude-code") as AgentName
  const executionPolicy: ProfilePolicy = "qualification"
  const explicitModel = flag("model")
  const planDocument = "01-plan.md"
  const sendBack = flag("send-back")
  const askedFactory = flag("factory") ?? (sendBack ? "standard" : undefined)
  const factoryId = askedFactory?.replace(/^ql\//, "")
  const requestedFixture =
    flag("fixture") ??
    (
      {
        bugfix: "bug",
        "migration-zero-downtime": "migration",
        "pr-review-triage": "review",
      } as Record<string, string>
    )[factoryId ?? ""]
  const taskKind = (flag("task-kind") ?? (requestedFixture === "bug" ? "bugfix" : "feature")) as
    | "feature"
    | "bugfix"
  const publishedBinary = flag("binary")
  const preparedState = flag("state")
  const configPatch = flag("config")
  const instructionsFile = flag("instructions")
  const remote = flag("remote")
  const keep = args.includes("--keep")
  const newTaskInApp = args.includes("--new-task-in-app")
  const afterShippedModule = process.env.QUALITYLAYER_RELEASE_AFTER_SHIPPED_MODULE
  if (afterShippedModule && (!isAbsolute(afterShippedModule) || !newTaskInApp || !keep || remote))
    throw new Error(
      "Postapproval qualification requires a trusted absolute local module and kept disposable App fixture without a remote",
    )
  const buildSession = flag("build-session") ?? "fresh"
  const startInApp = args.includes("--start-in-app") || newTaskInApp
  const terminalMode = args.includes("--terminal-mode")
  if (terminalMode && process.platform === "win32") {
    console.error(
      "Terminal acceptance currently uses Unix desktop witnesses; this adapter does not establish Windows desktop-launch behavior.",
    )
    process.exit(2)
  }
  const terminalReplies: TerminalFixtureReply[] = []
  const continuationProof = args.includes("--continuation-proof")
  const appPermission = (flag("app-permission") ??
    (agent === "pi" ? "own" : "fewer")) as RunSettings["perm"]
  const agyPrompt = agent === "antigravity" && !startInApp && !terminalMode
  const model = explicitModel ?? (agyPrompt ? "gemini-4-neon-high" : workflowTestModel(agent))
  if (extraAppAgent(agent) && !agyPrompt) {
    if (terminalMode) admitExtraTerminal(agent, keep, appPermission)
    else admitExtraApp(agent, newTaskInApp, keep, appPermission)
  }
  if (
    ![
      "claude-code",
      "codex",
      "pi",
      "opencode",
      "cursor",
      "grok",
      "antigravity",
      "copilot",
    ].includes(agent) ||
    (terminalMode &&
      (startInApp ||
        args.includes("--app-approves") ||
        remote ||
        args.includes("--correction") ||
        args.includes("--probe-stale-review"))) ||
    (newTaskInApp &&
      (!["existing", "fresh"].includes(buildSession) ||
        (buildSession === "existing" && Boolean(afterShippedModule)) ||
        ["--handback", "--correction", "--probe-stale-review"].some((name) =>
          args.includes(name),
        ))) ||
    (startInApp && (!publishedBinary || preparedState || args.includes("--plan-only") || remote)) ||
    (continuationProof &&
      (!startInApp ||
        newTaskInApp ||
        args.includes("--app-approves") ||
        args.includes("--correction")))
  ) {
    console.error(
      "App-start gates need a supported agent, --binary, disposable state, and a full local run (no --state, --plan-only or --remote)",
    )
    process.exit(2)
  }
  // --resume-planner: the build continues the planner's conversation, so the harness itself runs both.
  const resumePlanner = args.includes("--resume-planner")
  if (resumePlanner && (startInApp || args.includes("--plan-only"))) {
    console.error(
      "--resume-planner continues the planner's conversation at the Implement stop: it needs a full run in which the harness starts the build (no --plan-only, --start-in-app or --new-task-in-app)",
    )
    process.exit(2)
  }
  // --app-approves: the gate neither approves the Plan nor the final review; a browser beside the
  // run (tests/release/installed-observer.ts --approve) presses Approve in the App, as a person does.
  const appApproves = args.includes("--app-approves") || newTaskInApp
  const correction = args.includes("--correction")
  const probeStaleReview = args.includes("--probe-stale-review")
  const mixedOwnership = args.includes("--mixed-ownership")
  // Answer each chat question on its own instead of handing the agent every choice at once.
  const interview = args.includes("--interview")
  const SESSION_MS = Number(flag("timeout-minutes") ?? 45) * 60_000
  let accessOnly = accessOnlyBinding(process.env, SESSION_MS)
  const selectedAdmission = readNativeProfileSetAdmission(process.env)
  if (
    selectedAdmission &&
    (!Number.isFinite(SESSION_MS) || SESSION_MS <= 0 || SESSION_MS > 20 * 60_000)
  )
    throw new Error("Selected native qualification requires a positive budget of at most20minutes")
  if (selectedAdmission && appPermission !== "own" && appPermission !== "fewer")
    throw new Error("Selected native reviewer requires the requested native permission policy")
  if (selectedAdmission && (agent !== "codex" || !publishedBinary || accessOnly))
    throw new Error(
      "Selected native profiles require a declared Codex candidate and no legacy capsule",
    )
  if (accessOnly && (startInApp || (agent !== "claude-code" && agent !== "codex")))
    throw new Error(
      "Access-only comparison supports isolated Claude/Codex profiles; App-start and other agents require separate qualification",
    )
  // A person reads the Plan before approving it: the gate is approved once it has been open this long.
  const PLAN_READ_MS = planReadSeconds(flag("plan-read-seconds")) * 1000
  // Approve locked this long (a review that never comes in, an Ask nobody answers) fails the run.
  const LOCK_LIMIT_MS = 20 * 60_000
  // The same selected qualification model carries planning and the fresh build; --model overrides it.
  const buildModel = model

  // --plan-only stops at the Implement stop (the phase evals); --problem replaces the reference problem.
  // --fixture ui plans against the task-list web app instead, with a user-interface problem.
  const planOnly = args.includes("--plan-only")
  // --handback: Plan closes its real task with the request, document and ready prompt preserved.
  const handback = args.includes("--handback")
  // --fixture wiring builds the reference problem in a copy whose documented entry point runs a stale build.
  const fixtureCase = releaseTaskFixture({
    kind: taskKind,
    fixture: requestedFixture,
    problem: flag("problem"),
  })
  const fixture = fixtureCase.fixture
  // --fixture-dir plans against any project folder (copied without .git or node_modules), for
  // measuring the flow on a real codebase; --problem says what to build there.
  const fixtureDir = flag("fixture-dir")
  if (fixtureDir !== undefined && flag("problem") === undefined) {
    console.error("--fixture-dir needs --problem")
    process.exit(2)
  }
  const PROBLEM = fixtureCase.problem
  const pagesDir = flag("pages")
  let factory: ReturnType<typeof factoryChoice> | null = null
  try {
    const asked = askedFactory
    if (
      sendAt >= 0 &&
      (!sendBack?.trim() ||
        !flag("report") ||
        planOnly ||
        appApproves ||
        correction ||
        startInApp ||
        remote ||
        preparedState)
    )
      throw new Error(
        "--send-back needs a full local factory run with --report and harness approvals",
      )
    if (requestedFixture === "review" && (factoryId !== "pr-review-triage" || remote || fixtureDir))
      throw new Error(
        "The review fixture requires --factory pr-review-triage in its disposable local repository",
      )
    if (agyPrompt && (preparedState || remote || appApproves))
      throw new Error(
        "Antigravity prompt runs require disposable local state and harness approvals",
      )
    factory = asked === undefined ? null : factoryChoice(asked)
    if (pagesDir !== undefined && !existsSync(pagesDir))
      throw new Error(`--pages: there is no folder ${pagesDir}`)
    if ((factory !== null || pagesDir !== undefined) && (terminalMode || newTaskInApp || handback))
      throw new Error("--factory and --pages run in the harness's own sessions, with the App's API")
  } catch (cause) {
    console.error((cause as Error).message)
    process.exit(2)
  }

  class PlanOnly extends Error {}
  /** Set when the agent reports its account's limit: the run says so instead of re-prompting. */
  let agentLimit: string | null = null
  let cockpitFailure: string | null = null
  let report: Record<string, string> = {}
  const smokeChecks: { name: string; ok: boolean; detail: string }[] = []

  function log(message: string): void {
    console.log(`[release-gate ${new Date().toISOString().slice(11, 19)}] ${message}`)
  }

  // ---------------------------------------------------------------------------- setup
  if (publishedBinary === undefined) await ensureBuilt()
  // CLI cwd is physical; use the same identity for strict-stop's runtime lookup on macOS.
  const location = flag("report") ? reportLocation(flag("report") as string) : null
  const pageRun = factory !== null && !!location && !appApproves && !startInApp
  const root = realpathSync(mkdtempSync(join(tmpdir(), `qualitylayer-gate-${agent}-`)))
  const disposable = (pageRun || agyPrompt) && !keep && !preparedState
  if (disposable) process.once("exit", () => rmSync(root, { recursive: true, force: true }))
  if (fixture === "migration" && factory?.id === "ql/migration-zero-downtime" && !fixtureDir)
    factory = migrationFactory(root)
  const reviewFixture = fixture === "review" && !fixtureDir
  const project =
    fixtureDir !== undefined
      ? basename(fixtureDir)
      : fixture === "reference-ui"
        ? "taskboard"
        : fixture.startsWith("reference-")
          ? "wordcount"
          : fixture
  const repo = join(root, project)
  // Inside the agent's HOME, as a person's: QualityLayer installs its scanners nowhere else.
  const state = preparedState ?? join(root, "home", "state")
  const bin = join(root, "bin")
  const logs = join(root, "logs")
  await mkdir(state, { recursive: true })
  // The person's own instructions, as Settings › Workflow saves them, before the first task takes its lines.
  if (instructionsFile !== undefined)
    writeFileSync(join(state, "instructions.md"), readFileSync(instructionsFile, "utf8"))
  const nativeScanners = process.env.QUALITYLAYER_RELEASE_SCANNERS_SOURCE
    ? prepareNativeScanners(process.env.QUALITYLAYER_RELEASE_SCANNERS_SOURCE, state)
    : undefined
  await mkdir(bin, { recursive: true })
  await mkdir(logs, { recursive: true })
  report = { repo, state, slug: "", stage: "" }
  /** Whether the folder of a task is a task: its Plan file records the three-step layout. */
  function isTask(slug: string | undefined): boolean {
    try {
      if (slug) {
        new EvalDocuments().task({ repo, state, slug })
        return true
      }
    } catch {
      // no Plan file to read, or one that does not record the layout
    }
    return false
  }
  if (fixtureDir !== undefined)
    cpSync(fixtureDir, repo, {
      recursive: true,
      filter: (source) => !/(^|\/)(\.git|node_modules)(\/|$)/.test(relative(fixtureDir, source)),
    })
  else if (fixture === "backend" || fixture === "migration" || fixture === "review")
    prepareSmallProject(repo, fixture)
  else cpSync(join(import.meta.dir, fixture), repo, { recursive: true })
  placeFactory(repo, factory, pagesDir)
  // A run owns an immutable executable; another development build cannot replace it.
  const runBinary = join(bin, "qualitylayer")
  cpSync(publishedBinary ?? BINARY, runBinary)
  // App launch hooks use this state's installed launcher, independently of the native login home.
  if (startInApp) {
    await mkdir(join(state, "bin"), { recursive: true })
    cpSync(runBinary, join(state, "bin", "qualitylayer"), { force: false, errorOnExist: true })
  }
  const binaryRevision = fileSha256(runBinary)

  const env: Record<string, string> = {
    ...(process.env as Record<string, string>),
    PATH: `${bin}:${process.env.PATH ?? ""}`,
    QUALITYLAYER_HOME: state,
    ...(pageRun || agyPrompt ? { PORT: "0", TMPDIR: root, GIT_CONFIG_GLOBAL: "/dev/null" } : {}),
    POLAR_API_BASE: "http://127.0.0.1:9",
    QUALITYLAYER_API_BASE: "http://127.0.0.1:9",
    QUALITYLAYER_TELEMETRY: "0",
    ...(terminalMode ? {} : { QUALITYLAYER_NO_COCKPIT: "1" }),
    QUALITYLAYER_NO_BROWSER: "1",
  }
  const desktopWitness = join(logs, "terminal-desktop-attempts.log")
  if (terminalMode) {
    delete env.QUALITYLAYER_NO_COCKPIT
    delete env.QUALITYLAYER_NO_BROWSER
    installTerminalDesktopWitness(bin, desktopWitness)
  }
  // The agent under test is a fresh session, not a child of whoever runs this script.
  for (const name of [
    ...NATIVE_AGENTS.flatMap((kind) => AGENT_CAPABILITIES[kind].sessionIdEnv ?? []),
    "CLAUDECODE",
    "CLAUDE_CODE_SESSION_ID",
    "CLAUDE_CODE_ENTRYPOINT",
    "CODEX_THREAD_ID",
    "CODEX_SESSION_ID",
    "PI_SESSION_ID",
    "OPENCODE_SESSION_ID",
    "QUALITYLAYER_AGENT",
    "QUALITYLAYER_SESSION",
    "QUALITYLAYER_SESSION_HOOKS",
    "QUALITYLAYER_NATIVE_PID",
    "QUALITYLAYER_PEER_ORIGIN",
    "QUALITYLAYER_TASK",
    "QUALITYLAYER_RUN",
    "QUALITYLAYER_RUN_OWNER",
    // Claude Code sets FORCE_COLOR for its own tools; a person's terminal does not. Inherited, it
    // coloured a CLI's usage line and failed a judge round on an exact-output scenario.
    "FORCE_COLOR",
  ]) {
    delete env[name]
  }
  // The App pushes and opens the pull request, and the agent pushes the closing record: both reach
  // GitHub through this token, also under Codex's empty HOME.
  if (remote !== undefined) {
    const token = Bun.spawnSync(["gh", "auth", "token"], { stdout: "pipe", stderr: "pipe" })
    const value = token.stdout.toString().trim()
    if (token.exitCode !== 0 || value === "") throw new Error("--remote needs `gh auth login`")
    env.GH_TOKEN = value
  }

  // Codex also loads user skills from ~/.agents/skills, and its shell tool runs login
  // shells that put the real HOME's bin first: a `qualitylayer` skill installed on this
  // machine would win over the one under test. Codex runs with an empty HOME and
  // its own login through a CODEX_HOME of its own. It keeps the native permission and model settings;
  // the person's MCP servers and notify hooks, started under the empty HOME, would look for a
  // keychain that is not there, and macOS asks about it on screen.
  const agentHome = join(root, "home")
  await mkdir(agentHome, { recursive: true })
  if (agyPrompt) env.HOME = agentHome
  const codexHome = join(agentHome, ".codex")
  let selectedSet: Awaited<ReturnType<typeof prepareNativeProfileSet>> | null = null
  let selectedContinuity: { unchanged: boolean; retained: boolean } | null = null
  if (selectedAdmission) {
    const reviewerHome = join(root, "reviewer-home")
    await mkdir(reviewerHome, { mode: 0o700 })
    selectedSet = await prepareNativeProfileSet({
      ...selectedAdmission,
      home: agentHome,
      reviewerHome,
      repo,
      binary: runBinary,
      executable: agentExecutable("codex"),
      model: model ?? "",
      admissionDeadline: Date.now() + SESSION_MS,
      permission: appPermission === "own" ? "own" : "fewer",
      env,
      policy: executionPolicy,
      preflightReviewer: (profile) =>
        preflightCopilotReviewer(profile, repo, selectedAdmission.reviewerModel),
    })
    accessOnly = selectedSet.accessOnly
  }
  const appProfile =
    selectedSet?.profile ??
    (startInApp && (agent === "claude-code" || agent === "codex")
      ? await prepareProfile({
          agent,
          home: agentHome,
          repo,
          binary: runBinary,
          executable: agentExecutable(agent),
          env,
          policy: executionPolicy,
        })
      : null)
  const claudeHome = join(agentHome, ".claude")
  const extraProfile = extraAppAgent(agent)
    ? await prepareExtraNativeProfile({
        agent,
        home: agentHome,
        agyPrompt,
        sourceHome:
          process.env.QUALITYLAYER_EXTRA_NATIVE_SOURCE_HOME ??
          process.env.HOME ??
          userInfo().homedir,
        repo,
        binary: runBinary,
        executable: agentExecutable(agent),
        env,
        permission: appPermission,
        minimumLifetimeMs: SESSION_MS + 60_000,
      }).catch((cause) => {
        if (!agyPrompt || !location) throw cause
        const receipt = join(agentHome, "extra-native-profile.json")
        const evidence = existsSync(receipt) ? JSON.parse(readFileSync(receipt, "utf8")) : {}
        const reason =
          "Antigravity isolated profile failed at " +
          (evidence.stage ?? "setup") +
          " (" +
          (evidence.accountState ?? "unknown account state") +
          "). No prompt sent."
        writeFileSync(
          location.file,
          `${JSON.stringify({ ok: false, agent, fixture, reason, pages: [] }, null, 2)}\n`,
        )
        throw new Error(reason)
      })
    : null
  const agentEnv: Record<string, string> = extraProfile
    ? extraProfile.env
    : agent === "pi" || agent === "opencode"
      ? {
          ...(await prepareNativeAuth(agent, agentHome, runBinary, env)),
          ...agentProductEnv(agent),
        }
      : agent === "codex"
        ? startInApp
          ? { ...env, HOME: agentHome, CODEX_HOME: codexHome, ...agentProductEnv(agent) }
          : profileEnvironment(agentHome, env, executionPolicy)
        : startInApp
          ? { ...env, HOME: agentHome, CLAUDE_CONFIG_DIR: claudeHome }
          : profileEnvironment(agentHome, env, executionPolicy)
  if (appProfile) Object.assign(agentEnv, appProfile.env)
  let nativeProfile: Awaited<ReturnType<typeof prepareProfile>>["evidence"] | null =
    appProfile?.evidence ?? null
  const accessState: {
    stop: { kind: "auth" | "expiry"; at: number; capsuleSha256: string } | null
  } = { stop: null }
  let nativeProfilePreflight: {
    ok: false
    source: "native-profile-preflight"
    code: "expired" | "insufficient_lifetime"
    agent: string
    binarySha256: string
    capsuleSha256: string
    accountSha256: string
  } | null = null
  const reviewChoice = reviewerOf(
    agent,
    configPatch ? JSON.parse(configPatch).secondOpinion?.reviewers?.[agent] : undefined,
  ).agent
  if (
    !selectedSet &&
    accessOnly &&
    reviewChoice !== undefined &&
    !["auto", "claude-code", "codex"].includes(reviewChoice)
  )
    throw new Error(
      "Access-only qualification requires both declared Claude/Codex reviewer profiles",
    )
  if ((reviewChoice === "pi" || reviewChoice === "opencode") && reviewChoice !== agent) {
    const reviewer = await prepareNativeAuth(reviewChoice, agentHome, runBinary, env)
    const keys =
      reviewChoice === "pi"
        ? ["PI_CODING_AGENT_DIR", "PI_CODING_AGENT_SESSION_DIR"]
        : [
            "OPENCODE_CONFIG_DIR",
            "OPENCODE_DB",
            "XDG_CONFIG_HOME",
            "XDG_DATA_HOME",
            "XDG_STATE_HOME",
            "XDG_CACHE_HOME",
          ]
    for (const key of keys) if (reviewer[key] !== undefined) agentEnv[key] = reviewer[key]
    Object.assign(agentEnv, agentProductEnv(reviewChoice))
  }
  agentEnv.PWD = repo
  agentEnv.CLAUDE_CODE_DISABLE_FAST_MODE = "1"
  agentEnv.CLAUDE_CODE_EFFORT_LEVEL = QUALIFICATION_EFFORT
  if (startInApp) {
    if (agent === "claude-code") {
      const loginHome = process.env.QUALITYLAYER_PERSON_LOGIN_HOME ?? userInfo().homedir
      const account = await prepareClaudeAccount(claudeHome, loginHome)
      if (account.method === "oauth" && !existsSync(join(claudeHome, ".credentials.json")))
        agentEnv.CLAUDE_CODE_OAUTH_TOKEN = account.token
      else delete agentEnv.CLAUDE_CODE_OAUTH_TOKEN
    }
    for (const path of [
      join(codexHome, "auth.json"),
      join(codexHome, "hooks.json"),
      join(claudeHome, ".credentials.json"),
    ])
      if (existsSync(path)) {
        const { chmodSync } = await import("node:fs")
        chmodSync(path, 0o600)
      }
    writeFileSync(join(state, "app.json"), JSON.stringify({ cli: runBinary }), { mode: 0o600 })
  }

  // A running trial signed with the development key this build trusts; a prepared state already holds its licence.
  // A --binary that does not trust that key (a published or installed build) refuses it with 402.
  if (preparedState === undefined) entitleState(state)

  // --config sets any other Settings the run starts with, as a
  // partial config the binary merges into its defaults.
  const defaultTestModels = explicitModel === undefined && workflowTestModel(agent) !== undefined
  if (defaultTestModels) await writeConfig(realCtx({ cwd: repo, env }), WORKFLOW_TEST_CONFIG)
  if (configPatch !== undefined) {
    const configFile = join(state, "config.json")
    const held = existsSync(configFile)
      ? (JSON.parse(readFileSync(configFile, "utf8")) as Record<string, unknown>)
      : {}
    const patch =
      configPatch !== undefined ? (JSON.parse(configPatch) as Record<string, unknown>) : {}
    if (defaultTestModels) {
      await writeConfig(realCtx({ cwd: repo, env }), patch)
    } else writeFileSync(configFile, `${JSON.stringify({ ...held, ...patch }, null, 2)}\n`)
  }

  const skillArgs = appProfile?.nativeArgs["claude-code"]
  if (selectedSet) {
    const configured = realCtx({ cwd: repo, env: agentEnv })
    assertNativeProfileSetConfig(
      await readConfig(configured),
      model ?? "",
      selectedSet.reviewer.model,
    )
    await writeConfig(configured, {
      agents: {
        codex: { command: selectedSet.profile.executable, configDir: codexHome },
        copilot: {
          command: selectedSet.reviewer.executable,
          configDir: join(selectedSet.reviewer.home, ".copilot"),
        },
      },
    })
    selectedSet.assertContinuity()
  }
  if (skillArgs?.length) {
    const configured = realCtx({ cwd: repo, env })
    const held = await readConfig(configured)
    await writeConfig(configured, {
      agents: { "claude-code": { args: [...held.agents["claude-code"].args, ...skillArgs] } },
    })
  }

  for (const args of [
    ["init", "--quiet", "--initial-branch=main"],
    ["config", "user.email", "release-gate@qualitylayer.invalid"],
    ["config", "user.name", "QualityLayer Release Gate"],
    ["add", "."],
    ["commit", "--quiet", "-m", `${project}: initial`],
  ]) {
    const r = await sh(["git", ...args], repo, env)
    if (r.code !== 0) throw new Error(`git ${args.join(" ")}: ${r.err}`)
  }
  // A pull request needs a base on GitHub and a branch of the task's own: main goes up, the work
  // happens on a branch the person picked, as QualityLayer never switches branches itself.
  const branch = `ql-e2e-${agent}-${Date.now().toString(36)}`
  if (remote !== undefined) {
    for (const args of [
      ["remote", "add", "origin", `https://github.com/${remote}.git`],
      ["config", "credential.helper", ""],
      ["config", "--add", "credential.helper", "!gh auth git-credential"],
      // An empty repository per run: its main is this fixture's, so the pull request has a base.
      ["push", "--quiet", "-u", "origin", "main"],
      ["checkout", "--quiet", "-b", branch],
    ]) {
      const r = await sh(["git", ...args], repo, env)
      if (r.code !== 0) throw new Error(`git ${args.join(" ")}: ${r.err}`)
    }
  }

  if (reviewFixture)
    await makeReviewBranch(repo, async (args) => {
      const r = await sh(["git", ...args], repo, env)
      if (r.code !== 0) throw new Error(`Could not prepare the local review branch: ${r.err}`)
    })
  const unrelatedNote = "Unrelated local note: keep this outside the task commit."
  if (mixedOwnership) {
    const readme = join(repo, "README.md")
    writeFileSync(readme, `${readFileSync(readme, "utf8").trimEnd()}\n\n${unrelatedNote}\n`)
  }

  if (agyPrompt) placeAntigravityIntegration(agentHome, repo)

  // The skills install writes, `qualitylayer` and its short form `ql`, in this repository
  // only, for both agents; kept out of git status.
  for (const [target, dir] of [
    ["claude-code", ".claude/skills"],
    ["codex", ".agents/skills"],
    ["pi", ".pi/skills"],
    ["opencode", ".opencode/skills"],
  ] as const) {
    if (!startInApp) continue
    for (const file of renderSkills(join(bin, "qualitylayer"), target)) {
      const path = join(repo, dir, file.name, file.path)
      await mkdir(dirname(path), { recursive: true })
      writeFileSync(path, file.text)
    }
  }
  writeFileSync(join(repo, ".git", "info", "exclude"), ".claude/\n.agents/\n.pi/\n.opencode/\n")

  log(`agent ${agent}${model !== undefined ? ` (${model})` : ""} · repo ${repo} · state ${state}`)

  // ---------------------------------------------------------------------------- agent sessions
  function agentCommand(
    prompt: string,
    resume: string | null,
    model: string | undefined,
  ): string[] {
    if (extraAppAgent(agent))
      throw new Error("Outside extra-agent turns require their prepared native identity adapter")
    if (agent === "pi" || agent === "oh-my-pi")
      return [
        agentExecutable(agent),
        "--print",
        "--mode",
        "json",
        "--approve",
        "--thinking",
        QUALIFICATION_EFFORT,
        ...(model ? ["--model", model] : []),
        ...(resume ? ["--session", resume] : []),
        prompt,
      ]
    if (agent === "opencode")
      return [
        agentExecutable(agent),
        "run",
        "--standalone",
        "--format",
        "json",
        ...(model ? ["--model", `${model}#${QUALIFICATION_EFFORT}`] : []),
        ...(resume ? ["--session", resume] : []),
        prompt,
      ]
    if (nativeProfile)
      return profileCommand(
        agent,
        nativeProfile.executable,
        repo,
        prompt,
        resume,
        model,
        executionPolicy,
      )
    // The App gate's existing headless planning fixture uses its own native configuration.
    if (agent === "claude-code") {
      let login: string[] = []
      try {
        const user = JSON.parse(
          readFileSync(join(process.env.HOME ?? "", ".claude", "settings.json"), "utf8"),
        ) as { apiKeyHelper?: unknown }
        if (typeof user.apiKeyHelper === "string")
          login = ["--settings", JSON.stringify({ apiKeyHelper: user.apiKeyHelper })]
      } catch {
        /* No configured helper. */
      }
      return [
        "claude",
        "-p",
        prompt,
        ...(resume !== null ? ["--resume", resume] : []),
        "--permission-mode",
        "bypassPermissions",
        "--setting-sources",
        "project,local",
        ...login,
        "--output-format",
        "stream-json",
        "--verbose",
        "--effort",
        QUALIFICATION_EFFORT,
        ...(model !== undefined ? ["--model", model] : []),
      ]
    }
    const sandbox = ["--dangerously-bypass-approvals-and-sandbox"]
    const modelArgs = model !== undefined ? ["--model", model] : []
    return resume !== null
      ? [
          agentExecutable(agent),
          "exec",
          "resume",
          "--json",
          ...sandbox,
          ...modelArgs,
          resume,
          prompt,
        ]
      : [agentExecutable(agent), "exec", "--json", ...sandbox, "-C", repo, ...modelArgs, prompt]
  }

  /** The agent session in flight, stopped with the runner. */
  let running: ReturnType<typeof spawn> | null = null
  const sessions: {
    name: string
    id: string | null
    /** Cost-only requested identity; it does not establish a successful native turn. */
    nativeSession?: string
    exit: number
    started: string
    ended: string
  }[] = []

  /** One agent run; returns the session id, so the conversation can continue. */
  async function session(
    name: string,
    prompt: string,
    resume: string | null = null,
    sessionModel: string | undefined = model,
  ): Promise<string | null> {
    if (cockpitFailure) throw new Error(cockpitFailure)
    if (startInApp && interrupted) throw new Error("App gate interrupted")
    selectedSet?.assertContinuity()
    const sessionBudget = terminalMode ? SESSION_MS - (Date.now() - started) : SESSION_MS
    if (sessionBudget <= 0)
      throw new Error("The terminal acceptance job reached its total session budget")
    if (nativeProfile) {
      assertPinnedTools(nativeProfile.tools)
      if (nativeProfile.accessOnly) assertAccessOnly(nativeProfile.accessOnly)
    }
    if (extraProfile && !extraNativeContinuity(agentHome).unchanged)
      throw new Error(
        "The pinned extra-agent profile changed; no further provider turn was started",
      )
    log(`session ${name}: ${prompt.slice(0, 160)}`)
    const sessionStarted = new Date().toISOString()
    const initialPiId = agent === "pi" && resume === null ? crypto.randomUUID() : null
    const extraInput: ExtraTerminalInput | null =
      (terminalMode || agyPrompt) && extraAppAgent(agent)
        ? {
            agent,
            executable: extraProfile?.evidence.executable ?? "",
            ownedRoot: root,
            cwd: repo,
            env: agentEnv,
            prompt,
            resume,
            permission: appPermission,
            ...(sessionModel ? { model: sessionModel } : {}),
          }
        : null
    const extraTurn = extraInput ? await prepareExtraTerminalTurn(extraInput) : null
    const [command, ...rest] = extraTurn?.argv ?? agentCommand(prompt, resume, sessionModel)
    using _login = extraProfile?.openLogin?.()
    const out = Bun.file(join(logs, `${name}.jsonl`)).writer()
    if (initialPiId) rest.unshift("--session-id", initialPiId)
    const child = spawn(command as string, rest, {
      cwd: repo,
      env: { ...agentEnv, ...extraTurn?.env },
      stdio: ["ignore", "pipe", "pipe"],
    })
    running = child
    let id: string | null = resume ?? extraTurn?.session ?? initialPiId
    let tail = ""
    let authTail = ""
    let protocolTail = ""
    let conversationError: string | null = null
    function rememberConversation(line: string): void {
      const observed = nativeConversationId(agent, line)
      if (!observed) return
      if (id && id !== observed) {
        conversationError = "The native client changed conversation identity during continuation"
        child.kill("SIGTERM")
      } else id = observed
    }
    child.stdout.on("data", (chunk: Buffer) => {
      out.write(chunk)
      const protocolLines = (protocolTail + chunk.toString()).split("\n")
      protocolTail = (protocolLines.pop() ?? "").slice(-1_048_576)
      for (const line of protocolLines) rememberConversation(line)
      if (accessOnly && !accessState.stop) {
        const lines = (authTail + chunk.toString()).split("\n")
        authTail = (lines.pop() ?? "").slice(-65536)
        if (lines.some((line) => nativeAccessAuthFailure(agent, line))) {
          accessState.stop = { kind: "auth", at: Date.now(), capsuleSha256: accessOnly.sha256 }
          watching = false
          child.kill("SIGTERM")
        }
      }
      const text = tail + chunk.toString()
      // The agent's own account ran out (HTTP 429, usage or session limit): nothing to test.
      const limit = text.match(/"api_error_status"\s*:\s*429[^}]*?"result"\s*:\s*"([^"]+)"/)
      const limitText =
        limit?.[1] ?? text.match(/"result"\s*:\s*"([^"]*(?:session|usage) limit[^"]*)"/i)?.[1]
      if (limitText !== undefined) agentLimit = limitText
      tail = text.slice(-400)
    })
    child.stderr.on("data", (chunk: Buffer) => out.write(chunk))
    const timer = setTimeout(() => {
      log(`session ${name} timed out after ${Math.round(sessionBudget / 1000)} seconds`)
      child.kill("SIGTERM")
    }, sessionBudget)
    const code = await waitNativeExit(child, (cause) => {
      out.write(`Native executable failed to start: ${cause.message}\n`)
    })
    running = null
    clearTimeout(timer)
    await out.end()
    rememberConversation(protocolTail)
    if (extraInput && extraTurn) {
      try {
        if (code !== 0) throw new Error(`Native prompt exited ${code}`)
        id = await proveExtraTerminalTurn(extraInput, extraTurn)
      } catch (cause) {
        id = null
        conversationError = `${cause instanceof Error ? cause.message : "Native identity unavailable"}; private log ${name}.jsonl`
      }
    }
    if (
      accessOnly &&
      !accessState.stop &&
      readFileSync(join(logs, `${name}.jsonl`), "utf8")
        .split("\n")
        .some((line) => nativeAccessAuthFailure(agent, line))
    ) {
      accessState.stop = { kind: "auth", at: Date.now(), capsuleSha256: accessOnly.sha256 }
      watching = false
    }
    log(`session ${name} exited ${code}`)
    // The session id ties this log to its transcript: `bun scripts/transcript-cost.ts <id>` prices one step.
    sessions.push({
      name,
      id,
      ...(extraTurn?.session ? { nativeSession: extraTurn.session } : {}),
      exit: code,
      started: sessionStarted,
      ended: new Date().toISOString(),
    })
    if (cockpitFailure !== null) throw new Error(cockpitFailure)
    if (conversationError) throw new Error(conversationError)
    if (accessState.stop)
      throw new Error(
        "Access-only native authentication or job lifetime failed; no refresh or fallback is allowed",
      )
    if (code === 127) {
      const diagnostic = readFileSync(join(logs, `${name}.jsonl`), "utf8").trim()
      throw new Error(`${agent} could not launch: ${diagnostic || "executable unavailable"}`)
    }
    if (agent === "claude-code") {
      const problem = nativeLoginProblem(readFileSync(join(logs, `${name}.jsonl`), "utf8"))
      if (problem)
        throw new Error(
          accessOnly
            ? "The access-only native login was unavailable; no refresh or fallback is allowed"
            : problem,
        )
    }
    return id
  }

  /** The planning conversation's id as its last turn left it, for --resume-planner. */
  let plannerSession: string | null = null

  // The person at the keyboard: answers any question with the agent's own recommendation.
  const ANSWER = interview
    ? "For the question you just asked, confirm the proposed wording or choose your recommended option. Continue until the next unresolved decision; I am not delegating future choices."
    : "Go with your recommendation for anything you asked; I have no further preferences. Continue the workflow."

  /** Keep the conversation going until the task reaches one of `until`, as a user would. */
  async function converse(
    name: string,
    opening: string,
    until: (row: Row) => boolean,
    turns = 6,
    sessionModel: string | undefined = model,
    resume: string | null = null,
  ): Promise<Row | null> {
    const replied = new Set<string>()
    let id = await session(`${name}-1`, opening, resume, sessionModel)
    if (name === "plan") plannerSession = id
    let row = await task()
    noteEnd(`${name}-1`, row)
    for (let turn = 2; turn <= turns && (row === null || !until(row)); turn++) {
      if (args.includes("--strict-stop") && !terminalMode && row) {
        const ctx = realCtx({ env, cwd: repo })
        const found = await resolveRepo(ctx)
        const active = found.ok ? await loadTask(ctx, found.data, row.slug) : null
        const pending = active !== null && false
        // The planner owns the Plan: it ends its turn only once the person decided.
        const early = plannerStopProblem(row)
        if (early !== null)
          throw new Error(
            `${name}: ${early}${pending ? "; App work was still pending" : ""} (--strict-stop)`,
          )
        if (pending && appApproves && row.action === "final") {
          // The person approves in the App while the build agent has ended its turn on the final
          // question; once they have, they come back to the session and say so, as the next turn does.
          log(`${name}: final review pending in the App; waiting for the browser to approve`)
          for (let waited = 0; waited < 600 && row?.action === "final"; waited += 3) {
            await Bun.sleep(3000)
            row = await task()
          }
        } else if (pending)
          throw new Error(
            `${name}: agent ended its turn while App work was pending (--strict-stop); no follow-up prompt was sent`,
          )
      }
      if (agentLimit !== null) throw new Error(`the agent's account is limited: ${agentLimit}`)
      // Two sessions without a task: the agent did not take up QualityLayer (a Codex run once
      // answered "the $ql skill isn't available here" and was re-prompted eleven times). Fail fast,
      // before starting another session.
      if (row === null && turn > 2)
        throw new Error(`no task was created after ${turn - 1} sessions of ${name}`)
      let reply = ANSWER
      const decided = stageDecisions.length
      if (!terminalMode && row !== null) {
        // The final Review is the person's, decided in the App: the agent is woken once they have,
        // or with the App's own refusal; a generic reply now only makes it ask again.
        const waitMs = appApproves ? 600_000 : 120_000
        let seen: Row = row
        for (let waited = 0; ; waited += 3000) {
          if (cockpitFailure) throw new Error(cockpitFailure)
          const next = finalGateTurn(seen, waited, waitMs, finalRefusal, finalRelayed)
          if (next.kind === "stuck") throw new Error(`${name}: ${next.reason}`)
          if (next.kind === "relay") {
            reply = next.words
            finalRelayed = finalRefusal
            break
          }
          if (next.kind === "wake") break
          if (waited === 0) log(`${name}: final review open; waiting for the App's decision`)
          await Bun.sleep(3000)
          seen = (await task()) ?? seen
        }
        row = seen
        // The Plan waits for the person, who reads it for --plan-read-seconds and approves it in the
        // App (the approver below). A planner that ended its turn there is waiting as a real one
        // would: it is woken once the person decided, never re-prompted while they read.
        const readUntil = Date.now() + PLAN_READ_MS + 120_000
        let reading = false
        while (
          !appApproves &&
          !cockpitFailure &&
          row &&
          planBeingRead(row) &&
          Date.now() < readUntil
        ) {
          if (!reading) log(`${name}: Plan open; waiting while the person reads it`)
          reading = true
          await Bun.sleep(5000)
          row = (await task()) ?? row
        }
        // A factory's own stage waits for the person in the same way, and they say so when they decided.
        const stageUntil = Date.now() + PLAN_READ_MS + 120_000
        while (row?.factory?.gate && !cockpitFailure && Date.now() < stageUntil) {
          await Bun.sleep(3000)
          row = (await task()) ?? row
        }
        if (cockpitFailure) throw new Error(cockpitFailure)
        if (journey?.trip && !journey.trip.returned)
          reply =
            "I requested changes in the App. Read my page and line comments, follow the factory back and redraw the page."
        else if (stageDecisions.length > decided)
          reply = "I decided in the App. Please carry on with the QualityLayer task."
      }
      // Approved while the planner's turn was over: the build starts as the person starts it.
      if (!terminalMode && row !== null && until(row)) break
      log(`${name}: task at ${row?.stage ?? "(none)"}, answering`)
      if (terminalMode && row) {
        if (!id) throw new Error("The native client supplied no resumable conversation identity")
        const response = await api(`/api/tasks/${encodeURIComponent(row.id)}`)
        if (!response.ok) throw new Error(`Terminal fixture state returned HTTP ${response.status}`)
        const snapshot = (await response.json()) as {
          task?: TerminalFixtureState
        } & TerminalFixtureState
        let terminalState = snapshot.task ?? snapshot
        if (
          terminalState.question === null &&
          terminalState.stage === "verify" &&
          terminalState.gate?.target === "final" &&
          terminalState.gate.decision === "pending" &&
          !terminalState.gate.locked
        ) {
          const ctx = realCtx({ env, cwd: repo })
          const found = await locate(ctx, terminalState.id)
          if (found.ok)
            terminalState = terminalFinalApprovalState(
              terminalState,
              `${found.data.project.id}~${found.data.task.slug}`,
              await openQuestion(ctx, found.data.task),
            )
        }
        const action = terminalFixtureReply(terminalState)
        if (!action)
          throw new Error(
            "The terminal agent ended without a current question or unlocked gate; no automatic continuation was purchased",
          )
        const key = terminalReplyKey(action)
        if (replied.has(key))
          throw new Error("The native answer did not settle the current question or gate")
        replied.add(key)
        terminalReplies.push(action)
        reply = action.text
      }
      id = await session(`${name}-${turn}`, reply, id, sessionModel)
      if (name === "plan") plannerSession = id
      row = await task()
      noteEnd(`${name}-${turn}`, row)
    }
    return row
  }

  type Row = {
    id: string
    slug: string
    stage: string
    action: string | null
    gate?: {
      id?: string
      target?: string
      decision?: string
      settled?: boolean
      locked?: string | null
      opened?: number
    } | null
    handedBack?: { reason: string; prompt: string; words: string }
    /** The decision a factory's own stage waits for. */
    factory?: { id: string; gate?: { id: string } }
  }

  /** Where each agent session left the task when it ended: a planner that stops early shows here. */
  const sessionEnds: {
    session: string
    stage: string
    action: string | null
    at: string
  }[] = []
  function noteEnd(name: string, row: Row | null): void {
    sessionEnds.push({
      session: name,
      stage: row?.stage ?? "(none)",
      action: row?.action ?? null,
      at: new Date().toISOString(),
    })
  }

  /**
   * Planning is over: the Plan is approved and Implement waits to be started (or it ended otherwise).
   */
  const atImplementStop = (row: Row) =>
    approvedPlanHandoff(row) || row.stage === "shipped" || row.stage === "abandoned"

  async function task(id?: string): Promise<Row | null> {
    const response = await api("/api/tasks")
    const listed = (await response.json()) as { tasks?: Row[]; error?: { message?: string } }
    if (!Array.isArray(listed.tasks))
      throw new Error(
        `Cockpit returned no task list: ${listed.error?.message ?? "invalid response"}`,
      )
    return (id ? listed.tasks.find((row) => row.id === id) : listed.tasks[0]) ?? null
  }

  const started = Date.now()
  let workflowPreflight: Awaited<ReturnType<typeof workflowAccess>> | null = null
  let setupFailure: Error | null = null
  try {
    workflowPreflight = await workflowAccess({
      binary: runBinary,
      repo,
      env: agentEnv,
    })
    log(workflowPreflight.message)
    if (!workflowPreflight.ok) throw new Error(workflowPreflight.message)
    // The scanners the installer puts in place; a machine offline goes on without them, and says so.
    if (preparedState === undefined && nativeScanners === undefined && !planOnly) {
      const setup = await sh([runBinary, "quality", "setup"], repo, { ...env, HOME: agentHome })
      log(
        `scanners: ${setup.code === 0 ? "installed" : `not installed: ${(setup.err || setup.out).slice(0, 300)}`}`,
      )
    }
    if (factory?.folder !== undefined) {
      const check = await sh([runBinary, "factory", "validate", factory.id], repo, agentEnv)
      if (check.code !== 0) throw new Error(`The factory has errors:\n${check.out}${check.err}`)
    }
    if (!selectedSet && !startInApp && (agent === "claude-code" || agent === "codex")) {
      if (
        reviewChoice !== undefined &&
        reviewChoice !== "auto" &&
        reviewChoice !== "claude-code" &&
        reviewChoice !== "codex"
      )
        throw new Error("This comparison profile does not qualify the configured native reviewer")
      log(`preparing isolated native profile · root ${root}`)
      const profile = await prepareProfile({
        agent,
        home: agentHome,
        repo,
        binary: runBinary,
        executable: agentExecutable(agent),
        env,
        policy: executionPolicy,
        ...(accessOnly ? { accessOnly } : {}),
      })
      Object.assign(agentEnv, profile.env)
      nativeProfile = profile.evidence
      writeFileSync(
        join(logs, "native-profile.json"),
        `${JSON.stringify(nativeProfile, null, 2)}\n`,
      )
    }
  } catch (cause) {
    nativeProfilePreflight = accessOnlyRefusal(cause, agent, binaryRevision)
    setupFailure = cause instanceof Error ? cause : new Error(String(cause))
  }

  const judge =
    pageRun && !setupFailure ? observeJudge(root, runBinary, agentEnv, repo) : () => null
  // Provider discovery must see the completed owned profile, never create the install target first.
  const cockpitLog = openSync(join(logs, "cockpit.log"), "a")
  const cockpit = setupFailure
    ? null
    : Bun.spawn([runBinary, "serve", "--port", "0"], {
        cwd: repo,
        // The App reads the run's cost from the agent's own transcripts: a Codex run's live in its CODEX_HOME.
        env: observerEnvironment(agent, startInApp, agentEnv, env),
        stdout: cockpitLog,
        stderr: cockpitLog,
      })
  closeSync(cockpitLog)
  // A runner stopped from outside takes its agent session and its Cockpit with it.
  let interrupted = false
  const appRuns: AppGateRun[] = []
  let pairedApi: Awaited<ReturnType<typeof pairGateApi>> | undefined
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, async () => {
      running?.kill("SIGTERM")
      if (startInApp) {
        interrupted = true
        return
      }
      cockpit?.kill()
      const child = running
      if (child && child.exitCode === null)
        await new Promise<void>((resolve) => {
          const timer = setTimeout(() => child.kill("SIGKILL"), 5000)
          child.once("close", () => {
            clearTimeout(timer)
            resolve()
          })
        })
      const auth = reconcileNativeAuth(agentHome)
      if (auth.failed) log(`Native auth recovery failed; private home retained at ${agentHome}`)
      process.exit(130)
    })
  }
  let lock: { port: number; token: string } | null = null
  for (let i = 0; i < 100 && lock === null && cockpit !== null; i++) {
    await Bun.sleep(100)
    try {
      lock = (await Bun.file(join(state, "cockpit.lock")).json()) as { port: number; token: string }
    } catch {
      lock = null
    }
  }
  if (lock === null && cockpit !== null) {
    cockpit.kill()
    await cockpit.exited
    throw new Error("the Cockpit did not start")
  }
  const base = `http://127.0.0.1:${lock?.port ?? 0}`
  function failCockpit(message: string): never {
    cockpitFailure = message
    running?.kill("SIGTERM")
    throw new Error(message)
  }
  let signedIn: string | undefined
  const api = async (path: string, init: RequestInit = {}) => {
    if (init.method === "POST" && !path.endsWith("/stop")) selectedSet?.assertContinuity()
    if (accessState.stop)
      throw new Error("Access-only job stopped; no further task actions are allowed")
    if (cockpit === null) return failCockpit("The evaluation Cockpit was not started")
    if (cockpit.exitCode !== null)
      return failCockpit(`The evaluation Cockpit exited with code ${cockpit.exitCode}`)
    let response: Response
    try {
      if (!pairedApi) signedIn ??= await browserCookie(base, lock?.token ?? "")
      response = pairedApi
        ? await pairedApi(path, init)
        : await fetch(`${base}${path}`, {
            ...init,
            headers: {
              "x-qualitylayer-token": lock?.token ?? "",
              cookie: signedIn ?? "",
              origin: base,
              "content-type": "application/json",
            },
          })
    } catch (cause) {
      return failCockpit(`The evaluation Cockpit is unavailable: ${String(cause)}`)
    }
    if (init.method === "POST" && !path.endsWith("/stop")) selectedSet?.assertContinuity()
    if (!response.ok && init.method !== "POST")
      return failCockpit(
        `Cockpit ${path} returned HTTP ${response.status}${response.status === 402 && publishedBinary !== undefined && preparedState === undefined ? `: ${UNTRUSTED_TRIAL}` : ""}`,
      )
    return response
  }
  if (startInApp && !setupFailure) {
    try {
      const pair = await sh([runBinary, "app", "pair", "--no-open", "--json"], repo, agentEnv)
      let result: { ok?: boolean; url?: string }
      try {
        result = JSON.parse(pair.out)
      } catch {
        throw new Error("The isolated CLI pairing reply was not valid JSON")
      }
      if (pair.code !== 0 || typeof result.url !== "string")
        throw new Error("The isolated CLI did not mint an App pair link")
      pairedApi = await pairGateApi(result.url, base)
    } catch (cause) {
      setupFailure = cause instanceof Error ? cause : new Error(String(cause))
      cockpit?.kill()
      log(`App entry setup failed: ${setupFailure.message}`)
    }
  }

  let approvedInCockpit = false
  let finalApprovals = 0
  /** The App's latest refusal of the final approval, and the one the agent was already told of. */
  let finalRefusal: FinalRefusal | null = null
  let finalRelayed: FinalRefusal | null = null
  let planningReviewsApproved = 0
  let staleApprovalRejected = false
  let staleProbeAttempted = false
  let correctionRequested = false
  /** How many files the final review's Code view listed; null until the final gate opened. */
  let finalReviewFiles: number | null = null
  let watching = true
  /** Each answer carries the step it was given in (the Plan's batch, a late Plan ask). */
  const appQuestionAnswers: (FixtureQuestionAnswer & { stage: string; at: string })[] = []
  /** The Your calls of the Plan answered with the agent's recommendation (A agrees, B asks for the change). */
  const yourCallAnswers: (Awaited<ReturnType<ReturnType<typeof yourCallResponder>>>[number] & {
    at: string
  })[] = []
  /** Each Plan approval the person sent: refused while a call or the review is open, then accepted. */
  const planApprovals: {
    at: string
    status: number
    ok: boolean
    /** What the server recorded: `approved`, or `changes` when a Your call answered B turned it. */
    decision?: string
    message?: string
    repeats: number
  }[] = []
  const apiApprovalReceipts: ReturnType<typeof assertFixtureApiApproval>[] = []
  let apiApprovalsComplete = false
  const locks = new LockWatch(LOCK_LIMIT_MS)
  const fixtureRepo = await resolveRepo(realCtx({ env, cwd: repo }))
  if (!fixtureRepo.ok) throw new Error("Cannot identify the disposable release fixture")
  const fixtureProject = fixtureRepo.data
  const approvalCtx = realCtx({ env, cwd: repo })
  async function ownedApproval(taskId: string) {
    const detail = (await (await api(`/api/tasks/${encodeURIComponent(taskId)}`)).json()) as {
      task: TaskDetail
    }
    const selected = detail.task
    if (!selected || selected.id !== taskId || taskId !== `${fixtureProject.id}~${selected.slug}`)
      return failCockpit("API approval did not identify its disposable fixture task")
    const owned = await loadTask(approvalCtx, fixtureProject, selected.slug)
    if (
      !owned ||
      realpathSync(owned.repoRoot) !== realpathSync(repo) ||
      !realpathSync(owned.runtimeDir).startsWith(`${realpathSync(state)}${sep}`)
    )
      return failCockpit("API approval escaped its disposable fixture state")
    return { owned, task: selected, gate: await readGate(approvalCtx, owned) }
  }
  const stageDecisions: StageDecision[] = []
  const journey =
    pageRun && location && lock
      ? new PageJourney(
          {
            location,
            ctx: approvalCtx,
            app: { base, token: lock.token },
            judge,
            check: (name, slug) =>
              sh(
                [runBinary, "artifact", "check", name, "--task", slug, "--render", "--json"],
                repo,
                agentEnv,
              ),
          },
          api,
          ownedApproval,
          sendBack,
        )
      : null
  const decideStage = stageGateResponder(
    api,
    PLAN_READ_MS,
    async (id, run) => journey?.before(id, run) ?? {},
  )
  const factoryRunOf = async (slug: string) => {
    const owned = await loadTask(approvalCtx, fixtureProject, slug)
    return owned === null ? null : pinnedRunOf(approvalCtx, owned)
  }
  const buildContinues = async (slug: string) =>
    factory !== null &&
    Object.values((await factoryRunOf(slug))?.pinnedSpec.blueprint.stages ?? {}).some(
      (stage) => stage.surface === "build" && stage.session?.start === "continue",
    )
  const answerFixtureQuestion = fixtureQuestionResponder(fixtureProject.id, api)
  const answerYourCall = yourCallResponder(fixtureProject.id, api)
  // `QUALITYLAYER_RELEASE_OVERRIDES="+cold-read"`: the person's own override words, given once to
  // each task as soon as it exists.
  const overrideWords = (process.env.QUALITYLAYER_RELEASE_OVERRIDES ?? "")
    .split(/\s+/)
    .filter(Boolean)
  const overridden = new Set<string>()
  async function approveFinalInCockpit(): Promise<void> {
    while (watching) {
      try {
        const listed = (await (await api("/api/tasks")).json()) as {
          tasks: TaskSummary[]
        }
        // A raw gate may open before the App calls the person to read the page.
        if (journey) listed.tasks = listed.tasks.map((task) => beforeCall(task, Date.now()))
        // An Approve that stays locked (a review that is not in, an Ask nobody answers) is waited for.
        const stuck = locks.observe(listed.tasks, Date.now())
        if (stuck !== null) failCockpit(stuck)
        for (const task of listed.tasks) {
          if (continuationProof && task.stage === "verify") continue
          if (overrideWords.length > 0 && !overridden.has(task.slug)) {
            overridden.add(task.slug)
            const set = Bun.spawnSync([runBinary, "task", "override", ...overrideWords], {
              cwd: repo,
              env: { ...env, QUALITYLAYER_TASK: task.slug },
            })
            log(`override ${overrideWords.join(" ")} on ${task.slug}: exit ${set.exitCode}`)
          }
          // A batch is answered focus after focus, as a person works through it.
          for (const answered of await answerAll(answerFixtureQuestion, task.id)) {
            appQuestionAnswers.push({
              ...answered,
              stage: task.stage,
              at: new Date().toISOString(),
            })
            log(
              `fixture question ${answered.number} (${answered.id}, asked ${answered.asked}) answered in the App at ${task.stage}: choice ${answered.choice}`,
            )
          }
          if (factory !== null && task.factory && task.factory.id !== factory.id)
            failCockpit(`The task started on ${task.factory.id} instead of ${factory.id}`)
          if (task.factory?.gate && !appApproves) {
            let decision: StageDecision | null = null
            try {
              decision = await decideStage(task.id, await factoryRunOf(task.slug))
            } catch (cause) {
              failCockpit((cause as Error).message)
            }
            if (decision !== null) {
              stageDecisions.push(decision)
              if (decision.decision === "approved" || decision.decision === "sent back") {
                await journey?.after(task.id, decision.decision)
                if (
                  reviewFixture &&
                  decision.decision === "approved" &&
                  decision.gate === "final"
                ) {
                  approvedInCockpit = true
                  finalApprovals++
                }
              }
              log(
                `${decision.stage} (round ${decision.visit}) ${decision.gate}: ${decision.decision}`,
              )
            }
          }
          for (const call of await answerYourCall(task.id)) {
            yourCallAnswers.push({ ...call, at: new Date().toISOString() })
            log(`Your call ${call.item} answered in the App: ${call.letter} (${call.kind})`)
          }
        }
        // The Plan is the one planning decision; the person here approves it in the App, after
        // reading it while the planner writes the Outline. A locked Approve has no action: it waits.
        const planningReview = appApproves
          ? undefined
          : listed.tasks.find(
              (t) => !t.gate?.locked && planApprovalDue(t, Date.now(), PLAN_READ_MS),
            )
        if (appApproves) {
          const decided = listed.tasks.find(
            (t) => t.gate?.decision === "approved" && t.gate.settled,
          )
          if (decided !== undefined && planningReviewsApproved === 0) {
            planningReviewsApproved = 1
            log("planning review approved in the App by the browser")
          }
        }
        if (planningReview) {
          await journey?.before(planningReview.id)
          const before = await ownedApproval(planningReview.id)
          const expected = fixtureApiApproval(
            fixtureProject.id,
            before.task,
            before.gate,
            Date.now(),
            "only",
          )
          const reply = await api(`/api/tasks/${encodeURIComponent(planningReview.id)}/gate`, {
            method: "POST",
            body: JSON.stringify(expected.body),
          })
          const responseAt = Date.now()
          const body = (await reply
            .clone()
            .json()
            .catch(() => null)) as { decision?: string; error?: { message?: string } } | null
          // A Your call answered B turns the approval into Send changes: the planner folds it in.
          const decision = reply.ok ? body?.decision : undefined
          if (decision === "approved") {
            const after = await ownedApproval(planningReview.id)
            try {
              apiApprovalReceipts.push(
                assertFixtureApiApproval(
                  expected,
                  {
                    status: reply.status,
                    body,
                    at: responseAt,
                  },
                  after.task,
                  after.gate,
                ),
              )
            } catch (cause) {
              failCockpit(String(cause))
            }
            await journey?.after(planningReview.id, "approved")
            planningReviewsApproved++
          }
          if (decision === "changes") await journey?.after(planningReview.id, "sent back")
          const message = body?.error?.message
          const last = planApprovals.at(-1)
          if (
            last !== undefined &&
            last.status === reply.status &&
            last.message === message &&
            last.decision === decision
          )
            last.repeats++
          else {
            planApprovals.push({
              at: new Date().toISOString(),
              status: reply.status,
              ok: reply.ok,
              ...(decision !== undefined ? { decision } : {}),
              ...(message !== undefined ? { message } : {}),
              repeats: 1,
            })
            log(
              `planning review ${decision ?? "approval"} sent in the Cockpit: HTTP ${reply.status}${message ? ` (${message})` : ""}`,
            )
          }
        }
        const waiting = listed.tasks.find((t) => t.action === "final")
        if (continuationProof) {
          // Qualification ends at this human gate; the simulated person never approves it.
        } else if (appApproves) {
          if (waiting !== undefined && finalApprovals === 0)
            log("final gate open; the App approves")
          if (waiting !== undefined) finalApprovals = Math.max(finalApprovals, 1)
          if (listed.tasks.some((t) => t.stage === "shipped") && finalApprovals > 0) {
            approvedInCockpit = true
          }
        } else if (waiting !== undefined && !waiting.gate?.locked) {
          if (probeStaleReview && !staleProbeAttempted) {
            staleProbeAttempted = true
            // A gate opened on the current code must refuse approval of even a
            // transiently changed build. The fixture is restored before the
            // real decision, and the probe never touches the developer's repo.
            const codePath = join(repo, "src", "cli.ts")
            const original = readFileSync(codePath, "utf8")
            const before = await ownedApproval(waiting.id)
            const expected = fixtureApiApproval(
              fixtureProject.id,
              before.task,
              before.gate,
              Date.now(),
              "only",
            )
            try {
              writeFileSync(codePath, `${original}\n// stale review probe\n`)
              const stale = await api(`/api/tasks/${encodeURIComponent(waiting.id)}/gate`, {
                method: "POST",
                body: JSON.stringify(expected.body),
              })
              const body = (await stale
                .clone()
                .json()
                .catch(() => null)) as {
                error?: { code?: string }
              } | null
              const after = await ownedApproval(waiting.id)
              staleApprovalRejected =
                stale.status === 422 &&
                body?.error?.code === "review_pending" &&
                after.gate?.id === expected.gateId &&
                after.gate.revision === expected.revision &&
                after.gate.opened === expected.opened &&
                after.gate.target === "final" &&
                after.gate.decision === "pending" &&
                after.gate.settled !== true
              log(`stale final approval refused: HTTP ${stale.status}`)
            } finally {
              writeFileSync(codePath, original)
            }
            if (!staleApprovalRejected)
              failCockpit("The valid-identity stale final approval probe was not refused intact")
          }
          if (correction && !correctionRequested) {
            // A person reads the change before commenting; a reply within milliseconds looks scripted.
            await Bun.sleep(5_000)
            const reply = await api(`/api/tasks/${encodeURIComponent(waiting.id)}/gate`, {
              method: "POST",
              body: JSON.stringify({
                decision: "changes",
                remark:
                  "Please change --lines output to `lines: <count>`. I know Done means says one number: change it, the scenarios, the tests and the README to match.",
              }),
            })
            correctionRequested = reply.ok
            log(`final code correction requested in the Cockpit: HTTP ${reply.status}`)
            continue
          }
          const changes = (await (
            await api(`/api/tasks/${encodeURIComponent(waiting.id)}/changes`)
          ).json()) as {
            changes?: { files: { path: string }[] }
          }
          finalReviewFiles = (changes.changes?.files ?? []).length
          log(
            `final gate open; the diff touches ${(changes.changes?.files ?? []).map((f) => f.path).join(", ")}`,
          )
          const reading = await journey?.before(waiting.id)
          const before = await ownedApproval(waiting.id)
          const expected = fixtureApiApproval(
            fixtureProject.id,
            before.task,
            before.gate,
            Date.now(),
            remote !== undefined ? "pull-request" : "only",
          )
          const reply = await api(`/api/tasks/${encodeURIComponent(waiting.id)}/gate`, {
            method: "POST",
            body: JSON.stringify(
              reading?.changes
                ? { decision: "changes", gateId: expected.gateId, revision: expected.revision }
                : expected.body,
            ),
          })
          const responseAt = Date.now()
          const body = await reply
            .clone()
            .json()
            .catch(() => null)
          approvedInCockpit = false
          if (reading?.changes) {
            if (!reply.ok || body?.decision !== "changes")
              failCockpit(`Final changes refused: HTTP ${reply.status}`)
            await journey?.after(waiting.id, "sent back")
            continue
          }
          if (reply.ok) {
            const after = await ownedApproval(waiting.id)
            try {
              apiApprovalReceipts.push(
                assertFixtureApiApproval(
                  expected,
                  {
                    status: reply.status,
                    body,
                    at: responseAt,
                  },
                  after.task,
                  after.gate,
                ),
              )
            } catch (cause) {
              failCockpit(String(cause))
            }
            await journey?.after(waiting.id, "approved")
            approvedInCockpit = true
          }
          finalApprovals++
          finalRefusal = reply.ok
            ? null
            : {
                message: body?.error?.message ?? `HTTP ${reply.status}`,
                opened: waiting.gate?.opened,
              }
          log(
            `approved in the Cockpit${remote !== undefined ? " with a pull request" : ""}: HTTP ${reply.status} (final approval ${finalApprovals})${reply.ok ? "" : ` ${await reply.clone().text()}`}`,
          )
          // A gate the build reopens (its papers changed after the approval) is approved again,
          // as the person would; the count shows in the report.
        }
      } catch (cause) {
        if (cockpitFailure !== null) {
          log(cockpitFailure)
          return
        }
        if (journey) {
          cockpitFailure = String(cause)
          running?.kill("SIGTERM")
          return
        }
        log(`Cockpit observation failed: ${String(cause)}`)
        // the server may still be warming up
      }
      await Bun.sleep(3000)
    }
  }
  const approver = setupFailure || terminalMode ? Promise.resolve() : approveFinalInCockpit()
  const accessTimer =
    accessOnly && !setupFailure
      ? setTimeout(
          () => {
            accessState.stop ??= {
              kind: "expiry",
              at: Date.now(),
              capsuleSha256: accessOnly.sha256,
            }
            watching = false
            running?.kill("SIGTERM")
            for (const run of listRuns(state))
              void stopGateRun(state, run.id, api).then(
                (cleanup) => {
                  const tracked = appRuns.find((item) => item.id === run.id)
                  if (tracked) tracked.cleanup = cleanup
                },
                () => {
                  interrupted = true
                },
              )
          },
          Math.max(0, accessOnly.deadline - Date.now()),
        )
      : undefined

  const planningRequest =
    pageRun && factory
      ? `Using QualityLayer with --factory ${factory.id} --app, ${reviewFixture ? "" : taskKind === "bugfix" ? "fix this bug: " : "plan this change: "}${PROBLEM} Use the App for my decisions. Keep everything local. Do not push, publish or merge.`
      : `Using QualityLayer${terminalMode ? " in the terminal" : factoryWords(factory)}, ${taskKind === "bugfix" ? "fix this bug:" : "plan"} ${PROBLEM}${terminalMode ? ". Before settling the behavior, ask me whether empty input should count as 0 lines or 1 empty line, recommending 0 lines." : ""}`
  let result: { ok: boolean; reason: string } = { ok: false, reason: "not run" }
  let authReconciliation = { updated: 0, conflicts: 0, failed: 0 }
  let extraAuthContinuity: ReturnType<typeof extraNativeContinuity> | undefined
  let newTaskAppEntry: import("./app-entry.ts").AppEntryProof | undefined
  try {
    if (setupFailure) throw setupFailure
    if (fixtureCase.bugfixOracle && fixtureDir === undefined) {
      const baseline = lineCountOracle(repo, agentEnv)
      writeFileSync(join(logs, "bugfix-before.json"), JSON.stringify(baseline, null, 2))
      if (!reproducedLineBug(baseline))
        throw new Error("The Bugfix fixture did not reproduce its reported CLI defect")
    }
    if (lock === null) throw new Error("The evaluation Cockpit did not start")
    if (handback) {
      // One turn to look and hand it back, one more for the user's choice among the offers.
      const id = await session("plan-1", planningRequest)
      const first = await task()
      if (first?.stage !== "abandoned" || first.handedBack === undefined)
        await session("plan-2", ANSWER, id)
      const handedBack = [...new Bun.Glob("*.jsonl").scanSync({ cwd: logs })].some((file) =>
        readFileSync(join(logs, file), "utf8").includes("task handback"),
      )
      const created = await task()
      const listed = (await (await api("/api/tasks")).json()) as { tasks: Row[] }
      const dir = created ? join(repo, "docs/plans", created.slug) : null
      const planFile = dir !== null && existsSync(dir) ? join(dir, planDocument) : null
      const preserved =
        created?.stage === "abandoned" &&
        created.handedBack?.words === PROBLEM.trim() &&
        created.handedBack.reason.trim() !== "" &&
        created.handedBack.prompt.trim() !== "" &&
        listed.tasks.length === 1 &&
        planFile !== null &&
        existsSync(planFile)
      result = {
        ok: handedBack && preserved,
        reason:
          handedBack && preserved
            ? "handed back; Plan and prompt preserved"
            : !handedBack
              ? "no handback recorded"
              : "handback did not preserve one closed task, Plan and prompt",
      }
      report = {
        repo,
        state,
        slug: created?.slug ?? "",
        stage: handedBack && preserved ? "handed back" : (created?.stage ?? ""),
      }
      throw new PlanOnly()
    }

    // The planning session, up to the Implement stop. Discuss asks the user one question at a
    // time, so it gets more turns.
    let row: Row | null
    if (newTaskInApp) {
      const { appEntryJourney } = await import("./app-entry.ts")
      const entry = await appEntryJourney({
        native: {
          nativeLoginProblem,
          nativeSetupInput,
          nativeConfiguredStartupInput,
          stopGateRun,
          trustDialogInput,
        },
        agent,
        buildSession: buildSession as "existing" | "fresh",
        problem: PROBLEM,
        taskKind,
        model,
        repo,
        home: state,
        base,
        token: lock.token,
        out: join(logs, "app-entry"),
        deadline: Date.now() + SESSION_MS,
        planReadMs: PLAN_READ_MS,
        api,
        aborted: () => interrupted,
        log,
        permission: appPermission,
        ...(afterShippedModule
          ? {
              afterShipped: async (context: import("./app-entry.ts").AfterShippedContext) => {
                log("App entry postapproval qualification begins")
                const hook = (await import(afterShippedModule)) as {
                  afterShipped(
                    context: import("./app-entry.ts").AfterShippedContext,
                  ): Promise<import("./app-entry.ts").AfterShippedProof>
                }
                return hook.afterShipped(context)
              },
            }
          : {}),
        ...(extraProfile
          ? { permissionMode: extraProfile.permMode }
          : appPermission === "bypass"
            ? { permissionMode: resolvePermission(agent, appPermission).mode?.id }
            : {}),
        ...(agent === "claude-code"
          ? {
              nativeStartup: {
                fixtureRoot: root,
                profileConfig: join(claudeHome, "settings.json"),
              },
            }
          : {}),
      })
      newTaskAppEntry = entry.proof
      row = entry.task
      planningReviewsApproved = entry.proof.approvals.filter(
        (item) => item.target === "plan",
      ).length
      finalApprovals = entry.proof.approvals.filter((item) => item.target === "final").length
      approvedInCockpit = finalApprovals > 0
    } else row = await converse("plan", planningRequest, atImplementStop, 12)
    if (row === null) throw new Error("no task was created")
    log(`after planning: ${row.slug} at ${row.stage}`)

    // The Implement stop: the Plan is approved and the build waits to be started.
    const atStop = approvedPlanHandoff(row)
    if (planOnly) {
      result = {
        ok: atStop,
        reason: `planning ended at ${row.stage}${row.action === "implement" ? " (the Implement stop)" : ""}`,
      }
      report = { repo, state, slug: row.slug, stage: row.stage }
      throw new PlanOnly()
    }

    // The user's move at the Implement stop: a fresh session, the prompt the stop printed, the
    // model it recommends.
    if (atStop) {
      report = { repo, state, slug: row.slug, stage: row.stage }
      const buildTaskId = row.id
      let terminalTraceBytes = 0
      const buildFirst = buildStart({
        // A factory whose build goes on in the planner's session is built there, as its author says.
        resumePlanner: (resumePlanner || (await buildContinues(row.slug))) && !startInApp,
        plannerSession,
        fresh: `Using QualityLayer${terminalMode ? " in the terminal" : ""}, implement the approved plan for task ${row.slug}.${terminalMode ? " In this disposable checkout, you may run the normal workflow commands and their help, make the required local commits, and complete Implement and Verify. Stop for my final Review approval. Do not push, merge or deploy." : ""}`,
      })
      if (buildFirst.resume !== null) log("build: continuing the planner's own conversation")
      row = startInApp
        ? ((await appGateBuild({
            request: appGateRequest(
              agent,
              row.id,
              appPermission,
              `release-${binaryRevision.slice(0, 12)}-${Date.now()}`,
              buildModel,
              executionPolicy,
            ),
            home: state,
            repo,
            continuationProof,
            ...(agent === "claude-code"
              ? {
                  nativeStartup: {
                    fixtureRoot: root,
                    profileConfig: join(claudeHome, "settings.json"),
                  },
                }
              : {}),
            deadline: Date.now() + SESSION_MS,
            api,
            task: () => task(buildTaskId),
            log,
            aborted: () => interrupted,
            assertProfile: () => selectedSet?.assertContinuity(),
            onRun: (run) => {
              appRuns.push(run)
              selectedSet?.assertContinuity()
            },
            onScreen: (screen) =>
              writeFileSync(join(logs, "app-screen.txt"), screen, { mode: 0o600 }),
            onTerminalFrame: (frame) => {
              const cap = 8 * 1024 * 1024
              if (terminalTraceBytes >= cap) return
              const line = `${JSON.stringify(
                { at: new Date().toISOString(), frame },
                (_key, value) =>
                  value instanceof Uint8Array
                    ? { base64: Buffer.from(value).toString("base64") }
                    : value,
              )}\n`
              const bytes = Buffer.byteLength(line)
              appendFileSync(
                join(logs, "app-terminal.jsonl"),
                terminalTraceBytes + bytes > cap ? '{"truncated":true}\n' : line,
                { mode: 0o600 },
              )
              terminalTraceBytes = Math.min(cap, terminalTraceBytes + bytes)
            },
          })) as Row)
        : await converse(
            "build",
            buildFirst.prompt,
            (r) => r.stage === "shipped" || r.stage === "abandoned",
            correction || factory !== null ? 10 : 6,
            buildModel,
            buildFirst.resume,
          )
      log(`after building: ${row?.slug} at ${row?.stage}`)
    }

    // Finish an in-flight fixture decision before judging its durable receipt.
    watching = false
    await approver
    if (cockpitFailure !== null) throw new Error(cockpitFailure)
    const tests = reviewFixture
      ? await sh(["git", "diff", "--exit-code", "HEAD", "--", "src"], repo, env)
      : await referenceTests({ repo, env, agentEnv })
    const bugfixResult =
      fixtureCase.bugfixOracle && fixtureDir === undefined ? lineCountOracle(repo, agentEnv) : null
    if (bugfixResult) {
      writeFileSync(join(logs, "bugfix-after.json"), JSON.stringify(bugfixResult, null, 2))
      smokeChecks.push({
        name: "independent Bugfix CLI behavior",
        ok: bugfixResult.ok,
        detail: JSON.stringify(bugfixResult.cases),
      })
    }
    const shipped = row?.stage === "shipped"
    const terminalPure =
      !terminalMode ||
      (appQuestionAnswers.length === 0 &&
        yourCallAnswers.length === 0 &&
        planningReviewsApproved === 0 &&
        finalApprovals === 0 &&
        planApprovals.length === 0 &&
        readFileSync(desktopWitness, "utf8").trim() === "")
    const terminalDecisions =
      !terminalMode ||
      (terminalReplies.some((reply) => reply.kind === "question") &&
        terminalReplies.some((reply) => reply.kind === "approval" && reply.stage === "plan") &&
        terminalReplies.some((reply) => reply.kind === "approval" && reply.stage === "verify"))
    const provedContinuation =
      continuationProof &&
      row?.stage === "verify" &&
      finalApprovals === 0 &&
      appRuns.some(
        (run) =>
          run.humanReviewReady &&
          run.intent?.state === "complete" &&
          run.continuationNudges === 0 &&
          run.continuations.length > 0,
      )
    // verify-only and autonomous gate modes auto-approve the Plan, so only the final approval is expected.
    const requiredApprovals = askedApprovals(
      factory === null || row === null ? null : await factoryRunOf(row.slug),
      planApprovedByPerson(configPatch) ? [planDocument, "final"] : ["final"],
    )
    apiApprovalsComplete = requiredApprovals.every((target) =>
      apiApprovalReceipts.some((receipt) => receipt.task === row?.id && receipt.target === target),
    )
    const directFixtureApi = !terminalMode && !startInApp && !appApproves
    const approvalPath = terminalMode
      ? "native conversation"
      : directFixtureApi
        ? "fixture App API"
        : "App browser"
    result = {
      ok:
        (continuationProof
          ? provedContinuation
          : shipped &&
            (terminalMode
              ? terminalReplies.some(
                  (reply) => reply.kind === "approval" && reply.stage === "verify",
                )
              : approvedInCockpit)) &&
        tests.code === 0 &&
        bugfixResult?.ok !== false &&
        terminalPure &&
        terminalDecisions &&
        (!directFixtureApi || apiApprovalsComplete),
      reason: `stage ${row?.stage}; final approved via ${approvalPath}: ${terminalMode ? terminalReplies.some((reply) => reply.kind === "approval" && reply.stage === "verify") : approvedInCockpit} (${terminalMode ? terminalReplies.filter((reply) => reply.kind === "approval").length : finalApprovals}×); ${reviewFixture ? "reviewed source unchanged" : "reference tests"}: ${tests.code === 0 ? "pass" : "fail"}${terminalMode ? `; native question and both approvals: ${terminalDecisions ? "covered" : "incomplete"}` : ""}${directFixtureApi ? `; exact API approvals: ${apiApprovalsComplete ? "covered" : "incomplete"}` : ""}${continuationProof ? `; continuation proof: ${provedContinuation ? "pass" : "not established"}` : ""}`,
    }
    if (bugfixResult)
      result.reason += `; independent Bugfix CLI: ${bugfixResult.ok ? "pass" : "fail"}`
    report = { repo, state, slug: row?.slug ?? "", stage: row?.stage ?? "" }
  } catch (cause) {
    nativeProfilePreflight ??= accessOnlyRefusal(cause, agent, binaryRevision)
    if (!(cause instanceof PlanOnly)) result = { ok: false, reason: (cause as Error).message }
    // A run that failed on the way still reports where its task stood (its stage record, its folder).
    try {
      const last = await task()
      if (last !== null && (!report.slug || last.slug === report.slug))
        report = { repo, state, slug: last.slug, stage: last.stage }
    } catch {
      // the Cockpit is gone: the report keeps what it has
    }
  } finally {
    if (accessTimer !== undefined) clearTimeout(accessTimer)
    watching = false
    await approver
    for (const run of appRuns) {
      try {
        run.cleanup = await stopGateRun(state, run.id, api)
      } catch (cause) {
        result = { ok: false, reason: `${result.reason}; ${String(cause)}` }
      }
    }
    if (selectedSet)
      for (const run of listRuns(state)) {
        try {
          await stopGateRun(state, run.id, api)
        } catch {
          result = {
            ok: false,
            reason: `${result.reason}; selected profile owned App run did not stop`,
          }
        }
      }
    cockpit?.kill()
    if (cockpit) await cockpit.exited
    authReconciliation = reconcileNativeAuth(agentHome)
    result = qualificationAfterAuth(result, authReconciliation, agentHome)
    if (extraProfile) {
      extraAuthContinuity = extraNativeContinuity(agentHome)
      writeFileSync(
        join(logs, "extra-native-auth-continuity.json"),
        JSON.stringify(extraAuthContinuity),
        { mode: 0o600 },
      )
      if (!extraAuthContinuity.unchanged)
        result = {
          ok: false,
          reason: `${result.reason}; extra native auth changed or is unreadable; owned profile retained`,
        }
    }
    if (accessState.stop)
      result = {
        ok: false,
        reason: `${result.reason}; access-only ${accessState.stop.kind} stop; no refresh or fallback was attempted`,
      }
    if (accessState.stop?.kind === "expiry" && nativeProfile?.accessOnly)
      nativeProfilePreflight = {
        ok: false,
        source: "native-profile-preflight",
        code: "expired",
        agent,
        binarySha256: binaryRevision,
        capsuleSha256: nativeProfile.accessOnly.capsuleSha256,
        accountSha256: nativeProfile.accessOnly.accountSha256,
      }
  }

  const events = await sh(
    ["bash", "-c", `cat "${state}"/projects/*/tasks/*/events.ndjson 2>/dev/null`],
    repo,
    env,
  )
  writeFileSync(join(logs, "events.ndjson"), events.out)
  const endedAt = Date.now()

  // The selected fixture's oracles: its exact files, every step entered in
  // order, and when each began (from the task's own events; the stage table is their one writer).
  const slug = report.slug ?? ""
  const finalStage = report.stage ?? ""
  const taskFolder = join(repo, "docs", "plans", slug)
  const isFixtureTask = isTask(slug)
  const taskEvents: TaskEventRow[] = []
  for (const path of slug
    ? new Bun.Glob(`projects/*/tasks/${slug}/events.ndjson`).scanSync({ cwd: state })
    : []) {
    for (const line of readFileSync(join(state, path), "utf8").split("\n")) {
      try {
        if (line.trim() !== "") taskEvents.push(JSON.parse(line) as TaskEventRow)
      } catch {
        // a torn last line of an events file
      }
    }
  }
  const factoryTask = slug ? await loadTask(approvalCtx, fixtureProject, slug) : null
  const factoryRun = factoryTask === null ? null : await pinnedRunOf(approvalCtx, factoryTask)
  const pages = journey?.pages ?? []
  const pageFailures = journey?.problems(factoryRun) ?? []
  if (reviewFixture && factoryRun?.status === "completed") {
    const draft = factoryRun.attempts.findLast((a) => a.stageId === "findings")?.output ?? ""
    const branch = await sh(["git", "show", "shipping-rate:src/shipping.ts"], repo, env)
    const ok = branch.code === 0 && branch.out === proposedShipping && reviewFoundBoundary(draft)
    smokeChecks.push({
      name: "Free shipping at exactly 5000 cents, drafted on src/shipping.ts line 4",
      ok,
      detail: draft,
    })
    if (!ok)
      pageFailures.push("The review did not identify the shipping boundary on the unchanged branch")
  }
  if (fixture === "migration" && factoryRun?.status === "completed") {
    const dryRun = factoryRun.attempts
      .findLast((a) => a.stageId === "dry-run")
      ?.checkRecords?.find((r) => r.stepId === "dry-run")
    const ok = dryRun?.outcome === "passed"
    smokeChecks.push({
      name: "Apply, roll back and reapply on SQLite",
      ok,
      detail: dryRun?.summary ?? "Missing dry run",
    })
    if (!ok) pageFailures.push("The migration lacks a successful dry run")
  }
  if (pageFailures.length)
    result = { ok: false, reason: `${result.reason}; ${pageFailures.join("; ")}` }
  const verdict = taskVerdict({
    ownStages: factory !== null,
    reviewFixture,
    stage: finalStage,
    entries:
      slug && existsSync(taskFolder)
        ? readdirSync(taskFolder, { withFileTypes: true }).map((e) => ({
            name: e.name,
            dir: e.isDirectory(),
            recordedOutput: e.isFile() && recordedOutput(factoryRun, join(taskFolder, e.name)),
          }))
        : [],
    events: taskEvents,
  })
  // A task that reached the Implement stop or shipped must match its selected fixture; a handed-back or
  // abandoned one is recorded, never failed for the steps it did not reach.
  const reachedEnd = ["implement", "shipped"].includes(finalStage)
  if (result.ok && reachedEnd && !isFixtureTask)
    result = {
      ok: false,
      reason: `${result.reason}; expected a task of the three steps, but its Plan file does not record layout: three`,
    }
  else if (result.ok && reachedEnd && verdict.problems.length > 0)
    result = { ok: false, reason: `${result.reason}; ${verdict.problems.join("; ")}` }
  if (result.ok && factory !== null && finalStage === "shipped") {
    const problems = factoryProblems(factory, factoryRun)
    if (problems.length > 0)
      result = { ok: false, reason: `${result.reason}; ${problems.join("; ")}` }
  }
  // How the build went, not only where it ended: ticks as it went, and a final review with files.
  const progress = buildProgressProblems({
    sessionLogs: [...new Bun.Glob("*.jsonl").scanSync(logs)].map((name) =>
      readFileSync(join(logs, name), "utf8"),
    ),
    finalReviewFiles: finalStage === "shipped" ? finalReviewFiles : null,
  })
  if (result.ok && reachedEnd && progress.length > 0)
    result = { ok: false, reason: `${result.reason}; ${progress.join("; ")}` }
  const plannerEarlyEnds = sessionEnds.filter(
    (end) => plannerStopProblem({ stage: end.stage }) !== null,
  )
  const stagesSummary = Object.entries(verdict.stages.stageMinutes)
    .map(([stage, minutes]) => `${stage} ${minutes}`)
    .join(" · ")
  writeFileSync(
    join(logs, "stages.json"),
    `${JSON.stringify({ ...verdict.stages, sessions, sessionEnds }, null, 2)}\n`,
  )
  // What the run cost, from the sessions' own transcripts (prices from core/cost).
  const appTranscripts =
    agent === "codex"
      ? join(codexHome, "sessions")
      : agent === "pi"
        ? join(agentEnv.PI_CODING_AGENT_DIR ?? join(root, "home", ".pi", "agent"), "sessions")
        : agent === "opencode"
          ? join(root, "opencode-transcripts-unavailable")
          : join(claudeHome, "projects")
  const appTranscriptFiles =
    startInApp && existsSync(appTranscripts)
      ? [...new Bun.Glob("**/*.jsonl").scanSync(appTranscripts)].length
      : 0
  const spent = summarize(collect([], logs))
  const cost = {
    usd: spent.total.calls === 0 ? null : spent.usd,
    usageAvailable: spent.total.calls > 0,
    tokens: spent.total.tokens,
    calls: spent.total.calls,
    helperCalls: spent.helpers.calls,
    ...(startInApp ? { appTranscriptFiles } : {}),
  }
  if (selectedSet) {
    try {
      const nativeChild = running as ReturnType<typeof spawn> | null
      const processesStopped =
        (!nativeChild || nativeChild.exitCode !== null || nativeChild.signalCode !== null) &&
        listRuns(state).every(
          (run) => run.cleanup?.complete || (!run.lead && !readHost(state, run.id)),
        )
      if (!processesStopped)
        result = { ok: false, reason: `${result.reason}; selected native processes remain active` }
      selectedContinuity = selectedSet.finish(keep, { qualified: result.ok, processesStopped })
    } catch {
      result = {
        ok: false,
        reason: `${result.reason}; selected native profile continuity failed; owned profiles retained`,
      }
    }
  }
  log(
    `${result.ok ? "PASS" : "FAIL"} in ${Math.round((Date.now() - started) / 60_000)} min — ${result.reason}`,
  )
  log(
    `cost: ${cost.usd === null ? "price unknown" : `$${cost.usd.toFixed(2)}`} (estimated, list price) · ${spent.total.calls} calls, ${spent.helpers.calls} by helpers`,
  )
  if (stagesSummary !== "") log(`minutes per step: ${stagesSummary}`)
  if (verdict.taskFiles !== null)
    log(
      `task files: ${verdict.taskFiles}${verdict.taskFilesProblems.length > 0 ? ` (${verdict.taskFilesProblems.join("; ")})` : ""}`,
    )
  if (plannerEarlyEnds.length > 0)
    log(
      `the planner ended its turn before the person decided the Plan: ${plannerEarlyEnds.map((e) => `${e.session} at ${e.stage}`).join(", ")}`,
    )
  if (!disposable) log(`logs: ${logs}`)
  if (location) log(`report: ${location.file}`)
  const reportPath = location?.file
  if (reportPath !== undefined) {
    const committedReadme = mixedOwnership
      ? await sh(["git", "show", "HEAD:README.md"], repo, env)
      : null
    const mixedOwnershipPreserved =
      mixedOwnership &&
      readFileSync(join(repo, "README.md"), "utf8").includes(unrelatedNote) &&
      committedReadme?.code === 0 &&
      !committedReadme.out.includes(unrelatedNote)
    writeFileSync(
      reportPath,
      `${JSON.stringify(
        {
          ...result,
          ...(disposable ? { slug: report.slug, stage: report.stage } : { ...report, logs }),
          agent,
          startInApp,
          continuationProof,
          ...(newTaskInApp ? { newTaskInApp, buildSession, newTaskAppEntry } : {}),
          appPermission: startInApp ? appPermission : null,
          appRuns,
          ...(selectedSet ? { selectedReviewer: selectedSet.reviewer, selectedContinuity } : {}),
          binaryRevision,
          nativeProfile,
          executionPolicy,
          leadModel: model,
          ...(nativeScanners ? { nativeScanners } : {}),
          ...(extraProfile
            ? { extraNativeProfile: extraProfile.evidence, extraAuthContinuity }
            : {}),
          ...(accessOnly ? { accessOnlyStop: accessState.stop } : {}),
          workflowPreflight,
          ...(nativeProfilePreflight ? { nativeProfilePreflight } : {}),
          authReconciliation,
          interview,
          terminalMode,
          taskKind,
          terminalReplies,
          ...(terminalMode
            ? {
                terminalActorAppWrites:
                  appQuestionAnswers.length +
                  yourCallAnswers.length +
                  planApprovals.length +
                  finalApprovals,
                terminalDesktopAttempts: readFileSync(desktopWitness, "utf8")
                  .trim()
                  .split("\n")
                  .filter(Boolean),
              }
            : {}),
          appQuestionAnswers,
          approvalMode: terminalMode
            ? "native-conversation"
            : startInApp || appApproves
              ? "browser"
              : "fixture-api",
          apiApprovalReceipts,
          apiApprovalsComplete,
          planningReviewsApproved,
          staleApprovalRejected,
          correctionRequested,
          mixedOwnershipPreserved,
          smokeChecks,
          cost,
          // The three steps: the folder oracle, when each step began and how long it took, and
          // what the person's side of the Plan's gate did.
          taskFiles: verdict.taskFiles,
          taskFilesProblems: verdict.taskFilesProblems,
          startedAt: new Date(started).toISOString(),
          endedAt: new Date(endedAt).toISOString(),
          minutes: Math.round((endedAt - started) / 6000) / 10,
          factory: factoryRun === null ? null : factoryWalk(factoryRun),
          stageDecisions,
          fixture,
          requestedFactory: askedFactory,
          request: planningRequest,
          ...(pageRun
            ? { judgeObserver: "PATH and private installed launcher", appPort: lock?.port }
            : {}),
          sendBack: journey?.trip ?? null,
          pageCosts: await pageCosts(approvalCtx, root, agent, pages),
          pages,
          stageTimes: verdict.stages.stageTimes,
          stageMinutes: verdict.stages.stageMinutes,
          stageVisits: verdict.stages.stageVisits,
          stagesInOrder: verdict.stages.inOrder,
          stagesMissing: verdict.stages.missing,
          milestones: verdict.stages.milestones,
          planReadSeconds: PLAN_READ_MS / 1000,
          yourCallAnswers,
          planApprovals,
          approveLocks: locks.list(),
          plannerEndedEarly: plannerEarlyEnds,
          sessionEnds,
          sessions,
        },
        null,
        2,
      )}\n`,
    )
  }
  if (!disposable && !keep && result.ok && !authReconciliation.conflicts) {
    // Keep the passing run's evidence before removing its temporary root.
    keepRun(root, { binary: runBinary, state, repo })
    rmSync(root, { recursive: true, force: true })
  }
  process.exit(result.ok ? 0 : 1)
}

if (import.meta.main) await main()
