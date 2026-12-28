import { basename, dirname, join } from "node:path"
import type { Ctx } from "../../ctx.ts"

/** A family name as a file name spells it: lower case, letters and digits only. */
const squash = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]/g, "")

const FONT_MAX_BYTES = 1_000_000

async function listRepoFontFiles(ctx: Ctx, root: string): Promise<Map<string, string>> {
  const files = new Map<string, string>()
  const listed = await ctx.git.run(root, [
    "ls-files",
    "-z",
    "--cached",
    "--others",
    "--exclude-standard",
    "--",
    "*.woff2",
  ])
  if (listed.code !== 0) return files
  for (const path of listed.stdout.split("\0").sort((a, b) => a.localeCompare(b))) {
    const folders = path.split("/").slice(0, -1)
    if (
      path !== "" &&
      folders.some((f) => f.toLowerCase() === "fonts") &&
      !files.has(basename(path))
    )
      files.set(basename(path), path)
  }
  return files
}

function ownerFamilyOf(fileName: string, families: string[]): string | undefined {
  const squashedName = squash(fileName)
  return families
    .filter((f) => squashedName.startsWith(squash(f)))
    .sort((a, b) => squash(b).length - squash(a).length)[0]
}

function resolveFontUrl(
  name: string,
  bytes: Uint8Array,
  fontFiles: { name: string; bytes: Uint8Array }[] | undefined,
): string {
  if (fontFiles === undefined)
    return `data:font/woff2;base64,${Buffer.from(bytes).toString("base64")}`
  let local = /^[A-Za-z0-9][A-Za-z0-9._-]*\.woff2$/.test(name)
    ? name
    : `font-${fontFiles.length + 1}.woff2`
  let suffix = 0
  while (fontFiles.some((file) => file.name.toLowerCase() === local.toLowerCase()))
    local = `font-${fontFiles.length + 1}-${++suffix}.woff2`
  fontFiles.push({ name: local, bytes })
  return local
}

/** The folders with a `package.json`, the root first: each may have its own `node_modules`. */
async function packageFolders(ctx: Ctx, root: string): Promise<string[]> {
  const listed = await ctx.git.run(root, [
    "ls-files",
    "-z",
    "--cached",
    "--others",
    "--exclude-standard",
    "--",
    ":(glob)**/package.json",
  ])
  const paths = listed.code === 0 ? listed.stdout.split("\0") : []
  const folders = paths.filter((path) => basename(path) === "package.json").map(dirname)
  return [...new Set([".", ...folders.sort((a, b) => a.localeCompare(b))])]
}

type FontFile = { name: string; path: string; weight: string }

const ANY_WEIGHT = "100 900"
const STATIC_WEIGHTS = ["400", "500", "600", "700"]

/**
 * A family installed as a Fontsource package: its variable file, else the usual weights. Only the Latin
 * upright files, so a page does not carry every script the package holds.
 */
async function packagedFont(
  ctx: Ctx,
  root: string,
  folders: string[],
  family: string,
): Promise<FontFile[]> {
  const slug = family
    .replace(/ variable$/i, "")
    .trim()
    .toLowerCase()
    .replace(/ +/g, "-")
  const variable = [{ name: `${slug}-latin-wght-normal.woff2`, weight: ANY_WEIGHT }]
  const fixed = STATIC_WEIGHTS.map((weight) => ({
    name: `${slug}-latin-${weight}-normal.woff2`,
    weight,
  }))
  for (const [scope, files] of [
    ["@fontsource-variable", variable],
    ["@fontsource", fixed],
  ] as const)
    for (const folder of folders) {
      const held = join(root, folder, "node_modules", scope, slug, "files")
      const found: FontFile[] = []
      for (const file of files) {
        const path = join(held, file.name)
        if (await ctx.fs.exists(path)) found.push({ ...file, path })
      }
      if (found.length > 0) return found
    }
  return []
}

/**
 * `@font-face` rules for the `.woff2` files under any `fonts/` folder of the repository whose name
 * starts with a family's lower-cased name; a file belongs to the longest family name it starts with,
 * so `geist-mono-latin.woff2` is Geist Mono's and never Geist's. A family without one is looked for
 * among the installed Fontsource packages.
 */
export async function fontFaces(
  ctx: Ctx,
  root: string,
  families: string[],
  fontFiles?: { name: string; bytes: Uint8Array }[],
): Promise<string[]> {
  if (families.length === 0 || ctx.fs.readBytes === undefined) return []
  const files = await listRepoFontFiles(ctx, root)
  const faces: string[] = []
  let folders: string[] | undefined
  for (const family of families) {
    let own: FontFile[] = [...files]
      .filter(([name]) => ownerFamilyOf(name, families) === family)
      .map(([name, path]) => ({ name, path: join(root, path), weight: ANY_WEIGHT }))
    if (own.length === 0) {
      folders ??= await packageFolders(ctx, root)
      own = await packagedFont(ctx, root, folders, family)
    }
    for (const { name, path, weight } of own) {
      const bytes = await ctx.fs.readBytes(path)
      if (bytes.length === 0 || bytes.length > FONT_MAX_BYTES) continue
      const url = resolveFontUrl(name, bytes, fontFiles)
      faces.push(
        `  @font-face {\n    font-family: "${family}";\n    src: url(${url}) format("woff2");\n    font-weight: ${weight};\n    font-style: normal;\n    font-display: swap;\n  }`,
      )
    }
  }
  return faces
}
