// Runs a factory's check suite on the code as it is. Built-in checks come from the runner
// `qualitylayer verify` uses (builtin-checks.ts), a block runs its own script, and a factory's own
// command runs once the person allowed it. Every step ends in one record that says what happened; a
// tool that is missing is recorded as not run, never as passed.

import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type {
  CandidateProofDigest,
  CheckOutcome,
  ComponentCheckRecord,
  ComponentScope,
  FactoryBuiltinCheckUse,
  FactorySpec,
  FactorySuiteDef,
  FactorySuiteStep,
} from "../../factory-contracts.ts"
import type { ParsedComponent } from "../factory/components/manifest.ts"
import { resolveComponent } from "../factory/components/resolve.ts"
import { type DeterministicVerifyReport, runDeterministicVerify } from "../verify-deterministic.ts"
import { builtinResult, type CheckResult, SCAN_OF } from "./builtin-checks.ts"
import { candidateState } from "./candidate-digest.ts"
import { DEFAULT_SLICE_TIMEOUT_SECONDS, runScrubbedCheckCommand } from "./component-commands.ts"
import { hasValidGrant } from "./component-consent.ts"
import { type ConditionInput, runBoundedParallel, skipReason } from "./conditions.ts"
import type { SuiteFact } from "./reducer.ts"
import { regressionTest } from "./regression-test.ts"
import { trackedChanged, untrackedChanges } from "./suite-drift.ts"
import type { SuiteWatch } from "./suite-progress.ts"
import { type ChoiceOrigins, stepOff, switchedOff } from "./switched-off.ts"

export type SuiteRunInput = {
  scope: ComponentScope
  repoRoot: string
  suite: FactorySuiteDef
  /** The commit the change starts at. */
  base: string
  changedFiles: readonly string[]
  params?: ConditionInput["params"]
  /** Where each of those choices was made, for the words of a check that is off. */
  origins?: ChoiceOrigins["parameters"]
  point?: ComponentCheckRecord["point"]
  /** The factory whose own commands these are: a built-in one needs no permission. */
  owner: { builtIn: boolean; id: string; commandSetDigest?: string }
  /** The blocks the task started with: one of the repository's own runs only in that version. */
  pinned?: FactorySpec["components"]
  /** Untracked outputs with their contents at the end of the last attempt. */
  ownOutput?: Readonly<Record<string, string>>
  /** A report the Verify runner already made on this code; what it lacks, the suite asks for itself. */
  report?: DeterministicVerifyReport
  /** Told as each check starts and ends, for the App's list. */
  watch?: SuiteWatch
  signal?: AbortSignal
}

export type SuiteRunResult = {
  records: ComponentCheckRecord[]
  fact: SuiteFact
  /** Required checks that did not run and hold the stage until they do or the agent goes on. */
  held: ComponentCheckRecord[]
  candidate: CandidateProofDigest
  /** The code changed while the suite ran, so its results cover no one state of it. */
  treeDrifted: boolean
  /** The untracked files behind that, for the reply. */
  driftedFiles?: readonly string[]
}

type BuiltinStep = Extract<FactorySuiteStep, { kind: "builtin" }>
type Run = SuiteRunInput & {
  ctx: Ctx
  before: CandidateProofDigest
  reportOnce: () => Promise<DeterministicVerifyReport>
}

const NOT_RUN = new Set<CheckOutcome>(["unavailable", "unverified"])

function recordOf(run: Run, step: FactorySuiteStep, result: CheckResult): ComponentCheckRecord {
  return {
    stepId: step.id,
    component:
      step.kind === "component"
        ? step.component
        : step.kind === "builtin"
          ? `ql/check/${step.use}`
          : null,
    componentDigest: null,
    point: run.point ?? "suite",
    resultFormat: step.kind === "component" ? step.resultFormat : "exit-code",
    exitCode: null,
    durationMs: 0,
    findings: [],
    findingsDropped: 0,
    notChecked: [],
    candidateDigest: run.before.combinedDigest,
    ...(result.outcome === "not-needed" ? { status: "not-needed" as const } : {}),
    ...result,
  }
}

const notRun = (reason: string, summary = "Not run"): CheckResult => ({
  outcome: "unavailable",
  summary,
  reason,
})

/** The result of a step that does not run on this change, or null: switched off, or its condition does not hold. */
function idleResult(
  run: Pick<SuiteRunInput, "params" | "origins" | "owner" | "changedFiles">,
  step: FactorySuiteStep,
): CheckResult | null {
  const { params = {}, origins = {}, owner } = run
  const off = stepOff({ factoryId: owner.id, parameters: origins }, params, step)
  if (off !== null) return switchedOff(off)
  const idle = skipReason(step.when ?? { changed: step.whenChanged }, run.changedFiles, run.params)
  return idle === null ? null : { outcome: "not-needed", summary: idle, reason: idle }
}

/**
 * The Verify runner's report for the built-in checks this change needs: one turned off never starts.
 * A scan the factory's file has on runs also where Settings turned scans off: a task follows its
 * factory's own choices (task-settings.ts), so a report made under Settings is completed here.
 */
