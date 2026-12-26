// The last look at a finished page before it leaves: what the cleaner takes out must not be anywhere
// in it, in no spelling and in no file it carries. Finding some refuses the share; it never repairs it.

import { basename, isAbsolute } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { type Bundle, FILE_GROUPS, textOf } from "./bundle.ts"
import { isTextFile } from "./paths.ts"

type Telltale = { what: string; in: (text: string) => boolean }

const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)
const naming = (what: string, pattern: string): Telltale => {
  const found = new RegExp(pattern, "i")
  return { what, in: (text) => found.test(text) }
}

/** `a/b`, also where a script, an address or a page writes the slash its own way. */
const plain = (text: string): string =>
  text.replace(/\\\/|%2f|&#(?:x2f|47);/gi, "/").replaceAll("\\\\", "\\")

const folders = (what: string, paths: readonly (string | undefined)[]): Telltale[] =>
  paths
    .filter((path): path is string => path !== undefined && isAbsolute(path) && path.length > 4)
    .map((path) => naming(what, `${literal(plain(path))}(?![\\w-])`))

/** Names many people have, like `main` or `anna`, say nothing; a name made for this work does. */
const isTelling = (name: string): boolean => name.includes("/") || /\d{4}/.test(name)

async function branches(ctx: Ctx, roots: readonly string[]): Promise<Telltale[]> {
  const names = await Promise.all(
    roots
      .filter((root) => isAbsolute(root))
      .map(async (root) => (await ctx.git.run(root, ["branch", "--show-current"])).stdout.trim()),
  )
  return names
    .filter(isTelling)
    .map((name) => naming("a branch of this project", `(?<![\\w/-])${literal(name)}(?![\\w-])`))
}

function userNames(ctx: Ctx): Telltale[] {
  const names = [ctx.env.get("USER"), ctx.env.get("USERNAME"), basename(ctx.env.get("HOME") ?? "")]
  return [...new Set(names)]
    .filter((name): name is string => name !== undefined && name.length > 1)
    .flatMap((name) => {
      const word = `${literal(name)}(?![\\w-])`
      const own = "your user name on this computer"
      return [
        naming(own, `(?:(?<![\\w.])/(?:Users|home)/|[A-Z]:\\\\Users\\\\|(?<![\\w/])~)${word}`),
        ...(name.length > 5 && /[\d._-]/.test(name) ? [naming(own, `(?<![\\w-])${word}`)] : []),
      ]
    })
}

/** The texts a finished page carries, its packed data among them. */
function textsOf(html: string, { sharedAt: _, lineage: _l, ...bundle }: Bundle): string[] {
  const { files, canvases, documents, designs, ...said } = bundle
  const packed = [files, canvases, documents, designs].flat()
  return [
    html,
    JSON.stringify(said),
    ...packed.filter(({ path }) => isTextFile(path)).map(textOf),
    ...packed.map(({ path }) => path),
  ]
}

/** What of this computer or this work the page still names, in words; null for nothing. */
export async function stillNames(
  ctx: Ctx,
  { roots, page }: { roots: readonly string[]; page: string },
  { html, bundle }: { html: string; bundle: Bundle },
): Promise<string | null> {
  const places = [
    ...folders("this project's folder", roots),
    ...folders("a folder of yours", [ctx.env.get("HOME"), ctx.env.get("USERPROFILE"), ctx.home]),
  ]
  const slug = /^task:([^/]+)\//.exec(page)?.[1]
  const telltales = [
    ...places,
    ...(slug ? [naming("the folder of this task", `(?<![\\w-])${literal(slug)}(?![\\w-])`)] : []),
    ...(await branches(ctx, roots)),
    ...userNames(ctx),
  ]
  const texts = textsOf(html, bundle).map(plain)
  const named = telltales.find((telltale) => texts.some(telltale.in))
  if (named) return named.what
  const binary = FILE_GROUPS.flatMap((group) => bundle[group])
    .filter(({ path }) => !isTextFile(path))
    .map(({ bytes }) => Buffer.from(bytes).toString("latin1"))
  const inside = places.find((place) => binary.some(place.in))
  return inside ? `${inside.what}, inside a picture or a font` : null
}
