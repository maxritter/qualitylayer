// The release gate on a factory (`run-agent.ts --factory --pages`): which factory a run starts on, the
// person's decisions on the factory's own stages, and what the report says about the walk and about
// the pages the factory asked for.

import { cpSync, existsSync, lstatSync, readFileSync } from "node:fs"
import { basename, join, resolve } from "node:path"
import { parse } from "yaml"
import { canonicalFactoryId, galleryNames } from "../../src/core/factory/discovery.ts"
import { readBuiltinBlueprintFiles } from "../../src/core/factory/standard.ts"
import { stageBlocked, stageGateHold } from "../../src/core/factory-runtime/stage-hold.ts"
import type { ResolvedFactoryRun } from "../../src/factory-contracts.ts"
import { FACTORIES_REPO_DIR, PAGES_REPO_DIR } from "../../src/factory-contracts.ts"
// ---------------------------------------------------------------------------- the start

/** The factory a run starts on: its id, the name a person says, and the folder to copy for an own one. */
export type FactoryChoice = { id: string; name: string; folder?: string }

const nameIn = (yaml: string, id: string): string => {
  const name = (parse(yaml) as { name?: unknown } | null)?.name
  return typeof name === "string" && name.trim() !== "" ? name.trim() : id
}

/** `--factory <built-in id | folder>`; anything else is an error before a run costs anything. */
export function factoryChoice(value: string): FactoryChoice {
  const folder = resolve(value)
  if (existsSync(join(folder, "factory.yaml"))) {
    const id = basename(folder)
    return { id, name: nameIn(readFileSync(join(folder, "factory.yaml"), "utf8"), id), folder }
  }
  const short = canonicalFactoryId(value).replace(/^ql\//, "")
  const builtin = galleryNames().find((name) => name === short)
  if (builtin === undefined)
    throw new Error(
      `--factory takes a folder with a factory.yaml or one of ${galleryNames().join(", ")}; "${value}" is neither`,
    )
  const yaml = readBuiltinBlueprintFiles(builtin).files["factory.yaml"]?.content ?? ""
  return { id: `ql/${builtin}`, name: nameIn(String(yaml), builtin) }
}

/** The factory's files and the shared pages, where a repository keeps them. */
export function placeFactory(repo: string, choice: FactoryChoice | null, pages?: string): void {
  if (choice?.folder !== undefined)
    cpSync(choice.folder, join(repo, FACTORIES_REPO_DIR, choice.id), { recursive: true })
  if (pages !== undefined) cpSync(resolve(pages), join(repo, PAGES_REPO_DIR), { recursive: true })
}

/** How a person asks for a task on a factory, in their own agent. */
export function factoryWords(choice: FactoryChoice | null): string {
  return choice === null ? "" : ` with the ${choice.name} factory`
}

// ---------------------------------------------------------------------------- the person's decisions

type Api = (path: string, init?: RequestInit) => Promise<Response>

export type StageDecision = {
  stage: string
  visit: number
  gate: string
  decision: "approved" | "sent back" | "declined" | "fix once more"
  at: string
  status: number
}

/** The person lets a stage that ran out of fix rounds go on this often; then the run is stuck. */
const MORE_ROUNDS = 1

/**
 * The person's side of a factory's own stages: they read what the stage recorded for `readMs`, then
 * approve it on its page. A publication is left alone (the run has no forge), and a stage out of fix
 * rounds may try once more. Plan and Verify keep the gate's own approvals. The same reader captures every stop before a decision.
 */
export function stageGateResponder(
  api: Api,
  readMs: number,
  read?: (
    task: string,
    run: ResolvedFactoryRun,
  ) => Promise<{ changes?: boolean; pageDigest?: string }>,
) {
  const opened = new Map<string, number>()
  const extended = new Map<string, number>()
  const post = async (task: string, route: string, body: object) =>
    api(`/api/tasks/${encodeURIComponent(task)}/${route}`, {
      method: "POST",
      body: JSON.stringify(body),
    })
  return async (
    task: string,
    run: ResolvedFactoryRun | null,
    now = Date.now(),
  ): Promise<StageDecision | null> => {
    const hold = stageGateHold(run)
    const blocked = hold === null ? stageBlocked(run) : null
    const held = hold ?? blocked
    if (run === null || held === null) return null
    const { attempt, stage } = held
    const gate = hold?.gate.gateId ?? "rounds"
    const key = `${attempt.attemptId}|${gate}`
    if (!opened.has(key)) opened.set(key, now)
    if (now - (opened.get(key) ?? now) < readMs) return null
    const base = { expectedRevision: run.revision, inputId: crypto.randomUUID() }
    let decision: StageDecision["decision"] = "approved"
    let reply: Response
    if (hold === null) {
      const more = (extended.get(stage.id) ?? 0) + 1
      if (more > MORE_ROUNDS)
        throw new Error(`${stage.displayName} used up its fix rounds again after one more round`)
      extended.set(stage.id, more)
      decision = "fix once more"
      reply = await post(task, "factory-recover", {
        ...base,
        attemptId: attempt.attemptId,
        action: "back",
      })
    } else if (hold.gate.kind === "publish") {
      decision = "declined"
      reply = await post(task, "factory-publish", {
        ...base,
        attemptId: attempt.attemptId,
        gateId: gate,
        approvedHeadDigest: attempt.candidate?.combinedDigest ?? hold.gate.revisionDigest,
        outcome: "declined",
      })
    } else {
      const { changes, pageDigest } = (await read?.(task, run)) ?? {}
      if (changes) decision = "sent back"
      reply = await post(task, "factory-gate", {
        ...base,
        gateKey: {
          runId: run.runId,
          attemptId: attempt.attemptId,
          gateId: gate,
          revisionDigest: hold.gate.revisionDigest,
          candidateDigest: attempt.candidate?.combinedDigest ?? null,
        },
        ...(pageDigest ? { pageDigest } : {}),
        decision: changes ? "changes-requested" : "approved",
      })
    }
    // The agent moved the run meanwhile: the next look decides on what stands then.
    if (reply.status === 409) return null
    if (!reply.ok)
      throw new Error(`${stage.displayName}'s ${gate} decision returned HTTP ${reply.status}`)
    return {
      stage: stage.id,
      visit: attempt.visit,
      gate,
      decision,
      at: new Date(now).toISOString(),
      status: reply.status,
    }
  }
}

// ---------------------------------------------------------------------------- the walk

/** Every round of every stage in order, the ways back it took, and the person's decisions. */
export function factoryWalk(run: ResolvedFactoryRun) {
  const order = run.pinnedSpec.blueprint.stageOrder
  const loops: { from: string; to: string; because: string }[] = []
  const stages = run.attempts.map((attempt) => {
    const taken = attempt.transitionTaken
    const to = taken === undefined ? -1 : order.indexOf(taken.to)
    if (taken !== undefined && to !== -1 && to <= order.indexOf(attempt.stageId))
      loops.push({ from: attempt.stageId, to: taken.to, because: taken.fact ?? taken.reason })
    return {
      stage: attempt.stageId,
      label: attempt.stageLabel,
      visit: attempt.visit,
      status: attempt.status,
      minutes:
        attempt.endedAt === null
          ? null
          : Math.round((attempt.endedAt - attempt.startedAt) / 6000) / 10,
      ...(taken === undefined ? {} : { to: taken.to, because: taken.fact ?? taken.reason }),
      checks: (attempt.checkRecords ?? []).map(
        ({ point, stepId, outcome }) => `${point} ${stepId}: ${outcome}`,
      ),
    }
  })
  const approvals = run.attempts.flatMap((attempt) =>
    attempt.gates.map((gate) => ({
      stage: attempt.stageId,
      visit: attempt.visit,
      gate: gate.gateId,
      state: gate.state,
      ...(gate.decidedBy === undefined ? {} : { by: gate.decidedBy }),
      ...(gate.decidedAt === undefined ? {} : { at: new Date(gate.decidedAt).toISOString() }),
    })),
  )
  return { id: run.factoryId, name: run.factoryName, status: run.status, stages, loops, approvals }
}

/** What keeps a run on a factory from passing, in words: another factory, or one that did not finish. */
export function factoryProblems(choice: FactoryChoice, run: ResolvedFactoryRun | null): string[] {
  if (run === null) return ["the task holds no factory run"]
  return [
    ...(run.factoryId === choice.id
      ? []
      : [`the task started on ${run.factoryId} instead of ${choice.id}`]),
    ...(run.status === "completed" ? [] : [`the ${run.factoryName} run ended ${run.status}`]),
  ]
}

/** The approvals the gate itself must hold a receipt for: only those the factory's stages ask. */
export function askedApprovals(run: ResolvedFactoryRun | null, required: string[]): string[] {
  if (run === null) return required
  const gates = run.attempts.flatMap(({ surface, gates }) =>
    gates.filter(({ state }) => state !== "skipped").map(({ gateId }) => ({ surface, gateId })),
  )
  const stages = Object.values(run.pinnedSpec.blueprint.stages)
  return required.filter((target) =>
    target === "final"
      ? stages.some(
          (stage) =>
            stage.surface === "verify" && Object.values(stage.gates).some((gate) => gate.final),
        )
      : gates.some(({ surface }) => surface === "plan"),
  )
}

/** A factory can ask for Markdown via --output. Only its actual recorded text qualifies. */
export function recordedOutput(run: ResolvedFactoryRun | null, path: string) {
  if (!run || !path.endsWith(".md")) return false
  const info = lstatSync(path)
  if (!info.isFile() || info.size > 80_000) return false
  const text = readFileSync(path, "utf8").trim()
  return (
    text !== "" &&
    run.attempts.some((attempt) => attempt.surface === "stage" && attempt.output === text)
  )
}
