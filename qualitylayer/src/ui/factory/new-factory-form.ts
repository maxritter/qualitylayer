// The New factory form as the person filled it in, and the texts it writes or hands to an agent.
import { type FactoryDiscoveryEntry, STANDARD_FACTORY_ID } from "../../factory-contracts.ts"
import { blueprintName } from "./FactoryCards.tsx"

export type NewFactoryPath = "analyze" | "copy" | "template"

export type NewFactoryForm = {
  projectId: string
  name: string
  path: NewFactoryPath
  template: string
}

/** The form survives Escape and closing, until the person creates the factory or discards it. */
let savedForm: NewFactoryForm | null = null

export function keepNewFactoryForm(form: NewFactoryForm): void {
  savedForm = form
}

export function resetNewFactoryForm(): void {
  savedForm = null
}

/** The kept form, or a fresh one, at the repository and built-in it was opened for. */
export function startingForm(
  firstProjectId: string,
  opened: { projectId?: string; template?: string },
): NewFactoryForm {
  const base = savedForm ?? {
    projectId: firstProjectId,
    name: "team-delivery",
    path: "analyze",
    template: "standard",
  }
  return {
    ...base,
    ...(opened.projectId ? { projectId: opened.projectId } : {}),
    ...(opened.template ? { path: "copy", template: opened.template } : {}),
  }
}

/** Mirrors the engine's thin overlay: it inherits every stage, prompt and default of its base. */
export function thinOverlayYaml(name: string, base: FactoryDiscoveryEntry): string {
  const display = name
    .split("-")
    .map((w) => (w ? w[0]?.toUpperCase() + w.slice(1) : w))
    .join(" ")
  const extendsRef =
    base.id === STANDARD_FACTORY_ID ? STANDARD_FACTORY_ID : `ql/blueprint/${blueprintName(base.id)}`
  return [
    `# Extends ${base.name} (${extendsRef}) and inherits everything it does.`,
    `schemaVersion: "0.2.0"`,
    `name: ${display}`,
    `description: ${base.name} for this repository, inheriting its stages and defaults.`,
    `repositories: []`,
    `workerDefaults:`,
    `  model: ql/role`,
    ``,
    `x-qualitylayer:`,
    `  profile: 1`,
    `  kind: ${base.kind}`,
    ``,
    `blueprint:`,
    `  extends: ${extendsRef}`,
    `  x-qualitylayer:`,
    `    requires: "^1"`,
    ``,
  ].join("\n")
}

export function analyzePrompt(name: string, repo: string): string {
  return [
    `Inspect the repository ${repo} and create a QualityLayer factory named "${name}".`,
    `Read AGENTS.md / CLAUDE.md, package.json scripts, .github/workflows, project skills and Project Memory. Never read secrets, never run commands, never commit, never turn on schedules.`,
    `1. Start from \`qualitylayer factory init ${name} --template standard\` (or a closer built-in blueprint).`,
    `2. Add the repository's own checks, reviews and stages in \`.qualitylayer/factories/${name}/\`.`,
    `3. Validate with \`qualitylayer factory validate local/${name}\` until it is valid, then show me the diff.`,
  ].join("\n")
}
