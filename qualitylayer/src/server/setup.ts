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
import type { Hub } from "./watch.ts"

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

/**
 * Why Setup cannot finish, in the person's words: what happened, what to do (`code` in backticks), and
 * the installer's own words for Details.
 */
export type SetupProblem = { title: string; move: string; detail: string }

const KEPT = "Your projects and settings are kept."

/** The refusals whose words never vary, tried in this order. */
const FIXED_PROBLEMS: readonly (readonly [RegExp, Omit<SetupProblem, "detail">])[] = [
  [
    /^Refusing changes: .+ configuration resolves outside isolated HOME/,
    {
      title: "An agent keeps its settings outside your home folder",
      move: "QualityLayer only changes files inside `~`. Move that agent’s settings folder inside it, then check again.",
    },
  ],
  [
    /^Cannot verify native configuration/,
    {
      title: "QualityLayer couldn’t check where your agents keep their settings",
      move: "Make sure `HOME` is your home folder, then check again.",
    },
  ],
  [
    /^no usable HOME$/,
    {
      title: "QualityLayer can’t find your home folder",
      move: "Set `HOME` to your home folder, then open QualityLayer again.",
    },
  ],
  [
    /installation manifest|the manifest is unsafe/,
    {
      title: "QualityLayer’s install record can’t be used",
      move: "Setup left it as it is. Copy the details below and send them to support.",
    },
  ],
  [
    /holds no QualityLayer App/,
    {
      title: "The QualityLayer App looks incomplete",
      move: "Download it again from qualitylayer.dev, then open it.",
    },
  ],
  [
    /^Setup runs from the QualityLayer App/,
    {
      title: "Setup has to run from the QualityLayer App",
      move: "Open the QualityLayer App, then try again.",
    },
  ],
  [
    /QualityLayer installation|qualitylayer-install\.lock/,
    {
      title: "Another QualityLayer setup is still running",
      move: "Wait for it to finish, then try again.",
    },
  ],
]

/** One known install refusal or failure, said in plain words. */
function knownProblem(ctx: Ctx, raw: string): Omit<SetupProblem, "detail"> | null {
  const outside = /^(?:path is outside HOME|cannot verify path inside HOME): (.+)$/.exec(raw)
  if (outside) {
    const set = ctx.env.get("QUALITYLAYER_HOME")
    return {
      title: "QualityLayer can’t be installed in this folder",
      move:
        set !== undefined && set !== ""
          ? `It has to be inside your home folder, and \`QUALITYLAYER_HOME\` points to \`${set}\`. Unset it or point it inside \`~\`, then check again.`
          : `It has to be inside your home folder, and \`${outside[1]}\` is outside it. Move it inside \`~\`, then check again.`,
    }
  }
  const variable = /^Refusing changes: (\w+) is outside isolated HOME/.exec(raw)
  if (variable)
    return {
      title: "QualityLayer can’t be installed with this setting",
      move: `\`${variable[1]}\` points outside your home folder. Unset it or point it inside \`~\`, then check again.`,
    }
  const fixed = FIXED_PROBLEMS.find(([pattern]) => pattern.test(raw))
  if (fixed) return fixed[1]
  const denied = /^(?:EACCES|EPERM): [^,]+, \w+ '(.+)'/.exec(raw)?.[1]
  if (denied !== undefined) {
    const home = ctx.env.get("HOME") ?? ""
    const path =
      home !== "" && denied.startsWith(`${home}/`) ? `~${denied.slice(home.length)}` : denied
    return {
      title: "QualityLayer can’t change a folder",
      move: `You don’t have permission to change \`${path}\` or the folder it’s in. Give your user write access to it, then try again.`,
    }
  }
  return downloadProblem(raw)
}

/**
 * A download that arrived damaged (its checksum, signature or size is wrong) says so: the connection is
 * not the cause, so it is never told to check it. Only a network failure asks for that.
 */
function downloadProblem(raw: string): Omit<SetupProblem, "detail"> | null {
  if (
    /checksum|SHA-?256\w* (?:differs|mismatch)|not signed by QualityLayer|failed integrity|byte budget/i.test(
      raw,
    )
  )
    return {
      title: "Setup couldn’t finish: a download was damaged",
      move: `${KEPT} Nothing from it was installed. Try again to download it fresh.`,
    }
  if (/timed out|time budget|ETIMEDOUT/i.test(raw))
    return {
      title: "Setup couldn’t finish: a download timed out",
      move: `${KEPT} Check your connection, then try again.`,
    }
  if (/fetch failed|ECONN\w*|ENOTFOUND|EAI_AGAIN|network|unable to connect|cannot reach/i.test(raw))
    return {
      title: "Setup couldn’t finish: a download failed",
      move: `${KEPT} Check your connection, then try again.`,
    }
  if (/download/i.test(raw) && /HTTP \d{3}/.test(raw))
    return {
      title: "Setup couldn’t finish: a download wasn’t available",
      move: `${KEPT} Try again in a few minutes; if it stops here again, copy the details below for support.`,
    }
  return null
}

/** Any install refusal or failure in plain words, with the raw text kept for Details. */
export function plainSetupProblem(ctx: Ctx, raw: string): SetupProblem {
  return {
    ...(knownProblem(ctx, raw) ?? {
      title: "Setup couldn’t finish",
      move: `${KEPT} Try again; if it stops here again, copy the details below for support.`,
    }),
    detail: raw,
  }
}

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
  const installed = kind === "app" && pointer
  const cliOnly = appFolder === null && program !== null && kind !== "app"
  // Caught when the page opens, not after a click: only an install still to run can be refused.
  const blocked =
    installed || (appFolder === null && !cliOnly)
      ? null
      : await part("install home", () => installHomeProblem(ctx), null)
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
