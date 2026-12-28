import type { Ctx } from "../../ctx.ts"
import type { DriftBudget, Theme } from "./token-drift.ts"
import { historyKey, NO_HISTORY, readHistory, type TokenHistory } from "./token-history.ts"
import { designStamp, type ProductTokens, productTokens, tokenFiles } from "./tokens.ts"

export type Def = { group: string; colour: boolean; light: string; dark: string | null }

/** The design file's tokens now, and the values it held before (empty without git or history). */
export type Design = { stamp: string; tokens: ProductTokens | null; history: TokenHistory }

/** The histories kept hold at most about this many characters in all. */
export const DRIFT_HISTORY_BYTES = 1024 * 1024

const designs = new Map<string, Design>()
const DESIGNS_KEPT = 64
let designWeight = 0

const weightOf = (design: Design): number => design.history.weight + 200

export async function loadDesign(ctx: Ctx, root: string, stamp: string): Promise<Design> {
  const known = designs.get(root)
  if (known !== undefined && known.stamp === stamp) return known
  const tokens = await productTokens(ctx, root, { fontMode: "none" })
  let history = NO_HISTORY()
  if (tokens !== null && !tokens.empty) {
    const files = await tokenFiles(ctx, root)
    history = await readHistory(ctx, root, { design: tokens.source, palette: files.palette })
  }
  const design: Design = { stamp, tokens, history }
  if (known !== undefined) designWeight -= weightOf(known)
  designs.delete(root)
  designs.set(root, design)
  designWeight += weightOf(design)
  while ((designs.size > DESIGNS_KEPT || designWeight > DRIFT_HISTORY_BYTES) && designs.size > 1) {
    const oldest = designs.keys().next().value as string
    designWeight -= weightOf(designs.get(oldest) as Design)
    designs.delete(oldest)
  }
  return design
}

/** The design file's stamp and the newest commit that touched it or the palette: what a cached answer depends on. */
export async function currentStamp(ctx: Ctx, root: string): Promise<string> {
  const files = await tokenFiles(ctx, root)
  const history = await historyKey(ctx, root, [
    ...files.designs,
    ...(files.palette === null ? [] : [files.palette]),
  ])
  return `${await designStamp(ctx, root, files)}\0${history}`
}

export function stampOf(ctx: Ctx, root: string, budget: DriftBudget | undefined): Promise<string> {
  if (budget === undefined) return currentStamp(ctx, root)
  let stamp = budget.stamps.get(root)
  if (stamp === undefined) {
    stamp = currentStamp(ctx, root)
    budget.stamps.set(root, stamp)
  }
  return stamp
}

/** Every variable a design token can appear as: a colour as `--ql-<name>` and `--<name>`, the rest by name. */
export function definitions(product: ProductTokens): { defs: Map<string, Def>; colours: number } {
  const defs = new Map<string, Def>()
  for (const [name, c] of product.colours) {
    const def = { group: name, colour: true, light: c.light, dark: c.twin ? c.dark : null }
    defs.set(`--ql-${name}`, def)
    defs.set(`--${name}`, def)
  }
  for (const [name, value] of product.others)
    if (!defs.has(name)) defs.set(name, { group: name, colour: false, light: value, dark: null })
  return { defs, colours: product.colours.size }
}

const NOT_COMPARABLE = /(?:\b|^)(?:var|calc|color-mix|env)\(/i

export const comparable = (value: string): boolean =>
  !NOT_COMPARABLE.test(value) && !/!\s*important/i.test(value)

/** The items of a comma list, outside quotes and parentheses. */
function splitList(value: string): string[] {
  const items: string[] = []
  let depth = 0
  let quote = ""
  let from = 0
  for (let i = 0; i < value.length; i++) {
    const c = value[i] as string
    if (quote !== "") {
      if (c === "\\") i++
      else if (c === quote) quote = ""
    } else if (c === '"' || c === "'") quote = c
    else if (c === "(") depth++
    else if (c === ")") depth = Math.max(0, depth - 1)
    else if (c === "," && depth === 0) {
      items.push(value.slice(from, i))
      from = i + 1
    }
  }
  items.push(value.slice(from))
  return items
}

/**
 * A value as it is compared: whitespace collapsed, hex colours lower-cased and expanded, plain zero
 * lengths as `0`, and, in a font list, the outer quotes of each family removed. Nothing else is
 * rewritten.
 */
export function normalise(name: string, value: string): string {
  let text = value
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/\s+/g, " ")
    .trim()
  text = text.replace(/#([0-9a-fA-F]{3,8})(?![0-9a-zA-Z_-])/g, (whole, hex: string) => {
    if (hex.length === 3 || hex.length === 4)
      return `#${[...hex.toLowerCase()].map((c) => c + c).join("")}`
    return hex.length === 6 || hex.length === 8 ? `#${hex.toLowerCase()}` : whole
  })
  text = text.replace(
    /(^|[\s,(/])0(?:\.0+)?(?:px|rem|em|pt|ex|ch|vh|vw)(?=$|[\s,)/])/g,
    (_whole, before: string) => `${before}0`,
  )
  text = text
    .split(",")
    .map((part) => part.trim())
    .join(",")
  if (/^--(?:ql-)?font-/.test(name))
    text = splitList(text)
      .map((item) => item.trim().replace(/^(["'])(.*)\1$/, "$2"))
      .join(",")
  return text
}

export function heldBefore(
  history: TokenHistory,
  def: Def,
  theme: Theme,
  name: string,
  value: string,
): boolean {
  const held = history.values.get(`${theme}\0${def.group}`)
  if (held === undefined) return false
  const mine = normalise(name, value)
  for (const old of held) if (comparable(old) && normalise(name, old) === mine) return true
  return false
}
