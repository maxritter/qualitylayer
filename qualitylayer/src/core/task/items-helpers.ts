import { createHash } from "node:crypto"
import type { Ctx } from "../../ctx.ts"
import { defaultAnswers, FAMILY_OF, type Item, KIND_LABEL } from "../items.ts"
import { withoutNotes } from "../spans.ts"

export const FINAL = "final"
export const IMAGE = /\.(png|jpe?g|webp|gif)$/i
export const MAX_PICTURES = 6

export const itemHash = (value: unknown, length = 12) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, length)

/** A template's guidance comments are notes to the agent, not content: a section holding only one is empty. */
export const withoutComments = withoutNotes

export const plainText = (text: string) =>
  text
    .replace(/\*\*|__/g, "")
    .replace(/\s+/g, " ")
    .trim()

export const clipText = (text: string, length: number) =>
  text.length <= length ? text : `${text.slice(0, length - 1).trimEnd()}…`

export const humanizeName = (name: string) => {
  const words = name
    .replace(/\.[a-z0-9]+$/i, "")
    .replace(/[-_]+/g, " ")
    .trim()
  return words === "" ? name : words.charAt(0).toUpperCase() + words.slice(1)
}

export type MakeItem = Partial<Item> & Pick<Item, "id" | "step" | "kind" | "what">

export function makeItem(input: MakeItem): Item {
  const family = input.family ?? FAMILY_OF[input.kind]
  const answers = input.answers ?? defaultAnswers(input.kind)
  return {
    family,
    kindLabel: KIND_LABEL[input.kind],
    blocking: false,
    state: "open",
    ...input,
    answers,
  }
}

export async function readOptionalText(ctx: Ctx, path: string): Promise<string> {
  return (await ctx.fs.exists(path)) ? await ctx.fs.readFile(path) : ""
}

/** The rows of a section's markdown table as cells, without its header and separator. */
export function tableCells(section: string): string[][] {
  return section
    .split(/\r?\n/)
    .filter((l) => /^\s*\|/.test(l) && !/^\s*\|[\s:|-]+\|\s*$/.test(l))
    .map((l) =>
      l
        .trim()
        .replace(/^\||\|$/g, "")
        .split("|")
        .map((cell) => plainText(cell)),
    )
}

/** What an item says, for telling whether the agent changed it. */
function digestOf(item: Item): string {
  return itemHash([
    item.kindLabel,
    item.what,
    item.why ?? null,
    item.media ?? null,
    (item.children ?? []).map((c) => c.digest ?? ""),
  ])
}

export function stampItems(items: Item[]): Item[] {
  return items.map((item) => {
    const children = item.children !== undefined ? stampItems(item.children) : undefined
    const next = { ...item, ...(children !== undefined ? { children } : {}) }
    return { ...next, digest: digestOf(next) }
  })
}
