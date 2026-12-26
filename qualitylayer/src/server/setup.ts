// What the App's first start shows and does without a terminal: the licence, the command line for
// agents, and Claude Code and Codex found even without a shell's PATH. The routes sit before the
// licence gate, because the licence step is part of setup; the key is still required.

import { dirname, join } from "node:path"
import { activate, status, uncheckedMessage, verify } from "#licence"
import { type SetupSize, setupSize } from "../core/code-quality/setup-size.ts"
import { readConfig } from "../core/config.ts"
import { type FoundAgent, findAgents } from "../core/install/agents-found.ts"
import { install } from "../core/install/install.ts"
import { canonical, validateInstallHome } from "../core/install/install-common.ts"
import { readManifest, userHome } from "../core/install/manifest.ts"
import { detectAgents } from "../core/install/skills.ts"
import { agentEntry, appInstall, appPointer, installKind } from "../core/install/where.ts"
import type { LicenceStatus } from "../core/licensing-client/contract.ts"
import { BUY_URL, PORTAL_URL } from "../core/licensing-client/links.ts"
import { type Ctx, err, type HarnessError, ok, type Result } from "../ctx.ts"
import { crashLine } from "./crash.ts"
import { plainSetupProblem, type SetupProblem } from "./setup-problems.ts"
import type { Hub } from "./watch.ts"

export { plainSetupProblem, type SetupProblem } from "./setup-problems.ts"

/**
 * The three parts of an install the setup page shows, in the order they run. The person never sees a
 * step's own words (tool names, versions, the binary): only these.
 */
export type SetupMilestone = "checks" | "cli" | "agents"

/** What the setup page tells its viewer while an install runs: each step as it starts, then the end. */
export type SetupEvent =
  | { type: "hello" }
  | { type: "step"; step: string; milestone: SetupMilestone }
  | { type: "done" }
  | { type: "failed"; message: string }

/** The install's steps (core/install/install.ts) after its security checks, up to the agents. */
const COMMAND_LINE_STEPS = new Set([
  "Placing the binary",
  "Adding the skills",
  "Registering the memory tools",
  "Preparing lesson search",
  "Checking your licence",
])

/** The milestone an install step belongs to; project memory and the scanners come first. */
export const setupMilestone = (step: string): SetupMilestone =>
  step === "Setting up your agents" ? "agents" : COMMAND_LINE_STEPS.has(step) ? "cli" : "checks"

/** The refusal Setup answers with: the plain words as its message, the move and raw text beside them. */
function refused(ctx: Ctx, error: HarnessError): Result<never> {
  const problem = plainSetupProblem(ctx, error.message)
  const said = { ...error, message: problem.title, move: problem.move, detail: problem.detail }
  return { ok: false, error: said }
}

/** Why an install could not start here, known before anyone clicks: null when it can. */
function installHomeProblem(ctx: Ctx): SetupProblem | null {
  const home = validateInstallHome(canonical(ctx))
  return home.ok ? null : plainSetupProblem(ctx, home.error.message)
}

export type SetupFinishResult = { codexHooks: "ready" | "pending" | "unchanged" }

export type SetupState = {
  licence: LicenceStatus
  /** Each agent, with whether its settings folder exists (an agent that never ran has none to set up). */
  agents: (FoundAgent & { ready: boolean })[]
  /**
   * The App this command line belongs to (null: not an App's own CLI), and whether it is installed.
   * `cliOnly`: there is no App folder, and Setup can still finish by installing the command line alone.
   * `placed`: that command line is already installed, so a first task needs no install before it.
   */
  app: { folder: string | null; installed: boolean; cliOnly?: true; placed?: true }
  /** The agent search threw: the agents are not known, so they never block opening the App. */
  agentsUnread?: boolean
  /** Where agents call QualityLayer once it is set up. */
  entry: string
  /** The install cannot run here (QualityLayer's folder outside the home folder): why, and the move. */
  blocked?: SetupProblem
  /** A Pilot Shell install sits beside this one: its licence and memory can come along. */
  pilotShell?: true
  /** Nobody chose yet whether agents run without permission prompts: Setup asks once. */
  asksPermissions?: true
  /** What finishing Setup downloads and keeps on disk; absent when nothing is left to fetch. */
  download?: SetupSize
}

/** The licence when its check threw: still to be checked, so the page takes a key. */
const UNCHECKED: LicenceStatus = {
  state: "validation_required",
  tier: null,
  email: "",
  expires: null,
  daysLeft: null,
  key: null,
  renews: null,
  portal: PORTAL_URL,
  buy: BUY_URL,
}

/** Whether the App is installed here, and which install Setup could still run: the App's or the CLI's alone. */
function installStanding(at: {
  kind: Awaited<ReturnType<typeof installKind>>
  pointer: boolean
  appFolder: string | null
  program: string | null
}) {
  const installed = at.kind === "app" && at.pointer
  const cliOnly = at.appFolder === null && at.program !== null && at.kind !== "app"
  return { installed, cliOnly, installable: !installed && (at.appFolder !== null || cliOnly) }
}

