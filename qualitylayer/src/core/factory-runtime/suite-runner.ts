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
import { type CandidateState, candidateState } from "./candidate-digest.ts"
import { DEFAULT_SLICE_TIMEOUT_SECONDS, runScrubbedCheckCommand } from "./component-commands.ts"
import { hasValidGrant } from "./component-consent.ts"
import { type ConditionInput, runBoundedParallel, skipReason } from "./conditions.ts"
import type { SuiteFact } from "./reducer.ts"
import { regressionTest } from "./regression-test.ts"
import type { SuiteWatch } from "./suite-progress.ts"

export type SuiteRunInput = {
  scope: ComponentScope
  repoRoot: string
  suite: FactorySuiteDef
  /** The commit the change starts at. */
  base: string
  changedFiles: readonly string[]
  params?: ConditionInput["params"]
  point?: ComponentCheckRecord["point"]
  /** The factory whose own commands these are: a built-in one needs no permission. */
  owner: { builtIn: boolean; id: string; commandSetDigest?: string }
  /** The blocks the task started with: one of the repository's own runs only in that version. */
  pinned?: FactorySpec["components"]
  /** Untracked outputs with their contents at the end of the last attempt. */
  ownOutput?: Readonly<Record<string, string>>
  /** A report the Verify runner already made on this code; without one the suite asks for its own. */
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

function paramValue(input: unknown, params: ConditionInput["params"]): unknown {
  return typeof input === "object" && input !== null && "param" in input
    ? params?.[(input as { param: string }).param]
    : input
}

/** Why a step does not run on this change, or null: turned off, or its condition does not hold. */
function whyNotNeeded(
  run: Pick<SuiteRunInput, "params" | "changedFiles">,
  step: FactorySuiteStep,
): string | null {
  const off =
    paramValue(step.enabled, run.params) === false ||
    (step.kind === "builtin" && paramValue(step.mode, run.params) === "off")
  if (off) return "Turned off for this task."
  return skipReason(step.when ?? { changed: step.whenChanged }, run.changedFiles, run.params)
}

/** The Verify runner's report for the built-in checks this change needs: one turned off never starts. */
function suiteReport(ctx: Ctx, input: SuiteRunInput): Promise<DeterministicVerifyReport> {
  const steps = input.suite.steps.filter(
    (step): step is BuiltinStep => step.kind === "builtin" && whyNotNeeded(input, step) === null,
  )
  const uses = new Set<FactoryBuiltinCheckUse>(steps.map((step) => step.use))
  const scans = [...uses].flatMap((use) => SCAN_OF[use] ?? [])
  const checks = steps.find((step) => step.use === "project-checks")
  return runDeterministicVerify(ctx, {
    base: input.base,
    includeChecks: checks !== undefined,
    ...(checks ? { timeoutMs: checks.timeoutSeconds * 1000 } : {}),
    includeSecurity: scans.length > 0,
    scanKinds: scans,
    includeQlty: uses.has("qlty"),
    includeFormal: uses.has("tla-ts"),
  })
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

async function runComponent(
  run: Run,
  step: Extract<FactorySuiteStep, { kind: "component" }>,
): Promise<ComponentCheckRecord> {
  const component = await resolveComponent(run.ctx, run.repoRoot, run.scope, step.component)
  if (!component) return recordOf(run, step, notRun(`${step.component} is not in this checkout.`))
  const { command, descriptor } = component
  const changed = otherVersion(run, descriptor)
  if (changed !== null) return recordOf(run, step, notRun(changed))
  if (!command) {
    const use = builtinUse(component.engineId)
    return recordOf(
      run,
      step,
      use ? await builtin(run, use) : notRun(`${step.component} has no command.`),
    )
  }
  const idle = step.when ? null : skipReason({ changed: command.whenChanged }, run.changedFiles, {})
  if (idle) return recordOf(run, step, { outcome: "not-needed", summary: idle, reason: idle })
  const allowed =
    descriptor.origin === "builtin" ||
    (await hasValidGrant(run.ctx, run.scope, {
      kind: "component",
      id: step.component,
      digest: descriptor.digest,
      capabilities: ["commands"],
    }))
  if (!allowed)
    return recordOf(run, step, {
      outcome: "unverified",
      summary: NEEDS_PERMISSION,
      reason: `${step.component} runs once a person allows it: Factories › ${run.owner.id} in the App.`,
    })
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
  const idle = whyNotNeeded(run, step)
  if (idle !== null)
    return recordOf(run, step, { outcome: "not-needed", summary: idle, reason: idle })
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

/** Whether tracked code changed between two digests. */
function trackedChanged(a: CandidateProofDigest, b: CandidateProofDigest): boolean {
  return (
    a.headSha !== b.headSha ||
    a.indexDigest !== b.indexDigest ||
    a.workingTreeDigest !== b.workingTreeDigest
  )
}

/** A changed input stays an input on retry. Only files first created by the suite can be outputs. */
function untrackedChanges(
  start: CandidateState,
  end: CandidateState,
  own: SuiteRunInput["ownOutput"],
) {
  const edited = [...start.untracked].flatMap(([path, sum]) =>
    end.untracked.get(path) === sum || own?.[path] === sum ? [] : [path],
  )
  const outputs = [...end.untracked].filter(
    ([path]) => !start.untracked.has(path) || own?.[path] === start.untracked.get(path),
  )
  return { edited, outputs: Object.fromEntries(outputs) }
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
      asked ??= input.report ? Promise.resolve(input.report) : suiteReport(ctx, input)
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
      await input.watch?.(step.id, record.outcome)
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