async function suiteReport(ctx: Ctx, input: SuiteRunInput): Promise<DeterministicVerifyReport> {
  const { report, suite, base } = input
  const steps = suite.steps.filter(
    (step): step is BuiltinStep => step.kind === "builtin" && idleResult(input, step) === null,
  )
  const uses = new Set<FactoryBuiltinCheckUse>(steps.map((step) => step.use))
  const made = new Set(report?.security.map(({ kind }) => kind))
  const scans = [...uses].flatMap((use) => SCAN_OF[use] ?? []).filter((kind) => !made.has(kind))
  if (report && scans.length === 0) return report
  const checks = report ? undefined : steps.find((step) => step.use === "project-checks")
  const own = await runDeterministicVerify(ctx, {
    base,
    includeChecks: checks !== undefined,
    ...(checks ? { timeoutMs: checks.timeoutSeconds * 1000 } : {}),
    includeSecurity: scans.length > 0,
    scanKinds: scans,
    includeQlty: !report && uses.has("qlty"),
    includeFormal: !report && uses.has("tla-ts"),
  })
  return report ? { ...report, security: [...report.security, ...own.security] } : own
}

/** Whether the person allowed this factory's own commands on this computer. */
async function commandsAllowed(run: Run): Promise<boolean> {
  const { builtIn, id, commandSetDigest } = run.owner
  if (builtIn) return true
  if (!commandSetDigest) return false
  return hasValidGrant(run.ctx, run.scope, { kind: "command-set", id, digest: commandSetDigest })
}

const NEEDS_PERMISSION = "Needs permission"

async function runCustom(
  run: Run,
  step: FactorySuiteStep,
  command: { run: string; cwd: string; since?: string },
): Promise<ComponentCheckRecord> {
  if (!(await commandsAllowed(run)))
    return recordOf(run, step, {
      outcome: "unverified",
      summary: NEEDS_PERMISSION,
      reason: `This factory's own commands run once a person allows them: Factories › ${run.owner.id} in the App.`,
    })
  return runScrubbedCheckCommand(run.ctx, {
    stepId: step.id,
    component: null,
    componentDigest: null,
    point: run.point ?? "suite",
    command: command.run,
    cwdRel: command.cwd,
    repoRoot: run.repoRoot,
    resultFormat: "exit-code",
    timeoutSeconds: step.timeoutSeconds,
    since: command.since === "base" ? run.base : command.since,
    base: run.base,
    params: run.params,
    candidateDigest: run.before.combinedDigest,
    signal: run.signal,
  })
}

