// A stage's check suite on the task's change: run once per version of the code, kept on the run.

import { createHash } from "node:crypto"
import type { Ctx, Result } from "../../ctx.ts"
import type {
  CandidateProofDigest,
  ComponentCheckRecord,
  FactoryStageDef,
  ResolvedFactoryRun,
} from "../../factory-contracts.ts"
import { commandsFor } from "../checks-commands.ts"
import { leftNow } from "../done/left-open.ts"
import { personalDir } from "../factory/personal-dir.ts"
import { chosenParameters } from "../factory/task-settings.ts"
import { besideDigest, ranBeside } from "../git/beside.ts"
import { secondCode } from "../git/second-code.ts"
import type { Task } from "../task/store.ts"
import type { DeterministicVerifyReport } from "../verify-deterministic.ts"
import { taskCandidate } from "./candidate-digest.ts"
import { changedInputs } from "./input-digest.ts"
import { checkoutIdOf } from "./paths.ts"
import { keepOnAttempt, type StageChange, stageChange } from "./stage-reviews.ts"
import { clearSuiteProgress, suiteWatch } from "./suite-progress.ts"
import { runFactorySuite, type SuiteRunResult, suiteVerdict } from "./suite-runner.ts"

/** The commit the suite compares with: the one it names, else where the change starts. */
function suiteBase(run: ResolvedFactoryRun, stage: FactoryStageDef, fallback: string): string {
  const named = run.pinnedSpec.suites[stage.suite ?? ""]?.base
  const base = typeof named === "object" ? chosenParameters(run)[named.param] : named
  return typeof base === "string" && base !== "" ? base : fallback
}

/**
 * What the stage's suite runs with beside the code: its own steps, the task's choices, the commit it
 * compares with, the Plan's commands where it runs them and its code in other repositories. Another
 * suite or an edit there reads different; a Plan amended elsewhere takes back no result.
 */
export async function suiteInputs(
  ctx: Ctx,
  task: Task,
  run: ResolvedFactoryRun,
  stage: FactoryStageDef,
): Promise<string> {
  const { base } = await stageChange(ctx, task)
  const suite = run.pinnedSpec.suites[stage.suite ?? ""] ?? null
  const runsProject = suite?.steps.some((step) => "use" in step && step.use === "project-checks")
  const planned = runsProject ? await commandsFor(ctx, task).catch(() => null) : null
  const inputs = {
    suite,
    params: chosenParameters(run),
    taskType: run.taskType,
    base: suiteBase(run, stage, base),
    commands: planned?.ok ? planned.data.now : null,
    second: await secondCode(ctx, task),
  }
  return createHash("sha256").update(JSON.stringify(inputs)).digest("hex")
}

type SuiteOnRun = {
  suite: Pick<SuiteRunResult, "records" | "fact" | "held"> | null
  /** The files whose change alone took that result away. */
  changed: string[]
}

/** A record's inputs, and behind them what lay beside the change while it ran; that part is empty where it moved. */
const withBeside = (inputs: string, beside: string): string => `${inputs}:${beside}`

/**
 * The stage's suite as an earlier run on this very code with these very inputs left it; null when a
 * check has no such result, and it runs again. A check runs in the whole checkout: before it is taken for
 * another call, `beside` has to be the same too. What the current call found counts whatever others save.
 */
export async function suiteOnRun(
  ctx: Ctx,
  task: Task,
  { run, stage }: { run: ResolvedFactoryRun; stage: FactoryStageDef },
  on: { digest: string; inputs: string; beside?: string },
): Promise<SuiteOnRun> {
  const steps = run.pinnedSpec.suites[stage.suite ?? ""]?.steps ?? []
  const ranWith = ({ inputsDigest = "" }: ComponentCheckRecord): boolean =>
    on.beside === undefined
      ? inputsDigest.startsWith(withBeside(on.inputs, ""))
      : inputsDigest === withBeside(on.inputs, on.beside)
  const kept = run.attempts
    .flatMap((attempt) => attempt.checkRecords ?? [])
    .filter(
      (record) =>
        record.point === "suite" && record.candidateDigest === on.digest && ranWith(record),
    )
  const records = steps.flatMap(
    (step) => kept.findLast((record) => record.stepId === step.id) ?? [],
  )
  if (records.length !== steps.length) return { suite: null, changed: [] }
  const changed = await changedInputs(task.repoRoot, records)
  if (changed.length > 0) return { suite: null, changed }
  const left = await leftNow(ctx, task)
  return { suite: { records, ...suiteVerdict(steps, records, { drifted: false, left }) }, changed }
}

export async function runStageSuite(
  ctx: Ctx,
  task: Task,
  at: {
    run: ResolvedFactoryRun
    stage: FactoryStageDef
    change: StageChange
    report?: DeterministicVerifyReport
  },
): Promise<SuiteRunResult> {
  const { run, stage, change, report } = at
  const suite = run.pinnedSpec.suites[stage.suite ?? ""]
  if (!suite)
    throw new Error(
      `${stage.displayName} names the suite "${stage.suite}", which is not in this factory.`,
    )
  const inputs = await suiteInputs(ctx, task, run, stage)
  const beside = await besideDigest(ctx, task)
  const personal = personalDir(run.pinnedSpec.relDir)
  const ran = await runFactorySuite(ctx, {
    scope: {
      projectId: run.projectId,
      checkoutId: checkoutIdOf(task.repoRoot),
      ...(personal ? { personal } : {}),
    },
    repoRoot: task.repoRoot,
    suite,
    state: () => taskCandidate(ctx, task),
    left: await leftNow(ctx, task),
    base: suiteBase(run, stage, change.base),
    changedFiles: change.files,
    params: chosenParameters(run),
    taskType: run.taskType,
    origins: run.parameters,
    factoryId: run.factoryId,
    pinned: run.pinnedSpec.components,
    texts: run.pinnedTexts,
    ownOutput: run.attempts
      .findLast(
        (attempt) =>
          run.pinnedSpec.blueprint.stages[attempt.stageId]?.suite === stage.suite &&
          attempt.checkRecords?.some((record) => record.point === "suite"),
      )
      ?.checkRecords?.find((record) => record.point === "suite")?.outputs,
    ...(report ? { report } : {}),
    ...(run.executingAttemptId ? { watch: suiteWatch(ctx, task, run.executingAttemptId) } : {}),
  })
  // Results of a suite the code changed under are kept to be read, and never count again.
  if (ran.treeDrifted) return ran
  const inputsDigest = withBeside(inputs, ranBeside(beside, await besideDigest(ctx, task)))
  return { ...ran, records: ran.records.map((record) => ({ ...record, inputsDigest })) }
}

/** Keeps the suite's results on the round; what the App showed of the run is over with them. */
export async function keepSuite(
  ctx: Ctx,
  task: Task,
  attemptId: string,
  ran: { records: readonly ComponentCheckRecord[]; candidate: CandidateProofDigest },
): Promise<Result<ResolvedFactoryRun>> {
  const { records, candidate } = ran
  const kept = await keepOnAttempt(ctx, task, attemptId, { records, candidate })
  await clearSuiteProgress(ctx, task)
  return kept
}
