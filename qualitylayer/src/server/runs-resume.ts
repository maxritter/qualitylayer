import { dirname, join } from "node:path"
import { checkedAgentBinary } from "../core/agents/binary.ts"
import { readConfig } from "../core/config.ts"
import { beginFactoryDraft, factoryDraftDirOf } from "../core/factory/draft.ts"
import { launchStageOf } from "../core/factory-runtime/stage-compass.ts"
import { currentBranch } from "../core/git/repo.ts"
import { agentEntry } from "../core/install/where.ts"
import { requireAdmission } from "../core/licensing-client/admission.ts"
import { nativeCommand } from "../core/platform.ts"
import { agentEnvironment } from "../core/run/agent-env.ts"
import { runBriefsDirectory, taskBriefsDirectory } from "../core/run/bind.ts"
import type { ControlRequest, RunRecord, RunSettings } from "../core/run/contracts.ts"
import type { ResumePreparation } from "../core/run/control.ts"
import { trustedFolders } from "../core/run/folder-trust.ts"
import { grantedFolders } from "../core/run/launch-args.ts"
import { type LaunchSpecInput, launchSpec } from "../core/run/launch-spec.ts"
import { LIMITS } from "../core/run/protocol.ts"
import { readLaunch, readRun, runDir } from "../core/run/registry.ts"
import { connectOrRevive } from "../core/run/settle.ts"
import { readPullRequestRecord } from "../core/ship/pr-record.ts"
import { NotResumed } from "../core/ship/pr-wake.ts"
import { isArchived } from "../core/task/archive.ts"
import { patchReadme } from "../core/task/store.ts"
import type { Ctx } from "../ctx.ts"
import { locate } from "./api.ts"
import { refreshArtifactAgentContext } from "./artifact-agent.ts"
import { launchHooksFor, readyLaunchHooks } from "./run-launch-process.ts"
import { agentArgs } from "./run-launch-settings.ts"
import { requestState } from "./runs-types.ts"

async function resolveResumeArtifactPrompt(ctx: Ctx, run: RunRecord): Promise<string | undefined> {
  if (run.purpose.kind !== "artifact" || !run.artifactBinding) return undefined
  const result = await refreshArtifactAgentContext(ctx, run.artifactBinding, run.purpose.request)
  if (!result.ok) throw new Error(result.error.message)
  return result.data.prompt
}

/** The stage a resumed session is told to continue: a Chat and a review stay what they are. */
export function resumeStage(
  task: { stage: string; type: string },
  recorded: string,
  planning: boolean,
): string {
  if (recorded !== task.stage) return recorded
  if (task.type === "review") return "review"
  return planning && task.stage !== "chat" ? "plan" : task.stage
}

async function resolveResumeTask(
  ctx: Ctx,
  run: RunRecord,
  input: ControlRequest,
  settings: Partial<RunSettings>,
  forWake: boolean,
) {
  const runBriefsDir =
    run.purpose.kind === "new-task" ? await runBriefsDirectory(ctx, run.id) : undefined
  if (!run.task && run.purpose.kind !== "task") {
    return { purpose: run.purpose, stage: undefined, taskBriefsDir: undefined, runBriefsDir }
  }
  const found = await locate(ctx, run.task ?? (run.purpose as { task: string }).task)
  if (!found.ok) throw new Error(found.error.message)
  const task = found.data.task
  if (run.intent && run.intent.task !== `${task.repoId}~${task.slug}`)
    throw new Error("The saved continuation intent belongs to another task.")
  if (await isArchived(ctx, task))
    throw new Error("Restore this archived task before resuming its agent")
  settings.answers = input.settings?.answers ?? task.answers
  const { stage } = task
  // An approved task keeps talking, landing or landed; only an abandoned one has ended.
  if (stage === "abandoned") throw new Error("This task has ended; start a new task instead")
  if (forWake && (await readPullRequestRecord(ctx, task))?.state !== "open")
    throw new NotResumed("Its pull request is no longer open; not resumed")
  if (input.settings?.answers !== undefined && task.answers !== input.settings.answers) {
    await patchReadme(ctx, task, { answers: input.settings.answers, approvals: null }, "run_resume")
  }
  const planning =
    run.purpose.kind === "new-task" ||
    (run.purpose.kind === "task" && run.purpose.phase === "planning")
  const purpose = {
    kind: "task" as const,
    task: task.slug,
    ...(planning ? { phase: "planning" as const } : {}),
  }
  const taskBriefsDir = runBriefsDir ? undefined : await taskBriefsDirectory(ctx, task)
  const resumed = resumeStage(task, await launchStageOf(ctx, task), planning)
  return { purpose, stage: resumed, taskBriefsDir, runBriefsDir }
}

async function verifyResumeBranch(
  ctx: Ctx,
  run: RunRecord,
  stage: string | undefined,
  forWake: boolean,
): Promise<void> {
  if (!run.branch) return
  if ("dropCaches" in ctx.git && typeof ctx.git.dropCaches === "function") ctx.git.dropCaches()
  const now = await currentBranch(ctx, run.cwd)
  if (now === run.branch) return
  if (forWake) {
    throw new NotResumed(
      `The checkout is on ${now ?? "no branch"}, not the task's branch; not resumed`,
    )
  }
  // After the approval the branch is expected to move on (merged, switched, deleted): the person's
  // Resume continues the conversation where the checkout is now.
  if (stage !== "shipped") {
    throw new Error(
      `This checkout is no longer on the recorded branch ${run.branch}; switch to it explicitly before resuming`,
    )
  }
}

