// The one line beside New task's main button: what is still missing, in the order of the card
// ("Describe the feature and choose a project to start."), then whatever else stops it.

export type StartHintInput = {
  /** "feature" or "bug": the word the request is named by. */
  noun: string
  /** What an empty request asks for instead of "describe the <noun>": an existing plan's own words. */
  need?: string
  empty: boolean
  /** Why a shared plan is not there yet, or null. */
  hold?: string | null
  /** The agent runs in QualityLayer; the prompt for another agent needs no project. */
  inApp: boolean
  /** A project folder is chosen and it exists. */
  hasProject: boolean
  /** Why the branch cannot start, or null. */
  branchProblem: string | null
  choosingFolder: boolean
  canStart: boolean
}

const sentence = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`

export function startHint(input: StartHintInput): string | null {
  const missing = [
    input.empty ? (input.need ?? `describe the ${input.noun}`) : null,
    input.inApp && !input.hasProject ? "choose a project" : null,
  ].filter((need) => need !== null)
  if (missing.length > 0) return sentence(`${missing.join(" and ")} to start.`)
  if (input.hold || !input.inApp) return input.hold ?? null
  if (input.branchProblem !== null) return input.branchProblem
  if (input.choosingFolder) return "Finish choosing the folder first."
  return input.canStart
    ? null
    : "This browser can watch and stop. Start from the App or a browser it opened."
}
