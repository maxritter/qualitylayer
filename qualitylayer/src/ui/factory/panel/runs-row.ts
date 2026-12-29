// How a factory runs, as a row of its settings: beside the person, or in the background by an agent.
import type { FactoryParameterDef, FactorySpec } from "../../../factory-contracts.ts"
import { RUNS_KEY } from "../factory-yaml-edit.ts"

const RUNS: Extract<FactoryParameterDef, { type: "enum" }> = {
  id: RUNS_KEY,
  type: "enum",
  label: "Runs",
  description:
    "Supervised: every run is in the App and waits for your approval. Background: an agent works through the stages alone, and its results stand only under Runs.",
  choices: [
    { value: "supervised", label: "Supervised", icon: "hand" },
    { value: "background", label: "Background", icon: "bot" },
  ],
  default: "supervised",
  scope: "preset",
  locked: false,
  advanced: false,
}

/** The spec with that choice among its settings; a schedule always runs alone, so it has none. */
export function withRuns(spec: FactorySpec): FactorySpec {
  if (spec.kind === "automation" || spec.parameters[RUNS_KEY]) return spec
  const runs = { ...RUNS, default: spec.background ? "background" : "supervised" }
  return { ...spec, parameters: { [RUNS_KEY]: runs, ...spec.parameters } }
}
