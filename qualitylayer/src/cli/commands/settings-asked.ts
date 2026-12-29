// The settings `settings set` changes only with the person's own words: how those words may name each
// one and its new value. Their quoted sentence names both, so words about something else never count.

import { AGENT_NAMES, isNativeAgent } from "../../core/agents/ids.ts"
import { permissionModes } from "../../core/run/launch-permissions.ts"
import type { Wish } from "../../core/run/person-asked.ts"

const PERMISSION = ["permission", "permissions", "prompt", "prompts"]
/** What people call a value, beside the value itself. */
const CALLED: Readonly<Record<string, readonly string[]>> = {
  "perm=bypass": ["without permission prompts", "without prompts", "no permission prompts"],
  "typeFrom=anyPaired": ["any paired browser", "other paired browsers", "all paired browsers"],
  "typeFrom=keyPaired": ["the App and its browsers"],
}

/** One setting as people name it, and the groups of words that tell it apart. */
type Named = { thing: string; each: readonly (readonly string[])[] }

const NAMED = new Map<string, Named>([
  ["perm", { thing: "the permission prompts", each: [PERMISSION] }],
  ["typeFrom", { thing: "who can type in a session", each: [["type", "typing"]] }],
  ["otherAgent.program", { thing: "the program of the other agent", each: [["agent"]] }],
  ["otherAgent.args", { thing: "the arguments of the other agent", each: [["agent"]] }],
  ["customEditor.program", { thing: "the program of the editor", each: [["editor"]] }],
  ["customEditor.args", { thing: "the arguments of the editor", each: [["editor"]] }],
  ["terminal.shell.program", { thing: "the terminal's shell", each: [["shell"]] }],
])

const AGENT_THINGS = new Map([
  ["command", { thing: "the command", each: [] }],
  ["args", { thing: "the arguments", each: [] }],
  ["permMode", { thing: "the permission mode", each: [PERMISSION] }],
])

function named(key: string): Named | null {
  const [, agent, part = ""] = /^agents\.([a-z-]+)\.([a-zA-Z]+)$/.exec(key) ?? []
  const of = AGENT_THINGS.get(part)
  if (!isNativeAgent(agent) || !of) return NAMED.get(key) ?? null
  const name = AGENT_NAMES[agent]
  return { thing: `${of.thing} of ${name}`, each: [[name], ...of.each] }
}

function valueWords(key: string, value: unknown): string[] {
  const text = Array.isArray(value) ? value.join(" ") : String(value)
  if (text.trim() === "") return ["default", "nothing"]
  const [, agent] = key.split(".")
  const modes = key.endsWith(".permMode") && isNativeAgent(agent) ? permissionModes(agent) : []
  const label = modes.find((mode) => mode.id === value)?.label
  return [...(label ? [label] : []), text, ...(CALLED[`${key}=${text}`] ?? [])]
}

/** What the person has to have said for this value; null when the key is no single setting of these. */
export function wishFor(key: string, value: unknown): Pick<Wish, "what" | "says"> | null {
  const setting = named(key)
  if (setting === null) return null
  const values = valueWords(key, value)
  return {
    what: `changes ${setting.thing}`,
    says: {
      each: [...setting.each, values],
      such: `Set ${setting.thing} to ${values[0]}.`,
    },
  }
}
