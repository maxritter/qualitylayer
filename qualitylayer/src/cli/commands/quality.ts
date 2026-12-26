import { detectAgent } from "../../core/agents/detect.ts"
import { nearestAgentProcess } from "../../core/agents/detect-process.ts"
import {
  acknowledgeQuality,
  type checkProjectQuality,
  pruneQualityProjects,
  QualityStoreFullError,
  qualityProject,
  qualityStatus,
  setQualityEnabled,
} from "../../core/code-quality/project.ts"
import { SCANNERS } from "../../core/code-quality/scanners/registry.ts"
import type { scanChanges } from "../../core/code-quality/scanners/scan.ts"
import { ensureScanners } from "../../core/code-quality/scanners/setup.ts"
import { ensureQualityTool } from "../../core/code-quality/setup.ts"
import { lastSetup, logSetup, setupToolLine } from "../../core/code-quality/setup-log.ts"
import { recordQualityToolSetup, recordScannerSetups } from "../../core/install/install.ts"
import { ownValue } from "../../core/own-value.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { checkModeCommand, qualityCheckUsage } from "./quality-check.ts"
import { changedFiles, scanCommand } from "./quality-scan.ts"

export { qualityCheckUsage }

export const qualityScanUsage =
  "qualitylayer quality scan [paths... | --since <rev>] [--secrets] [--dependencies] [--workflows] [--code] [--local] [--json]"

const ACKNOWLEDGE_USAGE =
  'qualitylayer quality acknowledge <finding-id> --false-positive --reason "<how Qlty misreads the code>" [--json]'

const USAGE = `usage: qualitylayer quality setup | status | on | off [--json]
${qualityCheckUsage}
${qualityScanUsage}
qualitylayer quality metrics | lint [paths... | --since <rev>] [--all] [--json]
${ACKNOWLEDGE_USAGE}
qualitylayer quality prune [--keep <n>] [--json]
Checks use the working files unless paths, --since <rev>, or --all are given. Existing project lint/test commands remain required.`

export function qualitySubUsage(sub: string | undefined): string | null {
  if (!sub) return null
  return ownValue(SUBCOMMAND_HELP, sub)?.replace(/^usage:\s*/, "") ?? null
}

const SUBCOMMAND_HELP: Readonly<Record<string, string>> = {
  check: `usage: ${qualityCheckUsage}\nRun built-in Qlty structure (or --duplication) checks on uncommitted files, explicit paths, --since <rev>, or --all. --ratchet counts the whole repository per rule against .qualitylayer/quality-baseline.json and fails when a rule grew; --update creates the baseline or lowers it.`,
  scan: `usage: ${qualityScanUsage}\nRun local security scans (secrets, dependencies, workflows, code) on uncommitted files, explicit paths, or --since <rev>.`,
  metrics:
    "usage: qualitylayer quality metrics [paths... | --since <rev>] [--all] [--json]\nPrint Qlty code-health metrics for the selected files.",
  lint: "usage: qualitylayer quality lint [paths... | --since <rev>] [--all] [--json]\nRun Qlty plugins enabled in .qlty/qlty.toml.",
  acknowledge: `usage: ${ACKNOWLEDGE_USAGE}\nRecord that Qlty misreads a built-in structure or duplication finding from \`quality check --json\`; the reason is bound to the finding. Debt is fixed, not acknowledged. Only a person keeps new debt, in their own terminal: --accept-debt instead of --false-positive.`,
  prune:
    "usage: qualitylayer quality prune [--keep <n>] [--json]\nPrune older cached project quality stores, keeping the most recent <n>.",
  setup:
    "usage: qualitylayer quality setup [--json]\nInstall or verify the managed Qlty and security scanner binaries.",
  status:
    "usage: qualitylayer quality status [--json]\nShow Qlty and security scanner installation and project status.",
  on: "usage: qualitylayer quality on [--json]\nEnable automatic and manual code-health checks for this repository.",
  off: "usage: qualitylayer quality off [--json]\nDisable automatic and manual code-health checks for this repository.",
}

export type QualityCommandDependencies = {
  scanChanges?: typeof scanChanges
  setup?: typeof ensureQualityTool
  recordSetup?: typeof recordQualityToolSetup
  scanners?: typeof ensureScanners
  recordScanners?: typeof recordScannerSetups
  scan?: typeof checkProjectQuality
  /** Whether a person runs this command: a terminal, and no agent in the environment or above. */
  person?: (ctx: Ctx) => boolean
}

function runByPerson(ctx: Ctx): boolean {
  const terminal = process.stdin.isTTY === true && process.stdout.isTTY === true
  return (
    terminal && detectAgent(ctx.env, () => null) === "unknown" && nearestAgentProcess() === null
  )
}

/**
 * `quality setup`: Qlty and each security scanner are installed independently, so one that fails
 * (a download, an antivirus holding a file) never keeps the others away. The command succeeds only
 * when Qlty and every scanner with a build here are ready and recorded; otherwise its message names
 * each tool's result. A scanner with no build here leaves only its scan not checked.
 */