/**
 * A person may resume the session of a shipped task, landing or landed (an abandoned or archived
 * task is refused). `forWake`: the pull request wake-up resumes it only while its pull request is
 * still open, and never switches the checkout's branch to do it.
 */
export async function prepareRunResume(
  ctx: Ctx,
  run: RunRecord,
  input: ControlRequest,
  forWake = false,
): Promise<ResumePreparation> {
  await requireAdmission(ctx)
  if (run.agent === "other" || !run.nativeSession)
    throw new Error("This agent has no qualified native session to resume")
  if (
    run.intent &&
    (run.intent.driver !== "hook" || run.intent.nativeSession !== run.nativeSession)
  )
    throw new Error("The saved continuation intent does not match this native task session.")
  const config = await readConfig(ctx)
  const settings = { ...run.settings, ...input.settings, fastMode: undefined }
  const previous = readLaunch(ctx.home, run.id)
  const resolved = await resolveResumeTask(ctx, run, input, settings, forWake)
  await verifyResumeBranch(ctx, run, resolved.stage, forWake)
  const env = await agentEnvironment(ctx, run.id)
  env.PWD = run.cwd
  env.QUALITYLAYER_AGENT = run.agent
  const binary = await checkedAgentBinary(ctx, run.agent, { env, timeoutMs: 3000 })
  // The restart prepares the next generation while this one's agent may still run: its own folder.
  const nextGeneration = run.generation + 1
  const { purpose } = run
  // A draft saved or discarded since begins again from the live factory.
  if (purpose.kind === "factory")
    await beginFactoryDraft(
      ctx,
      { projectId: purpose.project, checkoutId: purpose.checkout, root: run.cwd },
      purpose.factory,
    )
  const specInput: LaunchSpecInput = {
    agent: run.agent,
    launchFiles: run.launchFiles,
    sharedPlan: run.sharedPlan,
    sharedDesign: run.sharedDesign,
    toolsFolder: dirname(agentEntry(ctx)),
    answers: settings.answers,
    artifactPrompt: await resolveResumeArtifactPrompt(ctx, run),
    factoryDraftDir: factoryDraftDirOf(ctx, run.purpose),
    purpose: resolved.purpose,
    stage: resolved.stage,
    taskBriefsDir: resolved.taskBriefsDir,
    runBriefsDir: resolved.runBriefsDir,
    managed: true,
    session: run.nativeSession,
    resume: true,
    continue: input.mode === "continue" || (input.action === "resume" && input.mode !== "open"),
    perm: settings.perm,
    permMode: settings.permMode,
    model: settings.model,
    effort: settings.effort,
    subagentModel: settings.subagentModel,
    works: "checkout",
    otherAgent: config.otherAgent,
    agentArgs: agentArgs(run.agent, config),
  }
  const additionalDirectories = run.agent === "claude-code" ? grantedFolders(specInput) : undefined
  const trustedWorkspaces = await trustedFolders(
    ctx,
    specInput,
    { cwd: run.cwd, sourceCheckout: run.sourceCheckout },
    env,
  )
  const hooks = launchHooksFor(
    ctx,
    { id: run.id, generation: nextGeneration, agent: run.agent },
    binary.version,
    settings,
    { resume: true, additionalDirectories },
  )
  const spec = launchSpec({ ...specInput, hooks, trustedWorkspaces })
  readyLaunchHooks(ctx, run.id, nextGeneration, hooks, env)
  return {
    binary,
    launch: {
      argv: nativeCommand(binary.path, spec.args),
      cwd: run.cwd,
      env: { ...env, ...spec.env },
      cols: previous.cols,
      rows: previous.rows,
      colors: previous.colors,
    },
  }
}

export async function sendOtherAgentRequest(ctx: Ctx, run: RunRecord): Promise<RunRecord> {
  if (run.agent !== "other") throw new Error("Only another agent needs an explicit Send request")
  await requireAdmission(ctx)
  return ctx.fs.withLock(join(runDir(ctx.home, run.id), "request.lock"), async () => {
    const current = readRun(ctx.home, run.id)
    if (!current || current.generation !== run.generation || current.status !== "running")
      throw new Error("The run is no longer running in this generation")
    if (requestState(ctx, run.id).sent) throw new Error("This request was already sent")
    const spec = launchSpec({
      agent: run.agent,
      launchFiles: run.launchFiles,
      sharedPlan: run.sharedPlan,
      sharedDesign: run.sharedDesign,
      toolsFolder: dirname(agentEntry(ctx)),
      answers: run.settings?.answers,
      artifactPrompt: await resolveResumeArtifactPrompt(ctx, run),
      factoryDraftDir: factoryDraftDirOf(ctx, run.purpose),
      purpose:
        run.purpose.kind === "task"
          ? { kind: "task", task: run.purpose.task.split("~").at(-1) ?? run.purpose.task }
          : run.purpose,
    })
    const bytes = Buffer.from(`${spec.prompt}\r`)
    if (bytes.length > LIMITS.inputBytes)
      throw new Error("The request exceeds one bounded input frame")
    const host = await connectOrRevive(ctx.home, run.id)
    try {
      if (
        host.ready.generation !== run.generation ||
        readRun(ctx.home, run.id)?.generation !== run.generation
      )
        throw new Error("stale run generation")
      // Persist first: a lost HTTP reply must never paste the request a second time.
      await ctx.fs.atomicWrite(
        join(runDir(ctx.home, run.id), "request-state.json"),
        JSON.stringify({ sent: true, generation: run.generation, at: new Date().toISOString() }),
      )
      host.send({ type: "input", data: bytes })
    } finally {
      host.close()
    }
    return current
  })
}
