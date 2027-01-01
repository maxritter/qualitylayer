// `qualitylayer factory plan <ref>`: what a change to a factory newly allows, before it counts.

import type { Loosening, Tightening } from "../../core/factory/allowed.ts"
import { canonicalFactoryId } from "../../core/factory/discovery.ts"
import { type FactoryPlan, planFactory } from "../../core/factory/draft-plan.ts"
import type { Ctx, Result } from "../../ctx.ts"
import { bad } from "./factory-cli-shared.ts"
import { repoAt } from "./factory-control-cmds.ts"
import { noDraft } from "./factory-draft-cmds.ts"
import { strictArgs } from "./shared.ts"

export const PLAN_USAGE =
  "qualitylayer factory plan <ref> [--json]   (what its draft newly allows; without a draft, what its files allow beside the last commit)"

const line = ({ where, because }: Loosening | Tightening): string => `  ${because} (${where})`

function nextOf(factory: string, { draft, valid, files, needsWords: words }: FactoryPlan): string {
  if (!valid)
    return `Fix its problems: \`qualitylayer factory validate ${factory}${draft ? " --draft" : ""}\`.`
  if (!draft) {
    if (words) return "An agent's next task on it asks for the person's words."
    return files.length > 0
      ? "These files count from the next task on."
      : `Change it in a draft: \`qualitylayer factory draft begin ${factory}\`.`
  }
  if (files.length === 0) return "The draft is the same as the factory so far: edit its files."
  const save = `qualitylayer factory draft save ${factory}`
  return words
    ? `Show the person what is newly allowed. Once they agree: \`${save} --asked "<their exact words>"\`.`
    : `\`${save}\``
}

export async function handlePlan(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const parsed = strictArgs(args, PLAN_USAGE, { max: 1 })
  if (!parsed.ok) return parsed
  const [ref] = parsed.data.words
  if (!ref) return bad(`usage: ${PLAN_USAGE}`)
  const here = await repoAt(ctx)
  if (!here.ok) return here
  const factory = canonicalFactoryId(ref)
  if (factory.startsWith("ql/")) return noDraft(factory)
  const plan = await planFactory(ctx, here.data, factory)
  if (!plan) return bad(`No factory is called ${ref}. \`qualitylayer factory list\` shows them.`)
  const { compared, files, valid, problems, digest, allows, needsWords } = plan
  const { looser, stricter, unjudged } = allows
  const next = nextOf(factory, plan)
  const unknown = unjudged.map((place) => `${place} (not judged)`)
  return {
    ok: true,
    data: {
      ...{ factory, changed: [...files, ...unknown], looser, stricter },
      ...{ needs_words: needsWords, valid, digest, next },
    },
    terminalText: [
      `${factory}: compared ${compared}.`,
      ...(valid
        ? [looser.length > 0 ? "Newly allowed:" : "Newly allowed: nothing."]
        : ["It has mistakes, so nothing is compared:"]),
      ...problems.map((each) => `  ${each.file}:${each.line ?? 1} ${each.message}`),
      ...looser.map(
        (entry) => `${line(entry)}${needsWords && entry.needs_words ? " · needs their words" : ""}`,
      ),
      ...(stricter.length > 0 ? ["Asks or checks more:", ...stricter.map(line)] : []),
      ...(files.length > 0 ? [`Changed files: ${files.join(", ")}`] : []),
      ...(unjudged.length > 0 ? [`Changed and not judged: ${unjudged.join(", ")}`] : []),
      next,
    ].join("\n"),
  }
}
