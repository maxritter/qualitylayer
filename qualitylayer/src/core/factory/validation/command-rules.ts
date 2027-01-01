// What a factory brings of its own beside its stages: commands, setup, scripts, skills and the time zone.
import { BUILTIN_CHECKS } from "../check-names.ts"
import { EXT, type Fields, isText, listOf } from "../document-values.ts"
import { didYouMean } from "../near-name.ts"
import { scriptPaths } from "../own-scripts.ts"
import { recordOrEmpty } from "../plain-record.ts"
import type { RuleContext } from "./context.ts"
import { addDiag } from "./diagnostics.ts"

const ROOT = `factory.yaml#/${EXT}`

/** A command that leaves the factory's folder, or names a script of it that is not there. */
function checkScripts({ model, out }: RuleContext, command: string, where: string): void {
  const outside = /(?:^|[;&|]\s*)(\.\.\/\S+)/.exec(command)?.[1]
  const paths = scriptPaths(command)
  const climbs = outside ?? paths.find((path) => path.split("/").includes(".."))
  if (climbs !== undefined) {
    addDiag(
      out,
      "ql.script",
      where,
      `${climbs} lies outside the factory's folder: put the script into its scripts/ folder`,
    )
    return
  }
  for (const path of paths) {
    if (model.has(path)) continue
    const meant = didYouMean(path, model.scripts)
    if (meant) addDiag(out, "ql.script", where, `no ${path} in this factory.${meant}`)
  }
}

function checkTimezone({ out }: RuleContext, zone: unknown): void {
  if (!isText(zone)) return
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone })
  } catch {
    const meant = didYouMean(zone, Intl.supportedValuesOf("timeZone"))
    addDiag(
      out,
      "ql.timezone",
      `${ROOT}/timezone`,
      `"${zone}" is no time zone.${meant || " Write one such as Europe/Berlin."}`,
    )
  }
}

function checkSkills({ model, out }: RuleContext): void {
  for (const { name, description, file } of model.skills)
    if (description.trim() === "")
      addDiag(out, "ql.skill", file, `${name} needs a description: an agent opens a skill by it`)
  for (const name of model.skillFolders)
    if (!model.skills.some((skill) => skill.name === name))
      addDiag(out, "ql.skill", `skills/${name}/`, "a skill is a folder with a SKILL.md")
}

const runsOf = ({ root, suites, stages }: RuleContext): [string, unknown][] => [
  [`${ROOT}/setup`, root.setup],
  ...Object.entries(recordOrEmpty(root.commands)).map(([name, run]): [string, unknown] => [
    `${ROOT}/commands/${name}`,
    run,
  ]),
  ...Object.entries(suites).flatMap(([id, suite]) =>
    listOf(recordOrEmpty(suite).steps).map((step, at): [string, unknown] => [
      `${ROOT}/checks/suites/${id}/steps/${at}`,
      (step as Fields | null)?.run,
    ]),
  ),
  ...stages.map(({ stage, path }): [string, unknown] => [
    `factory.yaml#${path}`,
    recordOrEmpty(stage[EXT]).work,
  ]),
]

export function checkOwnCommands(context: RuleContext): void {
  const { root, out, model } = context
  for (const name of Object.keys(recordOrEmpty(root.commands)))
    if (BUILTIN_CHECKS.some((check) => check === name))
      addDiag(
        out,
        "ql.command-name",
        `${ROOT}/commands/${name}`,
        `"${name}" is a check QualityLayer has: give your command another name`,
      )
  for (const [where, command] of runsOf(context)) {
    const suite = where.split("/")[4]
    // A command used by name is checked once, where it is written.
    if (isText(command) && !(suite && Object.hasOwn(model.parts.suites, suite)))
      checkScripts(context, command, where)
  }
  checkTimezone(context, root.timezone)
  checkSkills(context)
}
