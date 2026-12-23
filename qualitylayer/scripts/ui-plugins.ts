import { dirname, join } from "node:path"
import type { BunPlugin } from "bun"
import { browserStaticAssetsPlugin } from "./browser-static-assets.ts"
import { fragmentCssPlugin } from "./fragment-css-data.ts"
import { dataUrl } from "./ui-assets.ts"

function compileTailwind(root: string): string {
  const proc = Bun.spawnSync(
    [
      process.execPath,
      join(root, "node_modules/@tailwindcss/cli/dist/index.mjs"),
      "--input",
      join(root, "src/ui/globals.css"),
      "--minify",
    ],
    { cwd: root, stdout: "pipe", stderr: "pipe" },
  )
  if (proc.exitCode !== 0) throw new Error(`tailwindcss failed: ${proc.stderr.toString()}`)
  return proc.stdout.toString()
}

export const inlineCssText: BunPlugin = {
  name: "inline-css-text",
  setup(build) {
    build.onResolve({ filter: /\.css\?inline$/ }, (args) => ({
      path: join(dirname(args.importer), args.path),
      namespace: "inline-css-text",
    }))
    build.onLoad({ filter: /\.css\?inline$/, namespace: "inline-css-text" }, async (args) => ({
      contents: `export default ${JSON.stringify(await Bun.file(args.path.replace(/\?inline$/, "")).text())}`,
      loader: "js",
    }))
  },
}

/** Keep text CSS imports distinct from stylesheet imports, including concurrent builds. */
export function uiPlugins(root: string) {
  const tailwindCss = compileTailwind(root)
  const grammar = fragmentCssPlugin()
  const assets = browserStaticAssetsPlugin()
  const plugins: BunPlugin[] = [
    grammar.plugin,
    assets.plugin,
    inlineCssText,
    {
      name: "tailwind-compiled",
      setup(build) {
        build.onLoad({ filter: /[\\/]src[\\/]ui[\\/]globals\.css$/ }, () => ({
          contents: tailwindCss,
          loader: "css",
        }))
      },
    },
    {
      name: "inline-png",
      setup(build) {
        build.onLoad({ filter: /\.png$/ }, async (args) => ({
          contents: `export default ${JSON.stringify(await dataUrl(args.path, "image/png"))}`,
          loader: "js",
        }))
      },
    },
  ]
  return { plugins, grammar, assets }
}
