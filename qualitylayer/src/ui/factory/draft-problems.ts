// What keeps a draft from being saved, as a person reads it. The schema check names one mistake
// several times in its own terms; here a place in a file has one sentence. The agent gets them all.
import type { FactoryDiagnostic } from "../../factory-contracts.ts"
import { humanizeKey } from "./standard-config.ts"

export type PlainProblem = { key: string; words: string; at: string }

/** `/blueprint/stages/verify/gates/final` is Verify; any other place its own last key. */
function placeWords(pointer: string): string {
  const parts = pointer.split("/").filter((part) => part && !/^\d+$/.test(part))
  const stage = parts.lastIndexOf("stages")
  return humanizeKey((stage >= 0 ? parts[stage + 1] : undefined) ?? parts.at(-1) ?? "The factory")
}

function mistakeWords(message: string): string | null {
  const missing = /required property '([^']+)'/.exec(message)?.[1]
  if (missing) return `“${missing}” is missing`
  const extra = /must NOT have .* \(([^)]+)\)$/.exec(message)?.[1]
  if (extra) return `“${extra}” is not a setting it has`
  if (message.includes("allowed values")) return "a value it does not know"
  if (/must be (?:string|number|integer|boolean|array|object)/.test(message))
    return "a value of the wrong kind"
  return null
}

function words({ code, message }: FactoryDiagnostic): string | null {
  if (!code.startsWith("ofs.schema")) return message
  const [pointer = "", ...rest] = message.split(" ")
  const mistake = mistakeWords(rest.join(" "))
  return mistake && `${placeWords(pointer)}: ${mistake}`
}

export function plainProblems(problems: readonly FactoryDiagnostic[]): PlainProblem[] {
  const byPlace = new Map<string, PlainProblem>()
  for (const problem of problems) {
    const at = problem.line ? `${problem.file}:${problem.line}` : problem.file
    const said = words(problem)
    const known = byPlace.get(at)
    // A file named with the place inside it (`factory.yaml#/blueprint/…`) reads as file and line.
    if (!known)
      byPlace.set(at, { key: at, words: said ?? "", at: at.replace(/#[^\s:]*(?: edit \d+)?/, "") })
    else if (!known.words && said) known.words = said
  }
  return [...byPlace.values()].map((problem) => ({
    ...problem,
    words: problem.words || "Cannot be read as it is written",
  }))
}
