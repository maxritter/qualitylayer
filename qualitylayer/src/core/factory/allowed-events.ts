// What starts a factory by itself, each schedule and event with the people who may: a fact two versions of
// it are compared by. Browser-safe.
import type { FactorySpec } from "../../factory-contracts.ts"

export function eventsOf(spec: FactorySpec): [string, { where: string; words: string }][] {
  return Object.values(spec.automations)
    .filter((each) => each.enabledInDefinition)
    .flatMap((each) =>
      each.triggers.map((trigger): [string, { where: string; words: string }] => {
        const cron = trigger.schedule?.cron
        const from = cron ? undefined : each.from
        const when = cron
          ? `on the schedule \`${cron}\``
          : `at ${trigger.provider} ${trigger.event.replaceAll("_", " ")}${from ? ` by ${from.join(", ")}` : ""}`
        const { provider, event, filter = {} } = trigger
        return [
          JSON.stringify([each.id, provider, event, filter, cron, cron && spec.timezone, from]),
          { where: each.id, words: `Start by itself ${when}` },
        ]
      }),
    )
}
