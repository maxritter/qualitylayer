/** The request a person takes to their own agent: it changes the factory's files in the repository. */
export function refinePrompt(input: {
  factoryId: string
  relDir: string
  stageName?: string
  goal: string
}): string {
  return [
    `Refine the QualityLayer factory "${input.factoryId}" in ${input.relDir}/.`,
    ...(input.stageName ? [`Stage: ${input.stageName}.`] : []),
    `Requested change: ${input.goal.trim() || "…"}`,
    `Run \`qualitylayer factory validate ${input.factoryId}\` after every edit and show me the diff before anything is committed.`,
  ].join("\n")
}
