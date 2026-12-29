import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import type { BunPlugin } from "bun"

const SONNER_SOURCE_SHA256 = "f04470f1daac31d00185b2361b4da0c7b25e51dbec0f13f785ce8ccc68211a9a"
const SONNER_CSS_SHA256 = "4ad11a5feb1ee984bba6a8f3af330803429a5fdcc5ffccc086f4176407b97a96"
const digest = (value: string) => createHash("sha256").update(value).digest("hex")

/** Browser callers use agent records; their developer documentation stays in the source and CLI. */
export function browserAgentCatalog(source: string): string {
  const catalog = JSON.parse(source) as Record<string, unknown>
  if (!catalog || Array.isArray(catalog) || typeof catalog._comment !== "string")
    throw new Error("Unexpected agent catalog documentation")
  const { _comment, ...agents } = catalog
  return JSON.stringify(agents)
}

/** Sonner 2.0.8's exact injected stylesheet, moved after the App's CSS without changing its rules. */
export function externalSonnerCss(source: string): { script: string; css: string } {
  if (digest(source) !== SONNER_SOURCE_SHA256)
    throw new Error("Sonner source changed; review its stylesheet injection before bundling")
  const lines = source.split("\n")
  const calls = lines.flatMap((line, index) => (line.startsWith("__insertCSS(") ? [index] : []))
  const at = calls[0]
  const line = at === undefined ? undefined : lines[at]
  if (calls.length !== 1 || at === undefined || !line?.endsWith(");"))
    throw new Error("Expected one literal Sonner stylesheet injection")
  const css: unknown = JSON.parse(line.slice("__insertCSS(".length, -2))
  if (typeof css !== "string" || digest(css) !== SONNER_CSS_SHA256)
    throw new Error("Sonner stylesheet differs from the reviewed injection")
  lines.splice(at, 1)
  return { script: lines.join("\n"), css }
}

export function appendSonnerCss(stylesheet: string, css: string): string {
  if (digest(css) !== SONNER_CSS_SHA256 || stylesheet.includes("[data-sonner-toaster][dir=ltr]"))
    throw new Error("Sonner stylesheet is missing, changed or already included")
  return `${stylesheet}\n${css}`
}

/** Only the browser builds use these substitutions; native/CLI catalog reads remain unchanged. */
export function browserStaticAssetsPlugin(): {
  plugin: BunPlugin
  css: string
  assertUsed(): void
} {
  const entry = join(
    dirname(Bun.resolveSync("sonner/dist/styles.css", import.meta.dir)),
    "index.mjs",
  )
  const sonner = externalSonnerCss(readFileSync(entry, "utf8"))
  const catalog = join(import.meta.dir, "../src/core/agents/agents.json")
  let usedSonner = false
  let usedCatalog = false
  return {
    css: sonner.css,
    plugin: {
      name: "browser-static-assets",
      setup(build) {
        build.onLoad({ filter: /[\\/]sonner[\\/]dist[\\/]index\.mjs$/ }, (args) => {
          if (args.path !== entry) throw new Error("Unexpected Sonner browser entry")
          usedSonner = true
          return { contents: sonner.script, loader: "js" }
        })
        build.onLoad({ filter: /[\\/]core[\\/]agents[\\/]agents\.json$/ }, (args) => {
          if (args.path !== catalog) throw new Error("Unexpected browser agent catalog")
          usedCatalog = true
          return { contents: browserAgentCatalog(readFileSync(catalog, "utf8")), loader: "json" }
        })
      },
    },
    assertUsed() {
      if (!usedSonner || !usedCatalog)
        throw new Error("Browser stylesheet/catalog substitutions were not both used")
    },
  }
}
