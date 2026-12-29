// What a new artifact starts from: the product's own tokens and fonts, read from the project's design
// file, so a first draft already looks like the product instead of a generic sample. Without a design
// file the page keeps scaffold tokens and its comment says so.

import { basename, join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { approvedCheckouts } from "../git/implement-repository.ts"
import type { Task } from "../task/store.ts"
import { findDesignCandidate, productPalette, tokenFiles } from "./tokens-find.ts"
import { fontFaces } from "./tokens-fonts.ts"
import { withPalette } from "./tokens-palette.ts"
import { type Colour, familyOf, type Tree } from "./tokens-parse.ts"

export { tokenFiles } from "./tokens-find.ts"
export { parsePalette } from "./tokens-palette.ts"
export { type Colour, parseDesign } from "./tokens-parse.ts"

export type ProductTokens = {
  /** The design file the tokens were read from, from the repository root. */
  source: string
  colours: Map<string, Colour>
  /** Everything that does not change with the theme: type, radii and spacing, by variable name. */
  others: Map<string, string>
  /** One `@font-face` per selected font file. */
  faces: string[]
  /** Folder starters keep the exact bytes beside their page instead of embedding them. */
  fontFiles?: { name: string; bytes: Uint8Array }[]
  /** The design file exists but holds no tokens: the page keeps the scaffold values and says why. */
  empty: boolean
}

const SCAFFOLD_COLOURS: [string, string, string][] = [
  ["bg", "#ffffff", "#0e1116"],
  ["surface", "#f6f7f9", "#161a21"],
  ["border", "#dfe3e8", "#2a303a"],
  ["text", "#15181d", "#eef1f5"],
  ["muted", "#667085", "#8b95a5"],
  ["accent", "#2563eb", "#6ea8fe"],
]
const SCAFFOLD_OTHERS: [string, string][] = [
  ["--ql-radius-control", "8px"],
  ["--font-sans", 'system-ui, -apple-system, "Segoe UI", sans-serif'],
  ["--font-mono", 'ui-monospace, "SF Mono", Menlo, monospace'],
]

const firstFamily = (stack: string): string =>
  (stack.split(",")[0] ?? "").trim().replace(/^["']|["']$/g, "")

function extractTypographyFamilies(typography: string | Tree | undefined): string[] {
  const roles = typeof typography === "object" ? Object.keys(typography) : []
  return [
    ...new Set(
      roles
        .map((role) => familyOf(typography, role))
        .flatMap((stack) => (stack === null ? [] : [firstFamily(stack)]))
        .filter((family) => /^[A-Za-z0-9][A-Za-z0-9 ]*$/.test(family)),
    ),
  ]
}

/**
 * The product's tokens and fonts from its design file; null when the project has no design file. A
 * design file that holds no tokens (and no later one does) comes back `empty`, so the page can say so.
 */
export async function productTokens(
  ctx: Ctx,
  root: string,
  /** `none`: no font files are read (comparing a page's tokens with the design file needs none). */
  options: { fontMode?: "inline" | "files" | "none" } = {},
): Promise<ProductTokens | null> {
  const candidate = await findDesignCandidate(ctx, root)
  if (candidate === null) return null
  if ("tokenless" in candidate) {
    return {
      source: candidate.tokenless,
      colours: new Map(),
      others: new Map(),
      faces: [],
      empty: true,
    }
  }
  const { source, tree, colours, others } = candidate
  const families = extractTypographyFamilies(tree.typography)
  withPalette(colours, colours.size === 0 ? null : await productPalette(ctx, root))
  const fontFiles: ProductTokens["fontFiles"] = options.fontMode === "files" ? [] : undefined
  const faces = options.fontMode === "none" ? [] : await fontFaces(ctx, root, families, fontFiles)
  return {
    source,
    colours,
    others,
    faces,
    empty: false,
    ...(fontFiles === undefined ? {} : { fontFiles }),
  }
}

/** The same for a task's artifact: where its own checkout has none, from another repository its Plan names. */
export async function taskTokens(
  ctx: Ctx,
  root: string,
  task: Task | null,
  options: Parameters<typeof productTokens>[2],
): Promise<ProductTokens | null> {
  const own = await productTokens(ctx, root, options)
  if (task === null || (own !== null && !own.empty)) return own
  for (const { root: other } of await approvedCheckouts(ctx, task)) {
    const found = await productTokens(ctx, other, options)
    if (found !== null && !found.empty)
      return { ...found, source: `${basename(other)}/${found.source}` }
  }
  return own
}

/**
 * Where the tokens come from and how they stood: the path, change time and size of every design file
 * and of the palette, so a cached comparison knows when the design file changed. Cheap: a folder
 * listing and a few stats.
 */
export async function designStamp(
  ctx: Ctx,
  root: string,
  files?: Awaited<ReturnType<typeof tokenFiles>>,
): Promise<string> {
  const { designs, palette } = files ?? (await tokenFiles(ctx, root))
  const paths = designs.map((source) => join(root, source))
  if (palette !== null) paths.push(join(root, palette))
  const parts: string[] = []
  for (const path of paths) {
    const stamp = await ctx.fs.stat?.(path)
    parts.push(stamp ? `${path}:${stamp.mtimeMs}:${stamp.size}` : `${path}:missing`)
  }
  return parts.join("|")
}

const NO_TWIN = "/* no dark twin in the design file: the light value */"

function formatTokensNote(product: ProductTokens | null): string {
  if (product === null)
    return "Tokens: no design file was found in this repository, so the colours, type and spacing below are scaffold values. Replace them with the product's before you draw."
  if (product.empty)
    return `Tokens: the design file holds no tokens (${product.source} has no colours, type, radii or spacing in its frontmatter), so the colours, type and spacing below are scaffold values. Add the product's tokens to that file, or replace these before you draw.`
  const count = product.faces.length
  const fonts =
    count === 0
      ? "no font file was found, so the page uses the stack"
      : product.fontFiles !== undefined
        ? `${count} font file${count === 1 ? " sits" : "s sit"} beside this page`
        : `${count} font file${count === 1 ? " is" : "s are"} embedded`
  return `Tokens: read from ${product.source}: its colours (a dark twin where the file has one), type, radii and spacing; ${fonts}. Draw with these and add no colour of your own.`
}

/** The variables the App gives a stop's page (ui/steps/stop/page-look.ts), by the scaffold's names. */
const APP_LOOK: Readonly<Record<string, string>> = {
  bg: "ground",
  surface: "soft",
  border: "line",
  text: "text",
  muted: "muted",
  accent: "accent",
}

/**
 * The template with its token placeholders filled: the product's tokens, else the scaffold. A page a
 * person decides on, in a project without a look of its own, takes the App's look around it.
 */
export function withTokens(template: string, product: ProductTokens | null): string {
  const appLook = template.includes("data-ql-proof") && (product === null || product.empty)
  const scaffold = (name: string, value: string) =>
    appLook ? `var(--page-${APP_LOOK[name]}, ${value})` : value
  const colours = new Map<string, Colour>(
    SCAFFOLD_COLOURS.map(([name, light, dark]) => [
      name,
      { light: scaffold(name, light), dark: scaffold(name, dark), twin: true },
    ]),
  )
  const others = new Map<string, string>(SCAFFOLD_OTHERS)
  if (appLook)
    others.set("--page-font", "Geist, system-ui, sans-serif").set("--font-sans", "var(--page-font)")
  if (product !== null) {
    for (const [name, colour] of product.colours) colours.set(name, colour)
    for (const [name, value] of product.others) others.set(name, value)
  }
  const light = [
    ...[...colours].map(([name, c]) => `    --ql-${name}: ${c.light};`),
    ...[...others].map(([name, value]) => `    ${name}: ${value};`),
  ]
  const dark = [...colours].map(
    ([name, c]) => `      --ql-${name}: ${c.dark};${c.twin ? "" : ` ${NO_TWIN}`}`,
  )
  return template
    .replaceAll("{{TOKENS_NOTE}}", formatTokensNote(product))
    .replaceAll("{{FONT_FACES}}", product?.faces.join("\n") ?? "")
    .replaceAll("{{TOKENS_LIGHT}}", light.join("\n"))
    .replaceAll("{{TOKENS_DARK}}", dark.join("\n"))
}