export async function setupState(
  ctx: Ctx,
  appFolder: string | null,
  program: string | null = runningProgram(),
): Promise<SetupState> {
  // One part that throws (a Windows path, an agent that will not start) never takes the page with
  // it: the licence step must always show, so a bought key can always be entered.
  const part = async <T>(what: string, read: () => T | Promise<T>, fallback: T): Promise<T> => {
    try {
      return await read()
    } catch (cause) {
      const error = cause instanceof Error ? cause : new Error(String(cause))
      error.message = `${what}: ${error.message}`
      crashLine(ctx.home, "setup", error)
      return fallback
    }
  }
  const home = userHome(ctx)
  const ready = await part(
    "agents ready",
    () => new Set(home.ok ? detectAgents(ctx.env, home.home).map((t) => t.agent) : []),
    new Set<string>(),
  )
  const [licence, agents, kind, pointer, pilot, asks, record] = await Promise.all([
    part("licence", () => status(ctx), UNCHECKED),
    part("agents", () => findAgents(ctx), null),
    part("install", () => installKind(ctx), "standalone" as const),
    part("app pointer", () => ctx.fs.exists(appPointer(ctx)), false),
    // Next to the state folder, as the v11 licence is read: a test's own home never sees a real one.
    part("pilot shell", () => ctx.fs.exists(join(dirname(ctx.home), ".pilot")), false),
    part("permission choice", async () => !(await readConfig(ctx)).permChosen, false),
    part("install record", () => readManifest(ctx), null),
  ])
  const { installed, cliOnly, installable } = installStanding({ kind, pointer, appFolder, program })
  // Caught when the page opens, not after a click: only an install still to run can be refused.
  const blocked = installable
    ? await part("install home", () => installHomeProblem(ctx), null)
    : null
  const download = installed ? null : await part("download size", () => setupSize(ctx), null)
  return {
    licence,
    agents: (agents ?? []).map((found) => ({ ...found, ready: ready.has(found.agent) })),
    // The search for agents failed: Setup never holds the App shut on a search that could not run.
    ...(agents === null ? { agentsUnread: true } : {}),
    // The manifest alone is not the install: without the pointer the launcher (and so every hook
    // and the mod) cannot find the App, and the install step writes it again.
    app: {
      folder: appFolder,
      installed,
      ...(cliOnly ? { cliOnly: true as const } : {}),
      ...(record === null ? {} : { placed: true as const }),
    },
    entry: agentEntry(ctx),
    ...(blocked === null ? {} : { blocked }),
    ...(pilot ? { pilotShell: true as const } : {}),
    ...(asks ? { asksPermissions: true as const } : {}),
    ...(download === null ? {} : { download }),
  }
}

/** The compiled program this server runs from; null when it runs from source (a script runner is never installed). */
function runningProgram(): string | null {
  const script = process.argv[1] ?? ""
  return script.endsWith(".ts") || script.endsWith(".js") ? null : process.execPath
}

/**
 * Whether a server with no App folder can finish Setup itself: it runs from a compiled command line
 * (a machine installed with the CLI alone), and no App install is on record that it cannot reach.
 */
async function cliOnlySource(ctx: Ctx, source: string | null): Promise<string | null> {
  return source !== null && (await installKind(ctx)) !== "app" ? source : null
}

/**
 * Put the command line, skills, prompt hooks and mod in place, telling `events` each step. With an App
 * folder that is the App's install; a server with none (the CLI alone, as on a machine reached over ssh)
 * installs its own command line, which is the same install without the App.
 */
export async function runSetup(
  ctx: Ctx,
  appFolder: string | null,
  events: Hub<SetupEvent>,
  program: string | null = runningProgram(),
): Promise<Result<SetupFinishResult>> {
  const source = appFolder === null ? await cliOnlySource(ctx, program) : process.execPath
  if (source === null) {
    return refused(ctx, {
      code: "bad_args",
      message: "Setup runs from the QualityLayer App's own command line; this one is not the App's",
    })
  }
  const installed = await install(ctx, {
    source,
    // The licence is its own step: install does not start a trial. The Setup page starts it once,
    // through the licence route, when it finds none.
    refresh: true,
    ...(appFolder === null ? {} : { app: appInstall(ctx, appFolder) }),
    progress: (step) => events.publish({ type: "step", step, milestone: setupMilestone(step) }),
  })
  if (!installed.ok) {
    const answer = refused(ctx, installed.error)
    events.publish({ type: "failed", message: answer.ok ? "" : answer.error.message })
    return answer
  }
  events.publish({ type: "done" })
  return ok({ codexHooks: installed.data.codexHooks ?? "unchanged" })
}

/** The licence server out of reach, as the person reads it; the inner error stays in the log. */
export const OFFLINE_LICENCE =
  "Can’t reach qualitylayer.dev. Check your connection, then try again."

const offline = (message: string): boolean =>
  /Cannot reach the licence server|a trial could not be started|Network error|ECONNREFUSED|ENOTFOUND|fetch failed|Unable to connect/i.test(
    message,
  )

/** A key goes through the same activation as `qualitylayer licence activate`; no key starts the trial. */
export async function setupLicence(
  ctx: Ctx,
  key: string,
): Promise<Result<{ licence: LicenceStatus }>> {
  // The person asked: qualitylayer.dev is asked at once, whatever failed a moment ago.
  const failed = (cause: unknown) => crashLine(ctx.home, "licence", cause)
  let taken: Result<unknown> & { inApp?: string }
  try {
    taken =
      key.trim() === ""
        ? await verify(ctx, { onFailure: failed, now: true })
        : await activate(ctx, key)
  } catch (cause) {
    // Activation writes the same files the check reads: one it cannot change gets the same answer.
    failed(cause)
    return err({ code: "licence_unchecked", message: uncheckedMessage(ctx, cause) })
  }
  if (taken.ok) return ok({ licence: await status(ctx) })
  if (taken.inApp !== undefined) return err({ code: "bad_args", message: taken.inApp })
  if (!offline(taken.error.message)) return taken
  failed(new Error(taken.error.message))
  return err({ code: "bad_args", message: OFFLINE_LICENCE })
}