/** A block's files in a folder of their own for one run: built-in blocks live inside the program. */
async function withComponentFiles<T>(
  component: ParsedComponent,
  use: (dir: string) => Promise<T>,
): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "ql-block-"))
  try {
    for (const [path, file] of Object.entries(component.rawFiles)) {
      await mkdir(dirname(join(dir, path)), { recursive: true })
      await writeFile(join(dir, path), file.content)
    }
    return await use(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

const builtinUse = (engine: string | undefined): FactoryBuiltinCheckUse | null =>
  engine?.startsWith("ql/check/")
    ? (engine.slice("ql/check/".length) as FactoryBuiltinCheckUse)
    : null

function defaultParams(component: ParsedComponent): Record<string, string | boolean | number> {
  return Object.fromEntries(
    Object.entries(component.descriptor.params).map(([id, def]) => [id, def.default]),
  )
}

async function builtin(run: Run, use: FactoryBuiltinCheckUse): Promise<CheckResult> {
  return use === "regression-test"
    ? regressionTest(run.ctx, run.repoRoot, run.changedFiles)
    : builtinResult(use, await run.reportOnce())
}

/** Why a block of the repository's own is not the one this task started with, or null. */
function otherVersion(run: Run, { ref, digest, version }: ParsedComponent["descriptor"]) {
  const pinned = run.pinned?.[ref]
  if (pinned?.origin !== "local" || pinned.digest === digest) return null
  const which = (v: string, d: string) => `version ${v} (${d.replace(/^sha256:/, "").slice(0, 8)})`
  return `${ref} changed since this task started: it runs ${which(pinned.version, pinned.digest)}, and the checkout holds ${which(version, digest)}. Put the block's files back as they were, or start a new task to use the new version.`
}

type ComponentStep = Extract<FactorySuiteStep, { kind: "component" }>

/** A block without a command names a built-in check, which runs in its place. */
async function withoutCommand(run: Run, component: ParsedComponent, ref: string) {
  const use = builtinUse(component.engineId)
  return use ? builtin(run, use) : notRun(`${ref} has no command.`)
}

/** Why a block's command does not run here, or null: nothing for it to check, or no permission yet. */
async function commandHold(
  run: Run,
  step: ComponentStep,
  descriptor: ParsedComponent["descriptor"],
  whenChanged: NonNullable<ParsedComponent["command"]>["whenChanged"],
): Promise<CheckResult | null> {
  const idle = step.when ? null : skipReason({ changed: whenChanged }, run.changedFiles, {})
  if (idle) return { outcome: "not-needed", summary: idle, reason: idle }
  const allowed =
    descriptor.origin === "builtin" ||
    (await hasValidGrant(run.ctx, run.scope, {
      kind: "component",
      id: step.component,
      digest: descriptor.digest,
      capabilities: ["commands"],
    }))
  if (allowed) return null
  return {
    outcome: "unverified",
    summary: NEEDS_PERMISSION,
    reason: `${step.component} runs once a person allows it: Factories › ${run.owner.id} in the App.`,
  }
}

async function runComponent(run: Run, step: ComponentStep): Promise<ComponentCheckRecord> {
  const component = await resolveComponent(run.ctx, run.repoRoot, run.scope, step.component)
  if (!component) return recordOf(run, step, notRun(`${step.component} is not in this checkout.`))
  const { command, descriptor } = component
  const changed = otherVersion(run, descriptor)
  if (changed !== null) return recordOf(run, step, notRun(changed))
  if (!command) return recordOf(run, step, await withoutCommand(run, component, step.component))
  const hold = await commandHold(run, step, descriptor, command.whenChanged)
  if (hold !== null) return recordOf(run, step, hold)
  return withComponentFiles(component, (componentDir) =>
    runScrubbedCheckCommand(run.ctx, {
      stepId: step.id,
      component: step.component,
      componentDigest: descriptor.digest,
      point: run.point ?? "suite",
      command: command.run,
      componentDir,
      repoRoot: run.repoRoot,
      resultFormat: command.resultFormat,
      failOn: command.failOn,
      defaultClassification: command.defaultClassification,
      timeoutSeconds:
        run.point === "slice"
          ? Math.min(command.timeoutSeconds, DEFAULT_SLICE_TIMEOUT_SECONDS)
          : Math.max(command.timeoutSeconds, step.timeoutSeconds),
      allowedEnv: command.env,
      since: run.base,
      base: run.base,
      params: { ...defaultParams(component), ...run.params, ...step.with },
      candidateDigest: run.before.combinedDigest,
      signal: run.signal,
    }),
  )
}

async function runStep(run: Run, step: FactorySuiteStep): Promise<ComponentCheckRecord> {
  const idle = idleResult(run, step)
  if (idle !== null) return recordOf(run, step, idle)
  if (step.kind === "custom") return runCustom(run, step, step)
  if (step.kind === "component") return runComponent(run, step)
  if (step.use === "sonar" && step.with?.command)
    return runCustom(run, step, { run: step.with.command, cwd: "." })
  return recordOf(run, step, await builtin(run, step.use))
}

/** What the suite's records say of the stage: only required checks count. */
export function suiteVerdict(
  steps: readonly FactorySuiteStep[],
  records: readonly ComponentCheckRecord[],
  drifted: boolean,
): Pick<SuiteRunResult, "fact" | "held"> {
  const required = steps.flatMap((step, index) => {
    const record = records[index]
    return step.required && record ? [{ step, record }] : []
  })
  if (required.some(({ record }) => record.outcome === "failed"))
    return { fact: "suite.failed", held: [] }
  const missed = required.filter(({ record }) => NOT_RUN.has(record.outcome))
  return {
    fact: drifted || missed.length > 0 ? "suite.incomplete" : "suite.passed",
    held: missed.filter(({ step }) => step.onUnavailable !== "warn").map(({ record }) => record),
  }
}

export async function runFactorySuite(ctx: Ctx, input: SuiteRunInput): Promise<SuiteRunResult> {
  const start = await candidateState(ctx, input.repoRoot)
  const before = start.digest
  let asked: Promise<DeterministicVerifyReport> | undefined
  const run: Run = {
    ...input,
    ctx,
    before,
    reportOnce: () => {
      asked ??= suiteReport(ctx, input)
      return asked
    },
  }
  const { steps, parallel, concurrency } = input.suite
  const ran = await runBoundedParallel(
    steps,
    parallel ? (concurrency?.max ?? 3) : 1,
    async (step) => {
      await input.watch?.(step.id)
      const record = await runStep(run, step)
      await input.watch?.(step.id, record)
      return record
    },
  )
  const end = await candidateState(ctx, input.repoRoot)
  const candidate = end.digest
  const { edited, outputs } = untrackedChanges(start, end, input.ownOutput)
  const treeDrifted = trackedChanged(before, candidate) || edited.length > 0
  // The results stand for the code as the checks left it, their own untracked output included.
  const records = ran.map((record) => ({
    ...record,
    ...(treeDrifted ? {} : { candidateDigest: candidate.combinedDigest }),
    ...(Object.keys(outputs).length > 0 ? { outputs } : {}),
  }))
  return {
    records,
    candidate,
    treeDrifted,
    driftedFiles: edited,
    ...suiteVerdict(steps, records, treeDrifted),
  }
}
