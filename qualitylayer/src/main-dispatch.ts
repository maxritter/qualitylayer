import { artifactSubUsage, artifactWorkflowTask } from "./cli/commands/artifact.ts"
import { buildSubUsage } from "./cli/commands/build.ts"
import { componentSubUsage } from "./cli/commands/component.ts"
import { factorySubUsage } from "./cli/commands/factory.ts"
import { hookCmd } from "./cli/commands/hook.ts"
import { guideText } from "./cli/commands/lookup.ts"
import { memoryMcpCmd } from "./cli/commands/memory-mcp.ts"
import { nativeHelperCmd } from "./cli/commands/native-helper.ts"
import { qualitySubUsage } from "./cli/commands/quality.ts"
import { sessionsSubUsage } from "./cli/commands/sessions.ts"
import { extractTaskFlag, withTask } from "./cli/commands/shared.ts"
import { statuslineCmd } from "./cli/commands/statusline.ts"
import { verifySubUsage } from "./cli/commands/verify.ts"
import { installView } from "./cli/install-view.ts"
import { emit } from "./cli/output.ts"
import { recordCall } from "./core/live/record.ts"
import { ownValue } from "./core/own-value.ts"
import { refreshCurrent } from "./core/pages/refresh.ts"
import { VERSION } from "./core/version.ts"
import { type Ctx, err, type Result } from "./ctx.ts"
import { withTaskMemory } from "./task-memory.ts"

/** The same command with the environment naming the task, as `--task <slug>` does for any command. */
export function forTask(ctx: Ctx, slug: string): Ctx {
  return withTask(ctx, slug)
}

export function parseInvocation(
  argv: string[],
  baseCtx: Ctx,
  visits: ReadonlySet<string>,
): {
  json: boolean
  ctx: Ctx
  command: string | undefined
  rest: string[]
  badTaskFlag: boolean
} {
  const dash = argv.indexOf("--")
  const beforeDash = dash === -1 ? argv : argv.slice(0, dash)
  const afterDash = dash === -1 ? [] : argv.slice(dash)
  const json = beforeDash.includes("--json")
  const extracted = extractTaskFlag([...beforeDash.filter((arg) => arg !== "--json"), ...afterDash])
  let ctx: Ctx = { ...baseCtx, invocationTask: undefined }
  if (extracted.slug !== undefined) {
    ctx = { ...forTask(ctx, extracted.slug), invocationTask: extracted.slug }
  }
  const [command, ...rest] = extracted.args
  if (ctx.invocationTask !== undefined && command !== undefined && visits.has(command))
    ctx = { ...ctx, visitsTask: true }
  return { json, ctx, command, rest, badTaskFlag: extracted.bad === true }
}

/** Commands that answer their own help. */
const OWN_HELP = new Set(["design", "product", "board"])
/** Commands that take free text, where `-h` is a word. */
const FREE_TEXT = new Set(["next", "find"])

/** Commands whose `<command> <sub> --help` prints that subcommand's own usage. */
const SUB_USAGE: Record<string, (sub: string | undefined) => string | null> = {
  artifact: artifactSubUsage,
  quality: qualitySubUsage,
  factory: factorySubUsage,
  component: componentSubUsage,
  verify: verifySubUsage,
  build: buildSubUsage,
  sessions: sessionsSubUsage,
}

/**
 * `install --help` must never install: help after a command prints its usage and runs nothing.
 */
function asksGeneralHelp(command: string, rest: string[]): boolean {
  if (OWN_HELP.has(command)) return false
  return rest.includes("--help") || (rest.includes("-h") && !FREE_TEXT.has(command))
}

type HelpTexts = {
  startPage: string
  usage: string
  usageOf: (cmd: string) => string
  hasCommand: (cmd: string) => boolean
}

/** `help` is one page for a person, `help all` every command, `help <command>` that command's usage. */
function helpPage(topic: string | undefined, texts: HelpTexts): string {
  if (topic === undefined) return texts.startPage
  return topic === "all" ? texts.usage : texts.usageOf(topic)
}

function handleHelpOrMeta(
  argv: string[],
  command: string | undefined,
  rest: string[],
  json: boolean,
  meta: HelpTexts,
): number | null {
  if (command === undefined || command === "help" || command === "--help") {
    console.log(helpPage(rest[0], meta))
    return command === undefined ? 1 : 0
  }
  if (command === "--version" || command === "version") {
    console.log(VERSION)
    return 0
  }
  // Legacy HTML artifact commands once used `design <new|open|...>`: redirect those subcommands to
  // `artifact`, while letting the structured `design <init|inspect|apply|check|export>` CLI run.
  const LEGACY_ARTIFACT_SUBS = new Set([
    "new",
    "open",
    "list",
    "keep",
    "fold",
    "draft",
    "guide",
    "review",
    "comment",
    "resolve",
    "archive",
    "restore",
    "delete",
    "rename",
    "copy",
    "serve",
  ])
  if (command === "design" && rest[0] !== undefined && LEGACY_ARTIFACT_SUBS.has(rest[0])) {
    const same = argv
      .slice(argv.indexOf("design") + 1)
      .filter((arg) => arg !== "--json")
      .join(" ")
    return emit(
      err({
        code: "bad_args",
        message: `"design" is now "artifact": run qualitylayer artifact${same === "" ? "" : ` ${same}`}`,
      }),
      json,
    )
  }
  if (asksGeneralHelp(command, rest)) {
    // `artifact <sub> --help` and `quality <sub> --help` print that subcommand's own usage.
    const subUsage = ownValue(SUB_USAGE, command)?.(rest[0]) ?? null
    console.log(subUsage === null ? meta.usageOf(command) : `usage:\n  ${subUsage}`)
    return !meta.hasCommand(command) && command !== "statusline" && command !== "guide" ? 1 : 0
  }
  return null
}

