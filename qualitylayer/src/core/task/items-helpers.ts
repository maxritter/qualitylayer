import { createHash } from "node:crypto"
import type { Ctx } from "../../ctx.ts"
import { recordLineTail } from "../docs/record-lines.ts"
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

/** Bullet lines of a section, each with its continuation lines. */
export function bulletsOf(section: string): string[] {
  const out: string[] = []
  for (const raw of section.split(/\r?\n/)) {
    if (/^\s*[-*]\s+/.test(raw)) out.push(raw.replace(/^\s*[-*]\s+/, "").trim())
    else if (raw.trim() !== "" && /^\s+\S/.test(raw) && out.length > 0)
      out[out.length - 1] = `${out[out.length - 1]} ${raw.trim()}`
  }
  return out
}

/** The first sentence of a paragraph, kept short. */
export const firstSentence = (text: string) =>
  clipText(plainText(text).split(/(?<=[.!?])\s/)[0] ?? "", 220)

/** The nearest heading above a line: what a picture is about. */
export function headingAbove(lines: string[], line: number): string | null {
  for (let index = line - 2; index >= 0; index--) {
    const text = lines[index] ?? ""
    const marks = /^#{2,4}/.exec(text)?.[0]
    const title = marks === undefined ? null : recordLineTail(text, marks.length, 1)
    if (title !== null) return plainText(title)
  }
  return null
}

export async function readOptionalText(ctx: Ctx, path: string): Promise<string> {
  return (await ctx.fs.exists(path)) ? await ctx.fs.readFile(path) : ""
}

/** "decision, because reason" or "decision — reason" as a decision and its reason. */
export function splitReason(line: string): [string, string | undefined] {
  const dash = line.match(/^(.+?)\s[—–]\s(.+)$/)
  if (dash?.[1] !== undefined && dash[2] !== undefined) return [dash[1], dash[2]]
  const because = line.match(/^(.+?),\s+(because\b.+)$/i)
  if (because?.[1] !== undefined && because[2] !== undefined) {
    const why = because[2]
    return [because[1], why.charAt(0).toUpperCase() + why.slice(1)]
  }
  return [line, undefined]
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
