// Whether a command takes an approval, a review or a check away from the person, and whether they asked
// for it. An agent's session needs their words for that, in any language; a terminal of their own, a
// script and everything that asks more of the agent need none.

import { type Ctx, ok, type Result } from "../../ctx.ts"
import type { FactorySpec, ResolvedFactoryRun } from "../../factory-contracts.ts"
import type { Config } from "../config-values.ts"
import { harmonize, standardFromSettings } from "../factory/overlay-defaults.ts"
import { chosenParameters } from "../factory/task-settings.ts"
import type { GateMode } from "../flow.ts"
import { shellQuote } from "../shell.ts"
import type { Task } from "../task/store.ts"
import { pinnedGateMode } from "../task/store-create-factory.ts"
import { namesAnother } from "./asked-about.ts"
import { askedInChat, type Said } from "./person-asked.ts"
import { refuse, sessionCaller } from "./session-caller.ts"

type Values = Readonly<Record<string, unknown>>

const REVIEW = ["off", "auto", "always"]
const OPINION = ["off", "risky", "always"]
const SCAN = [false, true]
const PLAN_APPROVAL = "the Plan approval"
/** What the person can give up, with its values from the least care to the most. */
const CARE: Readonly<Record<string, readonly [what: string, levels: readonly unknown[]]>> = {
  planApproval: [PLAN_APPROVAL, ["skip", "ask"]],
  finalApproval: ["the final approval", ["skip", "ask"]],
  independentReview: ["the independent review", REVIEW],
  designReview: ["the design review", REVIEW],
  secondOpinion: ["the second opinion", REVIEW],
  opinionOnPlan: ["the second opinion", OPINION],
  opinionOnChange: ["the second opinion", OPINION],
  securityScans: ["the security scans", REVIEW],
  scanSecrets: ["the security scans", SCAN],
  scanDependencies: ["the security scans", SCAN],
  scanWorkflows: ["the security scans", SCAN],
  scanRiskyCode: ["the security scans", SCAN],
  sonar: ["the SonarQube check", SCAN],
}

/** What is asked for or checked less with `after` than with `before`, in the person's words. */
export function loosened(before: Values, after: Values): string[] {
  const less = Object.entries(CARE).flatMap(([key, [what, levels]]) => {
    const now = levels.indexOf(after[key])
    return now >= 0 && now < levels.indexOf(before[key]) ? [what] : []
  })
  return [...new Set(less)]
}

/** The person's Settings as `loosened` compares them. */
export function careOfSettings(config: Config): Values {
  const { enabled, plan, change } = config.secondOpinion
  return {
    ...standardFromSettings(config),
    opinionOnPlan: enabled ? plan : "off",
    opinionOnChange: enabled ? change : "off",
  }
}

/** The approvals a cadence asks for. */
export const careOfCadence = (approvalCadence: GateMode): Values => harmonize({ approvalCadence })

export const careOfFactory = ({ parameters }: FactorySpec): Values =>
  Object.fromEntries(Object.entries(parameters).map(([id, def]) => [id, def.default]))

/** What a task pinned to this run asks and checks. */
function careOfRun(run: ResolvedFactoryRun): Values {
  const pinned = Object.entries(run.parameters).map(([id, { value }]) => [id, value])
  return {
    ...Object.fromEntries(pinned),
    ...chosenParameters(run),
    ...careOfCadence(pinnedGateMode(run)),
  }
}

/** What a task on `run` gives up beside the same factory as it starts by itself. */
export function loosenedRun(before: ResolvedFactoryRun, run: ResolvedFactoryRun): string[] {
  const less = loosened(careOfRun(before), careOfRun(run))
  // Standard's Plan approval is named already; a factory of their own names its stage.
  if (less.includes(PLAN_APPROVAL)) return less
  const skipped = skippedBy(before)
  return [...less, ...skippedBy(run).filter((each) => !skipped.includes(each))]
}

/** The approvals a factory's own parameters skip, by the stage that asks for each. */
const skippedBy = ({ pinnedSpec, parameters }: ResolvedFactoryRun): string[] =>
  Object.values(pinnedSpec.blueprint.stages).flatMap(({ displayName, id, gates }) =>
    Object.values(gates).flatMap(({ skipWhen }) => {
      if (skipWhen === undefined) return []
      const value = parameters[skipWhen.param]?.value
      const skips = "is" in skipWhen ? value === skipWhen.is : skipWhen.in.some((v) => v === value)
      return skips ? [`the approval in ${displayName || id}`] : []
    }),
  )

const LONG = 200
/** The command as it was typed; a long request is only named. */
export const typedAs = (words: readonly string[]): string =>
  words
    .map((word) => {
      if (word.length > LONG) return '"<the same words>"'
      return /^[\w@%+=:,./~-]+$/.test(word) ? word : shellQuote(word)
    })
    .join(" ")

/**
 * Whether `less` may go: nothing does, no agent asks (null), or the person's message that says so.
 * `acts`: the task it is for, or what a new one is called. Without it, it is a setting: it stays, and
 * words that name one task are not meant for every task.
 */
export async function mayLoosen(
  ctx: Ctx,
  less: readonly string[],
  {
    asked,
    command,
    acts,
  }: {
    asked: string | undefined
    command: string
    acts?: { task?: Task; names?: readonly string[] }
  },
): Promise<Result<Said | null>> {
  if (less.length === 0) return ok(null)
  const caller = sessionCaller(ctx)
  if (!caller.ok || caller.data === null) return caller.ok ? ok(null) : caller
  const what = `gives up ${new Intl.ListFormat("en").format(less)}`
  if (!asked?.trim())
    return refuse(
      `Only the person ${what}. If they said so in this chat, in the request too, quote the whole sentence: \`qualitylayer ${command} --asked "<their exact words>"\`. If not, leave it on.`,
    )
  const lasting = acts === undefined
  const said = await askedInChat(ctx, caller.data, {
    quote: asked,
    what,
    judged: true,
    command,
    lasting,
  })
  const another = said.ok ? await namesAnother(ctx, asked, acts ?? {}) : null
  return another === null
    ? said
    : refuse(
        `They said this of the task “${another}”, so it counts for that task alone. ${lasting ? "A setting is for every task: only the person changes it so, in words that do not name one task, or in the QualityLayer App." : "Ask them whether this one is meant too."}`,
      )
}
