// What the person's words must say before a trigger that is off starts: a yes to one round is none to the
// switch, and a sentence that says no is no yes at all.

import { mentions } from "../../core/run/names-in-words.ts"
import type { Wish } from "../../core/run/person-asked.ts"

/** What people call one, in the App and in triggers.mdx. */
const TRIGGER = ["trigger", "triggers", "automation", "automations", "schedule"]
const START = ["run", "start", "once", "now"]
const REFUSES = ["never", "not", "don't", "stop", "off"]

export function sayingIt(
  purpose: "on" | "once",
  { id, factoryId, alone }: { id: string; factoryId: string; alone: boolean },
): NonNullable<Wish["says"]> {
  const factory = factoryId.split("/").at(-1) ?? factoryId
  // A trigger may itself be called "nightly-run".
  const own = (word: string) => mentions(id, word) || mentions(factory, word)
  const name = alone ? [id, factory] : [id]
  return purpose === "on"
    ? {
        each: [TRIGGER, name],
        such: `Switch on the trigger ${id} of ${factory}.`,
        not: [...REFUSES, "run", "once"].filter((word) => !own(word)),
      }
    : {
        each: [START, name],
        such: `Run the trigger ${id} of ${factory} once.`,
        not: REFUSES.filter((word) => !own(word)),
      }
}
