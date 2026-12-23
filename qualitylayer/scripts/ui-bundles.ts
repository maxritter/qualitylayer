import { mkdir, mkdtemp, rm } from "node:fs/promises"
import { basename, join } from "node:path"
import type { BunPlugin } from "bun"
import { buildReactRuntime } from "../src/server/react-runtime.ts"
import { TERMINAL_FONTS, terminalFontSource } from "../src/ui/agent-window/fonts.ts"
import { appendSonnerCss } from "./browser-static-assets.ts"
import { buildDiffBundles } from "./diffs-bundle.ts"
import { inlineFonts, writeIfChanged } from "./ui-assets.ts"
import { uiPlugins } from "./ui-plugins.ts"

type BuildResult = Awaited<ReturnType<typeof Bun.build>>

async function output(result: BuildResult, suffix: string, label: string): Promise<string> {
  const artifact = result.outputs.find((entry) => entry.path.endsWith(suffix))
  if (!result.success || artifact === undefined) {
    for (const log of result.logs) console.error(log)
    throw new Error(`${label} failed to build (${suffix} output missing)`)
  }
  return artifact.text()
}

type Script = {
  root: string
  entry: string
  minify: boolean
  label: string
  outdir?: string
  plugins?: BunPlugin[]
  naming?: { entry: string; asset: string }
}

async function script(options: Script): Promise<string> {
  const result = await Bun.build({
    entrypoints: [join(options.root, options.entry)],
    outdir: options.outdir,
    target: "browser",
    format: "esm",
    minify: options.minify,
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    plugins: options.plugins,
    naming: options.naming,
  })
  return output(result, ".js", options.label)
}

/** Embed the exact graph Bun emitted. Serve only these hashed module URLs, never a request path on disk. */
async function writeRouteChunks(result: BuildResult, dir: string) {
  const modules = result.outputs.filter((o) => o.kind === "chunk" && o.path.endsWith(".js"))
  const imports: string[] = []
  const entries: string[] = []
  for (const [index, entry] of modules.entries()) {
    const name = basename(entry.path)
    if (!/^app-[a-zA-Z0-9_-]+\.js$/.test(name)) throw new Error("Unexpected App chunk name")
    const file = `route-${index}.js.bundle`
    await writeIfChanged(join(dir, file), await entry.text())
    imports.push(`import chunk${index} from "./${file}" with {type:"file"};`)
    entries.push(`["/${name}",chunk${index}]`)
  }
  await writeIfChanged(
    join(dir, "route-chunks.generated.js"),
    [...imports, `export const routeChunks = new Map([${entries.join(",")}]);`].join("\n"),
  )
}

async function browserAssets(root: string, tmp: string, minify: boolean): Promise<void> {
  const uiOut = join(root, "src/server/ui")
  const { plugins, grammar, assets } = uiPlugins(root)
  const main = await Bun.build({
    entrypoints: [join(root, "src/ui/main.tsx")],
    outdir: tmp,
    target: "browser",
    format: "esm",
    minify,
    splitting: true,
    naming: { entry: "app.[ext]", chunk: "app-[hash].[ext]", asset: "[name].[ext]" },
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    plugins,
  })
  const js = await output(main, "app.js", "the Cockpit SPA")
  await mkdir(uiOut, { recursive: true })
  await writeRouteChunks(main, uiOut)
  // Bun finishes lazy stylesheets in parallel. Give the cascade and checksums a stable order.
  const pageCss = await Promise.all(
    main.outputs
      .filter((o) => o.path.endsWith(".css") && basename(o.path) !== "app.css")
      .sort((a, b) => basename(a.path).localeCompare(basename(b.path), "en"))
      .map((o) => o.text()),
  )
  const stylesheet = appendSonnerCss(
    [await output(main, "app.css", "the Cockpit SPA"), ...new Set(pageCss)].join("\n"),
    assets.css,
  )
  assets.assertUsed()
  await writeIfChanged(join(uiOut, "app.js.bundle"), js)
  await writeIfChanged(join(uiOut, "app.css.bundle"), await inlineFonts(root, stylesheet))

  const common = { root, minify }
  await writeIfChanged(
    join(uiOut, "mermaid.js.bundle"),
    await script({
      ...common,
      entry: "src/ui/reader/mermaid-entry.ts",
      label: "the Cockpit's diagram script",
    }),
  )
  await writeIfChanged(
    join(uiOut, "document-export.js.bundle"),
    await script({
      ...common,
      entry: "src/ui/export/document-entry.ts",
      label: "the document export script",
      outdir: join(tmp, "document-export"),
      plugins,
    }),
  )
  const fragments = await script({
    ...common,
    entry: "src/ui/reader/fragments-entry.ts",
    label: "the Cockpit's fragment script",
    outdir: join(tmp, "fragments"),
    plugins,
  })
  grammar.assertUsed()
  await writeIfChanged(join(uiOut, "fragments.js.bundle"), fragments)
  await writeIfChanged(
    join(uiOut, "terminal.js.bundle"),
    await script({
      ...common,
      entry: "src/ui/agent-window/xterm-view.ts",
      label: "the agent's terminal script",
    }),
  )
  await buildDiffBundles(uiOut, minify, writeIfChanged)
  for (const font of TERMINAL_FONTS)
    await writeIfChanged(
      join(uiOut, `${font.file}.bundle`),
      new Uint8Array(await Bun.file(join(root, terminalFontSource(font))).arrayBuffer()),
    )
  await writeIfChanged(join(uiOut, "react-runtime.js.bundle"), await buildReactRuntime())
  await writeIfChanged(
    join(uiOut, "tour.js.bundle"),
    await script({
      ...common,
      entry: "src/ui/tour/entry.tsx",
      label: "the Cockpit's tour script",
      outdir: join(tmp, "tour"),
      naming: { entry: "tour.[ext]", asset: "[name].[ext]" },
      plugins,
    }),
  )
}

export async function buildUi(root: string, minify: boolean): Promise<void> {
  const dist = join(root, "dist")
  await mkdir(dist, { recursive: true })
  const tmp = await mkdtemp(join(dist, ".ui-"))
  try {
    await browserAssets(root, tmp, minify)
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
}
