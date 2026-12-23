import { writeFile } from "node:fs/promises"
import { join } from "node:path"

/** Preserve output identity and modification times when another build produces the same bytes. */
export async function writeIfChanged(path: string, contents: string | Uint8Array): Promise<void> {
  const current = Bun.file(path)
  const next = Buffer.from(contents)
  if (await current.exists()) if (Buffer.from(await current.arrayBuffer()).equals(next)) return
  await writeFile(path, next)
}

export async function dataUrl(path: string, type: string): Promise<string> {
  return `data:${type};base64,${Buffer.from(await Bun.file(path).arrayBuffer()).toString("base64")}`
}

/** Stylesheet font URLs must resolve locally and leave no external font-file dependency. */
export async function inlineFonts(root: string, css: string): Promise<string> {
  let out = css
  for (const match of css.matchAll(/url\(\s*["']?([^)"']+\.woff2)["']?\s*\)/g)) {
    const file = match[1] as string
    const path = file.startsWith("/") ? file : join(root, "src", "ui", file)
    out = out.replace(match[0], `url("${await dataUrl(path, "font/woff2")}")`)
  }
  if (/url\(\s*["']?[^)"']*\.woff2/.test(out.replace(/data:font\/woff2;base64,[^"]+/g, "")))
    throw new Error("a font in the Cockpit stylesheet was not inlined")
  return out
}
