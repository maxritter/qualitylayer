// The commands the approval covers for QualityLayer to run: each slice's
// `**Validation:** automated: …`, each card's `verify:` line, the Plan's
// `**Project checks:**` line (tests, lint, types, build) and its Done means steps.
// Nothing else is ever run by the CLI.

import { proofList } from "./acceptance.ts"
import { allTasks, type Outline, type OutlineTask, type Slice } from "./outline.ts"
import type { ProofStep } from "./proof-list.ts"

/** Every backticked span of a text, trimmed, in order. */
export function backticked(text: string): string[] {
  return [...text.matchAll(/`([^`]+)`/g)].map((m) => (m[1] ?? "").trim()).filter((c) => c !== "")
}

/** The automated commands of a slice's Validation line: the part before `manual:`. */
export function sliceCommands(slice: Pick<Slice, "validation">): string[] {
  const start = slice.validation.search(/automated:/i)
  if (start < 0) return backticked(slice.validation.split(/manual:/i)[0] ?? "")
  const tail = slice.validation.slice(start + "automated:".length).trimStart()
  const manual = tail.search(/manual:/i)
  if (manual < 0) return backticked(tail)
  let end = manual
  while (end > 0 && /\s/.test(tail[end - 1] ?? "")) end--
  if (tail[end - 1] === "·") end--
  return backticked(tail.slice(0, end))
}

/** A card's `verify:` commands, from its Done when. */
export function taskCommands(task: Pick<OutlineTask, "dod">): string[] {
  return task.dod.flatMap((line) => {
    const verify = line.match(/^verify:\s*((?:\S.*)?)$/i)?.[1]
    return verify !== undefined ? backticked(verify) : []
  })
}

/** Explicit red commands only; old cards keep their verify commands for test-first. */
export function taskRedCommands(task: Pick<OutlineTask, "redCheck">): string[] {
  return backticked(task.redCheck ?? "")
}

/**
 * The commands named after `**Project checks:**`: what `done` runs. The line stands in the Plan; a
 * Plan of 16.0 has it in its agents' file, so every such line counts.
 */
export function projectChecks(details: string): string[] {
  const lines = [...details.matchAll(/^\*\*Project checks:\*\*(.*)$/gim)]
  return [...new Set(lines.flatMap((line) => backticked(line[1] ?? "")))]
}

/** The backticked commands in the Action cell of a step of the Plan's Done means. */
export function stepCommands(step: Pick<ProofStep, "action">): string[] {
  return backticked(step.action)
}

export type ApprovedCommands = {
  /** By slice number. */
  slices: Record<string, string[]>
  /** By task id. */
  tasks: Record<string, string[]>
  /** Optional focused test-first commands, separate from normal verification. */
  redTasks?: Record<string, string[]>
  all: string[]
  /** The commands in each step of the Plan's Done means, by step id (`A1`). */
  proof: Record<string, string[]>
}

/** Every command the Plan and the cards name, as the approval records them. */
export function commandsOf(details: string, outline: Outline): ApprovedCommands {
  const red = Object.fromEntries(
    allTasks(outline).flatMap((task): [string, string[]][] => {
      const commands = taskRedCommands(task)
      return commands.length ? [[task.id, commands]] : []
    }),
  )
  const plan = proofList(details)
  return {
    slices: Object.fromEntries(outline.slices.map((s) => [String(s.n), sliceCommands(s)])),
    tasks: Object.fromEntries(allTasks(outline).map((t) => [t.id, taskCommands(t)])),
    ...(Object.keys(red).length ? { redTasks: red } : {}),
    all: projectChecks(details),
    proof: Object.fromEntries(plan.steps.map((step) => [step.id, stepCommands(step)])),
  }
}