const DIRECT_SPECIAL: Record<string, (ctx: Ctx, rest: string[]) => Promise<number> | number> = {
  // Kept for one release for a status line set by hand: prints nothing.
  statusline: () => statuslineCmd(),
  // The agents' prompt hook: plain lines for the agent, and it runs on every message.
  hook: (ctx, rest) => hookCmd(ctx, rest),
  "native-helper": (ctx, rest) => nativeHelperCmd(ctx, rest),
  // The skill's rules as plain text, for a goal the user started by naming QualityLayer.
  guide: () => {
    console.log(guideText())
    return 0
  },
}

/** The commands answered here, before the command table. */
export const SPECIAL_COMMANDS = Object.keys(DIRECT_SPECIAL)

export async function runSpecialCommand(
  ctx: Ctx,
  argv: string[],
  parsed: { command: string | undefined; rest: string[]; json: boolean },
  meta: HelpTexts,
): Promise<number | null> {
  const { command, rest, json } = parsed
  const metaCode = handleHelpOrMeta(argv, command, rest, json, meta)
  if (metaCode !== null) return metaCode
  const direct = ownValue(DIRECT_SPECIAL, command)
  if (direct !== undefined) return direct(ctx, rest)
  // Only JSON-RPC replies go on the memory server's stdout.
  if (command === "memory" && rest[0] === "mcp" && rest.length === 1) return memoryMcpCmd(ctx)
  // A person installing sees the install screen; --json and `update`'s --refresh get the envelope.
  if (command === "install" && !json && !rest.includes("--refresh")) return installView(ctx, rest)
  return null
}

/** `build start` and `build done` are this session's own build; with options, another session's. */
const takesBuild = ([sub, ...options]: string[]): boolean =>
  sub === "done" || (sub === "start" && options.length === 0)

/** Passive reads never stand in for agent activity, including the mod's background PR refresh. */
const PASSIVE = new Map<string, readonly (string | undefined)[]>([
  ["plan", ["export"]],
  ["pr", ["read"]],
  ["ship", ["status"]],
  ["review", ["threads", "candidates", "findings"]],
  ["instructions", ["list", undefined]],
  ["need", ["list"]],
])

/**
 * The person's decisions. Naming another task to decide on does not make it the session's own: words
 * for one task would then count for the other.
 */
const DECIDES = new Map<string, readonly (string | undefined)[]>([
  ["pr", ["hand", "leave", "merged"]],
  ["ship", ["create", "skip"]],
  ["gate", ["decide"]],
])

/** The calls that hand over a step's text. */
function givesStepText(command: string, rest: string[]): boolean {
  if (command === "build") return rest[0] === "start" && takesBuild(rest)
  if (command === "ship") return !["status", "create"].includes(rest[0] ?? "")
  return command === "brief"
}

export async function resolveWorkflowEffects(
  ctx: Ctx,
  command: string,
  rest: string[],
): Promise<{ ctx: Ctx; workflowEffects: boolean }> {
  // `comments list` is no such read: it is the agent's first step on requested changes.
  if (command !== "artifact") {
    // A build in a session of its own is not this session's work.
    const passive =
      command === "build" ? !takesBuild(rest) : PASSIVE.get(command)?.includes(rest[0]) === true
    const visits = DECIDES.get(command)?.includes(rest[0]) && ctx.env.get("QUALITYLAYER_TASK")
    return { ctx: visits ? { ...ctx, visitsTask: true } : ctx, workflowEffects: !passive }
  }
  const task = await artifactWorkflowTask(ctx, rest)
  return {
    ctx: task !== null ? forTask(ctx, task.slug) : ctx,
    workflowEffects: task !== null,
  }
}

export async function applyPostCommandEffects(
  ctx: Ctx,
  command: string,
  rest: string[],
  initial: Result<unknown>,
  options: {
    workflowEffects: boolean
    keepsAlive: ReadonlySet<string>
    signsOfLife: ReadonlySet<string>
    refreshes: ReadonlySet<string>
    withSetNeeds: (ctx: Ctx, result: Result<unknown>) => Promise<Result<unknown>>
  },
): Promise<Result<unknown>> {
  let result = initial
  // A step's text comes with the lessons the project kept for it.
  if (givesStepText(command, rest)) result = await withTaskMemory(ctx, result)
  // Every workflow call is a sign of life for the live status, and a refusal is counted there.
  if (
    options.workflowEffects &&
    (options.keepsAlive.has(command) || options.signsOfLife.has(command))
  ) {
    await recordCall(ctx, command, rest, result)
    // A need the person set in the App reaches the agent with its next call.
    if (command !== "need") result = await options.withSetNeeds(ctx, result)
  }
  // A task with one document per step: what the command changed shows in its documents. A refused
  // command changed nothing, and writes nothing there: the next hand edit meets the text as it was.
  if (options.workflowEffects && options.refreshes.has(command) && result.ok)
    await refreshCurrent(ctx)
  return result
}
