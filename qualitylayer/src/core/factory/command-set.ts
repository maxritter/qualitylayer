import type { FactorySpec, FactorySuiteStep } from "../../factory-contracts.ts"
import { byCode } from "../code-order.ts"
import { type RawTreeFile, sha256Text } from "./components/digest.ts"
import { recordOrEmpty } from "./plain-record.ts"
import { parseYamlCst } from "./yaml-cst.ts"

/** The command a suite step brings; null when it runs one of QualityLayer's own checks. */
function ownCommandOf(step: FactorySuiteStep): string | null {
  if (step.kind === "custom") return step.run
  return (step.kind === "builtin" && step.use === "sonar" && step.with?.command) || null
}

const suiteCommands = (spec: FactorySpec): string[] =>
  Object.values(spec.suites).flatMap((suite) =>
    suite.steps.flatMap((step) => {
      const command = ownCommandOf(step)
      return command === null ? [] : [`${suite.id}:${step.id}:${command}`]
    }),
  )

/** The runner files of a factory, parsed: `runners/<name>.yaml`. */
export const runnerDocuments = (
  rawFiles: Record<string, RawTreeFile>,
): { relPath: string; runner: Record<string, unknown> }[] =>
  Object.entries(rawFiles)
    .filter(([relPath]) => relPath.startsWith("runners/") && relPath.endsWith(".yaml"))
    .map(([relPath, file]) => ({
      relPath,
      runner: recordOrEmpty(parseYamlCst(file.content, relPath, []).value),
    }))

const runnerCommands = (rawFiles: Record<string, RawTreeFile>): string[] =>
  runnerDocuments(rawFiles)
    .filter(({ runner }) => Array.isArray(runner.setupCommands))
    .map(({ relPath, runner }) => `${relPath}:${JSON.stringify(runner.setupCommands)}`)

/** The commands a repository factory brings, as the one thing a person allows on this computer. */
export function commandSetDigest(
  spec: FactorySpec,
  rawFiles: Record<string, RawTreeFile>,
): {
  hasCustomCommands: boolean
  digest: string
  summary: string
} {
  const commands = [...suiteCommands(spec), ...runnerCommands(rawFiles)].sort(byCode)
  // `suite:step:` in front of a command names its place; the person allows the command itself.
  const runs = commands.map((command) => command.replace(/^[^:]*:[^:]*:/, ""))
  return {
    hasCustomCommands: commands.length > 0,
    digest: sha256Text(commands.join("\n")),
    summary: `This factory runs ${runs.join(" · ")}`,
  }
}
