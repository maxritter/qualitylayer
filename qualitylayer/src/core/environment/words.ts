// What a reviewer and the agent at work are told of the running product.

import type { FactoryStageDef, ResolvedFactoryRun } from "../../factory-contracts.ts"
import type { EnvironmentState, PartState } from "./state.ts"

/** `api 1a2b3c4 with uncommitted changes, panel 9f8e7d6`: the code each part of this task runs on. */
export const ranOn = ({ parts }: Pick<EnvironmentState, "parts">): string =>
  parts.flatMap(({ id, tree }) => (tree ? [`${id} ${tree.words}`] : [])).join(", ")

const about = ({ shared, tree, folder }: PartState): string => {
  if (shared)
    return " (shared with every task on this computer: change only what you made yourself)"
  if (folder === undefined) return ""
  return ` (${tree ? `code ${tree.words}, ` : ""}in ${folder})`
}

/** Where each part answers, and how to sign in. */
export function whereLines({ parts, signIn }: EnvironmentState): string[] {
  return [
    ...parts.map((part) => `- ${part.id}: ${part.open}${about(part)}`),
    ...(signIn?.open ? [`- Sign in at ${signIn.open}`] : []),
    ...(signIn?.run
      ? [
          `- \`${signIn.run}\`, run in \`${signIn.folder}\`, prints a token. Use it and write it nowhere.`,
        ]
      : []),
  ]
}

export const reviewerSection = (state: EnvironmentState): string =>
  [
    "## The running product",
    "It runs on this change, once for every reviewer. Use it the way a person would. Start, stop or restart no part of it.",
    whereLines(state).join("\n"),
    "An address that does not answer says nothing against the change: name what you could not check, and why.",
  ].join("\n\n")

/** For a review that goes on without it. */
export const withoutSection = (down: string): string =>
  `## The running product\n\nIt did not start, so review without it. That is no finding against the change: name what you could not check.\n\n${down}`

/** The agent at work: how it looks at the product itself. Empty where the factory declares none. */
export function agentWords(run: ResolvedFactoryRun, stage: FactoryStageDef | undefined): string {
  if (!run.pinnedSpec.environment || (stage?.surface === "plan" && !stage.needs)) return ""
  const parts = run.pinnedSpec.environment.parts.map(({ id }) => id).join(", ")
  return [
    `**The running product** (${parts}):`,
    stage?.needs ? "this stage needs it." : "",
    "`qualitylayer environment up` starts it on the code in this checkout and prints its addresses; run it again after a change. The reviewers get the same one, and QualityLayer stops it at the end, so start none of its parts by hand.",
  ]
    .filter(Boolean)
    .join(" ")
}