async function setupCommand(
  ctx: Ctx,
  dependencies: QualityCommandDependencies,
): Promise<Result<unknown>> {
  const setup = await (dependencies.setup ?? ensureQualityTool)(ctx)
  const recorded =
    setup.status === "ready"
      ? await (dependencies.recordSetup ?? recordQualityToolSetup)(ctx, setup)
      : null
  const scanners = await (dependencies.scanners ?? ensureScanners)(ctx)
  const kept = await (dependencies.recordScanners ?? recordScannerSetups)(ctx, scanners)
  const line = setupToolLine
  const qlty =
    recorded !== null && !recorded.ok
      ? `Qlty ${setup.version} not recorded: ${recorded.error.message}`
      : line("Qlty", setup)
  const notKept = kept.ok ? [] : [`scanners not recorded: ${kept.error.message}`]
  const tools = [
    qlty,
    ...scanners.map((scanner) => line(SCANNERS[scanner.id].name, scanner)),
    ...notKept,
  ]
  const complete =
    setup.status === "ready" &&
    recorded?.ok === true &&
    kept.ok &&
    scanners.every((scanner) => scanner.status !== "failed")
  await logSetup(ctx, {
    at: new Date(ctx.clock.now()).toISOString(),
    complete,
    tools,
    // What kept the setup from being complete; a scanner with no build here is no failure.
    failed: [
      ...(setup.status === "ready" && recorded?.ok === true ? [] : [qlty]),
      ...scanners
        .filter((scanner) => scanner.status === "failed")
        .map((scanner) => line(SCANNERS[scanner.id].name, scanner)),
      ...notKept,
    ],
  })
  if (!complete)
    return err({ code: "open_failed", message: `Quality setup incomplete: ${tools.join("; ")}` })
  return ok({ ...setup, scanners })
}

/**
 * `acknowledge <id> --false-positive --reason "…"`: Qlty misreads the code. `--accept-debt` keeps new
 * debt and is the person's alone: refused inside an agent or without a terminal.
 */
async function acknowledgeCommand(
  ctx: Ctx,
  rest: string[],
  dependencies: QualityCommandDependencies,
): Promise<Result<unknown>> {
  const [id, ...flags] = rest
  const at = flags.indexOf("--reason")
  const reason = at >= 0 ? flags[at + 1] : undefined
  const [mode, ...others] = flags.filter((_, index) => at < 0 || (index !== at && index !== at + 1))
  const known = mode === "--false-positive" || mode === "--accept-debt"
  if (id === undefined || reason === undefined || !known || others.length > 0)
    return err({
      code: "bad_args",
      message: `usage: ${ACKNOWLEDGE_USAGE}\nDebt is fixed, not acknowledged; only a person keeps new debt (--accept-debt, in their own terminal).`,
    })
  const kind = mode === "--accept-debt" ? "accepted-debt" : "false-positive"
  if (kind === "accepted-debt" && !(dependencies.person ?? runByPerson)(ctx))
    return err({
      code: "bad_args",
      message:
        "Keeping new debt is the person's decision: they run this in their own terminal. Fix the finding, or acknowledge a Qlty misreading with --false-positive.",
    })
  await acknowledgeQuality(ctx, id, reason, kind, { changed: () => changedFiles(ctx) })
  return ok({ id, acknowledged: true, kind, reason })
}

async function dispatchSimpleVerb(
  ctx: Ctx,
  verb: string,
  dependencies: QualityCommandDependencies,
): Promise<Result<unknown> | null> {
  if (verb === "status") return ok({ ...(await qualityStatus(ctx)), setup: await lastSetup(ctx) })
  if (verb === "setup") return setupCommand(ctx, dependencies)
  if (verb === "on" || verb === "off") {
    await setQualityEnabled(ctx, verb === "on")
    return ok({ enabled: verb === "on", project: ctx.env.cwd() })
  }
  return null
}

async function pruneCommand(ctx: Ctx, rest: string[]): Promise<Result<unknown>> {
  let keep: number | undefined
  if (rest.length === 2 && rest[0] === "--keep") {
    const parsed = Number(rest[1])
    if (!Number.isSafeInteger(parsed) || parsed < 0)
      return err({ code: "bad_args", message: "--keep must be a non-negative integer" })
    keep = parsed
  } else if (rest.length > 0) {
    return err({ code: "bad_args", message: USAGE })
  }
  const current = await qualityProject(ctx, { inspect: true }).catch(() => null)
  return ok(await pruneQualityProjects(ctx, { keep, excludeId: current?.id }))
}

async function dispatchQuality(
  ctx: Ctx,
  verb: string,
  rest: string[],
  dependencies: QualityCommandDependencies,
): Promise<Result<unknown>> {
  const simple = rest.length === 0 ? await dispatchSimpleVerb(ctx, verb, dependencies) : null
  if (simple !== null) return simple
  const handlers: Record<string, () => Promise<Result<unknown>>> = {
    prune: () => pruneCommand(ctx, rest),
    acknowledge: () => acknowledgeCommand(ctx, rest, dependencies),
    scan: () => scanCommand(ctx, rest, USAGE, dependencies.scanChanges),
    check: () => checkModeCommand(ctx, verb, rest, { usage: USAGE, scan: dependencies.scan }),
    metrics: () => checkModeCommand(ctx, verb, rest, { usage: USAGE, scan: dependencies.scan }),
    lint: () => checkModeCommand(ctx, verb, rest, { usage: USAGE, scan: dependencies.scan }),
  }
  const handler = ownValue(handlers, verb)
  return handler ? handler() : err({ code: "bad_args", message: USAGE })
}

export async function qualityCmd(
  ctx: Ctx,
  args: string[],
  dependencies: QualityCommandDependencies = {},
): Promise<Result<unknown>> {
  const [verb = "status", ...rest] = args
  if (verb === "--help" || verb === "-h" || verb === "help")
    return { ok: true, data: { usage: USAGE }, terminalText: USAGE }
  if (rest.includes("--help") || rest.includes("-h")) {
    const sub = ownValue(SUBCOMMAND_HELP, verb)
    if (sub) return { ok: true, data: { usage: sub }, terminalText: sub }
  }
  try {
    return await dispatchQuality(ctx, verb, rest, dependencies)
  } catch (error) {
    return err({
      code: error instanceof QualityStoreFullError ? "open_failed" : "bad_args",
      message: error instanceof Error ? error.message : String(error),
    })
  }
}
