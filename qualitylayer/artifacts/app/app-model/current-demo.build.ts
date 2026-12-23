import { resolve } from "node:path"
import { inlineFonts, writeIfChanged } from "../../../scripts/ui-assets.ts"
import { uiPlugins } from "../../../scripts/ui-plugins.ts"

// Pass an output path to write a self-contained local HTML copy of the current moments.
const folder = import.meta.dirname
const root = resolve(folder, "../../..")
const { plugins } = uiPlugins(root)
const result = await Bun.build({
  entrypoints: [resolve(folder, "current-demo.tsx")],
  target: "browser",
  format: "iife",
  minify: true,
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  plugins,
})
if (!result.success) throw new Error(result.logs.join("\n"))
const script = result.outputs.find((file) => file.path.endsWith(".js"))
const stylesheet = result.outputs.find((file) => file.path.endsWith(".css"))
if (!script || !stylesheet) throw new Error("The source App demo did not produce its local assets")
const js = await script.text()
const css = await inlineFonts(root, await stylesheet.text())
// An artifact file may hold 10 MiB and the App is larger, so the bundle is stored compressed and unpacked by the page.
const packed = Buffer.from(Bun.gzipSync(js, { level: 9 })).toString("base64")
await writeIfChanged(
  resolve(folder, "current-demo.bundle.js"),
  `void (async () => {
  const bytes = Uint8Array.from(atob("${packed}"), (char) => char.charCodeAt(0))
  const script = document.createElement("script")
  script.textContent = await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).text()
  document.body.append(script)
})()
`,
)
await writeIfChanged(resolve(folder, "current-demo.css"), css)

// The artifact viewer switches local files without forwarding a relative link's query.
// Give the older model's moments direct pages with the original renderer and seed.
const catalog = await Bun.file(resolve(folder, "current-demo.html")).text()
const standalone = process.argv[2]
if (standalone) {
  await writeIfChanged(
    resolve(standalone),
    catalog
      .replace('<link rel="stylesheet" href="current-demo.css">', () =>
        `<style>${css.replace(/<\/style/gi, "<\\/style")}</style>`,
      )
      .replace('<script src="current-demo.bundle.js"></script>', () =>
        `<script>${js.replace(/<\/script/gi, "<\\/script")}</script>`,
      )
      .replace(/\s*<section id="historical-moments"[\s\S]*?<\/section>/, ""),
  )
}
const prototype = await Bun.file(resolve(folder, "index.html")).text()
const boot = "window.QL_REVIEW_SIMPLIFIED=true;"
if (!prototype.includes(boot)) throw new Error("Historical prototype bootstrap has changed")
for (const [, moment] of catalog.matchAll(/data-history-moment="([a-z0-9-]+)"/g)) {
  await writeIfChanged(
    resolve(folder, `historical-${moment}.html`),
    prototype.replace(
      boot,
      `window.QL_LAUNCH_PREVIEW="task";window.QL_MOMENT_PREVIEW=${JSON.stringify(moment)};${boot}`,
    ),
  )
}
